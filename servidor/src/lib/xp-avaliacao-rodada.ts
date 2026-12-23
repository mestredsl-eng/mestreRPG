import { createHash } from "node:crypto";

/**
 * Snapshot factual da avaliação XP de um encontro.
 *
 * Registra, no início de cada rodada, os seis grupos de dados aprovados
 * pelo Dono. A função calcularFatoresAutomaticosXpRodada aplica a fórmula
 * determinística versionada abaixo aos retratos íntegros; não recebe números
 * do cliente. A captura é imutável e falha fechada quando faltam fatos essenciais.
 */

export const GRUPOS_AVALIACAO_XP = [
  "progressao",
  "quantidade",
  "sobrevivencia",
  "ofensiva",
  "recursos",
  "capacidadesEspeciais",
] as const;

export type GrupoAvaliacaoXp = typeof GRUPOS_AVALIACAO_XP[number];

export interface EstatisticaFichaXp {
  campoId: string;
  rotulo: string;
  semantico: string;
  categoria: string | null;
  regraKind: string | null;
  regraKey: string | null;
  elementoKey: string | null;
  valor: number;
}

export interface DadoProtecaoXp {
  quantidade: number;
  lados: number;
}

export interface ArmaXp {
  id: string;
  nome: string;
  origem: "equipamento" | "inventario";
  tipo: "arma_fogo" | "arma_branca" | "desconhecida";
  danoMaximo: number | null;
  lados: number | null;
  quantidade: number;
  equipada: boolean;
}

export interface EstoqueMunicaoXp {
  itemId: string;
  nome: string;
  tipo: string;
  quantidade: number;
}

export interface AcaoRodadaXp {
  ataques: number;
  defesas: number;
  movimentos: number;
  testesD10: number;
  testesD10Sucesso: number;
  poderesUsados: number;
  sangueGasto: number;
  curaAplicada: number;
  acoesPorCategoria: Record<string, number>;
  sucessosPorCategoria: Record<string, number>;
}

export interface PerfilPersonagemXpRodada {
  atorId: string;
  characterId: string;
  nome: string;
  tipo: "jogador" | "npc";
  tier: "comum" | "boss" | "mvp" | "deus";
  geracao: number | null;
  especie: "H" | "MH" | "V" | "L" | null;
  progressao: {
    estatisticas: EstatisticaFichaXp[];
    geracao: number | null;
    tier: "comum" | "boss" | "mvp" | "deus";
  };
  sobrevivencia: {
    hpMaximo: number | null;
    hpAtual: number | null;
    vitalidadeNivel: number;
    vitalidadeNome: string | null;
    penalidadeVitalidade: number | null;
    bloqueiaAcoes: boolean | null;
    poolEsquiva: number;
    defesaGenerica: boolean;
    protecaoArmadura: DadoProtecaoXp[];
    protecaoNatural: DadoProtecaoXp[];
  };
  ofensiva: {
    pools: Record<string, number>;
    armas: ArmaXp[];
    poderes: EstatisticaFichaXp[];
  };
  recursos: {
    sangueSaldo: number | null;
    sangueCapacidade: number | null;
    sangueValido: boolean;
    municoes: EstoqueMunicaoXp[];
    acoes: AcaoRodadaXp;
  };
  capacidadesEspeciais: {
    imunidadesConhecidas: string[];
    fraquezasConhecidas: string[];
    naturezaOculta: boolean | null;
    emTorpor: boolean;
    caixaoDestruido: boolean;
    poderesAtivos: EstatisticaFichaXp[];
    defeitos: EstatisticaFichaXp[];
  };
}

export interface SnapshotAvaliacaoXpRodada {
  versao: 1;
  rodada: number;
  capturadaEm: string;
  origem: "inicio_encontro" | "inicio_rodada";
  completa: boolean;
  motivosIncompletude: string[];
  quantidadeJogadores: number;
  quantidadeNpcs: number;
  participantes: PerfilPersonagemXpRodada[];
  hash: string;
}

const objeto = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === "object" && !Array.isArray(v)
    ? v as Record<string, unknown> : null;

const inteiroNaoNegativo = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

export function validarAcaoRodadaXp(v: unknown): v is AcaoRodadaXp {
  const a = objeto(v);
  if (!a || ![
    a.ataques, a.defesas, a.movimentos, a.testesD10, a.testesD10Sucesso,
    a.poderesUsados, a.sangueGasto, a.curaAplicada,
  ].every(inteiroNaoNegativo)) return false;
  if ((a.testesD10Sucesso as number) > (a.testesD10 as number)) return false;
  const categorias = objeto(a.acoesPorCategoria);
  const sucessos = objeto(a.sucessosPorCategoria);
  if (!categorias || !sucessos) return false;
  const contagensValidas = (mapa: Record<string, unknown>) =>
    Object.entries(mapa).every(([k, n]) =>
      k.length > 0 && k.length <= 40 && inteiroNaoNegativo(n),
    );
  return contagensValidas(categorias) && contagensValidas(sucessos)
    && Object.entries(sucessos).every(([k, n]) =>
      typeof categorias[k] === "number" && (n as number) <= (categorias[k] as number),
    );
}

/**
 * Normaliza e valida a captura factual. Perfil incompleto nunca é
 * descartado silenciosamente: motivos explícitos impedem uso em proposta.
 */
export function criarSnapshotAvaliacaoXpRodada(input: {
  rodada: number;
  capturadaEm: string;
  origem: "inicio_encontro" | "inicio_rodada";
  participantes: PerfilPersonagemXpRodada[];
  motivosIncompletude?: string[];
}): SnapshotAvaliacaoXpRodada {
  const instante = new Date(input.capturadaEm);
  if (!Number.isSafeInteger(input.rodada) || input.rodada < 1
    || !Number.isFinite(instante.getTime()) || instante.toISOString() !== input.capturadaEm) {
    throw new Error("snapshot_xp_cabecalho_invalido");
  }
  const atores = new Set<string>();
  const personagens = new Set<string>();
  for (const p of input.participantes) {
    if (!p.atorId.trim() || !p.characterId.trim()
      || !p.nome.trim() || atores.has(p.atorId) || personagens.has(p.characterId)) {
      throw new Error("snapshot_xp_identidade_duplicada_ou_ausente");
    }
    atores.add(p.atorId);
    personagens.add(p.characterId);
    if (p.tipo !== "jogador" && p.tipo !== "npc") throw new Error("snapshot_xp_tipo_participante_invalido");
    if (!["comum", "boss", "mvp", "deus"].includes(p.tier)
      || !["comum", "boss", "mvp", "deus"].includes(p.progressao.tier)
      || p.progressao.tier !== p.tier) {
      throw new Error("snapshot_xp_tier_invalido");
    }
    if (p.especie !== null && !["H", "MH", "V", "L"].includes(p.especie)) {
      throw new Error("snapshot_xp_especie_invalida");
    }
    if (p.geracao !== null && (!Number.isSafeInteger(p.geracao) || p.geracao < 1)) {
      throw new Error("snapshot_xp_geracao_invalida");
    }
    if (!validarAcaoRodadaXp(p.recursos.acoes)) throw new Error("snapshot_xp_acoes_invalidas");
    for (const valor of [p.recursos.sangueSaldo, p.recursos.sangueCapacidade]) {
      if (valor !== null && (!Number.isFinite(valor) || valor < 0)) {
        throw new Error("snapshot_xp_sangue_invalido");
      }
    }
    if (typeof p.recursos.sangueValido !== "boolean") throw new Error("snapshot_xp_sangue_status_invalido");
    for (const municao of p.recursos.municoes) {
      if (!municao.itemId.trim() || !municao.nome.trim() || !municao.tipo.trim()
        || !Number.isFinite(municao.quantidade) || municao.quantidade < 0) {
        throw new Error("snapshot_xp_municao_invalida");
      }
    }
    if (Object.values(p.ofensiva.pools).some((valor) =>
      !Number.isSafeInteger(valor) || valor < 0,
    )) throw new Error("snapshot_xp_pool_ofensivo_invalido");
    for (const arma of p.ofensiva.armas) {
      if (!arma.id.trim() || !arma.nome.trim()
        || !Number.isFinite(arma.quantidade) || arma.quantidade < 0
        || (arma.danoMaximo !== null && (!Number.isFinite(arma.danoMaximo) || arma.danoMaximo < 0))
        || (arma.lados !== null && (!Number.isSafeInteger(arma.lados) || arma.lados < 2))) {
        throw new Error("snapshot_xp_arma_invalida");
      }
    }
    if ([...p.capacidadesEspeciais.imunidadesConhecidas, ...p.capacidadesEspeciais.fraquezasConhecidas]
      .some((item) => typeof item !== "string" || item.length === 0 || item.length > 120)) {
      throw new Error("snapshot_xp_capacidade_especial_invalida");
    }
    if (p.sobrevivencia.hpMaximo !== null
      && (!Number.isFinite(p.sobrevivencia.hpMaximo) || p.sobrevivencia.hpMaximo < 0)) {
      throw new Error("snapshot_xp_hp_maximo_invalido");
    }
    if (p.sobrevivencia.hpAtual !== null
      && (!Number.isFinite(p.sobrevivencia.hpAtual) || p.sobrevivencia.hpAtual < 0)) {
      throw new Error("snapshot_xp_hp_atual_invalido");
    }
    if (!Number.isSafeInteger(p.sobrevivencia.vitalidadeNivel) || p.sobrevivencia.vitalidadeNivel < 0
      || !Number.isSafeInteger(p.sobrevivencia.poolEsquiva) || p.sobrevivencia.poolEsquiva < 0) {
      throw new Error("snapshot_xp_defesa_ou_vitalidade_invalida");
    }
    for (const dado of [...p.sobrevivencia.protecaoArmadura, ...p.sobrevivencia.protecaoNatural]) {
      if (!Number.isSafeInteger(dado.quantidade) || dado.quantidade <= 0
        || ![4, 6, 8, 10, 12, 20].includes(dado.lados)) {
        throw new Error("snapshot_xp_protecao_invalida");
      }
    }
    for (const stat of p.progressao.estatisticas) {
      if (!stat.campoId.trim() || !Number.isFinite(stat.valor) || stat.valor < 0) {
        throw new Error("snapshot_xp_estatistica_invalida");
      }
    }
  }
  const motivos = [...new Set((input.motivosIncompletude ?? []).filter((m) => !!m.trim()))].sort();
  const participantes = [...input.participantes].sort((a, b) =>
    a.tipo.localeCompare(b.tipo) || a.nome.localeCompare(b.nome) || a.characterId.localeCompare(b.characterId),
  );
  const motivosFinais = motivos.length
    ? motivos
    : input.participantes.length > 0 ? [] : ["nenhum_participante_com_ficha"];
  const payload = {
    versao: 1 as const,
    rodada: input.rodada,
    capturadaEm: input.capturadaEm,
    origem: input.origem,
    participantes,
    motivosIncompletude: motivosFinais,
  };
  const hash = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  return {
    ...payload,
    completa: motivosFinais.length === 0 && participantes.length > 0,
    quantidadeJogadores: participantes.filter((p) => p.tipo === "jogador").length,
    quantidadeNpcs: participantes.filter((p) => p.tipo === "npc").length,
    hash,
  };
}

/**
 * Une as ações legadas do JSON com as decisões finais da tabela append-only.
 * Qualquer hash/requestId inválido permanece como item inválido e marca a
 * captura incompleta; não é descartado silenciosamente antes da avaliação.
 */
export function combinarAcoesXpNormalizadas(
  legadas: unknown,
  linhas: readonly { requestId: string | null; payloadHash: string | null; payload: unknown; sequence?: number }[],
): { acoes: unknown; invalidas: boolean } {
  const legadoInvalido = legadas !== undefined && legadas !== null && !Array.isArray(legadas);
  let invalidas = legadoInvalido;
  const normalizadas = linhas.map((linha) => {
    const payload = objeto(linha.payload);
    const ehEventoEfeito = typeof payload?.tipo === "string" && payload.tipo.startsWith("efeito_");
    let integridadeEfeito = true;
    if (ehEventoEfeito) {
      const { hash, ...base } = payload!;
      integridadeEfeito = Number.isSafeInteger(linha.sequence)
        && payload!.sequence === linha.sequence
        && typeof hash === "string"
        && createHash("sha256").update(JSON.stringify(base)).digest("hex") === hash;
    }
    const consistente = !!payload
      && typeof linha.requestId === "string" && linha.requestId.length > 0
      && typeof linha.payloadHash === "string" && linha.payloadHash.length > 0
      && payload.requestId === linha.requestId
      && integridadeEfeito
      && createHash("sha256").update(JSON.stringify(payload)).digest("hex") === linha.payloadHash;
    if (!consistente) {
      invalidas = true;
      return null;
    }
    return linha.payload;
  });
  if (legadoInvalido) return { acoes: legadas, invalidas };
  return {
    acoes: [...(Array.isArray(legadas) ? legadas : []), ...normalizadas],
    invalidas,
  };
}

/** Cria um conjunto de contagens vazio, evitando objetos compartilhados entre perfis. */
export function acoesRodadaXpVazias(): AcaoRodadaXp {
  return {
    ataques: 0, defesas: 0, movimentos: 0, testesD10: 0, testesD10Sucesso: 0,
    poderesUsados: 0, sangueGasto: 0, curaAplicada: 0,
    acoesPorCategoria: {}, sucessosPorCategoria: {},
  };
}

/**
 * Resume somente fatos canônicos de um personagem na rodada indicada.
 * A função não atribui valor a ação sem efeito; registra sua ocorrência,
 * categoria, gasto e consumo de oportunidade para a futura calibração.
 */
export function resumirAcoesPersonagemXp(
  input: {
    characterId: string;
    atorId: string;
    rodada: number;
    resolucoes: unknown;
    acoes: unknown;
  },
): AcaoRodadaXp {
  const resumo = acoesRodadaXpVazias();
  const resolucoes = Array.isArray(input.resolucoes) ? input.resolucoes : [];
  for (const raw of resolucoes) {
    const r = objeto(raw);
    if (!r || r.rodada !== input.rodada) continue;
    const atacante = objeto(r.atacante);
    const alvo = objeto(r.alvo);
    if (atacante?.characterId === input.characterId && atacante.atorId === input.atorId) {
      resumo.ataques++;
    }
    if (alvo?.characterId === input.characterId && alvo.atorId === input.atorId) {
      const resultado = objeto(r.resultado);
      const defesa = objeto(resultado?.defesa);
      if (objeto(defesa?.teste)) resumo.defesas++;
    }
  }
  const acoes = Array.isArray(input.acoes) ? input.acoes : [];
  for (const raw of acoes) {
    const a = objeto(raw);
    if (!a || a.rodada !== input.rodada || a.characterId !== input.characterId || a.atorId !== input.atorId) continue;
    if (a.tipo === "movimento") {
      resumo.movimentos++;
      continue;
    }
    if (a.tipo !== "teste" || a.estado !== "decidida") continue;
    resumo.testesD10++;
    if (a.outcomeMestre === "acerto" || a.outcomeMestre === "acerto_critico") resumo.testesD10Sucesso++;
    if (typeof a.categoria === "string" && a.categoria.length > 0 && a.categoria.length <= 40) {
      resumo.acoesPorCategoria[a.categoria] = (resumo.acoesPorCategoria[a.categoria] ?? 0) + 1;
      if (a.outcomeMestre === "acerto" || a.outcomeMestre === "acerto_critico") {
        resumo.sucessosPorCategoria[a.categoria] = (resumo.sucessosPorCategoria[a.categoria] ?? 0) + 1;
      }
    }
    if (typeof a.poderKey === "string" && a.poderKey.length > 0 && a.poderKey.length <= 120) {
      resumo.poderesUsados++;
    }
    if (typeof a.sangueGasto === "number" && Number.isSafeInteger(a.sangueGasto) && a.sangueGasto >= 0) {
      resumo.sangueGasto += a.sangueGasto;
    }
    if (typeof a.curaAplicada === "number" && Number.isSafeInteger(a.curaAplicada) && a.curaAplicada > 0) {
      resumo.curaAplicada += a.curaAplicada;
    }
  }
  return resumo;
}
/**
 * Deriva dificuldade e risco sem intervenção manual, por retrato congelado da rodada.
 *
 * A comparação é relativa entre as médias dos grupos NPC/jogador:
 * quantidade, progressão/tier, sobrevivência, capacidade ofensiva e capacidades
 * especiais entram com o mesmo peso geométrico. Risco compara pressão ofensiva
 * NPC com sobrevivência atual dos jogadores e considera desgaste de HP/ Sangue.
 * O resultado é quantizado para a escala pública já usada pelo motor XP (0,5–2).
 *
 * O cálculo falha fechado quando falta grupo, HP ou ficha necessária; não
 * transforma dado ausente em dificuldade neutra.
 */
/** Incrementada quando a fórmula quantitativa por rodada mudar. */
export const VERSAO_FORMULA_FATORES_XP = 1 as const;

/** Valor esperado de um d10 justo (1..10), usado para pools/defesa. */
const VALOR_ESPERADO_D10_XP = 5.5;
const ORDEM_TIER_XP = { comum: 1, boss: 2, mvp: 3, deus: 4 } as const;

const FATORES_AUTOMATICOS_XP = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;

function somaSegura(valores: number[]): number {
  const total = valores.reduce((soma, valor) => soma + valor, 0);
  if (!Number.isFinite(total) || total <= 0) {
    throw new Error("snapshot_xp_indice_combate_indisponivel");
  }
  return total;
}

function mediaPerfilXp(valores: number[]): number {
  return somaSegura(valores) / valores.length;
}

function razaoXp(numerador: number, denominador: number): number {
  if (!Number.isFinite(numerador) || numerador <= 0
    || !Number.isFinite(denominador) || denominador <= 0) {
    throw new Error("snapshot_xp_razao_combate_indisponivel");
  }
  return numerador / denominador;
}

function mediaGeometricaXp(razoes: number[]): number {
  if (razoes.length === 0 || razoes.some((valor) => !Number.isFinite(valor) || valor <= 0)) {
    throw new Error("snapshot_xp_razao_combate_indisponivel");
  }
  return Math.exp(razoes.reduce((soma, valor) => soma + Math.log(valor), 0) / razoes.length);
}

function fatorQuantizadoXp(razao: number): number {
  if (!Number.isFinite(razao) || razao <= 0) {
    throw new Error("snapshot_xp_fator_combate_indisponivel");
  }
  return FATORES_AUTOMATICOS_XP.reduce((maisProximo, atual) =>
    Math.abs(atual - razao) < Math.abs(maisProximo - razao) ? atual : maisProximo,
  );
}

function pontuacaoProgressaoXp(perfil: PerfilPersonagemXpRodada): number {
  const estatisticas = perfil.progressao.estatisticas
    .filter((item) => item.regraKind !== "defeito" && item.semantico !== "defeito")
    .reduce((soma, item) => soma + item.valor, 0);
  const geracao = perfil.geracao === null ? 0 : 1 / perfil.geracao;
  const tier = ORDEM_TIER_XP[perfil.tier];
  const valor = estatisticas + geracao + tier;
  if (!Number.isFinite(valor) || valor <= 0) throw new Error("snapshot_xp_progressao_indisponivel");
  return valor;
}

function protecaoEsperadaXp(dados: DadoProtecaoXp[]): number {
  return dados.reduce((soma, dado) => soma + dado.quantidade * (dado.lados + 1) / 2, 0);
}

function pontuacaoSobrevivenciaXp(perfil: PerfilPersonagemXpRodada, usarHpAtual: boolean): number {
  const hp = usarHpAtual ? perfil.sobrevivencia.hpAtual : perfil.sobrevivencia.hpMaximo;
  if (hp === null || !Number.isFinite(hp) || hp < 0) {
    throw new Error("snapshot_xp_hp_indisponivel_para_risco");
  }
  const protecao = protecaoEsperadaXp([
    ...perfil.sobrevivencia.protecaoArmadura,
    ...perfil.sobrevivencia.protecaoNatural,
  ]);
  const valor = Math.max(1, hp)
    + perfil.sobrevivencia.poolEsquiva * VALOR_ESPERADO_D10_XP
    + protecao;
  if (!Number.isFinite(valor) || valor <= 0) throw new Error("snapshot_xp_sobrevivencia_indisponivel");
  return valor;
}

function pontuacaoOfensivaXp(perfil: PerfilPersonagemXpRodada): number {
  const pools = Object.values(perfil.ofensiva.pools).reduce((soma, valor) => soma + valor, 0);
  const armas = perfil.ofensiva.armas
    .filter((arma) => arma.equipada)
    .reduce((soma, arma) => soma + (arma.danoMaximo ?? 0) * arma.quantidade, 0);
  const poderes = perfil.ofensiva.poderes.reduce((soma, poder) => soma + poder.valor, 0);
  const valor = pools * VALOR_ESPERADO_D10_XP + armas + poderes;
  if (!Number.isFinite(valor) || valor < 0) {
    throw new Error("snapshot_xp_ofensiva_indisponivel");
  }
  // Um perfil com pool/armas/poderes todos zerados é factual (baixa ofensiva),
  // não ausência de snapshot; o piso evita divisão por zero sem criar bônus.
  return Math.max(1, valor);
}

function pontuacaoEspecialXp(perfil: PerfilPersonagemXpRodada): number {
  const imunidades = perfil.capacidadesEspeciais.imunidadesConhecidas.length;
  const fraquezas = perfil.capacidadesEspeciais.fraquezasConhecidas.length;
  const poderes = perfil.capacidadesEspeciais.poderesAtivos.reduce((soma, poder) => soma + poder.valor, 0);
  const valor = Math.max(0.5, 1 + imunidades + poderes - fraquezas);
  if (!Number.isFinite(valor)) throw new Error("snapshot_xp_capacidade_especial_indisponivel");
  return valor;
}

function pressaoSangueXp(perfis: PerfilPersonagemXpRodada[]): number {
  const validos = perfis.filter((perfil) =>
    perfil.recursos.sangueValido && perfil.recursos.sangueCapacidade !== null
      && perfil.recursos.sangueSaldo !== null && perfil.recursos.sangueCapacidade > 0,
  );
  if (validos.length === 0) return 1;
  return validos.reduce((soma, perfil) =>
    soma + perfil.recursos.sangueCapacidade! / Math.max(1, perfil.recursos.sangueSaldo!), 0,
  ) / validos.length;
}

export function calcularFatoresAutomaticosXpRodada(
  snapshots: readonly SnapshotAvaliacaoXpRodada[],
): Array<{ rodada: number; dificuldade: number; risco: number }> {
  if (snapshots.length === 0) throw new Error("snapshots_xp_ausentes_para_calcular_fatores");
  const ordenados = [...snapshots].sort((a, b) => a.rodada - b.rodada);
  return ordenados.map((snapshot, indice) => {
    if (!validarSnapshotAvaliacaoXpRodada(snapshot) || snapshot.rodada !== indice + 1) {
      throw new Error("snapshot_xp_invalido_para_calcular_fatores");
    }
    const jogadores = snapshot.participantes.filter((perfil) => perfil.tipo === "jogador");
    const npcs = snapshot.participantes.filter((perfil) => perfil.tipo === "npc");
    if (jogadores.length === 0 || npcs.length === 0) {
      throw new Error("snapshot_xp_grupos_combate_ausentes");
    }

    const media = (perfis: PerfilPersonagemXpRodada[], obter: (perfil: PerfilPersonagemXpRodada) => number) =>
      mediaPerfilXp(perfis.map(obter));
    const razaoQuantidade = razaoXp(npcs.length, jogadores.length);
    const razaoProgressao = razaoXp(
      media(npcs, pontuacaoProgressaoXp), media(jogadores, pontuacaoProgressaoXp),
    );
    const razaoSobrevivencia = razaoXp(
      media(npcs, (perfil) => pontuacaoSobrevivenciaXp(perfil, false)),
      media(jogadores, (perfil) => pontuacaoSobrevivenciaXp(perfil, false)),
    );
    const razaoOfensiva = razaoXp(
      media(npcs, pontuacaoOfensivaXp), media(jogadores, pontuacaoOfensivaXp),
    );
    const razaoEspecial = razaoXp(
      media(npcs, pontuacaoEspecialXp), media(jogadores, pontuacaoEspecialXp),
    );
    const dificuldadeBruta = mediaGeometricaXp([
      razaoQuantidade, razaoProgressao, razaoSobrevivencia, razaoOfensiva, razaoEspecial,
    ]);

    const sobrevivenciaJogadores = somaSegura(jogadores.map((perfil) => pontuacaoSobrevivenciaXp(perfil, true)));
    const ofensivaNpcs = somaSegura(npcs.map(pontuacaoOfensivaXp));
    const desgasteHp = mediaPerfilXp(jogadores.map((perfil) => {
      const maximo = perfil.sobrevivencia.hpMaximo;
      const atual = perfil.sobrevivencia.hpAtual;
      if (maximo === null || atual === null || maximo <= 0 || atual < 0) {
        throw new Error("snapshot_xp_hp_indisponivel_para_risco");
      }
      return maximo / Math.max(1, atual);
    }));
    const riscoBruto = mediaGeometricaXp([
      razaoXp(ofensivaNpcs, sobrevivenciaJogadores),
      razaoQuantidade,
      desgasteHp,
      pressaoSangueXp(jogadores),
    ]);

    return {
      rodada: snapshot.rodada,
      dificuldade: fatorQuantizadoXp(dificuldadeBruta),
      risco: fatorQuantizadoXp(riscoBruto),
    };
  });
}

/** Recalcula o hash e valida a forma do snapshot antes de ele alimentar XP. */
export function validarSnapshotAvaliacaoXpRodada(valor: unknown): valor is SnapshotAvaliacaoXpRodada {
  const bruto = objeto(valor);
  if (!bruto || bruto.versao !== 1
    || !Number.isSafeInteger(bruto.rodada) || (bruto.rodada as number) < 1
    || typeof bruto.capturadaEm !== "string"
    || (bruto.origem !== "inicio_encontro" && bruto.origem !== "inicio_rodada")
    || typeof bruto.completa !== "boolean"
    || typeof bruto.hash !== "string"
    || !Array.isArray(bruto.participantes)
    || !Array.isArray(bruto.motivosIncompletude)
    || !bruto.motivosIncompletude.every((x) => typeof x === "string")
  ) return false;
  try {
    const normalizado = criarSnapshotAvaliacaoXpRodada({
      rodada: bruto.rodada as number,
      capturadaEm: bruto.capturadaEm,
      origem: bruto.origem,
      participantes: bruto.participantes as PerfilPersonagemXpRodada[],
      motivosIncompletude: bruto.motivosIncompletude as string[],
    });
    return bruto.hash === normalizado.hash
      && bruto.completa === normalizado.completa
      && bruto.quantidadeJogadores === normalizado.quantidadeJogadores
      && bruto.quantidadeNpcs === normalizado.quantidadeNpcs
      && JSON.stringify(bruto.participantes) === JSON.stringify(normalizado.participantes);
  } catch {
    return false;
  }
}

