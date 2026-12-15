// C-L2 (#411, contrato TG 7361605249): licenciamento empresa↔órgão.
// V1 = registro + publicação no diário; bloqueio de operação por
// licença vencida fica V2. Pedido por gestor da empresa ou mestre;
// decisão/revogação mestre-only. Aprovação → taxa fail-soft
// (empresa→tesouraria do território do órgão) + entrada no diário +
// evento civil público. Idempotência requestId+payloadHash no pedido.
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  auditLogs, companies, companyLicenses, companyManagers,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";
import { mundoAgoraNaTx } from "../lib/relogio-mundo.js";
import {
  cobrarTaxaLicencaNaTx, eventoLicencaNaTx, organLicencaNaTx,
  publicarLicencaNoDiarioNaTx,
} from "../lib/licencas.js";

const db = getDb();
export const licencasRouter = Router({ mergeParams: true });
licencasRouter.use(requireAuth);

const cid = (req: Request) => req.params.campaignId as string;
const erro = (res: Response, status: number, mensagem: string) => res.status(status).json({ erro: mensagem });

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type LicenseRow = typeof companyLicenses.$inferSelect;

const requestIdCampo = z.string().trim().min(8).max(100).optional();

const pedirSchema = z.object({
  company_id: z.string().trim().min(1).max(200),
  organ_id: z.string().trim().min(1).max(200).optional(),
  tipo_licenca: z.string().trim().min(1).max(80),
  dados: z.record(z.string(), z.unknown()).optional(),
  requestId: requestIdCampo,
}).strict();

const decidirSchema = z.object({
  deferido: z.boolean(),
  motivo: z.string().max(500).optional(),
  validade_mundo_ms: z.number().int().positive().optional(),
  taxa_cents: z.number().int().nonnegative().optional(),
  numero: z.string().trim().min(1).max(60).optional(),
}).strict();

const revogarSchema = z.object({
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

function licencaNaTx(tx: Tx, campaignId: string, licId: string): LicenseRow {
  const l = tx.select().from(companyLicenses)
    .where(and(eq(companyLicenses.id, licId), eq(companyLicenses.campaignId, campaignId))).get();
  if (!l) fail(404, "licenca_inexistente");
  return l;
}

const licencaJson = (l: LicenseRow) => ({
  id: l.id, companyId: l.companyId, organId: l.organId,
  tipoLicenca: l.tipoLicenca, numero: l.numero, status: l.status,
  pedidaMundoMs: l.pedidaMundoMs, decididaMundoMs: l.decididaMundoMs,
  validadeMundoMs: l.validadeMundoMs, taxaCents: l.taxaCents,
  procedureId: l.procedureId, motivo: l.motivo,
  dados: l.dados, createdAt: l.createdAt, updatedAt: l.updatedAt,
});

/** Gate do pedido: mestre OU gestor (company_managers) da empresa —
 *  escopo fechado, gestor de A não pede em nome de B. */
async function acessoPedido(req: Request, res: Response, companyId: string): Promise<boolean> {
  const membership = req.membership;
  if (!membership || membership.status !== "ativo") { erro(res, 403, "sem_permissao"); return false; }
  if (membership.role === "mestre") return true;
  const [gm] = await db.select({ id: companyManagers.id }).from(companyManagers)
    .where(and(eq(companyManagers.companyId, companyId), eq(companyManagers.membershipId, membership.id))).limit(1);
  if (!gm) { erro(res, 403, "sem_vinculo_gestor"); return false; }
  return true;
}

// ----------------------------------------------------------------- ROTAS
licencasRouter.post("/", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = pedirSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  // Empresa existe na campanha?
  const empresa = db.select().from(companies)
    .where(and(eq(companies.id, d.company_id), eq(companies.campaignId, campaignId))).get();
  if (!empresa) return erro(res, 404, "empresa_inexistente");
  if (!(await acessoPedido(req, res, d.company_id))) return;
  // Órgão emissor: world_place ou public_organ (ref fraca polimórfica)
  let organValido = true;
  if (d.organ_id) {
    organValido = db.transaction((tx) => organLicencaNaTx(tx, campaignId, d.organ_id!) !== null);
  }
  if (!organValido) return erro(res, 404, "orgao_inexistente");
  const hash = d.requestId ? hashPartes(req.membership!.id, { ...d }) : null;
  try {
    const out = db.transaction((tx) => {
      if (d.requestId) {
        const ex = tx.select().from(companyLicenses)
          .where(and(eq(companyLicenses.campaignId, campaignId), eq(companyLicenses.requestId, d.requestId!))).get();
        if (ex) {
          if (ex.payloadHash === hash) return { replay: true, lic: ex };
          fail(409, "request_divergente");
        }
      }
      const mundoMs = mundoAgoraNaTx(tx, campaignId);
      const id = crypto.randomUUID();
      const agora = new Date();
      tx.insert(companyLicenses).values({
        id, campaignId, companyId: d.company_id,
        organId: d.organ_id ?? null, tipoLicenca: d.tipo_licenca,
        status: "pedida", pedidaMundoMs: mundoMs,
        dados: d.dados ?? {},
        requestId: d.requestId ?? null, payloadHash: hash,
        createdAt: agora, updatedAt: agora,
      }).run();
      const [lic] = tx.select().from(companyLicenses).where(eq(companyLicenses.id, id)).all();
      eventoLicencaNaTx(tx, lic, "licenca.pedida");
      auditNaTx(tx, req.usuario!.id, campaignId, "licenca.pedida", {
        licencaId: id, companyId: d.company_id, tipoLicenca: d.tipo_licenca,
      });
      return { replay: false, lic };
    });
    res.status(out.replay ? 200 : 201).json({
      licenca: licencaJson(out.lic),
      ...(out.replay ? { replay: true } : {}),
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 404) return erro(res, 404, msg);
    if (s === 409) return erro(res, 409, msg);
    throw e;
  }
});

licencasRouter.get("/", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const companyId = typeof req.query.company_id === "string" ? req.query.company_id : null;
  const status = typeof req.query.status === "string" ? req.query.status : null;
  const rows = db.select().from(companyLicenses)
    .where(eq(companyLicenses.campaignId, campaignId)).all()
    .filter((l) => (!companyId || l.companyId === companyId) && (!status || l.status === status))
    .sort((a, b) => b.pedidaMundoMs - a.pedidaMundoMs);
  res.json({ licencas: rows.map(licencaJson) });
});

licencasRouter.get("/:licencaId", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const lic = db.select().from(companyLicenses)
    .where(and(eq(companyLicenses.id, req.params.licencaId), eq(companyLicenses.campaignId, campaignId))).get();
  if (!lic) return erro(res, 404, "licenca_inexistente");
  res.json({ licenca: licencaJson(lic) });
});

licencasRouter.post("/:licencaId/decidir", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  const b = decidirSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  try {
    const out = db.transaction((tx) => {
      const lic = licencaNaTx(tx, campaignId, req.params.licencaId);
      if (lic.status !== "pedida") fail(409, "decisao_ja_registrada");
      const mundoMs = mundoAgoraNaTx(tx, campaignId);
      const novoStatus = d.deferido ? "aprovada" : "negada";
      const taxa = d.taxa_cents ?? lic.taxaCents ?? null;
      // Número: fornecido ou gerado determinístico por licença.
      const numero = d.numero ?? lic.numero ?? `LIC-${lic.id.slice(0, 8).toUpperCase()}`;
      const dados = { ...(lic.dados as Record<string, unknown>) };
      let taxaOk = true, taxaMotivo: string | null = null;
      if (d.deferido && taxa && taxa > 0) {
        // Pré-mutação para a cobrança enxergar taxa/numero/status finais.
        tx.update(companyLicenses).set({
          status: novoStatus, numero, taxaCents: taxa,
          decididaMundoMs: mundoMs,
          validadeMundoMs: d.validade_mundo_ms ?? lic.validadeMundoMs,
          motivo: d.motivo ?? null, updatedAt: new Date(),
        }).where(eq(companyLicenses.id, lic.id)).run();
        const atualizada = tx.select().from(companyLicenses).where(eq(companyLicenses.id, lic.id)).get()!;
        const r = cobrarTaxaLicencaNaTx(tx, atualizada, `${lic.id}-taxa`, lic.id);
        taxaOk = r.ok; taxaMotivo = r.motivo ?? null;
        if (!r.ok) dados.taxa_pendente = { motivo: r.motivo, taxa_cents: taxa };
      } else {
        tx.update(companyLicenses).set({
          status: novoStatus, numero,
          taxaCents: taxa,
          decididaMundoMs: mundoMs,
          validadeMundoMs: d.validade_mundo_ms ?? lic.validadeMundoMs,
          motivo: d.motivo ?? null, updatedAt: new Date(),
        }).where(eq(companyLicenses.id, lic.id)).run();
        if (!d.deferido) taxaOk = false, taxaMotivo = null;
      }
      if (dados.taxa_pendente) {
        tx.update(companyLicenses).set({ dados, updatedAt: new Date() })
          .where(eq(companyLicenses.id, lic.id)).run();
      }
      const comFlag = tx.select().from(companyLicenses).where(eq(companyLicenses.id, lic.id)).get()!;
      eventoLicencaNaTx(tx, comFlag, d.deferido ? "licenca.aprovada" : "licenca.negada");
      if (d.deferido) publicarLicencaNoDiarioNaTx(tx, comFlag, mundoMs);
      auditNaTx(tx, req.usuario!.id, campaignId, d.deferido ? "licenca.aprovada" : "licenca.negada", {
        licencaId: lic.id, taxaCents: taxa, taxaOk, taxaMotivo,
        validadeMundoMs: comFlag.validadeMundoMs,
      });
      return { lic: comFlag, taxaOk, taxaMotivo };
    });
    res.status(200).json({
      licenca: licencaJson(out.lic),
      taxa: { cobrada: out.taxaOk, ...(out.taxaMotivo ? { motivo: out.taxaMotivo } : {}) },
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 404) return erro(res, 404, msg);
    if (s === 409) return erro(res, 409, msg);
    throw e;
  }
});

licencasRouter.post("/:licencaId/revogar", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  const b = revogarSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  try {
    const out = db.transaction((tx) => {
      const lic = licencaNaTx(tx, campaignId, req.params.licencaId);
      if (lic.status !== "aprovada") fail(409, "somente_aprovada_revoga");
      const dados = { ...(lic.dados as Record<string, unknown>), revogada_motivo: d.motivo ?? null };
      tx.update(companyLicenses).set({
        status: "revogada", motivo: d.motivo ?? lic.motivo,
        dados, updatedAt: new Date(),
      }).where(eq(companyLicenses.id, lic.id)).run();
      const atualizada = tx.select().from(companyLicenses).where(eq(companyLicenses.id, lic.id)).get()!;
      eventoLicencaNaTx(tx, atualizada, "licenca.revogada");
      auditNaTx(tx, req.usuario!.id, campaignId, "licenca.revogada", {
        licencaId: lic.id, motivo: d.motivo ?? null,
      });
      return { lic: atualizada };
    });
    res.status(200).json({ licenca: licencaJson(out.lic) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 404) return erro(res, 404, msg);
    if (s === 409) return erro(res, 409, msg);
    throw e;
  }
});
