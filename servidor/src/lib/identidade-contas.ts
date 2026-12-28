/**
 * Resolve grupos de identidade a partir de vínculos explicitamente aceitos.
 *
 * A função é pura: não consulta nomes, e-mails, IPs ou qualquer atributo
 * inferido. A aresta é considerada somente quando status === "ativo".
 * O identificador do grupo é a menor chave de usuário no componente
 * conexo e é determinístico para a mesma fotografia do grafo.
 */
export interface VinculoIdentidadeConta {
  userAId: string;
  userBId: string;
  status: string;
}

export function resolverGruposIdentidadeContas(
  userIds: readonly string[],
  vinculos: readonly VinculoIdentidadeConta[],
): Map<string, string> {
  const pai = new Map<string, string>();

  const adicionar = (id: string) => {
    if (!pai.has(id)) pai.set(id, id);
  };

  const raiz = (id: string): string => {
    const atual = pai.get(id);
    if (atual === undefined) {
      adicionar(id);
      return id;
    }
    if (atual === id) return id;
    const final = raiz(atual);
    pai.set(id, final);
    return final;
  };

  const unir = (a: string, b: string) => {
    const ra = raiz(a);
    const rb = raiz(b);
    if (ra === rb) return;
    // Escolha determinística: a menor chave é sempre a raiz.
    if (ra < rb) pai.set(rb, ra);
    else pai.set(ra, rb);
  };

  for (const id of userIds) {
    if (typeof id === "string" && id.length > 0) adicionar(id);
  }

  for (const vinculo of vinculos) {
    if (vinculo.status !== "ativo"
      || typeof vinculo.userAId !== "string" || !vinculo.userAId
      || typeof vinculo.userBId !== "string" || !vinculo.userBId
      || vinculo.userAId === vinculo.userBId) continue;
    adicionar(vinculo.userAId);
    adicionar(vinculo.userBId);
    unir(vinculo.userAId, vinculo.userBId);
  }

  const resultado = new Map<string, string>();
  for (const id of userIds) {
    if (typeof id !== "string" || id.length === 0) continue;
    resultado.set(id, raiz(id));
  }
  return resultado;
}
