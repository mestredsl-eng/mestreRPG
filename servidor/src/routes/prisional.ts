// C-P1 (#411, contrato contratos-I): custódia prisional — entrada
// (flag manual do mestre V1 ou integração C-J1), regime,
// progressão, soltura automática pelo relógio. Fuga só via flag do
// mestre. characters.data.custodia = ponte leve de consulta.
// Idempotência requestId+payloadHash nas mutações. Eventos civis
// prisao.* públicos sanitizados (sem motivo interno).
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { createHash } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  auditLogs, characters, legalCases, prisonRecords, worldPlaces,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";
import { registrarEventoCivil } from "../lib/civil-organs.js";
import { mundoAgoraNaTx } from "../lib/relogio-mundo.js";
import {
  custodiaAtivaNaTx, materializarPrisoesNaTx,
  proximaTransicaoPrisao, registrarCustodiaNaTx,
  sincronizarCustodiaNaTx, unidadePrisaoNaTx, STATUS_CUSTODIA_ATIVOS,
} from "../lib/prisional.js";

const db = getDb();
export const prisionalRouter = Router({ mergeParams: true });
prisionalRouter.use(requireAuth);

const cid = (req: Request) => req.params.campaignId as string;
const erro = (res: Response, status: number, mensagem: string) => res.status(status).json({ erro: mensagem });

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

type PrisaoRow = typeof prisonRecords.$inferSelect;

const requestIdCampo = z.string().trim().min(8).max(100).optional();

const custodiaSchema = z.object({
  character_id: z.string().trim().min(1).max(200),
  unidade_place_id: z.string().trim().min(1).max(200),
  legal_case_id: z.string().trim().min(1).max(200).optional(),
  status: z.enum(["preventiva", "condenado"]).optional(), // progredido só via verbo
  inicio_mundo_ms: z.number().int().positive().optional(),
  fim_previsto_mundo_ms: z.number().int().positive().optional(),
  faltam_dias: z.number().int().min(1).max(36500).optional(),
  data: z.record(z.string(), z.unknown()).optional(),
  requestId: requestIdCampo,
}).strict();

const verboSchema = z.object({
  motivo: z.string().max(500).optional(),
  faltam_dias: z.number().int().min(0).max(36500).optional(), // só 'progredir' usa
  fim_previsto_mundo_ms: z.number().int().positive().optional(), // só 'progredir' usa
  requestId: requestIdCampo,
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

function eventoPrisao(tx: Tx, campaignId: string, acao: string, p: PrisaoRow) {
  registrarEventoCivil(tx, {
    campaignId,
    acao: acao as never,
    entidade: "prison_record" as never,
    entidadeId: p.id,
    antes: null,
    depois: {
      status: p.status, characterId: p.characterId,
      unidadePlaceId: p.unidadePlaceId, faltamDias: p.faltamDias,
    },
  });
}

function custodiaPublicaJson(p: PrisaoRow) {
  return {
    id: p.id, characterId: p.characterId, legalCaseId: p.legalCaseId,
    unidadePlaceId: p.unidadePlaceId, status: p.status,
    inicioMundoMs: p.inicioMundoMs, fimPrevistoMundoMs: p.fimPrevistoMundoMs,
    faltamDias: p.faltamDias, createdAt: p.createdAt, updatedAt: p.updatedAt,
  };
}

function prisaoNaTx(tx: Tx, campaignId: string, prisaoId: string): PrisaoRow {
  const p = tx.select().from(prisonRecords)
    .where(and(eq(prisonRecords.id, prisaoId), eq(prisonRecords.campaignId, campaignId))).get();
  if (!p) fail(404, "custodia_inexistente");
  return p;
}

function personagemNaTx(tx: Tx, campaignId: string, characterId: string) {
  const ch = tx.select({ id: characters.id, data: characters.data })
    .from(characters).where(and(eq(characters.id, characterId), eq(characters.campaignId, campaignId))).get();
  if (!ch) fail(404, "personagem_inexistente");
  return ch;
}

function sincronizar(tx: Tx, campaignId: string, mundoMs: number) {
  materializarPrisoesNaTx(tx, campaignId, mundoMs, ({ acao, prisao }) =>
    eventoPrisao(tx, campaignId, acao, prisao));
}

// ------------------------------------------------------------ CUSTÓDIAS
// Leitura ampla (fatos do mundo); jogador vê registros da campanha —
// dado sensível (motivo) fica em data (mestre-only via GET detalhe).
prisionalRouter.get("/custodias", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const rows = db.select().from(prisonRecords)
    .where(eq(prisonRecords.campaignId, campaignId)).all()
    .sort((a, b) => b.inicioMundoMs - a.inicioMundoMs);
  res.json({ custodias: rows.map(custodiaPublicaJson) });
});

prisionalRouter.get("/custodias/:prisaoId", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  try {
    const out = db.transaction((tx) => {
      const p = prisaoNaTx(tx, campaignId, req.params.prisaoId);
      sincronizar(tx, campaignId, mundoAgoraNaTx(tx, campaignId));
      const fresco = tx.select().from(prisonRecords).where(eq(prisonRecords.id, p.id)).get() ?? p;
      const publico = custodiaPublicaJson(fresco);
      if (req.membership?.role === "mestre") {
        return { custodia: { ...publico, data: fresco.data } };
      }
      return { custodia: publico };
    });
    res.json(out);
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404) return erro(res, 404, (e as Error).message);
    throw e;
  }
});

// Entrada em custódia — mestre-only (V1: flag manual; integração
// C-J1 usa registrarCustodiaNaTx direto na tx da sentença).
prisionalRouter.post("/custodias", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  const b = custodiaSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  const hash = d.requestId ? hashPartes(req.membership!.id, { ...d }) : null;
  try {
    const out = db.transaction((tx) => {
      personagemNaTx(tx, campaignId, d.character_id);
      if (d.requestId) {
        const ex = tx.select().from(prisonRecords)
          .where(and(eq(prisonRecords.campaignId, campaignId), eq(prisonRecords.requestId, d.requestId!))).get();
        if (ex) {
          if (ex.payloadHash === hash) return { replay: true, custodia: ex };
          fail(409, "request_divergente");
        }
      }
      const unidade = unidadePrisaoNaTx(tx, campaignId, d.unidade_place_id);
      if (!unidade) fail(422, "unidade_prisional_invalida");
      if (d.legal_case_id) {
        const lc = tx.select({ id: legalCases.id }).from(legalCases)
          .where(and(eq(legalCases.id, d.legal_case_id), eq(legalCases.campaignId, campaignId))).get();
        if (!lc) fail(422, "processo_inexistente");
      }
      if (custodiaAtivaNaTx(tx, campaignId, d.character_id)) {
        fail(409, "personagem_ja_detido");
      }
      const mundoMs = mundoAgoraNaTx(tx, campaignId);
      const fimPrev = d.fim_previsto_mundo_ms ?? null;
      const faltam = d.faltam_dias ?? (fimPrev != null
        ? Math.max(1, Math.ceil((fimPrev - mundoMs) / (24 * 3600000))) : null);
      const id = crypto.randomUUID();
      const agora = new Date();
      tx.insert(prisonRecords).values({
        id, campaignId,
        characterId: d.character_id, legalCaseId: d.legal_case_id ?? null,
        unidadePlaceId: d.unidade_place_id,
        status: d.status ?? "preventiva",
        inicioMundoMs: d.inicio_mundo_ms ?? mundoMs,
        fimPrevistoMundoMs: fimPrev,
        faltamDias: faltam,
        requestId: d.requestId ?? null,
        payloadHash: hash,
        data: d.data ?? {}, createdAt: agora, updatedAt: agora,
      }).run();
      sincronizarCustodiaNaTx(tx, campaignId, d.character_id);
      auditNaTx(tx, req.usuario!.id, campaignId, "prisao.registrada", {
        prisao_id: id, character_id: d.character_id,
      });
      const criada = tx.select().from(prisonRecords).where(eq(prisonRecords.id, id)).get()!;
      eventoPrisao(tx, campaignId, "prisao.registro", criada);
      return { replay: false, custodia: criada };
    });
    res.status(out.replay ? 200 : 201).json({ custodia: custodiaPublicaJson(out.custodia) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404 || s === 409 || s === 422) return erro(res, s, (e as Error).message);
    throw e;
  }
});

// Verbo de custódia — mestre-only. progredir (regime/contagem),
// soltar (liberdade manual), fugir (só mestre — sem mecânica).
const VERBOS: Record<string, string> = {
  progredir: "progredido", soltar: "solto", fugir: "fuga",
};

prisionalRouter.post("/custodias/:prisaoId/:verbo", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  const verbo = req.params.verbo;
  const alvo = VERBOS[verbo];
  if (!alvo) return erro(res, 404, "verbo_desconhecido");
  const b = verboSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  const hash = d.requestId ? hashPartes(req.membership!.id, { ...d }) : null;
  try {
    const out = db.transaction((tx) => {
      if (d.requestId) {
        const ex = tx.select().from(prisonRecords)
          .where(and(eq(prisonRecords.campaignId, campaignId), eq(prisonRecords.requestId, d.requestId!))).get();
        if (ex && ex.id !== req.params.prisaoId) {
          // requestId de outra custódia → só replay se hash bate na mesma linha
        }
      }
      const p = prisaoNaTx(tx, campaignId, req.params.prisaoId);
      const nova = proximaTransicaoPrisao(p.status, verbo);
      if (!nova || nova !== alvo) fail(409, "transicao_invalida");
      if (d.requestId && p.payloadHash === hash && p.data &&
        (p.data as Record<string, unknown>).ultimo_request_id === d.requestId) {
        return { replay: true, custodia: p };
      }
      const mundoMs = mundoAgoraNaTx(tx, campaignId);
      const dados = { ...((p.data ?? {}) as Record<string, unknown>) };
      if (d.requestId) dados.ultimo_request_id = d.requestId;
      if (verbo === "progredir") {
        if (d.faltam_dias != null) {
          // ajusta faltam_dias: recalcula contagem a partir de agora
          dados.contagem_inicio_mundo_ms = mundoMs;
          dados.dias_contados = 0;
        }
        if (d.fim_previsto_mundo_ms != null) {
          // novo fim → faltam_dias derivado se não explícito
          if (d.faltam_dias == null) {
            dados.faltam_dias_calc = Math.max(1, Math.ceil((d.fim_previsto_mundo_ms - mundoMs) / (24 * 3600000)));
          }
        }
        if (d.motivo) dados.motivo_progresso = d.motivo;
      } else {
        dados[`${verbo}_mundo_ms`] = mundoMs;
        dados[`${verbo}_por`] = "mestre";
        if (d.motivo) dados.motivo = d.motivo;
      }
      const faltamNovo = verbo === "progredir" && d.faltam_dias != null
        ? d.faltam_dias
        : verbo === "soltar" || verbo === "fugir" ? 0
          : p.faltamDias;
      const upd = tx.update(prisonRecords).set({
        status: alvo,
        faltamDias: faltamNovo,
        fimPrevistoMundoMs: verbo === "progredir" && d.fim_previsto_mundo_ms != null
          ? d.fim_previsto_mundo_ms : p.fimPrevistoMundoMs,
        data: dados, updatedAt: new Date(),
      }).where(and(eq(prisonRecords.id, p.id), inArray(prisonRecords.status, [...STATUS_CUSTODIA_ATIVOS]))).returning().all();
      if (!upd.length) fail(409, "transicao_invalida");
      const nova2 = upd[0];
      sincronizarCustodiaNaTx(tx, campaignId, nova2.characterId);
      auditNaTx(tx, req.usuario!.id, campaignId, `prisao.${verbo}`, {
        prisao_id: nova2.id, character_id: nova2.characterId,
      });
      const acao = verbo === "fugir" ? "prisao.fuga"
        : verbo === "soltar" ? "prisao.liberacao" : "prisao.progressao";
      eventoPrisao(tx, campaignId, acao, nova2);
      return { replay: false, custodia: nova2 };
    });
    res.json({ custodia: custodiaPublicaJson(out.custodia) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404 || s === 409 || s === 422) return erro(res, s, (e as Error).message);
    throw e;
  }
});
