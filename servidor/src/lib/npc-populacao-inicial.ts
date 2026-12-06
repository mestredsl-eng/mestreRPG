import { z } from "zod";

/** Contrato N2 (#286/#522): ponto de partida configurável por campanha,
 *  separado de qualquer teto de população. Zero também é uma escolha
 *  explícita. A geração efetiva dos NPCs é entregue em uma fatia seguinte. */
export const populacaoInicialNpcSchema = z.object({
  H: z.number().int().min(0),
  MH: z.number().int().min(0),
  V: z.number().int().min(0),
  L: z.number().int().min(0),
}).strict();

export type PopulacaoInicialNpc = z.infer<typeof populacaoInicialNpcSchema>;

const CHAVE = "npcPopulacaoInicial";

function objetoOuVazio(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

/** null significa ausente ou inválida; o chamador distingue os casos
 *  pela presença da chave para não mascarar corrupção persistida. */
export function lerPopulacaoInicialNpc(settings: unknown): PopulacaoInicialNpc | null {
  const origem = objetoOuVazio(settings);
  if (!Object.prototype.hasOwnProperty.call(origem, CHAVE)) return null;
  const parsed = populacaoInicialNpcSchema.safeParse(origem[CHAVE]);
  return parsed.success ? parsed.data : null;
}

/** Atualiza apenas a chave N2, preservando todo o restante de settings. */
export function salvarPopulacaoInicialNpc(
  settings: unknown,
  populacao: PopulacaoInicialNpc,
): Record<string, unknown> {
  return { ...objetoOuVazio(settings), [CHAVE]: populacao };
}

export function totalPopulacaoInicialNpc(populacao: PopulacaoInicialNpc): number {
  return populacao.H + populacao.MH + populacao.V + populacao.L;
}
