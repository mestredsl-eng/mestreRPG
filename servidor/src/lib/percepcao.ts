// Alcance perceptível — N-MAPA-1 (#522, contrato TG `7506791566` +
// endurecimento da auditoria do Dono `7507214503`).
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
//  - leitura LIMITADA: nunca varre todos os world_places — busca o
//    lugar atual, extrai `data.vizinhos` e consulta só os IDs
//    declarados (auditoria: O(P) por projeção é proibido);
//  - gate de acesso (audit ponto 2): para visão de habitante, places
//    com `acesso !== 'livre'` NÃO entram na projeção — nem como
//    lugar, nem como origem de ocupantes visíveis. O lugar ATUAL do
//    próprio personagem é exceção (ele está lá). `visaoMestre`
//    ignora o gate (uso administrativo/futuro);
//  - espécie NÃO é auto-revelada (audit ponto 1): a classificação
//    canônica (config.sangue) é interna do motor; na projeção de
//    terceiros `especie`/`especieCategoria` saem null por padrão e
//    só aparecem quando o consumidor declara conhecimento
//    autorizado via `especiesConhecidas` (ex.: npc_memoria,
//    revelação do Mestre) ou `visaoMestre`. O próprio personagem
//    recebe a própria espécie (permissões da ficha são do
//    consumidor — overrides de campo);
//  - projeção carrega somente campos seguros — nunca `data`
//    interno, necessidades, dinheiro ou segredos. A filtragem por
//    papel é decisão do consumidor, não desta lib.
import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import { characters, employments, sheetVersions, worldPlaces } from "../db/schema.js";
import { estruturaFichaSchema, type EstruturaFicha } from "./ficha.js";
import { categoriaEspecieMorte, type CategoriaMorte } from "./mortes.js";
import { carregarRegrasSincrono } from "./regras.js";
import { morteVigente } from "./morte.js";
import { npcExpostoPublicamente } from "./npc-visibility.js";
import { retratoGaleriaPorId, urlRetratoGaleria } from "./retratos.js";
import { mapasVisiveisNaTx, trechosAutorizadosNaTx, type TrechoParaAutorizacao } from "./caminhos.js";
import type { Tx } from "./titularidade.js";

/** Status que participa do mundo perceptível — mesmo critério de
 *  "ativo" de npc-visibility/simulação. Morto vigente também fica
 *  fora: corpo sem vida não é habitante perceptível da cena. */
const STATUS_PERCEPTIVEIS = ["aprovada", "reaberta"] as const;

export interface LugarPerceptivo {
  id: string;
  data: unknown;
  acesso?: string | null;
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
 *  placeId null/inexistente ⇒ conjunto vazio. `places` deve conter o
 *  lugar atual e seus vizinhos declarados (subset carregado pelo
 *  caller — a lib nunca assume geografia completa). */
export function alcancePerceptivelDe(
  placeId: string | null | undefined,
  places: readonly LugarPerceptivo[],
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

/** Places visíveis para visão de habitante: próprio lugar do
 *  personagem + vizinhos com acesso 'livre'. Lugares
 *  restritos/condicionados não são projetados (fail-closed) — o
 *  observador não sabe nem que existem. visaoMestre ⇒ tudo. */
function filtrarAcessoHabitante(
  alcance: Set<string>,
  porId: Map<string, LugarPerceptivo>,
  lugarAtualId: string | null,
): Set<string> {
  const visiveis = new Set<string>();
  for (const id of alcance) {
    if (id === lugarAtualId) { visiveis.add(id); continue; }
    const p = porId.get(id);
    if (p && (p.acesso ?? "livre") === "livre") visiveis.add(id);
  }
  return visiveis;
}

export interface DeslocamentoVisivel {
  estado: "em_transito" | "aguardando";
  /** Modalidade só é revelada a quem pode observar o trecho ou ao Mestre. */
  modoTransporte: string | null;
  /** Finalidade é informação administrativa; nunca projetada ao habitante. */
  finalidade: string | null;
  origemTrechoPlaceId: string | null;
  destinoTrechoPlaceId: string | null;
  /** Objetivo final nunca é revelado ao habitante, mesmo fora do alcance. */
  objetivoPlaceId: string | null;
  routeId: string | null;
}

export interface PersonagemVisivel {
  id: string;
  nome: string;
  placeId: string | null;
  papel: "npc" | "jogador";
  self: boolean;
  especie: string | null;          // null quando não autorizada
  especieCategoria: CategoriaMorte | null;
  emprego: string | null;          // cargo ativo resumido ou null
  retrato: { tipo: "galeria" | "arquivo"; url: string } | null;
  deslocamento: DeslocamentoVisivel | null;
}

export interface ProjecaoVisivel {
  alcance: string[];
  lugares: { id: string; nome: string; tipo: string; posX: number | null; posY: number | null; mapaFileId?: string | null }[];
  npcs: Omit<PersonagemVisivel, "self">[];
  jogadores: Omit<PersonagemVisivel, "self">[];
  proprio: PersonagemVisivel | null;
  /** Cursor numérico opaco (offset) para carregar os próximos ocupantes da cena. */
  proximoCursorPersonagens: string | null;
}

export interface OpcoesPercepcao {
  /** Visão administrativa — ignora gate de acesso e revela espécie.
   *  Uso interno/Mestre; o endpoint de jogador NUNCA passa true. */
  visaoMestre?: boolean;
  /** Ids de personagens cuja espécie o observador conhece
   *  legitimamente (memória, revelação, ficha própria já tratada). */
  especiesConhecidas?: ReadonlySet<string>;
  /** Usuário e membership do observador, para ACL de mapas das rotas. */
  membershipIds?: string[];
  /** Paginação limitada dos ocupantes; cursor é offset de linhas candidatas, não um ID. */
  cursorPersonagens?: number;
  limitePersonagens?: number;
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

interface LugarRow {
  id: string;
  nome: string;
  tipo: string;
  posX: number | null;
  posY: number | null;
  mapaFileId: string | null;
  acesso: string;
  data: unknown;
}

function dadosDe(data: unknown): Record<string, unknown> {
  return data && typeof data === "object" && !Array.isArray(data)
    ? data as Record<string, unknown> : {};
}

/** Retrato seguro para a projeção espacial. Arquivos próprios continuam
 * protegidos pelo endpoint; o observador é incluído para validar que
 * personagens de terceiros permanecem perceptíveis à cena consultada. */
function retratoMapaDe(data: unknown, personagemId: string, observadorId: string) {
  const referencia = dadosDe(data).__retrato;
  if (!referencia || typeof referencia !== "object" || Array.isArray(referencia)) return null;
  const retrato = referencia as Record<string, unknown>;
  if (retrato.tipo === "galeria" && typeof retrato.id === "string") {
    const item = retratoGaleriaPorId(retrato.id);
    return item ? { tipo: "galeria" as const, url: urlRetratoGaleria(item) } : null;
  }
  if (retrato.tipo === "arquivo" && typeof retrato.arquivoId === "string" && retrato.arquivoId.trim()) {
    return {
      tipo: "arquivo" as const,
      url: `/api/characters/${encodeURIComponent(personagemId)}/retrato/imagem?observador=${encodeURIComponent(observadorId)}`,
    };
  }
  return null;
}

const MODOS_TRANSPORTE_VALIDOS = new Set([
  "caminhada", "bicicleta", "veiculo_proprio", "veiculo_compartilhado",
  "veiculo_alugado", "app_transporte", "transporte_publico",
]);

/**
 * Projeta apenas o estado físico observável da viagem atual do NPC.
 * Não expõe o objetivo final, finalidade ou plano pendente a habitantes.
 * O próximo trecho só é identificável se origem e destino já pertencem ao
 * alcance perceptível do observador.
 */
function trechoAtualDaViagem(personagem: LinhaPersonagem): TrechoParaAutorizacao | null {
  if (!personagem.isNpc) return null;
  const viagem = dadosDe(dadosDe(personagem.data).__viagem);
  if (viagem.status !== "em_transito") return null;
  const placeIds = Array.isArray(viagem.placeIds)
    && viagem.placeIds.every((x) => typeof x === "string" && x.length > 0)
    ? viagem.placeIds as string[] : null;
  const routeIds = Array.isArray(viagem.routeIds)
    && viagem.routeIds.every((x) => typeof x === "string" && x.length > 0)
    ? viagem.routeIds as string[] : null;
  const passo = viagem.passo;
  if (!placeIds || !routeIds || typeof passo !== "number" || !Number.isSafeInteger(passo)
    || passo < 0 || passo >= routeIds.length
    || routeIds.length !== placeIds.length - 1
    || placeIds[passo] !== personagem.currentPlaceId) return null;
  return {
    routeId: routeIds[passo],
    origemPlaceId: placeIds[passo],
    destinoPlaceId: placeIds[passo + 1],
  };
}

/**
 * Projeta somente o estado da viagem permitido pela percepção E pela ACL
 * da aresta. Uma rota não autorizada nunca revela modalidade, endpoints ou ID.
 */
function deslocamentoVisivelDe(
  personagem: LinhaPersonagem,
  alcance: ReadonlySet<string>,
  visaoMestre: boolean,
  rotaAutorizada: boolean,
): DeslocamentoVisivel | null {
  if (!personagem.isNpc) return null;
  const viagem = dadosDe(dadosDe(personagem.data).__viagem);
  const estado = viagem.status;
  const finalidadeBruta = viagem.finalidade;
  const finalidade = finalidadeBruta === "trabalho" || finalidadeBruta === "residencia"
    || finalidadeBruta === "sanitario" ? finalidadeBruta : null;
  const objetivo = typeof viagem.destinoPlaceId === "string" ? viagem.destinoPlaceId : null;

  if (estado === "pendente") {
    if (!visaoMestre) return null;
    return {
      estado: "aguardando",
      modoTransporte: null,
      finalidade,
      origemTrechoPlaceId: null,
      destinoTrechoPlaceId: null,
      objetivoPlaceId: objetivo && alcance.has(objetivo) ? objetivo : null,
      routeId: null,
    };
  }
  if (estado !== "em_transito") return null;

  const trecho = trechoAtualDaViagem(personagem);
  if (!trecho) return null;
  const trechoNoAlcance = alcance.has(trecho.origemPlaceId) && alcance.has(trecho.destinoPlaceId);
  const trechoVisivel = rotaAutorizada && (visaoMestre || trechoNoAlcance);
  const modoBruto = viagem.modoTransporte;
  const modoTransporte = trechoVisivel && typeof modoBruto === "string"
    && MODOS_TRANSPORTE_VALIDOS.has(modoBruto) ? modoBruto : null;

  return {
    estado: "em_transito",
    modoTransporte,
    finalidade: visaoMestre ? finalidade : null,
    origemTrechoPlaceId: trechoVisivel ? trecho.origemPlaceId : null,
    destinoTrechoPlaceId: trechoVisivel ? trecho.destinoPlaceId : null,
    objetivoPlaceId: visaoMestre && objetivo && alcance.has(objetivo) ? objetivo : null,
    routeId: trechoVisivel ? trecho.routeId : null,
  };
}

/** Busca SÓ os lugares necessários à projeção: os placeIds informados.
 *  Nunca varre a geografia inteira da campanha. */
function carregarLugaresPorIdsNaTx(
  tx: Tx, campaignId: string, ids: readonly string[],
): Map<string, LugarRow> {
  const mapa = new Map<string, LugarRow>();
  if (ids.length === 0) return mapa;
  const rows = tx.select({
    id: worldPlaces.id, nome: worldPlaces.nome, tipo: worldPlaces.tipo,
    posX: worldPlaces.posX, posY: worldPlaces.posY,
    mapaFileId: worldPlaces.mapaFileId,
    acesso: worldPlaces.acesso, data: worldPlaces.data,
  }).from(worldPlaces).where(and(
    eq(worldPlaces.campaignId, campaignId),
    eq(worldPlaces.arquivado, false),
    inArray(worldPlaces.id, [...ids]),
  )).all() as unknown as LugarRow[];
  for (const r of rows) mapa.set(r.id, r);
  return mapa;
}

/** Dado um lugar atual, carrega o SUBSET de places do alcance:
 *  o próprio + vizinhos declarados (query única IN). */
function carregarAlcanceDoLugarNaTx(
  tx: Tx, campaignId: string, placeId: string | null,
): { porId: Map<string, LugarRow>; alcance: Set<string> } {
  if (!placeId) return { porId: new Map(), alcance: new Set() };
  const atual = carregarLugaresPorIdsNaTx(tx, campaignId, [placeId]);
  const lugar = atual.get(placeId);
  if (!lugar) return { porId: new Map(), alcance: new Set() };
  const vizinhos = [...new Set(vizinhosDe(lugar.data))];
  const todos = new Map(atual);
  for (const [id, row] of carregarLugaresPorIdsNaTx(tx, campaignId, vizinhos)) todos.set(id, row);
  const lista = [...todos.values()].map((r) => ({ id: r.id, data: r.data, acesso: r.acesso }));
  return { porId: todos, alcance: alcancePerceptivelDe(placeId, lista) };
}

/** Resolve o alcance efetivo (pós-gate de acesso) de um lugar atual. */
function alcanceEfetivoHabitante(
  alcance: Set<string>, porId: Map<string, LugarRow>, lugarAtualId: string | null,
  visaoMestre: boolean,
): Set<string> {
  if (visaoMestre) return alcance;
  const mini = new Map<string, LugarPerceptivo>();
  for (const [id, r] of porId) mini.set(id, { id, data: r.data, acesso: r.acesso });
  return filtrarAcessoHabitante(alcance, mini, lugarAtualId);
}

/** Projeção de visibilidade por proximidade para UM personagem.
 *  Retorna null quando o personagem não existe/não está ativo.
 *  `proprio` é sempre o próprio observador (visível para si mesmo
 *  mesmo sem lugar — self:true), com espécie própria resolvida. */
export function entidadesVisiveisNaTx(
  tx: Tx,
  e: { campaignId: string; characterId: string; opcoes?: OpcoesPercepcao },
): ProjecaoVisivel | null {
  const op = e.opcoes ?? {};
  const visaoMestre = op.visaoMestre === true;
  const conhecidas = op.especiesConhecidas ?? new Set<string>();

  const [eu] = tx.select({
    id: characters.id, name: characters.name, isNpc: characters.isNpc,
    status: characters.status, currentPlaceId: characters.currentPlaceId,
    templateVersionId: characters.templateVersionId, data: characters.data,
  }).from(characters)
    .where(and(eq(characters.id, e.characterId), eq(characters.campaignId, e.campaignId)))
    .limit(1).all() as unknown as LinhaPersonagem[];
  if (!eu || !STATUS_PERCEPTIVEIS.includes(eu.status as never)) return null;
  if (morteVigente(dadosDe(eu.data))) return null;

  // Leitura limitada: lugar atual + vizinhos declarados apenas.
  const { porId, alcance: alcanceBruto } = carregarAlcanceDoLugarNaTx(tx, e.campaignId, eu.currentPlaceId);
  const alcance = alcanceEfetivoHabitante(alcanceBruto, porId, eu.currentPlaceId, visaoMestre);
  const alcanceArr = [...alcance];

  const mapaIds = [...new Set(alcanceArr
    .map((id) => porId.get(id)?.mapaFileId)
    .filter((id): id is string => typeof id === "string" && id.length > 0))];
  const imagensCenaIds = [...new Set(alcanceArr
    .map((id) => dadosDe(porId.get(id)?.data).imagemCenaFileId)
    .filter((id): id is string => typeof id === "string" && id.length > 0))];
  const mapasVisiveis = visaoMestre
    ? new Set(mapaIds)
    : mapasVisiveisNaTx(tx, e.campaignId, mapaIds, op.membershipIds ?? []);
  const imagensCenaVisiveis = visaoMestre
    ? new Set(imagensCenaIds)
    : mapasVisiveisNaTx(tx, e.campaignId, imagensCenaIds, op.membershipIds ?? []);
  const lugares = alcanceArr
    .map((id) => porId.get(id))
    .filter((r): r is LugarRow => !!r)
    .map((p) => {
      // posX/posY são coordenadas relativas ao mapa; sem ACL sobre a imagem,
      // devolvê-las permite reconstruir a posição privada por consulta direta.
      const mapaOk = visaoMestre || (!!p.mapaFileId && mapasVisiveis.has(p.mapaFileId));
      return {
        id: p.id, nome: p.nome, tipo: p.tipo,
        posX: mapaOk ? p.posX : null,
        posY: mapaOk ? p.posY : null,
        // O vínculo administrativo é necessário ao Mestre para identificar
        // o mapa de origem; nunca é enviado ao habitante/jogador.
        ...(visaoMestre ? { mapaFileId: p.mapaFileId } : {}),
        imagemCenaFileId: typeof dadosDe(p.data).imagemCenaFileId === "string"
          && (visaoMestre || imagensCenaVisiveis.has(dadosDe(p.data).imagemCenaFileId as string))
          ? dadosDe(p.data).imagemCenaFileId as string : null,
      };
    });

  // Filtra a visibilidade antes do LIMIT/OFFSET. Aplicar a regra somente
  // depois da paginação permitiria inferir a existência de NPCs privados
  // pelo cursor, mesmo sem revelar seus IDs ou dados.
  const limitePersonagens = Math.min(Math.max(op.limitePersonagens ?? 50, 1), 100);
  const cursorPersonagens = Math.min(Math.max(op.cursorPersonagens ?? 0, 0), 1_000_000);
  const npcPublicoNaConsulta = sql`
    CASE
      WHEN json_valid(${characters.data}) = 1
        THEN json_type(${characters.data}, '$.__npcVisivel.visivel')
      ELSE NULL
    END = 'true'
  `;
  // A percepção também exclui qualquer personagem com epoch de morte vigente.
  // Reproduz morteVigente/lerMortes no SQLite para que o cursor não conte mortos
  // que seriam removidos somente depois da paginação.
  const personagemSemMorteVigenteNaConsulta = sql`
    NOT EXISTS (
      SELECT 1
      FROM json_each(
        CASE
          WHEN json_valid(${characters.data}) = 1
            AND json_type(${characters.data}, '$.__morte') = 'array'
          THEN ${characters.data}
          ELSE '{"__morte":[]}'
        END,
        '$.__morte'
      ) AS morte_epoch
      WHERE json_type(morte_epoch.value) = 'object'
        AND json_type(morte_epoch.value, '$.em') = 'text'
        AND length(trim(json_extract(morte_epoch.value, '$.em'))) > 0
        AND (
          json_type(morte_epoch.value, '$.revertidaEm') IS NULL
          OR json_type(morte_epoch.value, '$.revertidaEm') <> 'text'
          OR length(trim(json_extract(morte_epoch.value, '$.revertidaEm'))) = 0
        )
    )
  `;
  // Mestre mantém a visão administrativa completa, inclusive NPCs privados.
  const ocupantePublicoNaConsulta = visaoMestre
    ? sql`1 = 1`
    : or(
      eq(characters.isNpc, false),
      and(eq(characters.isNpc, true), npcPublicoNaConsulta),
    ) ?? sql`1 = 1`;
  const linhasPagina = alcanceArr.length === 0 ? [] : tx.select({
    id: characters.id, name: characters.name, isNpc: characters.isNpc,
    status: characters.status, currentPlaceId: characters.currentPlaceId,
    templateVersionId: characters.templateVersionId, data: characters.data,
  }).from(characters).where(and(
    eq(characters.campaignId, e.campaignId),
    inArray(characters.currentPlaceId, alcanceArr),
    inArray(characters.status, [...STATUS_PERCEPTIVEIS]),
    sql`${characters.id} <> ${eu.id}`,
    ocupantePublicoNaConsulta,
    personagemSemMorteVigenteNaConsulta,
  )).orderBy(asc(characters.id))
    .limit(limitePersonagens + 1)
    .offset(cursorPersonagens)
    .all() as unknown as LinhaPersonagem[];
  const temMaisPersonagens = linhasPagina.length > limitePersonagens;
  const linhas = linhasPagina.slice(0, limitePersonagens);

  const ativos = linhas.filter((l) =>
    STATUS_PERCEPTIVEIS.includes(l.status as never)
    && !morteVigente(dadosDe(l.data))
    && l.id !== eu.id
    && (!l.isNpc || visaoMestre || npcExpostoPublicamente(l)));

  // Espécie canônica (config.sangue) — classificação INTERNA do
  // motor; a projeção decide o que revelar por observador.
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
  const especieBrutaDe = (l: LinhaPersonagem): { especie: string | null; categoria: CategoriaMorte | null } => {
    const est = estruturaDe(l.templateVersionId);
    if (!est) return { especie: null, categoria: null };
    const r = categoriaEspecieMorte(est, dadosDe(l.data), configSangue);
    return { especie: r.rotulo ?? r.categoria, categoria: r.categoria };
  };
  // Regra de revelação: mestre vê tudo; observador comum só vê a
  // espécie de quem consta em especiesConhecidas; o próprio sempre
  // vê a sua (permissões de ficha são do consumidor via overrides).
  const especieVisivelDe = (l: LinhaPersonagem, self: boolean) => {
    const esp = especieBrutaDe(l);
    const autorizada = visaoMestre || self || conhecidas.has(l.id);
    return autorizada ? esp : { especie: null, categoria: null };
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

  // Revalida todos os trechos de NPC em uma única leitura da TX.
  const personagensComTrecho = [eu, ...ativos].flatMap((personagem) => {
    const trecho = trechoAtualDaViagem(personagem);
    return trecho ? [{ personagemId: personagem.id, trecho }] : [];
  });
  const trechosAutorizados = trechosAutorizadosNaTx(
    tx,
    e.campaignId,
    personagensComTrecho.map((item) => item.trecho),
    visaoMestre,
    op.membershipIds ?? [],
  );
  const rotaAutorizadaPorPersonagem = new Map<string, boolean>();
  personagensComTrecho.forEach((item, indice) => {
    rotaAutorizadaPorPersonagem.set(item.personagemId, trechosAutorizados.has(indice));
  });

  const proj = (l: LinhaPersonagem): PersonagemVisivel => {
    const self = l.id === e.characterId;
    const esp = especieVisivelDe(l, self);
    return {
      id: l.id, nome: l.name, placeId: l.currentPlaceId,
      papel: l.isNpc ? "npc" : "jogador", self,
      especie: esp.especie, especieCategoria: esp.categoria,
      emprego: cargoDe.get(l.id) ?? null,
      retrato: retratoMapaDe(l.data, l.id, e.characterId),
      deslocamento: deslocamentoVisivelDe(
        l, alcance, visaoMestre, rotaAutorizadaPorPersonagem.get(l.id) ?? false,
      ),
    };
  };

  const proprio = proj(eu);
  const visiveis = ativos.map(proj);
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
    proximoCursorPersonagens: temMaisPersonagens
      ? String(cursorPersonagens + limitePersonagens)
      : null,
  };
}

/** Confirma acesso à imagem de um personagem de terceiro pela mesma
 * fronteira espacial usada pelo mapa. Não depende da página atual de
 * ocupantes: lugares são verificados pela projeção canônica e o alvo
 * precisa estar ativo, vivo e (se NPC) publicamente revelado. */
export function personagemPerceptivelNaTx(
  tx: Tx,
  e: {
    campaignId: string;
    personagemId: string;
    observadorId: string;
    membershipId: string;
    membershipIds: string[];
  },
): boolean {
  const [observador] = tx.select({
    id: characters.id, status: characters.status, isNpc: characters.isNpc,
    data: characters.data,
  }).from(characters).where(and(
    eq(characters.id, e.observadorId),
    eq(characters.campaignId, e.campaignId),
    eq(characters.membershipId, e.membershipId),
    eq(characters.isNpc, false),
  )).limit(1).all();
  if (!observador || !STATUS_PERCEPTIVEIS.includes(observador.status as never)
      || morteVigente(dadosDe(observador.data))) return false;

  const [alvo] = tx.select({
    id: characters.id, name: characters.name, isNpc: characters.isNpc,
    status: characters.status, currentPlaceId: characters.currentPlaceId,
    templateVersionId: characters.templateVersionId, data: characters.data,
  }).from(characters).where(and(
    eq(characters.id, e.personagemId),
    eq(characters.campaignId, e.campaignId),
  )).limit(1).all() as unknown as LinhaPersonagem[];
  if (!alvo || alvo.id === e.observadorId || !alvo.currentPlaceId
      || !STATUS_PERCEPTIVEIS.includes(alvo.status as never)
      || morteVigente(dadosDe(alvo.data))
      || (alvo.isNpc && !npcExpostoPublicamente(alvo))) return false;

  const projecao = entidadesVisiveisNaTx(tx, {
    campaignId: e.campaignId,
    characterId: e.observadorId,
    opcoes: { membershipIds: e.membershipIds, limitePersonagens: 1 },
  });
  return !!projecao && projecao.alcance.includes(alvo.currentPlaceId);
}

/** Mapa characterId → conjunto de lugares perceptíveis — para projeções
 *  em lote (ex.: lista de NPCs que percebem um evento, motor N-VIVO).
 *  Personagens inexistentes/inativos ficam fora do mapa; sem lugar ⇒
 *  conjunto vazio. Mesmas regras de acesso fail-closed do
 *  `entidadesVisiveisNaTx` (visão de habitante por padrão). */
export function projecaoVisivelNaTx(
  tx: Tx,
  e: { campaignId: string; characterIds: string[]; opcoes?: OpcoesPercepcao },
): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  if (e.characterIds.length === 0) return out;
  const visaoMestre = e.opcoes?.visaoMestre === true;

  const linhas = tx.select({ id: characters.id, status: characters.status, currentPlaceId: characters.currentPlaceId, data: characters.data })
    .from(characters).where(and(
      eq(characters.campaignId, e.campaignId),
      inArray(characters.id, e.characterIds),
    )).all() as unknown as { id: string; status: string; currentPlaceId: string | null; data: unknown }[];

  const ativos = linhas.filter((l) =>
    STATUS_PERCEPTIVEIS.includes(l.status as never) && !morteVigente(dadosDe(l.data)));
  if (ativos.length === 0) return out;

  // Leitura limitada em lote: busca os lugares atuais dos personagens
  // + a união dos vizinhos declarados — nunca a geografia inteira.
  const placesIniciais = carregarLugaresPorIdsNaTx(
    tx, e.campaignId, [...new Set(ativos.map((l) => l.currentPlaceId).filter((x): x is string => !!x))],
  );
  const vizinhosIds = new Set<string>();
  for (const p of placesIniciais.values()) for (const v of vizinhosDe(p.data)) vizinhosIds.add(v);
  const placesVizinhos = carregarLugaresPorIdsNaTx(tx, e.campaignId, [...vizinhosIds]);
  const porId = new Map<string, LugarRow>([...placesIniciais, ...placesVizinhos]);

  for (const l of ativos) {
    const lista = [...porId.values()].map((r) => ({ id: r.id, data: r.data, acesso: r.acesso }));
    const bruto = alcancePerceptivelDe(l.currentPlaceId, lista);
    const efetivo = visaoMestre ? bruto : filtrarAcessoHabitante(bruto, (() => {
      const mini = new Map<string, LugarPerceptivo>();
      for (const [id, r] of porId) mini.set(id, { id, data: r.data, acesso: r.acesso });
      return mini;
    })(), l.currentPlaceId);
    out.set(l.id, efetivo);
  }
  return out;
}
