// C-E1 (#411, contrato contratos-iii): eleições — ciclo dirigido
// pelo relógio de mundo; voto secreto (ballots nunca expostos — só
// agregado vencedores após apuração); candidatos registrados pelo
// mestre (membership ativa ou NPC); mesário/funcionário = NPC
// employments (fora do V1 — sem UI). Leitura pública mostra
// candidatos + status; apuração só após o fim.
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  auditLogs, characters, elections, memberships, territories,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";
import { mundoAgoraNaTx } from "../lib/relogio-mundo.js";
import { registrarEventoCivil } from "../lib/civil-organs.js";
import {
  candidatoElegivelNaTx, materializarEleicoesNaTx, registrarVotoNaTx,
  statusEleicaoEm, TIPOS_ELEICAO,
} from "../lib/eleicoes.js";

const db = getDb();
export const eleicoesRouter = Router({ mergeParams: true });
eleicoesRouter.use(requireAuth);

const cid = (req: Request) => req.params.campaignId as string;
const erro = (res: Response, status: number, mensagem: string) => res.status(status).json({ erro: mensagem });

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type ElectionRow = typeof elections.$inferSelect;

const requestIdCampo = z.string().trim().min(8).max(100).optional();

const criarSchema = z.object({
  territory_id: z.string().trim().min(1).max(200),
  tipo: z.enum(TIPOS_ELEICAO),
  titulo: z.string().trim().min(1).max(200),
  inicio_mundo_ms: z.number().int().positive(),
  fim_mundo_ms: z.number().int().positive(),
  candidatos: z.array(z.string().trim().min(1).max(200)).max(200).optional(),
  requestId: requestIdCampo,
}).strict();

const candidatoSchema = z.object({
  character_id: z.string().trim().min(1).max(200),
}).strict();

const votoSchema = z.object({
  candidate_character_id: z.string().trim().min(1).max(200),
}).strict();

const encerrarSchema = z.object({
  motivo: z.string().max(500).optional(),
}).strict();

function auditNaTx(tx: Tx, actorId: string | undefined, campaignId: string, action: string, detail: unknown) {
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: actorId ?? null, campaignId,
    guildId: null, action, detail: detail ?? null, createdAt: new Date(),
  }).run();
}

function hashPartes(membershipId: string, partes: Record<string, unknown>): string {
  return createHash("sha256").update(JSON.stringify({ ator: membershipId, ...partes })).digest("hex");
}

function fail(status: number, msg: string): never {
  throw Object.assign(new Error(msg), { status });
}

function eleicaoNaTx(tx: Tx, campaignId: string, eleicaoId: string): ElectionRow {
  const e = tx.select().from(elections)
    .where(and(eq(elections.id, eleicaoId), eq(elections.campaignId, campaignId))).get();
  if (!e) fail(404, "eleicao_inexistente");
  return e;
}

/** Projeção pública: NUNCA expõe votos individuais; vencedores só
 *  quando apurada/encerrada. `meuVoto` só para o próprio eleitor. */
function eleicaoJson(e: ElectionRow, opts?: { meuVoto?: string | null }) {
  const apurada = e.status === "apurada" || e.status === "encerrada";
  return {
    id: e.id, territoryId: e.territoryId, tipo: e.tipo, titulo: e.titulo,
    status: e.status, inicioMundoMs: e.inicioMundoMs, fimMundoMs: e.fimMundoMs,
    candidatos: e.candidatos ?? [],
    ...(apurada ? { vencedores: e.vencedores ?? [] } : {}),
    ...(opts?.meuVoto !== undefined ? { meuVoto: opts.meuVoto ?? null } : {}),
    createdAt: e.createdAt, updatedAt: e.updatedAt,
  };
}

function sincronizarStatus(tx: Tx, e: ElectionRow, mundoMs: number): ElectionRow {
  // Materializa transições temporais antes de ler (mesmo critério do
  // relógio — leitura nunca inventa estado).
  materializarEleicoesNaTx(tx, e.campaignId, mundoMs);
  return tx.select().from(elections).where(eq(elections.id, e.id)).get() ?? e;
}

// ----------------------------------------------------------------- ROTAS
// Leitura: qualquer autenticado (voto secreto — sem detalhe de votos).
eleicoesRouter.get("/", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const territoryId = typeof req.query.territory_id === "string" ? req.query.territory_id : null;
  const rows = db.select().from(elections).where(eq(elections.campaignId, campaignId)).all()
    .filter((e) => !territoryId || e.territoryId === territoryId)
    .sort((a, b) => b.inicioMundoMs - a.inicioMundoMs);
  res.json({ eleicoes: rows.map((e) => eleicaoJson(e)) });
});

eleicoesRouter.get("/:eleicaoId", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  try {
    const out = db.transaction((tx) => {
      const e = eleicaoNaTx(tx, campaignId, req.params.eleicaoId);
      const atual = sincronizarStatus(tx, e, mundoAgoraNaTx(tx, campaignId));
      return { e: atual };
    });
    res.json({ eleicao: eleicaoJson(out.e) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404) return erro(res, 404, (e as Error).message);
    throw e;
  }
});

// Criação: mestre-only (convocação é ato do poder público).
eleicoesRouter.post("/", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  const b = criarSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  if (d.fim_mundo_ms <= d.inicio_mundo_ms) return erro(res, 422, "janela_invalida");
  const terr = db.select().from(territories)
    .where(and(eq(territories.id, d.territory_id), eq(territories.campaignId, campaignId))).get();
  if (!terr) return erro(res, 404, "territorio_inexistente");
  const hash = d.requestId ? hashPartes(req.membership!.id, { ...d }) : null;
  try {
    const out = db.transaction((tx) => {
      if (d.requestId) {
        const ex = tx.select().from(elections)
          .where(and(eq(elections.campaignId, campaignId), eq(elections.requestId, d.requestId!))).get();
        if (ex) {
          if (ex.payloadHash === hash) return { replay: true, eleicao: ex };
          fail(409, "request_divergente");
        }
      }
      const id = crypto.randomUUID();
      const agora = new Date();
      const candidatos = d.candidatos ?? [];
      for (const c of candidatos) {
        if (!candidatoElegivelNaTx(tx, campaignId, c)) fail(422, `candidato_invalido:${c}`);
      }
      tx.insert(elections).values({
        id, campaignId, territoryId: d.territory_id,
        tipo: d.tipo, titulo: d.titulo,
        status: "convocatoria",
        inicioMundoMs: d.inicio_mundo_ms, fimMundoMs: d.fim_mundo_ms,
        candidatos, vencedores: null,
        requestId: d.requestId ?? null, payloadHash: hash,
        createdAt: agora, updatedAt: agora,
      }).run();
      const [eleicao] = tx.select().from(elections).where(eq(elections.id, id)).all();
      auditNaTx(tx, req.usuario!.id, campaignId, "eleicao.convocada", {
        eleicaoId: id, tipo: d.tipo, titulo: d.titulo, territoryId: d.territory_id,
      });
      return { replay: false, eleicao };
    });
    res.status(out.replay ? 200 : 201).json({
      eleicao: eleicaoJson(out.eleicao),
      ...(out.replay ? { replay: true } : {}),
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 404) return erro(res, 404, msg.split(":")[0]);
    if (s === 409) return erro(res, 409, msg);
    if (s === 422) return erro(res, 422, msg);
    throw e;
  }
});

// Candidatura: mestre-only, enquanto não apurada/encerrada.
eleicoesRouter.post("/:eleicaoId/candidatos", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  const b = candidatoSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  try {
    const out = db.transaction((tx) => {
      const e = eleicaoNaTx(tx, campaignId, req.params.eleicaoId);
      if (e.status === "apurada" || e.status === "encerrada") fail(409, "eleicao_encerrada");
      if (!candidatoElegivelNaTx(tx, campaignId, d.character_id)) fail(422, "candidato_invalido");
      const candidatos = new Set<string>((e.candidatos as string[] | null) ?? []);
      candidatos.add(d.character_id);
      tx.update(elections).set({ candidatos: [...candidatos], updatedAt: new Date() })
        .where(eq(elections.id, e.id)).run();
      const atual = tx.select().from(elections).where(eq(elections.id, e.id)).get()!;
      auditNaTx(tx, req.usuario!.id, campaignId, "eleicao.candidatura", {
        eleicaoId: e.id, characterId: d.character_id,
      });
      return { eleicao: atual };
    });
    res.status(200).json({ eleicao: eleicaoJson(out.eleicao) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 404) return erro(res, 404, msg);
    if (s === 409) return erro(res, 409, msg);
    if (s === 422) return erro(res, 422, msg);
    throw e;
  }
});

// Voto: eleitor = personagem do próprio usuário (membership dona).
eleicoesRouter.post("/:eleicaoId/votos", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = votoSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  try {
    const out = db.transaction((tx) => {
      const e = eleicaoNaTx(tx, campaignId, req.params.eleicaoId);
      const atual = sincronizarStatus(tx, e, mundoAgoraNaTx(tx, campaignId));
      if (atual.status !== "votacao") fail(409, "votacao_fechada");
      if (!((atual.candidatos as string[] | null) ?? []).includes(d.candidate_character_id)) fail(422, "candidato_nao_registrado");
      // Eleitor = personagem do usuário autenticado (membership ativa).
      const [eleitor] = tx.select({ id: characters.id }).from(characters)
        .innerJoin(memberships, eq(characters.membershipId, memberships.id))
        .where(and(
          eq(characters.campaignId, campaignId),
          eq(memberships.userId, req.usuario!.id),
          eq(memberships.status, "ativo"),
        )).limit(1).all();
      if (!eleitor) fail(403, "sem_personagem");
      const r = registrarVotoNaTx(tx, atual, eleitor.id, d.candidate_character_id, mundoAgoraNaTx(tx, campaignId));
      if (r === "duplicado") fail(409, "voto_duplicado");
      auditNaTx(tx, req.usuario!.id, campaignId, "eleicao.voto", {
        eleicaoId: e.id, voterCharacterId: eleitor.id, // audit privado — nunca timeline
      });
      return { votou: true };
    });
    res.status(201).json(out);
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 404) return erro(res, 404, msg);
    if (s === 403) return erro(res, 403, msg);
    if (s === 409) return erro(res, 409, msg);
    if (s === 422) return erro(res, 422, msg);
    throw e;
  }
});

// Encerramento manual: mestre (ex.: eleição sem votos / anulação).
eleicoesRouter.post("/:eleicaoId/encerrar", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  const b = encerrarSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  try {
    const out = db.transaction((tx) => {
      const e = eleicaoNaTx(tx, campaignId, req.params.eleicaoId);
      if (e.status === "encerrada") fail(409, "ja_encerrada");
      tx.update(elections).set({ status: "encerrada", updatedAt: new Date() })
        .where(eq(elections.id, e.id)).run();
      const atual = tx.select().from(elections).where(eq(elections.id, e.id)).get()!;
      registrarEventoCivil(tx, {
        campaignId, acao: "eleicao.encerrada", entidade: "election" as never,
        entidadeId: e.id, antes: null,
        depois: { status: "encerrada", tipo: e.tipo, titulo: e.titulo, motivo: d.motivo ?? null },
      });
      auditNaTx(tx, req.usuario!.id, campaignId, "eleicao.encerrada", {
        eleicaoId: e.id, motivo: d.motivo ?? null,
      });
      return { eleicao: atual };
    });
    res.status(200).json({ eleicao: eleicaoJson(out.eleicao) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 404) return erro(res, 404, msg);
    if (s === 409) return erro(res, 409, msg);
    throw e;
  }
});
