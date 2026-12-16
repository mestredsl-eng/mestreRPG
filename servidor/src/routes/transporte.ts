// C-T2 (#411, contrato contratos-iii 7361619933): transporte público
// e carga — fecha a linha transporte. Rotas fixas (transit_routes,
// CRUD mestre + leitura pública); embarque de ônibus reusa
// POST /bookings resourceType='transit_route' (lotação, tarifa e
// destino default resolvidos em bookings.ts). freight_jobs =
// análogo a ride_requests sem passageiro: aceite com titularidade+
// habilitação+veículo autorizado (régua F9g-2), entrega materializada
// no relógio por distância×mundo_km_diametro, pagamento
// contratante→motorista integral. Eventos transporte.* públicos
// sanitizados (sem valores). Idempotência requestId+payloadHash.
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { createHash } from "node:crypto";
import { and, asc, count, desc, eq, inArray, or, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  auditLogs, characters, companies, employments, freightJobs,
  memberships, transitRoutes, vehicles, worldPlaces,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";
import { registrarEventoCivil } from "../lib/civil-organs.js";
import { mundoAgoraNaTx } from "../lib/relogio-mundo.js";
import { contaCorrentePersonagemNaTx } from "../lib/folha.js";
import { campanhaDataNaTx, passageiroDoUsuarioNaTx } from "../lib/corridas.js";
import {
  CARGA_TIPOS, STATUS_FRETE_ATIVOS, TIPOS_ROTA,
  duracaoFreteMsNaTx, horariosRotaNaTx, lugaresValidosNaTx,
  motoristaFrotaDisponivelNaTx, pagarFreteNaTx, proximaTransicaoFrete,
  rotaNaTx, veiculosElegiveisMotoristaNaTx,
  type FreteRow, type RotaRow,
} from "../lib/transporte.js";

const db = getDb();
export const transporteRouter = Router({ mergeParams: true });
transporteRouter.use(requireAuth);

const cid = (req: Request) => req.params.campaignId as string;
const erro = (res: Response, status: number, mensagem: string) => res.status(status).json({ erro: mensagem });
const isMestre = (req: Request) => req.membership?.role === "mestre";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const requestIdCampo = z.string().trim().min(8).max(100).optional();

const rotaSchema = z.object({
  origem_place_id: z.string().trim().min(1).max(200),
  destino_place_id: z.string().trim().min(1).max(200),
  tipo: z.enum(TIPOS_ROTA),
  horarios_mundo_ms: z.array(z.number().int().positive()).min(1).max(500),
  tarifa_cents: z.number().int().min(0).max(1_000_000_000).default(0),
  capacidade: z.number().int().min(1).max(10000).default(1),
  dados: z.record(z.string(), z.unknown()).optional(),
  requestId: requestIdCampo,
}).strict();

const freteSchema = z.object({
  origem_place_id: z.string().trim().min(1).max(200),
  destino_place_id: z.string().trim().min(1).max(200),
  carga_tipo: z.enum(CARGA_TIPOS),
  peso_kg: z.number().min(0).max(1_000_000).optional(),
  recompensa_cents: z.number().int().min(0).max(1_000_000_000).default(0),
  // mestre pode designar contratante; jogador sempre = próprio char
  contratante_character_id: z.string().trim().min(1).max(200).optional(),
  requestId: requestIdCampo,
}).strict();

const aceitarSchema = z.object({
  motorista_character_id: z.string().trim().min(1).max(200).optional(),
  veiculo_id: z.string().trim().min(1).max(200).optional(),
  requestId: requestIdCampo,
}).strict();

const verboSchema = z.object({
  motivo: z.string().max(500).optional(),
  requestId: requestIdCampo,
}).strict();

function auditNaTx(tx: Tx, actorId: string | undefined, campaignId: string, action: string, detail: unknown) {
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: actorId ?? null, campaignId,
    guildId: null, action, detail: detail ?? null, createdAt: new Date(),
  }).run();
}

function hashTransporte(membershipId: string, partes: Record<string, unknown>): string {
  return createHash("sha256").update(JSON.stringify({ ator: membershipId, ...partes })).digest("hex");
}

function fail(status: number, msg: string): never {
  throw Object.assign(new Error(msg), { status });
}

/** Evento civil PÚBLICO sanitizado — fatos do mundo sem valores. */
function eventoTransporte(tx: Tx, campaignId: string, acao: string, entidade: string, entidadeId: string, depois: Record<string, unknown>) {
  registrarEventoCivil(tx, {
    campaignId, acao: acao as never, entidade: entidade as never,
    entidadeId, antes: null, depois: depois as never,
  });
}

function rotaJson(r: RotaRow) {
  return {
    id: r.id, origemPlaceId: r.origemPlaceId, destinoPlaceId: r.destinoPlaceId,
    tipo: r.tipo, horariosMundoMs: horariosRotaNaTx(r), tarifaCents: r.tarifaCents,
    capacidade: r.capacidade, dados: r.dados ?? {},
    createdAt: r.createdAt, updatedAt: r.updatedAt,
  };
}

function freteJson(f: FreteRow) {
  return {
    id: f.id, origemPlaceId: f.origemPlaceId, destinoPlaceId: f.destinoPlaceId,
    cargaTipo: f.cargaTipo, pesoKg: f.pesoKg, recompensaCents: f.recompensaCents,
    status: f.status, vehicleId: f.vehicleId, driverCharacterId: f.driverCharacterId,
    contratanteCharacterId: f.contratanteCharacterId,
    distanciaKm: f.distanciaKm, inicioMundoMs: f.inicioMundoMs,
    fimPrevistoMundoMs: f.fimPrevistoMundoMs, endedMundoMs: f.endedMundoMs,
    motivo: f.motivo, createdAt: f.createdAt, updatedAt: f.updatedAt,
  };
}

function freteNaTx(tx: Tx, campaignId: string, freteId: string): FreteRow {
  const f = tx.select().from(freightJobs)
    .where(and(eq(freightJobs.id, freteId), eq(freightJobs.campaignId, campaignId))).get();
  if (!f) fail(404, "frete_inexistente");
  return f;
}

/** Personagem do usuário é o contratante/motorista do frete? */
function ehEnvolvidoNaTx(tx: Tx, campaignId: string, frete: FreteRow, userId: string): boolean {
  const ids = [frete.contratanteCharacterId, frete.driverCharacterId].filter((x): x is string => !!x);
  if (!ids.length) return false;
  const rows = tx.select({ membershipId: characters.membershipId }).from(characters)
    .innerJoin(memberships, eq(characters.membershipId, memberships.id))
    .where(and(
      eq(characters.campaignId, campaignId), inArray(characters.id, ids),
      eq(memberships.userId, userId), eq(memberships.status, "ativo"),
    )).all();
  return rows.length > 0;
}

// ------------------------------------------------------------ ROTAS
// Leitura pública: rotas fixas são fatos do mundo.
transporteRouter.get("/rotas", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const tipo = typeof req.query.tipo === "string" ? req.query.tipo : null;
  const filtros = [eq(transitRoutes.campaignId, campaignId)];
  if (tipo) filtros.push(eq(transitRoutes.tipo, tipo));
  const rows = db.select().from(transitRoutes).where(and(...filtros))
    .orderBy(asc(transitRoutes.origemPlaceId), asc(transitRoutes.id)).all();
  res.json({ rotas: rows.map(rotaJson) });
});

transporteRouter.get("/rotas/:rotaId", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  try {
    const out = db.transaction((tx) => {
      const r = rotaNaTx(tx, campaignId, req.params.rotaId);
      if (!r) fail(404, "rota_inexistente");
      return r;
    });
    res.json({ rota: rotaJson(out) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404) return erro(res, 404, (e as Error).message);
    throw e;
  }
});

// Criação de rota: mestre-only (V1 — operador público cadastra).
transporteRouter.post("/rotas", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  const b = rotaSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  if (d.origem_place_id === d.destino_place_id) return erro(res, 422, "origem_igual_destino");
  const horarios = [...new Set(d.horarios_mundo_ms)].sort((a, b) => a - b);
  const hash = d.requestId ? hashTransporte(req.membership!.id, { ...d, horarios_mundo_ms: horarios }) : null;
  try {
    const out = db.transaction((tx) => {
      if (d.requestId) {
        const ex = tx.select().from(transitRoutes)
          .where(and(eq(transitRoutes.campaignId, campaignId), eq(transitRoutes.requestId, d.requestId!))).get();
        if (ex) {
          if (ex.payloadHash === hash) return { replay: true, rota: ex };
          fail(409, "request_divergente");
        }
      }
      const val = lugaresValidosNaTx(tx, campaignId, [d.origem_place_id, d.destino_place_id]);
      if (!val.ok) fail(422, `place_invalido:${val.invalidos[0]}`);
      const id = crypto.randomUUID();
      const agora = new Date();
      tx.insert(transitRoutes).values({
        id, campaignId,
        origemPlaceId: d.origem_place_id, destinoPlaceId: d.destino_place_id,
        tipo: d.tipo, horariosMundoMs: horarios, tarifaCents: d.tarifa_cents,
        capacidade: d.capacidade, dados: d.dados ?? {},
        requestId: d.requestId ?? null, payloadHash: hash,
        createdAt: agora, updatedAt: agora,
      }).run();
      const [rota] = tx.select().from(transitRoutes).where(eq(transitRoutes.id, id)).all();
      eventoTransporte(tx, campaignId, "transporte.rota", "transit_route", id, {
        tipo: d.tipo, origemPlaceId: d.origem_place_id, destinoPlaceId: d.destino_place_id,
        tarifaCents: d.tarifa_cents, capacidade: d.capacidade,
      });
      auditNaTx(tx, req.usuario!.id, campaignId, "transporte.rota_criada", {
        rotaId: id, tipo: d.tipo, tarifaCents: d.tarifa_cents,
      });
      return { replay: false, rota };
    });
    res.status(out.replay ? 200 : 201).json({
      rota: rotaJson(out.rota), ...(out.replay ? { replay: true } : {}),
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 404) return erro(res, 404, msg);
    if (s === 409) return erro(res, 409, msg);
    if (s === 422) return erro(res, 422, msg);
    throw e;
  }
});

// ------------------------------------------------------------ FRETES
transporteRouter.get("/fretes", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const status = typeof req.query.status === "string" ? req.query.status : null;
  const mestre = isMestre(req);
  const filtros = [eq(freightJobs.campaignId, campaignId)];
  if (status) filtros.push(eq(freightJobs.status, status));
  if (!mestre) {
    const freteContratadoPeloUsuario = sql`EXISTS (
      SELECT 1
      FROM characters AS personagem_contratante
      INNER JOIN memberships AS membro_contratante
        ON membro_contratante.id = personagem_contratante.membership_id
      WHERE personagem_contratante.id = freight_jobs.contratante_character_id
        AND personagem_contratante.campaign_id = ${campaignId}
        AND membro_contratante.campaign_id = ${campaignId}
        AND membro_contratante.user_id = ${req.usuario!.id}
        AND membro_contratante.status = 'ativo'
    )`;
    const freteDirigidoPeloUsuario = sql`EXISTS (
      SELECT 1
      FROM characters AS personagem_motorista
      INNER JOIN memberships AS membro_motorista
        ON membro_motorista.id = personagem_motorista.membership_id
      WHERE personagem_motorista.id = freight_jobs.driver_character_id
        AND personagem_motorista.campaign_id = ${campaignId}
        AND membro_motorista.campaign_id = ${campaignId}
        AND membro_motorista.user_id = ${req.usuario!.id}
        AND membro_motorista.status = 'ativo'
    )`;
    filtros.push(or(
      eq(freightJobs.status, "aberta"),
      freteContratadoPeloUsuario,
      freteDirigidoPeloUsuario,
    )!);
  }
  // A autorização por vínculo é resolvida no mesmo SELECT. Antes, cada
  // frete fechado disparava uma consulta independente em ehEnvolvidoNaTx,
  // gerando N+1 à medida que o histórico de cargas crescia.
  // Paginação é opt-in para preservar o contrato dos clientes legados.
  const pediuPaginacao = req.query.limite !== undefined || req.query.offset !== undefined;
  let limite: number | null = null;
  let offset = 0;
  if (pediuPaginacao) {
    const limiteRaw = req.query.limite ?? "50";
    const offsetRaw = req.query.offset ?? "0";
    if (typeof limiteRaw !== "string" || !/^\\d+$/.test(limiteRaw)
      || typeof offsetRaw !== "string" || !/^\\d+$/.test(offsetRaw)) {
      return erro(res, 400, "paginacao_invalida");
    }
    limite = Number(limiteRaw);
    offset = Number(offsetRaw);
    if (!Number.isSafeInteger(limite) || limite < 1 || limite > 50
      || !Number.isSafeInteger(offset) || offset < 0 || offset > 100000) {
      return erro(res, 400, "paginacao_invalida", { limiteMaximo: 50 });
    }
  }
  let consulta = db.select().from(freightJobs)
    .where(and(...filtros))
    .orderBy(desc(freightJobs.createdAt), desc(freightJobs.id));
  const rows = pediuPaginacao
    ? consulta.limit(limite! + 1).offset(offset).all()
    : consulta.all();
  const fretes = pediuPaginacao ? rows.slice(0, limite!) : rows;
  if (!pediuPaginacao) {
    res.json({ fretes: fretes.map(freteJson) });
    return;
  }
  const [contagem] = db.select({ total: count() }).from(freightJobs).where(and(...filtros)).all();
  res.json({
    fretes: fretes.map(freteJson),
    paginacao: {
      limite,
      offset,
      total: Number(contagem?.total ?? 0),
      temMais: rows.length > limite!,
    },
  });
});

transporteRouter.get("/fretes/:freteId", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  try {
    const out = db.transaction((tx) => {
      const f = freteNaTx(tx, campaignId, req.params.freteId);
      if (!isMestre(req) && f.status !== "aberta" && !ehEnvolvidoNaTx(tx, campaignId, f, req.usuario!.id)) {
        fail(404, "frete_inexistente");
      }
      return f;
    });
    res.json({ frete: freteJson(out) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404) return erro(res, 404, (e as Error).message);
    throw e;
  }
});

// Criação de carga: jogador → contratante = próprio personagem;
// mestre → contratante_character_id explícito ou NULL (carga pública,
// sem pagamento na entrega).
transporteRouter.post("/fretes", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = freteSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  if (d.origem_place_id === d.destino_place_id) return erro(res, 422, "origem_igual_destino");
  const mestre = isMestre(req);
  const hash = d.requestId ? hashTransporte(req.membership!.id, { ...d }) : null;
  try {
    const out = db.transaction((tx) => {
      if (d.requestId) {
        const ex = tx.select().from(freightJobs)
          .where(and(eq(freightJobs.campaignId, campaignId), eq(freightJobs.requestId, d.requestId!))).get();
        if (ex) {
          if (ex.payloadHash === hash) return { replay: true, frete: ex };
          fail(409, "request_divergente");
        }
      }
      const val = lugaresValidosNaTx(tx, campaignId, [d.origem_place_id, d.destino_place_id]);
      if (!val.ok) fail(422, `place_invalido:${val.invalidos[0]}`);
      const est = duracaoFreteMsNaTx(tx, campaignId, d.origem_place_id, d.destino_place_id);
      if (!est) fail(422, "distancia_indisponivel");
      let contratanteId: string | null = null;
      if (mestre) {
        if (d.contratante_character_id) {
          const ch = tx.select({ id: characters.id, isNpc: characters.isNpc }).from(characters)
            .where(and(eq(characters.id, d.contratante_character_id), eq(characters.campaignId, campaignId))).get();
          if (!ch || ch.isNpc) fail(422, "contratante_invalido");
          contratanteId = ch.id;
        }
      } else {
        const meu = passageiroDoUsuarioNaTx(tx, campaignId, req.usuario!.id);
        if (!meu) fail(422, "personagem_ambiguo");
        if (d.contratante_character_id && d.contratante_character_id !== meu.id) {
          fail(403, "contratante_nao_eh_seu");
        }
        contratanteId = meu.id;
      }
      const id = crypto.randomUUID();
      const agora = new Date();
      tx.insert(freightJobs).values({
        id, campaignId,
        origemPlaceId: d.origem_place_id, destinoPlaceId: d.destino_place_id,
        cargaTipo: d.carga_tipo, pesoKg: d.peso_kg ?? 0,
        recompensaCents: d.recompensa_cents, status: "aberta",
        vehicleId: null, driverCharacterId: null,
        contratanteCharacterId: contratanteId,
        distanciaKm: est.km, inicioMundoMs: null, fimPrevistoMundoMs: null,
        endedMundoMs: null, motivo: null,
        requestId: d.requestId ?? null, payloadHash: hash,
        data: { duracao_prevista_ms: est.duracaoMs },
        createdAt: agora, updatedAt: agora,
      }).run();
      const [frete] = tx.select().from(freightJobs).where(eq(freightJobs.id, id)).all();
      eventoTransporte(tx, campaignId, "transporte.frete", "freight_job", id, {
        status: "aberta", cargaTipo: d.carga_tipo,
        origemPlaceId: d.origem_place_id, destinoPlaceId: d.destino_place_id,
      });
      auditNaTx(tx, req.usuario!.id, campaignId, "transporte.frete_criado", {
        freteId: id, cargaTipo: d.carga_tipo, recompensaCents: d.recompensa_cents,
        contratanteCharacterId: contratanteId,
      });
      return { replay: false, frete };
    });
    res.status(out.replay ? 200 : 201).json({
      frete: freteJson(out.frete), ...(out.replay ? { replay: true } : {}),
    });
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

// Aceite: jogador (próprio personagem + veículo autorizado +
// habilitação se exigida — régua F9g-2) ou mestre (NPC de frota
// app_transporte explícito/pool; veículo opcional).
transporteRouter.post("/fretes/:freteId/aceitar", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = aceitarSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  const mestre = isMestre(req);
  const hash = d.requestId ? hashTransporte(req.membership!.id, { ...d }) : null;
  try {
    const out = db.transaction((tx) => {
      const frete = freteNaTx(tx, campaignId, req.params.freteId);
      // Idempotência do aceite em data.aceite ANTES dos checks de
      // estado (mesmo padrão F9g-2 — replay devolve mesmo após a
      // transição; divergente → 409).
      if (d.requestId) {
        const ace = ((frete.data ?? {}) as Record<string, unknown>).aceite as
          { request_id?: string; payload_hash?: string } | undefined;
        if (ace?.request_id === d.requestId) {
          if (ace.payload_hash === hash) return { replay: true, frete };
          fail(409, "request_divergente");
        }
      }
      if (frete.status !== "aberta") fail(409, "frete_nao_esta_aberta");
      if (frete.driverCharacterId != null) fail(409, "frete_ja_designado");
      const mundoMs = mundoAgoraNaTx(tx, campaignId);
      let motoristaId: string;
      let motoristaTipo: "npc" | "jogador";
      let veiculoId: string | null = d.veiculo_id ?? null;
      if (mestre) {
        let id = d.motorista_character_id ?? null;
        const frotaIds = tx.select().from(companies).where(and(
          eq(companies.campaignId, campaignId), eq(companies.status, "ativo"),
        )).all()
          .filter((c) => ((c.data ?? {}) as Record<string, unknown>).app_transporte === true)
          .map((c) => c.id);
        if (id) {
          const ch = tx.select().from(characters)
            .where(and(eq(characters.id, id), eq(characters.campaignId, campaignId))).get();
          if (!ch || !ch.isNpc) fail(422, "motorista_invalido");
          const empregado = frotaIds.length === 0 ? null : tx.select({ id: employments.id }).from(employments)
            .where(and(
              eq(employments.campaignId, campaignId), eq(employments.characterId, ch.id),
              eq(employments.status, "ativo"),
              inArray(employments.companyId, frotaIds),
            )).limit(1).get();
          if (!empregado) fail(422, "motorista_fora_da_frota");
        } else {
          id = motoristaFrotaDisponivelNaTx(tx, campaignId, frete.id)?.id ?? null;
        }
        if (!id) fail(409, "sem_motorista_disponivel");
        motoristaId = id;
        motoristaTipo = "npc";
      } else {
        const motorista = passageiroDoUsuarioNaTx(tx, campaignId, req.usuario!.id, d.motorista_character_id);
        if (!motorista) fail(422, "motorista_invalido");
        // self-frete proibido (mesma régua self_corrida F9g-2).
        if (frete.contratanteCharacterId === motorista.id) fail(409, "self_frete");
        // zero frete ativo como motorista.
        const ocupada = tx.select({ id: freightJobs.id }).from(freightJobs)
          .where(and(
            eq(freightJobs.campaignId, campaignId),
            eq(freightJobs.driverCharacterId, motorista.id),
            inArray(freightJobs.status, [...STATUS_FRETE_ATIVOS]),
            sql`${freightJobs.id} != ${frete.id}`,
          )).limit(1).get();
        if (ocupada) fail(409, "motorista_ocupado");
        // veículo autorizado obrigatório para jogador (régua E3 F9g-2).
        const elegiveis = veiculosElegiveisMotoristaNaTx(tx, campaignId, motorista.id, mundoMs);
        if (veiculoId) {
          if (!elegiveis.has(veiculoId)) fail(422, "veiculo_nao_autorizado");
        } else if (elegiveis.size === 1) {
          veiculoId = [...elegiveis][0];
        } else if (elegiveis.size > 1) {
          fail(422, "veiculo_ambiguo");
        } else {
          fail(422, "veiculo_ausente");
        }
        // habilitação quando a campanha exige CNH (mesma régua F9g-2).
        const settings = campanhaDataNaTx(tx, campaignId);
        const regras = (settings.regras ?? {}) as Record<string, unknown>;
        if (regras.conducao_exigida === true) {
          const hab = ((motorista.data ?? {}) as Record<string, unknown>).habilitacao_conducao as
            Record<string, unknown> | undefined;
          if (hab?.habilitado !== true) fail(409, "habilitacao_exigida");
        }
        motoristaId = motorista.id;
        motoristaTipo = "jogador";
      }
      // Verificação de saldo do contratante ≥ recompensa (verificação,
      // não hold — pagamento efetivo na entrega; contrato análogo §6).
      if (frete.contratanteCharacterId && frete.recompensaCents > 0) {
        const pagadora = contaCorrentePersonagemNaTx(tx, campaignId, frete.contratanteCharacterId);
        if (typeof pagadora === "string") fail(422, pagadora);
        if (pagadora.balanceCents < frete.recompensaCents) fail(422, "saldo_insuficiente");
      }
      const data = {
        ...((frete.data ?? {}) as Record<string, unknown>),
        motorista_tipo: motoristaTipo,
        aceito_por: mestre ? "mestre" : "jogador",
        aceite_mundo_ms: mundoMs,
        ...(veiculoId ? { veiculo_id: veiculoId } : {}),
        ...(d.requestId ? { aceite: { request_id: d.requestId, payload_hash: hash } } : {}),
      };
      tx.update(freightJobs).set({
        status: "aceita", driverCharacterId: motoristaId, vehicleId: veiculoId,
        data, updatedAt: new Date(),
      }).where(and(eq(freightJobs.id, frete.id), eq(freightJobs.status, "aberta"))).run();
      const atual = freteNaTx(tx, campaignId, frete.id);
      eventoTransporte(tx, campaignId, "transporte.frete", "freight_job", frete.id, {
        status: "aceita", cargaTipo: frete.cargaTipo,
        origemPlaceId: frete.origemPlaceId, destinoPlaceId: frete.destinoPlaceId,
      });
      auditNaTx(tx, req.usuario!.id, campaignId, "transporte.frete_aceito", {
        freteId: frete.id, motoristaCharacterId: motoristaId, motoristaTipo, veiculoId,
      });
      return { replay: false, frete: atual };
    });
    res.json({ frete: freteJson(out.frete), ...(out.replay ? { replay: true } : {}) });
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

/** Autorização do verbo por papel: motorista designado (personagem do
 *  usuário), contratante titular (cancelar) ou mestre. */
function ladoFreteNaTx(
  tx: Tx, campaignId: string, frete: FreteRow, userId: string, papel: string,
): "motorista" | "contratante" | "mestre" | null {
  if (papel === "mestre") return "mestre";
  const chs = tx.select({ id: characters.id }).from(characters)
    .innerJoin(memberships, eq(characters.membershipId, memberships.id))
    .where(and(
      eq(characters.campaignId, campaignId), eq(memberships.userId, userId),
      eq(memberships.status, "ativo"),
    )).all().map((c) => c.id);
  if (frete.driverCharacterId && chs.includes(frete.driverCharacterId)) return "motorista";
  if (frete.contratanteCharacterId && chs.includes(frete.contratanteCharacterId)) return "contratante";
  return null;
}

// Iniciar: aceita→em_transito com início/fim_previsto estimado
// (distância×mundo_km_diametro — mesma régua F9g). Motorista ou mestre.
transporteRouter.post("/fretes/:freteId/iniciar", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = verboSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  try {
    const out = db.transaction((tx) => {
      const frete = freteNaTx(tx, campaignId, req.params.freteId);
      const lado = ladoFreteNaTx(tx, campaignId, frete, req.usuario!.id, req.membership?.role ?? "");
      if (!lado || (lado !== "motorista" && lado !== "mestre")) fail(403, "sem_titularidade");
      if (frete.status !== "aceita") fail(409, "transicao_invalida");
      if (!frete.driverCharacterId) fail(409, "sem_motorista");
      const mundoMs = mundoAgoraNaTx(tx, campaignId);
      const est = duracaoFreteMsNaTx(tx, campaignId, frete.origemPlaceId, frete.destinoPlaceId);
      const durMs = est?.duracaoMs ?? ((frete.data as Record<string, unknown> | null)?.duracao_prevista_ms as number | undefined) ?? null;
      tx.update(freightJobs).set({
        status: "em_transito", inicioMundoMs: mundoMs,
        fimPrevistoMundoMs: durMs != null ? mundoMs + durMs : null,
        distanciaKm: est?.km ?? frete.distanciaKm,
        updatedAt: new Date(),
      }).where(and(eq(freightJobs.id, frete.id), eq(freightJobs.status, "aceita"))).run();
      const atual = freteNaTx(tx, campaignId, frete.id);
      eventoTransporte(tx, campaignId, "transporte.frete", "freight_job", frete.id, {
        status: "em_transito", cargaTipo: frete.cargaTipo,
        origemPlaceId: frete.origemPlaceId, destinoPlaceId: frete.destinoPlaceId,
      });
      auditNaTx(tx, req.usuario!.id, campaignId, "transporte.frete_iniciado", { freteId: frete.id });
      return { frete: atual };
    });
    res.json({ frete: freteJson(out.frete) });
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

// Entregar: em_transito→entregue + pagamento contratante→motorista
// (integral, fail-hard na rota — 422 propaga; hook do relógio é
// fail-soft com cobranca_pendente).
transporteRouter.post("/fretes/:freteId/entregar", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = verboSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  try {
    const out = db.transaction((tx) => {
      const frete = freteNaTx(tx, campaignId, req.params.freteId);
      const lado = ladoFreteNaTx(tx, campaignId, frete, req.usuario!.id, req.membership?.role ?? "");
      if (!lado || (lado !== "motorista" && lado !== "mestre")) fail(403, "sem_titularidade");
      if (frete.status !== "em_transito") fail(409, "transicao_invalida");
      const mundoMs = mundoAgoraNaTx(tx, campaignId);
      pagarFreteNaTx(tx, campaignId, frete, req.usuario!.id, `frete:${frete.id}:manual`);
      tx.update(freightJobs).set({
        status: "entregue", endedMundoMs: mundoMs, updatedAt: new Date(),
      }).where(and(eq(freightJobs.id, frete.id), eq(freightJobs.status, "em_transito"))).run();
      const atual = freteNaTx(tx, campaignId, frete.id);
      eventoTransporte(tx, campaignId, "transporte.entregue", "freight_job", frete.id, {
        status: "entregue", cargaTipo: frete.cargaTipo,
        origemPlaceId: frete.origemPlaceId, destinoPlaceId: frete.destinoPlaceId,
      });
      auditNaTx(tx, req.usuario!.id, campaignId, "transporte.frete_entregue", { freteId: frete.id });
      return { frete: atual };
    });
    res.json({ frete: freteJson(out.frete) });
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

// Cancelar: contratante titular | motorista | mestre — até
// em_transito (entregue é terminal).
transporteRouter.post("/fretes/:freteId/cancelar", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = verboSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  const hash = d.requestId ? hashTransporte(req.membership!.id, { ...d }) : null;
  try {
    const out = db.transaction((tx) => {
      const frete = freteNaTx(tx, campaignId, req.params.freteId);
      const lado = ladoFreteNaTx(tx, campaignId, frete, req.usuario!.id, req.membership?.role ?? "");
      if (!lado) fail(403, "sem_titularidade");
      const alvo = proximaTransicaoFrete(frete.status, "cancelar");
      if (!alvo) fail(409, "transicao_invalida");
      const mundoMs = mundoAgoraNaTx(tx, campaignId);
      const data = {
        ...((frete.data ?? {}) as Record<string, unknown>),
        cancelado_por: lado, cancelado_mundo_ms: mundoMs, motivo: d.motivo ?? null,
        ...(d.requestId ? { cancelamento: { request_id: d.requestId, payload_hash: hash } } : {}),
      };
      tx.update(freightJobs).set({
        status: alvo, endedMundoMs: mundoMs, data, motivo: d.motivo ?? frete.motivo,
        updatedAt: new Date(),
      }).where(and(eq(freightJobs.id, frete.id), inArray(freightJobs.status, [...STATUS_FRETE_ATIVOS]))).run();
      const atual = freteNaTx(tx, campaignId, frete.id);
      eventoTransporte(tx, campaignId, "transporte.frete", "freight_job", frete.id, {
        status: "cancelada", cargaTipo: frete.cargaTipo,
        origemPlaceId: frete.origemPlaceId, destinoPlaceId: frete.destinoPlaceId,
      });
      auditNaTx(tx, req.usuario!.id, campaignId, "transporte.frete_cancelado", {
        freteId: frete.id, por: lado, motivo: d.motivo ?? null,
      });
      return { frete: atual };
    });
    res.json({ frete: freteJson(out.frete) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 404) return erro(res, 404, msg);
    if (s === 403) return erro(res, 403, msg);
    if (s === 409) return erro(res, 409, msg);
    throw e;
  }
});
