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
  /** Só pode ser definido por adjudicação explícita do Mestre/regra formal. */
  inequivoca?: boolean;
  justificativaInequivoca?: string | null;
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
 */
export function avaliarConfirmacaoSobrenaturalEXP2(
  evidencias: readonly EvidenciaConfirmacaoEXP2[],
): ResultadoConfirmacaoEXP2 {
  const porOrigem = new Map<string, EvidenciaConfirmacaoEXP2[]>();
  const idsProcessados = new Set<string>();
  let evidenciasValidas = 0;

  for (const evidencia of evidencias) {
    if (
      evidencia.estado !== "validada" ||
      typeof evidencia.id !== "string" ||
      evidencia.id.trim().length === 0 ||
      typeof evidencia.origemId !== "string" ||
      evidencia.origemId.trim().length === 0 ||
      (evidencia.natureza !== "direta" && evidencia.natureza !== "indireta") ||
      idsProcessados.has(evidencia.id)
    ) {
      continue;
    }

    idsProcessados.add(evidencia.id);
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
  const diretaInequivoca = fonteUnica?.some((evidencia) =>
    evidencia.natureza === "direta" &&
    evidencia.inequivoca === true &&
    typeof evidencia.justificativaInequivoca === "string" &&
    evidencia.justificativaInequivoca.trim().length > 0,
  ) ?? false;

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
