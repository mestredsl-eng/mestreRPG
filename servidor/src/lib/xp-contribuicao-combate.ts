/**
 * Sumarização determinística de contribuição observável em encontros C1/C2.
 * Não calcula valores de XP nem infere intenção/ mérito; produz somente
 * evidência explicável para uma proposta que o Mestre ainda deverá aprovar.
 */
export interface ParticipanteEncontro {
  atorId: string;
  nome: string;
  tipo: "jogador" | "npc";
  refId: string;
}

export interface MetricaContribuicao {
  characterId: string;
  nome: string;
  atorIds: string[];
  tipos: Array<"jogador" | "npc">;
  ataquesRegistrados: number;
  ataquesBemSucedidos: number;
  etapasD10: number;
  etapasD10Passaram: number;
  danoAplicado: number;
  danoRecebido: number;
  defesasTentadas: number;
  esquivasBemSucedidas: number;
  etapasD10Defesa: number;
  etapasD10DefesaPassaram: number;
  rodadas: number[];
  primeiraAcaoEm: string | null;
  ultimaAcaoEm: string | null;
}

export interface ResultadoContribuicaoCombate {
  completa: boolean;
  motivoIncompleto: "resolucoes_no_limite_retencao" | "request_id_payload_divergente" | "resolucoes_sem_hash" | "resolucoes_sem_request_id" | "resolucoes_invalidas" | "nenhuma_resolucao" | null;
  resolucoesSemRequestId: number;
  resolucoesSemHash: number;
  resolucoesComRequestDivergente: number;
  resolucoesInvalidas: number;
  resolucoesLidas: number;
  resolucoesContadas: number;
  duplicatasIgnoradas: number;
  participantes: MetricaContribuicao[];
}

type Objeto = Record<string, unknown>;
const objeto = (v: unknown): Objeto | null =>
  v && typeof v === "object" && !Array.isArray(v) ? v as Objeto : null;
const texto = (v: unknown): string | null => typeof v === "string" && v.length ? v : null;
const inteiroNaoNegativo = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0;

function chaveResolucao(r: Objeto): string | null {
  const requestId = texto(r.requestId);
  return requestId ? "request:" + requestId : null;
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
    etapasD10: 0,
    etapasD10Passaram: 0,
    danoAplicado: 0,
    danoRecebido: 0,
    defesasTentadas: 0,
    esquivasBemSucedidas: 0,
    etapasD10Defesa: 0,
    etapasD10DefesaPassaram: 0,
    rodadas: [],
    primeiraAcaoEm: null,
    ultimaAcaoEm: null,
  };
  mapa.set(characterId, nova);
  return nova;
}

/** Extrai somente dano realmente gravado no HP, não dano bruto.
 *  Morte/último golpe não gera qualquer peso ou bônus nesta métrica. */
export function resumirContribuicaoCombate(
  participantesEntrada: unknown,
  resolucoesEntrada: unknown,
): ResultadoContribuicaoCombate {
  const participantes = Array.isArray(participantesEntrada)
    ? participantesEntrada.map(objeto).filter((x): x is Objeto => !!x)
    : [];
  const porAtor = new Map<string, ParticipanteEncontro>();
  for (const p of participantes) {
    const atorId = texto(p.atorId);
    const tipo = p.tipo === "npc" ? "npc" : p.tipo === "jogador" ? "jogador" : null;
    if (!atorId || !tipo) continue;
    porAtor.set(atorId, {
      atorId,
      nome: texto(p.nome) ?? atorId,
      tipo,
      refId: texto(p.refId) ?? "",
    });
  }

  const resolucoesBrutas = Array.isArray(resolucoesEntrada) ? resolucoesEntrada : [];
  const resolucoesLidas = resolucoesBrutas.length;
  const resolucoes = resolucoesBrutas.map(objeto).filter((x): x is Objeto => !!x);
  const contadas = new Map<string, string | null>();
  const metricas = new Map<string, MetricaContribuicao>();
  let duplicatasIgnoradas = 0;
  let resolucoesContadas = 0;
  let resolucoesSemRequestId = 0;
  let resolucoesSemHash = 0;
  let resolucoesComRequestDivergente = 0;
  // Entradas que não são objetos não podem ser silenciosamente descartadas:
  // isso faria um recorte incompleto parecer uma evidência completa.
  let resolucoesInvalidas = resolucoesLidas - resolucoes.length;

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
    const atacanteIdentidadeValida = atacanteMeta?.tipo === "npc"
      ? atacanteMeta.refId === atacanteId && atorAtacante === `npc:${atacanteId}`
      : atacanteMeta?.tipo === "jogador" && atacanteMeta.refId === atorAtacante;
    const alvoIdentidadeValida = alvoMeta?.tipo === "npc"
      ? alvoMeta.refId === alvoId && atorAlvo === `npc:${alvoId}`
      : alvoMeta?.tipo === "jogador" && alvoMeta.refId === atorAlvo;

    // Não atribua contribuição quando o log não identifica ambos os
    // personagens/atores do encontro ou quando falta o resultado canônico.
    // Sem esses vínculos não é possível provar a participação legítima.
    if (!atacanteId || !alvoId || !atorAtacante || !atorAlvo
      || !atacanteMeta || !alvoMeta || !atacanteIdentidadeValida || !alvoIdentidadeValida
      || !resultado || typeof resultado.sucesso !== "boolean") {
      resolucoesInvalidas++;
      continue;
    }
    resolucoesContadas++;
    const nomeAtacante = texto(atacante?.nome) ?? atacanteId;
    const nomeAlvo = texto(alvo?.nome) ?? alvoId;
    const metricaAtacante = adicionarMapa(metricas, atacanteId, atacanteMeta, nomeAtacante);
    const metricaAlvo = adicionarMapa(metricas, alvoId, alvoMeta, nomeAlvo);

    metricaAtacante.ataquesRegistrados++;
    if (resultado.sucesso === true) metricaAtacante.ataquesBemSucedidos++;
    const testes = Array.isArray(resultado.testes) ? resultado.testes.map(objeto).filter((x): x is Objeto => !!x) : [];
    metricaAtacante.etapasD10 += testes.length;
    metricaAtacante.etapasD10Passaram += testes.filter(t => t.passou === true).length;

    const danoHp = objeto(resolucao.danoHp);
    const hpAntes = danoHp?.antes;
    const hpDepois = danoHp?.depois;
    const hpObservado = typeof hpAntes === "number" && Number.isFinite(hpAntes)
      && typeof hpDepois === "number" && Number.isFinite(hpDepois);
    const dano = objeto(resultado.dano);
    const danoFinal = dano?.final;
    if (hpObservado) {
      const efetivo = Math.max(0, Math.floor((hpAntes as number) - (hpDepois as number)));
      metricaAtacante.danoAplicado += efetivo;
      metricaAlvo.danoRecebido += efetivo;
    } else if (resultado.sucesso === true && typeof danoFinal === "number"
      && Number.isFinite(danoFinal) && danoFinal > 0) {
      // Um acerto com dano declarado, mas sem delta de HP, não prova dano
      // zero: a evidência é incompleta e não deve habilitar proposta de XP.
      resolucoesInvalidas++;
    }

    const defesa = objeto(resultado?.defesa);
    const testeDefesa = objeto(defesa?.teste);
    if (testeDefesa) {
      metricaAlvo.defesasTentadas++;
      metricaAlvo.etapasD10Defesa++;
      if (testeDefesa.passou === true) metricaAlvo.etapasD10DefesaPassaram++;
      if (defesa?.esquivou === true) metricaAlvo.esquivasBemSucedidas++;
    }

    const rodada = inteiroNaoNegativo(resolucao.rodada);
    if (!metricaAtacante.rodadas.includes(rodada)) metricaAtacante.rodadas.push(rodada);
    const em = texto(resolucao.em);
    if (em) {
      if (!metricaAtacante.primeiraAcaoEm || em < metricaAtacante.primeiraAcaoEm) metricaAtacante.primeiraAcaoEm = em;
      if (!metricaAtacante.ultimaAcaoEm || em > metricaAtacante.ultimaAcaoEm) metricaAtacante.ultimaAcaoEm = em;
    }
    if (defesa?.teste) {
      if (!metricaAlvo.rodadas.includes(rodada)) metricaAlvo.rodadas.push(rodada);
      if (em) {
        if (!metricaAlvo.primeiraAcaoEm || em < metricaAlvo.primeiraAcaoEm) metricaAlvo.primeiraAcaoEm = em;
        if (!metricaAlvo.ultimaAcaoEm || em > metricaAlvo.ultimaAcaoEm) metricaAlvo.ultimaAcaoEm = em;
      }
    }
  }

  const motivoIncompleto = resolucoesLidas >= 500
    ? "resolucoes_no_limite_retencao" as const
    : resolucoesInvalidas > 0
      ? "resolucoes_invalidas" as const
      : resolucoesComRequestDivergente > 0
        ? "request_id_payload_divergente" as const
        : resolucoesSemHash > 0
          ? "resolucoes_sem_hash" as const
          : resolucoesSemRequestId > 0
            ? "resolucoes_sem_request_id" as const
            : resolucoesContadas === 0 ? "nenhuma_resolucao" as const : null;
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
    participantes: [...metricas.values()].map(m => ({
      ...m,
      atorIds: [...m.atorIds].sort(),
      tipos: [...m.tipos].sort(),
      rodadas: [...m.rodadas].sort((a,b) => a-b),
    })).sort((a,b) => a.characterId.localeCompare(b.characterId)),
  };
}
