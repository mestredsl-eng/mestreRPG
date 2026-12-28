import { randomInt } from "node:crypto";

/**
 * Convenção oficial do D10 (Issue #147).
 *
 * O sorteio interno continua produzindo valores de 1 a 10
 * (`rolarLados(10, n)` → randomInt(1, 11)); a apresentação separa
 * valor interno, face exibida e classificação:
 *
 * - interno 10 → face exibida "0" → ACERTO CRÍTICO (sempre sucesso,
 *   contribui 10 para a soma);
 * - interno 1  → face exibida "1" → ERRO CRÍTICO (sempre falha, mesmo
 *   quando o mínimo da campanha é 1);
 * - internos 2–9 → sucesso quando valor >= mínimo da campanha.
 */

export type ClasseD10 = "acerto_critico" | "erro_critico" | "acerto" | "erro";

export interface AvaliacaoDadoD10 {
  /** valor interno oficial do servidor (1–10); 10 soma 10. */
  valor: number;
  /** face exibida: interno 10 aparece como 0. */
  face: number;
  classe: ClasseD10;
  /** compatibilidade com o contrato vigente: sucesso booleano por dado. */
  sucesso: boolean;
}

export interface AvaliacaoD10 {
  minimo: number;
  avaliacao: AvaliacaoDadoD10[];
  sucessos: number;
  falhas: number;
}

export function classificarD10(valor: number, minimo: number): AvaliacaoDadoD10 {
  if (valor === 10) {
    return { valor, face: 0, classe: "acerto_critico", sucesso: true };
  }
  if (valor === 1) {
    return { valor, face: 1, classe: "erro_critico", sucesso: false };
  }
  const sucesso = valor >= minimo;
  return { valor, face: valor, classe: sucesso ? "acerto" : "erro", sucesso };
}

/** Classifica todos os dados de um pool D10 com o mínimo autoritativo. */
export function avaliarD10(resultados: readonly number[], minimo: number): AvaliacaoD10 {
  const avaliacao = resultados.map((v) => classificarD10(v, minimo));
  return {
    minimo,
    avaliacao,
    sucessos: avaliacao.filter((a) => a.sucesso).length,
    falhas: avaliacao.filter((a) => !a.sucesso).length,
  };
}

/**
 * Total oficial de uma rolagem D10: o valor interno 10 contribui 10
 * (a face "0" é apenas apresentação). Mesma regra de `reduce` usada
 * para qualquer dado — mantida explícita para os testes de fixture.
 */
export function totalD10(valoresInternos: readonly number[]): number {
  return valoresInternos.reduce((soma, v) => soma + v, 0);
}

/** Faces exibidas de uma rolagem D10 (interno 10 → "0"). */
export function facesExibidasD10(valoresInternos: readonly number[]): number[] {
  return valoresInternos.map((v) => (v === 10 ? 0 : v));
}

/** Rótulo pt-BR da classe para o histórico de rolagens. */
export function rotuloClasseD10(classe: ClasseD10): string {
  switch (classe) {
    case "acerto_critico": return "acerto crítico";
    case "erro_critico": return "erro crítico";
    case "acerto": return "acerto";
    case "erro": return "erro";
  }
}

/** Resumo "0, 1, 4, 8" para o chat — faces exibidas, não valores internos. */
export function resumoFacesD10(valoresInternos: readonly number[]): string {
  return facesExibidasD10(valoresInternos).join(", ");
}

// ---------------------------------------------------------------------------
// TEST-1 (#411) — resolução de ações por dados: cancelamento canônico,
// quatro faixas e re-rolagem integral em empate (contrato TG `7251739053`
// + adendo `7251847754`, decisões Dono `7251697393`/`7251785047`/`7251870072`).
// ---------------------------------------------------------------------------

/** As quatro faixas canônicas — únicos outcomes válidos de testes novos. */
export const FAIXAS_RESULTADO_D10 = ["erro_critico", "erro", "acerto", "acerto_critico"] as const;
export type FaixaResultadoD10 = (typeof FAIXAS_RESULTADO_D10)[number];
/** "empate" é estado interno do resolvedor — nunca outcome persistido. */
export type OutcomeResolucaoD10 = FaixaResultadoD10 | "empate";

/** Categorias-semente de ação (contract TG); regras da campanha podem estender. */
export const CATEGORIAS_ACAO_D10 = [
  "conducao", "manipulacao", "hacking", "investigacao", "policia",
  "trabalho", "social", "exploracao", "combate", "cura", "controle",
  "suporte", "objetivo", "interacao", "outro",
] as const;
export type CategoriaAcaoD10 = (typeof CATEGORIAS_ACAO_D10)[number];

/** Contagens por classe oficial: ec=erro crítico, ac=acerto crítico,
 *  an=acerto normal, en=erro normal. */
export interface ContagensPoolD10 {
  ec: number;
  ac: number;
  an: number;
  en: number;
}

export interface DetalheCancelamentoD10 {
  /** AN removidos: 1 por EC (o EC permanece). */
  anRemovidosPorErroCritico: number;
  /** EN removidos: 1 por AC (o AC permanece). */
  enRemovidosPorAcertoCritico: number;
  /** Pares EN+AN que se anulam mutuamente (ambos morrem). */
  paresErroAnulamento: number;
}

export interface ResolucaoPoolD10 {
  iniciais: ContagensPoolD10;
  restantes: ContagensPoolD10;
  cancelamento: DetalheCancelamentoD10;
  /** Total consumido por classe (EC/AC nunca são consumidos). */
  cancelados: ContagensPoolD10;
  /** Lados após cancelamento: S = AC+AN, F = EC+EN. */
  sucesso: number;
  falha: number;
  outcome: OutcomeResolucaoD10;
}

type EntradaContagens =
  | Partial<ContagensPoolD10>
  | Partial<Record<ClasseD10, number>>
  | readonly (ClasseD10 | { classe?: ClasseD10 })[];

function inteiroNaoNegativo(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0;
}

function contagensDe(entrada: EntradaContagens): ContagensPoolD10 {
  if (Array.isArray(entrada)) {
    const c: ContagensPoolD10 = { ec: 0, ac: 0, an: 0, en: 0 };
    for (const item of entrada) {
      const classe = typeof item === "string" ? item : item?.classe;
      if (classe === "erro_critico") c.ec++;
      else if (classe === "acerto_critico") c.ac++;
      else if (classe === "acerto") c.an++;
      else if (classe === "erro") c.en++;
    }
    return c;
  }
  const o = entrada as Record<string, unknown>;
  // estilo curto {ec,ac,an,en} tem precedência; senão nomes canônicos
  if (["ec", "ac", "an", "en"].some((k) => k in o)) {
    return {
      ec: inteiroNaoNegativo(o.ec), ac: inteiroNaoNegativo(o.ac),
      an: inteiroNaoNegativo(o.an), en: inteiroNaoNegativo(o.en),
    };
  }
  return {
    ec: inteiroNaoNegativo(o.erro_critico), ac: inteiroNaoNegativo(o.acerto_critico),
    an: inteiroNaoNegativo(o.acerto), en: inteiroNaoNegativo(o.erro),
  };
}

/**
 * Cancelamento canônico 1-a-1 (ordem determinística do contrato):
 *   1) cada EC remove 1 AN — ECs permanecem;
 *   2) cada AC remove 1 EN — ACs permanecem;
 *   3) EN e AN remanescentes cancelam-se mutuamente — ambos morrem.
 * EC nunca remove AC e vice-versa. Persistentes (EC/AC) resolvem antes
 * do removedor auto-consumido (EN), eliminando a única ambiguidade do
 * enunciado sem criar precedência entre críticos.
 */
export function resolverCancelamentosD10(entrada: EntradaContagens): ResolucaoPoolD10 {
  const iniciais = contagensDe(entrada);
  let { ec, ac, an, en } = iniciais;
  const anRemovidosPorErroCritico = Math.min(ec, an);
  an -= anRemovidosPorErroCritico;
  const enRemovidosPorAcertoCritico = Math.min(ac, en);
  en -= enRemovidosPorAcertoCritico;
  const paresErroAnulamento = Math.min(en, an);
  en -= paresErroAnulamento;
  an -= paresErroAnulamento;
  const restantes: ContagensPoolD10 = { ec, ac, an, en };
  const sucesso = ac + an;
  const falha = ec + en;
  const outcome: OutcomeResolucaoD10 =
    sucesso > falha ? (ac > 0 ? "acerto_critico" : "acerto")
    : falha > sucesso ? (ec > 0 ? "erro_critico" : "erro")
    : "empate";
  return {
    iniciais, restantes,
    cancelamento: { anRemovidosPorErroCritico, enRemovidosPorAcertoCritico, paresErroAnulamento },
    cancelados: {
      ec: 0, ac: 0,
      an: iniciais.an - an, en: iniciais.en - en,
    },
    sucesso, falha, outcome,
  };
}

/** Sorteio de pool D10 injetável — produção usa CSPRNG (node:crypto). */
export type SortearPoolD10 = (count: number) => number[];

const sortearD10Padrao: SortearPoolD10 = (count) =>
  Array.from({ length: count }, () => randomInt(1, 11));

/** Bound defensivo anti-loop (proteção interna, nunca decisão de jogo). */
export const LIMITE_TENTATIVAS_D10 = 100;

export interface TentativaAcaoD10 {
  tentativa: number;
  dados: number[];
  avaliacao: AvaliacaoDadoD10[];
  contagens: ContagensPoolD10;
  cancelamento: DetalheCancelamentoD10;
  restantes: ContagensPoolD10;
  sucesso: number;
  falha: number;
  /** Margem do participante nesta tentativa: M = sucesso − falha
   *  (cada dado restante vale exatamente ±1 — decisão Dono
   *  `7251986545`/`7251999411`/`7252012057`). */
  margem: number;
  /** "empate" marca tentativa interna empatada (S = F) — re-rolada. */
  faixa: OutcomeResolucaoD10;
}

export type ResolucaoAcaoD10 =
  | { tipo: "resolvido"; faixa: FaixaResultadoD10; dados: number[]; tentativas: TentativaAcaoD10[] }
  | { tipo: "pool_vazio" }
  | { tipo: "limite" };

function avaliacaoParaContagens(avaliacao: readonly AvaliacaoDadoD10[]): ContagensPoolD10 {
  const c: ContagensPoolD10 = { ec: 0, ac: 0, an: 0, en: 0 };
  for (const a of avaliacao) {
    if (a.classe === "erro_critico") c.ec++;
    else if (a.classe === "acerto_critico") c.ac++;
    else if (a.classe === "acerto") c.an++;
    else c.en++;
  }
  return c;
}

/**
 * Resolve UM pool de dados até faixa não-empatada. Empate interno
 * (S = F após cancelamento) → re-rolagem integral do mesmo pool.
 * `limite` é proteção interna contra loop patológico: ao exceder,
 * retorna "limite" — falha técnica recuperável, NUNCA empate como
 * resultado e nunca decisão manual forçada (Dono `7251870072`).
 */
export function resolverAcaoD10(
  count: number,
  minimo: number,
  sortear: SortearPoolD10 = sortearD10Padrao,
  limite = LIMITE_TENTATIVAS_D10,
): ResolucaoAcaoD10 {
  const n = Math.max(0, Math.floor(count));
  if (n <= 0) return { tipo: "pool_vazio" };
  const tentativas: TentativaAcaoD10[] = [];
  for (let i = 1; i <= limite; i++) {
    const dados = sortear(n);
    const avaliacao = dados.map((v) => classificarD10(v, minimo));
    const contagens = avaliacaoParaContagens(avaliacao);
    const r = resolverCancelamentosD10(contagens);
    tentativas.push({
      tentativa: i, dados, avaliacao, contagens,
      cancelamento: r.cancelamento, restantes: r.restantes,
      sucesso: r.sucesso, falha: r.falha, margem: r.sucesso - r.falha, faixa: r.outcome,
    });
    if (r.outcome !== "empate") {
      return { tipo: "resolvido", faixa: r.outcome, dados, tentativas };
    }
  }
  return { tipo: "limite" };
}

export interface ParticipanteDisputaD10 {
  id: string;
  count: number;
}

export interface ResolucaoParticipanteD10 {
  id: string;
  faixa: FaixaResultadoD10;
  /** Margem vencedora do participante (sucesso − falha pós-cancelamento). */
  margem: number;
  /** Todas as tentativas deste participante (inclui as de rodadas
   *  re-roladas por empate de outro lado — auditoria integral). */
  tentativas: TentativaAcaoD10[];
}

export type ResolucaoDisputaD10 =
  | {
      tipo: "resolvido";
      vencedorId: string;
      /** Margem de cada participante na tentativa vencedora
       *  (auditoria — quem vence é a maior margem, nunca a faixa). */
      margens: Record<string, number>;
      /** Faixa individual de cada lado — outcome sugerido do teste,
       *  NÃO critério de vitória da disputa. */
      faixas: Record<string, FaixaResultadoD10>;
      participantes: ResolucaoParticipanteD10[];
      tentativas: number;
    }
  | { tipo: "pool_vazio" }
  | { tipo: "invalido" }
  | { tipo: "limite" };

/**
 * Disputa multi-participante (adendo `7251847754` + margem Dono
 * `7251986545`/`7251999411`/`7252012057` + correção `7252150880`):
 * cada participante rola seu próprio pool; qualquer empate — interno
 * (S=F) de um lado, margem zero, ou MARGENS IGUAIS entre participantes
 * — provoca re-rolagem INTEGRAL de TODOS os participantes (mesma
 * contagem de dados, pool novo completo). O vencedor é o participante
 * de MAIOR margem M = sucesso − falha (pós-cancelamento); rótulos de
 * faixa nunca decidem a disputa. Efeitos executam uma única vez com a
 * tentativa vencedora; todas as tentativas ficam auditáveis. Bound
 * defensivo → "limite" (falha técnica, sem vencedor e sem efeitos).
 */
export function resolverDisputaD10(
  participantes: readonly ParticipanteDisputaD10[],
  minimo: number,
  sortear: SortearPoolD10 = sortearD10Padrao,
  limite = LIMITE_TENTATIVAS_D10,
): ResolucaoDisputaD10 {
  if (!Array.isArray(participantes) || participantes.length === 0) return { tipo: "invalido" };
  if (participantes.some((p) => !p || typeof p.id !== "string" || !p.id)) return { tipo: "invalido" };
  if (new Set(participantes.map((p) => p.id)).size !== participantes.length) return { tipo: "invalido" };
  const counts = new Map(participantes.map((p) => [p.id, Math.max(0, Math.floor(p.count))]));
  if ([...counts.values()].some((c) => c <= 0)) return { tipo: "pool_vazio" };

  const tentativasPor = new Map<string, TentativaAcaoD10[]>(participantes.map((p) => [p.id, []]));
  for (let i = 1; i <= limite; i++) {
    const faixasAttempt = new Map<string, FaixaResultadoD10>();
    const margensAttempt = new Map<string, number>();
    let empateInterno = false;
    for (const p of participantes) {
      const dados = sortear(counts.get(p.id)!);
      const avaliacao = dados.map((v) => classificarD10(v, minimo));
      const contagens = avaliacaoParaContagens(avaliacao);
      const r = resolverCancelamentosD10(contagens);
      tentativasPor.get(p.id)!.push({
        tentativa: i, dados, avaliacao, contagens,
        cancelamento: r.cancelamento, restantes: r.restantes,
        sucesso: r.sucesso, falha: r.falha, margem: r.sucesso - r.falha, faixa: r.outcome,
      });
      if (r.outcome === "empate") empateInterno = true;
      else {
        faixasAttempt.set(p.id, r.outcome);
        margensAttempt.set(p.id, r.sucesso - r.falha);
      }
    }
    if (empateInterno) continue; // re-rolagem integral de todos
    // margens finais desta tentativa — vencedor = MAIOR margem;
    // margens iguais (mesmo com faixas distintas) → re-rola todos.
    let vencedorId: string | null = null;
    let melhor = -Infinity;
    let empatado = false;
    for (const [id, margem] of margensAttempt) {
      if (margem > melhor) { melhor = margem; vencedorId = id; empatado = false; }
      else if (margem === melhor) empatado = true;
    }
    if (empatado || vencedorId === null) continue; // empate de margem → re-rola todos
    const faixas: Record<string, FaixaResultadoD10> = {};
    const margens: Record<string, number> = {};
    const lista: ResolucaoParticipanteD10[] = [];
    for (const p of participantes) {
      const faixa = faixasAttempt.get(p.id)!;
      const margem = margensAttempt.get(p.id)!;
      faixas[p.id] = faixa;
      margens[p.id] = margem;
      lista.push({ id: p.id, faixa, margem, tentativas: tentativasPor.get(p.id)! });
    }
    return { tipo: "resolvido", vencedorId, margens, faixas, participantes: lista, tentativas: i };
  }
  return { tipo: "limite" };
}

export { classificarD10 as classificarFaceD10 };
