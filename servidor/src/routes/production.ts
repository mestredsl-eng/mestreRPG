// B+C (#286, contrato-BC): rotas do primitivo unificado de produção.
// /recipes — CRUD mínimo (criar/listar); /production-jobs — criar
// (consome inputs NaTx), cancelar (fila reembolsa / producao
// irreversível + override mestre auditado), listar. Conclusão é
// exclusiva do hook do relógio — nunca sob demanda.
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  auditLogs, characters, companies, companyManagers, itemTemplates,
  productionJobs, properties, recipes, worldPlaces,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";
import { registrarEventoCivil } from "../lib/civil-organs.js";
import { mundoAgoraNaTx } from "../lib/relogio-mundo.js";
import {
  consumirInputsNaTx, reembolsarInputsNaTx, vitrineDaEmpresaNaTx,
  type ItemRef,
} from "../lib/production.js";
import { empresaOperaNaTx } from "../lib/licencas.js";
import { checarZoneamentoNaTx } from "../lib/zoneamento.js";

const db = getDb();
export const recipesRouter = Router({ mergeParams: true });
export const productionJobsRouter = Router({ mergeParams: true });
recipesRouter.use(requireAuth);
productionJobsRouter.use(requireAuth);

const cid = (req: Request) => req.params.campaignId as string;
const erro = (res: Response, status: number, mensagem: string) => res.status(status).json({ erro: mensagem });
const isMestre = (req: Request) => req.membership?.role === "mestre";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type JobRow = typeof productionJobs.$inferSelect;
type RecipeRow = typeof recipes.$inferSelect;

function auditNaTx(tx: Tx, actorId: string | undefined, campaignId: string, action: string, detail: unknown) {
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: actorId ?? null, campaignId,
    guildId: null, action, detail: detail ?? null, createdAt: new Date(),
  }).run();
}
function hashPartes(ator: string, partes: Record<string, unknown>): string {
  return createHash("sha256").update(JSON.stringify({ ator, ...partes })).digest("hex");
}

const itemRefSchema = z.object({
  itemTemplateId: z.string().trim().min(1),
  qty: z.number().int().positive(),
  destino: z.string().max(100).optional(),
});
const receitaSchema = z.object({
  slug: z.string().trim().min(1).max(100),
  nome: z.string().trim().min(1).max(200),
  domain: z.enum(["rural", "industrial", "artesanal"]),
  descricao: z.string().max(2000).optional(),
  inputs: z.array(itemRefSchema).default([]),
  // outputs pode ser [] — receita sem produto é inócua; o check de
  // slug duplicado (409) precisa preceder qualquer validação semântica.
  outputs: z.array(itemRefSchema),
  tempo_mundo_ms: z.number().int().positive(),
  skill: z.object({
    pericia: z.string().trim().min(1).max(100),
    gd: z.number().int().min(1).max(30),
    perda_total: z.boolean().optional(),
  }).optional(),
  rendimento_faixa: z.object({
    min: z.number().min(0).max(1),
    max: z.number().min(0).max(1),
  }).optional(),
  empresa_id: z.string().min(1).nullable().optional(),
}).strict();

const jobSchema = z.object({
  recipeId: z.string().trim().min(1),
  executorType: z.enum(["personagem", "empresa", "npc"]),
  executorId: z.string().trim().min(1),
  localType: z.enum(["world_place", "property", "empresa"]).optional(),
  localId: z.string().trim().min(1).optional(),
  inicioMundoMs: z.number().int().optional(),
  requestId: z.string().trim().min(8).max(100).optional(),
}).strict();

const cancelarSchema = z.object({
  forcarMundo: z.boolean().optional(),
  motivo: z.string().max(500).optional(),
  requestId: z.string().trim().min(8).max(100).optional(),
}).strict();

function receitaJson(r: RecipeRow) {
  return {
    id: r.id, slug: r.slug, nome: r.nome, domain: r.domain,
    descricao: r.descricao, inputs: r.inputs, outputs: r.outputs,
    tempo_mundo_ms: r.tempoMundoMs, skill: r.skill,
    rendimento_faixa: r.rendimentoFaixa, empresa_id: r.empresaId,
    ativo: r.ativo, createdAt: r.createdAt, updatedAt: r.updatedAt,
  };
}
function jobJson(j: JobRow) {
  return {
    id: j.id, recipeId: j.recipeId, status: j.status,
    executorType: j.executorType, executorId: j.executorId,
    iniciadoMundoMs: j.iniciadoMundoMs, concluidoMundoMs: j.concluidoMundoMs,
    localType: j.localType, localId: j.localId,
    skillResult: j.skillResult, createdAt: j.createdAt, updatedAt: j.updatedAt,
  };
}

/** Gate de titularidade do executor (INTER P2 #476): quem não é
 *  mestre só cancela job que ele mesmo executa — personagem da
 *  própria membership ou empresa que gerencia. */
function executorTitularNaTx(tx: Tx, campaignId: string, membership: { id: string; role: string }, job: JobRow): boolean {
  if (membership.role === "mestre") return true;
  if (job.executorType === "personagem") {
    const [ch] = tx.select({ membershipId: characters.membershipId }).from(characters)
      .where(and(eq(characters.id, job.executorId), eq(characters.campaignId, campaignId))).limit(1).all();
    return ch?.membershipId === membership.id;
  }
  if (job.executorType === "empresa") {
    return !!tx.select({ id: companyManagers.id }).from(companyManagers)
      .where(and(eq(companyManagers.companyId, job.executorId), eq(companyManagers.campaignId, campaignId),
        eq(companyManagers.membershipId, membership.id))).limit(1).all()[0];
  }
  return false;
}

/** Bônus de perícia do executor para o skill check. Personagem:
 *  data.pericias[pericia] numérico (ficha dinâmica); empresa: 0.
 *  NPC produtor fora de escopo nesta fatia. */
function bonusPericiaNaTx(tx: Tx, executorType: string, executorId: string, pericia: string): number {
  if (executorType !== "personagem") return 0;
  const [ch] = tx.select({ data: characters.data }).from(characters)
    .where(eq(characters.id, executorId)).limit(1).all();
  const d = (ch?.data ?? {}) as Record<string, unknown>;
  const per = (d.pericias ?? d.pericia) as Record<string, unknown> | undefined;
  const v = per?.[pericia];
  return typeof v === "number" ? v : 0;
}

/** Skill check no início (contrato §2): d20+perícia vs GD. Falha →
 *  output no piso de rendimento_faixa (default conservador); com
 *  perda_total → job nasce 'cancelado' com inputs consumidos. */
function resolverSkillNaTx(
  tx: Tx, recipe: RecipeRow, executorType: string, executorId: string,
): { skillResult: Record<string, unknown> | null; multiplicador: number; perdeTudo: boolean } {
  const skill = recipe.skill as { pericia: string; gd: number; perda_total?: boolean } | null;
  const faixa = recipe.rendimentoFaixa as { min: number; max: number } | null;
  const min = faixa?.min ?? 1, max = faixa?.max ?? 1;
  const rolar = () => min + Math.random() * Math.max(0, max - min);
  if (!skill) return { skillResult: null, multiplicador: rolar(), perdeTudo: false };
  const bonus = bonusPericiaNaTx(tx, executorType, executorId, skill.pericia);
  const rolagem = 1 + Math.floor(Math.random() * 20);
  const sucesso = rolagem + bonus >= skill.gd;
  const multiplicador = sucesso ? rolar() : min;
  const skillResult = {
    pericia: skill.pericia, gd: skill.gd, rolagem, bonus, sucesso,
    multiplicador, perda_total: skill.perda_total === true,
  };
  return { skillResult, multiplicador, perdeTudo: !sucesso && skill.perda_total === true };
}

// ---------------- recipes ----------------

// Criação de receita é exclusiva do Mestre nesta fatia (ordem do Dono
// 7353251975 / P1 INTER): catálogo é conteúdo de regra — jogador não
// semeia receita. Leitura segue ampla (GET abaixo).
recipesRouter.post("/", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  const b = receitaSchema.safeParse(req.body);
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  try {
    const out = db.transaction((tx) => {
      // slug é a chave natural da receita — duplicado → 409
      const [ex] = tx.select({ id: recipes.id }).from(recipes)
        .where(and(eq(recipes.campaignId, campaignId), eq(recipes.slug, d.slug))).limit(1).all();
      if (ex) throw Object.assign(new Error("slug_em_uso"), { status: 409 });
      if (d.empresa_id) {
        const [e] = tx.select({ id: companies.id }).from(companies)
          .where(and(eq(companies.id, d.empresa_id), eq(companies.campaignId, campaignId))).limit(1).all();
        if (!e) throw Object.assign(new Error("empresa_inexistente"), { status: 404 });
        // Receita vinculada a empresa só por mestre ou gestor dela —
        // caso contrário é envenenamento de catálogo (INTER P2 #476).
        if (!isMestre(req)) {
          const [mgr] = tx.select({ id: companyManagers.id }).from(companyManagers)
            .where(and(eq(companyManagers.companyId, d.empresa_id), eq(companyManagers.campaignId, campaignId),
              eq(companyManagers.membershipId, req.membership?.id ?? ""))).limit(1).all();
          if (!mgr) throw Object.assign(new Error("empresa_nao_autorizada"), { status: 403 });
        }
      }
      // valida templates de input/output existem e estão ativos
      const ids = [...new Set([...d.inputs, ...d.outputs].map((i) => i.itemTemplateId))];
      if (ids.length) {
        const rows = tx.select({ id: itemTemplates.id, isActive: itemTemplates.isActive }).from(itemTemplates)
          .where(eq(itemTemplates.campaignId, campaignId)).all();
        const ok = new Set(rows.filter((r) => r.isActive).map((r) => r.id));
        for (const id of ids) {
          if (!ok.has(id)) throw Object.assign(new Error("template_inexistente"), { status: 404 });
        }
      }
      const id = crypto.randomUUID();
      const agora = new Date();
      tx.insert(recipes).values({
        id, campaignId, slug: d.slug, nome: d.nome, domain: d.domain,
        descricao: d.descricao ?? null,
        inputs: d.inputs as ItemRef[], outputs: d.outputs as ItemRef[],
        tempoMundoMs: d.tempo_mundo_ms, skill: d.skill ?? null,
        rendimentoFaixa: d.rendimento_faixa ?? null,
        empresaId: d.empresa_id ?? null, ativo: true,
        createdAt: agora, updatedAt: agora,
      }).run();
      const [row] = tx.select().from(recipes).where(eq(recipes.id, id)).all();
      registrarEventoCivil(tx, {
        campaignId, atorId: req.usuario!.id,
        acao: "producao.receita_criada", entidade: "recipe", entidadeId: id,
        depois: { slug: d.slug, nome: d.nome, domain: d.domain, empresaId: d.empresa_id ?? null },
      });
      auditNaTx(tx, req.usuario!.id, campaignId, "producao.receita_criada", { recipeId: id, slug: d.slug });
      return { replay: false, receita: row };
    });
    res.status(201).json({ id: out.receita.id, receita: receitaJson(out.receita) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 404) return erro(res, 404, msg);
    if (s === 400) return erro(res, 400, msg);
    if (s === 403) return erro(res, 403, msg);
    if (s === 409) return erro(res, 409, msg);
    throw e;
  }
});

recipesRouter.get("/", requirePapel("mestre", "jogador", "espectador"), (req, res) => {
  const rows = db.select().from(recipes)
    .where(and(eq(recipes.campaignId, cid(req)), eq(recipes.ativo, true)))
    .orderBy(recipes.nome).limit(500).all();
  res.json({ receitas: rows.map(receitaJson) });
});

// ---------------- production-jobs ----------------

productionJobsRouter.post("/", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = jobSchema.safeParse(req.body);
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  if (d.executorType === "npc") return erro(res, 400, "npc_produtor_fora_de_escopo");
  if ((d.localType == null) !== (d.localId == null)) return erro(res, 400, "local_incompleto");
  const membership = req.membership;
  const hash = d.requestId && membership ? hashPartes(membership.id, { ...d }) : null;
  try {
    const out = db.transaction((tx) => {
      if (d.requestId) {
        const [ex] = tx.select().from(productionJobs)
          .where(and(eq(productionJobs.campaignId, campaignId), eq(productionJobs.requestId, d.requestId)))
          .limit(1).all();
        if (ex) {
          if (ex.payloadHash === hash) return { replay: true, job: ex };
          throw Object.assign(new Error("request_id_divergente"), { status: 409 });
        }
      }
      const [rec] = tx.select().from(recipes)
        .where(and(eq(recipes.id, d.recipeId), eq(recipes.campaignId, campaignId), eq(recipes.ativo, true)))
        .limit(1).all();
      if (!rec) throw Object.assign(new Error("receita_inexistente"), { status: 404 });
      // executor elegível: personagem = personagem da campanha do
      // usuário (mestre qualquer); empresa = empresa da campanha
      // (mestre ou gestor) e receita de empresa só roda p/ a dona.
      if (d.executorType === "personagem") {
        const [ch] = tx.select({ id: characters.id, isNpc: characters.isNpc, membershipId: characters.membershipId })
          .from(characters).where(and(eq(characters.id, d.executorId), eq(characters.campaignId, campaignId))).limit(1).all();
        if (!ch || ch.isNpc) throw Object.assign(new Error("executor_invalido"), { status: 404 });
        if (!isMestre(req) && ch.membershipId !== membership?.id) {
          throw Object.assign(new Error("executor_nao_autorizado"), { status: 403 });
        }
        if (rec.empresaId) throw Object.assign(new Error("receita_empresa"), { status: 400 });
      } else {
        const [e] = tx.select({ id: companies.id }).from(companies)
          .where(and(eq(companies.id, d.executorId), eq(companies.campaignId, campaignId))).limit(1).all();
        if (!e) throw Object.assign(new Error("executor_invalido"), { status: 404 });
        if (rec.empresaId && rec.empresaId !== d.executorId) {
          throw Object.assign(new Error("receita_empresa_divergente"), { status: 409 });
        }
        if (!isMestre(req)) {
          const [mgr] = tx.select({ id: companyManagers.id }).from(companyManagers)
            .where(and(eq(companyManagers.companyId, d.executorId), eq(companyManagers.campaignId, campaignId),
              eq(companyManagers.membershipId, membership?.id ?? ""))).limit(1).all();
          if (!mgr) throw Object.assign(new Error("executor_nao_autorizado"), { status: 403 });
        }
        // empresa sem vitrine falha já na validação (antes de consumir)
        if (!vitrineDaEmpresaNaTx(tx, campaignId, d.executorId)) {
          throw Object.assign(new Error("empresa_sem_vitrine"), { status: 400 });
        }
        // C-L2b (#411): job de empresa = operação → gate de licença.
        const gateLic = empresaOperaNaTx(tx, campaignId, d.executorId, "producao");
        if (!gateLic.ok) {
          // audit no catch (fora da tx) — throw aqui faria rollback
          // do próprio registro do bloqueio.
          throw Object.assign(new Error(gateLic.erro!), { status: 422,
            gateDetail: { companyId: d.executorId, tipoAtividade: "producao", erro: gateLic.erro } });
        }
      }
      // C-Z1 (#411): zoneamento do território do local — uso da
      // receita (domain) é o candidato; sem local/território → inerte.
      if (d.localType === "world_place" || d.localType === "property") {
        const terrId = d.localType === "world_place"
          ? tx.select({ territoryId: worldPlaces.territoryId }).from(worldPlaces)
              .where(and(eq(worldPlaces.id, d.localId!), eq(worldPlaces.campaignId, campaignId))).get()?.territoryId
          : tx.select({ territoryId: properties.territoryId }).from(properties)
              .where(and(eq(properties.id, d.localId!), eq(properties.campaignId, campaignId))).get()?.territoryId;
        if (terrId) {
          const zona = checarZoneamentoNaTx(tx, campaignId, terrId, { uso: rec.domain });
          if (!zona.ok) {
            throw Object.assign(new Error("zoneamento_invalido"), { status: 422, motivo: zona.motivo });
          }
        }
      }
      // skill + rendimento congelados na criação; perda_total → cancelado
      const skill = resolverSkillNaTx(tx, rec, d.executorType, d.executorId);
      // consumo atômico de inputs (tudo-ou-nada antes do INSERT)
      const inputs = (rec.inputs ?? []) as ItemRef[];
      const snapshot = consumirInputsNaTx(tx, campaignId, d.executorType, d.executorId, inputs);
      const mundo = mundoAgoraNaTx(tx, campaignId);
      const inicio = d.inicioMundoMs ?? mundo;
      if (inicio < mundo) throw Object.assign(new Error("inicio_no_passado"), { status: 400 });
      const id = crypto.randomUUID();
      const agora = new Date();
      const statusInicial = skill.perdeTudo ? "cancelado" : inicio > mundo ? "fila" : "producao";
      tx.insert(productionJobs).values({
        id, campaignId, recipeId: rec.id, requestId: d.requestId ?? null,
        payloadHash: hash, status: statusInicial,
        executorType: d.executorType, executorId: d.executorId,
        iniciadoMundoMs: inicio, concluidoMundoMs: inicio + rec.tempoMundoMs,
        localType: d.localType ?? null, localId: d.localId ?? null,
        skillResult: skill.skillResult
          ? { ...skill.skillResult, multiplicador: skill.multiplicador }
          : { multiplicador: skill.multiplicador },
        inputsSnapshot: snapshot,
        outputDestination: { tipo: d.executorType, id: d.executorId },
        createdAt: agora, updatedAt: agora,
      }).run();
      auditNaTx(tx, req.usuario!.id, campaignId, "producao.job_criado",
        { jobId: id, recipeId: rec.id, executorType: d.executorType, executorId: d.executorId });
      const [row] = tx.select().from(productionJobs).where(eq(productionJobs.id, id)).all();
      return { replay: false, job: row };
    });
    res.status(out.replay ? 200 : 201).json({ id: out.job.id, job: jobJson(out.job), ...(out.replay ? { replay: true } : {}) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 403) return erro(res, 403, msg);
    if (s === 404) return erro(res, 404, msg);
    if (s === 400) return erro(res, 400, msg);
    if (s === 409) return erro(res, 409, msg);
    // C-L2b: bloqueio de licença é auditado FORA da tx (o throw teria
    // revertido o registro do bloqueio).
    if (s === 422 && (msg === "licenca_exigida" || msg === "licenca_vencida")) {
      db.insert(auditLogs).values({
        id: crypto.randomUUID(), actorId: req.usuario!.id, campaignId,
        guildId: null, action: "licenca.gate_bloqueio",
        detail: (e as { gateDetail?: unknown }).gateDetail ?? { erro: msg },
        createdAt: new Date(),
      }).run();
      return erro(res, 422, msg);
    }
    if (s === 422) {
      // C-Z1: zoneamento_invalido carrega o motivo da regra violada.
      const motivo = (e as { motivo?: string }).motivo;
      return res.status(422).json(motivo ? { erro: msg, motivo } : { erro: msg });
    }
    throw e;
  }
});

productionJobsRouter.get("/", requirePapel("mestre", "jogador", "espectador"), (req, res) => {
  const campaignId = cid(req);
  let rows = db.select().from(productionJobs)
    .where(eq(productionJobs.campaignId, campaignId))
    .orderBy(productionJobs.createdAt).limit(500).all();
  if (!isMestre(req) && req.membership?.role !== "espectador") {
    // jogador vê só jobs que executa (personagem próprio ou empresa
    // que gerencia); mestre vê tudo.
    const meusChars = db.select({ id: characters.id }).from(characters)
      .where(and(eq(characters.campaignId, campaignId), eq(characters.membershipId, req.membership!.id))).all().map((r) => r.id);
    const minhasEmps = db.select({ companyId: companyManagers.companyId }).from(companyManagers)
      .where(and(eq(companyManagers.campaignId, campaignId), eq(companyManagers.membershipId, req.membership!.id))).all().map((r) => r.companyId);
    rows = rows.filter((j) =>
      (j.executorType === "personagem" && meusChars.includes(j.executorId))
      || (j.executorType === "empresa" && minhasEmps.includes(j.executorId)));
  }
  res.json({ jobs: rows.map(jobJson) });
});

productionJobsRouter.post("/:id/cancelar", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = cancelarSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  try {
    const out = db.transaction((tx) => {
      const [job] = tx.select().from(productionJobs)
        .where(and(eq(productionJobs.id, req.params.id), eq(productionJobs.campaignId, campaignId))).limit(1).all();
      if (!job) throw Object.assign(new Error("job_inexistente"), { status: 404 });
      // Titularidade ANTES de qualquer mutação — terceiro não cancela
      // produção alheia (mesmo padrão F1/I1; INTER P2 #476).
      if (!executorTitularNaTx(tx, campaignId, req.membership!, job)) {
        throw Object.assign(new Error("executor_nao_autorizado"), { status: 403 });
      }
      if (job.status === "cancelado") return { replay: true, job, reembolso: false };
      if (job.status === "concluido") throw Object.assign(new Error("job_concluido_imutavel"), { status: 409 });
      if (job.status === "producao") {
        // irreversível — só override do mestre com motivo auditado;
        // inputs já consumidos são PERDIDOS (sem reembolso).
        if (!(isMestre(req) && d.forcarMundo === true && (d.motivo ?? "").trim().length > 0)) {
          throw Object.assign(new Error("producao_irreversivel"), { status: 409 });
        }
        tx.update(productionJobs).set({ status: "cancelado", updatedAt: new Date() })
          .where(eq(productionJobs.id, job.id)).run();
        auditNaTx(tx, req.usuario!.id, campaignId, "producao.cancelada_override",
          { jobId: job.id, motivo: d.motivo, inputsPerdidos: job.inputsSnapshot });
        const [atual] = tx.select().from(productionJobs).where(eq(productionJobs.id, job.id)).all();
        return { replay: false, job: atual, reembolso: false, override: true };
      }
      // fila → cancelamento com reembolso total dos inputs
      const snapshot = (job.inputsSnapshot ?? []) as { itemTemplateId: string; nome: string; qty: number }[];
      reembolsarInputsNaTx(tx, campaignId, job.executorType, job.executorId, snapshot);
      tx.update(productionJobs).set({ status: "cancelado", updatedAt: new Date() })
        .where(eq(productionJobs.id, job.id)).run();
      auditNaTx(tx, req.usuario!.id, campaignId, "producao.cancelada",
        { jobId: job.id, reembolso: snapshot });
      const [atual] = tx.select().from(productionJobs).where(eq(productionJobs.id, job.id)).all();
      return { replay: false, job: atual, reembolso: true };
    });
    res.json({ id: out.job.id, job: jobJson(out.job), reembolso: out.reembolso, ...(out.replay ? { replay: true } : {}), ...(out.override ? { override: true } : {}) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 404) return erro(res, 404, msg);
    if (s === 403) return erro(res, 403, msg);
    if (s === 409) return erro(res, 409, msg);
    throw e;
  }
});
