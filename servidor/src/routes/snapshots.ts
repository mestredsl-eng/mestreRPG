import { Router } from "express";
import { and, count, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/index.js";
import {
  snapshots, users, auditLogs, sessions, characters, chatMessages, memberships, campaigns,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel, requirePapelAuth, getMembership } from "../lib/permissoes.js";
import { audit } from "../lib/audit.js";
import { emitirCampanha, iniciarBarreiraRestauracao, liberarBarreiraRestauracao, reconciliarMembrosAposRestauracao, pausaTesteEmit } from "../lib/io.js";
import { exportarCampanha, type EstadoCampanha } from "../lib/estado.js";
import { restaurarEstado } from "../lib/restaurar.js";
import { limiteUsuario } from "../lib/ratelimit.js";

const db = getDb();
export const snapshotsRouter = Router({ mergeParams: true });
snapshotsRouter.use(requireAuth);

/** GET /api/campaigns/:campaignId/snapshots — sem parâmetros preserva o contrato legado. */
snapshotsRouter.get("/", requirePapel("mestre"), async (req, res) => {
  const pediuPaginacao = req.query.limite !== undefined || req.query.offset !== undefined;
  let pagina: { limite: number; offset: number } | undefined;
  if (pediuPaginacao) {
    const limiteRaw = req.query.limite ?? "50";
    const offsetRaw = req.query.offset ?? "0";
    if (typeof limiteRaw !== "string" || !/^\\d+$/.test(limiteRaw)
      || typeof offsetRaw !== "string" || !/^\\d+$/.test(offsetRaw)) {
      res.status(400).json({ erro: "paginacao_invalida", limiteMaximo: 50 });
      return;
    }
    const limite = Number(limiteRaw);
    const offset = Number(offsetRaw);
    if (!Number.isSafeInteger(limite) || limite < 1 || limite > 50
      || !Number.isSafeInteger(offset) || offset < 0 || offset > 100000) {
      res.status(400).json({ erro: "paginacao_invalida", limiteMaximo: 50 });
      return;
    }
    pagina = { limite, offset };
  }

  const filtro = eq(snapshots.campaignId, req.params.campaignId);
  const listaBruta = pagina
    ? await db.select({
      id: snapshots.id, kind: snapshots.kind, description: snapshots.description, createdAt: snapshots.createdAt, createdBy: snapshots.createdBy,
    }).from(snapshots).where(filtro)
      .orderBy(desc(snapshots.createdAt), desc(snapshots.id))
      .limit(pagina.limite + 1).offset(pagina.offset)
    : await db.select({
      id: snapshots.id, kind: snapshots.kind, description: snapshots.description, createdAt: snapshots.createdAt, createdBy: snapshots.createdBy,
    }).from(snapshots).where(filtro).orderBy(desc(snapshots.createdAt), desc(snapshots.id));
  const temMais = pagina ? listaBruta.length > pagina.limite : false;
  const lista = pagina ? listaBruta.slice(0, pagina.limite) : listaBruta;
  const ids = [...new Set(lista.map((s) => s.createdBy))];
  const mapa = new Map((ids.length ? await db.select({ id: users.id, username: users.username, displayName: users.displayName }).from(users).where(inArray(users.id, ids)) : []).map((u) => [u.id, u]));
  let paginacao: { limite: number; offset: number; temMais: boolean; total: number } | undefined;
  if (pagina) {
    const [contagem] = await db.select({ total: count() }).from(snapshots).where(filtro);
    paginacao = { ...pagina, temMais, total: Number(contagem?.total ?? 0) };
  }
  res.json({
    snapshots: lista.map((s) => ({ ...s, autor: mapa.get(s.createdBy) ?? null })),
    ...(paginacao ? { paginacao } : {}),
  });
});

/** GET /api/campaigns/:campaignId/snapshots/restauracoes — histórico de restaurações (mestre) */
snapshotsRouter.get("/restauracoes", requirePapel("mestre"), async (req, res) => {
  const logs = await db.select().from(auditLogs)
    .where(and(eq(auditLogs.campaignId, req.params.campaignId), eq(auditLogs.action, "snapshot.restaurado")))
    .orderBy(desc(auditLogs.createdAt)).limit(50);
  const ids = [...new Set(logs.map((l) => l.actorId).filter(Boolean) as string[])];
  const mapa = new Map((ids.length ? await db.select({ id: users.id, username: users.username, displayName: users.displayName }).from(users).where(inArray(users.id, ids)) : []).map((u) => [u.id, u]));
  res.json({
    restauracoes: logs.map((l) => ({
      id: l.id, createdAt: l.createdAt, autor: l.actorId ? mapa.get(l.actorId) ?? null : null,
      detalhe: l.detail,
    })),
  });
});

/** GET /api/campaigns/:campaignId/snapshots/estado — resumo do estado atual da campanha (mestre) */
snapshotsRouter.get("/estado", requirePapel("mestre"), async (req, res) => {
  const cid = req.params.campaignId;
  const [campanha] = await db.select({ id: campaigns.id, name: campaigns.name, status: campaigns.status, updatedAt: campaigns.updatedAt })
    .from(campaigns).where(eq(campaigns.id, cid)).limit(1);
  const [nSess] = await db.select({ id: sessions.id, status: sessions.status, number: sessions.number, startedAt: sessions.startedAt, endedAt: sessions.endedAt }).from(sessions)
    .where(and(eq(sessions.campaignId, cid), eq(sessions.status, "ativa"))).orderBy(desc(sessions.number)).limit(1);
  const [[nChars], [nMsgs], [nMembros]] = await Promise.all([
    db.select({ c: count() }).from(characters).where(eq(characters.campaignId, cid)),
    db.select({ c: count() }).from(chatMessages).where(eq(chatMessages.campaignId, cid)),
    db.select({ c: count() }).from(memberships).where(and(eq(memberships.campaignId, cid), eq(memberships.status, "ativo"))),
  ]);
  const ultimo = (await db.select({ id: snapshots.id, kind: snapshots.kind, description: snapshots.description, createdAt: snapshots.createdAt })
    .from(snapshots).where(eq(snapshots.campaignId, cid)).orderBy(desc(snapshots.createdAt)).limit(1))[0] ?? null;
  res.json({
    campanha: campanha ?? null,
    sessaoAtiva: nSess ?? null,
    totais: { personagens: nChars?.c ?? 0, mensagens: nMsgs?.c ?? 0, membrosAtivos: nMembros?.c ?? 0 },
    ultimoPonto: ultimo,
  });
});

const criarSchema = z.object({ description: z.string().max(500).optional() });

const limiteCriarSnapshot = limiteUsuario({ nome: "snapshot-criar", janelaMs: 10 * 60_000, max: 12 });
const limiteRestaurarSnapshot = limiteUsuario({ nome: "snapshot-restaurar", janelaMs: 10 * 60_000, max: 5 });

/** POST /api/campaigns/:campaignId/snapshots — ponto de recuperação manual (mestre) */
snapshotsRouter.post("/", requirePapel("mestre"), limiteCriarSnapshot, async (req, res) => {
  const body = criarSchema.safeParse(req.body ?? {});
  if (!body.success) { res.status(400).json({ erro: "Dados inválidos" }); return; }
  const dados = await exportarCampanha(req.params.campaignId);
  const id = crypto.randomUUID();
  await db.insert(snapshots).values({
    id, campaignId: req.params.campaignId, kind: "manual",
    description: body.data.description ?? null,
    data: dados as never, createdBy: req.usuario!.id, createdAt: new Date(),
  });
  await audit(req, "snapshot.criado", { snapshotId: id });
  emitirCampanha(req.params.campaignId, "snapshots:atualizados", {});
  res.status(201).json({ id });
});

const restaurarSchema = z.object({ confirmacao: z.literal("RESTAURAR") });

/** POST /api/campaigns/:campaignId/snapshots/:snapshotId/restaurar — somente mestre, auditado */
// requirePapelAuth: esta rota coordena a própria barreira de
// restauração — um lease normal aqui deadlockaria a drenagem
snapshotsRouter.post("/:snapshotId/restaurar", requirePapelAuth("mestre"), limiteRestaurarSnapshot, async (req, res) => {
  const body = restaurarSchema.safeParse(req.body ?? {});
  if (!body.success) { res.status(400).json({ erro: 'Confirmação obrigatória: { "confirmacao": "RESTAURAR" }' }); return; }
  const [snap] = await db.select().from(snapshots).where(and(eq(snapshots.id, req.params.snapshotId), eq(snapshots.campaignId, req.params.campaignId))).limit(1);
  if (!snap) { res.status(404).json({ erro: "Snapshot não encontrado" }); return; }
  const dados = snap.data as EstadoCampanha;
  const cid = req.params.campaignId;

  // BARREIRA exclusiva ANTES de qualquer captura: drena leases,
  // evacua salas e só então o estado é exportado — o snapshot prévio
  // representa o estado consistente pós-drenagem, nunca uma captura
  // concorrente com operações em voo. Uma segunda restauração recebe
  // 409 e NUNCA cria snapshot prévio próprio.
  const restoreId = await iniciarBarreiraRestauracao(cid);
  if (restoreId === "timeout") {
    res.status(503).json({ erro: "Restauração abortada: operações em andamento não terminaram a tempo — tente novamente" });
    return;
  }
  if (restoreId === "falha") {
    res.status(503).json({ erro: "Restauração abortada: falha ao preparar a barreira — tente novamente" });
    return;
  }
  if (!restoreId) {
    res.status(409).json({ erro: "Já existe uma restauração em andamento nesta campanha" });
    return;
  }
  // REVALIDAÇÃO pós-barreira: a autorização inicial (requirePapelAuth)
  // aconteceu ANTES da drenagem — a membership pode ter sido revogada
  // ou o papel alterado nesse intervalo. Reconsulta o estado atual;
  // sem mestre ativo, libera a barreira em modo falha (nada commitado)
  // e responde 403 — nenhum snapshot prévio é criado.
  // janela de teste determinística entre a barreira e a revalidação
  await pausaTesteEmit("restaurar:revalidar");
  const mAgora = await getMembership(cid, req.usuario!.id);
  if (!mAgora || mAgora.status !== "ativo" || mAgora.role !== "mestre") {
    await liberarBarreiraRestauracao(cid, restoreId, "falha").catch(() => false);
    res.status(403).json({ erro: "Autorização revogada antes da restauração" });
    return;
  }
  let commitado = false;
  try {
    // janela de teste determinística (NODE_ENV=test)
    const delayBarreira = Number(process.env.MESTRE_RESTORE_DELAY_MS ?? 0);
    if (process.env.NODE_ENV === "test" && delayBarreira > 0) {
      await new Promise((r) => setTimeout(r, delayBarreira));
    }
    // Estado atual é preservado num snapshot automático DEPOIS da
    // drenagem (spec §5) — captura consistente, sem leases em voo
    const preSnapId = crypto.randomUUID();
    const estadoAtual = await exportarCampanha(cid);
    await db.insert(snapshots).values({
      id: preSnapId, campaignId: cid, kind: "pre_restauracao",
      description: `Automático — antes de restaurar snapshot ${snap.id}`,
      data: estadoAtual as never, createdBy: req.usuario!.id, createdAt: new Date(),
    });
    // GUARDAR memberships atuais ANTES de restaurar
    const membrosAntes = await db.select().from(memberships).where(eq(memberships.campaignId, cid));
    const sessoesAntes = (await db.select({ id: sessions.id }).from(sessions).where(eq(sessions.campaignId, cid))).map((s) => s.id);

    let resultado;
    try {
      // snapshot criado pelo próprio servidor: origem interna confiável —
      // metadados reservados (XP, pontos, selo, HP...) são preservados
      // integralmente, sem saneamento de importação.
      resultado = await restaurarEstado(cid, dados, { origem: "interna" });
      commitado = true;
    } catch (e) {
      await liberarBarreiraRestauracao(cid, restoreId, "falha");
      res.status(500).json({ erro: "Falha ao restaurar", detalhe: String(e) });
      return;
    }

    await audit(req, "snapshot.restaurado", { snapshotId: snap.id, descricao: snap.description, preSnapshotId: preSnapId, arquivosRecuperados: resultado.arquivosRecuperados, arquivosAusentes: resultado.arquivosAusentes.length });
    const membrosDepois = await db.select().from(memberships).where(eq(memberships.campaignId, cid));
    const sessoesDepois = (await db.select({ id: sessions.id }).from(sessions).where(eq(sessions.campaignId, cid))).map((s) => s.id);
    const rec = await reconciliarMembrosAposRestauracao(cid, membrosAntes, membrosDepois, sessoesAntes, sessoesDepois);
    if (rec.falhas.length) {
      // commit já aplicado: libera no modo sucesso mas reporta a falha
      await liberarBarreiraRestauracao(cid, restoreId, "sucesso");
      res.status(500).json({ erro: "Restauração aplicada, mas a reconciliação de sockets falhou para alguns membros", detalhes: rec.falhas });
      return;
    }
    const liberou = await liberarBarreiraRestauracao(cid, restoreId, "sucesso");
    if (!liberou) {
      // commit aplicado mas a reconstrução de salas falhou: a barreira
      // PERMANECE (pendente, retomável pelo mesmo restoreId) — a
      // resposta nunca finge conclusão nem emite restaurada
      res.status(500).json({ erro: "Restauração aplicada, mas a reconstrução das salas falhou — a campanha permanece bloqueada e a recuperação será retomada" });
      return;
    }
    emitirCampanha(cid, "campanha:restaurada", { snapshotId: snap.id, campaignId: cid });
    res.json({ ok: true, preSnapshotId: preSnapId, ...resultado });
  } catch (e) {
    // falha fora do try interno (captura, auditoria, reconciliação,
    // reconstrução de salas): nunca deixar a barreira órfã — se o
    // commit não ocorreu, restaura as salas evacuadas; se ocorreu,
    // libera em modo sucesso (somente autorizados voltam)
    console.error(`[restore] falha não tratada campanha=${cid}:`, e);
    await liberarBarreiraRestauracao(cid, restoreId, commitado ? "sucesso" : "falha").catch(() => false);
    if (!res.headersSent) {
      res.status(500).json({ erro: commitado ? "Restauração aplicada, mas a finalização falhou" : "Falha ao restaurar", detalhe: String(e) });
    }
  }
});
