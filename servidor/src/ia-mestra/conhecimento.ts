export interface LivroAcervoAplicado {
  titulo: string;
  sistema: string | null;
  edicao: string | null;
  versaoAplicada: number;
  snapshot: unknown;
}

interface ItemSnapshot {
  kind: string;
  key: string;
  name: string;
  category?: string | null;
  parentKey?: string | null;
  definition?: unknown;
  ordem?: number;
}

export interface ItemConhecimentoRecuperado {
  fonteLivro: string;
  sistema: string;
  edicao: string;
  versaoAplicada: number;
  tipo: string;
  chave: string;
  nome: string;
  categoria: string | null;
  definicao: unknown;
  relevancia: number;
}

export interface ResultadoConhecimentoAcervo {
  universo: string;
  edicaoSolicitada: string;
  livrosCompativeis: Array<{
    titulo: string;
    sistema: string;
    edicao: string;
    versaoAplicada: number;
    totalItensNoSnapshot: number;
  }>;
  livrosIgnoradosPorIncompatibilidade: number;
  totalItensDisponiveis: number;
  totalItensRecuperados: number;
  recuperacaoLimitada: boolean;
  itens: ItemConhecimentoRecuperado[];
}

const STOP_WORDS = new Set([
  "para", "com", "uma", "como", "que", "dos", "das", "por", "pela", "pelo",
  "the", "and", "with", "from", "this", "that", "their", "about", "into",
  "crie", "criar", "cena", "campanha", "historia", "história", "narrativa",
]);

function normalizar(texto: string): string {
  return texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR");
}

function registro(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function lerItensSnapshotAcervo(snapshot: unknown): ItemSnapshot[] {
  let items: unknown[] = [];
  if (Array.isArray(snapshot)) {
    items = snapshot;
  } else if (registro(snapshot) && snapshot.formato === 2 && Array.isArray(snapshot.itens)) {
    items = snapshot.itens;
  }

  return items.filter((item): item is ItemSnapshot => {
    if (!registro(item)) return false;
    return typeof item.kind === "string"
      && typeof item.key === "string"
      && typeof item.name === "string";
  }).map((item) => ({
    kind: item.kind,
    key: item.key,
    name: item.name,
    category: typeof item.category === "string" ? item.category : null,
    parentKey: typeof item.parentKey === "string" ? item.parentKey : null,
    definition: item.definition ?? {},
    ordem: typeof item.ordem === "number" && Number.isFinite(item.ordem) ? item.ordem : 0,
  }));
}

function universoCompativel(sistema: string | null, titulo: string, universo: string): boolean {
  const value = normalizar(`${sistema ?? ""} ${titulo}`);
  if (universo === "vampire_the_masquerade") {
    return /vampir|vampire|masquerade|mascara/.test(value);
  }
  if (universo === "werewolf_the_apocalypse") {
    return /werewolf|lobisomem|garou/.test(value);
  }
  return false;
}

function edicaoCompativel(edicaoLivro: string | null, tituloLivro: string, edicaoSolicitada: string): boolean {
  // Campo de edição é autoritativo. Só usa o título como fallback quando
  // o catálogo antigo não cadastrou a edição separadamente.
  const value = normalizar(edicaoLivro?.trim() ? edicaoLivro : tituloLivro);
  if (!value) return false;

  const aliases: Record<string, string[]> = {
    V3: ["v3", "3a edicao", "terceira edicao", "3rd edition"],
    Revised: ["revised", "revisada"],
    V20: ["v20", "20th anniversary", "20 aniversario"],
    V5: ["v5", "5a edicao", "quinta edicao", "5th edition"],
    W20: ["w20", "werewolf 20th", "lobisomem 20"],
    W5: ["w5", "5a edicao", "quinta edicao", "5th edition"],
  };
  const candidates = aliases[edicaoSolicitada] ?? [normalizar(edicaoSolicitada)];
  return candidates.some((candidate) => value === candidate || ` ${value} `.includes(` ${candidate} `));
}

function tokensDaConsulta(consulta: string): string[] {
  return [...new Set(normalizar(consulta).match(/[\p{L}\p{N}]{3,}/gu) ?? [])]
    .filter((token) => !STOP_WORDS.has(token));
}

function relevanciaItem(item: ItemSnapshot, tokens: string[]): number {
  if (tokens.length === 0) return 0;
  const texto = normalizar([
    item.kind, item.key, item.name, item.category ?? "", item.parentKey ?? "",
    JSON.stringify(item.definition ?? {}),
  ].join(" "));
  return tokens.reduce((score, token) => {
    if (!texto.includes(token)) return score;
    return score + (token.length >= 7 ? 3 : 1);
  }, 0);
}

function definicaoCompacta(definition: unknown): unknown {
  const serialized = JSON.stringify(definition ?? {});
  if (serialized.length <= 1400) return definition ?? {};
  return { resumoEstruturado: serialized.slice(0, 1360) + "…" };
}

/**
 * Recupera somente snapshots efetivamente aplicados à campanha, filtrando
 * universo/edição antes da busca lexical. A recuperação é limitada por
 * quantidade e caracteres para impedir que o acervo estoure o contexto LLM.
 */
export function recuperarConhecimentoAcervo(
  livros: LivroAcervoAplicado[],
  universo: string,
  edicao: string,
  consulta: string,
  options: { limiteItens?: number; limiteCaracteres?: number } = {},
): ResultadoConhecimentoAcervo {
  const limiteItens = Math.max(1, Math.min(80, options.limiteItens ?? 24));
  const limiteCaracteres = Math.max(1000, Math.min(9000, options.limiteCaracteres ?? 5200));
  const compativeis = livros.filter((book) =>
    universoCompativel(book.sistema, book.titulo, universo)
    && edicaoCompativel(book.edicao, book.titulo, edicao)
  );
  const tokens = tokensDaConsulta(consulta);
  const candidatos = compativeis.flatMap((book) => {
    const items = lerItensSnapshotAcervo(book.snapshot);
    return items.map((item) => ({
      book,
      item,
      relevancia: relevanciaItem(item, tokens),
    }));
  });
  const relevantes = candidatos.filter((candidate) => candidate.relevancia > 0);
  const ordenados = (relevantes.length > 0 ? relevantes : candidatos)
    .sort((a, b) =>
      b.relevancia - a.relevancia
      || (a.item.ordem ?? 0) - (b.item.ordem ?? 0)
      || a.item.name.localeCompare(b.item.name, "pt-BR")
    );

  const itens: ItemConhecimentoRecuperado[] = [];
  let caracteres = 0;
  for (const candidate of ordenados) {
    if (itens.length >= limiteItens) break;
    const item: ItemConhecimentoRecuperado = {
      fonteLivro: candidate.book.titulo,
      sistema: candidate.book.sistema ?? "",
      edicao: candidate.book.edicao ?? "",
      versaoAplicada: candidate.book.versaoAplicada,
      tipo: candidate.item.kind,
      chave: candidate.item.key,
      nome: candidate.item.name,
      categoria: candidate.item.category ?? null,
      definicao: definicaoCompacta(candidate.item.definition),
      relevancia: candidate.relevancia,
    };
    const size = JSON.stringify(item).length;
    if (caracteres + size > limiteCaracteres) continue;
    itens.push(item);
    caracteres += size;
  }

  const totalItensDisponiveis = candidatos.length;
  return {
    universo,
    edicaoSolicitada: edicao,
    livrosCompativeis: compativeis.map((book) => ({
      titulo: book.titulo,
      sistema: book.sistema ?? "",
      edicao: book.edicao ?? "",
      versaoAplicada: book.versaoAplicada,
      totalItensNoSnapshot: lerItensSnapshotAcervo(book.snapshot).length,
    })),
    livrosIgnoradosPorIncompatibilidade: livros.length - compativeis.length,
    totalItensDisponiveis,
    totalItensRecuperados: itens.length,
    recuperacaoLimitada: itens.length < totalItensDisponiveis,
    itens,
  };
}
