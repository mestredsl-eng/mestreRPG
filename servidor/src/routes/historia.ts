// História compartilhada (1.1.3, #411 — contrato TG
// tg-411-timeline-memoria §4): leitura da projeção campaign_timeline
// e da memória npc_memoria. A projeção nunca copia conteúdo — a
// resposta resolve o rótulo via join na fonte (civil_registry_events
// no MVP). audit_logs nunca é fonte.
import { Router, type Request, type Response } from "express";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { campaignTimeline, characters, civilRegistryEvents, npcMemoria } from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";

const db = getDb();
export const historiaRouter = Router({ mergeParams: true });
historiaRouter.use(requireAuth);

const campanhaId = (req: Request) => req.params.campaignId as string;
const erro = (res: Response, status: number, mensagem: string) => res.status(status).json({ erro: mensagem });
const isMestre = (req: Request) => req.membership?.role === "mestre";

const LIMITE_PADRAO = 100;
const LIMITE_MAX = 500;

/** GET /timeline?entidadeId=&personagemId=&limite= — mestre vê tudo;
 *  membro/jogador só visibilidade='publica'. Resposta = projeção +
 *  rótulo resolvido na fonte (sem copiar corpo do evento).
 *  personagemId = "história do personagem/NPC" (TG #431 P2). */
historiaRouter.get("/timeline", requirePapel("mestre", "jogador"), (req, res) => {
  const cid = campanhaId(req);
  const entidadeId = typeof req.query.entidadeId === "string" && req.query.entidadeId.trim()
    ? req.query.entidadeId.trim() : null;
  const personagemId = typeof req.query.personagemId === "string" && req.query.personagemId.trim()
    ? req.query.personagemId.trim() : null;
  const limite = Math.min(
    LIMITE_MAX,
    Math.max(1, Number.parseInt(String(req.query.limite ?? ""), 10) || LIMITE_PADRAO),
  );
  // Cursor opaco (adjudicação TG 7259500815 §3): base64 de
  // "<chaveMs>|<id>" onde chave = coalesce(ocorrido_em, created_at).
  // Ordenação canônica: chave DESC, id DESC — determinística mesmo
  // com timestamps iguais.
  const chaveOrdem = sql`coalesce(${campaignTimeline.ocorridoEm}, ${campaignTimeline.createdAt})`;
  let cursor: { ms: number; id: string } | null = null;
  if (typeof req.query.cursor === "string" && req.query.cursor) {
    const dec = Buffer.from(req.query.cursor, "base64").toString("utf8");
    const m = /^(\d{1,15})\|(.{1,128})$/.exec(dec);
    if (!m) return erro(res, 400, "cursor_invalido");
    cursor = { ms: Number(m[1]), id: m[2] };
  }
  const rows = db.select().from(campaignTimeline)
    .where(and(
      eq(campaignTimeline.campaignId, cid),
      entidadeId ? eq(campaignTimeline.entidadeId, entidadeId) : undefined,
      personagemId ? eq(campaignTimeline.personagemId, personagemId) : undefined,
      // DP do contrato: não-mestre só vê o que a fonte declarou público
      isMestre(req) ? undefined : eq(campaignTimeline.visibilidade, "publica"),
      cursor
        ? sql`(${chaveOrdem} < ${cursor.ms} OR (${chaveOrdem} = ${cursor.ms} AND ${campaignTimeline.id} < ${cursor.id}))`
        : undefined,
    ))
    .orderBy(desc(chaveOrdem), desc(campaignTimeline.id))
    .limit(limite + 1) // +1 detecta próxima página sem COUNT
    .all();
  const pagina = rows.slice(0, limite);
  const ultimo = pagina[pagina.length - 1];
  const nextCursor = rows.length > limite && ultimo
    ? Buffer.from(`${(ultimo.ocorridoEm ?? ultimo.createdAt).getTime()}|${ultimo.id}`, "utf8").toString("base64")
    : null;

  // Rótulo resolvido na fonte — MVP: civil_registry_event →
  // civil_registry_events (acao/entidade/createdAt do ato real).
  const fonteIds = [...new Set(pagina.filter((r) => r.fonteTipo === "civil_registry_event").map((r) => r.fonteId))];
  const eventos = fonteIds.length
    ? db.select({
        id: civilRegistryEvents.id,
        acao: civilRegistryEvents.acao,
        entidade: civilRegistryEvents.entidade,
        entidadeId: civilRegistryEvents.entidadeId,
        createdAt: civilRegistryEvents.createdAt,
      }).from(civilRegistryEvents)
        .where(and(eq(civilRegistryEvents.campaignId, cid), inArray(civilRegistryEvents.id, fonteIds)))
        .all()
    : [];
  const porId = new Map(eventos.map((e) => [e.id, e]));
  const mestre = isMestre(req);

  res.json({
    // Minimização (Dono 7264512987): não-mestre recebe rótulo/tipo/data
    // — nunca fonteId/entidadeId/personagemId nem id/entidadeId da
    // fonte (UUIDs internos não acrescentam história e funcionam como
    // ponteiros de enumeração). Mestre mantém os ponteiros de auditoria.
    itens: pagina.map((r) => mestre ? ({
      id: r.id,
      fonteTipo: r.fonteTipo,
      fonteId: r.fonteId,
      entidadeTipo: r.entidadeTipo,
      entidadeId: r.entidadeId,
      personagemId: r.personagemId,
      tempoMundo: r.tempoMundo,
      ocorridoEm: r.ocorridoEm,
      statusCanonico: r.statusCanonico,
      visibilidade: r.visibilidade,
      createdAt: r.createdAt,
      fonte: r.fonteTipo === "civil_registry_event" ? (porId.get(r.fonteId) ?? null) : null,
    }) : ({
      id: r.id,
      fonteTipo: r.fonteTipo,
      entidadeTipo: r.entidadeTipo,
      tempoMundo: r.tempoMundo,
      ocorridoEm: r.ocorridoEm,
      statusCanonico: r.statusCanonico,
      visibilidade: r.visibilidade,
      createdAt: r.createdAt,
      fonte: r.fonteTipo === "civil_registry_event"
        ? ((e) => e ? { acao: e.acao, entidade: e.entidade, createdAt: e.createdAt } : null)(porId.get(r.fonteId))
        : null,
    })),
    nextCursor,
  });
});

/** GET /npcs/:characterId/memoria — SOMENTE mestre: memória de NPC é
 *  ferramenta narrativa do mestre (NPC não tem conta). characterId
 *  precisa pertencer à campanha → 404 uniforme cross-campaign. */
historiaRouter.get("/npcs/:characterId/memoria", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const characterId = req.params.characterId;
  // Só NPC tem memória — personagem de jogador recebe 404 uniforme
  // (adjudicação TG 7259500815 §4: não vaza nem a existência da rota).
  const [char] = db.select({ id: characters.id, isNpc: characters.isNpc }).from(characters)
    .where(and(eq(characters.id, characterId), eq(characters.campaignId, cid)))
    .limit(1).all();
  if (!char || !char.isNpc) return erro(res, 404, "personagem_inexistente");
  const rows = db.select().from(npcMemoria)
    .where(and(eq(npcMemoria.campaignId, cid), eq(npcMemoria.characterId, characterId)))
    .orderBy(asc(npcMemoria.adquiridoEm), asc(npcMemoria.id))
    .all();
  res.json({ memoria: rows });
});
