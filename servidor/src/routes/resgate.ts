import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { createHash, randomUUID } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNotNull } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  auditLogs, characters, companies, employments, fireDispatchCrew, fireDispatches, fireStationCrew, fireStations,
  fireHazards, fireIncidents, fireOperations, firePlaceProfiles, fireRouteProfiles,
  fireStationResourceMovements, fireStationStocks, fireStationVehicles,
  memberships, territories, vehicles, worldPlaces, worldRoutes,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";
import { mundoAgoraNaTx } from "../lib/relogio-mundo.js";
import type { Tx } from "../lib/folha.js";
import { locacaoVigenteNaTx, locatarioAtualNaTx } from "../lib/vehicles.js";
import { executarOperacaoIncendioNaTx } from "../lib/resgate-operacoes.js";

const db = getDb();
export const resgateRouter = Router({ mergeParams: true });
resgateRouter.use(requireAuth);

const cid = (req: Request) => req.params.campaignId as string;
const erro = (res: Response, status: number, codigo: string) => res.status(status).json({ erro: codigo });
function falhar(status: number, codigo: string): never {
  throw Object.assign(new Error(codigo), { status });
}
function responderFalha(res: Response, e: unknown) {
  const status = (e as { status?: number })?.status;
  const codigo = e instanceof Error ? e.message : "erro_interno";
  if (typeof status === "number") return erro(res, status, codigo);
  throw e;
}
function hashPayload(atorId: string, payload: unknown): string {
  return createHash("sha256").update(JSON.stringify({ atorId, payload })).digest("hex");
}

const coberturaSchema = z.array(z.string().trim().min(1).max(200)).max(100)
  .refine((ids) => new Set(ids).size === ids.length, "territorios_duplicados");
const criarBaseSchema = z.object({
  nome: z.string().trim().min(1).max(120),
  placeId: z.string().trim().min(1).max(200),
  companyId: z.string().trim().min(1).max(200).optional(),
  coberturaTerritorios: coberturaSchema.optional().default([]),
  requestId: z.string().trim().min(1).max(120).optional(),
}).strict();
const alterarBaseSchema = z.object({
  status: z.enum(["ativo", "suspenso", "extinto"]).optional(),
  coberturaTerritorios: coberturaSchema.optional(),
}).strict();

const FUNCOES_EQUIPE = [
  "bombeiro", "chefe_guarnicao", "motorista", "socorrista", "resgatista", "operador",
] as const;
const QUALIFICACOES_EQUIPE = [
  "combate_estrutural", "incendio_florestal", "resgate_veicular", "resgate_altura",
  "resgate_aquatico", "espaco_confinado", "materiais_perigosos",
  "operacao_bomba", "primeiros_socorros",
] as const;
const escalaSchema = z.object({
  // Dias ISO: 1=segunda ... 7=domingo. Turnos que cruzam meia-noite
  // devem ser representados por dois intervalos em dias consecutivos.
  diasSemana: z.array(z.number().int().min(1).max(7)).min(1).max(7),
  inicioMinuto: z.number().int().min(0).max(1439),
  fimMinuto: z.number().int().min(1).max(1440),
}).strict().superRefine((v, ctx) => {
  if (new Set(v.diasSemana).size !== v.diasSemana.length) {
    ctx.addIssue({ code: "custom", message: "dias_duplicados", path: ["diasSemana"] });
  }
  if (v.fimMinuto <= v.inicioMinuto) {
    ctx.addIssue({ code: "custom", message: "turno_invalido", path: ["fimMinuto"] });
  }
});
const criarEquipeSchema = z.object({
  characterId: z.string().trim().min(1).max(200),
  employmentId: z.string().trim().min(1).max(200).optional(),
  funcao: z.enum(FUNCOES_EQUIPE),
  qualificacoes: z.array(z.enum(QUALIFICACOES_EQUIPE)).max(9).default([]),
  escala: escalaSchema,
  requestId: z.string().trim().min(1).max(120).optional(),
}).strict();
const alterarEquipeSchema = z.object({
  funcao: z.enum(FUNCOES_EQUIPE).optional(),
  qualificacoes: z.array(z.enum(QUALIFICACOES_EQUIPE)).max(9).optional(),
  escala: escalaSchema.optional(),
  status: z.enum(["ativo", "afastado", "desligado"]).optional(),
}).strict();

type EscalaEquipe = z.infer<typeof escalaSchema>;
function escalasSobrepoem(a: EscalaEquipe, b: EscalaEquipe): boolean {
  const diaComum = a.diasSemana.some((dia) => b.diasSemana.includes(dia));
  return diaComum && a.inicioMinuto < b.fimMinuto && b.inicioMinuto < a.fimMinuto;
}
function baseJson(b: typeof fireStations.$inferSelect) {
  return {
    id: b.id, nome: b.nome, placeId: b.placeId, territoryId: b.territoryId,
    companyId: b.companyId, coberturaTerritorios: b.coberturaTerritorios,
    status: b.status, createdAt: b.createdAt, updatedAt: b.updatedAt,
  };
}
function auditar(
  tx: Tx,
  req: Request,
  campaignId: string,
  action: string,
  detail: Record<string, unknown>,
) {
  tx.insert(auditLogs).values({
    id: randomUUID(), actorId: req.usuario!.id, campaignId,
    action, detail, createdAt: new Date(),
  }).run();
}
function verificarSobreposicao(
  tx: Tx,
  campaignId: string,
  characterId: string,
  escala: EscalaEquipe,
  ignorarId?: string,
) {
  const existentes = tx.select().from(fireStationCrew).where(and(
    eq(fireStationCrew.campaignId, campaignId),
    eq(fireStationCrew.characterId, characterId),
    eq(fireStationCrew.status, "ativo"),
  )).all();
  for (const atual of existentes) {
    if (atual.id === ignorarId) continue;
    const outra = atual.escala as EscalaEquipe;
    if (outra && Array.isArray(outra.diasSemana) && escalasSobrepoem(escala, outra)) {
      falhar(409, "escala_sobreposta");
    }
  }
}

// GET /resgate/bases — catálogo operacional; acesso mestre-only nesta primeira fatia.
resgateRouter.get("/bases", requirePapel("mestre"), (req, res) => {
  const bases = db.select().from(fireStations)
    .where(eq(fireStations.campaignId, cid(req)))
    .orderBy(asc(fireStations.nome), asc(fireStations.id)).all();
  res.json({ bases: bases.map(baseJson) });
});

resgateRouter.get("/bases/:baseId", requirePapel("mestre"), (req, res) => {
  const base = db.select().from(fireStations).where(and(
    eq(fireStations.id, req.params.baseId),
    eq(fireStations.campaignId, cid(req)),
  )).get();
  if (!base) return erro(res, 404, "base_inexistente");
  res.json({ base: baseJson(base) });
});

// POST /resgate/bases — vincula uma base a um lugar já existente.
// A rota não cria world_place, território, endereço nem coordenada.
resgateRouter.post("/bases", requirePapel("mestre"), (req, res) => {
  const parsed = criarBaseSchema.safeParse(req.body ?? {});
  if (!parsed.success) return erro(res, 400, "dados_invalidos");
  const d = parsed.data;
  const campaignId = cid(req);
  const atorId = req.usuario!.id;
  const payloadHash = d.requestId ? hashPayload(atorId, d) : null;
  const agora = new Date();
  const id = randomUUID();

  try {
    const out = db.transaction((tx) => {
      if (d.requestId) {
        const existente = tx.select().from(fireStations).where(and(
          eq(fireStations.campaignId, campaignId),
          eq(fireStations.requestId, d.requestId),
        )).get();
        if (existente) {
          if (existente.payloadHash !== payloadHash) falhar(409, "request_divergente");
          return { id: existente.id, replay: true };
        }
      }

      const place = tx.select().from(worldPlaces).where(and(
        eq(worldPlaces.id, d.placeId),
        eq(worldPlaces.campaignId, campaignId),
      )).get();
      if (!place || place.arquivado) falhar(404, "lugar_inexistente");

      if (d.companyId) {
        const company = tx.select().from(companies).where(and(
          eq(companies.id, d.companyId),
          eq(companies.campaignId, campaignId),
        )).get();
        if (!company || company.status !== "ativo") falhar(404, "empresa_inexistente_ou_inativa");
        const config = (company.data ?? {}) as Record<string, unknown>;
        if (company.category?.trim().toLocaleLowerCase("pt-BR") !== "bombeiros" && config.app_bombeiros !== true) {
          falhar(422, "empresa_nao_configurada_como_bombeiros");
        }
      }

      if (d.coberturaTerritorios.length) {
        const existentes = tx.select({ id: territories.id }).from(territories).where(and(
          eq(territories.campaignId, campaignId),
          inArray(territories.id, d.coberturaTerritorios),
        )).all();
        if (existentes.length !== d.coberturaTerritorios.length) falhar(422, "territorio_de_cobertura_invalido");
      }

      const duplicada = tx.select({ id: fireStations.id }).from(fireStations).where(and(
        eq(fireStations.campaignId, campaignId),
        eq(fireStations.placeId, place.id),
        inArray(fireStations.status, ["ativo", "suspenso"]),
      )).get();
      if (duplicada) falhar(409, "ja_existe_base_ativa_no_lugar");

      tx.insert(fireStations).values({
        id, campaignId, nome: d.nome, placeId: place.id,
        territoryId: place.territoryId, companyId: d.companyId ?? null,
        coberturaTerritorios: d.coberturaTerritorios, status: "ativo",
        requestId: d.requestId ?? null, payloadHash,
        data: {}, createdAt: agora, updatedAt: agora,
      }).run();
      auditar(tx, req, campaignId, "resgate.base.criada", {
        baseId: id, placeId: place.id, territoryId: place.territoryId,
        companyId: d.companyId ?? null, coberturaTerritorios: d.coberturaTerritorios,
      });
      return { id, replay: false };
    });

    res.status(out.replay ? 200 : 201).json({ baseId: out.id, replay: out.replay });
  } catch (e) {
    responderFalha(res, e);
  }
});

resgateRouter.patch("/bases/:baseId", requirePapel("mestre"), (req, res) => {
  const parsed = alterarBaseSchema.safeParse(req.body ?? {});
  if (!parsed.success || (!parsed.data.status && !parsed.data.coberturaTerritorios)) {
    return erro(res, 400, "dados_invalidos");
  }
  const d = parsed.data;
  const campaignId = cid(req);
  try {
    db.transaction((tx) => {
      const base = tx.select().from(fireStations).where(and(
        eq(fireStations.id, req.params.baseId),
        eq(fireStations.campaignId, campaignId),
      )).get();
      if (!base) falhar(404, "base_inexistente");
      if (base.status === "extinto" && d.status && d.status !== "extinto") {
        falhar(409, "base_extinta_terminal");
      }
      if (d.coberturaTerritorios) {
        const existentes = tx.select({ id: territories.id }).from(territories).where(and(
          eq(territories.campaignId, campaignId),
          inArray(territories.id, d.coberturaTerritorios),
        )).all();
        if (existentes.length !== d.coberturaTerritorios.length) falhar(422, "territorio_de_cobertura_invalido");
      }
      const statusNovo = d.status ?? base.status;
      if (statusNovo === "extinto" && base.status !== "extinto") {
        const despachoAtivo = tx.select({ id: fireDispatches.id }).from(fireDispatches).where(and(
          eq(fireDispatches.campaignId, campaignId),
          eq(fireDispatches.stationId, base.id),
          inArray(fireDispatches.status, ["despachado", "em_campo"]),
        )).get();
        if (despachoAtivo) falhar(409, "base_com_operacao_em_andamento");
      }
      tx.update(fireStations).set({
        status: statusNovo,
        coberturaTerritorios: d.coberturaTerritorios ?? base.coberturaTerritorios,
        updatedAt: new Date(),
      }).where(eq(fireStations.id, base.id)).run();
      if (statusNovo === "extinto" && base.status !== "extinto") {
        const recursosEmViaturas = tx.select({ quantidade: fireStationStocks.quantidade }).from(fireStationStocks).where(and(
          eq(fireStationStocks.campaignId, campaignId),
          eq(fireStationStocks.stationId, base.id),
          isNotNull(fireStationStocks.vehicleId),
        )).all();
        if (recursosEmViaturas.some((r) => r.quantidade > 0)) {
          falhar(409, "base_com_recursos_em_viaturas");
        }
        const fimMundoMs = mundoAgoraNaTx(tx, campaignId);
        tx.update(fireStationCrew).set({
          status: "desligado", fimMundoMs, updatedAt: new Date(),
        }).where(and(
          eq(fireStationCrew.campaignId, campaignId),
          eq(fireStationCrew.stationId, base.id),
          eq(fireStationCrew.status, "ativo"),
        )).run();
        tx.update(fireStationVehicles).set({
          status: "desvinculada", updatedAt: new Date(),
        }).where(and(
          eq(fireStationVehicles.campaignId, campaignId),
          eq(fireStationVehicles.stationId, base.id),
          inArray(fireStationVehicles.status, ["operacional", "manutencao", "inoperante"]),
        )).run();
      }
      auditar(tx, req, campaignId, "resgate.base.alterada", {
        baseId: base.id, statusAntes: base.status, statusDepois: statusNovo,
      });
    });
    res.json({ ok: true });
  } catch (e) {
    responderFalha(res, e);
  }
});

resgateRouter.get("/bases/:baseId/equipe", requirePapel("mestre"), (req, res) => {
  const campaignId = cid(req);
  const base = db.select({ id: fireStations.id }).from(fireStations).where(and(
    eq(fireStations.id, req.params.baseId),
    eq(fireStations.campaignId, campaignId),
  )).get();
  if (!base) return erro(res, 404, "base_inexistente");

  const rows = db.select({
    vinculo: fireStationCrew,
    nome: characters.name,
    isNpc: characters.isNpc,
  }).from(fireStationCrew).innerJoin(characters, eq(characters.id, fireStationCrew.characterId))
    .where(and(
      eq(fireStationCrew.campaignId, campaignId),
      eq(fireStationCrew.stationId, base.id),
    )).orderBy(asc(fireStationCrew.createdAt), asc(fireStationCrew.id)).all();
  res.json({
    equipe: rows.map((r) => ({
      ...r.vinculo,
      personagem: { nome: r.nome, isNpc: r.isNpc },
    })),
  });
});

// POST /resgate/bases/:baseId/equipe — vincula pessoa já existente e escala.
// Emprego é opcional (voluntário/designação do Mestre); quando informado,
// deve ser ativo, da mesma pessoa e da empresa bombeiros ligada à base.
resgateRouter.post("/bases/:baseId/equipe", requirePapel("mestre"), (req, res) => {
  const parsed = criarEquipeSchema.safeParse(req.body ?? {});
  if (!parsed.success) return erro(res, 400, "dados_invalidos");
  const d = parsed.data;
  const campaignId = cid(req);
  const atorId = req.usuario!.id;
  const payloadHash = d.requestId ? hashPayload(atorId, d) : null;
  const agora = new Date();
  const id = randomUUID();

  try {
    const out = db.transaction((tx) => {
      const base = tx.select().from(fireStations).where(and(
        eq(fireStations.id, req.params.baseId),
        eq(fireStations.campaignId, campaignId),
      )).get();
      if (!base) falhar(404, "base_inexistente");
      if (base.status !== "ativo") falhar(409, "base_indisponivel");

      if (d.requestId) {
        const existente = tx.select().from(fireStationCrew).where(and(
          eq(fireStationCrew.campaignId, campaignId),
          eq(fireStationCrew.stationId, base.id),
          eq(fireStationCrew.requestId, d.requestId),
        )).get();
        if (existente) {
          if (existente.payloadHash !== payloadHash) falhar(409, "request_divergente");
          return { id: existente.id, replay: true };
        }
      }

      const character = tx.select().from(characters).where(and(
        eq(characters.id, d.characterId),
        eq(characters.campaignId, campaignId),
      )).get();
      if (!character) falhar(404, "personagem_inexistente");
      if (!character.isNpc) {
        if (!character.membershipId) falhar(403, "membership_inativa");
        const membership = tx.select({ id: memberships.id }).from(memberships).where(and(
          eq(memberships.id, character.membershipId),
          eq(memberships.campaignId, campaignId),
          eq(memberships.status, "ativo"),
        )).get();
        if (!membership) falhar(403, "membership_inativa");
      }

      if (d.employmentId) {
        if (!base.companyId) falhar(422, "base_sem_empresa_vinculada");
        const emprego = tx.select().from(employments).where(and(
          eq(employments.id, d.employmentId),
          eq(employments.campaignId, campaignId),
        )).get();
        if (!emprego || emprego.status !== "ativo" || emprego.characterId !== character.id ||
            emprego.companyId !== base.companyId) {
          falhar(422, "vinculo_empregaticio_incompativel");
        }
      }

      const jaDesignado = tx.select({ id: fireStationCrew.id }).from(fireStationCrew).where(and(
        eq(fireStationCrew.campaignId, campaignId),
        eq(fireStationCrew.stationId, base.id),
        eq(fireStationCrew.characterId, character.id),
        eq(fireStationCrew.status, "ativo"),
      )).get();
      if (jaDesignado) falhar(409, "equipe_ja_designada");
      verificarSobreposicao(tx, campaignId, character.id, d.escala);
      tx.insert(fireStationCrew).values({
        id, campaignId, stationId: base.id, characterId: character.id,
        employmentId: d.employmentId ?? null, funcao: d.funcao,
        qualificacoes: d.qualificacoes, escala: d.escala, status: "ativo",
        inicioMundoMs: mundoAgoraNaTx(tx, campaignId), fimMundoMs: null,
        requestId: d.requestId ?? null, payloadHash, data: {},
        createdAt: agora, updatedAt: agora,
      }).run();
      auditar(tx, req, campaignId, "resgate.equipe.designada", {
        baseId: base.id, equipeId: id, characterId: character.id,
        employmentId: d.employmentId ?? null, funcao: d.funcao,
        qualificacoes: d.qualificacoes, escala: d.escala,
      });
      return { id, replay: false };
    });
    res.status(out.replay ? 200 : 201).json({ equipeId: out.id, replay: out.replay });
  } catch (e) {
    responderFalha(res, e);
  }
});

resgateRouter.patch("/bases/:baseId/equipe/:equipeId", requirePapel("mestre"), (req, res) => {
  const parsed = alterarEquipeSchema.safeParse(req.body ?? {});
  if (!parsed.success || !Object.keys(parsed.data).length) return erro(res, 400, "dados_invalidos");
  const d = parsed.data;
  const campaignId = cid(req);
  try {
    db.transaction((tx) => {
      const atual = tx.select().from(fireStationCrew).where(and(
        eq(fireStationCrew.id, req.params.equipeId),
        eq(fireStationCrew.stationId, req.params.baseId),
        eq(fireStationCrew.campaignId, campaignId),
      )).get();
      if (!atual) falhar(404, "vinculo_equipe_inexistente");
      if (atual.status === "desligado") falhar(409, "vinculo_desligado_terminal");
      const reservaAtiva = tx.select({ id: fireDispatchCrew.id }).from(fireDispatchCrew).where(and(
        eq(fireDispatchCrew.campaignId, campaignId),
        eq(fireDispatchCrew.crewMemberId, atual.id),
        eq(fireDispatchCrew.status, "reservado"),
      )).get();
      if (reservaAtiva) falhar(409, "integrante_em_operacao");

      const base = tx.select().from(fireStations).where(and(
        eq(fireStations.id, atual.stationId),
        eq(fireStations.campaignId, campaignId),
      )).get();
      if (!base) falhar(404, "base_inexistente");
      const novoStatus = d.status ?? atual.status;
      const novaEscala = d.escala ?? (atual.escala as EscalaEquipe);
      if (novoStatus === "ativo") {
        if (base.status !== "ativo") falhar(409, "base_indisponivel");
        verificarSobreposicao(tx, campaignId, atual.characterId, novaEscala, atual.id);
        if (atual.employmentId) {
          const emprego = tx.select().from(employments).where(and(
            eq(employments.id, atual.employmentId),
            eq(employments.campaignId, campaignId),
          )).get();
          if (!emprego || emprego.status !== "ativo" || emprego.companyId !== base.companyId) {
            falhar(409, "vinculo_empregaticio_inativo");
          }
        }
      }
      const mundoMs = novoStatus === "desligado" && atual.fimMundoMs == null
        ? mundoAgoraNaTx(tx, campaignId)
        : novoStatus === "ativo" ? null : atual.fimMundoMs;
      tx.update(fireStationCrew).set({
        funcao: d.funcao ?? atual.funcao,
        qualificacoes: d.qualificacoes ?? atual.qualificacoes,
        escala: novaEscala,
        status: novoStatus,
        fimMundoMs: mundoMs,
        inicioMundoMs: novoStatus === "ativo" && atual.status !== "ativo"
          ? mundoAgoraNaTx(tx, campaignId) : atual.inicioMundoMs,
        updatedAt: new Date(),
      }).where(eq(fireStationCrew.id, atual.id)).run();
      auditar(tx, req, campaignId, "resgate.equipe.alterada", {
        baseId: base.id, equipeId: atual.id, statusAntes: atual.status,
        statusDepois: novoStatus, funcao: d.funcao ?? atual.funcao,
      });
    });
    res.json({ ok: true });
  } catch (e) {
    responderFalha(res, e);
  }
});



// ---------- RESGATE-3: frota e recursos finitos ----------

const FUNCOES_VIATURA = ["combate", "resgate", "escada", "comando", "apoio", "transporte"] as const;
const STATUS_VIATURA = ["operacional", "manutencao", "inoperante", "desvinculada"] as const;
const UNIDADES_RECURSO = ["unidade", "litro", "kg", "metro", "kit", "par", "caixa", "outro"] as const;
const quantidadeSchema = z.number().finite().positive().max(1000000000)
  .refine((n) => Math.abs(n - Number(n.toFixed(3))) < 1e-9, "precisao_maxima_3_casas");

const criarViaturaSchema = z.object({
  vehicleId: z.string().trim().min(1).max(200),
  funcao: z.enum(FUNCOES_VIATURA),
  qualificacoes: z.array(z.string().trim().min(1).max(60)).max(30).default([]),
  status: z.enum(["operacional", "manutencao", "inoperante"]).default("operacional"),
  requestId: z.string().trim().min(8).max(120).optional(),
}).strict();

const alterarViaturaSchema = z.object({
  funcao: z.enum(FUNCOES_VIATURA).optional(),
  qualificacoes: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
  status: z.enum(STATUS_VIATURA).optional(),
}).strict();

const entradaRecursoSchema = z.object({
  codigo: z.string().trim().min(2).max(80).regex(/^[a-zA-Z0-9_-]+$/),
  nome: z.string().trim().min(1).max(120),
  unidade: z.enum(UNIDADES_RECURSO),
  quantidade: quantidadeSchema,
  vehicleId: z.string().trim().min(1).max(200).optional(),
  motivo: z.string().trim().min(1).max(300),
  requestId: z.string().trim().min(8).max(120),
}).strict();

const consumirRecursoSchema = z.object({
  quantidade: quantidadeSchema,
  motivo: z.string().trim().min(1).max(300),
  requestId: z.string().trim().min(8).max(120),
}).strict();

function roundQuantity(n: number): number {
  return Number(n.toFixed(3));
}

function baseNaTx(tx: Tx, campaignId: string, stationId: string) {
  const base = tx.select().from(fireStations).where(and(
    eq(fireStations.id, stationId),
    eq(fireStations.campaignId, campaignId),
  )).get();
  if (!base) falhar(404, "base_inexistente");
  return base;
}

function empresaBombeirosNaTx(tx: Tx, campaignId: string, companyId: string) {
  const company = tx.select().from(companies).where(and(
    eq(companies.id, companyId),
    eq(companies.campaignId, campaignId),
  )).get();
  if (!company || company.status !== "ativo") falhar(409, "empresa_bombeiros_indisponivel");
  const config = (company.data ?? {}) as Record<string, unknown>;
  if (company.category?.trim().toLocaleLowerCase("pt-BR") !== "bombeiros" && config.app_bombeiros !== true) {
    falhar(422, "empresa_nao_configurada_como_bombeiros");
  }
  return company;
}

function movimentoRecursoExistenteNaTx(
  tx: Tx, campaignId: string, requestId: string, payloadHash: string,
) {
  const movimento = tx.select().from(fireStationResourceMovements).where(and(
    eq(fireStationResourceMovements.campaignId, campaignId),
    eq(fireStationResourceMovements.requestId, requestId),
  )).get();
  if (!movimento) return null;
  if (movimento.payloadHash !== payloadHash) falhar(409, "request_divergente");
  return movimento;
}

// GET /resgate/bases/:baseId/viaturas — somente veículos já cadastrados
// e explicitamente vinculados pelo Mestre.
resgateRouter.get("/bases/:baseId/viaturas", requirePapel("mestre"), (req, res) => {
  const campaignId = cid(req);
  const base = db.select({ id: fireStations.id }).from(fireStations).where(and(
    eq(fireStations.id, req.params.baseId),
    eq(fireStations.campaignId, campaignId),
  )).get();
  if (!base) return erro(res, 404, "base_inexistente");

  const rows = db.select({
    vinculo: fireStationVehicles,
    nome: vehicles.name,
    kind: vehicles.kind,
    condition: vehicles.condition,
    fuel: vehicles.fuel,
    capacity: vehicles.capacity,
  }).from(fireStationVehicles).innerJoin(vehicles, eq(vehicles.id, fireStationVehicles.vehicleId))
    .where(and(
      eq(fireStationVehicles.campaignId, campaignId),
      eq(fireStationVehicles.stationId, base.id),
    )).orderBy(asc(fireStationVehicles.createdAt), asc(fireStationVehicles.id)).all();

  res.json({ viaturas: rows.map((r) => ({
    ...r.vinculo,
    veiculo: {
      id: r.vinculo.vehicleId, nome: r.nome, tipo: r.kind,
      condicao: r.condition, combustivel: r.fuel, capacidade: r.capacity,
    },
  })) });
});

resgateRouter.post("/bases/:baseId/viaturas", requirePapel("mestre"), (req, res) => {
  const parsed = criarViaturaSchema.safeParse(req.body ?? {});
  if (!parsed.success) return erro(res, 400, "dados_invalidos");
  const d = parsed.data;
  const campaignId = cid(req);
  const actorId = req.usuario!.id;
  const payloadHash = d.requestId ? hashPayload(actorId, d) : null;
  const id = randomUUID();
  const agora = new Date();

  try {
    const out = db.transaction((tx) => {
      const base = baseNaTx(tx, campaignId, req.params.baseId);
      if (base.status !== "ativo") falhar(409, "base_indisponivel");
      if (!base.companyId) falhar(422, "base_sem_empresa_bombeiros");
      empresaBombeirosNaTx(tx, campaignId, base.companyId);

      if (d.requestId) {
        const existente = tx.select().from(fireStationVehicles).where(and(
          eq(fireStationVehicles.campaignId, campaignId),
          eq(fireStationVehicles.stationId, base.id),
          eq(fireStationVehicles.requestId, d.requestId),
        )).get();
        if (existente) {
          if (existente.payloadHash !== payloadHash) falhar(409, "request_divergente");
          return { id: existente.id, replay: true };
        }
      }

      const vehicle = tx.select().from(vehicles).where(and(
        eq(vehicles.id, d.vehicleId),
        eq(vehicles.campaignId, campaignId),
      )).get();
      if (!vehicle) falhar(404, "veiculo_inexistente");
      // Só se aceita frota da mesma empresa. Veículo de jogador, legado
      // sem dono empresarial ou de outra empresa nunca vira viatura.
      if (vehicle.ownerType !== "empresa" || vehicle.ownerId !== base.companyId) {
        falhar(422, "veiculo_nao_pertence_a_empresa_da_base");
      }
      if (locacaoVigenteNaTx(tx, campaignId, vehicle.id) || locatarioAtualNaTx(vehicle)) {
        falhar(409, "veiculo_locado");
      }
      const ocupada = tx.select({ id: fireStationVehicles.id }).from(fireStationVehicles).where(and(
        eq(fireStationVehicles.campaignId, campaignId),
        eq(fireStationVehicles.vehicleId, vehicle.id),
        inArray(fireStationVehicles.status, ["operacional", "manutencao", "inoperante"]),
      )).get();
      if (ocupada) falhar(409, "veiculo_ja_vinculado_a_uma_base");

      tx.insert(fireStationVehicles).values({
        id, campaignId, stationId: base.id, vehicleId: vehicle.id,
        funcao: d.funcao, status: d.status, qualificacoes: d.qualificacoes,
        data: {}, requestId: d.requestId ?? null, payloadHash,
        createdAt: agora, updatedAt: agora,
      }).run();
      auditar(tx, req, campaignId, "resgate.viatura.vinculada", {
        baseId: base.id, viaturaId: id, vehicleId: vehicle.id,
        funcao: d.funcao, status: d.status, qualificacoes: d.qualificacoes,
      });
      return { id, replay: false };
    });
    res.status(out.replay ? 200 : 201).json({ viaturaId: out.id, replay: out.replay });
  } catch (e) {
    responderFalha(res, e);
  }
});

resgateRouter.patch("/bases/:baseId/viaturas/:viaturaId", requirePapel("mestre"), (req, res) => {
  const parsed = alterarViaturaSchema.safeParse(req.body ?? {});
  if (!parsed.success || !Object.keys(parsed.data).length) return erro(res, 400, "dados_invalidos");
  const d = parsed.data;
  const campaignId = cid(req);
  try {
    db.transaction((tx) => {
      const atual = tx.select().from(fireStationVehicles).where(and(
        eq(fireStationVehicles.id, req.params.viaturaId),
        eq(fireStationVehicles.stationId, req.params.baseId),
        eq(fireStationVehicles.campaignId, campaignId),
      )).get();
      if (!atual) falhar(404, "viatura_vinculo_inexistente");
      if (atual.status === "desvinculada") falhar(409, "viatura_desvinculada_terminal");
      const despachoAtivo = tx.select({ id: fireDispatches.id }).from(fireDispatches).where(and(
        eq(fireDispatches.campaignId, campaignId),
        eq(fireDispatches.stationVehicleId, atual.id),
        inArray(fireDispatches.status, ["despachado", "em_campo"]),
      )).get();
      if (despachoAtivo) falhar(409, "viatura_em_operacao");
      const base = baseNaTx(tx, campaignId, atual.stationId);
      const novoStatus = d.status ?? atual.status;
      if (novoStatus === "desvinculada") {
        const recursos = tx.select({ quantidade: fireStationStocks.quantidade }).from(fireStationStocks).where(and(
          eq(fireStationStocks.campaignId, campaignId),
          eq(fireStationStocks.stationId, base.id),
          eq(fireStationStocks.vehicleId, atual.vehicleId),
        )).all();
        if (recursos.some((r) => r.quantidade > 0)) falhar(409, "viatura_com_recursos");
      }
      if (novoStatus === "operacional") {
        if (base.status !== "ativo") falhar(409, "base_indisponivel");
        if (!base.companyId) falhar(409, "base_sem_empresa_bombeiros");
        empresaBombeirosNaTx(tx, campaignId, base.companyId);
        const vehicle = tx.select().from(vehicles).where(and(
          eq(vehicles.id, atual.vehicleId),
          eq(vehicles.campaignId, campaignId),
        )).get();
        if (!vehicle || vehicle.ownerType !== "empresa" || vehicle.ownerId !== base.companyId) {
          falhar(409, "veiculo_nao_pertence_a_empresa_da_base");
        }
        if (locacaoVigenteNaTx(tx, campaignId, vehicle.id) || locatarioAtualNaTx(vehicle)) {
          falhar(409, "veiculo_locado");
        }
      }
      tx.update(fireStationVehicles).set({
        funcao: d.funcao ?? atual.funcao,
        qualificacoes: d.qualificacoes ?? atual.qualificacoes,
        status: novoStatus, updatedAt: new Date(),
      }).where(eq(fireStationVehicles.id, atual.id)).run();
      auditar(tx, req, campaignId, "resgate.viatura.alterada", {
        baseId: base.id, viaturaId: atual.id,
        statusAntes: atual.status, statusDepois: novoStatus,
      });
    });
    res.json({ ok: true });
  } catch (e) {
    responderFalha(res, e);
  }
});

resgateRouter.get("/bases/:baseId/recursos", requirePapel("mestre"), (req, res) => {
  const campaignId = cid(req);
  const base = db.select({ id: fireStations.id }).from(fireStations).where(and(
    eq(fireStations.id, req.params.baseId),
    eq(fireStations.campaignId, campaignId),
  )).get();
  if (!base) return erro(res, 404, "base_inexistente");

  const rows = db.select().from(fireStationStocks).where(and(
    eq(fireStationStocks.campaignId, campaignId),
    eq(fireStationStocks.stationId, base.id),
  )).orderBy(asc(fireStationStocks.scopeKey), asc(fireStationStocks.codigo), asc(fireStationStocks.id)).all();
  res.json({ recursos: rows });
});

// Entrada/reposição: o Mestre cadastra um item real e informa a quantidade
// recebida. requestId obrigatório garante que retry não duplica estoque.
resgateRouter.post("/bases/:baseId/recursos", requirePapel("mestre"), (req, res) => {
  const parsed = entradaRecursoSchema.safeParse(req.body ?? {});
  if (!parsed.success) return erro(res, 400, "dados_invalidos");
  const d = parsed.data;
  const campaignId = cid(req);
  const actorId = req.usuario!.id;
  const payloadHash = hashPayload(actorId, { baseId: req.params.baseId, ...d });
  const agora = new Date();
  const movimentoId = randomUUID();
  const novoStockId = randomUUID();

  try {
    const out = db.transaction((tx) => {
      const base = baseNaTx(tx, campaignId, req.params.baseId);
      if (base.status === "extinto") falhar(409, "base_extinta");
      const replay = movimentoRecursoExistenteNaTx(tx, campaignId, d.requestId, payloadHash);
      if (replay) {
        if (replay.stationId !== base.id) falhar(409, "request_divergente");
        const stock = tx.select().from(fireStationStocks).where(and(
          eq(fireStationStocks.id, replay.stockId),
          eq(fireStationStocks.campaignId, campaignId),
          eq(fireStationStocks.stationId, base.id),
        )).get();
        if (!stock) falhar(409, "estoque_indisponivel");
        return { stock, replay: true };
      }

      if (d.vehicleId) {
        const alocacao = tx.select().from(fireStationVehicles).where(and(
          eq(fireStationVehicles.campaignId, campaignId),
          eq(fireStationVehicles.stationId, base.id),
          eq(fireStationVehicles.vehicleId, d.vehicleId),
          inArray(fireStationVehicles.status, ["operacional", "manutencao", "inoperante"]),
        )).get();
        if (!alocacao) falhar(422, "viatura_nao_vinculada_a_base");
      }

      const scopeKey = d.vehicleId ?? "base";
      let stock = tx.select().from(fireStationStocks).where(and(
        eq(fireStationStocks.campaignId, campaignId),
        eq(fireStationStocks.stationId, base.id),
        eq(fireStationStocks.scopeKey, scopeKey),
        eq(fireStationStocks.codigo, d.codigo),
      )).get();

      const saldoAntes = stock?.quantidade ?? 0;
      if (stock && (stock.nome !== d.nome || stock.unidade !== d.unidade || stock.vehicleId !== (d.vehicleId ?? null))) {
        falhar(409, "configuracao_recurso_divergente");
      }
      const saldoDepois = roundQuantity(saldoAntes + d.quantidade);
      if (saldoDepois > 1000000000) falhar(422, "limite_de_estoque_excedido");
      if (stock) {
        tx.update(fireStationStocks).set({
          quantidade: saldoDepois, updatedAt: agora,
        }).where(eq(fireStationStocks.id, stock.id)).run();
      } else {
        tx.insert(fireStationStocks).values({
          id: novoStockId, campaignId, stationId: base.id,
          vehicleId: d.vehicleId ?? null, scopeKey, codigo: d.codigo,
          nome: d.nome, unidade: d.unidade, quantidade: saldoDepois,
          data: {}, createdAt: agora, updatedAt: agora,
        }).run();
      }

      const stockId = stock?.id ?? novoStockId;
      tx.insert(fireStationResourceMovements).values({
        id: movimentoId, campaignId, stationId: base.id, stockId,
        actorId, tipo: "entrada", quantidade: d.quantidade,
        saldoAntes, saldoDepois, motivo: d.motivo,
        requestId: d.requestId, payloadHash, createdAt: agora,
      }).run();
      auditar(tx, req, campaignId, "resgate.recurso.entrada", {
        baseId: base.id, stockId, codigo: d.codigo, quantidade: d.quantidade,
        unidade: d.unidade, saldoAntes, saldoDepois, vehicleId: d.vehicleId ?? null,
      });
      stock = tx.select().from(fireStationStocks).where(eq(fireStationStocks.id, stockId)).get()!;
      return { stock, replay: false };
    });
    res.status(out.replay ? 200 : 201).json({ recurso: out.stock, replay: out.replay });
  } catch (e) {
    responderFalha(res, e);
  }
});

resgateRouter.post("/bases/:baseId/recursos/:stockId/consumir", requirePapel("mestre"), (req, res) => {
  const parsed = consumirRecursoSchema.safeParse(req.body ?? {});
  if (!parsed.success) return erro(res, 400, "dados_invalidos");
  const d = parsed.data;
  const campaignId = cid(req);
  const actorId = req.usuario!.id;
  const payloadHash = hashPayload(actorId, { baseId: req.params.baseId, stockId: req.params.stockId, ...d });
  const agora = new Date();
  const movimentoId = randomUUID();

  try {
    const out = db.transaction((tx) => {
      const base = baseNaTx(tx, campaignId, req.params.baseId);
      if (base.status !== "ativo") falhar(409, "base_indisponivel");
      const replay = movimentoRecursoExistenteNaTx(tx, campaignId, d.requestId, payloadHash);
      if (replay) {
        const stock = tx.select().from(fireStationStocks).where(and(
          eq(fireStationStocks.id, replay.stockId),
          eq(fireStationStocks.campaignId, campaignId),
        )).get();
        if (!stock) falhar(409, "estoque_indisponivel");
        return { stock, replay: true };
      }
      const stock = tx.select().from(fireStationStocks).where(and(
        eq(fireStationStocks.id, req.params.stockId),
        eq(fireStationStocks.campaignId, campaignId),
        eq(fireStationStocks.stationId, base.id),
      )).get();
      if (!stock) falhar(404, "recurso_inexistente");
      if (stock.vehicleId) {
        const viatura = tx.select().from(fireStationVehicles).where(and(
          eq(fireStationVehicles.campaignId, campaignId),
          eq(fireStationVehicles.stationId, base.id),
          eq(fireStationVehicles.vehicleId, stock.vehicleId),
          eq(fireStationVehicles.status, "operacional"),
        )).get();
        if (!viatura) falhar(409, "viatura_indisponivel");
        const despachoAtivo = tx.select({ id: fireDispatches.id }).from(fireDispatches).where(and(
          eq(fireDispatches.campaignId, campaignId),
          eq(fireDispatches.stationVehicleId, viatura.id),
          inArray(fireDispatches.status, ["despachado", "em_campo"]),
        )).get();
        if (despachoAtivo) falhar(409, "recurso_viatura_em_operacao");
      }
      const saldoAntes = stock.quantidade;
      const saldoDepois = roundQuantity(saldoAntes - d.quantidade);
      if (saldoDepois < 0) falhar(422, "recurso_insuficiente");

      const atualizado = tx.update(fireStationStocks).set({
        quantidade: saldoDepois, updatedAt: agora,
      }).where(and(
        eq(fireStationStocks.id, stock.id),
        eq(fireStationStocks.campaignId, campaignId),
        gte(fireStationStocks.quantidade, d.quantidade),
      )).returning().all();
      if (atualizado.length !== 1) falhar(422, "recurso_insuficiente");

      tx.insert(fireStationResourceMovements).values({
        id: movimentoId, campaignId, stationId: base.id, stockId: stock.id,
        actorId, tipo: "consumo", quantidade: d.quantidade,
        saldoAntes, saldoDepois, motivo: d.motivo,
        requestId: d.requestId, payloadHash, createdAt: agora,
      }).run();
      auditar(tx, req, campaignId, "resgate.recurso.consumo", {
        baseId: base.id, stockId: stock.id, codigo: stock.codigo,
        quantidade: d.quantidade, unidade: stock.unidade, saldoAntes, saldoDepois,
        vehicleId: stock.vehicleId,
      });
      return { stock: atualizado[0], replay: false };
    });
    res.status(200).json({ recurso: out.stock, replay: out.replay });
  } catch (e) {
    responderFalha(res, e);
  }
});


const transferirRecursoSchema = z.object({
  quantidade: quantidadeSchema,
  destinoVehicleId: z.string().trim().min(1).max(200).optional(),
  motivo: z.string().trim().min(1).max(300),
  requestId: z.string().trim().min(8).max(80),
}).strict();

resgateRouter.post("/bases/:baseId/recursos/:stockId/transferir", requirePapel("mestre"), (req, res) => {
  const parsed = transferirRecursoSchema.safeParse(req.body ?? {});
  if (!parsed.success) return erro(res, 400, "dados_invalidos");
  const d = parsed.data;
  const campaignId = cid(req);
  const actorId = req.usuario!.id;
  const requestOut = "resgate3-transfer-" + d.requestId + "-out";
  const requestIn = "resgate3-transfer-" + d.requestId + "-in";
  const hashBase = { baseId: req.params.baseId, stockId: req.params.stockId, ...d };
  const hashOut = hashPayload(actorId, { ...hashBase, lado: "saida" });
  const hashIn = hashPayload(actorId, { ...hashBase, lado: "entrada" });
  const agora = new Date();

  try {
    const out = db.transaction((tx) => {
      const base = baseNaTx(tx, campaignId, req.params.baseId);
      if (base.status === "extinto") falhar(409, "base_extinta");
      const movOut = tx.select().from(fireStationResourceMovements).where(and(
        eq(fireStationResourceMovements.campaignId, campaignId),
        eq(fireStationResourceMovements.requestId, requestOut),
      )).get();
      const movIn = tx.select().from(fireStationResourceMovements).where(and(
        eq(fireStationResourceMovements.campaignId, campaignId),
        eq(fireStationResourceMovements.requestId, requestIn),
      )).get();
      if (movOut || movIn) {
        if (!movOut || !movIn || movOut.payloadHash !== hashOut || movIn.payloadHash !== hashIn) {
          falhar(409, "request_divergente");
        }
        const origem = tx.select().from(fireStationStocks).where(eq(fireStationStocks.id, movOut.stockId)).get();
        const destino = tx.select().from(fireStationStocks).where(eq(fireStationStocks.id, movIn.stockId)).get();
        if (!origem || !destino) falhar(409, "estoque_indisponivel");
        return { origem, destino, replay: true };
      }

      const origem = tx.select().from(fireStationStocks).where(and(
        eq(fireStationStocks.id, req.params.stockId),
        eq(fireStationStocks.campaignId, campaignId),
        eq(fireStationStocks.stationId, base.id),
      )).get();
      if (!origem) falhar(404, "recurso_inexistente");
      const scopeDestino = d.destinoVehicleId ?? "base";
      if (scopeDestino === origem.scopeKey) falhar(409, "origem_destino_iguais");
      if (d.destinoVehicleId) {
        const vinculo = tx.select().from(fireStationVehicles).where(and(
          eq(fireStationVehicles.campaignId, campaignId),
          eq(fireStationVehicles.stationId, base.id),
          eq(fireStationVehicles.vehicleId, d.destinoVehicleId),
          inArray(fireStationVehicles.status, ["operacional", "manutencao", "inoperante"]),
        )).get();
        if (!vinculo) falhar(422, "viatura_destino_nao_vinculada");
        const destinoEmOperacao = tx.select({ id: fireDispatches.id }).from(fireDispatches).where(and(
          eq(fireDispatches.campaignId, campaignId),
          eq(fireDispatches.stationVehicleId, vinculo.id),
          inArray(fireDispatches.status, ["despachado", "em_campo"]),
        )).get();
        if (destinoEmOperacao) falhar(409, "viatura_destino_em_operacao");
      }
      if (origem.vehicleId) {
        const vinculoOrigem = tx.select({ id: fireStationVehicles.id }).from(fireStationVehicles).where(and(
          eq(fireStationVehicles.campaignId, campaignId),
          eq(fireStationVehicles.stationId, base.id),
          eq(fireStationVehicles.vehicleId, origem.vehicleId),
          inArray(fireStationVehicles.status, ["operacional", "manutencao", "inoperante"]),
        )).get();
        if (!vinculoOrigem) falhar(409, "viatura_origem_desvinculada");
        const origemEmOperacao = tx.select({ id: fireDispatches.id }).from(fireDispatches).where(and(
          eq(fireDispatches.campaignId, campaignId),
          eq(fireDispatches.stationVehicleId, vinculoOrigem.id),
          inArray(fireDispatches.status, ["despachado", "em_campo"]),
        )).get();
        if (origemEmOperacao) falhar(409, "viatura_origem_em_operacao");
      }
      const saldoOrigemAntes = origem.quantidade;
      const saldoOrigemDepois = roundQuantity(saldoOrigemAntes - d.quantidade);
      if (saldoOrigemDepois < 0) falhar(422, "recurso_insuficiente");

      let destino = tx.select().from(fireStationStocks).where(and(
        eq(fireStationStocks.campaignId, campaignId),
        eq(fireStationStocks.stationId, base.id),
        eq(fireStationStocks.scopeKey, scopeDestino),
        eq(fireStationStocks.codigo, origem.codigo),
      )).get();
      if (destino && (destino.nome !== origem.nome || destino.unidade !== origem.unidade)) {
        falhar(409, "configuracao_recurso_divergente");
      }
      const saldoDestinoAntes = destino?.quantidade ?? 0;
      const saldoDestinoDepois = roundQuantity(saldoDestinoAntes + d.quantidade);
      if (saldoDestinoDepois > 1000000000) falhar(422, "limite_de_estoque_excedido");
      const destinoId = destino?.id ?? randomUUID();

      const updOrigem = tx.update(fireStationStocks).set({
        quantidade: saldoOrigemDepois, updatedAt: agora,
      }).where(and(
        eq(fireStationStocks.id, origem.id),
        gte(fireStationStocks.quantidade, d.quantidade),
      )).returning().all();
      if (updOrigem.length !== 1) falhar(422, "recurso_insuficiente");

      if (destino) {
        tx.update(fireStationStocks).set({
          quantidade: saldoDestinoDepois, updatedAt: agora,
        }).where(eq(fireStationStocks.id, destino.id)).run();
      } else {
        tx.insert(fireStationStocks).values({
          id: destinoId, campaignId, stationId: base.id,
          vehicleId: d.destinoVehicleId ?? null, scopeKey: scopeDestino,
          codigo: origem.codigo, nome: origem.nome, unidade: origem.unidade,
          quantidade: saldoDestinoDepois, data: {}, createdAt: agora, updatedAt: agora,
        }).run();
      }

      tx.insert(fireStationResourceMovements).values([
        {
          id: randomUUID(), campaignId, stationId: base.id, stockId: origem.id,
          actorId, tipo: "transferencia_saida", quantidade: d.quantidade,
          saldoAntes: saldoOrigemAntes, saldoDepois: saldoOrigemDepois,
          motivo: d.motivo, requestId: requestOut, payloadHash: hashOut, createdAt: agora,
        },
        {
          id: randomUUID(), campaignId, stationId: base.id, stockId: destinoId,
          actorId, tipo: "transferencia_entrada", quantidade: d.quantidade,
          saldoAntes: saldoDestinoAntes, saldoDepois: saldoDestinoDepois,
          motivo: d.motivo, requestId: requestIn, payloadHash: hashIn, createdAt: agora,
        },
      ]).run();

      auditar(tx, req, campaignId, "resgate.recurso.transferencia", {
        baseId: base.id, codigo: origem.codigo,
        origemStockId: origem.id, destinoStockId: destinoId,
        quantidade: d.quantidade, unidade: origem.unidade,
        scopeOrigem: origem.scopeKey, scopeDestino,
      });
      destino = tx.select().from(fireStationStocks).where(eq(fireStationStocks.id, destinoId)).get()!;
      const origemAtual = tx.select().from(fireStationStocks).where(eq(fireStationStocks.id, origem.id)).get()!;
      return { origem: origemAtual, destino, replay: false };
    });
    res.status(out.replay ? 200 : 201).json({
      origem: out.origem, destino: out.destino, replay: out.replay,
    });
  } catch (e) {
    responderFalha(res, e);
  }
});

resgateRouter.get("/bases/:baseId/recursos/:stockId/movimentos", requirePapel("mestre"), (req, res) => {
  const campaignId = cid(req);
  const base = db.select({ id: fireStations.id }).from(fireStations).where(and(
    eq(fireStations.id, req.params.baseId),
    eq(fireStations.campaignId, campaignId),
  )).get();
  if (!base) return erro(res, 404, "base_inexistente");
  const stock = db.select({ id: fireStationStocks.id }).from(fireStationStocks).where(and(
    eq(fireStationStocks.id, req.params.stockId),
    eq(fireStationStocks.campaignId, campaignId),
    eq(fireStationStocks.stationId, base.id),
  )).get();
  if (!stock) return erro(res, 404, "recurso_inexistente");
  const rawLimit = req.query.limite ?? "50";
  if (typeof rawLimit !== "string" || !/^\d+$/.test(rawLimit)) return erro(res, 400, "limite_invalido");
  const limit = Number(rawLimit);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) return erro(res, 400, "limite_invalido");

  const movimentos = db.select().from(fireStationResourceMovements).where(and(
    eq(fireStationResourceMovements.campaignId, campaignId),
    eq(fireStationResourceMovements.stockId, stock.id),
  )).orderBy(desc(fireStationResourceMovements.createdAt), desc(fireStationResourceMovements.id))
    .limit(limit).all();
  res.json({ movimentos });
});


// ---------- RESGATE-5: perfis ambientais e zonas de risco ----------

const perfilLugarIncendioSchema = z.object({
  cargaCombustivel: z.number().int().min(0).max(100),
  resistenciaIgnicao: z.number().int().min(0).max(100),
  geracaoFumaca: z.number().int().min(0).max(5),
  geracaoCalor: z.number().int().min(0).max(5),
  geracaoGases: z.number().int().min(0).max(5),
}).strict();

const perfilRotaIncendioSchema = z.object({
  propagacaoFogo: z.number().int().min(0).max(100),
  propagacaoFumaca: z.number().int().min(0).max(100),
  propagacaoCalor: z.number().int().min(0).max(100),
  propagacaoGases: z.number().int().min(0).max(100),
}).strict();

const intensidadeIncendioSchema = z.object({
  intensidade: z.number().int().min(1).max(5),
  motivo: z.string().trim().min(1).max(300),
}).strict();

const estadoIncendioSchema = z.object({
  status: z.enum(["ativo", "contido", "extinto", "encerrado"]),
  motivo: z.string().trim().min(1).max(300),
}).strict();

resgateRouter.get("/incendios", requirePapel("mestre"), (req, res) => {
  const campaignId = cid(req);
  const rows = db.select().from(fireIncidents).where(
    eq(fireIncidents.campaignId, campaignId),
  ).orderBy(desc(fireIncidents.inicioMundoMs), desc(fireIncidents.id)).limit(100).all();
  res.json({ incendios: rows });
});

resgateRouter.get("/incendios/:incendioId", requirePapel("mestre"), (req, res) => {
  const campaignId = cid(req);
  const incidente = db.select().from(fireIncidents).where(and(
    eq(fireIncidents.id, req.params.incendioId),
    eq(fireIncidents.campaignId, campaignId),
  )).get();
  if (!incidente) return erro(res, 404, "incendio_inexistente");
  const riscos = db.select().from(fireHazards).where(and(
    eq(fireHazards.campaignId, campaignId),
    eq(fireHazards.fireIncidentId, incidente.id),
  )).orderBy(asc(fireHazards.placeId), asc(fireHazards.tipo)).all();
  res.json({ incendio: incidente, riscos });
});

// Perfil de local é explicitamente cadastrado pelo Mestre; sem perfil,
// o local não propaga fogo nem produz fumaça/calor/gases.
resgateRouter.put("/lugares/:placeId/perfil-incendio", requirePapel("mestre"), (req, res) => {
  const parsed = perfilLugarIncendioSchema.safeParse(req.body ?? {});
  if (!parsed.success) return erro(res, 400, "dados_invalidos");
  const d = parsed.data;
  const campaignId = cid(req);
  try {
    const perfil = db.transaction((tx) => {
      const place = tx.select({ id: worldPlaces.id }).from(worldPlaces).where(and(
        eq(worldPlaces.id, req.params.placeId),
        eq(worldPlaces.campaignId, campaignId),
        eq(worldPlaces.arquivado, false),
      )).get();
      if (!place) falhar(404, "lugar_inexistente");

      const atual = tx.select().from(firePlaceProfiles).where(and(
        eq(firePlaceProfiles.campaignId, campaignId),
        eq(firePlaceProfiles.placeId, place.id),
      )).get();
      if (atual) {
        tx.update(firePlaceProfiles).set({ ...d, updatedAt: new Date() })
          .where(eq(firePlaceProfiles.id, atual.id)).run();
      } else {
        tx.insert(firePlaceProfiles).values({
          id: randomUUID(), campaignId, placeId: place.id,
          ...d, data: {}, createdAt: new Date(), updatedAt: new Date(),
        }).run();
      }
      auditar(tx, req, campaignId, "resgate.perfil_incendio.lugar", {
        placeId: place.id, ...d,
      });
      return tx.select().from(firePlaceProfiles).where(and(
        eq(firePlaceProfiles.campaignId, campaignId),
        eq(firePlaceProfiles.placeId, place.id),
      )).get()!;
    });
    res.json({ perfil });
  } catch (e) {
    responderFalha(res, e);
  }
});

resgateRouter.get("/lugares/:placeId/perfil-incendio", requirePapel("mestre"), (req, res) => {
  const campaignId = cid(req);
  const place = db.select({ id: worldPlaces.id }).from(worldPlaces).where(and(
    eq(worldPlaces.id, req.params.placeId),
    eq(worldPlaces.campaignId, campaignId),
  )).get();
  if (!place) return erro(res, 404, "lugar_inexistente");
  const perfil = db.select().from(firePlaceProfiles).where(and(
    eq(firePlaceProfiles.campaignId, campaignId),
    eq(firePlaceProfiles.placeId, place.id),
  )).get();
  res.json({ perfil: perfil ?? null });
});

// A rota física já precisa existir no grafo. Apenas suas características
// de transmissão são configuradas aqui; geometria não interfere no cálculo.
resgateRouter.put("/rotas/:routeId/perfil-incendio", requirePapel("mestre"), (req, res) => {
  const parsed = perfilRotaIncendioSchema.safeParse(req.body ?? {});
  if (!parsed.success) return erro(res, 400, "dados_invalidos");
  const d = parsed.data;
  const campaignId = cid(req);
  try {
    const perfil = db.transaction((tx) => {
      const route = tx.select({ id: worldRoutes.id }).from(worldRoutes).where(and(
        eq(worldRoutes.id, req.params.routeId),
        eq(worldRoutes.campaignId, campaignId),
        eq(worldRoutes.arquivado, false),
      )).get();
      if (!route) falhar(404, "rota_inexistente");

      const atual = tx.select().from(fireRouteProfiles).where(and(
        eq(fireRouteProfiles.campaignId, campaignId),
        eq(fireRouteProfiles.routeId, route.id),
      )).get();
      if (atual) {
        tx.update(fireRouteProfiles).set({ ...d, updatedAt: new Date() })
          .where(eq(fireRouteProfiles.id, atual.id)).run();
      } else {
        tx.insert(fireRouteProfiles).values({
          id: randomUUID(), campaignId, routeId: route.id,
          ...d, data: {}, createdAt: new Date(), updatedAt: new Date(),
        }).run();
      }
      auditar(tx, req, campaignId, "resgate.perfil_incendio.rota", {
        routeId: route.id, ...d,
      });
      return tx.select().from(fireRouteProfiles).where(and(
        eq(fireRouteProfiles.campaignId, campaignId),
        eq(fireRouteProfiles.routeId, route.id),
      )).get()!;
    });
    res.json({ perfil });
  } catch (e) {
    responderFalha(res, e);
  }
});

resgateRouter.get("/rotas/:routeId/perfil-incendio", requirePapel("mestre"), (req, res) => {
  const campaignId = cid(req);
  const route = db.select({ id: worldRoutes.id }).from(worldRoutes).where(and(
    eq(worldRoutes.id, req.params.routeId),
    eq(worldRoutes.campaignId, campaignId),
  )).get();
  if (!route) return erro(res, 404, "rota_inexistente");
  const perfil = db.select().from(fireRouteProfiles).where(and(
    eq(fireRouteProfiles.campaignId, campaignId),
    eq(fireRouteProfiles.routeId, route.id),
  )).get();
  res.json({ perfil: perfil ?? null });
});

resgateRouter.patch("/incendios/:incendioId/intensidade", requirePapel("mestre"), (req, res) => {
  const parsed = intensidadeIncendioSchema.safeParse(req.body ?? {});
  if (!parsed.success) return erro(res, 400, "dados_invalidos");
  const d = parsed.data;
  const campaignId = cid(req);
  try {
    db.transaction((tx) => {
      const incidente = tx.select().from(fireIncidents).where(and(
        eq(fireIncidents.id, req.params.incendioId),
        eq(fireIncidents.campaignId, campaignId),
      )).get();
      if (!incidente) falhar(404, "incendio_inexistente");
      if (incidente.status !== "ativo") falhar(409, "incendio_nao_ativo");
      const data = (incidente.data ?? {}) as Record<string, unknown>;
      tx.update(fireIncidents).set({
        intensidade: d.intensidade,
        data: { ...data, ajusteIntensidade: { motivo: d.motivo, mundoMs: mundoAgoraNaTx(tx, campaignId) } },
        updatedAt: new Date(),
      }).where(eq(fireIncidents.id, incidente.id)).run();
      const foco = tx.select().from(fireHazards).where(and(
        eq(fireHazards.campaignId, campaignId),
        eq(fireHazards.fireIncidentId, incidente.id),
        eq(fireHazards.placeId, incidente.placeId),
        eq(fireHazards.tipo, "fogo"),
      )).get();
      if (foco) {
        tx.update(fireHazards).set({
          nivel: d.intensidade, updatedAt: new Date(),
        }).where(eq(fireHazards.id, foco.id)).run();
      }
      auditar(tx, req, campaignId, "resgate.incendio.intensidade", {
        incendioId: incidente.id, antes: incidente.intensidade,
        depois: d.intensidade, motivo: d.motivo,
      });
    });
    res.json({ ok: true });
  } catch (e) {
    responderFalha(res, e);
  }
});

resgateRouter.patch("/incendios/:incendioId/status", requirePapel("mestre"), (req, res) => {
  const parsed = estadoIncendioSchema.safeParse(req.body ?? {});
  if (!parsed.success) return erro(res, 400, "dados_invalidos");
  const d = parsed.data;
  const campaignId = cid(req);
  try {
    db.transaction((tx) => {
      const incidente = tx.select().from(fireIncidents).where(and(
        eq(fireIncidents.id, req.params.incendioId),
        eq(fireIncidents.campaignId, campaignId),
      )).get();
      if (!incidente) falhar(404, "incendio_inexistente");
      if (["extinto", "encerrado"].includes(incidente.status) && d.status === "ativo") {
        falhar(409, "incendio_terminal");
      }
      const mundoMs = mundoAgoraNaTx(tx, campaignId);
      const data = (incidente.data ?? {}) as Record<string, unknown>;
      tx.update(fireIncidents).set({
        status: d.status,
        fimMundoMs: d.status === "extinto" || d.status === "encerrado"
          ? (incidente.fimMundoMs ?? mundoMs)
          : null,
        data: { ...data, ultimaTransicao: { status: d.status, motivo: d.motivo, mundoMs } },
        updatedAt: new Date(),
      }).where(eq(fireIncidents.id, incidente.id)).run();
      auditar(tx, req, campaignId, "resgate.incendio.status", {
        incendioId: incidente.id, antes: incidente.status,
        depois: d.status, motivo: d.motivo,
      });
    });
    res.json({ ok: true });
  } catch (e) {
    responderFalha(res, e);
  }
});



// ---------- RESGATE-6: ações táticas e consumo de água ----------

const operacaoIncendioSchema = z.object({
  dispatchId: z.string().trim().min(1).max(200),
  placeId: z.string().trim().min(1).max(200).optional(),
  acao: z.enum(["combater", "resfriar", "ventilar", "buscar", "isolar", "conter", "rescaldo"]),
  resultado: z.enum(["sucesso", "parcial", "falha", "impossivel"]),
  motivo: z.string().trim().min(1).max(500),
  waterLitros: z.number().finite().min(0).max(10000)
    .refine((n) => Math.abs(n - Number(n.toFixed(3))) < 1e-9, "precisao_maxima_3_casas")
    .default(0),
  requestId: z.string().trim().min(8).max(100),
}).strict();

resgateRouter.get("/incendios/:incendioId/operacoes", requirePapel("mestre"), (req, res) => {
  const campaignId = cid(req);
  const incidente = db.select({ id: fireIncidents.id }).from(fireIncidents).where(and(
    eq(fireIncidents.id, req.params.incendioId),
    eq(fireIncidents.campaignId, campaignId),
  )).get();
  if (!incidente) return erro(res, 404, "incendio_inexistente");

  const operacoes = db.select().from(fireOperations).where(and(
    eq(fireOperations.campaignId, campaignId),
    eq(fireOperations.fireIncidentId, incidente.id),
  )).orderBy(asc(fireOperations.createdAt), asc(fireOperations.id)).all();
  res.json({ operacoes });
});

resgateRouter.post("/incendios/:incendioId/operacoes", requirePapel("mestre"), (req, res) => {
  const parsed = operacaoIncendioSchema.safeParse(req.body ?? {});
  if (!parsed.success) return erro(res, 400, "dados_invalidos");
  const d = parsed.data;
  const campaignId = cid(req);
  try {
    const out = db.transaction((tx) => {
      const incidente = tx.select().from(fireIncidents).where(and(
        eq(fireIncidents.id, req.params.incendioId),
        eq(fireIncidents.campaignId, campaignId),
      )).get();
      if (!incidente) falhar(404, "incendio_inexistente");
      const resultado = executarOperacaoIncendioNaTx(tx, {
        campaignId,
        actorId: req.usuario!.id,
        incidentId: incidente.id,
        dispatchId: d.dispatchId,
        placeId: d.placeId ?? incidente.placeId,
        acao: d.acao,
        resultado: d.resultado,
        motivo: d.motivo,
        waterLitros: d.waterLitros,
        requestId: d.requestId,
        mundoMs: mundoAgoraNaTx(tx, campaignId),
      });
      if (!resultado.replay) {
        auditar(tx, req, campaignId, "resgate.incendio.operacao", {
          incendioId: incidente.id,
          operacaoId: resultado.operacao.id,
          despachoId: d.dispatchId,
          lugarId: d.placeId ?? incidente.placeId,
          acao: d.acao,
          resultado: d.resultado,
          aguaLitros: d.waterLitros,
          motivo: d.motivo,
        });
      }
      return resultado;
    });
    res.status(out.replay ? 200 : 201).json({
      operacao: out.operacao,
      replay: out.replay,
    });
  } catch (e) {
    responderFalha(res, e);
  }
});

