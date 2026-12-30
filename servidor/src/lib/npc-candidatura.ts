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
