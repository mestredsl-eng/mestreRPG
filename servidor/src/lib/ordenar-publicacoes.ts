/** Ordena publicações para que cada original preceda suas retificações.
 *
 * A restauração divide INSERTs grandes em lotes para respeitar o limite de
 * parâmetros do SQLite. Como corrigePublicacaoId é uma self-FK, a ordem do
 * SELECT não pode decidir em qual lote a publicação original será inserida.
 */
export function ordenarPublicacoesPorDependencia<T extends {
  id: string;
  corrigePublicacaoId: string | null;
}>(rows: readonly T[]): T[] {
  const porId = new Map<string, T>();
  for (const row of rows) {
    if (porId.has(row.id)) throw new Error(`Publicações duplicadas no restauro: ${row.id}`);
    porId.set(row.id, row);
  }

  const filhos = new Map<string, T[]>();
  const grauEntrada = new Map<string, number>();
  for (const row of rows) {
    const paiId = row.corrigePublicacaoId;
    if (paiId && porId.has(paiId)) {
      grauEntrada.set(row.id, 1);
      const dependentes = filhos.get(paiId) ?? [];
      dependentes.push(row);
      filhos.set(paiId, dependentes);
    } else {
      grauEntrada.set(row.id, 0);
    }
  }

  // Kahn: mantém a ordem original entre registros já liberados e garante
  // qualquer profundidade de retificação sem recursão/limite de pilha.
  const fila = rows.filter((row) => grauEntrada.get(row.id) === 0);
  const ordenadas: T[] = [];
  for (let indice = 0; indice < fila.length; indice++) {
    const atual = fila[indice];
    ordenadas.push(atual);
    for (const filho of filhos.get(atual.id) ?? []) {
      const restante = (grauEntrada.get(filho.id) ?? 0) - 1;
      grauEntrada.set(filho.id, restante);
      if (restante === 0) fila.push(filho);
    }
  }

  if (ordenadas.length !== rows.length) {
    throw new Error("Publicações contêm ciclo na cadeia de retificações");
  }
  return ordenadas;
}
