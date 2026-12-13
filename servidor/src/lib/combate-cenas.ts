/** Estado ativo de cena e log de idempotência têm ciclos de vida diferentes. */
export function atualizarCenasAtivas<T extends Record<string, unknown>>(
  anteriores: readonly T[],
  nova: T,
): T[] {
  return [
    ...anteriores.filter((item) =>
      !(item.rodada === nova.rodada
        && item.atacanteAtorId === nova.atacanteAtorId
        && item.alvoAtorId === nova.alvoAtorId)),
    nova,
  ];
}

/** Janela curta de repetição; não limita nem remove decisões ainda ativas. */
export function atualizarLogRequestsCena<T extends Record<string, unknown>>(
  anteriores: readonly T[],
  novo: T,
  limite = 200,
): T[] {
  if (!Number.isInteger(limite) || limite < 1) throw new RangeError("limite inválido");
  return [
    ...anteriores.filter((item) => item.requestId !== novo.requestId),
    novo,
  ].slice(-limite);
}

/** Uma nova iniciativa inaugura outra linha temporal do encontro:
 *  decisões de cobertura/linha de visão da rodada anterior deixam de valer.
 *  O log de requestId permanece para idempotência e auditoria de retries. */
export function limparCenasAtivasNaRerolagem(
  data: Record<string, unknown>,
): Record<string, unknown> {
  return { ...data, cenasC4Ativas: [] };
}
