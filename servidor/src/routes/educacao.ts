// C-ED1 (#411, contrato contratos-iii): educação — cursos globais ou
// por lugar; matrícula cobra via ledger e emite certificado na
// conclusão (hook do relógio). Presencial usa bookings F1 no place
// (camada de app). Eventos educacao.* sanitizados na timeline.
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  auditLogs, certificates, characters, courses, enrollments,
  memberships, worldPlaces,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";
import { mundoAgoraNaTx } from "../lib/relogio-mundo.js";
import { registrarEventoCivil } from "../lib/civil-organs.js";
import {
  cobrarMatriculaNaTx, materializarCursosNaTx, personagemMatriculavelNaTx,
} from "../lib/educacao.js";

const db = getDb();
export const educacaoRouter = Router({ mergeParams: true });
educacaoRouter.use(requireAuth);

const cid = (req: Request) => req.params.campaignId as string;
const erro = (res: Response, status: number, mensagem: string) => res.status(status).json({ erro: mensagem });

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type CourseRow = typeof courses.$inferSelect;
type EnrollmentRow = typeof enrollments.$inferSelect;

const requestIdCampo = z.string().trim().min(8).max(100).optional();

const cursoSchema = z.object({
  world_place_id: z.string().trim().min(1).max(200).nullable().optional(),
  titulo: z.string().trim().min(1).max(200),
  disciplina: z.string().trim().min(1).max(200),
  nivel: z.string().trim().min(1).max(100),
  duracao_mundo_horas: z.number().int().min(1).max(24 * 365 * 10),
  custo_cents: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
  requestId: requestIdCampo,
}).strict();

const matriculaSchema = z.object({
  character_id: z.string().trim().min(1).max(200).optional(), // default: personagem do usuário
  requestId: requestIdCampo,
}).strict();

const evadirSchema = z.object({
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

function cursoNaTx(tx: Tx, campaignId: string, cursoId: string): CourseRow {
  const c = tx.select().from(courses)
    .where(and(eq(courses.id, cursoId), eq(courses.campaignId, campaignId))).get();
  if (!c) fail(404, "curso_inexistente");
  return c;
}

function matriculaNaTx(tx: Tx, campaignId: string, matriculaId: string): EnrollmentRow {
  const m = tx.select({ enr: enrollments, curso: courses })
    .from(enrollments).innerJoin(courses, eq(enrollments.courseId, courses.id))
    .where(and(eq(enrollments.id, matriculaId), eq(courses.campaignId, campaignId))).get();
  if (!m) fail(404, "matricula_inexistente");
  return m.enr;
}

function cursoJson(c: CourseRow) {
  return {
    id: c.id, worldPlaceId: c.worldPlaceId, titulo: c.titulo,
    disciplina: c.disciplina, nivel: c.nivel,
    duracaoMundoHoras: c.duracaoMundoHoras, custoCents: c.custoCents,
    createdAt: c.createdAt, updatedAt: c.updatedAt,
  };
}

function matriculaJson(m: EnrollmentRow, opts?: { codigoCertificado?: string | null }) {
  return {
    id: m.id, courseId: m.courseId, characterId: m.characterId,
    status: m.status, inicioMundoMs: m.inicioMundoMs, fimMundoMs: m.fimMundoMs,
    certificateId: m.certificateId,
    ...(opts?.codigoCertificado !== undefined ? { codigoCertificado: opts.codigoCertificado ?? null } : {}),
    createdAt: m.createdAt, updatedAt: m.updatedAt,
  };
}

function sincronizar(tx: Tx, campaignId: string, mundoMs: number) {
  materializarCursosNaTx(tx, campaignId, mundoMs);
}

/** Personagem do usuário autenticado na campanha (membership ativa). */
function personagemDoUsuario(tx: Tx, campaignId: string, userId: string) {
  const [ch] = tx.select({ id: characters.id }).from(characters)
    .innerJoin(memberships, eq(characters.membershipId, memberships.id))
    .where(and(
      eq(characters.campaignId, campaignId),
      eq(memberships.userId, userId),
      eq(memberships.status, "ativo"),
    )).limit(1).all();
  return ch ?? null;
}

/** Titular da matrícula: dono do personagem (membership) ou mestre. */
function titularMatricula(tx: Tx, campaignId: string, m: EnrollmentRow, userId: string, ehMestre: boolean): boolean {
  if (ehMestre) return true;
  const ch = tx.select({ membershipId: characters.membershipId }).from(characters)
    .where(and(eq(characters.id, m.characterId), eq(characters.campaignId, campaignId))).get();
  if (!ch?.membershipId) return false;
  const mem = tx.select({ userId: memberships.userId, status: memberships.status }).from(memberships)
    .where(eq(memberships.id, ch.membershipId)).get();
  return mem?.userId === userId && mem.status === "ativo";
}

// ----------------------------------------------------------------- CURSOS
educacaoRouter.get("/cursos", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const rows = db.select().from(courses).where(eq(courses.campaignId, campaignId)).all()
    .sort((a, b) => a.titulo.localeCompare(b.titulo));
  res.json({ cursos: rows.map(cursoJson) });
});

educacaoRouter.post("/cursos", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  const b = cursoSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  if (d.world_place_id) {
    const place = db.select().from(worldPlaces)
      .where(and(eq(worldPlaces.id, d.world_place_id), eq(worldPlaces.campaignId, campaignId))).get();
    if (!place) return erro(res, 404, "lugar_inexistente");
  }
  const hash = d.requestId ? hashPartes(req.membership!.id, { ...d }) : null;
  try {
    const out = db.transaction((tx) => {
      if (d.requestId) {
        const ex = tx.select().from(courses)
          .where(and(eq(courses.campaignId, campaignId), eq(courses.requestId, d.requestId!))).get();
        if (ex) {
          if (ex.payloadHash === hash) return { replay: true, curso: ex };
          fail(409, "request_divergente");
        }
      }
      const id = crypto.randomUUID();
      const agora = new Date();
      tx.insert(courses).values({
        id, campaignId, worldPlaceId: d.world_place_id ?? null,
        titulo: d.titulo, disciplina: d.disciplina, nivel: d.nivel,
        duracaoMundoHoras: d.duracao_mundo_horas, custoCents: d.custo_cents ?? null,
        dados: {}, requestId: d.requestId ?? null, payloadHash: hash,
        createdAt: agora, updatedAt: agora,
      }).run();
      const [curso] = tx.select().from(courses).where(eq(courses.id, id)).all();
      auditNaTx(tx, req.usuario!.id, campaignId, "educacao.curso_criado", {
        courseId: id, titulo: d.titulo, worldPlaceId: d.world_place_id ?? null,
      });
      return { replay: false, curso };
    });
    res.status(out.replay ? 200 : 201).json({
      curso: cursoJson(out.curso),
      ...(out.replay ? { replay: true } : {}),
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 409) return erro(res, 409, (e as Error).message);
    throw e;
  }
});

educacaoRouter.get("/cursos/:cursoId", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  try {
    const out = db.transaction((tx) => {
      const curso = cursoNaTx(tx, campaignId, req.params.cursoId);
      sincronizar(tx, campaignId, mundoAgoraNaTx(tx, campaignId));
      const mats = tx.select({ enr: enrollments }).from(enrollments)
        .where(eq(enrollments.courseId, curso.id)).all();
      return { curso, mats: mats.map((m) => m.enr) };
    });
    res.json({
      curso: cursoJson(out.curso),
      matriculas: out.mats.map((m) => matriculaJson(m)),
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404) return erro(res, 404, (e as Error).message);
    throw e;
  }
});

// ----------------------------------------------------------------- MATRÍCULAS
// Matrícula: dono do personagem (ou mestre). Cobra custo via ledger;
// UNIQUE parcial impede matrícula ativa dupla.
educacaoRouter.post("/cursos/:cursoId/matriculas", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = matriculaSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  const ehMestre = req.membership?.role === "mestre";
  const hash = d.requestId ? hashPartes(req.membership!.id, { ...d }) : null;
  try {
    const out = db.transaction((tx) => {
      const curso = cursoNaTx(tx, campaignId, req.params.cursoId);
      let characterId = d.character_id;
      if (!characterId) {
        const meu = personagemDoUsuario(tx, campaignId, req.usuario!.id);
        if (!meu) fail(403, "sem_personagem");
        characterId = meu.id;
      }
      const alvo = personagemMatriculavelNaTx(tx, campaignId, characterId);
      if (!alvo.ok) {
        if (ehMestre) fail(422, "personagem_invalido");
        fail(403, "personagem_nao_eh_seu");
      }
      if (!ehMestre) {
        const meu = personagemDoUsuario(tx, campaignId, req.usuario!.id);
        if (!meu || meu.id !== characterId) fail(403, "personagem_nao_eh_seu");
      }
      if (d.requestId) {
        const ex = tx.select({ enr: enrollments }).from(enrollments)
          .innerJoin(courses, eq(enrollments.courseId, courses.id))
          .where(and(eq(courses.campaignId, campaignId), eq(enrollments.requestId, d.requestId!))).get()?.enr;
        if (ex) {
          if (ex.payloadHash === hash) return { replay: true, matricula: ex };
          fail(409, "request_divergente");
        }
      }
      const mundo = mundoAgoraNaTx(tx, campaignId);
      const id = crypto.randomUUID();
      const agora = new Date();
      const inicio = mundo;
      const fim = mundo + curso.duracaoMundoHoras * 3600_000;
      tx.insert(enrollments).values({
        id, courseId: curso.id, characterId, status: "matriculado",
        inicioMundoMs: inicio, fimMundoMs: fim,
        dados: {}, requestId: d.requestId ?? null, payloadHash: hash,
        createdAt: agora, updatedAt: agora,
      }).run();
      const cobranca = cobrarMatriculaNaTx(tx, campaignId, curso, characterId, id);
      if (cobranca === "sem_saldo") fail(422, "matricula_sem_saldo");
      if (cobranca === "conta_ambigua") fail(422, "conta_ambigua");
      if (cobranca === "sem_recebedor") fail(422, "curso_sem_recebedor");
      sincronizar(tx, campaignId, mundo);
      const enr = tx.select().from(enrollments).where(eq(enrollments.id, id)).get()!;
      registrarEventoCivil(tx, {
        campaignId, acao: "educacao.matricula", entidade: "enrollment" as never,
        entidadeId: id, characterId, antes: null,
        depois: {
          status: enr.status, courseId: curso.id, curso: curso.titulo,
          disciplina: curso.disciplina, custoCents: curso.custoCents ?? 0,
        },
      });
      auditNaTx(tx, req.usuario!.id, campaignId, "educacao.matricula", {
        matriculaId: id, courseId: curso.id, characterId,
      });
      return { replay: false, matricula: enr };
    });
    res.status(out.replay ? 200 : 201).json({
      matricula: matriculaJson(out.matricula),
      ...(out.replay ? { replay: true } : {}),
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 403) return erro(res, 403, msg);
    if (s === 404) return erro(res, 404, msg);
    if (s === 409) return erro(res, 409, msg);
    if (s === 422) return erro(res, 422, msg);
    if (msg.includes("enrollments_ativa_idx") || msg.includes("UNIQUE")) return erro(res, 409, "matricula_ativa_duplicada");
    throw e;
  }
});

// Minhas matrículas: jogador vê as dos próprios personagens; mestre
// pode filtrar por character_id.
educacaoRouter.get("/matriculas", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const characterId = typeof req.query.character_id === "string" ? req.query.character_id : null;
  const ehMestre = req.membership?.role === "mestre";
  try {
    const out = db.transaction((tx) => {
      sincronizar(tx, campaignId, mundoAgoraNaTx(tx, campaignId));
      let rows = tx.select({ enr: enrollments, curso: courses })
        .from(enrollments).innerJoin(courses, eq(enrollments.courseId, courses.id))
        .where(eq(courses.campaignId, campaignId)).all();
      if (!ehMestre) {
        const meus = tx.select({ id: characters.id }).from(characters)
          .innerJoin(memberships, eq(characters.membershipId, memberships.id))
          .where(and(
            eq(characters.campaignId, campaignId),
            eq(memberships.userId, req.usuario!.id),
            eq(memberships.status, "ativo"),
          )).all().map((c) => c.id);
        rows = rows.filter((r) => meus.includes(r.enr.characterId));
      } else if (characterId) {
        rows = rows.filter((r) => r.enr.characterId === characterId);
      }
      return rows.map((r) => ({ enr: r.enr, curso: r.curso }));
    });
    // Enriquece com código do certificado quando concluído.
    const certIds = out.map((r) => r.enr.certificateId).filter((x): x is string => !!x);
    const certs = certIds.length
      ? db.select().from(certificates).all().filter((c) => certIds.includes(c.id))
      : [];
    const certPorId = new Map(certs.map((c) => [c.id, c.codigo]));
    res.json({
      matriculas: out.map(({ enr, curso }) => ({
        ...matriculaJson(enr, { codigoCertificado: enr.certificateId ? certPorId.get(enr.certificateId) ?? null : null }),
        curso: { id: curso.id, titulo: curso.titulo, disciplina: curso.disciplina },
      })),
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404) return erro(res, 404, (e as Error).message);
    throw e;
  }
});

// Evasão: dono do personagem ou mestre; sem reembolso no V1.
educacaoRouter.post("/matriculas/:matriculaId/evadir", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = evadirSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  const ehMestre = req.membership?.role === "mestre";
  try {
    const out = db.transaction((tx) => {
      const m = matriculaNaTx(tx, campaignId, req.params.matriculaId);
      if (!titularMatricula(tx, campaignId, m, req.usuario!.id, ehMestre)) fail(403, "matricula_nao_eh_sua");
      if (m.status === "concluido" || m.status === "evadido") fail(409, "matricula_encerrada");
      tx.update(enrollments).set({ status: "evadido", updatedAt: new Date() })
        .where(eq(enrollments.id, m.id)).run();
      const atual = tx.select().from(enrollments).where(eq(enrollments.id, m.id)).get()!;
      auditNaTx(tx, req.usuario!.id, campaignId, "educacao.evasao", {
        matriculaId: m.id, courseId: m.courseId, characterId: m.characterId,
        motivo: d.motivo ?? null,
      });
      return { matricula: atual };
    });
    res.status(200).json({ matricula: matriculaJson(out.matricula) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 403) return erro(res, 403, msg);
    if (s === 404) return erro(res, 404, msg);
    if (s === 409) return erro(res, 409, msg);
    throw e;
  }
});

// Certificado consultável por código (público autenticado).
educacaoRouter.get("/certificados/:codigo", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const cert = db.select().from(certificates)
    .where(eq(certificates.codigo, req.params.codigo)).get();
  if (!cert) return erro(res, 404, "certificado_inexistente");
  const curso = db.select().from(courses)
    .where(and(eq(courses.id, cert.courseId), eq(courses.campaignId, campaignId))).get();
  if (!curso) return erro(res, 404, "certificado_inexistente");
  const ch = db.select({ id: characters.id, name: characters.name }).from(characters)
    .where(eq(characters.id, cert.characterId)).get();
  res.json({
    certificado: {
      id: cert.id, codigo: cert.codigo, emitidoMundoMs: cert.emitidoMundoMs,
      characterId: cert.characterId, characterName: ch?.name ?? null,
      courseId: cert.courseId,
      curso: curso ? { titulo: curso.titulo, disciplina: curso.disciplina, nivel: curso.nivel } : null,
    },
  });
});
