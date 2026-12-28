import { createHash } from "node:crypto";

/**
 * Identificador público opaco e estável para cada ficha de jogador no
 * mesmo combate. O characterId não é revelado no ator, iniciativa ou
 * elenco público; o vínculo real fica no mapa privado do servidor.
 */
export function atorIdJogador(membershipId: string, characterId?: string): string {
  if (!characterId) return membershipId;
  const fingerprint = createHash("sha256")
    .update(JSON.stringify([membershipId, characterId]))
    .digest("hex")
    .slice(0, 32);
  return "jogador-ficha:" + fingerprint;
}
