import { morteVigente } from "./morte.js";

type JsonObject = Record<string, unknown>;

function objectOrEmpty(value: unknown): JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as JsonObject
    : {};
}

function optionalString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function optionalInteger(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) ? value : null;
}

/** Projeção administrativa mínima do estado de vida de um NPC.
 * Nunca retorna a ficha/data bruta, memória, segredos ou credenciais. */
export function projetarEstadoNpcMapa(data: unknown, lugarAtualId: string | null = null): {
  atividade: {
    acao: string | null;
    motivo: string | null;
    mundoMs: number | null;
    desdeMundoMs: number | null;
    atualizadoEm: string | null;
  };
  deslocamento: {
    status: "pendente" | "em_transito";
    finalidade: string | null;
    modoTransporte: string | null;
    destinoPlaceId: string | null;
    proximoPlaceId: string | null;
    passo: number | null;
    totalEtapas: number | null;
    motivo: string | null;
  } | null;
} {
  const raiz = objectOrEmpty(data);
  const simulacao = objectOrEmpty(raiz.__simulacao);
  const viagem = objectOrEmpty(raiz.__viagem);
  const status = viagem.status === "pendente" || viagem.status === "em_transito"
    ? viagem.status
    : null;
  const placeIds = Array.isArray(viagem.placeIds)
    && viagem.placeIds.length >= 2
    && viagem.placeIds.every((id) => typeof id === "string" && id.length > 0)
    ? viagem.placeIds as string[]
    : null;
  const routeIds = Array.isArray(viagem.routeIds)
    && viagem.routeIds.every((id) => typeof id === "string" && id.length > 0)
    ? viagem.routeIds as string[]
    : null;
  const passo = optionalInteger(viagem.passo);
  // Só desenhar a próxima aresta se a fotografia da viagem bate com o local
  // canônico atual e a quantidade de rotas corresponde aos pontos da rota.
  const rotaValida = !!placeIds && !!routeIds
    && routeIds.length === placeIds.length - 1
    && passo !== null && passo >= 0 && passo < routeIds.length
    && placeIds[passo] === lugarAtualId
    && placeIds.at(-1) === optionalString(viagem.destinoPlaceId);
  const proximoPlaceId = status === "em_transito" && rotaValida && passo !== null && placeIds
    ? placeIds[passo + 1] ?? null
    : null;
  const totalEtapas = rotaValida && routeIds ? routeIds.length : null;

  return {
    atividade: {
      acao: optionalString(simulacao.acao),
      motivo: optionalString(simulacao.motivo),
      mundoMs: optionalInteger(simulacao.mundoMs),
      desdeMundoMs: optionalInteger(simulacao.desdeMundoMs),
      atualizadoEm: optionalString(simulacao.ultimoAvancoEm),
    },
    deslocamento: status ? {
      status,
      finalidade: optionalString(viagem.finalidade),
      modoTransporte: optionalString(viagem.modoTransporte),
      destinoPlaceId: optionalString(viagem.destinoPlaceId),
      proximoPlaceId,
      passo,
      totalEtapas,
      motivo: optionalString(viagem.motivo),
    } : null,
  };
}

/** Só permite expor um arquivo de mapa cuja campanha já foi validada no banco. */
export function projetarMapaFileIdDaCampanha(
  mapaFileId: string | null,
  arquivosDaCampanha: ReadonlySet<string>,
): string | null {
  return mapaFileId && arquivosDaCampanha.has(mapaFileId) ? mapaFileId : null;
}

export interface GeometriaTrechoMapaNpc {
  routeId: string;
  mapaFileId: string;
  pontos: { x: number; y: number }[];
}

/** Usa a geometria física da aresta aprovada e orienta os pontos no sentido da viagem. */
export function projetarGeometriaTrechoNpc(
  aresta: {
    id: string;
    origemPlaceId: string;
    destinoPlaceId: string;
    sentido: string;
    mapaFileId: string | null;
    geometria: unknown;
  },
  origemId: string,
  destinoId: string,
): GeometriaTrechoMapaNpc | null {
  if (!aresta.mapaFileId || !Array.isArray(aresta.geometria) || aresta.geometria.length < 2) return null;
  const direta = aresta.origemPlaceId === origemId && aresta.destinoPlaceId === destinoId
    && (aresta.sentido === "bidirecional" || aresta.sentido === "origem_para_destino");
  const reversa = aresta.destinoPlaceId === origemId && aresta.origemPlaceId === destinoId
    && (aresta.sentido === "bidirecional" || aresta.sentido === "destino_para_origem");
  if (!direta && !reversa) return null;
  const pontos = aresta.geometria.map((ponto): { x: number; y: number } | null => {
    if (ponto === null || typeof ponto !== "object" || Array.isArray(ponto)) return null;
    const { x, y } = ponto as Record<string, unknown>;
    return typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= 1
      && typeof y === "number" && Number.isFinite(y) && y >= 0 && y <= 1
      ? { x, y } : null;
  });
  if (pontos.some((ponto) => ponto === null)) return null;
  const validos = pontos as { x: number; y: number }[];
  return {
    routeId: aresta.id,
    mapaFileId: aresta.mapaFileId,
    pontos: reversa ? [...validos].reverse() : validos,
  };
}



/** NPC só integra a camada de habitantes vivos quando está jogável,
 * sem epoch de morte vigente e fora de um lugar arquivado.
 * Registros excluídos continuam visíveis na lista administrativa do Mestre. */
export function participaCamadaVivaNpc(
  status: string,
  data: unknown,
  lugarArquivado: boolean,
): boolean {
  if (status !== "aprovada" && status !== "reaberta") return false;
  if (lugarArquivado) return false;
  return !morteVigente(objectOrEmpty(data));
}
