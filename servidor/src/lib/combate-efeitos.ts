/**
 * Ledger canônico de efeitos de combate.
 *
 * O módulo é puro: recebe eventos imutáveis já lidos do encontro, valida a
 * sequência e reconstrói o estado. Não lê relógio de navegador nem inventa
 * conversões entre unidades de regras diferentes.
 *
 * Magnitudes são aceitas somente quando constam na definição versionada do
 * ruleset. Para XP, Controle/Suporte são medidos em alvo-rodada efetivamente
 * ativo, deduplicando empilhamentos no mesmo alvo/rodada. A magnitude permanece
 * registrada para auditoria, sem coeficiente arbitrário entre unidades.
 */

export const CATEGORIAS_EFEITO_COMBATE = [
  "buff",
  "debuff",
  "controle",
  "suporte",
] as const;

export type CategoriaEfeitoCombate = (typeof CATEGORIAS_EFEITO_COMBATE)[number];

export const CATEGORIAS_ACAO_EFEITO = [
  "conducao", "manipulacao", "hacking", "investigacao", "policia", "trabalho",
  "social", "exploracao", "combate", "outro", "cura", "controle", "suporte",
  "objetivo", "interacao",
] as const;

export type CategoriaAcaoEfeito = (typeof CATEGORIAS_ACAO_EFEITO)[number];

export const POLITICAS_EMPILHAMENTO_EFEITO = [
  "acumular",
  "substituir",
  "renovar",
  "rejeitar",
] as const;

export type PoliticaEmpilhamentoEfeito =
  (typeof POLITICAS_EMPILHAMENTO_EFEITO)[number];

export interface DefinicaoEfeitoCombate {
  /** Chave estável do efeito no mesmo ruleset do Poder/regra de origem. */
  key: string;
  categoria: CategoriaEfeitoCombate;
  /** Unidade definida pelo ruleset; nunca convertida implicitamente. */
  unidade: string;
  /** Lista fechada de magnitudes válidas para esta definição. */
  magnitudesPermitidas: readonly number[];
  duracaoMaximaRodadas: number;
  politicaEmpilhamento: PoliticaEmpilhamentoEfeito;
  modificadorD10?: "bonus_dados" | "penalidade_dados";
}

interface EventoEfeitoBase {
  tipo: string;
  encounterId: string;
  requestId: string;
  sequence: number;
  rodada: number;
  effectId: string;
  /** Hash lógico do pedido; payloadHash externo protege o registro completo. */
  hash?: string;
  em?: string;
}

export interface EventoEfeitoAplicado extends EventoEfeitoBase {
  tipo: "efeito_aplicado";
  testId: string;
  encounterId: string;
  sourceActorId: string;
  sourceCharacterId: string;
  targetActorId: string;
  targetCharacterId: string;
  effectKey: string;
  ruleSetId: string;
  ruleSetFingerprint: string;
  categoria: CategoriaEfeitoCombate;
  categoriaAcao: CategoriaAcaoEfeito;
  unidade: string;
  magnitude: number;
  duracaoRodadas: number;
  expiraAposRodada: number;
  definicao: DefinicaoEfeitoCombate;
}

export interface EventoEfeitoRenovado extends EventoEfeitoBase {
  tipo: "efeito_renovado";
  duracaoRodadas: number;
  expiraAposRodada: number;
}

export interface EventoEfeitoRemovido extends EventoEfeitoBase {
  tipo: "efeito_removido";
  motivo: string;
}

export interface EventoEfeitoExpirado extends EventoEfeitoBase {
  tipo: "efeito_expirado";
}

export interface EventoEfeitoResistido extends EventoEfeitoBase {
  tipo: "efeito_resistido";
  testId: string;
  encounterId: string;
  sourceActorId: string;
  sourceCharacterId: string;
  targetActorId: string;
  targetCharacterId: string;
  effectKey: string;
  ruleSetId: string;
  ruleSetFingerprint: string;
  categoria: CategoriaEfeitoCombate;
  categoriaAcao: CategoriaAcaoEfeito;
  motivo: string;
}

export type EventoEfeitoCombate =
  | EventoEfeitoAplicado
  | EventoEfeitoRenovado
  | EventoEfeitoRemovido
  | EventoEfeitoExpirado
  | EventoEfeitoResistido;

export interface EstadoEfeitoCombate {
  effectId: string;
  testId: string;
  encounterId: string;
  sequenceAplicacao: number;
  sourceActorId: string;
  sourceCharacterId: string;
  targetActorId: string;
  targetCharacterId: string;
  effectKey: string;
  ruleSetId: string;
  ruleSetFingerprint: string;
  categoria: CategoriaEfeitoCombate;
  categoriaAcao: CategoriaAcaoEfeito;
  unidade: string;
  magnitude: number;
  politicaEmpilhamento: PoliticaEmpilhamentoEfeito;
  modificadorD10?: "bonus_dados" | "penalidade_dados";
  aplicadoNaRodada: number;
  expiraAposRodada: number;
  duracaoEfetivaRodadas: number;
  estado: "ativo" | "removido" | "expirado" | "resistido";
  encerradoNaRodada: number | null;
}

export interface ResumoEfeitosXp {
  /** Quantidade de pares distintos alvo/rodada com Controle efetivo. */
  alvosControleConfirmados: number;
  /** Quantidade de pares distintos alvo/rodada com Suporte efetivo. */
  alvosSuporteConfirmados: number;
}

function falhar(codigo: string): never {
  throw new Error(codigo);
}

function textoValido(valor: unknown, max = 120): valor is string {
  return typeof valor === "string" && valor.trim().length > 0 && valor.length <= max;
}

function inteiroPositivo(valor: unknown): valor is number {
  return Number.isSafeInteger(valor) && (valor as number) > 0;
}

function numeroFinito(valor: unknown): valor is number {
  return typeof valor === "number" && Number.isFinite(valor);
}

export function validarDefinicaoEfeitoCombate(
  valor: unknown,
): valor is DefinicaoEfeitoCombate {
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return false;
  const definicao = valor as Record<string, unknown>;
  return textoValido(definicao.key, 80)
    && CATEGORIAS_EFEITO_COMBATE.includes(definicao.categoria as CategoriaEfeitoCombate)
    && textoValido(definicao.unidade, 40)
    && Array.isArray(definicao.magnitudesPermitidas)
    && definicao.magnitudesPermitidas.length > 0
    && definicao.magnitudesPermitidas.length <= 20
    && definicao.magnitudesPermitidas.every(numeroFinito)
    && new Set(definicao.magnitudesPermitidas).size === definicao.magnitudesPermitidas.length
    && inteiroPositivo(definicao.duracaoMaximaRodadas)
    && definicao.duracaoMaximaRodadas <= 100
    && POLITICAS_EMPILHAMENTO_EFEITO.includes(
      definicao.politicaEmpilhamento as PoliticaEmpilhamentoEfeito,
    )
    && (definicao.modificadorD10 === undefined || (
      ["bonus_dados", "penalidade_dados"].includes(String(definicao.modificadorD10))
      && definicao.unidade === "dados"
      && (definicao.categoria === "buff" && definicao.modificadorD10 === "bonus_dados"
        || definicao.categoria === "debuff" && definicao.modificadorD10 === "penalidade_dados")
      && definicao.magnitudesPermitidas.every((magnitude) =>
        Number.isSafeInteger(magnitude) && magnitude > 0)
    ));
}

export function validarParametrosAplicacaoEfeito(input: {
  definicao: DefinicaoEfeitoCombate;
  effectKey: string;
  categoria: CategoriaEfeitoCombate;
  categoriaAcao: CategoriaAcaoEfeito;
  unidade: string;
  magnitude: number;
  duracaoRodadas: number;
}): void {
  if (!validarDefinicaoEfeitoCombate(input.definicao)) {
    falhar("definicao_efeito_combate_invalida");
  }
  if (input.effectKey !== input.definicao.key) falhar("chave_efeito_divergente");
  if (input.categoria !== input.definicao.categoria) falhar("categoria_efeito_divergente");
  if (!CATEGORIAS_ACAO_EFEITO.includes(input.categoriaAcao)) {
    falhar("categoria_acao_efeito_invalida");
  }
  if (input.unidade !== input.definicao.unidade) falhar("unidade_efeito_divergente");
  if (!numeroFinito(input.magnitude)
    || !input.definicao.magnitudesPermitidas.includes(input.magnitude)) {
    falhar("magnitude_efeito_fora_do_ruleset");
  }
  if (!inteiroPositivo(input.duracaoRodadas)
    || input.duracaoRodadas > input.definicao.duracaoMaximaRodadas) {
    falhar("duracao_efeito_fora_do_ruleset");
  }
}

function validarBaseEvento(evento: EventoEfeitoCombate): void {
  if (!textoValido(evento.encounterId) || !textoValido(evento.requestId, 120)
    || !inteiroPositivo(evento.sequence)
    || !inteiroPositivo(evento.rodada)
    || !textoValido(evento.effectId, 120)) {
    falhar("evento_efeito_cabecalho_invalido");
  }
}

function rodadasEfeito(estado: EstadoEfeitoCombate, rodadaReferencia: number): number {
  if (estado.estado === "resistido") return 0;
  const fim = estado.encerradoNaRodada === null
    ? Math.min(rodadaReferencia, estado.expiraAposRodada)
    : Math.min(estado.encerradoNaRodada, estado.expiraAposRodada);
  return Math.max(0, fim - estado.aplicadoNaRodada + 1);
}

/**
 * Reproduz o ledger em ordem append-only. Eventos com hash inválido devem ser
 * rejeitados antes desta função, no adaptador que lê combat_encounter_actions.
 */
export function reconstruirEfeitosCombate(
  eventos: readonly EventoEfeitoCombate[],
  rodadaReferencia: number,
): EstadoEfeitoCombate[] {
  if (!inteiroPositivo(rodadaReferencia)) falhar("rodada_efeito_referencia_invalida");

  const estados = new Map<string, EstadoEfeitoCombate>();
  const requests = new Set<string>();
  let ultimaSequence = 0;

  for (const evento of eventos) {
    validarBaseEvento(evento);
    if (evento.sequence <= ultimaSequence) falhar("sequencia_efeito_nao_crescente");
    ultimaSequence = evento.sequence;
    if (requests.has(evento.requestId)) falhar("request_id_efeito_duplicado");
    requests.add(evento.requestId);

    if (evento.tipo === "efeito_aplicado") {
      if (estados.has(evento.effectId)) falhar("effect_id_duplicado");
      if (!textoValido(evento.testId) || !textoValido(evento.encounterId) || !textoValido(evento.sourceActorId)
        || !textoValido(evento.sourceCharacterId) || !textoValido(evento.targetActorId)
        || !textoValido(evento.targetCharacterId) || !textoValido(evento.ruleSetId)
        || !textoValido(evento.ruleSetFingerprint, 128)
        || !CATEGORIAS_ACAO_EFEITO.includes(evento.categoriaAcao)) {
        falhar("identidade_efeito_invalida");
      }
      validarParametrosAplicacaoEfeito({
        definicao: evento.definicao,
        effectKey: evento.effectKey,
        categoria: evento.categoria,
        categoriaAcao: evento.categoriaAcao,
        unidade: evento.unidade,
        magnitude: evento.magnitude,
        duracaoRodadas: evento.duracaoRodadas,
      });
      if (evento.rodada > rodadaReferencia
        || evento.expiraAposRodada !== evento.rodada + evento.duracaoRodadas - 1) {
        falhar("janela_efeito_invalida");
      }

      const duplicadoAtivo = [...estados.values()].some((estado) =>
        estado.estado === "ativo"
        && estado.targetCharacterId === evento.targetCharacterId
        && estado.effectKey === evento.effectKey,
      );
      if (duplicadoAtivo && evento.definicao.politicaEmpilhamento !== "acumular") {
        falhar("politica_empilhamento_violada");
      }

      estados.set(evento.effectId, {
        effectId: evento.effectId,
        testId: evento.testId,
        encounterId: evento.encounterId,
        sequenceAplicacao: evento.sequence,
        sourceActorId: evento.sourceActorId,
        sourceCharacterId: evento.sourceCharacterId,
        targetActorId: evento.targetActorId,
        targetCharacterId: evento.targetCharacterId,
        effectKey: evento.effectKey,
        ruleSetId: evento.ruleSetId,
        ruleSetFingerprint: evento.ruleSetFingerprint,
        categoria: evento.categoria,
        categoriaAcao: evento.categoriaAcao,
        unidade: evento.unidade,
        magnitude: evento.magnitude,
        politicaEmpilhamento: evento.definicao.politicaEmpilhamento,
        ...(evento.definicao.modificadorD10 ? { modificadorD10: evento.definicao.modificadorD10 } : {}),
        aplicadoNaRodada: evento.rodada,
        expiraAposRodada: evento.expiraAposRodada,
        duracaoEfetivaRodadas: 0,
        estado: "ativo",
        encerradoNaRodada: null,
      });
      continue;
    }

    if (evento.tipo === "efeito_resistido") {
      if (evento.rodada > rodadaReferencia) falhar("evento_efeito_no_futuro");
      if (estados.has(evento.effectId)) falhar("effect_id_duplicado");
      if (!textoValido(evento.testId) || !textoValido(evento.encounterId) || !textoValido(evento.sourceActorId)
        || !textoValido(evento.sourceCharacterId) || !textoValido(evento.targetActorId)
        || !textoValido(evento.targetCharacterId) || !textoValido(evento.effectKey)
        || !textoValido(evento.ruleSetId) || !textoValido(evento.ruleSetFingerprint, 128)
        || !CATEGORIAS_EFEITO_COMBATE.includes(evento.categoria)
        || !CATEGORIAS_ACAO_EFEITO.includes(evento.categoriaAcao)
        || !textoValido(evento.motivo, 500)) {
        falhar("evento_efeito_resistido_invalido");
      }
      estados.set(evento.effectId, {
        effectId: evento.effectId,
        testId: evento.testId,
        encounterId: evento.encounterId,
        sequenceAplicacao: evento.sequence,
        sourceActorId: evento.sourceActorId,
        sourceCharacterId: evento.sourceCharacterId,
        targetActorId: evento.targetActorId,
        targetCharacterId: evento.targetCharacterId,
        effectKey: evento.effectKey,
        ruleSetId: evento.ruleSetId,
        ruleSetFingerprint: evento.ruleSetFingerprint,
        categoria: evento.categoria,
        categoriaAcao: evento.categoriaAcao,
        unidade: "",
        magnitude: 0,
        politicaEmpilhamento: "rejeitar",
        aplicadoNaRodada: evento.rodada,
        expiraAposRodada: evento.rodada,
        duracaoEfetivaRodadas: 0,
        estado: "resistido",
        encerradoNaRodada: evento.rodada,
      });
      continue;
    }

    const estado = estados.get(evento.effectId);
    if (!estado || estado.estado !== "ativo") falhar("efeito_nao_ativo");
    if (evento.encounterId !== estado.encounterId) falhar("encontro_efeito_divergente");
    if (evento.rodada < estado.aplicadoNaRodada) falhar("evento_efeito_fora_de_ordem");
    if (evento.rodada > rodadaReferencia) falhar("evento_efeito_no_futuro");

    if (evento.tipo === "efeito_renovado") {
      if (evento.rodada > estado.expiraAposRodada) {
        falhar("renovacao_apos_expiracao");
      }
      if (estado.politicaEmpilhamento !== "renovar") {
        falhar("renovacao_nao_permitida");
      }
      if (!inteiroPositivo(evento.duracaoRodadas)
        || evento.duracaoRodadas > 100
        || evento.expiraAposRodada !== evento.rodada + evento.duracaoRodadas - 1) {
        falhar("renovacao_efeito_invalida");
      }
      estado.expiraAposRodada = evento.expiraAposRodada;
      continue;
    }

    if (evento.tipo === "efeito_removido") {
      if (evento.rodada > estado.expiraAposRodada || !textoValido(evento.motivo, 500)) {
        falhar("remocao_efeito_invalida");
      }
      estado.estado = "removido";
      estado.encerradoNaRodada = evento.rodada;
      continue;
    }

    if (evento.tipo === "efeito_expirado") {
      if (evento.rodada <= estado.expiraAposRodada) {
        falhar("expiracao_efeito_antecipada");
      }
      estado.estado = "expirado";
      estado.encerradoNaRodada = estado.expiraAposRodada;
      continue;
    }

    falhar("tipo_evento_efeito_desconhecido");
  }

  return [...estados.values()]
    .map((estado) => ({
      ...estado,
      duracaoEfetivaRodadas: rodadasEfeito(estado, rodadaReferencia),
    }))
    .sort((a, b) => a.sequenceAplicacao - b.sequenceAplicacao
      || a.effectId.localeCompare(b.effectId));
}

/**
 * XP de Controle/Suporte mede alvo-rodada com efeito real, não quantidade de
 * eventos nem pilhas. Dois efeitos da mesma categoria sobre o mesmo alvo na
 * mesma rodada contam uma vez, impedindo farm por empilhamento redundante.
 */
/** O pool TEST-1 limita a rolagem a 30 dados; efeitos respeitam o mesmo limite. */
export const LIMITE_POOL_D10_EFEITOS = 30;

export function aplicarModificadorEfeitosD10AoPool(
  poolBase: number,
  modificadorSolicitado: number,
): { dadosFinais: number; modificadorAplicado: number } {
  if (!Number.isSafeInteger(poolBase) || poolBase < 0 || poolBase > LIMITE_POOL_D10_EFEITOS
    || !Number.isSafeInteger(modificadorSolicitado)) {
    falhar("pool_modificador_d10_invalido");
  }
  const dadosFinais = Math.min(
    LIMITE_POOL_D10_EFEITOS,
    Math.max(0, poolBase + modificadorSolicitado),
  );
  return {
    dadosFinais,
    modificadorAplicado: dadosFinais - poolBase,
  };
}

/**
 * Soma apenas modificadores D10 explícitos de efeitos ativos no personagem.
 * O chamador limita o resultado ao teto de dados do motor após somar o pool-base.
 */
export function calcularModificadorEfeitosD10(
  estados: readonly EstadoEfeitoCombate[],
  characterId: string,
  rodadaReferencia: number,
): number {
  if (!textoValido(characterId) || !inteiroPositivo(rodadaReferencia)) {
    falhar("contexto_modificador_efeito_d10_invalido");
  }
  let total = 0;
  for (const estado of estados) {
    if (estado.estado !== "ativo" || estado.targetCharacterId !== characterId
      || rodadaReferencia > estado.expiraAposRodada || !estado.modificadorD10) continue;
    if (estado.unidade !== "dados" || !Number.isSafeInteger(estado.magnitude) || estado.magnitude <= 0) {
      falhar("modificador_efeito_d10_invalido");
    }
    total += estado.modificadorD10 === "bonus_dados" ? estado.magnitude : -estado.magnitude;
    if (!Number.isSafeInteger(total)) falhar("modificador_efeito_d10_fora_do_intervalo");
  }
  return total;
}

export function resumirEfeitosPorRodadaXp(
  estados: readonly EstadoEfeitoCombate[],
  rodadaReferencia: number,
): ResumoEfeitosXp {
  if (!inteiroPositivo(rodadaReferencia)) falhar("rodada_efeito_referencia_invalida");
  const controle = new Set<string>();
  const suporte = new Set<string>();

  for (const estado of estados) {
    if (estado.estado === "resistido") continue;
    const fim = estado.encerradoNaRodada === null
      ? Math.min(rodadaReferencia, estado.expiraAposRodada)
      : Math.min(estado.encerradoNaRodada, estado.expiraAposRodada);
    for (let rodada = estado.aplicadoNaRodada; rodada <= fim; rodada++) {
      const chave = estado.targetCharacterId + ":" + rodada;
      if (estado.categoria === "controle") controle.add(chave);
      if (estado.categoria === "suporte") suporte.add(chave);
    }
  }

  return {
    alvosControleConfirmados: controle.size,
    alvosSuporteConfirmados: suporte.size,
  };
}
