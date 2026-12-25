// C-S1 (#411, contrato contratos-iii): incidentes de segurança —
// vítima/mestre reporta no place; empresa-segurança (app_seguranca)
// despacha NPC guarda|policial; resolução por ticks do relógio com
// rateio fail-soft; gravidade 'grave' → legal_case automático.
// Eventos civis públicos SANITIZADOS (sem descrição/custos — só
// detalhe de envolvidos/mestre e audit_logs). Idempotência
// requestId+payloadHash.
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { createHash } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  auditLogs, characters, incidents, memberships, worldPlaces,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";
import { registrarEventoCivil } from "../lib/civil-organs.js";
import { mundoAgoraNaTx } from "../lib/relogio-mundo.js";
import { reconciliarDespachosEncerradosNaTx } from "../lib/pol2-despacho.js";
import {
  custoIncidenteCentsNaTx, despacharIncidenteNaTx, empresaSegurancaNaTx,
  GRAVIDADES_INCIDENTE, TIPOS_INCIDENTE,
} from "../lib/seguranca.js";
import { passageiroDoUsuarioNaTx } from "../lib/corridas.js";

const db = getDb();
export const segurancaRouter = Router({ mergeParams: true });
segurancaRouter.use(requireAuth);

const cid = (req: Request) => req.params.campaignId as string;
const erro = (res: Response, status: number, mensagem: string) => res.status(status).json({ erro: mensagem });
const isMestre = (req: Request) => req.membership?.role === "mestre";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type DbLike = Tx | typeof db;
type IncidenteRow = typeof incidents.$inferSelect;

const requestIdCampo = z.string().trim().min(8).max(100).optional();

const createSchema = z.object({
  tipo: z.enum(TIPOS_INCIDENTE),
  place_id: z.string().trim().min(1).max(200).optional(),
  character_id: z.string().trim().min(1).max(200).optional(),
  gravidade: z.enum(GRAVIDADES_INCIDENTE).optional(),
  descricao: z.string().max(1000).optional(),
  procedure_id: z.string().trim().min(1).max(200).optional(),
  requestId: requestIdCampo,
}).strict();

const arquivarSchema = z.object({
  motivo: z.string().max(500).optional(),
}).strict();

function auditNaTx(tx: Tx, actorId: string | undefined, campaignId: string, action: string, detail: unknown) {
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: actorId ?? null, campaignId,
    guildId: null, action, detail: detail ?? null, createdAt: new Date(),
  }).run();
}

function hashIncidente(membershipId: string, partes: Record<string, unknown>): string {
  return createHash("sha256").update(JSON.stringify({ ator: membershipId, ...partes })).digest("hex");
}

function fail(status: number, msg: string): never {
  throw Object.assign(new Error(msg), { status });
}

/** Evento civil PÚBLICO sanitizado — nunca descrição, custos ou ids
 *  de partes (valores só em audit_logs e no detalhe restrito). */
function eventoIncidente(tx: Tx, campaignId: string, acao: string, inc: IncidenteRow) {
  registrarEventoCivil(tx, {
    campaignId,
    acao: acao as never,
    entidade: "security_incident" as never,
    entidadeId: inc.id,
    antes: null,
    depois: {
      status: inc.status, tipo: inc.tipo, gravidade: inc.gravidade,
      placeId: inc.placeId,
    },
  });
}

/** Projeção pública — fato do mundo, sem dados do reportador nem custos. */
function incidentePublicoJson(i: IncidenteRow) {
  return {
    id: i.id, tipo: i.tipo, status: i.status, gravidade: i.gravidade,
    placeId: i.placeId,
    despachadoParaTipo: "npc",
    abertoMundoMs: i.abertoMundoMs, fimMundoMs: i.fimMundoMs,
    createdAt: i.createdAt, updatedAt: i.updatedAt,
  };
}

/** Detalhe restrito a reportador/mestre — inclui descrição e custos. */
function incidenteDetalheJson(i: IncidenteRow) {
  return {
    ...incidentePublicoJson(i),
    characterId: i.characterId,
    despachadoParaId: i.despachadoParaId,
    procedureId: i.procedureId,
    custos: i.custos,
    descricao: i.descricao,
  };
}

function personagensDoUsuarioNaTx(tx: DbLike, campaignId: string, userId: string): string[] {
  return tx.select({ id: characters.id }).from(characters)
    .innerJoin(memberships, eq(characters.membershipId, memberships.id))
    .where(and(
      eq(characters.campaignId, campaignId),
      eq(memberships.campaignId, campaignId),
      eq(memberships.userId, userId),
      eq(memberships.status, "ativo"),
    )).all().map((r) => r.id);
}

function incidenteNaTx(tx: Tx, campaignId: string, incidenteId: string): IncidenteRow {
  const i = tx.select().from(incidents)
    .where(and(eq(incidents.id, incidenteId), eq(incidents.campaignId, campaignId))).get();
  if (!i) fail(404, "incidente_inexistente");
  return i;
}

/** Reportador/vítima: personagem do usuário; mestre pode indicar
 *  qualquer personagem jogável da campanha (mesma régua C-V2). */
function reportadorNaTx(tx: Tx, campaignId: string, userId: string, characterId: string | undefined, mestre: boolean) {
  if (characterId && mestre) {
    const ch = tx.select().from(characters)
      .where(and(eq(characters.id, characterId), eq(characters.campaignId, campaignId))).get();
    if (!ch || ch.isNpc || (ch.status !== "aprovada" && ch.status !== "reaberta")) return null;
    return ch;
  }
  return passageiroDoUsuarioNaTx(tx, campaignId, userId, characterId);
}

// ---------------------------------------------------------------- POST /
segurancaRouter.post("/", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = createSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  const membership = req.membership!;
  const hash = d.requestId ? hashIncidente(membership.id, { ...d }) : null;
  try {
    const out = db.transaction((tx) => {
      if (d.requestId) {
        const ex = tx.select().from(incidents)
          .where(and(eq(incidents.campaignId, campaignId), eq(incidents.requestId, d.requestId!))).get();
        if (ex) {
          if (ex.payloadHash === hash) return { replay: true, incidente: ex };
          fail(409, "request_divergente");
        }
      }
      const reportador = reportadorNaTx(tx, campaignId, req.usuario!.id, d.character_id, isMestre(req));
      if (!reportador) fail(422, d.character_id ? "personagem_invalido" : "personagem_ambiguo");
      const placeId = d.place_id ?? reportador.currentPlaceId;
      if (!placeId) fail(422, "local_nao_fixado");
      const place = tx.select().from(worldPlaces)
        .where(and(eq(worldPlaces.id, placeId), eq(worldPlaces.campaignId, campaignId))).get();
      if (!place || place.arquivado) fail(404, "lugar_inexistente");
      const mundoMs = mundoAgoraNaTx(tx, campaignId);
      // Custo snapshot: empresa-segurança quando existe; sem ela o
      // incidente ainda nasce (resolução manual/mestre depois) —
      // custo null = sem valor inventado.
      const op = empresaSegurancaNaTx(tx, campaignId, d.tipo);
      const segurancaCompany = op !== "ausente" && op !== "ambigua" && op !== "sem_conta" ? op.company : null;
      const custoCents = segurancaCompany ? custoIncidenteCentsNaTx(tx, campaignId, segurancaCompany, d.tipo) : null;
      const id = crypto.randomUUID();
      const agora = new Date();
      tx.insert(incidents).values({
        id, campaignId,
        placeId: place.id, characterId: reportador.id,
        tipo: d.tipo, status: "reportado",
        gravidade: d.gravidade ?? "moderada",
        descricao: d.descricao ?? null,
        procedureId: d.procedure_id ?? null,
        custos: { valor_cents: custoCents, origem: segurancaCompany ? "empresa" : "campanha" },
        abertoMundoMs: mundoMs,
        requestId: d.requestId ?? null, payloadHash: hash,
        data: {},
        createdAt: agora, updatedAt: agora,
      }).run();
      let [inc] = tx.select().from(incidents).where(eq(incidents.id, id)).all();
      eventoIncidente(tx, campaignId, "seguranca.incidente", inc);
      // Despacho imediato NaTx (mesmo padrão C-V2): empresa ausente/
      // ambígua/sem conta ou NPC ocupado → fica 'reportado' e o hook
      // do relógio tenta de novo a cada avanço.
      if (despacharIncidenteNaTx(tx, inc, mundoMs)) {
        [inc] = tx.select().from(incidents).where(eq(incidents.id, id)).all();
        eventoIncidente(tx, campaignId, "seguranca.incidente", inc);
      }
      auditNaTx(tx, req.usuario!.id, campaignId, "seguranca.incidente", {
        incidenteId: id, tipo: d.tipo, placeId: place.id,
        characterId: reportador.id, custoCents, status: inc.status,
      });
      return { replay: false, incidente: inc };
    });
    const detalhado = isMestre(req) || out.incidente.characterId != null &&
      personagensDoUsuarioNaTx(db, campaignId, req.usuario!.id).includes(out.incidente.characterId);
    res.status(out.replay ? 200 : 201).json({
      incidente: out.replay || detalhado ? incidenteDetalheJson(out.incidente) : incidentePublicoJson(out.incidente),
      ...(out.replay ? { replay: true } : {}),
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 404) return erro(res, 404, msg);
    if (s === 400) return erro(res, 400, msg);
    if (s === 403) return erro(res, 403, msg);
    if (s === 409) return erro(res, 409, msg);
    if (s === 422) return erro(res, 422, msg);
    throw e;
  }
});

// ---------------------------------------------------------------- GETs
segurancaRouter.get("/", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const rows = db.select().from(incidents)
    .where(eq(incidents.campaignId, campaignId)).all();
  const meus = personagensDoUsuarioNaTx(db, campaignId, req.usuario!.id);
  res.json({
    incidentes: rows.map((i) => (isMestre(req) || (i.characterId != null && meus.includes(i.characterId))
      ? incidenteDetalheJson(i) : incidentePublicoJson(i))),
  });
});

segurancaRouter.get("/:incidenteId", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const inc = db.select().from(incidents)
    .where(and(eq(incidents.id, req.params.incidenteId), eq(incidents.campaignId, campaignId))).get();
  if (!inc) return erro(res, 404, "incidente_inexistente");
  const meus = personagensDoUsuarioNaTx(db, campaignId, req.usuario!.id);
  const detalhe = isMestre(req) || (inc.characterId != null && meus.includes(inc.characterId));
  res.json({ incidente: detalhe ? incidenteDetalheJson(inc) : incidentePublicoJson(inc) });
});

// ------------------------------------------------------------- arquivar
segurancaRouter.post("/:incidenteId/arquivar", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  const b = arquivarSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  try {
    const out = db.transaction((tx) => {
      const inc = incidenteNaTx(tx, campaignId, req.params.incidenteId);
      if (inc.status === "arquivado") fail(409, "ja_arquivado");
      const mundoMs = mundoAgoraNaTx(tx, campaignId);
      tx.update(incidents).set({
        status: "arquivado", fimMundoMs: mundoMs,
        data: {
          ...((inc.data ?? {}) as Record<string, unknown>),
          ...(d.motivo ? { motivo_arquivamento: d.motivo } : {}),
        },
        updatedAt: new Date(),
      }).where(eq(incidents.id, inc.id)).run();
      const atual = tx.select().from(incidents).where(eq(incidents.id, inc.id)).get()!;
      eventoIncidente(tx, campaignId, "seguranca.incidente", atual);
      // Libera equipes policiais na mesma transação do arquivamento.
      reconciliarDespachosEncerradosNaTx(tx, campaignId, mundoMs);
      auditNaTx(tx, req.usuario!.id, campaignId, "seguranca.incidente_arquivado", {
        incidenteId: inc.id, motivo: d.motivo ?? null,
      });
      return { incidente: atual };
    });
    res.status(200).json({ incidente: incidenteDetalheJson(out.incidente) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 404) return erro(res, 404, msg);
    if (s === 409) return erro(res, 409, msg);
    throw e;
  }
});
