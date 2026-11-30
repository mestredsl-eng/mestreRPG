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
import { and, eq, inArray, or } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  campaigns, characters, companies, companyManagers, employments,
  financialAccounts, memberships, moneyTransactions, shops,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { getMembership, requirePapel, type MembershipInfo } from "../lib/permissoes.js";
import { carregarRegras } from "../lib/regras.js";
import { audit } from "../lib/audit.js";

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

type EmpresaRow = typeof companies.$inferSelect;
type ContaRow = typeof financialAccounts.$inferSelect;

async function empresaDaCampanha(companyId: string, cid: string): Promise<EmpresaRow | null> {
  const [e] = await db.select().from(companies)
    .where(and(eq(companies.id, companyId), eq(companies.campaignId, cid))).limit(1);
  return e ?? null;
}

/** Titular único por conta: exatamente um de characterId|shopId|companyId. */
function titularUnico(c: { characterId: string | null; shopId: string | null; companyId: string | null }) {
  return [c.characterId, c.shopId, c.companyId].filter((x) => x !== null).length === 1;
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
      const campos = (c: ContaRow) => ({ characterId: c.characterId, shopId: c.shopId, companyId: c.companyId });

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
        payloadHash, createdAt: agora, updatedAt: agora,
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
  const emp = await empregoDaEmpresa(req.params.empId, ac.empresa.id);
  if (!emp) { erro(res, 404, { erro: "Vínculo não encontrado" }); return; }
  if (emp.status !== "ativo") { erro(res, 409, { erro: "vinculo_encerrado" }); return; }
  const b = empregadoPatchSchema.safeParse(req.body ?? {});
  if (!b.success) { erro(res, 400, { erro: "Dados inválidos", detalhes: b.error.issues }); return; }
  const d = b.data;
  const novoSalario = d.salaryCents !== undefined ? d.salaryCents : emp.salaryCents;
  const novaPeriod = d.periodicidade !== undefined ? d.periodicidade : emp.periodicidade;
  const incoerente = salarioCoerente(novoSalario, novaPeriod);
  if (incoerente) { erro(res, 400, { erro: incoerente }); return; }
  const novoCargo = d.cargo ?? emp.cargo;
  await db.update(employments).set({
    cargo: novoCargo, salaryCents: novoSalario, periodicidade: novaPeriod, updatedAt: new Date(),
  }).where(eq(employments.id, emp.id)).run();
  await audit(req, "empresa.empregado.alterado", {
    companyId: ac.empresa.id, employmentId: emp.id, characterId: emp.characterId,
    antes: { cargo: emp.cargo, salaryCents: emp.salaryCents, periodicidade: emp.periodicidade },
    depois: { cargo: novoCargo, salaryCents: novoSalario, periodicidade: novaPeriod },
  });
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
  await db.update(employments).set({ status: "desligado", fim: new Date(), updatedAt: new Date() })
    .where(eq(employments.id, emp.id)).run();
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
