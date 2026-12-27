function normalizar(valor) {
  return String(valor ?? "")
    .normalize("NFKD")
    .replace(/[\\u0300-\\u036f]/g, "")
    .toLocaleLowerCase("en-US")
    .trim();
}

/**
 * Escolhe somente um resultado que corresponda à cidade/país e ao nome do POI.
 * Quando o provedor devolve candidatos ambíguos, falha em vez de gravar um GPS
 * possivelmente incorreto na campanha.
 */
export function escolherResultado(resultados, cidade, pais, nome) {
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

  const nomeNormalizado = normalizar(nome).replace(/\\s*\\([^)]*\\)\\s*$/, "").trim();
  const correspondenciasNominais = candidatos.filter((item) => {
    const exibido = normalizar(item?.displayName);
    return exibido.length > 0 && nomeNormalizado.length > 0
      && (exibido.includes(nomeNormalizado) || nomeNormalizado.includes(exibido));
  });

  if (correspondenciasNominais.length === 1) return correspondenciasNominais[0];
  if (candidatos.length === 1) return candidatos[0];

  throw new Error(
    candidatos.length === 0
      ? `Nominatim não retornou correspondência para ${nome} em ${cidade}, ${pais}.`
      : `Nominatim retornou ${candidatos.length} candidatos ambíguos para ${nome} em ${cidade}, ${pais}; nenhum correspondeu ao nome do local.`,
  );
}
