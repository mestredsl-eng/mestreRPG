export type MotivoOrcamentoNpc =
  | "dentro_orcamento"
  | "reserva_emergencial"
  | "saldo_insuficiente"
  | "reserva_protegida"
  | "acima_teto_compra"
  | "valor_invalido";

export interface EntradaOrcamentoCompraNpc {
  saldoCents: number;
  precoCents: number;
  reservaMinimaCents: number;
  limiteCompraCents?: number | null;
  urgencia?: number;
  permitirUsoReservaEmergencial?: boolean;
}

export interface ResultadoOrcamentoCompraNpc {
  permitida: boolean;
  motivo: MotivoOrcamentoNpc;
  saldoAposCents: number;
  reservaMinimaCents: number;
}

/**
 * Decide se uma despesa variável pode ser feita sem violar a reserva
 * pessoal do NPC. O saldo continua vindo exclusivamente de financial_accounts;
 * esta função não cria carteira, dívida, crédito nem movimentação.
 */
export function avaliarOrcamentoCompraNpc(
  entrada: EntradaOrcamentoCompraNpc,
): ResultadoOrcamentoCompraNpc {
  const {
    saldoCents, precoCents, reservaMinimaCents,
    limiteCompraCents = null, urgencia = 0,
    permitirUsoReservaEmergencial = false,
  } = entrada;

  const inteiroNaoNegativo = (v: number) => Number.isSafeInteger(v) && v >= 0;
  const reserva = inteiroNaoNegativo(reservaMinimaCents) ? reservaMinimaCents : 0;
  const saldoValido = inteiroNaoNegativo(saldoCents);
  const precoValido = Number.isSafeInteger(precoCents) && precoCents > 0;
  const urgenciaValida = Number.isFinite(urgencia) && urgencia >= 0 && urgencia <= 100;

  if (!saldoValido || !precoValido || !inteiroNaoNegativo(reservaMinimaCents) || !urgenciaValida) {
    return { permitida: false, motivo: "valor_invalido", saldoAposCents: saldoValido ? saldoCents : 0, reservaMinimaCents: reserva };
  }
  if (limiteCompraCents !== null
      && (!inteiroNaoNegativo(limiteCompraCents) || precoCents > limiteCompraCents)) {
    return { permitida: false, motivo: "acima_teto_compra", saldoAposCents: saldoCents, reservaMinimaCents: reserva };
  }
  if (saldoCents < precoCents) {
    return { permitida: false, motivo: "saldo_insuficiente", saldoAposCents: saldoCents, reservaMinimaCents: reserva };
  }

  const saldoAposCents = saldoCents - precoCents;
  if (saldoAposCents >= reserva) {
    return { permitida: true, motivo: "dentro_orcamento", saldoAposCents, reservaMinimaCents: reserva };
  }

  if (urgencia >= 90 && permitirUsoReservaEmergencial) {
    return { permitida: true, motivo: "reserva_emergencial", saldoAposCents, reservaMinimaCents: reserva };
  }

  return { permitida: false, motivo: "reserva_protegida", saldoAposCents, reservaMinimaCents: reserva };
}
