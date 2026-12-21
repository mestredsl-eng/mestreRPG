import { Router, type Request } from "express";
import { and, asc, desc, eq, gte, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/index.js";
import {
  characters,
  inventoryEntries,
  equipmentEntries,
  vehicles,
  financialAccounts,
  moneyTransactions,
  operacaoEstornos,
  itemTemplates,
  sheetVersions,
  memberships,
  auditLogs,
  campaignRelogioMundo,
  ruleSets,
  ruleDefinitions,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { carregarPersonagemComAcesso } from "./personagens.js";
import { requireLeasePersonagem } from "../lib/permissoes.js";
import { somenteEnviados } from "../lib/parcial.js";
import { carregarRegras, montarRegrasCampanha, carregarConfigRegrasCompleta, configRegrasSchema, avaliarPrerequisitosAquisicao, dadosEconomicosDefinicao, dadosEconomicosRegistro, CAMPOS_ECONOMICOS_ACERVO, type ElementoRegra } from "../lib/regras.js";
import { estruturaFichaSchema, todosCampos } from "../lib/ficha.js";
import { audit } from "../lib/audit.js";
import { emitirCampanha } from "../lib/io.js";
import { morteVigente } from "../lib/morte.js";
import { mundoAgoraNaTx } from "../lib/relogio-mundo-tx.js";
import {
  CHAVE_CAIXAO_VAMPIRICO, CHAVE_VAMPIRO, ehVampiroNaTx, lerEstadoVampiro,
  lerMarcadorCaixaoVampirico, colocarVampiroNoCaixao, retirarVampiroDoCaixao,
  marcarCaixaoVampiricoDestruidoNaTx, registrarMorteAposDestruicaoCaixaoNaTx,
  ehItemCaixaoPessoal,
} from "../lib/vampiros.js";
import {
  NecessidadeErro, necessidadesProjetadasNaTx, satisfazerNecessidadeNaTx,
} from "../lib/necessidades.js";

const db = getDb();
export const patrimonioRouter = Router({ mergeParams: true });
patrimonioRouter.use(requireAuth);
// inventário/equipamentos/veículos/finanças são estado exportado da
// campanha: mutações sob /api/characters/:characterId seguram lease
// de operação (drenadas pela restauração) até o fim real da resposta
patrimonioRouter.use(requireLeasePersonagem());

// ---------- helpers ----------

type Acesso = { personagem: typeof characters.$inferSelect; ehMestre: boolean; ehDono: boolean };

async function acessoOuErro(req: Request, res: import("express").Response): Promise<Acesso | null> {
  const acesso = await carregarPersonagemComAcesso(req);
  if ("erro" in acesso) {
    res.status(acesso.erro ?? 500).json({ erro: acesso.erro === 404 ? "Personagem não encontrado" : "Sem permissão" });
    return null;
  }
  // Personagem arquivado: somente leitura — nenhuma rota de patrimônio
  // pode alterar inventário, equipamentos, veículos ou finanças.
  if (acesso.personagem.status === "arquivado" && req.method !== "GET") {
    res.status(403).json({ erro: "Personagem arquivado — restaure-o antes de alterar" });
    return null;
  }
  return { personagem: acesso.personagem, ehMestre: acesso.ehMestre, ehDono: acesso.ehDono };
}

async function configPatrimonio(campaignId: string) {
  // Rotas que só precisam de configuração não devem materializar todas as
  // rule_definitions nem criar ruleset como efeito colateral de uma leitura.
  // Aquisições e consultas do Acervo continuam chamando carregarRegras()
  // explicitamente nos pontos em que a biblioteca é realmente necessária.
  return carregarConfigRegrasCompleta(campaignId);
}

// ---------- Pré-requisitos do Acervo em aquisições de patrimônio ----------

const regraRefSchema = z.object({
  kind: z.string().min(1).max(40),
  key: z.string().min(1).max(80),
});
export type RegraRef = z.infer<typeof regraRefSchema>;

/** Lê o vínculo salvo pelo mestre no template; valores inválidos falham fechado. */
function lerRegraTemplate(data: unknown): { regra: RegraRef | null; invalida: boolean } {
  const registro = data && typeof data === "object" && !Array.isArray(data)
    ? data as Record<string, unknown>
    : {};
  const raw = registro.regra;
  if (raw === undefined || raw === null) return { regra: null, invalida: false };
  const parsed = regraRefSchema.safeParse(raw);
  return parsed.success
    ? { regra: parsed.data, invalida: false }
    : { regra: null, invalida: true };
}

function mesmaRegraRef(a: RegraRef | null | undefined, b: RegraRef | null | undefined): boolean {
  return (a?.kind ?? null) === (b?.kind ?? null) && (a?.key ?? null) === (b?.key ?? null);
}

/** Estrutura publicada da ficha do personagem (null se não houver). */
async function estruturaDoPersonagem(p: typeof characters.$inferSelect) {
  if (!p.templateVersionId) return null;
  const [v] = await db.select().from(sheetVersions).where(eq(sheetVersions.id, p.templateVersionId)).limit(1);
  if (!v) return null;
  const parse = estruturaFichaSchema.safeParse(v.structure);
  return parse.success ? parse.data : null;
}

/**
 * Valida pré-requisitos de um elemento do Acervo contra a ficha do
 * personagem. Retorna null quando a aquisição é permitida; caso
 * contrário {status, erro} pronto para res.json. O mestre só ignora
 * com `ignorarPrerequisitos === true` explícito — auditado pelo caller.
 */
interface AvaliacaoAquisicao {
  /** elemento canônico resolvido no ruleset da campanha (null sem vínculo) */
  elemento: ElementoRegra | null;
  /** resposta de erro pronta, ou null quando a aquisição é permitida */
  negacao: { status: number; erro: string; detalhes?: unknown } | null;
  /** mestre ignorou explicitamente — caller DEVE auditar */
  bypass: boolean;
}

/**
 * Caminho canônico de avaliação de pré-requisitos do Acervo. Resolve o
 * elemento em rule_definitions (nunca confia em nome/dados do cliente) e
 * delega a `avaliarPrerequisitosAquisicao` (motor único em regras.ts).
 * Mestre só passa com `ignorar === true` explícito — bypass auditável.
 */
async function avaliarAquisicao(
  a: Acesso,
  regra: RegraRef | undefined,
  ignorar: boolean | undefined,
  alvo: typeof characters.$inferSelect = a.personagem,
): Promise<AvaliacaoAquisicao> {
  const vazio = { elemento: null, negacao: null, bypass: false };
  if (!regra) return vazio;
  const estrutura = await estruturaDoPersonagem(alvo);
  if (!estrutura) {
    return { ...vazio, negacao: { status: 403, erro: "Personagem sem ficha publicada — impossível verificar pré-requisitos do Acervo" } };
  }
  const regras = await carregarRegras(alvo.campaignId);
  const dados = (alvo.data ?? {}) as Record<string, unknown>;
  const r = avaliarPrerequisitosAquisicao(estrutura, dados, regras, regra.kind, regra.key);
  if (r.ok) return { elemento: r.elemento, negacao: null, bypass: false };

  // O bypass só ignora níveis insuficientes de requisitos existentes.
  // Nunca pode reativar elemento desativado, aceitar referência inexistente
  // ou mascarar pré-requisito apontando para chave ausente nas regras.
  const elementoDesativado = r.elemento?.definition.disponivel === false;
  const prerequisitoInvalido = r.requisitos.some((q) => q.inexistente || q.indisponivel);
  const prerequisitoIndisponivel = r.requisitos.some((q) => q.indisponivel);
  const podeIgnorar = !!r.elemento && !elementoDesativado && !prerequisitoInvalido;
  if (a.ehMestre && ignorar === true && podeIgnorar) {
    return { elemento: r.elemento, negacao: null, bypass: true };
  }

  const erro = !r.elemento
    ? "Elemento do Acervo não encontrado"
    : elementoDesativado
      ? `"${r.elemento.name}" está desativado nesta campanha`
      : prerequisitoIndisponivel
        ? `"${r.elemento.name}" possui pré-requisito desativado nas regras da campanha`
        : prerequisitoInvalido
          ? `"${r.elemento.name}" possui pré-requisito inexistente nas regras da campanha`
          : `Pré-requisitos não atendidos para "${r.elemento.name}"`;
  return {
    elemento: r.elemento,
    bypass: false,
    negacao: {
      status: 403,
      erro,
      detalhes: { requisitos: r.requisitos, mensagens: r.mensagens },
    },
  };
}

/** Aplica a identidade canônica do elemento ao registro persistido:
 *  nome/categoria/descrição vêm do ruleset — o cliente não pode usar a
 *  referência de um elemento livre para "vestir" outro nome. */
function identidadeDoElemento<T extends { name: string; category?: string | null; description?: string | null }>(
  base: T, elemento: ElementoRegra | null,
): T {
  if (!elemento) return base;
  const descricao = (elemento.definition as { descricao?: string }).descricao;
  return {
    ...base,
    name: elemento.name,
    category: elemento.category ?? base.category ?? null,
    description: descricao ?? base.description ?? null,
  };
}

const paraCentavos = (valor: number, casas: number) => Math.round(valor * 10 ** casas);
const deCentavos = (cents: number, casas: number) => cents / 10 ** casas;

function emitir(personagem: typeof characters.$inferSelect) {
  emitirCampanha(personagem.campaignId, "patrimonio:atualizado", { characterId: personagem.id });
}

// ---------- integridade inventário ↔ equipamentos ----------
// Regra do projeto: equipar separa EXATAMENTE 1 unidade do estoque.
// O equipamento carrega um snapshot completo do item para poder devolver
// a unidade ao inventário mesmo que a pilha original tenha zerado.

type ItemInventario = typeof inventoryEntries.$inferSelect;

function snapshotItem(item: ItemInventario) {
  return {
    name: item.name,
    description: item.description ?? undefined,
    category: item.category ?? undefined,
    location: item.location ?? undefined,
    condition: item.condition ?? undefined,
    weight: item.weight ?? undefined,
    data: (item.data ?? {}) as Record<string, unknown>,
  };
}

/** Devolve 1 unidade ao inventário dentro da transação: funde na pilha
 *  original se ela ainda existir, senão recria o item a partir do snapshot. */
function devolverUnidadeAoInventario(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  characterId: string,
  snap: ReturnType<typeof snapshotItem>,
  inventoryEntryId: string | undefined,
) {
  if (inventoryEntryId) {
    const [pilha] = tx.select().from(inventoryEntries)
      .where(and(eq(inventoryEntries.id, inventoryEntryId), eq(inventoryEntries.characterId, characterId)))
      .limit(1).all();
    if (pilha) {
      tx.update(inventoryEntries)
        .set({ quantity: pilha.quantity + 1, updatedAt: new Date() })
        .where(eq(inventoryEntries.id, pilha.id)).run();
      return;
    }
  }
  const agora = new Date();
  tx.insert(inventoryEntries).values({
    id: crypto.randomUUID(), characterId,
    name: snap.name, quantity: 1, description: snap.description ?? null,
    category: snap.category ?? null, location: snap.location ?? null,
    condition: snap.condition ?? null, weight: snap.weight ?? null,
    data: { ...(snap.data ?? {}), origemEquipamento: true },
    createdAt: agora, updatedAt: agora,
  }).run();
}

// Campos internos de procedência inventário↔equipamento: escritos
// EXCLUSIVAMENTE pelo fluxo oficial de equipar. O cliente nunca pode
// forjá-los (POST) nem alterá-los/apagá-los (PATCH).
const CAMPOS_PROCEDENCIA = ["origem", "inventoryEntryId", "itemSnapshot", "requestId"] as const;
function limparProcedencia(data: Record<string, unknown> | undefined) {
  if (!data) return data;
  const limpo = { ...data };
  for (const k of CAMPOS_PROCEDENCIA) delete limpo[k];
  return limpo;
}

// O sinalizador legado "equipped" em inventoryEntries.data é estado interno:
// DELETE/transferência o usam para impedir movimentações de itens equipados.
// O cliente não pode forjá-lo por POST/PATCH e bloquear o próprio item.
function limparEstadoInventario(data: Record<string, unknown> | undefined) {
  if (!data) return data;
  const limpo = { ...data };
  delete limpo.equipped;
  // `regra` e `templateId` são procedência controlada pelo servidor:
  // nunca aceitos dentro de data enviada pelo cliente.
  delete limpo.regra;
  delete limpo.templateId;
  // A marca do caixão é exclusivamente servidor-managed.
  delete limpo[CHAVE_CAIXAO_VAMPIRICO];
  return limpo;
}

/** Quantos equipamentos do personagem referenciam este item de inventário
 *  (via data.inventoryEntryId) — usado para bloquear exclusão/transferência. */
function equipamentosDoItem(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  characterId: string,
  itemId: string,
) {
  return tx.select({ id: equipmentEntries.id }).from(equipmentEntries)
    .where(and(
      eq(equipmentEntries.characterId, characterId),
      sql`json_extract(${equipmentEntries.data}, '$.inventoryEntryId') = ${itemId}`,
    )).all();
}

/** Um item continua sendo o caixão pessoal mesmo se só um dos dois
 * marcadores estiver presente. Nenhuma operação financeira pode removê-lo
 * sem passar pelo fluxo explícito de destruição do Mestre. */
function ehCaixaoVinculadoNaTx(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  characterId: string,
  item: { id: string; data: unknown },
): boolean {
  const [personagem] = tx.select({ data: characters.data }).from(characters)
    .where(eq(characters.id, characterId)).limit(1).all();
  return ehItemCaixaoPessoal(personagem?.data, item);
}

// =====================================================================
// INVENTÁRIO (spec §3, §9, §10)
// =====================================================================

const itemSchema = z.object({
  name: z.string().min(1).max(200),
  quantity: z.number().positive().max(1_000_000).default(1),
  description: z.string().max(4000).optional(),
  category: z.string().max(120).optional(),
  location: z.string().max(200).optional(),
  condition: z.string().max(120).optional(),
  weight: z.number().nonnegative().optional(),
  valueCents: z.number().int().optional(),
  transferable: z.boolean().default(true),
  templateId: z.string().optional(),
  regra: regraRefSchema.optional(),
  ignorarPrerequisitos: z.boolean().optional(),
  data: z.record(z.string(), z.unknown()).default({}),
});

/**
 * O Mestre vincula um item já existente do inventário como caixão pessoal.
 * O vínculo e a linhagem são metadata reservada; o item não é duplicado.
 * progenitorCharacterId ausente/null cria uma linhagem raiz (geração 1).
 */
const vincularCaixaoSchema = z.object({
  inventoryEntryId: z.string().min(1),
  progenitorCharacterId: z.string().min(1).nullable().optional(),
  /** Reparo administrativo explícito de uma inconsistência previamente auditada. */
  reconciliar: z.boolean().optional(),
}).strict();

patrimonioRouter.post("/vampiro/caixao", async (req, res) => {
  const a = await acessoOuErro(req, res); if (!a) return;
  if (!a.ehMestre) { res.status(403).json({ erro: "Somente o Mestre pode vincular ou reconciliar caixões vampíricos" }); return; }
  const body = vincularCaixaoSchema.safeParse(req.body ?? {});
  if (!body.success) { res.status(400).json({ erro: "Dados inválidos", detalhes: body.error.issues }); return; }
  const agora = new Date();
  let resultado: {
    geracao: number;
    progenitorCharacterId: string | null;
    reconciliado: boolean;
    torporPreservado: boolean;
  } | null = null;
  let falha: string | null = null;
  await db.transaction((tx) => {
    const [personagem] = tx.select().from(characters)
      .where(eq(characters.id, a.personagem.id)).limit(1).all();
    if (!personagem || personagem.campaignId !== a.personagem.campaignId) { falha = "personagem_sumiu"; return; }
    const dados = (personagem.data ?? {}) as Record<string, unknown>;
    if (!ehVampiroNaTx(tx, personagem, dados)) { falha = "nao_vampiro"; return; }

    const reconciliar = body.data.reconciliar === true;
    const metadataBruta = dados[CHAVE_VAMPIRO];
    const estadoAntigo = lerEstadoVampiro(dados);
    const metadataComDestruicao = !!metadataBruta && typeof metadataBruta === "object"
      && !Array.isArray(metadataBruta)
      && !!(metadataBruta as Record<string, unknown>).caixaoDestruidoEm;
    if (morteVigente(dados) || metadataComDestruicao || estadoAntigo?.caixaoDestruidoEm) {
      falha = "vampiro_morto_ou_caixao_destruido";
      return;
    }

    // A trilha inconsistente é a autorização para o reparo: sem uma
    // ocorrência pendente não há como distinguir correção administrativa
    // de sobrescrita indevida de linhagem/caixão já configurado.
    const pendencias = tx.select().from(auditLogs).where(and(
      eq(auditLogs.campaignId, personagem.campaignId),
      eq(auditLogs.action, "vampiro_estado_inconsistente"),
    )).all().filter((evento) => {
      let detalhe: Record<string, unknown> | null = null;
      if (evento.detail && typeof evento.detail === "object" && !Array.isArray(evento.detail)) {
        detalhe = evento.detail as Record<string, unknown>;
      } else if (typeof evento.detail === "string") {
        try {
          const parseado: unknown = JSON.parse(evento.detail);
          if (parseado && typeof parseado === "object" && !Array.isArray(parseado)) {
            detalhe = parseado as Record<string, unknown>;
          }
        } catch { /* trilha malformada não autoriza reconciliação */ }
      }
      return detalhe?.characterId === personagem.id
        && detalhe.status === "reconciliacao_mestre_pendente";
    });
    if (pendencias.length > 0 && !reconciliar) {
      falha = "reconciliacao_mestre_exigida";
      return;
    }
    if (reconciliar && pendencias.length === 0) {
      falha = "nenhuma_inconsistencia_pendente";
      return;
    }
    if (reconciliar && !Object.prototype.hasOwnProperty.call(body.data, "progenitorCharacterId")) {
      falha = "reconciliacao_exige_linhagem_explicita";
      return;
    }
    if (Object.prototype.hasOwnProperty.call(dados, CHAVE_VAMPIRO) && !reconciliar) {
      falha = "vampiro_ja_configurado";
      return;
    }

    const [item] = tx.select().from(inventoryEntries).where(and(
      eq(inventoryEntries.id, body.data.inventoryEntryId),
      eq(inventoryEntries.characterId, personagem.id),
    )).limit(1).all();
    if (!item) { falha = "item_nao_encontrado"; return; }
    if (item.quantity !== 1) { falha = "caixao_exige_quantidade_unitaria"; return; }
    const dadosItem = (item.data ?? {}) as Record<string, unknown>;
    const temMarcador = Object.prototype.hasOwnProperty.call(dadosItem, CHAVE_CAIXAO_VAMPIRICO);
    const marcadorAtual = lerMarcadorCaixaoVampirico(dadosItem);
    if (temMarcador && !reconciliar) {
      falha = "item_ja_vinculado";
      return;
    }
    if (temMarcador && reconciliar) {
      const marcadorPertenceAOutroItemOuPessoa = marcadorAtual !== null
        && (marcadorAtual.ownerCharacterId !== personagem.id
          || marcadorAtual.inventoryEntryId !== item.id);
      const marcadorCorrompidoSemVinculoProva = marcadorAtual === null
        && estadoAntigo?.caixaoInventoryEntryId !== item.id;
      if (marcadorPertenceAOutroItemOuPessoa || marcadorCorrompidoSemVinculoProva) {
        // Um marcador válido de terceiro/outro item nunca pode ser tomado.
        // Marcador ilegível só é reparável quando a metadata antiga válida
        // prova que ESTE item já era o caixão pessoal do personagem.
        falha = "marcador_caixao_pertence_a_outro_ou_invalido";
        return;
      }
    }
    if (dadosItem.equipped === true || equipamentosDoItem(tx, personagem.id, item.id).length > 0) {
      falha = "caixao_nao_pode_ser_equipado";
      return;
    }

    const progenitorId = body.data.progenitorCharacterId ?? null;
    let geracao = 1;
    if (progenitorId) {
      if (progenitorId === personagem.id) { falha = "linhagem_ciclica"; return; }
      const [progenitor] = tx.select().from(characters).where(and(
        eq(characters.id, progenitorId),
        eq(characters.campaignId, personagem.campaignId),
      )).limit(1).all();
      if (!progenitor) { falha = "progenitor_nao_encontrado"; return; }
      const dadosProgenitor = (progenitor.data ?? {}) as Record<string, unknown>;
      if (!ehVampiroNaTx(tx, progenitor, dadosProgenitor)) { falha = "progenitor_nao_vampiro"; return; }
      const estadoProgenitor = lerEstadoVampiro(dadosProgenitor);
      if (!estadoProgenitor) { falha = "progenitor_sem_linhagem_configurada"; return; }
      if (estadoProgenitor.caixaoDestruidoEm || morteVigente(dadosProgenitor)) {
        falha = "progenitor_morto"; return;
      }
      // Detecta ciclo/linhagem corrompida sem confiar em nomes ou texto livre.
      const vistos = new Set<string>([personagem.id]);
      let ancestralId: string | null = progenitor.id;
      while (ancestralId) {
        if (vistos.has(ancestralId)) { falha = "linhagem_ciclica"; return; }
        vistos.add(ancestralId);
        const [ancestral] = tx.select().from(characters).where(and(
          eq(characters.id, ancestralId),
          eq(characters.campaignId, personagem.campaignId),
        )).limit(1).all();
        if (!ancestral) { falha = "linhagem_orfa"; return; }
        const estadoAncestral = lerEstadoVampiro((ancestral.data ?? {}) as Record<string, unknown>);
        if (!estadoAncestral) { falha = "linhagem_orfa"; return; }
        ancestralId = estadoAncestral.progenitorCharacterId;
      }
      geracao = estadoProgenitor.geracao + 1;
    }

    // Preservar o relógio somente se a metadata anterior era integralmente
    // válida, apontava para ESTE item e provava presença física no mesmo
    // caixão. Qualquer outra recuperação volta para fora do caixão.
    const torporPreservado = reconciliar
      && estadoAntigo !== null
      && estadoAntigo.caixaoInventoryEntryId === item.id
      && !estadoAntigo.caixaoDestruidoEm
      && estadoAntigo.torporDentroCaixao
      && estadoAntigo.torporInicioMundoMs !== null;
    const marcador = { ownerCharacterId: personagem.id, inventoryEntryId: item.id };
    const dadosCaixao = { ...dadosItem, [CHAVE_CAIXAO_VAMPIRICO]: marcador, transferable: false };
    const novoVampiro = {
      progenitorCharacterId: progenitorId,
      geracao,
      caixaoInventoryEntryId: item.id,
      caixaoDestruidoEm: null,
      caixaoDestruidoPor: null,
      torporIniciadoEm: torporPreservado ? estadoAntigo?.torporIniciadoEm ?? null : null,
      torporDentroCaixao: torporPreservado,
      torporInicioMundoMs: torporPreservado ? estadoAntigo?.torporInicioMundoMs ?? null : null,
    };
    tx.update(inventoryEntries).set({ data: dadosCaixao, updatedAt: agora })
      .where(eq(inventoryEntries.id, item.id)).run();
    tx.update(characters).set({
      data: { ...dados, [CHAVE_VAMPIRO]: novoVampiro },
      updatedAt: agora,
    }).where(eq(characters.id, personagem.id)).run();

    if (reconciliar) {
      for (const evento of pendencias) {
        let detalhe: Record<string, unknown> = {};
        if (evento.detail && typeof evento.detail === "object" && !Array.isArray(evento.detail)) {
          detalhe = evento.detail as Record<string, unknown>;
        } else if (typeof evento.detail === "string") {
          try {
            const parseado: unknown = JSON.parse(evento.detail);
            if (parseado && typeof parseado === "object" && !Array.isArray(parseado)) {
              detalhe = parseado as Record<string, unknown>;
            }
          } catch { /* já validado no filtro; mantém detalhe vazio em caso de dado malformado */ }
        }
        tx.update(auditLogs).set({
          detail: {
            ...detalhe,
            status: "reconciliado",
            reconciliadoEm: agora.toISOString(),
            reconciliadoPor: req.usuario!.id,
          },
        }).where(eq(auditLogs.id, evento.id)).run();
      }
    }
    tx.insert(auditLogs).values({
      id: crypto.randomUUID(), actorId: req.usuario!.id,
      campaignId: personagem.campaignId, guildId: null,
      action: reconciliar ? "vampiro_estado_reconciliado" : "vampiro_caixao_vinculado",
      detail: {
        characterId: personagem.id,
        inventoryEntryId: item.id,
        progenitorCharacterId: progenitorId,
        geracao,
        reconciliado: reconciliar,
        torporPreservado,
        pendenciasResolvidas: reconciliar ? pendencias.length : 0,
      },
      createdAt: agora,
    }).run();
    resultado = { geracao, progenitorCharacterId: progenitorId, reconciliado: reconciliar, torporPreservado };
  });
  if (falha) {
    const conflitos = new Set([
      "vampiro_ja_configurado", "vampiro_morto", "vampiro_morto_ou_caixao_destruido",
      "item_ja_vinculado", "caixao_nao_pode_ser_equipado", "linhagem_ciclica",
      "linhagem_orfa", "progenitor_morto", "progenitor_sem_linhagem_configurada",
      "reconciliacao_mestre_exigida", "nenhuma_inconsistencia_pendente",
      "reconciliacao_exige_linhagem_explicita", "marcador_caixao_pertence_a_outro_ou_invalido",
    ]);
    res.status(conflitos.has(falha) ? 409 : falha === "personagem_sumiu" || falha === "item_nao_encontrado"
      || falha === "progenitor_nao_encontrado" ? 404 : 400).json({ erro: falha });
    return;
  }
  const resultadoFinal = resultado as {
    geracao: number;
    progenitorCharacterId: string | null;
    reconciliado: boolean;
    torporPreservado: boolean;
  } | null;
  if (!resultadoFinal) { res.status(409).json({ erro: "Vínculo do caixão não foi concluído" }); return; }
  emitir(a.personagem);
  res.status(201).json({ ok: true, ...resultadoFinal });
});

const torporCaixaoSchema = z.object({
  acao: z.enum(["colocar", "retirar"]),
}).strict();

/**
 * POST /api/characters/:id/vampiro/torpor
 * O Mestre registra a entrada/retirada física do vampiro de seu próprio
 * caixão. HP zero isolado, posse do item ou localização coincidente não
 * iniciam o prazo.
 */
patrimonioRouter.post("/vampiro/torpor", async (req, res) => {
  const a = await acessoOuErro(req, res); if (!a) return;
  if (!a.ehMestre) {
    res.status(403).json({ erro: "Somente o Mestre pode registrar a colocação ou retirada do vampiro no caixão" });
    return;
  }
  const body = torporCaixaoSchema.safeParse(req.body ?? {});
  if (!body.success) {
    res.status(400).json({ erro: "Dados inválidos", detalhes: body.error.issues });
    return;
  }

  let falha: string | null = null;
  const resposta: { valor?: { dentroCaixao: boolean; inicioMundoMs: number | null; alterado: boolean } } = {};
  await db.transaction((tx) => {
    const [personagem] = tx.select().from(characters)
      .where(eq(characters.id, a.personagem.id)).limit(1).all();
    if (!personagem || personagem.campaignId !== a.personagem.campaignId) {
      falha = "personagem_sumiu";
      return;
    }
    const dados = (personagem.data ?? {}) as Record<string, unknown>;
    if (!ehVampiroNaTx(tx, personagem, dados)) { falha = "nao_vampiro"; return; }
    const estado = lerEstadoVampiro(dados);
    if (!estado) { falha = "linhagem_vampirica_invalida"; return; }
    if (estado.caixaoDestruidoEm || morteVigente(dados)) { falha = "vampiro_morto"; return; }

    const [item] = tx.select().from(inventoryEntries).where(and(
      eq(inventoryEntries.id, estado.caixaoInventoryEntryId),
      eq(inventoryEntries.characterId, personagem.id),
    )).limit(1).all();
    const marcador = item ? lerMarcadorCaixaoVampirico(item.data) : null;
    if (!item || !marcador
      || marcador.ownerCharacterId !== personagem.id
      || marcador.inventoryEntryId !== item.id) {
      falha = "caixao_pessoal_indisponivel";
      return;
    }

    let novoEstado: ReturnType<typeof retirarVampiroDoCaixao> | null = null;
    if (body.data.acao === "colocar") {
      // O torpor é uma decisão física/narrativa de entrar no próprio
      // caixão, não uma consequência automática de HP zero. A condição
      // de HP é avaliada somente no despertar (25% ou custo de sangue).
      const relogio = tx.select({ campaignId: campaignRelogioMundo.campaignId })
        .from(campaignRelogioMundo)
        .where(eq(campaignRelogioMundo.campaignId, personagem.campaignId))
        .limit(1).get();
      if (!relogio) { falha = "relogio_mundo_indisponivel"; return; }
      const mundoMs = mundoAgoraNaTx(tx, personagem.campaignId);
      novoEstado = colocarVampiroNoCaixao(estado, mundoMs);
      if (!novoEstado) { falha = "nao_foi_possivel_iniciar_torpor"; return; }
    } else {
      novoEstado = retirarVampiroDoCaixao(estado);
    }

    if (!novoEstado) { falha = "nao_foi_possivel_atualizar_torpor"; return; }
    const alterado = novoEstado.torporDentroCaixao !== estado.torporDentroCaixao
      || novoEstado.torporInicioMundoMs !== estado.torporInicioMundoMs;
    if (alterado) {
      const novosDados = { ...dados, [CHAVE_VAMPIRO]: novoEstado };
      const agora = new Date();
      tx.update(characters).set({ data: novosDados, updatedAt: agora })
        .where(eq(characters.id, personagem.id)).run();
      tx.insert(auditLogs).values({
        id: crypto.randomUUID(),
        actorId: req.usuario!.id,
        campaignId: personagem.campaignId,
        guildId: null,
        action: body.data.acao === "colocar" ? "vampiro_torpor_iniciado_no_caixao" : "vampiro_torpor_interrompido",
        detail: {
          characterId: personagem.id,
          inventoryEntryId: item.id,
          dentroCaixao: novoEstado.torporDentroCaixao,
          inicioMundoMs: novoEstado.torporInicioMundoMs,
        },
        createdAt: agora,
      }).run();
    }
    resposta.valor = {
      dentroCaixao: novoEstado.torporDentroCaixao,
      inicioMundoMs: novoEstado.torporInicioMundoMs,
      alterado,
    };
  });

  if (falha) {
    const status = falha === "personagem_sumiu" || falha === "caixao_pessoal_indisponivel" ? 404
      : falha === "nao_vampiro" ? 400
      : 409;
    res.status(status).json({ erro: falha });
    return;
  }
  if (!resposta.valor) { res.status(409).json({ erro: "estado_do_torpor_nao_atualizado" }); return; }
  if (resposta.valor.alterado) emitirCampanha(a.personagem.campaignId, "personagens:atualizados", { characterId: a.personagem.id });
  res.json({ ok: true, ...resposta.valor });
});

/** GET /api/characters/:id/patrimonio/requisitos — disponibilidade de
 *  cada elemento do Acervo (item/veiculo) para ESTE personagem, calculada
 *  pelo motor canônico. A UI consome sem duplicar regras. */
patrimonioRouter.get("/patrimonio/requisitos", async (req, res) => {
  const a = await acessoOuErro(req, res); if (!a) return;
  const [ruleset] = await db.select().from(ruleSets)
    .where(and(eq(ruleSets.campaignId, a.personagem.campaignId), eq(ruleSets.isActive, true)))
    .limit(1);
  // Sem ruleset ativo não há catálogo canônico para exibir. Esta leitura
  // não deve criar ruleset nem materializar todo o catálogo como efeito lateral.
  if (!ruleset) { res.json({ requisitos: {} }); return; }
  const estrutura = await estruturaDoPersonagem(a.personagem);
  const dados = (a.personagem.data ?? {}) as Record<string, unknown>;

  // Primeiro lê somente itens/veículos, que são os candidatos apresentados
  // pelo Acervo. Os demais tipos só entram se forem pré-requisitos ou escolhas
  // efetivamente presentes na ficha deste personagem.
  const elementosBase = await db.select().from(ruleDefinitions)
    .where(and(
      eq(ruleDefinitions.ruleSetId, ruleset.id),
      inArray(ruleDefinitions.kind, ["item", "veiculo"]),
    ))
    .all();
  const baseMap = new Map<string, typeof elementosBase[number]>();
  for (const elemento of elementosBase) baseMap.set(`${elemento.kind}:${elemento.key}`, elemento);

  const referencias = new Map<string, { kind: string; key: string }>();
  const adicionarReferencia = (kind: unknown, key: unknown) => {
    if (typeof kind !== "string" || !kind || typeof key !== "string" || !key) return;
    const chave = `${kind}:${key}`;
    if (!baseMap.has(chave)) referencias.set(chave, { kind, key });
  };
  for (const elemento of elementosBase) {
    const definition = elemento.definition as { prerequisitos?: unknown } | null;
    const prerequisitos = Array.isArray(definition?.prerequisitos) ? definition.prerequisitos : [];
    for (const prerequisito of prerequisitos) {
      if (typeof prerequisito !== "object" || prerequisito === null) continue;
      const referencia = prerequisito as { kind?: unknown; key?: unknown };
      adicionarReferencia(referencia.kind, referencia.key);
    }
  }
  if (estrutura) {
    for (const campo of todosCampos(estrutura)) {
      // Mesmo fluxo de extrairEscolhas: campos sem valor não criam escolha;
      // campo.regra é exclusivo e não deve também cair no ramo regraKind.
      const valor = dados[campo.id];
      if (valor === undefined || valor === null) continue;
      if (campo.regra) {
        adicionarReferencia(campo.regra.kind, campo.regra.key);
        continue;
      }
      if (!campo.regraKind) continue;
      if (campo.tipo === "selecao_nivel") {
        const itens = Array.isArray(valor) ? valor : [];
        for (const item of itens) {
          if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
          const key = (item as Record<string, unknown>).key;
          if (typeof key !== "string" || !key) continue;
          adicionarReferencia(campo.regraKind, key);
        }
      } else {
        const opcoes = Array.isArray(valor) ? valor : valor ? [valor] : [];
        for (const opcao of opcoes) adicionarReferencia(campo.regraKind, String(opcao));
      }
    }
  }

  const definicoes = new Map(baseMap);
  const refs = [...referencias.values()];
  // Cada par usa dois parâmetros SQL; lotes de 200 ficam abaixo do teto
  // conservador de variáveis do SQLite sem ler definições não referenciadas.
  for (let inicio = 0; inicio < refs.length; inicio += 200) {
    const lote = refs.slice(inicio, inicio + 200);
    const condicoes = lote.map((ref) => and(
      eq(ruleDefinitions.kind, ref.kind),
      eq(ruleDefinitions.key, ref.key),
    ));
    const filtro = condicoes.length === 1 ? condicoes[0] : or(...condicoes);
    if (!filtro) continue;
    const encontrados = await db.select().from(ruleDefinitions)
      .where(and(eq(ruleDefinitions.ruleSetId, ruleset.id), filtro))
      .all();
    for (const elemento of encontrados) definicoes.set(`${elemento.kind}:${elemento.key}`, elemento);
  }
  const regras = montarRegrasCampanha(ruleset, [...definicoes.values()]);
  const elementos = [...(regras.porKind.get("item") ?? []), ...(regras.porKind.get("veiculo") ?? [])]
    .filter((e) => e.definition.disponivel !== false);
  const mapa: Record<string, {
    ok: boolean; nome: string; categoria: string | null;
    prerequisitos: { kind: string; key: string; nome: string; minLevel: number; nivelAtual: number; atendido: boolean; inexistente?: boolean; indisponivel?: boolean }[];
    mensagens: string[];
  }> = {};
  for (const el of elementos) {
    const chave = `${el.kind}:${el.key}`;
    if (!estrutura) {
      // A API de aquisição já falha fechado sem ficha publicada; a UI
      // precisa receber o mesmo bloqueio para não exibir disponibilidade falsa.
      mapa[chave] = {
        ok: false, nome: el.name, categoria: el.category,
        prerequisitos: (el.definition.prerequisitos ?? []).map((p) => {
          const alvo = regras.elementos.get(`${p.kind}:${p.key}`);
          return {
            kind: p.kind, key: p.key,
            nome: alvo?.name ?? `${p.kind}:${p.key}`,
            minLevel: p.minLevel ?? 1, nivelAtual: 0, atendido: false,
            inexistente: !alvo, indisponivel: !!alvo && alvo.definition.disponivel === false,
          };
        }),
        mensagens: ["Personagem sem ficha publicada — impossível verificar pré-requisitos do Acervo"],
      };
      continue;
    }
    const r = avaliarPrerequisitosAquisicao(estrutura, dados, regras, el.kind, el.key);
    mapa[chave] = {
      ok: r.ok, nome: el.name, categoria: el.category,
      prerequisitos: r.requisitos.map((q) => ({
        kind: q.kind, key: q.key, nome: q.nome,
        minLevel: q.minLevel, nivelAtual: q.nivelAtual, atendido: q.atendido,
        inexistente: q.inexistente, indisponivel: q.indisponivel,
      })),
      mensagens: r.mensagens,
    };
  }
  res.json({ requisitos: mapa });
});

// SQLite lower() sem ICU só converte ASCII. A busca antiga era feita
// em JavaScript (Unicode); converta as maiúsculas acentuadas do português
// depois de lower() para preservar "Água" ↔ "água" no filtro SQL.
function textoInventarioParaBuscaSql(
  coluna: typeof inventoryEntries.name | typeof inventoryEntries.description,
) {
  let expressao = sql`lower(coalesce(${coluna}, ''))`;
  const acentos: readonly (readonly [string, string])[] = [
    ["Á", "á"], ["À", "à"], ["Â", "â"], ["Ã", "ã"], ["Ä", "ä"],
    ["É", "é"], ["È", "è"], ["Ê", "ê"], ["Ë", "ë"],
    ["Í", "í"], ["Ì", "ì"], ["Î", "î"], ["Ï", "ï"],
    ["Ó", "ó"], ["Ò", "ò"], ["Ô", "ô"], ["Õ", "õ"], ["Ö", "ö"],
    ["Ú", "ú"], ["Ù", "ù"], ["Û", "û"], ["Ü", "ü"], ["Ç", "ç"],
  ];
  for (const [maiuscula, minuscula] of acentos) {
    expressao = sql`replace(${expressao}, ${maiuscula}, ${minuscula})`;
  }
  return expressao;
}

/** GET /api/characters/:id/inventario
 *  O contrato legado sem query continua integral. A aba Internet usa
 *  limite/offset para listar pilhas sem transferir o inventário todo. */
patrimonioRouter.get("/inventario", async (req, res) => {
  const a = await acessoOuErro(req, res); if (!a) return;
  const config = await configPatrimonio(a.personagem.campaignId);
  const limiteRaw = req.query.limite;
  const offsetRaw = req.query.offset;
  const buscaRaw = req.query.q;
  const categoriaRaw = req.query.categoria;

  if (limiteRaw === undefined && offsetRaw === undefined && buscaRaw === undefined && categoriaRaw === undefined) {
    const itens = await db.select().from(inventoryEntries)
      .where(eq(inventoryEntries.characterId, a.personagem.id))
      .orderBy(inventoryEntries.name);
    const pesoTotal = config.patrimonio.pesoAtivo
      ? itens.reduce((s, i) => s + (i.weight ?? 0) * i.quantity, 0)
      : null;
    // O contrato legado sem paginação também passa pela projeção segura:
    // a identidade server-managed do caixão nunca chega ao cliente.
    const itensProjetados = itens.map((item) => {
      const data = { ...((item.data ?? {}) as Record<string, unknown>) };
      delete data[CHAVE_CAIXAO_VAMPIRICO];
      return { ...item, data };
    });
    res.json({
      itens: itensProjetados,
      pesoTotal,
      pesoMaximo: config.patrimonio.pesoAtivo ? config.patrimonio.pesoMaximo : null,
      pesoExcedido: pesoTotal !== null && pesoTotal > config.patrimonio.pesoMaximo,
    });
    return;
  }

  const limite = limiteRaw === undefined ? 50 : Number(limiteRaw);
  const offset = offsetRaw === undefined ? 0 : Number(offsetRaw);
  const busca = typeof buscaRaw === "string" ? buscaRaw.trim() : "";
  const categoria = typeof categoriaRaw === "string" ? categoriaRaw.trim() : "";
  if ((limiteRaw !== undefined && (typeof limiteRaw !== "string" || !/^\d+$/.test(limiteRaw)))
    || (offsetRaw !== undefined && (typeof offsetRaw !== "string" || !/^\d+$/.test(offsetRaw)))
    || (buscaRaw !== undefined && (typeof buscaRaw !== "string" || busca.length > 120))
    || (categoriaRaw !== undefined && (typeof categoriaRaw !== "string" || categoria.length > 120))
    || !Number.isSafeInteger(limite) || limite < 1 || limite > 50
    || !Number.isSafeInteger(offset) || offset < 0 || offset > 100000) {
    res.status(400).json({ erro: "paginacao_inventario_invalida", limiteMaximo: 50 });
    return;
  }

  const filtroPersonagem = eq(inventoryEntries.characterId, a.personagem.id);
  const filtros = [filtroPersonagem];
  if (busca) {
    const termo = busca.toLowerCase();
    const nomeNormalizado = textoInventarioParaBuscaSql(inventoryEntries.name);
    const descricaoNormalizada = textoInventarioParaBuscaSql(inventoryEntries.description);
    filtros.push(sql`(
      instr(${nomeNormalizado}, ${termo}) > 0
      OR instr(${descricaoNormalizada}, ${termo}) > 0
    )`);
  }
  if (categoria) filtros.push(sql`trim(coalesce(${inventoryEntries.category}, '')) = ${categoria}`);
  const filtro = and(...filtros);
  const linhas = await db.select().from(inventoryEntries)
    .where(filtro)
    .orderBy(asc(inventoryEntries.name), asc(inventoryEntries.id))
    .limit(limite + 1)
    .offset(offset);
  const categoriasBrutas = await db.selectDistinct({ categoria: inventoryEntries.category })
    .from(inventoryEntries)
    .where(eq(inventoryEntries.characterId, a.personagem.id))
    .orderBy(asc(inventoryEntries.category));
  const categorias = [...new Set(categoriasBrutas
    .map((linha) => linha.categoria?.trim())
    .filter((valor): valor is string => !!valor))];
  const pesoTotal = config.patrimonio.pesoAtivo
    ? (await db.select({
        total: sql<number>`coalesce(sum(coalesce(${inventoryEntries.weight}, 0) * ${inventoryEntries.quantity}), 0)`,
      }).from(inventoryEntries).where(filtroPersonagem))[0]?.total ?? 0
    : null;
  // A página lê limite+1 para calcular temMais, mas nunca devolve a linha sentinela.
  const itens = linhas.slice(0, limite);
  // A marca do caixão nunca é devolvida como dado editável ao cliente.
  const itensProjetados = itens.map((item) => {
    const data = { ...((item.data ?? {}) as Record<string, unknown>) };
    delete data[CHAVE_CAIXAO_VAMPIRICO];
    return { ...item, data };
  });
  const temMais = linhas.length > limite;
  res.json({
    itens: itensProjetados,
    categorias,
    pesoTotal,
    pesoMaximo: config.patrimonio.pesoAtivo ? config.patrimonio.pesoMaximo : null,
    pesoExcedido: pesoTotal !== null && pesoTotal > config.patrimonio.pesoMaximo,
    paginacao: { limite, offset, temMais },
  });
});

/** POST /api/characters/:id/inventario */
patrimonioRouter.post("/inventario", async (req, res) => {
  const a = await acessoOuErro(req, res); if (!a) return;
  const body = itemSchema.safeParse(req.body);
  if (!body.success) { res.status(400).json({ erro: "Dados inválidos", detalhes: body.error.issues }); return; }
  const config = await configPatrimonio(a.personagem.campaignId);
  if (!a.ehMestre && !config.patrimonio.jogadorAdicionaItens) {
    res.status(403).json({ erro: "Você não pode adicionar itens nesta campanha" }); return;
  }
  // Quando há templateId, o vínculo salvo no catálogo pelo mestre é a
  // única autoridade. A regra enviada pelo jogador nunca substitui o template.
  let template: typeof itemTemplates.$inferSelect | null = null;
  let regraEfetiva = body.data.regra;
  if (body.data.templateId) {
    const [tpl] = await db.select().from(itemTemplates).where(and(
      eq(itemTemplates.id, body.data.templateId),
      eq(itemTemplates.campaignId, a.personagem.campaignId),
      eq(itemTemplates.isActive, true),
    )).limit(1);
    if (!tpl) { res.status(404).json({ erro: "Item do catálogo não encontrado ou inativo" }); return; }
    template = tpl;
    const vinculo = lerRegraTemplate(tpl.data);
    if (vinculo.invalida) { res.status(409).json({ erro: "Vínculo do Acervo no item do catálogo é inválido" }); return; }
    if (body.data.regra && !mesmaRegraRef(body.data.regra, vinculo.regra)) {
      res.status(403).json({ erro: "A referência do Acervo deve corresponder ao vínculo definido no catálogo" }); return;
    }
    regraEfetiva = vinculo.regra ?? undefined;
  }
  if (regraEfetiva && regraEfetiva.kind !== "item") {
    res.status(400).json({ erro: "Somente elementos kind:item podem ser adicionados ao inventário" }); return;
  }
  const av = await avaliarAquisicao(a, regraEfetiva, body.data.ignorarPrerequisitos);
  if (av.negacao) { res.status(av.negacao.status).json({ erro: av.negacao.erro, detalhes: av.negacao.detalhes }); return; }
  if (av.bypass && regraEfetiva) {
    await audit(req, "patrimonio.prerequisito.ignorado", { characterId: a.personagem.id, regra: regraEfetiva });
  }
  const agora = new Date();
  const id = crypto.randomUUID();
  const { templateId: _templateId, valueCents, transferable, data, ignorarPrerequisitos, ...resto } = body.data;
  let templateFinal = template;
  try {
    db.transaction((tx) => {
      if (template) {
        // Revalidação do template e do vínculo dentro da mesma transação da
        // gravação: uma edição concorrente no catálogo não contorna a regra.
        const [tplTx] = tx.select().from(itemTemplates).where(and(
          eq(itemTemplates.id, template.id),
          eq(itemTemplates.campaignId, a.personagem.campaignId),
          eq(itemTemplates.isActive, true),
        )).limit(1).all();
        if (!tplTx) throw new Error("template_sumiu");
        const vinculoTx = lerRegraTemplate(tplTx.data);
        if (vinculoTx.invalida || !mesmaRegraRef(vinculoTx.regra, regraEfetiva ?? null)) {
          throw new Error("template_regra_mudou");
        }
        templateFinal = tplTx;
      }

      const dadosTemplate = (templateFinal?.data ?? {}) as Record<string, unknown>;
      const ident = identidadeDoElemento({
        ...resto,
        name: templateFinal?.name ?? resto.name,
        category: templateFinal?.category ?? resto.category,
        description: templateFinal?.description ?? resto.description,
      }, av.elemento);
      // Ponte econômica Acervo → Patrimônio (Issue #103): com vínculo
      // ao Acervo, os campos de referência são autoridade do template
      // (override do mestre) com fallback na definição do elemento —
      // o cliente não injeta nem sobrescreve via data/peso/valor.
      const econElemento = regraEfetiva ? dadosEconomicosDefinicao(av.elemento?.definition) : {};
      const fonteEcon = { ...econElemento, ...dadosEconomicosRegistro(dadosTemplate) };
      const dadosCliente = limparEstadoInventario({ ...(data ?? {}) }) ?? {};
      if (regraEfetiva) {
        for (const k of CAMPOS_ECONOMICOS_ACERVO) delete dadosCliente[k];
      }
      const dadosFinais = limparEstadoInventario({ ...dadosTemplate, ...dadosCliente }) ?? {};
      delete dadosFinais.templateId;
      if (templateFinal) dadosFinais.templateId = templateFinal.id;
      if (regraEfetiva) {
        for (const k of CAMPOS_ECONOMICOS_ACERVO) {
          if (fonteEcon[k] === undefined) delete dadosFinais[k];
          else dadosFinais[k] = fonteEcon[k];
        }
      }
      const valorTemplate = typeof dadosTemplate.valueCents === "number" ? dadosTemplate.valueCents : undefined;
      const valorFonte = typeof fonteEcon.valueCents === "number" ? fonteEcon.valueCents : undefined;
      dadosFinais.valueCents = regraEfetiva ? valorFonte : (valueCents ?? valorTemplate);
      dadosFinais.transferable = transferable;
      if (regraEfetiva) dadosFinais.regra = regraEfetiva;

      const pesoTemplate = typeof dadosTemplate.weight === "number" ? dadosTemplate.weight : undefined;
      const pesoFonte = typeof fonteEcon.weight === "number" ? fonteEcon.weight : undefined;
      tx.insert(inventoryEntries).values({
        id, characterId: a.personagem.id, name: ident.name, quantity: ident.quantity,
        description: ident.description ?? null, category: ident.category ?? null,
        location: resto.location ?? null, condition: resto.condition ?? null,
        weight: regraEfetiva ? (pesoFonte ?? null) : (resto.weight ?? pesoTemplate ?? null),
        data: dadosFinais,
        createdAt: agora, updatedAt: agora,
      }).run();
    });
  } catch (e) {
    const msg = String(e);
    if (msg.includes("template_sumiu")) { res.status(404).json({ erro: "Item do catálogo não encontrado ou inativo" }); return; }
    if (msg.includes("template_regra_mudou")) { res.status(409).json({ erro: "O vínculo do Acervo mudou durante a aquisição — atualize e tente novamente" }); return; }
    throw e;
  }
  await audit(req, "inventario.item.criado", { characterId: a.personagem.id, itemId: id, name: body.data.name });
  emitir(a.personagem);
  res.status(201).json({ id });
});

const itemPatchSchema = itemSchema.partial().omit({ templateId: true, regra: true, ignorarPrerequisitos: true });

/** PATCH /api/characters/:id/inventario/:itemId */
patrimonioRouter.patch("/inventario/:itemId", async (req, res) => {
  const a = await acessoOuErro(req, res); if (!a) return;
  const body = itemPatchSchema.safeParse(req.body);
  if (!body.success) { res.status(400).json({ erro: "Dados inválidos", detalhes: body.error.issues }); return; }
  const config = await configPatrimonio(a.personagem.campaignId);
  const d = somenteEnviados(body.data, req.body);
  // Releitura + validação de permissão + gravação na MESMA transação:
  // a redução de quantidade é comparada com o valor atual do banco,
  // não com um snapshot lido antes (sem corrida entre PATCHes).
  let item: typeof inventoryEntries.$inferSelect | undefined;
  let negado: "remover" | "editar" | null = null;
  let caixaoProtegido = false;
  let sumiu = false;
  const { data, valueCents, transferable, ...resto } = d;
  await db.transaction((tx) => {
    const [itemTx] = tx.select().from(inventoryEntries)
      .where(and(eq(inventoryEntries.id, req.params.itemId), eq(inventoryEntries.characterId, a.personagem.id)))
      .limit(1).all();
    if (!itemTx) { sumiu = true; return; }
    item = itemTx;
    const dadosItemAtual = (itemTx.data ?? {}) as Record<string, unknown>;
    const estadoVampiroAtual = lerEstadoVampiro((a.personagem.data ?? {}) as Record<string, unknown>);
    if (Object.prototype.hasOwnProperty.call(dadosItemAtual, CHAVE_CAIXAO_VAMPIRICO)
      || estadoVampiroAtual?.caixaoInventoryEntryId === itemTx.id) {
      caixaoProtegido = true;
      return;
    }
    if (!a.ehMestre) {
      const reduz = d.quantity !== undefined && d.quantity < itemTx.quantity;
      if (reduz && !config.patrimonio.jogadorRemoveItens) { negado = "remover"; return; }
      if (!reduz && !config.patrimonio.jogadorAdicionaItens) { negado = "editar"; return; }
    }
    const dataAtual = (itemTx.data ?? {}) as Record<string, unknown>;
    const dadosPatch = limparEstadoInventario(data) ?? {};
    const vinculado = !!dataAtual.regra;
    // Item vinculado ao Acervo: campos econômicos são autoridade do
    // template/elemento — PATCH não pode forjá-los via data, nem pelas
    // colunas/campos de primeiro nível (weight, valueCents) (Issue #103).
    let restoFinal = resto;
    let valueCentsFinal = valueCents;
    if (vinculado) {
      for (const k of CAMPOS_ECONOMICOS_ACERVO) delete dadosPatch[k];
      const { weight: _pesoCliente, ...restoSemPeso } = resto as Record<string, unknown>;
      restoFinal = restoSemPeso as typeof resto;
      valueCentsFinal = undefined;
    }
    tx.update(inventoryEntries).set({
      ...restoFinal,
      quantity: d.quantity ?? itemTx.quantity,
      data: { ...dataAtual, ...dadosPatch, ...(valueCentsFinal !== undefined ? { valueCents: valueCentsFinal } : {}), ...(transferable !== undefined ? { transferable } : {}) },
      updatedAt: new Date(),
    }).where(eq(inventoryEntries.id, itemTx.id)).run();
  });
  if (sumiu) { res.status(404).json({ erro: "Item não encontrado" }); return; }
  if (caixaoProtegido) { res.status(409).json({ erro: "Caixão pessoal vinculado — não pode ser editado; use a ação do Mestre para destruí-lo" }); return; }
  if (negado === "remover") { res.status(403).json({ erro: "Você não pode remover itens nesta campanha" }); return; }
  if (negado === "editar") { res.status(403).json({ erro: "Edição de itens não permitida" }); return; }
  emitir(a.personagem);
  res.json({ ok: true });
});

/** DELETE /api/characters/:id/inventario/:itemId — remove o item por completo */
patrimonioRouter.delete("/inventario/:itemId", async (req, res) => {
  const a = await acessoOuErro(req, res); if (!a) return;
  const config = await configPatrimonio(a.personagem.campaignId);
  const [item] = await db.select().from(inventoryEntries).where(and(eq(inventoryEntries.id, req.params.itemId), eq(inventoryEntries.characterId, a.personagem.id))).limit(1);
  if (!item) { res.status(404).json({ erro: "Item não encontrado" }); return; }
  if (!a.ehMestre && !config.patrimonio.jogadorRemoveItens) {
    res.status(403).json({ erro: "Você não pode remover itens nesta campanha" }); return;
  }
  const dadosItemInicial = (item.data ?? {}) as Record<string, unknown>;
  const estadoInicial = lerEstadoVampiro((a.personagem.data ?? {}) as Record<string, unknown>);
  const caixaoInicial = Object.prototype.hasOwnProperty.call(dadosItemInicial, CHAVE_CAIXAO_VAMPIRICO)
    || estadoInicial?.caixaoInventoryEntryId === item.id;
  if (caixaoInicial && !a.ehMestre) {
    res.status(403).json({ erro: "Somente o Mestre pode destruir o caixão pessoal" }); return;
  }

  // Releitura + destruição do caixão + morte canônica + exclusão na MESMA TX.
  let bloqueado = false;
  let sumiu = false;
  let caixaoInvalido = false;
  let caixaoDestruido = false;
  let morteDefinitiva = false;
  const agora = new Date();
  await db.transaction((tx) => {
    const [itemTx] = tx.select().from(inventoryEntries)
      .where(and(eq(inventoryEntries.id, item.id), eq(inventoryEntries.characterId, a.personagem.id)))
      .limit(1).all();
    if (!itemTx) { sumiu = true; return; }
    const [personagemTx] = tx.select().from(characters)
      .where(eq(characters.id, a.personagem.id)).limit(1).all();
    if (!personagemTx) { sumiu = true; return; }
    const dadosItem = (itemTx.data ?? {}) as Record<string, unknown>;
    const dadosPersonagem = (personagemTx.data ?? {}) as Record<string, unknown>;
    const estado = lerEstadoVampiro(dadosPersonagem);
    const ehCaixao = Object.prototype.hasOwnProperty.call(dadosItem, CHAVE_CAIXAO_VAMPIRICO)
      || estado?.caixaoInventoryEntryId === itemTx.id;
    if (ehCaixao && !a.ehMestre) { caixaoInvalido = true; return; }
    const vinculados = equipamentosDoItem(tx, a.personagem.id, itemTx.id);
    if (vinculados.length || dadosItem.equipped === true) { bloqueado = true; return; }

    if (ehCaixao) {
      const destruicao = marcarCaixaoVampiricoDestruidoNaTx(tx, {
        characterId: personagemTx.id,
        inventoryEntryId: itemTx.id,
        actorId: req.usuario!.id,
        em: agora.toISOString(),
      });
      if (!destruicao.ok) { caixaoInvalido = true; return; }
      caixaoDestruido = true;
      const morte = registrarMorteAposDestruicaoCaixaoNaTx(
        tx, destruicao.personagem, destruicao.dados, req.usuario!.id, agora.toISOString(),
      );
      morteDefinitiva = morte.morteNova !== null;
    }

    tx.delete(inventoryEntries).where(eq(inventoryEntries.id, itemTx.id)).run();
  });
  if (sumiu) { res.status(404).json({ erro: "Item não encontrado" }); return; }
  if (caixaoInvalido) {
    res.status(409).json({ erro: "Vínculo do caixão inválido ou inconsistente; item preservado para reconciliação" }); return;
  }
  if (bloqueado) {
    res.status(409).json({ erro: "Item possui equipamento vinculado — desequipe ou exclua o equipamento antes" }); return;
  }
  await audit(req, "inventario.item.removido", { characterId: a.personagem.id, itemId: item.id, name: item.name, caixaoVampirico: caixaoDestruido });
  emitir(a.personagem);
  res.json({ ok: true, caixaoDestruido, morteDefinitiva });
});

const transferirSchema = z.object({
  destinoCharacterId: z.string().min(1),
  quantidade: z.number().positive().optional(),
  ignorarPrerequisitos: z.boolean().optional(),
});

/** POST /api/characters/:id/inventario/:itemId/transferir — move item (ou parte) para outro personagem da mesma campanha */
patrimonioRouter.post("/inventario/:itemId/transferir", async (req, res) => {
  const a = await acessoOuErro(req, res); if (!a) return;
  const body = transferirSchema.safeParse(req.body);
  if (!body.success) { res.status(400).json({ erro: "Dados inválidos" }); return; }
  const [item] = await db.select().from(inventoryEntries).where(and(eq(inventoryEntries.id, req.params.itemId), eq(inventoryEntries.characterId, a.personagem.id))).limit(1);
  if (!item) { res.status(404).json({ erro: "Item não encontrado" }); return; }
  // A política de transferência é revalidada sobre o registro lido
  // dentro da transação; não confiar no snapshot anterior à transação.
  const [destino] = await db.select().from(characters).where(eq(characters.id, body.data.destinoCharacterId)).limit(1);
  if (!destino || destino.campaignId !== a.personagem.campaignId || destino.id === a.personagem.id) {
    res.status(400).json({ erro: "Destino inválido" }); return;
  }
  const qtdPedida = body.data.quantidade;

  // Issue #165 — permissões granulares na transferência: tirar itens do
  // patrimônio da origem exige jogadorRemoveItens; colocar no patrimônio
  // de OUTRO jogador exige jogadorAdicionaItens. A campanha é a mesma dos
  // dois lados (destino de outra campanha já foi rejeitado). O mestre
  // mantém bypass administrativo. As checagens ocorrem antes de qualquer
  // mutação — falha de autorização nunca deixa inventário meio alterado.
  const config = await configPatrimonio(a.personagem.campaignId);
  if (!a.ehMestre) {
    if (!config.patrimonio.jogadorRemoveItens) {
      res.status(403).json({ erro: "Transferir itens exige permissão de remoção nesta campanha" }); return;
    }
    const [memOrig] = await db.select({ userId: memberships.userId }).from(memberships)
      .where(eq(memberships.id, a.personagem.membershipId)).limit(1);
    const [memDest] = destino.membershipId
      ? await db.select({ userId: memberships.userId }).from(memberships)
          .where(eq(memberships.id, destino.membershipId)).limit(1)
      : [];
    // Destino do próprio jogador (outra ficha do mesmo usuário) segue as
    // regras de propriedade já existentes; destino sem dono identificável
    // falha fechado — exige permissão de adição.
    const mesmoProprietario = !!memOrig && !!memDest && memOrig.userId === memDest.userId;
    if (!mesmoProprietario && !config.patrimonio.jogadorAdicionaItens) {
      res.status(403).json({ erro: "O personagem de destino não pode receber itens nesta campanha" }); return;
    }
  }

  // Item vinculado a elemento do Acervo: o DESTINO precisa atender aos
  // pré-requisitos (mesmo caminho canônico da aquisição). O bypass é
  // explícito (ignorarPrerequisitos), exclusivo do mestre e auditado —
  // sem a flag, o mestre também respeita os requisitos.
  const regraItem = ((item.data ?? {}) as { regra?: RegraRef }).regra;
  if (regraItem) {
    const avTr = await avaliarAquisicao(a, regraItem, body.data.ignorarPrerequisitos, destino);
    if (avTr.negacao) {
      res.status(avTr.negacao.status).json({ erro: `O personagem de destino não atende aos pré-requisitos do item`, detalhes: avTr.negacao.detalhes }); return;
    }
    if (avTr.bypass) {
      await audit(req, "patrimonio.prerequisito.ignorado", { characterId: destino.id, regra: regraItem, tipo: "transferencia", de: a.personagem.id });
    }
  }

  // Releitura do item, verificação de vínculos/equipado e mutação na
  // MESMA transação — um equipar concorrente não cria vínculo no meio
  // da transferência, e vice-versa.
  let falha: "sumiu" | "qtd" | "equipado" | "vinculado" | "nao_transferivel" | "destino_arquivado" | "origem_arquivada" | "caixao_vampirico" | null = null;
  await db.transaction((tx) => {
    // Personagem arquivado é somente leitura — a transferência é recusada
    // se QUALQUER lado estiver arquivado, sem débito/crédito parcial.
    const [origemTx0] = tx.select({ status: characters.status, data: characters.data }).from(characters)
      .where(eq(characters.id, a.personagem.id)).limit(1).all();
    const [destinoTx0] = tx.select({ status: characters.status }).from(characters)
      .where(eq(characters.id, destino.id)).limit(1).all();
    if (origemTx0?.status === "arquivado") { falha = "origem_arquivada"; return; }
    if (!destinoTx0 || destinoTx0.status === "arquivado") { falha = "destino_arquivado"; return; }
    const [itemTx] = tx.select().from(inventoryEntries)
      .where(and(eq(inventoryEntries.id, item.id), eq(inventoryEntries.characterId, a.personagem.id)))
      .limit(1).all();
    if (!itemTx) { falha = "sumiu"; return; }
    const dadosItemTx = (itemTx.data ?? {}) as Record<string, unknown>;
    const estadoOrigem = lerEstadoVampiro((origemTx0?.data ?? {}) as Record<string, unknown>);
    if (Object.prototype.hasOwnProperty.call(dadosItemTx, CHAVE_CAIXAO_VAMPIRICO)
      || estadoOrigem?.caixaoInventoryEntryId === itemTx.id) {
      falha = "caixao_vampirico";
      return;
    }
    if (dadosItemTx.transferable === false && !a.ehMestre) { falha = "nao_transferivel"; return; }
    const qtd = qtdPedida ?? itemTx.quantity;
    if (qtd > itemTx.quantity) { falha = "qtd"; return; }
    const dadosItemTr = (itemTx.data ?? {}) as { equipped?: boolean };
    if (dadosItemTr.equipped === true) { falha = "equipado"; return; }
    if (equipamentosDoItem(tx, a.personagem.id, itemTx.id).length) { falha = "vinculado"; return; }

    if (qtd >= itemTx.quantity) {
      tx.delete(inventoryEntries).where(eq(inventoryEntries.id, itemTx.id)).run();
    } else {
      tx.update(inventoryEntries).set({ quantity: itemTx.quantity - qtd, updatedAt: new Date() }).where(eq(inventoryEntries.id, itemTx.id)).run();
    }
    const novoId = crypto.randomUUID();
    const agora = new Date();
    tx.insert(inventoryEntries).values({
      id: novoId, characterId: destino.id, name: itemTx.name, quantity: qtd,
      description: itemTx.description, category: itemTx.category, location: itemTx.location,
      condition: itemTx.condition, weight: itemTx.weight,
      data: { ...((itemTx.data ?? {}) as object), transferidoDe: a.personagem.id },
      createdAt: agora, updatedAt: agora,
    }).run();
  });
  if (falha === "sumiu") { res.status(404).json({ erro: "Item não encontrado" }); return; }
  if (falha === "origem_arquivada" || falha === "destino_arquivado") {
    res.status(409).json({ erro: "Personagem arquivado — restaure-o antes de transferir itens" }); return;
  }
  if (falha === "caixao_vampirico") { res.status(409).json({ erro: "Caixão pessoal vinculado não pode ser transferido" }); return; }
  if (falha === "nao_transferivel") { res.status(403).json({ erro: "Este item não pode ser transferido" }); return; }
  if (falha === "qtd") { res.status(400).json({ erro: "Quantidade maior que a disponível" }); return; }
  if (falha === "equipado") { res.status(409).json({ erro: "Item equipado não pode ser transferido — desequipe antes" }); return; }
  if (falha === "vinculado") { res.status(409).json({ erro: "Item possui equipamento vinculado — não pode ser transferido" }); return; }
  await audit(req, "inventario.item.transferido", { de: a.personagem.id, para: destino.id, itemId: item.id, quantidade: qtdPedida ?? item.quantity });
  emitir(a.personagem);
  emitir(destino);
  res.json({ ok: true });
});

// =====================================================================
// EQUIPAMENTOS (spec §4, §5)
// =====================================================================

const equipSchema = z.object({
  name: z.string().min(1).max(200),
  kind: z.string().max(60).optional(),
  slot: z.string().max(60).optional(),
  equipped: z.boolean().default(false),
  description: z.string().max(4000).optional(),
  inventoryEntryId: z.string().optional(),
  regra: regraRefSchema.optional(),
  ignorarPrerequisitos: z.boolean().optional(),
  data: z.record(z.string(), z.unknown()).default({}),
});

patrimonioRouter.get("/equipamentos/slots", async (req, res) => {
  const a = await acessoOuErro(req, res); if (!a) return;
  const config = await configPatrimonio(a.personagem.campaignId);
  res.json({ slots: config.patrimonio.slotsEquipamento });
});

patrimonioRouter.get("/equipamentos", async (req, res) => {
  const a = await acessoOuErro(req, res); if (!a) return;
  const itens = await db.select().from(equipmentEntries).where(eq(equipmentEntries.characterId, a.personagem.id));
  const config = await configPatrimonio(a.personagem.campaignId);
  res.json({ equipamentos: itens, slots: config.patrimonio.slotsEquipamento });
});

patrimonioRouter.post("/equipamentos", async (req, res) => {
  const a = await acessoOuErro(req, res); if (!a) return;
  const body = equipSchema.safeParse(req.body);
  if (!body.success) { res.status(400).json({ erro: "Dados inválidos", detalhes: body.error.issues }); return; }
  const config = await configPatrimonio(a.personagem.campaignId);
  if (!a.ehMestre && !config.patrimonio.jogadorEditaEquipamentos) {
    res.status(403).json({ erro: "Edição de equipamentos não permitida" }); return;
  }
  if (body.data.regra && body.data.regra.kind !== "item") {
    res.status(400).json({ erro: "Equipamentos do Acervo devem referenciar elementos kind:item" }); return;
  }
  const avEq = await avaliarAquisicao(a, body.data.regra, body.data.ignorarPrerequisitos);
  if (avEq.negacao) { res.status(avEq.negacao.status).json({ erro: avEq.negacao.erro, detalhes: avEq.negacao.detalhes }); return; }
  if (avEq.bypass && body.data.regra) {
    await audit(req, "patrimonio.prerequisito.ignorado", { characterId: a.personagem.id, regra: body.data.regra, tipo: "equipamento" });
  }
  // Ocupação de slot verificada dentro da transação (consistência com
  // POST /equipar): dois cadastros simultâneos não tomam o mesmo slot.
  let slotOcupado: string | null = null;
  const id = crypto.randomUUID();
  const agora = new Date();
  db.transaction((tx) => {
    if (body.data.slot && body.data.equipped) {
      const [ocupado] = tx.select({ name: equipmentEntries.name }).from(equipmentEntries).where(and(
        eq(equipmentEntries.characterId, a.personagem.id),
        eq(equipmentEntries.slot, body.data.slot!),
        eq(equipmentEntries.equipped, true),
      )).limit(1).all();
      if (ocupado) { slotOcupado = ocupado.name; return; }
    }
    // Campos explícitos: nada de ...body.data — o cliente não pode
    // injetar procedência falsa via data/origem/inventoryEntryId.
    tx.insert(equipmentEntries).values({
      id, characterId: a.personagem.id,
      name: avEq.elemento?.name ?? body.data.name, kind: body.data.kind ?? null,
      slot: body.data.slot ?? null, equipped: body.data.equipped,
      description: body.data.description ?? null,
      data: (() => {
        const limpo = limparProcedencia(body.data.data) ?? {};
        delete limpo.regra;
        if (body.data.regra) limpo.regra = body.data.regra;
        return limpo;
      })(),
      createdAt: agora, updatedAt: agora,
    }).run();
  });
  if (slotOcupado !== null) {
    res.status(409).json({ erro: `Slot "${body.data.slot}" já ocupado por "${slotOcupado}"` }); return;
  }
  await audit(req, "equipamento.criado", { characterId: a.personagem.id, equipId: id });
  emitir(a.personagem);
  res.status(201).json({ id });
});

/** POST /api/characters/:id/inventario/:itemId/equipar — equipa 1 unidade do inventário */
patrimonioRouter.post("/inventario/:itemId/equipar", async (req, res) => {
  const a = await acessoOuErro(req, res); if (!a) return;
  const slot = typeof req.body?.slot === "string" ? req.body.slot : undefined;
  const requestId = typeof req.body?.requestId === "string" ? req.body.requestId.slice(0, 120) : undefined;
  const config = await configPatrimonio(a.personagem.campaignId);
  if (!a.ehMestre && !config.patrimonio.jogadorEditaEquipamentos) {
    res.status(403).json({ erro: "Equipar não permitido" }); return;
  }
  // Fast-path de idempotência: o item pode já ter sido consumido pela
  // primeira requisição (estoque zerado → linha removida → 404 abaixo).
  // A checagem autoritativa continua dentro da transação.
  if (requestId) {
    const [existente] = await db.select({ id: equipmentEntries.id }).from(equipmentEntries)
      .where(and(
        eq(equipmentEntries.characterId, a.personagem.id),
        sql`json_extract(${equipmentEntries.data}, '$.requestId') = ${requestId}`,
      )).limit(1);
    if (existente) { res.status(200).json({ id: existente.id, deduplicado: true }); return; }
  }
  const [item] = await db.select().from(inventoryEntries).where(and(eq(inventoryEntries.id, req.params.itemId), eq(inventoryEntries.characterId, a.personagem.id))).limit(1);
  if (!item) { res.status(404).json({ erro: "Item não encontrado" }); return; }

  let novoEquipId: string | null = null;
  let jaExistia = false;
  let semEstoque = false;
  let caixaoProtegido = false;
  try {
    db.transaction((tx) => {
      // Idempotência: mesmo requestId → devolve o equipamento já criado,
      // sem consumir outra unidade do estoque.
      if (requestId) {
        const [existente] = tx.select({ id: equipmentEntries.id }).from(equipmentEntries)
          .where(and(
            eq(equipmentEntries.characterId, a.personagem.id),
            sql`json_extract(${equipmentEntries.data}, '$.requestId') = ${requestId}`,
          )).limit(1).all();
        if (existente) { novoEquipId = existente.id; jaExistia = true; return; }
      }

      // Re-lê o item dentro da transação: quantidade validada sobre o
      // valor atual (outra requisição pode ter consumido unidades antes).
      const [itemTx] = tx.select().from(inventoryEntries)
        .where(and(eq(inventoryEntries.id, item.id), eq(inventoryEntries.characterId, a.personagem.id)))
        .limit(1).all();
      if (!itemTx || itemTx.quantity < 1) { semEstoque = true; return; }
      const dadosItemEquipar = (itemTx.data ?? {}) as Record<string, unknown>;
      const [personagemEquipar] = tx.select({ data: characters.data }).from(characters)
        .where(eq(characters.id, a.personagem.id)).limit(1).all();
      const estadoEquipar = lerEstadoVampiro((personagemEquipar?.data ?? {}) as Record<string, unknown>);
      if (Object.prototype.hasOwnProperty.call(dadosItemEquipar, CHAVE_CAIXAO_VAMPIRICO)
        || estadoEquipar?.caixaoInventoryEntryId === itemTx.id) {
        caixaoProtegido = true;
        return;
      }

      if (slot) {
        const [ocupado] = tx.select({ id: equipmentEntries.id, name: equipmentEntries.name }).from(equipmentEntries)
          .where(and(
            eq(equipmentEntries.characterId, a.personagem.id),
            eq(equipmentEntries.slot, slot),
            eq(equipmentEntries.equipped, true),
          )).limit(1).all();
        if (ocupado) throw new Error(`slot_ocupado:${ocupado.name}`);
      }

      // Consome exatamente 1 unidade do estoque.
      const restante = itemTx.quantity - 1;
      if (restante <= 0) {
        tx.delete(inventoryEntries).where(eq(inventoryEntries.id, itemTx.id)).run();
      } else {
        tx.update(inventoryEntries).set({ quantity: restante, updatedAt: new Date() })
          .where(eq(inventoryEntries.id, itemTx.id)).run();
      }

      const snap = snapshotItem(itemTx);
      const id = crypto.randomUUID();
      const agora = new Date();
      tx.insert(equipmentEntries).values({
        id, characterId: a.personagem.id, name: itemTx.name, slot: slot ?? null,
        equipped: true, description: itemTx.description,
        data: {
          ...((itemTx.data ?? {}) as Record<string, unknown>),
          origem: "inventario",
          inventoryEntryId: itemTx.id,
          itemSnapshot: snap,
          ...(requestId ? { requestId } : {}),
        },
        createdAt: agora, updatedAt: agora,
      }).run();
      novoEquipId = id;
    });
  } catch (e) {
    const msg = String(e);
    if (msg.includes("slot_ocupado:")) {
      res.status(409).json({ erro: `Slot "${slot}" já ocupado por "${msg.split("slot_ocupado:")[1]}"` }); return;
    }
    throw e;
  }
  if (caixaoProtegido) { res.status(409).json({ erro: "Caixão pessoal vinculado não pode ser equipado" }); return; }
  if (semEstoque) { res.status(409).json({ erro: "Sem unidades disponíveis para equipar" }); return; }
  if (jaExistia) { res.status(200).json({ id: novoEquipId, deduplicado: true }); return; }
  await audit(req, "equipamento.vestido", { characterId: a.personagem.id, itemId: item.id, slot });
  emitir(a.personagem);
  res.status(201).json({ id: novoEquipId });
});

/** POST /api/characters/:id/equipamentos/:equipId/desequipar —
 *  Equipamento originado do inventário: devolve a unidade à pilha e remove
 *  o registro (a unidade volta a ser item comum). Equipamento manual sem
 *  origem mantém o comportamento anterior (fica "Guardado"). */
patrimonioRouter.post("/equipamentos/:equipId/desequipar", async (req, res) => {
  const a = await acessoOuErro(req, res); if (!a) return;
  const config = await configPatrimonio(a.personagem.campaignId);
  if (!a.ehMestre && !config.patrimonio.jogadorEditaEquipamentos) {
    res.status(403).json({ erro: "Desequipar não permitido" }); return;
  }
  const [eqp] = await db.select().from(equipmentEntries).where(and(eq(equipmentEntries.id, req.params.equipId), eq(equipmentEntries.characterId, a.personagem.id))).limit(1);
  if (!eqp) { res.status(404).json({ erro: "Equipamento não encontrado" }); return; }

  const dados = (eqp.data ?? {}) as { origem?: string; inventoryEntryId?: string; itemSnapshot?: ReturnType<typeof snapshotItem> };

  // Releitura + reivindicação dentro da transação: duas chamadas
  // simultâneas não podem devolver a unidade duas vezes — só a que
  // remover o registro (changes === 1) executa a devolução.
  let jaProcessado = false;
  await db.transaction((tx) => {
    const [eqpTx] = tx.select().from(equipmentEntries)
      .where(and(eq(equipmentEntries.id, eqp.id), eq(equipmentEntries.characterId, a.personagem.id)))
      .limit(1).all();
    if (!eqpTx) { jaProcessado = true; return; }
    const dTx = (eqpTx.data ?? {}) as typeof dados;
    const veioDoInventario = dTx.origem === "inventario" && !!dTx.itemSnapshot;

    if (veioDoInventario) {
      // Reivindica o registro primeiro: se outra requisição já o removeu,
      // changes === 0 e nenhuma unidade é devolvida.
      const del = tx.delete(equipmentEntries).where(eq(equipmentEntries.id, eqpTx.id)).run();
      if (del.changes !== 1) { jaProcessado = true; return; }
      devolverUnidadeAoInventario(tx, a.personagem.id, dTx.itemSnapshot!, dTx.inventoryEntryId);
    } else {
      const upd = tx.update(equipmentEntries).set({ equipped: false, updatedAt: new Date() })
        .where(and(eq(equipmentEntries.id, eqpTx.id), eq(equipmentEntries.equipped, true))).run();
      if (upd.changes !== 1) { jaProcessado = true; return; }
      const invId = dTx.inventoryEntryId;
      if (invId) {
        const [item] = tx.select().from(inventoryEntries).where(eq(inventoryEntries.id, invId)).limit(1).all();
        if (item) {
          const d = { ...((item.data ?? {}) as Record<string, unknown>) };
          delete d.equipped;
          tx.update(inventoryEntries).set({ data: d, updatedAt: new Date() }).where(eq(inventoryEntries.id, item.id)).run();
        }
      }
    }
  });
  if (jaProcessado) { res.json({ ok: true, jaProcessado: true }); return; }
  await audit(req, "equipamento.desequipado", { characterId: a.personagem.id, equipId: eqp.id });
  emitir(a.personagem);
  res.json({ ok: true });
});

patrimonioRouter.patch("/equipamentos/:equipId", async (req, res) => {
  const a = await acessoOuErro(req, res); if (!a) return;
  const config = await configPatrimonio(a.personagem.campaignId);
  if (!a.ehMestre && !config.patrimonio.jogadorEditaEquipamentos) {
    res.status(403).json({ erro: "Edição não permitida" }); return;
  }
  const body = equipSchema.partial().safeParse(req.body);
  if (!body.success) { res.status(400).json({ erro: "Dados inválidos" }); return; }
  const [eqp] = await db.select().from(equipmentEntries).where(and(eq(equipmentEntries.id, req.params.equipId), eq(equipmentEntries.characterId, a.personagem.id))).limit(1);
  if (!eqp) { res.status(404).json({ erro: "Equipamento não encontrado" }); return; }
  // Releitura + validação de slot + atualização na MESMA transação:
  // dois PATCH simultâneos não ocupam o mesmo slot ao mesmo tempo.
  const d = somenteEnviados(body.data, req.body);
  let slotOcupado: string | null = null;
  let sumiu = false;
  await db.transaction((tx) => {
    const [eqpTx] = tx.select().from(equipmentEntries)
      .where(and(eq(equipmentEntries.id, eqp.id), eq(equipmentEntries.characterId, a.personagem.id)))
      .limit(1).all();
    if (!eqpTx) { sumiu = true; return; }
    const slotFinal = d.slot !== undefined ? d.slot : eqpTx.slot;
    const equipadoFinal = d.equipped !== undefined ? d.equipped : eqpTx.equipped;
    if (slotFinal && equipadoFinal) {
      const [ocupado] = tx.select({ id: equipmentEntries.id, name: equipmentEntries.name }).from(equipmentEntries).where(and(
        eq(equipmentEntries.characterId, a.personagem.id),
        eq(equipmentEntries.slot, slotFinal),
        eq(equipmentEntries.equipped, true),
        sql`${equipmentEntries.id} != ${eqpTx.id}`,
      )).limit(1).all();
      if (ocupado) { slotOcupado = ocupado.name; return; }
    }
    // Lista explícita de campos editáveis — o cliente não pode alterar
    // nem apagar a procedência (origem/inventoryEntryId/itemSnapshot/
    // requestId), que é mesclada preservando os valores do servidor.
    const { data: dataEnviada, ...resto } = d;
    const dataFinal = dataEnviada !== undefined
      ? (() => {
          // `regra` é vínculo validado na aquisição — o PATCH não pode
          // forjá-lo nem removê-lo via data.
          const limpo = limparProcedencia(dataEnviada) ?? {};
          delete limpo.regra;
          const regraAtual = ((eqpTx.data ?? {}) as Record<string, unknown>).regra;
          return { ...((eqpTx.data ?? {}) as Record<string, unknown>), ...limpo, ...(regraAtual !== undefined ? { regra: regraAtual } : {}) };
        })()
      : eqpTx.data;
    tx.update(equipmentEntries).set({
      name: resto.name ?? eqpTx.name,
      kind: resto.kind !== undefined ? resto.kind : eqpTx.kind,
      slot: resto.slot !== undefined ? resto.slot : eqpTx.slot,
      equipped: resto.equipped !== undefined ? resto.equipped : eqpTx.equipped,
      description: resto.description !== undefined ? resto.description : eqpTx.description,
      ...(dataEnviada !== undefined ? { data: dataFinal } : {}),
      updatedAt: new Date(),
    }).where(eq(equipmentEntries.id, eqpTx.id)).run();
  });
  if (sumiu) { res.status(404).json({ erro: "Equipamento não encontrado" }); return; }
  if (slotOcupado !== null) {
    const slotFinal = d.slot !== undefined ? d.slot : eqp.slot;
    res.status(409).json({ erro: `Slot "${slotFinal}" já ocupado por "${slotOcupado}"` }); return;
  }
  emitir(a.personagem);
  res.json({ ok: true });
});

patrimonioRouter.delete("/equipamentos/:equipId", async (req, res) => {
  const a = await acessoOuErro(req, res); if (!a) return;
  const config = await configPatrimonio(a.personagem.campaignId);
  if (!a.ehMestre && !config.patrimonio.jogadorRemoveItens) {
    res.status(403).json({ erro: "Remoção não permitida" }); return;
  }
  const [eqp] = await db.select().from(equipmentEntries).where(and(eq(equipmentEntries.id, req.params.equipId), eq(equipmentEntries.characterId, a.personagem.id))).limit(1);
  if (!eqp) { res.status(404).json({ erro: "Equipamento não encontrado" }); return; }
  // Equipamento originado do inventário: a unidade volta ao estoque antes
  // de remover o registro — nada é perdido nem duplicado. A reivindicação
  // é atômica: só a requisição que remove o registro (changes === 1)
  // devolve a unidade; chamadas simultâneas não duplicam.
  let jaRemovido = false;
  await db.transaction((tx) => {
    const [eqpTx] = tx.select().from(equipmentEntries)
      .where(and(eq(equipmentEntries.id, eqp.id), eq(equipmentEntries.characterId, a.personagem.id)))
      .limit(1).all();
    if (!eqpTx) { jaRemovido = true; return; }
    const dTx = (eqpTx.data ?? {}) as { origem?: string; inventoryEntryId?: string; itemSnapshot?: ReturnType<typeof snapshotItem> };
    const del = tx.delete(equipmentEntries).where(eq(equipmentEntries.id, eqpTx.id)).run();
    if (del.changes !== 1) { jaRemovido = true; return; }
    if (dTx.origem === "inventario" && dTx.itemSnapshot) {
      devolverUnidadeAoInventario(tx, a.personagem.id, dTx.itemSnapshot, dTx.inventoryEntryId);
    }
  });
  if (jaRemovido) { res.json({ ok: true, jaRemovido: true }); return; }
  await audit(req, "equipamento.removido", { characterId: a.personagem.id, equipId: eqp.id });
  emitir(a.personagem);
  res.json({ ok: true });
});

// =====================================================================
// VEÍCULOS (spec §6)
// =====================================================================

const veiculoSchema = z.object({
  name: z.string().min(1).max(200),
  kind: z.string().max(60).optional(),
  brand: z.string().max(120).optional(),
  model: z.string().max(120).optional(),
  year: z.number().int().min(1800).max(2200).optional(),
  color: z.string().max(60).optional(),
  plate: z.string().max(30).optional(),
  serialNumber: z.string().max(120).optional(),
  condition: z.string().max(120).optional(),
  // Valor declarado local (centavos): nunca negativo — é uma declaração
  // de patrimônio, não um saldo que possa ficar devendo.
  valueCents: z.number().int().nonnegative().optional(),
  fuel: z.string().max(120).optional(),
  capacity: z.string().max(120).optional(),
  ownership: z.enum(["propriedade", "compartilhado"]).default("propriedade"),
  regra: regraRefSchema.optional(),
  ignorarPrerequisitos: z.boolean().optional(),
  data: z.record(z.string(), z.unknown()).default({}),
});

patrimonioRouter.get("/veiculos", async (req, res) => {
  const a = await acessoOuErro(req, res); if (!a) return;
  const lista = await db.select().from(vehicles).where(eq(vehicles.characterId, a.personagem.id));
  res.json({ veiculos: lista });
});

patrimonioRouter.post("/veiculos", async (req, res) => {
  const a = await acessoOuErro(req, res); if (!a) return;
  const body = veiculoSchema.safeParse(req.body);
  if (!body.success) { res.status(400).json({ erro: "Dados inválidos", detalhes: body.error.issues }); return; }
  const config = await configPatrimonio(a.personagem.campaignId);
  if (!a.ehMestre && !config.patrimonio.jogadorEditaVeiculos) {
    res.status(403).json({ erro: "Edição de veículos não permitida" }); return;
  }
  if (body.data.regra && body.data.regra.kind !== "veiculo") {
    res.status(400).json({ erro: "Veículos devem referenciar elementos kind:veiculo" }); return;
  }
  const avV = await avaliarAquisicao(a, body.data.regra, body.data.ignorarPrerequisitos);
  if (avV.negacao) { res.status(avV.negacao.status).json({ erro: avV.negacao.erro, detalhes: avV.negacao.detalhes }); return; }
  if (avV.bypass && body.data.regra) {
    await audit(req, "patrimonio.prerequisito.ignorado", { characterId: a.personagem.id, regra: body.data.regra, tipo: "veiculo" });
  }
  const { valueCents, data, regra, ignorarPrerequisitos, ...resto } = body.data;
  const dataSemRegra = { ...data };
  delete dataSemRegra.regra;
  // Ponte econômica (Issue #103): veículo vinculado ao Acervo recebe
  // fuel/capacity/veiculo (e demais campos de referência presentes) em
  // data — o elemento é a autoridade; o cliente não injeta valores
  // econômicos arbitrários quando há vínculo.
  const econVeiculo = regra ? dadosEconomicosDefinicao(avV.elemento?.definition) : {};
  const dadosClienteVeiculo = { ...dataSemRegra };
  if (regra) {
    for (const k of CAMPOS_ECONOMICOS_ACERVO) delete dadosClienteVeiculo[k];
  }
  const dataVeiculo: Record<string, unknown> = { ...econVeiculo, ...dadosClienteVeiculo };
  // valueCents declarado é um valor LOCAL de quem está autorizado a
  // editar o veículo (mestre ou jogador, conforme jogadorEditaVeiculos):
  // não altera o Acervo, não significa valor efetivamente pago e não
  // movimenta dinheiro — nenhum débito automático existe aqui.
  // A referência econômica do elemento permanece em data.economia.
  if (valueCents !== undefined) dataVeiculo.valueCents = valueCents;
  if (regra) dataVeiculo.regra = regra;
  const agora = new Date();
  const id = crypto.randomUUID();
  // Identidade canônica do elemento do Acervo (nome; kind é o tipo
  // do veículo — categoria do elemento não o substitui).
  const nomeVeiculo = avV.elemento?.name ?? resto.name;
  // fuel/capacity do elemento prevalecem sobre o enviado quando o
  // vínculo existe; sem vínculo, os campos do cliente seguem valendo.
  const fuelFinal = typeof econVeiculo.fuel === "string" ? econVeiculo.fuel : resto.fuel;
  const capacityFinal = typeof econVeiculo.capacity === "string" ? econVeiculo.capacity : resto.capacity;
  await db.insert(vehicles).values({ id, characterId: a.personagem.id, campaignId: a.personagem.campaignId, ...resto, name: nomeVeiculo, fuel: fuelFinal, capacity: capacityFinal, data: dataVeiculo, createdAt: agora, updatedAt: agora });
  await audit(req, "veiculo.criado", { characterId: a.personagem.id, veiculoId: id, name: body.data.name });
  emitir(a.personagem);
  res.status(201).json({ id });
});

patrimonioRouter.patch("/veiculos/:veiculoId", async (req, res) => {
  const a = await acessoOuErro(req, res); if (!a) return;
  const config = await configPatrimonio(a.personagem.campaignId);
  if (!a.ehMestre && !config.patrimonio.jogadorEditaVeiculos) {
    res.status(403).json({ erro: "Edição não permitida" }); return;
  }
  const body = veiculoSchema.partial().safeParse(req.body);
  if (!body.success) { res.status(400).json({ erro: "Dados inválidos" }); return; }
  const [v] = await db.select().from(vehicles).where(and(eq(vehicles.id, req.params.veiculoId), eq(vehicles.characterId, a.personagem.id))).limit(1);
  if (!v) { res.status(404).json({ erro: "Veículo não encontrado" }); return; }
  const { valueCents, data, regra: _regraPatch, ignorarPrerequisitos: _ignorarPatch, ...resto } = somenteEnviados(body.data, req.body);
  const dAtual = (v.data ?? {}) as Record<string, unknown>;
  // `regra` é imutável após a aquisição (vínculo validado no servidor).
  const dataSemRegra = { ...(data ?? {}) };
  delete dataSemRegra.regra;
  // Veículo vinculado ao Acervo: campos econômicos não podem ser
  // forjados via PATCH de data (Issue #103).
  if (dAtual.regra) {
    for (const k of CAMPOS_ECONOMICOS_ACERVO) delete dataSemRegra[k];
    // fuel/capacity também existem como colunas de primeiro nível em
    // `resto`. Quando o valor é originário do Acervo — evidenciado pelo
    // snapshot local (data.fuel/data.capacity, populados só pelo vínculo,
    // já que o cliente não injeta campos econômicos em data) ou pelo
    // próprio elemento vinculado — o PATCH não pode substituí-lo: o
    // Acervo segue como autoridade. Se o Acervo não fornece o campo,
    // nada é inventado nem apagado e o valor local continua editável.
    const refV = dAtual.regra as { kind?: unknown; key?: unknown };
    const elV = typeof refV?.kind === "string" && typeof refV?.key === "string"
      ? (await carregarRegras(a.personagem.campaignId)).elementos.get(`${refV.kind}:${refV.key}`)
      : undefined;
    const econV = elV ? dadosEconomicosDefinicao(elV.definition) : {};
    const fuelAcervo = typeof econV.fuel === "string" ? econV.fuel
      : (typeof dAtual.fuel === "string" ? dAtual.fuel : undefined);
    const capAcervo = typeof econV.capacity === "string" ? econV.capacity
      : (typeof dAtual.capacity === "string" ? dAtual.capacity : undefined);
    if (fuelAcervo !== undefined) delete resto.fuel;
    if (capAcervo !== undefined) delete resto.capacity;
  }
  await db.update(vehicles).set({
    ...resto,
    data: { ...dAtual, ...dataSemRegra, ...(valueCents !== undefined ? { valueCents } : {}) },
    updatedAt: new Date(),
  }).where(eq(vehicles.id, v.id));
  emitir(a.personagem);
  res.json({ ok: true });
});

patrimonioRouter.delete("/veiculos/:veiculoId", async (req, res) => {
  const a = await acessoOuErro(req, res); if (!a) return;
  const config = await configPatrimonio(a.personagem.campaignId);
  if (!a.ehMestre && !config.patrimonio.jogadorRemoveItens) {
    res.status(403).json({ erro: "Remoção não permitida" }); return;
  }
  const [v] = await db.select().from(vehicles).where(and(eq(vehicles.id, req.params.veiculoId), eq(vehicles.characterId, a.personagem.id))).limit(1);
  if (!v) { res.status(404).json({ erro: "Veículo não encontrado" }); return; }
  await db.delete(vehicles).where(eq(vehicles.id, v.id));
  emitir(a.personagem);
  res.json({ ok: true });
});

// =====================================================================
// FINANCEIRO (spec §7, §8, §9)
// =====================================================================

const contaSchema = z.object({
  type: z.enum(["especie", "banco", "cartao_debito", "cartao_credito", "pre_pago", "pix", "outro"]),
  name: z.string().min(1).max(160),
  institution: z.string().max(160).optional(),
  agency: z.string().max(60).optional(),
  accountNumber: z.string().max(80).optional(),
  holder: z.string().max(160).optional(),
  currency: z.string().max(10).optional(),
  balanceReais: z.number().optional(), // saldo inicial (só na criação)
  creditLimitReais: z.number().nonnegative().optional(),
  data: z.record(z.string(), z.unknown()).default({}),
});

/** GET /api/characters/:id/financeiro — contas + histórico recente */
patrimonioRouter.get("/financeiro", async (req, res) => {
  const a = await acessoOuErro(req, res); if (!a) return;
  const config = await configPatrimonio(a.personagem.campaignId);
  const contas = await db.select().from(financialAccounts).where(eq(financialAccounts.characterId, a.personagem.id));
  const historico = await db.select().from(moneyTransactions)
    .where(eq(moneyTransactions.characterId, a.personagem.id))
    .orderBy(desc(moneyTransactions.createdAt)).limit(100);
  const casas = config.financeiro.casasDecimais;
  res.json({
    config: config.financeiro,
    contas: contas.map((c) => ({ ...c, saldo: deCentavos(c.balanceCents, casas) })),
    historico: historico.map((t) => ({
      ...t,
      // Transações legadas guardam apenas `amount` em unidades monetárias
      // (REAL), sem amount_cents. A resposta preenche amountCents pela
      // MESMA política das escritas (paraCentavos) — somente leitura;
      // o valor persistido nunca é reescrito. O cliente formata sempre
      // a partir do inteiro escalado, sem um segundo arredondamento.
      amountCents: t.amountCents ?? (Number.isFinite(t.amount) ? paraCentavos(t.amount, casas) : null),
    })),
  });
});

/** GET /api/characters/:id/financeiro/contas — somente contas e saldos.
 *  Checkout/venda não precisam transferir o extrato de transações. */
patrimonioRouter.get("/financeiro/contas", async (req, res) => {
  const a = await acessoOuErro(req, res); if (!a) return;
  const config = await configPatrimonio(a.personagem.campaignId);
  const contas = await db.select().from(financialAccounts)
    .where(eq(financialAccounts.characterId, a.personagem.id));
  const casas = config.financeiro.casasDecimais;
  res.json({
    config: config.financeiro,
    contas: contas.map((conta) => ({ ...conta, saldo: deCentavos(conta.balanceCents, casas) })),
  });
});

/** POST /api/characters/:id/financeiro/contas */
patrimonioRouter.post("/financeiro/contas", async (req, res) => {
  const a = await acessoOuErro(req, res); if (!a) return;
  const body = contaSchema.safeParse(req.body);
  if (!body.success) { res.status(400).json({ erro: "Dados inválidos", detalhes: body.error.issues }); return; }
  const config = await configPatrimonio(a.personagem.campaignId);
  if (!a.ehMestre && !config.patrimonio.jogadorCriaContas) {
    res.status(403).json({ erro: "Criação de contas não permitida" }); return;
  }
  const cfg = config.financeiro;
  const moeda = body.data.currency ?? cfg.moedaPrincipal;
  if (!cfg.moedas.some((m) => m.codigo === moeda) && moeda !== cfg.moedaPrincipal) {
    res.status(400).json({ erro: `Moeda "${moeda}" não configurada na campanha` }); return;
  }
  const agora = new Date();
  const id = crypto.randomUUID();
  const saldoInicial = paraCentavos(body.data.balanceReais ?? 0, cfg.casasDecimais);
  const limiteCreditoCents = body.data.creditLimitReais !== undefined
    ? paraCentavos(body.data.creditLimitReais, cfg.casasDecimais)
    : 0;
  // Issue #165 (P2): abrir conta já com saldo ou limite de crédito
  // positivo equivale a registrar valor — exige também
  // jogadorCompraVenda, não apenas jogadorCriaContas. O mestre é isento;
  // valores nunca são zerados silenciosamente e a rejeição acontece
  // antes de qualquer INSERT (conta e lançamento de abertura são
  // atômicos na transação abaixo).
  if (!a.ehMestre && (saldoInicial > 0 || limiteCreditoCents > 0) && !cfg.jogadorCompraVenda) {
    res.status(403).json({ erro: "Criar conta com saldo ou limite positivo exige permissão de compra/venda nesta campanha" }); return;
  }
  // A política vale também para a abertura da conta: saldo negativo não
  // pode entrar por um atalho que contorne as validações de movimentação.
  const pisoInicial = cfg.permitirSaldoNegativo
    ? -Infinity
    : body.data.type === "cartao_credito" ? -limiteCreditoCents : 0;
  if (saldoInicial < pisoInicial) {
    res.status(400).json({
      erro: body.data.type === "cartao_credito"
        ? "Saldo inicial ultrapassa o limite de crédito permitido"
        : "Saldo inicial negativo não permitido nesta campanha",
    });
    return;
  }
  // Conta e lançamento de abertura formam uma única operação contábil.
  // Se qualquer insert falhar, o SQLite desfaz ambos.
  db.transaction((tx) => {
    tx.insert(financialAccounts).values({
      id, characterId: a.personagem.id, campaignId: a.personagem.campaignId,
      type: body.data.type, name: body.data.name, institution: body.data.institution ?? null,
      agency: body.data.agency ?? null, accountNumber: body.data.accountNumber ?? null,
      holder: body.data.holder ?? null, currency: moeda, balanceCents: saldoInicial,
      creditLimitCents: body.data.creditLimitReais !== undefined ? limiteCreditoCents : null,
      data: body.data.data, createdAt: agora, updatedAt: agora,
    }).run();
    if (saldoInicial !== 0) {
      tx.insert(moneyTransactions).values({
        id: crypto.randomUUID(), characterId: a.personagem.id, campaignId: a.personagem.campaignId,
        kind: "saldo_inicial", amount: deCentavos(saldoInicial, cfg.casasDecimais), currency: moeda, account: body.data.type,
        accountId: id, amountCents: saldoInicial, balanceBeforeCents: 0, balanceAfterCents: saldoInicial,
        description: "Saldo inicial", createdBy: req.usuario!.id, createdAt: agora,
      }).run();
    }
  });
  await audit(req, "financeiro.conta.criada", { characterId: a.personagem.id, contaId: id, type: body.data.type });
  emitir(a.personagem);
  res.status(201).json({ id });
});

const contaPatchSchema = contaSchema.partial().omit({ type: true, balanceReais: true, creditLimitReais: true });

patrimonioRouter.patch("/financeiro/contas/:contaId", async (req, res) => {
  const a = await acessoOuErro(req, res); if (!a) return;
  const body = contaPatchSchema.safeParse(req.body);
  if (!body.success) { res.status(400).json({ erro: "Dados inválidos" }); return; }
  const [conta] = await db.select().from(financialAccounts).where(and(eq(financialAccounts.id, req.params.contaId), eq(financialAccounts.characterId, a.personagem.id))).limit(1);
  if (!conta) { res.status(404).json({ erro: "Conta não encontrada" }); return; }
  if (body.data.currency !== undefined) {
    const config = await configPatrimonio(a.personagem.campaignId);
    const moedaPermitida = body.data.currency === config.financeiro.moedaPrincipal
      || config.financeiro.moedas.some((m) => m.codigo === body.data.currency);
    if (!moedaPermitida) {
      res.status(400).json({ erro: `Moeda "${body.data.currency}" não configurada na campanha` });
      return;
    }
    if (body.data.currency !== conta.currency) {
      res.status(400).json({ erro: "A moeda de uma conta não pode ser alterada após a criação. Crie outra conta na moeda desejada para preservar o saldo e o histórico." });
      return;
    }
  }
  // Jogador só edita metadados da própria conta; limite de crédito só mestre
  const dados = somenteEnviados(body.data, req.body) as Record<string, unknown>;
  if (!a.ehMestre) delete dados.creditLimitReais;
  const dp = somenteEnviados(body.data, req.body);
  await db.update(financialAccounts).set({
    name: dp.name ?? conta.name,
    institution: dp.institution ?? conta.institution,
    agency: dp.agency ?? conta.agency,
    accountNumber: dp.accountNumber ?? conta.accountNumber,
    holder: dp.holder ?? conta.holder,
    currency: dp.currency ?? conta.currency,
    data: dp.data ?? conta.data,
    updatedAt: new Date(),
  }).where(eq(financialAccounts.id, conta.id));
  emitir(a.personagem);
  res.json({ ok: true });
});

// ---------- movimentações ----------

const movimentarSchema = z.object({
  accountId: z.string().min(1),
  tipo: z.enum(["entrada", "saida", "ajuste"]),
  valor: z.number().positive(),
  descricao: z.string().max(500).optional(),
  requestId: z.string().max(120).optional(), // idempotência do cliente
});

/** POST /api/characters/:id/financeiro/movimentar — entrada/saída/ajuste */
patrimonioRouter.post("/financeiro/movimentar", async (req, res) => {
  const a = await acessoOuErro(req, res); if (!a) return;
  const body = movimentarSchema.safeParse(req.body);
  if (!body.success) { res.status(400).json({ erro: "Dados inválidos", detalhes: body.error.issues }); return; }
  const config = await configPatrimonio(a.personagem.campaignId);
  const cfg = config.financeiro;
  const [conta] = await db.select().from(financialAccounts).where(and(eq(financialAccounts.id, body.data.accountId), eq(financialAccounts.characterId, a.personagem.id))).limit(1);
  if (!conta) { res.status(404).json({ erro: "Conta não encontrada" }); return; }
  if (body.data.tipo === "ajuste" && !a.ehMestre) {
    res.status(403).json({ erro: "Ajustes financeiros são exclusivos do mestre" }); return;
  }
  if (!a.ehMestre && !cfg.jogadorCompraVenda && body.data.tipo !== "ajuste") {
    res.status(403).json({ erro: "Operações financeiras não permitidas para jogadores" }); return;
  }

  const casas = cfg.casasDecimais;
  const cents = paraCentavos(body.data.valor, casas);
  const sinal = body.data.tipo === "saida" ? -1 : 1;

  const requestId = body.data.requestId ?? crypto.randomUUID();
  const txId = crypto.randomUUID();
  const agora = new Date();
  let novoSaldo = 0;
  let saldoInsuficiente = false;
  try {
    db.transaction((tx) => {
      // Re-lê a conta dentro da transação: saldo, tipo e limite são validados
      // sobre o valor atual, não sobre uma leitura anterior (evita lost update).
      const [contaTx] = tx.select().from(financialAccounts)
        .where(and(eq(financialAccounts.id, conta.id), eq(financialAccounts.characterId, a.personagem.id)))
        .limit(1).all();
      if (!contaTx) throw new Error("conta_sumiu");
      const saldoNovo = contaTx.balanceCents + sinal * cents;
      const limiteCredito = contaTx.type === "cartao_credito" ? (contaTx.creditLimitCents ?? 0) : 0;
      const piso = cfg.permitirSaldoNegativo ? -Infinity : -limiteCredito;
      if (saldoNovo < piso) { saldoInsuficiente = true; return; }
      tx.insert(moneyTransactions).values({
        id: txId, characterId: a.personagem.id, campaignId: a.personagem.campaignId,
        kind: body.data.tipo === "ajuste" ? "ajuste_mestre" : body.data.tipo,
        amount: deCentavos(sinal * cents, casas), currency: contaTx.currency, account: contaTx.type,
        accountId: contaTx.id, amountCents: sinal * cents,
        balanceBeforeCents: contaTx.balanceCents, balanceAfterCents: saldoNovo,
        description: body.data.descricao ?? null, requestId,
        createdBy: req.usuario!.id, createdAt: agora,
      }).run();
      tx.update(financialAccounts).set({ balanceCents: saldoNovo, updatedAt: agora }).where(eq(financialAccounts.id, contaTx.id)).run();
      novoSaldo = saldoNovo;
    });
  } catch (e) {
    if (String(e).includes("UNIQUE")) { res.status(409).json({ erro: "Operação já registrada (requestId duplicado)" }); return; }
    if (String(e).includes("conta_sumiu")) { res.status(404).json({ erro: "Conta não encontrada" }); return; }
    throw e;
  }
  if (saldoInsuficiente) {
    const [contaAtual] = await db.select().from(financialAccounts).where(eq(financialAccounts.id, conta.id)).limit(1);
    const disponivel = contaAtual ? contaAtual.balanceCents + (contaAtual.type === "cartao_credito" ? (contaAtual.creditLimitCents ?? 0) : 0) : 0;
    res.status(400).json({ erro: `Saldo insuficiente (disponível: ${deCentavos(disponivel, casas)})` });
    return;
  }
  await audit(req, "financeiro.movimentacao", { characterId: a.personagem.id, contaId: conta.id, tipo: body.data.tipo, cents: sinal * cents });
  emitir(a.personagem);
  res.status(201).json({ id: txId, saldo: deCentavos(novoSaldo, casas) });
});

const transferirFinanceiroSchema = z.object({
  origemAccountId: z.string().min(1),
  destinoAccountId: z.string().min(1),
  valor: z.number().positive(),
  descricao: z.string().max(500).optional(),
  requestId: z.string().max(120).optional(),
});

/** POST /api/characters/:id/financeiro/transferir — entre contas; entre personagens = PIX fictício */
patrimonioRouter.post("/financeiro/transferir", async (req, res) => {
  const a = await acessoOuErro(req, res); if (!a) return;
  const body = transferirFinanceiroSchema.safeParse(req.body);
  if (!body.success) { res.status(400).json({ erro: "Dados inválidos", detalhes: body.error.issues }); return; }
  const config = await configPatrimonio(a.personagem.campaignId);
  const cfg = config.financeiro;

  const [origem] = await db.select().from(financialAccounts).where(and(eq(financialAccounts.id, body.data.origemAccountId), eq(financialAccounts.characterId, a.personagem.id))).limit(1);
  if (!origem) { res.status(404).json({ erro: "Conta de origem não encontrada" }); return; }
  const [destino] = await db.select().from(financialAccounts).where(eq(financialAccounts.id, body.data.destinoAccountId)).limit(1);
  if (!destino) { res.status(404).json({ erro: "Conta de destino não encontrada" }); return; }
  if (destino.campaignId !== a.personagem.campaignId) { res.status(400).json({ erro: "Conta de destino fora da campanha" }); return; }
  if (origem.id === destino.id) { res.status(400).json({ erro: "Origem e destino iguais" }); return; }

  const entrePersonagens = origem.characterId !== destino.characterId;
  if (entrePersonagens && !a.ehMestre && !cfg.jogadorPix) {
    res.status(403).json({ erro: "Transferências PIX fictícias não permitidas para jogadores" }); return;
  }
  if (!a.ehMestre && !cfg.jogadorCompraVenda && !entrePersonagens) {
    res.status(403).json({ erro: "Operações financeiras não permitidas" }); return;
  }
  // Jogador só envia das próprias contas; mestre pode usar qualquer conta da campanha
  if (!a.ehMestre && destino.characterId !== a.personagem.id) {
    // destino é de outro jogador — permitido via PIX fictício (config.jogadorPix já checado)
  } else if (!a.ehMestre) {
    // destino próprio ok
  }

  const casas = cfg.casasDecimais;
  const cents = paraCentavos(body.data.valor, casas);
  if (origem.currency !== destino.currency) {
    res.status(400).json({ erro: "Moedas diferentes — conversão entre contas ainda não suportada em transferências" }); return;
  }

  const kind = entrePersonagens ? "pix_ficticio" : "transferencia";
  const requestId = body.data.requestId ?? crypto.randomUUID();
  const agora = new Date();
  let saldoInsuficiente = false;

  try {
    db.transaction((tx) => {
      // Re-lê as duas contas dentro da transação: débitos/créditos são
      // calculados sobre saldos atuais, nunca sobre leituras anteriores.
      const [origemTx] = tx.select().from(financialAccounts)
        .where(eq(financialAccounts.id, origem.id)).limit(1).all();
      const [destinoTx] = tx.select().from(financialAccounts)
        .where(eq(financialAccounts.id, destino.id)).limit(1).all();
      if (!origemTx || !destinoTx) throw new Error("conta_sumiu");
      if (origemTx.currency !== destinoTx.currency) throw new Error("moedas_divergentes");
      // Personagem arquivado é somente leitura — se qualquer lado da
      // transferência (PIX fictício entre personagens) estiver arquivado,
      // a operação inteira é recusada: sem débito, crédito ou histórico.
      const charIds = [...new Set([origemTx.characterId, destinoTx.characterId].filter((x): x is string => x !== null))];
      const arquivados = charIds.length ? tx.select({ id: characters.id }).from(characters)
        .where(and(inArray(characters.id, charIds), eq(characters.status, "arquivado"))).all() : [];
      if (arquivados.length) throw new Error("personagem_arquivado");

      const novoOrigem = origemTx.balanceCents - cents;
      const pisoOrigem = cfg.permitirSaldoNegativo ? -Infinity : -(origemTx.type === "cartao_credito" ? (origemTx.creditLimitCents ?? 0) : 0);
      if (novoOrigem < pisoOrigem) { saldoInsuficiente = true; return; }
      const novoDestino = destinoTx.balanceCents + cents;

      // Saída na origem
      tx.insert(moneyTransactions).values({
        id: crypto.randomUUID(), characterId: origemTx.characterId, campaignId: origemTx.campaignId,
        kind, amount: deCentavos(-cents, casas), currency: origemTx.currency, account: origemTx.type,
        accountId: origemTx.id, amountCents: -cents, balanceBeforeCents: origemTx.balanceCents, balanceAfterCents: novoOrigem,
        counterpartyCharacterId: destinoTx.characterId, counterparty: destinoTx.name,
        description: body.data.descricao ?? null, requestId: `${requestId}:out`,
        createdBy: req.usuario!.id, createdAt: agora,
      }).run();
      tx.update(financialAccounts).set({ balanceCents: novoOrigem, updatedAt: agora }).where(eq(financialAccounts.id, origemTx.id)).run();
      // Entrada no destino
      tx.insert(moneyTransactions).values({
        id: crypto.randomUUID(), characterId: destinoTx.characterId, campaignId: destinoTx.campaignId,
        kind, amount: deCentavos(cents, casas), currency: destinoTx.currency, account: destinoTx.type,
        accountId: destinoTx.id, amountCents: cents, balanceBeforeCents: destinoTx.balanceCents, balanceAfterCents: novoDestino,
        counterpartyCharacterId: origemTx.characterId, counterparty: origemTx.name,
        description: body.data.descricao ?? null, requestId: `${requestId}:in`,
        createdBy: req.usuario!.id, createdAt: agora,
      }).run();
      tx.update(financialAccounts).set({ balanceCents: novoDestino, updatedAt: agora }).where(eq(financialAccounts.id, destinoTx.id)).run();
    });
  } catch (e) {
    const msg = String(e);
    if (msg.includes("UNIQUE")) { res.status(409).json({ erro: "Operação já registrada (requestId duplicado)" }); return; }
    if (msg.includes("conta_sumiu")) { res.status(404).json({ erro: "Conta não encontrada" }); return; }
    if (msg.includes("moedas_divergentes")) { res.status(400).json({ erro: "Moedas diferentes — conversão entre contas ainda não suportada em transferências" }); return; }
    if (msg.includes("personagem_arquivado")) { res.status(409).json({ erro: "Personagem arquivado — restaure-o antes de transferir valores" }); return; }
    throw e;
  }
  if (saldoInsuficiente) {
    res.status(400).json({ erro: "Saldo insuficiente na conta de origem" });
    return;
  }
  await audit(req, "financeiro.transferencia", { de: origem.id, para: destino.id, cents });
  emitirCampanha(a.personagem.campaignId, "patrimonio:atualizado", { characterId: destino.characterId });
  emitir(a.personagem);
  res.status(201).json({ ok: true, tipo: kind });
});

const operacaoSchema = z.object({
  tipo: z.enum(["compra", "venda"]),
  // Obrigatórios quando há movimentação financeira. Na compra,
  // pagar=false dispensa conta e valor vira apenas referência opcional.
  accountId: z.string().min(1).optional(),
  valor: z.number().positive().optional(),
  pagar: z.boolean().default(true),
  descricao: z.string().max(500).optional(),
  // compra: dados do item (ou templateId do catálogo); venda: itemId do inventário
  itemId: z.string().optional(),
  item: itemSchema.optional(),
  templateId: z.string().optional(),
  quantidade: z.number().positive().optional(),
  contraparte: z.string().max(160).optional(),
  requestId: z.string().max(120).optional(),
  regra: regraRefSchema.optional(),
  ignorarPrerequisitos: z.boolean().optional(),
});

/** Metadados persistidos na movimentação para rastreio e estorno. */
interface OperacaoMeta {
  tipo: "compra" | "venda" | "estorno";
  quantidade: number;
  valorCents: number;
  moeda: string;
  contaId: string;
  itemId: string | null;
  itemNome: string | null;
  semPagamento?: boolean;
  estornoDe?: string;
  operacaoOriginal?: OperacaoMeta | null;
  item?: ReturnType<typeof snapshotItem>;
}

/** POST /api/characters/:id/financeiro/operacao — compra/venda atômica (spec §9) */
patrimonioRouter.post("/financeiro/operacao", async (req, res) => {
  const a = await acessoOuErro(req, res); if (!a) return;
  const body = operacaoSchema.safeParse(req.body);
  if (!body.success) { res.status(400).json({ erro: "Dados inválidos", detalhes: body.error.issues }); return; }
  const config = await configPatrimonio(a.personagem.campaignId);
  const cfg = config.financeiro;
  if (!a.ehMestre && !cfg.jogadorCompraVenda) {
    res.status(403).json({ erro: "Compras/vendas não permitidas para jogadores" }); return;
  }
  const isCompra = body.data.tipo === "compra";
  // Venda sempre movimenta (crédito); compra admite pagar=false — sem
  // débito fictício, sem conta e sem transação financeira.
  const semPagamento = isCompra && body.data.pagar === false;
  if (!isCompra && body.data.pagar === false) {
    res.status(400).json({ erro: "Venda requer conta de recebimento" }); return;
  }
  if (!semPagamento && !body.data.accountId) {
    res.status(400).json({ erro: "Conta financeira obrigatória" }); return;
  }
  if (!semPagamento && body.data.valor === undefined) {
    res.status(400).json({ erro: "Valor obrigatório quando há pagamento" }); return;
  }

  const [conta] = body.data.accountId
    ? await db.select().from(financialAccounts).where(and(eq(financialAccounts.id, body.data.accountId), eq(financialAccounts.characterId, a.personagem.id))).limit(1)
    : [undefined];
  if (!semPagamento && !conta) { res.status(404).json({ erro: "Conta não encontrada" }); return; }

  const casas = cfg.casasDecimais;
  // semPagamento: valor é referência opcional (preço de tabela) — não
  // movimenta nada; com pagamento o valor é obrigatório e positivo.
  const cents = paraCentavos(body.data.valor ?? 0, casas);
  if (!semPagamento && (!Number.isFinite(cents) || cents <= 0)) {
    res.status(400).json({ erro: "Valor inválido ou abaixo da menor unidade monetária" });
    return;
  }
  if (semPagamento && body.data.valor !== undefined && (!Number.isFinite(cents) || cents < 0)) {
    res.status(400).json({ erro: "Valor de referência inválido" });
    return;
  }
  const sinal = isCompra ? -1 : 1;

  // Pré-leitura apenas para erros amigáveis (404/400). A validação
  // autoritativa de saldo e estoque acontece DENTRO da transação.
  if (!isCompra) {
    if (!body.data.itemId) { res.status(400).json({ erro: "Venda requer itemId" }); return; }
    const [it] = await db.select().from(inventoryEntries).where(and(eq(inventoryEntries.id, body.data.itemId), eq(inventoryEntries.characterId, a.personagem.id))).limit(1);
    if (!it) { res.status(404).json({ erro: "Item não encontrado" }); return; }
    if ((body.data.quantidade ?? it.quantity) > it.quantity) {
      res.status(400).json({ erro: `Quantidade indisponível (estoque: ${it.quantity})` });
      return;
    }
  } else if (!body.data.item && !body.data.templateId) {
    res.status(400).json({ erro: "Compra requer dados do item ou templateId do catálogo" }); return;
  }

  // Vínculo template→Acervo: o template é relido aqui para resolver o
  // elemento associado (data.regra gravada pelo mestre no catálogo).
  // Quando o template tem vínculo, ELE é a autoridade — o cliente não
  // pode trocar os requisitos enviando outro kind:key.
  let tplRegra: RegraRef | null = null;
  if (isCompra && body.data.templateId) {
    const [tplPre] = await db.select().from(itemTemplates)
      .where(and(eq(itemTemplates.id, body.data.templateId), eq(itemTemplates.campaignId, a.personagem.campaignId), eq(itemTemplates.isActive, true)))
      .limit(1).all();
    if (!tplPre) { res.status(404).json({ erro: "Item do catálogo não encontrado ou inativo" }); return; }
    const vinculo = lerRegraTemplate(tplPre.data);
    if (vinculo.invalida) { res.status(409).json({ erro: "Vínculo do Acervo no item do catálogo é inválido" }); return; }
    tplRegra = vinculo.regra;
    for (const tentativa of [body.data.regra, body.data.item?.regra]) {
      if (tentativa && !mesmaRegraRef(tentativa, tplRegra)) {
        res.status(403).json({ erro: "A referência do Acervo deve corresponder ao vínculo definido no catálogo" }); return;
      }
    }
  }
  // Com templateId, ausência de vínculo significa item legado/manual:
  // nunca permita que metadados enviados pelo navegador criem outro vínculo.
  const regraCompra = body.data.templateId
    ? tplRegra ?? undefined
    : body.data.regra ?? body.data.item?.regra;

  // Esta operação sempre cria inventory_entries. Veículos pertencem à rota
  // /veiculos e não podem entrar no inventário por chamada direta à API.
  if (regraCompra && regraCompra.kind !== "item") {
    res.status(400).json({ erro: "Compras do patrimônio devem referenciar elementos kind:item" }); return;
  }

  // Pré-requisitos do Acervo: validados ANTES de qualquer débito/gravação.
  const avOp = isCompra ? await avaliarAquisicao(a, regraCompra ?? undefined, body.data.ignorarPrerequisitos) : { elemento: null, negacao: null, bypass: false };
  if (avOp.negacao) {
    res.status(avOp.negacao.status).json({ erro: avOp.negacao.erro, detalhes: avOp.negacao.detalhes }); return;
  }
  if (avOp.bypass && regraCompra) {
    await audit(req, "patrimonio.prerequisito.ignorado", { characterId: a.personagem.id, regra: regraCompra, tipo: "compra" });
  }

  const requestId = body.data.requestId ?? crypto.randomUUID();
  const agora = new Date();
  let novoSaldo = 0;
  let saldoInsuficiente = false;
  let estoqueInsuficiente = false;
  let caixaoVampirico = false;
  let operacaoDuplicada = false;
  let operacaoEstornada = false;
  let itemCriadoId: string | null = null;
  // ID do template EFETIVAMENTE validado na transação — única fonte
  // autorizada para data.templateId e para a auditoria.
  let templateValidado: string | null = null;
  try {
    db.transaction((tx) => {
      // 0) Idempotência da operação em si: o requestId identifica a
      //    compra/venda mesmo quando não há movimentação financeira
      //    (o UNIQUE de money_transactions não cobre esse caso).
      const [opExistente] = tx.select({ id: inventoryEntries.id }).from(inventoryEntries)
        .where(and(
          eq(inventoryEntries.characterId, a.personagem.id),
          sql`json_extract(${inventoryEntries.data}, '$.operacaoId') = ${requestId}`,
        )).limit(1).all();
      const [txExistente] = tx.select({ id: moneyTransactions.id }).from(moneyTransactions)
        .where(and(eq(moneyTransactions.campaignId, a.personagem.campaignId), eq(moneyTransactions.requestId, requestId))).limit(1).all();
      if (opExistente || txExistente) { operacaoDuplicada = true; return; }

      // O requestId de uma operação estornada fica consumido para o
      // personagem em QUALQUER modalidade (compra paga, compra sem
      // pagamento ou venda) — não só em outra compra sem pagamento.
      // Compra sem pagamento não deixa rastro em inventoryEntries nem em
      // money_transactions depois do estorno — o registro persistente em
      // operacao_estornos é a única prova de que o requestId já foi
      // utilizado. Escopo da migration 0021: campanha + personagem +
      // operação, para não bloquear outros personagens da campanha.
      const [estornoPrevio] = tx.select({ id: operacaoEstornos.id }).from(operacaoEstornos)
        .where(and(
          eq(operacaoEstornos.campaignId, a.personagem.campaignId),
          eq(operacaoEstornos.characterId, a.personagem.id),
          eq(operacaoEstornos.operacaoId, requestId),
        )).limit(1).all();
      if (estornoPrevio) { operacaoEstornada = true; return; }

      // 1) Re-lê a conta dentro da transação: saldo calculado sobre o
      // valor atual, nunca sobre leitura anterior (evita lost update).
      let contaTx: typeof financialAccounts.$inferSelect | null = null;
      let saldoNovo = 0;
      if (!semPagamento) {
        const [c] = tx.select().from(financialAccounts)
          .where(and(eq(financialAccounts.id, body.data.accountId!), eq(financialAccounts.characterId, a.personagem.id)))
          .limit(1).all();
        if (!c) throw new Error("conta_sumiu");
        contaTx = c;
        saldoNovo = contaTx.balanceCents + sinal * cents;
        const piso = cfg.permitirSaldoNegativo ? -Infinity : -(contaTx.type === "cartao_credito" ? (contaTx.creditLimitCents ?? 0) : 0);
        if (saldoNovo < piso) { saldoInsuficiente = true; return; }
      }

      // 2) Re-lê o item/template dentro da transação: estoque atual e
      //    dados do catálogo são lidos no momento da escrita — um item
      //    do catálogo desativado ou alterado não é confiado do cliente.
      let itemTx: typeof inventoryEntries.$inferSelect | null = null;
      let tplTx: typeof itemTemplates.$inferSelect | null = null;
      let qtdVenda = 0;
      if (!isCompra) {
        const [it] = tx.select().from(inventoryEntries)
          .where(and(eq(inventoryEntries.id, body.data.itemId!), eq(inventoryEntries.characterId, a.personagem.id)))
          .limit(1).all();
        if (!it) throw new Error("item_sumiu");
        qtdVenda = body.data.quantidade ?? it.quantity;
        if (qtdVenda > it.quantity) { estoqueInsuficiente = true; return; }
        itemTx = it;

        // Caixão pessoal só pode ser destruído pela ação explícita de DELETE,
        // que grava a marca de destruição e a eventual morte/cascata na mesma TX.
        // Venda removeria o item sem concluir o ciclo vampírico.
        const dadosItemVenda = (it.data ?? {}) as Record<string, unknown>;
        const [personagemVenda] = tx.select({ data: characters.data }).from(characters)
          .where(eq(characters.id, a.personagem.id)).limit(1).all();
        const estadoVampiroVenda = lerEstadoVampiro(
          (personagemVenda?.data ?? {}) as Record<string, unknown>,
        );
        if (Object.prototype.hasOwnProperty.call(dadosItemVenda, CHAVE_CAIXAO_VAMPIRICO)
          || estadoVampiroVenda?.caixaoInventoryEntryId === it.id) {
          caixaoVampirico = true;
          return;
        }
      } else if (body.data.templateId) {
        const [tpl] = tx.select().from(itemTemplates)
          .where(and(eq(itemTemplates.id, body.data.templateId), eq(itemTemplates.campaignId, a.personagem.campaignId), eq(itemTemplates.isActive, true)))
          .limit(1).all();
        if (!tpl) throw new Error("template_sumiu");
        const vinculoTx = lerRegraTemplate(tpl.data);
        if (vinculoTx.invalida || !mesmaRegraRef(vinculoTx.regra, tplRegra)) {
          throw new Error("template_regra_mudou");
        }
        tplTx = tpl;
        templateValidado = tpl.id;
      }

      // 3) Movimentação financeira — apenas quando há pagamento/
      //    recebimento. A transação carrega o vínculo explícito com o
      //    item e os metadados necessários ao estorno.
      let novoItemId: string | null = null;
      if (isCompra) {
        const tplData = (tplTx?.data ?? {}) as Record<string, unknown>;
        const itemDados = body.data.item;
        const qtd = body.data.quantidade ?? itemDados?.quantity ?? 1;
        novoItemId = crypto.randomUUID();
        itemCriadoId = novoItemId;
        // Referência de preço unitário só existe quando cents/qtd é
        // inteiro na menor unidade — totais ínfimos por unidade
        // (ex.: 1 centavo por 2 un) não viram sugestão de revenda.
        const unitExato = cents / qtd;
        const unitCents = Number.isInteger(unitExato) ? unitExato : null;
        // Com vínculo ao Acervo, a identidade é a do elemento resolvido:
        // o nome enviado pelo cliente não pode "vestir" outro item.
        const identCompra = identidadeDoElemento({
          name: itemDados?.name ?? tplTx?.name ?? "item",
          category: itemDados?.category ?? tplTx?.category ?? undefined,
          description: itemDados?.description ?? tplTx?.description ?? undefined,
        }, avOp.elemento);
        // Ponte econômica (Issue #103): com vínculo, os campos de
        // referência são autoridade do template (override do mestre)
        // com fallback na definição do elemento — o cliente não injeta
        // weight/valueCents/economia/fuel/capacity/veiculo via item.data.
        const econCompra = regraCompra
          ? { ...dadosEconomicosDefinicao(avOp.elemento?.definition), ...dadosEconomicosRegistro(tplData) }
          : {};
        const dadosItemCliente = { ...(itemDados?.data ?? {}) };
        if (regraCompra) {
          for (const k of CAMPOS_ECONOMICOS_ACERVO) delete dadosItemCliente[k];
        }
        const pesoCompra = regraCompra
          ? (typeof econCompra.weight === "number" ? econCompra.weight : undefined)
          : (itemDados?.weight ?? (tplData.weight as number | undefined));
        tx.insert(inventoryEntries).values({
          id: novoItemId, characterId: a.personagem.id,
          name: identCompra.name, quantity: qtd,
          description: identCompra.description ?? undefined,
          category: identCompra.category ?? undefined,
          location: itemDados?.location, condition: itemDados?.condition,
          weight: pesoCompra ?? null,
          data: (() => {
            // Mescla rasa e consciente: dados do template são a base e a
            // personalização do item sobrescreve campo a campo — o schema
            // aplica default {} em item.data, então nunca usar
            // `item.data ?? tplData` ({} não é ausência).
            const mesclado: Record<string, unknown> = { ...tplData, ...dadosItemCliente };
            // Sanitização explícita: templateId nunca é aceito de
            // item.data, item.templateId ou tplData — só tplTx.id
            // (template relido e validado na transação) pode persistir.
            delete mesclado.templateId;
            // `regra` só pode vir de regraCompra (validada no servidor);
            // nunca de templateData/item.data forjados pelo cliente.
            delete mesclado.regra;
            if (tplTx) mesclado.templateId = tplTx.id;
            // Campos econômicos do vínculo: reafirmados da fonte
            // autoritativa (elemento + template) — ausentes permanecem
            // ausentes, nunca inventados.
            if (regraCompra) {
              for (const k of CAMPOS_ECONOMICOS_ACERVO) {
                if (econCompra[k] === undefined) delete mesclado[k];
                else mesclado[k] = econCompra[k];
              }
            }
            // Campos internos sempre definidos pelo servidor.
            mesclado.valueCents = unitCents ?? undefined;
            mesclado.totalValueCents = cents > 0 ? cents : undefined;
            mesclado.aquisicao = {
              formato: "unitario-v1", unitCents, totalCents: cents, qtdOriginal: qtd,
              ...(semPagamento ? { semPagamento: true } : {}),
            };
            mesclado.origem = "compra";
            mesclado.operacaoId = requestId;
            if (regraCompra) mesclado.regra = regraCompra;
            return mesclado;
          })(),
          createdAt: agora, updatedAt: agora,
        }).run();
      }
      if (contaTx) {
        const meta: OperacaoMeta = {
          tipo: isCompra ? "compra" : "venda",
          quantidade: isCompra ? (body.data.quantidade ?? body.data.item?.quantity ?? 1) : qtdVenda,
          valorCents: cents, moeda: contaTx.currency, contaId: contaTx.id,
          itemId: isCompra ? novoItemId : itemTx!.id,
          itemNome: isCompra
            ? (body.data.item?.name ?? (tplTx ? (tplTx as { name?: string }).name : null) ?? null)
            : itemTx!.name,
          ...(semPagamento ? { semPagamento: true } : {}),
          ...(!isCompra && itemTx ? { item: snapshotItem(itemTx) } : {}),
        };
        tx.insert(moneyTransactions).values({
          id: crypto.randomUUID(), characterId: a.personagem.id, campaignId: a.personagem.campaignId,
          kind: isCompra ? "compra" : "venda",
          amount: deCentavos(sinal * cents, casas), currency: contaTx.currency, account: contaTx.type,
          accountId: contaTx.id, amountCents: sinal * cents,
          balanceBeforeCents: contaTx.balanceCents, balanceAfterCents: saldoNovo,
          counterparty: body.data.contraparte ?? (itemTx ? itemTx.name : null),
          description: body.data.descricao ?? (isCompra
            ? `Compra: ${meta.itemNome ?? "item"}`
            : `Venda: ${itemTx?.name ?? "item"}`),
          requestId, inventoryItemId: meta.itemId, operacao: meta,
          createdBy: req.usuario!.id, createdAt: agora,
        }).run();
        tx.update(financialAccounts).set({ balanceCents: saldoNovo, updatedAt: agora }).where(eq(financialAccounts.id, contaTx.id)).run();
      }

      // 4) Baixa de estoque da venda — condicional: só afeta linhas se o
      //    estoque atual ainda comportar a quantidade (corrida perdida
      //    → changes===0 → rollback de tudo).
      if (!isCompra && itemTx) {
        if (qtdVenda >= itemTx.quantity) {
          const del = tx.delete(inventoryEntries)
            .where(and(eq(inventoryEntries.id, itemTx.id), eq(inventoryEntries.quantity, itemTx.quantity)))
            .run();
          if (del.changes !== 1) throw new Error("estoque_mudou");
        } else {
          const upd = tx.update(inventoryEntries)
            .set({ quantity: sql`${inventoryEntries.quantity} - ${qtdVenda}`, updatedAt: agora })
            .where(and(eq(inventoryEntries.id, itemTx.id), gte(inventoryEntries.quantity, qtdVenda)))
            .run();
          if (upd.changes !== 1) throw new Error("estoque_mudou");
        }
      }
      novoSaldo = saldoNovo;
    });
  } catch (e) {
    const msg = String(e);
    if (msg.includes("UNIQUE")) { res.status(409).json({ erro: "Operação já registrada" }); return; }
    if (msg.includes("conta_sumiu")) { res.status(404).json({ erro: "Conta não encontrada" }); return; }
    if (msg.includes("item_sumiu")) { res.status(404).json({ erro: "Item não encontrado" }); return; }
    if (msg.includes("template_sumiu")) { res.status(404).json({ erro: "Item do catálogo não encontrado ou inativo" }); return; }
    if (msg.includes("template_regra_mudou")) { res.status(409).json({ erro: "O vínculo do Acervo mudou durante a compra — atualize e tente novamente" }); return; }
    if (msg.includes("estoque_mudou")) { res.status(409).json({ erro: "Estoque alterado por outra operação — tente novamente" }); return; }
    throw e;
  }
  if (operacaoDuplicada) {
    res.status(409).json({ erro: "Operação já registrada (requestId duplicado)" }); return;
  }
  if (operacaoEstornada) {
    res.status(409).json({ erro: "Identificador de operação já utilizado e estornado" }); return;
  }
  if (saldoInsuficiente) {
    res.status(400).json({ erro: "Saldo insuficiente" });
    return;
  }
  if (estoqueInsuficiente) {
    res.status(400).json({ erro: "Quantidade indisponível no estoque" });
    return;
  }
  if (caixaoVampirico) {
    res.status(409).json({
      erro: "Caixão pessoal vinculado não pode ser vendido; use a ação do Mestre para destruí-lo",
    });
    return;
  }
  await audit(req, "financeiro.operacao", {
    characterId: a.personagem.id, tipo: body.data.tipo, cents: sinal * cents, requestId,
    itemId: body.data.itemId ?? itemCriadoId, templateId: templateValidado,
    semMovimentacao: semPagamento || undefined,
  });
  emitir(a.personagem);
  res.status(201).json({
    ok: true,
    saldo: semPagamento ? null : deCentavos(novoSaldo, casas),
    semMovimentacao: semPagamento || undefined,
  });
});

/**
 * POST /api/characters/:id/financeiro/operacoes/:opId/estornar
 * Estorno atômico de uma compra/venda: reverte o saldo na mesma conta,
 * devolve/remove o item do inventário e registra transação "estorno"
 * com requestId `${opId}:estorno` (idempotente pelo UNIQUE da campanha).
 * Nunca apaga o histórico: a movimentação original permanece.
 */
patrimonioRouter.post("/financeiro/operacoes/:opId/estornar", async (req, res) => {
  const a = await acessoOuErro(req, res); if (!a) return;
  const config = await configPatrimonio(a.personagem.campaignId);
  const cfg = config.financeiro;
  if (!a.ehMestre && !cfg.jogadorCompraVenda) {
    res.status(403).json({ erro: "Operações financeiras não permitidas para jogadores" }); return;
  }
  const opId = req.params.opId;
  const casas = cfg.casasDecimais;

  // Localiza a operação original: requestId = operacaoId. O escopo do
  // personagem é garantido pela rota; a campanha pelo requestId único.
  const [txOriginal] = await db.select().from(moneyTransactions)
    .where(and(
      eq(moneyTransactions.campaignId, a.personagem.campaignId),
      eq(moneyTransactions.requestId, opId),
      eq(moneyTransactions.characterId, a.personagem.id),
    )).limit(1);
  const tipoOriginal = txOriginal && (txOriginal.kind === "compra" || txOriginal.kind === "venda") ? txOriginal.kind : null;
  if (txOriginal && !tipoOriginal) {
    res.status(400).json({ erro: "Apenas compras e vendas podem ser estornadas" }); return;
  }

  // Compra sem pagamento não gera transação: localiza pelo item.
  // Antes de procurar o item, verifica o registro persistente de
  // estornos — depois de estornada, o item não existe mais e sem esse
  // registro a segunda tentativa cairia em 404 em vez de 409.
  const [estornoRegistrado] = await db.select({ id: operacaoEstornos.id }).from(operacaoEstornos)
    .where(and(
      eq(operacaoEstornos.campaignId, a.personagem.campaignId),
      eq(operacaoEstornos.characterId, a.personagem.id),
      eq(operacaoEstornos.operacaoId, opId),
    )).limit(1);
  const [itemSemPag] = txOriginal || estornoRegistrado ? [undefined] : await db.select().from(inventoryEntries)
    .where(and(
      eq(inventoryEntries.characterId, a.personagem.id),
      sql`json_extract(${inventoryEntries.data}, '$.operacaoId') = ${opId}`,
    )).limit(1);
  if (!txOriginal && estornoRegistrado) {
    res.status(409).json({ erro: "Operação já estornada" }); return;
  }
  if (!txOriginal && !itemSemPag) {
    res.status(404).json({ erro: "Operação não encontrada" }); return;
  }
  if (itemSemPag) {
    const dSemPag = (itemSemPag.data ?? {}) as { aquisicao?: { semPagamento?: boolean } };
    if (dSemPag.aquisicao?.semPagamento !== true) {
      res.status(404).json({ erro: "Operação não encontrada" }); return;
    }
  }

  let saldoInsuficiente = false;
  let jaEstornada = false;
  let itemMovimentado = false;
  let semMetadados = false;
  let itemSumiu = false;
  let caixaoVampirico = false;
  let novoSaldo = 0;
  const agora = new Date();
  const requestIdEstorno = `${opId}:estorno`;

  try {
    db.transaction((tx) => {
      // Idempotência: estorno já registrado para esta operação?
      const [estornoExistente] = tx.select({ id: moneyTransactions.id }).from(moneyTransactions)
        .where(and(eq(moneyTransactions.campaignId, a.personagem.campaignId), eq(moneyTransactions.requestId, requestIdEstorno))).limit(1).all();
      if (estornoExistente) { jaEstornada = true; return; }

      if (!txOriginal) {
        // ---- Estorno de compra sem pagamento: remove o item intacto e
        //      registra persistentemente o estorno NA MESMA transação —
        //      sem tx financeira fictícia e sem saldo artificial. O
        //      UNIQUE(campaign_id, operacao_id) resolve corridas: a
        //      segunda tentativa simultânea falha no insert e faz
        //      rollback completo (item preservado).
        const [estornoTx] = tx.select({ id: operacaoEstornos.id }).from(operacaoEstornos)
          .where(and(
            eq(operacaoEstornos.campaignId, a.personagem.campaignId),
            eq(operacaoEstornos.characterId, a.personagem.id),
            eq(operacaoEstornos.operacaoId, opId),
          ))
          .limit(1).all();
        if (estornoTx) { jaEstornada = true; return; }
        const [itemTx] = tx.select().from(inventoryEntries)
          .where(and(eq(inventoryEntries.id, itemSemPag!.id), eq(inventoryEntries.characterId, a.personagem.id)))
          .limit(1).all();
        if (!itemTx) { itemSumiu = true; return; }
        if (ehCaixaoVinculadoNaTx(tx, a.personagem.id, itemTx)) {
          caixaoVampirico = true;
          return;
        }
        const d = (itemTx.data ?? {}) as { aquisicao?: { qtdOriginal?: number } };
        const qtdOriginal = d.aquisicao?.qtdOriginal ?? itemTx.quantity;
        if (itemTx.quantity !== qtdOriginal) { itemMovimentado = true; return; }
        const del = tx.delete(inventoryEntries).where(eq(inventoryEntries.id, itemTx.id)).run();
        if (del.changes !== 1) { itemSumiu = true; return; }
        tx.insert(operacaoEstornos).values({
          id: crypto.randomUUID(), campaignId: a.personagem.campaignId,
          characterId: a.personagem.id, operacaoId: opId,
          tipo: "compra_sem_pagamento", createdBy: req.usuario!.id, createdAt: agora,
        }).run();
        return;
      }

      const meta = (txOriginal.operacao ?? null) as OperacaoMeta | null;
      const amountCents = txOriginal.amountCents ?? 0;
      const contaId = meta?.contaId ?? txOriginal.accountId;
      if (!contaId) throw new Error("sem_conta");

      // Re-lê a conta dentro da transação e valida o piso — o estorno
      // de uma venda pode exigir saldo que já foi gasto.
      const [contaTx] = tx.select().from(financialAccounts)
        .where(and(eq(financialAccounts.id, contaId), eq(financialAccounts.characterId, a.personagem.id)))
        .limit(1).all();
      if (!contaTx) throw new Error("conta_sumiu");
      const saldoNovoTx = contaTx.balanceCents - amountCents; // inverte o sinal do original
      const piso = cfg.permitirSaldoNegativo ? -Infinity : -(contaTx.type === "cartao_credito" ? (contaTx.creditLimitCents ?? 0) : 0);
      if (saldoNovoTx < piso) { saldoInsuficiente = true; return; }

      if (tipoOriginal === "compra") {
        // ---- Estorno de compra: remove as unidades adquiridas ----
        const itemId = meta?.itemId ?? txOriginal.inventoryItemId;
        let itemTx: typeof inventoryEntries.$inferSelect | undefined;
        if (itemId) {
          [itemTx] = tx.select().from(inventoryEntries)
            .where(and(eq(inventoryEntries.id, itemId), eq(inventoryEntries.characterId, a.personagem.id)))
            .limit(1).all();
        }
        if (!itemTx) {
          [itemTx] = tx.select().from(inventoryEntries)
            .where(and(
              eq(inventoryEntries.characterId, a.personagem.id),
              sql`json_extract(${inventoryEntries.data}, '$.operacaoId') = ${opId}`,
            )).limit(1).all();
        }
        if (!itemTx) { itemSumiu = true; return; }
        if (ehCaixaoVinculadoNaTx(tx, a.personagem.id, itemTx)) {
          caixaoVampirico = true;
          return;
        }
        const d = (itemTx.data ?? {}) as { aquisicao?: { qtdOriginal?: number } };
        const qtd = meta?.quantidade ?? d.aquisicao?.qtdOriginal;
        if (qtd === undefined) { semMetadados = true; return; }
        if (itemTx.quantity < qtd) { itemMovimentado = true; return; }
        if (itemTx.quantity === qtd) {
          tx.delete(inventoryEntries).where(eq(inventoryEntries.id, itemTx.id)).run();
        } else {
          tx.update(inventoryEntries).set({ quantity: itemTx.quantity - qtd, updatedAt: agora }).where(eq(inventoryEntries.id, itemTx.id)).run();
        }
      } else {
        // ---- Estorno de venda: devolve as unidades vendidas ----
        const qtd = meta?.quantidade;
        if (qtd === undefined || !meta?.item) { semMetadados = true; return; }
        const itemId = meta.itemId ?? txOriginal.inventoryItemId;
        let devolvido = false;
        if (itemId) {
          const upd = tx.update(inventoryEntries)
            .set({ quantity: sql`${inventoryEntries.quantity} + ${qtd}`, updatedAt: agora })
            .where(and(eq(inventoryEntries.id, itemId), eq(inventoryEntries.characterId, a.personagem.id)))
            .run();
          devolvido = upd.changes === 1;
        }
        if (!devolvido) {
          // pilha original não existe mais — recria a partir do snapshot
          const snap = meta.item;
          tx.insert(inventoryEntries).values({
            id: crypto.randomUUID(), characterId: a.personagem.id,
            name: snap.name, quantity: qtd,
            description: snap.description ?? null, category: snap.category ?? null,
            location: snap.location ?? null, condition: snap.condition ?? null,
            weight: snap.weight ?? null,
            data: { ...(snap.data ?? {}), estornoDe: opId },
            createdAt: agora, updatedAt: agora,
          }).run();
        }
      }

      // Movimentação de estorno: sinal oposto ao original, mesma conta.
      tx.insert(moneyTransactions).values({
        id: crypto.randomUUID(), characterId: a.personagem.id, campaignId: a.personagem.campaignId,
        kind: "estorno",
        amount: deCentavos(-amountCents, casas), currency: contaTx.currency, account: contaTx.type,
        accountId: contaTx.id, amountCents: -amountCents,
        balanceBeforeCents: contaTx.balanceCents, balanceAfterCents: saldoNovoTx,
        counterparty: "Estorno",
        description: `Estorno ${tipoOriginal}: ${meta?.itemNome ?? txOriginal.description ?? ""}`.trim(),
        requestId: requestIdEstorno, inventoryItemId: meta?.itemId ?? txOriginal.inventoryItemId ?? null,
        operacao: { estornoDe: opId, tipo: "estorno", operacaoOriginal: meta },
        createdBy: req.usuario!.id, createdAt: agora,
      }).run();
      tx.update(financialAccounts).set({ balanceCents: saldoNovoTx, updatedAt: agora }).where(eq(financialAccounts.id, contaTx.id)).run();
      novoSaldo = saldoNovoTx;
    });
  } catch (e) {
    const msg = String(e);
    if (msg.includes("UNIQUE")) { jaEstornada = true; }
    else if (msg.includes("conta_sumiu")) { res.status(404).json({ erro: "Conta não encontrada" }); return; }
    else if (msg.includes("sem_conta")) { res.status(400).json({ erro: "Operação sem conta vinculada" }); return; }
    else throw e;
  }
  if (caixaoVampirico) {
    res.status(409).json({
      erro: "Caixão pessoal vinculado não pode ser removido por estorno; use a ação do Mestre para destruí-lo",
    });
    return;
  }
  if (jaEstornada) { res.status(409).json({ erro: "Operação já estornada" }); return; }
  if (saldoInsuficiente) { res.status(400).json({ erro: "Saldo insuficiente para estornar (valor já utilizado)" }); return; }
  if (itemMovimentado) { res.status(409).json({ erro: "Item já foi movimentado/vendido — estorno indisponível, ajuste manual necessário" }); return; }
  if (semMetadados) { res.status(409).json({ erro: "Operação antiga sem metadados de estorno — ajuste manual necessário" }); return; }
  if (itemSumiu) { res.status(409).json({ erro: "Item não está mais no inventário — estorno indisponível" }); return; }

  await audit(req, "financeiro.operacao.estornada", {
    characterId: a.personagem.id, opId, tipo: tipoOriginal ?? "compra_sem_pagamento",
    semMovimentacao: !txOriginal || undefined,
  });
  emitir(a.personagem);
  res.json({ ok: true, saldo: txOriginal ? deCentavos(novoSaldo, casas) : null, semMovimentacao: !txOriginal || undefined });
});

// ---------- NEC-F1 (#286, contrato TG 7390227384): necessidades ----------
// GET  /api/characters/:id/necessidades — medidores projetados
//      (decaimento pendente aplicado em leitura, nunca escrito).
// POST /api/characters/:id/necessidades/satisfazer — {tipo, itemId?,
//      placeId?, requestId}; titular/mestre (N7 futuro); idempotente.

const satisfazerSchema = z.object({
  tipo: z.enum(["comer", "beber", "sanitario"]),
  itemId: z.string().trim().min(1).max(80).optional(),
  placeId: z.string().trim().min(1).max(80).optional(),
  requestId: z.string().trim().min(1).max(120),
}).strict();

patrimonioRouter.get("/necessidades", async (req, res) => {
  const a = await acessoOuErro(req, res); if (!a) return;
  const proj = necessidadesProjetadasNaTx(db, a.personagem.campaignId, a.personagem);
  res.json(proj);
});

patrimonioRouter.post("/necessidades/satisfazer", async (req, res) => {
  const a = await acessoOuErro(req, res); if (!a) return;
  // Titular do personagem ou mestre (rotina-autônoma N7 entra aqui
  // quando existir — mesma validação, sem chamada extra).
  if (!a.ehDono && !a.ehMestre) { res.status(403).json({ erro: "Sem permissão para satisfazer necessidades deste personagem" }); return; }
  const body = satisfazerSchema.safeParse(req.body);
  if (!body.success) { res.status(400).json({ erro: "Dados inválidos" }); return; }
  try {
    const r = await db.transaction((tx) => satisfazerNecessidadeNaTx(tx, a.personagem.campaignId, a.personagem, {
      tipo: body.data.tipo, itemId: body.data.itemId, placeId: body.data.placeId,
      requestId: body.data.requestId, actorId: req.usuario!.id,
    }));
    emitir(a.personagem);
    res.json({ ok: true, replay: r.replay, medidores: r.medidores, consumido: r.consumido });
  } catch (e) {
    if (e instanceof NecessidadeErro) { res.status(e.status).json({ erro: e.codigo }); return; }
    throw e;
  }
});
