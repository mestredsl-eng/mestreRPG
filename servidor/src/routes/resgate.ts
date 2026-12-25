import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { createHash, randomUUID } from "node:crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  auditLogs, characters, companies, employments, fireStationCrew, fireStations,
  memberships, territories, worldPlaces,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";
import { mundoAgoraNaTx } from "../lib/relogio-mundo.js";
import { morteVigente } from "../lib/morte.js";
import type { Tx } from "../lib/folha.js";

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

function validarPersonagemDaEquipe(character: typeof characters.$inferSelect): void {
  if (character.status !== "aprovada" && character.status !== "reaberta") {
    falhar(422, "personagem_nao_aprovado");
  }
  const dados = character.data && typeof character.data === "object" && !Array.isArray(character.data)
    ? character.data as Record<string, unknown> : {};
  if (morteVigente(dados)) falhar(409, "personagem_morto");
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
        if (company.category?.toLocaleLowerCase("pt-BR") !== "bombeiros" && config.app_bombeiros !== true) {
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
      tx.update(fireStations).set({
        status: statusNovo,
        coberturaTerritorios: d.coberturaTerritorios ?? base.coberturaTerritorios,
        updatedAt: new Date(),
      }).where(eq(fireStations.id, base.id)).run();
      if (statusNovo === "extinto" && base.status !== "extinto") {
        const fimMundoMs = mundoAgoraNaTx(tx, campaignId);
        tx.update(fireStationCrew).set({
          status: "desligado", fimMundoMs, updatedAt: new Date(),
        }).where(and(
          eq(fireStationCrew.campaignId, campaignId),
          eq(fireStationCrew.stationId, base.id),
          eq(fireStationCrew.status, "ativo"),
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

      if (base.status !== "ativo") falhar(409, "base_indisponivel");

      const character = tx.select().from(characters).where(and(
        eq(characters.id, d.characterId),
        eq(characters.campaignId, campaignId),
      )).get();
      if (!character) falhar(404, "personagem_inexistente");
      validarPersonagemDaEquipe(character);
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

      const base = tx.select().from(fireStations).where(and(
        eq(fireStations.id, atual.stationId),
        eq(fireStations.campaignId, campaignId),
      )).get();
      if (!base) falhar(404, "base_inexistente");
      const novoStatus = d.status ?? atual.status;
      const novaEscala = d.escala ?? (atual.escala as EscalaEquipe);
      if (novoStatus === "ativo") {
        if (base.status !== "ativo") falhar(409, "base_indisponivel");
        const character = tx.select().from(characters).where(and(
          eq(characters.id, atual.characterId),
          eq(characters.campaignId, campaignId),
        )).get();
        if (!character) falhar(404, "personagem_inexistente");
        validarPersonagemDaEquipe(character);
        if (!character.isNpc) {
          if (!character.membershipId) falhar(403, "membership_inativa");
          const membership = tx.select({ id: memberships.id }).from(memberships).where(and(
            eq(memberships.id, character.membershipId),
            eq(memberships.campaignId, campaignId),
            eq(memberships.status, "ativo"),
          )).get();
          if (!membership) falhar(403, "membership_inativa");
        }
        verificarSobreposicao(tx, campaignId, atual.characterId, novaEscala, atual.id);
        if (atual.employmentId) {
          const emprego = tx.select().from(employments).where(and(
            eq(employments.id, atual.employmentId),
            eq(employments.campaignId, campaignId),
          )).get();
          if (!emprego || emprego.status !== "ativo" ||
              emprego.characterId !== atual.characterId || emprego.companyId !== base.companyId) {
            falhar(409, "vinculo_empregaticio_incompativel");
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

