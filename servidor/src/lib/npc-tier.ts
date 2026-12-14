/** Tier de ameaça do NPC. Não confundir com nivel_detalhe, natureza
 *  ou controlador. Ausência/valor inválido falha fechado para comum. */
export const NPC_TIERS = ["comum", "boss", "mvp", "deus"] as const;
export type TierNpc = (typeof NPC_TIERS)[number];
export const CHAVE_NPC_TIER = "__npcTier";

const TIERS_SET = new Set<string>(NPC_TIERS);

export function tierNpcDe(data: unknown): TierNpc {
  if (!data || typeof data !== "object" || Array.isArray(data)) return "comum";
  const valor = (data as Record<string, unknown>)[CHAVE_NPC_TIER];
  return typeof valor === "string" && TIERS_SET.has(valor) ? valor as TierNpc : "comum";
}

export function comTierNpc(data: Record<string, unknown>, tier: TierNpc): Record<string, unknown> {
  return { ...data, [CHAVE_NPC_TIER]: tier };
}

/** Remove o marcador interno de toda projeção não administrativa. */
export function retirarTierNpcDaProjecao(data: Record<string, unknown>): Record<string, unknown> {
  const saida = { ...data };
  delete saida[CHAVE_NPC_TIER];
  return saida;
}
