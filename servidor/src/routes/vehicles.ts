// D1 (#286, contrato TG 07:14): rotas do domínio veicular comercial.
// Montado em /api/campaigns/:campaignId/vehicles e /vehicle-rentals.
// Tudo NaTx: dono polimórfico validado (nunca owner declarado pelo
// cliente), ledger via pernaFolha, requestId idempotente, evento
// civil veiculo.* — abastecimento/venda/manutenção/estacionamento/
// locação. Conclusão de viagem (km+combustível) fica no hook do NAV.
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  auditLogs, characters, companies, companyManagers, financialAccounts, itemTemplates,
  moneyTransactions, shopOffers, shops, vehicleRentals, vehicles,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel, type MembershipInfo } from "../lib/permissoes.js";
import { registrarEventoCivil } from "../lib/civil-organs.js";
import { mundoAgoraNaTx } from "../lib/relogio-mundo.js";
import {
  cobrarNaTx, contaRecebedoraNaTx, donoVeiculoNaTx, fuelLevelNaTx,
  fuelTankNaTx, gestorVeiculoNaTx, locacaoVigenteNaTx, locatarioAtualNaTx,
  usuarioVeiculoNaTx,
  type ContaRow, type VehicleRow,
} from "../lib/vehicles.js";
import { contaCorrentePersonagemNaTx, pernaFolha } from "../lib/folha.js";
import { ofertaVencidaEmMundo } from "../lib/estoque-lojas.js";

const db = getDb();
export const vehiclesRouter = Router({ mergeParams: true });
export const vehicleRentalsRouter = Router({ mergeParams: true });
vehiclesRouter.use(requireAuth);
vehicleRentalsRouter.use(requireAuth);

const cid = (req: Request) => req.params.campaignId as string;
const erro = (res: Response, status: number, mensagem: string) => res.status(status).json({ erro: mensagem });
const isMestre = (req: Request) => req.membership?.role === "mestre";
const HORA_MUNDO_MS = 3600000;
const DIA_MUNDO_MS = 24 * HORA_MUNDO_MS;

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

function auditNaTx(tx: Tx, actorId: string | undefined, campaignId: string, action: string, detail: unknown) {
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: actorId ?? null, campaignId,
    guildId: null, action, detail: detail ?? null, createdAt: new Date(),
  }).run();
}
function hashPartes(ator: string, partes: Record<string, unknown>): string {
  return createHash("sha256").update(JSON.stringify({ ator, ...partes })).digest("hex");
}
function throwStatus(msg: string, status: number): never {
  throw Object.assign(new Error(msg), { status });
}

function veiculoJson(v: VehicleRow, locacao?: { id: string; locatarioCharacterId: string; fimMundoMs: number } | null) {
  const d = (v.data ?? {}) as Record<string, unknown>;
  const dono = donoVeiculoNaTx(v);
  return {
    id: v.id, name: v.name, kind: v.kind, brand: v.brand, model: v.model,
    year: v.year, plate: v.plate, ownership: v.ownership,
    ownerType: dono?.tipo ?? null, ownerId: dono?.id ?? null,
    characterId: v.characterId,
    fuelLevel: fuelLevelNaTx(v), fuelTank: fuelTankNaTx(v),
    km: typeof d.km === "number" ? d.km : 0,
    estado: d.estado ?? {},
    locatarioAtual: locatarioAtualNaTx(v),
    estacionado: d.estacionamento ?? null,
    locacao: locacao ?? null,
    createdAt: v.createdAt, updatedAt: v.updatedAt,
  };
}
function rentalJson(r: typeof vehicleRentals.$inferSelect) {
  return {
    id: r.id, vehicleId: r.vehicleId, locadoraCompanyId: r.locadoraCompanyId,
    locatarioCharacterId: r.locatarioCharacterId,
    inicioMundoMs: r.inicioMundoMs, fimMundoMs: r.fimMundoMs,
    diariaCents: r.diariaCents, caucaoCents: r.caucaoCents, status: r.status,
    kmRetirada: r.kmRetirada, createdAt: r.createdAt, updatedAt: r.updatedAt,
    avariasPendentesCents: typeof (r.data as Record<string, unknown> | null)?.avarias_pendentes_cents === "number"
      ? (r.data as Record<string, unknown>).avarias_pendentes_cents : 0,
  };
}

async function carregarVeiculo(campaignId: string, id: string): Promise<VehicleRow | null> {
  return (await db.select().from(vehicles)
    .where(and(eq(vehicles.id, id), eq(vehicles.campaignId, campaignId))).limit(1))[0] ?? null;
}

/** Conta do pagador pela entidade que usa/paga: locatário vigente
 *  tem prioridade (é quem está dirigindo); senão o dono. */
function pagadorDoVeiculoNaTx(
  tx: Tx, campaignId: string, v: VehicleRow,
): { characterId?: string; companyId?: string } | "sem_pagador" {
  const loc = locatarioAtualNaTx(v);
  const dono = donoVeiculoNaTx(v);
  if (loc) return { characterId: loc };
  if (!dono) return "sem_pagador";
  return dono.tipo === "personagem" ? { characterId: dono.id } : { companyId: dono.id };
}

/** Idempotência das operações veiculares: a perna `${requestId}:out`
 *  é UNIQUE por campanha — se já existe, a operação foi aplicada;
 *  devolve true para o caller responder replay. */
function replayFinanceiroNaTx(tx: Tx, campaignId: string, requestId: string | undefined): boolean {
  if (!requestId) return false;
  return !!tx.select({ id: moneyTransactions.id }).from(moneyTransactions)
    .where(and(eq(moneyTransactions.campaignId, campaignId),
      eq(moneyTransactions.requestId, `${requestId}:out`))).limit(1).all()[0];
}

/** Resolve a conta do PAGADOR (P2-5 TG #477): `contaId` informado
 *  desambigua — deve existir na campanha e pertencer ao titular;
 *  senão cai no resolvedor canônico (conta ambígua → 409). */
function resolverContaPagadorNaTx(
  tx: Tx, campaignId: string,
  titular: { characterId?: string; companyId?: string }, contaId?: string,
): ContaRow {
  if (contaId) {
    const [c] = tx.select().from(financialAccounts)
      .where(and(eq(financialAccounts.id, contaId), eq(financialAccounts.campaignId, campaignId)))
      .limit(1).all();
    const pertence = !!c && (titular.characterId
      ? c.characterId === titular.characterId
      : c.companyId === titular.companyId);
    if (!pertence) throwStatus("conta_invalida", 404);
    return c;
  }
  const r = titular.characterId
    ? contaCorrentePersonagemNaTx(tx, campaignId, titular.characterId)
    : contaRecebedoraNaTx(tx, campaignId, { companyId: titular.companyId, nome: "Conta da empresa" });
  if (typeof r === "string") {
    throwStatus(r === "ambigua" ? "conta_ambigua" : "sem_conta", r === "ambigua" ? 409 : 422);
  }
  return r;
}

/** Estorno direto (sem gate de saldo do pagador — padrão F1):
 *  debita `de` e credita `para` com pernas requestId-sufixed. */
function estornarNaTx(
  tx: Tx, campaignId: string, contaDe: ContaRow, contaPara: ContaRow,
  amountCents: number, requestIdBase: string, kind: string, createdBy?: string | null,
) {
  if (amountCents <= 0) return;
  pernaFolha(tx, contaDe.id, campaignId, {
    kind, amountCents: -amountCents, requestId: `${requestIdBase}:estorno:de`,
    counterparty: contaPara.name, createdBy: createdBy ?? null,
  });
  pernaFolha(tx, contaPara.id, campaignId, {
    kind, amountCents, requestId: `${requestIdBase}:estorno:para`,
    counterparty: contaDe.name, createdBy: createdBy ?? null,
  });
}

// ---------------- listagem ----------------

vehiclesRouter.get("/", requirePapel("mestre", "jogador", "espectador"), async (req, res) => {
  const campaignId = cid(req);
  let rows = await db.select().from(vehicles).where(eq(vehicles.campaignId, campaignId)).all();
  const locacoes = await db.select().from(vehicleRentals)
    .where(eq(vehicleRentals.campaignId, campaignId)).all();
  const locPorVeiculo = new Map<string, typeof vehicleRentals.$inferSelect>();
  for (const r of locacoes) if (r.status === "ativa") locPorVeiculo.set(r.vehicleId, r);
  if (!isMestre(req)) {
    const m = req.membership!;
    const meusChars = (await db.select({ id: characters.id }).from(characters)
      .where(and(eq(characters.campaignId, campaignId), eq(characters.membershipId, m.id))).all()).map((r) => r.id);
    const minhasEmps = (await db.select({ companyId: companyManagers.companyId }).from(companyManagers)
      .where(and(eq(companyManagers.campaignId, campaignId), eq(companyManagers.membershipId, m.id))).all()).map((r) => r.companyId);
    rows = rows.filter((v) => {
      const dono = donoVeiculoNaTx(v);
      if (dono?.tipo === "personagem" && meusChars.includes(dono.id)) return true;
      if (dono?.tipo === "empresa" && minhasEmps.includes(dono.id)) return true;
      if (locatarioAtualNaTx(v) && meusChars.includes(locatarioAtualNaTx(v)!)) return true;
      return false;
    });
  }
  res.json({ veiculos: rows.map((v) => {
    const loc = locPorVeiculo.get(v.id);
    return veiculoJson(v, loc ? { id: loc.id, locatarioCharacterId: loc.locatarioCharacterId, fimMundoMs: loc.fimMundoMs } : null);
  }) });
});

// ---------------- abastecimento (D1-a) ----------------

const abastecerSchema = z.object({
  litros: z.number().int().positive().max(1000),
  postoId: z.string().min(1).optional(),
  contaId: z.string().min(1).optional(),
  requestId: z.string().trim().min(8).max(100).optional(),
}).strict();

vehiclesRouter.post("/:id/abastecer", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = abastecerSchema.safeParse(req.body);
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  const membership = req.membership!;
  try {
    const out = db.transaction((tx) => {
      if (replayFinanceiroNaTx(tx, campaignId, d.requestId)) {
        const v0 = tx.select().from(vehicles)
          .where(and(eq(vehicles.id, req.params.id), eq(vehicles.campaignId, campaignId))).get();
        if (v0) return { veiculo: v0, replay: true };
      }
      const v = tx.select().from(vehicles)
        .where(and(eq(vehicles.id, req.params.id), eq(vehicles.campaignId, campaignId))).get();
      if (!v) throwStatus("veiculo_inexistente", 404);
      // quem abastece: dono/gestor OU locatário vigente (quem dirige paga)
      const ehGestor = gestorVeiculoNaTx(tx, campaignId, membership, v);
      const ehLocatario = usuarioVeiculoNaTx(tx, campaignId, membership, v) && !ehGestor;
      if (!ehGestor && !ehLocatario) throwStatus("sem_titularidade", 403);
      const nivel = fuelLevelNaTx(v);
      const espaco = fuelTankNaTx(v) - nivel;
      if (espaco <= 0) throwStatus("tanque_cheio", 409);
      const litros = Math.min(d.litros, Math.floor(espaco));
      if (litros <= 0) throwStatus("tanque_cheio", 409);
      // P2-1 TG #477: ofertas vencidas (E1 validade_mundo_ms) são
      // invendáveis; ORDER BY estável torna "primeiro posto" determinístico.
      const mundo = mundoAgoraNaTx(tx, campaignId);
      const ofertas = tx.select({ o: shopOffers, shopName: shops.name, shopId: shopOffers.shopId })
        .from(shopOffers).innerJoin(shops, eq(shopOffers.shopId, shops.id))
        .innerJoin(itemTemplates, eq(shopOffers.itemTemplateId, itemTemplates.id))
        .where(and(eq(shopOffers.campaignId, campaignId), eq(shopOffers.isActive, true),
          eq(itemTemplates.category, "combustivel")))
        .orderBy(shopOffers.shopId, shopOffers.createdAt).all()
        .filter((r) => !ofertaVencidaEmMundo(r.o.data, mundo));
      const alvo = d.postoId
        ? ofertas.find((r) => r.o.shopId === d.postoId)
        : ofertas[0];
      if (!alvo) throwStatus(d.postoId ? "combustivel_indisponivel" : "posto_nao_encontrado", 404);
      const total = alvo.o.priceCents * litros;
      // pagador: locatário vigente > dono (uso — quem dirige paga);
      // contaId do cliente desambigua contas do titular (P2-5 TG)
      const pagTitular = pagadorDoVeiculoNaTx(tx, campaignId, v);
      if (pagTitular === "sem_pagador") throwStatus("sem_pagador", 422);
      const pag = resolverContaPagadorNaTx(tx, campaignId, pagTitular, d.contaId);
      const rec = contaRecebedoraNaTx(tx, campaignId, { shopId: alvo.o.shopId, nome: alvo.shopName });
      if (typeof rec === "string") throwStatus("conta_destino_invalida", 422);
      const reqBase = d.requestId ?? `abastec:${v.id}:${crypto.randomUUID()}`;
      cobrarNaTx(tx, campaignId, pag, rec, total, reqBase, "abastecimento", req.usuario!.id);
      // estoque finito do combustível decrementa (litros inteiros)
      if (alvo.o.stockQty != null) {
        const rest = alvo.o.stockQty - litros;
        if (rest < 0) throwStatus("combustivel_insuficiente", 422);
        tx.update(shopOffers).set({ stockQty: rest, updatedAt: new Date() })
          .where(eq(shopOffers.id, alvo.o.id)).run();
      }
      const dd = (v.data ?? {}) as Record<string, unknown>;
      tx.update(vehicles).set({
        data: { ...dd, fuel_level: nivel + litros }, updatedAt: new Date(),
      }).where(eq(vehicles.id, v.id)).run();
      auditNaTx(tx, req.usuario!.id, campaignId, "veiculo.abastecido",
        { veiculoId: v.id, litros, totalCents: total, postoId: alvo.o.shopId });
      const [atual] = tx.select().from(vehicles).where(eq(vehicles.id, v.id)).all();
      return { veiculo: atual, replay: false };
    });
    res.json({ veiculo: veiculoJson(out.veiculo), ...(out.replay ? { replay: true } : {}) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 403) return erro(res, 403, msg);
    if (s === 404) return erro(res, 404, msg);
    if (s === 409) return erro(res, 409, msg);
    if (s === 422) return erro(res, 422, msg);
    throw e;
  }
});

// ---------------- venda (D1-b) ----------------

const venderSchema = z.object({
  compradorTipo: z.enum(["personagem", "empresa"]),
  compradorId: z.string().min(1),
  precoCentavos: z.number().int().positive(),
  contaId: z.string().min(1).optional(),
  requestId: z.string().trim().min(8).max(100).optional(),
}).strict();

vehiclesRouter.post("/:id/vender", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = venderSchema.safeParse(req.body);
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  const membership = req.membership!;
  try {
    const out = db.transaction((tx) => {
      if (replayFinanceiroNaTx(tx, campaignId, d.requestId)) {
        const v0 = tx.select().from(vehicles)
          .where(and(eq(vehicles.id, req.params.id), eq(vehicles.campaignId, campaignId))).get();
        if (v0) return { veiculo: v0, replay: true };
      }
      const v = tx.select().from(vehicles)
        .where(and(eq(vehicles.id, req.params.id), eq(vehicles.campaignId, campaignId))).get();
      if (!v) throwStatus("veiculo_inexistente", 404);
      if (!gestorVeiculoNaTx(tx, campaignId, membership, v)) throwStatus("sem_titularidade", 403);
      // P1-2 TG #477: venda debita a conta do COMPRADOR — jogador não
      // pode forçar débito de terceiro (nem self-dealing). MVP:
      // venda é operação do mestre; fluxo anúncio→aceite fica para
      // evolução (mesma solução prescrita para locação P1-1).
      if (!isMestre(req)) throwStatus("venda_requer_mestre", 403);
      if (locacaoVigenteNaTx(tx, campaignId, v.id)) throwStatus("veiculo_locado", 409);
      const dono = donoVeiculoNaTx(v);
      if (!dono) throwStatus("veiculo_sem_dono", 409);
      // comprador existe e difere do dono atual
      if (d.compradorTipo === "personagem") {
        const [ch] = tx.select({ id: characters.id, isNpc: characters.isNpc }).from(characters)
          .where(and(eq(characters.id, d.compradorId), eq(characters.campaignId, campaignId))).limit(1).all();
        if (!ch || ch.isNpc) throwStatus("comprador_inexistente", 404);
      } else {
        const [e] = tx.select({ id: companies.id }).from(companies)
          .where(and(eq(companies.id, d.compradorId), eq(companies.campaignId, campaignId))).limit(1).all();
        if (!e) throwStatus("comprador_inexistente", 404);
      }
      if (dono.tipo === d.compradorTipo && dono.id === d.compradorId) throwStatus("ja_proprietario", 409);
      // contas: pagador = comprador; recebedor = dono atual
      const pagTitular = d.compradorTipo === "personagem"
        ? { characterId: d.compradorId } : { companyId: d.compradorId };
      const pag = resolverContaPagadorNaTx(tx, campaignId, pagTitular, d.contaId);
      const rec = dono.tipo === "personagem"
        ? contaCorrentePersonagemNaTx(tx, campaignId, dono.id)
        : contaRecebedoraNaTx(tx, campaignId, { companyId: dono.id, nome: "Conta da empresa" });
      if (typeof rec === "string") throwStatus("conta_recebedora_invalida", 422);
      const reqBase = d.requestId ?? `venda:${v.id}:${crypto.randomUUID()}`;
      cobrarNaTx(tx, campaignId, pag, rec, d.precoCentavos, reqBase, "venda_veiculo", req.usuario!.id);
      // CAS na troca de dono — duas vendas concorrentes: só 1 vence
      const novoCharacterId = d.compradorTipo === "personagem" ? d.compradorId : null;
      const upd = tx.update(vehicles).set({
        ownerType: d.compradorTipo, ownerId: d.compradorId,
        characterId: novoCharacterId, updatedAt: new Date(),
        data: { ...((v.data ?? {}) as Record<string, unknown>), locatario_atual: null },
      }).where(and(
        eq(vehicles.id, v.id), eq(vehicles.campaignId, campaignId),
        v.ownerType === "empresa"
          ? and(eq(vehicles.ownerType, "empresa"), eq(vehicles.ownerId, v.ownerId ?? ""))
          : and(eq(vehicles.characterId, v.characterId ?? "")),
      )).run();
      if (upd.changes !== 1) throwStatus("venda_concorrente", 409);
      registrarEventoCivil(tx, {
        campaignId, atorId: req.usuario!.id,
        acao: "veiculo.vendido", entidade: "vehicle", entidadeId: v.id,
        antes: { ownerType: dono.tipo, ownerId: dono.id },
        depois: { ownerType: d.compradorTipo, ownerId: d.compradorId,
          precoCentavos: d.precoCentavos, plate: v.plate },
      });
      auditNaTx(tx, req.usuario!.id, campaignId, "veiculo.vendido",
        { veiculoId: v.id, de: dono, para: { tipo: d.compradorTipo, id: d.compradorId }, precoCentavos: d.precoCentavos });
      const [atual] = tx.select().from(vehicles).where(eq(vehicles.id, v.id)).all();
      return { veiculo: atual, replay: false };
    });
    res.json({ veiculo: veiculoJson(out.veiculo), ...(out.replay ? { replay: true } : {}) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 403) return erro(res, 403, msg);
    if (s === 404) return erro(res, 404, msg);
    if (s === 409) return erro(res, 409, msg);
    if (s === 422) return erro(res, 422, msg);
    throw e;
  }
});

// ---------------- manutenção (D1-c) ----------------

const manutencaoSchema = z.object({
  oficinaId: z.string().min(1).optional(),
  componentes: z.array(z.string().trim().min(1).max(60)).min(1).max(20),
  custoCentavos: z.number().int().nonnegative().default(0),
  requestId: z.string().trim().min(8).max(100).optional(),
}).strict();

vehiclesRouter.post("/:id/manutencao", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = manutencaoSchema.safeParse(req.body);
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  const membership = req.membership!;
  try {
    const out = db.transaction((tx) => {
      if (replayFinanceiroNaTx(tx, campaignId, d.requestId)) {
        const v0 = tx.select().from(vehicles)
          .where(and(eq(vehicles.id, req.params.id), eq(vehicles.campaignId, campaignId))).get();
        if (v0) return { veiculo: v0, replay: true };
      }
      const v = tx.select().from(vehicles)
        .where(and(eq(vehicles.id, req.params.id), eq(vehicles.campaignId, campaignId))).get();
      if (!v) throwStatus("veiculo_inexistente", 404);
      if (!gestorVeiculoNaTx(tx, campaignId, membership, v)) throwStatus("sem_titularidade", 403);
      const dd = (v.data ?? {}) as Record<string, unknown>;
      const estado = { ...((dd.estado ?? {}) as Record<string, number>) };
      for (const comp of d.componentes) estado[comp] = 100;
      if (d.custoCentavos > 0) {
        if (!d.oficinaId) throwStatus("oficina_obrigatoria", 400);
        const [oficina] = tx.select().from(shops)
          .where(and(eq(shops.id, d.oficinaId), eq(shops.campaignId, campaignId))).limit(1).all();
        if (!oficina) throwStatus("oficina_inexistente", 404);
        // P2-2 TG #477: manutenção é custo do DONO (desgaste do bem),
        // nunca do locatário — locatário paga só avarias na devolução.
        const dono = donoVeiculoNaTx(v);
        if (!dono) throwStatus("veiculo_sem_dono", 422);
        const pag = resolverContaPagadorNaTx(tx, campaignId,
          dono.tipo === "personagem" ? { characterId: dono.id } : { companyId: dono.id });
        const rec = contaRecebedoraNaTx(tx, campaignId, { shopId: oficina.id, nome: oficina.name });
        if (typeof rec === "string") throwStatus("conta_destino_invalida", 422);
        const reqBase = d.requestId ?? `manut:${v.id}:${crypto.randomUUID()}`;
        cobrarNaTx(tx, campaignId, pag, rec, d.custoCentavos, reqBase, "manutencao_veiculo", req.usuario!.id);
      }
      tx.update(vehicles).set({
        data: { ...dd, estado }, updatedAt: new Date(),
      }).where(eq(vehicles.id, v.id)).run();
      auditNaTx(tx, req.usuario!.id, campaignId, "veiculo.manutencao",
        { veiculoId: v.id, componentes: d.componentes, custoCentavos: d.custoCentavos, oficinaId: d.oficinaId ?? null });
      const [atual] = tx.select().from(vehicles).where(eq(vehicles.id, v.id)).all();
      return { veiculo: atual, replay: false };
    });
    res.json({ veiculo: veiculoJson(out.veiculo), ...(out.replay ? { replay: true } : {}) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 403) return erro(res, 403, msg);
    if (s === 404) return erro(res, 404, msg);
    if (s === 409) return erro(res, 409, msg);
    if (s === 400) return erro(res, 400, msg);
    if (s === 422) return erro(res, 422, msg);
    throw e;
  }
});

// ---------------- estacionamento (D1-e) ----------------

const estacionarSchema = z.object({
  shopId: z.string().min(1),
  periodoHoras: z.number().int().min(1).max(24 * 30),
  contaId: z.string().min(1).optional(),
  requestId: z.string().trim().min(8).max(100).optional(),
}).strict();

vehiclesRouter.post("/:id/estacionar", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = estacionarSchema.safeParse(req.body);
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  const membership = req.membership!;
  try {
    const out = db.transaction((tx) => {
      if (replayFinanceiroNaTx(tx, campaignId, d.requestId)) {
        const v0 = tx.select().from(vehicles)
          .where(and(eq(vehicles.id, req.params.id), eq(vehicles.campaignId, campaignId))).get();
        if (v0) return { veiculo: v0, replay: true };
      }
      const v = tx.select().from(vehicles)
        .where(and(eq(vehicles.id, req.params.id), eq(vehicles.campaignId, campaignId))).get();
      if (!v) throwStatus("veiculo_inexistente", 404);
      if (!usuarioVeiculoNaTx(tx, campaignId, membership, v)) throwStatus("sem_titularidade", 403);
      const [shop] = tx.select().from(shops)
        .where(and(eq(shops.id, d.shopId), eq(shops.campaignId, campaignId))).limit(1).all();
      if (!shop) throwStatus("estacionamento_inexistente", 404);
      const sd = (shop.data ?? {}) as Record<string, unknown>;
      const tarifa = typeof sd.tarifa_hora_cents === "number" ? sd.tarifa_hora_cents : null;
      if (tarifa == null || tarifa <= 0) throwStatus("tarifa_nao_configurada", 409);
      const dd = (v.data ?? {}) as Record<string, unknown>;
      if (dd.estacionamento) throwStatus("ja_estacionado", 409);
      const custo = tarifa * d.periodoHoras;
      const pagTitular = pagadorDoVeiculoNaTx(tx, campaignId, v);
      if (pagTitular === "sem_pagador") throwStatus("sem_pagador", 422);
      const pag = resolverContaPagadorNaTx(tx, campaignId, pagTitular, d.contaId);
      const rec = contaRecebedoraNaTx(tx, campaignId, { shopId: shop.id, nome: shop.name });
      if (typeof rec === "string") throwStatus("conta_destino_invalida", 422);
      const mundo = mundoAgoraNaTx(tx, campaignId);
      const reqBase = d.requestId ?? `estac:${v.id}:${crypto.randomUUID()}`;
      cobrarNaTx(tx, campaignId, pag, rec, custo, reqBase, "estacionamento", req.usuario!.id);
      const estacionamento = {
        shopId: shop.id, ate_mundo_ms: mundo + d.periodoHoras * HORA_MUNDO_MS,
        custoCents: custo, cobradoEm: mundo,
      };
      tx.update(vehicles).set({
        data: { ...dd, estacionamento }, updatedAt: new Date(),
      }).where(eq(vehicles.id, v.id)).run();
      auditNaTx(tx, req.usuario!.id, campaignId, "veiculo.estacionado",
        { veiculoId: v.id, shopId: shop.id, periodoHoras: d.periodoHoras, custoCents: custo });
      const [atual] = tx.select().from(vehicles).where(eq(vehicles.id, v.id)).all();
      return { veiculo: atual, replay: false };
    });
    res.json({ veiculo: veiculoJson(out.veiculo), ...(out.replay ? { replay: true } : {}) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 403) return erro(res, 403, msg);
    if (s === 404) return erro(res, 404, msg);
    if (s === 409) return erro(res, 409, msg);
    if (s === 422) return erro(res, 422, msg);
    throw e;
  }
});

vehiclesRouter.post("/:id/retirar", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const membership = req.membership!;
  try {
    const out = db.transaction((tx) => {
      const v = tx.select().from(vehicles)
        .where(and(eq(vehicles.id, req.params.id), eq(vehicles.campaignId, campaignId))).get();
      if (!v) throwStatus("veiculo_inexistente", 404);
      if (!usuarioVeiculoNaTx(tx, campaignId, membership, v)) throwStatus("sem_titularidade", 403);
      const dd = (v.data ?? {}) as Record<string, unknown>;
      if (!dd.estacionamento) throwStatus("nao_estacionado", 409);
      const { estacionamento: _e, ...resto } = dd;
      tx.update(vehicles).set({ data: resto, updatedAt: new Date() })
        .where(eq(vehicles.id, v.id)).run();
      auditNaTx(tx, req.usuario!.id, campaignId, "veiculo.retirado", { veiculoId: v.id });
      const [atual] = tx.select().from(vehicles).where(eq(vehicles.id, v.id)).all();
      return { veiculo: atual };
    });
    res.json({ veiculo: veiculoJson(out.veiculo) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 403) return erro(res, 403, msg);
    if (s === 404) return erro(res, 404, msg);
    if (s === 409) return erro(res, 409, msg);
    throw e;
  }
});

// ---------------- locação (D1-d) ----------------

const locacaoConfigSchema = z.object({
  diariaCents: z.number().int().positive(),
  caucaoCents: z.number().int().nonnegative().default(0),
  requestId: z.string().trim().min(8).max(100).optional(),
}).strict();

/** P1-3 TG #477: rate card da locadora — a empresa dona precifica a
 *  própria frota em vehicle.data.locacao. O locatário NÃO dita preço;
 *  o create da locação lê daqui. */
vehiclesRouter.post("/:id/locacao-config", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = locacaoConfigSchema.safeParse(req.body);
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  const membership = req.membership!;
  try {
    const out = db.transaction((tx) => {
      const v = tx.select().from(vehicles)
        .where(and(eq(vehicles.id, req.params.id), eq(vehicles.campaignId, campaignId))).get();
      if (!v) throwStatus("veiculo_inexistente", 404);
      const dono = donoVeiculoNaTx(v);
      if (!dono || dono.tipo !== "empresa") throwStatus("locacao_requer_frota", 400);
      if (!gestorVeiculoNaTx(tx, campaignId, membership, v)) throwStatus("sem_titularidade", 403);
      const dd = (v.data ?? {}) as Record<string, unknown>;
      const locacao = {
        diaria_cents: d.diariaCents, caucao_cents: d.caucaoCents,
        configurado_em: mundoAgoraNaTx(tx, campaignId),
        request_id: d.requestId ?? null,
      };
      tx.update(vehicles).set({
        data: { ...dd, locacao }, updatedAt: new Date(),
      }).where(eq(vehicles.id, v.id)).run();
      auditNaTx(tx, req.usuario!.id, campaignId, "veiculo.locacao_configurada",
        { veiculoId: v.id, diariaCents: d.diariaCents, caucaoCents: d.caucaoCents });
      const [atual] = tx.select().from(vehicles).where(eq(vehicles.id, v.id)).all();
      return { veiculo: atual };
    });
    res.json({ veiculo: veiculoJson(out.veiculo) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 403) return erro(res, 403, msg);
    if (s === 404) return erro(res, 404, msg);
    if (s === 400) return erro(res, 400, msg);
    throw e;
  }
});

const rentalCreateSchema = z.object({
  vehicleId: z.string().min(1),
  locatarioCharacterId: z.string().min(1),
  inicioMundoMs: z.number().int().optional(),
  fimMundoMs: z.number().int(),
  requestId: z.string().trim().min(8).max(100).optional(),
}).strict();
const TETO_LOCACAO_MS = 366 * DIA_MUNDO_MS; // P3-d TG: saneamento de duração

vehicleRentalsRouter.post("/", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = rentalCreateSchema.safeParse(req.body);
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  const membership = req.membership!;
  const hash = d.requestId ? hashPartes(membership.id, { ...d }) : null;
  try {
    const out = db.transaction((tx) => {
      if (d.requestId) {
        const [ex] = tx.select().from(vehicleRentals)
          .where(and(eq(vehicleRentals.campaignId, campaignId), eq(vehicleRentals.requestId, d.requestId)))
          .limit(1).all();
        if (ex) {
          if (ex.payloadHash === hash) return { replay: true, rental: ex };
          throwStatus("request_id_divergente", 409);
        }
      }
      const v = tx.select().from(vehicles)
        .where(and(eq(vehicles.id, d.vehicleId), eq(vehicles.campaignId, campaignId))).get();
      if (!v) throwStatus("veiculo_inexistente", 404);
      const dono = donoVeiculoNaTx(v);
      if (!dono || dono.tipo !== "empresa") throwStatus("locacao_requer_frota", 400);
      const [loc] = tx.select({ id: characters.id, isNpc: characters.isNpc, membershipId: characters.membershipId })
        .from(characters)
        .where(and(eq(characters.id, d.locatarioCharacterId), eq(characters.campaignId, campaignId))).limit(1).all();
      if (!loc || loc.isNpc) throwStatus("locatario_invalido", 404);
      // P1-1 TG #477: criar locação debita a conta do LOCATÁRIO —
      // só o titular do locatário (personagem da própria membership)
      // ou o mestre. Gestor da locadora NÃO cria para terceiro
      // (fluxo balcão exigiria pendente→aceite — evolução, não MVP).
      const titularLocatario = loc.membershipId === membership.id;
      if (!isMestre(req) && !titularLocatario) throwStatus("sem_titularidade", 403);
      // Self-dealing: gestor da locadora alugando frota para o
      // próprio personagem → mestre obrigatório.
      if (!isMestre(req) && titularLocatario) {
        const [mgr] = tx.select({ id: companyManagers.id }).from(companyManagers)
          .where(and(eq(companyManagers.companyId, dono.id), eq(companyManagers.campaignId, campaignId),
            eq(companyManagers.membershipId, membership.id))).limit(1).all();
        if (mgr) throwStatus("self_dealing_requer_mestre", 403);
      }
      const mundo = mundoAgoraNaTx(tx, campaignId);
      const inicio = d.inicioMundoMs ?? mundo;
      if (inicio < mundo) throwStatus("inicio_no_passado", 400);
      if (d.fimMundoMs <= inicio) throwStatus("intervalo_invalido", 400);
      if (d.fimMundoMs - inicio > TETO_LOCACAO_MS) throwStatus("locacao_longa_demais", 400);
      if (locacaoVigenteNaTx(tx, campaignId, v.id)) throwStatus("veiculo_locado", 409);
      // P1-3 TG #477: preço vem do rate card da locadora
      // (vehicle.data.locacao) — locatário não dita diária/caução.
      const rate = (((v.data ?? {}) as Record<string, unknown>).locacao ?? {}) as Record<string, unknown>;
      const diariaCents = typeof rate.diaria_cents === "number" ? rate.diaria_cents : null;
      const caucaoCents = typeof rate.caucao_cents === "number" ? rate.caucao_cents : 0;
      if (diariaCents == null || diariaCents <= 0) throwStatus("locacao_nao_configurada", 422);
      // cobrança: diárias do período + caução — locatário → locadora
      const periodos = Math.max(1, Math.ceil((d.fimMundoMs - inicio) / DIA_MUNDO_MS));
      const total = diariaCents * periodos + caucaoCents;
      const pag = contaCorrentePersonagemNaTx(tx, campaignId, loc.id);
      if (typeof pag === "string") throwStatus("conta_ambigua", 409);
      const rec = contaRecebedoraNaTx(tx, campaignId, { companyId: dono.id, nome: "Conta da locadora" });
      if (typeof rec === "string") throwStatus("conta_recebedora_invalida", 422);
      const reqBase = d.requestId ?? `loc:${v.id}:${crypto.randomUUID()}`;
      cobrarNaTx(tx, campaignId, pag, rec, total, reqBase, "locacao_veiculo", req.usuario!.id);
      const id = crypto.randomUUID();
      const agora = new Date();
      tx.insert(vehicleRentals).values({
        id, campaignId, vehicleId: v.id, locadoraCompanyId: dono.id,
        locatarioCharacterId: loc.id, inicioMundoMs: inicio, fimMundoMs: d.fimMundoMs,
        diariaCents, caucaoCents: caucaoCents > 0 ? caucaoCents : null,
        status: "ativa", requestId: d.requestId ?? null, payloadHash: hash,
        // baseline de retirada: estado/km do veículo no início da
        // locação — referência das avarias na devolução (P2-3).
        kmRetirada: typeof (v.data as Record<string, unknown> | null)?.km === "number"
          ? ((v.data as Record<string, unknown>).km as number) : null,
        estadoRetirada: (((v.data ?? {}) as Record<string, unknown>).estado ?? {}) as Record<string, number>,
        createdAt: agora, updatedAt: agora,
      }).run();
      const dd = (v.data ?? {}) as Record<string, unknown>;
      tx.update(vehicles).set({
        data: { ...dd, locatario_atual: loc.id }, updatedAt: agora,
      }).where(eq(vehicles.id, v.id)).run();
      registrarEventoCivil(tx, {
        campaignId, atorId: req.usuario!.id, characterId: loc.id,
        acao: "veiculo.locacao_criada", entidade: "vehicle_rental", entidadeId: id,
        depois: { vehicleId: v.id, locadoraCompanyId: dono.id, locatarioCharacterId: loc.id,
          inicioMundoMs: inicio, fimMundoMs: d.fimMundoMs, totalCents: total },
      });
      auditNaTx(tx, req.usuario!.id, campaignId, "veiculo.locacao_criada",
        { rentalId: id, vehicleId: v.id, locatario: loc.id, totalCents: total });
      const [row] = tx.select().from(vehicleRentals).where(eq(vehicleRentals.id, id)).all();
      return { replay: false, rental: row };
    });
    res.status(out.replay ? 200 : 201).json({ id: out.rental.id, locacao: rentalJson(out.rental), ...(out.replay ? { replay: true } : {}) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 403) return erro(res, 403, msg);
    if (s === 404) return erro(res, 404, msg);
    if (s === 400) return erro(res, 400, msg);
    if (s === 409) return erro(res, 409, msg);
    if (s === 422) return erro(res, 422, msg);
    throw e;
  }
});

vehicleRentalsRouter.get("/", requirePapel("mestre", "jogador", "espectador"), async (req, res) => {
  const campaignId = cid(req);
  let rows = await db.select().from(vehicleRentals).where(eq(vehicleRentals.campaignId, campaignId)).all();
  if (!isMestre(req)) {
    const m = req.membership!;
    const meusChars = (await db.select({ id: characters.id }).from(characters)
      .where(and(eq(characters.campaignId, campaignId), eq(characters.membershipId, m.id))).all()).map((r) => r.id);
    const minhasEmps = (await db.select({ companyId: companyManagers.companyId }).from(companyManagers)
      .where(and(eq(companyManagers.campaignId, campaignId), eq(companyManagers.membershipId, m.id))).all()).map((r) => r.companyId);
    rows = rows.filter((r) => meusChars.includes(r.locatarioCharacterId) || minhasEmps.includes(r.locadoraCompanyId));
  }
  res.json({ locacoes: rows.map(rentalJson) });
});

const devolverSchema = z.object({
  kmFinal: z.number().int().nonnegative().optional(),
  estadoFinal: z.record(z.string(), z.number().min(0).max(100)).optional(),
  requestId: z.string().trim().min(8).max(100).optional(),
}).strict();

vehicleRentalsRouter.post("/:id/devolver", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = devolverSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  const membership = req.membership!;
  try {
    const out = db.transaction((tx) => {
      const r = tx.select().from(vehicleRentals)
        .where(and(eq(vehicleRentals.id, req.params.id), eq(vehicleRentals.campaignId, campaignId))).get();
      if (!r) throwStatus("locacao_inexistente", 404);
      // locatário titular, gestor da locadora ou mestre — e quem é
      // gestor da locadora (define se estadoFinal vira avaliação ou
      // mera alegação do locatário — P2-3 TG #477)
      const ehMestre = isMestre(req);
      let autorizado = ehMestre;
      let ehGestorLocadora = false;
      if (!autorizado) {
        const [ch] = tx.select({ membershipId: characters.membershipId }).from(characters)
          .where(eq(characters.id, r.locatarioCharacterId)).limit(1).all();
        if (ch?.membershipId === membership.id) autorizado = true;
      }
      {
        const [mgr] = tx.select({ id: companyManagers.id }).from(companyManagers)
          .where(and(eq(companyManagers.companyId, r.locadoraCompanyId), eq(companyManagers.campaignId, campaignId),
            eq(companyManagers.membershipId, membership.id))).limit(1).all();
        if (mgr) { autorizado = true; ehGestorLocadora = true; }
      }
      if (!autorizado) throwStatus("sem_titularidade", 403);
      if (r.status !== "ativa") throwStatus("locacao_encerrada", 409);
      const v = tx.select().from(vehicles).where(eq(vehicles.id, r.vehicleId)).get();
      if (!v) throwStatus("veiculo_inexistente", 404);
      const dd = (v.data ?? {}) as Record<string, unknown>;
      // avarias: queda de estado vs retirada × custo_por_ponto — SÓ
      // quando quem devolve é gestor da locadora/mestre. Locatário
      // auto-declarando estadoFinal não pode zerar a própria avaria:
      // o estado fica registrado como alegação (estadoRetirada) e a
      // locadora cobra depois pelo fluxo próprio.
      const podeAvaliar = ehMestre || ehGestorLocadora;
      let avarias = 0;
      const ret = (r.estadoRetirada ?? {}) as Record<string, number>;
      if (d.estadoFinal && podeAvaliar) {
        const custoPonto = typeof dd.avaria_cents_por_ponto === "number" ? dd.avaria_cents_por_ponto : 50;
        for (const [comp, fim] of Object.entries(d.estadoFinal)) {
          const antes = typeof ret[comp] === "number" ? ret[comp] : 100;
          avarias += Math.max(0, antes - fim) * custoPonto;
        }
        avarias = Math.round(avarias);
      }
      const reqBase = d.requestId ?? `devol:${r.id}:${crypto.randomUUID()}`;
      // P2-6 TG #477 — caução como DEPÓSITO: avarias apuradas abatem
      // primeiro da caução; excedente cobra o locatário; estorno =
      // caucao - avarias_aplicadas. Devolver NUNCA falha por conta
      // do locatário: sem conta/saldo → avarias_pendentes no rental.
      const caucao = r.caucaoCents ?? 0;
      const avariasNaCaucao = Math.min(avarias, caucao);
      const estorno = caucao - avariasNaCaucao;
      const avariasExcedente = avarias - avariasNaCaucao;
      let avariasPendentes = 0;
      if (avariasExcedente > 0) {
        try {
          const pag = contaCorrentePersonagemNaTx(tx, campaignId, r.locatarioCharacterId);
          if (typeof pag === "string") throw Object.assign(new Error("conta_indisponivel"), { status: 422 });
          const rec = contaRecebedoraNaTx(tx, campaignId, { companyId: r.locadoraCompanyId, nome: "Conta da locadora" });
          if (typeof rec === "string") throw Object.assign(new Error("conta_indisponivel"), { status: 422 });
          cobrarNaTx(tx, campaignId, pag, rec, avariasExcedente, `${reqBase}:avaria`, "avaria_locacao", req.usuario!.id);
        } catch {
          avariasPendentes = avariasExcedente;
        }
      }
      let estornoPendente = 0;
      if (estorno > 0) {
        try {
          const pag = contaRecebedoraNaTx(tx, campaignId, { companyId: r.locadoraCompanyId, nome: "Conta da locadora" });
          if (typeof pag === "string") throw Object.assign(new Error("conta_recebedora_invalida"), { status: 422 });
          const rec = contaCorrentePersonagemNaTx(tx, campaignId, r.locatarioCharacterId);
          if (typeof rec === "string") throw Object.assign(new Error("conta_ambigua"), { status: 409 });
          estornarNaTx(tx, campaignId, pag, rec, estorno, `${reqBase}:caucao`, "estorno_caucao", req.usuario!.id);
        } catch {
          // P2-6 residual TG: estorno NUNCA aborta devolver — valor
          // fica na conta da locadora e vira estorno_pendente_cents
          // no rental (locatário resgata depois; locadora não perde).
          estornoPendente = estorno;
        }
      }
      const rd = (r.data ?? {}) as Record<string, unknown>;
      tx.update(vehicleRentals).set({
        status: "devolvida", updatedAt: new Date(),
        data: { ...rd,
          ...(avariasPendentes > 0 ? { avarias_pendentes_cents: avariasPendentes } : {}),
          ...(estornoPendente > 0 ? { estorno_pendente_cents: estornoPendente } : {}) },
      }).where(eq(vehicleRentals.id, r.id)).run();
      // estadoRetirada/kmRetirada = baseline da RETIRADA (checkout) —
      // não sobrescreve. Devolução avaliada pelo gestor/mestre
      // atualiza o estado real do veículo; alegação do locatário vai
      // para data.estado_alegado (sem cobrança — P2-3).
      const ddFinal = { ...dd };
      if (d.estadoFinal) {
        if (podeAvaliar) ddFinal.estado = d.estadoFinal;
        else ddFinal.estado_alegado = { em: new Date().toISOString(), estado: d.estadoFinal };
      }
      if (typeof d.kmFinal === "number") ddFinal.km = d.kmFinal;
      tx.update(vehicles).set({
        data: { ...ddFinal, locatario_atual: null }, updatedAt: new Date(),
      }).where(eq(vehicles.id, r.vehicleId)).run();
      registrarEventoCivil(tx, {
        campaignId, atorId: req.usuario!.id, characterId: r.locatarioCharacterId,
        acao: "veiculo.locacao_devolvida", entidade: "vehicle_rental", entidadeId: r.id,
        antes: { status: "ativa" }, depois: { status: "devolvida", avariasCents: avarias,
          avariasNaCaucao, avariasExcedente, estornoCents: estorno, avariasPendentes,
          kmRetirada: d.kmFinal ?? null, estadoAvaliado: podeAvaliar },
      });
      auditNaTx(tx, req.usuario!.id, campaignId, "veiculo.locacao_devolvida",
        { rentalId: r.id, avariasCents: avarias, avariasPendentes, estornoCents: estorno,
          estornoPendenteCents: estornoPendente,
          kmFinal: d.kmFinal ?? null, estadoAvaliado: podeAvaliar,
          alegacaoEstado: !podeAvaliar && !!d.estadoFinal });
      const [atual] = tx.select().from(vehicleRentals).where(eq(vehicleRentals.id, r.id)).all();
      return { rental: atual, avarias, avariasPendentes };
    });
    res.json({ locacao: rentalJson(out.rental), avariasCents: out.avarias, avariasPendentesCents: out.avariasPendentes });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 403) return erro(res, 403, msg);
    if (s === 404) return erro(res, 404, msg);
    if (s === 409) return erro(res, 409, msg);
    if (s === 422) return erro(res, 422, msg);
    throw e;
  }
});

const cancelarRentalSchema = z.object({
  motivo: z.string().max(500).optional(),
  requestId: z.string().trim().min(8).max(100).optional(),
}).strict();

vehicleRentalsRouter.post("/:id/cancelar", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = cancelarRentalSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  const membership = req.membership!;
  try {
    const out = db.transaction((tx) => {
      const r = tx.select().from(vehicleRentals)
        .where(and(eq(vehicleRentals.id, req.params.id), eq(vehicleRentals.campaignId, campaignId))).get();
      if (!r) throwStatus("locacao_inexistente", 404);
      let autorizado = isMestre(req);
      if (!autorizado) {
        const [ch] = tx.select({ membershipId: characters.membershipId }).from(characters)
          .where(eq(characters.id, r.locatarioCharacterId)).limit(1).all();
        if (ch?.membershipId === membership.id) autorizado = true;
      }
      if (!autorizado) {
        const [mgr] = tx.select({ id: companyManagers.id }).from(companyManagers)
          .where(and(eq(companyManagers.companyId, r.locadoraCompanyId), eq(companyManagers.campaignId, campaignId),
            eq(companyManagers.membershipId, membership.id))).limit(1).all();
        if (mgr) autorizado = true;
      }
      if (!autorizado) throwStatus("sem_titularidade", 403);
      if (r.status !== "ativa") return { replay: true, rental: r };
      // P2-4 TG #477: cancelamento com estorno integral só ANTES do
      // início — depois disso o correto é devolver (cobra avarias).
      // Uso grátis por cancel pós-início não existe no MVP.
      const mundo = mundoAgoraNaTx(tx, campaignId);
      if (mundo >= r.inicioMundoMs) throwStatus("use_devolver", 409);
      // estorno total: diárias+caução → locatário; veículo liberado
      const periodos = Math.max(1, Math.ceil((r.fimMundoMs - r.inicioMundoMs) / DIA_MUNDO_MS));
      const total = r.diariaCents * periodos + (r.caucaoCents ?? 0);
      const pag = contaRecebedoraNaTx(tx, campaignId, { companyId: r.locadoraCompanyId, nome: "Conta da locadora" });
      if (typeof pag === "string") throwStatus("conta_recebedora_invalida", 422);
      const rec = contaCorrentePersonagemNaTx(tx, campaignId, r.locatarioCharacterId);
      if (typeof rec === "string") throwStatus("conta_ambigua", 409);
      const reqBase = d.requestId ?? `cancel:${r.id}:${crypto.randomUUID()}`;
      estornarNaTx(tx, campaignId, pag, rec, total, reqBase, "estorno_locacao", req.usuario!.id);
      tx.update(vehicleRentals).set({ status: "cancelada", updatedAt: new Date() })
        .where(eq(vehicleRentals.id, r.id)).run();
      const v = tx.select().from(vehicles).where(eq(vehicles.id, r.vehicleId)).get();
      if (v) {
        const dd = (v.data ?? {}) as Record<string, unknown>;
        tx.update(vehicles).set({
          data: { ...dd, locatario_atual: null }, updatedAt: new Date(),
        }).where(eq(vehicles.id, r.vehicleId)).run();
      }
      registrarEventoCivil(tx, {
        campaignId, atorId: req.usuario!.id, characterId: r.locatarioCharacterId,
        acao: "veiculo.locacao_cancelada", entidade: "vehicle_rental", entidadeId: r.id,
        antes: { status: "ativa" }, depois: { status: "cancelada", motivo: d.motivo ?? null },
      });
      auditNaTx(tx, req.usuario!.id, campaignId, "veiculo.locacao_cancelada",
        { rentalId: r.id, motivo: d.motivo ?? null });
      const [atual] = tx.select().from(vehicleRentals).where(eq(vehicleRentals.id, r.id)).all();
      return { replay: false, rental: atual };
    });
    res.json({ locacao: rentalJson(out.rental), ...(out.replay ? { replay: true } : {}) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 403) return erro(res, 403, msg);
    if (s === 404) return erro(res, 404, msg);
    if (s === 409) return erro(res, 409, msg);
    if (s === 422) return erro(res, 422, msg);
    throw e;
  }
});
