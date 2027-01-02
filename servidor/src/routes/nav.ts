// NAV 2b/13b (#411): lugares do mundo + deslocamentos físicos.
// Contrato TG rev3 `7251267792` + rev3.1 `7299170814` (adendo INTER).
// Visibilidade universal na campanha — `acesso` rege ENTRADA, não
// visibilidade; `data` é mestre-only; projeção allowlist p/ demais.
// Socket: apenas invalidação `mapa:atualizado` sem payload sensível; leituras continuam REST com ACL.
import { Router, type Request, type Response } from "express";
import { createHash, randomUUID } from "node:crypto";
import { and, asc, eq, gt, inArray, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/index.js";
import {
  characters, files, inventoryEntries, memberships, placeTypes, publicOrgans, shops, territories, territoryUtilities,
  tests, travelRequests, vehicles, worldPlaces, worldRoutes,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";
import { audit } from "../lib/audit.js";
import { registrarEventoCivil } from "../lib/civil-organs.js";
import { emitirCampanha } from "../lib/io.js";
import { postUtilidadeStatus } from "./territorios.js";
import { buscarCaminhoNaTx, caminhoAprovadoValidoNaTx, filtroMapaVisivelNaTxSql } from "../lib/caminhos.js";
import { geocodificadorNominatim, GeocodificadorError } from "../lib/geocodificacao.js";
import { projetarGeografiaMapa } from "../lib/geografia-mapa.js";
import { entidadesVisiveisNaTx } from "../lib/percepcao.js";
import {
  lerEstadoVampiro, lerMarcadorCaixaoVampirico, retirarVampiroDoCaixao,
  type EstadoVampiro,
} from "../lib/vampiros.js";

const db = getDb();
export const navRouter = Router({ mergeParams: true });
navRouter.use(requireAuth);

const campanhaId = (req: Request) => req.params.campaignId as string;
const erro = (res: Response, status: number, mensagem: string, extra?: object) =>
  res.status(status).json({ erro: mensagem, ...extra });
const isMestre = (req: Request) => req.membership?.role === "mestre";
const LEITURA = ["mestre", "jogador", "espectador"] as const;
const STATUS_ATIVOS = ["pendente", "autorizado", "em_andamento"] as const;
const STATUS_PERSONAGEM_OK = ["aprovada", "reaberta"] as const;
const PROFUNDIDADE_MAX = 8;

type Lugar = typeof worldPlaces.$inferSelect;
type Pedido = typeof travelRequests.$inferSelect;
type TxNav = Parameters<Parameters<typeof db.transaction>[0]>[0];

type ResultadoTorporMovimento =
  | { ok: true; torporInterrompido: boolean; caixaoAcompanhou: boolean }
  | { ok: false; erro: string };

function aplicarRegraTorporAoMoverNaTx(
  tx: TxNav,
  campaignId: string,
  characterId: string,
  transportaCaixaoPessoal: boolean,
  aplicar: boolean,
): ResultadoTorporMovimento {
  const personagem = tx.select({ data: characters.data }).from(characters).where(and(
    eq(characters.id, characterId),
    eq(characters.campaignId, campaignId),
  )).limit(1).get();
  if (!personagem) return { ok: false, erro: "personagem_inexistente" };

  const dados = (personagem.data ?? {}) as Record<string, unknown>;
  if (!Object.prototype.hasOwnProperty.call(dados, "__vampiro")) {
    return transportaCaixaoPessoal
      ? { ok: false, erro: "caixao_sem_vinculo_vampirico" }
      : { ok: true, torporInterrompido: false, caixaoAcompanhou: false };
  }

  const estado: EstadoVampiro | null = lerEstadoVampiro(dados);
  if (!estado) return { ok: false, erro: "estado_vampirico_invalido" };
  if (!estado.torporDentroCaixao) {
    return transportaCaixaoPessoal
      ? { ok: false, erro: "vampiro_fora_do_caixao" }
      : { ok: true, torporInterrompido: false, caixaoAcompanhou: false };
  }

  const item = tx.select().from(inventoryEntries).where(and(
    eq(inventoryEntries.id, estado.caixaoInventoryEntryId),
    eq(inventoryEntries.characterId, characterId),
  )).limit(1).get();
  const marcador = item ? lerMarcadorCaixaoVampirico(item.data) : null;
  if (!item || !marcador
    || marcador.ownerCharacterId !== characterId
    || marcador.inventoryEntryId !== item.id
    || estado.caixaoDestruidoEm) {
    return { ok: false, erro: "caixao_pessoal_indisponivel" };
  }

  if (transportaCaixaoPessoal) {
    return { ok: true, torporInterrompido: false, caixaoAcompanhou: true };
  }
  if (aplicar) {
    const novoEstado = retirarVampiroDoCaixao(estado);
    const novosDados = { ...dados, __vampiro: novoEstado };
    tx.update(characters).set({ data: novosDados, updatedAt: new Date() })
      .where(eq(characters.id, characterId)).run();
  }
  return { ok: true, torporInterrompido: true, caixaoAcompanhou: false };
}

// ---------- schemas ----------
const lugarCreateSchema = z.object({
  tipo: z.string().min(1).max(60),
  nome: z.string().min(1).max(200),
  organId: z.string().min(1).nullish(),
  shopId: z.string().min(1).nullish(),
  territoryId: z.string().min(1).nullish(),
  parentId: z.string().min(1).nullish(),
  acesso: z.enum(["livre", "condicionado", "restrito"]).default("livre"),
  acessoRegra: z.string().max(500).nullish(),
  posX: z.number().min(0).max(1).nullish(),
  posY: z.number().min(0).max(1).nullish(),
  mapaFileId: z.string().min(1).nullish(),
  imagemCenaFileId: z.string().min(1).nullish(),
  placeTypeId: z.number().int().positive().nullish(),
  data: z.record(z.string(), z.unknown()).optional(),
}).strict();

const lugarPatchSchema = lugarCreateSchema.partial().omit({ tipo: true }).extend({
  nome: z.string().min(1).max(200).optional(),
  // I1: atalho de conveniência — `servicos` no topo grava em
  // data.servicos (presença declarativa de utilidades do lugar).
  servicos: z.union([z.record(z.string(), z.unknown()), z.array(z.string())]).optional(),
});

const deslocamentoSchema = z.object({
  toPlaceId: z.string().min(1),
  // modo validado após os gates de personagem/localização (NAV-05:
  // body sem modo em char sem local → 409 localizacao_nao_fixada)
  modo: z.enum(["caminhada", "veiculo_proprio", "transporte_publico"]).optional(),
  vehicleId: z.string().min(1).nullish(),
  contexto: z.record(z.string(), z.unknown()).optional(),
  requestId: z.string().min(1).max(120).nullish(),
  idempotencyKey: z.string().min(1).max(120).nullish(),
}).strict();

const decidirSchema = z.object({
  acao: z.enum(["autorizar", "negar"]),
  motivo: z.string().max(500).nullish(),
  /** Declaração do Mestre; nunca aceita do contexto livre do solicitante. */
  transportaCaixaoPessoal: z.boolean().optional(),
});
const motivoSchema = z.object({ motivo: z.string().max(500).nullish() });

const pontoCaminhoSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
}).strict();
const caminhoCreateSchema = z.object({
  origemPlaceId: z.string().min(1),
  destinoPlaceId: z.string().min(1),
  tipo: z.string().trim().min(1).max(40),
  sentido: z.enum(["bidirecional", "origem_para_destino", "destino_para_origem"]).default("bidirecional"),
  acesso: z.enum(["livre", "condicionado", "restrito"]).default("livre"),
  acessoRegra: z.string().trim().max(500).nullish(),
  visibilidade: z.enum(["publica", "mestre"]).default("publica"),
  mapaFileId: z.string().min(1).nullish(),
  geometria: z.array(pontoCaminhoSchema).max(256).default([]),
  // Medida física em metros; NULL significa que ainda não foi medida.
  distanciaMetros: z.number().int().min(1).max(100_000_000).nullable().optional(),
  requestId: z.string().min(1).max(120).nullish(),
}).strict();
const caminhoPatchSchema = z.object({
  origemPlaceId: z.string().min(1).optional(),
  destinoPlaceId: z.string().min(1).optional(),
  tipo: z.string().trim().min(1).max(40).optional(),
  sentido: z.enum(["bidirecional", "origem_para_destino", "destino_para_origem"]).optional(),
  acesso: z.enum(["livre", "condicionado", "restrito"]).optional(),
  acessoRegra: z.string().trim().max(500).nullish(),
  visibilidade: z.enum(["publica", "mestre"]).optional(),
  mapaFileId: z.string().min(1).nullish(),
  geometria: z.array(pontoCaminhoSchema).max(256).optional(),
  distanciaMetros: z.number().int().min(1).max(100_000_000).nullable().optional(),
}).strict();

const vincularSchema = z.object({ testeId: z.string().min(1) });

// ---------- helpers ----------
function hashPayload(body: unknown): string {
  return createHash("sha256").update(JSON.stringify(body)).digest("hex");
}

/** Projeção allowlist pública (rev3 §2): NUNCA data/notas/ocupantes. */
function lugarPublico(l: Lugar, mapaOk: boolean) {
  const out: Record<string, unknown> = {
    id: l.id, nome: l.nome, tipo: l.tipo, placeTypeId: l.placeTypeId,
    territoryId: l.territoryId, parentId: l.parentId,
    acesso: l.acesso, acessoRegra: l.acessoRegra,
    // Coordenadas são relativas à imagem e não podem sobreviver à ACL dela.
    posX: mapaOk ? l.posX : null, posY: mapaOk ? l.posY : null,
    createdAt: l.createdAt,
  };
  if (mapaOk && l.mapaFileId) out.mapaFileId = l.mapaFileId;
  return out;
}

function lugarMestre(l: Lugar, mapaOk = true) {
  return {
    ...lugarPublico(l, mapaOk),
    organId: l.organId,
    shopId: l.shopId,
    // Mestre mantém coordenadas órfãs para poder reparar/vincular o mapa.
    posX: l.posX, posY: l.posY,
    ...(mapaOk ? { mapaFileId: l.mapaFileId } : {}),
    data: l.data,
    imagemCenaFileId: typeof (l.data as Record<string, unknown> | null)?.imagemCenaFileId === "string"
      ? (l.data as Record<string, unknown>).imagemCenaFileId as string : null,
    arquivado: l.arquivado,
    updatedAt: l.updatedAt,
  };
}

function pedidoPublico(p: Pedido) {
  return {
    id: p.id, characterId: p.characterId,
    fromPlaceId: p.fromPlaceId, toPlaceId: p.toPlaceId,
    modo: p.modo, vehicleId: p.vehicleId, status: p.status,
    motivo: p.motivo, conducaoEstado: p.conducaoEstado,
    createdAt: p.createdAt, updatedAt: p.updatedAt,
  };
}

function pedidoMestre(p: Pedido) {
  return { ...pedidoPublico(p), data: p.data, solicitadoPor: p.solicitadoPor, decididoPor: p.decididoPor, requestId: p.requestId, testeConducaoId: p.testeConducaoId };
}

/** Mapa é projetado somente para quem poderia abrir o arquivo na biblioteca.
 *  Para visibility=selecionada, aplica a mesma regra de destinatários usada
 *  por arquivoVisivel: usuário ou membership consta em recipients. */
function mapaVisivel(
  file: { campaignId: string; status: string; visibility: string; recipients: unknown } | undefined,
  campaignId: string,
  mestre: boolean,
  membershipIds: Set<string>,
): boolean {
  if (!file || file.campaignId !== campaignId) return false;
  if (mestre) return true;
  if (file.status !== "aprovado") return false;
  if (file.visibility === "publica") return true;
  if (file.visibility !== "selecionada") return false;
  const recipients = Array.isArray(file.recipients) ? file.recipients : [];
  return recipients.some((id) => typeof id === "string" && membershipIds.has(id));
}

async function arquivosPorId(campaignId: string, ids: (string | null)[]): Promise<Map<string, { campaignId: string; status: string; visibility: string; recipients: unknown }>> {
  const unicos = [...new Set(ids.filter((x): x is string => !!x))];
  const mapa = new Map<string, { campaignId: string; status: string; visibility: string; recipients: unknown }>();
  if (unicos.length === 0) return mapa;
  const rows = await db.select({
    id: files.id, campaignId: files.campaignId, status: files.status,
    visibility: files.visibility, recipients: files.recipients,
  }).from(files).where(and(
    eq(files.campaignId, campaignId),
    inArray(files.id, unicos),
  )).all();
  for (const r of rows) mapa.set(r.id, r);
  return mapa;
}


function caminhoMestre(r: typeof worldRoutes.$inferSelect, mapaOk = true) {
  return mapaOk ? { ...r } : { ...r, mapaFileId: null };
}

function caminhoPublico(r: typeof worldRoutes.$inferSelect, mapaOk: boolean) {
  return {
    id: r.id,
    origemPlaceId: r.origemPlaceId,
    destinoPlaceId: r.destinoPlaceId,
    tipo: r.tipo,
    sentido: r.sentido,
    // Coordenadas são relativas à imagem: jogador sem mapa autorizado
    // não deve receber geometria órfã que não pode posicionar/renderizar.
    geometria: mapaOk ? r.geometria : [],
    ...(mapaOk && r.mapaFileId ? { mapaFileId: r.mapaFileId } : {}),
  };
}

/** Endpoints e arquivo são referências fracas: validar mesma campanha e ativos. */
async function validarCaminhoNaCampanha(
  cid: string,
  input: {
    origemPlaceId: string;
    destinoPlaceId: string;
    mapaFileId?: string | null;
    geometria: { x: number; y: number }[];
    acesso: string;
    acessoRegra?: string | null;
    visibilidade: string;
  },
): Promise<string | null> {
  if (input.origemPlaceId === input.destinoPlaceId) return "origem_igual_destino";
  const lugares = await db.select({
    id: worldPlaces.id,
    arquivado: worldPlaces.arquivado,
  }).from(worldPlaces).where(and(
    eq(worldPlaces.campaignId, cid),
    inArray(worldPlaces.id, [input.origemPlaceId, input.destinoPlaceId]),
  )).all();
  const validos = new Set(lugares.filter((p) => !p.arquivado).map((p) => p.id));
  if (!validos.has(input.origemPlaceId) || !validos.has(input.destinoPlaceId)) return "place_invalido";

  const regra = input.acessoRegra?.trim() ?? "";
  if (input.acesso === "condicionado" && !regra) return "acessoRegra_obrigatoria";
  if (input.acesso !== "condicionado" && regra) return "acessoRegra_incompativel";
  if (input.geometria.length > 0 && input.geometria.length < 2) return "geometria_insuficiente";
  if (input.geometria.length > 0 && !input.mapaFileId) return "mapa_obrigatorio";

  if (input.mapaFileId) {
    const arquivo = await db.select({
      id: files.id,
      status: files.status,
      visibility: files.visibility,
    }).from(files).where(and(
      eq(files.id, input.mapaFileId),
      eq(files.campaignId, cid),
    )).get();
    if (!arquivo) return "mapaFileId_invalido";
    if (input.visibilidade === "publica"
        && !(arquivo.status === "aprovado" && ["publica", "selecionada"].includes(arquivo.visibility))) {
      return "mapa_nao_publico";
    }
  }
  return null;
}

async function validarRefs(cid: string, b: { organId?: string | null; shopId?: string | null; territoryId?: string | null; mapaFileId?: string | null; imagemCenaFileId?: string | null }): Promise<string | null> {
  if (b.organId) {
    const o = await db.select({ id: publicOrgans.id }).from(publicOrgans)
      .where(and(eq(publicOrgans.id, b.organId), eq(publicOrgans.campaignId, cid))).get();
    if (!o) return "organId_invalido";
  }
  if (b.shopId) {
    const s = await db.select({ id: shops.id }).from(shops)
      .where(and(eq(shops.id, b.shopId), eq(shops.campaignId, cid))).get();
    if (!s) return "shopId_invalido";
  }
  if (b.territoryId) {
    const t = await db.select({ id: territories.id }).from(territories)
      .where(and(eq(territories.id, b.territoryId), eq(territories.campaignId, cid))).get();
    if (!t) return "territoryId_invalido";
  }
  if (b.mapaFileId) {
    const f = await db.select({ id: files.id }).from(files)
      .where(and(eq(files.id, b.mapaFileId), eq(files.campaignId, cid))).get();
    if (!f) return "mapaFileId_invalido";
  }
  if (b.imagemCenaFileId) {
    const f = await db.select({ id: files.id, fileName: files.fileName, mimeType: files.mimeType })
      .from(files).where(and(eq(files.id, b.imagemCenaFileId), eq(files.campaignId, cid))).get();
    if (!f) return "imagemCenaFileId_invalido";
    const pareceImagem = (f.mimeType ?? "").startsWith("image/")
      || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(f.fileName);
    if (!pareceImagem) return "imagem_cena_precisa_ser_imagem";
  }
  return null;
}

/** Valida parentId: existe na campanha, sem ciclo, profundidade ≤ 8.
 *  Retorna código de erro ou null. */
/** place_type_id referencia o catálogo GLOBAL place_types (A1 #286):
 *  NULL limpa; valor precisa existir (ativo ou inativo — resolvível). */
async function validarPlaceType(placeTypeId: number | null | undefined): Promise<string | null> {
  if (placeTypeId == null) return null;
  const t = await db.select({ id: placeTypes.id }).from(placeTypes).where(eq(placeTypes.id, placeTypeId)).get();
  return t ? null : "placeTypeId_invalido";
}

async function validarParent(cid: string, parentId: string | null | undefined, selfId?: string): Promise<string | null> {
  if (!parentId) return null;
  if (selfId && parentId === selfId) return "parentId_ciclo";
  let cursor: string | null = parentId;
  let prof = 0;
  const vistos = new Set<string>();
  while (cursor) {
    if (selfId && cursor === selfId) return "parentId_ciclo";
    if (vistos.has(cursor)) return "parentId_ciclo";
    vistos.add(cursor);
    const row = await db.select({ id: worldPlaces.id, parentId: worldPlaces.parentId, campaignId: worldPlaces.campaignId })
      .from(worldPlaces).where(eq(worldPlaces.id, cursor)).get();
    if (!row || row.campaignId !== cid) return "parentId_inexistente";
    prof++;
    if (prof > PROFUNDIDADE_MAX) return "parentId_profundidade";
    cursor = row.parentId;
  }
  return null;
}

function validarAcesso(b: { acesso: string; acessoRegra?: string | null }): string | null {
  const regra = b.acessoRegra?.trim() ?? "";
  if (b.acesso === "condicionado" && !regra) return "acessoRegra_obrigatoria";
  if (b.acesso !== "condicionado" && regra) return "acessoRegra_incompativel";
  return null;
}

function validarCoords(b: { posX?: number | null; posY?: number | null }): string | null {
  if ((b.posX == null) !== (b.posY == null)) return "coordenadas_parciais";
  return null;
}

// ---------- LUGARES ----------
navRouter.post("/lugares", requirePapel("mestre"), async (req, res) => {
  const cid = campanhaId(req);
  const parsed = lugarCreateSchema.safeParse(req.body);
  if (!parsed.success) return erro(res, 400, "dados_invalidos");
  const b = parsed.data;
  const invA = validarAcesso(b); if (invA) return erro(res, 400, invA);
  const invC = validarCoords(b); if (invC) return erro(res, 400, invC);
  const invR = await validarRefs(cid, b); if (invR) return erro(res, 404, invR);
  const invT = await validarPlaceType(b.placeTypeId); if (invT) return erro(res, 400, invT);
  const invP = await validarParent(cid, b.parentId); if (invP) return erro(res, 400, invP);
  const id = randomUUID();
  const agora = new Date();
  try {
    db.transaction((tx) => {
      tx.insert(worldPlaces).values({
        id, campaignId: cid, nome: b.nome, tipo: b.tipo,
        organId: b.organId ?? null, shopId: b.shopId ?? null,
        territoryId: b.territoryId ?? null, parentId: b.parentId ?? null,
        acesso: b.acesso, acessoRegra: b.acesso === "condicionado" ? b.acessoRegra!.trim() : null,
        posX: b.posX ?? null, posY: b.posY ?? null,
        mapaFileId: b.mapaFileId ?? null, placeTypeId: b.placeTypeId ?? null,
        data: {
          ...(b.data ?? {}),
          ...(b.imagemCenaFileId !== undefined ? { imagemCenaFileId: b.imagemCenaFileId } : {}),
        },
        createdAt: agora, updatedAt: agora,
      }).run();
      registrarEventoCivil(tx, {
        campaignId: cid, atorId: req.usuario!.id,
        acao: "lugar.criar", entidade: "world_place", entidadeId: id,
        depois: { nome: b.nome, tipo: b.tipo, acesso: b.acesso },
      });
    });
  } catch (e) {
    return erro(res, 409, "lugar_conflito");
  }
  const lugar = await db.select().from(worldPlaces).where(eq(worldPlaces.id, id)).get();
  emitirCampanha(cid, "mapa:atualizado", {});
  res.status(201).json({ lugar: lugarMestre(lugar!) });
});

navRouter.get("/lugares", requirePapel(...LEITURA), async (req, res) => {
  const cid = campanhaId(req);
  const mestre = isMestre(req);
  const projecaoMapa = req.query.projecao === "mapa";
  if (req.query.projecao !== undefined && !projecaoMapa) return erro(res, 400, "projecao_invalida");
  if (projecaoMapa && !mestre) return erro(res, 403, "projecao_mapa_exclusiva_mestre");
  const limite = Math.min(Math.max(parseInt(String(req.query.limite ?? "50"), 10) || 50, 1), 200);
  const busca = typeof req.query.busca === "string" ? req.query.busca.trim() : "";
  const territorio = typeof req.query.territorio === "string" ? req.query.territorio.trim() : "";
  const tipo = typeof req.query.tipo === "string" ? req.query.tipo.trim() : "";
  const placeTypeId = typeof req.query.placeTypeId === "string" ? parseInt(req.query.placeTypeId, 10) : NaN;
  const fonte = typeof req.query.fonte === "string" ? req.query.fonte.trim() : "";
  const georreferenciadosRaw = req.query.georreferenciados;
  if (georreferenciadosRaw !== undefined && georreferenciadosRaw !== "true" && georreferenciadosRaw !== "false") {
    return erro(res, 400, "georreferenciados_invalido");
  }
  const georreferenciados = georreferenciadosRaw === "true";
  const cidadeGeoRaw = req.query.cidade;
  if (cidadeGeoRaw !== undefined && (typeof cidadeGeoRaw !== "string" || cidadeGeoRaw.trim().length > 80)) {
    return erro(res, 400, "cidade_geografica_invalida");
  }
  const cidadeGeo = typeof cidadeGeoRaw === "string" ? cidadeGeoRaw.trim() : "";
  const incluirOcupantesRaw = req.query.incluirOcupantes;
  if (incluirOcupantesRaw !== undefined && incluirOcupantesRaw !== "true" && incluirOcupantesRaw !== "false") {
    return erro(res, 400, "incluir_ocupantes_invalido");
  }
  const incluirOcupantes = incluirOcupantesRaw === "true";
  const limitePersonagens = Math.min(Math.max(parseInt(String(req.query.limitePersonagens ?? "200"), 10) || 200, 1), 500);
  const cursorPersonagens = typeof req.query.cursorPersonagens === "string" ? req.query.cursorPersonagens.trim() : "";
  if (cursorPersonagens.length > 128) return erro(res, 400, "cursor_personagens_invalido");
  const incluirArq = mestre && req.query.incluirArquivados === "true";
  const mapaFileId = typeof req.query.mapaFileId === "string" ? req.query.mapaFileId.trim() : "";
  const semMapa = req.query.semMapa === "true";
  const comPosicao = req.query.comPosicao === "true";
  const semPosicao = req.query.semPosicao === "true";
  if ((mapaFileId && semMapa) || (comPosicao && semPosicao)) {
    return erro(res, 400, "filtros_lugares_incompativeis");
  }
  const idsRaw = req.query.ids;
  const ids = typeof idsRaw === "string"
    ? [...new Set(idsRaw.split(",").map((id) => id.trim()))]
    : null;
  if (idsRaw !== undefined && (typeof idsRaw !== "string" || !ids
    || ids.length < 1 || ids.length > 100 || ids.some((id) => !id || id.length > 128))) {
    return erro(res, 400, "ids_invalidos", { limiteMaximo: 100 });
  }
  // keyset (createdAt,id): cursor = base64url(JSON.stringify({ ms, id })).
  // Cursor inválido é erro explícito; nunca reinicia silenciosamente a página 1
  // nem permite que timestamp fora do intervalo de Date chegue ao SQLite.
  let cursor: { ms: number; id: string } | null = null;
  if (req.query.cursor !== undefined) {
    const curRaw = typeof req.query.cursor === "string" ? req.query.cursor : "";
    if (!curRaw || curRaw.length > 300) return erro(res, 400, "cursor_invalido");
    try {
      const dec = JSON.parse(Buffer.from(curRaw, "base64url").toString());
      const data = new Date(dec?.ms);
      if (!Number.isSafeInteger(dec?.ms) || !Number.isFinite(data.getTime())
        || typeof dec?.id !== "string" || !dec.id || dec.id.length > 128) {
        throw new Error("cursor");
      }
      cursor = { ms: dec.ms, id: dec.id };
    } catch {
      return erro(res, 400, "cursor_invalido");
    }
  }
  const conds: SQL[] = [eq(worldPlaces.campaignId, cid)];
  if (ids) conds.push(inArray(worldPlaces.id, ids));
  if (!incluirArq) conds.push(eq(worldPlaces.arquivado, false));
  if (mapaFileId) conds.push(eq(worldPlaces.mapaFileId, mapaFileId));
  else if (semMapa) conds.push(isNull(worldPlaces.mapaFileId));
  if (comPosicao) conds.push(isNotNull(worldPlaces.posX));
  if (semPosicao) conds.push(isNull(worldPlaces.posX));
  if (busca) {
    // Busca literal: %, _ e barra invertida não podem virar curingas do LIKE.
    const termo = "%" + busca.replace(/[\\%_]/g, (char) => `\\${char}`) + "%";
    conds.push(sql`${worldPlaces.nome} LIKE ${termo} ESCAPE '\\'`);
  }
  if (territorio) conds.push(eq(worldPlaces.territoryId, territorio));
  if (tipo) conds.push(eq(worldPlaces.tipo, tipo));
  if (Number.isFinite(placeTypeId)) conds.push(eq(worldPlaces.placeTypeId, placeTypeId));
  if (fonte) conds.push(sql`json_extract(${worldPlaces.data}, '$.fonte.dataset') = ${fonte}`);
  if (georreferenciados) {
    conds.push(sql`typeof(json_extract(${worldPlaces.data}, '$.geografia.lat')) IN ('integer', 'real')`);
    conds.push(sql`typeof(json_extract(${worldPlaces.data}, '$.geografia.lon')) IN ('integer', 'real')`);
  }
  if (cidadeGeo) conds.push(sql`lower(json_extract(${worldPlaces.data}, '$.geografia.catalogCity')) = lower(${cidadeGeo})`);
  if (cursor) {
    conds.push(or(
      gt(worldPlaces.createdAt, new Date(cursor.ms)),
      and(eq(worldPlaces.createdAt, new Date(cursor.ms)), gt(worldPlaces.id, cursor.id)),
    )!);
  }
  if (projecaoMapa) {
    const linhasMapa = await db.select({
      id: worldPlaces.id,
      nome: worldPlaces.nome,
      tipo: worldPlaces.tipo,
      placeTypeId: worldPlaces.placeTypeId,
      mapaFileId: worldPlaces.mapaFileId,
      posX: worldPlaces.posX,
      posY: worldPlaces.posY,
      arquivado: worldPlaces.arquivado,
      data: worldPlaces.data,
      createdAt: worldPlaces.createdAt,
    }).from(worldPlaces)
      .where(and(...conds))
      .orderBy(asc(worldPlaces.createdAt), asc(worldPlaces.id))
      .limit(limite + 1)
      .all();
    const paginaMapa = linhasMapa.slice(0, limite);
    const nextCursorMapa = linhasMapa.length > limite && paginaMapa.length
      ? Buffer.from(JSON.stringify({
          ms: paginaMapa[paginaMapa.length - 1].createdAt.getTime(),
          id: paginaMapa[paginaMapa.length - 1].id,
        })).toString("base64url")
      : null;
    const arquivosMapa = await arquivosPorId(cid, paginaMapa.map((l) => l.mapaFileId));
    const resposta: {
      lugares: Array<Omit<typeof paginaMapa[number], "createdAt" | "data"> & {
        mapaFileId: string | null;
        geografia: ReturnType<typeof projetarGeografiaMapa>;
      }>;
      nextCursor: string | null;
      personagens?: Array<{ id: string; name: string; status: string; isNpc: boolean; currentPlaceId: string }>;
      nextCursorPersonagens?: string | null;
    } = {
      lugares: paginaMapa.map(({ createdAt: _createdAt, data, ...lugar }) => ({
        ...lugar,
        mapaFileId: lugar.mapaFileId && arquivosMapa.has(lugar.mapaFileId) ? lugar.mapaFileId : null,
        geografia: projetarGeografiaMapa(data),
      })),
      nextCursor: nextCursorMapa,
    };
    if (incluirOcupantes) {
      const placeIds = paginaMapa.map((lugar) => lugar.id);
      const linhasPersonagens = placeIds.length > 0
        ? await db.select({
            id: characters.id,
            name: characters.name,
            status: characters.status,
            isNpc: characters.isNpc,
            currentPlaceId: characters.currentPlaceId,
          }).from(characters).where(and(
            eq(characters.campaignId, cid),
            inArray(characters.currentPlaceId, placeIds),
            inArray(characters.status, ["aprovada", "reaberta"]),
            ...(cursorPersonagens ? [gt(characters.id, cursorPersonagens)] : []),
          )).orderBy(asc(characters.id)).limit(limitePersonagens + 1).all()
        : [];
      const paginaPersonagens = linhasPersonagens.slice(0, limitePersonagens);
      resposta.personagens = paginaPersonagens.map((personagem) => ({
        id: personagem.id,
        name: personagem.name,
        status: personagem.status,
        isNpc: personagem.isNpc,
        currentPlaceId: personagem.currentPlaceId!,
      }));
      resposta.nextCursorPersonagens = linhasPersonagens.length > limitePersonagens
        ? paginaPersonagens[paginaPersonagens.length - 1]?.id ?? null
        : null;
    }
    return res.json(resposta);
  }

  const rows = await db.select().from(worldPlaces)
    .where(and(...conds))
    .orderBy(asc(worldPlaces.createdAt), asc(worldPlaces.id))
    .limit(limite + 1).all();
  const pagina = rows.slice(0, limite);
  const temMais = rows.length > limite;
  const arquivos = await arquivosPorId(cid, pagina.map((l) => l.mapaFileId));
  const membershipIdsMapa = new Set([req.usuario!.id, req.membership!.id]);
  const nextCursor = temMais && pagina.length
    ? Buffer.from(JSON.stringify({ ms: pagina[pagina.length - 1].createdAt.getTime(), id: pagina[pagina.length - 1].id })).toString("base64url")
    : null;
  res.json({
    lugares: pagina.map((l) => mestre
      ? lugarMestre(l, !l.mapaFileId || arquivos.has(l.mapaFileId))
      : lugarPublico(l, mapaVisivel(l.mapaFileId ? arquivos.get(l.mapaFileId) : undefined, cid, false, membershipIdsMapa))),
    nextCursor,
  });
});

navRouter.get("/lugares/:id", requirePapel(...LEITURA), async (req, res) => {
  const cid = campanhaId(req);
  const lugar = await db.select().from(worldPlaces)
    .where(and(eq(worldPlaces.id, req.params.id), eq(worldPlaces.campaignId, cid))).get();
  if (!lugar) return erro(res, 404, "lugar_inexistente");
  const mestre = isMestre(req);
  // P3 TG 7320984498: arquivado some também do detalhe p/ não-mestre
  if (!mestre && lugar.arquivado) return erro(res, 404, "lugar_inexistente");
  if (mestre) {
    const arquivoValido = !lugar.mapaFileId
      || (await arquivosPorId(cid, [lugar.mapaFileId])).has(lugar.mapaFileId);
    return res.json({ lugar: lugarMestre(lugar, arquivoValido) });
  }
  const arq = lugar.mapaFileId ? (await arquivosPorId(cid, [lugar.mapaFileId])).get(lugar.mapaFileId) : undefined;
  const membershipIdsMapa = new Set([req.usuario!.id, req.membership!.id]);
  res.json({ lugar: lugarPublico(lugar, mapaVisivel(arq, cid, false, membershipIdsMapa)) });
});

// I1: alias literal do contrato — POST /utilities/:id/status (o
// handler resolve o território pela própria linha da utilidade).
navRouter.post("/utilities/:utilId/status", requirePapel("mestre", "jogador"), postUtilidadeStatus);

/** GET /lugares/:id/servicos (I1 #286): composição declarada × status
 *  de território. `data.servicos` do lugar declara os tipos; cada um
 *  resolve pela cadeia de territórios (self → ancestrais) no registro
 *  mais próximo COM linha; ausência total = 'inexistente' (fail-closed).
 *  Leitura por qualquer membro — status de utilidade é fato público. */
navRouter.get("/lugares/:id/servicos", requirePapel(...LEITURA), async (req, res) => {
  const cid = campanhaId(req);
  const lugar = await db.select().from(worldPlaces)
    .where(and(eq(worldPlaces.id, req.params.id), eq(worldPlaces.campaignId, cid))).get();
  if (!lugar) return erro(res, 404, "lugar_inexistente");
  if (!isMestre(req) && lugar.arquivado) return erro(res, 404, "lugar_inexistente");
  const dados = (lugar.data ?? {}) as Record<string, unknown>;
  // Presença declarativa: objeto {tipo:true} (contrato) OU array de
  // tipos — ambos aceitos; chaves truthy declaram oferta do serviço.
  const brutos = dados.servicos;
  const declarados = new Set<string>();
  if (Array.isArray(brutos)) {
    for (const s of brutos) if (typeof s === "string") declarados.add(s);
  } else if (brutos && typeof brutos === "object") {
    for (const [k, v] of Object.entries(brutos as Record<string, unknown>)) {
      if (v) declarados.add(k);
    }
  }
  // Cadeia territorial: self → pai → ... (teto defensivo 50 níveis).
  const cadeia: string[] = [];
  let cursor: string | null = lugar.territoryId ?? null;
  const visitados = new Set<string>();
  while (cursor && !visitados.has(cursor) && cadeia.length < 50) {
    visitados.add(cursor);
    cadeia.push(cursor);
    const t = await db.select({ parentId: territories.parentId }).from(territories)
      .where(and(eq(territories.id, cursor), eq(territories.campaignId, cid))).get();
    cursor = t?.parentId ?? null;
  }
  const utils = cadeia.length
    ? await db.select().from(territoryUtilities)
        .where(and(eq(territoryUtilities.campaignId, cid),
          inArray(territoryUtilities.territoryId, cadeia)))
        .all()
    : [];
  const porTerritorioTipo = new Map(utils.map((u) => [`${u.territoryId}|${u.tipo}`, u]));
  // Objeto por tipo (contrato): ofertado = presença declarada do lugar;
  // status_efetivo = registro territorial mais próximo COM linha —
  // ausência total = 'inexistente' (fail-closed, nunca 'normal').
  const TIPOS_SERVICO = ["energia", "agua", "esgoto", "residuos", "telecom", "iluminacao"];
  const servicos: Record<string, unknown> = {};
  for (const tipo of TIPOS_SERVICO) {
    let resolvido: (typeof utils)[number] | undefined;
    let origem: string | null = null;
    for (const tid of cadeia) {
      const u = porTerritorioTipo.get(`${tid}|${tipo}`);
      if (u) { resolvido = u; origem = tid === lugar.territoryId ? "territorio" : "ancestral"; break; }
    }
    servicos[tipo] = resolvido
      ? {
          ofertado: declarados.has(tipo),
          status_efetivo: resolvido.status,
          origem, territoryId: resolvido.territoryId,
          gerenciadoPor: resolvido.gerenciadoPor, cobrancaAtiva: resolvido.cobrancaAtiva,
          motivo: resolvido.motivo, fimPrevistoMundoMs: resolvido.fimPrevistoMundoMs,
        }
      : { ofertado: declarados.has(tipo), status_efetivo: "inexistente", origem: null, territoryId: null };
  }
  res.json({ servicos });
});

navRouter.patch("/lugares/:id", requirePapel("mestre"), async (req, res) => {
  const cid = campanhaId(req);
  const parsed = lugarPatchSchema.safeParse(req.body);
  if (!parsed.success) return erro(res, 400, "dados_invalidos");
  const atual = await db.select().from(worldPlaces)
    .where(and(eq(worldPlaces.id, req.params.id), eq(worldPlaces.campaignId, cid))).get();
  if (!atual) return erro(res, 404, "lugar_inexistente");
  const b = parsed.data;
  const acesso = b.acesso ?? atual.acesso;
  const regra = b.acessoRegra !== undefined ? b.acessoRegra : atual.acessoRegra;
  const invA = validarAcesso({ acesso, acessoRegra: regra }); if (invA) return erro(res, 400, invA);
  if (b.posX !== undefined || b.posY !== undefined) {
    const invC = validarCoords({ posX: b.posX !== undefined ? b.posX : atual.posX, posY: b.posY !== undefined ? b.posY : atual.posY });
    if (invC) return erro(res, 400, invC);
  }
  const dadosAtuais = atual.data && typeof atual.data === "object" && !Array.isArray(atual.data)
    ? atual.data as Record<string, unknown> : {};
  const refs = {
    organId: b.organId ?? atual.organId,
    shopId: b.shopId ?? atual.shopId,
    territoryId: b.territoryId ?? atual.territoryId,
    mapaFileId: b.mapaFileId !== undefined ? b.mapaFileId : atual.mapaFileId,
    imagemCenaFileId: b.imagemCenaFileId !== undefined
      ? b.imagemCenaFileId
      : typeof dadosAtuais.imagemCenaFileId === "string" ? dadosAtuais.imagemCenaFileId : null,
  };
  const invR = await validarRefs(cid, refs); if (invR) return erro(res, 404, invR);
  if (b.placeTypeId !== undefined) {
    const invT = await validarPlaceType(b.placeTypeId); if (invT) return erro(res, 400, invT);
  }
  const novoParent = b.parentId !== undefined ? b.parentId : atual.parentId;
  const invP = await validarParent(cid, novoParent, atual.id); if (invP) return erro(res, 400, invP);
  const agora = new Date();
  db.transaction((tx) => {
    tx.update(worldPlaces).set({
      ...(b.nome !== undefined ? { nome: b.nome } : {}),
      organId: refs.organId, shopId: refs.shopId, territoryId: refs.territoryId,
      parentId: novoParent, acesso, acessoRegra: acesso === "condicionado" ? regra?.trim() ?? null : null,
      posX: b.posX !== undefined ? b.posX : atual.posX,
      posY: b.posY !== undefined ? b.posY : atual.posY,
      mapaFileId: refs.mapaFileId,
      ...(b.placeTypeId !== undefined ? { placeTypeId: b.placeTypeId } : {}),
      ...(b.data !== undefined || b.servicos !== undefined || b.imagemCenaFileId !== undefined
        ? {
            data: {
              ...dadosAtuais,
              ...(b.data ?? {}),
              ...(b.servicos !== undefined ? { servicos: b.servicos } : {}),
              ...(b.imagemCenaFileId !== undefined ? { imagemCenaFileId: b.imagemCenaFileId } : {}),
            },
          }
        : {}),
      updatedAt: agora,
    }).where(eq(worldPlaces.id, atual.id)).run();
    registrarEventoCivil(tx, {
      campaignId: cid, atorId: req.usuario!.id,
      acao: "lugar.alterar", entidade: "world_place", entidadeId: atual.id,
      antes: { nome: atual.nome, acesso: atual.acesso },
      depois: { nome: b.nome ?? atual.nome, acesso },
    });
  });
  const lugar = await db.select().from(worldPlaces).where(eq(worldPlaces.id, atual.id)).get();
  emitirCampanha(cid, "mapa:atualizado", {});
  res.json({ lugar: lugarMestre(lugar!) });
});

navRouter.post("/lugares/:id/arquivar", requirePapel("mestre"), async (req, res) => {
  const cid = campanhaId(req);
  const atual = await db.select().from(worldPlaces)
    .where(and(eq(worldPlaces.id, req.params.id), eq(worldPlaces.campaignId, cid))).get();
  if (!atual) return erro(res, 404, "lugar_inexistente");
  if (atual.arquivado) return res.json({ lugar: lugarMestre(atual) });
  const agora = new Date();
  db.transaction((tx) => {
    tx.update(worldPlaces).set({ arquivado: true, updatedAt: agora }).where(eq(worldPlaces.id, atual.id)).run();
    registrarEventoCivil(tx, {
      campaignId: cid, atorId: req.usuario!.id,
      acao: "lugar.arquivar", entidade: "world_place", entidadeId: atual.id,
      antes: { arquivado: false }, depois: { arquivado: true },
    });
  });
  const lugar = await db.select().from(worldPlaces).where(eq(worldPlaces.id, atual.id)).get();
  emitirCampanha(cid, "mapa:atualizado", {});
  res.json({ lugar: lugarMestre(lugar!) });
});

navRouter.delete("/lugares/:id", requirePapel("mestre"), (_req, res) => {
  // exclusão física bloqueada — arquivamento é o caminho (NAV-20)
  erro(res, 409, "lugar_nao_excluivel");
});

// ---------- CAMINHOS FÍSICOS (N-MAPA-3) ----------
navRouter.get("/caminhos", requirePapel(...LEITURA), async (req, res) => {
  const cid = campanhaId(req);
  const mestre = isMestre(req);
  const incluirArquivados = mestre && req.query.incluirArquivados === "true";

  const cursorValido = req.query.cursor === undefined
    ? undefined
    : typeof req.query.cursor === "string" && req.query.cursor.length <= 120
      ? req.query.cursor
      : null;
  if (cursorValido === null) return erro(res, 400, "cursor_invalido");
  const cursor = cursorValido || undefined;
  const limiteRaw = req.query.limite;
  const limite = limiteRaw === undefined ? 500 : Number(limiteRaw);
  if ((limiteRaw !== undefined && (typeof limiteRaw !== "string" || ! /^\d+$/.test(limiteRaw)))
    || !Number.isSafeInteger(limite) || limite < 1 || limite > 500) {
    return erro(res, 400, "limite_invalido", { limiteMaximo: 500 });
  }
  // Para jogadores, cursor é offset numérico: nunca exponha o ID bruto de
  // uma rota que pode ter sido removida da página pelo ACL do mapa.
  const offsetJogador = !mestre && cursor !== undefined ? Number(cursor) : 0;
  if (!mestre && cursor !== undefined
    && (!Number.isSafeInteger(offsetJogador) || offsetJogador < 0
      || offsetJogador > 1_000_000 || String(offsetJogador) !== cursor)) {
    return erro(res, 400, "cursor_invalido");
  }

  if (mestre) {
    const pagina = await db.select().from(worldRoutes).where(and(
      eq(worldRoutes.campaignId, cid),
      ...(incluirArquivados ? [] : [eq(worldRoutes.arquivado, false)]),
      ...(cursor ? [gt(worldRoutes.id, cursor)] : []),
    )).orderBy(asc(worldRoutes.id)).limit(limite + 1).all();
    const temMais = pagina.length > limite;
    const rows = pagina.slice(0, limite);
    const arquivosMapa = await arquivosPorId(cid, rows.map((r) => r.mapaFileId));
    return res.json({
      caminhos: rows.map((r) => caminhoMestre(r, !r.mapaFileId || arquivosMapa.has(r.mapaFileId))),
      visao: "mestre",
      nextCursor: temMais ? rows[rows.length - 1]?.id ?? null : null,
    });
  }

  const characterId = typeof req.query.personagem === "string" ? req.query.personagem : "";
  if (!characterId) return erro(res, 400, "personagem_obrigatorio");
  // Valida role, membership atual, titularidade, tipo/estado do personagem,
  // percepção, rotas e ACL de mapas no mesmo snapshot. Espectador ou ficha
  // antiga/NPC não pode ser usado para consultar a geometria por HTTP direto.
  const saida = db.transaction((tx) => {
    const membership = tx.select({
      id: memberships.id, role: memberships.role, status: memberships.status,
    }).from(memberships).where(and(
      eq(memberships.id, req.membership!.id),
      eq(memberships.campaignId, cid),
      eq(memberships.userId, req.usuario!.id),
    )).limit(1).all()[0];
    if (!membership || membership.status !== "ativo" || membership.role !== "jogador") {
      return { ok: false as const, status: 403, erro: "Sem acesso" };
    }

    const personagem = tx.select({
      id: characters.id, membershipId: characters.membershipId,
      isNpc: characters.isNpc, status: characters.status,
    }).from(characters).where(and(
      eq(characters.id, characterId),
      eq(characters.campaignId, cid),
    )).limit(1).all()[0];
    if (!personagem || personagem.membershipId !== membership.id || personagem.isNpc
      || !STATUS_PERSONAGEM_OK.includes(personagem.status as never)) {
      return { ok: false as const, status: 403, erro: "personagem_sem_permissao" };
    }

    const projecao = entidadesVisiveisNaTx(tx, { campaignId: cid, characterId });
    if (!projecao) return { ok: false as const, status: 404, erro: "personagem_inexistente" };
    const alcance = [...new Set(projecao.alcance)];
    if (alcance.length === 0) {
      return { ok: true as const, caminhos: [], nextCursor: null as string | null };
    }

    // O offset avança sobre as linhas consultadas antes do filtro de ACL.
    const pagina = tx.select().from(worldRoutes).where(and(
      eq(worldRoutes.campaignId, cid),
      eq(worldRoutes.arquivado, false),
      eq(worldRoutes.acesso, "livre"),
      eq(worldRoutes.visibilidade, "publica"),
      inArray(worldRoutes.origemPlaceId, alcance),
      inArray(worldRoutes.destinoPlaceId, alcance),
      // A mesma ACL do motor BFS entra antes de LIMIT/OFFSET, impedindo
      // que mapas privados consumam páginas ou revelem quantidade pelo cursor.
      filtroMapaVisivelNaTxSql(cid, [req.usuario!.id, membership.id]),
    )).orderBy(asc(worldRoutes.id)).limit(limite + 1).offset(offsetJogador).all();
    const temMais = pagina.length > limite;
    const rows = pagina.slice(0, limite);
    const idsArquivos = [...new Set(rows.flatMap((r) => r.mapaFileId ? [r.mapaFileId] : []))];
    const arquivos = idsArquivos.length
      ? tx.select({
          id: files.id, campaignId: files.campaignId, status: files.status,
          visibility: files.visibility, recipients: files.recipients,
        }).from(files).where(and(
          eq(files.campaignId, cid),
          inArray(files.id, idsArquivos),
        )).all()
      : [];
    const arquivosPorId = new Map(arquivos.map((arquivo) => [arquivo.id, arquivo]));
    const membershipIdsMapa = new Set([req.usuario!.id, membership.id]);
    const visiveis = rows.filter((r) => !r.mapaFileId
      || mapaVisivel(arquivosPorId.get(r.mapaFileId), cid, false, membershipIdsMapa));
    return {
      ok: true as const,
      caminhos: visiveis.map((r) => caminhoPublico(
        r, !!r.mapaFileId && mapaVisivel(arquivosPorId.get(r.mapaFileId), cid, false, membershipIdsMapa),
      )),
      nextCursor: temMais ? String(offsetJogador + rows.length) : null,
    };
  });
  if (!saida.ok) return erro(res, saida.status, saida.erro);
  res.json({ caminhos: saida.caminhos, visao: "habitante", nextCursor: saida.nextCursor });
});

navRouter.post("/caminhos", requirePapel("mestre"), async (req, res) => {
  const cid = campanhaId(req);
  const parsed = caminhoCreateSchema.safeParse(req.body ?? {});
  if (!parsed.success) return erro(res, 400, "dados_invalidos", { detalhes: parsed.error.issues });
  const b = parsed.data;
  const dados = {
    ...b,
    acessoRegra: b.acessoRegra?.trim() ?? null,
    geometria: b.geometria,
  };
  const acessoRegraGravada = b.acesso === "condicionado" ? dados.acessoRegra : null;
  const payloadHash = b.requestId
    ? hashPayload({ ...dados, acessoRegra: acessoRegraGravada, requestId: null })
    : null;

  // Idempotência precede validações do estado vivo: um retry do mesmo POST
  // deve devolver a aresta já criada mesmo se um endpoint foi arquivado depois.
  if (b.requestId) {
    const existente = await db.select().from(worldRoutes).where(and(
      eq(worldRoutes.campaignId, cid),
      eq(worldRoutes.requestId, b.requestId),
    )).get();
    if (existente) {
      if (existente.payloadHash !== payloadHash) return erro(res, 409, "requestId_conflito");
      return res.status(200).json({ caminho: caminhoMestre(existente), replay: true });
    }
  }

  const invalido = await validarCaminhoNaCampanha(cid, dados);
  if (invalido) return erro(res, 422, invalido);
  try {
    const resultado = db.transaction((tx) => {
      if (b.requestId) {
        const existente = tx.select().from(worldRoutes).where(and(
          eq(worldRoutes.campaignId, cid),
          eq(worldRoutes.requestId, b.requestId),
        )).get();
        if (existente) {
          if (existente.payloadHash === payloadHash) return { replay: true, caminho: existente };
          return { conflito: true as const };
        }
      }
      const id = randomUUID();
      const agora = new Date();
      tx.insert(worldRoutes).values({
        id, campaignId: cid,
        origemPlaceId: b.origemPlaceId,
        destinoPlaceId: b.destinoPlaceId,
        tipo: b.tipo,
        sentido: b.sentido,
        acesso: b.acesso,
        acessoRegra: acessoRegraGravada,
        visibilidade: b.visibilidade,
        mapaFileId: b.mapaFileId ?? null,
        distanciaMetros: b.distanciaMetros ?? null,
        geometria: b.geometria,
        arquivado: false,
        requestId: b.requestId ?? null,
        payloadHash,
        createdAt: agora, updatedAt: agora,
      }).run();
      return { replay: false, caminho: tx.select().from(worldRoutes).where(eq(worldRoutes.id, id)).get()! };
    });
    if ("conflito" in resultado) return erro(res, 409, "requestId_conflito");
    if (!resultado.replay) {
      await audit(req, "nav.caminho_criar", {
        id: resultado.caminho.id,
        origemPlaceId: resultado.caminho.origemPlaceId,
        destinoPlaceId: resultado.caminho.destinoPlaceId,
        tipo: resultado.caminho.tipo,
        sentido: resultado.caminho.sentido,
      }, { campaignId: cid });
      emitirCampanha(cid, "mapa:atualizado", {});
    }
    res.status(resultado.replay ? 200 : 201).json({
      caminho: caminhoMestre(resultado.caminho),
      ...(resultado.replay ? { replay: true } : {}),
    });
  } catch (e) {
    if (String((e as Error).message).includes("world_routes_request_idx")) return erro(res, 409, "requestId_conflito");
    throw e;
  }
});

navRouter.patch("/caminhos/:id", requirePapel("mestre"), async (req, res) => {
  const cid = campanhaId(req);
  const atual = await db.select().from(worldRoutes).where(and(
    eq(worldRoutes.id, req.params.id),
    eq(worldRoutes.campaignId, cid),
  )).get();
  if (!atual) return erro(res, 404, "caminho_inexistente");
  const parsed = caminhoPatchSchema.safeParse(req.body ?? {});
  if (!parsed.success) return erro(res, 400, "dados_invalidos");
  const b = parsed.data;
  if (atual.arquivado) {
    // Caminho arquivado não pode ser reconfigurado, mas o Mestre precisa
    // poder remover a última referência de um mapa antes de excluir o arquivo.
    // Exigimos o par explícito mapa=null + geometria=[] e nenhum outro campo.
    const campos = Object.keys(b);
    const desvinculoSeguro = b.mapaFileId === null
      && Array.isArray(b.geometria) && b.geometria.length === 0
      && campos.every((campo) => campo === "mapaFileId" || campo === "geometria");
    if (!desvinculoSeguro) return erro(res, 409, "caminho_arquivado");
    db.transaction((tx) => {
      tx.update(worldRoutes).set({
        mapaFileId: null,
        geometria: [],
        updatedAt: new Date(),
      }).where(and(
        eq(worldRoutes.id, atual.id),
        eq(worldRoutes.campaignId, cid),
        eq(worldRoutes.arquivado, true),
      )).run();
    });
    await audit(req, "nav.caminho_mapa_desvincular", {
      id: atual.id,
      mapaFileId: atual.mapaFileId,
      arquivado: true,
    }, { campaignId: cid });
    const atualizado = await db.select().from(worldRoutes).where(eq(worldRoutes.id, atual.id)).get();
    emitirCampanha(cid, "mapa:atualizado", {});
    return res.json({ caminho: caminhoMestre(atualizado!) });
  }
  const dadosNovo = {
    origemPlaceId: b.origemPlaceId ?? atual.origemPlaceId,
    destinoPlaceId: b.destinoPlaceId ?? atual.destinoPlaceId,
    tipo: b.tipo ?? atual.tipo,
    sentido: b.sentido ?? atual.sentido,
    acesso: b.acesso ?? atual.acesso,
    acessoRegra: b.acessoRegra !== undefined ? b.acessoRegra?.trim() ?? null : atual.acessoRegra,
    visibilidade: b.visibilidade ?? atual.visibilidade,
    mapaFileId: b.mapaFileId !== undefined ? b.mapaFileId : atual.mapaFileId,
    distanciaMetros: b.distanciaMetros !== undefined ? b.distanciaMetros : atual.distanciaMetros,
    geometria: b.geometria ?? atual.geometria,
  };
  const invalido = await validarCaminhoNaCampanha(cid, {
    ...dadosNovo,
    geometria: dadosNovo.geometria as { x: number; y: number }[],
  });
  if (invalido) return erro(res, 422, invalido);
  const novo = {
    ...dadosNovo,
    acessoRegra: dadosNovo.acesso === "condicionado" ? dadosNovo.acessoRegra : null,
  };

  db.transaction((tx) => {
    tx.update(worldRoutes).set({ ...novo, updatedAt: new Date() })
      .where(and(eq(worldRoutes.id, atual.id), eq(worldRoutes.campaignId, cid))).run();
  });
  await audit(req, "nav.caminho_alterar", {
    id: atual.id,
    antes: { origemPlaceId: atual.origemPlaceId, destinoPlaceId: atual.destinoPlaceId },
    depois: { origemPlaceId: novo.origemPlaceId, destinoPlaceId: novo.destinoPlaceId },
  }, { campaignId: cid });
  const caminho = await db.select().from(worldRoutes).where(eq(worldRoutes.id, atual.id)).get();
  emitirCampanha(cid, "mapa:atualizado", {});
  res.json({ caminho: caminhoMestre(caminho!) });
});

navRouter.post("/caminhos/:id/arquivar", requirePapel("mestre"), async (req, res) => {
  const cid = campanhaId(req);
  const atual = await db.select().from(worldRoutes).where(and(
    eq(worldRoutes.id, req.params.id), eq(worldRoutes.campaignId, cid),
  )).get();
  if (!atual) return erro(res, 404, "caminho_inexistente");
  if (!atual.arquivado) {
    db.transaction((tx) => {
      tx.update(worldRoutes).set({ arquivado: true, updatedAt: new Date() })
        .where(and(eq(worldRoutes.id, atual.id), eq(worldRoutes.campaignId, cid))).run();
    });
    await audit(req, "nav.caminho_arquivar", { id: atual.id }, { campaignId: cid });
      emitirCampanha(cid, "mapa:atualizado", {});
  }
  const caminho = await db.select().from(worldRoutes).where(eq(worldRoutes.id, atual.id)).get();
  res.json({ caminho: caminhoMestre(caminho!) });
});

// ---------- DESLOCAMENTOS ----------
async function carregarPedido(cid: string, id: string): Promise<Pedido | undefined> {
  return db.select().from(travelRequests)
    .where(and(eq(travelRequests.id, id), eq(travelRequests.campaignId, cid))).get();
}

async function carregarPersonagem(cid: string, id: string) {
  return db.select().from(characters)
    .where(and(eq(characters.id, id), eq(characters.campaignId, cid))).get();
}

/** Revalida elegibilidade do personagem na tx de consumo (N3). */
function personagemInapto(tx: { select: typeof db.select }, p: Pedido): boolean {
  const ch = tx.select({ status: characters.status }).from(characters)
    .where(eq(characters.id, p.characterId)).get();
  return !ch || !(STATUS_PERSONAGEM_OK as readonly string[]).includes(ch.status);
}

/** N1 camada 2: revalida o veículo VIVO no consumo — linha existe,
 *  ownership/characterId conferem com o snapshot do vínculo. */
function veiculoContextoInvalido(tx: { select: typeof db.select }, p: Pedido): boolean {
  const snap = (p.data as Record<string, unknown> | null)?.conducao as { vehicleId?: string; ownership?: string } | undefined;
  if (!snap?.vehicleId) return false;
  const v = tx.select({ characterId: vehicles.characterId, ownership: vehicles.ownership })
    .from(vehicles).where(eq(vehicles.id, snap.vehicleId)).get();
  if (!v) return true;
  if (snap.ownership && v.ownership !== snap.ownership) return true;
  if (v.characterId !== p.characterId) return true;
  return false;
}

navRouter.post("/personagens/:characterId/deslocamento", requirePapel("mestre", "jogador"), async (req, res) => {
  const cid = campanhaId(req);
  const parsed = deslocamentoSchema.safeParse(req.body);
  if (!parsed.success) return erro(res, 400, "dados_invalidos");
  const b = parsed.data;
  const char = await carregarPersonagem(cid, req.params.characterId);
  if (!char) return erro(res, 404, "personagem_inexistente");
  // N3: whitelist de status — rascunho/bloqueada/etc → 403
  if (!(STATUS_PERSONAGEM_OK as readonly string[]).includes(char.status)) {
    return erro(res, 403, "personagem_inapto");
  }
  // Escopo: não-mestre só pede pelo próprio personagem
  if (!isMestre(req)) {
    const mem = await db.select({ userId: memberships.userId }).from(memberships)
      .where(eq(memberships.id, char.membershipId)).get();
    if (mem?.userId !== req.usuario!.id) return erro(res, 404, "personagem_inexistente");
  }
  const destino = await db.select().from(worldPlaces)
    .where(and(eq(worldPlaces.id, b.toPlaceId), eq(worldPlaces.campaignId, cid))).get();
  if (!destino) return erro(res, 404, "destino_inexistente");
  if (destino.arquivado) return erro(res, 409, "destino_indisponivel");
  if (!char.currentPlaceId) return erro(res, 409, "localizacao_nao_fixada");
  if (!b.modo) return erro(res, 400, "dados_invalidos");
  const modo = b.modo;
  const origem = char.currentPlaceId;
  // veículo: ownership=propriedade E do próprio personagem (NAV-13)
  // P3 TG: vehicleId em modo não-veicular → 400 (strict já aceita o campo)
  if (b.vehicleId && modo !== "veiculo_proprio") return erro(res, 400, "vehicleId_incompativel");
  let vehicleId: string | null = null;
  if (modo === "veiculo_proprio") {
    if (!b.vehicleId) return erro(res, 400, "vehicleId_obrigatorio");
    const v = await db.select().from(vehicles)
      .where(and(eq(vehicles.id, b.vehicleId), eq(vehicles.campaignId, cid))).get();
    if (!v) return erro(res, 404, "veiculo_inexistente");
    // compartilhado é inelegível por ESCOPO (403) antes do dono (404)
    if (v.ownership !== "propriedade") return erro(res, 403, "veiculo_indisponivel");
    if (v.characterId !== char.id) return erro(res, 404, "veiculo_inexistente");
    vehicleId = v.id;
  }
  // N4: idempotência requestId + payloadHash
  const reqId = b.requestId ?? b.idempotencyKey ?? null;
  const payloadHash = hashPayload({ toPlaceId: b.toPlaceId, modo, vehicleId, contexto: b.contexto ?? null });
  if (reqId) {
    const existente = await db.select().from(travelRequests)
      .where(and(eq(travelRequests.campaignId, cid), eq(travelRequests.requestId, reqId))).get();
    if (existente) {
      if (existente.payloadHash === payloadHash && existente.characterId === char.id) {
        const proj = isMestre(req) ? pedidoMestre(existente) : pedidoPublico(existente);
        return res.status(200).json({ deslocamento: proj });
      }
      return erro(res, 409, "requestId_conflito");
    }
  }

  // Caminhada e veículo próprio exigem conectividade física explícita.
  // Transporte público permanece no domínio transitRoutes/bookings (C-T2).
  let caminhoFisico: {
    placeIds: string[];
    routeIds: string[];
    visaoMestre: boolean;
    solicitanteUserId: string | null;
    solicitanteMembershipId: string | null;
  } | null = null;
  if (modo === "caminhada" || modo === "veiculo_proprio") {
    const mestreSolicitante = isMestre(req);
    const membershipIdsMapa = mestreSolicitante
      ? []
      : [req.usuario!.id, req.membership!.id];
    const caminho = db.transaction((tx) => buscarCaminhoNaTx(tx, cid, origem, destino.id, {
      visaoMestre: mestreSolicitante,
      membershipIds: membershipIdsMapa,
    }));
    if (!caminho.ok) return erro(res, 409, caminho.codigo);
    caminhoFisico = {
      placeIds: caminho.placeIds,
      routeIds: caminho.routeIds,
      visaoMestre: mestreSolicitante,
      solicitanteUserId: mestreSolicitante ? null : req.usuario!.id,
      solicitanteMembershipId: mestreSolicitante ? null : req.membership!.id,
    };
  }

  const id = randomUUID();
  const agora = new Date();
  // condução: risco declarado em contexto veicular é registrado como
  // marcador em data (NAV-27), mas a EXIGÊNCIA é sempre ato explícito
  // do mestre via /conducao/exigir (N5 — estado nasce nao_exigida).
  const risco = (b.contexto as Record<string, unknown> | undefined)?.risco;
  const riscoConducao = modo === "veiculo_proprio" && typeof risco === "string" && risco !== "nenhum";
  const dataJson: Record<string, unknown> = {
    acessoDestino: { acesso: destino.acesso, acessoRegra: destino.acessoRegra },
    ...(b.contexto ? { contexto: b.contexto } : {}),
    ...(caminhoFisico ? { caminhoFisico } : {}),
    ...(riscoConducao ? { conducao: { risco: true, motivo: `contexto.risco=${risco}` } } : {}),
  };
  try {
    db.transaction((tx) => {
      tx.insert(travelRequests).values({
        id, campaignId: cid, characterId: char.id,
        fromPlaceId: origem, toPlaceId: destino.id, modo,
        vehicleId, status: "pendente", solicitadoPor: req.usuario!.id,
        data: dataJson, requestId: reqId, payloadHash,
        conducaoEstado: "nao_exigida",
        createdAt: agora, updatedAt: agora,
      }).run();
      registrarEventoCivil(tx, {
        campaignId: cid, atorId: req.usuario!.id, characterId: char.id,
        acao: "deslocamento.criar", entidade: "travel_request", entidadeId: id,
        depois: { characterId: char.id, toPlaceId: destino.id, modo, status: "pendente" },
      });
    });
  } catch (e) {
    const msg = String((e as Error).message);
    if (msg.includes("travel_req_ativo_idx") || msg.includes("UNIQUE")) {
      return erro(res, 409, "deslocamento_em_andamento");
    }
    if (msg.includes("travel_req_idem_idx")) return erro(res, 409, "requestId_conflito");
    throw e;
  }
  const pedido = await carregarPedido(cid, id);
  const proj = isMestre(req) ? pedidoMestre(pedido!) : pedidoPublico(pedido!);
  res.status(201).json({ deslocamento: proj });
});

navRouter.get("/deslocamentos", requirePapel("mestre", "jogador"), async (req, res) => {
  const cid = campanhaId(req);
  const conds: SQL[] = [eq(travelRequests.campaignId, cid)];
  const charId = typeof req.query.characterId === "string" ? req.query.characterId : null;
  if (!isMestre(req)) {
    // jogador: só os próprios personagens
    const meus = await db.select({ id: characters.id }).from(characters)
      .innerJoin(memberships, eq(characters.membershipId, memberships.id))
      .where(and(eq(characters.campaignId, cid), eq(memberships.userId, req.usuario!.id))).all();
    const ids = meus.map((m) => m.id);
    if (ids.length === 0) return res.json({ deslocamentos: [] });
    conds.push(charId ? and(eq(travelRequests.characterId, charId), sql`${travelRequests.characterId} in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})`)! : sql`${travelRequests.characterId} in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})`);
  } else if (charId) {
    conds.push(eq(travelRequests.characterId, charId));
  }
  const rows = await db.select().from(travelRequests)
    .where(and(...conds))
    .orderBy(asc(travelRequests.createdAt), asc(travelRequests.id))
    .limit(200).all();
  const mestre = isMestre(req);
  res.json({ deslocamentos: rows.map((p) => mestre ? pedidoMestre(p) : pedidoPublico(p)) });
});

navRouter.get("/deslocamentos/:id", requirePapel("mestre", "jogador"), async (req, res) => {
  const cid = campanhaId(req);
  const p = await carregarPedido(cid, req.params.id);
  if (!p) return erro(res, 404, "deslocamento_inexistente");
  if (!isMestre(req)) {
    const mem = await db.select({ userId: memberships.userId }).from(memberships)
      .innerJoin(characters, eq(characters.membershipId, memberships.id))
      .where(eq(characters.id, p.characterId)).get();
    if (mem?.userId !== req.usuario!.id) return erro(res, 404, "deslocamento_inexistente");
  }
  res.json({ deslocamento: isMestre(req) ? pedidoMestre(p) : pedidoPublico(p) });
});

async function transicaoPedido(
  req: Request,
  res: Response,
  fn: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0], p: Pedido) => { status?: number; erro?: string } | null,
  depoisCommit?: () => void,
) {
  const cid = campanhaId(req);
  const p0 = await carregarPedido(cid, req.params.id);
  if (!p0) return erro(res, 404, "deslocamento_inexistente");
  const out: { v: { status?: number; erro?: string } | null } = { v: null };
  try {
    db.transaction((tx) => {
      // P2 TG 7320560893: re-lê a linha DENTRO da tx — guardas de status
      // não podem usar snapshot stale (transições concorrentes).
      const p = tx.select().from(travelRequests)
        .where(and(eq(travelRequests.id, p0.id), eq(travelRequests.campaignId, cid))).get();
      if (!p) { out.v = { status: 404, erro: "deslocamento_inexistente" }; throw new Error("__nav_transicao_erro__"); }
      out.v = fn(tx, p);
      if (out.v) throw new Error("__nav_transicao_erro__");
    });
  } catch (e) {
    if (String((e as Error).message) === "__nav_transicao_erro__") {
      return erro(res, out.v?.status ?? 409, out.v?.erro ?? "transicao_invalida");
    }
    throw e;
  }
  const atual = await carregarPedido(cid, p0.id);
  const dadosAtuais = (atual?.data ?? {}) as Record<string, unknown>;
  res.json({
    deslocamento: isMestre(req) ? pedidoMestre(atual!) : pedidoPublico(atual!),
    ...(dadosAtuais.destinoArquivado ? { destinoArquivado: true } : {}),
  });
  // Executa efeitos externos somente depois do commit SQLite confirmado.
  depoisCommit?.();
}

const acoesDeslocamento = {
  decidir: async (req: Request, res: Response) => {
    const parsed = decidirSchema.safeParse(req.body ?? {});
    if (!parsed.success) return erro(res, 400, "dados_invalidos");
    const acao = parsed.data.acao;
    if (acao === "negar" && parsed.data.transportaCaixaoPessoal !== undefined) {
      return erro(res, 400, "caixao_so_pode_ser_declarado_em_viagem_autorizada");
    }
    const transportaCaixaoPessoal = acao === "autorizar"
      && parsed.data.transportaCaixaoPessoal === true;
    const novoStatus = acao === "autorizar" ? "autorizado" : "indeferido";
    await transicaoPedido(req, res, (tx, p) => {
      if (p.status !== "pendente") return { status: 409, erro: "transicao_invalida" };
      if (transportaCaixaoPessoal) {
        const validacao = aplicarRegraTorporAoMoverNaTx(
          tx, p.campaignId, p.characterId, true, false,
        );
        if (!validacao.ok) return { status: 409, erro: validacao.erro };
      }
      const dadosPedido = (p.data ?? {}) as Record<string, unknown>;
      const dataNova = {
        ...dadosPedido,
        __torporTransporte: {
          transportaCaixaoPessoal,
          definidoPor: req.usuario!.id,
        },
      };
      tx.update(travelRequests).set({
        status: novoStatus,
        decididoPor: req.usuario!.id,
        motivo: parsed.data.motivo ?? null,
        data: dataNova,
        updatedAt: new Date(),
      }).where(eq(travelRequests.id, p.id)).run();
      registrarEventoCivil(tx, {
        campaignId: p.campaignId, atorId: req.usuario!.id, characterId: p.characterId,
        acao: "deslocamento.decidir", entidade: "travel_request", entidadeId: p.id,
        antes: { status: p.status },
        depois: { status: novoStatus, transportaCaixaoPessoal },
      });
      return null;
    });
  },
  iniciar: async (req: Request, res: Response) => {
    await transicaoPedido(req, res, (tx, p) => {
      if (p.status !== "autorizado") return { status: 409, erro: "transicao_invalida" };
      const dadosPedido = (p.data ?? {}) as Record<string, unknown>;
      const torpor = dadosPedido.__torporTransporte;
      const transportaCaixaoPessoal = !!torpor && typeof torpor === "object"
        && !Array.isArray(torpor)
        && (torpor as Record<string, unknown>).transportaCaixaoPessoal === true;
      const movimentoTorpor = aplicarRegraTorporAoMoverNaTx(
        tx, p.campaignId, p.characterId, transportaCaixaoPessoal, true,
      );
      if (!movimentoTorpor.ok) return { status: 409, erro: movimentoTorpor.erro };
      tx.update(travelRequests).set({ status: "em_andamento", updatedAt: new Date() }).where(eq(travelRequests.id, p.id)).run();
      registrarEventoCivil(tx, {
        campaignId: p.campaignId, atorId: req.usuario!.id, characterId: p.characterId,
        acao: "deslocamento.iniciar", entidade: "travel_request", entidadeId: p.id,
        antes: { status: p.status },
        depois: {
          status: "em_andamento",
          caixaoAcompanhou: movimentoTorpor.caixaoAcompanhou,
          torporInterrompido: movimentoTorpor.torporInterrompido,
        },
      });
      return null;
    });
  },
  concluir: async (req: Request, res: Response) => {
    await transicaoPedido(req, res, (tx, p) => {
      if (!(p.status === "autorizado" || p.status === "em_andamento")) return { status: 409, erro: "transicao_invalida" };
      // P2-1 TG 7320984498: exigida_pendente é BLOQUEANTE — concluir
      // exige revogar (auditado) ou teste_vinculado antes.
      if (p.conducaoEstado === "exigida_pendente") return { status: 409, erro: "conducao_pendente" };
      // N3 revalidação no consumo + N1 veículo vivo
      if (personagemInapto(tx, p)) return { status: 409, erro: "personagem_inapto" };
      if (veiculoContextoInvalido(tx, p)) return { status: 409, erro: "conducao_contexto_invalido" };

      // N-MAPA-3: o snapshot identifica pedidos criados já sob o grafo físico.
      // Revalidar arestas na MESMA tx que grava currentPlaceId impede que uma
      // rota arquivada no meio da viagem seja consumida. Pedidos legados sem
      // snapshot mantêm a semântica anterior para não bloquear viagens em curso.
      const dadosPedido = (p.data ?? {}) as Record<string, unknown>;
      const temSnapshotFisico = !!dadosPedido.caminhoFisico
        && (p.modo === "caminhada" || p.modo === "veiculo_proprio");
      if (temSnapshotFisico) {
        if (!p.fromPlaceId) return { status: 409, erro: "localizacao_nao_fixada" };
        const snapshot = dadosPedido.caminhoFisico as {
          placeIds?: unknown;
          routeIds?: unknown;
          visaoMestre?: unknown;
          solicitanteUserId?: unknown;
          solicitanteMembershipId?: unknown;
        };
        // A conclusão pelo Mestre mantém o escopo de mapa do solicitante
        // original; remover o destinatário do arquivo revoga o caminho.
        const visaoMestre = snapshot.visaoMestre === true;
        const membershipIdsMapa = [
          snapshot.solicitanteUserId,
          snapshot.solicitanteMembershipId,
        ].filter((id): id is string => typeof id === "string");
        if (!visaoMestre && membershipIdsMapa.length !== 2) {
          return { status: 409, erro: "caminho_alterado" };
        }
        if (!caminhoAprovadoValidoNaTx(
          tx, p.campaignId, p.fromPlaceId, p.toPlaceId, snapshot, visaoMestre, membershipIdsMapa,
        )) {
          // A busca só distingue a ausência de caminho de uma alternativa
          // que exigiria outra autorização. Nunca substitui o trajeto.
          const alternativa = buscarCaminhoNaTx(tx, p.campaignId, p.fromPlaceId, p.toPlaceId, {
            visaoMestre,
            membershipIds: membershipIdsMapa,
            permitirDestinoArquivado: true,
          });
          return { status: 409, erro: alternativa.ok ? "caminho_alterado" : alternativa.codigo };
        }
      }

      const agora = new Date();
      // destino arquivado mid-flight é PERMITIDO (N7) — flag p/ auditoria
      const destino = tx.select({ arquivado: worldPlaces.arquivado }).from(worldPlaces)
        .where(eq(worldPlaces.id, p.toPlaceId)).get();
      const dataNovo = {
        ...dadosPedido,
        ...(destino?.arquivado ? { destinoArquivado: true } : {}),
      };
      tx.update(travelRequests).set({
        status: "concluido", concluidoEm: agora, updatedAt: agora,
        data: dataNovo, testeConducaoId: null, conducaoEstado: "nao_exigida",
      }).where(eq(travelRequests.id, p.id)).run();
      tx.update(characters).set({ currentPlaceId: p.toPlaceId, updatedAt: agora })
        .where(eq(characters.id, p.characterId)).run();
      registrarEventoCivil(tx, {
        campaignId: p.campaignId, atorId: req.usuario!.id, characterId: p.characterId,
        acao: "deslocamento.concluir", entidade: "travel_request", entidadeId: p.id,
        antes: { status: p.status }, depois: { status: "concluido", toPlaceId: p.toPlaceId },
      });
      return null;
    }, () => emitirCampanha(campanhaId(req), "mapa:atualizado", {}));
  },
  interromper: async (req: Request, res: Response) => {
    const parsed = motivoSchema.safeParse(req.body ?? {});
    if (!parsed.success) return erro(res, 400, "dados_invalidos");
    await transicaoPedido(req, res, (tx, p) => {
      if (!(STATUS_ATIVOS as readonly string[]).includes(p.status)) return { status: 409, erro: "transicao_invalida" };
      tx.update(travelRequests).set({
        status: "interrompido", motivo: parsed.data.motivo ?? p.motivo, updatedAt: new Date(),
      }).where(eq(travelRequests.id, p.id)).run();
      // N5b: testeConducaoId RETIDO — só revogar limpa
      registrarEventoCivil(tx, {
        campaignId: p.campaignId, atorId: req.usuario!.id, characterId: p.characterId,
        acao: "deslocamento.interromper", entidade: "travel_request", entidadeId: p.id,
        antes: { status: p.status }, depois: { status: "interrompido" },
      });
      return null;
    });
  },
  cancelar: async (req: Request, res: Response) => {
    const parsed = motivoSchema.safeParse(req.body ?? {});
    if (!parsed.success) return erro(res, 400, "dados_invalidos");
    await transicaoPedido(req, res, (tx, p) => {
      if (!(STATUS_ATIVOS as readonly string[]).includes(p.status)) return { status: 409, erro: "transicao_invalida" }
      tx.update(travelRequests).set({
        status: "cancelado", motivo: parsed.data.motivo ?? p.motivo, updatedAt: new Date(),
      }).where(eq(travelRequests.id, p.id)).run();
      registrarEventoCivil(tx, {
        campaignId: p.campaignId, atorId: req.usuario!.id, characterId: p.characterId,
        acao: "deslocamento.cancelar", entidade: "travel_request", entidadeId: p.id,
        antes: { status: p.status }, depois: { status: "cancelado" },
      });
      return null;
    });
  },
};

for (const [verbo, handler] of Object.entries(acoesDeslocamento)) {
  navRouter.post(`/deslocamentos/:id/${verbo}`, requirePapel("mestre"), handler);
}

// ---------- CONDUÇÃO (rev3.1 N1/N5) ----------
navRouter.post("/deslocamentos/:id/conducao/exigir", requirePapel("mestre"), async (req, res) => {
  const cid = campanhaId(req);
  const p = await carregarPedido(cid, req.params.id);
  if (!p) return erro(res, 404, "deslocamento_inexistente");
  if (!(STATUS_ATIVOS as readonly string[]).includes(p.status)) return erro(res, 409, "transicao_invalida");
  if (p.modo !== "veiculo_proprio") return erro(res, 409, "conducao_nao_aplicavel");
  if (p.conducaoEstado !== "nao_exigida") return erro(res, 409, "conducao_ja_exigida");
  db.transaction((tx) => {
    tx.update(travelRequests).set({
      conducaoEstado: "exigida_pendente", data: { ...(p.data as object), conducao: { exigida: true } }, updatedAt: new Date(),
    }).where(eq(travelRequests.id, p.id)).run();
    registrarEventoCivil(tx, {
      campaignId: p.campaignId, atorId: req.usuario!.id, characterId: p.characterId,
      acao: "deslocamento.conducao_exigir", entidade: "travel_request", entidadeId: p.id,
      antes: { conducaoEstado: p.conducaoEstado }, depois: { conducaoEstado: "exigida_pendente" },
    });
  });
  res.json({ deslocamento: pedidoMestre((await carregarPedido(cid, p.id))!) });
});

navRouter.post("/deslocamentos/:id/conducao/revogar", requirePapel("mestre"), async (req, res) => {
  const cid = campanhaId(req);
  const p = await carregarPedido(cid, req.params.id);
  if (!p) return erro(res, 404, "deslocamento_inexistente");
  // P3 TG 7320984498: revogar em pedido terminal reescreve histórico
  if (!(STATUS_ATIVOS as readonly string[]).includes(p.status)) return erro(res, 409, "transicao_invalida");
  const data = { ...(p.data as Record<string, unknown>) };
  delete data.conducao;
  db.transaction((tx) => {
    tx.update(travelRequests).set({
      testeConducaoId: null, conducaoEstado: "nao_exigida", data, updatedAt: new Date(),
    }).where(eq(travelRequests.id, p.id)).run();
    registrarEventoCivil(tx, {
      campaignId: p.campaignId, atorId: req.usuario!.id, characterId: p.characterId,
      acao: "deslocamento.conducao_revogar", entidade: "travel_request", entidadeId: p.id,
      antes: { conducaoEstado: p.conducaoEstado, testeConducaoId: p.testeConducaoId },
      depois: { conducaoEstado: "nao_exigida", testeConducaoId: null },
    });
  });
  res.json({ deslocamento: pedidoMestre((await carregarPedido(cid, p.id))!) });
});

navRouter.post("/deslocamentos/:id/conducao/vincular", requirePapel("mestre", "jogador"), async (req, res) => {
  const cid = campanhaId(req);
  const parsed = vincularSchema.safeParse(req.body ?? {});
  if (!parsed.success) return erro(res, 400, "dados_invalidos");
  const p = await carregarPedido(cid, req.params.id);
  if (!p) return erro(res, 404, "deslocamento_inexistente");
  if (!isMestre(req)) {
    const mem = await db.select({ userId: memberships.userId }).from(memberships)
      .innerJoin(characters, eq(characters.membershipId, memberships.id))
      .where(eq(characters.id, p.characterId)).get();
    if (mem?.userId !== req.usuario!.id) return erro(res, 404, "deslocamento_inexistente");
  }
  if (!(STATUS_ATIVOS as readonly string[]).includes(p.status)) return erro(res, 409, "transicao_invalida");
  if (p.conducaoEstado !== "exigida_pendente") return erro(res, 409, "conducao_nao_exigida");
  // teste D10 real: existe na campanha, resolvido, categoria conducao,
  // do MESMO personagem
  const teste = await db.select().from(tests)
    .where(and(eq(tests.id, parsed.data.testeId), eq(tests.campaignId, cid))).get();
  if (!teste) return erro(res, 404, "teste_inexistente");
  if (teste.status !== "decidido") return erro(res, 409, "teste_nao_resolvido");
  // P2-2 TG 7320984498: outcome presente é obrigatório (valor é
  // insumo narrativo — a consequência é decisão do mestre no decidir)
  if (teste.outcome == null) return erro(res, 409, "teste_sem_outcome");
  if (teste.acaoCategoria !== "conducao") return erro(res, 409, "teste_categoria_invalida");
  if (teste.characterId !== p.characterId) return erro(res, 409, "teste_personagem_divergente");
  // N1 camada 1: veículo vivo e do personagem AGORA (pré-vínculo)
  if (p.vehicleId) {
    const v = await db.select().from(vehicles).where(eq(vehicles.id, p.vehicleId)).get();
    if (!v || v.characterId !== p.characterId || v.ownership !== "propriedade") {
      return erro(res, 409, "conducao_contexto_invalido");
    }
  }
  const skill = teste.skillRef as { campoId?: string } | null;
  const data = {
    ...(p.data as Record<string, unknown>),
    conducao: {
      vehicleId: p.vehicleId, campoId: skill?.campoId ?? null,
      ownership: "propriedade", testeId: teste.id, outcome: teste.outcome,
    },
  };
  try {
    db.transaction((tx) => {
      tx.update(travelRequests).set({
        testeConducaoId: teste.id, conducaoEstado: "teste_vinculado", data, updatedAt: new Date(),
      }).where(eq(travelRequests.id, p.id)).run();
      registrarEventoCivil(tx, {
        campaignId: p.campaignId, atorId: req.usuario!.id, characterId: p.characterId,
        acao: "deslocamento.conducao_vincular", entidade: "travel_request", entidadeId: p.id,
        antes: { conducaoEstado: p.conducaoEstado },
        depois: { conducaoEstado: "teste_vinculado", testeConducaoId: teste.id },
      });
    });
  } catch (e) {
    if (String((e as Error).message).includes("travel_req_teste_idx")) {
      return erro(res, 409, "teste_ja_vinculado");
    }
    throw e;
  }
  res.json({ deslocamento: pedidoMestre((await carregarPedido(cid, p.id))!) });
});

// ---------- RESIDÊNCIA GEOGRÁFICA DE PERSONAGEM (N-MAPA-5) ----------
const residenciaDefinirSchema = z.object({
  anchorPlaceId: z.string().min(1).max(128),
  displayName: z.string().trim().min(3).max(500),
  city: z.string().trim().max(160).nullish(),
  country: z.string().trim().max(120).nullish(),
  lat: z.number().finite().min(-90).max(90),
  lon: z.number().finite().min(-180).max(180),
  osmType: z.string().trim().min(1).max(20),
  osmId: z.string().trim().min(1).max(40),
  osmClass: z.string().trim().max(80).nullish(),
  osmCategory: z.string().trim().max(80).nullish(),
}).strict();

type ResidenciaRow = {
  id: string; campaign_id: string; character_id: string; anchor_place_id: string;
  display_name: string; city: string | null; country: string | null; lat: number; lon: number;
  osm_type: string; osm_id: string; osm_class: string | null; osm_category: string | null;
  created_by: string; created_at: number; updated_at: number; anchor_place_name?: string | null;
};
function projetarResidencia(row: ResidenciaRow) {
  return {
    id: row.id, campaignId: row.campaign_id, characterId: row.character_id,
    anchorPlaceId: row.anchor_place_id, anchorPlaceName: row.anchor_place_name ?? null,
    displayName: row.display_name, city: row.city, country: row.country,
    lat: row.lat, lon: row.lon, osmType: row.osm_type, osmId: row.osm_id,
    osmClass: row.osm_class, osmCategory: row.osm_category,
    createdAt: row.created_at, updatedAt: row.updated_at,
    source: "OpenStreetMap", etapaFinal: "aproximada",
  };
}
function lerResidenciaAutorizadaNaTx(
  cid: string,
  characterId: string,
  req: Request,
): { autorizada: boolean; residencia?: ResidenciaRow } {
  return db.$client.transaction(() => {
    const personagem = db.$client.prepare(
      "SELECT membership_id, is_npc, status FROM characters WHERE id = ? AND campaign_id = ?",
    ).get(characterId, cid) as {
      membership_id: string | null; is_npc: number; status: string;
    } | undefined;
    if (!personagem) return { autorizada: false };

    if (!isMestre(req)) {
      if (personagem.is_npc || !(STATUS_PERSONAGEM_OK as readonly string[]).includes(personagem.status)) {
        return { autorizada: false };
      }
      const membership = db.$client.prepare(
        "SELECT user_id, role, status FROM memberships WHERE id = ? AND campaign_id = ?",
      ).get(personagem.membership_id, cid) as {
        user_id: string; role: string; status: string;
      } | undefined;
      if (membership?.user_id !== req.usuario!.id
        || membership.role !== "jogador"
        || membership.status !== "ativo"
        || req.membership?.id !== personagem.membership_id) {
        return { autorizada: false };
      }
    }

    const residencia = db.$client.prepare(
      "SELECT cr.*, wp.nome AS anchor_place_name FROM character_residences cr LEFT JOIN world_places wp ON wp.id = cr.anchor_place_id AND wp.campaign_id = cr.campaign_id WHERE cr.campaign_id = ? AND cr.character_id = ?",
    ).get(cid, characterId) as ResidenciaRow | undefined;
    return { autorizada: true, ...(residencia ? { residencia } : {}) };
  })();
}

navRouter.get("/geocodificar", requirePapel("mestre"), async (req, res) => {
  const consulta = typeof req.query.q === "string" ? req.query.q : "";
  try {
    const resultados = await geocodificadorNominatim.buscar(consulta);
    res.setHeader("Cache-Control", "private, no-store");
    return res.json({ resultados, atribuicao: "© OpenStreetMap contributors · ODbL" });
  } catch (e) {
    if (e instanceof GeocodificadorError) {
      const status = e.code === "consulta_invalida" ? 400
        : e.code === "provedor_limite" ? 429 : 503;
      return erro(res, status, e.code, { mensagem: e.message });
    }
    throw e;
  }
});

navRouter.get("/personagens/:characterId/residencia", requirePapel("mestre", "jogador"), async (req, res) => {
  const cid = campanhaId(req);
  const characterId = req.params.characterId;
  const leitura = lerResidenciaAutorizadaNaTx(cid, characterId, req);
  if (!leitura.autorizada) return erro(res, 404, "personagem_inexistente");
  res.setHeader("Cache-Control", "private, no-store");
  return res.json({ residencia: leitura.residencia ? projetarResidencia(leitura.residencia) : null });
});

navRouter.put("/personagens/:characterId/residencia", requirePapel("mestre"), async (req, res) => {
  const cid = campanhaId(req);
  const characterId = req.params.characterId;
  const parsed = residenciaDefinirSchema.safeParse(req.body);
  if (!parsed.success) return erro(res, 400, "dados_invalidos", { detalhes: parsed.error.issues });
  const personagem = await carregarPersonagem(cid, characterId);
  if (!personagem) return erro(res, 404, "personagem_inexistente");
  const anchor = await db.select({
    id: worldPlaces.id, nome: worldPlaces.nome, acesso: worldPlaces.acesso, arquivado: worldPlaces.arquivado,
  }).from(worldPlaces).where(and(
    eq(worldPlaces.id, parsed.data.anchorPlaceId),
    eq(worldPlaces.campaignId, cid),
  )).get();
  if (!anchor) return erro(res, 404, "ponto_de_acesso_inexistente");
  if (anchor.arquivado) return erro(res, 409, "ponto_de_acesso_arquivado");
  if (anchor.acesso !== "livre") return erro(res, 409, "ponto_de_acesso_nao_publico");
  const b = parsed.data;
  const agora = Date.now();
  const id = randomUUID();
  db.$client.prepare(`
    INSERT INTO character_residences
      (id,campaign_id,character_id,anchor_place_id,display_name,city,country,lat,lon,
       osm_type,osm_id,osm_class,osm_category,created_by,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(campaign_id,character_id) DO UPDATE SET
      anchor_place_id=excluded.anchor_place_id, display_name=excluded.display_name,
      city=excluded.city, country=excluded.country, lat=excluded.lat, lon=excluded.lon,
      osm_type=excluded.osm_type, osm_id=excluded.osm_id, osm_class=excluded.osm_class,
      osm_category=excluded.osm_category, created_by=excluded.created_by, updated_at=excluded.updated_at
  `).run(
    id,cid,characterId,b.anchorPlaceId,b.displayName,b.city ?? null,b.country ?? null,
    b.lat,b.lon,b.osmType,b.osmId,b.osmClass ?? null,b.osmCategory ?? null,
    req.usuario!.id,agora,agora,
  );
  const row = db.$client.prepare(
    "SELECT cr.*, wp.nome AS anchor_place_name FROM character_residences cr LEFT JOIN world_places wp ON wp.id = cr.anchor_place_id AND wp.campaign_id = cr.campaign_id WHERE cr.campaign_id = ? AND cr.character_id = ?",
  ).get(cid, characterId) as ResidenciaRow;
  await audit(req, "nav.residencia_definir", {
    characterId, anchorPlaceId: b.anchorPlaceId, osmType: b.osmType, osmId: b.osmId,
  }, { campaignId: cid });
  emitirCampanha(cid, "mapa:atualizado", {});
  return res.status(200).json({ residencia: projetarResidencia(row) });
});

navRouter.delete("/personagens/:characterId/residencia", requirePapel("mestre"), async (req, res) => {
  const cid = campanhaId(req);
  const characterId = req.params.characterId;
  const personagem = await carregarPersonagem(cid, characterId);
  if (!personagem) return erro(res, 404, "personagem_inexistente");
  const resultado = db.$client.prepare(
    "DELETE FROM character_residences WHERE campaign_id = ? AND character_id = ?",
  ).run(cid, characterId);
  if (resultado.changes > 0) {
    await audit(req, "nav.residencia_remover", { characterId }, { campaignId: cid });
    emitirCampanha(cid, "mapa:atualizado", {});
  }
  return res.json({ ok: true, removida: resultado.changes > 0 });
});

// ---------- LOCALIZAÇÃO / REPOSICIONAR ----------
navRouter.post("/personagens/:characterId/reposicionar", requirePapel("mestre"), async (req, res) => {
  const cid = campanhaId(req);
  const parsed = z.object({
    placeId: z.string().min(1),
    transportaCaixaoPessoal: z.boolean().optional(),
  }).strict().safeParse(req.body ?? {});
  if (!parsed.success) return erro(res, 400, "dados_invalidos");
  const char = await carregarPersonagem(cid, req.params.characterId);
  if (!char) return erro(res, 404, "personagem_inexistente");
  const agora = new Date();

  // Movimento, validação do local, regra de torpor e currentPlaceId são
  // aplicados no mesmo snapshot SQLite. A leitura anterior de carregarPersonagem
  // serve apenas para localizar o registro; a decisão usa o registro atual.
  const resultado = db.transaction((tx) => {
    const atual = tx.select().from(characters).where(and(
      eq(characters.id, char.id),
      eq(characters.campaignId, cid),
    )).get();
    if (!atual) return { ok: false as const, status: 404, erro: "personagem_inexistente" };

    const dados = atual.data && typeof atual.data === "object" && !Array.isArray(atual.data)
      ? atual.data as Record<string, unknown> : {};
    const viagem = dados.__viagem && typeof dados.__viagem === "object" && !Array.isArray(dados.__viagem)
      ? dados.__viagem as Record<string, unknown> : {};
    if (viagem.status === "pendente" || viagem.status === "em_transito") {
      return { ok: false as const, status: 409, erro: "deslocamento_ativo" };
    }

    const lugar = tx.select().from(worldPlaces).where(and(
      eq(worldPlaces.id, parsed.data.placeId),
      eq(worldPlaces.campaignId, cid),
      eq(worldPlaces.arquivado, false),
    )).get();
    if (!lugar) return { ok: false as const, status: 404, erro: "lugar_inexistente" };

    const localizacaoAlterada = atual.currentPlaceId !== lugar.id;
    let movimento: ResultadoTorporMovimento | undefined;
    if (localizacaoAlterada) {
      movimento = aplicarRegraTorporAoMoverNaTx(
        tx, cid, atual.id, parsed.data.transportaCaixaoPessoal === true, true,
      );
      if (!movimento.ok) {
        return { ok: false as const, status: 409, erro: movimento.erro };
      }
    }

    tx.update(characters).set({ currentPlaceId: lugar.id, updatedAt: agora })
      .where(and(eq(characters.id, atual.id), eq(characters.campaignId, cid))).run();
    registrarEventoCivil(tx, {
      campaignId: cid, atorId: req.usuario!.id, characterId: atual.id,
      acao: "deslocamento.reposicionar", entidade: "world_place", entidadeId: lugar.id,
      antes: { characterId: atual.id, placeId: atual.currentPlaceId },
      depois: {
        characterId: atual.id,
        placeId: lugar.id,
        caixaoAcompanhou: movimento?.ok ? movimento.caixaoAcompanhou : false,
        torporInterrompido: movimento?.ok ? movimento.torporInterrompido : false,
      },
    });
    return {
      ok: true as const,
      characterId: atual.id,
      previousPlaceId: atual.currentPlaceId,
      placeId: lugar.id,
      localizacaoAlterada,
      movimento,
    };
  });

  if (!resultado.ok) return erro(res, resultado.status, resultado.erro);
  await audit(req, "nav.reposicionar", {
    characterId: resultado.characterId,
    previousPlaceId: resultado.previousPlaceId,
    placeId: resultado.placeId,
    caixaoAcompanhou: resultado.movimento?.ok ? resultado.movimento.caixaoAcompanhou : false,
    torporInterrompido: resultado.movimento?.ok ? resultado.movimento.torporInterrompido : false,
  }, { campaignId: cid });
  if (resultado.localizacaoAlterada) emitirCampanha(cid, "mapa:atualizado", {});
  res.json({ personagem: { id: resultado.characterId, currentPlaceId: resultado.placeId } });
});

navRouter.get("/personagens/:characterId/localizacao", requirePapel("mestre", "jogador"), async (req, res) => {
  const cid = campanhaId(req);
  const char = await carregarPersonagem(cid, req.params.characterId);
  if (!char) return erro(res, 404, "personagem_inexistente");
  if (!isMestre(req)) {
    const mem = await db.select({ userId: memberships.userId }).from(memberships)
      .where(eq(memberships.id, char.membershipId)).get();
    if (mem?.userId !== req.usuario!.id) return erro(res, 404, "personagem_inexistente");
  }
  let lugar = null;
  if (char.currentPlaceId) {
    lugar = await db.select().from(worldPlaces)
      .where(and(eq(worldPlaces.id, char.currentPlaceId), eq(worldPlaces.campaignId, cid))).get() ?? null;
  }
  const mestre = isMestre(req);
  res.json({
    localizacao: {
      characterId: char.id,
      placeId: char.currentPlaceId,
      lugar: lugar ? (mestre ? lugarMestre(lugar) : lugarPublico(lugar, false)) : null,
    },
  });
});
