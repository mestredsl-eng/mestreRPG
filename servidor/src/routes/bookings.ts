// F1 (#286, contrato F1 + adjudicação 7337524946): bookings genérica —
// um primitivo de reserva temporal (hotel/lazer/saúde/jazigo). Tudo
// NaTx: validação de recurso polimórfico, overlap com capacidade
// derivada (nunca coluna mutável), pagamento sinal+restante via ledger
// (pernaFolha), cancelamento por política civil auditado, idempotência
// requestId+payloadHash, dados_restritos fail-closed.
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { createHash } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  auditLogs, bookings, characters, companies, companyManagers, employments,
  financialAccounts, memberships, placeTypes, properties, shopManagers, shops, transitRoutes, worldPlaces,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel, type MembershipInfo } from "../lib/permissoes.js";
import { registrarEventoCivil } from "../lib/civil-organs.js";
import { pernaFolha } from "../lib/folha.js";
import { mundoAgoraNaTx } from "../lib/relogio-mundo.js";
import { erarioTerritorioNaTx } from "../lib/defesa.js";
import { empresaOperaNaTx } from "../lib/licencas.js";

const db = getDb();
export const bookingsRouter = Router({ mergeParams: true });
bookingsRouter.use(requireAuth);

const cid = (req: Request) => req.params.campaignId as string;
const erro = (res: Response, status: number, mensagem: string) => res.status(status).json({ erro: mensagem });
const isMestre = (req: Request) => req.membership?.role === "mestre";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type BookingRow = typeof bookings.$inferSelect;
type ContaRow = typeof financialAccounts.$inferSelect;

const ATIVOS = ["aberta", "confirmada", "em_curso"] as const;

const createSchema = z.object({
  resourceType: z.enum(["world_place", "property", "generico", "shop", "transit_route"]),
  resourceId: z.string().trim().min(1).max(200),
  resourceLabel: z.string().max(200).optional(),
  customerType: z.enum(["personagem", "empresa", "npc"]),
  customerId: z.string().trim().min(1),
  nomeConvidado: z.string().max(200).optional(),
  vagas: z.number().int().min(1).max(100).optional(),
  capacidade: z.number().int().min(1).max(10000).optional(),
  startMundoMs: z.number().int(),
  endMundoMs: z.number().int(),
  precoCentavos: z.number().int().nonnegative().optional(),
  sinalCentavos: z.number().int().nonnegative().optional(),
  contaDestinoId: z.string().min(1).optional(),
  contaId: z.string().min(1).optional(),
  politicaCancelamento: z.object({
    ate_mundo_ms: z.number().int().optional(),
    multa_pct: z.number().min(0).max(100).optional(),
    reembolsavel: z.boolean().optional(),
  }).optional(),
  dadosRestritos: z.boolean().optional(),
  dados: z.record(z.string(), z.unknown()).optional(),
  atendenteId: z.string().min(1).optional(),
  requestId: z.string().trim().min(8).max(100).optional(),
}).strict();

const confirmarSchema = z.object({
  contaId: z.string().min(1).optional(),
  requestId: z.string().trim().min(8).max(100).optional(),
}).strict();
const cancelarSchema = z.object({
  motivo: z.string().max(500).optional(),
  requestId: z.string().trim().min(8).max(100).optional(),
}).strict();

function auditNaTx(tx: Tx, actorId: string | undefined, campaignId: string, action: string, detail: unknown) {
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: actorId ?? null, campaignId,
    guildId: null, action, detail: detail ?? null, createdAt: new Date(),
  }).run();
}

function hashBooking(membershipId: string, partes: Record<string, unknown>): string {
  return createHash("sha256").update(JSON.stringify({ ator: membershipId, ...partes })).digest("hex");
}

function bookingJson(b: BookingRow, pagoRestante?: number) {
  return {
    id: b.id, resourceType: b.resourceType, resourceId: b.resourceId,
    resourceLabel: b.resourceLabel, customerType: b.customerType, customerId: b.customerId,
    nomeConvidado: b.nomeConvidado, vagas: b.vagas, capacidade: b.capacidade,
    startMundoMs: b.startMundoMs, endMundoMs: b.endMundoMs, status: b.status,
    precoCentavos: b.precoCentavos, sinalCentavos: b.sinalCentavos,
    contaDestinoId: b.contaDestinoId, contaPagadoraId: b.contaPagadoraId,
    pagoCentavos: b.pagoCentavos, politicaCancelamento: b.politicaCancelamento,
    dadosRestritos: b.dadosRestritos, dados: b.dados ?? null, atendenteId: b.atendenteId,
    ...(pagoRestante !== undefined ? { restanteCentavos: pagoRestante } : {}),
    createdAt: b.createdAt, updatedAt: b.updatedAt,
  };
}

/** Capacidade EFETIVA do recurso — derivada NaTx, nunca coluna mutável
 *  (adjudicação 7337524946 correção 1): place.data.capacidade →
 *  placeTypes.capacidade (world_place); property = 1 por
 *  unidade; generico = maior `capacidade` declarada nas reservas
 *  ativas do recurso (recurso abstrato do mestre). */
function capacidadeRecursoNaTx(tx: Tx, campaignId: string, resourceType: string, resourceId: string, capacidadeDeclarada: number | null): number {
  if (resourceType === "world_place") {
    const [p] = tx.select({ data: worldPlaces.data, placeTypeId: worldPlaces.placeTypeId })
      .from(worldPlaces).where(and(eq(worldPlaces.id, resourceId), eq(worldPlaces.campaignId, campaignId))).limit(1).all();
    const dc = (p?.data as Record<string, unknown> | undefined)?.capacidade;
    if (typeof dc === "number" && dc > 0) return dc;
    if (p?.placeTypeId) {
      const [pt] = tx.select({ capacidade: placeTypes.capacidade }).from(placeTypes)
        .where(eq(placeTypes.id, p.placeTypeId)).limit(1).all();
      if (pt?.capacidade && pt.capacidade > 0) return pt.capacidade;
    }
    return 1;
  }
  if (resourceType === "property") return 1; // unidade imobiliária = 1 slot
  if (resourceType === "shop") {
    const [pl] = tx.select({ data: worldPlaces.data }).from(worldPlaces)
      .where(and(eq(worldPlaces.shopId, resourceId), eq(worldPlaces.campaignId, campaignId))).limit(1).all();
    const dc = (pl?.data as Record<string, unknown> | undefined)?.capacidade;
    return typeof dc === "number" && dc > 0 ? dc : 1;
  }
  // C-T2 (#411): ônibus/transporte público — capacidade = lotação da
  // rota (transit_routes.capacidade); rota ausente → 0 → 404
  // recurso_inexistente (mesma régua dos demais tipos).
  if (resourceType === "transit_route") {
    const rota = tx.select({ capacidade: transitRoutes.capacidade }).from(transitRoutes)
      .where(and(eq(transitRoutes.id, resourceId), eq(transitRoutes.campaignId, campaignId))).limit(1).get();
    return rota?.capacidade && rota.capacidade > 0 ? rota.capacidade : 0;
  }
  // generico: capacidade vem da maior declaração entre reservas ativas
  // do recurso + a declaração da nova reserva.
  const rows = tx.select({ capacidade: bookings.capacidade }).from(bookings)
    .where(and(eq(bookings.campaignId, campaignId), eq(bookings.resourceType, resourceType),
      eq(bookings.resourceId, resourceId), inArray(bookings.status, [...ATIVOS]))).all();
  const maxDeclarada = Math.max(0, ...rows.map((r) => r.capacidade ?? 0), capacidadeDeclarada ?? 0);
  return maxDeclarada > 0 ? maxDeclarada : 1;
}

/** Gate de titularidade (INTER P1 #475 / FILHO F1-6): quem não é
 *  mestre só movimenta reserva própria — cliente titular
 *  (personagem da própria membership / gestor da empresa cliente)
 *  ou gestor do recurso (shop_manager da loja, company_manager da
 *  empresa dona do lugar/imóvel). `generico` não tem dono → só
 *  titular do cliente ou mestre. npc nunca tem titular de usuário. */
function titularidadeReservaNaTx(
  tx: Tx, campaignId: string, membership: MembershipInfo,
  d: { resourceType: string; resourceId: string; customerType: string; customerId: string },
): boolean {
  if (membership.role === "mestre") return true;
  const mid = membership.id;
  // Titular do cliente.
  if (d.customerType === "personagem" || d.customerType === "npc") {
    const [ch] = tx.select({ membershipId: characters.membershipId }).from(characters)
      .where(and(eq(characters.id, d.customerId), eq(characters.campaignId, campaignId))).limit(1).all();
    if (ch?.membershipId === mid) return true;
  } else {
    const [gm] = tx.select({ id: companyManagers.id }).from(companyManagers)
      .where(and(eq(companyManagers.companyId, d.customerId), eq(companyManagers.membershipId, mid))).limit(1).all();
    if (gm) return true;
  }
  // Gestor do recurso.
  const gestorEmpresa = (companyId: string | null | undefined): boolean => {
    if (!companyId) return false;
    return !!tx.select({ id: companyManagers.id }).from(companyManagers)
      .where(and(eq(companyManagers.companyId, companyId), eq(companyManagers.membershipId, mid))).limit(1).all()[0];
  };
  const gestorShop = (shopId: string | null | undefined): boolean => {
    if (!shopId) return false;
    if (tx.select({ id: shopManagers.id }).from(shopManagers)
      .where(and(eq(shopManagers.shopId, shopId), eq(shopManagers.membershipId, mid))).limit(1).all()[0]) return true;
    const [s] = tx.select({ companyId: shops.companyId }).from(shops).where(eq(shops.id, shopId)).limit(1).all();
    return gestorEmpresa(s?.companyId);
  };
  if (d.resourceType === "shop") return gestorShop(d.resourceId);
  if (d.resourceType === "world_place") {
    const [p] = tx.select({ shopId: worldPlaces.shopId }).from(worldPlaces)
      .where(and(eq(worldPlaces.id, d.resourceId), eq(worldPlaces.campaignId, campaignId))).limit(1).all();
    return gestorShop(p?.shopId);
  }
  if (d.resourceType === "property") {
    const [p] = tx.select({ characterId: properties.characterId, companyId: properties.companyId })
      .from(properties).where(and(eq(properties.id, d.resourceId), eq(properties.campaignId, campaignId))).limit(1).all();
    if (!p) return false;
    if (p.characterId) {
      const [ch] = tx.select({ membershipId: characters.membershipId }).from(characters)
        .where(eq(characters.id, p.characterId)).limit(1).all();
      if (ch?.membershipId === mid) return true;
    }
    return gestorEmpresa(p.companyId);
  }
  return false; // generico: sem dono de recurso
}

/** Conta pagadora do cliente: explícita validada OU única conta do
 *  titular; múltiplas sem escolha → fail-closed (padrão fiscal T7). */
function contaPagadoraNaTx(tx: Tx, campaignId: string, customerType: string, customerId: string, contaId?: string): ContaRow | "sem_conta" | "pagador_invalido" | "pagador_ambiguo" {
  const contas = customerType === "personagem"
    ? tx.select().from(financialAccounts)
        .where(and(eq(financialAccounts.campaignId, campaignId), eq(financialAccounts.characterId, customerId))).all()
    : tx.select().from(financialAccounts)
        .where(and(eq(financialAccounts.campaignId, campaignId), eq(financialAccounts.companyId, customerId))).all();
  if (contaId) {
    const c = contas.find((x) => x.id === contaId);
    return c ?? "pagador_invalido";
  }
  if (!contas.length) return "sem_conta";
  if (contas.length === 1) return contas[0];
  return "pagador_ambiguo";
}

bookingsRouter.post("/", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = createSchema.safeParse(req.body);
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  if (d.endMundoMs <= d.startMundoMs) return erro(res, 400, "intervalo_invalido");
  const membership = req.membership;
  const hash = d.requestId && membership
    ? hashBooking(membership.id, { ...d })
    : null;
  let sinal = d.sinalCentavos ?? ((d.precoCentavos ?? 0) > 0 ? d.precoCentavos! : 0);
  let preco = d.precoCentavos ?? null;
  if (sinal > 0 && (preco == null || sinal > preco)) return erro(res, 400, "sinal_invalido");
  try {
    const out = db.transaction((tx) => {
      // Idempotência requestId+payloadHash — replay devolve a reserva.
      if (d.requestId) {
        const [ex] = tx.select().from(bookings)
          .where(and(eq(bookings.campaignId, campaignId), eq(bookings.requestId, d.requestId)))
          .limit(1).all();
        if (ex) {
          if (ex.payloadHash === hash) return { replay: true, booking: ex };
          throw Object.assign(new Error("divergente"), { status: 409 });
        }
      }
      // Adjudicação TG 7353541821: 'generico' é recurso abstrato do
      // mestre — não existe dono de recurso nem self-service. Create
      // exclusivo do mestre ANTES da validação polimórfica; confirmar/
      // cancelar seguem titularidade normal (cliente paga a própria
      // reserva). capacidadeRecursoNaTx fica correta por invariante:
      // todo `capacidade` gravado em reserva generico é declaração do
      // mestre — jogador não injeta número (anti-inflação).
      if (d.resourceType === "generico" && membership?.role !== "mestre") {
        throw Object.assign(new Error("recurso_abstrato_mestre"), { status: 403 });
      }
      // Recurso polimórfico — validação NaTx por tipo (sem FK física).
      if (d.resourceType === "world_place") {
        const [p] = tx.select({ id: worldPlaces.id, arquivado: worldPlaces.arquivado })
          .from(worldPlaces).where(and(eq(worldPlaces.id, d.resourceId), eq(worldPlaces.campaignId, campaignId))).limit(1).all();
        if (!p || p.arquivado) throw Object.assign(new Error("recurso_inexistente"), { status: 404 });
      } else if (d.resourceType === "property") {
        const [p] = tx.select({ id: properties.id, status: properties.status })
          .from(properties).where(and(eq(properties.id, d.resourceId), eq(properties.campaignId, campaignId))).limit(1).all();
        if (!p) throw Object.assign(new Error("recurso_inexistente"), { status: 404 });
        // Locação vigente tem precedência sobre reserva avulsa (contrato).
        if (p.status === "alugado" || p.status === "ocupado") {
          throw Object.assign(new Error("imovel_locado"), { status: 409 });
        }
      } else if (d.resourceType === "shop") {
        const [s] = tx.select({ id: shops.id }).from(shops)
          .where(and(eq(shops.id, d.resourceId), eq(shops.campaignId, campaignId))).limit(1).all();
        if (!s) throw Object.assign(new Error("recurso_inexistente"), { status: 404 });
      } else if (d.resourceType === "transit_route") {
        // C-T2 (#411): embarque só em horário programado da rota;
        // tarifa default = tarifa_cents da rota (passageiro não
        // escolhe preço); destino default = erário do território do
        // ponto de origem; duração do dados.duracao_ms da rota
        // fecha a janela [start,end) da viagem (lotação correta).
        const rota = tx.select().from(transitRoutes)
          .where(and(eq(transitRoutes.id, d.resourceId), eq(transitRoutes.campaignId, campaignId))).limit(1).get();
        if (!rota) throw Object.assign(new Error("recurso_inexistente"), { status: 404 });
        const horarios = Array.isArray(rota.horariosMundoMs)
          ? (rota.horariosMundoMs as unknown[]).filter((x): x is number => typeof x === "number")
          : [];
        if (!horarios.includes(d.startMundoMs)) {
          throw Object.assign(new Error("horario_invalido"), { status: 422 });
        }
        const dadosRota = (rota.dados ?? {}) as Record<string, unknown>;
        const durMs = typeof dadosRota.duracao_ms === "number" && dadosRota.duracao_ms > 0
          ? dadosRota.duracao_ms : null;
        if (durMs != null) d.endMundoMs = d.startMundoMs + durMs;
        if (d.precoCentavos == null && d.sinalCentavos == null && rota.tarifaCents > 0) {
          preco = rota.tarifaCents;
          sinal = rota.tarifaCents;
        }
        if (sinal > 0 && !d.contaDestinoId) {
          const terrId = tx.select({ territoryId: worldPlaces.territoryId }).from(worldPlaces)
            .where(and(eq(worldPlaces.id, rota.origemPlaceId), eq(worldPlaces.campaignId, campaignId))).limit(1).get()?.territoryId;
          if (terrId) {
            const erario = erarioTerritorioNaTx(tx, campaignId, terrId);
            d.contaDestinoId = erario.id;
          }
        }
      }
      // Cliente existe na campanha (npc = is_npc=1).
      if (d.customerType === "personagem" || d.customerType === "npc") {
        const [ch] = tx.select({ id: characters.id, isNpc: characters.isNpc })
          .from(characters).where(and(eq(characters.id, d.customerId), eq(characters.campaignId, campaignId))).limit(1).all();
        if (!ch || (d.customerType === "npc") !== !!ch.isNpc) throw Object.assign(new Error("cliente_inexistente"), { status: 404 });
      } else {
        const [e] = tx.select({ id: companies.id }).from(companies)
          .where(and(eq(companies.id, d.customerId), eq(companies.campaignId, campaignId))).limit(1).all();
        if (!e) throw Object.assign(new Error("cliente_inexistente"), { status: 404 });
      }
      // Titularidade ANTES de qualquer perna de ledger — jogador não
      // movimenta reserva nem debita conta de terceiro (INTER P1).
      if (!titularidadeReservaNaTx(tx, campaignId, membership!, {
        resourceType: d.resourceType, resourceId: d.resourceId,
        customerType: d.customerType, customerId: d.customerId,
      })) {
        throw Object.assign(new Error("sem_titularidade"), { status: 403 });
      }
      // C-L2b (#411, contrato fechamento 7365202040): reserva COBRADA
      // cujo recurso é operado por empresa → gate de licença vigente.
      // transit_route (transporte público/erário) e generico (recurso
      // abstrato do mestre) não têm empresa operadora → fora do gate.
      if ((sinal > 0 || (preco ?? 0) > 0)
          && d.resourceType !== "transit_route" && d.resourceType !== "generico") {
        let empOp: string | null = null;
        let terrOp: string | null = null;
        let tipoAt = "comercio";
        if (d.resourceType === "shop") {
          const [s] = tx.select({ companyId: shops.companyId }).from(shops)
            .where(and(eq(shops.id, d.resourceId), eq(shops.campaignId, campaignId))).limit(1).all();
          empOp = s?.companyId ?? null;
        } else if (d.resourceType === "property") {
          const [p] = tx.select({ companyId: properties.companyId, territoryId: properties.territoryId })
            .from(properties).where(and(eq(properties.id, d.resourceId), eq(properties.campaignId, campaignId))).limit(1).all();
          empOp = p?.companyId ?? null; terrOp = p?.territoryId ?? null; tipoAt = "imobiliaria";
        } else if (d.resourceType === "world_place") {
          const [p] = tx.select({ companyId: shops.companyId, territoryId: worldPlaces.territoryId })
            .from(worldPlaces)
            .leftJoin(shops, and(eq(shops.id, worldPlaces.shopId), eq(shops.campaignId, campaignId)))
            .where(and(eq(worldPlaces.id, d.resourceId), eq(worldPlaces.campaignId, campaignId))).limit(1).all();
          empOp = p?.companyId ?? null; terrOp = p?.territoryId ?? null; tipoAt = "servicos";
        }
        if (empOp) {
          const gateLic = empresaOperaNaTx(tx, campaignId, empOp, tipoAt, terrOp);
          if (!gateLic.ok) {
            // audit no catch (fora da tx) — ver production.ts.
            throw Object.assign(new Error(gateLic.erro!), { status: 422,
              gateDetail: { companyId: empOp, tipoAtividade: tipoAt, erro: gateLic.erro } });
          }
        }
      }
      if (d.contaDestinoId) {
        const [c] = tx.select({ id: financialAccounts.id }).from(financialAccounts)
          .where(and(eq(financialAccounts.id, d.contaDestinoId), eq(financialAccounts.campaignId, campaignId))).limit(1).all();
        if (!c) throw Object.assign(new Error("conta_destino_invalida"), { status: 404 });
      }
      if (d.atendenteId) {
        const [e] = tx.select({ id: employments.id }).from(employments)
          .where(and(eq(employments.id, d.atendenteId), eq(employments.campaignId, campaignId))).limit(1).all();
        if (!e) throw Object.assign(new Error("atendente_invalido"), { status: 404 });
      }
      // Sobreposição NaTx — mesma tupla de recurso, intervalos
      // semiabertos [start,end): adjacente NÃO conflita; soma de vagas
      // contra capacidade derivada do recurso.
      const overlap = tx.select({ vagas: bookings.vagas }).from(bookings)
        .where(and(eq(bookings.campaignId, campaignId), eq(bookings.resourceType, d.resourceType),
          eq(bookings.resourceId, d.resourceId), inArray(bookings.status, [...ATIVOS]),
          sql`${bookings.startMundoMs} < ${d.endMundoMs}`,
          sql`${bookings.endMundoMs} > ${d.startMundoMs}`)).all();
      const ocupadas = overlap.reduce((s, r) => s + r.vagas, 0) + (d.vagas ?? 1);
      const capacidade = capacidadeRecursoNaTx(tx, campaignId, d.resourceType, d.resourceId, d.capacidade ?? null);
      if (capacidade === 0) throw Object.assign(new Error("recurso_inexistente"), { status: 404 });
      if (ocupadas > capacidade) throw Object.assign(new Error("slot_indisponivel"), { status: 409 });
      // Pagamento: sinal na reserva (tudo-ou-nada); restante na confirmação.
      let pagadora: ContaRow | null = null;
      const totalNaReserva = sinal;
      if (totalNaReserva > 0 || (preco ?? 0) > 0) {
        const p = contaPagadoraNaTx(tx, campaignId, d.customerType, d.customerId, d.contaId);
        if (typeof p === "string") {
          const st = p === "pagador_invalido" ? 404 : p === "pagador_ambiguo" ? 409 : 422;
          throw Object.assign(new Error(p), { status: st });
        }
        pagadora = p;
      }
      if (pagadora && sinal > 0) {
        if (pagadora.balanceCents < sinal) throw Object.assign(new Error("saldo_insuficiente"), { status: 422 });
        if (!d.contaDestinoId) throw Object.assign(new Error("conta_destino_obrigatoria"), { status: 400 });
        const destino = tx.select().from(financialAccounts).where(eq(financialAccounts.id, d.contaDestinoId)).get()!;
        pernaFolha(tx, pagadora.id, campaignId, { kind: "reserva", amountCents: -sinal, requestId: `${d.requestId ?? crypto.randomUUID()}:sinal:out`, counterparty: destino.name, createdBy: req.usuario!.id });
        pernaFolha(tx, destino.id, campaignId, { kind: "reserva", amountCents: sinal, requestId: `${d.requestId ?? crypto.randomUUID()}:sinal:in`, counterparty: pagadora.name, createdBy: req.usuario!.id });
      }
      const id = crypto.randomUUID();
      const agora = new Date();
      tx.insert(bookings).values({
        id, campaignId, requestId: d.requestId ?? null, payloadHash: hash,
        resourceType: d.resourceType, resourceId: d.resourceId, resourceLabel: d.resourceLabel ?? null,
        customerType: d.customerType, customerId: d.customerId, nomeConvidado: d.nomeConvidado ?? null,
        vagas: d.vagas ?? 1, capacidade: d.capacidade ?? null,
        startMundoMs: d.startMundoMs, endMundoMs: d.endMundoMs, status: "aberta",
        precoCentavos: preco, sinalCentavos: sinal > 0 ? sinal : null,
        contaDestinoId: d.contaDestinoId ?? null, contaPagadoraId: pagadora?.id ?? null,
        pagoCentavos: sinal, politicaCancelamento: d.politicaCancelamento ?? null,
        dadosRestritos: d.dadosRestritos ?? false, dados: d.dados ?? null,
        atendenteId: d.atendenteId ?? null,
        createdAt: agora, updatedAt: agora,
      }).run();
      auditNaTx(tx, req.usuario!.id, campaignId, "reserva.criada",
        { bookingId: id, resourceType: d.resourceType, resourceId: d.resourceId, vagas: d.vagas ?? 1 });
      const [row] = tx.select().from(bookings).where(eq(bookings.id, id)).all();
      return { replay: false, booking: row };
    });
    res.status(out.replay ? 200 : 201).json(out.replay ? { booking: bookingJson(out.booking), replay: true } : { booking: bookingJson(out.booking) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 404) return erro(res, 404, msg);
    if (s === 400) return erro(res, 400, msg);
    if (s === 403) return erro(res, 403, msg);
    if (s === 409) return erro(res, 409, msg === "divergente" ? "request_id_divergente" : msg);
    // C-L2b: bloqueio de licença auditado fora da tx (rollback).
    if (s === 422 && (msg === "licenca_exigida" || msg === "licenca_vencida")) {
      db.insert(auditLogs).values({
        id: crypto.randomUUID(), actorId: req.usuario!.id, campaignId,
        guildId: null, action: "licenca.gate_bloqueio",
        detail: (e as { gateDetail?: unknown }).gateDetail ?? { erro: msg },
        createdAt: new Date(),
      }).run();
      return erro(res, 422, msg);
    }
    if (s === 422) return erro(res, 422, msg);
    throw e;
  }
});

bookingsRouter.get("/", requirePapel("mestre", "jogador", "espectador"), (req, res) => {
  const campaignId = cid(req);
  const rows = db.select().from(bookings)
    .where(eq(bookings.campaignId, campaignId))
    .orderBy(sql`${bookings.startMundoMs} asc`).limit(500).all();
  // dados_restritos: sigilosa só para o cliente titular, dono do
  // recurso (empresa dona) e mestre — nunca para terceiros.
  let visiveis = rows;
  const mestre = isMestre(req);
  let meusChars: string[] = [];
  let minhasEmpresas: string[] = [];
  if (!mestre) {
    const membershipsUser = db.select({ id: memberships.id }).from(memberships)
      .where(and(eq(memberships.campaignId, campaignId), eq(memberships.userId, req.usuario!.id), eq(memberships.status, "ativo")))
      .all().map((m) => m.id);
    meusChars = db.select({ id: characters.id }).from(characters)
      .where(and(eq(characters.campaignId, campaignId), inArray(characters.membershipId, membershipsUser))).all().map((r) => r.id);
    minhasEmpresas = db.select({ companyId: companyManagers.companyId }).from(companyManagers)
      .where(and(eq(companyManagers.campaignId, campaignId), inArray(companyManagers.membershipId, membershipsUser))).all().map((r) => r.companyId);
    // dados_restritos: sigilosa só para o cliente titular, dono do
    // recurso e mestre — nunca para terceiros (fail-closed).
    const donoRecurso = (b: BookingRow): boolean => {
      if (b.resourceType === "property") {
        const [p] = db.select({ characterId: properties.characterId, companyId: properties.companyId })
          .from(properties).where(and(eq(properties.id, b.resourceId), eq(properties.campaignId, campaignId))).limit(1).all();
        return !!p && ((p.characterId != null && meusChars.includes(p.characterId)) || (p.companyId != null && minhasEmpresas.includes(p.companyId)));
      }
      if (b.resourceType === "world_place" || b.resourceType === "shop") {
        const [wp] = db.select({ shopId: worldPlaces.shopId }).from(worldPlaces)
          .where(and(eq(worldPlaces.id, b.resourceId), eq(worldPlaces.campaignId, campaignId))).limit(1).all();
        if (!wp?.shopId) return false;
        const [s] = db.select({ companyId: shops.companyId }).from(shops).where(eq(shops.id, wp.shopId)).limit(1).all();
        return !!s?.companyId && minhasEmpresas.includes(s.companyId);
      }
      return false; // generico: sem dono de recurso → só mestre
    };
    visiveis = rows.filter((b) => {
      const souCliente = (b.customerType === "personagem" && meusChars.includes(b.customerId))
        || (b.customerType === "empresa" && minhasEmpresas.includes(b.customerId));
      if (b.dadosRestritos) return souCliente || donoRecurso(b);
      return true;
    });
  }
  res.json({
    bookings: visiveis.map((b) => {
      const j = bookingJson(b);
      // dados (saúde/jazigo) nunca sai para não-envolvidos — mesmo em
      // reserva pública, o corpo sigiloso é do cliente/dono/mestre.
      if (!mestre && b.dados != null) {
        const souCliente = (b.customerType === "personagem" && meusChars.includes(b.customerId))
          || (b.customerType === "empresa" && minhasEmpresas.includes(b.customerId));
        if (!souCliente) j.dados = null;
      }
      return j;
    }),
  });
});

bookingsRouter.post("/:id/confirmar", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = confirmarSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  try {
    const out = db.transaction((tx) => {
      const [bk] = tx.select().from(bookings)
        .where(and(eq(bookings.id, req.params.id), eq(bookings.campaignId, campaignId))).limit(1).all();
      if (!bk) throw Object.assign(new Error("reserva_inexistente"), { status: 404 });
      if (!titularidadeReservaNaTx(tx, campaignId, req.membership!, {
        resourceType: bk.resourceType, resourceId: bk.resourceId,
        customerType: bk.customerType, customerId: bk.customerId,
      })) {
        throw Object.assign(new Error("sem_titularidade"), { status: 403 });
      }
      if (bk.status === "confirmada" || bk.status === "em_curso") {
        return { replay: true, booking: bk, restante: Math.max(0, (bk.precoCentavos ?? 0) - bk.pagoCentavos) };
      }
      if (bk.status !== "aberta") throw Object.assign(new Error("status_invalido"), { status: 409 });
      const preco = bk.precoCentavos ?? 0;
      const restante = preco - bk.pagoCentavos;
      if (restante > 0) {
        if (!bk.contaDestinoId) throw Object.assign(new Error("conta_destino_obrigatoria"), { status: 400 });
        const p = contaPagadoraNaTx(tx, campaignId, bk.customerType, bk.customerId, d.contaId ?? bk.contaPagadoraId ?? undefined);
        if (typeof p === "string") {
          const st = p === "pagador_invalido" ? 404 : p === "pagador_ambiguo" ? 409 : 422;
          throw Object.assign(new Error(p), { status: st });
        }
        if (p.balanceCents < restante) throw Object.assign(new Error("saldo_insuficiente"), { status: 422 });
        const destino = tx.select().from(financialAccounts).where(eq(financialAccounts.id, bk.contaDestinoId)).get()!;
        const reqIdBase = d.requestId ?? `conf:${bk.id}`;
        pernaFolha(tx, p.id, campaignId, { kind: "reserva", amountCents: -restante, requestId: `${reqIdBase}:restante:out`, counterparty: destino.name, createdBy: req.usuario!.id });
        pernaFolha(tx, destino.id, campaignId, { kind: "reserva", amountCents: restante, requestId: `${reqIdBase}:restante:in`, counterparty: p.name, createdBy: req.usuario!.id });
        tx.update(bookings).set({
          contaPagadoraId: p.id, pagoCentavos: bk.pagoCentavos + restante, status: "confirmada", updatedAt: new Date(),
        }).where(eq(bookings.id, bk.id)).run();
      } else {
        tx.update(bookings).set({ status: "confirmada", updatedAt: new Date() }).where(eq(bookings.id, bk.id)).run();
      }
      const [atual] = tx.select().from(bookings).where(eq(bookings.id, bk.id)).all();
      auditNaTx(tx, req.usuario!.id, campaignId, "reserva.confirmada", { bookingId: bk.id, restante });
      return { replay: false, booking: atual, restante: Math.max(0, restante) };
    });
    res.json({ booking: bookingJson(out.booking, out.replay ? undefined : out.restante), ...(out.replay ? { replay: true } : {}) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 404) return erro(res, 404, msg);
    if (s === 403) return erro(res, 403, msg);
    if (s === 409) return erro(res, 409, msg);
    if (s === 422) return erro(res, 422, msg);
    if (s === 400) return erro(res, 400, msg);
    throw e;
  }
});

bookingsRouter.post("/:id/cancelar", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = cancelarSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  try {
    const out = db.transaction((tx) => {
      const [bk] = tx.select().from(bookings)
        .where(and(eq(bookings.id, req.params.id), eq(bookings.campaignId, campaignId))).limit(1).all();
      if (!bk) throw Object.assign(new Error("reserva_inexistente"), { status: 404 });
      if (!titularidadeReservaNaTx(tx, campaignId, req.membership!, {
        resourceType: bk.resourceType, resourceId: bk.resourceId,
        customerType: bk.customerType, customerId: bk.customerId,
      })) {
        throw Object.assign(new Error("sem_titularidade"), { status: 403 });
      }
      if (bk.status === "cancelada") return { replay: true, booking: bk, reembolso: 0 };
      if (!["aberta", "confirmada"].includes(bk.status)) {
        throw Object.assign(new Error("status_invalido"), { status: 409 });
      }
      const mundoMs = mundoAgoraNaTx(tx, campaignId);
      const pol = (bk.politicaCancelamento ?? {}) as Record<string, unknown>;
      // Política: reembolsavel=false → zero; fora de ate_mundo_ms →
      // multa_pct% retenção, resto reembolsado.
      let reembolso = bk.pagoCentavos;
      if (pol.reembolsavel === false) reembolso = 0;
      else {
        const ate = typeof pol.ate_mundo_ms === "number" ? pol.ate_mundo_ms : null;
        const multa = typeof pol.multa_pct === "number" ? pol.multa_pct : 0;
        if (ate != null && mundoMs > ate) reembolso = Math.round(bk.pagoCentavos * (1 - multa / 100));
      }
      // Estorno: crédito ao pagador, débito ao destino — pernas
      // inversas requestId-sufixed (mesmo padrão operacao_estornos).
      if (reembolso > 0 && bk.contaPagadoraId && bk.contaDestinoId) {
        const pag = tx.select().from(financialAccounts).where(eq(financialAccounts.id, bk.contaPagadoraId)).get()!;
        const dest = tx.select().from(financialAccounts).where(eq(financialAccounts.id, bk.contaDestinoId)).get()!;
        const base = d.requestId ?? `cancel:${bk.id}`;
        pernaFolha(tx, dest.id, campaignId, { kind: "estorno", amountCents: -reembolso, requestId: `${base}:estorno:destino`, counterparty: pag.name, createdBy: req.usuario!.id });
        pernaFolha(tx, pag.id, campaignId, { kind: "estorno", amountCents: reembolso, requestId: `${base}:estorno:pagador`, counterparty: dest.name, createdBy: req.usuario!.id });
      }
      tx.update(bookings).set({ status: "cancelada", updatedAt: new Date() }).where(eq(bookings.id, bk.id)).run();
      registrarEventoCivil(tx, {
        campaignId, atorId: req.usuario!.id,
        acao: "reserva.cancelada", entidade: "booking", entidadeId: bk.id,
        antes: { status: bk.status, pagoCentavos: bk.pagoCentavos },
        depois: { status: "cancelada", reembolsoCentavos: reembolso, motivo: d.motivo ?? null,
          resourceType: bk.resourceType, resourceId: bk.resourceId },
      });
      auditNaTx(tx, req.usuario!.id, campaignId, "reserva.cancelada", { bookingId: bk.id, reembolso });
      const [atual] = tx.select().from(bookings).where(eq(bookings.id, bk.id)).all();
      return { replay: false, booking: atual, reembolso };
    });
    res.json({ booking: bookingJson(out.booking), reembolsoCentavos: out.reembolso, ...(out.replay ? { replay: true } : {}) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 404) return erro(res, 404, msg);
    if (s === 403) return erro(res, 403, msg);
    if (s === 409) return erro(res, 409, msg);
    throw e;
  }
});
