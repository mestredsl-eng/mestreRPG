// Issue #186 R6.3 — runtime Socket.IO das ações de Sangue.
// Transforma a camada pura `lib/sangue-acoes.ts` (#224) em ações reais:
// ativação narrativa de Poder fora do D10, recuperação por natureza,
// ajuste manual do mestre e reconciliação de capacidade reduzida.
//
// Contrato do runtime (camada pura não confia no cliente):
//  - TODO o contexto é carregado e revalidado no servidor: personagem,
//    campanha, membership/papel, dono da ficha, ficha/estrutura da
//    versão vinculada, ruleset/config e ledger atual;
//  - mutação dentro de UMA transação SQLite síncrona — characters.data
//    gravado uma única vez; qualquer falha faz rollback integral;
//  - emissões realtime SOMENTE após o commit, pelo canal de campanha
//    já existente (`personagens:atualizados`);
//  - custo/quantidade/capacidade/natureza NUNCA vêm do cliente.

import type { Server as SocketIOServer, Socket } from "socket.io";
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { characters, memberships, sheetVersions } from "../db/schema.js";
import { campoVisivelPara, estruturaFichaSchema, mapaCampos, type EstruturaFicha } from "../lib/ficha.js";
import {
  barreiraRestauracaoAtiva,
  emitirCampanha,
  pausaTesteEmit,
  opCampanhaALS,
  leaseOperacaoALS,
  liberarLeasesALS,
} from "../lib/io.js";
import { carregarRegrasSincrono, extrairEscolhas } from "../lib/regras.js";
import { categoriaEspecieMorte } from "../lib/mortes.js";
import { ehVampiroNaTx } from "../lib/vampiros.js";
import { npcExpostoPublicamente } from "../lib/npc-visibility.js";
import { agendarAutosave } from "../lib/autosave.js";
import {
  resolverCapacidadeSangue,
  lerSangue,
  somarDecimalSangue,
  compararDecimalSangue,
  resolverNaturezaSangue,
  type FonteCreditoSangue,
} from "../lib/sangue.js";
import {
  ativarPoderNarrativo,
  recuperarSangue,
  ajustarSangueManual,
  reconciliarCapacidade,
  type ConfigSangueAcoes,
  type ResultadoAcaoSangue,
} from "../lib/sangue-acoes.js";
import { criarLimitadorSocket } from "../lib/socket-rate-limit.js";

const db = getDb();
type TxSangue = Parameters<Parameters<typeof db.transaction>[0]>[0];

type Usuario = { id: string; username: string; displayName?: string | null };
type Papel = "mestre" | "jogador" | "espectador";

// ---------- rate limit local (não edita a tabela compartilhada da mesa) ----------

interface AcaoLimitada { nome: string; capacidade: number; porSegundo: number }
const ACOES_SANGUE = {
  ativar: { nome: "sangue-ativar", capacidade: 30, porSegundo: 5 },
  recuperar: { nome: "sangue-recuperar", capacidade: 30, porSegundo: 5 },
  ajustar: { nome: "sangue-ajustar", capacidade: 30, porSegundo: 5 },
  reconciliar: { nome: "sangue-reconciliar", capacidade: 20, porSegundo: 3 },
} as const satisfies Record<string, AcaoLimitada>;
type AcaoSangueLimitada = keyof typeof ACOES_SANGUE;
const limitadores = new Map<AcaoSangueLimitada, ReturnType<typeof criarLimitadorSocket>>();
function limitador(acao: AcaoSangueLimitada) {
  let l = limitadores.get(acao);
  if (!l) {
    l = criarLimitadorSocket({ ...ACOES_SANGUE[acao] });
    limitadores.set(acao, l);
  }
  return l;
}
function consumirOuRecusar(socket: Socket, acao: AcaoSangueLimitada, cb?: (r: Ack) => void): boolean {
  const u = socket.data.usuario as Usuario | undefined;
  if (!u) return true;
  const r = limitador(acao).consumir(`${ACOES_SANGUE[acao].nome}:${u.id}`);
  if (r.permitido) return true;
  cb?.({ ok: false, codigo: "RATE_LIMITED", erro: "Muitas ações em pouco tempo", retryAfterMs: r.retryAfterMs } as Ack);
  return false;
}

// ---------- ACK ----------

type AckOk = {
  ok: true;
  replay: boolean;
  ajustado?: boolean;
  estado: { saldo: number; capacidade?: number };
};
type AckErro = { ok: false; codigo: string; erro: string; saldo?: number };
type Ack = AckOk | AckErro;

/** Confere a visibilidade efetiva do campo na ficha vinculada.
 *  A verificação é reexecutada dentro da transação e usa os overrides
 *  persistidos do personagem, não dados enviados pelo cliente. */
type OverrideVisibilidadeSangue = {
  visibilidade?: "todos" | "dono_mestre" | "mestre" | "selecionados";
  destinatarios?: string[];
};

function campoVisivelNaAcao(
  ctx: PersonagemCtx,
  papelTx: Papel,
  ehDonoTx: boolean,
  campoId: string | undefined,
): boolean {
  if (papelTx === "mestre") return true;
  if (!campoId) return false;
  const campo = mapaCampos(ctx.estrutura).get(campoId);
  if (!campo) return false;
  const overrides = (ctx.personagem.overrides ?? {}) as Record<string, OverrideVisibilidadeSangue>;
  return campoVisivelPara(
    campo,
    overrides[campoId],
    false,
    ehDonoTx,
    ctx.usuario.id,
    ctx.personagem.membershipId,
  );
}

/** O ACK de ativar/recuperar contém saldo. Só liberamos essas ações
 *  quando todas as fontes configuradas da capacidade também são
 *  visíveis ao dono; caso contrário o ACK contornaria o GET mascarado. */
function capacidadeSangueVisivelNaAcao(
  ctx: PersonagemCtx,
  papelTx: Papel,
  ehDonoTx: boolean,
  config: ConfigSangueAcoes | null | undefined,
): boolean {
  if (papelTx === "mestre") return true;
  const fontes = [
    config?.campoCapacidadeId,
    config?.capacidade?.bonusQualidade?.campoId,
  ].filter((id): id is string => typeof id === "string" && id.length > 0);
  return fontes.length > 0 && fontes.every((id) => campoVisivelNaAcao(ctx, papelTx, ehDonoTx, id));
}

const MENSAGENS: Record<string, string> = {
  recurso_desabilitado: "Pontos de Sangue desabilitados nesta campanha",
  sangue_invalido: "Ledger de Sangue inválido — reconciliação necessária",
  saldo_insuficiente: "Saldo de Sangue insuficiente",
  uso_invalido: "Requisição inválida",
  uso_conflito: "Conflito de idempotência no ledger",
  quantidade_invalida: "Quantidade inválida",
  recuperacao_desabilitada: "Recuperação desabilitada nesta campanha",
  poder_desconhecido: "Poder não existe nas regras da campanha",
  poder_nao_adquirido: "Personagem não possui este Poder na ficha",
  custo_invalido: "Custo de Sangue inválido na configuração",
  natureza_indisponivel: "Natureza do personagem indisponível",
  capacidade_indisponivel: "Capacidade de Sangue indisponível nesta ficha; ação recusada",
  doador_invalido: "Doador inválido: alimentação exige criatura não vampírica identificada",
  natureza_sem_acao: "Natureza sem ação de recuperação mapeada",
  acao_desabilitada: "Ação de recuperação desabilitada",
  capacidade_excedida: "Ajuste ultrapassaria a capacidade de Sangue",
  config_invalida: "Configuração de regras inválida — operação recusada",
  erro_interno: "Falha interna — operação não aplicada",
  sem_permissao: "Sem permissão para esta ação",
  nao_encontrado: "Personagem não encontrado",
  arquivado: "Personagem arquivado — somente leitura",
  sem_ficha: "Personagem sem ficha configurada",
};

function ackErro(codigo: string, saldo?: number): AckErro {
  return {
    ok: false,
    codigo,
    erro: MENSAGENS[codigo] ?? `Ação recusada (${codigo})`,
    ...(saldo !== undefined ? { saldo } : {}),
  };
}
function ackOk(r: ResultadoAcaoSangue, ajustado?: boolean): Ack {
  if (!r.ok) return ackErro(r.codigo, r.saldo);
  return {
    ok: true,
    replay: r.replay,
    ...(ajustado !== undefined ? { ajustado } : {}),
    estado: {
      saldo: r.estado.saldo,
      ...(r.estado.capacidade !== undefined ? { capacidade: r.estado.capacidade } : {}),
    },
  };
}

// ---------- contexto ----------

interface PersonagemCtx {
  personagem: typeof characters.$inferSelect;
  estrutura: EstruturaFicha;
  usuario: Usuario;
  papel: Papel;
  ehDono: boolean;
  donoAtivo: boolean;
}

async function carregarPreTx(
  socket: Socket,
  characterId: string,
): Promise<PersonagemCtx | { erro: string }> {
  const usuario = socket.data.usuario as Usuario | undefined;
  if (!usuario) return { erro: "Não autenticado" };
  const [personagem] = await db.select().from(characters).where(eq(characters.id, characterId)).limit(1);
  if (!personagem) return { erro: "nao_encontrado" };
  if (barreiraRestauracaoAtiva(personagem.campaignId)) return { erro: "Campanha em restauração" };
  const [m] = await db.select().from(memberships)
    .where(and(
      eq(memberships.campaignId, personagem.campaignId),
      eq(memberships.userId, usuario.id),
      eq(memberships.status, "ativo"),
    )).limit(1);
  if (!m) return { erro: "sem_permissao" };
  // lease da operação inteira (ALS): cobre tx + emissões; falha se a
  // barreira de restauração já existe.
  if (opCampanhaALS.getStore() && !leaseOperacaoALS(personagem.campaignId)) {
    return { erro: "Campanha em restauração" };
  }
  const [dono] = await db.select({ userId: memberships.userId, status: memberships.status, campaignId: memberships.campaignId })
    .from(memberships).where(eq(memberships.id, personagem.membershipId)).limit(1);
  const estrutura = personagem.templateVersionId
    ? await (async () => {
        const [v] = await db.select().from(sheetVersions).where(eq(sheetVersions.id, personagem.templateVersionId!)).limit(1);
        if (!v) return null;
        const parse = estruturaFichaSchema.safeParse(v.structure);
        return parse.success ? parse.data : null;
      })()
    : null;
  if (!estrutura) return { erro: "sem_ficha" };
  return {
    personagem,
    estrutura,
    usuario,
    papel: m.role as Papel,
    ehDono: dono?.userId === usuario.id,
    donoAtivo: dono?.status === "ativo" && dono?.campaignId === personagem.campaignId,
  };
}

// ---------- handler ----------

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Teto do motivo auditável — acima disso a operação é recusada
 *  ANTES de qualquer mutação (P2 R6.3: motivo ilimitado inflava o
 *  ledger/histórico via payload do cliente). */
const MOTIVO_MAX = 500;
const motivoAceitavel = (v: unknown): boolean => typeof v !== "string" || v.length <= MOTIVO_MAX;

type Acao = "ativar" | "recuperar" | "ajustar" | "reconciliar";

/** Resultado da camada pura OU erro de autorização do runtime
 *  (sem_permissao/capacidade_excedida não fazem parte do union da
 *  camada — o transporte responde com o mesmo ACK estável). */
type ResultadoDominio =
  | ResultadoAcaoSangue
  | { ok: false; codigo: string; saldo?: number };

function socketSangue(io: SocketIOServer) {
  io.on("connection", (socket) => {
    const on = (evento: string, handler: (...args: never[]) => unknown) => {
      socket.on(evento, (...args: unknown[]) => {
        // ACK só é válido quando o ÚLTIMO argumento emitido é função.
        // Qualquer outro tipo (string, objeto, número) é descartado —
        // nunca provoca TypeError em `cb?.()` nem deixa a operação
        // sem tratamento (P2 R6.3: callback não-função).
        const ultimo = args[args.length - 1];
        const cb = typeof ultimo === "function" ? (ultimo as (r: Ack) => void) : undefined;
        const payload = args.length > 1 || typeof args[0] !== "function" ? args[0] : undefined;
        void opCampanhaALS.run({ ops: new Map() }, async () => {
          try {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            await (handler as (...a: any[]) => unknown)(payload as any, cb);
          } finally {
            liberarLeasesALS();
          }
        });
      });
    };

    /** Núcleo comum: pré-carga → transação síncrona → ACK + emissões
     *  pós-commit. `executar` recebe dados/regras FRESCOS da tx e
     *  devolve o ResultadoAcaoSangue da camada pura. */
    async function executarAcao(
      acao: Acao,
      payload: Record<string, unknown>,
      cb: ((r: Ack) => void) | undefined,
      executar: (args: {
        tx: TxSangue;
        dados: Record<string, unknown>;
        ctx: PersonagemCtx & { personagem: typeof characters.$inferSelect };
        config: ConfigSangueAcoes | null | undefined;
        regras: NonNullable<ReturnType<typeof carregarRegrasSincrono>>;
        autor: { id: string; nome: string };
        /** Contexto com papel/dono REVALIDADOS dentro da tx — nunca
         *  o snapshot da pré-carga. */
        papelTx: Papel;
        ehDonoTx: boolean;
        donoAtivoTx: boolean;
      }) => ResultadoDominio,
    ) {
      const characterId = typeof payload?.characterId === "string" ? payload.characterId : "";
      if (!characterId) { cb?.(ackErro("uso_invalido")); return; }
      const ctx = await carregarPreTx(socket, characterId);
      if ("erro" in ctx) {
        cb?.(ctx.erro === "nao_encontrado" ? ackErro("nao_encontrado")
          : ctx.erro === "sem_ficha" ? ackErro("sem_ficha")
          : ctx.erro === "sem_permissao" ? ackErro("sem_permissao")
          : ackErro("recurso_desabilitado"));
        return;
      }
      const { personagem } = ctx;
      const autorNome = (socket.data.usuario as Usuario | undefined)?.displayName
        ?? (socket.data.usuario as Usuario | undefined)?.username ?? "?";
      const agora = new Date();

      type TxRes =
        | { tipo: "ok"; ack: Ack }
        | { tipo: "falha"; ack: AckErro };

      let txRes: TxRes;
      try {
        txRes = db.transaction((tx): TxRes => {
          // Releitura fresca dentro da tx — personagem, papel e dono
          // nunca vêm do snapshot da pré-carga.
          const [atual] = tx.select().from(characters).where(eq(characters.id, personagem.id)).limit(1).all();
          if (!atual || atual.campaignId !== personagem.campaignId) {
            return { tipo: "falha", ack: ackErro("nao_encontrado") };
          }
          if (atual.status === "arquivado") {
            return { tipo: "falha", ack: ackErro("arquivado") };
          }
          const [mv] = tx.select().from(memberships)
            .where(and(
              eq(memberships.campaignId, atual.campaignId),
              eq(memberships.userId, ctx.usuario.id),
              eq(memberships.status, "ativo"),
            )).limit(1).all();
          if (!mv) return { tipo: "falha", ack: ackErro("sem_permissao") };
          const [dono] = tx.select({ userId: memberships.userId, status: memberships.status, campaignId: memberships.campaignId })
            .from(memberships).where(eq(memberships.id, atual.membershipId)).limit(1).all();
          const papelTx = mv.role as Papel;
          const ehDonoTx = dono?.userId === ctx.usuario.id && dono?.status === "ativo" && dono.campaignId === atual.campaignId;

          // Regras FRESCAS da transação — config.sangue vigente.
          // Config que viola o schema (ex.: custo negativo injetado
          // direto no banco) aborta aqui de forma fail-closed.
          let regrasTx: ReturnType<typeof carregarRegrasSincrono>;
          try {
            regrasTx = carregarRegrasSincrono(tx, atual.campaignId);
          } catch {
            return { tipo: "falha", ack: ackErro("config_invalida") };
          }
          if (!regrasTx) return { tipo: "falha", ack: ackErro("recurso_desabilitado") };
          const config = regrasTx.config.sangue as ConfigSangueAcoes | null | undefined;

          const dados = (atual.data ?? {}) as Record<string, unknown>;
          const ctxTx = {
            ...ctx,
            personagem: atual,
            papel: papelTx,
            ehDono: ehDonoTx,
            donoAtivo: dono?.status === "ativo" && dono.campaignId === atual.campaignId,
          };
          const r = executar({
            tx,
            dados,
            ctx: ctxTx,
            config,
            regras: regrasTx,
            autor: { id: ctx.usuario.id, nome: autorNome },
            papelTx,
            ehDonoTx,
            donoAtivoTx: ctxTx.donoAtivo,
          });
          if (!r.ok) return { tipo: "falha", ack: ackErro(r.codigo, r.saldo) };
          // personagens.data gravado UMA única vez por operação.
          tx.update(characters).set({ data: r.dados, updatedAt: agora }).where(eq(characters.id, atual.id)).run();
          const ajustado = acao === "reconciliar" && "ajustado" in r ? r.ajustado : undefined;
          return { tipo: "ok", ack: ackOk(r as ResultadoAcaoSangue, ajustado) };
        });
      } catch {
        // Falha SQLite/inesperada dentro da tx → rollback integral,
        // nenhum ACK de sucesso, nenhuma emissão.
        cb?.(ackErro("erro_interno"));
        return;
      }

      if (txRes.tipo === "falha") { cb?.(txRes.ack); return; }
      // ---------- pós-commit: somente agora o estado é durável ----------
      await pausaTesteEmit(JSON.stringify({ acao, characterId: personagem.id, fase: "pos-write" }));
      agendarAutosave(personagem.campaignId);
      emitirCampanha(personagem.campaignId, "personagens:atualizados", { characterId: personagem.id });
      cb?.(txRes.ack);
    }

    /** Dono da ficha (não espectador) — ativação/recuperação nunca
     *  podem ser feitas pelo mestre "no lugar do jogador". Usa o
     *  contexto REVALIDADO dentro da tx (papelTx/ehDonoTx). */
    const exigirDonoTx = (papelTx: Papel, ehDonoTx: boolean, donoAtivoTx: boolean): string | null => {
      if (papelTx === "espectador" || !ehDonoTx || !donoAtivoTx) return "sem_permissao";
      return null;
    };

    /** `sangue:ativar` {characterId, poderKey, requestId, motivo?}
     *  Ativação narrativa de Poder fora do D10 — custo vem só da
     *  config do ruleset; `ativar:<requestId>` idempotente. */
    on("sangue:ativar", (payload: Record<string, unknown>, cb?: (r: Ack) => void) => {
      if (!consumirOuRecusar(socket, "ativar", cb)) return;
      const poderKey = typeof payload?.poderKey === "string" ? payload.poderKey.trim() : "";
      const requestId = typeof payload?.requestId === "string" ? payload.requestId : "";
      if (!poderKey || poderKey.length > 80 || !UUID_RE.test(requestId) || !motivoAceitavel(payload?.motivo)) {
        cb?.(ackErro("uso_invalido")); return;
      }
      return executarAcao("ativar", payload, cb, ({ dados, ctx: c2, config, regras, autor, papelTx, ehDonoTx, donoAtivoTx }) => {
        const neg = exigirDonoTx(papelTx, ehDonoTx, donoAtivoTx);
        if (neg) return { ok: false as const, codigo: neg };
        // Recurso desabilitado corta antes de custo/ledger — ruleset
        // carregado ≠ Sangue habilitado (P1 coordenação #7056711233).
        if (config?.habilitado !== true) {
          return { ok: false as const, codigo: "recurso_desabilitado" };
        }
        // O ACK inclui saldo. Não permitir que o socket revele o mesmo
        // valor que o GET da ficha ocultou por capacidade privada/ausente.
        if (!capacidadeSangueVisivelNaAcao(c2, papelTx, ehDonoTx, config)) {
          return { ok: false as const, codigo: "capacidade_indisponivel" };
        }
        const elementosPoder = regras.porKind.get("poder") ?? [];
        const definicaoPoder = elementosPoder.find((e) => e.key === poderKey);
        if (!definicaoPoder) {
          return { ok: false as const, codigo: "poder_desconhecido" };
        }
        // Regra da campanha é autoridade do servidor: não aceitar chamada
        // direta de sangue:ativar para Poder que só pode ser cobrado no D10.
        if (definicaoPoder.definition.exigeTeste === true) {
          return { ok: false as const, codigo: "poder_exige_teste" };
        }
        const poderesValidos = new Set(elementosPoder.map((e) => e.key));
        // O Poder precisa existir no ruleset E estar na ficha atual
        // do personagem (revalidado aqui, dentro da tx).
        const possui = extrairEscolhas(c2.estrutura, dados, regras).some(
          // Convenção #237: nível numérico finito > 0 — frações
          // positivas (0.5) são posse válida, alinhado ao D10.
          (e) => e.elemento?.kind === "poder" && e.elemento.key === poderKey && e.selecionado && e.level > 0,
        );
        if (!possui) return { ok: false as const, codigo: "poder_nao_adquirido" };
        return ativarPoderNarrativo(dados, {
          personagemId: c2.personagem.id,
          autorId: autor.id,
          autorNome: autor.nome,
          motivo: typeof payload?.motivo === "string" ? payload.motivo : null,
          poderKey,
          requestId,
          config,
          poderesValidos,
        });
      });
    });

    /** `sangue:recuperar` {characterId, requestId, motivo?}
     *  Recuperação contextual: o servidor deriva natureza → ação
     *  (Descansar/Alimentar-se) → quantidade/habilitação da config.
     *  O cliente nunca envia ação, quantidade ou capacidade. */
    on("sangue:recuperar", (payload: Record<string, unknown>, cb?: (r: Ack) => void) => {
      if (!consumirOuRecusar(socket, "recuperar", cb)) return;
      const requestId = typeof payload?.requestId === "string" ? payload.requestId : "";
      if (!UUID_RE.test(requestId) || !motivoAceitavel(payload?.motivo)) { cb?.(ackErro("uso_invalido")); return; }
      return executarAcao("recuperar", payload, cb, ({ tx, dados, ctx: c2, config, autor, papelTx, ehDonoTx, donoAtivoTx }) => {
        const neg = exigirDonoTx(papelTx, ehDonoTx, donoAtivoTx);
        if (neg) return { ok: false as const, codigo: neg };
        if (!capacidadeSangueVisivelNaAcao(c2, papelTx, ehDonoTx, config)) {
          return { ok: false as const, codigo: "capacidade_indisponivel" };
        }
        if (!campoVisivelNaAcao(c2, papelTx, ehDonoTx, config?.campoNaturezaId)) {
          return { ok: false as const, codigo: "natureza_indisponivel" };
        }
        const natureza = resolverNaturezaSangue(c2.estrutura, dados, config ?? undefined);
        let fonteCredito: FonteCreditoSangue | null = null;
        if (natureza.natureza?.recuperacao === "alimentar") {
          const doadorId = typeof payload?.doadorCharacterId === "string" ? payload.doadorCharacterId : "";
          if (!UUID_RE.test(doadorId) || doadorId === c2.personagem.id) {
            return { ok: false as const, codigo: "doador_invalido" };
          }
          const [doador] = tx.select().from(characters).where(and(
            eq(characters.id, doadorId),
            eq(characters.campaignId, c2.personagem.campaignId),
          )).limit(1).all();
          if (!doador
            || !["aprovada", "reaberta"].includes(doador.status)
            || !doador.templateVersionId) {
            return { ok: false as const, codigo: "doador_invalido" };
          }
          // O ID não pode funcionar como atalho para fichas privadas.
          // Jogador pode usar ficha própria ou NPC publicamente exposto;
          // mestre pode selecionar qualquer ficha que já consiga ver.
          if (papelTx !== "mestre") {
            const [donoDoador] = tx.select({
              userId: memberships.userId,
              status: memberships.status,
              campaignId: memberships.campaignId,
            }).from(memberships).where(eq(memberships.id, doador.membershipId)).limit(1).all();
            const donoEhOAtor = donoDoador?.userId === ctx.usuario.id
              && donoDoador.status === "ativo"
              && donoDoador.campaignId === doador.campaignId;
            if (!donoEhOAtor && !npcExpostoPublicamente(doador)) {
              return { ok: false as const, codigo: "doador_invalido" };
            }
          }
          const [versaoDoador] = tx.select({ structure: sheetVersions.structure })
            .from(sheetVersions).where(eq(sheetVersions.id, doador.templateVersionId))
            .limit(1).all();
          const estruturaDoador = estruturaFichaSchema.safeParse(versaoDoador?.structure);
          if (!estruturaDoador.success) return { ok: false as const, codigo: "doador_invalido" };
          const dadosDoador = (doador.data ?? {}) as Record<string, unknown>;
          if (ehVampiroNaTx(tx, doador, dadosDoador)) {
            return { ok: false as const, codigo: "doador_invalido" };
          }
          const categoria = categoriaEspecieMorte(estruturaDoador.data, dadosDoador, config).categoria;
          if (categoria === "V") return { ok: false as const, codigo: "doador_invalido" };
          fonteCredito = {
            tipo: "alimentacao",
            doadorCharacterId: doador.id,
            categoriaDoador: categoria === "H" || categoria === "MH" || categoria === "L"
              ? categoria : "OUTRO",
          };
        }
        const cap = resolverCapacidadeSangue(c2.estrutura, dados, config ?? undefined);
        return recuperarSangue(dados, {
          personagemId: c2.personagem.id,
          autorId: autor.id,
          autorNome: autor.nome,
          motivo: typeof payload?.motivo === "string" ? payload.motivo : null,
          requestId,
          estrutura: c2.estrutura,
          dadosFicha: dados,
          config,
          capacidadeMax: cap.disponivel ? cap.capacidade : null,
          fonteCredito,
        });
      });
    });

    /** `sangue:ajustar` {characterId, delta, motivo, requestId}
     *  Ajuste manual — SOMENTE mestre ativo da campanha; delta finito
     *  ≠ 0 e motivo obrigatório (a primitiva impõe ambos). Ajuste
     *  positivo nunca ultrapassa a capacidade resolvida do servidor.
     *  `requestId` UUID é OBRIGATÓRIO: dedup durável `ajustar:<uuid>`
     *  dentro da mesma transação — ACK perdido + retry devolve o
     *  resultado original sem novo delta; payload divergente com o
     *  mesmo requestId → `uso_conflito` (P2 R6.3). */
    on("sangue:ajustar", (payload: Record<string, unknown>, cb?: (r: Ack) => void) => {
      if (!consumirOuRecusar(socket, "ajustar", cb)) return;
      const delta = typeof payload?.delta === "number" ? payload.delta : NaN;
      const motivo = typeof payload?.motivo === "string" ? payload.motivo : "";
      const requestId = typeof payload?.requestId === "string" ? payload.requestId : "";
      if (!UUID_RE.test(requestId)) { cb?.(ackErro("uso_invalido")); return; }
      if (!Number.isFinite(delta) || delta === 0 || !motivo.trim() || motivo.length > MOTIVO_MAX) {
        cb?.(ackErro("quantidade_invalida")); return;
      }
      return executarAcao("ajustar", payload, cb, ({ dados, ctx: c2, config, autor, papelTx }) => {
        if (papelTx !== "mestre") return { ok: false as const, codigo: "sem_permissao" };
        // Ajuste positivo exige capacidade resolvida — nunca acima
        // do teto válido. Negativo só reduz (o primitivo rejeita
        // saldo < 0).
        if (delta > 0) {
          const cap = resolverCapacidadeSangue(c2.estrutura, dados, config ?? undefined);
          const saldo = lerSangue(dados).estado.saldo;
          const saldoProjetado = somarDecimalSangue(saldo, delta);
          const comparacaoTeto = compararDecimalSangue(saldoProjetado, cap.capacidade ?? NaN);
          if (
            !cap.disponivel ||
            cap.capacidade === null ||
            !Number.isFinite(saldoProjetado) ||
            comparacaoTeto === null ||
            comparacaoTeto > 0
          ) {
            return { ok: false as const, codigo: "capacidade_excedida", saldo };
          }
        }
        return ajustarSangueManual(dados, {
          personagemId: c2.personagem.id,
          autorId: autor.id,
          autorNome: autor.nome,
          motivo,
          delta,
          requestId,
        });
      });
    });

    /** `sangue:reconciliar-capacidade` {characterId, motivo}
     *  Reconciliação explícita e auditável após redução de capacidade
     *  — SOMENTE mestre; motivo obrigatório; ajuste negativo exato
     *  até o novo teto; nunca apaga histórico nem trunca `usos`. */
    on("sangue:reconciliar-capacidade", (payload: Record<string, unknown>, cb?: (r: Ack) => void) => {
      if (!consumirOuRecusar(socket, "reconciliar", cb)) return;
      const motivo = typeof payload?.motivo === "string" ? payload.motivo : "";
      if (!motivo.trim() || motivo.length > MOTIVO_MAX) { cb?.(ackErro("quantidade_invalida")); return; }
      return executarAcao("reconciliar", payload, cb, ({ dados, ctx: c2, config, autor, papelTx }) => {
        if (papelTx !== "mestre") return { ok: false as const, codigo: "sem_permissao" };
        const cap = resolverCapacidadeSangue(c2.estrutura, dados, config ?? undefined);
        return reconciliarCapacidade(dados, {
          personagemId: c2.personagem.id,
          autorId: autor.id,
          autorNome: autor.nome,
          motivo,
          capacidadeNova: cap.disponivel ? cap.capacidade : null,
        });
      });
    });
  });
}

export function registrarSangue(io: SocketIOServer) {
  socketSangue(io);
}
