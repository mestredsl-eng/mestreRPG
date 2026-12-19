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
