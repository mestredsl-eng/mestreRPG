/**
 * Resolve campanhas Atlas sem adotar campanhas manuais por coincidência de nome.
 * A chave de propriedade fica em um marcador estável dentro da descrição.
 */
export function localizarCampanhaAtlas(campanhas, spec) {
  if (!Array.isArray(campanhas)) {
    throw new Error("A API não retornou uma lista válida de campanhas.");
  }
  if (!spec || typeof spec.name !== "string" || typeof spec.marker !== "string") {
    throw new Error("A especificação da campanha Atlas é inválida.");
  }

  const marcadas = campanhas.filter((campanha) =>
    typeof campanha?.description === "string" && campanha.description.includes(spec.marker),
  );

  if (marcadas.length > 1) {
    throw new Error("Mais de uma campanha contém o marcador Atlas " + spec.key + ".");
  }
  if (marcadas.length === 1) {
    const campanha = marcadas[0];
    if (campanha.name !== spec.name || typeof campanha.id !== "string" || !campanha.id) {
      throw new Error("A campanha marcada para " + spec.key + " tem nome ou ID inconsistente.");
    }
    return campanha;
  }

  const colisao = campanhas.find((campanha) => campanha?.name === spec.name);
  if (colisao) {
    throw new Error(
      "Já existe uma campanha chamada " + spec.name
      + " sem o marcador Atlas esperado. Ela não será reutilizada nem modificada.",
    );
  }

  return null;
}
