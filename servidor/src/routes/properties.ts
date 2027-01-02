// P2 civil/território/imóveis (1.1.3, #411 — GO Dono 7333984114,
// contrato TG 7333843506, migration 0073). Imóvel = registro público
// territorial com titularidade XOR personagem|empresa (CHECK DDL).
// Esta rota registra título, ocupação e locação manual; não movimenta caixa.
//
// Pagamento NÃO acopla à mutação de título: compra/aluguel são pernas
// money_transactions kind='imovel_compra'/'imovel_aluguel'. O heartbeat
// liquida locações NPC já existentes em npc-aluguel.ts, sob opt-in
// financeiro explícito e usando o mesmo ledger canônico.
//
// refs fracas territory_id/world_place_id validadas na escrita
// (mesma campanha; place arquivado rejeita) — SEM FK física.
// Eventos: imovel.* → civil_registry_events PÚBLICA (cartório) +
// audit_logs em toda mutação. Idempotência requestId+payloadHash.
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  auditLogs, characters, companies, companyManagers, memberships,
  properties, propertyRequests, territories, worldPlaces,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { getMembership, requirePapel, type MembershipInfo } from "../lib/permissoes.js";
import { registrarEventoCivil } from "../lib/civil-organs.js";
import { calcularVisibilidadeLocalizacoesInstalacaoNaTx } from "../lib/instalacoes-experimentais.js";
import { checarZoneamentoNaTx } from "../lib/zoneamento.js";

const db = getDb();
export const propertiesRouter = Router({ mergeParams: true });
propertiesRouter.use(requireAuth);
// GET é leitura de membro da campanha; mutações têm gate fino por rota.
propertiesRouter.use(requirePapel("mestre", "jogador"));

const campanhaId = (req: Request) => req.params.campaignId as string;
const erro = (res: Response, status: number, corpo: unknown) => res.status(status).json(corpo);

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type PropRow = typeof properties.$inferSelect;

function auditNaTx(tx: Tx, actorId: string | undefined, cid: string, action: string, detail: unknown) {
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: actorId ?? null, campaignId: cid,
    guildId: null, action, detail: detail ?? null, createdAt: new Date(),
  }).run();
}

const TIPOS_IMOVEL = ["casa", "apartamento", "terreno", "comercial", "rural", "outro"] as const;
const PERIODOS_ALUGUEL = ["mensal", "semanal", "anual", "unico"] as const;

const createSchema = z.object({
  tipo: z.enum(TIPOS_IMOVEL),
  descricao: z.string().max(2000).optional(),
  enderecoLivre: z.string().max(300).optional(),
  valorCents: z.number().int().nonnegative().nullable().optional(),
  territoryId: z.string().min(1).optional(),
  worldPlaceId: z.string().min(1).optional(),
  characterId: z.string().min(1).optional(),
  companyId: z.string().min(1).optional(),
  requestId: z.string().trim().min(1).max(100).optional(),
});
const transferirSchema = z.object({
  characterId: z.string().min(1).optional(),
  companyId: z.string().min(1).optional(),
  requestId: z.string().trim().min(1).max(100).optional(),
});
const locarSchema = z.object({
  occupantCharacterId: z.string().min(1),
  aluguelCents: z.number().int().nonnegative(),
  aluguelPeriodicidade: z.enum(PERIODOS_ALUGUEL),
  requestId: z.string().trim().min(1).max(100).optional(),
});
const desocuparSchema = z.object({
  requestId: z.string().trim().min(1).max(100).optional(),
});
// #286 (regra Dono 7394306776): moradia ≠ titularidade ≠ locação —
// vínculo geral de morador em characters.residence_property_id.
const morarSchema = z.object({
  characterId: z.string().min(1),
  requestId: z.string().trim().min(1).max(100).optional(),
});
const moradorSairSchema = z.object({
  characterId: z.string().min(1),
  requestId: z.string().trim().min(1).max(100).optional(),
});

function hashImovel(atorMembershipId: string, partes: Record<string, unknown>): string {
  return createHash("sha256")
    .update(JSON.stringify({ ator: atorMembershipId, ...partes }))
    .digest("hex");
}

/** Projeção pública do registro: valor de mercado e endereço livre só
 *  para titular (personagem dono ou gestor da empresa dona) e mestre —
 *  registro imobiliário é público, preço/Endereço são restritos
 *  (contrato §2 + adjudicação do corte). */
export function projetarPropriedade(p: PropRow, veRestrito: boolean, ocultarLocalizacao = false, compartimentada = false, enderecoPorAcl = false) {
  return {
    id: p.id,
    campaignId: p.campaignId,
    // IDs cartográficos permanecem internos mesmo para quem recebeu o grant
    // textual de localização; o mapa usa o serviço canônico de percepção.
    territoryId: compartimentada ? null : p.territoryId,
    worldPlaceId: compartimentada ? null : p.worldPlaceId,
    tipo: p.tipo,
    descricao: compartimentada ? null : ocultarLocalizacao ? null : p.descricao,
    status: p.status,
    // Ocupantes não são liberados pelo grant de localização.
    occupantCharacterId: compartimentada ? null : ocultarLocalizacao ? null : p.occupantCharacterId,
    aluguelCents: p.aluguelCents,
    aluguelPeriodicidade: p.aluguelPeriodicidade,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    // TG P3-1 (#468): titular é dado público do registro imobiliário —
    // visível a todo membro; SÓ valor/endereço são restritos (§2:
    // "registro público, preço restrito").
    characterId: p.characterId,
    companyId: p.companyId,
    valorCents: veRestrito ? p.valorCents : null,
    // O grant EXP-1 de localização libera somente o endereço, nunca o valor do imóvel.
    enderecoLivre: !ocultarLocalizacao && (veRestrito || enderecoPorAcl) ? p.enderecoLivre : null,
  };
}

/** Usuário vê campos restritos do imóvel? mestre, personagem titular
 *  (membership dona do characterId) ou gestor da empresa titular. */
async function veRestritoImovel(cid: string, p: PropRow, membership: MembershipInfo): Promise<boolean> {
  if (membership.role === "mestre") return true;
  if (p.characterId) {
    const [c] = await db.select({ id: characters.id }).from(characters)
      .where(and(eq(characters.id, p.characterId), eq(characters.campaignId, cid),
        eq(characters.membershipId, membership.id))).limit(1).all();
    if (c) return true;
  }
  if (p.companyId) {
    const [gm] = await db.select({ id: companyManagers.id }).from(companyManagers)
      .where(and(eq(companyManagers.companyId, p.companyId), eq(companyManagers.membershipId, membership.id))).limit(1).all();
    if (gm) return true;
  }
  return false;
}

/** Gate de mutação (transferir/locar/desocupar): mestre, titular
 *  personagem (membership dona) ou gestor da empresa titular —
 *  mesmo critério acessoEmpresa F6b, escopo fechado por empresa. */
async function acessoImovel(
  cid: string, p: PropRow, membership: MembershipInfo,
): Promise<boolean> {
  if (membership.role === "mestre") return true;
  if (p.characterId) {
    const [c] = await db.select({ id: characters.id }).from(characters)
      .where(and(eq(characters.id, p.characterId), eq(characters.campaignId, cid),
        eq(characters.membershipId, membership.id))).limit(1).all();
    if (c) return true;
  }
  if (p.companyId) {
    const [gm] = await db.select({ id: companyManagers.id }).from(companyManagers)
      .where(and(eq(companyManagers.companyId, p.companyId), eq(companyManagers.membershipId, membership.id))).limit(1).all();
    if (gm) return true;
  }
  return false;
}

/** Revalidação NaTx do acesso — TOCTOU: ownership/membership conferidos
 *  de novo dentro da tx da mutação. */
function acessoImovelNaTx(tx: Tx, cid: string, p: PropRow, membershipId: string, isMestre: boolean): boolean {
  if (isMestre) return true;
  if (p.characterId) {
    const [c] = tx.select({ id: characters.id }).from(characters)
      .where(and(eq(characters.id, p.characterId), eq(characters.campaignId, cid),
        eq(characters.membershipId, membershipId))).limit(1).all();
    if (c) return true;
  }
  if (p.companyId) {
    const [gm] = tx.select({ id: companyManagers.id }).from(companyManagers)
      .where(and(eq(companyManagers.companyId, p.companyId), eq(companyManagers.membershipId, membershipId))).limit(1).all();
    if (gm) return true;
  }
  return false;
}

async function imovelDaCampanha(id: string, cid: string): Promise<PropRow | null> {
  const [p] = await db.select().from(properties)
    .where(and(eq(properties.id, id), eq(properties.campaignId, cid))).limit(1).all();
  return p ?? null;
}

function visibilidadeLocalizacoes(cid: string, membership: MembershipInfo) {
  return db.transaction((tx) => calcularVisibilidadeLocalizacoesInstalacaoNaTx(tx, {
    campaignId: cid, membershipId: membership.id, role: membership.role,
  }));
}

function localizacaoOculta(p: PropRow, visibilidade: ReturnType<typeof visibilidadeLocalizacoes>) {
  return visibilidade.protectedPropertyIds.has(p.id) && !visibilidade.visiblePropertyIds.has(p.id);
}

async function projetarImovelParaMembro(cid: string, p: PropRow, membership: MembershipInfo) {
  const [veRestrito, visibilidade] = await Promise.all([
    veRestritoImovel(cid, p, membership),
    Promise.resolve(visibilidadeLocalizacoes(cid, membership)),
  ]);
  const compartimentada = membership.role !== "mestre" && visibilidade.protectedPropertyIds.has(p.id);
  const enderecoPorAcl = compartimentada && visibilidade.visiblePropertyIds.has(p.id);
  return projetarPropriedade(p, veRestrito, localizacaoOculta(p, visibilidade), compartimentada, enderecoPorAcl);
}

/** Valida refs fracas na escrita: territory existe na campanha;
 *  world_place existe na campanha e não está arquivado. */
function validarRefsNaTx(tx: Tx, cid: string, territoryId?: string, worldPlaceId?: string): string | null {
  if (territoryId) {
    const [t] = tx.select({ id: territories.id }).from(territories)
      .where(and(eq(territories.id, territoryId), eq(territories.campaignId, cid))).limit(1).all();
    if (!t) return "territorio_inexistente";
  }
  if (worldPlaceId) {
    const [w] = tx.select({ id: worldPlaces.id, arquivado: worldPlaces.arquivado }).from(worldPlaces)
      .where(and(eq(worldPlaces.id, worldPlaceId), eq(worldPlaces.campaignId, cid))).limit(1).all();
    if (!w) return "lugar_inexistente";
    if (w.arquivado) return "lugar_arquivado";
  }
  return null;
}

// ---------- Idempotência por operação (TG 7335234514 / INTER 7334642114)
// property_requests: PK (campaign_id, request_id) cobre create E as 3
// mutações — o slot único na linha só lembrava a última mutação e um
// retry de operação superada re-executava intent velho na trilha.
type ReqRow = typeof propertyRequests.$inferSelect;
function pedidoImovelNaTx(
  tx: Tx, cid: string, requestId: string | undefined, payloadHash: string | null,
): ReqRow | null {
  if (!requestId) return null;
  const [row] = tx.select().from(propertyRequests)
    .where(and(eq(propertyRequests.campaignId, cid),
      eq(propertyRequests.requestId, requestId))).limit(1).all();
  if (!row) return null;
  if (row.payloadHash !== payloadHash) throw new Error("requestid_divergente");
  return row; // replay — propertyId gravado na operação original
}
function gravarPedidoImovelNaTx(
  tx: Tx, cid: string, requestId: string | undefined,
  propertyId: string, op: string, payloadHash: string | null,
) {
  if (!requestId) return;
  tx.insert(propertyRequests).values({
    campaignId: cid, requestId, propertyId, op,
    payloadHash: payloadHash ?? "", createdAt: new Date(),
  }).run();
}

// ---------- POST / — registro (mestre-only) ----------
propertiesRouter.post("/", requirePapel("mestre"), async (req, res) => {
  const cid = campanhaId(req);
  const parsed = createSchema.safeParse(req.body ?? {});
  if (!parsed.success) return erro(res, 400, { erro: "payload_invalido", detalhes: parsed.error.issues });
  const d = parsed.data;
  const titularCount = [d.characterId, d.companyId].filter(Boolean).length;
  if (titularCount !== 1) return erro(res, 400, { erro: "titular_obrigatorio" });

  const membership = await getMembership(cid, req.usuario!.id);
  if (!membership || membership.status !== "ativo") return erro(res, 403, { erro: "Sem permissão" });

  const payloadHash = d.requestId
    ? hashImovel(membership.id, { tipo: d.tipo, descricao: d.descricao ?? null,
        enderecoLivre: d.enderecoLivre ?? null, valorCents: d.valorCents ?? null,
        territoryId: d.territoryId ?? null, worldPlaceId: d.worldPlaceId ?? null,
        characterId: d.characterId ?? null, companyId: d.companyId ?? null })
    : null;

  try {
    const r = db.transaction((tx) => {
      if (d.requestId) {
        const replay = pedidoImovelNaTx(tx, cid, d.requestId, payloadHash);
        if (replay) return { id: replay.propertyId, replay: true };
      }
      // Titular personagem: existe na campanha. Titular empresa: existe
      // na campanha. Validação NaTx — refs não podem vazar cross-campaign.
      if (d.characterId) {
        const [c] = tx.select({ id: characters.id }).from(characters)
          .where(and(eq(characters.id, d.characterId), eq(characters.campaignId, cid))).limit(1).all();
        if (!c) throw new Error("personagem_inexistente");
      }
      if (d.companyId) {
        const [e] = tx.select({ id: companies.id }).from(companies)
          .where(and(eq(companies.id, d.companyId), eq(companies.campaignId, cid))).limit(1).all();
        if (!e) throw new Error("empresa_inexistente");
      }
      const refErro = validarRefsNaTx(tx, cid, d.territoryId, d.worldPlaceId);
      if (refErro) throw new Error(refErro);
      // C-Z1 (#411): zoneamento do território — regra violada →
      // 422 zoneamento_invalido com motivo (uso do imóvel = tipo).
      if (d.territoryId) {
        const zona = checarZoneamentoNaTx(tx, cid, d.territoryId, { uso: d.tipo });
        if (!zona.ok) {
          throw Object.assign(new Error("zoneamento_invalido"), { status: 422, motivo: zona.motivo });
        }
      }

      const id = crypto.randomUUID();
      const agora = new Date();
      tx.insert(properties).values({
        id, campaignId: cid,
        territoryId: d.territoryId ?? null, worldPlaceId: d.worldPlaceId ?? null,
        tipo: d.tipo, descricao: d.descricao ?? null,
        enderecoLivre: d.enderecoLivre ?? null, valorCents: d.valorCents ?? null,
        characterId: d.characterId ?? null, companyId: d.companyId ?? null,
        occupantCharacterId: null, aluguelCents: null, aluguelPeriodicidade: null,
        status: "disponivel",
        createdAt: agora, updatedAt: agora,
      }).run();
      registrarEventoCivil(tx, {
        campaignId: cid, atorId: req.usuario!.id,
        characterId: d.characterId ?? null,
        acao: "imovel.registrar", entidade: "property", entidadeId: id,
        depois: { tipo: d.tipo, territoryId: d.territoryId ?? null,
          worldPlaceId: d.worldPlaceId ?? null,
          characterId: d.characterId ?? null, companyId: d.companyId ?? null },
      });
      auditNaTx(tx, req.usuario!.id, cid, "imovel.registrado",
        { propertyId: id, tipo: d.tipo, characterId: d.characterId ?? null, companyId: d.companyId ?? null });
      gravarPedidoImovelNaTx(tx, cid, d.requestId, id, "registrar", payloadHash);
      return { id, replay: false };
    });
    res.status(r.replay ? 200 : 201).json({ propriedade: await imovelDaCampanha(r.id, cid) });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "requestid_divergente") return erro(res, 409, { erro: "requestid_divergente" });
    if (msg === "personagem_inexistente" || msg === "empresa_inexistente")
      return erro(res, 404, { erro: msg });
    if (["territorio_inexistente", "lugar_inexistente", "lugar_arquivado"].includes(msg))
      return erro(res, 400, { erro: msg });
    // C-Z1: zoneamento_invalido carrega o motivo da regra violada.
    if (msg === "zoneamento_invalido") {
      const motivo = (e as { motivo?: string }).motivo;
      return erro(res, 422, { erro: msg, ...(motivo ? { motivo } : {}) });
    }
    if (msg.includes("properties_titular_unico") || msg.includes("UNIQUE"))
      return erro(res, 409, { erro: "conflito_unicidade" });
    throw e;
  }
});

// ---------- GET / — registro público, campos restritos por papel ----------
propertiesRouter.get("/", async (req, res) => {
  const cid = campanhaId(req);
  const membership = await getMembership(cid, req.usuario!.id);
  if (!membership || membership.status !== "ativo") return erro(res, 403, { erro: "Sem permissão" });
  const rows = await db.select().from(properties)
    .where(eq(properties.campaignId, cid)).all();
  // Moradores (#286): personagens com residence_property_id apontando
  // para o imóvel — registro público como occupant_character_id.
  const moradoresRows = rows.length
    ? await db.select({ id: characters.id, name: characters.name,
        isNpc: characters.isNpc, residencePropertyId: characters.residencePropertyId })
        .from(characters)
        .where(and(eq(characters.campaignId, cid),
          sql`${characters.residencePropertyId} IS NOT NULL`)).all()
    : [];
  const moradoresPorProp = new Map<string, { id: string; name: string; isNpc: boolean }[]>();
  for (const m of moradoresRows) {
    if (!m.residencePropertyId) continue;
    const arr = moradoresPorProp.get(m.residencePropertyId) ?? [];
    arr.push({ id: m.id, name: m.name, isNpc: m.isNpc });
    moradoresPorProp.set(m.residencePropertyId, arr);
  }
  // A ACL EXP-1 prevalece sobre o registro imobiliário público: endereço,
  // vínculo cartográfico, descrição e ocupantes ficam ocultos sem grant
  // explícito de localização, inclusive para titular/gestor do imóvel.
  const visibilidade = visibilidadeLocalizacoes(cid, membership);
  const rowsVisiveis = rows.filter((p) => !localizacaoOculta(p, visibilidade));
  const out = await Promise.all(rowsVisiveis.map(async (p) => {
    const compartimentada = membership.role !== "mestre" && visibilidade.protectedPropertyIds.has(p.id);
    return {
      ...projetarPropriedade(p, await veRestritoImovel(cid, p, membership), false, compartimentada,
        compartimentada && visibilidade.visiblePropertyIds.has(p.id)),
      moradores: compartimentada ? [] : moradoresPorProp.get(p.id) ?? [],
    };
  }));
  res.json({ propriedades: out });
});

// ---------- GET /moradia/:characterId — moradia do personagem ----------
propertiesRouter.get("/moradia/:characterId", async (req, res) => {
  const cid = campanhaId(req);
  const membership = await getMembership(cid, req.usuario!.id);
  if (!membership || membership.status !== "ativo") return erro(res, 403, { erro: "Sem permissão" });
  const [ch] = await db.select({ id: characters.id, residencePropertyId: characters.residencePropertyId })
    .from(characters)
    .where(and(eq(characters.id, req.params.characterId), eq(characters.campaignId, cid))).limit(1).all();
  if (!ch) return erro(res, 404, { erro: "personagem_inexistente" });
  if (!ch.residencePropertyId) return res.json({ moradia: null });
  const p = await imovelDaCampanha(ch.residencePropertyId, cid);
  if (!p) return res.json({ moradia: null }); // ref fraca órfã (restore fail-closed impede, mas leitura não quebra)
  const visibilidade = visibilidadeLocalizacoes(cid, membership);
  if (localizacaoOculta(p, visibilidade)) return res.json({ moradia: null });
  const veRestrito = await veRestritoImovel(cid, p, membership);
  const compartimentada = membership.role !== "mestre" && visibilidade.protectedPropertyIds.has(p.id);
  res.json({ moradia: { ...projetarPropriedade(p, veRestrito, false, compartimentada,
    compartimentada && visibilidade.visiblePropertyIds.has(p.id)),
    moradores: compartimentada ? [] : (await db.select({ id: characters.id, name: characters.name, isNpc: characters.isNpc })
      .from(characters)
      .where(and(eq(characters.campaignId, cid), eq(characters.residencePropertyId, p.id))).all()) } });
});

// ---------- helpers das mutações ----------
async function carregarMutacao(
  req: Request, res: Response, schema: z.ZodTypeAny,
): Promise<{ cid: string; p: PropRow; membership: MembershipInfo; d: any } | null> {
  const cid = campanhaId(req);
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) { erro(res, 400, { erro: "payload_invalido", detalhes: parsed.error.issues }); return null; }
  const p = await imovelDaCampanha(req.params.id, cid);
  if (!p) { erro(res, 404, { erro: "Imóvel não encontrado" }); return null; }
  const membership = await getMembership(cid, req.usuario!.id);
  if (!membership || membership.status !== "ativo") { erro(res, 403, { erro: "Sem permissão" }); return null; }
  if (localizacaoOculta(p, visibilidadeLocalizacoes(cid, membership))) {
    erro(res, 404, { erro: "Imóvel não encontrado" }); return null;
  }
  if (!(await acessoImovel(cid, p, membership))) { erro(res, 403, { erro: "Sem permissão sobre este imóvel" }); return null; }
  return { cid, p, membership, d: parsed.data };
}

// ---------- POST /:id/transferir — CAS anti-dupla-venda ----------
propertiesRouter.post("/:id/transferir", async (req, res) => {
  const ctx = await carregarMutacao(req, res, transferirSchema);
  if (!ctx) return;
  const { cid, p, membership, d } = ctx;
  const novoChar = d.characterId ?? null, novoComp = d.companyId ?? null;
  if ([novoChar, novoComp].filter(Boolean).length !== 1)
    return erro(res, 400, { erro: "titular_obrigatorio" });

  const payloadHash = d.requestId
    ? hashImovel(membership.id, { op: "transferir", propertyId: p.id,
        characterId: novoChar, companyId: novoComp })
    : null;

  try {
    const r = db.transaction((tx) => {
      const atual = tx.select().from(properties)
        .where(and(eq(properties.id, p.id), eq(properties.campaignId, cid))).get()!;
      const replay = pedidoImovelNaTx(tx, cid, d.requestId, payloadHash);
      if (replay) return { id: replay.propertyId, replay: true };
      // Novo titular válido na campanha.
      if (novoChar) {
        const [c] = tx.select({ id: characters.id }).from(characters)
          .where(and(eq(characters.id, novoChar), eq(characters.campaignId, cid))).limit(1).all();
        if (!c) throw new Error("personagem_inexistente");
      }
      if (novoComp) {
        const [e] = tx.select({ id: companies.id }).from(companies)
          .where(and(eq(companies.id, novoComp), eq(companies.campaignId, cid))).limit(1).all();
        if (!e) throw new Error("empresa_inexistente");
      }
      // Revalidação TOCTOU do acesso dentro da tx.
      if (!acessoImovelNaTx(tx, cid, atual, membership.id, membership.role === "mestre"))
        throw new Error("sem_permissao");
      // CAS: UPDATE condicionado ao titular do SNAPSHOT autorizado no
      // gate (p), não ao atual relido na tx — se outro transferir
      // comitou no intervalo, changes=0 → 409 (anti-dupla-venda real;
      // comparar com `atual` sempre casaria e a corrida passaria).
      const res2 = tx.run(sql`
        UPDATE properties SET character_id = ${novoChar}, company_id = ${novoComp},
          updated_at = ${Date.now()}
        WHERE id = ${p.id} AND campaign_id = ${cid}
          AND character_id IS ${p.characterId} AND company_id IS ${p.companyId}`);
      if (res2.changes !== 1) throw new Error("propriedade_alterada");
      registrarEventoCivil(tx, {
        campaignId: cid, atorId: req.usuario!.id,
        characterId: novoChar ?? atual.characterId,
        acao: "imovel.transferir", entidade: "property", entidadeId: p.id,
        antes: { characterId: atual.characterId, companyId: atual.companyId },
        depois: { characterId: novoChar, companyId: novoComp },
      });
      auditNaTx(tx, req.usuario!.id, cid, "imovel.transferido",
        { propertyId: p.id, de: { characterId: atual.characterId, companyId: atual.companyId },
          para: { characterId: novoChar, companyId: novoComp } });
      gravarPedidoImovelNaTx(tx, cid, d.requestId, p.id, "transferir", payloadHash);
      return { id: p.id, replay: false };
    });
    const propriedade = await imovelDaCampanha(r.id, cid);
    res.json({ propriedade: propriedade ? await projetarImovelParaMembro(cid, propriedade, membership) : null, replay: r.replay });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "requestid_divergente") return erro(res, 409, { erro: "requestid_divergente" });
    if (msg === "propriedade_alterada") return erro(res, 409, { erro: "propriedade_alterada" });
    if (msg === "sem_permissao") return erro(res, 403, { erro: "Sem permissão sobre este imóvel" });
    if (msg === "personagem_inexistente" || msg === "empresa_inexistente")
      return erro(res, 404, { erro: msg });
    throw e;
  }
});

// ---------- POST /:id/locar ----------
propertiesRouter.post("/:id/locar", async (req, res) => {
  const ctx = await carregarMutacao(req, res, locarSchema);
  if (!ctx) return;
  const { cid, p, membership, d } = ctx;

  const payloadHash = d.requestId
    ? hashImovel(membership.id, { op: "locar", propertyId: p.id,
        occupantCharacterId: d.occupantCharacterId,
        aluguelCents: d.aluguelCents, aluguelPeriodicidade: d.aluguelPeriodicidade })
    : null;

  try {
    const r = db.transaction((tx) => {
      const atual = tx.select().from(properties)
        .where(and(eq(properties.id, p.id), eq(properties.campaignId, cid))).get()!;
      const replay = pedidoImovelNaTx(tx, cid, d.requestId, payloadHash);
      if (replay) return { id: replay.propertyId, replay: true };
      if (atual.status === "alugado") throw new Error("imovel_ja_alugado");
      const [occ] = tx.select({ id: characters.id, status: characters.status }).from(characters)
        .where(and(eq(characters.id, d.occupantCharacterId), eq(characters.campaignId, cid))).limit(1).all();
      if (!occ || occ.status !== "aprovada") throw new Error("locatario_invalido");
      if (!acessoImovelNaTx(tx, cid, atual, membership.id, membership.role === "mestre"))
        throw new Error("sem_permissao");
      tx.update(properties).set({
        occupantCharacterId: d.occupantCharacterId,
        aluguelCents: d.aluguelCents, aluguelPeriodicidade: d.aluguelPeriodicidade,
        status: "alugado",
        updatedAt: new Date(),
      }).where(eq(properties.id, p.id)).run();
      registrarEventoCivil(tx, {
        campaignId: cid, atorId: req.usuario!.id,
        characterId: d.occupantCharacterId,
        acao: "imovel.locar", entidade: "property", entidadeId: p.id,
        antes: { status: atual.status, occupantCharacterId: atual.occupantCharacterId },
        depois: { status: "alugado", occupantCharacterId: d.occupantCharacterId,
          aluguelCents: d.aluguelCents, aluguelPeriodicidade: d.aluguelPeriodicidade },
      });
      auditNaTx(tx, req.usuario!.id, cid, "imovel.alugado",
        { propertyId: p.id, occupantCharacterId: d.occupantCharacterId,
          aluguelCents: d.aluguelCents, aluguelPeriodicidade: d.aluguelPeriodicidade });
      gravarPedidoImovelNaTx(tx, cid, d.requestId, p.id, "locar", payloadHash);
      return { id: p.id, replay: false };
    });
    const propriedade = await imovelDaCampanha(r.id, cid);
    res.json({ propriedade: propriedade ? await projetarImovelParaMembro(cid, propriedade, membership) : null, replay: r.replay });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "requestid_divergente") return erro(res, 409, { erro: "requestid_divergente" });
    if (msg === "imovel_ja_alugado") return erro(res, 409, { erro: "imovel_ja_alugado" });
    if (msg === "locatario_invalido") return erro(res, 400, { erro: "locatario_invalido" });
    if (msg === "sem_permissao") return erro(res, 403, { erro: "Sem permissão sobre este imóvel" });
    throw e;
  }
});

// ---------- POST /:id/desocupar ----------
propertiesRouter.post("/:id/desocupar", async (req, res) => {
  const ctx = await carregarMutacao(req, res, desocuparSchema);
  if (!ctx) return;
  const { cid, p, membership, d } = ctx;

  const payloadHash = d.requestId
    ? hashImovel(membership.id, { op: "desocupar", propertyId: p.id })
    : null;

  try {
    const r = db.transaction((tx) => {
      const atual = tx.select().from(properties)
        .where(and(eq(properties.id, p.id), eq(properties.campaignId, cid))).get()!;
      const replay = pedidoImovelNaTx(tx, cid, d.requestId, payloadHash);
      if (replay) return { id: replay.propertyId, replay: true };
      if (atual.status !== "alugado") throw new Error("imovel_nao_alugado");
      if (!acessoImovelNaTx(tx, cid, atual, membership.id, membership.role === "mestre"))
        throw new Error("sem_permissao");
      // #286: 'ocupado' agora é alcançável — morador (residence_property_id)
      // independe da locação. Ao encerrar a locação, se ainda houver
      // moradores o imóvel fica 'ocupado'; sem moradores, 'disponivel'.
      const restantes = tx.select({ id: characters.id }).from(characters)
        .where(and(eq(characters.campaignId, cid),
          eq(characters.residencePropertyId, p.id))).all().length;
      const novoStatus = restantes > 0 ? "ocupado" : "disponivel";
      tx.update(properties).set({
        occupantCharacterId: null, aluguelCents: null, aluguelPeriodicidade: null,
        status: novoStatus,
        updatedAt: new Date(),
      }).where(eq(properties.id, p.id)).run();
      registrarEventoCivil(tx, {
        campaignId: cid, atorId: req.usuario!.id,
        characterId: atual.occupantCharacterId,
        acao: "imovel.desocupar", entidade: "property", entidadeId: p.id,
        antes: { status: atual.status, occupantCharacterId: atual.occupantCharacterId,
          aluguelCents: atual.aluguelCents, aluguelPeriodicidade: atual.aluguelPeriodicidade },
        depois: { status: novoStatus, occupantCharacterId: null,
          aluguelCents: null, aluguelPeriodicidade: null },
      });
      auditNaTx(tx, req.usuario!.id, cid, "imovel.desocupado",
        { propertyId: p.id, occupantAnterior: atual.occupantCharacterId, status: novoStatus });
      gravarPedidoImovelNaTx(tx, cid, d.requestId, p.id, "desocupar", payloadHash);
      return { id: p.id, replay: false };
    });
    const propriedade = await imovelDaCampanha(r.id, cid);
    res.json({ propriedade: propriedade ? await projetarImovelParaMembro(cid, propriedade, membership) : null, replay: r.replay });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "requestid_divergente") return erro(res, 409, { erro: "requestid_divergente" });
    if (msg === "imovel_nao_alugado") return erro(res, 409, { erro: "imovel_nao_alugado" });
    if (msg === "sem_permissao") return erro(res, 403, { erro: "Sem permissão sobre este imóvel" });
    throw e;
  }
});

// ---------- #286 moradia: POST /:id/morar ----------
// Vínculo geral de morador (characters.residence_property_id) —
// independente de titularidade e de locação. Um personagem tem no
// máximo UMA moradia: mudar de imóvel desocupa o anterior na mesma tx.
propertiesRouter.post("/:id/morar", async (req, res) => {
  const ctx = await carregarMutacao(req, res, morarSchema);
  if (!ctx) return;
  const { cid, p, membership, d } = ctx;

  const payloadHash = d.requestId
    ? hashImovel(membership.id, { op: "morar", propertyId: p.id, characterId: d.characterId })
    : null;

  try {
    const r = db.transaction((tx) => {
      const atual = tx.select().from(properties)
        .where(and(eq(properties.id, p.id), eq(properties.campaignId, cid))).get()!;
      const replay = pedidoImovelNaTx(tx, cid, d.requestId, payloadHash);
      if (replay) return { id: replay.propertyId, replay: true };
      const [ch] = tx.select().from(characters)
        .where(and(eq(characters.id, d.characterId), eq(characters.campaignId, cid))).limit(1).all();
      if (!ch) throw new Error("personagem_inexistente");
      if (ch.status === "arquivado") throw new Error("personagem_arquivado");
      if (!acessoImovelNaTx(tx, cid, atual, membership.id, membership.role === "mestre"))
        throw new Error("sem_permissao");
      // Já mora aqui → no-op idempotente sem novo evento.
      if (ch.residencePropertyId === p.id) return { id: p.id, replay: true };
      // Mudança de moradia: limpa o vínculo anterior e recomputa o
      // status do imóvel antigo ('ocupado' sem moradores → 'disponivel';
      // 'alugado' não é afetado pela saída de morador).
      const imovelAnteriorId = ch.residencePropertyId;
      if (imovelAnteriorId) {
        const [ant] = tx.select().from(properties)
          .where(and(eq(properties.id, imovelAnteriorId), eq(properties.campaignId, cid))).limit(1).all();
        if (ant && ant.status === "ocupado") {
          const restantes = tx.select({ id: characters.id }).from(characters)
            .where(and(eq(characters.campaignId, cid),
              eq(characters.residencePropertyId, imovelAnteriorId),
              sql`${characters.id} <> ${ch.id}`)).all().length;
          if (restantes === 0) {
            tx.update(properties).set({ status: "disponivel", updatedAt: new Date() })
              .where(eq(properties.id, imovelAnteriorId)).run();
          }
        }
      }
      tx.update(characters).set({ residencePropertyId: p.id, updatedAt: new Date() })
        .where(eq(characters.id, ch.id)).run();
      // 'disponivel' → 'ocupado'; 'alugado'/'ocupado' preservados
      // (locatário e moradores coexistem — moradia ≠ locação).
      const novoStatus = atual.status === "disponivel" ? "ocupado" : atual.status;
      if (novoStatus !== atual.status) {
        tx.update(properties).set({ status: novoStatus, updatedAt: new Date() })
          .where(eq(properties.id, p.id)).run();
      }
      registrarEventoCivil(tx, {
        campaignId: cid, atorId: req.usuario!.id,
        characterId: ch.id,
        acao: "imovel.morar", entidade: "property", entidadeId: p.id,
        antes: { residencePropertyId: imovelAnteriorId },
        depois: { residencePropertyId: p.id, status: novoStatus },
      });
      auditNaTx(tx, req.usuario!.id, cid, "imovel.morador_definido",
        { propertyId: p.id, characterId: ch.id, imovelAnteriorId });
      gravarPedidoImovelNaTx(tx, cid, d.requestId, p.id, "morar", payloadHash);
      return { id: p.id, replay: false };
    });
    const propriedade = await imovelDaCampanha(r.id, cid);
    res.json({ propriedade: propriedade ? await projetarImovelParaMembro(cid, propriedade, membership) : null, replay: r.replay });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "requestid_divergente") return erro(res, 409, { erro: "requestid_divergente" });
    if (msg === "personagem_inexistente") return erro(res, 404, { erro: msg });
    if (msg === "personagem_arquivado") return erro(res, 422, { erro: msg });
    if (msg === "sem_permissao") return erro(res, 403, { erro: "Sem permissão sobre este imóvel" });
    throw e;
  }
});

// ---------- #286 moradia: POST /:id/morador_sair ----------
propertiesRouter.post("/:id/morador_sair", async (req, res) => {
  const ctx = await carregarMutacao(req, res, moradorSairSchema);
  if (!ctx) return;
  const { cid, p, membership, d } = ctx;

  const payloadHash = d.requestId
    ? hashImovel(membership.id, { op: "morador_sair", propertyId: p.id, characterId: d.characterId })
    : null;

  try {
    const r = db.transaction((tx) => {
      const atual = tx.select().from(properties)
        .where(and(eq(properties.id, p.id), eq(properties.campaignId, cid))).get()!;
      const replay = pedidoImovelNaTx(tx, cid, d.requestId, payloadHash);
      if (replay) return { id: replay.propertyId, replay: true };
      const [ch] = tx.select().from(characters)
        .where(and(eq(characters.id, d.characterId), eq(characters.campaignId, cid))).limit(1).all();
      if (!ch) throw new Error("personagem_inexistente");
      if (!acessoImovelNaTx(tx, cid, atual, membership.id, membership.role === "mestre"))
        throw new Error("sem_permissao");
      if (ch.residencePropertyId !== p.id) throw new Error("morador_inexistente");
      tx.update(characters).set({ residencePropertyId: null, updatedAt: new Date() })
        .where(eq(characters.id, ch.id)).run();
      // Último morador de imóvel 'ocupado' → 'disponivel'; 'alugado'
      // permanece (a locação independe de quem reside).
      let novoStatus = atual.status;
      if (atual.status === "ocupado") {
        const restantes = tx.select({ id: characters.id }).from(characters)
          .where(and(eq(characters.campaignId, cid),
            eq(characters.residencePropertyId, p.id))).all().length;
        if (restantes === 0) {
          novoStatus = "disponivel";
          tx.update(properties).set({ status: novoStatus, updatedAt: new Date() })
            .where(eq(properties.id, p.id)).run();
        }
      }
      registrarEventoCivil(tx, {
        campaignId: cid, atorId: req.usuario!.id,
        characterId: ch.id,
        acao: "imovel.morador_sair", entidade: "property", entidadeId: p.id,
        antes: { residencePropertyId: p.id },
        depois: { residencePropertyId: null, status: novoStatus },
      });
      auditNaTx(tx, req.usuario!.id, cid, "imovel.morador_removido",
        { propertyId: p.id, characterId: ch.id });
      gravarPedidoImovelNaTx(tx, cid, d.requestId, p.id, "morador_sair", payloadHash);
      return { id: p.id, replay: false };
    });
    const propriedade = await imovelDaCampanha(r.id, cid);
    res.json({ propriedade: propriedade ? await projetarImovelParaMembro(cid, propriedade, membership) : null, replay: r.replay });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "requestid_divergente") return erro(res, 409, { erro: "requestid_divergente" });
    if (msg === "personagem_inexistente") return erro(res, 404, { erro: msg });
    if (msg === "morador_inexistente") return erro(res, 409, { erro: msg });
    if (msg === "sem_permissao") return erro(res, 403, { erro: "Sem permissão sobre este imóvel" });
    throw e;
  }
});
