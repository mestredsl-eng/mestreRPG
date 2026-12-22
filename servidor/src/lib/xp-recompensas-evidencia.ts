/**
 * Proveniência das evidências XP em encontros restaurados.
 *
 * Hashes SHA-256 dos JSONs protegem contra alterações depois da proposta,
 * mas não provam quem produziu os eventos de um pacote externo. Por isso,
 * encontros importados de pacotes externos preservam o histórico, porém não
 * podem originar novas recompensas automáticas.
 */
export const CHAVE_EVIDENCIA_XP_IMPORTADA_NAO_VERIFICADA = "__xpEvidenciaImportadaNaoVerificada";

export function evidenciaXpImportadaNaoVerificada(data: unknown): boolean {
  return data !== null
    && typeof data === "object"
    && !Array.isArray(data)
    && (data as Record<string, unknown>)[CHAVE_EVIDENCIA_XP_IMPORTADA_NAO_VERIFICADA] === true;
}

export function marcarEncontrosImportadosSemEvidenciaXpVerificavel<T extends { data: unknown }>(
  encontros: readonly T[],
  origem: "interna" | "externa",
): T[] {
  if (origem === "interna") return [...encontros];
  return encontros.map((encontro) => {
    const dados = encontro.data !== null
      && typeof encontro.data === "object"
      && !Array.isArray(encontro.data)
      ? encontro.data as Record<string, unknown>
      : {};
    return {
      ...encontro,
      data: {
        ...dados,
        [CHAVE_EVIDENCIA_XP_IMPORTADA_NAO_VERIFICADA]: true,
      },
    };
  });
}
