import { z } from "zod";
import type { EvidenciaContribuicaoMinimaXp } from "./xp-contribuicao-combate.js";

export const CRITERIOS_XP_RECOMPENSA = [
  "quantidade",
  "impactoTatico",
  "objetivos",
  "momentoCritico",
  "controle",
  "suporte",
  "resultadoColetivo",
] as const;

export type CriterioXpRecompensa = typeof CRITERIOS_XP_RECOMPENSA[number];


/**
 * Extrai apenas indicadores cuja ocorrência já está comprovada no encontro.
 * Quantidade conta ataques, defesas, testes D10, movimentos efetivados e ações livres
 * que o Mestre confirmou como legítimas;
 * esquiva bem-sucedida é parte da defesa e não pode ser contada duas vezes.
 * Impacto tático observável soma HP realmente removido, dano absorvido e
 * HP efetivamente recuperado por uma ação de cura validada pelo Mestre.
 * Objetivos conta avanços/conclusões registrados pelo Mestre após sucesso D10.
 * Momento crítico conta marcações explícitas e justificadas do Mestre em ações
 * D10/ações livres válidas; não presume gravidade além da marcação.
 * Não atribui bônus por último golpe nem escala arbitrária.
 */
export interface IndicadoresAutomaticosXp {
  quantidade: number;
  impactoTatico: number;
  /** Avanços e conclusões de objetivo confirmados pelo Mestre em D10 válidos. */
  objetivos: number;
  /** Ações marcadas explicitamente como momento crítico pelo Mestre. */
  momentoCritico: number;
  /** Alvos de controle/debuff confirmados pelo Mestre em ações bem-sucedidas. */
  controle: number;
  /** Alvos beneficiados por suporte confirmados pelo Mestre em ações bem-sucedidas. */
  suporte: number;
  /** Vitória coletiva confirmada pela derrota definitiva do desafio do encontro. */
  resultadoColetivo: number;
}

export function calcularIndicadoresAutomaticosXp(metrica: {
  ataquesRegistrados: number;
  defesasTentadas: number;
  testesAcao: number;
  acoesLivres?: number;
  /** Ações principais legítimas registradas sem impacto tático (falha/sem efeito). */
  acoesLegitimas?: number;
  movimentos: number;
  danoAplicado: number;
  danoAbsorvido: number;
  curaAplicada: number;
  sangueGasto?: number;
  municaoConsumida?: number;
  poderesUsados?: number;
  /** Eventos de avanço de objetivo confirmados pelo Mestre. */
  objetivosAvancados?: number;
  /** Eventos de conclusão de objetivo confirmados pelo Mestre. */
  objetivosConcluidos?: number;
  /** Ações com marcação explícita de momento crítico e justificativa do Mestre. */
  momentosCriticosConfirmados?: number;
  /** Alvos de Controle confirmados após sucesso D10. */
  alvosControleConfirmados?: number;
  /** Alvos de Suporte confirmados após sucesso D10. */
  alvosSuporteConfirmados?: number;
  /** Só verdadeiro depois de o servidor validar a derrota definitiva do desafio no encontro. */
  resultadoColetivoConfirmado?: boolean;
  /** Evidência derivada das oportunidades realmente consumidas e dos custos debitados. */
  contribuicaoMinima?: EvidenciaContribuicaoMinimaXp;
}): IndicadoresAutomaticosXp {
  const contagens = [
    metrica.ataquesRegistrados, metrica.defesasTentadas, metrica.testesAcao,
    metrica.acoesLivres ?? 0, metrica.acoesLegitimas ?? 0, metrica.movimentos,
  ];
  const impactos = [metrica.danoAplicado, metrica.danoAbsorvido, metrica.curaAplicada];
  const objetivos = [metrica.objetivosAvancados ?? 0, metrica.objetivosConcluidos ?? 0];
  const momentosCriticos = [metrica.momentosCriticosConfirmados ?? 0];
  const controles = [metrica.alvosControleConfirmados ?? 0];
  const suportes = [metrica.alvosSuporteConfirmados ?? 0];
  if (metrica.resultadoColetivoConfirmado !== undefined
    && typeof metrica.resultadoColetivoConfirmado !== "boolean") {
    throw new ErroCalculoXpRecompensa("evidencia_automatica_invalida", "A confirmação de resultado coletivo precisa ser booleana e derivada pelo servidor");
  }
  if ([...contagens, ...impactos, ...objetivos, ...momentosCriticos, ...controles, ...suportes].some((valor) =>
    !Number.isSafeInteger(valor) || valor < 0
  )) {
    throw new ErroCalculoXpRecompensa("evidencia_automatica_invalida", "A evidência automática precisa conter contagens e deltas inteiros não negativos");
  }
  const evidenciasMinimas = metrica.contribuicaoMinima;
  let quantidade = contagens.reduce((soma, valor) => soma + valor, 0);
  if (evidenciasMinimas) {
    const grupos = [
      evidenciasMinimas.tiposAcoes,
      evidenciasMinimas.oportunidadesConsumidas,
      evidenciasMinimas.recursosGastos,
    ];
    const numeros = grupos.flatMap((grupo) => Object.values(grupo));
    if (numeros.some((valor) => !Number.isSafeInteger(valor) || valor < 0)) {
      throw new ErroCalculoXpRecompensa("contribuicao_minima_invalida", "A evidência mínima deve usar contagens inteiras não negativas");
    }
    const oportunidadesEsperadas = {
      acaoPrincipal: evidenciasMinimas.tiposAcoes.ataques
        + evidenciasMinimas.tiposAcoes.testesD10
        + evidenciasMinimas.tiposAcoes.acoesLegitimas,
      reacao: evidenciasMinimas.tiposAcoes.defesas,
      movimento: evidenciasMinimas.tiposAcoes.movimentos,
    };
    const unidadesEsperadas = oportunidadesEsperadas.acaoPrincipal
      + oportunidadesEsperadas.reacao
      + oportunidadesEsperadas.movimento
      + evidenciasMinimas.tiposAcoes.acoesGratuitasComImpacto;
    if (!Number.isSafeInteger(unidadesEsperadas)
      || evidenciasMinimas.oportunidadesConsumidas.acaoPrincipal !== oportunidadesEsperadas.acaoPrincipal
      || evidenciasMinimas.oportunidadesConsumidas.reacao !== oportunidadesEsperadas.reacao
      || evidenciasMinimas.oportunidadesConsumidas.movimento !== oportunidadesEsperadas.movimento
      || evidenciasMinimas.recursosGastos.sangue !== (metrica.sangueGasto ?? 0)
      || evidenciasMinimas.recursosGastos.municao !== (metrica.municaoConsumida ?? 0)
      || evidenciasMinimas.recursosGastos.poderes !== (metrica.poderesUsados ?? 0)
      || evidenciasMinimas.unidades !== unidadesEsperadas
      || unidadesEsperadas !== contagens.reduce((soma, valor) => soma + valor, 0)) {
      throw new ErroCalculoXpRecompensa("contribuicao_minima_inconsistente", "A contribuição mínima diverge das ações, oportunidades ou recursos observados");
    }
    // Cada oportunidade comprovadamente consumida gera uma unidade mínima;
    // ação gratuita só gera unidade quando foi confirmada com impacto real.
    // Custos são auditados, mas não multiplicam XP sem coeficiente adjudicado.
    quantidade = evidenciasMinimas.unidades;
  }
  const impactoTatico = impactos.reduce((soma, valor) => soma + valor, 0);
  const objetivosConfirmados = objetivos.reduce((soma, valor) => soma + valor, 0);
  const momentosCriticosConfirmados = momentosCriticos.reduce((soma, valor) => soma + valor, 0);
  const alvosControle = controles.reduce((soma, valor) => soma + valor, 0);
  const alvosSuporte = suportes.reduce((soma, valor) => soma + valor, 0);
  if (![quantidade, impactoTatico, objetivosConfirmados, momentosCriticosConfirmados, alvosControle, alvosSuporte].every(Number.isSafeInteger)) {
    throw new ErroCalculoXpRecompensa("evidencia_automatica_fora_intervalo", "A soma dos indicadores automáticos excede o intervalo inteiro seguro");
  }
  return {
    quantidade, impactoTatico, objetivos: objetivosConfirmados,
    momentoCritico: momentosCriticosConfirmados, controle: alvosControle, suporte: alvosSuporte,
    resultadoColetivo: metrica.resultadoColetivoConfirmado === true ? 10 : 0,
  };
}

const numeroNaoNegativo = z.number().finite().min(0);
const multiplicadorPositivo = z.number().finite().gt(0).max(1000);

const pesosSchema = z.object({
  quantidade: numeroNaoNegativo,
  impactoTatico: numeroNaoNegativo,
  objetivos: numeroNaoNegativo,
  momentoCritico: numeroNaoNegativo,
  // Configurações legadas recebem peso zero; o Mestre pode ativar as dimensões por campanha.
  controle: numeroNaoNegativo.default(0),
  suporte: numeroNaoNegativo.default(0),
  resultadoColetivo: numeroNaoNegativo,
}).strict().refine(
  (p) => CRITERIOS_XP_RECOMPENSA.some((criterio) => p[criterio] > 0),
  { message: "Ao menos um peso precisa ser maior que zero" },
).refine(
  (p) => {
    const soma = CRITERIOS_XP_RECOMPENSA.reduce((total, criterio) => total + p[criterio], 0);
    return Number.isFinite(soma) && soma > 0;
  },
  { message: "A soma dos pesos precisa ser finita e positiva" },
);

export const configuracaoXpRecompensaSchema = z.object({
  versao: z.literal(1),
  pesos: pesosSchema,
  bases: z.object({
    boss: z.number().int().min(1).max(1_000_000),
    mvp: z.number().int().min(1).max(1_000_000),
    deus: z.number().int().min(1).max(1_000_000),
  }).strict().refine(
    (b) => b.boss < b.mvp && b.mvp < b.deus,
    { message: "As bases precisam respeitar Boss < MVP < DEUS" },
  ),
  multiplicadores: z.object({
    dificuldade: multiplicadorPositivo,
    risco: multiplicadorPositivo,
  }).strict(),
  arredondamentoTotal: z.enum(["floor", "ceil", "round"]),
}).strict();


export type ConfiguracaoXpRecompensa = z.infer<typeof configuracaoXpRecompensaSchema>;

/** Calibração inicial sugerida; só é aplicada quando o Mestre salva a campanha. */
export const CALIBRACAO_INICIAL_XP_RECOMPENSA: ConfiguracaoXpRecompensa = {
  versao: 1,
  pesos: {
    quantidade: 0.16,
    impactoTatico: 0.28,
    objetivos: 0.16,
    momentoCritico: 0.08,
    controle: 0.10,
    suporte: 0.10,
    resultadoColetivo: 0.12,
  },
  bases: { boss: 100, mvp: 150, deus: 250 },
  multiplicadores: { dificuldade: 1, risco: 1 },
  arredondamentoTotal: "round",
};

/** Escala explícita por rodada; 1 é a referência neutra. */
export const FATORES_RODADA_XP_PERMITIDOS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;

export interface FatorRodadaXp {
  rodada: number;
  dificuldade: number;
  risco: number;
}

export interface ContribuicaoXpPersonagem {
  membershipId: string;
  characterId: string;
  /** Identidade cross-account derivada de vínculos ativos e consentidos; ausente em dados legados. */
  grupoAntiFarmId?: string;
  primeiraParticipacaoEm: string;
  valores: Record<CriterioXpRecompensa, number>;
}

export interface ParcelaXpPersonagem {
  membershipId: string;
  characterId: string;
  primeiraParticipacaoEm: string;
  pontuacao: number;
  quantidade: number;
  /** Verdadeiro quando a unidade mínima de XP protegeu uma contribuição legítima. */
  contribuicaoMinimaGarantida: boolean;
  valores: Record<CriterioXpRecompensa, number>;
}

export interface ResultadoCalculoXpRecompensa {
  tier: "boss" | "mvp" | "deus";
  base: number;
  mediaDificuldade: number;
  mediaRisco: number;
  multiplicadorDificuldadeConfigurado: number;
  multiplicadorRiscoConfigurado: number;
  totalAntesArredondamento: number;
  totalXp: number;
  pesosNormalizados: Record<CriterioXpRecompensa, number>;
  personagensDescartadosPorMembership: Array<{
    membershipId: string;
    characterId: string;
    selecionadoCharacterId: string;
    motivo: "menor_contribuicao" | "desempate_primeira_participacao";
  }>;
  parcelas: ParcelaXpPersonagem[];
}

export class ErroCalculoXpRecompensa extends Error {
  constructor(readonly codigo: string, message: string) {
    super(message);
    this.name = "ErroCalculoXpRecompensa";
  }
}

function exigirDataCanonica(value: string): number {
  const data = new Date(value);
  if (!Number.isFinite(data.getTime()) || data.toISOString() !== value) {
    throw new ErroCalculoXpRecompensa("participacao_data_invalida", "Primeira participação precisa ser ISO-8601 canônico");
  }
  return data.getTime();
}

function arredondarTotal(valor: number, regra: ConfiguracaoXpRecompensa["arredondamentoTotal"]): number {
  if (regra === "floor") return Math.floor(valor);
  if (regra === "ceil") return Math.ceil(valor);
  return Math.round(valor);
}

function pontuar(
  valores: Record<CriterioXpRecompensa, number>,
  pesos: ConfiguracaoXpRecompensa["pesos"],
): number {
  return CRITERIOS_XP_RECOMPENSA.reduce((total, criterio) => {
    const valor = valores[criterio];
    if (!Number.isFinite(valor) || valor < 0 || valor > 10) {
      throw new ErroCalculoXpRecompensa("contribuicao_invalida", "Cada critério normalizado deve ser uma nota finita entre 0 e 10");
    }
    return total + valor * pesos[criterio];
  }, 0);
}

function selecionarUmPorMembership(
  entradas: ContribuicaoXpPersonagem[],
  pesos: ConfiguracaoXpRecompensa["pesos"],
) {
  for (const entrada of entradas) {
    for (const criterio of CRITERIOS_XP_RECOMPENSA) {
      const valor = entrada.valores[criterio];
      if (!Number.isFinite(valor) || valor < 0) {
        throw new ErroCalculoXpRecompensa("contribuicao_invalida", "Contribuição bruta deve ser finita e não negativa");
      }
    }
  }
  const maximosAutomaticos = {
    quantidade: Math.max(0, ...entradas.map((entrada) => entrada.valores.quantidade)),
    impactoTatico: Math.max(0, ...entradas.map((entrada) => entrada.valores.impactoTatico)),
    objetivos: Math.max(0, ...entradas.map((entrada) => entrada.valores.objetivos)),
    momentoCritico: Math.max(0, ...entradas.map((entrada) => entrada.valores.momentoCritico)),
    controle: Math.max(0, ...entradas.map((entrada) => entrada.valores.controle)),
    suporte: Math.max(0, ...entradas.map((entrada) => entrada.valores.suporte)),
  };
  // Indicadores automáticos são contagens/deltas brutos. Normalizamos cada
  // dimensão para 0–10 em relação ao maior valor do encontro; resultado
  // coletivo permanece como nota contextual justificada pelo Mestre.
  const entradasNormalizadas = entradas.map((entrada) => ({
    ...entrada,
    valores: {
      ...entrada.valores,
      quantidade: maximosAutomaticos.quantidade > 0
        ? entrada.valores.quantidade / maximosAutomaticos.quantidade * 10 : 0,
      impactoTatico: maximosAutomaticos.impactoTatico > 0
        ? entrada.valores.impactoTatico / maximosAutomaticos.impactoTatico * 10 : 0,
      objetivos: maximosAutomaticos.objetivos > 0
        ? entrada.valores.objetivos / maximosAutomaticos.objetivos * 10 : 0,
      momentoCritico: maximosAutomaticos.momentoCritico > 0
        ? entrada.valores.momentoCritico / maximosAutomaticos.momentoCritico * 10 : 0,
      controle: maximosAutomaticos.controle > 0
        ? entrada.valores.controle / maximosAutomaticos.controle * 10 : 0,
      suporte: maximosAutomaticos.suporte > 0
        ? entrada.valores.suporte / maximosAutomaticos.suporte * 10 : 0,
    },
  }));
  const porGrupoIdentidade = new Map<string, Array<{
    entrada: ContribuicaoXpPersonagem;
    pontuacao: number;
    primeiraParticipacaoMs: number;
  }>>();

  for (const entrada of entradasNormalizadas) {
    if (!entrada.membershipId.trim() || !entrada.characterId.trim()) {
      throw new ErroCalculoXpRecompensa("identidade_ausente", "Membership e personagem são obrigatórios");
    }
    const primeiraParticipacaoMs = exigirDataCanonica(entrada.primeiraParticipacaoEm);
    const pontuacao = pontuar(entrada.valores, pesos);
    const chaveGrupo = entrada.grupoAntiFarmId?.trim()
      ? "identidade:" + entrada.grupoAntiFarmId.trim()
      : "membership:" + entrada.membershipId;
    const lista = porGrupoIdentidade.get(chaveGrupo) ?? [];
    if (lista.some((item) => item.entrada.characterId === entrada.characterId)) {
      throw new ErroCalculoXpRecompensa("personagem_duplicado", "A mesma ficha foi informada mais de uma vez");
    }
    lista.push({ entrada, pontuacao, primeiraParticipacaoMs });
    porGrupoIdentidade.set(chaveGrupo, lista);
  }

  const selecionados: Array<{
    entrada: ContribuicaoXpPersonagem;
    pontuacao: number;
    primeiraParticipacaoMs: number;
  }> = [];
  const descartados: ResultadoCalculoXpRecompensa["personagensDescartadosPorMembership"] = [];

  for (const [_grupoIdentidadeId, lista] of porGrupoIdentidade) {
    lista.sort((a, b) =>
      b.pontuacao - a.pontuacao
      || a.primeiraParticipacaoMs - b.primeiraParticipacaoMs
      || a.entrada.characterId.localeCompare(b.entrada.characterId),
    );
    const vencedor = lista[0];
    selecionados.push(vencedor);
    for (const perdedor of lista.slice(1)) {
      descartados.push({
        membershipId: perdedor.entrada.membershipId,
        characterId: perdedor.entrada.characterId,
        selecionadoCharacterId: vencedor.entrada.characterId,
        motivo: perdedor.pontuacao < vencedor.pontuacao
          ? "menor_contribuicao"
          : "desempate_primeira_participacao",
      });
    }
  }
  return { selecionados, descartados };
}

/** Distribui exatamente o total inteiro usando os maiores restos. */
function distribuirMaioresRestos(
  totalXp: number,
  selecionados: Array<{
    entrada: ContribuicaoXpPersonagem;
    pontuacao: number;
    primeiraParticipacaoMs: number;
  }>,
): ParcelaXpPersonagem[] {
  if (selecionados.length === 0) {
    throw new ErroCalculoXpRecompensa("sem_contribuicao_positiva", "Não há participantes com ação legítima para distribuir XP");
  }
  if (totalXp < selecionados.length) {
    throw new ErroCalculoXpRecompensa(
      "total_insuficiente_contribuicao_minima",
      "O total de XP é menor que a quantidade de participantes elegíveis. Cada participante com ação legítima precisa receber ao menos 1 XP; aumente a base/fatores da campanha ou reduza o número de participantes antes de propor.",
    );
  }

  // A menor unidade indivisível do ledger é 1 XP. Primeiro garantimos essa
  // unidade a cada participante com ação legítima; o restante continua sendo
  // distribuído pelos pesos calculados. Nenhum XP é criado e todos os pontos
  // são fechados exatamente pelo método dos maiores restos.
  const saldoDistribuivel = totalXp - selecionados.length;
  const totalPontuacao = selecionados.reduce((soma, item) => soma + Math.max(0, item.pontuacao), 0);
  const pesoUniforme = totalPontuacao <= 0;
  const pesos = selecionados.map((item) => pesoUniforme ? 1 : Math.max(0, item.pontuacao));
  const somaPesos = pesos.reduce((soma, peso) => soma + peso, 0);
  if (!Number.isFinite(somaPesos) || somaPesos <= 0) {
    throw new ErroCalculoXpRecompensa("rateio_invalido", "Não foi possível calcular os pesos restantes");
  }

  const quotas = selecionados.map((item, indice) => {
    const exata = saldoDistribuivel * pesos[indice] / somaPesos;
    const inteiraExtra = Math.floor(exata);
    return {
      item,
      inteira: 1 + inteiraExtra,
      resto: exata - inteiraExtra,
      contribuicaoMinimaGarantida: item.pontuacao <= 0 || inteiraExtra === 0,
    };
  });
  let restantes = totalXp - quotas.reduce((soma, item) => soma + item.inteira, 0);
  const ordemRestos = [...quotas].sort((a, b) =>
    b.resto - a.resto
    || a.item.primeiraParticipacaoMs - b.item.primeiraParticipacaoMs
    || a.item.entrada.characterId.localeCompare(b.item.entrada.characterId),
  );
  const minimoProtegido = new Set<string>();
  for (const quota of quotas) if (quota.contribuicaoMinimaGarantida) minimoProtegido.add(quota.item.entrada.characterId);
  for (let i = 0; i < ordemRestos.length && restantes > 0; i++, restantes--) {
    ordemRestos[i].inteira++;
  }
  if (restantes !== 0) throw new ErroCalculoXpRecompensa("rateio_invalido", "Não foi possível fechar o rateio inteiro");

  return quotas
    .map(({ item, inteira }) => ({
      membershipId: item.entrada.membershipId,
      characterId: item.entrada.characterId,
      primeiraParticipacaoEm: item.entrada.primeiraParticipacaoEm,
      pontuacao: item.pontuacao,
      quantidade: inteira,
      contribuicaoMinimaGarantida: minimoProtegido.has(item.entrada.characterId),
      valores: item.entrada.valores,
    }))
    .sort((a, b) =>
      a.primeiraParticipacaoEm.localeCompare(b.primeiraParticipacaoEm)
      || a.characterId.localeCompare(b.characterId),
    );
}

/**
 * Calcula a proposta usando fatores registrados em CADA rodada.
 * Os fatores de dificuldade/risco são entradas explícitas do motor de
 * avaliação por rodada; a função nunca inventa escala, valor ou fallback.
 */
export function calcularRecompensaXp(input: {
  tier: "boss" | "mvp" | "deus";
  configuracao: unknown;
  fatoresRodada: FatorRodadaXp[];
  contribuicoes: ContribuicaoXpPersonagem[];
}): ResultadoCalculoXpRecompensa {
  const configParsed = configuracaoXpRecompensaSchema.safeParse(input.configuracao);
  if (!configParsed.success) {
    throw new ErroCalculoXpRecompensa("configuracao_ausente_ou_invalida", "Configure pesos, bases, multiplicadores e arredondamento da campanha antes de calcular XP");
  }
  const config = configParsed.data;
  if (!Array.isArray(input.fatoresRodada) || input.fatoresRodada.length === 0) {
    throw new ErroCalculoXpRecompensa("fatores_rodada_ausentes", "Cada rodada precisa fornecer dificuldade e risco calculados");
  }
  const fatores = [...input.fatoresRodada].sort((a, b) => a.rodada - b.rodada);
  for (let i = 0; i < fatores.length; i++) {
    const fator = fatores[i];
    if (!Number.isSafeInteger(fator.rodada) || fator.rodada !== i + 1
      || !FATORES_RODADA_XP_PERMITIDOS.includes(fator.dificuldade as typeof FATORES_RODADA_XP_PERMITIDOS[number])
      || !FATORES_RODADA_XP_PERMITIDOS.includes(fator.risco as typeof FATORES_RODADA_XP_PERMITIDOS[number])) {
      throw new ErroCalculoXpRecompensa("fator_rodada_invalido", "Dificuldade e risco devem usar a escala calibrada de 0,5 a 2, em passos de 0,25, e cobrir todas as rodadas em sequência");
    }
  }

  const somaPesos = CRITERIOS_XP_RECOMPENSA.reduce((soma, criterio) => soma + config.pesos[criterio], 0);
  if (!Number.isFinite(somaPesos) || somaPesos <= 0) {
    throw new ErroCalculoXpRecompensa("pesos_invalidos", "A soma dos pesos precisa ser finita e positiva");
  }
  const pesosNormalizados = Object.fromEntries(
    CRITERIOS_XP_RECOMPENSA.map((criterio) => [criterio, config.pesos[criterio] / somaPesos]),
  ) as Record<CriterioXpRecompensa, number>;

  const base = config.bases[input.tier];
  const mediaDificuldade = fatores.reduce((s, fator) => s + fator.dificuldade, 0) / fatores.length;
  const mediaRisco = fatores.reduce((s, fator) => s + fator.risco, 0) / fatores.length;
  const totalAntesArredondamento = base
    * mediaDificuldade
    * mediaRisco
    * config.multiplicadores.dificuldade
    * config.multiplicadores.risco;

  if (!Number.isFinite(totalAntesArredondamento) || totalAntesArredondamento <= 0
    || totalAntesArredondamento > Number.MAX_SAFE_INTEGER) {
    throw new ErroCalculoXpRecompensa("total_fora_intervalo", "O total calculado está fora do intervalo seguro");
  }
  const totalXp = arredondarTotal(totalAntesArredondamento, config.arredondamentoTotal);
  if (!Number.isSafeInteger(totalXp) || totalXp <= 0) {
    throw new ErroCalculoXpRecompensa("total_arredondado_invalido", "O total precisa resultar em ao menos um XP inteiro");
  }

  const { selecionados, descartados } = selecionarUmPorMembership(input.contribuicoes, pesosNormalizados);
  const semAcaoLegitima = selecionados.filter((item) => item.entrada.valores.quantidade <= 0);
  if (semAcaoLegitima.length > 0) {
    throw new ErroCalculoXpRecompensa(
      "participante_sem_acao_legitima",
      "Toda parcela precisa ter ao menos uma ação/oportunidade legítima registrada no encontro.",
    );
  }
  const parcelas = distribuirMaioresRestos(totalXp, selecionados);
  if (parcelas.reduce((soma, item) => soma + item.quantidade, 0) !== totalXp) {
    throw new ErroCalculoXpRecompensa("rateio_inconsistente", "A soma das parcelas não corresponde ao total do encontro");
  }

  return {
    tier: input.tier,
    base,
    mediaDificuldade,
    mediaRisco,
    multiplicadorDificuldadeConfigurado: config.multiplicadores.dificuldade,
    multiplicadorRiscoConfigurado: config.multiplicadores.risco,
    totalAntesArredondamento,
    totalXp,
    pesosNormalizados,
    personagensDescartadosPorMembership: descartados,
    parcelas,
  };
}
