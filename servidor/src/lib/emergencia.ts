// C-V2 (#411, contrato TG 7361594371): chamados de emergência —
// empresa-operadora (companies.data.app_emergencia), despacho de NPC
// empregado determinístico (mesmo padrão motoristaNpcDisponivelNaTx),
// resolução por ticks do relógio e rateio de custo fail-soft.
// Tudo NaTx; dinheiro via pernaFolha; eventos civis sanitizados.
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  campaigns, characters, companies, employments, emergencyCalls, memberships,
  equipmentEntries, financialAccounts, inventoryEntries, itemTemplates, worldPlaces,
} from "../db/schema.js";
import { contaCorrentePersonagemNaTx, pernaFolha, type Tx } from "./folha.js";
import { chaveItemDe } from "./internet.js";
import { despacharIncendioNaTx } from "./resgate-despacho.js";
import { morteVigente } from "./morte.js";

export const TIPOS_EMERGENCIA = ["medica", "incendio", "seguranca", "desastre"] as const;
export const STATUS_EMERGENCIA_ATIVOS = ["aberto", "despachado", "em_campo"] as const;

const TICKS_RESOLUCAO_PADRAO = 3;

type CallRow = typeof emergencyCalls.$inferSelect;
type CompanyRow = typeof companies.$inferSelect;
type ContaRow = typeof financialAccounts.$inferSelect;

const CHAVES_CELULAR = new Set([
  // Chaves históricas/legadas ainda utilizadas por campanhas existentes.
  "celular_descartavel", "celular_reforcado",
  // Catálogo atual: Suplementos I, III e XII (telefones físicos).
  "telefone_rugged",
  "smartphone_basico_de_uso_diario",
  "smartphone_intermediario",
  "smartphone_avancado",
  "celular_basico_com_teclado_fisico",
]);

/** Canal telefônico físico canônico do Acervo, compartilhado por
 *  chamadas de emergência e automações de NPC. Notebook não habilita ligação. */
export function celularPresenteNaTx(tx: Tx, campaignId: string, characterId: string): boolean {
  const linhas = [
    ...tx.select({ data: inventoryEntries.data }).from(inventoryEntries)
      .where(eq(inventoryEntries.characterId, characterId)).all(),
    ...tx.select({ data: equipmentEntries.data }).from(equipmentEntries)
      .where(eq(equipmentEntries.characterId, characterId)).all(),
  ];
  const templateIds = [...new Set(linhas
    .map((linha) => chaveItemDe(linha.data).templateId)
    .filter((id): id is string => typeof id === "string" && id.length > 0))];
  const chavesTemplate = new Map<string, string | undefined>();
  if (templateIds.length) {
    const templates = tx.select({ id: itemTemplates.id, data: itemTemplates.data })
      .from(itemTemplates)
      .where(and(
        eq(itemTemplates.campaignId, campaignId),
        inArray(itemTemplates.id, templateIds),
      )).all();
    for (const template of templates) {
      chavesTemplate.set(template.id, chaveItemDe(template.data).regraKey);
    }
  }
  return linhas.some((linha) => {
    const chave = chaveItemDe(linha.data);
    return (chave.regraKey !== undefined && CHAVES_CELULAR.has(chave.regraKey))
      || (chave.templateId !== undefined && CHAVES_CELULAR.has(chavesTemplate.get(chave.templateId) ?? ""));
  });
}

export function campanhaDataNaTx(tx: Tx, campaignId: string): Record<string, unknown> {
  const c = tx.select({ data: campaigns.settings }).from(campaigns)
    .where(eq(campaigns.id, campaignId)).get();
  return (c?.data ?? {}) as Record<string, unknown>;
}

/** Empresa-operadora de emergência: companies.data.app_emergencia —
 *  `true` atende todos os tipos; array/objeto {tipos:[...]} restringe.
 *  Exatamente uma por tipo — ausente → 'ausente', >1 → 'ambigua'
 *  (mesma régua plataformaNaTx das corridas). */
export function operadoraEmergenciaNaTx(
  tx: Tx, campaignId: string, tipo: string,
): { company: CompanyRow; conta: ContaRow } | "ausente" | "ambigua" | "sem_conta" {
  const rows = tx.select().from(companies).where(and(
    eq(companies.campaignId, campaignId), eq(companies.status, "ativo"),
  )).all().filter((c) => {
    const d = (c.data ?? {}) as Record<string, unknown>;
    const flag = d.app_emergencia;
    if (flag === true) return true;
    if (Array.isArray(flag)) return flag.includes(tipo);
    if (flag && typeof flag === "object") {
      const tipos = (flag as Record<string, unknown>).tipos;
      return Array.isArray(tipos) ? tipos.includes(tipo) : false;
    }
    return false;
  });
  if (!rows.length) return "ausente";
  if (rows.length > 1) return "ambigua";
  const company = rows[0];
  const conta = tx.select().from(financialAccounts).where(and(
    eq(financialAccounts.campaignId, campaignId),
    eq(financialAccounts.companyId, company.id),
  )).all();
  if (!conta.length) return "sem_conta";
  if (conta.length > 1) return "ambigua";
  return { company, conta: conta[0] };
}

/** Custo snapshot do chamado: company.data.custo_emergencia primeiro,
 *  fallback campaign.settings.custo_emergencia — formato
 *  {por_tipo:{medica:N,...}, padrao:N}. Ausente → null (chamado sem
 *  custo configurado nunca inventa valor — regra I1/B+C). */
export function custoEmergenciaCentsNaTx(
  tx: Tx, campaignId: string, company: CompanyRow | null, tipo: string,
): number | null {
  const camp = campanhaDataNaTx(tx, campaignId);
  const emp = company ? ((company.data ?? {}) as Record<string, unknown>).custo_emergencia as Record<string, unknown> | undefined : undefined;
  const campCusto = camp.custo_emergencia as Record<string, unknown> | undefined;
  const src = (emp && typeof emp === "object") ? emp : (campCusto ?? {});
  const porTipo = src.por_tipo as Record<string, unknown> | undefined;
  const v = porTipo?.[tipo] ?? src.padrao;
  return typeof v === "number" && v > 0 ? Math.round(v) : null;
}

/** NPC de emergência disponível: emprego ativo na operadora, ficha
 *  aprovada/reaberta, NPC, membership ativa, sem morte vigente e sem
 *  outra chamada ativa. Ordenação determinística por employment.createdAt
 *  e character.id (mesmo padrão do pool de corridas — sem LLM). */
export function npcEmergenciaDisponivelNaTx(
  tx: Tx, campaignId: string, operadoraCompanyId: string, excetoCallId?: string,
): typeof characters.$inferSelect | null {
  const rows = tx.select({ character: characters, employmentId: employments.id, empCreated: employments.createdAt })
    .from(employments)
    .innerJoin(characters, eq(characters.id, employments.characterId))
    .innerJoin(memberships, and(
      eq(memberships.id, characters.membershipId),
      eq(memberships.campaignId, campaignId),
    ))
    .where(and(
      eq(employments.campaignId, campaignId),
      eq(employments.companyId, operadoraCompanyId),
      eq(employments.status, "ativo"),
      eq(characters.campaignId, campaignId),
      inArray(characters.status, ["aprovada", "reaberta"]),
      eq(characters.isNpc, true),
      eq(memberships.status, "ativo"),
    )).all()
    .sort((x, y) => (x.empCreated?.getTime() ?? 0) - (y.empCreated?.getTime() ?? 0) || x.character.id.localeCompare(y.character.id));
  for (const r of rows) {
    // Um vínculo de emprego ativo não basta: mortes e fichas não jogáveis
    // são estados canônicos da personagem e não podem receber um novo chamado.
    const dadosPersonagem = r.character.data;
    const dadosSeguros: Record<string, unknown> =
      dadosPersonagem && typeof dadosPersonagem === "object" && !Array.isArray(dadosPersonagem)
        ? dadosPersonagem as Record<string, unknown>
        : {};
    if (morteVigente(dadosSeguros)) continue;
    const ocupado = tx.select({ id: emergencyCalls.id }).from(emergencyCalls)
      .where(and(
        eq(emergencyCalls.campaignId, campaignId),
        eq(emergencyCalls.despachadoParaId, r.character.id),
        inArray(emergencyCalls.status, [...STATUS_EMERGENCIA_ATIVOS]),
        ...(excetoCallId ? [sql`${emergencyCalls.id} != ${excetoCallId}`] : []),
      )).limit(1).all()[0];
    if (!ocupado) return r.character;
  }
  return null;
}

/** Despacha a chamada se houver NPC livre — atualiza status e
 *  despachado_para; devolve true quando houve transição (caller emite
 *  o evento civil correspondente). Sem operadora/NPC → false (a
 *  chamada permanece 'aberto' e o próximo tick tenta de novo). */
export function despacharEmergenciaNaTx(
  tx: Tx, call: CallRow, mundoMs: number,
): boolean {
  if (call.status !== "aberto") return false;
  if (call.tipo === "incendio") return despacharIncendioNaTx(tx, call, mundoMs);
  const op = operadoraEmergenciaNaTx(tx, call.campaignId, call.tipo);
  if (op === "ausente" || op === "ambigua" || op === "sem_conta") return false;
  const npc = npcEmergenciaDisponivelNaTx(tx, call.campaignId, op.company.id, call.id);
  if (!npc) return false;
  tx.update(emergencyCalls).set({
    status: "despachado",
    despachadoParaId: npc.id,
    despachadoParaTipo: "npc",
    data: {
      ...((call.data ?? {}) as Record<string, unknown>),
      despachado_mundo_ms: mundoMs,
      ticks: 0,
      operadora_company_id: op.company.id,
    },
    updatedAt: new Date(),
  }).where(and(eq(emergencyCalls.id, call.id), eq(emergencyCalls.status, "aberto"))).run();
  return true;
}

/** Rateio do custo na resolução — fail-soft idêntico a
 *  cobranca_pendente das corridas: pré-valida pagador+saldo+conta
 *  operadora ANTES de qualquer perna; insuficiência marca
 *  cobranca_pendente e a chamada resolve mesmo assim (socorro nunca
 *  fica refém de pobreza). Pagador: erário do território do place;
 *  sem erário e cobrar_cidadao → conta do chamador; senão a operadora
 *  absorve (custo_rateado_para='operadora', sem pernas). */
export function ratearCustoEmergenciaNaTx(tx: Tx, call: CallRow, actorId: string | null) {
  const d = (call.data ?? {}) as Record<string, unknown>;
  if (call.custoCents == null || call.custoCents <= 0) return;
  if (d.custo_rateado_para || d.cobranca_pendente === true) return;
  const op = operadoraEmergenciaNaTx(tx, call.campaignId, call.tipo);
  if (op === "ausente" || op === "ambigua" || op === "sem_conta") return;
  const place = tx.select({ territoryId: worldPlaces.territoryId })
    .from(worldPlaces).where(eq(worldPlaces.id, call.placeId)).get();
  // Erário do território do chamado (financial_accounts tesouraria
  // territory-titular — mesmo critério de erarioNaTx/utilidades).
  let pagadora: ContaRow | null = null;
  let pagadorRotulo = "";
  if (place?.territoryId) {
    const erarios = tx.select().from(financialAccounts).where(and(
      eq(financialAccounts.campaignId, call.campaignId),
      eq(financialAccounts.type, "tesouraria"),
      eq(financialAccounts.territoryId, place.territoryId),
    )).all();
    if (erarios.length === 1) { pagadora = erarios[0]; pagadorRotulo = "erario"; }
  }
  if (!pagadora && call.cobrarCidadao && call.characterId) {
    const conta = contaCorrentePersonagemNaTx(tx, call.campaignId, call.characterId);
    if (typeof conta !== "string") { pagadora = conta; pagadorRotulo = "chamador"; }
  }
  if (!pagadora) {
    // Sem pagador elegível: operadora absorve — custo registrado sem
    // pernas (dinheiro nunca inventado).
    tx.update(emergencyCalls).set({
      data: { ...d, custo_rateado_para: "operadora" }, updatedAt: new Date(),
    }).where(eq(emergencyCalls.id, call.id)).run();
    return;
  }
  if (pagadora.balanceCents < call.custoCents) {
    tx.update(emergencyCalls).set({
      data: { ...d, cobranca_pendente: true }, updatedAt: new Date(),
    }).where(eq(emergencyCalls.id, call.id)).run();
    return;
  }
  const base = `emergencia:${call.id}`;
  pernaFolha(tx, pagadora.id, call.campaignId, {
    kind: "emergencia", amountCents: -call.custoCents,
    requestId: `${base}:debito`, counterparty: op.company.id, createdBy: actorId,
  });
  pernaFolha(tx, op.conta.id, call.campaignId, {
    kind: "emergencia", amountCents: call.custoCents,
    requestId: `${base}:credito`, counterparty: pagadora.id, createdBy: actorId,
  });
  tx.update(emergencyCalls).set({
    data: { ...d, custo_rateado_para: pagadorRotulo }, updatedAt: new Date(),
  }).where(eq(emergencyCalls.id, call.id)).run();
}

/** Materialização temporal no hook do relógio (mesma tx — padrão
 *  materializarCorridasNaTx):
 *  - 'aberto' → tenta despacho (operadora+NPC livre);
 *  - 'despachado'/'em_campo' → ticks++; ao atingir N
 *    (settings.regras.emergencia_tempo_resolucao, default 3) →
 *    'resolvido' + rateio de custo fail-soft.
 *  Idempotente por predicado de status + contador em data.ticks. */
export function materializarEmergenciasNaTx(
  tx: Tx, campaignId: string, mundoMs: number,
  emitir?: (evento: { acao: string; call: CallRow }) => void,
) {
  const camp = campanhaDataNaTx(tx, campaignId);
  const regras = (camp.regras ?? {}) as Record<string, unknown>;
  const ticksResolucao = typeof regras.emergencia_tempo_resolucao === "number" && regras.emergencia_tempo_resolucao > 0
    ? Math.floor(regras.emergencia_tempo_resolucao) : TICKS_RESOLUCAO_PADRAO;
  // Ordem determinística por abertura: chamadas mais antigas resolvem
  // primeiro — um NPC liberado nesta mesma passada já pode ser
  // redistribuído a uma chamada 'aberto' posterior do lote.
  const ativas = tx.select().from(emergencyCalls)
    .where(and(eq(emergencyCalls.campaignId, campaignId), inArray(emergencyCalls.status, [...STATUS_EMERGENCIA_ATIVOS])))
    .orderBy(emergencyCalls.abertoMundoMs, emergencyCalls.id).all();
  for (const call of ativas) {
    if (call.status === "aberto") {
      if (despacharEmergenciaNaTx(tx, call, mundoMs)) {
        const [upd] = tx.select().from(emergencyCalls).where(eq(emergencyCalls.id, call.id)).all();
        emitir?.({ acao: "emergencia.despachado", call: upd });
      }
      continue;
    }
    const d = (call.data ?? {}) as Record<string, unknown>;
    if (call.tipo === "incendio" && typeof d.fire_dispatch_id === "string") continue;
    const ticks = (typeof d.ticks === "number" ? d.ticks : 0) + 1;
    if (ticks >= ticksResolucao) {
      const upd = tx.update(emergencyCalls).set({
        status: "resolvido", fimMundoMs: mundoMs,
        data: { ...d, ticks }, updatedAt: new Date(),
      }).where(and(eq(emergencyCalls.id, call.id), inArray(emergencyCalls.status, ["despachado", "em_campo"]))).returning().all();
      for (const u of upd) {
        ratearCustoEmergenciaNaTx(tx, u, null);
        const [final] = tx.select().from(emergencyCalls).where(eq(emergencyCalls.id, u.id)).all();
        emitir?.({ acao: "emergencia.resolvido", call: final });
      }
    } else {
      tx.update(emergencyCalls).set({
        status: "em_campo",
        data: { ...d, ticks }, updatedAt: new Date(),
      }).where(and(eq(emergencyCalls.id, call.id), eq(emergencyCalls.status, call.status))).run();
    }
  }
}
