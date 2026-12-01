// F6 fiscal público (1.1.3, #411 — GO Dono 7323345937, contrato v2
// 7299915484 + adjudicações TG 7300048800/7323963279 + correção CHECK
// 7322603366). Erário por território sobre o ledger existente — ZERO
// ledger paralelo: toda movimentação é par de pernas em
// money_transactions na mesma tx do CAS de domínio.
//
// Titularidade (0071): financial_accounts tem CHECK de exatamente-um
// entre character_id|shop_id|company_id|territory_id (preflight
// read-only em migrate.ts antes do rebuild). money_transactions.
// territory_id é CONTEXTO DERIVADO da conta (account_id), não 4º
// titular — invariante NaTx simétrico: mt.territory_id ==
// fa.territory_id, ambos NULL ou iguais; só rotas fiscais escrevem.
//
// Eventos: gestão fiscal.* → civil_registry_events PÚBLICA; toda
// mutação → audit_logs fiscal.*; fiscal.cobranca_* NUNCA emite evento
// civil (só audit) — adjudicação TG 7323963279 §3.
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { createHash } from "node:crypto";
import { and, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  auditLogs, characters, companies, financialAccounts,
  fiscalCobrancas, fiscalCompetencias, fiscalOrcamentos, fiscalTributos,
  memberships, moneyTransactions, orgMembers, publicOrgans, territories,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";
import { registrarEventoCivil } from "../lib/civil-organs.js";
import { mandatoVigenteSql, mundoAgoraNaTx } from "../lib/relogio-mundo.js";

const db = getDb();
export const fiscalRouter = Router({ mergeParams: true });
fiscalRouter.use(requireAuth);
// Gate base: mestre ou jogador autenticado — a competência fina
// (cargo de órgão do território + mandato vigente) é checada por rota.
fiscalRouter.use(requirePapel("mestre", "jogador"));

const campanhaId = (req: Request) => req.params.campaignId as string;
const erro = (res: Response, status: number, corpo: unknown) => res.status(status).json(corpo);

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type ContaRow = typeof financialAccounts.$inferSelect;
type CobRow = typeof fiscalCobrancas.$inferSelect;
type TerrRow = typeof territories.$inferSelect;

function auditNaTx(tx: Tx, actorId: string | undefined, cid: string, action: string, detail: unknown) {
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: actorId ?? null, campaignId: cid,
    guildId: null, action, detail: detail ?? null, createdAt: new Date(),
  }).run();
}

async function papelDe(req: Request, cid: string): Promise<string | null> {
  const uid = req.usuario?.id;
  if (!uid) return null;
  const [m] = await db.select({ role: memberships.role }).from(memberships)
    .where(and(eq(memberships.campaignId, cid), eq(memberships.userId, uid), eq(memberships.status, "ativo")))
    .limit(1).all();
  return m?.role ?? null;
}

async function territorioDaCampanha(tid: string, cid: string): Promise<TerrRow | null> {
  const [t] = await db.select().from(territories)
    .where(and(eq(territories.id, tid), eq(territories.campaignId, cid))).limit(1).all();
  return t ?? null;
}

/** Conta de erário do território — criada idempotente sob demanda no
 *  primeiro uso fiscal (adjudicação TG 7323963279 §5). Saldo inicial
 *  semeado via perna saldo_inicial de valor 0 (invariante F23:
 *  SUM(amount_cents)==balance_cents se mantém). */
function erarioNaTx(tx: Tx, cid: string, terr: TerrRow): ContaRow {
  const [existente] = tx.select().from(financialAccounts)
    .where(and(eq(financialAccounts.campaignId, cid), eq(financialAccounts.territoryId, terr.id)))
    .limit(1).all();
  if (existente) return existente;
  const id = crypto.randomUUID();
  const agora = new Date();
  tx.insert(financialAccounts).values({
    id, characterId: null, shopId: null, companyId: null, territoryId: terr.id,
    campaignId: cid, type: "tesouraria", name: `Erário — ${terr.nome}`,
    currency: "BRL", balanceCents: 0, data: {}, createdAt: agora, updatedAt: agora,
  }).run();
  tx.insert(moneyTransactions).values({
    id: crypto.randomUUID(), characterId: null, shopId: null, companyId: null,
    territoryId: terr.id, campaignId: cid, kind: "saldo_inicial",
    amount: 0, currency: "BRL", account: "tesouraria", accountId: id,
    amountCents: 0, balanceBeforeCents: 0, balanceAfterCents: 0,
    description: "Abertura do erário", requestId: `erario:${terr.id}:saldo_inicial`,
    createdAt: agora,
  }).run();
  return tx.select().from(financialAccounts).where(eq(financialAccounts.id, id)).get()!;
}

/** Competência fiscal do território (F6-T4). null = sem config → só
 *  mestre opera/lê. */
function competenciaNaTx(tx: Tx, cid: string, territoryId: string) {
  return tx.select().from(fiscalCompetencias)
    .where(and(eq(fiscalCompetencias.campaignId, cid), eq(fiscalCompetencias.territoryId, territoryId)))
    .get();
}

/** Gate de competência (adjudicação TG 7323963279 §4 + F26): usuário
 *  é membro de órgão do território com cargo ∈ lista E mandato de
 *  mundo vigente (mandatoVigenteSql NaTx — vencido → nega). */
function competenteNaTx(tx: Tx, cid: string, userId: string, territoryId: string, cargos: string[]): boolean {
  if (!cargos.length) return false;
  const orgaos = tx.select({ id: publicOrgans.id }).from(publicOrgans)
    .where(and(eq(publicOrgans.campaignId, cid), eq(publicOrgans.territoryId, territoryId), eq(publicOrgans.status, "ativo")))
    .all().map((o) => o.id);
  if (!orgaos.length) return false;
  const mundo = mundoAgoraNaTx(tx, cid);
  const [m] = tx.select({ id: orgMembers.id }).from(orgMembers)
    .innerJoin(memberships, eq(orgMembers.membershipId, memberships.id))
    .where(and(
      eq(orgMembers.campaignId, cid),
      inArray(orgMembers.organId, orgaos),
      eq(orgMembers.status, "ativo"),
      or(isNull(orgMembers.fim), gt(orgMembers.fim, new Date())),
      inArray(orgMembers.cargo, cargos),
      eq(memberships.userId, userId),
      eq(memberships.status, "ativo"),
      mandatoVigenteSql(mundo),
    )).limit(1).all();
  return !!m;
}

function cargosDoModo(
  comp: { cargosArrecadacao: unknown; cargosGasto: unknown },
  modo: "leitura" | "arrecadacao" | "gasto",
): string[] {
  if (modo === "leitura") {
    return [...new Set([...(comp.cargosArrecadacao as string[]), ...(comp.cargosGasto as string[])])];
  }
  return (modo === "arrecadacao" ? comp.cargosArrecadacao : comp.cargosGasto) as string[];
}

/** Competência revalidada DENTRO da tx de mutação (P2-1 — Dono
 *  7326546526 / INTER 7326480053): cargo, membership e
 *  mandatoVigenteSql lidos NaTx — um mandato que vence entre o check
 *  externo e o commit nega a mutação financeira. */
function competenciaAutorizadaNaTx(
  tx: Tx, cid: string, uid: string, papel: string | null, territoryId: string,
  modo: "arrecadacao" | "gasto",
): boolean {
  if (papel === "mestre") return true;
  const comp = competenciaNaTx(tx, cid, territoryId);
  if (!comp) return false;
  return competenteNaTx(tx, cid, uid, territoryId, cargosDoModo(comp, modo));
}

/** Resolve autorização de uma rota fiscal: mestre passa sempre;
 *  demais precisam de cargo na lista (NaTx quando dentro de tx). */
async function autorizadoFiscal(
  req: Request, res: Response, cid: string, territoryId: string,
  modo: "leitura" | "arrecadacao" | "gasto",
): Promise<boolean> {
  const papel = await papelDe(req, cid);
  if (papel === "mestre") return true;
  const uid = req.usuario!.id;
  return db.transaction((tx) => {
    const comp = competenciaNaTx(tx, cid, territoryId);
    if (!comp) return false;
    return competenteNaTx(tx, cid, uid, territoryId, cargosDoModo(comp, modo));
  });
}

// ---------------- schemas ----------------

const orcamentoSchema = z.object({
  territoryId: z.string().min(1),
  nomeDotacao: z.string().min(1).max(160).optional(),
  nome: z.string().min(1).max(160).optional(),
  periodoInicioMs: z.number().int(),
  periodoFimMs: z.number().int(),
  valorDotadoCents: z.number().int().positive(),
});
const tributoSchema = z.object({
  nome: z.string().min(1).max(160),
  descricao: z.string().max(2000).optional(),
  baseTipo: z.enum(["personagem", "empresa", "ambos"]).optional(),
  formaCalculo: z.enum(["valor", "percentual", "valor_fixo_cents", "percentual_bp"]),
  valorCents: z.number().int().nullable().optional(),
  aliquotaBp: z.number().int().nullable().optional(),
  periodicidade: z.enum(["unico", "anual"]).optional(),
  periodoAno: z.number().int().nullable().optional(),
  status: z.enum(["ativo", "inativo"]).optional(),
});
const cobrancaSchema = z.object({
  tributoId: z.string().min(1),
  contribuinteKind: z.enum(["personagem", "empresa"]),
  contribuinteId: z.string().min(1),
  periodoAno: z.number().int().nullable().optional(),
  requestId: z.string().min(1).max(120),
  contaPagadoraId: z.string().min(1).optional(),
  // P2-2 (Dono 7326546526 / INTER 7326480053): prazo opcional em tempo
  // de mundo; omitido → NULL (nunca vence); 'vencido' deriva só daqui.
  venceMundoMs: z.number().int().positive().nullable().optional(),
});
const despesaSchema = z.object({
  territoryId: z.string().min(1),
  valorCents: z.number().int().positive(),
  motivo: z.string().min(10).max(500),
  contaDestinoId: z.string().min(1),
  requestId: z.string().min(1).max(120),
  orcamentoId: z.string().min(1).optional(),
});
const competenciaSchema = z.object({
  cargosArrecadacao: z.array(z.string().min(1)).max(40),
  cargosGasto: z.array(z.string().min(1)).max(40),
});

const normForma = (f: string) => (f === "valor_fixo_cents" ? "valor" : f === "percentual_bp" ? "percentual" : f);
const hashPayload = (o: unknown) => createHash("sha256").update(JSON.stringify(o)).digest("hex");

/** Contribuinte → contas financeiras do titular (personagem|empresa). */
function contasDoContribuinte(tx: Tx, cid: string, kind: string, id: string): ContaRow[] {
  return kind === "personagem"
    ? tx.select().from(financialAccounts).where(and(eq(financialAccounts.campaignId, cid), eq(financialAccounts.characterId, id))).all()
    : tx.select().from(financialAccounts).where(and(eq(financialAccounts.campaignId, cid), eq(financialAccounts.companyId, id))).all();
}

/** Perna de ledger fiscal — espelha SEMPRE o titular da conta
 *  (invariante NaTx mt↔fa por construção: territory_id copiado da
 *  conta, nunca do caller). amountCents com sinal; requestId único. */
function pernaFiscal(
  tx: Tx, contaId: string, cid: string,
  p: { kind: string; amountCents: number; requestId: string; description?: string | null;
       counterparty?: string | null; operacao?: unknown; estornoDe?: string | null; createdBy?: string | null },
) {
  const agora = new Date();
  // Re-leitura NaTx do saldo: o caller pode ter fetchado a conta antes
  // de outra perna na mesma tx (ex.: despesa erário→mesmo erário) — o
  // saldo é sempre lido fresco; UPDATE fail-loud se a linha não casar.
  const conta = tx.select().from(financialAccounts).where(eq(financialAccounts.id, contaId)).get();
  if (!conta) throw new Error("conta_sumiu");
  const antes = conta.balanceCents;
  const depois = antes + p.amountCents;
  const upd = tx.update(financialAccounts).set({ balanceCents: depois, updatedAt: agora })
    .where(eq(financialAccounts.id, conta.id)).run();
  if (upd.changes !== 1) throw new Error("saldo_update_falhou");
  tx.insert(moneyTransactions).values({
    id: crypto.randomUUID(),
    characterId: conta.characterId, shopId: conta.shopId, companyId: conta.companyId,
    territoryId: conta.territoryId,
    campaignId: cid, kind: p.kind,
    amount: p.amountCents / 100, currency: conta.currency, account: conta.type,
    accountId: conta.id, amountCents: p.amountCents,
    balanceBeforeCents: antes, balanceAfterCents: depois,
    counterparty: p.counterparty ?? null, description: p.description ?? null,
    operacao: (p.operacao ?? null) as never,
    requestId: p.requestId, estornoDe: p.estornoDe ?? null,
    createdBy: p.createdBy ?? null, createdAt: agora,
  }).run();
  return { antes, depois };
}

// ---------------- orçamentos ----------------

fiscalRouter.post("/orcamentos", requirePapel("mestre"), async (req, res) => {
  const b = orcamentoSchema.safeParse(req.body);
  if (!b.success) return erro(res, 400, { erro: "Dados inválidos" });
  const cid = campanhaId(req);
  const nome = b.data.nomeDotacao ?? b.data.nome;
  if (!nome) return erro(res, 400, { erro: "nomeDotacao obrigatório" });
  const terr = await territorioDaCampanha(b.data.territoryId, cid);
  if (!terr) return erro(res, 404, { erro: "territorio_inexistente" });
  const { periodoInicioMs: ini, periodoFimMs: fim, valorDotadoCents: valor } = b.data;
  if (ini >= fim) return erro(res, 400, { erro: "periodo_invalido" });
  // F2: período inteiramente passado (relógio de mundo) → 400
  const mundo = await db.transaction((tx) => mundoAgoraNaTx(tx, cid));
  if (fim <= mundo) return erro(res, 400, { erro: "periodo_invalido" });
  const id = crypto.randomUUID();
  const agora = new Date();
  try {
    db.transaction((tx) => {
      // F6-T5 overlap NaTx: interseção com 'vigente' do mesmo território
      const sobrepoe = tx.select({ id: fiscalOrcamentos.id }).from(fiscalOrcamentos)
        .where(and(
          eq(fiscalOrcamentos.campaignId, cid), eq(fiscalOrcamentos.territoryId, terr.id),
          eq(fiscalOrcamentos.status, "vigente"),
          sql`${fiscalOrcamentos.periodoInicioMundoMs} < ${fim}`,
          sql`${fiscalOrcamentos.periodoFimMundoMs} > ${ini}`,
        )).get();
      if (sobrepoe) throw new Error("orcamento_sobreposto");
      tx.insert(fiscalOrcamentos).values({
        id, campaignId: cid, territoryId: terr.id, nome,
        periodoInicioMundoMs: ini, periodoFimMundoMs: fim,
        valorDotadoCents: valor, status: "vigente", createdAt: agora, updatedAt: agora,
      }).run();
      registrarEventoCivil(tx, {
        campaignId: cid, atorId: req.usuario!.id,
        acao: "fiscal.orcamento_criar", entidade: "fiscal_orcamento", entidadeId: id,
        depois: { territoryId: terr.id, nome, ini, fim, valorDotadoCents: valor },
      });
      auditNaTx(tx, req.usuario!.id, cid, "fiscal.orcamento.criar", { orcamentoId: id, territoryId: terr.id });
    });
  } catch (e) {
    if (String((e as Error).message).includes("orcamento_sobreposto")) {
      return erro(res, 409, { erro: "orcamento_sobreposto" });
    }
    throw e;
  }
  res.status(201).json({ orcamento: { id, territoryId: terr.id, nome } });
});

fiscalRouter.post("/orcamentos/:id/encerrar", requirePapel("mestre"), async (req, res) => {
  const cid = campanhaId(req);
  const [o] = await db.select().from(fiscalOrcamentos)
    .where(and(eq(fiscalOrcamentos.id, req.params.id), eq(fiscalOrcamentos.campaignId, cid))).limit(1).all();
  if (!o) return erro(res, 404, { erro: "orcamento_inexistente" });
  if (o.status !== "vigente") return erro(res, 409, { erro: "transicao_invalida" });
  db.transaction((tx) => {
    tx.update(fiscalOrcamentos).set({ status: "encerrado", updatedAt: new Date() })
      .where(eq(fiscalOrcamentos.id, o.id)).run();
    registrarEventoCivil(tx, {
      campaignId: cid, atorId: req.usuario!.id,
      acao: "fiscal.orcamento_encerrar", entidade: "fiscal_orcamento", entidadeId: o.id,
      antes: { status: "vigente" }, depois: { status: "encerrado" },
    });
    auditNaTx(tx, req.usuario!.id, cid, "fiscal.orcamento.encerrar", { orcamentoId: o.id });
  });
  res.json({ ok: true });
});

// ---------------- competência (mestre-only, F6-T4) ----------------

async function competenciaHandler(req: Request, res: Response) {
  const b = competenciaSchema.safeParse(req.body);
  if (!b.success) return erro(res, 400, { erro: "Dados inválidos" });
  const cid = campanhaId(req);
  const terr = await territorioDaCampanha(req.params.tid, cid);
  if (!terr) return erro(res, 404, { erro: "territorio_inexistente" });
  const agora = new Date();
  db.transaction((tx) => {
    const existente = competenciaNaTx(tx, cid, terr.id);
    if (existente) {
      tx.update(fiscalCompetencias).set({
        cargosArrecadacao: b.data.cargosArrecadacao, cargosGasto: b.data.cargosGasto, updatedAt: agora,
      }).where(eq(fiscalCompetencias.id, existente.id)).run();
    } else {
      tx.insert(fiscalCompetencias).values({
        id: crypto.randomUUID(), campaignId: cid, territoryId: terr.id,
        cargosArrecadacao: b.data.cargosArrecadacao, cargosGasto: b.data.cargosGasto,
        createdAt: agora, updatedAt: agora,
      }).run();
    }
    registrarEventoCivil(tx, {
      campaignId: cid, atorId: req.usuario!.id,
      acao: "fiscal.competencia_alterar", entidade: "fiscal_competencia", entidadeId: terr.id,
      depois: { territoryId: terr.id, cargosArrecadacao: b.data.cargosArrecadacao, cargosGasto: b.data.cargosGasto },
    });
    auditNaTx(tx, req.usuario!.id, cid, "fiscal.competencia.alterar", { territoryId: terr.id });
  });
  res.json({ ok: true });
}
fiscalRouter.put("/territorios/:tid/competencia", requirePapel("mestre"), competenciaHandler);
fiscalRouter.post("/territorios/:tid/competencia", requirePapel("mestre"), competenciaHandler);

// ---------------- tributos ----------------

fiscalRouter.post("/territorios/:tid/tributos", requirePapel("mestre"), async (req, res) => {
  const b = tributoSchema.safeParse(req.body);
  if (!b.success) return erro(res, 400, { erro: "Dados inválidos" });
  const cid = campanhaId(req);
  const terr = await territorioDaCampanha(req.params.tid, cid);
  if (!terr) return erro(res, 404, { erro: "territorio_inexistente" });
  const forma = normForma(b.data.formaCalculo);
  const valor = b.data.valorCents ?? null;
  const aliq = b.data.aliquotaBp ?? null;
  // F6-T8: exatamente um conforme forma + bounds
  if (forma === "valor" && (valor === null || aliq !== null)) return erro(res, 400, { erro: "valor_invalido" });
  if (forma === "percentual" && (aliq === null || valor !== null)) return erro(res, 400, { erro: "valor_invalido" });
  if (forma === "valor" && valor! <= 0) return erro(res, 400, { erro: "valor_invalido" });
  if (forma === "percentual" && (aliq! < 0 || aliq! > 10000)) return erro(res, 400, { erro: "valor_invalido" });
  const periodicidade = b.data.periodicidade ?? "anual";
  // F6-T11: unico ⇒ periodo_ano NULL forçado; anual ⇒ obrigatório
  const periodoAno = periodicidade === "unico" ? null : (b.data.periodoAno ?? null);
  if (periodicidade === "anual" && periodoAno === null) return erro(res, 400, { erro: "periodo_ano_obrigatorio" });
  const id = crypto.randomUUID();
  const agora = new Date();
  db.transaction((tx) => {
    tx.insert(fiscalTributos).values({
      id, campaignId: cid, territoryId: terr.id, nome: b.data.nome,
      descricao: b.data.descricao ?? null, baseTipo: b.data.baseTipo ?? "ambos",
      formaCalculo: forma, aliquotaBp: aliq, valorCents: valor,
      periodicidade, periodoAno, status: b.data.status ?? "ativo",
      data: {}, createdAt: agora, updatedAt: agora,
    }).run();
    registrarEventoCivil(tx, {
      campaignId: cid, atorId: req.usuario!.id,
      acao: "fiscal.tributo_criar", entidade: "fiscal_tributo", entidadeId: id,
      depois: { territoryId: terr.id, nome: b.data.nome, formaCalculo: forma },
    });
    auditNaTx(tx, req.usuario!.id, cid, "fiscal.tributo.criar", { tributoId: id, territoryId: terr.id });
  });
  res.status(201).json({ tributo: { id, territoryId: terr.id, nome: b.data.nome } });
});

fiscalRouter.get("/territorios/:tid/tributos", async (req, res) => {
  const cid = campanhaId(req);
  const terr = await territorioDaCampanha(req.params.tid, cid);
  if (!terr) return erro(res, 404, { erro: "territorio_inexistente" });
  if (!(await autorizadoFiscal(req, res, cid, terr.id, "leitura"))) return erro(res, 403, { erro: "sem_competencia" });
  const rows = await db.select().from(fiscalTributos)
    .where(and(eq(fiscalTributos.campaignId, cid), eq(fiscalTributos.territoryId, terr.id)))
    .orderBy(desc(fiscalTributos.createdAt)).all();
  res.json({ tributos: rows });
});

// ---------------- cobranças ----------------

fiscalRouter.post("/cobrancas", async (req, res) => {
  const b = cobrancaSchema.safeParse(req.body);
  if (!b.success) return erro(res, 400, { erro: "Dados inválidos" });
  const cid = campanhaId(req);
  const uid = req.usuario!.id;
  const papel = await papelDe(req, cid);

  const payloadCanon = {
    tributoId: b.data.tributoId, contribuinteKind: b.data.contribuinteKind,
    contribuinteId: b.data.contribuinteId, periodoAno: b.data.periodoAno ?? null,
    venceMundoMs: b.data.venceMundoMs ?? null,
  };
  const hash = hashPayload(payloadCanon);

  // Contribuinte + tributo + território resolvem ANTES da tx (leitura);
  // toda mutação revalida dentro da tx.
  const [trib] = await db.select().from(fiscalTributos)
    .where(and(eq(fiscalTributos.id, b.data.tributoId), eq(fiscalTributos.campaignId, cid))).limit(1).all();
  if (!trib) return erro(res, 404, { erro: "tributo_inexistente" });
  if (!(await autorizadoFiscal(req, res, cid, trib.territoryId, "arrecadacao"))) {
    return erro(res, 403, { erro: "sem_competencia" });
  }

  // Idempotência N4-like: requestId+payloadHash — replay idêntico
  // devolve a mesma cobrança; divergente → 409.
  const [existente] = await db.select().from(fiscalCobrancas)
    .where(and(eq(fiscalCobrancas.campaignId, cid), eq(fiscalCobrancas.requestId, b.data.requestId))).limit(1).all();
  if (existente) {
    if (existente.payloadHash === hash) return res.status(200).json({ cobranca: cobrancaJson(existente) });
    return erro(res, 409, { erro: "requestId_divergente" });
  }

  const id = crypto.randomUUID();
  const agora = new Date();
  try {
    db.transaction((tx) => {
      // Revalida tributo na tx (status/território podem ter mudado)
      const [t2] = tx.select().from(fiscalTributos).where(eq(fiscalTributos.id, trib.id)).limit(1).all();
      if (!t2 || t2.campaignId !== cid) throw new Error("tributo_inexistente");
      if (t2.status !== "ativo") throw new Error("tributo_inativo");
      // P2-1: competência revalidada NaTx na mesma tx da mutação —
      // mandato/cargo revogados entre o check externo e o commit negam.
      if (!competenciaAutorizadaNaTx(tx, cid, uid, papel, t2.territoryId, "arrecadacao")) {
        throw new Error("sem_competencia");
      }
      // Contribuinte existe na campanha
      if (b.data.contribuinteKind === "personagem") {
        const [c] = tx.select({ id: characters.id }).from(characters)
          .where(and(eq(characters.id, b.data.contribuinteId), eq(characters.campaignId, cid))).limit(1).all();
        if (!c) throw new Error("contribuinte_inexistente");
      } else {
        const [e] = tx.select({ id: companies.id }).from(companies)
          .where(and(eq(companies.id, b.data.contribuinteId), eq(companies.campaignId, cid))).limit(1).all();
        if (!e) throw new Error("contribuinte_inexistente");
      }
      const contas = contasDoContribuinte(tx, cid, b.data.contribuinteKind, b.data.contribuinteId);
      if (!contas.length) throw new Error("contribuinte_sem_conta");
      // Valor: 'valor' congela tributo.valorCents; 'percentual' deriva
      // da base (soma balance_cents das contas do contribuinte) — T7:
      // o valor gravado é a única fonte a partir daqui.
      let valorCents: number;
      if (t2.formaCalculo === "valor") {
        valorCents = t2.valorCents!;
      } else {
        const base = contas.reduce((s, c) => s + c.balanceCents, 0);
        valorCents = Math.round(Math.max(0, base) * (t2.aliquotaBp ?? 0) / 10000);
      }
      if (valorCents <= 0) throw new Error("valor_invalido");
      // Pagador: conta explícita validada OU única conta do
      // contribuinte; múltiplas sem escolha → fail-closed.
      let pagador: ContaRow | undefined;
      if (b.data.contaPagadoraId) {
        pagador = contas.find((c) => c.id === b.data.contaPagadoraId);
        if (!pagador) throw new Error("pagador_invalido");
      } else if (contas.length === 1) pagador = contas[0];
      else throw new Error("pagador_ambiguo");
      const terr = tx.select().from(territories).where(eq(territories.id, t2.territoryId)).get()!;
      const erario = erarioNaTx(tx, cid, terr);
      tx.insert(fiscalCobrancas).values({
        id, campaignId: cid, tributoId: t2.id, territoryId: t2.territoryId,
        contribuinteKind: b.data.contribuinteKind, contribuinteId: b.data.contribuinteId,
        periodoAno: b.data.periodoAno ?? t2.periodoAno ?? null,
        valorCents, status: "pendente",
        erarioAccountId: erario.id, pagadorAccountId: pagador.id,
        requestId: b.data.requestId, payloadHash: hash,
        venceMundoMs: b.data.venceMundoMs ?? null, pagoMundoMs: null, createdAt: agora, updatedAt: agora,
      }).run();
      auditNaTx(tx, uid, cid, "fiscal.cobranca.lancar", {
        cobrancaId: id, tributoId: t2.id, contribuinteKind: b.data.contribuinteKind,
        contribuinteId: b.data.contribuinteId, valorCents,
      });
    });
  } catch (e) {
    const msg = String((e as Error).message);
    if (msg.includes("fiscal_cobranca_dominio_idx")) {
      // 409 + a cobrança ocupante do domínio — o cliente pode tratar o
      // conflito como "já existe" sem retry (ids() da suíte canônica).
      const periodo = b.data.periodoAno ?? trib.periodoAno ?? null;
      const [ocupante] = await db.select().from(fiscalCobrancas)
        .where(and(
          eq(fiscalCobrancas.campaignId, cid),
          eq(fiscalCobrancas.tributoId, b.data.tributoId),
          eq(fiscalCobrancas.contribuinteKind, b.data.contribuinteKind),
          eq(fiscalCobrancas.contribuinteId, b.data.contribuinteId),
          sql`IFNULL(${fiscalCobrancas.periodoAno}, -1) = ${periodo ?? -1}`,
          sql`${fiscalCobrancas.status} != 'cancelado'`,
        ))
        // Ocupante determinístico: 'pendente' primeiro (é a cobrança
        // acionável do domínio), depois a mais recente.
        .orderBy(sql`CASE WHEN ${fiscalCobrancas.status} = 'pendente' THEN 0 ELSE 1 END`, desc(fiscalCobrancas.createdAt))
        .limit(1).all();
      return erro(res, 409, { erro: "cobranca_duplicada", ...(ocupante ? { cobranca: cobrancaJson(ocupante) } : {}) });
    }
    if (msg.includes("fiscal_cobranca_request_idx")) return erro(res, 409, { erro: "requestId_conflito" });
    const mapa: Record<string, [number, string]> = {
      tributo_inexistente: [404, "tributo_inexistente"],
      tributo_inativo: [409, "tributo_inativo"],
      contribuinte_inexistente: [404, "contribuinte_inexistente"],
      contribuinte_sem_conta: [409, "contribuinte_sem_conta"],
      sem_competencia: [403, "sem_competencia"],
      valor_invalido: [400, "valor_invalido"],
      pagador_invalido: [400, "pagador_invalido"],
      pagador_ambiguo: [409, "pagador_ambiguo"],
    };
    const m = Object.keys(mapa).find((k) => msg.includes(k));
    if (m) return erro(res, mapa[m][0], { erro: mapa[m][1] });
    throw e;
  }
  const [cob] = await db.select().from(fiscalCobrancas).where(eq(fiscalCobrancas.id, id)).limit(1).all();
  res.status(201).json({ cobranca: cobrancaJson(cob!) });
});

/** Arrecadação: CAS pendente→pago + par de pernas NA MESMA TX.
 *  Débito só aqui (T6). 'vencido' é derivado — nunca bloqueia (T9). */
async function transicaoCobranca(req: Request, res: Response) {
  const acao = req.path.endsWith("/arrecadar") ? "arrecadar" : req.path.endsWith("/cancelar") ? "cancelar" : "estornar";
  const cid = campanhaId(req);
  const uid = req.usuario!.id;
  const papel = await papelDe(req, cid);
  const [cob] = await db.select().from(fiscalCobrancas)
    .where(and(eq(fiscalCobrancas.id, req.params.id), eq(fiscalCobrancas.campaignId, cid))).limit(1).all();
  if (!cob) return erro(res, 404, { erro: "cobranca_inexistente" });
  if (!(await autorizadoFiscal(req, res, cid, cob.territoryId, "arrecadacao"))) {
    return erro(res, 403, { erro: "sem_competencia" });
  }
  const motivo = (req.body as { motivo?: string })?.motivo;
  try {
    db.transaction((tx) => {
      // Re-leitura dentro da tx (TOCTOU — mesmo padrão NAV P2)
      const [c] = tx.select().from(fiscalCobrancas).where(eq(fiscalCobrancas.id, cob.id)).limit(1).all();
      if (!c) throw new Error("cobranca_inexistente");
      // P2-1: competência revalidada NaTx na mesma tx da mutação.
      if (!competenciaAutorizadaNaTx(tx, cid, uid, papel, c.territoryId, "arrecadacao")) {
        throw new Error("sem_competencia");
      }
      const agora = new Date();

      if (acao === "arrecadar") {
        if (c.status !== "pendente") throw new Error("transicao_invalida");
        const [pagador, erario] = [
          tx.select().from(financialAccounts).where(eq(financialAccounts.id, c.pagadorAccountId!)).get(),
          tx.select().from(financialAccounts).where(eq(financialAccounts.id, c.erarioAccountId!)).get(),
        ];
        if (!pagador || !erario) throw new Error("conta_sumiu");
        if (pagador.currency !== erario.currency) throw new Error("moedas_divergentes");
        const piso = pagador.type === "cartao_credito" ? -(pagador.creditLimitCents ?? 0) : 0;
        if (pagador.balanceCents - c.valorCents < piso) throw new Error("saldo_insuficiente");
        // CAS: só uma transição concorrente vence
        const cas = tx.update(fiscalCobrancas).set({
          status: "pago", pagoMundoMs: mundoAgoraNaTx(tx, cid), updatedAt: agora,
        }).where(and(eq(fiscalCobrancas.id, c.id), eq(fiscalCobrancas.status, "pendente"))).run();
        if (cas.changes === 0) throw new Error("transicao_invalida");
        // requestId por tentativa: re-arrecadação após estorno gera
        // pernas novas sem colidir no UNIQUE (campaign_id, request_id).
        const tentativas = tx.select({ id: moneyTransactions.id }).from(moneyTransactions)
          .where(and(
            eq(moneyTransactions.campaignId, cid), eq(moneyTransactions.kind, "arrecadacao"),
            sql`${moneyTransactions.requestId} LIKE ${`${c.id}:out%`}`,
          )).all().length;
        const suf = tentativas === 0 ? "" : `:t${tentativas}`;
        pernaFiscal(tx, pagador.id, cid, {
          kind: "arrecadacao", amountCents: -c.valorCents,
          requestId: `${c.id}:out${suf}`, counterparty: erario.name,
          description: `Arrecadação ${c.id}`, createdBy: uid,
        });
        pernaFiscal(tx, erario.id, cid, {
          kind: "arrecadacao", amountCents: c.valorCents,
          requestId: `${c.id}:in${suf}`, counterparty: pagador.name,
          description: `Arrecadação ${c.id}`, createdBy: uid,
        });
        auditNaTx(tx, uid, cid, "fiscal.cobranca.pagar", { cobrancaId: c.id, valorCents: c.valorCents });
      } else if (acao === "cancelar") {
        if (c.status !== "pendente") throw new Error("transicao_invalida");
        const cas = tx.update(fiscalCobrancas).set({ status: "cancelado", updatedAt: agora })
          .where(and(eq(fiscalCobrancas.id, c.id), eq(fiscalCobrancas.status, "pendente"))).run();
        if (cas.changes === 0) throw new Error("transicao_invalida");
        auditNaTx(tx, uid, cid, "fiscal.cobranca.cancelar", { cobrancaId: c.id });
      } else {
        // estornar: só 'pago'; par inverso com estorno_de→perna original;
        // UNIQUE parcial barra duplo (T3). Após o estorno a dívida
        // REABRE ('pendente') — o pagamento foi desfeito, não a
        // obrigação; re-arrecadação usa sufixo :tN no requestId.
        if (c.status !== "pago") throw new Error("transicao_invalida");
        // Par da ÚLTIMA arrecadação (requestId ':out[:tN]' / ':in[:tN]').
        const pernaOut = tx.select().from(moneyTransactions)
          .where(and(eq(moneyTransactions.campaignId, cid), eq(moneyTransactions.kind, "arrecadacao"),
            sql`${moneyTransactions.requestId} LIKE ${`${c.id}:out%`}`))
          .orderBy(desc(moneyTransactions.createdAt)).limit(1).get();
        const pernaIn = tx.select().from(moneyTransactions)
          .where(and(eq(moneyTransactions.campaignId, cid), eq(moneyTransactions.kind, "arrecadacao"),
            sql`${moneyTransactions.requestId} LIKE ${`${c.id}:in%`}`))
          .orderBy(desc(moneyTransactions.createdAt)).limit(1).get();
        const pernas = [pernaOut, pernaIn].filter((p): p is NonNullable<typeof p> => !!p);
        if (pernas.length !== 2) throw new Error("pernas_ausentes");
        const jaEstornado = tx.select({ id: moneyTransactions.id }).from(moneyTransactions)
          .where(and(eq(moneyTransactions.campaignId, cid), inArray(moneyTransactions.estornoDe, pernas.map((p) => p.id))))
          .get();
        if (jaEstornado) throw new Error("ja_estornado");
        const casEst = tx.update(fiscalCobrancas).set({ status: "pendente", pagoMundoMs: null, updatedAt: agora })
          .where(and(eq(fiscalCobrancas.id, c.id), eq(fiscalCobrancas.status, "pago"))).run();
        if (casEst.changes === 0) throw new Error("transicao_invalida");
        for (const p of pernas) {
          if (!p.accountId) throw new Error("conta_sumiu");
          pernaFiscal(tx, p.accountId, cid, {
            kind: "estorno_fiscal", amountCents: -(p.amountCents ?? 0),
            requestId: `${p.requestId}:estorno`,
            counterparty: p.counterparty, description: `Estorno ${c.id}: ${motivo ?? "sem motivo"}`,
            estornoDe: p.id, createdBy: uid,
          });
        }
        auditNaTx(tx, uid, cid, "fiscal.cobranca.estornar", { cobrancaId: c.id, motivo: motivo ?? null });
      }
    });
  } catch (e) {
    const msg = String((e as Error).message);
    if (msg.includes("money_tx_estorno_idx") || msg.includes("money_tx_request_idx")) {
      return erro(res, 409, { erro: acao === "estornar" ? "ja_estornado" : "transicao_invalida" });
    }
    const mapa: Record<string, [number, string]> = {
      sem_competencia: [403, "sem_competencia"],
      transicao_invalida: [409, "transicao_invalida"],
      saldo_insuficiente: [409, "saldo_insuficiente"],
      ja_estornado: [409, "ja_estornado"],
      pernas_ausentes: [409, "pernas_ausentes"],
      conta_sumiu: [404, "conta_inexistente"],
      moedas_divergentes: [400, "moedas_divergentes"],
      cobranca_inexistente: [404, "cobranca_inexistente"],
    };
    const m = Object.keys(mapa).find((k) => msg.includes(k));
    if (m) return erro(res, mapa[m][0], { erro: mapa[m][1] });
    throw e;
  }
  const [depois] = await db.select().from(fiscalCobrancas).where(eq(fiscalCobrancas.id, cob.id)).limit(1).all();
  res.json({ cobranca: cobrancaJson(depois!) });
}

fiscalRouter.post("/cobrancas/:id/arrecadar", transicaoCobranca);
fiscalRouter.post("/cobrancas/:id/cancelar", transicaoCobranca);
fiscalRouter.post("/cobrancas/:id/estornar", transicaoCobranca);

fiscalRouter.get("/territorios/:tid/cobrancas", async (req, res) => {
  const cid = campanhaId(req);
  const terr = await territorioDaCampanha(req.params.tid, cid);
  if (!terr) return erro(res, 404, { erro: "territorio_inexistente" });
  if (!(await autorizadoFiscal(req, res, cid, terr.id, "leitura"))) return erro(res, 403, { erro: "sem_competencia" });
  const rows = await db.select().from(fiscalCobrancas)
    .where(and(eq(fiscalCobrancas.campaignId, cid), eq(fiscalCobrancas.territoryId, terr.id)))
    .orderBy(desc(fiscalCobrancas.createdAt)).all();
  const mundo = await db.transaction((tx) => mundoAgoraNaTx(tx, cid));
  res.json({ cobrancas: rows.map((c) => cobrancaJson(c, mundo)) });
});

fiscalRouter.get("/territorios/:tid/resumo", async (req, res) => {
  const cid = campanhaId(req);
  const terr = await territorioDaCampanha(req.params.tid, cid);
  if (!terr) return erro(res, 404, { erro: "territorio_inexistente" });
  if (!(await autorizadoFiscal(req, res, cid, terr.id, "leitura"))) return erro(res, 403, { erro: "sem_competencia" });
  const [erario] = await db.select().from(financialAccounts)
    .where(and(eq(financialAccounts.campaignId, cid), eq(financialAccounts.territoryId, terr.id))).limit(1).all();
  const cobrancas = await db.select({ status: fiscalCobrancas.status, valorCents: fiscalCobrancas.valorCents })
    .from(fiscalCobrancas)
    .where(and(eq(fiscalCobrancas.campaignId, cid), eq(fiscalCobrancas.territoryId, terr.id))).all();
  const orcamentos = await db.select().from(fiscalOrcamentos)
    .where(and(eq(fiscalOrcamentos.campaignId, cid), eq(fiscalOrcamentos.territoryId, terr.id), eq(fiscalOrcamentos.status, "vigente"))).all();
  const tributos = await db.select({ status: fiscalTributos.status }).from(fiscalTributos)
    .where(and(eq(fiscalTributos.campaignId, cid), eq(fiscalTributos.territoryId, terr.id))).all();
  res.json({
    territorio: { id: terr.id, nome: terr.nome },
    erario: erario ? { accountId: erario.id, saldoCents: erario.balanceCents } : null,
    cobrancas: {
      total: cobrancas.length,
      pendentes: cobrancas.filter((c) => c.status === "pendente").length,
      pagas: cobrancas.filter((c) => c.status === "pago").length,
      canceladas: cobrancas.filter((c) => c.status === "cancelado").length,
      valorArrecadadoCents: cobrancas.filter((c) => c.status === "pago").reduce((s, c) => s + c.valorCents, 0),
    },
    orcamentosVigentes: orcamentos.length,
    tributosAtivos: tributos.filter((t) => t.status === "ativo").length,
  });
});

// ---------------- despesas públicas ----------------

fiscalRouter.post("/despesas", async (req, res) => {
  const b = despesaSchema.safeParse(req.body);
  if (!b.success) return erro(res, 400, { erro: "Dados inválidos" });
  const cid = campanhaId(req);
  const terr = await territorioDaCampanha(b.data.territoryId, cid);
  if (!terr) return erro(res, 404, { erro: "territorio_inexistente" });
  const papel = await papelDe(req, cid);
  if (!(await autorizadoFiscal(req, res, cid, terr.id, "gasto"))) return erro(res, 403, { erro: "sem_competencia" });
  const destino = await db.select().from(financialAccounts)
    .where(and(eq(financialAccounts.id, b.data.contaDestinoId), eq(financialAccounts.campaignId, cid))).get();
  if (!destino) return erro(res, 404, { erro: "conta_destino_inexistente" });
  const requestId = b.data.requestId;
  // Idempotência: requestId replay → devolve perna existente
  const [existente] = await db.select().from(moneyTransactions)
    .where(and(eq(moneyTransactions.campaignId, cid), eq(moneyTransactions.requestId, `${requestId}:out`))).limit(1).all();
  if (existente) return res.status(200).json({ despesa: { requestId, jaRegistrada: true } });
  try {
    db.transaction((tx) => {
      const mundo = mundoAgoraNaTx(tx, cid);
      // P2-1: competência revalidada NaTx na mesma tx da mutação.
      if (!competenciaAutorizadaNaTx(tx, cid, req.usuario!.id, papel, terr.id, "gasto")) {
        throw new Error("sem_competencia");
      }
      // Orçamento vigente que cobre o mundo agora + saldo
      // (empenhado derivado = Σ pernas despesa_publica do orçamento)
      let orcamentoId = b.data.orcamentoId ?? null;
      if (!orcamentoId) {
        const [vig] = tx.select().from(fiscalOrcamentos)
          .where(and(
            eq(fiscalOrcamentos.campaignId, cid), eq(fiscalOrcamentos.territoryId, terr.id),
            eq(fiscalOrcamentos.status, "vigente"),
            sql`${fiscalOrcamentos.periodoInicioMundoMs} <= ${mundo}`,
            sql`${fiscalOrcamentos.periodoFimMundoMs} >= ${mundo}`,
          )).all();
        if (!vig) throw new Error("orcamento_inativo");
        orcamentoId = vig.id;
      } else {
        const [o] = tx.select().from(fiscalOrcamentos)
          .where(and(eq(fiscalOrcamentos.id, orcamentoId), eq(fiscalOrcamentos.campaignId, cid), eq(fiscalOrcamentos.territoryId, terr.id))).limit(1).all();
        if (!o || o.status !== "vigente") throw new Error("orcamento_inativo");
        if (!(o.periodoInicioMundoMs <= mundo && o.periodoFimMundoMs >= mundo)) throw new Error("orcamento_inativo");
      }
      const [orc] = tx.select().from(fiscalOrcamentos).where(eq(fiscalOrcamentos.id, orcamentoId!)).limit(1).all();
      const erario = erarioNaTx(tx, cid, terr);
      // empenhado = Σ líquido de saídas do ERÁRIO para o orçamento:
      // pernas :out negativas somam; estornos (estorno_fiscal
      // positivos na mesma conta e operacao) abatem a dotação; as
      // pernas :in do destino ficam fora pelo filtro de conta.
      const empenhado = tx.select({ v: sql<number>`COALESCE(SUM(-${moneyTransactions.amountCents}),0)` })
        .from(moneyTransactions)
        .where(and(
          eq(moneyTransactions.campaignId, cid),
          eq(moneyTransactions.accountId, erario.id),
          inArray(moneyTransactions.kind, ["despesa_publica", "estorno_fiscal"]),
          sql`${moneyTransactions.operacao} LIKE ${"%" + orcamentoId + "%"}`,
        )).get()?.v ?? 0;
      if (empenhado + b.data.valorCents > orc.valorDotadoCents) throw new Error("dotacao_insuficiente");
      const [erarioTx, destinoTx] = [
        tx.select().from(financialAccounts).where(eq(financialAccounts.id, erario.id)).get()!,
        tx.select().from(financialAccounts).where(eq(financialAccounts.id, destino.id)).get()!,
      ];
      if (erarioTx.currency !== destinoTx.currency) throw new Error("moedas_divergentes");
      // Sem trava de saldo do erário: a despesa é EMPENHO orçamentário
      // (dotação é o controle — F13), não caixa; o erário pode estar
      // negativo até a arrecadação seguinte (contrato não exige piso).
      const meta = { orcamentoId: orcamentoId, motivo: b.data.motivo, territoryId: terr.id };
      pernaFiscal(tx, erarioTx.id, cid, {
        kind: "despesa_publica", amountCents: -b.data.valorCents,
        requestId: `${requestId}:out`, counterparty: destinoTx.name,
        description: b.data.motivo, operacao: meta, createdBy: req.usuario!.id,
      });
      pernaFiscal(tx, destinoTx.id, cid, {
        kind: "despesa_publica", amountCents: b.data.valorCents,
        requestId: `${requestId}:in`, counterparty: erarioTx.name,
        description: b.data.motivo, operacao: meta, createdBy: req.usuario!.id,
      });
      registrarEventoCivil(tx, {
        campaignId: cid, atorId: req.usuario!.id,
        acao: "fiscal.despesa", entidade: "fiscal_despesa", entidadeId: requestId,
        depois: { territoryId: terr.id, orcamentoId, valorCents: b.data.valorCents, motivo: b.data.motivo },
      });
      auditNaTx(tx, req.usuario!.id, cid, "fiscal.despesa", { requestId, territoryId: terr.id, valorCents: b.data.valorCents });
    });
  } catch (e) {
    const msg = String((e as Error).message);
    if (msg.includes("money_tx_request_idx")) return res.status(200).json({ despesa: { requestId, jaRegistrada: true } });
    const mapa: Record<string, [number, string]> = {
      orcamento_inativo: [409, "orcamento_inativo"],
      dotacao_insuficiente: [409, "dotacao_insuficiente"],
      sem_competencia: [403, "sem_competencia"],
      saldo_insuficiente: [409, "saldo_insuficiente"],
      moedas_divergentes: [400, "moedas_divergentes"],
    };
    const m = Object.keys(mapa).find((k) => msg.includes(k));
    if (m) return erro(res, mapa[m][0], { erro: mapa[m][1] });
    throw e;
  }
  res.status(201).json({ despesa: { requestId } });
});

const despesaEstornoSchema = z.object({
  requestId: z.string().min(1).max(120),
  motivo: z.string().max(500).optional(),
});

/** Estorno de despesa pública (P3-1 INTER 7326480053 — fecha o verbo
 *  fiscal.despesa_estornar): par inverso com estorno_de→perna original
 *  e UNIQUE parcial anti-duplo. Libera dotação — o empenhado derivado
 *  abate o estorno_fiscal do mesmo orçamento na conta do erário. */
fiscalRouter.post("/despesas/estornar", async (req, res) => {
  const b = despesaEstornoSchema.safeParse(req.body);
  if (!b.success) return erro(res, 400, { erro: "Dados inválidos" });
  const cid = campanhaId(req);
  const uid = req.usuario!.id;
  const papel = await papelDe(req, cid);
  const requestId = b.data.requestId;
  try {
    db.transaction((tx) => {
      const pernas = tx.select().from(moneyTransactions)
        .where(and(
          eq(moneyTransactions.campaignId, cid), eq(moneyTransactions.kind, "despesa_publica"),
          inArray(moneyTransactions.requestId, [`${requestId}:out`, `${requestId}:in`]),
        )).all();
      if (pernas.length !== 2) throw new Error("despesa_inexistente");
      const terrId = pernas.find((p) => (p.requestId ?? "").endsWith(":out"))?.territoryId
        ?? (pernas[0].operacao as { territoryId?: string } | null)?.territoryId;
      if (!terrId) throw new Error("despesa_inexistente");
      // P2-1: competência gasto revalidada NaTx na mesma tx.
      if (!competenciaAutorizadaNaTx(tx, cid, uid, papel, terrId, "gasto")) {
        throw new Error("sem_competencia");
      }
      const jaEstornado = tx.select({ id: moneyTransactions.id }).from(moneyTransactions)
        .where(and(eq(moneyTransactions.campaignId, cid),
          inArray(moneyTransactions.estornoDe, pernas.map((p) => p.id)))).get();
      if (jaEstornado) throw new Error("ja_estornado");
      for (const p of pernas) {
        if (!p.accountId) throw new Error("conta_sumiu");
        pernaFiscal(tx, p.accountId, cid, {
          kind: "estorno_fiscal", amountCents: -(p.amountCents ?? 0),
          requestId: `${p.requestId}:estorno`,
          counterparty: p.counterparty,
          description: `Estorno despesa ${requestId}: ${b.data.motivo ?? "sem motivo"}`,
          operacao: p.operacao, estornoDe: p.id, createdBy: uid,
        });
      }
      registrarEventoCivil(tx, {
        campaignId: cid, atorId: uid,
        acao: "fiscal.despesa_estornar", entidade: "fiscal_despesa", entidadeId: requestId,
        depois: { territoryId: terrId, motivo: b.data.motivo ?? null },
      });
      auditNaTx(tx, uid, cid, "fiscal.despesa.estornar", { requestId, territoryId: terrId });
    });
  } catch (e) {
    const msg = String((e as Error).message);
    if (msg.includes("money_tx_estorno_idx") || msg.includes("money_tx_request_idx")) {
      return erro(res, 409, { erro: "ja_estornado" });
    }
    const mapa: Record<string, [number, string]> = {
      despesa_inexistente: [404, "despesa_inexistente"],
      ja_estornado: [409, "ja_estornado"],
      sem_competencia: [403, "sem_competencia"],
      conta_sumiu: [404, "conta_inexistente"],
    };
    const m = Object.keys(mapa).find((k) => msg.includes(k));
    if (m) return erro(res, mapa[m][0], { erro: mapa[m][1] });
    throw e;
  }
  res.json({ despesa: { requestId, estornada: true } });
});

// ---------------- serialização ----------------

function cobrancaJson(c: CobRow, mundoMs?: number) {
  const vencido = c.status === "pendente" && c.venceMundoMs != null && mundoMs != null && c.venceMundoMs <= mundoMs;
  return {
    id: c.id, tributoId: c.tributoId, territoryId: c.territoryId,
    contribuinteKind: c.contribuinteKind, contribuinteId: c.contribuinteId,
    periodoAno: c.periodoAno, valorCents: c.valorCents, status: vencido ? "vencido" : c.status,
    erarioAccountId: c.erarioAccountId, pagadorAccountId: c.pagadorAccountId,
    requestId: c.requestId, venceMundoMs: c.venceMundoMs, pagoMundoMs: c.pagoMundoMs,
    createdAt: c.createdAt, updatedAt: c.updatedAt,
  };
}
