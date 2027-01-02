/** Regra pura de acesso à candidatura NPC.
 * Presença no local da empresa permite candidatura presencial; fora dele,
 * inclusive sem localização conhecida, exige Internet diegética elegível.
 */
export function npcPodeCandidatar(input: {
  presenteNoLocal: boolean;
  internetElegivel: boolean;
}): boolean {
  return input.presenteNoLocal || input.internetElegivel;
}

/** Candidatura não pendente é terminal para aquela vaga, não para a busca inteira do NPC. */
export function candidaturaNpcTerminal(status: string | null | undefined): boolean {
  return status != null && status !== "pendente";
}

/** Intervalo de mundo entre buscas sem vínculo para evitar varrer vagas a cada heartbeat. */
export const NPC_BUSCA_VAGA_INTERVALO_MUNDO_MS = 6 * 60 * 60 * 1000;
/** Páginas seguintes avançam mais frequentemente sem repetir a mesma janela de vagas. */
export const NPC_BUSCA_VAGA_INTERVALO_PAGINA_MUNDO_MS = 60 * 60 * 1000;

export interface EstadoBuscaVagaNpc {
  ultimaBuscaMundoMs: number | null;
  proximaBuscaMundoMs: number | null;
  ultimoResultado: string | null;
  cursorVagaId: string | null;
}

function objetoBuscaVagaNpc(valor: unknown): Record<string, unknown> {
  return valor !== null && typeof valor === "object" && !Array.isArray(valor)
    ? valor as Record<string, unknown> : {};
}

/** Estado interno durável de busca; valores inválidos falham abertos para não bloquear a contratação. */
export function lerEstadoBuscaVagaNpc(data: unknown): EstadoBuscaVagaNpc {
  const raiz = objetoBuscaVagaNpc(data);
  const estado = objetoBuscaVagaNpc(raiz.__trabalhoBusca);
  const ultima = estado.ultimaBuscaMundoMs;
  const proxima = estado.proximaBuscaMundoMs;
  const ultimaBuscaMundoMs = typeof ultima === "number" && Number.isSafeInteger(ultima) && ultima >= 0
    ? ultima : null;
  const proximaBuscaMundoMs = ultimaBuscaMundoMs !== null
      && typeof proxima === "number" && Number.isSafeInteger(proxima)
      && proxima >= ultimaBuscaMundoMs
    ? proxima : null;
  return {
    ultimaBuscaMundoMs,
    proximaBuscaMundoMs,
    ultimoResultado: typeof estado.ultimoResultado === "string" ? estado.ultimoResultado.slice(0, 80) : null,
    cursorVagaId: typeof estado.cursorVagaId === "string" && estado.cursorVagaId.length <= 256
      ? estado.cursorVagaId : null,
  };
}

/** Permite a primeira busca e reavalia após o prazo do relógio lógico. */
export function deveBuscarVagaNpc(
  data: unknown,
  mundoMs: number,
  intervaloMs = NPC_BUSCA_VAGA_INTERVALO_MUNDO_MS,
): boolean {
  if (!Number.isSafeInteger(mundoMs) || mundoMs < 0
      || !Number.isSafeInteger(intervaloMs) || intervaloMs < 1) return false;
  const estado = lerEstadoBuscaVagaNpc(data);
  if (estado.ultimaBuscaMundoMs === null) return true;
  if (mundoMs < estado.ultimaBuscaMundoMs) return true;
  if (estado.proximaBuscaMundoMs !== null) return mundoMs >= estado.proximaBuscaMundoMs;
  return mundoMs - estado.ultimaBuscaMundoMs >= intervaloMs;
}

/** Um vínculo ativo impede buscar outra vaga, mesmo sem localização física. */
export function podeBuscarVagaNpc(input: {
  possuiVinculoAtivo: boolean;
  data: unknown;
  mundoMs: number;
  intervaloMs?: number;
}): boolean {
  if (input.possuiVinculoAtivo) return false;
  return deveBuscarVagaNpc(input.data, input.mundoMs, input.intervaloMs);
}

/** Persiste a tentativa e seu próximo vencimento na própria ficha NPC. */
export function registrarBuscaVagaNpc(
  data: unknown,
  mundoMs: number,
  resultado: string,
  intervaloMs = NPC_BUSCA_VAGA_INTERVALO_MUNDO_MS,
  cursorVagaId: string | null = null,
): Record<string, unknown> {
  if (!Number.isSafeInteger(mundoMs) || mundoMs < 0
      || !Number.isSafeInteger(intervaloMs) || intervaloMs < 1) {
    throw new Error("busca_vaga_tempo_invalido");
  }
  const proximaBuscaMundoMs = mundoMs + intervaloMs;
  if (!Number.isSafeInteger(proximaBuscaMundoMs)) throw new Error("busca_vaga_tempo_invalido");
  const raiz = objetoBuscaVagaNpc(data);
  return {
    ...raiz,
    __trabalhoBusca: {
      ultimaBuscaMundoMs: mundoMs,
      proximaBuscaMundoMs,
      ultimoResultado: resultado.slice(0, 80),
      cursorVagaId: typeof cursorVagaId === "string" && cursorVagaId.length <= 256
        ? cursorVagaId : null,
    },
  };
}

/** Só autoriza a continuação da viagem quando o local ainda pertence ao empregador e está operacional no horário de mundo. */
export function destinoTrabalhoNpcElegivel(input: {
  empresaVinculoId: string | null;
  empresaLocalId: string | null;
  lojaAberta: boolean;
  expedienteAberto: boolean;
}): boolean {
  return !!input.empresaVinculoId
    && input.empresaLocalId === input.empresaVinculoId
    && input.lojaAberta
    && input.expedienteAberto;
}
