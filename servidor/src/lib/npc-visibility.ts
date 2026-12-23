import { ehCain } from "./npc-cain.js";

export const CHAVE_NPC_VISIVEL = "__npcVisivel";

export function npcFichaVisivel(data: unknown): boolean {
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  const meta = (data as Record<string, unknown>)[CHAVE_NPC_VISIVEL];
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return false;
  return (meta as { visivel?: unknown }).visivel === true;
}

/** Visibilidade pública EFETIVA do NPC (decisão Dono #411 + ajuste TG):
 *  o ciclo de vida canônico cria o NPC como rascunho — enquanto rascunho
 *  ele é privado mesmo que `__npcVisivel` esteja definido (flag fica
 *  inerte). Fora do rascunho, só `aprovada`/`reaberta` (aprovada
 *  reaberta para edição, selo preservado) podem expor a ficha —
 *  bloqueada/devolvida/aguardando/arquivado nunca vazam, mesmo com flag
 *  antiga gravada. */
export function npcExpostoPublicamente(personagem: { isNpc?: boolean | null; status?: string | null; data: unknown }): boolean {
  return personagem.isNpc === true
    && (personagem.status === "aprovada" || personagem.status === "reaberta")
    && !ehCain(personagem.data)
    && npcFichaVisivel(personagem.data);
}