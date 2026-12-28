/**
 * Sumarização determinística de contribuição observável em encontros C1/C2.
 * Não calcula valores de XP nem infere intenção/ mérito; produz somente
 * evidência explicável para uma proposta que o Mestre ainda deverá aprovar.
 */
import { atorIdJogador } from "./combate-identidade.js";
import {
  reconstruirEfeitosCombate,
  type EventoEfeitoCombate,
} from "./combate-efeitos.js";

export interface ParticipanteEncontro {
  atorId: string;
  nome: string;
  tipo: "jogador" | "npc";
  refId: string;
  characterId?: string;
}

export interface EvidenciaContribuicaoMinimaXp {
  /** Tipos de ação efetivamente registrados no encontro. */
  tiposAcoes: {
    ataques: number;
    defesas: number;
    movimentos: number;
    testesD10: number;
    acoesLegitimas: number;
    acoesGratuitasComImpacto: number;
  };
  /** Oportunidades consumidas transacionalmente pelas rotas canônicas. */
  oportunidadesConsumidas: {
    acaoPrincipal: number;
    reacao: number;
    movimento: number;
  };
  /** Custos efetivamente debitados; não são presumidos a partir da ação. */
  recursosGastos: {
    sangue: number;
    municao: number;
    poderes: number;
  };
  /** Uma unidade por oportunidade consumida ou ação gratuita com impacto real. */
  unidades: number;
}

export interface MetricaContribuicao {
  characterId: string;
  nome: string;
  atorIds: string[];
  tipos: Array<"jogador" | "npc">;
  ataquesRegistrados: number;
  ataquesBemSucedidos: number;
  /** Testes de ação TEST-1 vinculados explicitamente ao encontro. */
  testesAcao: number;
  /** Ações táticas gratuitas confirmadas pelo Mestre com impacto real. */
  acoesLivres: number;
  /** Ações principais legítimas adjudicadas sem efeito tático. */
  acoesLegitimas: number;
  testesAcaoBemSucedidos: number;
  acoesPorCategoria: Record<string, number>;
  poderesUsados: number;
  /** Quantidade de usos por chave canônica de Poder validada pelo servidor. */
  poderesPorKey: Record<string, number>;
  sangueGasto: number;
  municaoConsumida: number;
  municoesPorTipo: Record<string, number>;
  movimentos: number;
  etapasD10: number;
  etapasD10Passaram: number;
  danoAplicado: number;
  /** Recuperação real de HP registrada a partir de ação de cura vinculada. */
  curaAplicada: number;
  /** Alvos de Controle que o Mestre confirmou como afetados no encontro. */
  alvosControleConfirmados: number;
  /** Alvos de Suporte que o Mestre confirmou como beneficiados no encontro. */
  alvosSuporteConfirmados: number;
  /** Avanços de objetivo expressamente confirmados pelo Mestre. */
  objetivosAvancados: number;
  /** Conclusões de objetivo expressamente confirmadas pelo Mestre. */
  objetivosConcluidos: number;
  /** Ações marcadas pelo Mestre como momentos críticos. */
  momentosCriticosConfirmados: number;
  danoRecebido: number;
  /** Dano bruto efetivamente absorvido por armadura/proteção (limitado ao bruto). */
  danoAbsorvido: number;
  defesasTentadas: number;
  esquivasBemSucedidas: number;
  etapasD10Defesa: number;
  etapasD10DefesaPassaram: number;
  rodadas: number[];
  primeiraAcaoEm: string | null;
  ultimaAcaoEm: string | null;
  /** Evidência estruturada que fundamenta o piso mínimo de contribuição. */
  contribuicaoMinima: EvidenciaContribuicaoMinimaXp;
}

export interface MetricaContribuicaoRodada {
  rodada: number;
  ataques: number;
  defesas: number;
  testesAcao: number;
  testesAcaoBemSucedidos: number;
  acoesLivres: number;
  acoesLegitimas: number;
  acoesPorCategoria: Record<string, number>;
  poderesUsados: number;
  poderesPorKey: Record<string, number>;
  movimentos: number;
  etapasD10: number;
  danoAplicado: number;
  danoAbsorvido: number;
  curaAplicada: number;
  alvosControleConfirmados: number;
  alvosSuporteConfirmados: number;
  objetivosAvancados: number;
  objetivosConcluidos: number;
  momentosCriticosConfirmados: number;
  sangueGasto: number;
  municaoConsumida: number;
  municoesPorTipo: Record<string, number>;
  personagensAtuantes: number;
}

export interface ResultadoContribuicaoCombate {
  completa: boolean;
  motivoIncompleto: "request_id_payload_divergente" | "resolucoes_sem_hash" | "resolucoes_sem_request_id" | "resolucoes_invalidas" | "acoes_invalidas" | "acumulado_fora_intervalo" | "nenhuma_resolucao" | null;
  resolucoesSemRequestId: number;
  resolucoesSemHash: number;
  resolucoesComRequestDivergente: number;
  resolucoesInvalidas: number;
  acumuladosForaIntervalo: number;
  acoesLidas: number;
  acoesContadas: number;
  acoesDuplicadas: number;
  acoesInvalidas: number;
  resolucoesLidas: number;
  resolucoesContadas: number;
  duplicatasIgnoradas: number;
  metricasPorRodada: MetricaContribuicaoRodada[];
  participantes: MetricaContribuicao[];
}

type Objeto = Record<string, unknown>;

/** IDs estáveis de objetivo/marco: lowercase para deduplicação reproduzível. */
export function identificadorObjetivoXpValido(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9][a-z0-9._:-]{0,79}$/.test(value);
}

const objeto = (v: unknown): Objeto | null =>
  v && typeof v === "object" && !Array.isArray(v) ? v as Objeto : null;
const texto = (v: unknown): string | null => typeof v === "string" && v.length ? v : null;
function chaveResolucao(r: Objeto): string | null {
  const requestId = texto(r.requestId);
  return requestId ? "request:" + requestId : null;
}

/** Teste D10 persistido precisa manter ao menos etapa e resultado booleano. */
function testeObservavel(value: unknown): boolean {
  const teste = objeto(value);
  return !!teste && texto(teste.etapa) !== null && typeof teste.passou === "boolean";
}

/** A rota grava toISOString(); rejeita datas ausentes ou não canônicas. */
function instanteIsoCanonico(value: unknown): string | null {
  const bruto = texto(value);
  if (!bruto) return null;
  const instante = new Date(bruto);
  if (!Number.isFinite(instante.getTime())) return null;
  return instante.toISOString() === bruto ? bruto : null;
}

function adicionarMapa(
  mapa: Map<string, MetricaContribuicao>,
  characterId: string,
  participante: ParticipanteEncontro | undefined,
  fallbackNome: string,
): MetricaContribuicao {
  const atual = mapa.get(characterId);
  if (atual) {
    if (participante && !atual.atorIds.includes(participante.atorId)) atual.atorIds.push(participante.atorId);
    if (participante && !atual.tipos.includes(participante.tipo)) atual.tipos.push(participante.tipo);
    return atual;
  }
  const nova: MetricaContribuicao = {
    characterId,
    nome: participante?.nome ?? fallbackNome,
    atorIds: participante ? [participante.atorId] : [],
    tipos: participante ? [participante.tipo] : [],
    ataquesRegistrados: 0,
    ataquesBemSucedidos: 0,
    testesAcao: 0,
    testesAcaoBemSucedidos: 0,
    acoesLivres: 0,
    acoesLegitimas: 0,
    acoesPorCategoria: {},
    poderesUsados: 0,
    poderesPorKey: {},
    sangueGasto: 0,
    municaoConsumida: 0,
    municoesPorTipo: {},
    movimentos: 0,
    etapasD10: 0,
    etapasD10Passaram: 0,
    danoAplicado: 0,
    curaAplicada: 0,
    alvosControleConfirmados: 0,
    alvosSuporteConfirmados: 0,
    objetivosAvancados: 0,
    objetivosConcluidos: 0,
    momentosCriticosConfirmados: 0,
    danoRecebido: 0,
    danoAbsorvido: 0,
    defesasTentadas: 0,
    esquivasBemSucedidas: 0,
    etapasD10Defesa: 0,
    etapasD10DefesaPassaram: 0,
    rodadas: [],
    primeiraAcaoEm: null,
    ultimaAcaoEm: null,
    contribuicaoMinima: {
      tiposAcoes: {
        ataques: 0, defesas: 0, movimentos: 0, testesD10: 0,
        acoesLegitimas: 0, acoesGratuitasComImpacto: 0,
      },
      oportunidadesConsumidas: { acaoPrincipal: 0, reacao: 0, movimento: 0 },
      recursosGastos: { sangue: 0, municao: 0, poderes: 0 },
      unidades: 0,
    },
  };
  mapa.set(characterId, nova);
  return nova;
}

/** Extrai somente dano realmente gravado no HP, não dano bruto.
 *  Morte/último golpe não gera qualquer peso ou bônus nesta métrica. */
export interface ContextoEncontroXp {
  inicio: Date;
  fim: Date;
  rodadas: number;
  encontroId?: string;
  /** Mapeamento servidor-owned ator → ficha congelada, inclusive encontros legados. */
  identidadesCongeladas?: Readonly<Record<string, string>>;
}

/**
 * Quando o contexto é informado, nenhuma evidência fora da duração/rodadas
 * registradas do encontro pode influenciar XP. A ausência de contexto mantém
 * compatibilidade dos consumidores legados do sumarizador.
 */
function instanteNaJanelaDoEncontro(
  instante: string,
  rodada: number,
  contexto?: ContextoEncontroXp,
): boolean {
  if (!contexto) return true;
  const inicio = contexto.inicio instanceof Date ? contexto.inicio.getTime() : Number.NaN;
  const fim = contexto.fim instanceof Date ? contexto.fim.getTime() : Number.NaN;
  const atual = new Date(instante).getTime();
  return Number.isFinite(inicio)
    && Number.isFinite(fim)
    && fim >= inicio
    && Number.isSafeInteger(contexto.rodadas)
    && contexto.rodadas >= 1
    && Number.isSafeInteger(rodada)
    && rodada >= 1
    && rodada <= contexto.rodadas
    && Number.isFinite(atual)
    && atual >= inicio
    && atual <= fim;
}

/** Piso XP só é elegível por oportunidade consumida ou ação gratuita com impacto confirmado. */
export function temContribuicaoMinimaXp(
  metrica: Pick<MetricaContribuicao, "contribuicaoMinima">,
): boolean {
  return metrica.contribuicaoMinima.unidades > 0;
}

export function resumirContribuicaoCombate(
  participantesEntrada: unknown,
  resolucoesEntrada: unknown,
  acoesEntrada: unknown = [],
  contexto?: ContextoEncontroXp,
): ResultadoContribuicaoCombate {
  const participantes = Array.isArray(participantesEntrada)
    ? participantesEntrada.map(objeto).filter((x): x is Objeto => !!x)
    : [];
  const porAtor = new Map<string, ParticipanteEncontro>();
  // Alvos de Controle/Suporte também precisam pertencer ao roster congelado.
  // Para jogadores novos, somente o characterId explicitamente congelado
  // prova a ficha; NPCs legados podem usar refId, que já é o próprio ID da ficha.
  const personagensNoSnapshot = new Set<string>();
  for (const p of participantes) {
    const atorId = texto(p.atorId);
    const tipo = p.tipo === "npc" ? "npc" : p.tipo === "jogador" ? "jogador" : null;
    if (!atorId || !tipo) continue;
    const characterIdExplicito = texto(p.characterId);
    // A identidade resolvida pelo mapa histórico autoriza o alvo no roster,
    // mas não transforma um participante legado em snapshot moderno:
    // a validação do ator legado continua sendo refId === atorId.
    const characterIdNoRoster = characterIdExplicito
      ?? (tipo === "npc" ? texto(p.refId) : texto(contexto?.identidadesCongeladas?.[atorId]));
    if (characterIdNoRoster) personagensNoSnapshot.add(characterIdNoRoster);
    porAtor.set(atorId, {
      atorId,
      nome: texto(p.nome) ?? atorId,
      tipo,
      refId: texto(p.refId) ?? "",
      ...(characterIdExplicito ? { characterId: characterIdExplicito } : {}),
    });
  }

  const resolucoesBrutas = Array.isArray(resolucoesEntrada) ? resolucoesEntrada : [];
  const resolucoesLidas = Array.isArray(resolucoesEntrada)
    ? resolucoesEntrada.length
    : resolucoesEntrada == null ? 0 : 1;
  const resolucoes = resolucoesBrutas.map(objeto).filter((x): x is Objeto => !!x);
  const contadas = new Map<string, string | null>();
  const metricas = new Map<string, MetricaContribuicao>();
  const porRodada = new Map<number, MetricaContribuicaoRodada>();
  // Participação factual é independente de elegibilidade para rateio:
  // um evento PvP aparece no retrato da rodada, mas não credita XP.
  const atuantesPorRodada = new Map<number, Set<string>>();
  const registrarAtuante = (rodada: number, characterId: string) => {
    const ids = atuantesPorRodada.get(rodada) ?? new Set<string>();
    ids.add(characterId);
    atuantesPorRodada.set(rodada, ids);
  };
  const metricasDaRodada = (rodada: number): MetricaContribuicaoRodada => {
    let atual = porRodada.get(rodada);
    if (!atual) {
      atual = {
        rodada, ataques: 0, defesas: 0, testesAcao: 0, testesAcaoBemSucedidos: 0,
        acoesLivres: 0, acoesLegitimas: 0, acoesPorCategoria: {}, poderesUsados: 0, poderesPorKey: {},
        movimentos: 0, etapasD10: 0, danoAplicado: 0, danoAbsorvido: 0,
        curaAplicada: 0, alvosControleConfirmados: 0, alvosSuporteConfirmados: 0,
        objetivosAvancados: 0, objetivosConcluidos: 0, momentosCriticosConfirmados: 0, sangueGasto: 0,
        municaoConsumida: 0, municoesPorTipo: {}, personagensAtuantes: 0,
      };
      porRodada.set(rodada, atual);
    }
    return atual;
  };
  // Uma membership pode contribuir com mais de um personagem. O snapshot
  // congela o ator (membershipId), enquanto cada resolução server-side grava
  // o characterId efetivamente usado; as métricas permanecem separadas por
  // ficha e ligadas à mesma membership para a seleção posterior do maior
  // contribuidor (sem somar fichas).
  let duplicatasIgnoradas = 0;
  let resolucoesContadas = 0;
  let resolucoesSemRequestId = 0;
  let resolucoesSemHash = 0;
  let resolucoesComRequestDivergente = 0;
  // Entradas que não são objetos não podem ser silenciosamente descartadas:
  // isso faria um recorte incompleto parecer uma evidência completa.
  let resolucoesInvalidas = Array.isArray(resolucoesEntrada)
    ? resolucoesLidas - resolucoes.length
    : resolucoesEntrada == null ? 0 : 1;
  let acumuladosForaIntervalo = 0;

  for (const resolucao of resolucoes) {
    const chave = chaveResolucao(resolucao);
    const fingerprint = texto(resolucao.hash);
    if (!fingerprint) resolucoesSemHash++;
    if (chave) {
      if (contadas.has(chave)) {
        duplicatasIgnoradas++;
        const original = contadas.get(chave) ?? null;
        if (original !== fingerprint) resolucoesComRequestDivergente++;
        continue;
      }
      contadas.set(chave, fingerprint);
    } else {
      // Resoluções legadas sem requestId são contadas, mas impedem
      // afirmar que a evidência é completa/deduplicada com segurança.
      resolucoesSemRequestId++;
    }
    const atacante = objeto(resolucao.atacante);
    const alvo = objeto(resolucao.alvo);
    const atacanteId = texto(atacante?.characterId);
    const alvoId = texto(alvo?.characterId);
    const atorAtacante = texto(atacante?.atorId);
    const atorAlvo = texto(alvo?.atorId);
    const atacanteMeta = atorAtacante ? porAtor.get(atorAtacante) : undefined;
    const alvoMeta = atorAlvo ? porAtor.get(atorAlvo) : undefined;
    const resultado = objeto(resolucao.resultado);

    // O ator precisa corresponder ao vínculo congelado no snapshot.
    // Jogador: atorId/refId são o membershipId. NPC: atorId é npc:{id}
    // e refId é o characterId. Sem essa checagem, um log inconsistente
    // poderia creditar dano a um personagem que não participou do encontro.
    const jogadorCorrespondeAoSnapshot = (
      participante: ParticipanteEncontro | undefined,
      atorId: string,
      characterId: string,
    ) => {
      if (participante?.tipo !== "jogador") return false;
      // Snapshot novo congela characterId e usa ator opaco derivado do par
      // membership+ficha. Snapshot legado não tinha characterId e mantém
      // atorId === membershipId para preservar histórico antigo.
      return participante.characterId
        ? participante.characterId === characterId
          && atorId === atorIdJogador(participante.refId, characterId)
        : participante.refId === atorId;
    };
    const atacanteIdentidadeValida = atacanteMeta?.tipo === "npc"
      ? atacanteMeta.refId === atacanteId && atorAtacante === `npc:${atacanteId}`
      : jogadorCorrespondeAoSnapshot(atacanteMeta, atorAtacante ?? "", atacanteId ?? "");
    const alvoIdentidadeValida = alvoMeta?.tipo === "npc"
      ? alvoMeta.refId === alvoId && atorAlvo === `npc:${alvoId}`
      : jogadorCorrespondeAoSnapshot(alvoMeta, atorAlvo ?? "", alvoId ?? "");

    // Não atribua contribuição quando o log não identifica ambos os
    // personagens/atores do encontro ou quando falta o resultado canônico.
    // Sem esses vínculos não é possível provar a participação legítima.
    if (!atacanteId || !alvoId || !atorAtacante || !atorAlvo
      || !atacanteMeta || !alvoMeta || !atacanteIdentidadeValida || !alvoIdentidadeValida
      || !resultado || typeof resultado.sucesso !== "boolean") {
      resolucoesInvalidas++;
      continue;
    }

    // Dano entre dois personagens jogadores não pode fabricar contribuição
    // ofensiva para quem ataca nem contribuição defensiva para quem recebe.
    // A resolução continua no histórico factual/por rodada, mas fica fora
    // das métricas individuais que alimentam o rateio de XP.
    const ataqueEntreJogadores = atacanteMeta.tipo === "jogador" && alvoMeta.tipo === "jogador";

    // A evidência só é completa se os campos usados na explicação existem
    // e são coerentes com o shape emitido pela rota de combate. Não converta
    // rodada/data inválida em zero nem conte etapas D10 malformadas como falhas.
    const testesBrutos = resultado.testes;
    const testes = Array.isArray(testesBrutos)
      ? testesBrutos.map(objeto).filter((x): x is Objeto => !!x)
      : [];
    const testesValidos = Array.isArray(testesBrutos)
      && testesBrutos.every(testeObservavel)
      && (resultado.sucesso !== true || testesBrutos.length > 0);

    const defesa = objeto(resultado.defesa);
    const testeDefesaBruto = defesa?.teste;
    const defesaValida = !!defesa
      && typeof defesa.esquivou === "boolean"
      && (testeDefesaBruto === null || testeObservavel(testeDefesaBruto));
    const testeDefesa = defesa && testeDefesaBruto !== null
      ? objeto(testeDefesaBruto)
      : null;

    const danoBruto = resultado.dano;
    const dano = objeto(danoBruto);
    const danoFinal = dano?.final;
    const bruto = dano?.bruto;
    const protecao = dano?.protecao;
    const imunidade = resultado.imunidade;
    const danoAusente = danoBruto === null || danoBruto === undefined;
    // resolverAtaque registra esquiva como sucesso da cadeia, mas não há
    // rolagem de dano nem delta de HP. Só aceite essa ausência quando os três
    // sinais canônicos concordarem; sucesso sem dano por outro motivo segue
    // inválido para não mascarar resolução truncada/corrompida.
    const esquivaSemDano = resultado.sucesso === true
      && resultado.motivo === "defesa_bem_sucedida"
      && defesa?.esquivou === true;
    const semDanoLegitimo = resultado.sucesso === false || esquivaSemDano;
    // O resultado canônico sempre registra bruto, proteção e imunidade.
    // Validar sua equação evita inventar absorção ou dano; imunidade por
    // espécie não pode ser confundida com dano absorvido por armadura.
    const estruturaDanoValida = dano !== null
      && Number.isSafeInteger(bruto) && (bruto as number) >= 0
      && Number.isSafeInteger(protecao) && (protecao as number) >= 0
      && Number.isSafeInteger(danoFinal) && (danoFinal as number) >= 0
      && typeof imunidade === "boolean"
      && (imunidade
        ? danoFinal === 0 && protecao === 0
        : danoFinal === Math.max(0, (bruto as number) - (protecao as number)));
    const danoValido = danoAusente
      ? semDanoLegitimo
      : estruturaDanoValida && (resultado.sucesso === true || danoFinal === 0);

    const armaResolvida = objeto(resolucao.arma);
    const disparoComMunicao = armaResolvida?.tipo === "arma_fogo" && testes[0]?.passou === true;
    const consumoBruto = resolucao.municaoConsumida;
    const consumoMunicao = objeto(consumoBruto);
    // Só validar consumo quando o servidor realmente registrou a baixa.
    // Armas sem pilha/tipo de munição canônico podem disparar sem débito;
    // não inferir consumo a partir do nome "arma_fogo".
    const consumoMunicaoValido = consumoBruto === null || consumoBruto === undefined
      ? true
      : disparoComMunicao
        && !!consumoMunicao
        && typeof consumoMunicao.itemId === "string" && consumoMunicao.itemId.trim().length > 0
        && typeof consumoMunicao.tipo === "string" && consumoMunicao.tipo.trim().length > 0
        && consumoMunicao.tipo.length <= 100
        && consumoMunicao.quantidade === 1;
    const danoHpBruto = resolucao.danoHp;
    const danoHp = objeto(danoHpBruto);
    const hpAntes = danoHp?.antes;
    const hpDepois = danoHp?.depois;
    const danoHpValido = danoFinal === 0 || (danoAusente && semDanoLegitimo)
      ? danoHpBruto === null || danoHpBruto === undefined
      : typeof danoFinal === "number" && danoFinal > 0
        && !!danoHp
        && Number.isSafeInteger(hpAntes) && (hpAntes as number) >= 0
        && Number.isSafeInteger(hpDepois) && (hpDepois as number) >= 0
        && danoHp.morte !== undefined && typeof danoHp.morte === "boolean"
        && hpDepois === Math.max(0, (hpAntes as number) - danoFinal);

    const rodada = resolucao.rodada;
    const em = instanteIsoCanonico(resolucao.em);
    if (!testesValidos || !defesaValida || !danoValido || !danoHpValido || !consumoMunicaoValido
      || !Number.isSafeInteger(rodada) || (rodada as number) < 1 || !em
      || !instanteNaJanelaDoEncontro(em ?? "", rodada as number, contexto)) {
      resolucoesInvalidas++;
      continue;
    }

    // Não rejeitar uma membership que aparece com personagens diferentes:
    // esse é o caso legítimo previsto pelo Dono. Cada characterId mantém sua
    // métrica individual e o atorId comum permite escolher somente o melhor
    // personagem depois que a contribuição for calculada com pesos válidos.
    // Nunca somar essas métricas na etapa de evidência.
    // Cada resolução pode conter valores seguros individualmente, mas a
    // soma histórica também precisa permanecer exata. Nunca publique métricas
    // arredondadas quando vários danos válidos ultrapassam MAX_SAFE_INTEGER.
    const danoEfetivo = (danoFinal as number) > 0
      ? (hpAntes as number) - (hpDepois as number)
      : 0;
    const danoAbsorvidoEfetivo = dano && !imunidade
      ? Math.min(bruto as number, protecao as number)
      : 0;
    const rodadaValida = rodada as number;
    const resumoRodada = metricasDaRodada(rodadaValida);
    if (!Number.isSafeInteger(resumoRodada.ataques + 1)
      || !Number.isSafeInteger(resumoRodada.defesas + (testeDefesa ? 1 : 0))
      || !Number.isSafeInteger(resumoRodada.etapasD10 + testes.length)
      || !Number.isSafeInteger(resumoRodada.danoAplicado + danoEfetivo)
      || !Number.isSafeInteger(resumoRodada.danoAbsorvido + danoAbsorvidoEfetivo)
      || !Number.isSafeInteger(resumoRodada.municaoConsumida + (consumoMunicao?.quantidade as number ?? 0))
      || !Number.isSafeInteger((metricas.get(atacanteId)?.municaoConsumida ?? 0) + (consumoMunicao?.quantidade as number ?? 0))
      || (consumoMunicao !== null && !Number.isSafeInteger(
        (metricas.get(atacanteId)?.municoesPorTipo[consumoMunicao.tipo as string] ?? 0)
          + (consumoMunicao.quantidade as number),
      ))) {
      acumuladosForaIntervalo++;
      continue;
    }
    if (!ataqueEntreJogadores && (danoEfetivo > 0 || danoAbsorvidoEfetivo > 0)) {
      const danoAplicadoAtual = metricas.get(atacanteId)?.danoAplicado ?? 0;
      const danoRecebidoAtual = metricas.get(alvoId)?.danoRecebido ?? 0;
      const danoAbsorvidoAtual = metricas.get(alvoId)?.danoAbsorvido ?? 0;
      if (!Number.isSafeInteger(danoAplicadoAtual + danoEfetivo)
        || !Number.isSafeInteger(danoRecebidoAtual + danoEfetivo)
        || !Number.isSafeInteger(danoAbsorvidoAtual + danoAbsorvidoEfetivo)) {
        acumuladosForaIntervalo++;
        continue;
      }
    }

    registrarAtuante(rodadaValida, atacanteId);
    registrarAtuante(rodadaValida, alvoId);
    resolucoesContadas++;
    resumoRodada.ataques++;
    resumoRodada.defesas += testeDefesa ? 1 : 0;
    resumoRodada.etapasD10 += testes.length;
    resumoRodada.danoAplicado += danoEfetivo;
    resumoRodada.danoAbsorvido += danoAbsorvidoEfetivo;
    const nomeAtacante = texto(atacante?.nome) ?? atacanteId;
    const nomeAlvo = texto(alvo?.nome) ?? alvoId;
    const metricaAtacante = adicionarMapa(metricas, atacanteId, atacanteMeta, nomeAtacante);
    const metricaAlvo = adicionarMapa(metricas, alvoId, alvoMeta, nomeAlvo);

    if (metricaAtacante) {
      metricaAtacante.ataquesRegistrados++;
      // sucesso=true também é usado pelo resolvedor quando a cadeia do
      // atacante passou, mas a defesa esquivou. Isso não é golpe bem-sucedido.
      if (resultado.sucesso === true && !esquivaSemDano) metricaAtacante.ataquesBemSucedidos++;
      metricaAtacante.etapasD10 += testes.length;
      metricaAtacante.etapasD10Passaram += testes.filter(t => t.passou === true).length;
      if (!ataqueEntreJogadores && (danoFinal as number) > 0) {
        // O delta do HP prevalece sobre dano bruto/final; o alvo pode ter
        // menos HP restante do que o dano rolado. Dano PvP permanece factual
        // na rodada, mas nunca vira contribuição ofensiva premiável.
        metricaAtacante.danoAplicado += danoEfetivo;
      }
      if (consumoMunicao) {
        const quantidadeConsumida = consumoMunicao.quantidade as number;
        const tipoConsumido = consumoMunicao.tipo as string;
        metricaAtacante.municaoConsumida += quantidadeConsumida;
        metricaAtacante.municoesPorTipo[tipoConsumido] =
          (metricaAtacante.municoesPorTipo[tipoConsumido] ?? 0) + quantidadeConsumida;
      }
    }
    if (metricaAlvo) {
      if (!ataqueEntreJogadores && (danoFinal as number) > 0) {
        // Dano recebido só compõe defesa de XP em combate contra NPC;
        // dano PvP continua factual na rodada, sem ser premiável.
        metricaAlvo.danoRecebido += danoEfetivo;
      }
      // Só a parcela de dano bruto efetivamente cancelada conta como
      // contribuição defensiva; proteção excedente não gera XP extra.
      if (!ataqueEntreJogadores && danoAbsorvidoEfetivo > 0) {
        metricaAlvo.danoAbsorvido += danoAbsorvidoEfetivo;
      }
      if (testeDefesa) {
        metricaAlvo.defesasTentadas++;
        metricaAlvo.etapasD10Defesa++;
        if (testeDefesa.passou === true) metricaAlvo.etapasD10DefesaPassaram++;
        if (defesa?.esquivou === true) metricaAlvo.esquivasBemSucedidas++;
      }
    }
    if (consumoMunicao) {
      // O snapshot por rodada continua sendo factual, mesmo que a
      // resolução tenha sido PvP e não gere contribuição individual XP.
      const quantidadeConsumida = consumoMunicao.quantidade as number;
      const tipoConsumido = consumoMunicao.tipo as string;
      resumoRodada.municaoConsumida += quantidadeConsumida;
      resumoRodada.municoesPorTipo[tipoConsumido] =
        (resumoRodada.municoesPorTipo[tipoConsumido] ?? 0) + quantidadeConsumida;
    }

    // Atores jogadores continuam recebendo crédito por tentativas legítimas
    // (ataque/defesa) e recursos realmente consumidos. Em PvP, porém, não se
    // atribui dano causado, recebido ou absorvido, evitando fabricar impacto
    // tático por ataques combinados entre aliados.
    for (const metrica of [metricaAtacante, metricaAlvo]) {
      if (!metrica) continue;
      if (!metrica.rodadas.includes(rodadaValida)) metrica.rodadas.push(rodadaValida);
      if (!metrica.primeiraAcaoEm || em < metrica.primeiraAcaoEm) metrica.primeiraAcaoEm = em;
      if (!metrica.ultimaAcaoEm || em > metrica.ultimaAcaoEm) metrica.ultimaAcaoEm = em;
    }
  }

  const acoesTodasBrutas = Array.isArray(acoesEntrada) ? acoesEntrada : [];
  const acoesLidas = Array.isArray(acoesEntrada) ? acoesTodasBrutas.length : acoesEntrada == null ? 0 : 1;
  const acoesBrutas: unknown[] = [];
  const eventosEfeitoBrutos: Objeto[] = [];
  for (const bruto of acoesTodasBrutas) {
    const item = objeto(bruto);
    if (item && typeof item.tipo === "string" && item.tipo.startsWith("efeito_")) {
      eventosEfeitoBrutos.push(item);
    } else {
      acoesBrutas.push(bruto);
    }
  }
  const acoesPorId = new Map<string, string>();
  // Uma chave de marco só pode contribuir uma vez no encontro; após conclusão,
  // nenhum outro avanço/conclusão do mesmo objetivo volta a pontuar.
  const marcosObjetivoRegistrados = new Set<string>();
  const objetivosConcluidos = new Set<string>();
  let acoesContadas = 0;
  let acoesDuplicadas = 0;
  let acoesInvalidas = Array.isArray(acoesEntrada) || acoesEntrada == null ? 0 : 1;

  for (const brutoAcao of acoesBrutas) {
    const acao = objeto(brutoAcao);
    const requestId = texto(acao?.requestId);
    const hash = texto(acao?.hash);
    const atorId = texto(acao?.atorId);
    const characterId = texto(acao?.characterId);
    const rodada = acao?.rodada;
    const em = instanteIsoCanonico(acao?.em);
    const tipo = acao?.tipo;
    const categoriaAcao = texto(acao?.categoria);
    const outcomeAcao = texto(acao?.outcomeMestre) ?? texto(acao?.faixa);
    const resultadoObjetivo = texto(acao?.resultadoObjetivo);
    const objetivoId = acao?.objetivoId;
    const marcoId = acao?.marcoId;
    const idsObjetivoAusentes = objetivoId === undefined && marcoId === undefined;
    const idsObjetivoValidos = identificadorObjetivoXpValido(objetivoId)
      && identificadorObjetivoXpValido(marcoId);
    const momentoCriticoValido = acao?.momentoCriticoConfirmado === undefined
      || acao.momentoCriticoConfirmado === false
      || (acao.momentoCriticoConfirmado === true
        && !!texto(acao?.justificativaMestre)
        && (tipo === "teste" || tipo === "acao_livre"));
    const resultadoObjetivoValido = acao?.resultadoObjetivo === undefined
      ? idsObjetivoAusentes
      : (["avanco", "conclusao"].includes(resultadoObjetivo ?? "")
        && categoriaAcao === "objetivo"
        && !!texto(acao?.justificativaMestre)
        && tipo === "teste"
        && ["acerto", "acerto_critico"].includes(outcomeAcao ?? "")
        && (idsObjetivoAusentes || idsObjetivoValidos));
    const categoriaAcaoLivreValida = typeof acao?.categoria === "string"
      && ["conducao", "manipulacao", "hacking", "investigacao", "policia", "trabalho", "social",
        "exploracao", "combate", "cura", "controle", "suporte", "objetivo", "interacao", "outro"]
        .includes(acao.categoria);
    const descricaoAcaoLivre = texto(acao?.descricao);
    const acaoLegitimaValida = tipo === "acao_legitima"
      && requestId?.startsWith("acao-legitima:")
      && acao?.estado === "decidida" && categoriaAcaoLivreValida
      && !!descricaoAcaoLivre && descricaoAcaoLivre.length >= 3 && descricaoAcaoLivre.length <= 500
      && texto(acao?.justificativaMestre) === descricaoAcaoLivre
      && acao?.impactoTaticoConfirmado === false
      && acao?.momentoCriticoConfirmado !== true
      && acao?.alvosEfeitoConfirmado === undefined
      && acao?.curaAplicada === undefined
      && acao?.sangueGasto === undefined
      && acao?.poderKey === undefined
      && resultadoObjetivoValido
      && momentoCriticoValido;
    const acaoLivreValida = tipo === "acao_livre"
      && requestId?.startsWith("acao-livre:")
      && acao?.estado === "decidida" && categoriaAcaoLivreValida
      && !!descricaoAcaoLivre && descricaoAcaoLivre.length >= 3 && descricaoAcaoLivre.length <= 500
      && texto(acao?.justificativaMestre) === descricaoAcaoLivre
      && (acao?.impactoTaticoConfirmado === undefined || acao.impactoTaticoConfirmado === true)
      && (acao?.momentoCriticoConfirmado !== true || acao.impactoTaticoConfirmado === true)
      && resultadoObjetivoValido
      && momentoCriticoValido;
    const alvosEfeitoBrutos = acao?.alvosEfeitoConfirmado;
    const alvosEfeitoConfirmado = Array.isArray(alvosEfeitoBrutos) ? alvosEfeitoBrutos : [];
    const alvosEfeitoUnicos = new Set(alvosEfeitoConfirmado);
    const alvosEfeitoValidos = alvosEfeitoBrutos === undefined
      || (Array.isArray(alvosEfeitoBrutos)
        && alvosEfeitoBrutos.length <= 20
        && alvosEfeitoBrutos.every((id) => typeof id === "string" && id.length > 0 && id.length <= 100)
        && alvosEfeitoUnicos.size === alvosEfeitoBrutos.length);
    // Revalidação independente da rota de decisão Mestre: evento adulterado,
    // alvo removido/trocado ou payload importado não deve premiar alguém fora
    // do roster que foi congelado quando o encontro começou.
    const alvosEfeitoNoSnapshot = alvosEfeitoConfirmado.every((id) =>
      typeof id === "string" && personagensNoSnapshot.has(id),
    );
    const alvosEfeitoCoerentes = alvosEfeitoBrutos === undefined
      || (Array.isArray(alvosEfeitoBrutos) && (alvosEfeitoBrutos.length === 0
        || (["controle", "suporte"].includes(categoriaAcao ?? "")
          && ["acerto", "acerto_critico"].includes(outcomeAcao ?? "")
          && !!texto(acao?.justificativaMestre))));
    const participante = atorId ? porAtor.get(atorId) : undefined;
    const identidadeValida = participante?.tipo === "npc"
      ? participante.refId === characterId && atorId === "npc:" + characterId
      : participante?.tipo === "jogador" && (
        participante.characterId
          ? participante.characterId === characterId
            && atorId === atorIdJogador(participante.refId, characterId)
          : participante.refId === atorId
      );

    if (!acao || !requestId || !hash || !atorId || !characterId || !participante
      || !identidadeValida
      || (tipo !== "movimento" && tipo !== "teste" && tipo !== "acao_livre" && tipo !== "acao_legitima")
      || !Number.isSafeInteger(rodada) || (rodada as number) < 1 || !em
      || !instanteNaJanelaDoEncontro(em ?? "", rodada as number, contexto)
      || (tipo === "movimento" && !requestId.startsWith("movimento:"))
      || (tipo === "acao_livre" && !acaoLivreValida)
      || (tipo === "acao_legitima" && !acaoLegitimaValida)
      || (tipo === "teste" && (
        !requestId.startsWith("teste:") || !texto(acao?.testId)
        || acao?.estado !== "decidida"
        || !texto(acao?.outcomeMestre)
        || typeof acao?.categoria !== "string" || acao.categoria.length > 40
        || !alvosEfeitoValidos || !alvosEfeitoNoSnapshot || !alvosEfeitoCoerentes
        || !resultadoObjetivoValido || !momentoCriticoValido
        || !["conducao", "manipulacao", "hacking", "investigacao", "policia", "trabalho", "social", "exploracao", "combate", "outro", "cura", "controle", "suporte", "objetivo", "interacao"].includes(acao.categoria)
        || (acao?.sangueGasto !== undefined && (
          typeof acao.sangueGasto !== "number"
          || !Number.isSafeInteger(acao.sangueGasto)
          || acao.sangueGasto < 0
        ))
        || (acao?.poderKey !== undefined && acao.poderKey !== null && (
          typeof acao.poderKey !== "string"
          || acao.poderKey.length < 1
          || acao.poderKey.length > 120
        ))
        // Sangue debitado por TEST-1 só ocorre em uso de Poder. Se o evento
        // não preservou a identidade canônica do Poder, a evidência é parcial.
        || ((acao?.sangueGasto as number | undefined ?? 0) > 0 && !texto(acao?.poderKey))
        || (acao?.curaAplicada !== undefined && (
          typeof acao.curaAplicada !== "number"
          || !Number.isSafeInteger(acao.curaAplicada)
          || acao.curaAplicada <= 0
          || !texto(acao.alvoCharacterId)
          || acao.estado !== "decidida"
          || !["cura", "suporte"].includes(String(acao.categoria))
          || !["acerto", "acerto_critico"].includes(String(acao.outcomeMestre ?? acao.faixa))
        ))
        || (acao?.faixa !== null && acao?.faixa !== undefined
          && !["erro_critico", "erro", "acerto", "acerto_critico"].includes(String(acao.faixa)))
        || (acao?.outcomeMestre !== null && acao?.outcomeMestre !== undefined
          && !["erro_critico", "erro", "acerto", "acerto_critico"].includes(String(acao.outcomeMestre)))
      ))) {
      acoesInvalidas++;
      continue;
    }
    const hashAnterior = acoesPorId.get(requestId);
    if (hashAnterior !== undefined) {
      if (hashAnterior !== hash) acoesInvalidas++;
      else acoesDuplicadas++;
      continue;
    }
    acoesPorId.set(requestId, hash);

    if (resultadoObjetivo && idsObjetivoValidos) {
      const idObjetivoValido = objetivoId as string;
      const idMarcoValido = marcoId as string;
      const chaveMarco = JSON.stringify([idObjetivoValido, idMarcoValido]);
      if (marcosObjetivoRegistrados.has(chaveMarco)
        || objetivosConcluidos.has(idObjetivoValido)) {
        acoesInvalidas++;
        continue;
      }
      marcosObjetivoRegistrados.add(chaveMarco);
      if (resultadoObjetivo === "conclusao") objetivosConcluidos.add(idObjetivoValido);
    }

    if (tipo === "acao_livre" && acao?.impactoTaticoConfirmado !== true) {
      // Eventos históricos sem confirmação explícita de impacto permanecem
      // auditáveis, mas ações gratuitas não contam sem consequência real.
      continue;
    }

    const metrica = adicionarMapa(metricas, characterId, participante, characterId);
    const rodadaValida = rodada as number;
    const resumoRodada = metricasDaRodada(rodadaValida);
    registrarAtuante(rodadaValida, characterId);
    if (tipo === "movimento") {
      if (!Number.isSafeInteger(metrica.movimentos + 1)
        || !Number.isSafeInteger(resumoRodada.movimentos + 1)) {
        acoesInvalidas++;
        continue;
      }
      metrica.movimentos++;
      resumoRodada.movimentos++;
    } else if (tipo === "acao_legitima") {
      const categoria = acao?.categoria as string;
      const contagemCategoria = metrica.acoesPorCategoria[categoria] ?? 0;
      const contagemCategoriaRodada = resumoRodada.acoesPorCategoria[categoria] ?? 0;
      if (!Number.isSafeInteger(metrica.acoesLegitimas + 1)
        || !Number.isSafeInteger(resumoRodada.acoesLegitimas + 1)
        || !Number.isSafeInteger(contagemCategoria + 1)
        || !Number.isSafeInteger(contagemCategoriaRodada + 1)) {
        acoesInvalidas++;
        continue;
      }
      metrica.acoesLegitimas++;
      resumoRodada.acoesLegitimas++;
      metrica.acoesPorCategoria[categoria] = contagemCategoria + 1;
      resumoRodada.acoesPorCategoria[categoria] = contagemCategoriaRodada + 1;
    } else if (tipo === "acao_livre") {
      const categoria = acao?.categoria as string;
      const contagemCategoria = metrica.acoesPorCategoria[categoria] ?? 0;
      const contagemCategoriaRodada = resumoRodada.acoesPorCategoria[categoria] ?? 0;
      if (!Number.isSafeInteger(metrica.acoesLivres + 1)
        || !Number.isSafeInteger(resumoRodada.acoesLivres + 1)
        || !Number.isSafeInteger(metrica.objetivosAvancados + (resultadoObjetivo === "avanco" ? 1 : 0))
        || !Number.isSafeInteger(metrica.objetivosConcluidos + (resultadoObjetivo === "conclusao" ? 1 : 0))
        || !Number.isSafeInteger(resumoRodada.objetivosAvancados + (resultadoObjetivo === "avanco" ? 1 : 0))
        || !Number.isSafeInteger(resumoRodada.objetivosConcluidos + (resultadoObjetivo === "conclusao" ? 1 : 0))
        || !Number.isSafeInteger(metrica.momentosCriticosConfirmados + (acao?.momentoCriticoConfirmado === true ? 1 : 0))
        || !Number.isSafeInteger(resumoRodada.momentosCriticosConfirmados + (acao?.momentoCriticoConfirmado === true ? 1 : 0))
        || !Number.isSafeInteger(contagemCategoria + 1)
        || !Number.isSafeInteger(contagemCategoriaRodada + 1)) {
        acoesInvalidas++;
        continue;
      }
      metrica.acoesLivres++;
      resumoRodada.acoesLivres++;
      if (resultadoObjetivo === "avanco") { metrica.objetivosAvancados++; resumoRodada.objetivosAvancados++; }
      if (resultadoObjetivo === "conclusao") { metrica.objetivosConcluidos++; resumoRodada.objetivosConcluidos++; }
      if (acao?.momentoCriticoConfirmado === true) { metrica.momentosCriticosConfirmados++; resumoRodada.momentosCriticosConfirmados++; }
      metrica.acoesPorCategoria[categoria] = contagemCategoria + 1;
      resumoRodada.acoesPorCategoria[categoria] = contagemCategoriaRodada + 1;
    } else {
      const sangueGasto = acao?.sangueGasto as number ?? 0;
      const curaAplicada = acao?.curaAplicada as number ?? 0;
      const poderKey = texto(acao?.poderKey);
      const quantidadePoderes = poderKey ? 1 : 0;
      const categoria = acao?.categoria as string;
      const faixaFinal = outcomeAcao;
      const acaoBemSucedida = faixaFinal === "acerto" || faixaFinal === "acerto_critico";
      const contagemCategoria = metrica.acoesPorCategoria[categoria] ?? 0;
      const contagemCategoriaRodada = resumoRodada.acoesPorCategoria[categoria] ?? 0;
      const contagemPoder = poderKey ? metrica.poderesPorKey[poderKey] ?? 0 : 0;
      const contagemPoderRodada = poderKey ? resumoRodada.poderesPorKey[poderKey] ?? 0 : 0;
      // Ações marcadas com a nova versão usam exclusivamente eventos do
      // ciclo canônico. A contagem antiga permanece apenas para registros
      // históricos sem marcador, preservando a reprodução de encontros antigos.
      const usaCicloCanonico = acao?.efeitoLifecycleVersion === 1;
      const alvosControle = !usaCicloCanonico && categoria === "controle" ? alvosEfeitoConfirmado.length : 0;
      const alvosSuporte = !usaCicloCanonico && categoria === "suporte" ? alvosEfeitoConfirmado.length : 0;
      if (!Number.isSafeInteger(contagemCategoria + 1)
        || !Number.isSafeInteger(contagemCategoriaRodada + 1)
        || !Number.isSafeInteger(metrica.testesAcao + 1)
        || !Number.isSafeInteger(metrica.sangueGasto + sangueGasto)
        || !Number.isSafeInteger(metrica.poderesUsados + quantidadePoderes)
        || (poderKey !== null && (!Number.isSafeInteger(contagemPoder + 1) || !Number.isSafeInteger(contagemPoderRodada + 1)))
        || !Number.isSafeInteger(metrica.curaAplicada + curaAplicada)
        || !Number.isSafeInteger(metrica.alvosControleConfirmados + alvosControle)
        || !Number.isSafeInteger(metrica.alvosSuporteConfirmados + alvosSuporte)
        || !Number.isSafeInteger(resumoRodada.alvosControleConfirmados + alvosControle)
        || !Number.isSafeInteger(resumoRodada.alvosSuporteConfirmados + alvosSuporte)
        || !Number.isSafeInteger(metrica.objetivosAvancados + (resultadoObjetivo === "avanco" ? 1 : 0))
        || !Number.isSafeInteger(metrica.objetivosConcluidos + (resultadoObjetivo === "conclusao" ? 1 : 0))
        || !Number.isSafeInteger(resumoRodada.objetivosAvancados + (resultadoObjetivo === "avanco" ? 1 : 0))
        || !Number.isSafeInteger(resumoRodada.objetivosConcluidos + (resultadoObjetivo === "conclusao" ? 1 : 0))
        || !Number.isSafeInteger(metrica.momentosCriticosConfirmados + (acao?.momentoCriticoConfirmado === true ? 1 : 0))
        || !Number.isSafeInteger(resumoRodada.momentosCriticosConfirmados + (acao?.momentoCriticoConfirmado === true ? 1 : 0))
        || !Number.isSafeInteger(resumoRodada.testesAcao + 1)
        || !Number.isSafeInteger(resumoRodada.testesAcaoBemSucedidos + (acaoBemSucedida ? 1 : 0))
        || !Number.isSafeInteger(resumoRodada.poderesUsados + quantidadePoderes)
        || !Number.isSafeInteger(resumoRodada.sangueGasto + sangueGasto)
        || !Number.isSafeInteger(resumoRodada.curaAplicada + curaAplicada)) {
        acoesInvalidas++;
        continue;
      }
      metrica.testesAcao++;
      metrica.acoesPorCategoria[categoria] = contagemCategoria + 1;
      resumoRodada.acoesPorCategoria[categoria] = contagemCategoriaRodada + 1;
      if (acaoBemSucedida) metrica.testesAcaoBemSucedidos++;
      if (poderKey) {
        metrica.poderesUsados++;
        metrica.poderesPorKey[poderKey] = contagemPoder + 1;
        resumoRodada.poderesUsados++;
        resumoRodada.poderesPorKey[poderKey] = contagemPoderRodada + 1;
      }
      metrica.sangueGasto += sangueGasto;
      if (curaAplicada > 0) metrica.curaAplicada += curaAplicada;
      metrica.alvosControleConfirmados += alvosControle;
      metrica.alvosSuporteConfirmados += alvosSuporte;
      resumoRodada.alvosControleConfirmados += alvosControle;
      resumoRodada.alvosSuporteConfirmados += alvosSuporte;
      if (resultadoObjetivo === "avanco") { metrica.objetivosAvancados++; resumoRodada.objetivosAvancados++; }
      if (resultadoObjetivo === "conclusao") { metrica.objetivosConcluidos++; resumoRodada.objetivosConcluidos++; }
      if (acao?.momentoCriticoConfirmado === true) { metrica.momentosCriticosConfirmados++; resumoRodada.momentosCriticosConfirmados++; }
      resumoRodada.testesAcao++;
      if (acaoBemSucedida) resumoRodada.testesAcaoBemSucedidos++;
      resumoRodada.sangueGasto += sangueGasto;
      resumoRodada.curaAplicada += curaAplicada;
    }
    if (!metrica.rodadas.includes(rodadaValida)) metrica.rodadas.push(rodadaValida);
    if (!metrica.primeiraAcaoEm || em < metrica.primeiraAcaoEm) metrica.primeiraAcaoEm = em;
    if (!metrica.ultimaAcaoEm || em > metrica.ultimaAcaoEm) metrica.ultimaAcaoEm = em;
    acoesContadas++;
  }

  // Eventos canônicos de efeito vêm somente do ledger normalizado (que
  // valida requestId + payloadHash antes de chegar aqui). Eles são ligados
  // novamente ao D10 de origem para impedir que um evento isolado credite XP.
  if (eventosEfeitoBrutos.length > 0) {
    try {
      const encontroIdEventos = texto(eventosEfeitoBrutos[0]?.encounterId);
      if (!contexto || !Number.isSafeInteger(contexto.rodadas) || contexto.rodadas < 1
        || !encontroIdEventos) {
        throw new Error("contexto_efeitos_ausente");
      }
      for (const evento of eventosEfeitoBrutos) {
        if (!texto(evento.hash) || !instanteIsoCanonico(evento.em)
          || evento.encounterId !== encontroIdEventos) {
          throw new Error("evento_efeito_sem_integridade");
        }
      }

      const estadosEfeito = reconstruirEfeitosCombate(
        eventosEfeitoBrutos as unknown as EventoEfeitoCombate[],
        contexto.rodadas,
      );
      const acoesTeste = acoesBrutas
        .map(objeto)
        .filter((acao): acao is Objeto => !!acao && acao.tipo === "teste");
      const paresPontuados = new Set<string>();

      const identidadeCorresponde = (
        participante: ParticipanteEncontro | undefined,
        atorId: string,
        characterId: string,
      ): boolean => {
        if (!participante) return false;
        if (participante.tipo === "npc") {
          return participante.refId === characterId && atorId === "npc:" + characterId;
        }
        return participante.characterId
          ? participante.characterId === characterId
            && atorId === atorIdJogador(participante.refId, characterId)
          : participante.refId === atorId;
      };

      for (const estado of estadosEfeito) {
        const origem = acoesTeste.find((acao) =>
          acao.testId === estado.testId
          && acao.atorId === estado.sourceActorId
          && acao.characterId === estado.sourceCharacterId
          && acao.encounterId === estado.encounterId
          && acao.poderKey === estado.effectKey
          && acao.efeitoLifecycleVersion === 1
          && acao.categoria === estado.categoriaAcao
          && ["acerto", "acerto_critico"].includes(String(acao.outcomeMestre ?? "")),
        );
        const alvosDaOrigem = estado.estado === "resistido"
          ? origem?.alvosEfeitoResistido
          : origem?.alvosEfeitoConfirmado;
        if (!origem || !Array.isArray(alvosDaOrigem)
          || !alvosDaOrigem.includes(estado.targetCharacterId)) {
          throw new Error("efeito_sem_teste_d10_de_origem");
        }

        const fonte = porAtor.get(estado.sourceActorId);
        const alvo = porAtor.get(estado.targetActorId);
        if (!fonte || !alvo
          || !identidadeCorresponde(fonte, estado.sourceActorId, estado.sourceCharacterId)
          || !identidadeCorresponde(alvo, estado.targetActorId, estado.targetCharacterId)) {
          throw new Error("identidade_efeito_fora_do_snapshot");
        }
        if (estado.estado === "resistido"
          || (estado.categoria !== "controle" && estado.categoria !== "suporte")) continue;

        const fimEfetivo = estado.encerradoNaRodada === null
          ? Math.min(contexto.rodadas, estado.expiraAposRodada)
          : Math.min(estado.encerradoNaRodada, estado.expiraAposRodada, contexto.rodadas);
        for (let rodada = estado.aplicadoNaRodada; rodada <= fimEfetivo; rodada++) {
          const chave = [
            estado.categoria,
            estado.targetCharacterId,
            rodada,
          ].join(":");
          if (paresPontuados.has(chave)) continue;
          paresPontuados.add(chave);

          const metrica = adicionarMapa(metricas, estado.sourceCharacterId, fonte, estado.sourceCharacterId);
          const resumoRodada = metricasDaRodada(rodada);
          if (estado.categoria === "controle") {
            metrica.alvosControleConfirmados++;
            resumoRodada.alvosControleConfirmados++;
          } else if (estado.categoria === "suporte") {
            metrica.alvosSuporteConfirmados++;
            resumoRodada.alvosSuporteConfirmados++;
          }
          if (!metrica.rodadas.includes(rodada)) metrica.rodadas.push(rodada);
          registrarAtuante(rodada, estado.sourceCharacterId);
        }
      }
    } catch {
      // Um evento sem D10 de origem, identidade de snapshot ou sequência
      // válida torna a evidência incompleta; nunca é silenciosamente ignorado.
      acoesInvalidas++;
    }
  }

  const motivoIncompleto = resolucoesInvalidas > 0
    ? "resolucoes_invalidas" as const
    : acumuladosForaIntervalo > 0
      ? "acumulado_fora_intervalo" as const
      : resolucoesComRequestDivergente > 0
        ? "request_id_payload_divergente" as const
        : resolucoesSemHash > 0
          ? "resolucoes_sem_hash" as const
          : resolucoesSemRequestId > 0
            ? "resolucoes_sem_request_id" as const
            : acoesInvalidas > 0
              ? "acoes_invalidas" as const
              : resolucoesContadas === 0 && acoesContadas === 0
                ? "nenhuma_resolucao" as const
                : null;
  const metricasPorRodada = [...porRodada.values()].map((rodada) => ({
    ...rodada,
    personagensAtuantes: atuantesPorRodada.get(rodada.rodada)?.size ?? 0,
  })).sort((a, b) => a.rodada - b.rodada);
  return {
    completa: motivoIncompleto === null,
    motivoIncompleto,
    resolucoesLidas,
    resolucoesContadas,
    duplicatasIgnoradas,
    resolucoesSemRequestId,
    resolucoesSemHash,
    resolucoesComRequestDivergente,
    resolucoesInvalidas,
    acumuladosForaIntervalo,
    acoesLidas,
    acoesContadas,
    acoesDuplicadas,
    acoesInvalidas,
    metricasPorRodada,
    participantes: [...metricas.values()].map(m => {
      const tiposAcoes = {
        ataques: m.ataquesRegistrados,
        defesas: m.defesasTentadas,
        movimentos: m.movimentos,
        testesD10: m.testesAcao,
        acoesLegitimas: m.acoesLegitimas,
        acoesGratuitasComImpacto: m.acoesLivres,
      };
      // Ataque, D10 e ação legítima consomem a ação principal; defesa consome
      // reação; movimento consome sua oportunidade própria. Ação gratuita só
      // entra quando o Mestre confirmou impacto tático real no evento.
      const oportunidadesConsumidas = {
        acaoPrincipal: tiposAcoes.ataques + tiposAcoes.testesD10 + tiposAcoes.acoesLegitimas,
        reacao: tiposAcoes.defesas,
        movimento: tiposAcoes.movimentos,
      };
      const recursosGastos = {
        sangue: m.sangueGasto,
        municao: m.municaoConsumida,
        poderes: m.poderesUsados,
      };
      const unidades = oportunidadesConsumidas.acaoPrincipal
        + oportunidadesConsumidas.reacao
        + oportunidadesConsumidas.movimento
        + tiposAcoes.acoesGratuitasComImpacto;
      return {
        ...m,
        atorIds: [...m.atorIds].sort(),
        tipos: [...m.tipos].sort(),
        rodadas: [...m.rodadas].sort((a,b) => a-b),
        contribuicaoMinima: {
          tiposAcoes,
          oportunidadesConsumidas,
          recursosGastos,
          unidades,
        },
      };
    }).sort((a,b) => a.characterId.localeCompare(b.characterId)),
  };
}
