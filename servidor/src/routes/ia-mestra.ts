import { Router, type Response } from "express";
import { and, desc, eq, gte, inArray } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getDb } from "../db/index.js";
import { campaigns, iaMestreSessionConfigs, iaMestreTurnJobs, iaNarrativeItems, memberships, sessions } from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel, requirePapelAuth } from "../lib/permissoes.js";
import { audit } from "../lib/audit.js";
import { adquirirOperacaoCampanha } from "../lib/io.js";
import { limiteUsuario } from "../lib/ratelimit.js";
import { entradaGeracaoSchema, saidaNarrativaSchema } from "../ia-mestra/contratos.js";
import { gerarPropostaNarrativa } from "../ia-mestra/orquestrador.js";
import { saidaTurnoMestreIASchema } from "../ia-mestra/runtime.js";
import { ErroContextoIA } from "../ia-mestra/contexto.js";
import { ErroProvedorIA, lerConfigProvedor } from "../ia-mestra/provedor.js";
import { validarConfiguracaoMestreIA } from "../ia-mestra/contexto-publico.js";

const db = getDb();
export const iaMestraRouter = Router({ mergeParams: true });
iaMestraRouter.use(requireAuth);

const edicaoRascunhoSchema = z.object({
  title: z.string().trim().min(1).max(180),
  content: z.string().min(2).max(30000),
}).strict();

const limiteGeracao = limiteUsuario({
  nome: "ia-mestra-geracao",
  janelaMs: 60 * 60 * 1000,
  max: Math.min(20, Math.max(1, Number(process.env.IA_MESTRA_LIMITE_HORA) || 6)),
});
const emExecucao = new Map<string, number>();


function estimarCustoUsd(promptTokens: number | null, completionTokens: number | null): number | null {
  const inputRaw = process.env.IA_MESTRA_PRECO_ENTRADA_USD_1M?.trim();
  const outputRaw = process.env.IA_MESTRA_PRECO_SAIDA_USD_1M?.trim();
  const inputPrice = Number(inputRaw);
  const outputPrice = Number(outputRaw);
  if (!inputRaw || !outputRaw || promptTokens === null || completionTokens === null ||
      !Number.isFinite(inputPrice) || !Number.isFinite(outputPrice) ||
      inputPrice < 0 || outputPrice < 0) return null;
  return Number(((promptTokens * inputPrice + completionTokens * outputPrice) / 1_000_000).toFixed(8));
}

function registrarErro(res: Response, error: unknown) {
  if (error instanceof ErroContextoIA) {
    res.status(error.status).json({ erro: "contexto_invalido", mensagem: error.message });
    return;
  }
  if (error instanceof ErroProvedorIA) {
    const status = error.codigo === "nao_configurado" ? 503 : error.codigo === "timeout" ? 504 : 502;
    res.status(status).json({ erro: "provedor_ia", mensagem: error.message });
    return;
  }
  if (error instanceof z.ZodError) {
    res.status(400).json({ erro: "contrato_invalido", detalhes: error.issues });
    return;
  }
  if (error instanceof Error && error.message === "A IA retornou JSON inválido; a resposta foi descartada.") {
    res.status(502).json({ erro: "resposta_ia_invalida", mensagem: error.message });
    return;
  }
  console.error("[ia-mestra] falha interna:", error instanceof Error ? error.message : "erro desconhecido");
  res.status(500).json({ erro: "falha_ia_mestra", mensagem: "Não foi possível concluir a solicitação narrativa." });
}

async function buscarItem(campaignId: string, userId: string, itemId: string) {
  const [item] = await db.select().from(iaNarrativeItems).where(and(
    eq(iaNarrativeItems.id, itemId),
    eq(iaNarrativeItems.campaignId, campaignId),
    eq(iaNarrativeItems.ownerId, userId),
  )).limit(1);
  return item ?? null;
}

iaMestraRouter.get("/", requirePapelAuth("mestre"), async (req, res) => {
  const itens = await db.select().from(iaNarrativeItems).where(and(
    eq(iaNarrativeItems.campaignId, req.params.campaignId),
    eq(iaNarrativeItems.ownerId, req.usuario!.id),
  )).orderBy(desc(iaNarrativeItems.updatedAt)).limit(50);
  res.json({ itens });
});

const autonomiaMestreIASchema = z.discriminatedUnion("acao", [
  z.object({
    acao: z.literal("ativar"),
    universo: z.enum(["vampire_the_masquerade", "werewolf_the_apocalypse", "original"]),
    edicao: z.enum(["V3", "Revised", "V20", "V5", "W20", "W5", "original"]),
    consentimentoEnvioExterno: z.literal(true),
    consentimentoContextoReservado: z.boolean().optional(),
  }).strict(),
  z.object({ acao: z.enum(["pausar", "retomar", "encerrar", "revogar_contexto_reservado"]) }).strict(),
]);

iaMestraRouter.get("/autonomia/:sessionId", requirePapelAuth("mestre"), async (req, res) => {
  const [sessao] = await db.select({ id: sessions.id, status: sessions.status })
    .from(sessions).where(and(
      eq(sessions.id, req.params.sessionId),
      eq(sessions.campaignId, req.params.campaignId),
    )).limit(1);
  if (!sessao) { res.status(404).json({ erro: "sessao_nao_encontrada" }); return; }
  const [configuracao] = await db.select().from(iaMestreSessionConfigs)
    .where(eq(iaMestreSessionConfigs.sessionId, sessao.id)).limit(1);
  const inicioJanela = new Date(Date.now() - 60 * 60 * 1000);
  const limiteTurnosHora = Math.min(120, Math.max(
    1, Math.trunc(Number(process.env.IA_MESTRA_AUTONOMIA_LIMITE_TURNOS_HORA) || 30),
  ));
  const [tentativasRecentes, jobsPendentes] = await Promise.all([
    db.select({ providerCallCount: iaMestreTurnJobs.providerCallCount })
      .from(iaMestreTurnJobs).where(and(
        eq(iaMestreTurnJobs.campaignId, req.params.campaignId),
        gte(iaMestreTurnJobs.lastProviderCallAt, inicioJanela),
      )).all(),
    db.select({ id: iaMestreTurnJobs.id }).from(iaMestreTurnJobs).where(and(
      eq(iaMestreTurnJobs.campaignId, req.params.campaignId),
      eq(iaMestreTurnJobs.status, "pendente"),
    )).all(),
  ]);
  const uso = {
    turnosConsumidosUltimaHora: tentativasRecentes.reduce((total, job) => total + job.providerCallCount, 0),
    jobsPendentes: jobsPendentes.length,
    limiteTurnosHora,
  };
  res.json({ sessao, configuracao: configuracao ?? null, uso });
});

iaMestraRouter.get("/autonomia/:sessionId/notas", requirePapelAuth("mestre"), async (req, res) => {
  const [sessao] = await db.select({ id: sessions.id })
    .from(sessions).where(and(
      eq(sessions.id, req.params.sessionId),
      eq(sessions.campaignId, req.params.campaignId),
    )).limit(1);
  if (!sessao) { res.status(404).json({ erro: "sessao_nao_encontrada" }); return; }

  const jobs = await db.select({
    id: iaMestreTurnJobs.id,
    resultJson: iaMestreTurnJobs.resultJson,
    completedAt: iaMestreTurnJobs.completedAt,
  }).from(iaMestreTurnJobs).where(and(
    eq(iaMestreTurnJobs.campaignId, req.params.campaignId),
    eq(iaMestreTurnJobs.sessionId, sessao.id),
    eq(iaMestreTurnJobs.status, "concluido"),
  )).orderBy(desc(iaMestreTurnJobs.completedAt)).limit(40);

  const notasPrivadas = jobs.flatMap((job) => {
    const persisted = job.resultJson && typeof job.resultJson === "object"
      ? job.resultJson as { output?: unknown }
      : null;
    const parsed = persisted ? saidaTurnoMestreIASchema.safeParse(persisted.output) : null;
    const nota = parsed?.success ? parsed.data.notaPrivadaMestre : null;
    return nota ? [{ turnoId: job.id, nota, criadaEm: job.completedAt }] : [];
  });
  await audit(req, "ia_mestra.consultar_notas_privadas", {
    sessionId: sessao.id,
    quantidade: notasPrivadas.length,
  }, { campaignId: req.params.campaignId });
  res.json({ notasPrivadas });
});

iaMestraRouter.post("/autonomia/:sessionId", requirePapelAuth("mestre"), async (req, res) => {
  let acao: z.infer<typeof autonomiaMestreIASchema>;
  try { acao = autonomiaMestreIASchema.parse(req.body); }
  catch (error) { registrarErro(res, error); return; }

  if (acao.acao === "ativar") {
    try {
      if (!lerConfigProvedor()) throw new ErroProvedorIA("nao_configurado", "A ativação exige os dois opt-ins do servidor, chave e modelo configurados.");
    } catch (error) { registrarErro(res, error); return; }
  }

  const liberar = adquirirOperacaoCampanha(req.params.campaignId);
  if (!liberar) { res.status(409).json({ erro: "campanha_em_restauracao" }); return; }

  try {
    const now = new Date();
    const result = db.transaction((tx) => {
      const membership = tx.select({ role: memberships.role, status: memberships.status })
        .from(memberships).where(and(
          eq(memberships.campaignId, req.params.campaignId),
          eq(memberships.userId, req.usuario!.id),
        )).get();
      if (!membership || membership.status !== "ativo" || membership.role !== "mestre")
        return { status: 403 as const, erro: "permissao_revogada" };

      const sessao = tx.select({ id: sessions.id, status: sessions.status })
        .from(sessions).where(and(
          eq(sessions.id, req.params.sessionId),
          eq(sessions.campaignId, req.params.campaignId),
        )).get();
      if (!sessao) return { status: 404 as const, erro: "sessao_nao_encontrada" };
      if (sessao.status !== "ativa") return { status: 409 as const, erro: "sessao_inativa" };

      const atual = tx.select().from(iaMestreSessionConfigs)
        .where(eq(iaMestreSessionConfigs.sessionId, sessao.id)).get();

      if (atual?.status === "encerrada") {
        return { status: 409 as const, erro: "autonomia_encerrada" };
      }

      if (acao.acao === "ativar") {
        const campanha = tx.select({ system: campaigns.system }).from(campaigns)
          .where(eq(campaigns.id, req.params.campaignId)).get();
        if (!campanha) return { status: 404 as const, erro: "campanha_nao_encontrada" };
        try { validarConfiguracaoMestreIA(campanha.system, { universo: acao.universo, edicao: acao.edicao }); }
        catch { return { status: 409 as const, erro: "universo_edicao_incompativeis" }; }
        const incluirContextoReservado = acao.consentimentoContextoReservado === true;
        const valoresAtualizacao = {
          campaignId: req.params.campaignId, status: "ativa",
          universe: acao.universo, edition: acao.edicao,
          externalConsentAt: now, externalConsentBy: req.usuario!.id,
          reservedContextEnabled: incluirContextoReservado,
          reservedContextConsentAt: incluirContextoReservado ? now : null,
          reservedContextConsentBy: incluirContextoReservado ? req.usuario!.id : null,
          updatedAt: now,
        };
        tx.insert(iaMestreSessionConfigs).values({
          sessionId: sessao.id, ...valoresAtualizacao, createdAt: atual?.createdAt ?? now,
        }).onConflictDoUpdate({
          target: iaMestreSessionConfigs.sessionId, set: valoresAtualizacao,
        }).run();
        return { status: 200 as const, estado: "ativa" as const };
      }

      if (!atual) return { status: 404 as const, erro: "autonomia_nao_configurada" };
      if (acao.acao === "pausar") {
        if (atual.status !== "ativa") return { status: 409 as const, erro: "autonomia_nao_ativa" };
        tx.update(iaMestreSessionConfigs).set({ status: "pausada", updatedAt: now })
          .where(eq(iaMestreSessionConfigs.sessionId, sessao.id)).run();
        return { status: 200 as const, estado: "pausada" as const };
      }
      if (acao.acao === "retomar") {
        if (atual.status !== "pausada") return { status: 409 as const, erro: "autonomia_nao_pausada" };
        tx.update(iaMestreSessionConfigs).set({ status: "ativa", updatedAt: now })
          .where(eq(iaMestreSessionConfigs.sessionId, sessao.id)).run();
        return { status: 200 as const, estado: "ativa" as const };
      }

      if (acao.acao === "revogar_contexto_reservado") {
        if (!atual.reservedContextEnabled) {
          return { status: 409 as const, erro: "contexto_reservado_ja_desativado" };
        }
        tx.update(iaMestreSessionConfigs).set({
          reservedContextEnabled: false,
          reservedContextConsentAt: null,
          reservedContextConsentBy: null,
          updatedAt: now,
        }).where(eq(iaMestreSessionConfigs.sessionId, sessao.id)).run();
        return { status: 200 as const, estado: atual.status as "ativa" | "pausada" };
      }

      tx.update(iaMestreSessionConfigs).set({ status: "encerrada", updatedAt: now })
        .where(eq(iaMestreSessionConfigs.sessionId, sessao.id)).run();
      tx.update(iaMestreTurnJobs).set({
        status: "cancelado", leaseOwner: null, leaseExpiresAt: null,
        errorCode: "autonomia_encerrada", updatedAt: now,
      }).where(and(
        eq(iaMestreTurnJobs.sessionId, sessao.id),
        inArray(iaMestreTurnJobs.status, ["pendente", "processando"]),
      )).run();
      return { status: 200 as const, estado: "encerrada" as const };
    });

    if (result.status !== 200) { res.status(result.status).json({ erro: result.erro }); return; }
    await audit(req, "ia_mestra.autonomia_" + acao.acao, { sessionId: req.params.sessionId, estado: result.estado }, { campaignId: req.params.campaignId });
    res.json({ ok: true, estado: result.estado });
  } catch (error) { registrarErro(res, error); }
  finally { liberar(); }
});

iaMestraRouter.post("/gerar", requirePapelAuth("mestre"), limiteGeracao, async (req, res) => {
  let input: z.infer<typeof entradaGeracaoSchema>;
  try { input = entradaGeracaoSchema.parse(req.body); }
  catch (error) { registrarErro(res, error); return; }

  const userId = req.usuario!.id;
  const campaignId = req.params.campaignId;
  const active = emExecucao.get(userId) ?? 0;
  if (active >= 2) {
    res.status(429).json({ erro: "limite_concorrencia", mensagem: "Você já possui duas gerações em andamento." });
    return;
  }
  emExecucao.set(userId, active + 1);
  try {
    const generated = await gerarPropostaNarrativa(campaignId, userId, input);
    const id = randomUUID();
    const now = new Date();
    const costEstimateUsd = estimarCustoUsd(generated.promptTokens, generated.completionTokens);
    const metadata = {
      model: generated.model,
      promptVersion: generated.promptVersion,
      promptTokens: generated.promptTokens,
      completionTokens: generated.completionTokens,
      costEstimateUsd,
      generatedAt: now.toISOString(),
      externalDataConsentAt: generated.externalDataConsentAt,
    };

    // Não manter o lease durante a chamada externa ao modelo. Após a geração,
    // adquirir um lease curto antes de gravar: se uma restauração começou,
    // rejeita a gravação; se começar depois, ela aguarda esta operação terminar.
    const liberarOperacao = adquirirOperacaoCampanha(campaignId);
    if (!liberarOperacao) {
      res.status(409).json({
        erro: "campanha_em_restauracao",
        mensagem: "A campanha está sendo restaurada. A proposta foi gerada, mas não foi persistida; tente novamente.",
      });
      return;
    }

    try {
      const persisted = db.transaction((tx) => {
        const membership = tx.select({
          role: memberships.role,
          status: memberships.status,
        }).from(memberships).where(and(
          eq(memberships.campaignId, campaignId),
          eq(memberships.userId, userId),
        )).get();
        if (!membership || membership.status !== "ativo" || membership.role !== "mestre") return false;
        tx.insert(iaNarrativeItems).values({
          id, campaignId, sessionId: input.sessionId ?? null, ownerId: userId,
          kind: "rascunho", category: input.mode, title: generated.output.title,
          content: JSON.stringify(generated.output), universe: input.universe, edition: input.edition,
          status: "pendente", sourceRefs: [], metadata, version: 1,
          approvedBy: null, approvedAt: null, createdAt: now, updatedAt: now,
        }).run();
        return true;
      });

      if (!persisted) {
        res.status(403).json({ erro: "permissao_revogada", mensagem: "A permissão de Mestre foi removida durante a geração." });
        return;
      }

      await audit(req, "ia_mestra.gerar", {
        itemId: id, mode: input.mode, universe: input.universe, edition: input.edition,
        model: generated.model, promptVersion: generated.promptVersion,
        promptTokens: generated.promptTokens, completionTokens: generated.completionTokens,
        costEstimateUsd, externalDataConsentAt: generated.externalDataConsentAt,
      }, { campaignId });

      const [item] = await db.select().from(iaNarrativeItems).where(eq(iaNarrativeItems.id, id)).limit(1);
      res.status(201).json({ item });
    } finally {
      liberarOperacao();
    }
  } catch (error) {
    registrarErro(res, error);
  } finally {
    const remaining = (emExecucao.get(userId) ?? 1) - 1;
    if (remaining <= 0) emExecucao.delete(userId);
    else emExecucao.set(userId, remaining);
  }
});

iaMestraRouter.patch("/:itemId", requirePapel("mestre"), async (req, res) => {
  const parsed = edicaoRascunhoSchema.parse(req.body);
  let decoded: unknown;
  try { decoded = JSON.parse(parsed.content); }
  catch {
    res.status(400).json({ erro: "json_invalido", mensagem: "O conteúdo deve ser JSON válido." });
    return;
  }
  const output = saidaNarrativaSchema.parse(decoded);
  const item = await buscarItem(req.params.campaignId, req.usuario!.id, req.params.itemId);
  if (!item || item.kind !== "rascunho" || item.status !== "pendente") {
    res.status(404).json({ erro: "rascunho_nao_encontrado", mensagem: "Rascunho editável não encontrado." });
    return;
  }
  const updated = await db.update(iaNarrativeItems).set({
    title: parsed.title, content: JSON.stringify(output), version: item.version + 1, updatedAt: new Date(),
  }).where(and(
    eq(iaNarrativeItems.id, item.id),
    eq(iaNarrativeItems.status, "pendente"),
    eq(iaNarrativeItems.version, item.version),
  )).run();
  if (updated.changes === 0) {
    res.status(409).json({ erro: "rascunho_alterado", mensagem: "O rascunho mudou em outra operação. Atualize antes de editar novamente." });
    return;
  }
  await audit(req, "ia_mestra.editar", { itemId: item.id, version: item.version + 1 }, { campaignId: req.params.campaignId });
  res.json({ item: await buscarItem(req.params.campaignId, req.usuario!.id, item.id) });
});

iaMestraRouter.post("/:itemId/aprovar", requirePapel("mestre"), async (req, res) => {
  const item = await buscarItem(req.params.campaignId, req.usuario!.id, req.params.itemId);
  if (!item || item.kind !== "rascunho" || item.status !== "pendente") {
    res.status(404).json({ erro: "rascunho_nao_encontrado" });
    return;
  }
  const now = new Date();
  const updated = await db.update(iaNarrativeItems).set({
    status: "aprovado", approvedBy: req.usuario!.id, approvedAt: now, updatedAt: now,
  }).where(and(
    eq(iaNarrativeItems.id, item.id),
    eq(iaNarrativeItems.status, "pendente"),
  )).run();
  if (updated.changes === 0) {
    res.status(409).json({ erro: "rascunho_alterado", mensagem: "Este rascunho já foi processado. Atualize a lista." });
    return;
  }
  await audit(req, "ia_mestra.aprovar", { itemId: item.id }, { campaignId: req.params.campaignId });
  res.json({ ok: true });
});

iaMestraRouter.post("/:itemId/rejeitar", requirePapel("mestre"), async (req, res) => {
  const item = await buscarItem(req.params.campaignId, req.usuario!.id, req.params.itemId);
  if (!item || item.kind !== "rascunho" || item.status !== "pendente") {
    res.status(404).json({ erro: "rascunho_nao_encontrado" });
    return;
  }
  const updated = await db.update(iaNarrativeItems).set({ status: "rejeitado", updatedAt: new Date() }).where(and(
    eq(iaNarrativeItems.id, item.id),
    eq(iaNarrativeItems.status, "pendente"),
  )).run();
  if (updated.changes === 0) {
    res.status(409).json({ erro: "rascunho_alterado", mensagem: "Este rascunho já foi processado. Atualize a lista." });
    return;
  }
  await audit(req, "ia_mestra.rejeitar", { itemId: item.id }, { campaignId: req.params.campaignId });
  res.json({ ok: true });
});

iaMestraRouter.post("/:itemId/memoria", requirePapel("mestre"), async (req, res) => {
  const item = await buscarItem(req.params.campaignId, req.usuario!.id, req.params.itemId);
  if (!item || item.kind !== "rascunho" || item.status !== "aprovado") {
    res.status(404).json({ erro: "rascunho_aprovado_nao_encontrado" });
    return;
  }

  const result = db.transaction((tx) => {
    const current = tx.select().from(iaNarrativeItems).where(and(
      eq(iaNarrativeItems.id, item.id),
      eq(iaNarrativeItems.campaignId, item.campaignId),
      eq(iaNarrativeItems.ownerId, req.usuario!.id),
    )).get();
    if (!current || current.kind !== "rascunho" || current.status !== "aprovado") {
      return { status: "invalid" as const, memoryId: null };
    }

    const metadata = current.metadata && typeof current.metadata === "object"
      ? current.metadata as Record<string, unknown>
      : {};
    const alreadyCreated = metadata.memoryItemId;
    if (typeof alreadyCreated === "string" && alreadyCreated.length > 0) {
      const existingMemory = tx.select({ id: iaNarrativeItems.id }).from(iaNarrativeItems).where(and(
        eq(iaNarrativeItems.id, alreadyCreated),
        eq(iaNarrativeItems.campaignId, current.campaignId),
        eq(iaNarrativeItems.ownerId, current.ownerId),
        eq(iaNarrativeItems.kind, "memoria"),
      )).get();
      if (existingMemory) return { status: "existing" as const, memoryId: alreadyCreated };
    }

    const now = new Date();
    const memoryId = randomUUID();
    tx.insert(iaNarrativeItems).values({
      id: memoryId,
      campaignId: current.campaignId,
      sessionId: current.sessionId,
      ownerId: current.ownerId,
      kind: "memoria",
      category: current.category,
      title: current.title,
      content: current.content,
      universe: current.universe,
      edition: current.edition,
      status: "aprovado",
      sourceRefs: current.sourceRefs,
      metadata: { originItemId: current.id, origin: "aprovacao_explicita_do_mestre" },
      version: 1,
      approvedBy: req.usuario!.id,
      approvedAt: now,
      createdAt: now,
      updatedAt: now,
    }).run();

    tx.update(iaNarrativeItems).set({
      metadata: { ...metadata, memoryItemId: memoryId },
      updatedAt: now,
    }).where(and(
      eq(iaNarrativeItems.id, current.id),
      eq(iaNarrativeItems.status, "aprovado"),
    )).run();

    return { status: "created" as const, memoryId };
  });

  if (result.status === "invalid" || !result.memoryId) {
    res.status(409).json({ erro: "rascunho_alterado", mensagem: "A proposta não está mais aprovada para virar memória." });
    return;
  }

  await audit(req, "ia_mestra.salvar_memoria", {
    itemId: result.memoryId,
    sourceItemId: item.id,
    repeatedRequest: result.status === "existing",
  }, { campaignId: item.campaignId });

  const [memory] = await db.select().from(iaNarrativeItems).where(eq(iaNarrativeItems.id, result.memoryId)).limit(1);
  res.status(result.status === "created" ? 201 : 200).json({ item: memory });
});

iaMestraRouter.delete("/:itemId", requirePapel("mestre"), async (req, res) => {
  const item = await buscarItem(req.params.campaignId, req.usuario!.id, req.params.itemId);
  if (!item) {
    res.status(404).json({ erro: "item_nao_encontrado" });
    return;
  }
  await db.delete(iaNarrativeItems).where(eq(iaNarrativeItems.id, item.id));
  await audit(req, "ia_mestra.excluir", { itemId: item.id, kind: item.kind }, { campaignId: item.campaignId });
  res.json({ ok: true });
});
