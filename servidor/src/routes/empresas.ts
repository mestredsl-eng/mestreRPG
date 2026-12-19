// Empresas do setor privado (1.1.3 F6a, #411 — GO Dono 7289393257,
// corte TG 7289170282). Entidade própria campaign-scoped: NÃO estende
// shops (ponto de venda, shops.companyId 1:N), public_organs (domínio
// público) nem guilds (orgs globais de usuários). F6a é MESTRE-ONLY:
// CRUD, associação de lojas e movimentação de contas pela autoridade
// do Mestre.company_managers/contratação/vagas/salário = F6b-d.
// Titular financeiro: exatamente um de characterId|shopId|companyId
// por conta; cada perna de transferência registra o SEU titular com o
// mesmo requestId base (:out/:in) — padrão do ledger existente.
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { createHash } from "node:crypto";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  auditLogs, campaigns, characters, companies, companyManagers, employments,
  financialAccounts, jobApplications, jobOpenings, memberships,
  moneyTransactions, payrollObligations, payrollSettlements, shops,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { getMembership, requirePapel, type MembershipInfo } from "../lib/permissoes.js";
import { carregarRegras } from "../lib/regras.js";
import { audit } from "../lib/audit.js";
import { mundoAgoraNaTx } from "../lib/relogio-mundo.js";
import {
  contaCorrentePersonagemNaTx, contaDebitoEmpresaNaTx,
  gerarObrigacoesFolhaNaTx, pernaFolha,
} from "../lib/folha.js";
import { empresaOperaNaTx } from "../lib/licencas.js";

const db = getDb();
export const empresasRouter = Router({ mergeParams: true });
empresasRouter.use(requireAuth);
// F6b (contrato TG 7293371618 §3): rotas F6a (CRUD/lojas/contas/
// financeiro) seguem mestre-only via requirePapel("mestre") POR ROTA;
// /employees* aceita mestre OU gestor da empresa (acessoEmpresa);
// vínculo/remoção de gestores é mestre-only. Router-level exige ao
// menos jogador para não vazar existência a espectadores.
empresasRouter.use(requirePapel("mestre", "jogador"));

const campanhaId = (req: Request) => req.params.campaignId as string;
const erro = (res: Response, status: number, corpo: unknown) => res.status(status).json(corpo);

function lerPaginacao(req: Request, res: Response) {
  const ler = (raw: unknown, padrao: number, maximo: number) => {
    if (raw === undefined) return padrao;
    if (typeof raw !== "string" || !/^\d+$/.test(raw)) return null;
    const n = Number(raw);
    return Number.isSafeInteger(n) && n >= 0 && n <= maximo ? n : null;
  };
  const limite = ler(req.query.limite, 50, 100);
  const offset = ler(req.query.offset, 0, 100000);
  if (limite === null || limite < 1 || offset === null) {
    erro(res, 400, { erro: "paginacao_invalida", limiteMaximo: 100 });
    return null;
  }
  return { limite, offset };
}

type EmpresaRow = typeof companies.$inferSelect;
type ContaRow = typeof financialAccounts.$inferSelect;

async function empresaDaCampanha(companyId: string, cid: string): Promise<EmpresaRow | null> {
  const [e] = await db.select().from(companies)
    .where(and(eq(companies.id, companyId), eq(companies.campaignId, cid))).limit(1);
  return e ?? null;
}

/** Titular único por conta: exatamente um de characterId|shopId|companyId. */
function titularUnico(c: { characterId: string | null; shopId: string | null; companyId: string | null; territoryId?: string | null }) {
  return [c.characterId, c.shopId, c.companyId, c.territoryId ?? null].filter((x) => x !== null).length === 1;
}

const empresaCreateSchema = z.object({
  name: z.string().min(1).max(160),
  category: z.string().max(60).optional(),
  description: z.string().max(2000).optional(),
  data: z.record(z.string(), z.unknown()).optional(),
});
const empresaPatchSchema = z.object({
  name: z.string().min(1).max(160).optional(),
  category: z.string().max(60).nullable().optional(),
  description: z.string().max(2000).nullable().optional(),
  status: z.enum(["ativo", "extinto"]).optional(),
  data: z.record(z.string(), z.unknown()).optional(),
});
const contaEmpresaSchema = z.object({
  type: z.string().min(1).max(40),
  name: z.string().min(1).max(120),
  balanceReais: z.number().finite().optional(),
  currency: z.string().max(10).optional(),
});
const transferirSchema = z.object({
  origemAccountId: z.string().min(1),
  destinoAccountId: z.string().min(1),
  valor: z.number().positive(),
  descricao: z.string().max(500).optional(),
  requestId: z.string().min(1).max(120),
});

/** Empresa extinta é estado lógico: bloqueia NOVAS obrigações
 *  (associação de loja, conta, transferência), nunca leitura/histórico. */
function empresaExtinta(res: Response, e: EmpresaRow) {
  if (e.status === "extinto") { erro(res, 409, { erro: "empresa_extinta" }); return true; }
  return false;
}

// ---------- CRUD mestre-only ----------

empresasRouter.get("/", requirePapel("mestre"), async (req, res) => {
  const cid = campanhaId(req);
  const lista = await db.select().from(companies).where(eq(companies.campaignId, cid));
  res.json({ empresas: lista });
});

empresasRouter.post("/", requirePapel("mestre"), async (req, res) => {
  const cid = campanhaId(req);
  const b = empresaCreateSchema.safeParse(req.body ?? {});
  if (!b.success) { erro(res, 400, { erro: "Dados inválidos", detalhes: b.error.issues }); return; }
  const id = crypto.randomUUID();
  const agora = new Date();
  await db.insert(companies).values({
    id, campaignId: cid, name: b.data.name, category: b.data.category ?? null,
    description: b.data.description ?? null, data: b.data.data ?? {},
    createdAt: agora, updatedAt: agora,
  }).run();
  await audit(req, "empresa.criada", { companyId: id, name: b.data.name });
  res.status(201).json({ id });
});

empresasRouter.get("/:id", requirePapel("mestre"), async (req, res) => {
  const e = await empresaDaCampanha(req.params.id, campanhaId(req));
  if (!e) { erro(res, 404, { erro: "Empresa não encontrada" }); return; }
  const lojas = await db.select({
    id: shops.id, name: shops.name, category: shops.category, isOpen: shops.isOpen,
  }).from(shops).where(eq(shops.companyId, e.id));
  const contas = await db.select().from(financialAccounts).where(eq(financialAccounts.companyId, e.id));
  res.json({ empresa: e, lojas, contas });
});

empresasRouter.patch("/:id", requirePapel("mestre"), async (req, res) => {
  const cid = campanhaId(req);
  const e = await empresaDaCampanha(req.params.id, cid);
  if (!e) { erro(res, 404, { erro: "Empresa não encontrada" }); return; }
  const b = empresaPatchSchema.safeParse(req.body ?? {});
  if (!b.success) { erro(res, 400, { erro: "Dados inválidos", detalhes: b.error.issues }); return; }
  const d = b.data;
  await db.update(companies).set({
    name: d.name ?? e.name,
    category: d.category === undefined ? e.category : d.category,
    description: d.description === undefined ? e.description : d.description,
    status: d.status ?? e.status,
    data: d.data ?? e.data,
    updatedAt: new Date(),
  }).where(eq(companies.id, e.id)).run();
  await audit(req, "empresa.atualizada", { companyId: e.id, status: d.status ?? e.status });
  res.json({ ok: true });
});

// ---------- lojas (propriedade 1:N) ----------

empresasRouter.put("/:id/lojas/:shopId", requirePapel("mestre"), async (req, res) => {
  const cid = campanhaId(req);
  const e = await empresaDaCampanha(req.params.id, cid);
  if (!e) { erro(res, 404, { erro: "Empresa não encontrada" }); return; }
  if (empresaExtinta(res, e)) return;
  const [loja] = await db.select().from(shops)
    .where(and(eq(shops.id, req.params.shopId), eq(shops.campaignId, cid))).limit(1);
  if (!loja) { erro(res, 404, { erro: "Loja não encontrada" }); return; }
  if (loja.companyId && loja.companyId !== e.id) {
    erro(res, 409, { erro: "loja_ja_proprietaria" }); return;
  }
  if (loja.companyId === e.id) { res.json({ ok: true, replay: true }); return; }
  // C-L2b (#411, contrato fechamento 7365202040): associar loja =
  // início de funcionamento comercial → gate de licença vigente.
  // Sem lei 'licenca_exigencia' vigente → inerte.
  const gate = db.transaction((tx) => empresaOperaNaTx(tx, cid, e.id, "comercio"));
  if (!gate.ok) {
    await audit(req, "licenca.gate_bloqueio",
      { companyId: e.id, shopId: loja.id, tipoAtividade: "comercio", erro: gate.erro });
    erro(res, 422, { erro: gate.erro }); return;
  }
  await db.update(shops).set({ companyId: e.id, updatedAt: new Date() })
    .where(eq(shops.id, loja.id)).run();
  await audit(req, "empresa.loja.associada", { companyId: e.id, shopId: loja.id });
  res.json({ ok: true });
});

empresasRouter.delete("/:id/lojas/:shopId", requirePapel("mestre"), async (req, res) => {
  const cid = campanhaId(req);
  const e = await empresaDaCampanha(req.params.id, cid);
  if (!e) { erro(res, 404, { erro: "Empresa não encontrada" }); return; }
  const [loja] = await db.select().from(shops)
    .where(and(eq(shops.id, req.params.shopId), eq(shops.campaignId, cid))).limit(1);
  if (!loja || loja.companyId !== e.id) { erro(res, 404, { erro: "Loja não associada a esta empresa" }); return; }
  await db.update(shops).set({ companyId: null, updatedAt: new Date() })
    .where(eq(shops.id, loja.id)).run();
  await audit(req, "empresa.loja.desassociada", { companyId: e.id, shopId: loja.id });
  res.json({ ok: true });
});

// ---------- contas financeiras da empresa ----------

empresasRouter.post("/:id/contas", requirePapel("mestre"), async (req, res) => {
  const cid = campanhaId(req);
  const e = await empresaDaCampanha(req.params.id, cid);
  if (!e) { erro(res, 404, { erro: "Empresa não encontrada" }); return; }
  if (empresaExtinta(res, e)) return;
  const b = contaEmpresaSchema.safeParse(req.body ?? {});
  if (!b.success) { erro(res, 400, { erro: "Dados inválidos", detalhes: b.error.issues }); return; }
  const regras = await carregarRegras(cid);
  const cfg = regras.config.financeiro;
  const casas = cfg.casasDecimais;
  const saldoInicial = Math.round((b.data.balanceReais ?? 0) * 10 ** casas);
  const moeda = b.data.currency ?? cfg.moedaPrincipal;
  if (!cfg.moedas.some((m) => m.codigo === moeda) && moeda !== cfg.moedaPrincipal) {
    erro(res, 400, { erro: `Moeda "${moeda}" não configurada na campanha` }); return;
  }
  const pisoInicial = cfg.permitirSaldoNegativo ? -Infinity : 0;
  if (saldoInicial < pisoInicial) {
    erro(res, 400, { erro: "Saldo inicial negativo não permitido nesta campanha" }); return;
  }
  const id = crypto.randomUUID();
  const agora = new Date();
  db.transaction((tx) => {
    tx.insert(financialAccounts).values({
      id, characterId: null, shopId: null, companyId: e.id, campaignId: cid,
      type: b.data.type, name: b.data.name, currency: moeda,
      balanceCents: saldoInicial, data: {}, createdAt: agora, updatedAt: agora,
    }).run();
    if (saldoInicial !== 0) {
      tx.insert(moneyTransactions).values({
        id: crypto.randomUUID(), characterId: null, shopId: null, companyId: e.id,
        campaignId: cid, kind: "saldo_inicial",
        amount: saldoInicial / 10 ** casas, currency: moeda, account: b.data.type,
        accountId: id, amountCents: saldoInicial,
        balanceBeforeCents: 0, balanceAfterCents: saldoInicial,
        description: "Saldo inicial", createdBy: req.usuario!.id, createdAt: agora,
      }).run();
    }
  });
  await audit(req, "empresa.conta.criada", { companyId: e.id, accountId: id });
  res.status(201).json({ id });
});

empresasRouter.get("/:id/contas", requirePapel("mestre"), async (req, res) => {
  const e = await empresaDaCampanha(req.params.id, campanhaId(req));
  if (!e) { erro(res, 404, { erro: "Empresa não encontrada" }); return; }
  const lista = await db.select().from(financialAccounts).where(eq(financialAccounts.companyId, e.id));
  res.json({ contas: lista });
});

/** Relatório inicial (Dono §6): derivado do ledger — entradas, saídas e
 *  saldo por conta da empresa. Sem tabela paralela, sem misturar com o
 *  caixa das lojas (loja tem contas próprias via shopId). */
empresasRouter.get("/:id/financeiro/resumo", requirePapel("mestre"), async (req, res) => {
  const e = await empresaDaCampanha(req.params.id, campanhaId(req));
  if (!e) { erro(res, 404, { erro: "Empresa não encontrada" }); return; }
  const contas = await db.select().from(financialAccounts).where(eq(financialAccounts.companyId, e.id));
  const contaIds = contas.map((c) => c.id);
  const movs = contaIds.length ? await db.select({
    amountCents: moneyTransactions.amountCents,
    kind: moneyTransactions.kind,
    accountId: moneyTransactions.accountId,
  }).from(moneyTransactions).where(and(
    eq(moneyTransactions.campaignId, e.campaignId),
    or(...contaIds.map((id) => eq(moneyTransactions.accountId, id))),
  )) : [];
  let entradas = 0, saidas = 0;
  for (const m of movs) {
    const c = m.amountCents ?? 0;
    if (c > 0) entradas += c; else saidas += -c;
  }
  res.json({
    empresaId: e.id,
    contas: contas.map((c) => ({ id: c.id, name: c.name, type: c.type, currency: c.currency, balanceCents: c.balanceCents })),
    resumo: { entradasCents: entradas, saidasCents: saidas, saldoCents: contas.reduce((s, c) => s + c.balanceCents, 0) },
  });
});

// ---------- transferência empresa ↔ personagem/loja/outra empresa ----------

/** POST /companies/:id/financeiro/transferir — duas pernas no mesmo tx,
 *  mesmo requestId base (:out/:in). Exige que PELO MENOS uma perna seja
 *  conta desta empresa; ambas as contas na mesma campanha; titular
 *  arquivado bloqueia (molde patrimonio.ts). */
empresasRouter.post("/:id/financeiro/transferir", requirePapel("mestre"), async (req, res) => {
  const cid = campanhaId(req);
  const e = await empresaDaCampanha(req.params.id, cid);
  if (!e) { erro(res, 404, { erro: "Empresa não encontrada" }); return; }
  if (empresaExtinta(res, e)) return;
  const b = transferirSchema.safeParse(req.body ?? {});
  if (!b.success) { erro(res, 400, { erro: "Dados inválidos", detalhes: b.error.issues }); return; }
  const config = await carregarRegras(cid);
  const cfg = config.config.financeiro;
  const casas = cfg.casasDecimais;

  const [origem, destino] = await Promise.all([
    db.select().from(financialAccounts).where(eq(financialAccounts.id, b.data.origemAccountId)).limit(1),
    db.select().from(financialAccounts).where(eq(financialAccounts.id, b.data.destinoAccountId)).limit(1),
  ]).then(([o, d]) => [o[0], d[0]] as const);
  if (!origem || !destino) { erro(res, 404, { erro: "Conta não encontrada" }); return; }
  if (origem.campaignId !== cid || destino.campaignId !== cid) {
    erro(res, 400, { erro: "Conta fora da campanha" }); return;
  }
  if (origem.id === destino.id) { erro(res, 400, { erro: "Origem e destino iguais" }); return; }
  const envolveEmpresa = origem.companyId === e.id || destino.companyId === e.id;
  if (!envolveEmpresa) { erro(res, 400, { erro: "Transferência deve envolver conta desta empresa" }); return; }
  if (origem.currency !== destino.currency) {
    erro(res, 400, { erro: "Moedas diferentes — conversão entre contas ainda não suportada" }); return;
  }

  const cents = Math.round(b.data.valor * 10 ** casas);
  if (cents <= 0) { erro(res, 400, { erro: "Valor inválido" }); return; }
  const requestId = b.data.requestId;
  const agora = new Date();
  let saldoInsuficiente = false;

  try {
    db.transaction((tx) => {
      const [o, d] = [
        tx.select().from(financialAccounts).where(eq(financialAccounts.id, origem.id)).limit(1).get(),
        tx.select().from(financialAccounts).where(eq(financialAccounts.id, destino.id)).limit(1).get(),
      ];
      if (!o || !d) throw new Error("conta_sumiu");
      if (o.currency !== d.currency) throw new Error("moedas_divergentes");
      // Titular único é invariante de aplicação: conta corrompida com
      // 2+ titulares falha fechado antes de mover saldo (Dono 7290120969 §2).
      if (!titularUnico(o) || !titularUnico(d)) throw new Error("titular_invalido");
      // Qualquer empresa titular de qualquer perna extinta bloqueia a
      // operação — não só a empresa da rota (Dono 7290120969 §1).
      const companyIds = [...new Set([o.companyId, d.companyId].filter((x): x is string => x !== null))];
      if (companyIds.length) {
        const extintas = tx.select({ id: companies.id }).from(companies)
          .where(and(inArray(companies.id, companyIds), eq(companies.status, "extinto"))).all();
        if (extintas.length) throw new Error("empresa_extinta");
      }
      // Personagem arquivado bloqueia a perna (mesma regra do patrimônio).
      const charIds = [...new Set([o.characterId, d.characterId].filter((x): x is string => x !== null))];
      const arquivados = charIds.length ? tx.select({ id: characters.id }).from(characters)
        .where(and(inArray(characters.id, charIds), eq(characters.status, "arquivado"))).all() : [];
      if (arquivados.length) throw new Error("personagem_arquivado");

      const novoOrigem = o.balanceCents - cents;
      const piso = cfg.permitirSaldoNegativo ? -Infinity : -(o.type === "cartao_credito" ? (o.creditLimitCents ?? 0) : 0);
      if (novoOrigem < piso) { saldoInsuficiente = true; return; }
      const novoDestino = d.balanceCents + cents;
      // F6 0071 (adjudicação 7322603366 §4): campos copia o 4º campo
      // territoryId genericamente — perna espelha o titular da conta.
      const campos = (c: ContaRow) => ({ characterId: c.characterId, shopId: c.shopId, companyId: c.companyId, territoryId: c.territoryId });

      tx.insert(moneyTransactions).values({
        id: crypto.randomUUID(), ...campos(o), campaignId: o.campaignId,
        kind: "transferencia", amount: -cents / 10 ** casas, currency: o.currency, account: o.type,
        accountId: o.id, amountCents: -cents, balanceBeforeCents: o.balanceCents, balanceAfterCents: novoOrigem,
        counterparty: d.name, description: b.data.descricao ?? null,
        requestId: `${requestId}:out`, createdBy: req.usuario!.id, createdAt: agora,
      }).run();
      tx.update(financialAccounts).set({ balanceCents: novoOrigem, updatedAt: agora }).where(eq(financialAccounts.id, o.id)).run();
      tx.insert(moneyTransactions).values({
        id: crypto.randomUUID(), ...campos(d), campaignId: d.campaignId,
        kind: "transferencia", amount: cents / 10 ** casas, currency: d.currency, account: d.type,
        accountId: d.id, amountCents: cents, balanceBeforeCents: d.balanceCents, balanceAfterCents: novoDestino,
        counterparty: o.name, description: b.data.descricao ?? null,
        requestId: `${requestId}:in`, createdBy: req.usuario!.id, createdAt: agora,
      }).run();
      tx.update(financialAccounts).set({ balanceCents: novoDestino, updatedAt: agora }).where(eq(financialAccounts.id, d.id)).run();
    });
  } catch (err) {
    const msg = String(err);
    if (msg.includes("UNIQUE")) { erro(res, 409, { erro: "Operação já registrada (requestId duplicado)" }); return; }
    if (msg.includes("conta_sumiu")) { erro(res, 404, { erro: "Conta não encontrada" }); return; }
    if (msg.includes("moedas_divergentes")) { erro(res, 400, { erro: "Moedas diferentes" }); return; }
    if (msg.includes("personagem_arquivado")) { erro(res, 409, { erro: "Personagem arquivado" }); return; }
    if (msg.includes("titular_invalido")) { erro(res, 409, { erro: "Conta com titular inválido" }); return; }
    if (msg.includes("empresa_extinta")) { erro(res, 409, { erro: "empresa_extinta" }); return; }
    throw err;
  }
  if (saldoInsuficiente) { erro(res, 400, { erro: "Saldo insuficiente na conta de origem" }); return; }
  await audit(req, "empresa.financeiro.transferencia", { companyId: e.id, de: origem.id, para: destino.id, cents });
  res.status(201).json({ ok: true });
});

// ================= F6b — vínculo empregatício + gestores =================
// Contrato TG 7293371618 (GO Dono 7293743967). Domínio privado:
// trilha em audit_logs, ZERO civil_registry_events, zero projeção
// pública. /employees* = mestre OU gestor DAQUELA empresa (escopo
// fechado — gestor de A não toca B); gestores vínculo/remoção =
// mestre-only.

interface AcessoEmpresa {
  empresa: EmpresaRow;
  membership: MembershipInfo;
}

/** Gate F6b: empresa existe na campanha (404 idêntico a inexistente),
 *  membership ativa, mestre bypass ou company_managers da empresa.
 *  Retorna null após já responder o erro. */
async function acessoEmpresa(req: Request, res: Response): Promise<AcessoEmpresa | null> {
  const cid = campanhaId(req);
  const e = await empresaDaCampanha(req.params.id, cid);
  if (!e) { erro(res, 404, { erro: "Empresa não encontrada" }); return null; }
  const membership = await getMembership(cid, req.usuario!.id);
  if (!membership || membership.status !== "ativo") { erro(res, 403, { erro: "Sem permissão" }); return null; }
  if (membership.role === "mestre") return { empresa: e, membership };
  const [gm] = await db.select({ id: companyManagers.id }).from(companyManagers)
    .where(and(eq(companyManagers.companyId, e.id), eq(companyManagers.membershipId, membership.id))).limit(1);
  if (!gm) { erro(res, 403, { erro: "Sem vínculo de gestor nesta empresa" }); return null; }
  return { empresa: e, membership };
}

const PERIODICIDADES = new Set(["semanal", "quinzenal", "mensal"]);
/** Regra de coerência §4: salaryCents e periodicidade nullos JUNTOS ou
 *  preenchidos JUNTOS; periodicidade ∈ enum; salário não-negativo. */
function salarioCoerente(salaryCents: number | null | undefined, periodicidade: string | null | undefined): string | null {
  const s = salaryCents ?? null, p = periodicidade ?? null;
  if ((s === null) !== (p === null)) return "salario_e_periodicidade_juntos";
  if (p !== null && !PERIODICIDADES.has(p)) return "periodicidade_invalida";
  if (s !== null && (!Number.isInteger(s) || s < 0)) return "salario_invalido";
  return null;
}

const empregadoCreateSchema = z.object({
  characterId: z.string().min(1),
  cargo: z.string().min(1).max(80),
  membershipId: z.string().optional(), // validado contra o personagem; NPC ignora
  salaryCents: z.number().int().nonnegative().nullable().optional(),
  periodicidade: z.enum(["semanal", "quinzenal", "mensal"]).nullable().optional(),
  // Idempotência da admissão (Dono 7294056534 §2, padrão xp_lotes):
  // opcional; quando presente, retry idêntico devolve o vínculo
  // gravado e chave com payload divergente → 409.
  requestId: z.string().trim().min(1).max(100).optional(),
});
const empregadoPatchSchema = z.object({
  cargo: z.string().min(1).max(80).optional(),
  salaryCents: z.number().int().nonnegative().nullable().optional(),
  periodicidade: z.enum(["semanal", "quinzenal", "mensal"]).nullable().optional(),
});
const gestorCreateSchema = z.object({
  membershipId: z.string().min(1),
  role: z.enum(["gestor", "proprietario"]).default("gestor"),
});

type EmpregoRow = typeof employments.$inferSelect;
async function empregoDaEmpresa(empId: string, companyId: string): Promise<EmpregoRow | null> {
  const [e] = await db.select().from(employments)
    .where(and(eq(employments.id, empId), eq(employments.companyId, companyId))).limit(1);
  return e ?? null;
}

/** GET /:id/employees — mestre ou gestor da empresa. Retorna todos os
 *  vínculos (ativos + histórico desligado) com status; sigilo total:
 *  nenhuma projeção pública existe para employments. */
empresasRouter.get("/:id/employees", async (req, res) => {
  const ac = await acessoEmpresa(req, res); if (!ac) return;
  const lista = await db.select().from(employments)
    .where(eq(employments.companyId, ac.empresa.id))
    .orderBy(employments.inicio);
  res.json({ employees: lista });
});

/** Hash canônico do payload+ator da admissão — distingue retry
 *  idêntico de requestId reutilizado com conteúdo divergente
 *  (mesmo molde de xp-lote.ts). Escopo da chave: campanha+empresa
 *  (employment_request_idx); o ator entra no hash para que dois
 *  gestores não colidam silenciosamente na mesma chave. */
function hashAdmissao(atorMembershipId: string, d: {
  characterId: string; cargo: string;
  salaryCents?: number | null; periodicidade?: string | null; membershipId?: string;
}): string {
  const canon = JSON.stringify({
    ator: atorMembershipId,
    characterId: d.characterId,
    cargo: d.cargo,
    salaryCents: d.salaryCents ?? null,
    periodicidade: d.periodicidade ?? null,
    membershipId: d.membershipId ?? null,
  });
  return createHash("sha256").update(canon).digest("hex");
}

/** POST /:id/employees — admitir. Jogador (personagem de membership
 *  ATIVA na mesma campanha — verificado, não confiado ao FK do
 *  personagem) pode ser admitido por gestor ou mestre; NPC exige
 *  MESTRE e grava membershipId NULL (Dono 7294056534 §1).
 *  Guard transacional + UNIQUE parcial → 409 vínculo ativo (§3);
 *  requestId → replay/divergente (§2). */
empresasRouter.post("/:id/employees", async (req, res) => {
  const ac = await acessoEmpresa(req, res); if (!ac) return;
  const e = ac.empresa;
  if (empresaExtinta(res, e)) return;
  const b = empregadoCreateSchema.safeParse(req.body ?? {});
  if (!b.success) { erro(res, 400, { erro: "Dados inválidos", detalhes: b.error.issues }); return; }
  const cid = campanhaId(req);
  const d = b.data;
  const [personagem] = await db.select().from(characters)
    .where(and(eq(characters.id, d.characterId), eq(characters.campaignId, cid))).limit(1);
  if (!personagem) { erro(res, 404, { erro: "Personagem não encontrado" }); return; }
  const ehNpc = !!personagem.isNpc;
  if (ehNpc && ac.membership.role !== "mestre") { erro(res, 403, { erro: "Admissão de NPC é exclusiva do Mestre" }); return; }
  // membershipId derivado do personagem — nunca do body (anti-fraude:
  // cliente não escolhe o vínculo de filiação). NPC → NULL e exige
  // ator mestre (já garantido acima). Não-NPC → membership do
  // personagem deve existir, ser da MESMA campanha e estar ativa.
  let membershipId: string | null = null;
  if (!ehNpc) {
    if (!personagem.membershipId) { erro(res, 403, { erro: "membership_inativa" }); return; }
    const [mem] = await db.select({ id: memberships.id, campaignId: memberships.campaignId, status: memberships.status })
      .from(memberships).where(eq(memberships.id, personagem.membershipId)).limit(1);
    if (!mem || mem.campaignId !== cid || mem.status !== "ativo") {
      erro(res, 403, { erro: "membership_inativa" }); return;
    }
    membershipId = mem.id;
  }
  if (d.membershipId && d.membershipId !== membershipId) {
    erro(res, 400, { erro: "membershipId diverge do personagem" }); return;
  }
  const incoerente = salarioCoerente(d.salaryCents ?? null, d.periodicidade ?? null);
  if (incoerente) { erro(res, 400, { erro: incoerente }); return; }

  const payloadHash = d.requestId ? hashAdmissao(ac.membership.id, d) : null;
  const agora = new Date();
  let resultado: { id: string; replay: boolean };
  try {
    resultado = db.transaction((tx) => {
      // Idempotência (§2): requestId já gravado para (campanha, empresa)?
      if (d.requestId) {
        const existente = tx.select().from(employments)
          .where(and(
            eq(employments.campaignId, cid),
            eq(employments.companyId, e.id),
            eq(employments.requestId, d.requestId),
          )).limit(1).get();
        if (existente) {
          if (existente.payloadHash === payloadHash) return { id: existente.id, replay: true };
          throw new Error("requestid_divergente");
        }
      }
      // Guard transacional (§3): vínculo ativo do par dentro da tx —
      // duas admissões simultâneas serializam aqui; a UNIQUE parcial
      // permanece como última defesa.
      const ativo = tx.select({ id: employments.id }).from(employments)
        .where(and(
          eq(employments.companyId, e.id),
          eq(employments.characterId, personagem.id),
          eq(employments.status, "ativo"),
        )).limit(1).get();
      if (ativo) throw new Error("vinculo_ativo_existente");
      const id = crypto.randomUUID();
      tx.insert(employments).values({
        id, campaignId: cid, companyId: e.id, characterId: personagem.id,
        membershipId, cargo: d.cargo,
        salaryCents: d.salaryCents ?? null, periodicidade: d.periodicidade ?? null,
        inicio: agora, status: "ativo", requestId: d.requestId ?? null,
        payloadHash,
        // F6d D1/D3: marco zero da folha em tempo de MUNDO na admissão —
        // ciclos só geram a partir daqui (sem retroatividade).
        inicioMundoMs: mundoAgoraNaTx(tx, cid),
        createdAt: agora, updatedAt: agora,
      }).run();
      return { id, replay: false };
    });
  } catch (err) {
    const msg = String(err);
    if (msg.includes("requestid_divergente")) { erro(res, 409, { erro: "requestId reutilizado com payload divergente" }); return; }
    if (msg.includes("vinculo_ativo_existente") || msg.includes("UNIQUE")) {
      erro(res, 409, { erro: "vinculo_ativo_existente" }); return;
    }
    throw err;
  }
  if (resultado.replay) {
    res.status(200).json({ id: resultado.id, replay: true });
    return;
  }
  await audit(req, "empresa.empregado.admitido", {
    companyId: e.id, employmentId: resultado.id, characterId: personagem.id, cargo: d.cargo,
    salaryCents: d.salaryCents ?? null, periodicidade: d.periodicidade ?? null, npc: ehNpc,
  });
  res.status(201).json({ id: resultado.id });
});

/** PATCH /:id/employees/:empId — alteração contratual ATÔMICA e
 *  prospectiva (cargo+salário+periodicidade numa única escrita).
 *  Vínculo desligado é histórico imutável → 409. */
empresasRouter.patch("/:id/employees/:empId", async (req, res) => {
  const ac = await acessoEmpresa(req, res); if (!ac) return;
  const cid = campanhaId(req);
  const emp = await empregoDaEmpresa(req.params.empId, ac.empresa.id);
  if (!emp) { erro(res, 404, { erro: "Vínculo não encontrado" }); return; }
  if (emp.status !== "ativo") { erro(res, 409, { erro: "vinculo_encerrado" }); return; }
  const b = empregadoPatchSchema.safeParse(req.body ?? {});
  if (!b.success) { erro(res, 400, { erro: "Dados inválidos", detalhes: b.error.issues }); return; }
  const d = b.data;
  // C2 (errata TG 7325655028): gestor NÃO edita campos contratuais do
  // PRÓPRIO vínculo — cargo/salário/periodicidade exigem mestre quando
  // o personagem do vínculo pertence à membership do ator.
  const tocaContrato = d.cargo !== undefined || d.salaryCents !== undefined || d.periodicidade !== undefined;
  if (tocaContrato && ac.membership.role !== "mestre") {
    const [personagem] = await db.select({ membershipId: characters.membershipId })
      .from(characters).where(eq(characters.id, emp.characterId)).limit(1);
    if (personagem?.membershipId === ac.membership.id) {
      erro(res, 403, { erro: "campos_contratuais_exigem_mestre" }); return;
    }
  }
  const novoSalario = d.salaryCents !== undefined ? d.salaryCents : emp.salaryCents;
  const novaPeriod = d.periodicidade !== undefined ? d.periodicidade : emp.periodicidade;
  const incoerente = salarioCoerente(novoSalario, novaPeriod);
  if (incoerente) { erro(res, 400, { erro: incoerente }); return; }
  const novoCargo = d.cargo ?? emp.cargo;
  const mudouPeriod = novaPeriod !== emp.periodicidade;
  try {
    db.transaction((tx) => {
      // P1 (adjudicação 7329526577): periodicidade é o campo estrutural
      // da série — trocar com obrigações geradas (qualquer status:
      // 'cancelada' também ocupa o UNIQUE) corromperia a série →
      // 409 orientando desligar+readmitir. Sem obrigações, a troca é
      // permitida e a régua re-ancora em inicio_mundo_ms=agora (mata o
      // vetor NULL→valor retroativo — D3). Check+update na mesma tx.
      let inicioMundoReset: number | null = null;
      if (mudouPeriod) {
        const temObrigacao = tx.select({ id: payrollObligations.id }).from(payrollObligations)
          .where(eq(payrollObligations.employmentId, emp.id)).limit(1).get();
        if (temObrigacao) throw new Error("periodicidade_travada");
        inicioMundoReset = mundoAgoraNaTx(tx, cid);
      }
      tx.update(employments).set({
        cargo: novoCargo, salaryCents: novoSalario, periodicidade: novaPeriod,
        ...(inicioMundoReset !== null ? { inicioMundoMs: inicioMundoReset } : {}),
        updatedAt: new Date(),
      }).where(eq(employments.id, emp.id)).run();
      auditFolhaNaTx(tx, req.usuario!.id, cid, "empresa.empregado.alterado", {
        companyId: ac.empresa.id, employmentId: emp.id, characterId: emp.characterId,
        antes: { cargo: emp.cargo, salaryCents: emp.salaryCents, periodicidade: emp.periodicidade },
        depois: { cargo: novoCargo, salaryCents: novoSalario, periodicidade: novaPeriod },
      });
    });
  } catch (err) {
    if (String(err).includes("periodicidade_travada")) {
      erro(res, 409, { erro: "periodicidade_travada" }); return;
    }
    throw err;
  }
  res.json({ ok: true });
});


/** POST /:id/employees/:empId/desligar — status→desligado + fim=agora;
 *  cargo/salário/histórico preservados. Idempotente: repetir devolve
 *  replay sem nova auditoria. */
empresasRouter.post("/:id/employees/:empId/desligar", async (req, res) => {
  const ac = await acessoEmpresa(req, res); if (!ac) return;
  const emp = await empregoDaEmpresa(req.params.empId, ac.empresa.id);
  if (!emp) { erro(res, 404, { erro: "Vínculo não encontrado" }); return; }
  if (emp.status === "desligado") { res.json({ ok: true, replay: true }); return; }
  const cid = campanhaId(req);
  // F6d D1/D2: fim_mundo_ms na mesma tx — a geração de folha usa o fim
  // de MUNDO (nunca wall) para o ciclo-fronteira pro-rata.
  db.transaction((tx) => {
    tx.update(employments).set({
      status: "desligado", fim: new Date(), fimMundoMs: mundoAgoraNaTx(tx, cid), updatedAt: new Date(),
    }).where(eq(employments.id, emp.id)).run();
  });
  await audit(req, "empresa.empregado.desligado", {
    companyId: ac.empresa.id, employmentId: emp.id, characterId: emp.characterId,
    cargo: emp.cargo, salaryCents: emp.salaryCents, periodicidade: emp.periodicidade,
  });
  res.json({ ok: true });
});

// ---------- gestores da empresa (vínculo/remoção = MESTRE-only §3) ----------

/** GET /:id/gestores — leitura liberada a gestor da empresa. */
empresasRouter.get("/:id/gestores", async (req, res) => {
  const ac = await acessoEmpresa(req, res); if (!ac) return;
  const lista = await db.select().from(companyManagers).where(eq(companyManagers.companyId, ac.empresa.id));
  res.json({ gestores: lista });
});

/** POST /:id/gestores — somente mestre vincula gestor (§3: ninguém se
 *  autopromove). membershipId deve ser membership ATIVA da campanha. */
empresasRouter.post("/:id/gestores", requirePapel("mestre"), async (req, res) => {
  const cid = campanhaId(req);
  const e = await empresaDaCampanha(req.params.id, cid);
  if (!e) { erro(res, 404, { erro: "Empresa não encontrada" }); return; }
  const b = gestorCreateSchema.safeParse(req.body ?? {});
  if (!b.success) { erro(res, 400, { erro: "Dados inválidos", detalhes: b.error.issues }); return; }
  const [m] = await db.select().from(memberships)
    .where(and(eq(memberships.id, b.data.membershipId), eq(memberships.campaignId, cid))).limit(1);
  if (!m || m.status !== "ativo") { erro(res, 404, { erro: "Membership não encontrada" }); return; }
  const id = crypto.randomUUID();
  try {
    db.insert(companyManagers).values({
      id, companyId: e.id, campaignId: cid, membershipId: m.id, role: b.data.role,
      createdAt: new Date(),
    }).run();
  } catch (err) {
    if (String(err).includes("UNIQUE")) { erro(res, 409, { erro: "gestor_ja_vinculado" }); return; }
    throw err;
  }
  await audit(req, "empresa.gestor.vinculado", { companyId: e.id, membershipId: m.id, role: b.data.role });
  res.status(201).json({ id });
});

/** DELETE /:id/gestores/:membershipId — somente mestre remove gestor. */
empresasRouter.delete("/:id/gestores/:membershipId", requirePapel("mestre"), async (req, res) => {
  const cid = campanhaId(req);
  const e = await empresaDaCampanha(req.params.id, cid);
  if (!e) { erro(res, 404, { erro: "Empresa não encontrada" }); return; }
  const removidos = await db.delete(companyManagers)
    .where(and(eq(companyManagers.companyId, e.id), eq(companyManagers.membershipId, req.params.membershipId)))
    .returning({ id: companyManagers.id });
  if (!removidos.length) { erro(res, 404, { erro: "Gestor não encontrado" }); return; }
  await audit(req, "empresa.gestor.removido", { companyId: e.id, membershipId: req.params.membershipId });
  res.json({ ok: true });
});

// ================= F6c — vagas e candidaturas =================
// Contrato TG 7295866399 + caminhos 7296072821 + adjudicações
// 7295485945/7295595711/7296635518 (GO Dono 7296803143). Gestão via
// acessoEmpresa(); candidatura via candidatoScope() self-scope.
// Aceite = tx atômica tripla com audit via tx (audit() global engole
// exceções — não serve para atomicidade, contrato §4).

type VagaRow = typeof jobOpenings.$inferSelect;
type CandidaturaRow = typeof jobApplications.$inferSelect;

const vagaCreateSchema = z.object({
  cargo: z.string().min(1).max(80),
  category: z.string().trim().max(60).nullable().optional(),
  descricao: z.string().max(4000).nullable().optional(),
  salaryCents: z.number().int().nonnegative().nullable().optional(),
  periodicidade: z.enum(["semanal", "quinzenal", "mensal"]).nullable().optional(),
  requestId: z.string().trim().min(1).max(100).optional(),
});
const vagaPatchSchema = z.object({
  cargo: z.string().min(1).max(80).optional(),
  category: z.string().trim().max(60).nullable().optional(),
  descricao: z.string().max(4000).nullable().optional(),
  salaryCents: z.number().int().nonnegative().nullable().optional(),
  periodicidade: z.enum(["semanal", "quinzenal", "mensal"]).nullable().optional(),
});
const candidaturaCreateSchema = z.object({
  characterId: z.string().min(1),
  requestId: z.string().trim().min(1).max(100).optional(),
});
const recusarSchema = z.object({ motivo: z.string().max(500).optional() });

async function vagaDaEmpresa(vid: string, companyId: string): Promise<VagaRow | null> {
  const [v] = await db.select().from(jobOpenings)
    .where(and(eq(jobOpenings.id, vid), eq(jobOpenings.companyId, companyId))).limit(1);
  return v ?? null;
}

/** Candidatura no escopo da rota: id + vaga + empresa (R2 — prova
 *  opening.companyId===:id; campaignId denormalizado conferido). */
async function candidaturaNoEscopo(aid: string, vid: string, companyId: string, cid: string): Promise<CandidaturaRow | null> {
  const [c] = await db.select().from(jobApplications)
    .where(and(
      eq(jobApplications.id, aid),
      eq(jobApplications.openingId, vid),
      eq(jobApplications.companyId, companyId),
      eq(jobApplications.campaignId, cid),
    )).limit(1);
  return c ?? null;
}

/** Hash canônico do payload+ator — molde hashAdmissao (F6b). Na
 *  candidatura cobre openingId (INTER R8): mesmo requestId em vagas
 *  diferentes → hash divergente → 409. */
function hashCandidatura(atorMembershipId: string, characterId: string, openingId: string): string {
  return createHash("sha256")
    .update(JSON.stringify({ ator: atorMembershipId, characterId, openingId }))
    .digest("hex");
}
function hashVaga(atorMembershipId: string, d: {
  cargo: string; category?: string | null; descricao?: string | null;
  salaryCents?: number | null; periodicidade?: string | null;
}): string {
  return createHash("sha256")
    .update(JSON.stringify({
      ator: atorMembershipId, cargo: d.cargo,
      category: d.category ?? null,
      descricao: d.descricao ?? null,
      salaryCents: d.salaryCents ?? null, periodicidade: d.periodicidade ?? null,
    }))
    .digest("hex");
}

/** Audit DENTRO de tx (contrato §4): audit() global usa db próprio e
 *  engole exceções — o aceite precisa do insert na mesma transação.
 *  Mesmos campos de lib/audit.ts. */
function auditNaTx(tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  actorId: string | undefined, cid: string, action: string, detail: unknown) {
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(),
    actorId: actorId ?? null,
    campaignId: cid,
    guildId: null,
    action,
    detail: detail ?? null,
    createdAt: new Date(),
  }).run();
}

/** Gate do candidato (paths §C): membership já garantida ativa pelo
 *  router; exige role='jogador' (mestre/NPC não se candidatam).
 *  Devolve a membership ou null após responder erro. */
async function candidatoScope(req: Request, res: Response): Promise<MembershipInfo | null> {
  const membership = await getMembership(campanhaId(req), req.usuario!.id);
  if (!membership || membership.status !== "ativo") { erro(res, 403, { erro: "Sem permissão" }); return null; }
  if (membership.role !== "jogador") { erro(res, 403, { erro: "Candidatura restrita a jogadores" }); return null; }
  return membership;
}

// ---------- vagas — lado empresa (acessoEmpresa) ----------

/** GET /:id/vagas — todas as vagas da empresa, todos os status.
 *  Paginação opt-in para manter clientes legados sem parâmetros compatíveis. */
empresasRouter.get("/:id/vagas", async (req, res) => {
  const ac = await acessoEmpresa(req, res); if (!ac) return;
  const pediuPaginacao = req.query.limite !== undefined || req.query.offset !== undefined;
  const pagina = pediuPaginacao ? lerPaginacao(req, res) : null;
  if (pediuPaginacao && !pagina) return;
  let consulta = db.select().from(jobOpenings)
    .where(and(
      eq(jobOpenings.campaignId, campanhaId(req)),
      eq(jobOpenings.companyId, ac.empresa.id),
    ))
    .orderBy(desc(jobOpenings.createdAt), desc(jobOpenings.id));
  if (!pagina) {
    res.json({ vagas: await consulta });
    return;
  }
  const [contagem] = await db.select({ total: sql<number>`count(*)` })
    .from(jobOpenings)
    .where(and(
      eq(jobOpenings.campaignId, campanhaId(req)),
      eq(jobOpenings.companyId, ac.empresa.id),
    ));
  const vagas = await consulta.limit(pagina.limite).offset(pagina.offset);
  const total = contagem?.total ?? 0;
  res.json({
    vagas,
    paginacao: {
      total, limite: pagina.limite, offset: pagina.offset,
      temMais: pagina.offset + vagas.length < total,
    },
  });
});

/** POST /:id/vagas — criar já publicada (status='aberta'). requestId
 *  opcional com mesmo molde de idempotência (replay/divergente). */
empresasRouter.post("/:id/vagas", async (req, res) => {
  const ac = await acessoEmpresa(req, res); if (!ac) return;
  const e = ac.empresa;
  if (empresaExtinta(res, e)) return;
  const b = vagaCreateSchema.safeParse(req.body ?? {});
  if (!b.success) { erro(res, 400, { erro: "Dados inválidos", detalhes: b.error.issues }); return; }
  const d = b.data;
  const incoerente = salarioCoerente(d.salaryCents ?? null, d.periodicidade ?? null);
  if (incoerente) { erro(res, 400, { erro: incoerente }); return; }
  const cid = campanhaId(req);
  const payloadHash = d.requestId ? hashVaga(ac.membership.id, d) : null;
  const agora = new Date();
  let resultado: { id: string; replay: boolean };
  try {
    resultado = db.transaction((tx) => {
      if (d.requestId) {
        const existente = tx.select().from(jobOpenings)
          .where(and(
            eq(jobOpenings.campaignId, cid),
            eq(jobOpenings.companyId, e.id),
            eq(jobOpenings.requestId, d.requestId),
          )).limit(1).get();
        if (existente) {
          if (existente.payloadHash === payloadHash) return { id: existente.id, replay: true };
          throw new Error("requestid_divergente");
        }
      }
      const id = crypto.randomUUID();
      tx.insert(jobOpenings).values({
        id, campaignId: cid, companyId: e.id, cargo: d.cargo,
        category: d.category ?? null, descricao: d.descricao ?? null,
        salaryCents: d.salaryCents ?? null, periodicidade: d.periodicidade ?? null,
        status: "aberta", requestId: d.requestId ?? null, payloadHash,
        createdAt: agora, updatedAt: agora,
      }).run();
      return { id, replay: false };
    });
  } catch (err) {
    const msg = String(err);
    if (msg.includes("requestid_divergente")) { erro(res, 409, { erro: "requestId reutilizado com payload divergente" }); return; }
    if (msg.includes("UNIQUE")) { erro(res, 409, { erro: "requestId reutilizado com payload divergente" }); return; }
    throw err;
  }
  if (resultado.replay) { res.status(200).json({ id: resultado.id, replay: true }); return; }
  await audit(req, "empresa.vaga.criada", {
    companyId: e.id, openingId: resultado.id, cargo: d.cargo,
    category: d.category ?? null,
    salaryCents: d.salaryCents ?? null, periodicidade: d.periodicidade ?? null,
  });
  res.status(201).json({ id: resultado.id });
});

/** PATCH /:id/vagas/:vid — edição prospectiva, somente vaga aberta. */
empresasRouter.patch("/:id/vagas/:vid", async (req, res) => {
  const ac = await acessoEmpresa(req, res); if (!ac) return;
  const vaga = await vagaDaEmpresa(req.params.vid, ac.empresa.id);
  if (!vaga) { erro(res, 404, { erro: "Vaga não encontrada" }); return; }
  if (vaga.status !== "aberta") { erro(res, 409, { erro: "vaga_encerrada" }); return; }
  const b = vagaPatchSchema.safeParse(req.body ?? {});
  if (!b.success) { erro(res, 400, { erro: "Dados inválidos", detalhes: b.error.issues }); return; }
  const d = b.data;
  const novoSalario = d.salaryCents !== undefined ? d.salaryCents : vaga.salaryCents;
  const novaPeriod = d.periodicidade !== undefined ? d.periodicidade : vaga.periodicidade;
  const incoerente = salarioCoerente(novoSalario, novaPeriod);
  if (incoerente) { erro(res, 400, { erro: incoerente }); return; }
  const novoCargo = d.cargo ?? vaga.cargo;
  const novaCategoria = d.category !== undefined ? d.category : vaga.category;
  const novaDescricao = d.descricao !== undefined ? d.descricao : vaga.descricao;
  await db.update(jobOpenings).set({
    cargo: novoCargo, category: novaCategoria, descricao: novaDescricao,
    salaryCents: novoSalario, periodicidade: novaPeriod, updatedAt: new Date(),
  }).where(eq(jobOpenings.id, vaga.id)).run();
  await audit(req, "empresa.vaga.alterada", {
    companyId: ac.empresa.id, openingId: vaga.id,
    antes: { cargo: vaga.cargo, category: vaga.category, descricao: vaga.descricao, salaryCents: vaga.salaryCents, periodicidade: vaga.periodicidade },
    depois: { cargo: novoCargo, category: novaCategoria, descricao: novaDescricao, salaryCents: novoSalario, periodicidade: novaPeriod },
  });
  res.json({ ok: true });
});

/** Fechar/cancelar — tx única: CAS aberta→alvo + encerramento em lote
 *  das pendente (decidido_por=ator). Replay idempotente no mesmo
 *  status; status terminal divergente → 409 vaga_encerrada. */
async function transitarVaga(req: Request, res: Response, alvo: "fechada" | "cancelada") {
  const ac = await acessoEmpresa(req, res); if (!ac) return;
  const vaga = await vagaDaEmpresa(req.params.vid, ac.empresa.id);
  if (!vaga) { erro(res, 404, { erro: "Vaga não encontrada" }); return; }
  if (vaga.status === alvo) { res.json({ ok: true, replay: true }); return; }
  if (vaga.status !== "aberta") { erro(res, 409, { erro: "vaga_encerrada" }); return; }
  const agora = new Date();
  const resultado = db.transaction((tx) => {
    const movidas = tx.update(jobOpenings)
      .set({ status: alvo, updatedAt: agora })
      .where(and(eq(jobOpenings.id, vaga.id), eq(jobOpenings.status, "aberta")))
      .returning({ id: jobOpenings.id }).all();
    if (!movidas.length) throw new Error("vaga_encerrada");
    const encerradas = tx.update(jobApplications)
      .set({ status: "encerrada", decididoEm: agora, decididoPor: ac.membership.id, updatedAt: agora })
      .where(and(eq(jobApplications.openingId, vaga.id), eq(jobApplications.status, "pendente")))
      .returning({ id: jobApplications.id }).all();
    return encerradas.length;
  });
  await audit(req, alvo === "fechada" ? "empresa.vaga.fechada" : "empresa.vaga.cancelada", {
    companyId: ac.empresa.id, openingId: vaga.id, cargo: vaga.cargo,
  });
  if (resultado > 0) {
    await audit(req, "empresa.candidatura.encerrada", {
      companyId: ac.empresa.id, openingId: vaga.id, count: resultado,
    });
  }
  res.json({ ok: true });
}
empresasRouter.post("/:id/vagas/:vid/fechar", async (req, res) => { await transitarVaga(req, res, "fechada"); });
empresasRouter.post("/:id/vagas/:vid/cancelar", async (req, res) => { await transitarVaga(req, res, "cancelada"); });

/** GET /:id/vagas/:vid/candidaturas — candidaturas de uma vaga,
 *  paginadas para evitar carregar filas inteiras. */
empresasRouter.get("/:id/vagas/:vid/candidaturas", async (req, res) => {
  const ac = await acessoEmpresa(req, res); if (!ac) return;
  const vaga = await vagaDaEmpresa(req.params.vid, ac.empresa.id);
  if (!vaga) { erro(res, 404, { erro: "Vaga não encontrada" }); return; }
  const pediuPaginacao = req.query.limite !== undefined || req.query.offset !== undefined;
  const pagina = pediuPaginacao ? lerPaginacao(req, res) : null;
  if (pediuPaginacao && !pagina) return;
  const filtro = and(
    eq(jobApplications.openingId, vaga.id),
    eq(jobApplications.companyId, ac.empresa.id),
  );
  const contagem = pagina
    ? await db.select({ total: sql<number>`count(*)` }).from(jobApplications).where(filtro)
    : undefined;
  let consulta = db.select({
    id: jobApplications.id, status: jobApplications.status,
    motivo: jobApplications.motivo, decididoEm: jobApplications.decididoEm,
    decididoPor: jobApplications.decididoPor, createdAt: jobApplications.createdAt,
    characterId: jobApplications.characterId, characterNome: characters.name,
    membershipId: jobApplications.membershipId,
  }).from(jobApplications)
    .innerJoin(characters, eq(characters.id, jobApplications.characterId))
    .where(filtro)
    .orderBy(desc(jobApplications.createdAt), desc(jobApplications.id));
  const lista = pagina
    ? await consulta.limit(pagina.limite).offset(pagina.offset)
    : await consulta;
  if (!pagina) { res.json({ candidaturas: lista }); return; }
  const total = contagem?.[0]?.total ?? 0;
  res.json({
    candidaturas: lista,
    paginacao: {
      total, limite: pagina.limite, offset: pagina.offset,
      temMais: pagina.offset + lista.length < total,
    },
  });
});

/** GET /:id/candidaturas — candidaturas da empresa, paginadas. */
empresasRouter.get("/:id/candidaturas", async (req, res) => {
  const ac = await acessoEmpresa(req, res); if (!ac) return;
  const pediuPaginacao = req.query.limite !== undefined || req.query.offset !== undefined;
  const pagina = pediuPaginacao ? lerPaginacao(req, res) : null;
  if (pediuPaginacao && !pagina) return;
  const filtro = eq(jobApplications.companyId, ac.empresa.id);
  const contagem = pagina
    ? await db.select({ total: sql<number>`count(*)` }).from(jobApplications).where(filtro)
    : undefined;
  let consulta = db.select({
    id: jobApplications.id, status: jobApplications.status,
    motivo: jobApplications.motivo, decididoEm: jobApplications.decididoEm,
    decididoPor: jobApplications.decididoPor, createdAt: jobApplications.createdAt,
    openingId: jobApplications.openingId, characterId: jobApplications.characterId,
    characterNome: characters.name, cargo: jobOpenings.cargo,
    vagaStatus: jobOpenings.status,
  }).from(jobApplications)
    .innerJoin(characters, eq(characters.id, jobApplications.characterId))
    .innerJoin(jobOpenings, eq(jobOpenings.id, jobApplications.openingId))
    .where(filtro)
    .orderBy(desc(jobApplications.createdAt), desc(jobApplications.id));
  const lista = pagina
    ? await consulta.limit(pagina.limite).offset(pagina.offset)
    : await consulta;
  if (!pagina) { res.json({ candidaturas: lista }); return; }
  const total = contagem?.[0]?.total ?? 0;
  res.json({
    candidaturas: lista,
    paginacao: {
      total, limite: pagina.limite, offset: pagina.offset,
      temMais: pagina.offset + lista.length < total,
    },
  });
});

// ---------- candidatura — lado candidato (candidatoScope self-scope) ----------

/** POST /:id/vagas/:vid/candidaturas — candidatura própria. Vaga deve
 *  estar aberta e empresa não-extinta; personagem do ator aprovado e
 *  não-NPC; membership derivada server-side; idempotência requestId. */
empresasRouter.post("/:id/vagas/:vid/candidaturas", async (req, res) => {
  const cid = campanhaId(req);
  const e = await empresaDaCampanha(req.params.id, cid);
  if (!e) { erro(res, 404, { erro: "Empresa não encontrada" }); return; }
  const membership = await candidatoScope(req, res); if (!membership) return;
  const vaga = await vagaDaEmpresa(req.params.vid, e.id);
  if (!vaga || vaga.campaignId !== cid) { erro(res, 404, { erro: "Vaga não encontrada" }); return; }
  if (empresaExtinta(res, e)) return;
  if (vaga.status !== "aberta") { erro(res, 409, { erro: "vaga_encerrada" }); return; }
  const b = candidaturaCreateSchema.safeParse(req.body ?? {});
  if (!b.success) { erro(res, 400, { erro: "Dados inválidos", detalhes: b.error.issues }); return; }
  const d = b.data;
  const [personagem] = await db.select().from(characters)
    .where(and(eq(characters.id, d.characterId), eq(characters.campaignId, cid))).limit(1);
  if (!personagem) { erro(res, 404, { erro: "Personagem não encontrado" }); return; }
  // Self-scope R1: personagem alheio → 404 (não vazar existência).
  if (personagem.membershipId !== membership.id) { erro(res, 404, { erro: "Personagem não encontrado" }); return; }
  if (personagem.isNpc) { erro(res, 403, { erro: "npc_nao_candidata" }); return; }
  if (personagem.status !== "aprovada") { erro(res, 403, { erro: "personagem_nao_elegivel" }); return; }

  const payloadHash = d.requestId ? hashCandidatura(membership.id, personagem.id, vaga.id) : null;
  const agora = new Date();
  let resultado: { id: string; replay: boolean };
  try {
    resultado = db.transaction((tx) => {
      if (d.requestId) {
        const existente = tx.select().from(jobApplications)
          .where(and(
            eq(jobApplications.campaignId, cid),
            eq(jobApplications.companyId, e.id),
            eq(jobApplications.requestId, d.requestId),
          )).limit(1).get();
        if (existente) {
          if (existente.payloadHash === payloadHash) return { id: existente.id, replay: true };
          throw new Error("requestid_divergente");
        }
      }
      // Guard transacional: candidatura pendente do par já existe?
      const pendente = tx.select({ id: jobApplications.id }).from(jobApplications)
        .where(and(
          eq(jobApplications.openingId, vaga.id),
          eq(jobApplications.characterId, personagem.id),
          eq(jobApplications.status, "pendente"),
        )).limit(1).get();
      if (pendente) throw new Error("candidatura_pendente_existente");
      const id = crypto.randomUUID();
      tx.insert(jobApplications).values({
        id, campaignId: cid, openingId: vaga.id, companyId: e.id,
        characterId: personagem.id, membershipId: membership.id,
        status: "pendente", requestId: d.requestId ?? null, payloadHash,
        createdAt: agora, updatedAt: agora,
      }).run();
      return { id, replay: false };
    });
  } catch (err) {
    const msg = String(err);
    if (msg.includes("requestid_divergente")) { erro(res, 409, { erro: "requestId reutilizado com payload divergente" }); return; }
    if (msg.includes("candidatura_pendente_existente") || msg.includes("UNIQUE")) {
      erro(res, 409, { erro: "candidatura_pendente_existente" }); return;
    }
    throw err;
  }
  if (resultado.replay) { res.status(200).json({ id: resultado.id, replay: true }); return; }
  await audit(req, "empresa.candidatura.criada", {
    companyId: e.id, openingId: vaga.id, applicationId: resultado.id,
    characterId: personagem.id,
  });
  res.status(201).json({ id: resultado.id });
});

/** POST /:id/vagas/:vid/candidaturas/:aid/desistir — só o dono do
 *  personagem (membership AO VIVO, R1). Replay 200 se já desistida
 *  (R6); outros terminais → 409 candidatura_encerrada. */
empresasRouter.post("/:id/vagas/:vid/candidaturas/:aid/desistir", async (req, res) => {
  const cid = campanhaId(req);
  const e = await empresaDaCampanha(req.params.id, cid);
  if (!e) { erro(res, 404, { erro: "Empresa não encontrada" }); return; }
  const membership = await candidatoScope(req, res); if (!membership) return;
  const vaga = await vagaDaEmpresa(req.params.vid, e.id);
  if (!vaga || vaga.campaignId !== cid) { erro(res, 404, { erro: "Vaga não encontrada" }); return; }
  const cand = await candidaturaNoEscopo(req.params.aid, vaga.id, e.id, cid);
  if (!cand) { erro(res, 404, { erro: "Candidatura não encontrada" }); return; }
  // Self-scope: personagem dono deve pertencer ao membership AO VIVO.
  const [dono] = await db.select({ membershipId: characters.membershipId }).from(characters)
    .where(eq(characters.id, cand.characterId)).limit(1);
  if (!dono || dono.membershipId !== membership.id) { erro(res, 404, { erro: "Candidatura não encontrada" }); return; }
  if (cand.status === "desistida") { res.json({ ok: true, replay: true }); return; }
  if (cand.status !== "pendente") { erro(res, 409, { erro: "candidatura_encerrada" }); return; }
  const agora = new Date();
  const movidas = await db.update(jobApplications)
    .set({ status: "desistida", decididoEm: agora, decididoPor: membership.id, updatedAt: agora })
    .where(and(eq(jobApplications.id, cand.id), eq(jobApplications.status, "pendente")))
    .returning({ id: jobApplications.id });
  if (!movidas.length) { erro(res, 409, { erro: "candidatura_encerrada" }); return; }
  await audit(req, "empresa.candidatura.desistida", {
    companyId: e.id, openingId: vaga.id, applicationId: cand.id, characterId: cand.characterId,
  });
  res.json({ ok: true });
});

// ---------- decisão da empresa — aceitar (tx atômica) / recusar ----------

/** POST .../candidaturas/:aid/aceitar — ATOMICIDADE TRIPLA (contrato
 *  §4): CAS pendente + revalidações + INSERT employment (herda
 *  cargo/salário/periodicidade da vaga) + UPDATE candidatura + audit
 *  via tx. Falha em qualquer etapa = rollback integral; candidatura
 *  permanece pendente em vínculo_ativo_existente. */
empresasRouter.post("/:id/vagas/:vid/candidaturas/:aid/aceitar", async (req, res) => {
  const ac = await acessoEmpresa(req, res); if (!ac) return;
  const e = ac.empresa;
  if (empresaExtinta(res, e)) return;
  const cid = campanhaId(req);
  const vaga = await vagaDaEmpresa(req.params.vid, e.id);
  if (!vaga || vaga.campaignId !== cid) { erro(res, 404, { erro: "Vaga não encontrada" }); return; }
  const cand = await candidaturaNoEscopo(req.params.aid, vaga.id, e.id, cid);
  if (!cand) { erro(res, 404, { erro: "Candidatura não encontrada" }); return; }
  if (cand.status !== "pendente") { erro(res, 409, { erro: "candidatura_encerrada" }); return; }

  let employmentId = "";
  try {
    db.transaction((tx) => {
      // CAS pendente — relê dentro da tx (corrida aceitar×desistir).
      const atual = tx.select().from(jobApplications)
        .where(and(eq(jobApplications.id, cand.id), eq(jobApplications.status, "pendente")))
        .limit(1).get();
      if (!atual) throw new Error("candidatura_encerrada");
      // Revalidações na tx (INTER R7 — janela temporal é o vetor real).
      const vagaTx = tx.select().from(jobOpenings).where(eq(jobOpenings.id, vaga.id)).get();
      if (!vagaTx || vagaTx.status !== "aberta") throw new Error("vaga_encerrada");
      const empTx = tx.select().from(companies).where(eq(companies.id, e.id)).get();
      if (!empTx || empTx.status === "extinto") throw new Error("empresa_extinta");
      const personagem = tx.select().from(characters)
        .where(and(eq(characters.id, atual.characterId), eq(characters.campaignId, cid))).get();
      if (!personagem || personagem.status !== "aprovada" || personagem.isNpc) {
        throw new Error("personagem_nao_elegivel");
      }
      if (atual.membershipId) {
        const mem = tx.select().from(memberships).where(eq(memberships.id, atual.membershipId)).get();
        if (!mem || mem.campaignId !== cid || mem.status !== "ativo") {
          throw new Error("membership_inativa");
        }
      }
      // Guard vínculo ativo do par (empresa,personagem) — candidatura
      // permanece pendente (sem efeito parcial no catch).
      const ativo = tx.select({ id: employments.id }).from(employments)
        .where(and(
          eq(employments.companyId, e.id),
          eq(employments.characterId, atual.characterId),
          eq(employments.status, "ativo"),
        )).limit(1).get();
      if (ativo) throw new Error("vinculo_ativo_existente");
      // INSERT employment — herda cargo/salário/periodicidade da vaga.
      employmentId = crypto.randomUUID();
      const agora = new Date();
      tx.insert(employments).values({
        id: employmentId, campaignId: cid, companyId: e.id,
        characterId: atual.characterId, membershipId: atual.membershipId,
        cargo: vaga.cargo, salaryCents: vaga.salaryCents, periodicidade: vaga.periodicidade,
        inicio: agora, status: "ativo",
        // F6d D1 (P2 adjudicação 7329526577): aceite de vaga também
        // ancora a folha no mundo da tx — sem isto os ciclos entre
        // admissão e 1ª geração se perdiam.
        inicioMundoMs: mundoAgoraNaTx(tx, cid),
        createdAt: agora, updatedAt: agora,
      }).run();
      // UPDATE candidatura → aceita (CAS já garantido acima).
      tx.update(jobApplications).set({
        status: "aceita", decididoEm: agora, decididoPor: ac.membership.id, updatedAt: agora,
      }).where(eq(jobApplications.id, atual.id)).run();
      // Audit DENTRO da tx — falha aqui reverte tudo.
      auditNaTx(tx, req.usuario!.id, cid, "empresa.candidatura.aceita", {
        companyId: e.id, openingId: vaga.id, applicationId: atual.id,
        characterId: atual.characterId, employmentId,
        cargo: vaga.cargo, salaryCents: vaga.salaryCents, periodicidade: vaga.periodicidade,
      });
    });
  } catch (err) {
    const msg = String(err);
    if (msg.includes("candidatura_encerrada")) { erro(res, 409, { erro: "candidatura_encerrada" }); return; }
    if (msg.includes("vaga_encerrada")) { erro(res, 409, { erro: "vaga_encerrada" }); return; }
    if (msg.includes("empresa_extinta")) { erro(res, 409, { erro: "empresa_extinta" }); return; }
    if (msg.includes("personagem_nao_elegivel")) { erro(res, 409, { erro: "personagem_nao_elegivel" }); return; }
    if (msg.includes("membership_inativa")) { erro(res, 409, { erro: "membership_inativa" }); return; }
    if (msg.includes("vinculo_ativo_existente") || msg.includes("UNIQUE")) {
      erro(res, 409, { erro: "vinculo_ativo_existente" }); return;
    }
    throw err;
  }
  res.status(201).json({ employmentId });
});

/** POST .../candidaturas/:aid/recusar — CAS pendente→recusada com
 *  motivo opcional ≤500 (persistido na candidatura + audit). */
empresasRouter.post("/:id/vagas/:vid/candidaturas/:aid/recusar", async (req, res) => {
  const ac = await acessoEmpresa(req, res); if (!ac) return;
  const e = ac.empresa;
  if (empresaExtinta(res, e)) return;
  const cid = campanhaId(req);
  const vaga = await vagaDaEmpresa(req.params.vid, e.id);
  if (!vaga || vaga.campaignId !== cid) { erro(res, 404, { erro: "Vaga não encontrada" }); return; }
  const cand = await candidaturaNoEscopo(req.params.aid, vaga.id, e.id, cid);
  if (!cand) { erro(res, 404, { erro: "Candidatura não encontrada" }); return; }
  const b = recusarSchema.safeParse(req.body ?? {});
  if (!b.success) { erro(res, 400, { erro: "Dados inválidos", detalhes: b.error.issues }); return; }
  const agora = new Date();
  const movidas = await db.update(jobApplications)
    .set({
      status: "recusada", motivo: b.data.motivo ?? null,
      decididoEm: agora, decididoPor: ac.membership.id, updatedAt: agora,
    })
    .where(and(eq(jobApplications.id, cand.id), eq(jobApplications.status, "pendente")))
    .returning({ id: jobApplications.id });
  if (!movidas.length) { erro(res, 409, { erro: "candidatura_encerrada" }); return; }
  await audit(req, "empresa.candidatura.recusada", {
    companyId: e.id, openingId: vaga.id, applicationId: cand.id,
    characterId: cand.characterId, motivo: b.data.motivo ?? null,
  });
  res.json({ ok: true });
});

// ---------- folha privada F6d (#411, contrato TG 7328222078 + errata
// 7325655028). Domínio PRIVADO: zero civil_registry_events; trilha só
// audit_logs. Geração lazy de obrigações por ciclo de MUNDO + hook em
// avancarTempoNaTx (campanhas.ts); UNIQUE (employment_id,period_index)
// é a trava anti-dupla-execução. Pagamento = lote atômico: revalidação
// C3 (id+campanha+empresa+status='pendente'), saldo insuficiente aborta
// inteiro (zero pernas parciais), requestId deduplica o settlement. ----

const pagarFolhaSchema = z.object({
  obrigacaoIds: z.array(z.string().min(1)).min(1).max(200),
  requestId: z.string().trim().min(1).max(120).optional(),
});
const cancelarObrigacaoSchema = z.object({
  motivo: z.string().max(500).optional(),
});

type ObrigacaoRow = typeof payrollObligations.$inferSelect;

function auditFolhaNaTx(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], actorId: string | undefined, cid: string, action: string, detail: unknown) {
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: actorId ?? null, campaignId: cid,
    guildId: null, action, detail: detail ?? null, createdAt: new Date(),
  }).run();
}

function hashFolhaLote(companyId: string, obrigacaoIds: string[]): string {
  return createHash("sha256")
    .update(JSON.stringify({ companyId, obrigacaoIds: [...obrigacaoIds].sort() }))
    .digest("hex");
}

/** GET /:id/folha — mestre ou gestor DA empresa. Materializa as
 *  obrigações devidas até o mundo atual (lazy); paginação é opt-in para
 *  preservar o contrato legado sem parâmetros. */
empresasRouter.get("/:id/folha", async (req, res) => {
  const ac = await acessoEmpresa(req, res); if (!ac) return;
  const cid = campanhaId(req);
  const pediuPaginacao = req.query.limite !== undefined || req.query.offset !== undefined;
  const pagina = pediuPaginacao ? lerPaginacao(req, res) : null;
  if (pediuPaginacao && !pagina) return;
  const resultado = await db.transaction((tx) => {
    gerarObrigacoesFolhaNaTx(tx, cid, ac.empresa.id);
    const filtro = and(
      eq(payrollObligations.campaignId, cid),
      eq(payrollObligations.companyId, ac.empresa.id),
    );
    const contagem = pagina
      ? tx.select({ total: sql<number>`count(*)` }).from(payrollObligations).where(filtro).get()
      : undefined;
    let consulta = tx.select().from(payrollObligations).where(filtro)
      .orderBy(
        payrollObligations.periodIndex,
        payrollObligations.createdAt,
        payrollObligations.id,
      );
    const obrigacoes = pagina
      ? consulta.limit(pagina.limite).offset(pagina.offset).all()
      : consulta.all();
    return { obrigacoes, total: contagem?.total ?? 0 };
  });
  if (!pagina) { res.json({ obrigacoes: resultado.obrigacoes }); return; }
  res.json({
    obrigacoes: resultado.obrigacoes,
    paginacao: {
      total: resultado.total,
      limite: pagina.limite,
      offset: pagina.offset,
      temMais: pagina.offset + resultado.obrigacoes.length < resultado.total,
    },
  });
});

/** POST /:id/folha/pagar — liquida um lote de obrigações PENDENTES da
 *  empresa. Duas pernas por obrigação (kind='folha', requestId por
 *  perna `${obrigacaoId}:folha:debito|:credito` — C1). Tudo-ou-nada:
 *  qualquer falha aborta a tx inteira, zero pernas parciais. */
empresasRouter.post("/:id/folha/pagar", async (req, res) => {
  const ac = await acessoEmpresa(req, res); if (!ac) return;
  const e = ac.empresa;
  if (empresaExtinta(res, e)) return;
  const b = pagarFolhaSchema.safeParse(req.body ?? {});
  if (!b.success) { erro(res, 400, { erro: "Dados inválidos", detalhes: b.error.issues }); return; }
  const cid = campanhaId(req);
  const ids = [...new Set(b.data.obrigacaoIds)].sort();
  const requestId = b.data.requestId ?? `folha:auto:${hashFolhaLote(e.id, ids).slice(0, 24)}`;
  const payloadHash = hashFolhaLote(e.id, ids);
  const regras = await carregarRegras(cid);
  const moeda = regras.config.financeiro.moedaPrincipal;

  type Resultado =
    | { replay: true; settlement: typeof payrollSettlements.$inferSelect }
    | { replay: false; settlementId: string; totalCents: number };
  let out: Resultado;
  try {
    out = db.transaction((tx): Resultado => {
      gerarObrigacoesFolhaNaTx(tx, cid, e.id);
      // Replay do lote: mesmo (campanha,empresa,requestId) → devolve o
      // settlement gravado; payload divergente → 409.
      const [existente] = tx.select().from(payrollSettlements)
        .where(and(
          eq(payrollSettlements.campaignId, cid),
          eq(payrollSettlements.companyId, e.id),
          eq(payrollSettlements.requestId, requestId),
        )).limit(1).all();
      if (existente) {
        if (existente.payloadHash !== payloadHash) throw new Error("requestid_divergente");
        return { replay: true, settlement: existente };
      }
      // C3: revalidação do lote DENTRO da tx — cada id precisa ser
      // obrigação desta campanha+empresa com status='pendente'.
      const obrigações = tx.select().from(payrollObligations)
        .where(and(
          eq(payrollObligations.campaignId, cid),
          eq(payrollObligations.companyId, e.id),
          inArray(payrollObligations.id, ids),
          eq(payrollObligations.status, "pendente"),
        )).all();
      if (obrigações.length !== ids.length) throw new Error("obrigacao_invalida");
      const total = obrigações.reduce((s, o) => s + o.amountCents, 0);
      const debito = contaDebitoEmpresaNaTx(tx, cid, e.id);
      if (debito === "sem_conta") throw new Error("sem_conta_empresa");
      if (debito === "ambigua") throw new Error("conta_ambigua");
      // Saldo insuficiente aborta TUDO — zero pernas parciais.
      const debitoTotal = obrigações.reduce((s, o) => s + o.amountCents, 0);
      if (debito.balanceCents < debitoTotal) throw new Error("saldo_insuficiente");
      const mundo = mundoAgoraNaTx(tx, cid);
      const sid = crypto.randomUUID();
      const agora = new Date();
      tx.insert(payrollSettlements).values({
        id: sid, campaignId: cid, companyId: e.id, requestId, payloadHash,
        totalCents: total, obrigacaoIds: ids, paidAtMundoMs: mundo,
        createdBy: ac.membership.id, createdAt: agora,
      }).run();
      for (const o of obrigações) {
        const credito = contaCorrentePersonagemNaTx(tx, cid, o.characterId, moeda);
        if (credito === "conta_ambigua") throw new Error("conta_ambigua");
        pernaFolha(tx, debito.id, cid, {
          kind: "folha", amountCents: -o.amountCents,
          requestId: `${o.id}:folha:debito`,
          counterparty: `Folha ${e.name}`, createdBy: req.usuario!.id,
        });
        pernaFolha(tx, credito.id, cid, {
          kind: "folha", amountCents: o.amountCents,
          requestId: `${o.id}:folha:credito`,
          counterparty: `Folha ${e.name}`,
          description: `Folha ${o.periodicidade} ciclo ${o.periodIndex}`,
          createdBy: req.usuario!.id,
        });
        tx.update(payrollObligations).set({
          status: "paga", paidAtMundoMs: mundo, settlementId: sid, updatedAt: agora,
        }).where(eq(payrollObligations.id, o.id)).run();
      }
      auditFolhaNaTx(tx, req.usuario!.id, cid, "folha.pagar", {
        companyId: e.id, settlementId: sid, requestId,
        totalCents: total, obrigacoes: ids.length, mundoMs: mundo,
      });
      return { replay: false, settlementId: sid, totalCents: total };
    });
  } catch (err) {
    const msg = String(err);
    if (msg.includes("requestid_divergente")) { erro(res, 409, { erro: "requestId reutilizado com payload divergente" }); return; }
    if (msg.includes("obrigacao_invalida")) { erro(res, 409, { erro: "obrigacao_invalida" }); return; }
    if (msg.includes("saldo_insuficiente")) { erro(res, 409, { erro: "saldo_insuficiente" }); return; }
    if (msg.includes("sem_conta_empresa")) { erro(res, 404, { erro: "sem_conta_empresa" }); return; }
    if (msg.includes("conta_ambigua")) { erro(res, 409, { erro: "conta_ambigua" }); return; }
    if (msg.includes("UNIQUE")) { erro(res, 409, { erro: "conflito" }); return; }
    throw err;
  }
  if (out.replay) {
    res.status(200).json({ settlement: { id: out.settlement.id, totalCents: out.settlement.totalCents, replay: true } });
    return;
  }
  res.status(201).json({ settlement: { id: out.settlementId, totalCents: out.totalCents, replay: false } });
});

/** POST /:id/folha/obrigacoes/:oid/cancelar — cancela obrigação
 *  PENDENTE (correção de lançamento). Idempotente por CAS; pagar uma
 *  cancelada → 409 via revalidação C3. */
empresasRouter.post("/:id/folha/obrigacoes/:oid/cancelar", async (req, res) => {
  const ac = await acessoEmpresa(req, res); if (!ac) return;
  const e = ac.empresa;
  const b = cancelarObrigacaoSchema.safeParse(req.body ?? {});
  if (!b.success) { erro(res, 400, { erro: "Dados inválidos", detalhes: b.error.issues }); return; }
  const cid = campanhaId(req);
  try {
    db.transaction((tx) => {
      gerarObrigacoesFolhaNaTx(tx, cid, e.id);
      const cas = tx.update(payrollObligations)
        .set({ status: "cancelada", updatedAt: new Date() })
        .where(and(
          eq(payrollObligations.id, req.params.oid),
          eq(payrollObligations.campaignId, cid),
          eq(payrollObligations.companyId, e.id),
          eq(payrollObligations.status, "pendente"),
        )).run();
      if (cas.changes === 0) {
        const [existe] = tx.select({ id: payrollObligations.id }).from(payrollObligations)
          .where(and(
            eq(payrollObligations.id, req.params.oid),
            eq(payrollObligations.campaignId, cid),
            eq(payrollObligations.companyId, e.id),
          )).limit(1).all();
        throw new Error(existe ? "obrigacao_invalida" : "obrigacao_inexistente");
      }
      auditFolhaNaTx(tx, req.usuario!.id, cid, "folha.cancelar", {
        companyId: e.id, obrigacaoId: req.params.oid, motivo: b.data.motivo ?? null,
      });
    });
  } catch (err) {
    const msg = String(err);
    if (msg.includes("obrigacao_invalida")) { erro(res, 409, { erro: "obrigacao_invalida" }); return; }
    if (msg.includes("obrigacao_inexistente")) { erro(res, 404, { erro: "obrigacao_inexistente" }); return; }
    throw err;
  }
  res.json({ ok: true });
});
