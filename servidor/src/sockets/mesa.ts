import { createHash, randomInt, randomUUID } from "node:crypto";
import type { Server as SocketIOServer, Socket } from "socket.io";
import { and, desc, eq, inArray, sql, getTableColumns } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  sessions, turns, chatMessages, rolls, tests, characters, memberships, users, sheetVersions, files, combatEncounters, combatEncounterActions,
} from "../db/schema.js";
import { estruturaFichaSchema, mapaCampos, campoElegivelParaTeste, campoElegivelParaTesteNivel, type CampoDef, type EstruturaFicha } from "../lib/ficha.js";
import { mensagemVisivel } from "../routes/sessoes.js";
import { agendarAutosave } from "../lib/autosave.js";
import { permissoesDe } from "../lib/permissoes.js";
import { barreiraRestauracaoAtiva, emitirCampanha, emitirPrivadoCampanha, adquirirOperacaoCampanha, pausaTesteEmit, opCampanhaALS, leaseOperacaoALS, liberarLeasesALS } from "../lib/io.js";
import { carregarRegras, carregarRegrasSincrono, impressaoDigitalRegras, type RegrasCampanha } from "../lib/regras.js";
import {
  aplicarModificadorEfeitosD10AoPool,
  calcularModificadorEfeitosD10,
  reconstruirEfeitosCombate,
  validarDefinicaoEfeitoCombate,
  validarParametrosAplicacaoEfeito,
  type CategoriaAcaoEfeito,
  type DefinicaoEfeitoCombate,
  type EventoEfeitoCombate,
} from "../lib/combate-efeitos.js";
import { CUSTO_USO_PODER, registrarUsoD10 } from "../lib/sangue.js";
import { bonusTestesLobisomem } from "../lib/mortes.js";
import { resumoVitalidade } from "../lib/vida.js";
import { calcularIniciativa, INICIATIVA_DADOS_MAX, type ResultadoIniciativa } from "../lib/iniciativa.js";
import {
  avaliarD10, resolverAcaoD10, resolverDisputaD10,
  FAIXAS_RESULTADO_D10, CATEGORIAS_ACAO_D10,
  type AvaliacaoDadoD10, type FaixaResultadoD10, type TentativaAcaoD10,
} from "../lib/d10.js";
import { identificadorObjetivoXpValido } from "../lib/xp-contribuicao-combate.js";
import { npcFichaVisivel } from "../lib/npc-visibility.js";
import { inferirGeneroVozDaFicha } from "../lib/voz.js";
import {
  lerVtt, nevoaPadrao, tracoRevelarValido, donosDosTokens, hpManualValido,
  vttParaDestinatario, VTT_MAX_BYTES, VTT_MAX_NOME, VTT_MAX_TOKENS, NEVOA_MAX_TRAÇOS,
  type TokenVtt, type VttState,
} from "../lib/vtt.js";
import { prepararVidaVtt, vidaNoEstado } from "../lib/vtt-vida.js";
import type { PapelVtt } from "../lib/vtt.js";
import { calibracaoValida } from "../lib/regua.js";
import {
  criarLimitadorSocket, chaveSocket, LIMITES_SOCKET_MESA,
  type AcaoMesaLimitada, type LimitadorSocket,
} from "../lib/socket-rate-limit.js";

const db = getDb();
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

function calcularModificadorEfeitosD10NaTx(
  tx: Tx,
  campaignId: string,
  teste: typeof tests.$inferSelect,
  characterId: string,
): number {
  const modifiers = teste.modifiers && typeof teste.modifiers === "object" && !Array.isArray(teste.modifiers)
    ? teste.modifiers as Record<string, unknown> : {};
  const link = modifiers.__xpCombate && typeof modifiers.__xpCombate === "object" && !Array.isArray(modifiers.__xpCombate)
    ? modifiers.__xpCombate as Record<string, unknown> : null;
  const encounterId = typeof link?.encontroId === "string" ? link.encontroId : "";
  if (!encounterId) return 0;

  const encontro = tx.select().from(combatEncounters).where(and(
    eq(combatEncounters.id, encounterId),
    eq(combatEncounters.campaignId, campaignId),
  )).limit(1).get();
  if (!encontro || encontro.estado !== "ativo") {
    throw new Error("encontro_vinculado_nao_ativo");
  }

  const participantes = Array.isArray(encontro.participantes)
    ? encontro.participantes as Record<string, unknown>[] : [];
  const linhas = tx.select({
    sequence: combatEncounterActions.sequence,
    requestId: combatEncounterActions.requestId,
    payloadHash: combatEncounterActions.payloadHash,
    payload: combatEncounterActions.payload,
  }).from(combatEncounterActions)
    .where(eq(combatEncounterActions.encounterId, encontro.id))
    .orderBy(combatEncounterActions.sequence)
    .all();
  const eventos: EventoEfeitoCombate[] = [];
  for (const linha of linhas) {
    const payload = linha.payload && typeof linha.payload === "object" && !Array.isArray(linha.payload)
      ? linha.payload as Record<string, unknown> : null;
    if (!payload || typeof payload.tipo !== "string" || !payload.tipo.startsWith("efeito_")) continue;
    const payloadHash = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
    const { hash: hashLogico, ...baseEvento } = payload;
    const hashLogicoEsperado = createHash("sha256").update(JSON.stringify(baseEvento)).digest("hex");
    if (payload.requestId !== linha.requestId || payload.sequence !== linha.sequence
      || hashLogico !== hashLogicoEsperado
      || payloadHash !== linha.payloadHash) {
      throw new Error("ledger_de_efeitos_corrompido");
    }
    eventos.push(payload as unknown as EventoEfeitoCombate);
  }

  const estados = reconstruirEfeitosCombate(eventos, encontro.rodada);
  for (const estado of estados) {
    if (estado.estado !== "ativo" || estado.targetCharacterId !== characterId
      || encontro.rodada > estado.expiraAposRodada || !estado.modificadorD10) continue;
    const identidadeNoSnapshot = (atorId: string, fichaId: string) => participantes.some((bruto) => {
      if (!bruto || typeof bruto !== "object" || Array.isArray(bruto)) return false;
      if (bruto.tipo === "npc") {
        return bruto.refId === fichaId && bruto.atorId === atorId && atorId === "npc:" + fichaId;
      }
      return bruto.tipo === "jogador" && bruto.characterId === fichaId && bruto.atorId === atorId;
    });
    if (!identidadeNoSnapshot(estado.targetActorId, estado.targetCharacterId)
      || !identidadeNoSnapshot(estado.sourceActorId, estado.sourceCharacterId)) {
      throw new Error("efeito_d10_identidade_fora_do_snapshot");
    }
  }
  return calcularModificadorEfeitosD10(estados, characterId, encontro.rodada);
}

// ---------- rate limit Socket.IO (Issue #68) ----------
// Um limitador por tipo de ação; a chave é `userId:acao`, então abas e
// sockets do mesmo usuário compartilham a cota. O limite é por
// instância do processo — a aplicação já possui trava de instância
// única, sem estado compartilhado entre processos.
const limitadoresMesa = new Map<AcaoMesaLimitada, LimitadorSocket>();
function limitadorMesa(acao: AcaoMesaLimitada): LimitadorSocket {
  let l = limitadoresMesa.get(acao);
  if (!l) {
    l = criarLimitadorSocket({ ...LIMITES_SOCKET_MESA[acao] });
    limitadoresMesa.set(acao, l);
  }
  return l;
}

/**
 * Consome 1 token da cota da ação. Deve ser chamado SOMENTE depois de
 * autenticação e validação estrutural mínima do payload, e ANTES de
 * resolverCtx, consultas caras, gravações e broadcasts. Ao exceder,
 * responde o ACK `{ ok:false, codigo:"RATE_LIMITED", retryAfterMs }`
 * (se o cliente enviou callback) e retorna false — nunca lança
 * exceção nem derruba a conexão.
 */
function consumirOuRecusar(socket: Socket, acao: AcaoMesaLimitada, cb?: (r: unknown) => void): boolean {
  const u = socket.data.usuario as Usuario | undefined;
  if (!u) return true; // handlers respondem "Não autenticado" adiante
  const r = limitadorMesa(acao).consumir(chaveSocket(u.id, acao));
  if (r.permitido) return true;
  cb?.({ ok: false, codigo: "RATE_LIMITED", erro: "Muitas ações em pouco tempo", retryAfterMs: r.retryAfterMs });
  return false;
}

// Serialização explícita das mutações da mesa virtual: o ciclo
// ler→validar→alterar→gravar→emitir precisa ser atômico por sessão.
// Hoje o driver síncrono (better-sqlite3) já serializa os handlers, mas
// esta fila garante a mesma propriedade se o driver virar assíncrono.
let filaVtt: Promise<unknown> = Promise.resolve();
function comLockVtt<T>(fn: () => Promise<T>): Promise<T> {
  const p = filaVtt.then(fn, fn);
  filaVtt = p.then(() => undefined, () => undefined);
  return p;
}

type Usuario = { id: string; username: string; displayName?: string | null };
type Papel = "mestre" | "jogador" | "espectador";

interface Ctx {
  sessao: typeof sessions.$inferSelect;
  membership: typeof memberships.$inferSelect;
  papel: Papel;
}

const LADOS_VALIDOS = new Set([4, 6, 8, 10, 20]);

// ---------- helpers ----------

async function resolverCtx(socket: Socket, sessionId: string): Promise<Ctx | { erro: string }> {
  const usuario = socket.data.usuario as Usuario | undefined;
  if (!usuario) return { erro: "Não autenticado" };
  let sessao: typeof sessions.$inferSelect | undefined;
  try {
    [sessao] = await db.select().from(sessions).where(eq(sessions.id, sessionId)).limit(1);
  } catch (e) {
    // vtt_state corrompido (JSON inválido) não pode derrubar a sessão inteira:
    // recarrega sem a coluna e segue com o estado VTT vazio (o módulo VTT
    // relê o texto bruto de forma defensiva e registra o problema).
    console.error(`[vtt] falha ao ler sessão ${sessionId} (vtt_state inválido?):`, e);
    const { vttState: _omit, ...colsSemVtt } = getTableColumns(sessions);
    const [row] = await db.select(colsSemVtt).from(sessions).where(eq(sessions.id, sessionId)).limit(1);
    if (row) sessao = { ...row, vttState: null } as typeof sessions.$inferSelect;
  }
  if (!sessao) return { erro: "Sessão não encontrada" };
  // barreira de restauração: enquanto a campanha está sendo substituída
  // nenhuma operação de mesa/entrada é autorizada — vale também para
  // operações que já passaram por uma checagem anterior, pois esta
  // revalidação acontece imediatamente antes da mutagem/emissão
  if (barreiraRestauracaoAtiva(sessao.campaignId)) return { erro: "Campanha em restauração" };
  const [m] = await db.select().from(memberships)
    .where(and(eq(memberships.campaignId, sessao.campaignId), eq(memberships.userId, usuario.id), eq(memberships.status, "ativo")))
    .limit(1);
  if (!m) return { erro: "Sem permissão nesta campanha" };
  // lease da operação inteira via AsyncLocalStorage: uma vez adquirido
  // aqui, cobre leituras, validações, mutações e emissões até o finally
  // do wrapper — a drenagem da restauração espera por ele. Se a
  // barreira já existe, a aquisição falha e a operação é recusada.
  // Reutiliza o lease já registrado por ESTA operação (ex.: registrarChat).
  if (opCampanhaALS.getStore() && !leaseOperacaoALS(sessao.campaignId)) {
    return { erro: "Campanha em restauração" };
  }
  return { sessao, membership: m, papel: m.role as Papel };
}

/**
 * Registra handler Socket.IO dentro de um contexto de operação de
 * campanha (AsyncLocalStorage): o resolverCtx adquire o lease uma vez
 * e o finally libera — cobrindo o ciclo completo mesmo com vários
 * awaits e chamadas internas (registrarChat etc.).
 */
function on(socket: Socket, evento: string, handler: (...args: never[]) => unknown) {
  socket.on(evento, (...args: unknown[]) => {
    void opCampanhaALS.run({ ops: new Map() }, async () => {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (handler as (...a: any[]) => unknown)(...(args as any[]));
      } finally {
        liberarLeasesALS(); // uma liberação por campanha, garantida
      }
    });
  });
}

async function mestresDaCampanha(campaignId: string): Promise<string[]> {
  const rows = await db.select({ userId: memberships.userId }).from(memberships)
    .where(and(eq(memberships.campaignId, campaignId), eq(memberships.role, "mestre"), eq(memberships.status, "ativo")));
  return rows.map((r) => r.userId);
}

/** Classificação fail-closed da visibilidade de um TESTE:
 *  somente "publica" vai à sala; somente "privada" chega ao dono do
 *  personagem; "mestre"/"secreta"/desconhecida/inválida são exclusivas
 *  dos mestres atuais — nunca tratadas como públicas. */
function classeVisibilidadeTeste(v: unknown): "publica" | "privada" | "mestre" {
  return v === "publica" ? "publica" : v === "privada" ? "privada" : "mestre";
}

/** Visibilidade equivalente para o registro de chat derivado de um
 *  teste: mestre/secreta/desconhecida viram "mestre" — nunca "publica". */
function visibilidadeChatDoTeste(v: unknown): "publica" | "privada" | "mestre" {
  return classeVisibilidadeTeste(v);
}

/** Nome autoritativo de um elemento de campo `selecao_nivel`: biblioteca
 *  da campanha (regraKind) tem prioridade; opções manuais usam a própria
 *  chave como nome; sem correspondência, exibe a chave crua. */
async function nomeElementoTeste(campo: CampoDef, key: string, campaignId: string): Promise<string> {
  if (campo.regraKind) {
    try {
      const regras = await carregarRegras(campaignId);
      const el = regras.elementos.get(`${campo.regraKind}:${key}`);
      if (el?.name) return el.name;
    } catch { /* biblioteca indisponível — cai no fallback */ }
  }
  return key;
}

const UUID_TESTE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** R6.2 (Issue #186, contrato #7055515759 item 7): resolve se a
 *  rolagem D10 "efetivamente usa um Poder" e qual custo aplicar.
 *  - `elementoKey` do skillRef aponta para um elemento kind="poder"
 *    do ruleset ativo → identidade do Poder (ruleset-scoped, nunca
 *    campoId≅poderKey);
 *  - o elemento precisa constar na ficha ATUAL do personagem
 *    (revalidado na tx — ficha pode ter mudado desde o pedido);
 *  - custo é FIXO `CUSTO_USO_PODER` (1 PS por utilização efetiva —
 *    decisão Dono #411 comentário 7267569340): NUNCA do cliente e
 *    `config.sangue.poderes` não é consultado — configuração antiga
 *    jamais torna o uso gratuito;
 *  - `config.sangue.habilitado !== true` (ou config ausente) → roll
 *    D10 legado, sem débito nem escrita no ledger (P2-1);
 *  - campo ligado a Poder SEM identidade de elemento (escalar ou
 *    selecao_nivel sem `elementoKey`, e sem `regra.key` vinculada)
 *    → fail-closed `poder_nao_identificado`, sem roll nem débito
 *    parcial (P2-2) — nunca vira Poder gratuito silencioso.
 *  Retorna "erro" para fail-closed: poder sumiu da ficha, custo
 *  inválido, identidade de teste incompativel com o ledger ou Poder
 *  não identificável. */
function resolverCobrancaSangueD10(
  skillRef: unknown,
  dadosFicha: Record<string, unknown>,
  regras: RegrasCampanha,
  campoSel?: CampoDef | null,
):
  | { tipo: "livre" }
  | { tipo: "debitar"; custo: number; poderKey: string }
  | { tipo: "erro"; erro: "poder_nao_adquirido" | "poder_nao_identificado" | "test_id_invalido" } {
  if (!skillRef || typeof skillRef !== "object" || Array.isArray(skillRef)) return { tipo: "livre" };
  // P2-1: recurso de Sangue desabilitado/ausente → comportamento D10
  // legado. O roll acontece normalmente, sem débito nem mutação do
  // ledger — `habilitado:false` nunca vira ativação gratuita.
  const cfgSangue = regras.config.sangue;
  if (!cfgSangue || cfgSangue.habilitado !== true) return { tipo: "livre" };
  const ref = skillRef as Record<string, unknown>;
  let elementoKey = typeof ref.elementoKey === "string" ? ref.elementoKey : "";
  // Posse por lista de elementos (selecao_nivel) só se aplica quando a
  // identidade veio do skillRef; vínculo `regra.key` do campo prova a
  // posse pelo próprio valor numérico do campo (revalidado abaixo).
  let posseLista = true;
  if (!elementoKey) {
    // P2-2: campo ligado a Poder sem `elementoKey` no skillRef.
    const ehPoder = !!campoSel && (campoSel.regraKind === "poder" || campoSel.regra?.kind === "poder");
    if (!ehPoder) return { tipo: "livre" };
    const keyRegra = campoSel!.regra?.kind === "poder" ? campoSel!.regra.key : "";
    if (!keyRegra) return { tipo: "erro", erro: "poder_nao_identificado" };
    elementoKey = keyRegra;
    posseLista = false;
  }
  // só debita quando o elemento é de fato um Poder das regras vigentes
  const elemento = regras.elementos.get(`poder:${elementoKey}`);
  if (!elemento) {
    // identidade vinda do vínculo do campo aponta para elemento
    // inexistente → fail-closed; elementoKey do cliente sem elemento
    // correspondente segue "não é teste de Poder" (livre) — EXCETO
    // quando o campo validado é ligado a Poder (regraKind/regra.kind):
    // uma key que some do ruleset entre o pedido e a rolagem nunca
    // pode virar D10 gratuito silencioso.
    if (!posseLista) return { tipo: "erro", erro: "poder_nao_identificado" };
    const ehPoderCampo = !!campoSel && (campoSel.regraKind === "poder" || campoSel.regra?.kind === "poder");
    if (ehPoderCampo) return { tipo: "erro", erro: "poder_nao_identificado" };
    return { tipo: "livre" };
  }
  // P1 refresh: o CampoDef atual é AUTORITATIVO — um campo conhecido
  // que NÃO é ligado a Poder nunca vira débito de Sangue, mesmo que
  // exista elemento kind="poder" homônimo no ruleset (ex.:
  // habilidade:poder_fogo × poder:poder_fogo). O elementoKey do
  // cliente não pode promover um campo não-Poder a teste de Poder.
  // campoSel null (campoId ausente da versão atual) preserva o
  // comportamento anterior — a identidade não pode ser provada.
  if (campoSel && campoSel.regraKind !== "poder" && campoSel.regra?.kind !== "poder") {
    return { tipo: "livre" };
  }
  const campoId = typeof ref.campoId === "string" ? ref.campoId : "";
  if (posseLista) {
    // revalidação de posse: o elemento precisa existir na ficha atual
    const lista = campoId && Array.isArray(dadosFicha[campoId])
      ? (dadosFicha[campoId] as { key?: unknown }[])
      : [];
    if (!lista.some((i) => i && typeof i === "object" && i.key === elementoKey)) {
      return { tipo: "erro", erro: "poder_nao_adquirido" };
    }
  } else {
    // vínculo regra.key: a posse é o valor numérico do próprio campo —
    // revalidado na ficha atual (pode ter mudado desde o pedido).
    // Convenção do motor (nivelNoVinculo/aplicarNivelDados): 0 = ausente
    // e valores não-positivos não representam nível adquirido — um campo
    // zerado/negativo NUNCA autoriza débito de Sangue por um Poder que o
    // sistema considera não adquirido.
    const campoRegraId = campoSel?.id ?? campoId;
    const v = campoRegraId ? dadosFicha[campoRegraId] : undefined;
    if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) {
      return { tipo: "erro", erro: "poder_nao_adquirido" };
    }
  }
  // Custo FIXO (decisão Dono 7267569340): toda utilização efetiva de
  // Poder por D10 debita exatamente CUSTO_USO_PODER — nunca do
  // cliente, nunca de `config.sangue.poderes` (config antiga não
  // torna uso gratuito). Retorna sempre "debitar": o ledger registra
  // `usos["d10:<testId>"]` + evento para que retry/concorrência sejam
  // idempotentes (contrato #219 @ 7be6aab) — e saldo insuficiente é
  // fail-closed antes de qualquer efeito parcial.
  return { tipo: "debitar", custo: CUSTO_USO_PODER, poderKey: elementoKey };
}

/**
 * Identidade factual do Poder usado em uma ação D10 vinculada ao encontro.
 * A evidência do Poder é independente da cobrança de Sangue: campanhas em
 * modo legado podem não debitar o recurso, mas o campo ainda pode ser um
 * Poder adquirido e validado na ficha/ruleset atuais.
 */
function identificarPoderD10(
  skillRef: unknown,
  dadosFicha: Record<string, unknown>,
  regras: RegrasCampanha,
  campoSel: CampoDef | null,
): string | null {
  if (!skillRef || typeof skillRef !== "object" || Array.isArray(skillRef) || !campoSel) return null;
  const ehPoder = campoSel.regraKind === "poder" || campoSel.regra?.kind === "poder";
  if (!ehPoder) return null;
  const ref = skillRef as Record<string, unknown>;
  const elementoKey = typeof ref.elementoKey === "string" && ref.elementoKey.length > 0
    ? ref.elementoKey
    : campoSel.regra?.kind === "poder" ? campoSel.regra.key : "";
  if (!elementoKey || !regras.elementos.has(`poder:${elementoKey}`)) return null;

  if (typeof ref.elementoKey === "string" && ref.elementoKey.length > 0) {
    const campoId = typeof ref.campoId === "string" ? ref.campoId : "";
    const lista = campoId && Array.isArray(dadosFicha[campoId])
      ? dadosFicha[campoId] as { key?: unknown }[] : [];
    if (!lista.some((item) => item && typeof item === "object" && item.key === elementoKey)) return null;
  } else {
    const nivel = dadosFicha[campoSel.id];
    if (typeof nivel !== "number" || !Number.isFinite(nivel) || nivel <= 0) return null;
  }
  return elementoKey;
}

async function nomeUsuario(id: string | null | undefined): Promise<string> {
  if (!id) return "Sistema";
  const [u] = await db.select({ username: users.username, displayName: users.displayName }).from(users).where(eq(users.id, id)).limit(1);
  return u?.displayName || u?.username || "?";
}

/** Emite mensagem de chat respeitando visibilidade (spec §4/§14). */
async function emitirMensagem(io: SocketIOServer, msg: typeof chatMessages.$inferSelect) {
  // barreira de restauração: nada é entregue durante a substituição —
  // inclusive via usuario:* (salas privadas não são evacuadas)
  if (barreiraRestauracaoAtiva(msg.campaignId)) return;
  const autorNome = await nomeUsuario(msg.authorId);
  const payload = { ...msg, autorNome };
  if (!msg.sessionId) {
    io.to(`campanha:${msg.campaignId}`).emit("mesa:mensagem", payload);
    return;
  }
  const room = `sessao:${msg.sessionId}`;
  if (msg.visibility === "publica" || msg.visibility === "sistema") {
    io.to(room).emit("mesa:mensagem", payload);
    return;
  }
  // emissões privadas passam pela função central: destinatários são
  // revalidados como membros ATIVOS no instante do envio
  if (msg.visibility === "mestre" || msg.visibility === "secreta") {
    const mestres = await mestresDaCampanha(msg.campaignId);
    await emitirPrivadoCampanha(msg.campaignId, mestres, "mesa:mensagem", payload, ["mestre"]);
    return;
  }
  // privada: autor + destinatários — somente membros ainda ativos recebem
  const destinos = new Set<string>((msg.recipients ?? []) as string[]);
  if (msg.authorId) destinos.add(msg.authorId);
  await emitirPrivadoCampanha(msg.campaignId, [...destinos], "mesa:mensagem", payload);
}

// ---------- dados ----------

async function registrarChat(
  io: SocketIOServer,
  opts: {
    campaignId: string; sessionId?: string | null; authorId?: string | null;
    kind?: string; content: string; visibility?: string;
    recipients?: string[]; clientId?: string;
    speakerCharacterId?: string | null; speakerName?: string | null; speakerGender?: "feminina" | "masculina" | null;
  }
) {
  const id = opts.clientId && /^[0-9a-f-]{36}$/i.test(opts.clientId) ? opts.clientId : randomUUID();
  // lease de operação: reutiliza o lease JÁ registrado nesta operação
  // (ALS) — registrarChat dentro de um handler não adquire um segundo
  // lease nem pode falhar por barreira após a primeira gravação do
  // handler. Fora de contexto ALS, adquire/libera o próprio lease.
  const store = opCampanhaALS.getStore();
  const reutiliza = !!store?.ops.has(opts.campaignId);
  const liberar = reutiliza ? null : adquirirOperacaoCampanha(opts.campaignId);
  if (!reutiliza && !liberar) return null; // campanha em restauração: nada é gravado
  try {
    // gancho determinístico: pausa após a autorização, antes da mutação
    await pausaTesteEmit(JSON.stringify(opts));
    // barreira pode ter começado durante a pausa: aborta antes de gravar
    // SOMENTE quando este é um lease independente — dentro de uma
    // operação com lease do handler, a operação autorizada deve
    // completar o ciclo (o restore espera por ela na drenagem)
    if (!reutiliza && barreiraRestauracaoAtiva(opts.campaignId)) return null;
    try {
      await db.insert(chatMessages).values({
        id, campaignId: opts.campaignId, sessionId: opts.sessionId ?? null,
        authorId: opts.authorId ?? null, kind: opts.kind ?? "texto",
        content: opts.content, visibility: opts.visibility ?? "publica",
        recipients: opts.recipients ?? null,
        speakerCharacterId: opts.speakerCharacterId ?? null,
        speakerName: opts.speakerName ?? null,
        speakerGender: opts.speakerGender ?? null,
        createdAt: new Date(),
      });
    } catch (e) {
      if (String(e).includes("UNIQUE")) {
        const [existente] = await db.select().from(chatMessages).where(eq(chatMessages.id, id)).limit(1);
        if (existente) { await emitirMensagem(io, existente); return existente; }
      }
      throw e;
    }
    const [msg] = await db.select().from(chatMessages).where(eq(chatMessages.id, id)).limit(1);
    // gancho determinístico PÓS-PRIMEIRA-GRAVAÇÃO: chat_messages já foi
    // inserido — o lease (próprio ou ALS do handler) cobre até a emissão
    await pausaTesteEmit(JSON.stringify({ ...opts, fase: "pos-write" }));
    await emitirMensagem(io, msg);
    // Etapa 12: toda mutação de mesa que gera mensagem também agenda salvamento
    agendarAutosave(opts.campaignId);
    return msg;
  } finally {
    liberar?.(); // no-op quando o lease é do contexto ALS (wrapper libera)
  }
}

async function turnoAtual(sessionId: string) {
  const [t] = await db.select().from(turns).where(eq(turns.sessionId, sessionId)).limit(1);
  return t;
}

// ---------- dados ----------

function rolarLados(lados: number, count: number): number[] {
  return Array.from({ length: count }, () => randomInt(1, lados + 1));
}

// ---------- registro ----------

export function registrarMesa(io: SocketIOServer) {
  // cada socket entra na sala do próprio usuário para mensagens direcionadas
  io.on("connection", (socket) => {
    const u = socket.data.usuario as Usuario | undefined;
    if (u) socket.join(`usuario:${u.id}`);
  });

  // ---------- presença ----------
  function presentes(sessionId: string): string[] {
    const room = io.sockets.adapter.rooms.get(`sessao:${sessionId}`);
    if (!room) return [];
    const ids = new Set<string>();
    for (const sid of room) {
      const s = io.sockets.sockets.get(sid);
      const uid = (s?.data.usuario as Usuario | undefined)?.id;
      if (uid) ids.add(uid);
    }
    return [...ids];
  }
  async function emitirPresenca(sessionId: string) {
    io.to(`sessao:${sessionId}`).emit("mesa:presenca", { sessionId, online: presentes(sessionId) });
  }

  // ---------- entrada/saída ----------
  socket_handlers(io, presentes, emitirPresenca);
}

// temporizador: duração entre 1 minuto e 24 horas (segundos)
const TIMER_DURACAO_MIN_S = 60;
const TIMER_DURACAO_MAX_S = 86400;
function duracaoTimerValida(seg: unknown): number | null {
  if (typeof seg !== "number" || !Number.isFinite(seg) || !Number.isInteger(seg)) return null;
  return seg >= TIMER_DURACAO_MIN_S && seg <= TIMER_DURACAO_MAX_S ? seg : null;
}
const ERRO_DURACAO_TIMER = "Duração inválida — use entre 1 e 1440 minutos";

// separado para legibilidade
function socket_handlers(
  io: SocketIOServer,
  presentes: (sessionId: string) => string[],
  emitirPresenca: (sessionId: string) => Promise<void>
) {
  io.on("connection", (socket) => {
    const usuario = () => socket.data.usuario as Usuario | undefined;

    /** mesa:entrar {sessionId} — válido para mestre/jogador/espectador ativo */
    on(socket, "mesa:entrar", async (payload: { sessionId?: string }, cb?: (r: unknown) => void) => {
      const sessionId = payload?.sessionId;
      if (!sessionId || !usuario()) { cb?.({ ok: false, erro: "Não autenticado" }); return; }
      if (!consumirOuRecusar(socket, "entrar", cb)) return;
      const ctx = await resolverCtx(socket, sessionId);
      if ("erro" in ctx) { cb?.({ ok: false, erro: ctx.erro }); return; }
      if (ctx.sessao.status === "encerrada") { cb?.({ ok: false, erro: "Sessão encerrada" }); return; }
      // Barreira de teste determinística (somente NODE_ENV=test +
      // MESTRE_VTT_BARRIER_MS): abre uma janela controlada entre a
      // validação inicial e a autorização final, permitindo reproduzir
      // troca de papel/membership no meio da entrada. Inerte em produção.
      if (process.env.NODE_ENV === "test") {
        const barreiraMs = Number(process.env.MESTRE_VTT_BARRIER_MS ?? 0);
        if (barreiraMs > 0) await new Promise((r) => setTimeout(r, barreiraMs));
      }
      // Seção crítica: o socket SÓ entra na sala depois da autorização
      // final. Enquanto não ingressa, nenhum evento da sala (mensagens
      // públicas/sistema emitidas via io.to(room)) pode alcançá-lo.
      // As leituras ocorrem dentro do lock para refletir mutações VTT
      // anteriores e serializar a entrada com mapa/token/névoa.
      await comLockVtt(async () => {
        const vttEntrar = await lerVtt(sessionId);
        const [donos, t] = await Promise.all([
          donosDosTokens(sessionId, vttEntrar.tokens),
          db.select().from(turns).where(eq(turns.sessionId, sessionId)).limit(1).then((r) => r[0]),
        ]);
        // Revalidação final: membership, papel e status da sessão podem
        // ter mudado durante a espera do lock e as leituras. O join, o
        // emit e o ACK usam SOMENTE este contexto.
        const ctxF = await resolverCtx(socket, sessionId);
        if ("erro" in ctxF || ctxF.sessao.status === "encerrada") {
          cb?.({ ok: false, erro: "erro" in ctxF ? ctxF.erro : "Sessão encerrada" });
          return;
        }
        // revalidação atômica: sem await entre a checagem e o join —
        // ingresso não atravessa uma barreira que começou na espera
        if (barreiraRestauracaoAtiva(ctxF.sessao.campaignId)) {
          cb?.({ ok: false, erro: "Campanha em restauração" });
          return;
        }
        socket.join(`sessao:${sessionId}`);
        const papel = ctxF.papel;
        const uF = usuario()!;
        // vttParaDestinatario é a ÚNICA via de filtragem: cobre névoa
        // desligada, tokens ocultos (NPCs não revelados) e tokens do
        // próprio jogador — o atalho "névoa off → estado completo"
        // vazaria tokens ocultos para não-mestres.
        const visaoEntrar = papel === "mestre"
          ? vttEntrar
          : vttParaDestinatario(vttEntrar, papel as "jogador" | "espectador", uF.id, donos);
        const ctxVidaEntrar = await prepararVidaVtt(sessionId, vttEntrar.tokens);
        const vttEu = vidaNoEstado(ctxVidaEntrar, visaoEntrar, papel as PapelVtt, uF.id, ctxF.membership.id, donos);
        socket.emit("mesa:vtt", { sessionId, vtt: vttEu });
        const podeEnviar = papel !== "espectador" || permissoesDe(ctxF.membership).enviarMensagens === true;
        cb?.({
          ok: true, papel, podeEnviar,
          // vttState filtrado e sanitizado: JSON inválido ou névoa não vazam
          sessao: { ...ctxF.sessao, vttState: vttEu },
          turnos: t?.state ?? { ordem: [], atual: -1, ativo: false },
          presenca: presentes(sessionId),
          agora: Date.now(),
        });
        await emitirPresenca(sessionId);
        await registrarChat(io, {
          campaignId: ctxF.sessao.campaignId, sessionId, authorId: uF.id,
          kind: "evento", content: `${await nomeUsuario(uF.id)} entrou na mesa`, visibility: "publica",
        });
      });
    });

    on(socket, "mesa:sair", (payload: { sessionId?: string }, cb?: (r: unknown) => void) => {
      const sessionId = payload?.sessionId;
      if (!sessionId) { cb?.({ ok: false }); return; }
      socket.leave(`sessao:${sessionId}`);
      void emitirPresenca(sessionId);
      cb?.({ ok: true });
    });

    // ---------- mesa virtual: mapa + tokens (Etapa 1) ----------
    // Estado persistido em sessions.vtt_state (JSON texto) — mesmo padrão do
    // temporizador. O servidor é autoridade: valida papel, associação do
    // token e coordenadas antes de gravar; emite `mesa:vtt` com o estado
    // completo somente após a persistência. Reconexão recebe o estado via
    // callback de `mesa:entrar` (sessao.vttState) e pelo emit fresco pós-join.
    // Mutações passam por comLockVtt (serialização explícita do ciclo
    // ler→validar→gravar→emitir, independente do driver).

    /**
     * Emissão filtrada por destinatário (Etapa 2 — névoa): cada socket da sala
     * recebe somente a visão autorizada. Papel e membership são revalidados
     * no banco a cada emissão — socket.data nunca é fonte de autorização.
     * Sockets sem usuário autenticado ou sem acesso atual não recebem nada.
     */
    const emitirVtt = async (sessionId: string, vtt: VttState) => {
      const room = `sessao:${sessionId}`;
      // sockets reais (não RemoteSocket): emissão direcionada funciona com
      // qualquer adaptador e preserva socket.data do socket local
      const sockets = [...io.sockets.sockets.values()].filter((s) => s.rooms.has(room));
      if (!sockets.length) return;
      const donos = await donosDosTokens(sessionId, vtt.tokens);
      const ctxVida = await prepararVidaVtt(sessionId, vtt.tokens);
      await Promise.all(sockets.map(async (s) => {
        const u = s.data.usuario as Usuario | undefined;
        if (!u) return;
        const ctx = await resolverCtx(s, sessionId);
        if ("erro" in ctx || ctx.sessao.status === "encerrada") return;
        const visao = vttParaDestinatario(vtt, ctx.papel, u.id, donos);
        s.emit("mesa:vtt", { sessionId, vtt: vidaNoEstado(ctxVida, visao, ctx.papel, u.id, ctx.membership.id, donos) });
      }));
    };
    /** Visão VTT do próprio requisitante (ACKs e mesa:entrar). */
    const vttParaUsuario = async (sessionId: string, vtt: VttState, papel: string, userId: string, membershipId?: string): Promise<VttState> => {
      // Mesma regra do mesa:entrar — névoa desligada NÃO libera tokens
      // ocultos para não-mestres; o filtro canônico decide tudo.
      const donos = await donosDosTokens(sessionId, vtt.tokens);
      const visao = papel === "mestre" ? vtt : vttParaDestinatario(vtt, papel as "jogador" | "espectador", userId, donos);
      const ctxVida = await prepararVidaVtt(sessionId, vtt.tokens);
      return vidaNoEstado(ctxVida, visao, papel as PapelVtt, userId, membershipId, donos);
    };

    const posicaoValida = (x: unknown, y: unknown): x is number =>
      typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= 1
      && typeof y === "number" && Number.isFinite(y) && y >= 0 && y <= 1;
    const corValida = (c: unknown): c is string =>
      typeof c === "string" && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(c);
    /** Nome de token: string obrigatória quando informada; 1–60 chars após trim. */
    const nomeValido = (n: unknown): n is string =>
      typeof n === "string" && n.trim().length >= 1 && n.trim().length <= VTT_MAX_NOME;

    /** Dono efetivo do token: userId direto; senão o userId da membership do personagem. */
    async function donoDoToken(sessionId: string, token: TokenVtt): Promise<string | null> {
      if (token.userId) return token.userId;
      if (!token.personagemId) return null;
      const [s] = await db.select({ campaignId: sessions.campaignId }).from(sessions).where(eq(sessions.id, sessionId)).limit(1);
      if (!s) return null;
      const [ch] = await db.select({ membershipId: characters.membershipId }).from(characters)
        .where(and(eq(characters.id, token.personagemId), eq(characters.campaignId, s.campaignId))).limit(1);
      if (!ch) return null;
      const [m] = await db.select({ userId: memberships.userId, status: memberships.status }).from(memberships)
        .where(eq(memberships.id, ch.membershipId)).limit(1);
      return m && m.status === "ativo" ? m.userId : null;
    }
    /** Jogador só move token cujo dono efetivo é ele. */
    async function tokenPertenceAoUsuario(sessionId: string, token: TokenVtt, userId: string): Promise<boolean> {
      return (await donoDoToken(sessionId, token)) === userId;
    }
    /**
     * Valida coerência dos vínculos userId/personagemId (P4): no máximo um
     * dono. Se ambos informados, o personagem precisa pertencer à membership
     * do mesmo usuário. Retorna { ok, userId, personagemId } ou { erro }.
     */
    async function validarVinculo(campaignId: string, userId: unknown, personagemId: unknown):
      Promise<{ ok: true; userId: string | null; personagemId: string | null; personagemNpc: boolean } | { ok: false; erro: string }> {
      let uid: string | null = null;
      let pid: string | null = null;
      let personagemNpc = false;
      if (userId !== undefined && userId !== null) {
        if (typeof userId !== "string" || !userId) return { ok: false, erro: "userId inválido" };
        const [mem] = await db.select({ id: memberships.id }).from(memberships)
          .where(and(eq(memberships.campaignId, campaignId), eq(memberships.userId, userId), eq(memberships.status, "ativo"))).limit(1);
        if (!mem) return { ok: false, erro: "Usuário não é membro ativo" };
        uid = userId;
      }
      if (personagemId !== undefined && personagemId !== null) {
        if (typeof personagemId !== "string" || !personagemId) return { ok: false, erro: "personagemId inválido" };
        const [ch] = await db.select({ membershipId: characters.membershipId, isNpc: characters.isNpc }).from(characters)
          .where(and(eq(characters.id, personagemId), eq(characters.campaignId, campaignId))).limit(1);
        if (!ch) return { ok: false, erro: "Personagem não encontrado na campanha" };
        pid = personagemId;
        personagemNpc = ch.isNpc === true;
        if (uid) {
          const [mem] = await db.select({ userId: memberships.userId }).from(memberships)
            .where(and(eq(memberships.id, ch.membershipId), eq(memberships.status, "ativo"))).limit(1);
          if (!mem || mem.userId !== uid) return { ok: false, erro: "Personagem pertence a outro jogador" };
        }
      }
      return { ok: true, userId: uid, personagemId: pid, personagemNpc };
    }

    /** mesa:vtt:mapa {sessionId, acao:"definir"|"remover"|"calibrar", mapa?, regua?} — somente mestre. */
    on(socket, "mesa:vtt:mapa", async (payload: {
      sessionId?: string; acao?: string;
      mapa?: { fileId?: string; nome?: string; largura?: number; altura?: number } | null;
      regua?: unknown;
    }, cb?: (r: unknown) => void) => {
      const u = usuario();
      const sessionId = payload?.sessionId;
      if (!u || !sessionId) { cb?.({ ok: false, erro: "Não autenticado" }); return; }
      if (!consumirOuRecusar(socket, "vttMapa", cb)) return;
      const ctx = await resolverCtx(socket, sessionId);
      if ("erro" in ctx) { cb?.({ ok: false, erro: ctx.erro }); return; }
      // P1: espectador é somente leitura — nenhuma mutação de mapa ou token
      if (ctx.papel === "espectador") { cb?.({ ok: false, erro: "Espectador não pode alterar a mesa" }); return; }
      if (ctx.papel !== "mestre") { cb?.({ ok: false, erro: "Somente o mestre altera o mapa" }); return; }
      if (ctx.sessao.status === "encerrada") { cb?.({ ok: false, erro: "Sessão encerrada" }); return; }
      await comLockVtt(async () => {
        // revalida dentro da seção crítica: membership/papel podem mudar durante a espera do lock
        const ctx = await resolverCtx(socket, sessionId);
        if ("erro" in ctx) { cb?.({ ok: false, erro: ctx.erro }); return; }
        if (ctx.papel !== "mestre") { cb?.({ ok: false, erro: "Somente o mestre altera o mapa" }); return; }
        if (ctx.sessao.status === "encerrada") { cb?.({ ok: false, erro: "Sessão encerrada" }); return; }
        const vtt = await lerVtt(sessionId);
        if (payload.acao === "remover") {
          vtt.mapa = null;
        } else if (payload.acao === "calibrar") {
          // Régua de distância (Issue #125): calibração da sessão gravada
          // em vtt_state.regua. `regua: null` remove a calibração; valor
          // presente precisa passar na validação estrita (unidade ≤24,
          // números finitos positivos). A medição nunca trafega — só a
          // configuração, que é compartilhada por definição.
          if (payload.regua === null) {
            vtt.regua = null;
          } else if (calibracaoValida(payload.regua)) {
            const c = payload.regua;
            vtt.regua = { unidade: c.unidade.trim(), distanciaReferencia: c.distanciaReferencia, valorReferencia: c.valorReferencia };
          } else {
            cb?.({ ok: false, erro: "Calibração da régua inválida" }); return;
          }
        } else if (payload.acao === "definir") {
          const m = payload.mapa;
          if (!m || typeof m.fileId !== "string" || !m.fileId || m.fileId.length > 100) {
            cb?.({ ok: false, erro: "Mapa inválido" }); return;
          }
          // o arquivo precisa existir na biblioteca DESTA campanha, ser imagem
          // aprovada e visível a todos os participantes (P3: visibility pública)
          const [arq] = await db.select({ id: files.id, mimeType: files.mimeType, fileName: files.fileName, status: files.status, visibility: files.visibility })
            .from(files)
            .where(and(eq(files.id, m.fileId), eq(files.campaignId, ctx.sessao.campaignId))).limit(1);
          if (!arq || arq.status !== "aprovado") { cb?.({ ok: false, erro: "Imagem de mapa não encontrada" }); return; }
          if (arq.visibility !== "publica") { cb?.({ ok: false, erro: "Mapa precisa ter visibilidade pública para todos os participantes" }); return; }
          const ehImagem = (arq.mimeType ?? "").startsWith("image/")
            || /\.(png|jpe?g|gif|webp|bmp|ico)$/i.test(arq.fileName);
          if (!ehImagem) { cb?.({ ok: false, erro: "O mapa precisa ser uma imagem" }); return; }
          // dimensões intrínsecas da imagem (Issue #125): só positivas e
          // finitas; par incompleto/inválido é descartado (tabuleiro cai
          // na geometria aproximada do cliente em vez de distorcer).
          const dimOk = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
          const lw = dimOk(m.largura) ? m.largura : undefined;
          const ht = dimOk(m.altura) ? m.altura : undefined;
          vtt.mapa = {
            fileId: m.fileId,
            nome: typeof m.nome === "string" ? m.nome.slice(0, 140) : "Mapa",
            ...(lw !== undefined && ht !== undefined ? { largura: lw, altura: ht } : {}),
          };
        } else {
          cb?.({ ok: false, erro: "Ação inválida" }); return;
        }
        if (JSON.stringify(vtt).length > VTT_MAX_BYTES) { cb?.({ ok: false, erro: "Estado da mesa excede o limite" }); return; }
        await pausaTesteEmit(JSON.stringify(payload));
        await db.update(sessions).set({ vttState: vtt as never, updatedAt: new Date() }).where(eq(sessions.id, sessionId));
        agendarAutosave(ctx.sessao.campaignId);
        // gancho determinístico PÓS-PRIMEIRA-GRAVAÇÃO: vttState persistido
        await pausaTesteEmit(JSON.stringify({ ...payload, fase: "pos-write" }));
        await emitirVtt(sessionId, vtt);
        cb?.({ ok: true, vtt: await vttParaUsuario(sessionId, vtt, ctx.papel, u!.id, ctx.membership.id) });
      });
    });

    /** mesa:vtt:token {sessionId, acao, token} — mestre tudo; jogador só move o próprio. */
    on(socket, "mesa:vtt:token", async (payload: {
      sessionId?: string; acao?: string;
      token?: Partial<TokenVtt> & { id?: string };
    }, cb?: (r: unknown) => void) => {
      const u = usuario();
      const sessionId = payload?.sessionId;
      if (!u || !sessionId) { cb?.({ ok: false, erro: "Não autenticado" }); return; }
      if (!consumirOuRecusar(socket, "vttToken", cb)) return;
      const ctx = await resolverCtx(socket, sessionId);
      if ("erro" in ctx) { cb?.({ ok: false, erro: ctx.erro }); return; }
      // P1: espectador é somente leitura — nenhuma mutação de mapa ou token
      if (ctx.papel === "espectador") { cb?.({ ok: false, erro: "Espectador não pode alterar a mesa" }); return; }
      if (ctx.sessao.status === "encerrada") { cb?.({ ok: false, erro: "Sessão encerrada" }); return; }
      await comLockVtt(async () => {
        // revalida dentro da seção crítica: membership/papel podem mudar durante a espera do lock
        const ctx = await resolverCtx(socket, sessionId);
        if ("erro" in ctx) { cb?.({ ok: false, erro: ctx.erro }); return; }
        if (ctx.papel === "espectador") { cb?.({ ok: false, erro: "Espectador não pode alterar a mesa" }); return; }
        if (ctx.sessao.status === "encerrada") { cb?.({ ok: false, erro: "Sessão encerrada" }); return; }
        const vtt = await lerVtt(sessionId);
        const t = payload.token ?? {};
        const acao = payload.acao;
        const ehMestre = ctx.papel === "mestre";
        const idx = typeof t.id === "string" ? vtt.tokens.findIndex((x) => x.id === t.id) : -1;
        const existente = idx >= 0 ? vtt.tokens[idx] : undefined;

        if (acao === "criar") {
          if (!ehMestre) { cb?.({ ok: false, erro: "Somente o mestre cria tokens" }); return; }
          // idempotência: se o cliente reenviou um criar com id já existente, não duplica
          if (typeof t.id === "string" && vtt.tokens.some((x) => x.id === t.id)) {
            cb?.({ ok: true, vtt: await vttParaUsuario(sessionId, vtt, ctx.papel, u.id, ctx.membership.id), idempotente: true }); return;
          }
          if (vtt.tokens.length >= VTT_MAX_TOKENS) { cb?.({ ok: false, erro: `Limite de ${VTT_MAX_TOKENS} tokens por sessão atingido` }); return; }
          if (!posicaoValida(t.x, t.y)) { cb?.({ ok: false, erro: "Posição inválida" }); return; }
          // P7: nome precisa ser string válida quando informado
          if (t.nome !== undefined && !nomeValido(t.nome)) { cb?.({ ok: false, erro: "Nome de token inválido" }); return; }
          const nome = t.nome === undefined ? "Token" : (t.nome as string).trim().slice(0, VTT_MAX_NOME);
          const cor = corValida(t.cor) ? t.cor : "#888888";
          // P4: vínculos coerentes — personagem e usuário precisam ser do mesmo dono
          const vinc = await validarVinculo(ctx.sessao.campaignId, t.userId, t.personagemId);
          if (!vinc.ok) { cb?.({ ok: false, erro: vinc.erro }); return; }
          // HP manual (F14): só existe em token SEM ficha; com ficha a
          // vida vem exclusivamente de vidaParaFicha — nunca misturar.
          let hpManual: TokenVtt["hpManual"];
          if (t.hpManual !== undefined) {
            if (vinc.personagemId) { cb?.({ ok: false, erro: "Token vinculado a ficha não aceita HP manual" }); return; }
            if (t.hpManual === null) { hpManual = null; }
            else {
              const hm = hpManualValido(t.hpManual);
              if (!hm) { cb?.({ ok: false, erro: "HP manual inválido" }); return; }
              hpManual = hm;
            }
          }
          const idToken = typeof t.id === "string" && /^[A-Za-z0-9-]{8,64}$/.test(t.id) ? t.id : randomUUID();
          // Token vinculado a NPC nasce oculto por padrão — o mestre
          // decide explicitamente quando exibir aos jogadores.
          const oculto = t.oculto !== undefined ? !!t.oculto : vinc.personagemNpc;
          const novo: TokenVtt = {
            id: idToken, nome, cor, x: t.x as number, y: t.y as number,
            userId: vinc.userId, personagemId: vinc.personagemId, ativo: t.ativo !== false,
            ...(oculto ? { oculto: true } : {}),
            ...(hpManual ? { hpManual } : {}),
          };
          vtt.tokens.push(novo);
        } else if (acao === "atualizar" || acao === "mover") {
          if (!existente) { cb?.({ ok: false, erro: "Token não encontrado" }); return; }
          if (!posicaoValida(t.x ?? existente.x, t.y ?? existente.y)) { cb?.({ ok: false, erro: "Posição inválida" }); return; }
          // "mover" é só posição — nunca mutação de HP, para qualquer papel.
          if (acao === "mover" && t.hpManual !== undefined) {
            cb?.({ ok: false, erro: "Mover não altera HP do token" }); return;
          }
          if (ehMestre) {
            if (t.nome !== undefined) {
              if (!nomeValido(t.nome)) { cb?.({ ok: false, erro: "Nome de token inválido" }); return; }
              existente.nome = t.nome.trim().slice(0, VTT_MAX_NOME);
            }
            if (t.cor !== undefined) {
              if (!corValida(t.cor)) { cb?.({ ok: false, erro: "Cor inválida" }); return; }
              existente.cor = t.cor;
            }
            if (t.ativo !== undefined) existente.ativo = !!t.ativo;
            if (t.oculto !== undefined) {
              if (t.oculto) existente.oculto = true; else delete existente.oculto;
            }
            if (t.userId !== undefined || t.personagemId !== undefined) {
              // P4: reatribuição valida coerência usuário×personagem.
              // Campos não enviados mantêm o vínculo atual.
              const novoUser = t.userId !== undefined ? t.userId : existente.userId;
              const novoPers = t.personagemId !== undefined ? t.personagemId : existente.personagemId;
              const vinc = await validarVinculo(ctx.sessao.campaignId, novoUser, novoPers);
              if (!vinc.ok) { cb?.({ ok: false, erro: vinc.erro }); return; }
              existente.userId = vinc.userId;
              existente.personagemId = vinc.personagemId;
              // Revincular a um NPC volta a ocultar por padrão (salvo
              // oculto explícito no mesmo payload).
              if (vinc.personagemNpc && t.oculto === undefined) existente.oculto = true;
            }
            // HP manual (F14): token com ficha nunca carrega hpManual —
            // vincular limpa na mesma mutação; desvincular não copia nada
            // (o mestre informa manualmente se quiser). Enviar hpManual
            // quando o estado final tem ficha é erro explícito — nunca
            // descarte silencioso.
            if (existente.personagemId) {
              if (t.hpManual !== undefined) {
                cb?.({ ok: false, erro: "Token vinculado a ficha não aceita HP manual" }); return;
              }
              delete existente.hpManual;
            } else if (t.hpManual !== undefined) {
              if (t.hpManual === null) {
                delete existente.hpManual;
              } else {
                const hm = hpManualValido(t.hpManual);
                if (!hm) { cb?.({ ok: false, erro: "HP manual inválido" }); return; }
                existente.hpManual = hm;
              }
            }
          } else {
            // jogador: somente posição do próprio token — nada mais.
            // hpManual é rejeitado explicitamente como em "mover" —
            // nunca ignorado silenciosamente.
            if (t.hpManual !== undefined) {
              cb?.({ ok: false, erro: "Jogador não altera HP do token" }); return;
            }
            if (!(await tokenPertenceAoUsuario(sessionId, existente, u.id))) {
              cb?.({ ok: false, erro: "Token não pertence a você" }); return;
            }
          }
          existente.x = t.x ?? existente.x;
          existente.y = t.y ?? existente.y;
        } else if (acao === "remover") {
          if (!ehMestre) { cb?.({ ok: false, erro: "Somente o mestre remove tokens" }); return; }
          if (!existente) { cb?.({ ok: false, erro: "Token não encontrado" }); return; }
          vtt.tokens.splice(idx, 1);
        } else {
          cb?.({ ok: false, erro: "Ação inválida" }); return;
        }
        if (JSON.stringify(vtt).length > VTT_MAX_BYTES) { cb?.({ ok: false, erro: "Estado da mesa excede o limite" }); return; }
        await pausaTesteEmit(JSON.stringify(payload));
        await db.update(sessions).set({ vttState: vtt as never, updatedAt: new Date() }).where(eq(sessions.id, sessionId));
        agendarAutosave(ctx.sessao.campaignId);
        // gancho determinístico PÓS-PRIMEIRA-GRAVAÇÃO: vttState persistido
        await pausaTesteEmit(JSON.stringify({ ...payload, fase: "pos-write" }));
        await emitirVtt(sessionId, vtt);
        cb?.({ ok: true, vtt: await vttParaUsuario(sessionId, vtt, ctx.papel, u.id, ctx.membership.id) });
      });
    });

    /**
     * mesa:vtt:nevoa {sessionId, acao, traco?} — somente mestre (Etapa 2).
     * acoes: "revelar" (traco {raioX,raioY,pontos[]} → id gerado no servidor),
     * "desfazer" (remove o último traço), "ocultarTudo" (ativa névoa sem
     * regiões), "revelarTudo" (desativa névoa; traços são preservados para
     * eventual reativação futura — a névoa desativada não os utiliza).
     */
    on(socket, "mesa:vtt:nevoa", async (payload: {
      sessionId?: string; acao?: string;
      traco?: { raioX?: number; raioY?: number; pontos?: { x: number; y: number }[] };
    }, cb?: (r: unknown) => void) => {
      const u = usuario();
      const sessionId = payload?.sessionId;
      if (!u || !sessionId) { cb?.({ ok: false, erro: "Não autenticado" }); return; }
      if (!consumirOuRecusar(socket, "vttNevoa", cb)) return;
      // Ordenação: a operação entra na fila VTT IMEDIATAMENTE, antes de
      // qualquer await. Como o transporte preserva a ordem por conexão,
      // uma sincronização posterior (mesa:vtt:nevoa:sincronizar) só
      // responde depois que esta operação terminar — nunca existe
      // mutação antiga pendente atrás de uma consulta de sincronização.
      await comLockVtt(async () => {
        // barreira determinística de teste (NODE_ENV=test apenas):
        // segura a operação DENTRO da seção crítica para provar que a
        // sincronização fica enfileirada atrás dela. Inerte em produção.
        if (process.env.NODE_ENV === "test") {
          const barreiraMs = Number(process.env.MESTRE_VTT_NEVOA_BARRIER_MS ?? 0);
          if (barreiraMs > 0) await new Promise((r) => setTimeout(r, barreiraMs));
        }
        // revalida dentro da seção crítica: membership/papel podem mudar durante a espera do lock
        const ctx = await resolverCtx(socket, sessionId);
        if ("erro" in ctx) { cb?.({ ok: false, erro: ctx.erro }); return; }
        if (ctx.papel !== "mestre") { cb?.({ ok: false, erro: "Somente o mestre pode alterar a névoa" }); return; }
        if (ctx.sessao.status === "encerrada") { cb?.({ ok: false, erro: "Sessão encerrada" }); return; }
        const vtt = await lerVtt(sessionId);
        if (!vtt.nevoa || typeof vtt.nevoa !== "object") vtt.nevoa = nevoaPadrao();
        const acao = payload.acao;
        if (acao === "revelar") {
          if (!vtt.nevoa.ativa) vtt.nevoa.ativa = true;
          const val = tracoRevelarValido(payload.traco);
          if (!val.ok) { cb?.({ ok: false, erro: val.erro }); return; }
          const totalAtual = vtt.nevoa.revelados.reduce((s, t) => s + t.pontos.length, 0);
          if (vtt.nevoa.revelados.length >= NEVOA_MAX_TRAÇOS) { cb?.({ ok: false, erro: `Limite de ${NEVOA_MAX_TRAÇOS} traços de névoa atingido` }); return; }
          if (totalAtual + val.traco.pontos.length > 1000) { cb?.({ ok: false, erro: "Limite de pontos de névoa atingido" }); return; }
          vtt.nevoa.revelados.push({ id: randomUUID(), ...val.traco });
        } else if (acao === "desfazer") {
          vtt.nevoa.revelados.pop();
        } else if (acao === "ocultarTudo") {
          vtt.nevoa = { ativa: true, revelados: [] };
        } else if (acao === "revelarTudo") {
          vtt.nevoa.ativa = false; // traços preservados; inertes enquanto desativada
        } else {
          cb?.({ ok: false, erro: "Ação inválida" }); return;
        }
        if (JSON.stringify(vtt).length > VTT_MAX_BYTES) { cb?.({ ok: false, erro: "Estado da mesa excede o limite" }); return; }
        await pausaTesteEmit(JSON.stringify(payload));
        await db.update(sessions).set({ vttState: vtt as never, updatedAt: new Date() }).where(eq(sessions.id, sessionId));
        agendarAutosave(ctx.sessao.campaignId);
        // gancho determinístico PÓS-PRIMEIRA-GRAVAÇÃO: vttState persistido
        await pausaTesteEmit(JSON.stringify({ ...payload, fase: "pos-write" }));
        await emitirVtt(sessionId, vtt);
        cb?.({ ok: true, vtt: await vttParaUsuario(sessionId, vtt, ctx.papel, u.id, ctx.membership.id) });
      });
    });

    /**
     * mesa:vtt:nevoa:sincronizar {sessionId} — leitura autoritativa e
     * ORDENADA da névoa. Entra em comLockVtt imediatamente ao ser
     * recebido (antes de qualquer await), na mesma fila das mutações:
     * como o transporte preserva a ordem por conexão, a resposta só é
     * produzida depois que toda operação de névoa já entregue ao
     * servidor tiver terminado — e reflete o estado pós-operações.
     * Não modifica o VTT nem permissões. Não aceita papel do cliente.
     */
    on(socket, "mesa:vtt:nevoa:sincronizar", async (payload: { sessionId?: string },
      cb?: (r: unknown) => void) => {
      const u = usuario();
      const sessionId = payload?.sessionId;
      if (!u || !sessionId) { cb?.({ ok: false, erro: "Não autenticado" }); return; }
      // compartilha o balde vttSync com mesa:vtt:sincronizar: a leitura
      // ordenada da névoa também faz releituras e consultas — sem cota,
      // um flood por socket esgota a fila VTT para todos os participantes.
      if (!consumirOuRecusar(socket, "vttSync", cb)) return;
      await comLockVtt(async () => {
        const ctx = await resolverCtx(socket, sessionId);
        if ("erro" in ctx) { cb?.({ ok: false, erro: ctx.erro }); return; }
        if (ctx.sessao.status === "encerrada") { cb?.({ ok: false, erro: "Sessão encerrada" }); return; }
        const vtt = await lerVtt(sessionId);
        // revalidação final após as leituras assíncronas: papel/membership
        // podem ter mudado durante lerVtt/donosDosTokens
        const ctxF = await resolverCtx(socket, sessionId);
        if ("erro" in ctxF) { cb?.({ ok: false, erro: ctxF.erro }); return; }
        if (ctxF.sessao.status === "encerrada") { cb?.({ ok: false, erro: "Sessão encerrada" }); return; }
        cb?.({ ok: true, papel: ctxF.papel, vtt: await vttParaUsuario(sessionId, vtt, ctxF.papel, u.id, ctxF.membership.id) });
      });
    });

    /**
     * mesa:vtt:sincronizar {sessionId} — releitura autoritativa do VTT
     * completo (mapa+tokens+névoa+vida) para o requisitante. Usado pelo
     * cliente quando personagens:atualizados/regras:atualizadas podem ter
     * alterado HP/vitalidade sem emitir mesa:vtt. Não modifica estado.
     */
    on(socket, "mesa:vtt:sincronizar", async (payload: { sessionId?: string },
      cb?: (r: unknown) => void) => {
      const u = usuario();
      const sessionId = payload?.sessionId;
      if (!u || !sessionId) { cb?.({ ok: false, erro: "Não autenticado" }); return; }
      // cota ANTES de comLockVtt/resolverCtx: a sincronização faz
      // releituras e consultas caras — sem limite, um flood por socket
      // esgota a fila VTT para todos os participantes.
      if (!consumirOuRecusar(socket, "vttSync", cb)) return;
      await comLockVtt(async () => {
        const ctx = await resolverCtx(socket, sessionId);
        if ("erro" in ctx) { cb?.({ ok: false, erro: ctx.erro }); return; }
        if (ctx.sessao.status === "encerrada") { cb?.({ ok: false, erro: "Sessão encerrada" }); return; }
        const vtt = await lerVtt(sessionId);
        const ctxF = await resolverCtx(socket, sessionId);
        if ("erro" in ctxF) { cb?.({ ok: false, erro: ctxF.erro }); return; }
        if (ctxF.sessao.status === "encerrada") { cb?.({ ok: false, erro: "Sessão encerrada" }); return; }
        cb?.({ ok: true, papel: ctxF.papel, vtt: await vttParaUsuario(sessionId, vtt, ctxF.papel, u.id, ctxF.membership.id) });
      });
    });

    // ---------- chat / declarações ----------
    on(socket, "mesa:mensagem", async (payload: {
      sessionId?: string; content?: string; clientId?: string;
      visibilidade?: "publica" | "privada" | "secreta"; destinatarioUserId?: string; tipo?: "texto" | "acao";
      speakerCharacterId?: string; speakerNarrator?: boolean; speakerNarratorGender?: "feminina" | "masculina";
    }, cb?: (r: unknown) => void) => {
      const u = usuario();
      if (!u || !payload?.sessionId || !payload.content?.trim()) { cb?.({ ok: false, erro: "Dados inválidos" }); return; }
      if (!consumirOuRecusar(socket, "chat", cb)) return;
      const ctx = await resolverCtx(socket, payload.sessionId);
      if ("erro" in ctx) { cb?.({ ok: false, erro: ctx.erro }); return; }
      // espectador só envia mensagem se o mestre concedeu a permissão individual
      if (ctx.papel === "espectador" && permissoesDe(ctx.membership).enviarMensagens !== true) {
        cb?.({ ok: false, erro: "Espectadores não podem enviar mensagens" }); return;
      }
      if (ctx.sessao.status === "encerrada") { cb?.({ ok: false, erro: "Sessão encerrada" }); return; }

      const vis = payload.visibilidade ?? "publica";
      // espectador só participa do chat público — nunca envia privada/secreta
      if (ctx.papel === "espectador" && vis !== "publica") {
        cb?.({ ok: false, erro: "Espectadores só podem enviar mensagens públicas" }); return;
      }
      let visibility = "publica";
      let recipients: string[] | undefined;
      if (vis === "secreta") {
        if (ctx.papel !== "mestre") { cb?.({ ok: false, erro: "Só o mestre envia mensagens secretas" }); return; }
        visibility = "mestre";
      } else if (vis === "privada") {
        if (!payload.destinatarioUserId) { cb?.({ ok: false, erro: "Destinatário obrigatório" }); return; }
        // destinatário precisa ser membro ativo da campanha
        const [dm] = await db.select({ id: memberships.id }).from(memberships)
          .where(and(eq(memberships.campaignId, ctx.sessao.campaignId), eq(memberships.userId, payload.destinatarioUserId), eq(memberships.status, "ativo"))).limit(1);
        if (!dm) { cb?.({ ok: false, erro: "Destinatário inválido" }); return; }
        visibility = "privada";
        recipients = [payload.destinatarioUserId];
      }

      let speakerCharacterId: string | null = null;
      let speakerName: string | null = null;
      let speakerGender: "feminina" | "masculina" | null = null;
      if (payload.speakerNarrator === true) {
        if (ctx.papel !== "mestre" || payload.speakerCharacterId) {
          cb?.({ ok: false, erro: "Somente o mestre pode falar como narrador" }); return;
        }
        if (payload.speakerNarratorGender !== "feminina" && payload.speakerNarratorGender !== "masculina") {
          cb?.({ ok: false, erro: "Selecione a voz do narrador" }); return;
        }
        speakerName = "Narrador";
        speakerGender = payload.speakerNarratorGender;
      } else if (payload.speakerCharacterId) {
        const [personagem] = await db.select().from(characters)
          .where(and(eq(characters.id, payload.speakerCharacterId), eq(characters.campaignId, ctx.sessao.campaignId)))
          .limit(1);
        if (!personagem || personagem.status === "arquivado") {
          cb?.({ ok: false, erro: "Personagem de fala não encontrado ou arquivado" }); return;
        }
        if (ctx.papel !== "mestre" && (ctx.papel !== "jogador" || personagem.isNpc || personagem.membershipId !== ctx.membership.id)) {
          cb?.({ ok: false, erro: "Você não pode falar como este personagem" }); return;
        }
        speakerCharacterId = personagem.id;
        speakerName = personagem.name;
        if (personagem.templateVersionId) {
          const [versao] = await db.select({ structure: sheetVersions.structure })
            .from(sheetVersions).where(eq(sheetVersions.id, personagem.templateVersionId)).limit(1);
          speakerGender = inferirGeneroVozDaFicha(versao?.structure, personagem.data);
        }
      } else if (payload.speakerNarratorGender !== undefined) {
        cb?.({ ok: false, erro: "Gênero de narrador sem identidade de narrador" }); return;
      }

      const msg = await registrarChat(io, {
        campaignId: ctx.sessao.campaignId, sessionId: ctx.sessao.id, authorId: u.id,
        kind: payload.tipo === "acao" ? "acao" : "texto",
        content: payload.content.trim().slice(0, 4000),
        visibility, recipients, clientId: payload.clientId,
        speakerCharacterId, speakerName, speakerGender,
      });
      cb?.({ ok: true, id: msg?.id });
    });

    // ---------- solicitações de teste (mestre) ----------
    // Contrato mínimo de skillRef para testes SEM campoId: apenas
    // {rotulo?, nome?} string curtas — qualquer outra forma é descartada
    // (null). Com campoId, a referência vem da estrutura validada e o
    // objeto do cliente nunca é aceito como substituto.
    const skillRefManual = (v: unknown): { rotulo?: string; nome?: string } | null => {
      if (v == null || typeof v !== "object" || Array.isArray(v)) return null;
      const o = v as Record<string, unknown>;
      const out: { rotulo?: string; nome?: string } = {};
      if (typeof o.rotulo === "string" && o.rotulo.length <= 160) out.rotulo = o.rotulo;
      if (typeof o.nome === "string" && o.nome.length <= 160) out.nome = o.nome;
      return Object.keys(out).length ? out : null;
    };
    // Metadados de exibição do campo de teste (Issue #147): derivados
    // APENAS do skillRef já validado/persistido — nunca do payload do
    // cliente. Campos ausentes ou de tipo inesperado são omitidos.
    const campoDoSkillRef = (ref: unknown): Record<string, string> | null => {
      if (ref == null || typeof ref !== "object" || Array.isArray(ref)) return null;
      const o = ref as Record<string, unknown>;
      const out: Record<string, string> = {};
      for (const k of ["campoId", "rotulo", "campoRotulo", "tipo", "semantico", "categoria", "secao"] as const) {
        const v = o[k];
        if (typeof v === "string" && v.length <= 200) out[k] = v;
      }
      return Object.keys(out).length ? out : null;
    };
    on(socket, "mesa:teste:pedir", async (payload: {
      sessionId?: string; characterId?: string; encontroId?: string; rotulo?: string;
      campoId?: string; elementoKey?: string; skillRef?: unknown; bonus?: number; malus?: number;
      dadosLados?: number; dadosCount?: number; minimo?: number;
      visibilidade?: "publica" | "privada"; requestId?: string;
      acao?: string; acaoCategoria?: string; oponenteRef?: string;
    }, cb?: (r: unknown) => void) => {
      const u = usuario();
      if (!u || !payload?.sessionId || !payload.characterId) { cb?.({ ok: false, erro: "Dados inválidos" }); return; }
      if (!consumirOuRecusar(socket, "testePedir", cb)) return;
      const ctx = await resolverCtx(socket, payload.sessionId);
      if ("erro" in ctx) { cb?.({ ok: false, erro: ctx.erro }); return; }
      // TEST-1 (L1): jogador declara a própria ação — capacidade real da
      // ficha obrigatória, campos mecânicos proibidos, visibilidade
      // pública fixa e personagem da própria membership. Espectador
      // segue sem solicitar testes.
      if (ctx.papel !== "mestre" && ctx.papel !== "jogador") { cb?.({ ok: false, erro: "Só mestre ou jogador solicitam testes" }); return; }
      const ehPedidoJogador = ctx.papel === "jogador";
      // validação runtime: o tipo TypeScript não protege contra valores
      // arbitrários — somente campo AUSENTE (undefined) assume o padrão
      // "publica"; null, "", "mestre", "secreta", desconhecidos, números
      // e objetos são rejeitados SEM gravar/emitir nada
      const visReq = payload.visibilidade === undefined ? "publica" : payload.visibilidade;
      if (visReq !== "publica" && visReq !== "privada") {
        cb?.({ ok: false, erro: "Visibilidade inválida" });
        return;
      }

      const [char] = await db.select().from(characters).where(and(eq(characters.id, payload.characterId), eq(characters.campaignId, ctx.sessao.campaignId))).limit(1);
      if (!char) { cb?.({ ok: false, erro: "Personagem não encontrado" }); return; }
      // Personagem arquivado não participa de novos testes — o histórico
      // de testes já realizados permanece intacto.
      if (char.status === "arquivado") { cb?.({ ok: false, erro: "Personagem arquivado — restaure-o para criar novos testes" }); return; }
      const [membroDono] = await db.select().from(memberships).where(eq(memberships.id, char.membershipId)).limit(1);
      if (!membroDono) { cb?.({ ok: false, erro: "Dono não encontrado" }); return; }

      // ---------- TEST-1 — contexto de ação e restrições por papel ----------
      // `acao` é o rótulo narrativo da tentativa; `acaoCategoria` usa o
      // seed canônico (ruleset pode estender depois — nunca catálogo no
      // cliente). `oponenteRef` vincula disputa (testId de outro teste
      // pendente da mesma sessão) — somente o mestre monta confrontos.
      const acaoTxt = typeof payload.acao === "string" ? payload.acao.trim().slice(0, 200) : "";
      const acaoCategoriaTxt = typeof payload.acaoCategoria === "string" ? payload.acaoCategoria.trim() : "";
      if (acaoCategoriaTxt && !(CATEGORIAS_ACAO_D10 as readonly string[]).includes(acaoCategoriaTxt)) {
        cb?.({ ok: false, erro: "Categoria de ação inválida" });
        return;
      }
      if (payload.encontroId !== undefined) {
        if (typeof payload.encontroId !== "string" || !payload.encontroId.trim()
          || !acaoTxt || acaoCategoriaTxt === "combate") {
          cb?.({ ok: false, erro: "Vínculo de combate exige encontro e uma ação D10 não ofensiva declarada" });
          return;
        }
      }
      if (ehPedidoJogador) {
        // somente o próprio personagem — NPC/alheio nunca é declarado
        // por jogador (capacidade tem que ser da ficha dele)
        if (char.membershipId !== ctx.membership.id) {
          cb?.({ ok: false, erro: "Ação só pode ser declarada para o próprio personagem" });
          return;
        }
        // capacidade real da ficha é obrigatória — sem campoId/elemento
        // não há o que testar (skillRef manual é exclusivo do mestre)
        if (!payload.campoId) {
          cb?.({ ok: false, erro: "Ação exige uma capacidade da ficha (campoId)" });
          return;
        }
        if (!acaoTxt) {
          cb?.({ ok: false, erro: "Ação declarada é obrigatória" });
          return;
        }
        // mecânica é do servidor/mestre: dificuldade, pool, dados e
        // disputa NUNCA vêm do cliente; visibilidade é pública fixa
        const proibido =
          payload.minimo !== undefined || payload.bonus !== undefined ||
          payload.malus !== undefined || payload.dadosLados !== undefined ||
          payload.dadosCount !== undefined || payload.skillRef !== undefined ||
          payload.oponenteRef !== undefined ||
          (payload.visibilidade !== undefined && payload.visibilidade !== "publica");
        if (proibido) {
          cb?.({ ok: false, erro: "Campos de mecânica não podem ser enviados pelo jogador" });
          return;
        }
      } else {
        if (acaoTxt.length > 200) { cb?.({ ok: false, erro: "Ação muito longa" }); return; }
        if (payload.oponenteRef !== undefined && typeof payload.oponenteRef !== "string") {
          cb?.({ ok: false, erro: "Oponente inválido" }); return;
        }
      }

      // dados calculados no servidor: campoId → valor numérico da ficha; senão dadosCount explícito.
      // Testes de ficha (atributo/habilidade/ataque) são sempre D10 — o cliente não escolhe o dado.
      const dadosLados = payload.campoId ? 10 : (LADOS_VALIDOS.has(payload.dadosLados ?? 0) ? payload.dadosLados! : 20);
      if (payload.encontroId && dadosLados !== 10) {
        cb?.({ ok: false, erro: "Ações vinculadas ao combate precisam usar o resolvedor D10" });
        return;
      }
      const dadosFicha = (char.data ?? {}) as Record<string, unknown>;
      let valorCampo: number | null = null;
      // Rótulo de exibição autoritativo: com campoId válido, o nome do
      // campo/elemento vem da ESTRUTURA persistida — um rótulo forjado no
      // payload não pode renomear o que o jogador vai ver no desafio.
      let rotuloExibicao: string | null = null;
      let elementoTeste: { key: string; nome: string } | null = null;
      let campoSel: CampoDef | undefined;
      // Estrutura validada da ficha — reutilizada para derivar seção/tipo
      // do campo no skillRef enriquecido (Issue #147).
      let estruturaValida: EstruturaFicha | null = null;
      let campoInfo: Record<string, unknown> | null = null;
      // Regras da campanha carregadas sob demanda — somente quando o
      // campo é ligado a Poder E Sangue está habilitado (R6.2 P2:
      // validação de posse/key do Poder antes do INSERT).
      // P2 refresh: falha de carga ≠ Sangue desabilitado — `falhou`
      // distingue "ruleset inacessível" (fail-closed) de "config
      // confirmadamente sem Sangue" (legado).
      let regrasPedir: RegrasCampanha | null | undefined;
      let regrasPedirFalhou = false;
      const carregarRegrasPedir = async () => {
        if (regrasPedir === undefined) {
          try { regrasPedir = await carregarRegras(ctx.sessao.campaignId); }
          catch { regrasPedir = null; regrasPedirFalhou = true; }
        }
        return regrasPedir;
      };
      // Guard comum: campo ligado a Poder exige ruleset legível; só
      // pula a validação quando a carga CONFIRMA habilitado !== true.
      const validarPoderSeHabilitado = async (): Promise<"ok" | "legado" | "rejeita"> => {
        const regras = await carregarRegrasPedir();
        if (regrasPedirFalhou || !regras) return "rejeita";
        return regras.config.sangue?.habilitado === true ? "ok" : "legado";
      };
      const rejeitarCampo = (motivo: string, detalhe?: string) => {
        console.warn(`[mesa] teste:pedir rejeitado — ${motivo}${detalhe ? ` (${detalhe})` : ""} (campoId=${payload.campoId}, elemento=${payload.elementoKey ?? "-"}, personagem=${char.id}, versao=${char.templateVersionId ?? "nenhuma"})`);
        cb?.({ ok: false, erro: "Campo não é elegível para teste" });
      };
      // Elegibilidade do campo de teste: com campoId, a estrutura publicada
      // da ficha é obrigatória e precisa passar no parse — sem ela não há
      // como provar elegibilidade, então a solicitação é rejeitada (o
      // cliente nunca é fonte de confiança para validar o próprio campo).
      if (payload.campoId) {
        if (!char.templateVersionId) {
          rejeitarCampo("personagem sem versão de ficha");
          return;
        }
        const [ver] = await db.select().from(sheetVersions).where(eq(sheetVersions.id, char.templateVersionId)).limit(1);
        if (!ver) {
          rejeitarCampo("versão de ficha não encontrada");
          return;
        }
        const parse = estruturaFichaSchema.safeParse(ver.structure);
        if (!parse.success) {
          rejeitarCampo(`estrutura inválida (${parse.error.issues.length} problema(s) de schema)`);
          return;
        }
        estruturaValida = parse.data;
        campoSel = mapaCampos(parse.data).get(payload.campoId);
        if (!campoSel) {
          rejeitarCampo("campo não elegível");
          return;
        }
        if (campoSel.tipo === "selecao_nivel") {
          // Desafio por ELEMENTO: o mestre escolhe um item da lista (ex.:
          // "Computador") e o nível individual dele define os dados
          // positivos. O campo inteiro nunca vira um número.
          if (!campoElegivelParaTesteNivel(campoSel)) {
            rejeitarCampo("campo não elegível");
            return;
          }
          // a chave é comparada com o valor persistido na ficha — espaços
          // fazem parte da identidade do elemento e nunca são removidos
          const key = typeof payload.elementoKey === "string" ? payload.elementoKey : "";
          const lista = Array.isArray(dadosFicha[campoSel.id]) ? (dadosFicha[campoSel.id] as { key?: unknown; nivel?: unknown }[]) : [];
          const item = key ? lista.find((i) => i && typeof i === "object" && i.key === key) : undefined;
          const nivel = item && typeof item.nivel === "number" && Number.isFinite(item.nivel) ? item.nivel : null;
          // R6.2 P2: campo ligado a Poder + Sangue habilitado → a key
          // precisa existir na ficha com nível inteiro 1..5 (contrato
          // selecao_nivel — frações não são nível de lista) E no
          // ruleset ativo como kind="poder". Recusa ANTES do INSERT.
          const ehPoderSel = campoSel.regraKind === "poder" || campoSel.regra?.kind === "poder";
          if (ehPoderSel) {
            const modo = await validarPoderSeHabilitado();
            if (modo === "rejeita") {
              rejeitarCampo("ruleset indisponível para validar Poder");
              return;
            }
            if (modo === "ok") {
              const regras = regrasPedir!;
              const keyNoRuleset = !!key && regras.elementos.has(`poder:${key}`);
              const nivelOk = typeof nivel === "number" && Number.isInteger(nivel) && nivel >= 1 && nivel <= 5;
              if (!keyNoRuleset || !nivelOk) {
                rejeitarCampo("poder sem nível/key válida no ruleset");
                return;
              }
            }
          }
          if (!key || nivel === null || nivel < 1) {
            rejeitarCampo("elemento sem nível na ficha");
            return;
          }
          valorCampo = nivel;
          elementoTeste = { key, nome: await nomeElementoTeste(campoSel, key, ctx.sessao.campaignId) };
          rotuloExibicao = elementoTeste.nome;
        } else {
          if (!campoElegivelParaTeste(campoSel)) {
            rejeitarCampo("campo não elegível");
            return;
          }
          const v = dadosFicha[campoSel.id];
          if (typeof v !== "number" || !Number.isFinite(v)) {
            // campo elegível mas sem valor numérico persistido — nunca
            // cair no dadosCount do cliente como fallback
            rejeitarCampo("campo sem valor numérico na ficha");
            return;
          }
          // R6.2 P2: campo escalar vinculado a Poder (regra.kind=
          // "poder" + regra.key) + Sangue habilitado → a key derivada
          // do vínculo precisa existir no ruleset ativo e o valor
          // precisa ser número finito > 0 (0.5 é nível válido —
          // convenção nivelNoVinculo; 0/negativo = não adquirido).
          const ehPoderEsc = campoSel.regraKind === "poder" || campoSel.regra?.kind === "poder";
          if (ehPoderEsc) {
            const modo = await validarPoderSeHabilitado();
            if (modo === "rejeita") {
              rejeitarCampo("ruleset indisponível para validar Poder");
              return;
            }
            if (modo === "ok") {
              const regras = regrasPedir!;
              const keyRegra = campoSel.regra?.kind === "poder" ? campoSel.regra.key : "";
              const keyNoRuleset = !!keyRegra && regras.elementos.has(`poder:${keyRegra}`);
              if (!keyNoRuleset || !(v > 0)) {
                rejeitarCampo("poder sem nível/key válida no ruleset");
                return;
              }
            }
          }
          valorCampo = v;
          rotuloExibicao = campoSel.label;
        }
        // Seção que contém o campo (estrutura já validada) — exibição
        // no histórico; derivada no servidor, nunca do cliente.
        const secao = estruturaValida?.secoes.find((sec) =>
          sec.campos.some((c) => c.id === payload.campoId)
        )?.titulo ?? null;
        campoInfo = {
          campoId: payload.campoId,
          rotulo: campoSel!.label,
          tipo: campoSel!.tipo,
          semantico: campoSel!.semantico,
          ...(campoSel!.categoria ? { categoria: campoSel!.categoria } : {}),
          ...(secao ? { secao } : {}),
        };
      }
      // Referência autoritativa ÚNICA do desafio: com campoId validado,
      // campoId + label reais da estrutura persistida (enriquecido com
      // tipo/semântica/categoria/seção); sem campoId, só o contrato
      // mínimo — objetos arbitrários do cliente nunca chegam à
      // persistência, ao evento nem ao chat.
      const skillRefFinal: unknown = payload.campoId
        ? elementoTeste
          ? { ...(campoInfo ?? {}), campoId: payload.campoId, rotulo: rotuloExibicao, elementoKey: elementoTeste.key, campoRotulo: campoSel?.label }
          : (campoInfo ?? { campoId: payload.campoId, rotulo: rotuloExibicao })
        : skillRefManual(payload.skillRef);
      // O +1 de Lobisomem é regra do servidor, derivada da natureza
      // resolvida pela configuração oficial da campanha. Para desafios
      // sem campoId (Mestre seleciona dadosCount), carrega a estrutura
      // publicada apenas para resolver a natureza; falha/ausência = sem bônus.
      let estruturaNatureza = estruturaValida;
      const regrasNatureza = await carregarRegrasPedir();
      if (!estruturaNatureza && char.templateVersionId && regrasNatureza && !regrasPedirFalhou) {
        const [versaoNatureza] = await db.select({ structure: sheetVersions.structure })
          .from(sheetVersions).where(eq(sheetVersions.id, char.templateVersionId)).limit(1);
        const parseNatureza = versaoNatureza ? estruturaFichaSchema.safeParse(versaoNatureza.structure) : null;
        if (parseNatureza?.success) estruturaNatureza = parseNatureza.data;
      }
      const bonusEspecie = estruturaNatureza && regrasNatureza && !regrasPedirFalhou
        ? bonusTestesLobisomem(estruturaNatureza, dadosFicha, regrasNatureza.config.sangue)
        : 0;
      // Pool total: bônus de espécie entra uma única vez nos dados positivos.
      // Não persiste identidade/razão do bônus nem expõe metadado sobrenatural.
      const positivos = Math.round((valorCampo ?? payload.dadosCount ?? 1) + (payload.bonus ?? 0) + bonusEspecie);
      const negativos = Math.max(0, Math.round(payload.malus ?? 0));
      let count = Math.min(Math.max(0, positivos - negativos), 30);

      // Vínculo de disputa (TEST-1): oponente = teste PENDENTE da mesma
      // sessão/campanha, personagem diferente, ainda sem vínculo — o
      // par é resolvido junto na rolagem (re-rolagem integral em empate).
      let oponenteRefFinal: string | null = null;
      if (!ehPedidoJogador && typeof payload.oponenteRef === "string" && payload.oponenteRef) {
        // disputa é mecânica D10 — fora dela não há classes para resolver
        if (dadosLados !== 10) {
          cb?.({ ok: false, erro: "Disputa exige testes D10" });
          return;
        }
        const [opp] = await db.select().from(tests)
          .where(and(eq(tests.id, payload.oponenteRef), eq(tests.campaignId, ctx.sessao.campaignId), eq(tests.sessionId, ctx.sessao.id)))
          .limit(1);
        if (!opp || opp.status !== "pendente" || opp.characterId === char.id || opp.oponenteRef || opp.diceSides !== 10) {
          cb?.({ ok: false, erro: "Oponente inválido para disputa" });
          return;
        }
        oponenteRefFinal = opp.id;
      }

      // pausa determinística (teste) + revalidação da barreira após a
      // autorização e antes da mutação — operação em voo é cancelada
      await pausaTesteEmit(JSON.stringify(payload));
      const id = payload.requestId ?? randomUUID();
      const agora = new Date();
      const modifiersBase = { bonus: payload.bonus ?? 0, malus: negativos, valorCampo, positivos };
      try {
        if (payload.encontroId) {
          db.transaction((tx) => {
            const [encontro] = tx.select().from(combatEncounters).where(and(
              eq(combatEncounters.id, payload.encontroId!),
              eq(combatEncounters.campaignId, ctx.sessao.campaignId),
            )).limit(1).all();
            if (!encontro || encontro.estado !== "ativo") throw new Error("encontro_nao_ativo");
            const participantes = Array.isArray(encontro.participantes)
              ? encontro.participantes as { atorId?: string; tipo?: string; refId?: string; characterId?: string }[] : [];
            const dataAtual = encontro.data && typeof encontro.data === "object" && !Array.isArray(encontro.data)
              ? encontro.data as Record<string, unknown> : {};
            const identidadesXp = dataAtual.__xpPersonagens && typeof dataAtual.__xpPersonagens === "object"
              && !Array.isArray(dataAtual.__xpPersonagens)
              ? dataAtual.__xpPersonagens as Record<string, unknown> : {};
            const participante = participantes.find((p) => {
              if (p.tipo === "npc") return p.refId === char.id && p.atorId === "npc:" + char.id;
              if (p.tipo !== "jogador" || p.refId !== char.membershipId) return false;
              if (p.characterId) return p.characterId === char.id;
              if (typeof p.atorId !== "string") return false;
              const characterIdCongelado = identidadesXp[p.atorId];
              if (characterIdCongelado === char.id) return true;
              return p.atorId === char.membershipId && characterIdCongelado === undefined;
            });
            if (!participante || typeof participante.atorId !== "string") throw new Error("personagem_fora_do_encontro");
            if (ctx.papel === "jogador" && (participante.tipo !== "jogador" || participante.refId !== ctx.membership.id)) {
              throw new Error("personagem_nao_pertence_ao_jogador");
            }
            const ordem = Array.isArray(encontro.ordem) ? encontro.ordem : [];
            if (!Number.isSafeInteger(encontro.atual) || ordem[encontro.atual!] !== participante.atorId) {
              throw new Error("nao_e_a_vez_do_personagem");
            }
            const econAtual = dataAtual.economia && typeof dataAtual.economia === "object" && !Array.isArray(dataAtual.economia)
              ? dataAtual.economia as Record<string, unknown> : {};
            const porAtorAtual = econAtual.rodada === encontro.rodada
              && econAtual.porAtor && typeof econAtual.porAtor === "object" && !Array.isArray(econAtual.porAtor)
              ? econAtual.porAtor as Record<string, Record<string, unknown>> : {};
            const uso = porAtorAtual[participante.atorId] ?? {};
            if (uso.acao === true) throw new Error("acao_ja_utilizada_nesta_rodada");
            const porAtor = { ...porAtorAtual, [participante.atorId]: { ...uso, acao: true } };
            const requestIdAcao = "teste:" + encontro.id + ":" + id;
            const categoria = acaoCategoriaTxt || "outro";
            const payloadHashAcao = createHash("sha256").update(JSON.stringify({
              encontroId: encontro.id, testId: id, atorId: participante.atorId,
              characterId: char.id, rodada: encontro.rodada, categoria, acao: acaoTxt,
            })).digest("hex");
            const metadadosXp = {
              encontroId: encontro.id, requestId: requestIdAcao, hash: payloadHashAcao,
              atorId: participante.atorId, rodada: encontro.rodada,
            };
            const acoesAnteriores = Array.isArray(dataAtual.acoes) ? dataAtual.acoes : [];
            const acaoExistente = acoesAnteriores.find((valor) =>
              valor && typeof valor === "object" && !Array.isArray(valor)
              && (valor as Record<string, unknown>).requestId === requestIdAcao,
            ) as Record<string, unknown> | undefined;
            if (acaoExistente && acaoExistente.hash !== payloadHashAcao) {
              throw new Error("request_id_acao_divergente");
            }
            if (acaoExistente) throw new Error("acao_ja_registrada");
            tx.insert(tests).values({
              id, campaignId: ctx.sessao.campaignId, sessionId: ctx.sessao.id,
              characterId: char.id, requestedBy: u.id,
              skillRef: skillRefFinal as never,
              modifiers: { ...modifiersBase, __xpCombate: metadadosXp } as never,
              diceCount: count, diceSides: dadosLados,
              target: payload.minimo ?? null,
              status: "pendente",
              visibility: visReq,
              requestId: payload.requestId ?? null,
              acao: acaoTxt,
              acaoCategoria: categoria,
              oponenteRef: oponenteRefFinal,
              createdAt: agora, updatedAt: agora,
            }).run();
            const acaoCombate = {
              requestId: requestIdAcao, hash: payloadHashAcao,
              atorId: participante.atorId, characterId: char.id,
              tipo: "teste", testId: id, categoria, acao: acaoTxt,
              estado: "pendente", faixa: null, sangueGasto: 0,
              rodada: encontro.rodada, em: agora.toISOString(),
            };
            tx.update(combatEncounters).set({
              data: { ...dataAtual, economia: { rodada: encontro.rodada, porAtor }, acoes: [...acoesAnteriores, acaoCombate] },
              updatedAt: agora,
            }).where(eq(combatEncounters.id, encontro.id)).run();
          });
        } else {
          await db.insert(tests).values({
            id, campaignId: ctx.sessao.campaignId, sessionId: ctx.sessao.id,
            characterId: char.id, requestedBy: u.id,
            skillRef: skillRefFinal as never,
            modifiers: modifiersBase as never,
            diceCount: count, diceSides: dadosLados,
            target: payload.minimo ?? null,
            status: "pendente",
            visibility: visReq,
            requestId: payload.requestId ?? null,
            acao: acaoTxt || null,
            acaoCategoria: acaoCategoriaTxt || null,
            oponenteRef: oponenteRefFinal,
            createdAt: agora, updatedAt: agora,
          });
        }
      } catch (e) {
        if (String(e).includes("UNIQUE") && payload.requestId) {
          const [ex] = await db.select().from(tests).where(and(eq(tests.campaignId, ctx.sessao.campaignId), eq(tests.requestId, payload.requestId))).limit(1);
          cb?.({ ok: true, id: ex?.id, duplicado: true });
          return;
        }
        const motivo = e instanceof Error ? e.message : "";
        if (["encontro_nao_ativo", "personagem_fora_do_encontro", "personagem_nao_pertence_ao_jogador",
          "nao_e_a_vez_do_personagem", "acao_ja_utilizada_nesta_rodada", "request_id_acao_divergente", "acao_ja_registrada"].includes(motivo)) {
          cb?.({ ok: false, erro: motivo });
          return;
        }
        throw e;
      }

      // gancho determinístico PÓS-PRIMEIRA-GRAVAÇÃO: tests já foi
      // inserido — o lease do handler cobre até as emissões finais
      await pausaTesteEmit(JSON.stringify({ ...payload, fase: "pos-write" }));

      // notifica: sala recebe versão pública; dono recebe completa (com alvo se privada)
      const nomeChar = char.name;
      const nomeAutor = await nomeUsuario(u.id);
      const pool = { positivos, negativos, dadosLados };
      const publico = {
        id, sessionId: ctx.sessao.id, characterId: char.id, characterName: nomeChar,
        requestedByName: nomeAutor, rotulo: rotuloExibicao ?? payload.rotulo ?? null,
        skillRef: skillRefFinal, // referência autoritativa; mínimo NÃO vai
        status: "pendente", createdAt: agora,
        acao: acaoTxt || null, acaoCategoria: acaoCategoriaTxt || null,
        oponenteRef: oponenteRefFinal,
        // visibilidade explícita e coerente em TODOS os payloads —
        // o cliente nunca precisa adivinhar o contrato
        visibility: visReq,
      };
      // Dificuldade (`alvo`) é reservada ao mestre: cada audiência recebe
      // um objeto PRÓPRIO — o payload do dono/jogador nunca carrega o
      // campo, nem por spread acidental do objeto administrativo.
      const dadosTeste = { lados: dadosLados, count };
      if (visReq === "privada") {
        // privada: dono recebe os dados do próprio teste SEM alvo;
        // mestres ATUAIS recebem a versão administrativa com alvo
        const payloadDono = { ...publico, dados: dadosTeste, pool, privado: true };
        await emitirPrivadoCampanha(ctx.sessao.campaignId, [membroDono.userId], "mesa:teste", payloadDono);
        const mestresPriv = await mestresDaCampanha(ctx.sessao.campaignId);
        await emitirPrivadoCampanha(ctx.sessao.campaignId, mestresPriv, "mesa:teste", { ...payloadDono, alvo: payload.minimo ?? null }, ["mestre"]);
      } else {
        // pública: sala e dono recebem sem alvo; mestres recebem a
        // versão administrativa com alvo via canal privado
        io.to(`sessao:${ctx.sessao.id}`).emit("mesa:teste", { ...publico, dados: dadosTeste, pool });
        io.to(`usuario:${membroDono.userId}`).emit("mesa:teste", {
          ...publico, dados: dadosTeste, pool, privado: false,
        });
        const mestresPub = await mestresDaCampanha(ctx.sessao.campaignId);
        await emitirPrivadoCampanha(ctx.sessao.campaignId, mestresPub, "mesa:teste", {
          ...publico, alvo: payload.minimo ?? null, dados: dadosTeste, pool, privado: false,
        }, ["mestre"]);
      }
      // mesa:teste:detalhe carrega o ALVO (dificuldade reservada):
      // NUNCA vai à sala coletiva e NÃO vai ao dono — o evento não tem
      // consumidor no frontend para jogadores; somente mestres atuais,
      // via canal privado usuario:* com visibilidade explícita.
      const mestresDet = await mestresDaCampanha(ctx.sessao.campaignId);
      await emitirPrivadoCampanha(ctx.sessao.campaignId, mestresDet, "mesa:teste:detalhe", {
        id, alvo: payload.minimo ?? null,
        dados: dadosTeste, pool,
        visibility: "privada",
      }, ["mestre"]);

      await registrarChat(io, {
        campaignId: ctx.sessao.campaignId, sessionId: ctx.sessao.id, authorId: u.id,
        kind: "teste", content: acaoTxt
          ? `${nomeAutor} declarou ação para ${nomeChar}: "${acaoTxt}"${(rotuloExibicao ?? payload.rotulo) ? ` (${rotuloExibicao ?? payload.rotulo})` : ""}`
          : `${nomeAutor} solicitou teste para ${nomeChar}${(rotuloExibicao ?? payload.rotulo) ? ` (${rotuloExibicao ?? payload.rotulo})` : ""}`,
        visibility: visReq,
        recipients: visReq === "privada" ? [membroDono.userId] : undefined,
      });
      cb?.({ ok: true, id });
    });

    // ---------- rolar teste pendente (dono do personagem ou mestre) ----------
    on(socket, "mesa:teste:rolar", async (payload: { testId?: string; requestId?: string }, cb?: (r: unknown) => void) => {
      const u = usuario();
      if (!u || !payload?.testId) { cb?.({ ok: false, erro: "Dados inválidos" }); return; }
      if (!consumirOuRecusar(socket, "testeRolar", cb)) return;
      // leitura inicial APENAS para localizar a sessão/lease: o registro
      // completo é RELIDO sob o lease — um teste lido antes de uma
      // restauração nunca é usado como fonte de dados para a escrita
      const [ref] = await db.select({ sessionId: tests.sessionId }).from(tests).where(eq(tests.id, payload.testId)).limit(1);
      if (!ref?.sessionId) { cb?.({ ok: false, erro: "Teste não encontrado" }); return; }
      const ctx = await resolverCtx(socket, ref.sessionId);
      if ("erro" in ctx) { cb?.({ ok: false, erro: ctx.erro }); return; }
      const [teste] = await db.select().from(tests).where(eq(tests.id, payload.testId)).limit(1);
      if (!teste || !teste.sessionId || teste.sessionId !== ref.sessionId) { cb?.({ ok: false, erro: "Teste não encontrado" }); return; }
      const [char] = await db.select().from(characters).where(eq(characters.id, teste.characterId)).limit(1);
      const [membroDono] = char ? await db.select().from(memberships).where(eq(memberships.id, char.membershipId)).limit(1) : [null];
      const ehDono = membroDono?.userId === u.id;
      if (ctx.papel !== "mestre" && !ehDono) { cb?.({ ok: false, erro: "Só o dono do personagem ou o mestre rolam" }); return; }
      // visibilidade ANTES da idempotência: teste reservado a mestres
      // (mestre/secreta/desconhecida/vazia) não pode ser rolado pelo
      // dono — e o ACK não pode devolver resultado, estado ou
      // confirmação de rolagem a quem não tem autorização
      if (ctx.papel !== "mestre" && classeVisibilidadeTeste(teste.visibility) === "mestre") {
        cb?.({ ok: false, erro: "Somente o mestre pode rolar este teste" });
        return;
      }
      // SEM fast-path de idempotência aqui: qualquer retry — inclusive
      // de teste já 'rolado' — precisa alcançar a transação, onde a
      // autorização ATUAL é revalidada antes do ACK jaRolado.
      // personagem arquivado não rola — fail-closed (revalidado na tx)
      if (char?.status === "arquivado") { cb?.({ ok: false, erro: "Personagem arquivado não pode rolar testes" }); return; }

      // ---------- FASE 1 — pré-carga assíncrona ----------
      // Regras são resolvidas aqui só para a impressão digital: dentro da
      // transação a config é RELIDA e comparada — se mudou entre a
      // pré-carga e o commit, a rolagem aborta em vez de gravar com
      // regra obsoleta (R6.1).
      const regras = await carregarRegras(teste.campaignId);
      const fingerprintRegras = impressaoDigitalRegras(regras);

      await pausaTesteEmit(JSON.stringify(payload));
      // Identidade da rolagem ≠ chave de idempotência do cliente:
      // rollId é sempre UUID próprio (dois testId com o mesmo
      // requestId NÃO podem colidir na PK). A idempotência do caminho
      // de teste é garantida por tests.status (pendente→rolado dentro
      // da tx); requestId é persistido como chave COMPOSTA por teste
      // para não colidir no UNIQUE (campaign_id, request_id) nem
      // devolver roll de outro teste.
      const rollId = randomUUID();
      const requestIdPersistido = payload.requestId
        ? `teste:${payload.testId}:${payload.requestId}`
        : null;
      const agora = new Date();
      // R6.2: nome do autor para o evento __sangue — resolvido ANTES da
      // tx (sem await dentro); só é usado se houver débito de Sangue.
      const autorNomeSangue = await nomeUsuario(u.id);

      // ---------- FASE 2 — transação SQLite síncrona ----------
      // Sem `await` dentro: tudo que pode mudar entre a pré-carga e a
      // escrita é RELIDO sob a transação — teste, membership do ator,
      // personagem/dono, regras (fingerprint) e dados de vitalidade.
      // Apenas um concorrente transiciona pendente→rolado; o perdedor
      // recebe a resposta idempotente do estado já gravado.
      type VitalidadeRoll = {
        nivel: number; nome: string; penalidadeDados: number; dadosOriginais: number; dadosFinais: number;
        modificadorEfeitosDados?: number; excecaoMestre?: boolean;
      };
      type D10Roll = {
        minimo: number; lancados: number; sucessos: number; falhas: number;
        avaliacao?: AvaliacaoDadoD10[];
        // TEST-1: faixa calculada pelo motor + todas as tentativas
        // (auditoria de re-rolagens) + vínculo de disputa quando houver.
        faixa?: FaixaResultadoD10;
        tentativas?: TentativaAcaoD10[];
        disputa?: { oponenteTesteId: string; vencedorTesteId: string; faixas: Record<string, FaixaResultadoD10>; margens: Record<string, number> };
      };
      type RollRealizada = {
        teste: typeof tests.$inferSelect; characterName?: string; papel: Papel;
        donoUserId?: string; rollId: string;
        resultados: number[]; total: number; countFinal: number;
        vitalidade: VitalidadeRoll | null; modificadorEfeitosDados: number; d10: D10Roll | null;
        disputaTesteId: string | null;
        requestIdPersistido: string | null;
        dadosComSangue: Record<string, unknown> | null;
        sangue?: { custo: number; saldoResultante: number };
      };
      type TxTesteRolar =
        | { tipo: "ok"; rolagens: RollRealizada[] }
        | { tipo: "jaRolado"; status: string }
        | { tipo: "naoEncontrado" } | { tipo: "semPermissao" } | { tipo: "donoPerdido" }
        | { tipo: "arquivado" } | { tipo: "visibilidade" }
        | { tipo: "sessaoInvalida" } | { tipo: "personagemInvalido" }
        | { tipo: "bloqueado"; nomePersonagem: string; nomeVitalidade: string }
        | { tipo: "regrasMudaram" }
        | { tipo: "poderNaoAdquirido" }
        | { tipo: "sangueInsuficiente"; custo: number }
        | { tipo: "cobrancaErro"; erro: string }
        | { tipo: "poolVazio" } | { tipo: "limiteDesempate" }
        | { tipo: "confirmacaoPendente" } | { tipo: "disputaMestre" } | { tipo: "oponenteInvalido" };
      let txRes: TxTesteRolar;
      try {
        txRes = db.transaction((tx): TxTesteRolar => {
          // membership do ator — papel/status podem ter mudado na pré-carga
          const [mTx] = tx.select().from(memberships)
            .where(and(eq(memberships.campaignId, ctx.sessao.campaignId), eq(memberships.userId, u.id), eq(memberships.status, "ativo")))
            .limit(1).all();
          if (!mTx) return { tipo: "semPermissao" };
          const papelTx = mTx.role as Papel;

          const [tTx] = tx.select().from(tests).where(eq(tests.id, payload.testId!)).limit(1).all();
          if (!tTx || !tTx.sessionId || tTx.sessionId !== ref.sessionId || tTx.campaignId !== ctx.sessao.campaignId) {
            return { tipo: "naoEncontrado" };
          }

          // sessão relida sob a tx: precisa existir, pertencer à
          // campanha do teste e não estar encerrada
          const [sTx] = tx.select().from(sessions).where(eq(sessions.id, tTx.sessionId)).limit(1).all();
          if (!sTx || sTx.campaignId !== tTx.campaignId || sTx.status === "encerrada") {
            return { tipo: "sessaoInvalida" };
          }

          // personagem precisa existir, pertencer à MESMA campanha do
          // teste e não estar arquivado
          const [cTx] = tx.select().from(characters).where(eq(characters.id, tTx.characterId)).limit(1).all();
          if (!cTx || cTx.campaignId !== tTx.campaignId) return { tipo: "personagemInvalido" };
          if (cTx.status === "arquivado") return { tipo: "arquivado" };
          // membership do dono: mesma campanha do teste, status ativo —
          // membership inativa/removida ou de outra campanha não
          // confere titularidade
          const [mdTx] = tx.select().from(memberships)
            .where(and(eq(memberships.id, cTx.membershipId), eq(memberships.campaignId, tTx.campaignId), eq(memberships.status, "ativo")))
            .limit(1).all();
          const ehDonoTx = mdTx?.userId === u.id;
          if (papelTx !== "mestre" && !ehDonoTx) return { tipo: "donoPerdido" };
          if (papelTx !== "mestre" && classeVisibilidadeTeste(tTx.visibility) === "mestre") return { tipo: "visibilidade" };

          // Idempotência SÓ depois da autorização atual: um teste já
          // rolado confirma duplicidade (jaRolado) somente se o ator
          // ainda tiver acesso — sessão válida, personagem da campanha,
          // titularidade/visibilidade revalidadas acima. Sem isso, quem
          // perdeu a posse durante a pausa pré-commit receberia ACK de
          // confirmação baseado em autorização obsoleta.
          if (tTx.status !== "pendente") return { tipo: "jaRolado", status: tTx.status };

          // TEST-1 L1: ação declarada por jogador (teste com `acao`)
          // permanece pendente até o mestre confirmar — a confirmação é
          // a própria rolagem executada por ele (papel relido sob a tx,
          // nunca do payload). Testes de ficha legados pedidos por
          // jogador sem `acao` seguem o fluxo clássico (dono rola).
          const [mReqTx] = tx.select({ role: memberships.role }).from(memberships)
            .where(and(eq(memberships.campaignId, tTx.campaignId), eq(memberships.userId, tTx.requestedBy), eq(memberships.status, "ativo")))
            .limit(1).all();
          if (mReqTx?.role === "jogador" && papelTx !== "mestre" && tTx.acao) return { tipo: "confirmacaoPendente" };

          const regrasTx = carregarRegrasSincrono(tx, tTx.campaignId);
          if (!regrasTx || impressaoDigitalRegras(regrasTx) !== fingerprintRegras) return { tipo: "regrasMudaram" };

          // Vitalidade recalculada com dados FRESCOS do personagem — o
          // jogador não pode ignorar a penalidade e o mestre mantém a
          // exceção de ação bloqueada. Mesmo cálculo reutilizado para o
          // oponente da disputa.
          const vitalidadeDe = (tRow: typeof tests.$inferSelect, cRow: typeof characters.$inferSelect) => {
            const vit = resumoVitalidade(regrasTx!.config.vitalidade, (cRow.data ?? {}) as Record<string, unknown>);
            if (vit?.bloqueiaAcoes && papelTx !== "mestre") {
              return { bloqueado: { nomePersonagem: cRow.name, nomeVitalidade: vit.nome } };
            }
            const penalidadeVitalidade = vit?.penalidadeDados ?? 0;
            const dadosAntesDosEfeitos = Math.max(0, tRow.diceCount - penalidadeVitalidade);
            const modificadorSolicitado = tRow.diceSides === 10
              ? calcularModificadorEfeitosD10NaTx(tx, tRow.campaignId, tRow, cRow.id)
              : 0;
            const ajusteEfeitosD10 = tRow.diceSides === 10
              ? aplicarModificadorEfeitosD10AoPool(dadosAntesDosEfeitos, modificadorSolicitado)
              : { dadosFinais: dadosAntesDosEfeitos, modificadorAplicado: 0 };
            const countFinal = ajusteEfeitosD10.dadosFinais;
            const modificadorEfeitosDados = ajusteEfeitosD10.modificadorAplicado;
            const vitalidade = vit ? {
              nivel: vit.nivel, nome: vit.nome, penalidadeDados: vit.penalidadeDados,
              dadosOriginais: tRow.diceCount, dadosFinais: countFinal,
              modificadorEfeitosDados,
              excecaoMestre: vit.bloqueiaAcoes && papelTx === "mestre" ? true : undefined,
            } as VitalidadeRoll : null;
            return { countFinal, vitalidade, modificadorEfeitosDados };
          };
          const vitA = vitalidadeDe(tTx, cTx);
          if ("bloqueado" in vitA && vitA.bloqueado) {
            return { tipo: "bloqueado", nomePersonagem: vitA.bloqueado.nomePersonagem, nomeVitalidade: vitA.bloqueado.nomeVitalidade };
          }
          const countFinal = vitA.countFinal;
          const vitalidade = vitA.vitalidade;

          // DETECÇÃO DE DISPUTA (TEST-1/adendo): vínculo direto
          // (este teste aponta oponenteRef) ou inverso (outro teste
          // pendente da sessão aponta para cá). Confronto é orquestração
          // narrativa do mestre e exige D10 nos DOIS lados.
          let tOpp: typeof tests.$inferSelect | null = null;
          if (tTx.oponenteRef) {
            const [cand] = tx.select().from(tests).where(eq(tests.id, tTx.oponenteRef)).limit(1).all();
            if (cand) tOpp = cand;
          } else {
            const [cand] = tx.select().from(tests)
              .where(and(
                eq(tests.campaignId, tTx.campaignId),
                eq(tests.sessionId, tTx.sessionId!),
                eq(tests.oponenteRef, tTx.id),
                eq(tests.status, "pendente"),
              )).limit(1).all();
            if (cand) tOpp = cand;
          }
          let disputa: {
            tOpp: typeof tests.$inferSelect;
            cOpp: typeof characters.$inferSelect;
            countOpp: number;
            vitOpp: VitalidadeRoll | null;
            modificadorEfeitosDadosOpp: number;
            mdOppUserId?: string;
          } | null = null;
          if (tOpp) {
            if (papelTx !== "mestre") return { tipo: "disputaMestre" };
            if (
              tOpp.id === tTx.id || tOpp.campaignId !== tTx.campaignId ||
              tOpp.sessionId !== tTx.sessionId || tOpp.status !== "pendente" ||
              tOpp.characterId === tTx.characterId ||
              tTx.diceSides !== 10 || tOpp.diceSides !== 10
            ) return { tipo: "oponenteInvalido" };
            const [cOpp] = tx.select().from(characters).where(eq(characters.id, tOpp.characterId)).limit(1).all();
            if (!cOpp || cOpp.campaignId !== tTx.campaignId || cOpp.status === "arquivado") {
              return { tipo: "oponenteInvalido" };
            }
            const vitB = vitalidadeDe(tOpp, cOpp);
            if ("bloqueado" in vitB) return { tipo: "oponenteInvalido" };
            const [mdOpp] = tx.select().from(memberships)
              .where(and(eq(memberships.id, cOpp.membershipId), eq(memberships.campaignId, tTx.campaignId), eq(memberships.status, "ativo")))
              .limit(1).all();
            disputa = {
              tOpp, cOpp, countOpp: vitB.countFinal, vitOpp: vitB.vitalidade,
              modificadorEfeitosDadosOpp: vitB.modificadorEfeitosDados,
              mdOppUserId: mdOpp?.userId,
            };
          }

          // ---------- TEST-1 — resolução dos dados ----------
          // D10 passa pelo motor compartilhado (cancelamento canônico +
          // 4 faixas + re-rolagem integral em empate). Pool efetivo zero
          // é entrada inválida — nunca loop infinito; bound defensivo é
          // falha técnica recuperável que mantém o teste pendente.
          const minimo = regrasTx.config.dados?.d10SucessoMinimo ?? 6;
          const resolvidos = new Map<string, { resultados: number[]; total: number; d10: D10Roll | null }>();
          if (disputa) {
            const { tOpp: opp, countOpp } = disputa;
            if (countFinal <= 0 || countOpp <= 0) return { tipo: "poolVazio" };
            const rD = resolverDisputaD10(
              [{ id: tTx.id, count: countFinal }, { id: opp.id, count: countOpp }],
              minimo, (n) => rolarLados(10, n),
            );
            if (rD.tipo === "pool_vazio") return { tipo: "poolVazio" };
            if (rD.tipo === "limite") return { tipo: "limiteDesempate" };
            if (rD.tipo !== "resolvido") return { tipo: "oponenteInvalido" };
            for (const tRow of [tTx, opp] as const) {
              const p = rD.participantes.find((x) => x.id === tRow.id)!;
              const ult = p.tentativas[p.tentativas.length - 1];
              const av = avaliarD10(ult.dados, minimo);
              resolvidos.set(tRow.id, {
                resultados: ult.dados,
                total: ult.dados.reduce((a, b) => a + b, 0),
                d10: {
                  minimo, lancados: ult.dados.length, sucessos: av.sucessos, falhas: av.falhas,
                  avaliacao: av.avaliacao, faixa: p.faixa, tentativas: p.tentativas,
                  disputa: {
                    oponenteTesteId: tRow.id === tTx.id ? opp.id : tTx.id,
                    vencedorTesteId: rD.vencedorId, faixas: rD.faixas, margens: rD.margens,
                  },
                },
              });
            }
          } else if (tTx.diceSides === 10) {
            if (countFinal <= 0) return { tipo: "poolVazio" };
            const r = resolverAcaoD10(countFinal, minimo, (n) => rolarLados(10, n));
            if (r.tipo === "pool_vazio") return { tipo: "poolVazio" };
            if (r.tipo === "limite") return { tipo: "limiteDesempate" };
            const av = avaliarD10(r.dados, minimo);
            resolvidos.set(tTx.id, {
              resultados: r.dados,
              total: r.dados.reduce((a, b) => a + b, 0),
              d10: {
                minimo, lancados: r.dados.length, sucessos: av.sucessos, falhas: av.falhas,
                avaliacao: av.avaliacao, faixa: r.faixa, tentativas: r.tentativas,
              },
            });
          } else {
            const res = rolarLados(tTx.diceSides, countFinal);
            resolvidos.set(tTx.id, { resultados: res, total: res.reduce((a, b) => a + b, 0), d10: null });
          }

          // R6.2 — cobrança de Sangue (Issue #186, contrato
          // #7055515759 item 7): se a rolagem usa um Poder com custo
          // configurado, o débito acontece na MESMA transação do roll +
          // transição pendente→rolado. usoId `d10:<testId>` é
          // idempotente no ledger — retry/concorrência nunca debita
          // duas vezes; jaRolado retorna antes daqui. Em disputa, cada
          // lado cobra sobre o PRÓPRIO personagem (mesma regra, sem
          // bônus oculto — NPC resolve pela mesma via).
          const cobrarSangue = (tRow: typeof tests.$inferSelect, cRow: typeof characters.$inferSelect) => {
            // P2-2: campo ligado a Poder sem identidade de elemento
            // resolve o CampoDef da estrutura — somente quando Sangue
            // está habilitado (selecao_nivel se identifica sozinha).
            let campoSel: CampoDef | null = null;
            const refSkill = tRow.skillRef && typeof tRow.skillRef === "object" && !Array.isArray(tRow.skillRef)
              ? tRow.skillRef as Record<string, unknown> : null;
            const refCampoId = typeof refSkill?.campoId === "string" ? refSkill.campoId : "";
            if (refCampoId && cRow.templateVersionId) {
              const [verD10] = tx.select({ structure: sheetVersions.structure })
                .from(sheetVersions).where(eq(sheetVersions.id, cRow.templateVersionId)).limit(1).all();
              const parseD10 = verD10 ? estruturaFichaSchema.safeParse(verD10.structure) : null;
              if (parseD10?.success) {
                campoSel = mapaCampos(parseD10.data).get(refCampoId) ?? null;
              }
            }
            const dadosFichaD10 = (cRow.data ?? {}) as Record<string, unknown>;
            const poderIdentificado = identificarPoderD10(tRow.skillRef, dadosFichaD10, regrasTx!, campoSel);
            const cobranca = resolverCobrancaSangueD10(
              tRow.skillRef,
              dadosFichaD10,
              regrasTx!,
              campoSel,
            );
            if (cobranca.tipo === "erro") {
              if (cobranca.erro === "poder_nao_adquirido") return { tipo: "poderNaoAdquirido" as const, poderKey: null };
              if (cobranca.erro === "poder_nao_identificado") return { tipo: "erro" as const, erro: "poder_nao_identificado", poderKey: null };
              if (cobranca.erro === "test_id_invalido") return { tipo: "erro" as const, erro: "test_id_invalido", poderKey: null };
              return { tipo: "erro" as const, erro: "poder_nao_adquirido", poderKey: null };
            }
            if (cobranca.tipo !== "debitar") return { tipo: "semCobranca" as const, poderKey: poderIdentificado };
            // o ledger C2 só aceita ids UUID — testId fora do formato é
            // fail-closed (nunca debita com identidade ambígua)
            if (!UUID_TESTE_RE.test(tRow.id)) return { tipo: "erro" as const, erro: "test_id_invalido", poderKey: null };
            const resSangue = registrarUsoD10((cRow.data ?? {}) as Record<string, unknown>, {
              personagemId: cRow.id,
              testId: tRow.id,
              custo: cobranca.custo,
              autorId: u.id,
              autorNome: autorNomeSangue,
              motivo: `Teste D10 (${tRow.id})`,
              requestId: payload.requestId ?? null,
            });
            if (!resSangue.ok) {
              if (resSangue.codigo === "saldo_insuficiente") {
                // Não exponha o saldo calculado no ACK: a origem da capacidade pode ser um campo privado da ficha.
                return { tipo: "sangueInsuficiente" as const, custo: cobranca.custo, poderKey: null };
              }
              return { tipo: "erro" as const, erro: resSangue.codigo, poderKey: null };
            }
            return { tipo: "debitar" as const, poderKey: cobranca.poderKey, dados: resSangue.dados, info: { custo: cobranca.custo, saldoResultante: resSangue.estado.saldo } };
          };
          const erroCobranca = (r: ReturnType<typeof cobrarSangue>): TxTesteRolar | null => {
            if (r.tipo === "poderNaoAdquirido") return { tipo: "poderNaoAdquirido" };
            if (r.tipo === "sangueInsuficiente") return { tipo: "sangueInsuficiente", custo: r.custo };
            if (r.tipo === "erro") return { tipo: "cobrancaErro", erro: r.erro };
            return null;
          };

          const alvos: {
            tRow: typeof tests.$inferSelect; cRow: typeof characters.$inferSelect;
            countFinal: number; vitalidade: VitalidadeRoll | null;
            modificadorEfeitosDados: number;
            donoUserId?: string; principal: boolean;
          }[] = [
            {
              tRow: tTx, cRow: cTx, countFinal, vitalidade,
              modificadorEfeitosDados: vitA.modificadorEfeitosDados,
              donoUserId: mdTx?.userId, principal: true,
            },
          ];
          if (disputa) {
            alvos.push({
              tRow: disputa.tOpp, cRow: disputa.cOpp, countFinal: disputa.countOpp,
              vitalidade: disputa.vitOpp,
              modificadorEfeitosDados: disputa.modificadorEfeitosDadosOpp,
              donoUserId: disputa.mdOppUserId, principal: false,
            });
          }

          const rolagens: RollRealizada[] = [];
          for (const alvo of alvos) {
            const res = resolvidos.get(alvo.tRow.id)!;
            const cob = cobrarSangue(alvo.tRow, alvo.cRow);
            const erroCob = erroCobranca(cob);
            if (erroCob) return erroCob;
            const rollIdParte = alvo.principal ? rollId : randomUUID();
            const reqIdParte = alvo.principal
              ? requestIdPersistido
              : (payload.requestId ? `teste:${alvo.tRow.id}:${payload.requestId}` : null);
            tx.insert(rolls).values({
              id: rollIdParte, campaignId: alvo.tRow.campaignId, sessionId: alvo.tRow.sessionId,
              characterId: alvo.tRow.characterId, userId: u.id,
              dice: [{ sides: alvo.tRow.diceSides, count: alvo.countFinal }] as never,
              results: {
                dados: res.resultados, total: res.total, soma: res.total,
                vitalidade: alvo.vitalidade, modificadorEfeitosDados: alvo.modificadorEfeitosDados,
                d10: res.d10, campo: campoDoSkillRef(alvo.tRow.skillRef),
              } as never,
              reason: `teste:${alvo.tRow.id}`, visibility: alvo.tRow.visibility,
              requestId: reqIdParte, createdAt: agora,
            }).run();
            // outcomeSugerido = faixa calculada pelo motor (snapshot
            // auditável — o decidir exige justificativa para divergir).
            tx.update(tests).set({
              status: "rolado", rollId: rollIdParte,
              outcomeSugerido: res.d10?.faixa ?? null,
              updatedAt: agora,
            }).where(eq(tests.id, alvo.tRow.id)).run();

            // A ação ligada ao encontro muda de pendente para rolada na
            // MESMA transação da rolagem e do débito de Poder/Sangue.
            // Assim, XP nunca observa o pedido como ação concluída sem
            // resolução mecânica persistida.
            const modifiersXp = alvo.tRow.modifiers && typeof alvo.tRow.modifiers === "object"
              && !Array.isArray(alvo.tRow.modifiers)
              ? alvo.tRow.modifiers as Record<string, unknown> : {};
            const linkXp = modifiersXp.__xpCombate && typeof modifiersXp.__xpCombate === "object"
              && !Array.isArray(modifiersXp.__xpCombate)
              ? modifiersXp.__xpCombate as Record<string, unknown> : null;
            if (linkXp) {
              const encontroIdXp = typeof linkXp.encontroId === "string" ? linkXp.encontroId : "";
              const requestIdXp = typeof linkXp.requestId === "string" ? linkXp.requestId : "";
              const hashXp = typeof linkXp.hash === "string" ? linkXp.hash : "";
              const [encontroXp] = tx.select().from(combatEncounters).where(and(
                eq(combatEncounters.id, encontroIdXp),
                eq(combatEncounters.campaignId, alvo.tRow.campaignId),
              )).limit(1).all();
              if (!encontroXp || encontroXp.estado !== "ativo") {
                throw new Error("encontro_vinculado_nao_ativo");
              }
              const dadosEncontroXp = encontroXp.data && typeof encontroXp.data === "object" && !Array.isArray(encontroXp.data)
                ? encontroXp.data as Record<string, unknown> : {};
              const acoesXp = Array.isArray(dadosEncontroXp.acoes) ? dadosEncontroXp.acoes : [];
              let encontrouAcaoXp = false;
              const acoesAtualizadasXp = acoesXp.map((valor) => {
                if (!valor || typeof valor !== "object" || Array.isArray(valor)) return valor;
                const acaoXp = valor as Record<string, unknown>;
                if (acaoXp.requestId !== requestIdXp) return valor;
                if (acaoXp.hash !== hashXp || acaoXp.testId !== alvo.tRow.id || acaoXp.estado !== "pendente") {
                  throw new Error("evidencia_teste_vinculada_divergente");
                }
                encontrouAcaoXp = true;
                return {
                  ...acaoXp,
                  estado: "rolada",
                  faixa: res.d10?.faixa ?? null,
                  sucessos: res.d10?.sucessos ?? 0,
                  falhas: res.d10?.falhas ?? 0,
                  sangueGasto: cob.tipo === "debitar" ? cob.info.custo : 0,
                  poderKey: typeof cob.poderKey === "string" ? cob.poderKey : null,
                  ruleSetId: regrasTx?.ruleSetId ?? null,
                  ruleSetFingerprint: fingerprintRegras ?? null,
                  resolvidaEm: agora.toISOString(),
                };
              });
              if (!encontrouAcaoXp) throw new Error("evidencia_teste_vinculada_ausente");
              tx.update(combatEncounters).set({
                data: { ...dadosEncontroXp, acoes: acoesAtualizadasXp },
                updatedAt: agora,
              }).where(eq(combatEncounters.id, encontroXp.id)).run();
            }

            let dadosComSangue: Record<string, unknown> | null = null;
            let sangueInfo: RollRealizada["sangue"];
            if (cob.tipo === "debitar") {
              dadosComSangue = cob.dados;
              sangueInfo = cob.info;
              tx.update(characters).set({ data: cob.dados, updatedAt: agora }).where(eq(characters.id, alvo.cRow.id)).run();
            }
            rolagens.push({
              teste: alvo.tRow, characterName: alvo.cRow.name, papel: papelTx,
              donoUserId: alvo.donoUserId, rollId: rollIdParte,
              resultados: res.resultados, total: res.total, countFinal: alvo.countFinal,
              vitalidade: alvo.vitalidade,
              modificadorEfeitosDados: alvo.modificadorEfeitosDados,
              d10: res.d10,
              disputaTesteId: disputa ? (alvo.principal ? disputa.tOpp.id : tTx.id) : null,
              requestIdPersistido: reqIdParte,
              dadosComSangue, sangue: sangueInfo,
            });
          }
          return { tipo: "ok", rolagens };
        });
      } catch (e) {
        // UNIQUE só pode vir de rolls_request_idx (campaign_id,
        // request_id) — a chave já é composta por teste, então o roll
        // encontrado é necessariamente DESTE teste; reason é
        // conferida como segunda trava contra qualquer divergência.
        if (String(e).includes("UNIQUE") && requestIdPersistido) {
          const [ex] = await db.select().from(rolls).where(and(
            eq(rolls.campaignId, teste.campaignId),
            eq(rolls.requestId, requestIdPersistido),
            eq(rolls.reason, `teste:${payload.testId}`),
          )).limit(1);
          if (ex) { cb?.({ ok: true, rollId: ex.id, duplicado: true }); return; }
        }
        // falha dentro da transação → rollback total já garantido;
        // responde erro no ACK em vez de derrubar o handler sem resposta
        console.error("[mesa:teste:rolar] falha na transação:", e);
        cb?.({ ok: false, erro: "Falha ao registrar a rolagem" });
        return;
      }

      // Respostas de aborto da transação — mesmos contratos da
      // pré-carga; nada foi gravado (rollback total garantido pelo tx).
      if (txRes.tipo === "jaRolado") { cb?.({ ok: true, id: payload.testId, status: txRes.status, jaRolado: true }); return; }
      if (txRes.tipo === "naoEncontrado") { cb?.({ ok: false, erro: "Teste não encontrado" }); return; }
      if (txRes.tipo === "semPermissao") { cb?.({ ok: false, erro: "Sem permissão nesta campanha" }); return; }
      if (txRes.tipo === "donoPerdido") { cb?.({ ok: false, erro: "Só o dono do personagem ou o mestre rolam" }); return; }
      if (txRes.tipo === "arquivado") { cb?.({ ok: false, erro: "Personagem arquivado não pode rolar testes" }); return; }
      if (txRes.tipo === "sessaoInvalida") { cb?.({ ok: false, erro: "Sessão encerrada ou inválida" }); return; }
      if (txRes.tipo === "personagemInvalido") { cb?.({ ok: false, erro: "Personagem inválido para este teste" }); return; }
      if (txRes.tipo === "visibilidade") { cb?.({ ok: false, erro: "Somente o mestre pode rolar este teste" }); return; }
      if (txRes.tipo === "bloqueado") {
        cb?.({ ok: false, erro: `Ação bloqueada: ${txRes.nomePersonagem} está ${txRes.nomeVitalidade} e não pode agir normalmente` });
        return;
      }
      if (txRes.tipo === "regrasMudaram") {
        cb?.({ ok: false, erro: "Regras da campanha alteradas durante a rolagem — tente novamente" });
        return;
      }
      if (txRes.tipo === "poderNaoAdquirido") {
        cb?.({ ok: false, erro: "Poder não consta mais na ficha do personagem" });
        return;
      }
      if (txRes.tipo === "sangueInsuficiente") {
        cb?.({ ok: false, erro: `Sangue insuficiente para o custo do Poder (custo ${txRes.custo})`, codigo: "sangue_insuficiente" });
        return;
      }
      if (txRes.tipo === "cobrancaErro") {
        cb?.({ ok: false, erro: `Cobrança de Sangue recusada (${txRes.erro})` });
        return;
      }
      if (txRes.tipo === "poolVazio") {
        cb?.({ ok: false, erro: "Pool de dados vazio — a ação não pode ser resolvida", codigo: "pool_vazio" });
        return;
      }
      if (txRes.tipo === "limiteDesempate") {
        // falha técnica interna recuperável: nada foi gravado, o teste
        // segue pendente e uma nova tentativa continua o fluxo — nunca
        // empate como resultado e nunca decisão manual forçada
        cb?.({ ok: false, erro: "Falha técnica na resolução das tentativas — teste permanece pendente", codigo: "limite_desempate" });
        return;
      }
      if (txRes.tipo === "confirmacaoPendente") {
        cb?.({ ok: false, erro: "Ação declarada por jogador aguarda confirmação do mestre" });
        return;
      }
      if (txRes.tipo === "disputaMestre") {
        cb?.({ ok: false, erro: "Disputa só pode ser resolvida pelo mestre" });
        return;
      }
      if (txRes.tipo === "oponenteInvalido") {
        cb?.({ ok: false, erro: "Oponente da disputa inválido ou indisponível" });
        return;
      }

      // ---------- FASE 3 — pós-commit assíncrono ----------
      // Somente agora o roll existe de forma durável: nenhum socket ou
      // broadcast pode anunciar rolagem revertida pela transação.
      // Em disputa há UMA RollRealizada por participante — efeitos já
      // aconteceram uma única vez dentro da tx; aqui só se emite.
      const roladorNome = await nomeUsuario(u.id);
      for (const r of txRes.rolagens) {
        const tRow = r.teste;
        const payloadRoll = {
          id: r.rollId, testId: tRow.id, sessionId: tRow.sessionId,
          characterId: tRow.characterId, characterName: r.characterName,
          userId: u.id, rolador: roladorNome,
          papel: r.papel, solicitante: await nomeUsuario(tRow.requestedBy),
          campo: campoDoSkillRef(tRow.skillRef),
          acao: tRow.acao ?? null, acaoCategoria: tRow.acaoCategoria ?? null,
          dados: r.resultados, total: r.total, lados: tRow.diceSides, count: r.countFinal,
          dadosOriginais: tRow.diceCount, vitalidade: r.vitalidade,
          modificadorEfeitosDados: r.modificadorEfeitosDados, d10: r.d10,
          alvo: tRow.target, // só mestres recebem via filtro abaixo
          visibility: tRow.visibility, createdAt: agora,
        };
        // `alvo` (dificuldade) só existe no objeto dos mestres — sala,
        // dono e qualquer outro destinatário recebem o payload SEM o
        // campo (não null, não placeholder: a propriedade não existe)
        const { alvo: _alvoReservado, ...payloadRollSemAlvo } = payloadRoll;
        // fail-closed: SOMENTE "publica" vai à sala coletiva — "privada"
        // vai só a dono+mestres; "mestre"/"secreta"/desconhecida vão
        // exclusivamente aos mestres atuais (nunca à sala, nunca ao dono)
        const classeRoll = classeVisibilidadeTeste(tRow.visibility);
        if (classeRoll === "publica") {
          io.to(`sessao:${tRow.sessionId}`).emit("mesa:rolagem", { ...payloadRollSemAlvo, visibility: "publica" });
        }
        // emissões privadas revalidam membership ativa no instante do envio;
        // o dono recebe o resultado SEM a dificuldade — somente quando o
        // teste é explicitamente "privada" (ou "publica", sanitizada)
        if (r.donoUserId && classeRoll !== "mestre") {
          await emitirPrivadoCampanha(tRow.campaignId, [r.donoUserId], "mesa:rolagem", payloadRollSemAlvo);
        }
        const mestres = await mestresDaCampanha(tRow.campaignId);
        await emitirPrivadoCampanha(tRow.campaignId, mestres, "mesa:rolagem", payloadRoll, ["mestre"]);
      }

      // gancho determinístico PÓS-COMMIT: rolls e tests já foram
      // escritos na mesma transação — o lease do handler DEVE cobrir
      // até o fim, inclusive o registrarChat (que reutiliza o mesmo
      // lease ALS)
      await pausaTesteEmit(JSON.stringify({ ...payload, fase: "pos-write" }));
      const principal = txRes.rolagens[0];
      agendarAutosave(principal.teste.campaignId);
      // R6.2: débito de Sangue alterou characters.data — mesmo contrato
      // do endpoint individual de XP (pós-commit, nunca antes).
      for (const r of txRes.rolagens) {
        if (r.sangue) {
          emitirCampanha(r.teste.campaignId, "personagens:atualizados", { characterId: r.teste.characterId });
        }
        const tRow = r.teste;
        const classeRoll = classeVisibilidadeTeste(tRow.visibility);
        await registrarChat(io, {
          campaignId: tRow.campaignId, sessionId: tRow.sessionId!, authorId: u.id,
          kind: "rolagem",
          content: `${roladorNome} rolou ${r.vitalidade ? `${r.vitalidade.dadosOriginais}d${tRow.diceSides} → vitalidade ${r.vitalidade.nome} (−${r.vitalidade.penalidadeDados}) → ${r.countFinal}d${tRow.diceSides}` : `${tRow.diceCount}d${tRow.diceSides}`} → ${r.resultados.length ? r.resultados.join(", ") : "(sem dados)"} = ${r.total}${r.d10 ? ` · D10: ${r.d10.sucessos}/${r.d10.lancados} sucessos (mín ${r.d10.minimo})${r.d10.faixa ? ` · ${r.d10.faixa}` : ""}` : ""}${r.disputaTesteId ? " · disputa" : ""}`,
          visibility: visibilidadeChatDoTeste(tRow.visibility),
          recipients: classeRoll === "privada" && r.donoUserId ? [r.donoUserId] : undefined,
        });
      }
      cb?.({ ok: true, id: principal.rollId, dados: principal.resultados, total: principal.total, count: principal.countFinal, dadosOriginais: principal.teste.diceCount, vitalidade: principal.vitalidade, d10: principal.d10 });
    });

    // ---------- rolagem livre ----------
    on(socket, "mesa:rolar", async (payload: {
      sessionId?: string; dados?: { sides: number; count: number }[];
      motivo?: string; visibilidade?: "publica" | "privada"; requestId?: string;
      d10?: { positivos?: number; negativos?: number; minimo?: number };
      modo?: string;
    }, cb?: (r: unknown) => void) => {
      const u = usuario();
      if (!u || !payload?.sessionId || !payload.dados?.length) { cb?.({ ok: false, erro: "Dados inválidos" }); return; }
      if (!consumirOuRecusar(socket, "rolagem", cb)) return;
      const ctx = await resolverCtx(socket, payload.sessionId);
      if ("erro" in ctx) { cb?.({ ok: false, erro: ctx.erro }); return; }
      if (ctx.papel === "espectador") { cb?.({ ok: false, erro: "Espectadores não podem rolar" }); return; }
      if (ctx.sessao.status === "encerrada") { cb?.({ ok: false, erro: "Sessão encerrada" }); return; }

      const dadosValidados = payload.dados.slice(0, 5).map((d) => ({
        sides: LADOS_VALIDOS.has(d.sides) ? d.sides : 20,
        count: Math.min(Math.max(1, Math.round(d.count) || 1), 30),
      }));
      const grupos = dadosValidados.map((d) => ({ ...d, resultados: rolarLados(d.sides, d.count) }));
      const total = grupos.reduce((s, g) => s + g.resultados.reduce((a, b) => a + b, 0), 0);

      // Lançador D10: dados negativos consomem positivos; sucessos = valor >= mínimo.
      let d10: { positivos: number; negativos: number; minimo: number; lancados: number; sucessos: number; falhas: number; avaliacao?: AvaliacaoDadoD10[] } | null = null;
      if (payload.d10) {
        const pos = Math.round(payload.d10.positivos ?? NaN);
        const neg = Math.round(payload.d10.negativos ?? NaN);
        if (!Number.isFinite(pos) || !Number.isFinite(neg) || pos < 0 || neg < 0 || pos > 30 || neg > 30) {
          cb?.({ ok: false, erro: "Dados D10 inválidos" });
          return;
        }
        const efetivos = Math.max(0, pos - neg);
        const resD10 = grupos.length === 1 && grupos[0].sides === 10 ? grupos[0].resultados : null;
        if (!resD10 || resD10.length !== efetivos) {
          cb?.({ ok: false, erro: "Quantidade de dados D10 inconsistente com a rolagem" });
          return;
        }

        // A dificuldade é regra da campanha, não dado confiável do cliente.
        // O campo minimo do payload é aceito por compatibilidade com versões
        // antigas do frontend e deliberadamente ignorado: qualquer socket
        // pode forjar esse campo. O valor autoritativo é relido do ruleset
        // ativo desta campanha em cada rolagem.
        const regras = await carregarRegras(ctx.sessao.campaignId);
        const minimo = regras.config.dados?.d10SucessoMinimo ?? 6;
        const av = avaliarD10(resD10, minimo);
        d10 = { positivos: pos, negativos: neg, minimo, lancados: resD10.length, sucessos: av.sucessos, falhas: av.falhas, avaliacao: av.avaliacao };
      }

      // Modo explícito "dano": totalização genérica, sem contagem de sucessos D10.
      const modoDano = payload.modo === "dano" && !payload.d10 ? "dano" : null;
      const rollId = payload.requestId ?? randomUUID();
      const agora = new Date();
      const vis = payload.visibilidade === "privada" ? "privada" : "publica";
      await pausaTesteEmit(JSON.stringify(payload));
      try {
        await db.insert(rolls).values({
          id: rollId, campaignId: ctx.sessao.campaignId, sessionId: ctx.sessao.id,
          characterId: null, userId: u.id,
          dice: dadosValidados as never,
          results: { grupos, total, d10, modo: modoDano } as never,
          reason: payload.motivo?.slice(0, 300) ?? null,
          visibility: vis, requestId: payload.requestId ?? null, createdAt: agora,
        });
      } catch (e) {
        if (String(e).includes("UNIQUE") && payload.requestId) { cb?.({ ok: true, id: rollId, duplicado: true }); return; }
        throw e;
      }
      const rollPayload = {
        id: rollId, sessionId: ctx.sessao.id, userId: u.id, rolador: await nomeUsuario(u.id),
        papel: ctx.papel,
        grupos: grupos.map((g) => ({ lados: g.sides, resultados: g.resultados })),
        total, motivo: payload.motivo ?? (modoDano ? "Dano" : null), visibility: vis, createdAt: agora, d10, modo: modoDano,
      };
      if (vis === "publica") io.to(`sessao:${ctx.sessao.id}`).emit("mesa:rolagem", rollPayload);
      else if (!barreiraRestauracaoAtiva(ctx.sessao.campaignId)) {
        await emitirPrivadoCampanha(ctx.sessao.campaignId, [u.id], "mesa:rolagem", rollPayload);
        const mestres = await mestresDaCampanha(ctx.sessao.campaignId);
        await emitirPrivadoCampanha(ctx.sessao.campaignId, mestres, "mesa:rolagem", rollPayload, ["mestre"]);
      }
      // gancho determinístico PÓS-PRIMEIRA-GRAVAÇÃO: rolls já foi
      // escrito — o lease do handler cobre até o registrarChat final
      await pausaTesteEmit(JSON.stringify({ ...payload, fase: "pos-write" }));
      await registrarChat(io, {
        campaignId: ctx.sessao.campaignId, sessionId: ctx.sessao.id, authorId: u.id,
        kind: "rolagem",
        content: `${rollPayload.rolador} rolou ${grupos.map((g) => `${g.count}d${g.sides}`).join(" + ")} → ${total}${payload.motivo ? ` (${payload.motivo})` : ""}${d10 ? ` · D10: ${d10.sucessos}/${d10.lancados} sucessos (mín ${d10.minimo})` : ""}`,
        visibility: vis === "privada" ? "privada" : "publica",
        recipients: vis === "privada" ? [u.id, ...(await mestresDaCampanha(ctx.sessao.campaignId))] : undefined,
      });
      cb?.({ ok: true, id: rollId, grupos, total, d10, modo: modoDano });
    });

    // ---------- decisão do mestre ----------
    on(socket, "mesa:teste:decidir", async (payload: { testId?: string; outcome?: string; nota?: string; alvosEfeitoConfirmado?: string[]; alvosEfeitoResistido?: string[]; efeito?: { magnitude?: number; duracaoRodadas?: number }; resultadoObjetivo?: "avanco" | "conclusao"; objetivoId?: string; marcoId?: string; momentoCriticoConfirmado?: boolean }, cb?: (r: unknown) => void) => {
      const u = usuario();
      if (!u || !payload?.testId || !payload.outcome) { cb?.({ ok: false, erro: "Dados inválidos" }); return; }
      const outcomeDecisao = payload.outcome;
      if (!consumirOuRecusar(socket, "testeDecidir", cb)) return;
      // mesma regra de teste:rolar — leitura inicial só localiza a
      // sessão; o registro é relido sob o lease antes de qualquer uso
      const [ref] = await db.select({ sessionId: tests.sessionId }).from(tests).where(eq(tests.id, payload.testId)).limit(1);
      if (!ref?.sessionId) { cb?.({ ok: false, erro: "Teste não encontrado" }); return; }
      const ctx = await resolverCtx(socket, ref.sessionId);
      if ("erro" in ctx) { cb?.({ ok: false, erro: ctx.erro }); return; }
      const [teste] = await db.select().from(tests).where(eq(tests.id, payload.testId)).limit(1);
      if (!teste || !teste.sessionId || teste.sessionId !== ref.sessionId) { cb?.({ ok: false, erro: "Teste não encontrado" }); return; }
      if (ctx.papel !== "mestre") { cb?.({ ok: false, erro: "Só o mestre decide" }); return; }
      // Uma decisão só pode consumir um teste efetivamente rolado. Este
      // pré-check melhora a resposta; o CAS abaixo é a garantia autoritativa.
      if (teste.status !== "rolado") {
        cb?.({ ok: false, erro: "Apenas testes rolados podem ser decididos", status: teste.status });
        return;
      }
      // TEST-1: outcomes novos são EXATAMENTE as quatro faixas
      // canônicas — parcial/personalizado/sucesso/falha/falha_critica
      // legado só existem em registros históricos (nunca novas saídas).
      if (!(FAIXAS_RESULTADO_D10 as readonly string[]).includes(payload.outcome)) {
        cb?.({ ok: false, erro: "Resultado inválido" });
        return;
      }
      // coerência com o motor: a faixa calculada na rolagem é a sugestão
      // autoritativa — divergir dela exige justificativa narrativa
      // (outcomeNote), preservando a trilha de auditoria (spec §13.4).
      const notaDecisao = typeof payload.nota === "string" && payload.nota.trim() ? payload.nota.trim().slice(0, 2000) : null;
      const alvosEfeitoBrutos: unknown = payload.alvosEfeitoConfirmado;
      if (alvosEfeitoBrutos !== undefined && (
        !Array.isArray(alvosEfeitoBrutos)
        || alvosEfeitoBrutos.length > 20
        || alvosEfeitoBrutos.some((id) => typeof id !== "string" || !id.trim() || id.trim() !== id || id.length > 100)
        || new Set(alvosEfeitoBrutos).size !== alvosEfeitoBrutos.length
      )) {
        cb?.({ ok: false, erro: "A lista de alvos do efeito deve conter até 20 personagens distintos e válidos" });
        return;
      }
      const alvosEfeitoConfirmado = (alvosEfeitoBrutos ?? []) as string[];
      const alvosEfeitoResistidoBrutos: unknown = payload.alvosEfeitoResistido;
      if (alvosEfeitoResistidoBrutos !== undefined && (
        !Array.isArray(alvosEfeitoResistidoBrutos)
        || alvosEfeitoResistidoBrutos.length > 20
        || alvosEfeitoResistidoBrutos.some((id) => typeof id !== "string" || !id.trim() || id.trim() !== id || id.length > 100)
        || new Set(alvosEfeitoResistidoBrutos).size !== alvosEfeitoResistidoBrutos.length
      )) {
        cb?.({ ok: false, erro: "A lista de alvos resistentes deve conter até 20 personagens distintos e válidos" });
        return;
      }
      const alvosEfeitoResistido = (alvosEfeitoResistidoBrutos ?? []) as string[];
      if (alvosEfeitoConfirmado.some((id) => alvosEfeitoResistido.includes(id))) {
        cb?.({ ok: false, erro: "Um alvo não pode estar confirmado e resistente ao mesmo efeito" });
        return;
      }
      const efeitoBruto: unknown = payload.efeito;
      let parametrosEfeito: { magnitude: number; duracaoRodadas: number } | null = null;
      if (efeitoBruto !== undefined) {
        if (!efeitoBruto || typeof efeitoBruto !== "object" || Array.isArray(efeitoBruto)) {
          cb?.({ ok: false, erro: "Parâmetros do efeito inválidos" });
          return;
        }
        const efeito = efeitoBruto as Record<string, unknown>;
        if (Object.keys(efeito).some((key) => !["magnitude", "duracaoRodadas"].includes(key))
          || typeof efeito.magnitude !== "number" || !Number.isFinite(efeito.magnitude)
          || !Number.isSafeInteger(efeito.duracaoRodadas) || Number(efeito.duracaoRodadas) < 1
          || alvosEfeitoConfirmado.length + alvosEfeitoResistido.length === 0) {
          cb?.({ ok: false, erro: "Informe magnitude/duração válidas e ao menos um alvo para o efeito" });
          return;
        }
        parametrosEfeito = {
          magnitude: efeito.magnitude,
          duracaoRodadas: Number(efeito.duracaoRodadas),
        };
      }
      if (alvosEfeitoResistido.length > 0 && !parametrosEfeito) {
        cb?.({ ok: false, erro: "Alvos resistentes exigem uma definição canônica de efeito" });
        return;
      }
      const alvosEfeitoTodos = [...alvosEfeitoConfirmado, ...alvosEfeitoResistido];
      const resultadoObjetivo = payload.resultadoObjetivo;
      const objetivoIdBruto: unknown = payload.objetivoId;
      const marcoIdBruto: unknown = payload.marcoId;
      if (resultadoObjetivo !== undefined
        && (!identificadorObjetivoXpValido(objetivoIdBruto) || !identificadorObjetivoXpValido(marcoIdBruto))) {
        cb?.({ ok: false, erro: "Informe IDs estáveis e únicos para o objetivo e o marco concluído (minúsculas, números, ponto, hífen, dois-pontos ou sublinhado; até 80 caracteres)." });
        return;
      }
      if (resultadoObjetivo === undefined && (objetivoIdBruto !== undefined || marcoIdBruto !== undefined)) {
        cb?.({ ok: false, erro: "Selecione avanço ou conclusão antes de informar os IDs do objetivo e do marco." });
        return;
      }
      const objetivoId = resultadoObjetivo !== undefined ? objetivoIdBruto as string : undefined;
      const marcoId = resultadoObjetivo !== undefined ? marcoIdBruto as string : undefined;
      const momentoCriticoBruto: unknown = payload.momentoCriticoConfirmado;
      if (momentoCriticoBruto !== undefined && typeof momentoCriticoBruto !== "boolean") {
        cb?.({ ok: false, erro: "Marcação de momento crítico inválida" });
        return;
      }
      if (momentoCriticoBruto === true && !notaDecisao) {
        cb?.({ ok: false, erro: "Justifique por que esta ação foi um momento crítico" });
        return;
      }
      if (resultadoObjetivo !== undefined && !["avanco", "conclusao"].includes(resultadoObjetivo)) {
        cb?.({ ok: false, erro: "Resultado de objetivo inválido" });
        return;
      }
      if (resultadoObjetivo !== undefined && !notaDecisao) {
        cb?.({ ok: false, erro: "Justifique o avanço ou a conclusão do objetivo" });
        return;
      }
      if (alvosEfeitoTodos.length > 0 && !notaDecisao) {
        cb?.({ ok: false, erro: "Justifique a confirmação dos alvos afetados pelo efeito" });
        return;
      }
      if (teste.outcomeSugerido && teste.outcomeSugerido !== payload.outcome && !notaDecisao) {
        cb?.({ ok: false, erro: "Resultado diverge do calculado pelo motor — justificativa obrigatória" });
        return;
      }
      await pausaTesteEmit(JSON.stringify(payload));
      // Compare-and-set: apenas uma requisição pode transicionar rolado→decidido.
      // Replay, decisão concorrente ou estado cancelado nunca reescrevem o resultado.
      let gravacao: { changes: number; encontroEfeitoAtualizadoId?: string | null };
      try {
        gravacao = db.transaction((tx) => {
          const [atual] = tx.select().from(tests).where(eq(tests.id, teste.id)).limit(1).all();
          if (!atual || atual.status !== "rolado") return { changes: 0 };
          const agora = new Date();
          let encontroEfeitoAtualizadoId: string | null = null;
          const resultadoUpdate = tx.update(tests)
            .set({ status: "decidido", outcome: payload.outcome, outcomeNote: notaDecisao, updatedAt: agora })
            .where(and(eq(tests.id, atual.id), eq(tests.status, "rolado")))
            .run();
          if (resultadoUpdate.changes !== 1) return { changes: 0 };

          const modifiersXp = atual.modifiers && typeof atual.modifiers === "object" && !Array.isArray(atual.modifiers)
            ? atual.modifiers as Record<string, unknown> : {};
          const linkXp = modifiersXp.__xpCombate && typeof modifiersXp.__xpCombate === "object" && !Array.isArray(modifiersXp.__xpCombate)
            ? modifiersXp.__xpCombate as Record<string, unknown> : null;
          if (linkXp) {
            const encontroIdXp = typeof linkXp.encontroId === "string" ? linkXp.encontroId : "";
            const requestIdXp = typeof linkXp.requestId === "string" ? linkXp.requestId : "";
            const hashXp = typeof linkXp.hash === "string" ? linkXp.hash : "";
            const [encontroXp] = tx.select().from(combatEncounters).where(and(
              eq(combatEncounters.id, encontroIdXp), eq(combatEncounters.campaignId, atual.campaignId),
            )).limit(1).all();
            if (!encontroXp) throw new Error("encontro_vinculado_inexistente");
            const dadosEncontroXp = encontroXp.data && typeof encontroXp.data === "object" && !Array.isArray(encontroXp.data)
              ? encontroXp.data as Record<string, unknown> : {};
            const acoesXp = Array.isArray(dadosEncontroXp.acoes) ? dadosEncontroXp.acoes : [];
            if (resultadoObjetivo !== undefined && objetivoId && marcoId) {
              // O mesmo marco é único no encontro, mesmo depois de sair do JSON
              // pendente e migrar para o ledger append-only. Um objetivo concluído
              // também não aceita novos avanços nem uma segunda conclusão.
              const acoesNormalizadasXp = tx.select({ payload: combatEncounterActions.payload })
                .from(combatEncounterActions)
                .where(eq(combatEncounterActions.encounterId, encontroXp.id))
                .all()
                .map((linha) => linha.payload);
              const historicoObjetivosXp = [...acoesXp, ...acoesNormalizadasXp];
              const registrosObjetivoXp = historicoObjetivosXp.flatMap((valor) => {
                if (!valor || typeof valor !== "object" || Array.isArray(valor)) return [];
                const registro = valor as Record<string, unknown>;
                return registro.requestId === requestIdXp ? [] : [registro];
              });
              if (registrosObjetivoXp.some((registro) =>
                registro.objetivoId === objetivoId
                && registro.marcoId === marcoId
                && (registro.resultadoObjetivo === "avanco" || registro.resultadoObjetivo === "conclusao"))) {
                throw new Error("marco_objetivo_ja_registrado");
              }
              if (registrosObjetivoXp.some((registro) =>
                registro.objetivoId === objetivoId && registro.resultadoObjetivo === "conclusao")) {
                throw new Error("objetivo_ja_concluido");
              }
            }
            let acaoFinalXp: Record<string, unknown> | null = null;
            type MetadadosEfeitoXp = {
              definicao: DefinicaoEfeitoCombate;
              poderKey: string;
              ruleSetId: string;
              ruleSetFingerprint: string;
              categoriaAcao: CategoriaAcaoEfeito;
              sourceActorId: string;
              sourceCharacterId: string;
              alvos: Array<{ characterId: string; actorId: string; resistido: boolean }>;
            };
            // O map é síncrono, mas o TypeScript não acompanha atribuições
            // feitas dentro do callback. O holder preserva o tipo após o map.
            const metadadosEfeitoXpRef: { current: MetadadosEfeitoXp | null } = { current: null };
            const acoesAtualizadasXp = acoesXp.map((valor) => {
              if (!valor || typeof valor !== "object" || Array.isArray(valor)) return valor;
              const acaoXp = valor as Record<string, unknown>;
              if (acaoXp.requestId !== requestIdXp) return valor;
              if (acaoXp.hash !== hashXp || acaoXp.testId !== atual.id || acaoXp.estado !== "rolada" || acaoFinalXp) {
                throw new Error("evidencia_teste_vinculada_divergente");
              }
              if (resultadoObjetivo !== undefined && (
                acaoXp.categoria !== "objetivo"
                || !["acerto", "acerto_critico"].includes(outcomeDecisao)
              )) throw new Error("resultado_objetivo_exige_categoria_e_sucesso");
              if (alvosEfeitoTodos.length > 0) {
                const categoriaAcao = typeof acaoXp.categoria === "string" ? acaoXp.categoria : "";
                const categoriaAcaoValida = [
                  "conducao", "manipulacao", "hacking", "investigacao", "policia", "trabalho",
                  "social", "exploracao", "combate", "outro", "cura", "controle", "suporte",
                  "objetivo", "interacao",
                ].includes(categoriaAcao);
                if (!categoriaAcaoValida || !["acerto", "acerto_critico"].includes(outcomeDecisao)) {
                  throw new Error("alvos_efeito_exigem_categoria_d10_valida_e_sucesso");
                }
                if (!parametrosEfeito && !["controle", "suporte"].includes(categoriaAcao)) {
                  throw new Error("alvos_legados_exigem_controle_ou_suporte");
                }
                const ids = tx.select({
                  id: characters.id,
                  membershipId: characters.membershipId,
                  isNpc: characters.isNpc,
                }).from(characters).where(and(
                  eq(characters.campaignId, encontroXp.campaignId),
                  inArray(characters.id, alvosEfeitoTodos),
                )).all();
                if (ids.length !== alvosEfeitoTodos.length) {
                  throw new Error("alvo_efeito_fora_da_campanha");
                }
                const participantesSnapshot = Array.isArray(encontroXp.participantes)
                  ? encontroXp.participantes as Record<string, unknown>[]
                  : [];
                const identidadesXp = dadosEncontroXp.__xpPersonagens
                  && typeof dadosEncontroXp.__xpPersonagens === "object"
                  && !Array.isArray(dadosEncontroXp.__xpPersonagens)
                  ? dadosEncontroXp.__xpPersonagens as Record<string, unknown>
                  : {};
                const atorIdPorAlvo = new Map<string, string>();
                for (const alvo of ids) {
                  const participante = participantesSnapshot.find((bruto) => {
                    if (!bruto || typeof bruto !== "object" || Array.isArray(bruto)) return false;
                    const item = bruto as Record<string, unknown>;
                    if (alvo.isNpc) {
                      return item.tipo === "npc" && item.refId === alvo.id
                        && item.atorId === "npc:" + alvo.id;
                    }
                    return item.tipo === "jogador" && item.refId === alvo.membershipId
                      && typeof item.atorId === "string"
                      && (item.characterId === alvo.id || identidadesXp[item.atorId] === alvo.id);
                  });
                  const atorId = participante && typeof participante.atorId === "string"
                    ? participante.atorId : null;
                  if (!atorId) throw new Error("alvo_efeito_nao_participa_do_encontro");
                  atorIdPorAlvo.set(alvo.id, atorId);
                }

                if (parametrosEfeito) {
                  const poderKey = typeof acaoXp.poderKey === "string" ? acaoXp.poderKey : "";
                  const ruleSetIdRegistrado = typeof acaoXp.ruleSetId === "string" ? acaoXp.ruleSetId : "";
                  const fingerprintRegistrada = typeof acaoXp.ruleSetFingerprint === "string"
                    ? acaoXp.ruleSetFingerprint : "";
                  if (!poderKey || !ruleSetIdRegistrado || !fingerprintRegistrada) {
                    throw new Error("efeito_exige_poder_d10_com_ruleset_registrado");
                  }
                  const regrasEfeito = carregarRegrasSincrono(tx, atual.campaignId);
                  if (!regrasEfeito || regrasEfeito.ruleSetId !== ruleSetIdRegistrado
                    || impressaoDigitalRegras(regrasEfeito) !== fingerprintRegistrada) {
                    throw new Error("ruleset_alterado_entre_rolagem_e_decisao");
                  }
                  const poder = regrasEfeito.elementos.get("poder:" + poderKey);
                  const efeitoDoPoder = poder?.definition?.efeitoCombate;
                  if (!poder || poder.ruleSetId !== regrasEfeito.ruleSetId || !efeitoDoPoder) {
                    throw new Error("poder_sem_definicao_canonica_de_efeito");
                  }
                  const definicao: DefinicaoEfeitoCombate = {
                    key: poderKey,
                    ...efeitoDoPoder,
                  };
                  if (!validarDefinicaoEfeitoCombate(definicao)) {
                    throw new Error("definicao_canonica_de_efeito_invalida");
                  }
                  validarParametrosAplicacaoEfeito({
                    definicao,
                    effectKey: poderKey,
                    categoria: definicao.categoria,
                    categoriaAcao: categoriaAcao as CategoriaAcaoEfeito,
                    unidade: definicao.unidade,
                    magnitude: parametrosEfeito.magnitude,
                    duracaoRodadas: parametrosEfeito.duracaoRodadas,
                  });
                  const sourceActorId = typeof acaoXp.atorId === "string" ? acaoXp.atorId : "";
                  const sourceCharacterId = typeof acaoXp.characterId === "string" ? acaoXp.characterId : "";
                  const fonteNoSnapshot = participantesSnapshot.some((bruto) => {
                    if (!bruto || typeof bruto !== "object" || Array.isArray(bruto)) return false;
                    const item = bruto as Record<string, unknown>;
                    if (item.atorId !== sourceActorId) return false;
                    if (item.tipo === "npc") return item.refId === sourceCharacterId;
                    return item.tipo === "jogador"
                      && (item.characterId === sourceCharacterId || identidadesXp[sourceActorId] === sourceCharacterId);
                  });
                  if (!sourceActorId || !sourceCharacterId || !fonteNoSnapshot) {
                    throw new Error("origem_efeito_fora_do_snapshot");
                  }
                  metadadosEfeitoXpRef.current = {
                    definicao,
                    poderKey,
                    ruleSetId: ruleSetIdRegistrado,
                    ruleSetFingerprint: fingerprintRegistrada,
                    categoriaAcao: categoriaAcao as CategoriaAcaoEfeito,
                    sourceActorId,
                    sourceCharacterId,
                    alvos: alvosEfeitoTodos.map((characterId) => ({
                      characterId,
                      actorId: atorIdPorAlvo.get(characterId)!,
                      resistido: alvosEfeitoResistido.includes(characterId),
                    })),
                  };
                }
              }
              acaoFinalXp = {
                ...acaoXp, estado: "decidida", outcomeMestre: payload.outcome,
                justificativaMestre: notaDecisao, decididaEm: agora.toISOString(),
                ...(alvosEfeitoConfirmado.length > 0 ? { alvosEfeitoConfirmado } : {}),
                ...(alvosEfeitoResistido.length > 0 ? { alvosEfeitoResistido } : {}),
                ...(metadadosEfeitoXpRef.current ? {
                  efeitoLifecycleVersion: 1,
                  encounterId: encontroXp.id,
                  testId: atual.id,
                  efeitoMagnitudeConfirmada: parametrosEfeito?.magnitude,
                  efeitoDuracaoRodadas: parametrosEfeito?.duracaoRodadas,
                } : {}),
                ...(resultadoObjetivo ? { resultadoObjetivo, objetivoId, marcoId } : {}),
                ...(momentoCriticoBruto === true ? { momentoCriticoConfirmado: true } : {}),
              };
              return acaoFinalXp;
            });
            const metadadosEfeitoXp = metadadosEfeitoXpRef.current;
            if (!acaoFinalXp) throw new Error("evidencia_teste_vinculada_ausente");

            // A decisão é o evento final de contribuição: persiste em tabela
            // append-only, com sequência por encontro e hash do payload completo.
            // O hash original da solicitação fica preservado em `hash` para
            // validar o vínculo TEST-1; `payload_hash` protege o registro imutável.
            const payloadHashXp = createHash("sha256").update(JSON.stringify(acaoFinalXp)).digest("hex");
            const ultimaAcaoXp = tx.select({ sequence: combatEncounterActions.sequence })
              .from(combatEncounterActions)
              .where(eq(combatEncounterActions.encounterId, encontroXp.id))
              .orderBy(desc(combatEncounterActions.sequence)).limit(1).get();
            let sequenceXp = (ultimaAcaoXp?.sequence ?? -1) + 1;
            tx.insert(combatEncounterActions).values({
              encounterId: encontroXp.id,
              sequence: sequenceXp++,
              requestId: requestIdXp,
              payloadHash: payloadHashXp,
              payload: acaoFinalXp,
              createdAt: agora,
            }).run();

            if (metadadosEfeitoXp) {
              const linhasLedger = tx.select({
                sequence: combatEncounterActions.sequence,
                requestId: combatEncounterActions.requestId,
                payloadHash: combatEncounterActions.payloadHash,
                payload: combatEncounterActions.payload,
              }).from(combatEncounterActions)
                .where(eq(combatEncounterActions.encounterId, encontroXp.id))
                .orderBy(combatEncounterActions.sequence)
                .all();
              const eventosEfeito: EventoEfeitoCombate[] = [];
              for (const linha of linhasLedger) {
                const payload = linha.payload && typeof linha.payload === "object" && !Array.isArray(linha.payload)
                  ? linha.payload as Record<string, unknown> : null;
                if (!payload || typeof payload.tipo !== "string" || !payload.tipo.startsWith("efeito_")) continue;
                const hashPersistido = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
                const { hash: hashLogico, ...baseEvento } = payload;
                const hashLogicoEsperado = createHash("sha256").update(JSON.stringify(baseEvento)).digest("hex");
                if (payload.requestId !== linha.requestId || payload.sequence !== linha.sequence
                  || hashLogico !== hashLogicoEsperado || linha.payloadHash !== hashPersistido) {
                  throw new Error("ledger_de_efeitos_corrompido");
                }
                eventosEfeito.push(payload as unknown as EventoEfeitoCombate);
              }

              const rodadaAtual = encontroXp.rodada;
              let estadosEfeito = reconstruirEfeitosCombate(eventosEfeito, rodadaAtual);
              const gravarEventoEfeito = (base: Record<string, unknown>) => {
                const evento: Record<string, unknown> = {
                  ...base,
                  hash: createHash("sha256").update(JSON.stringify(base)).digest("hex"),
                };
                const requestIdEvento = evento.requestId;
                if (typeof requestIdEvento !== "string" || !requestIdEvento.trim()) {
                  throw new Error("request_id_efeito_invalido");
                }
                const payloadHash = createHash("sha256").update(JSON.stringify(evento)).digest("hex");
                tx.insert(combatEncounterActions).values({
                  encounterId: encontroXp.id,
                  sequence: sequenceXp++,
                  requestId: requestIdEvento,
                  payloadHash,
                  payload: evento,
                  createdAt: agora,
                }).run();
                eventosEfeito.push(evento as unknown as EventoEfeitoCombate);
                estadosEfeito = reconstruirEfeitosCombate(eventosEfeito, rodadaAtual);
              };

              // Materializa os efeitos vencidos antes de processar novas aplicações.
              for (const estado of [...estadosEfeito]) {
                if (estado.estado !== "ativo" || rodadaAtual <= estado.expiraAposRodada) continue;
                gravarEventoEfeito({
                  tipo: "efeito_expirado",
                  encounterId: encontroXp.id,
                  requestId: `efeito:expirar:${encontroXp.id}:${estado.effectId}:${rodadaAtual}`,
                  sequence: sequenceXp,
                  rodada: rodadaAtual,
                  effectId: estado.effectId,
                  em: agora.toISOString(),
                });
              }

              for (const alvo of metadadosEfeitoXp.alvos) {
                if (alvo.resistido) {
                  gravarEventoEfeito({
                    tipo: "efeito_resistido",
                    encounterId: encontroXp.id,
                    requestId: `efeito:resistido:${atual.id}:${alvo.characterId}`,
                    sequence: sequenceXp,
                    rodada: rodadaAtual,
                    effectId: randomUUID(),
                    testId: atual.id,
                    sourceActorId: metadadosEfeitoXp.sourceActorId,
                    sourceCharacterId: metadadosEfeitoXp.sourceCharacterId,
                    targetActorId: alvo.actorId,
                    targetCharacterId: alvo.characterId,
                    effectKey: metadadosEfeitoXp.poderKey,
                    ruleSetId: metadadosEfeitoXp.ruleSetId,
                    ruleSetFingerprint: metadadosEfeitoXp.ruleSetFingerprint,
                    categoria: metadadosEfeitoXp.definicao.categoria,
                    categoriaAcao: metadadosEfeitoXp.categoriaAcao,
                    motivo: notaDecisao || "Resistência confirmada pelo Mestre.",
                    em: agora.toISOString(),
                  });
                  continue;
                }

                const ativos = estadosEfeito.filter((estado) =>
                  estado.estado === "ativo"
                  && estado.expiraAposRodada >= rodadaAtual
                  && estado.targetCharacterId === alvo.characterId
                  && estado.effectKey === metadadosEfeitoXp!.poderKey,
                );
                const politica = metadadosEfeitoXp.definicao.politicaEmpilhamento;
                if (politica === "rejeitar" && ativos.length > 0) {
                  throw new Error("efeito_ja_ativo_para_o_alvo");
                }
                if (politica === "renovar" && ativos.length > 1) {
                  throw new Error("mais_de_um_efeito_ativo_para_renovacao");
                }
                if (politica === "renovar" && ativos.length === 1) {
                  const existente = ativos[0]!;
                  if (existente.sourceActorId !== metadadosEfeitoXp.sourceActorId
                    || existente.sourceCharacterId !== metadadosEfeitoXp.sourceCharacterId) {
                    throw new Error("renovacao_de_efeito_exige_mesma_origem");
                  }
                  if (existente.ruleSetId !== metadadosEfeitoXp.ruleSetId
                    || existente.ruleSetFingerprint !== metadadosEfeitoXp.ruleSetFingerprint) {
                    throw new Error("renovacao_de_efeito_exige_mesmo_ruleset");
                  }
                  gravarEventoEfeito({
                    tipo: "efeito_renovado",
                    encounterId: encontroXp.id,
                    requestId: `efeito:renovar:${atual.id}:${alvo.characterId}:${existente.effectId}`,
                    sequence: sequenceXp,
                    rodada: rodadaAtual,
                    effectId: existente.effectId,
                    duracaoRodadas: parametrosEfeito!.duracaoRodadas,
                    expiraAposRodada: rodadaAtual + parametrosEfeito!.duracaoRodadas - 1,
                    em: agora.toISOString(),
                  });
                  continue;
                }
                if (politica === "substituir") {
                  for (const existente of ativos) {
                    gravarEventoEfeito({
                      tipo: "efeito_removido",
                      encounterId: encontroXp.id,
                      requestId: `efeito:substituir:${atual.id}:${alvo.characterId}:${existente.effectId}`,
                      sequence: sequenceXp,
                      rodada: rodadaAtual,
                      effectId: existente.effectId,
                      motivo: "Substituído por nova aplicação confirmada pelo Mestre.",
                      em: agora.toISOString(),
                    });
                  }
                }

                gravarEventoEfeito({
                  tipo: "efeito_aplicado",
                  encounterId: encontroXp.id,
                  requestId: `efeito:aplicar:${atual.id}:${alvo.characterId}`,
                  sequence: sequenceXp,
                  rodada: rodadaAtual,
                  effectId: randomUUID(),
                  testId: atual.id,
                  sourceActorId: metadadosEfeitoXp.sourceActorId,
                  sourceCharacterId: metadadosEfeitoXp.sourceCharacterId,
                  targetActorId: alvo.actorId,
                  targetCharacterId: alvo.characterId,
                  effectKey: metadadosEfeitoXp.poderKey,
                  ruleSetId: metadadosEfeitoXp.ruleSetId,
                  ruleSetFingerprint: metadadosEfeitoXp.ruleSetFingerprint,
                  categoria: metadadosEfeitoXp.definicao.categoria,
                  categoriaAcao: metadadosEfeitoXp.categoriaAcao,
                  unidade: metadadosEfeitoXp.definicao.unidade,
                  magnitude: parametrosEfeito!.magnitude,
                  duracaoRodadas: parametrosEfeito!.duracaoRodadas,
                  expiraAposRodada: rodadaAtual + parametrosEfeito!.duracaoRodadas - 1,
                  definicao: metadadosEfeitoXp.definicao,
                  em: agora.toISOString(),
                });
              }
              encontroEfeitoAtualizadoId = encontroXp.id;
            }

            // Mantém no JSON apenas ações ainda pendentes/roladas e eventos
            // legados. A decisão concluída não é regravada em lista crescente.
            const acoesRestantesXp = acoesAtualizadasXp.filter((valor) =>
              !(valor && typeof valor === "object" && !Array.isArray(valor)
                && (valor as Record<string, unknown>).requestId === requestIdXp),
            );
            tx.update(combatEncounters).set({
              data: { ...dadosEncontroXp, acoes: acoesRestantesXp }, updatedAt: agora,
            }).where(eq(combatEncounters.id, encontroXp.id)).run();
          } else if (alvosEfeitoConfirmado.length > 0 || resultadoObjetivo !== undefined || momentoCriticoBruto === true) {
            throw new Error("evidencia_exige_acao_vinculada_ao_encontro");
          }
          return { changes: resultadoUpdate.changes, encontroEfeitoAtualizadoId };
        });
      } catch (e) {
        const motivo = e instanceof Error ? e.message : "falha";
        cb?.({ ok: false, erro: "Não foi possível sincronizar a decisão com o encontro", codigo: motivo });
        return;
      }
      if (gravacao.changes !== 1) {
        const [atual] = await db.select({ status: tests.status }).from(tests).where(eq(tests.id, teste.id)).limit(1);
        cb?.({
          ok: false,
          erro: "O estado do teste mudou; atualize antes de decidir",
          status: atual?.status ?? "inexistente",
        });
        return;
      }
      // gancho determinístico PÓS-PRIMEIRA-GRAVAÇÃO: tests já foi
      // atualizado — o lease cobre emissões e registrarChat finais
      await pausaTesteEmit(JSON.stringify({ ...payload, fase: "pos-write" }));
      if (gravacao.encontroEfeitoAtualizadoId && teste.sessionId) {
        io.to(`sessao:${teste.sessionId}`).emit("mesa:efeitos:atualizados", {
          campaignId: teste.campaignId,
          encounterId: gravacao.encontroEfeitoAtualizadoId,
        });
      }
      const [char] = await db.select().from(characters).where(eq(characters.id, teste.characterId)).limit(1);
      const decisao = {
        testId: teste.id, sessionId: teste.sessionId, characterId: teste.characterId,
        characterName: char?.name, outcome: payload.outcome, nota: notaDecisao,
        decididoPor: await nomeUsuario(u.id), visibility: teste.visibility,
      };
      // fail-closed: só "publica" vai à sala; "privada" só a
      // mestre+dono; "mestre"/"secreta"/desconhecida só a mestres
      const classeDec = classeVisibilidadeTeste(teste.visibility);
      if (classeDec === "publica") {
        io.to(`sessao:${teste.sessionId}`).emit("mesa:decisao", { ...decisao, nota: decisao.nota, visibility: "publica" });
      }
      // versão integral: só mestres e dono ATUAL do personagem — e o
      // dono somente quando o teste é explicitamente "privada"
      const mestres = await mestresDaCampanha(teste.campaignId);
      await emitirPrivadoCampanha(teste.campaignId, mestres, "mesa:decisao", decisao, ["mestre"]);
      let donoUserId: string | null = null;
      if (char) {
        const [md] = await db.select().from(memberships).where(eq(memberships.id, char.membershipId)).limit(1);
        donoUserId = md?.userId ?? null;
        if (donoUserId && classeDec !== "mestre") {
          await emitirPrivadoCampanha(teste.campaignId, [donoUserId], "mesa:decisao", decisao);
        }
      }
      await registrarChat(io, {
        campaignId: teste.campaignId, sessionId: teste.sessionId, authorId: u.id,
        kind: "decisao", content: `Decisão: ${payload.outcome}${notaDecisao ? ` — ${notaDecisao}` : ""}`,
        // a nota narrativa segue a mesma classificação do teste —
        // decisão reservada NUNCA vira mensagem pública
        visibility: visibilidadeChatDoTeste(teste.visibility),
        recipients: classeDec === "privada" && donoUserId ? [donoUserId] : undefined,
      });
      cb?.({ ok: true });
    });

    // ---------- turnos (mestre) ----------
    on(socket, "mesa:turno", async (payload: {
      sessionId?: string; acao?: string;
      ordem?: string[]; primeiro?: number; pular?: number; dados?: number; npcs?: string[];
    }, cb?: (r: unknown) => void) => {
      const u = usuario();
      if (!u || !payload?.sessionId || !payload.acao) { cb?.({ ok: false, erro: "Dados inválidos" }); return; }
      if (payload.acao === "iniciativa" && (
        !Number.isInteger(payload.dados ?? 1) || (payload.dados ?? 1) < 1 || (payload.dados ?? 1) > INICIATIVA_DADOS_MAX
        || (payload.npcs !== undefined && (!Array.isArray(payload.npcs) || payload.npcs.length > 20
          || payload.npcs.some((id) => typeof id !== "string" || !id.trim())
          || new Set(payload.npcs).size !== payload.npcs.length))
      )) { cb?.({ ok: false, erro: "Dados de iniciativa inválidos" }); return; }
      if (!consumirOuRecusar(socket, "turno", cb)) return;
      const ctx = await resolverCtx(socket, payload.sessionId);
      if ("erro" in ctx) { cb?.({ ok: false, erro: ctx.erro }); return; }
      if (ctx.papel !== "mestre") { cb?.({ ok: false, erro: "Só o mestre controla turnos" }); return; }

      let t = await turnoAtual(payload.sessionId);
      await pausaTesteEmit(JSON.stringify(payload));
      if (!t) {
        const id = randomUUID();
        await db.insert(turns).values({ id, sessionId: payload.sessionId, state: { ordem: [], atual: -1, ativo: false }, updatedBy: u.id, updatedAt: new Date() });
        [t] = await db.select().from(turns).where(eq(turns.id, id)).limit(1);
      }
      const state = { ...((t.state ?? {}) as Record<string, unknown>) } as {
        ordem?: string[]; atual?: number; ativo?: boolean; iniciativa?: ResultadoIniciativa[];
      };
      state.ordem = state.ordem ?? [];
      const n = state.ordem.length;

      const rotuloMembro = async (membershipId: string) => {
        const [m] = await db.select().from(memberships).where(eq(memberships.id, membershipId)).limit(1);
        if (!m) return "?";
        return nomeUsuario(m.userId);
      };
      const rotuloAtor = async (atorId: string) => {
        if (!atorId.startsWith("npc:")) return rotuloMembro(atorId);
        const [npc] = await db.select({ name: characters.name }).from(characters).where(and(
          eq(characters.id, atorId.slice(4)), eq(characters.campaignId, ctx.sessao.campaignId),
        )).limit(1);
        return npc?.name ?? "NPC";
      };

      switch (payload.acao) {
        case "iniciar": {
          if (payload.ordem?.length) state.ordem = payload.ordem;
          // Sem participantes válidos não existe sequência de turnos:
          // recusa antes de persistir {ativo:true, ordem:[]} — estado
          // que quebrava a renderização da mesa no cliente.
          const nn = state.ordem.length;
          if (nn === 0) { cb?.({ ok: false, erro: "Sem participantes para iniciar os turnos" }); return; }
          delete state.iniciativa;
          state.ativo = true;
          state.atual = payload.primeiro !== undefined ? Math.min(Math.max(0, payload.primeiro), nn - 1) : 0;
          break;
        }
        case "iniciativa": {
          const npcIds = payload.npcs ?? [];
          const jogadores = await db.select({
            membershipId: memberships.id, username: users.username, displayName: users.displayName,
          }).from(memberships).innerJoin(users, eq(memberships.userId, users.id)).where(and(
            eq(memberships.campaignId, ctx.sessao.campaignId),
            eq(memberships.role, "jogador"), eq(memberships.status, "ativo"),
          ));
          const npcs = npcIds.length ? await db.select({
            id: characters.id, name: characters.name, data: characters.data,
          }).from(characters).innerJoin(memberships, eq(characters.membershipId, memberships.id)).where(and(
            eq(characters.campaignId, ctx.sessao.campaignId), eq(characters.isNpc, true),
            eq(characters.status, "aprovada"), eq(memberships.status, "ativo"), inArray(characters.id, npcIds),
          )) : [];
          if (npcs.length !== npcIds.length || npcs.some((npc) => !npcFichaVisivel(npc.data))) {
            cb?.({ ok: false, erro: "NPC inválido ou ainda não revelado" });
            return;
          }
          const participantes = [
            ...jogadores.map((j) => ({ atorId: j.membershipId, nome: j.displayName || j.username })),
            ...npcs.map((npc) => ({ atorId: `npc:${npc.id}`, nome: npc.name })),
          ];
          if (!participantes.length) { cb?.({ ok: false, erro: "Nenhum participante elegível para iniciativa" }); return; }
          state.iniciativa = calcularIniciativa(participantes, payload.dados ?? 1, (quantidade) => rolarLados(20, quantidade));
          state.ordem = state.iniciativa.map((resultado) => resultado.atorId);
          state.ativo = true;
          state.atual = 0;
          break;
        }
        case "avancar":
          if (state.ativo && n > 0) state.atual = ((state.atual ?? -1) + 1) % n;
          break;
        case "voltar":
          if (state.ativo && n > 0) state.atual = ((state.atual ?? 0) - 1 + n) % n;
          break;
        case "pular": {
          const pular = payload.pular ?? 1;
          if (state.ativo && n > 0) state.atual = (((state.atual ?? -1) + pular) % n + n) % n;
          break;
        }
        case "definirOrdem":
          if (Array.isArray(payload.ordem)) {
            state.ordem = payload.ordem; delete state.iniciativa;
            if (state.atual !== undefined && state.atual >= state.ordem.length) state.atual = state.ordem.length - 1;
            // Ordem esvaziada encerra a sequência — {ativo:true, ordem:[]}
            // é estado inválido que a mesa não consegue renderizar.
            if (!state.ordem.length) state.ativo = false;
          }
          break;
        case "encerrar":
          state.ativo = false;
          delete state.iniciativa;
          break;
        default:
          cb?.({ ok: false, erro: "Ação inválida" }); return;
      }

      await pausaTesteEmit(JSON.stringify(payload));
      await db.update(turns).set({ state: state as never, updatedBy: u.id, updatedAt: new Date() }).where(eq(turns.id, t.id));
      // gancho determinístico PÓS-PRIMEIRA-GRAVAÇÃO: turns persistido —
      // o lease cobre emissão e registrarChat finais
      await pausaTesteEmit(JSON.stringify({ ...payload, fase: "pos-write" }));
      io.to(`sessao:${payload.sessionId}`).emit("mesa:turnos", { sessionId: payload.sessionId, turnos: state });
      const atualId = state.ativo && state.atual !== undefined && state.atual >= 0 ? state.ordem[state.atual] : null;
      const rotulo = atualId ? state.iniciativa?.find((r) => r.atorId === atualId)?.nome ?? await rotuloAtor(atualId) : null;
      await registrarChat(io, {
        campaignId: ctx.sessao.campaignId, sessionId: ctx.sessao.id, authorId: u.id,
        kind: "evento",
        content: payload.acao === "iniciar" ? `Turnos iniciados${rotulo ? ` — começa ${rotulo}` : ""}`
          : payload.acao === "iniciativa" ? `Iniciativa (${payload.dados ?? 1}d20): ${(state.iniciativa ?? []).map((r) => `${r.nome} (${r.dados.join(" + ")} = ${r.total})`).join(" → ")}`
          : payload.acao === "encerrar" ? "Sequência de turnos encerrada"
          : payload.acao === "avancar" || payload.acao === "voltar" || payload.acao === "pular" ? `Turno: ${rotulo ?? "—"}`
          : "Ordem de turnos atualizada",
        visibility: "publica",
      });
      cb?.({ ok: true, turnos: state });
    });

    // ---------- temporizador (mestre) ----------
    on(socket, "mesa:timer", async (payload: { sessionId?: string; acao?: string; duracaoSegundos?: number }, cb?: (r: unknown) => void) => {
      const u = usuario();
      if (!u || !payload?.sessionId || !payload.acao) { cb?.({ ok: false, erro: "Dados inválidos" }); return; }
      if (!consumirOuRecusar(socket, "turno", cb)) return;
      const ctx = await resolverCtx(socket, payload.sessionId);
      if ("erro" in ctx) { cb?.({ ok: false, erro: ctx.erro }); return; }
      if (ctx.papel !== "mestre") { cb?.({ ok: false, erro: "Só o mestre controla o temporizador" }); return; }

      // colunas explícitas: select() completo parsearia vtt_state (json) e
      // uma corrupção ali derrubaria o temporizador junto com a mesa virtual
      const [s] = await db.select({ id: sessions.id, campaignId: sessions.campaignId, timerState: sessions.timerState })
        .from(sessions).where(eq(sessions.id, payload.sessionId)).limit(1);
      if (!s) { cb?.({ ok: false, erro: "Sessão não encontrada" }); return; }
      const atual = (s.timerState ?? {}) as { status?: string; remainingMs?: number; totalMs?: number; endsAt?: number };
      const agora = Date.now();
      let novo: Record<string, unknown>;

      switch (payload.acao) {
        case "iniciar": {
          const seg = duracaoTimerValida(payload.duracaoSegundos ?? 300);
          if (seg === null) { cb?.({ ok: false, erro: ERRO_DURACAO_TIMER }); return; }
          const dur = seg * 1000;
          novo = { status: "rodando", endsAt: agora + dur, remainingMs: dur, totalMs: dur };
          break;
        }
        case "pausar": {
          const rest = atual.endsAt ? Math.max(0, atual.endsAt - agora) : (atual.remainingMs ?? 0);
          novo = { status: "pausado", remainingMs: rest, totalMs: atual.totalMs ?? rest };
          break;
        }
        case "retomar": {
          const rest = atual.remainingMs ?? 0;
          novo = rest > 0 ? { status: "rodando", endsAt: agora + rest, remainingMs: rest, totalMs: atual.totalMs ?? rest } : { status: "parado", remainingMs: 0, totalMs: atual.totalMs ?? 0 };
          break;
        }
        case "reiniciar": {
          let seg: number;
          if (payload.duracaoSegundos !== undefined) {
            const v = duracaoTimerValida(payload.duracaoSegundos);
            if (v === null) { cb?.({ ok: false, erro: ERRO_DURACAO_TIMER }); return; }
            seg = v;
          } else {
            seg = atual.totalMs ? Math.ceil(atual.totalMs / 1000) : 300;
          }
          const dur = seg * 1000;
          novo = { status: "rodando", endsAt: agora + dur, remainingMs: dur, totalMs: dur };
          break;
        }
        case "encerrar":
          novo = { status: "parado", remainingMs: 0, totalMs: atual.totalMs ?? 0 };
          break;
        default:
          cb?.({ ok: false, erro: "Ação inválida" }); return;
      }
      await pausaTesteEmit(JSON.stringify(payload));
      await db.update(sessions).set({ timerState: novo as never, updatedAt: new Date() }).where(eq(sessions.id, s.id));
      agendarAutosave(s.campaignId);
      // gancho determinístico PÓS-PRIMEIRA-GRAVAÇÃO: timerState persistido
      await pausaTesteEmit(JSON.stringify({ ...payload, fase: "pos-write" }));
      const estadoTimer = { sessionId: s.id, ...novo, servidorAgora: agora };
      io.to(`sessao:${s.id}`).emit("mesa:timer", estadoTimer);
      cb?.({ ok: true, timer: estadoTimer });
    });
  });

  // ---------- ticker do temporizador (sincronização servidor→clientes) ----------
  setInterval(async () => {
    try {
      // só as colunas do timer: vtt_state corrompido não pode parar o ticker
      const rodando = await db.select({ id: sessions.id, campaignId: sessions.campaignId, timerState: sessions.timerState }).from(sessions);
      for (const s of rodando) {
        const ts = s.timerState as { status?: string; endsAt?: number; remainingMs?: number; totalMs?: number } | null;
        if (!ts || ts.status !== "rodando") continue;
        // barreira/lease: o ticker NÃO pode persistir estado calculado
        // sobre dados pré-restore — pula a sessão durante restauração
        // e segura um lease durante a escrita+emissão de cada parada
        if (barreiraRestauracaoAtiva(s.campaignId)) continue;
        const relTick = adquirirOperacaoCampanha(s.campaignId);
        if (!relTick) continue; // corrida: barreira subiu entre a checagem e a aquisição
        try {
        // recuperação pós-restart: se endsAt faltar, reconstrói a partir de remainingMs persistido
        const endsAt = ts.endsAt ?? (ts.remainingMs ? Date.now() + ts.remainingMs : 0);
        if (!endsAt) {
          const parado = { status: "parado", remainingMs: 0, totalMs: ts.totalMs ?? 0 };
          await db.update(sessions).set({ timerState: parado as never }).where(eq(sessions.id, s.id));
          agendarAutosave(s.campaignId);
          io.to(`sessao:${s.id}`).emit("mesa:timer", { sessionId: s.id, ...parado, servidorAgora: Date.now() });
          continue;
        }
        const rest = Math.max(0, endsAt - Date.now());
        if (rest <= 0) {
          const parado = { status: "parado", remainingMs: 0, totalMs: ts.totalMs ?? 0 };
          await db.update(sessions).set({ timerState: parado as never }).where(eq(sessions.id, s.id));
          agendarAutosave(s.campaignId);
          io.to(`sessao:${s.id}`).emit("mesa:timer", { sessionId: s.id, ...parado, servidorAgora: Date.now() });
        } else {
          io.to(`sessao:${s.id}`).emit("mesa:timer", {
            sessionId: s.id, status: "rodando", remainingMs: rest, totalMs: ts.totalMs, endsAt: ts.endsAt, servidorAgora: Date.now(),
          });
        }
        } finally {
          relTick();
        }
      }
    } catch { /* ticker não pode derrubar o servidor */ }
  }, 1000);
}

// expõe helpers usados por outros módulos
export { emitirMensagem, mestresDaCampanha, nomeUsuario, registrarChat, rolarLados };
