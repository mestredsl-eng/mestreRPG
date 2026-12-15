// Diretório público de habitantes NPC (#411 — contrato TG 7272581748).
// Flag SEPARADA de __npcVisivel: listar no diretório NÃO libera a ficha
// e liberar a ficha NÃO lista no diretório (invariante do Dono).
// Marcador: data.__npcDiretorio = { visivel, em, por, origem }.

export const CHAVE_NPC_DIRETORIO = "__npcDiretorio";

export function npcDiretorioVisivel(data: unknown): boolean {
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  const meta = (data as Record<string, unknown>)[CHAVE_NPC_DIRETORIO];
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return false;
  return (meta as { visivel?: unknown }).visivel === true;
}

/** Elegibilidade do diretório (contrato §2): isNpc ∧
 *  status ∈ {aprovada, reaberta} ∧ __npcDiretorio.visivel === true.
 *  Rascunho/bloqueada/devolvida/ausente nunca aparecem — o mundo e o
 *  Mestre continuam vendo o NPC normalmente (invariante do Dono). */
export function npcNoDiretorio(personagem: {
  isNpc?: boolean | null;
  status?: string | null;
  data: unknown;
}): boolean {
  return personagem.isNpc === true
    && (personagem.status === "aprovada" || personagem.status === "reaberta")
    && npcDiretorioVisivel(personagem.data);
}
