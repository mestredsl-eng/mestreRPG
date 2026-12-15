/** Resolve a corrida entre a seleção inicial dos NPCs e a leitura posterior
 * dos vínculos. A ausência significa que o personagem foi excluído durante
 * a auditoria; não deve abortar o relatório nem ser tratada como moradia vazia. */
export function resolverVinculosDoLote(mapa, characterId) {
  if (!mapa || typeof mapa.get !== "function") {
    throw new TypeError("mapa de vínculos inválido");
  }
  const vinculos = mapa.get(characterId);
  return vinculos
    ? { estado: "encontrado", vinculos }
    : { estado: "excluido_durante_auditoria", vinculos: null };
}
