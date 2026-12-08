// Alcance perceptível — N-MAPA-1 (#522, contrato TG `7506791566`).
//
// Fonte única de "o que um personagem percebe", reutilizável por
// N-JOGADOR-NA-CENA, N-MAPA-2 (endpoint do mapa) e N-VIVO (percepção
// de NPCs no motor). Regras do contrato:
//  - alcance = currentPlaceId do personagem + places declarados em
//    `world_places.data.vizinhos` (array de placeIds editado pelo
//    Mestre — adjudicação TG: opção (a), sem migration);
//  - adjacência é DIRIGIDA: A→B não implica B→A; `vizinhos` é
//    declarações de saída do lugar, não simetria automática;
//  - fail-closed: lugar inexistente, sem `vizinhos` válido ou
//    personagem sem `currentPlaceId` ⇒ alcance vazio/unitário —
//    nunca derivar de parentId/território (hierarquia administrativa
//    ≠ adjacência espacial) e nunca raio por coordenadas (posX/posY
//    são só para renderização, Dono proibiu distância sem escala);
//  - projeção carrega somente campos seguros — nunca necessidades,
//    dinheiro, `data` interno ou segredos. A filtragem por papel
//    (o que o Jogador pode legitimamente conhecer, ex.: espécie
//    sobrenatural) é decisão do consumidor (N-MAPA-2), não desta
//    lib — ela responde "onde o personagem está e quem mais está
//    nos lugares perceptíveis".
import { and, eq, inArray } from "drizzle-orm";
import { characters, employments, sheetVersions, worldPlaces } from "../db/schema.js";
import { estruturaFichaSchema, type EstruturaFicha } from "./ficha.js";
import { categoriaEspecieMorte, type CategoriaMorte } from "./mortes.js";
import { carregarRegrasSincrono } from "./regras.js";
import { morteVigente } from "./morte.js";
import type { Tx } from "./titularidade.js";

/** Status que participa do mundo perceptível — mesmo critério de
 *  "ativo" de npc-visibility/simulação. Morto vigente também fica
 *  fora: corpo sem vida não é habitante perceptível da cena. */
const STATUS_PERCEPTIVEIS = ["aprovada", "reaberta"] as const;

export interface LugarMinimo {
  id: string;
  data: unknown;
}

/** vizinhos declarados em data.vizinhos — array de strings
 *  (placeIds). Inválido/ausente ⇒ []. */
function vizinhosDe(data: unknown): string[] {
  const d = data && typeof data === "object" && !Array.isArray(data)
    ? data as Record<string, unknown> : {};
  const v = d.vizinhos;
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is string => typeof x === "string" && x.length > 0);
}

/** Alcance perceptível a partir de um lugar: o próprio placeId +
 *  vizinhos declarados QUE EXISTEM em `places`. Dirigido, fail-closed.
 *  placeId null/inexistente ⇒ conjunto vazio. */
export function alcancePerceptivelDe(
  placeId: string | null | undefined,
  places: readonly LugarMinimo[],
): Set<string> {
  const alcance = new Set<string>();
  if (!placeId) return alcance;
  const porId = new Map(places.map((p) => [p.id, p]));
  const atual = porId.get(placeId);
  if (!atual) return alcance;
  alcance.add(placeId);
  for (const viz of vizinhosDe(atual.data)) {
    if (porId.has(viz)) alcance.add(viz);
  }
  return alcance;
}

export interface PersonagemVisivel {
  id: string;
  nome: string;
  placeId: string | null;
  papel: "npc" | "jogador";
  self: boolean;
  especie: string | null;          // rótulo/categoria canônica ou null
  especieCategoria: CategoriaMorte | null;
  emprego: string | null;          // cargo ativo resumido ou null
}

export interface ProjecaoVisivel {
  alcance: string[];
  lugares: { id: string; nome: string; tipo: string; posX: number | null; posY: number | null }[];
  npcs: Omit<PersonagemVisivel, "self">[];
  jogadores: Omit<PersonagemVisivel, "self">[];
  proprio: PersonagemVisivel | null;
}

interface LinhaPersonagem {
  id: string;
  name: string;
  isNpc: boolean;
  status: string;
  currentPlaceId: string | null;
  templateVersionId: string | null;
  data: unknown;
}

function dadosDe(data: unknown): Record<string, unknown> {
  return data && typeof data === "object" && !Array.isArray(data)
    ? data as Record<string, unknown> : {};
}

/** Projeção de visibilidade por proximidade para UM personagem.
 *  Retorna null quando o personagem não existe/não está ativo. */
export function entidadesVisiveisNaTx(
  tx: Tx,
  e: { campaignId: string; characterId: string },
): ProjecaoVisivel | null {
  const [eu] = tx.select({
    id: characters.id, name: characters.name, isNpc: characters.isNpc,
    status: characters.status, currentPlaceId: characters.currentPlaceId,
    templateVersionId: characters.templateVersionId, data: characters.data,
  }).from(characters)
    .where(and(eq(characters.id, e.characterId), eq(characters.campaignId, e.campaignId)))
    .limit(1).all() as unknown as LinhaPersonagem[];
  if (!eu || !STATUS_PERCEPTIVEIS.includes(eu.status as never)) return null;
  if (morteVigente(dadosDe(eu.data))) return null;

  const places = tx.select({ id: worldPlaces.id, nome: worldPlaces.nome, tipo: worldPlaces.tipo, posX: worldPlaces.posX, posY: worldPlaces.posY, data: worldPlaces.data })
    .from(worldPlaces)
    .where(and(eq(worldPlaces.campaignId, e.campaignId), eq(worldPlaces.arquivado, false)))
    .all();

  const alcance = alcancePerceptivelDe(eu.currentPlaceId, places);
  const alcanceArr = [...alcance];

  // Lugares perceptíveis — dados de renderização apenas.
  const lugares = places
    .filter((p) => alcance.has(p.id))
    .map((p) => ({ id: p.id, nome: p.nome, tipo: p.tipo, posX: p.posX, posY: p.posY }));

  // Personagens nos lugares perceptíveis (mesmo placeId ∈ alcance).
  const linhas = alcanceArr.length === 0 ? [] : tx.select({
    id: characters.id, name: characters.name, isNpc: characters.isNpc,
    status: characters.status, currentPlaceId: characters.currentPlaceId,
    templateVersionId: characters.templateVersionId, data: characters.data,
  }).from(characters).where(and(
    eq(characters.campaignId, e.campaignId),
    inArray(characters.currentPlaceId, alcanceArr),
  )).all() as unknown as LinhaPersonagem[];

  const ativos = linhas.filter((l) =>
    STATUS_PERCEPTIVEIS.includes(l.status as never) && !morteVigente(dadosDe(l.data)));

  // Espécie canônica (config.sangue) — cache de estruturas por template.
  const regras = carregarRegrasSincrono(tx, e.campaignId);
  const configSangue = (regras?.config?.sangue ?? null) as Parameters<typeof categoriaEspecieMorte>[2];
  const estruturas = new Map<string, EstruturaFicha | null>();
  const estruturaDe = (tvid: string | null) => {
    if (!tvid) return null;
    if (!estruturas.has(tvid)) {
      const [ver] = tx.select({ structure: sheetVersions.structure })
        .from(sheetVersions).where(eq(sheetVersions.id, tvid)).limit(1).all();
      const parse = ver?.structure ? estruturaFichaSchema.safeParse(ver.structure) : null;
      estruturas.set(tvid, parse?.success ? parse.data : null);
    }
    return estruturas.get(tvid) ?? null;
  };
  const especieDe = (l: LinhaPersonagem): { especie: string | null; categoria: CategoriaMorte | null } => {
    const est = estruturaDe(l.templateVersionId);
    if (!est) return { especie: null, categoria: null };
    const r = categoriaEspecieMorte(est, dadosDe(l.data), configSangue);
    return { especie: r.rotulo ?? r.categoria, categoria: r.categoria };
  };

  // Emprego ativo resumido — cargo do vínculo vigente (1 por personagem).
  const ids = ativos.map((l) => l.id);
  const empregos = ids.length === 0 ? [] : tx.select({
    characterId: employments.characterId, cargo: employments.cargo,
  }).from(employments).where(and(
    eq(employments.campaignId, e.campaignId),
    eq(employments.status, "ativo"),
    inArray(employments.characterId, ids),
  )).all();
  const cargoDe = new Map<string, string>();
  for (const j of empregos) if (!cargoDe.has(j.characterId)) cargoDe.set(j.characterId, j.cargo);

  const proj = (l: LinhaPersonagem): PersonagemVisivel => {
    const esp = especieDe(l);
    return {
      id: l.id, nome: l.name, placeId: l.currentPlaceId,
      papel: l.isNpc ? "npc" : "jogador", self: l.id === e.characterId,
      especie: esp.especie, especieCategoria: esp.categoria,
      emprego: cargoDe.get(l.id) ?? null,
    };
  };

  const visiveis = ativos.map(proj);
  const proprio = visiveis.find((v) => v.self) ?? null;

  const semSelf = (v: PersonagemVisivel): Omit<PersonagemVisivel, "self"> => {
    const { self: _self, ...resto } = v;
    return resto;
  };

  return {
    alcance: alcanceArr,
    lugares,
    npcs: visiveis.filter((v) => v.papel === "npc" && !v.self).map(semSelf),
    jogadores: visiveis.filter((v) => v.papel === "jogador" && !v.self).map(semSelf),
    proprio,
  };
}

/** Mapa characterId → conjunto de lugares perceptíveis — para projeções
 *  em lote (ex.: lista de NPCs que percebem um evento). Personagens
 *  inexistentes/inativos ficam fora do mapa. */
export function projecaoVisivelNaTx(
  tx: Tx,
  e: { campaignId: string; characterIds: string[] },
): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  if (e.characterIds.length === 0) return out;
  const places = tx.select({ id: worldPlaces.id, data: worldPlaces.data })
    .from(worldPlaces)
    .where(and(eq(worldPlaces.campaignId, e.campaignId), eq(worldPlaces.arquivado, false)))
    .all() as unknown as LugarMinimo[];
  const linhas = tx.select({ id: characters.id, status: characters.status, currentPlaceId: characters.currentPlaceId, data: characters.data })
    .from(characters).where(and(
      eq(characters.campaignId, e.campaignId),
      inArray(characters.id, e.characterIds),
    )).all() as unknown as { id: string; status: string; currentPlaceId: string | null; data: unknown }[];
  for (const l of linhas) {
    if (!STATUS_PERCEPTIVEIS.includes(l.status as never)) continue;
    if (morteVigente(dadosDe(l.data))) continue;
    out.set(l.id, alcancePerceptivelDe(l.currentPlaceId, places));
  }
  return out;
}
