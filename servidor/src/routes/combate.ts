// Combate C1 (#286, contrato TG 7403336502): encontros persistidos
// próprios — independente de sessão de Mesa/turns (C-INI Q1=B). Ordem
// de iniciativa gravada no encontro via cálculo canônico de
// iniciativa.ts. C1 cobre entidade+iniciativa+cursor+encerramento;
// resolução de ação/defesa/dano é C2–C4. Idempotência requestId+
// payloadHash na criação; mutações do mestre em audit_logs + eventos
// civis combate.* sanitizados.
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { combatEncounters } from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";
import { registrarEventoCivil } from "../lib/civil-organs.js";
import {
  avancarCursorEncontro, auditNaTx, encontroPorRequestIdNaTx,
  hashRequest, resolverParticipantesNaTx, rolarOrdemIniciativa,
  type CombatEncounterRow,
} from "../lib/combate.js";

const db = getDb();
export const combateRouter = Router({ mergeParams: true });
combateRouter.use(requireAuth);

const cid = (req: Request) => req.params.campaignId as string;
const erro = (res: Response, status: number, mensagem: string) => res.status(status).json({ erro: mensagem });

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const requestIdCampo = z.string().trim().min(8).max(100).optional();

const participanteSchema = z.discriminatedUnion("tipo", [
  z.object({ tipo: z.literal("jogador"), membershipId: z.string().trim().min(1).max(200) }).strict(),
  z.object({ tipo: z.literal("npc"), characterId: z.string().trim().min(1).max(200) }).strict(),
]);

const criarSchema = z.object({
  nome: z.string().trim().min(1).max(200).optional(),
  local: z.string().trim().min(1).max(300).optional(),
  dados: z.number().int().min(1).max(10).optional(),
  participantes: z.array(participanteSchema).min(1).max(50),
  data: z.record(z.string(), z.unknown()).optional(),
  requestId: requestIdCampo,
}).strict();

const iniciativaSchema = z.object({
  dados: z.number().int().min(1).max(10).optional(),
  requestId: requestIdCampo,
}).strict();

const turnoSchema = z.object({
  acao: z.enum(["avancar", "voltar", "definir"]),
  indice: z.number().int().min(0).optional(),
}).strict();

const encerrarSchema = z.object({ requestId: requestIdCampo }).strict();

function fail(status: number, msg: string): never {
  throw Object.assign(new Error(msg), { status });
}

function encontroNaTx(tx: Tx, campaignId: string, id: string): CombatEncounterRow {
  const row = tx.select().from(combatEncounters)
    .where(and(eq(combatEncounters.id, id), eq(combatEncounters.campaignId, campaignId))).get();
  if (!row) fail(404, "encontro_inexistente");
  return row;
}

function depoisEncontro(e: CombatEncounterRow) {
  const participantes = Array.isArray(e.participantes) ? e.participantes : [];
  return {
    nome: e.nome ?? null, estado: e.estado, rodada: e.rodada,
    participantes: participantes.map((p) => (p as { nome?: string }).nome ?? null),
  };
}

/** Projeção de leitura: `data` é espaço do mestre (declarações de
 *  cobertura/LoS e notas internas) — jogador nunca recebe. */
function encontroPublico(e: CombatEncounterRow, ehMestre: boolean) {
  if (ehMestre) return e;
  const { data: _omit, ...resto } = e;
  return resto;
}

function eventoCombate(tx: Tx, campaignId: string, atorId: string | undefined, acao: "combate.encontro" | "combate.encerrado" | "combate.iniciativa", e: CombatEncounterRow) {
  registrarEventoCivil(tx, {
    campaignId,
    acao,
    entidade: "combat_encounter",
    entidadeId: e.id,
    antes: null,
    depois: depoisEncontro(e),
    atorId: atorId ?? null,
  });
}

// ------------------------------------------------------------ ENCONTROS
// Leitura: fatos do mundo — mestre e jogador leem; mutações abaixo.
combateRouter.get("/", requirePapel("mestre", "jogador"), async (req, res) => {
  const ehMestre = req.membership?.role === "mestre";
  const rows = db.select().from(combatEncounters)
    .where(eq(combatEncounters.campaignId, cid(req))).all()
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  res.json({ encontros: rows.map((e) => encontroPublico(e, ehMestre)) });
});

combateRouter.get("/:encontroId", requirePapel("mestre", "jogador"), async (req, res) => {
  const row = db.select().from(combatEncounters)
    .where(and(eq(combatEncounters.id, req.params.encontroId), eq(combatEncounters.campaignId, cid(req)))).get();
  if (!row) return erro(res, 404, "encontro_inexistente");
  res.json({ encontro: encontroPublico(row, req.membership?.role === "mestre") });
});

// Criação: mestre cria qualquer encontro; jogador só cria encontro do
// qual participa — e não pode incluir outros jogadores (só a si mesmo
// + NPCs). Espectador não cria.
combateRouter.post("/", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = criarSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  const hash = d.requestId ? hashRequest(req.membership!.id, { ...d }) : null;
  try {
    const out = db.transaction((tx) => {
      if (d.requestId) {
        const ex = encontroPorRequestIdNaTx(tx, campaignId, d.requestId);
        if (ex) {
          if (hash && ex.payloadHash !== hash) fail(409, "requestId já utilizado com payload diferente");
          return { encontro: ex, replay: true };
        }
      }
      const participantes = resolverParticipantesNaTx(tx, campaignId, d.participantes);
      if (req.membership!.role === "jogador") {
        const meuAtor = req.membership!.id;
        const outrosJogadores = participantes.filter((p) => p.tipo === "jogador" && p.refId !== meuAtor);
        const euParticipo = participantes.some((p) => p.tipo === "jogador" && p.refId === meuAtor);
        if (!euParticipo || outrosJogadores.length) fail(403, "jogador só cria encontro do qual participa, sem outros jogadores");
      }
      const iniciativa = rolarOrdemIniciativa(participantes, d.dados ?? 1);
      const ordem = iniciativa.map((r) => r.atorId);
      const [row] = tx.insert(combatEncounters).values({
        id: crypto.randomUUID(), campaignId,
        nome: d.nome ?? null, estado: "ativo", rodada: 1,
        iniciativa, ordem, atual: ordem.length ? 0 : null,
        participantes, local: d.local ?? null,
        requestId: d.requestId ?? null, payloadHash: hash,
        createdBy: req.usuario!.id, data: d.data ?? {},
        createdAt: new Date(), updatedAt: new Date(),
      }).returning().all();
      auditNaTx(tx, req.usuario!.id, campaignId, "combate.encontro_criado", {
        encontroId: row.id, participantes: participantes.map((p) => p.atorId), dados: d.dados ?? 1,
      });
      eventoCombate(tx, campaignId, req.usuario!.id, "combate.encontro", row);
      return { encontro: row, replay: false };
    });
    res.status(out.replay ? 200 : 201).json(out);
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 403 || s === 404 || s === 409) return erro(res, s, (e as Error).message);
    const msg = (e as Error).message;
    if (msg === "jogador_invalido") return erro(res, 422, "jogador_invalido");
    if (msg === "npc_invalido") return erro(res, 422, "npc_invalido");
    if (msg === "participante_duplicado") return erro(res, 422, "participante_duplicado");
    if (msg === "participantes_vazio") return erro(res, 422, "participantes_vazio");
    throw e;
  }
});

// Re-rolagem de iniciativa — mestre-only (C-INI: ordem é do encontro,
// não da mesa; re-rolar zera o cursor).
combateRouter.post("/:encontroId/iniciativa", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  const b = iniciativaSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  const hash = d.requestId ? hashRequest(req.membership!.id, { encontro: req.params.encontroId, ...d }) : null;
  try {
    const out = db.transaction((tx) => {
      const e = encontroNaTx(tx, campaignId, req.params.encontroId);
      if (e.estado === "encerrado") fail(409, "encontro_encerrado");
      if (d.requestId) {
        // requestId de re-rolagem é por encontro — replay devolve o
        // estado atual apenas se o hash bater com a ÚLTIMA rolagem;
        // guardamos o hash da última iniciativa em data.__iniciativaHash.
        const dataAtual = (e.data ?? {}) as Record<string, unknown>;
        if (dataAtual.__iniciativaRequestId === d.requestId) {
          if (hash && dataAtual.__iniciativaHash !== hash) fail(409, "requestId já utilizado com payload diferente");
          return { encontro: e, replay: true };
        }
      }
      const participantes = (e.participantes as { atorId: string; nome: string }[]);
      const iniciativa = rolarOrdemIniciativa(participantes, d.dados ?? 1);
      const ordem = iniciativa.map((r) => r.atorId);
      const dataNovo = { ...(e.data as Record<string, unknown>), __iniciativaRequestId: d.requestId ?? null, __iniciativaHash: hash };
      const [row] = tx.update(combatEncounters).set({
        iniciativa, ordem, atual: ordem.length ? 0 : null, rodada: 1,
        data: dataNovo, updatedAt: new Date(),
      }).where(eq(combatEncounters.id, e.id)).returning().all();
      auditNaTx(tx, req.usuario!.id, campaignId, "combate.iniciativa_rerolada", {
        encontroId: e.id, dados: d.dados ?? 1,
      });
      eventoCombate(tx, campaignId, req.usuario!.id, "combate.iniciativa", row);
      return { encontro: row, replay: false };
    });
    res.json(out);
  } catch (e2) {
    const s = (e2 as { status?: number }).status;
    if (s === 403 || s === 404 || s === 409) return erro(res, s, (e2 as Error).message);
    throw e2;
  }
});

// Cursor de turno — mestre-only. Avançar no wrap fecha a rodada
// (rodada+1, volta ao primeiro); voltar no wrap retrocede (piso 1).
combateRouter.post("/:encontroId/turno", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  const b = turnoSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  try {
    const out = db.transaction((tx) => {
      const e = encontroNaTx(tx, campaignId, req.params.encontroId);
      if (e.estado !== "ativo") fail(409, "encontro_nao_ativo");
      const ordem = e.ordem as string[];
      const { atual, deltaRodada } = avancarCursorEncontro(ordem, e.atual, d.acao, d.indice);
      const rodada = Math.max(1, e.rodada + deltaRodada);
      const [row] = tx.update(combatEncounters).set({ atual, rodada, updatedAt: new Date() })
        .where(eq(combatEncounters.id, e.id)).returning().all();
      auditNaTx(tx, req.usuario!.id, campaignId, "combate.turno", {
        encontroId: e.id, acao: d.acao, atual, rodada,
      });
      return { encontro: row };
    });
    res.json(out);
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404 || s === 409) return erro(res, s, (e as Error).message);
    const msg = (e as Error).message;
    if (msg === "ordem_vazia" || msg === "indice_invalido") return erro(res, 422, msg);
    throw e;
  }
});

// Encerramento — mestre-only; encontro encerrado não recebe turno nem
// re-rolagem (histórico preservado).
combateRouter.post("/:encontroId/encerrar", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  const b = encerrarSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  try {
    const out = db.transaction((tx) => {
      const e = encontroNaTx(tx, campaignId, req.params.encontroId);
      if (e.estado === "encerrado") {
        const dataAtual = (e.data ?? {}) as Record<string, unknown>;
        if (d.requestId && dataAtual.__encerrarRequestId === d.requestId) {
          return { encontro: e, replay: true };
        }
        fail(409, "encontro_ja_encerrado");
      }
      const [row] = tx.update(combatEncounters).set({
        estado: "encerrado", updatedAt: new Date(),
        data: { ...(e.data as Record<string, unknown>), __encerrarRequestId: d.requestId ?? null },
      }).where(eq(combatEncounters.id, e.id)).returning().all();
      auditNaTx(tx, req.usuario!.id, campaignId, "combate.encerrado", { encontroId: e.id });
      eventoCombate(tx, campaignId, req.usuario!.id, "combate.encerrado", row);
      return { encontro: row, replay: false };
    });
    res.json(out);
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404 || s === 409) return erro(res, s, (e as Error).message);
    throw e;
  }
});

