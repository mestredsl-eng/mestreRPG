// C-L1+C-D1 (#411, contrato TG 7361605249): legislação + diário
// oficial. Leis: criação/revogação mestre, consulta canônica
// leiVigenteNaTx, entrada automática no diário do dia. Diário:
// issues rascunho→publicado imutável, entradas com ref polimórfica,
// retificação por nova entrada. Eventos civis públicos sanitizados.
// Idempotência requestId+payloadHash.
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  auditLogs, gazetteEntries, gazetteIssues, laws,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";
import { registrarEventoCivil } from "../lib/civil-organs.js";
import { mundoAgoraNaTx } from "../lib/relogio-mundo.js";
import {
  entradaDiarioNaTx, issueDoDiaNaTx, leiVigenteNaTx, publicarIssueNaTx,
  revogarLeiNaTx, TIPOS_ENTRADA, TIPOS_LEI,
} from "../lib/legislacao.js";

const db = getDb();
export const leisRouter = Router({ mergeParams: true });
export const diarioRouter = Router({ mergeParams: true });
leisRouter.use(requireAuth);
diarioRouter.use(requireAuth);

const cid = (req: Request) => req.params.campaignId as string;
const erro = (res: Response, status: number, mensagem: string) => res.status(status).json({ erro: mensagem });

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type LawRow = typeof laws.$inferSelect;
type IssueRow = typeof gazetteIssues.$inferSelect;

const requestIdCampo = z.string().trim().min(8).max(100).optional();

const leiSchema = z.object({
  tipo: z.enum(TIPOS_LEI),
  numero: z.string().trim().min(1).max(60),
  ementa: z.string().trim().min(1).max(500),
  texto: z.string().trim().min(1).max(100000),
  territory_id: z.string().trim().min(1).max(200).optional(),
  company_id: z.string().trim().min(1).max(200).optional(),
  vigente_de_mundo_ms: z.number().int().positive().optional(),
  publicar: z.boolean().optional(), // true → entry + issue publicada na hora
  requestId: requestIdCampo,
}).strict();

const revogarSchema = z.object({
  motivo: z.string().max(500).optional(),
  requestId: requestIdCampo,
}).strict();

const issueSchema = z.object({
  data_mundo_ms: z.number().int().positive().optional(),
  requestId: requestIdCampo,
}).strict();

const entradaSchema = z.object({
  tipo: z.enum(TIPOS_ENTRADA),
  ref_tipo: z.string().trim().min(1).max(60).optional(),
  ref_id: z.string().trim().min(1).max(200).optional(),
  titulo: z.string().trim().min(1).max(300),
  resumo: z.string().max(2000).optional(),
  dados: z.record(z.string(), z.unknown()).optional(),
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

function eventoLegislacao(tx: Tx, campaignId: string, acao: string, lei: LawRow) {
  registrarEventoCivil(tx, {
    campaignId, acao: acao as never, entidade: "law" as never,
    entidadeId: lei.id, antes: null,
    depois: { status: lei.status, tipo: lei.tipo, territoryId: lei.territoryId, numero: lei.numero },
  });
}

function eventoDiario(tx: Tx, campaignId: string, acao: string, issue: IssueRow) {
  registrarEventoCivil(tx, {
    campaignId, acao: acao as never, entidade: "gazette_issue" as never,
    entidadeId: issue.id, antes: null,
    depois: { status: issue.status, numeroSeq: issue.numeroSeq },
  });
}

const leiJson = (l: LawRow) => ({
  id: l.id, tipo: l.tipo, numero: l.numero, ementa: l.ementa,
  texto: l.texto, status: l.status,
  territoryId: l.territoryId, companyId: l.companyId,
  vigenteDeMundoMs: l.vigenteDeMundoMs,
  createdAt: l.createdAt, updatedAt: l.updatedAt,
});

const issueJson = (i: IssueRow, entries?: unknown[]) => ({
  id: i.id, numeroSeq: i.numeroSeq, dataMundoMs: i.dataMundoMs,
  status: i.status, publicadaEmMundoMs: i.publicadaEmMundoMs,
  ...(entries ? { entradas: entries } : {}),
  createdAt: i.createdAt, updatedAt: i.updatedAt,
});

function leiNaTx(tx: Tx, campaignId: string, leiId: string): LawRow {
  const l = tx.select().from(laws)
    .where(and(eq(laws.id, leiId), eq(laws.campaignId, campaignId))).get();
  if (!l) fail(404, "lei_inexistente");
  return l;
}

function issueNaTx(tx: Tx, campaignId: string, issueId: string): IssueRow {
  const i = tx.select().from(gazetteIssues)
    .where(and(eq(gazetteIssues.id, issueId), eq(gazetteIssues.campaignId, campaignId))).get();
  if (!i) fail(404, "edicao_inexistente");
  return i;
}

// ------------------------------------------------------------------ LEIS
leisRouter.post("/", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  const b = leiSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  const hash = d.requestId ? hashPartes(req.membership!.id, { ...d }) : null;
  try {
    const out = db.transaction((tx) => {
      if (d.requestId) {
        const ex = tx.select().from(laws)
          .where(and(eq(laws.campaignId, campaignId), eq(laws.requestId, d.requestId!))).get();
        if (ex) {
          if (ex.payloadHash === hash) return { replay: true, lei: ex };
          fail(409, "request_divergente");
        }
      }
      const mundoMs = mundoAgoraNaTx(tx, campaignId);
      const id = crypto.randomUUID();
      const agora = new Date();
      tx.insert(laws).values({
        id, campaignId,
        territoryId: d.territory_id ?? null,
        companyId: d.company_id ?? null,
        tipo: d.tipo, numero: d.numero, ementa: d.ementa, texto: d.texto,
        status: "vigente",
        vigenteDeMundoMs: d.vigente_de_mundo_ms ?? mundoMs,
        criadaPor: req.usuario!.id,
        requestId: d.requestId ?? null, payloadHash: hash,
        createdAt: agora, updatedAt: agora,
      }).run();
      const [lei] = tx.select().from(laws).where(eq(laws.id, id)).all();
      eventoLegislacao(tx, campaignId, "legislacao.promulgada", lei);
      auditNaTx(tx, req.usuario!.id, campaignId, "legislacao.promulgada", {
        leiId: id, tipo: d.tipo, numero: d.numero, territoryId: d.territory_id ?? null,
      });
      // Publicação no diário: 'publicar=true' → issue dedicada já
      // publicada; default → entry no issue rascunho do dia (mestre
      // publica quando quiser — C-D1).
      let issueId: string | null = null;
      let issueStatus: string | null = null;
      const titulo = `${d.tipo === "lei" ? "Lei" : d.tipo[0].toUpperCase() + d.tipo.slice(1)} nº ${d.numero} — ${d.ementa}`;
      if (d.publicar) {
        const issue = issueDoDiaNaTx(tx, campaignId, mundoMs);
        // issue do dia pode já estar publicada → precisa de uma nova;
        // issueDoDiaNaTx só retorna rascunho, então estamos seguros.
        entradaDiarioNaTx(tx, campaignId, issue, {
          tipo: "lei", refTipo: "law", refId: id, titulo,
          resumo: d.ementa, dados: { numero: d.numero, tipo_lei: d.tipo },
        });
        const pub = publicarIssueNaTx(tx, issue, mundoMs);
        if (pub) { eventoDiario(tx, campaignId, "diario.publicado", pub); issueId = pub.id; issueStatus = "publicado"; }
      } else {
        const issue = issueDoDiaNaTx(tx, campaignId, mundoMs);
        entradaDiarioNaTx(tx, campaignId, issue, {
          tipo: "lei", refTipo: "law", refId: id, titulo,
          resumo: d.ementa, dados: { numero: d.numero, tipo_lei: d.tipo },
        });
        issueId = issue.id; issueStatus = issue.status;
      }
      return { replay: false, lei, issueId, issueStatus };
    });
    res.status(out.replay ? 200 : 201).json({
      lei: leiJson(out.lei), diario: out.issueId ? { issueId: out.issueId, status: out.issueStatus } : null,
      ...(out.replay ? { replay: true } : {}),
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 404) return erro(res, 404, msg);
    if (s === 400) return erro(res, 400, msg);
    if (s === 409) return erro(res, 409, msg);
    if (s === 422) return erro(res, 422, msg);
    throw e;
  }
});

leisRouter.get("/", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const rows = db.select().from(laws).where(eq(laws.campaignId, campaignId)).all();
  res.json({ leis: rows.map(leiJson) });
});

// Consulta canônica exposta: ?tipo=&territory_id=&vigente=1
leisRouter.get("/vigente", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const tipo = typeof req.query.tipo === "string" ? req.query.tipo : undefined;
  const territoryId = typeof req.query.territory_id === "string" ? req.query.territory_id : null;
  const companyId = typeof req.query.company_id === "string" ? req.query.company_id : null;
  const lei = db.transaction((tx) =>
    leiVigenteNaTx(tx, campaignId, territoryId, tipo, mundoAgoraNaTx(tx, campaignId), companyId));
  res.json({ lei: lei ? leiJson(lei) : null });
});

leisRouter.post("/:leiId/revogar", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  const b = revogarSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  try {
    const out = db.transaction((tx) => {
      const lei = leiNaTx(tx, campaignId, req.params.leiId);
      const revogada = revogarLeiNaTx(tx, lei);
      if (!revogada) fail(409, "lei_ja_revogada");
      // Retificação no diário: nova entrada apontando a lei revogada
      // (issue do dia; se publicada, cai no próximo rascunho).
      const mundoMs = mundoAgoraNaTx(tx, campaignId);
      const issue = issueDoDiaNaTx(tx, campaignId, mundoMs);
      entradaDiarioNaTx(tx, campaignId, issue, {
        tipo: "retificacao", refTipo: "law", refId: lei.id,
        titulo: `Revogação — ${lei.tipo} nº ${lei.numero}: ${lei.ementa}`,
        resumo: d.motivo ?? lei.ementa,
        dados: { acao: "revogacao" },
      });
      eventoLegislacao(tx, campaignId, "legislacao.revogada", revogada);
      auditNaTx(tx, req.usuario!.id, campaignId, "legislacao.revogada", {
        leiId: lei.id, numero: lei.numero, motivo: d.motivo ?? null,
      });
      return { lei: revogada };
    });
    res.status(200).json({ lei: leiJson(out.lei) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 404) return erro(res, 404, msg);
    if (s === 400) return erro(res, 400, msg);
    if (s === 409) return erro(res, 409, msg);
    if (s === 422) return erro(res, 422, msg);
    throw e;
  }
});

// ----------------------------------------------------------------- DIÁRIO
diarioRouter.get("/", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const issues = db.select().from(gazetteIssues)
    .where(eq(gazetteIssues.campaignId, campaignId)).all()
    .sort((a, b) => b.numeroSeq - a.numeroSeq);
  res.json({ edicoes: issues.map((i) => issueJson(i)) });
});

diarioRouter.get("/:issueId", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const issue = db.select().from(gazetteIssues)
    .where(and(eq(gazetteIssues.id, req.params.issueId), eq(gazetteIssues.campaignId, campaignId))).get();
  if (!issue) return erro(res, 404, "edicao_inexistente");
  const entries = db.select().from(gazetteEntries).where(eq(gazetteEntries.issueId, issue.id)).all();
  res.json({ edicao: issueJson(issue, entries.map((e) => ({
    id: e.id, tipo: e.tipo, refTipo: e.refTipo, refId: e.refId,
    titulo: e.titulo, resumo: e.resumo, dados: e.dados, createdAt: e.createdAt,
  }))) });
});

diarioRouter.post("/", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  const b = issueSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  try {
    const out = db.transaction((tx) => {
      const mundoMs = mundoAgoraNaTx(tx, campaignId);
      const issue = issueDoDiaNaTx(tx, campaignId, d.data_mundo_ms ?? mundoMs);
      auditNaTx(tx, req.usuario!.id, campaignId, "diario.issue_aberta", { issueId: issue.id });
      return { issue };
    });
    res.status(201).json({ edicao: issueJson(out.issue) });
  } catch (e) {
    throw e;
  }
});

diarioRouter.post("/:issueId/entradas", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  const b = entradaSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  try {
    const out = db.transaction((tx) => {
      const issue = issueNaTx(tx, campaignId, req.params.issueId);
      const entryId = entradaDiarioNaTx(tx, campaignId, issue, {
        tipo: d.tipo, refTipo: d.ref_tipo ?? null, refId: d.ref_id ?? null,
        titulo: d.titulo, resumo: d.resumo ?? null, dados: d.dados,
      });
      auditNaTx(tx, req.usuario!.id, campaignId, "diario.entrada", { issueId: issue.id, entryId, tipo: d.tipo });
      return { entryId };
    });
    res.status(201).json({ entradaId: out.entryId });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 404) return erro(res, 404, msg);
    if (s === 409) return erro(res, 409, msg);
    throw e;
  }
});

diarioRouter.post("/:issueId/publicar", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  try {
    const out = db.transaction((tx) => {
      const issue = issueNaTx(tx, campaignId, req.params.issueId);
      const mundoMs = mundoAgoraNaTx(tx, campaignId);
      const pub = publicarIssueNaTx(tx, issue, mundoMs);
      if (!pub) fail(409, "edicao_ja_publicada");
      eventoDiario(tx, campaignId, "diario.publicado", pub);
      auditNaTx(tx, req.usuario!.id, campaignId, "diario.publicado", { issueId: pub.id, numeroSeq: pub.numeroSeq });
      return { issue: pub };
    });
    res.status(200).json({ edicao: issueJson(out.issue) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 404) return erro(res, 404, msg);
    if (s === 409) return erro(res, 409, msg);
    throw e;
  }
});
