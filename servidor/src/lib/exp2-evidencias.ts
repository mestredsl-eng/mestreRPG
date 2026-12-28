/**
 * Regra de domínio EXP-2 para confirmar natureza sobrenatural.
 *
 * Esta função só avalia evidências já verificadas por serviços autorizados.
 * Ela não autentica fontes, não infere evidência a partir de texto e não
 * concede visibilidade ao resultado. A autorização e a persistência pertencem
 * à camada transacional que chama este avaliador.
 */
export type EvidenciaConfirmacaoEXP2 = {
  id: string;
  /** Identificador estável da origem primária; derivados herdam a origem. */
  origemId: string | null;
  natureza: "direta" | "indireta";
  estado: "validada" | "contestada" | "cadeia_comprometida";
  /**
   * A exceção inequívoca exige adjudicação explícita. O serviço chamador deve
   * validar que a membership pertence ao Mestre ativo antes de preencher.
   */
  adjudicacaoInequivoca?: {
    membershipId: string;
    justificativa: string;
  } | null;
};

export type ResultadoConfirmacaoEXP2 = {
  estado: "confirmado" | "pendente";
  fundamento:
    | "duas_fontes_independentes"
    | "evidencia_direta_inequivoca"
    | "evidencia_insuficiente";
  fontesIndependentes: number;
  evidenciasValidas: number;
};

/**
 * Conta origens primárias, não registros. Cópias, republicações e derivados
 * devem receber o mesmo origemId da fonte original.
 *
 * IDs repetidos são descartados por inteiro: escolher arbitrariamente a
 * primeira ocorrência permitiria que a ordem de entrada alterasse a decisão.
 */
export function avaliarConfirmacaoSobrenaturalEXP2(
  evidencias: readonly EvidenciaConfirmacaoEXP2[],
): ResultadoConfirmacaoEXP2 {
  const ocorrenciasPorId = new Map<string, number>();
  for (const evidencia of evidencias) {
    if (typeof evidencia.id !== "string") continue;
    const id = evidencia.id.trim();
    if (id.length > 0) ocorrenciasPorId.set(id, (ocorrenciasPorId.get(id) ?? 0) + 1);
  }

  const porOrigem = new Map<string, EvidenciaConfirmacaoEXP2[]>();
  let evidenciasValidas = 0;

  for (const evidencia of evidencias) {
    if (
      evidencia.estado !== "validada" ||
      typeof evidencia.id !== "string" ||
      evidencia.id.trim().length === 0 ||
      ocorrenciasPorId.get(evidencia.id.trim()) !== 1 ||
      typeof evidencia.origemId !== "string" ||
      evidencia.origemId.trim().length === 0 ||
      (evidencia.natureza !== "direta" && evidencia.natureza !== "indireta")
    ) {
      continue;
    }

    const origem = evidencia.origemId.trim();
    const grupo = porOrigem.get(origem) ?? [];
    grupo.push(evidencia);
    porOrigem.set(origem, grupo);
    evidenciasValidas += 1;
  }

  const fontesIndependentes = porOrigem.size;
  const existeDireta = [...porOrigem.values()].some((grupo) =>
    grupo.some((evidencia) => evidencia.natureza === "direta"),
  );

  if (fontesIndependentes >= 2 && existeDireta) {
    return {
      estado: "confirmado",
      fundamento: "duas_fontes_independentes",
      fontesIndependentes,
      evidenciasValidas,
    };
  }

  const fonteUnica = fontesIndependentes === 1
    ? [...porOrigem.values()][0]
    : undefined;
  const diretaInequivoca = fonteUnica?.some((evidencia) => {
    const adjudicacao = evidencia.adjudicacaoInequivoca;
    return evidencia.natureza === "direta" &&
      typeof adjudicacao?.membershipId === "string" &&
      adjudicacao.membershipId.trim().length > 0 &&
      typeof adjudicacao.justificativa === "string" &&
      adjudicacao.justificativa.trim().length > 0;
  }) ?? false;

  if (diretaInequivoca) {
    return {
      estado: "confirmado",
      fundamento: "evidencia_direta_inequivoca",
      fontesIndependentes,
      evidenciasValidas,
    };
  }

  return {
    estado: "pendente",
    fundamento: "evidencia_insuficiente",
    fontesIndependentes,
    evidenciasValidas,
  };
}
