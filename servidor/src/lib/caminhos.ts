import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { files, worldPlaces, worldRoutes } from "../db/schema.js";
import type { Tx } from "./titularidade.js";

export type SentidoCaminho = "bidirecional" | "origem_para_destino" | "destino_para_origem";

export interface ArestaCaminho {
  id: string;
  origemPlaceId: string;
  destinoPlaceId: string;
  // SQLite/Drizzle expõe text como string; valores válidos são impostos pelo Zod na escrita.
  sentido: string;
  acesso: string;
  visibilidade: string;
  arquivado: boolean;
}

export interface OpcoesBuscaCaminho {
  /** Visão de Mestre: permite inspecionar arestas administrativas/restritas.
   *  A decisão de viagem continua sendo o gate autoritativo do NAV. */
  visaoMestre?: boolean;
  maxProfundidade?: number;
  maxNos?: number;
  maxArestasPorNo?: number;
  /** NAV N7: destino arquivado depois do início pode concluir; rotas seguem revalidadas. */
  permitirDestinoArquivado?: boolean;
  /** IDs do usuário e membership que solicitou o trajeto; usados na ACL do mapa. */
  membershipIds?: string[];
}

export type ResultadoBuscaCaminho =
  | { ok: true; placeIds: string[]; routeIds: string[] }
  | { ok: false; codigo: "lugar_inexistente" | "caminho_inexistente" | "caminho_complexo" };

const MAX_PROFUNDIDADE = 64;
const MAX_NOS = 2048;
const MAX_ARESTAS_POR_NO = 256;

/** Retorna somente IDs de mapas que o solicitante ainda pode abrir.
 *  Ausência de mapa é válida; mapa privado, pendente ou com destinatários
 *  revogados falha fechado para jogadores. */
export function mapasVisiveisNaTx(
  tx: Tx,
  campaignId: string,
  fileIds: string[],
  membershipIds: string[] = [],
): Set<string> {
  const ids = [...new Set(fileIds.filter(Boolean))];
  if (ids.length === 0) return new Set();
  const destinatariosPermitidos = new Set(membershipIds);
  const rows = tx.select({
    id: files.id,
    status: files.status,
    visibility: files.visibility,
    recipients: files.recipients,
  }).from(files).where(and(
    eq(files.campaignId, campaignId),
    inArray(files.id, ids),
  )).all();
  const visiveis = new Set<string>();
  for (const arquivo of rows) {
    if (arquivo.status !== "aprovado") continue;
    if (arquivo.visibility === "publica") {
      visiveis.add(arquivo.id);
      continue;
    }
    if (arquivo.visibility !== "selecionada" || destinatariosPermitidos.size === 0) continue;
    const recipients = Array.isArray(arquivo.recipients) ? arquivo.recipients : [];
    if (recipients.some((id) => typeof id === "string" && destinatariosPermitidos.has(id))) {
      visiveis.add(arquivo.id);
    }
  }
  return visiveis;
}

/**
 * Predicado SQL da mesma ACL aplicada por mapasVisiveisNaTx.
 * Deve entrar no WHERE antes de LIMIT/OFFSET ou dos tetos BFS: filtrar
 * somente depois permite que mapas privados consumam páginas/arestas e
 * revelem sua quantidade por cursores ou pelo erro caminho_complexo.
 */
export function filtroMapaVisivelNaTxSql(
  campaignId: string,
  membershipIds: string[] = [],
) {
  const ids = [...new Set(membershipIds.filter((id) => typeof id === "string" && id.length > 0))];
  const destinatarioPermitido = ids.length > 0
    ? sql`destinatario.value IN (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})`
    : sql`0 = 1`;

  return sql`(
    ${worldRoutes.mapaFileId} IS NULL
    OR EXISTS (
      SELECT 1
      FROM files AS mapa_acl
      WHERE mapa_acl.id = ${worldRoutes.mapaFileId}
        AND mapa_acl.campaign_id = ${campaignId}
        AND mapa_acl.status = 'aprovado'
        AND (
          mapa_acl.visibility = 'publica'
          OR (
            mapa_acl.visibility = 'selecionada'
            AND EXISTS (
              SELECT 1
              FROM json_each(
                CASE
                  WHEN json_valid(mapa_acl.recipients) = 1
                    AND json_type(mapa_acl.recipients) = 'array'
                  THEN mapa_acl.recipients
                  ELSE '[]'
                END
              ) AS destinatario
              WHERE destinatario.type = 'text'
                AND ${destinatarioPermitido}
            )
          )
        )
    )
  )`;
}

export interface TrechoParaAutorizacao {
  routeId: string;
  origemPlaceId: string;
  destinoPlaceId: string;
}

/**
 * Revalida em lote os trechos físicos antes de expor rota/modalidade.
 * A aresta e seus dois endpoints devem pertencer à campanha; direção,
 * acesso, visibilidade e ACL do arquivo de mapa também são revalidados.
 */
export function trechosAutorizadosNaTx(
  tx: Tx,
  campaignId: string,
  trechos: readonly TrechoParaAutorizacao[],
  visaoMestre: boolean,
  membershipIds: string[] = [],
): Set<number> {
  const autorizados = new Set<number>();
  if (trechos.length === 0) return autorizados;

  const routeIds = [...new Set(trechos.map((trecho) => trecho.routeId))];
  const rotas = tx.select({
    id: worldRoutes.id,
    origemPlaceId: worldRoutes.origemPlaceId,
    destinoPlaceId: worldRoutes.destinoPlaceId,
    sentido: worldRoutes.sentido,
    acesso: worldRoutes.acesso,
    visibilidade: worldRoutes.visibilidade,
    arquivado: worldRoutes.arquivado,
    mapaFileId: worldRoutes.mapaFileId,
  }).from(worldRoutes).where(and(
    eq(worldRoutes.campaignId, campaignId),
    inArray(worldRoutes.id, routeIds),
  )).all();
  const rotaPorId = new Map(rotas.map((rota) => [rota.id, rota]));

  const endpointIds = [...new Set(trechos.flatMap((trecho) => [
    trecho.origemPlaceId, trecho.destinoPlaceId,
  ]))];
  const endpoints = tx.select({
    id: worldPlaces.id,
    arquivado: worldPlaces.arquivado,
  }).from(worldPlaces).where(and(
    eq(worldPlaces.campaignId, campaignId),
    inArray(worldPlaces.id, endpointIds),
  )).all();
  const endpointsAtivos = new Set(endpoints.filter((lugar) => !lugar.arquivado).map((lugar) => lugar.id));

  const idsMapasRota = [...new Set(rotas.map((rota) => rota.mapaFileId).filter((id): id is string => !!id))];
  const mapasDaCampanhaMestre = visaoMestre && idsMapasRota.length > 0
    ? new Set(tx.select({ id: files.id }).from(files).where(and(
        eq(files.campaignId, campaignId),
        inArray(files.id, idsMapasRota),
      )).all().map((arquivo) => arquivo.id))
    : new Set<string>();
  const mapasVisiveis = visaoMestre ? new Set<string>() : mapasVisiveisNaTx(
    tx,
    campaignId,
    idsMapasRota,
    membershipIds,
  );

  for (const [indice, trecho] of trechos.entries()) {
    const rota = rotaPorId.get(trecho.routeId);
    if (!rota || !endpointsAtivos.has(trecho.origemPlaceId)
      || !endpointsAtivos.has(trecho.destinoPlaceId)) continue;

    const sentidoCorreto = rota.origemPlaceId === trecho.origemPlaceId
      && rota.destinoPlaceId === trecho.destinoPlaceId
      ? rota.sentido === "bidirecional" || rota.sentido === "origem_para_destino"
      : rota.destinoPlaceId === trecho.origemPlaceId
        && rota.origemPlaceId === trecho.destinoPlaceId
        ? rota.sentido === "bidirecional" || rota.sentido === "destino_para_origem"
        : false;
    if (!sentidoCorreto) continue;
    if (rota.mapaFileId && (visaoMestre
      ? !mapasDaCampanhaMestre.has(rota.mapaFileId)
      : !mapasVisiveis.has(rota.mapaFileId))) continue;

    if (!visaoMestre && (rota.arquivado || rota.acesso !== "livre" || rota.visibilidade !== "publica")) {
      continue;
    }
    autorizados.add(indice);
  }
  return autorizados;
}

/** Próximo endpoint de uma aresta dirigida; geometria não participa. */
export function proximoLugarNaAresta(
  aresta: ArestaCaminho,
  lugarAtualId: string,
  visaoMestre = false,
): string | null {
  if (aresta.arquivado) return null;
  if (!visaoMestre && (aresta.acesso !== "livre" || aresta.visibilidade !== "publica")) return null;
  if (aresta.origemPlaceId === lugarAtualId
      && (aresta.sentido === "bidirecional" || aresta.sentido === "origem_para_destino")) {
    return aresta.destinoPlaceId;
  }
  if (aresta.destinoPlaceId === lugarAtualId
      && (aresta.sentido === "bidirecional" || aresta.sentido === "destino_para_origem")) {
    return aresta.origemPlaceId;
  }
  return null;
}

/** Revalida exatamente o trajeto persistido, sem recalcular o menor caminho.
 * O N7 permite arquivar o destino após a autorização, mas não as arestas
 * nem os demais lugares do trajeto. */
export function caminhoAprovadoValidoNaTx(
  tx: Tx,
  campaignId: string,
  origemId: string,
  destinoId: string,
  snapshot: { placeIds?: unknown; routeIds?: unknown },
  visaoMestre: boolean,
  membershipIds: string[] = [],
): boolean {
  const { placeIds, routeIds } = snapshot;
  const ehId = (id: unknown): id is string => typeof id === "string" && id.length > 0;
  if (!Array.isArray(placeIds) || !Array.isArray(routeIds)
      || routeIds.length > MAX_PROFUNDIDADE || placeIds.length !== routeIds.length + 1
      || placeIds[0] !== origemId || placeIds.at(-1) !== destinoId
      || !placeIds.every(ehId) || !routeIds.every(ehId)) return false;

  const lugares = tx.select({
    id: worldPlaces.id, arquivado: worldPlaces.arquivado, acesso: worldPlaces.acesso,
  }).from(worldPlaces).where(and(
    eq(worldPlaces.campaignId, campaignId),
    inArray(worldPlaces.id, placeIds),
  )).all();
  const lugaresPorId = new Map(lugares.map((lugar) => [lugar.id, lugar]));
  for (const [i, id] of placeIds.entries()) {
    const lugar = lugaresPorId.get(id);
    if (!lugar || (lugar.arquivado && (i === 0 || id !== destinoId))) return false;
    if (!visaoMestre && i > 0 && lugar.acesso !== "livre") return false;
  }
  if (routeIds.length === 0) return true;

  const arestas = tx.select().from(worldRoutes).where(and(
    eq(worldRoutes.campaignId, campaignId),
    inArray(worldRoutes.id, routeIds),
  )).all();
  const arestasPorId = new Map(arestas.map((aresta) => [aresta.id, aresta]));
  if (!visaoMestre) {
    const mapasVisiveis = mapasVisiveisNaTx(
      tx,
      campaignId,
      arestas.map((aresta) => aresta.mapaFileId ?? ""),
      membershipIds,
    );
    if (arestas.some((aresta) => aresta.mapaFileId && !mapasVisiveis.has(aresta.mapaFileId))) return false;
  }
  return routeIds.every((id, i) => {
    const aresta = arestasPorId.get(id);
    return !!aresta && proximoLugarNaAresta(aresta, placeIds[i], visaoMestre) === placeIds[i + 1];
  });
}

export interface EntradaCaminhoAprovadoEmLote {
  chave: string;
  origemId: string;
  destinoId: string;
  snapshot: { placeIds?: unknown; routeIds?: unknown };
}

export interface ResultadoCaminhosAprovadosEmLote {
  /** Chaves das viagens cujo snapshot completo continua válido no mesmo snapshot SQLite. */
  validos: Set<string>;
  /** Arestas já carregadas para calcular o trecho seguinte sem novas consultas. */
  arestasPorId: Map<string, typeof worldRoutes.$inferSelect>;
}

/**
 * Revalida muitos snapshots de viagem com leituras agrupadas.
 * Mantém a mesma semântica de caminhoAprovadoValidoNaTx, mas carrega todos
 * os lugares e arestas necessários uma única vez para uma página de NPCs.
 */
export function caminhosAprovadosValidosEmLoteNaTx(
  tx: Tx,
  campaignId: string,
  entradas: readonly EntradaCaminhoAprovadoEmLote[],
  visaoMestre: boolean,
  membershipIds: string[] = [],
): ResultadoCaminhosAprovadosEmLote {
  const ehId = (id: unknown): id is string => typeof id === "string" && id.length > 0;
  const candidatos = entradas.flatMap((entrada) => {
    const { placeIds, routeIds } = entrada.snapshot;
    if (!Array.isArray(placeIds) || !Array.isArray(routeIds)
      || routeIds.length > MAX_PROFUNDIDADE
      || placeIds.length !== routeIds.length + 1
      || placeIds[0] !== entrada.origemId
      || placeIds.at(-1) !== entrada.destinoId
      || !placeIds.every(ehId)
      || !routeIds.every(ehId)) return [];
    return [{
      chave: entrada.chave,
      destinoId: entrada.destinoId,
      placeIds: placeIds as string[],
      routeIds: routeIds as string[],
    }];
  });

  const idsLugares = [...new Set(candidatos.flatMap((candidato) => candidato.placeIds))];
  const lugares = idsLugares.length
    ? tx.select({
        id: worldPlaces.id,
        arquivado: worldPlaces.arquivado,
        acesso: worldPlaces.acesso,
      }).from(worldPlaces).where(and(
        eq(worldPlaces.campaignId, campaignId),
        inArray(worldPlaces.id, idsLugares),
      )).all()
    : [];
  const lugaresPorId = new Map(lugares.map((lugar) => [lugar.id, lugar]));

  const idsRotas = [...new Set(candidatos.flatMap((candidato) => candidato.routeIds))];
  const arestas = idsRotas.length
    ? tx.select().from(worldRoutes).where(and(
        eq(worldRoutes.campaignId, campaignId),
        inArray(worldRoutes.id, idsRotas),
      )).all()
    : [];
  const arestasPorId = new Map(arestas.map((aresta) => [aresta.id, aresta]));
  const mapasVisiveis = visaoMestre ? new Set<string>() : mapasVisiveisNaTx(
    tx,
    campaignId,
    arestas.map((aresta) => aresta.mapaFileId ?? ""),
    membershipIds,
  );

  const validos = new Set<string>();
  for (const candidato of candidatos) {
    let valido = true;
    for (const [indice, placeId] of candidato.placeIds.entries()) {
      const lugar = lugaresPorId.get(placeId);
      if (!lugar || (lugar.arquivado && (indice === 0 || placeId !== candidato.destinoId))) {
        valido = false;
        break;
      }
      if (!visaoMestre && indice > 0 && lugar.acesso !== "livre") {
        valido = false;
        break;
      }
    }
    if (!valido) continue;

    for (const [indice, routeId] of candidato.routeIds.entries()) {
      const aresta = arestasPorId.get(routeId);
      if (!aresta
        || (!visaoMestre && aresta.mapaFileId && !mapasVisiveis.has(aresta.mapaFileId))
        || proximoLugarNaAresta(aresta, candidato.placeIds[indice], visaoMestre)
          !== candidato.placeIds[indice + 1]) {
        valido = false;
        break;
      }
    }
    if (valido) validos.add(candidato.chave);
  }
  return { validos, arestasPorId };
}


/**
 * Busca BFS limitada por índices de origem/destino. Não varre todos os lugares
 * nem todas as arestas da campanha; cada expansão lê somente as ligações do
 * nó atual, com teto defensivo por nó e por busca. PlaceId atual/destino e
 * cada próximo nó são revalidados na mesma campanha.
 */
export function buscarCaminhoNaTx(
  tx: Tx,
  campaignId: string,
  origemId: string,
  destinoId: string,
  opcoes: OpcoesBuscaCaminho = {},
): ResultadoBuscaCaminho {
  const maxProfundidade = Math.max(1, Math.min(opcoes.maxProfundidade ?? MAX_PROFUNDIDADE, MAX_PROFUNDIDADE));
  const maxNos = Math.max(1, Math.min(opcoes.maxNos ?? MAX_NOS, MAX_NOS));
  const maxArestasPorNo = Math.max(1, Math.min(opcoes.maxArestasPorNo ?? MAX_ARESTAS_POR_NO, MAX_ARESTAS_POR_NO));
  const visaoMestre = opcoes.visaoMestre === true;
  const membershipIds = opcoes.membershipIds ?? [];

  const permitirDestinoArquivado = opcoes.permitirDestinoArquivado === true;
  const endpoints = tx.select({
    id: worldPlaces.id,
    acesso: worldPlaces.acesso,
    arquivado: worldPlaces.arquivado,
  }).from(worldPlaces).where(and(
    eq(worldPlaces.campaignId, campaignId),
    inArray(worldPlaces.id, [...new Set([origemId, destinoId])]),
  )).all();
  const places = new Map(endpoints.map((p) => [p.id, p]));
  const origem = places.get(origemId);
  const destino = places.get(destinoId);
  if (!origem || !destino || origem.arquivado || (destino.arquivado && !permitirDestinoArquivado)) {
    return { ok: false, codigo: "lugar_inexistente" };
  }
  if (origemId === destinoId) {
    return { ok: true, placeIds: [origemId], routeIds: [] };
  }
  if (!visaoMestre && places.get(destinoId)?.acesso !== "livre") {
    return { ok: false, codigo: "caminho_inexistente" };
  }

  const filtroMapa = visaoMestre
    ? sql`1 = 1`
    : filtroMapaVisivelNaTxSql(campaignId, membershipIds);
  const fila = [origemId];
  const visitados = new Set<string>([origemId]);
  const anterior = new Map<string, { placeId: string; routeId: string; profundidade: number }>();

  for (let cabeca = 0; cabeca < fila.length; cabeca++) {
    const atual = fila[cabeca];
    const profundidadeAtual = atual === origemId ? 0 : anterior.get(atual)!.profundidade;
    if (profundidadeAtual >= maxProfundidade) continue;

    const [saidas, entradas] = [
      tx.select().from(worldRoutes).where(and(
        eq(worldRoutes.campaignId, campaignId),
        eq(worldRoutes.arquivado, false),
        eq(worldRoutes.origemPlaceId, atual),
        inArray(worldRoutes.sentido, ["bidirecional", "origem_para_destino"]),
        ...(visaoMestre ? [] : [eq(worldRoutes.acesso, "livre"), eq(worldRoutes.visibilidade, "publica"), filtroMapa]),
      )).orderBy(asc(worldRoutes.id)).limit(maxArestasPorNo + 1).all(),
      tx.select().from(worldRoutes).where(and(
        eq(worldRoutes.campaignId, campaignId),
        eq(worldRoutes.arquivado, false),
        eq(worldRoutes.destinoPlaceId, atual),
        inArray(worldRoutes.sentido, ["bidirecional", "destino_para_origem"]),
        ...(visaoMestre ? [] : [eq(worldRoutes.acesso, "livre"), eq(worldRoutes.visibilidade, "publica"), filtroMapa]),
      )).orderBy(asc(worldRoutes.id)).limit(maxArestasPorNo + 1).all(),
    ];
    const arestasPorId = new Map([...saidas, ...entradas].map((a) => [a.id, a]));
    if (arestasPorId.size > maxArestasPorNo) {
      return { ok: false, codigo: "caminho_complexo" };
    }
    const arestas = [...arestasPorId.values()];
    const mapasVisiveis = visaoMestre ? new Set<string>() : mapasVisiveisNaTx(
      tx,
      campaignId,
      arestas.map((aresta) => aresta.mapaFileId ?? ""),
      membershipIds,
    );

    const candidatos: { aresta: typeof worldRoutes.$inferSelect; proximo: string }[] = [];
    for (const aresta of arestas) {
      if (!visaoMestre && aresta.mapaFileId && !mapasVisiveis.has(aresta.mapaFileId)) continue;
      const proximo = proximoLugarNaAresta(aresta, atual, visaoMestre);
      if (proximo) candidatos.push({ aresta, proximo });
    }
    candidatos.sort((a, b) =>
      a.proximo.localeCompare(b.proximo) || a.aresta.id.localeCompare(b.aresta.id));

    const idsProximos = [...new Set(candidatos.map((c) => c.proximo))];
    const lugaresProximos = idsProximos.length
      ? tx.select({
          id: worldPlaces.id,
          acesso: worldPlaces.acesso,
          arquivado: worldPlaces.arquivado,
        }).from(worldPlaces).where(and(
          eq(worldPlaces.campaignId, campaignId),
          inArray(worldPlaces.id, idsProximos),
        )).all()
      : [];
    const porId = new Map(lugaresProximos.map((p) => [p.id, p]));

    for (const candidato of candidatos) {
      const proximo = candidato.proximo;
      const lugar = porId.get(proximo);
      if (!lugar || visitados.has(proximo)) continue;
      if (lugar.arquivado && !(permitirDestinoArquivado && proximo === destinoId)) continue;
      if (!visaoMestre && lugar.acesso !== "livre") continue;

      visitados.add(proximo);
      anterior.set(proximo, {
        placeId: atual,
        routeId: candidato.aresta.id,
        profundidade: profundidadeAtual + 1,
      });
      if (visitados.size > maxNos) return { ok: false, codigo: "caminho_complexo" };

      if (proximo === destinoId) {
        const placeIds = [destinoId];
        const routeIds: string[] = [];
        let cursor = destinoId;
        while (cursor !== origemId) {
          const p = anterior.get(cursor)!;
          routeIds.push(p.routeId);
          cursor = p.placeId;
          placeIds.push(cursor);
        }
        return { ok: true, placeIds: placeIds.reverse(), routeIds: routeIds.reverse() };
      }
      fila.push(proximo);
    }
  }
  return { ok: false, codigo: "caminho_inexistente" };
}
