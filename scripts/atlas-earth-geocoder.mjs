function normalizar(valor) {
  return String(valor ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("en-US")
    .trim();
}

/**
 * Escolhe somente um resultado que corresponda à cidade/país e ao nome do POI.
 * Quando o provedor devolve candidatos ambíguos, falha em vez de gravar um GPS
 * possivelmente incorreto na campanha.
 */
export function escolherResultado(resultados, cidade, pais, nome, aliases = []) {
  if (!Array.isArray(resultados)) {
    throw new Error("Nominatim retornou uma lista de resultados inválida.");
  }

  const paisNormalizado = normalizar(pais);
  const aliasesPais = paisNormalizado === "brasil"
    ? ["brasil", "brazil"]
    : [paisNormalizado];
  const cidadeNormalizada = normalizar(cidade);
  const candidatos = resultados.filter((item) => {
    const paisResultado = normalizar(item?.country || item?.displayName);
    const paisOk = aliasesPais.some((alias) => paisResultado.includes(alias));
    const cidadeOk = normalizar(item?.city).includes(cidadeNormalizada)
      || normalizar(item?.displayName).includes(cidadeNormalizada);
    return paisOk && cidadeOk;
  });

  const nomesEsperados = [nome, ...(Array.isArray(aliases) ? aliases : [])]
    .map((valor) => normalizar(valor).replace(/\s*\([^)]*\)\s*$/, "").trim())
    .filter(Boolean);
  const correspondenciasNominais = candidatos.filter((item) => {
    const exibido = normalizar(item?.displayName);
    return exibido.length > 0 && nomesEsperados.some((esperado) => exibido.includes(esperado));
  });

  if (correspondenciasNominais.length === 1) return correspondenciasNominais[0];
  if (correspondenciasNominais.length > 1) {
    throw new Error(
      "Nominatim retornou múltiplas correspondências nominais para "
      + nome + " em " + cidade + ", " + pais + ".",
    );
  }
  if (candidatos.length === 0) {
    throw new Error(
      "Nominatim não retornou resultado na cidade/país esperados para "
      + nome + " em " + cidade + ", " + pais + ".",
    );
  }

  throw new Error(
    "Nominatim retornou " + candidatos.length + " resultado(s) na cidade/país, "
    + "mas nenhum confirmou o nome de " + nome + ". Nenhuma coordenada foi aceita.",
  );
}


/**
 * Só atualiza um ponto que já pertença explicitamente ao catálogo.
 * Um cadastro manual com o mesmo nome é tratado como colisão, nunca adotado.
 */
export function resolverLugarExistente(lugares, item) {
  if (!Array.isArray(lugares)) {
    throw new Error("A resposta de lugares da campanha é inválida.");
  }

  const porChave = lugares.find((lugar) => lugar?.data?.catalogKey === item.key);
  if (porChave) return porChave;

  const porNome = lugares.find((lugar) => lugar?.nome === item.name);
  if (porNome) {
    throw new Error(
      "Já existe um lugar chamado " + item.name
      + " sem a chave " + item.key
      + "; o importador não alterou esse cadastro manual.",
    );
  }

  return null;
}
