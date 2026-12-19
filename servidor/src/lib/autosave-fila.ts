/**
 * Executa exportação e persistência somente enquanto a geração de restauração
 * continuar igual à capturada no agendamento. A segunda leitura acontece
 * depois da exportação e imediatamente antes da gravação, cobrindo a corrida
 * em que uma restauração começa enquanto o snapshot está sendo exportado.
 *
 * Retorna false quando a geração mudou; nesse caso persistir nunca é chamado.
 */
export async function exportarEGravarSeGeracaoAtual<T>(
  geracaoEsperada: number,
  lerGeracaoAtual: () => number,
  exportar: () => Promise<T>,
  persistir: (dados: T) => Promise<void>,
): Promise<boolean> {
  if (lerGeracaoAtual() !== geracaoEsperada) return false;
  const dados = await exportar();
  if (lerGeracaoAtual() !== geracaoEsperada) return false;
  await persistir(dados);
  return true;
}

/**
 * Serializa snapshots por campanha. Se um debounce vence enquanto uma
 * exportação anterior ainda está em andamento, mantém a geração mais recente
 * e a executa logo após a atual. Assim, nenhum agendamento é perdido.
 */
export function criarExecutorAutosaveComFila(
  tarefa: (campaignId: string, geracaoEsperada: number) => Promise<void>,
): (campaignId: string, geracaoEsperada: number) => Promise<void> {
  const emAndamento = new Set<string>();
  const pendentes = new Map<string, number>();

  const executar = async (campaignId: string, geracaoEsperada: number): Promise<void> => {
    if (emAndamento.has(campaignId)) {
      const anterior = pendentes.get(campaignId);
      pendentes.set(campaignId, anterior === undefined
        ? geracaoEsperada
        : Math.max(anterior, geracaoEsperada));
      return;
    }

    emAndamento.add(campaignId);
    try {
      await tarefa(campaignId, geracaoEsperada);
    } finally {
      emAndamento.delete(campaignId);
      const proximaGeracao = pendentes.get(campaignId);
      if (proximaGeracao !== undefined) {
        pendentes.delete(campaignId);
        // Aguardar a drenagem mantém a promessa original responsável por
        // reportar falhas e evita perder a execução enfileirada.
        await executar(campaignId, proximaGeracao);
      }
    }
  };

  return executar;
}
