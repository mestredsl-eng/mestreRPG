export const CHAVE_NPC_VISIVEL = "__npcVisivel";

export function npcFichaVisivel(data: unknown): boolean {
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  const meta = (data as Record<string, unknown>)[CHAVE_NPC_VISIVEL];
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return false;
  return (meta as { visivel?: unknown }).visivel === true;
}

/** Visibilidade pública EFETIVA do NPC (decisão Dono #411): o ciclo de
 *  vida canônico cria o NPC como rascunho — enquanto rascunho ele é
 *  privado mesmo que `__npcVisivel` esteja definido (flag fica inerte e
 *  passa a valer quando o NPC sai do rascunho/aprovação). */
export function npcExpostoPublicamente(personagem: { isNpc?: boolean | null; status?: string | null; data: unknown }): boolean {
  return personagem.isNpc === true && personagem.status !== "rascunho" && npcFichaVisivel(personagem.data);
}