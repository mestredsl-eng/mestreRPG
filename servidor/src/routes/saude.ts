// C-V1 (#411, contrato contratos-I): saúde diegética — prontuário
// mínimo sobre bookings F1 (resourceType='world_place' em place de
// saúde). Agendamento = POST /bookings existente; este router cuida
// da camada clínica: conclusão por mestre/atendente da empresa de
// saúde, cobrança via conta do paciente (contaPagadoraNaTx +
// pernaFolha → conta da empresa ou erário do território), sigilo
// por dadosRestritos (diagnóstico nunca projetado a terceiros),
// evento civil saude.atendimento sanitizado.
// DECISÃO PAI: zero migration — reuso de bookings+ledger conforme
// preferência do contrato ("sem migration se couber").
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  auditLogs, bookings, characters, memberships, worldPlaces,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";
import { registrarEventoCivil } from "../lib/civil-organs.js";
import { mundoAgoraNaTx } from "../lib/relogio-mundo.js";
import { pernaFolha } from "../lib/folha.js";
import {
  contaDestinoSaudeNaTx, contaPagadoraSaudeNaTx, materializarProntuariosEmergenciaNaTx,
  placeSaudeNaTx, podeAtenderSaudeNaTx, saudeDoBooking,
  type SaudeBookingData,
} from "../lib/saude.js";

const db = getDb();
export const saudeRouter = Router({ mergeParams: true });
saudeRouter.use(requireAuth);

const cid = (req: Request) => req.params.campaignId as string;
const erro = (res: Response, status: number, mensagem: string) => res.status(status).json({ erro: mensagem });
const isMestre = (req: Request) => req.membership?.role === "mestre";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type BookingRow = typeof bookings.$inferSelect;

const concluirSchema = z.object({
  diagnostico: z.string().trim().min(1).max(2000),
  tratamento: z.string().trim().min(1).max(4000),
  status: z.enum(["concluido", "cronico"]).optional(),
  custo_cents: z.number().int().min(0).max(1_000_000_000).optional(),
  conta_id: z.string().trim().min(1).max(200).optional(),
  requestId: z.string().trim().min(8).max(100).optional(),
}).strict();

function auditNaTx(tx: Tx, actorId: string | undefined, campaignId: string, action: string, detail: unknown) {
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: actorId ?? null, campaignId,
    guildId: null, action, detail: detail ?? null, createdAt: new Date(),
  }).run();
}

function fail(status: number, msg: string): never {
  throw Object.assign(new Error(msg), { status });
}

/** Place do booking é unidade de saúde? Devolve place ou null. */
function placeDoBookingSaudeNaTx(tx: Tx, campaignId: string, bk: BookingRow) {
  if (bk.resourceType !== "world_place") return null;
  return placeSaudeNaTx(tx, campaignId, bk.resourceId);
}

function bookingSaudeJson(b: BookingRow, place: typeof worldPlaces.$inferSelect | null, detalhado: boolean) {
  const s = saudeDoBooking(b);
  return {
    bookingId: b.id,
    resourceId: b.resourceId,
    placeNome: place?.nome ?? null,
    placeTipo: place?.tipo ?? null,
    customerType: b.customerType,
    customerId: b.customerId,
    status: b.status,
    startMundoMs: b.startMundoMs,
    endMundoMs: b.endMundoMs,
    precoCentavos: b.precoCentavos,
    pagoCentavos: b.pagoCentavos,
    // prontuário — só quem já enxerga o booking (titular/mestre)
    saude: s ? {
      diagnostico: s.diagnostico ?? null,
      tratamento: s.tratamento ?? null,
      status: s.status ?? "aberto",
      custo_cents: s.custo_cents ?? null,
      concluido_em_mundo_ms: s.concluido_em_mundo_ms ?? null,
      origem: s.origem ?? null,
      ...(detalhado ? { concluido_por: s.concluido_por ?? null, ref_call_id: s.ref_call_id ?? null } : {}),
    } : null,
  };
}

function meusPersonagensNaTx(dbLike: Tx | typeof db, campaignId: string, userId: string): string[] {
  const mems = dbLike.select({ id: memberships.id }).from(memberships)
    .where(and(eq(memberships.campaignId, campaignId), eq(memberships.userId, userId), eq(memberships.status, "ativo"))).all().map((m) => m.id);
  if (!mems.length) return [];
  return dbLike.select({ id: characters.id }).from(characters)
    .where(and(eq(characters.campaignId, campaignId), inArray(characters.membershipId, mems))).all().map((r) => r.id);
}

// ------------------------------------------------------------ ATENDIMENTOS
// Lista de atendimentos de saúde — mestre vê todos; jogador vê os
// seus (customer = personagem próprio). dados.saude NUNCA vaza:
// o filtro já restringe ao titular.
saudeRouter.get("/atendimentos", requirePapel("mestre", "jogador"), (req, res) => {
  const campaignId = cid(req);
  const rows = db.select().from(bookings)
    .where(and(eq(bookings.campaignId, campaignId), eq(bookings.resourceType, "world_place")))
    .orderBy(bookings.startMundoMs).limit(500).all();
  const comSaude = rows.filter((b) => saudeDoBooking(b) != null || ehCandidatoSaude(db, campaignId, b));
  let visiveis = comSaude;
  const mestre = isMestre(req);
  if (!mestre) {
    const meus = new Set(meusPersonagensNaTx(db, campaignId, req.usuario!.id));
    visiveis = comSaude.filter((b) =>
      (b.customerType === "personagem" && meus.has(b.customerId)));
  }
  const places = new Map<string, typeof worldPlaces.$inferSelect>();
  const out = visiveis.map((b) => {
    if (!places.has(b.resourceId)) {
      const p = db.select().from(worldPlaces)
        .where(and(eq(worldPlaces.id, b.resourceId), eq(worldPlaces.campaignId, campaignId))).get();
      if (p) places.set(b.resourceId, p);
    }
    return bookingSaudeJson(b, places.get(b.resourceId) ?? null, mestre);
  });
  res.json({ atendimentos: out });
});

// Candidato = booking em world_place que É saúde (mesmo sem dados.saude
// ainda — atendimento agendado ainda não concluído).
function ehCandidatoSaude(dbLike: Tx | typeof db, campaignId: string, b: BookingRow): boolean {
  return placeSaudeNaTx(dbLike as Tx, campaignId, b.resourceId) != null;
}

// Prontuário de um personagem — titular (personagem próprio) ou
// mestre. Cronicos/concluídos incluídos; sigilo garantido pelo
// escopo (nunca lista de terceiros).
saudeRouter.get("/prontuario/:characterId", requirePapel("mestre", "jogador"), (req, res) => {
  const campaignId = cid(req);
  const characterId = req.params.characterId;
  try {
    const out = db.transaction((tx) => {
      // C-V1 ponte emergência (adjudicação 7362279760): materializa
      // prontuários de chamadas 'medica' resolvidas — backfill lazy
      // idempotente garante que o prontuário está completo mesmo sem
      // avanço de relógio desde a resolução.
      materializarProntuariosEmergenciaNaTx(tx, campaignId);
      const ch = tx.select({ id: characters.id, membershipId: characters.membershipId })
        .from(characters).where(and(eq(characters.id, characterId), eq(characters.campaignId, campaignId))).get();
      if (!ch) fail(404, "personagem_inexistente");
      const mestre = isMestre(req);
      if (!mestre) {
        const meu = tx.select({ id: memberships.id }).from(memberships)
          .where(and(eq(memberships.id, ch.membershipId!), eq(memberships.userId, req.usuario!.id), eq(memberships.status, "ativo"))).get();
        if (!meu) fail(403, "sem_titularidade");
      }
      const rows = tx.select().from(bookings).where(and(
        eq(bookings.campaignId, campaignId),
        eq(bookings.resourceType, "world_place"),
        eq(bookings.customerType, "personagem"),
        eq(bookings.customerId, characterId),
      )).all();
      const atendimentos = rows
        .map((b) => {
          const s = saudeDoBooking(b);
          const p = placeDoBookingSaudeNaTx(tx, campaignId, b);
          // Ponte emergência: place da chamada pode não ser unidade
          // de saúde — o registro vale pelo origem='emergencia'.
          if (!p && s?.origem !== "emergencia") return null;
          return bookingSaudeJson(b, p, mestre);
        })
        .filter((x): x is NonNullable<typeof x> => x != null)
        .sort((a, b) => (b.startMundoMs ?? 0) - (a.startMundoMs ?? 0));
      return { characterId, atendimentos };
    });
    res.json(out);
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404 || s === 403) return erro(res, s, (e as Error).message);
    throw e;
  }
});

// Conclusão do atendimento — mestre OU membro com employment ativo
// na empresa dona do place de saúde. Grava prontuário em
// dados.saude + dadosRestritos=true; custo_cents cobra do paciente
// via contaPagadoraNaTx→pernaFolha para a conta da empresa/erário.
saudeRouter.post("/atendimentos/:bookingId/concluir", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = concluirSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  try {
    const out = db.transaction((tx) => {
      const bk = tx.select().from(bookings)
        .where(and(eq(bookings.id, req.params.bookingId), eq(bookings.campaignId, campaignId))).get();
      if (!bk) fail(404, "reserva_inexistente");
      const place = placeDoBookingSaudeNaTx(tx, campaignId, bk);
      if (!place) fail(422, "place_nao_saude");
      if (!podeAtenderSaudeNaTx(tx, campaignId, place, req.membership?.id ?? null, isMestre(req))) {
        fail(403, "sem_atendimento");
      }
      const dados = { ...((bk.dados ?? {}) as Record<string, unknown>) };
      const saudeAtual = (dados.saude ?? null) as (SaudeBookingData & { request_id?: string }) | null;
      // Replay idempotente: mesmo requestId já concluído → devolve.
      if (d.requestId && saudeAtual?.request_id === d.requestId && saudeAtual?.concluido_em_mundo_ms) {
        return { replay: true, booking: bk, saude: saudeAtual };
      }
      if (saudeAtual?.concluido_em_mundo_ms) fail(409, "atendimento_ja_concluido");
      // Só reservas abertas/confirmadas/em curso podem virar atendimento.
      // Cancelada, expirada, no_show ou já realizada nunca pode gerar
      // prontuário/cobrança por este endpoint.
      if (!["aberta", "confirmada", "em_curso"].includes(bk.status)) {
        fail(409, "reserva_encerrada");
      }
      const mundoMs = mundoAgoraNaTx(tx, campaignId);
      // Cobrança: custo explícito → preço do booking; restante não
      // pago cobra do paciente (mesmo padrão confirmar F1).
      let pagoAdicional = 0;
      if (d.custo_cents != null && d.custo_cents > 0) {
        const preco = d.custo_cents;
        const restante = preco - bk.pagoCentavos;
        if (restante > 0) {
          const pagador = contaPagadoraSaudeNaTx(tx, campaignId, bk.customerType, bk.customerId, d.conta_id ?? bk.contaPagadoraId ?? undefined);
          if (typeof pagador === "string") {
            const st = pagador === "pagador_invalido" ? 404
              : pagador === "pagador_ambiguo" ? 409 : 422;
            fail(st, pagador);
          }
          if (pagador.balanceCents < restante) fail(422, "saldo_insuficiente");
          const destino = contaDestinoSaudeNaTx(tx, campaignId, place);
          if (!destino) fail(422, "sem_conta_destino");
          const base = d.requestId ?? `saude:${bk.id}`;
          pernaFolha(tx, pagador.id, campaignId, {
            kind: "atendimento", amountCents: -restante,
            requestId: `${base}:out`, counterparty: destino.name,
            createdBy: req.usuario!.id,
          });
          pernaFolha(tx, destino.id, campaignId, {
            kind: "atendimento", amountCents: restante,
            requestId: `${base}:in`, counterparty: pagador.name,
            createdBy: req.usuario!.id,
          });
          pagoAdicional = restante;
          tx.update(bookings).set({
            precoCentavos: preco, pagoCentavos: bk.pagoCentavos + restante,
            contaPagadoraId: pagador.id, contaDestinoId: destino.id,
            updatedAt: new Date(),
          }).where(eq(bookings.id, bk.id)).run();
        }
      }
      const saude: SaudeBookingData & { request_id?: string } = {
        diagnostico: d.diagnostico,
        tratamento: d.tratamento,
        status: d.status ?? "concluido",
        custo_cents: d.custo_cents ?? saudeAtual?.custo_cents ?? null,
        concluido_em_mundo_ms: mundoMs,
        concluido_por: isMestre(req) ? `user:${req.usuario!.id}` : `membership:${req.membership!.id}`,
        ...(d.requestId ? { request_id: d.requestId } : {}),
      };
      dados.saude = saude;
      const upd = tx.update(bookings).set({
        status: "realizada",
        dados, dadosRestritos: true, updatedAt: new Date(),
      }).where(and(
        eq(bookings.id, bk.id),
        inArray(bookings.status, ["aberta", "confirmada", "em_curso"]),
      )).returning().all();
      if (upd.length !== 1) fail(409, "reserva_encerrada");
      const novo = upd[0] ?? bk;
      auditNaTx(tx, req.usuario!.id, campaignId, "saude.atendimento_concluido", {
        bookingId: bk.id, placeId: place.id, custoCents: d.custo_cents ?? null,
        bookingStatusAntes: bk.status, bookingStatusDepois: "realizada",
      });
      // Evento civil PÚBLICO sanitizado — diagnóstico/tratamento são
      // dadosRestritos e NUNCA saem no depois.
      registrarEventoCivil(tx, {
        campaignId,
        acao: "saude.atendimento",
        entidade: "booking",
        entidadeId: bk.id,
        antes: { bookingStatus: bk.status },
        depois: {
          bookingStatus: "realizada", status: saude.status, placeId: place.id,
          customerType: bk.customerType, customerId: bk.customerId,
        },
      });
      return { replay: false, booking: novo, saude, pagoAdicional };
    });
    const s = out.saude as SaudeBookingData | undefined;
    res.status(out.replay ? 200 : 201).json({
      bookingId: req.params.bookingId,
      saude: {
        diagnostico: s?.diagnostico, tratamento: s?.tratamento,
        status: s?.status, custo_cents: s?.custo_cents,
        concluido_em_mundo_ms: s?.concluido_em_mundo_ms,
      },
      ...(out.replay ? { replay: true } : { cobrado_cents: out.pagoAdicional }),
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404 || s === 403 || s === 409 || s === 422 || s === 400) {
      return erro(res, s, (e as Error).message);
    }
    throw e;
  }
});
