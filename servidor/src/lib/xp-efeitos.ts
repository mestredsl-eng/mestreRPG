import { createHash } from "node:crypto";
import { z } from "zod";

/**
 * Contrato canônico de efeitos por Poder. Os valores são definidos no ruleset
 * da campanha; o cliente nunca envia magnitude, unidade, duração ou política.
 * A unidade precisa ser homogênea dentro de cada categoria para que o XP
 * possa comparar magnitudes sem misturar grandezas incompatíveis.
 */
export const definicaoEfeitoXpSchema = z.object({
  key: z.string().trim().min(1).max(80).regex(/^[a-z0-9_]+$/),
  categoria: z.enum(["buff", "debuff", "controle", "suporte"]),
  magnitude: z.number().int().min(1).max(10000),
  unidade: z.enum(["pontos_hp", "dados_d10", "pontos_atributo", "nivel_condicao"]),
  duracaoRodadas: z.number().int().min(1).max(1000),
  politicaAcumulo: z.enum(["acumular", "substituir", "renovar", "rejeitar"]),
  maxStacks: z.number().int().min(1).max(20).default(1),
  modificadorD10: z.enum(["bonus_dados", "penalidade_dados"]).optional(),
}).strict().superRefine((efeito, ctx) => {
  if (efeito.modificadorD10 && efeito.unidade !== "dados_d10") {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["unidade"], message: "Modificadores D10 exigem a unidade dados_d10" });
  }
  if (efeito.categoria === "buff" && efeito.modificadorD10 !== "bonus_dados") {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["modificadorD10"], message: "Buff exige bônus de dados D10" });
  }
  if (efeito.categoria === "debuff" && efeito.modificadorD10 !== "penalidade_dados") {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["modificadorD10"], message: "Debuff exige penalidade de dados D10" });
  }
  if ((efeito.categoria === "controle" || efeito.categoria === "suporte")
    && efeito.modificadorD10 !== undefined) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["modificadorD10"], message: "Controle/Suporte não podem alterar diretamente o pool D10" });
  }
});

export type DefinicaoEfeitoXp = z.infer<typeof definicaoEfeitoXpSchema>;

export interface ElementoEfeitoXp {
  kind: string;
  key: string;
  name: string;
  definition: unknown;
}

export interface EfeitoCatalogoXp extends DefinicaoEfeitoXp {
  efeitoKey: string;
  poderKey: string;
  poderNome: string;
  unidade: DefinicaoEfeitoXp["unidade"];
}

export function catalogarEfeitosXp(elementos: readonly ElementoEfeitoXp[]): EfeitoCatalogoXp[] {
  const catalogo: EfeitoCatalogoXp[] = [];
  const chaves = new Set<string>();
  const unidadesPorCategoria = new Map<string, string>();
  for (const elemento of elementos) {
    if (elemento.kind !== "poder") continue;
    const definition = elemento.definition && typeof elemento.definition === "object" && !Array.isArray(elemento.definition)
      ? elemento.definition as Record<string, unknown> : {};
    if (definition.efeitos === undefined) continue;
    if (!Array.isArray(definition.efeitos) || definition.efeitos.length > 20) {
      throw new Error("catalogo_efeitos_ruleset_invalido");
    }
    for (const bruto of definition.efeitos) {
      const parsed = definicaoEfeitoXpSchema.safeParse(bruto);
      if (!parsed.success) throw new Error("catalogo_efeitos_ruleset_invalido");
      const efeitoKey = elemento.key + "." + parsed.data.key;
      if (chaves.has(efeitoKey)) throw new Error("catalogo_efeitos_chave_duplicada");
      chaves.add(efeitoKey);
      const unidadeAnterior = unidadesPorCategoria.get(parsed.data.categoria);
      if (unidadeAnterior && unidadeAnterior !== parsed.data.unidade) {
        throw new Error("catalogo_efeitos_unidade_incompativel");
      }
      unidadesPorCategoria.set(parsed.data.categoria, parsed.data.unidade);
      catalogo.push({
        ...parsed.data,
        efeitoKey,
        poderKey: elemento.key,
        poderNome: elemento.name,
      });
    }
  }
  return catalogo.sort((a, b) => a.efeitoKey.localeCompare(b.efeitoKey));
}

export const eventoEfeitoXpSchema = z.object({
  tipo: z.literal("efeito_evento"),
  evento: z.enum(["aplicado", "renovado", "removido", "expirado", "resistido"]),
  requestId: z.string().trim().min(8).max(160),
  effectId: z.string().uuid(),
  effectKey: z.string().min(1).max(120),
  poderKey: z.string().min(1).max(80),
  poderNome: z.string().min(1).max(160),
  categoria: z.enum(["buff", "debuff", "controle", "suporte"]),
  magnitude: z.number().int().min(1).max(10000),
  unidade: z.enum(["pontos_hp", "dados_d10", "pontos_atributo", "nivel_condicao"]),
  duracaoRodadas: z.number().int().min(1).max(1000),
  politicaAcumulo: z.enum(["acumular", "substituir", "renovar", "rejeitar"]),
  maxStacks: z.number().int().min(1).max(20),
  modificadorD10: z.enum(["bonus_dados", "penalidade_dados"]).optional(),
  ruleSetId: z.string().trim().min(1).max(200),
  ruleSetFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  sourceActorId: z.string().min(1).max(300),
  sourceCharacterId: z.string().min(1).max(200),
  targetActorId: z.string().min(1).max(300),
  targetCharacterId: z.string().min(1).max(200),
  actionRequestId: z.string().min(1).max(160),
  /** Hash determinístico da solicitação original; permite replay sem trocar o timestamp. */
  solicitacaoHash: z.string().regex(/^[a-f0-9]{64}$/),
  rodada: z.number().int().min(1).max(1000),
  expiresAtRoundExclusive: z.number().int().min(2).max(2001),
  em: z.string().datetime({ offset: true }),
  motivo: z.string().trim().min(3).max(500),
}).strict().superRefine((evento, ctx) => {
  if (evento.modificadorD10 && evento.unidade !== "dados_d10") {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["unidade"], message: "Modificadores D10 exigem a unidade dados_d10" });
  }
  if (evento.categoria === "buff" && evento.modificadorD10 !== "bonus_dados") {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["modificadorD10"], message: "Buff exige bônus de dados D10" });
  }
  if (evento.categoria === "debuff" && evento.modificadorD10 !== "penalidade_dados") {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["modificadorD10"], message: "Debuff exige penalidade de dados D10" });
  }
  if ((evento.categoria === "controle" || evento.categoria === "suporte")
    && evento.modificadorD10 !== undefined) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["modificadorD10"], message: "Controle/Suporte não podem alterar diretamente o pool D10" });
  }
  if (evento.evento === "expirado") {
    if (evento.expiresAtRoundExclusive !== evento.rodada) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["expiresAtRoundExclusive"], message: "Expiração deve ser registrada exatamente no início da rodada de vencimento" });
    }
  } else if (evento.expiresAtRoundExclusive <= evento.rodada) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["expiresAtRoundExclusive"], message: "O efeito precisa vencer depois da rodada do evento" });
  }
  if (["aplicado", "renovado", "resistido"].includes(evento.evento)
    && evento.expiresAtRoundExclusive !== evento.rodada + evento.duracaoRodadas) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["expiresAtRoundExclusive"], message: "A expiração deve corresponder exatamente à duração tipada a partir da rodada do evento" });
  }
});

export type EventoEfeitoXp = z.infer<typeof eventoEfeitoXpSchema>;

export interface EfeitoAtivoXp extends EventoEfeitoXp {
  evento: "aplicado" | "renovado";
  inicioRodada: number;
  /** Instante inicial do efeito; não muda ao renovar sua duração. */
  inicioEm: string;
}

export interface EstadoEfeitosXp {
  ativos: EfeitoAtivoXp[];
  invalidos: string[];
}

export const snapshotEfeitosXpSchema = z.object({
  versao: z.literal(1),
  rodada: z.number().int().min(1).max(1000),
  capturadaEm: z.string().datetime({ offset: true }),
  /** Última sequence de evento de efeito incluída no hash; -1 quando vazio. */
  ultimaSequencia: z.number().int().min(-1),
  eventHash: z.string().regex(/^[a-f0-9]{64}$/),
  ativos: z.array(z.unknown()),
}).strict();

export type SnapshotEfeitosXp = z.infer<typeof snapshotEfeitosXpSchema>;
export interface LinhaEventoEfeitoXp {
  sequence: number;
  payload: unknown;
}

/**
 * Reproduz e valida cada snapshot contra o prefixo append-only correspondente.
 * Rodadas históricas ausentes são reconstruídas como vazias ou pelo prefixo de
 * eventos conhecido; o snapshot da rodada atual pode ser atualizado após cada
 * transição. Snapshots existentes nunca são aceitos se divergirem da trilha.
 */
export function capturarSnapshotsEfeitosXp(
  linhas: readonly LinhaEventoEfeitoXp[],
  totalRodadas: number,
  snapshotsExistentes: readonly unknown[],
  capturadaEm: string,
  atualizarRodadaAtual = true,
): SnapshotEfeitosXp[] {
  if (!Number.isSafeInteger(totalRodadas) || totalRodadas < 1 || totalRodadas > 1000) {
    throw new Error("efeitos_rodadas_invalidas");
  }
  const instante = new Date(capturadaEm);
  if (!Number.isFinite(instante.getTime()) || instante.toISOString() !== capturadaEm) {
    throw new Error("efeitos_instante_invalido");
  }

  const ordenadas = [...linhas].sort((a, b) => a.sequence - b.sequence);
  const eventos: { sequence: number; evento: EventoEfeitoXp }[] = [];
  const sequences = new Set<number>();
  let ultimaRodadaEvento = 0;
  let ultimoRequestId: string | null = null;
  for (const linha of ordenadas) {
    if (!Number.isSafeInteger(linha.sequence) || linha.sequence < 0 || sequences.has(linha.sequence)) {
      throw new Error("efeitos_sequence_invalida");
    }
    sequences.add(linha.sequence);
    const parsed = eventoEfeitoXpSchema.safeParse(linha.payload);
    if (!parsed.success) throw new Error("evento_efeito_invalido");
    const evento = parsed.data;
    if (ultimoRequestId === evento.requestId) throw new Error("evento_efeito_request_duplicado");
    if (evento.rodada < ultimaRodadaEvento) throw new Error("evento_efeito_ordem_temporal_invalida");
    ultimaRodadaEvento = evento.rodada;
    ultimoRequestId = evento.requestId;
    eventos.push({ sequence: linha.sequence, evento });
  }

  const existentes = new Map<number, SnapshotEfeitosXp>();
  for (const bruto of snapshotsExistentes) {
    const parsed = snapshotEfeitosXpSchema.safeParse(bruto);
    if (!parsed.success || parsed.data.rodada > totalRodadas || existentes.has(parsed.data.rodada)) {
      throw new Error("snapshot_efeito_invalido");
    }
    const snapshot = parsed.data;
    existentes.set(snapshot.rodada, snapshot);
    // A rodada em andamento é um snapshot mutável controlado pelo servidor:
    // cada nova transição regrava o retrato a partir da trilha. Rodadas
    // encerradas, ao contrário, precisam permanecer byte-a-byte reproduzíveis.
    if (atualizarRodadaAtual && snapshot.rodada === totalRodadas) continue;
    const prefixo = eventos.filter((item) => item.evento.rodada <= snapshot.rodada);
    const eventosPrefixo = prefixo.map((item) => item.evento);
    const ultimaSequencia = prefixo.reduce((maximo, item) => Math.max(maximo, item.sequence), -1);
    const estado = projetarEfeitosXp(eventosPrefixo, snapshot.rodada);
    if (estado.invalidos.length
      || snapshot.ultimaSequencia !== ultimaSequencia
      || snapshot.eventHash !== hashEventoEfeitoXp(eventosPrefixo)
      || JSON.stringify(snapshot.ativos) !== JSON.stringify(estado.ativos)) {
      throw new Error("snapshot_efeito_divergente");
    }
  }

  const resultado: SnapshotEfeitosXp[] = [];
  for (let rodada = 1; rodada <= totalRodadas; rodada++) {
    const existente = existentes.get(rodada);
    if (existente && !(atualizarRodadaAtual && rodada === totalRodadas)) {
      resultado.push(existente);
      continue;
    }
    const prefixo = eventos.filter((item) => item.evento.rodada <= rodada);
    const eventosPrefixo = prefixo.map((item) => item.evento);
    const estado = projetarEfeitosXp(eventosPrefixo, rodada);
    if (estado.invalidos.length) throw new Error(estado.invalidos[0]);
    resultado.push({
      versao: 1,
      rodada,
      capturadaEm,
      ultimaSequencia: prefixo.reduce((maximo, item) => Math.max(maximo, item.sequence), -1),
      eventHash: hashEventoEfeitoXp(eventosPrefixo),
      ativos: estado.ativos,
    });
  }
  return resultado;
}

function objeto(valor: unknown): Record<string, unknown> | null {
  return valor && typeof valor === "object" && !Array.isArray(valor)
    ? valor as Record<string, unknown> : null;
}

/** Reproduz o estado dos efeitos exclusivamente pela ordem append-only. */
export function projetarEfeitosXp(eventos: readonly unknown[], rodadaAtual: number): EstadoEfeitosXp {
  if (!Number.isSafeInteger(rodadaAtual) || rodadaAtual < 1) {
    throw new Error("efeitos_rodada_invalida");
  }
  const ativos = new Map<string, EfeitoAtivoXp>();
  const requests = new Set<string>();
  const definicoesPorChave = new Map<string, string>();
  const unidadesPorCategoria = new Map<string, string>();
  const invalidos: string[] = [];
  let ultimaRodada = 0;

  for (const bruto of eventos) {
    const parsed = eventoEfeitoXpSchema.safeParse(bruto);
    if (!parsed.success) {
      invalidos.push("evento_efeito_invalido");
      continue;
    }
    const evento = parsed.data;
    if (evento.rodada > rodadaAtual) {
      invalidos.push("evento_efeito_futuro");
      continue;
    }
    const unidadeAnterior = unidadesPorCategoria.get(evento.categoria);
    if (unidadeAnterior && unidadeAnterior !== evento.unidade) {
      invalidos.push("catalogo_efeitos_unidade_incompativel");
      continue;
    }
    unidadesPorCategoria.set(evento.categoria, evento.unidade);
    const definicao = JSON.stringify([
      evento.poderKey, evento.poderNome, evento.categoria, evento.magnitude,
      evento.unidade, evento.duracaoRodadas, evento.politicaAcumulo, evento.maxStacks,
      evento.modificadorD10 ?? null, evento.ruleSetId, evento.ruleSetFingerprint,
    ]);
    const definicaoAnterior = definicoesPorChave.get(evento.effectKey);
    if (definicaoAnterior && definicaoAnterior !== definicao) {
      invalidos.push("ruleset_efeito_alterado_no_meio_do_encontro");
      continue;
    }
    definicoesPorChave.set(evento.effectKey, definicao);
    if (evento.rodada < ultimaRodada) {
      invalidos.push("evento_efeito_ordem_temporal_invalida");
      continue;
    }
    ultimaRodada = evento.rodada;
    if (requests.has(evento.requestId)) {
      invalidos.push("evento_efeito_request_duplicado");
      continue;
    }
    requests.add(evento.requestId);

    // Antes de qualquer ação da nova rodada, todos os efeitos vencidos
    // precisam ter um evento de expiração explícito na trilha.
    if (evento.evento !== "expirado"
      && [...ativos.values()].some((ativo) => ativo.expiresAtRoundExclusive <= evento.rodada)) {
      invalidos.push("expiracao_efeito_ausente");
      continue;
    }

    const ativo = ativos.get(evento.effectId);
    if (evento.evento === "aplicado") {
      if (ativo) {
        invalidos.push("efeito_ja_ativo");
        continue;
      }
      const existentesNoAlvo = [...ativos.values()].filter((existente) =>
        existente.effectKey === evento.effectKey
        && existente.targetActorId === evento.targetActorId
        && existente.targetCharacterId === evento.targetCharacterId
        && existente.expiresAtRoundExclusive > evento.rodada,
      );
      if (evento.politicaAcumulo === "rejeitar" && existentesNoAlvo.length > 0) {
        invalidos.push("efeito_ja_ativo_politica_rejeitar");
        continue;
      }
      if (evento.politicaAcumulo === "acumular" && existentesNoAlvo.length >= evento.maxStacks) {
        invalidos.push("efeito_limite_stacks");
        continue;
      }
      if (evento.politicaAcumulo === "renovar" && existentesNoAlvo.length > 0) {
        invalidos.push("renovacao_deve_preservar_effect_id");
        continue;
      }
      if (evento.politicaAcumulo === "substituir" && existentesNoAlvo.length > 0) {
        invalidos.push("substituicao_sem_encerramento_anterior");
        continue;
      }
      ativos.set(evento.effectId, { ...evento, evento: "aplicado", inicioRodada: evento.rodada, inicioEm: evento.em });
      continue;
    }
    if (evento.evento === "resistido") {
      if (ativo) invalidos.push("efeito_resistido_ja_ativo");
      continue;
    }
    if (!ativo || ativo.effectKey !== evento.effectKey
      || ativo.poderKey !== evento.poderKey
      || ativo.categoria !== evento.categoria
      || ativo.magnitude !== evento.magnitude
      || ativo.unidade !== evento.unidade
      || ativo.duracaoRodadas !== evento.duracaoRodadas
      || ativo.politicaAcumulo !== evento.politicaAcumulo
      || ativo.maxStacks !== evento.maxStacks
      || ativo.modificadorD10 !== evento.modificadorD10
      || ativo.poderNome !== evento.poderNome
      || ativo.targetActorId !== evento.targetActorId
      || ativo.targetCharacterId !== evento.targetCharacterId
      || ativo.sourceActorId !== evento.sourceActorId
      || ativo.sourceCharacterId !== evento.sourceCharacterId) {
      invalidos.push("transicao_efeito_sem_estado_ativo");
      continue;
    }
    if (evento.evento === "renovado") {
      if (evento.politicaAcumulo !== "renovar"
        || evento.rodada < ativo.rodada
        || evento.expiresAtRoundExclusive <= ativo.expiresAtRoundExclusive) {
        invalidos.push("renovacao_efeito_invalida");
        continue;
      }
      ativos.set(evento.effectId, { ...evento, evento: "renovado", inicioRodada: ativo.inicioRodada, inicioEm: ativo.inicioEm });
      continue;
    }
    if (evento.evento === "removido" || evento.evento === "expirado") {
      if (evento.expiresAtRoundExclusive !== ativo.expiresAtRoundExclusive) {
        invalidos.push("transicao_efeito_expiracao_divergente");
        continue;
      }
      if (evento.evento === "expirado" && evento.rodada !== ativo.expiresAtRoundExclusive) {
        invalidos.push("expiracao_efeito_antecipada");
        continue;
      }
      ativos.delete(evento.effectId);
    }
  }

  if ([...ativos.values()].some((ativo) => ativo.expiresAtRoundExclusive <= rodadaAtual)) {
    invalidos.push("expiracao_efeito_ausente");
  }
  return {
    ativos: [...ativos.values()]
      .filter((efeito) => efeito.expiresAtRoundExclusive > rodadaAtual)
      .sort((a, b) => a.effectId.localeCompare(b.effectId)),
    invalidos,
  };
}

/**
 * Emite eventos de expiração determinísticos no início de uma rodada.
 * O requestId é estável por efeito/rodada, tornando o append idempotente.
 */
export function eventosExpiracaoEfeitosXp(
  ativos: readonly EfeitoAtivoXp[],
  novaRodada: number,
  em: string,
): EventoEfeitoXp[] {
  if (!Number.isSafeInteger(novaRodada) || novaRodada < 1) throw new Error("efeitos_rodada_invalida");
  const instante = new Date(em);
  if (!Number.isFinite(instante.getTime()) || instante.toISOString() !== em) throw new Error("efeitos_instante_invalido");
  return ativos
    .filter((efeito) => efeito.expiresAtRoundExclusive <= novaRodada)
    .map((efeito) => {
      const { evento: _evento, inicioRodada: _inicioRodada, inicioEm: _inicioEm, ...dadosAtivos } = efeito;
      return eventoEfeitoXpSchema.parse({
      ...dadosAtivos,
      evento: "expirado",
      requestId: "efeito-expira:" + efeito.effectId + ":" + novaRodada,
      solicitacaoHash: createHash("sha256").update(JSON.stringify({
        evento: "expirado", effectId: efeito.effectId, rodada: novaRodada,
      })).digest("hex"),
      rodada: novaRodada,
      em,
      motivo: "Duração definida no ruleset encerrada no início da rodada.",
    });
    });
}

/** Limite comum do resolvedor D10; efeitos nunca ultrapassam este teto. */
export const LIMITE_POOL_D10_EFEITOS = 30;

/** Soma bônus/penalidades dos efeitos ativos sobre uma ficha na rodada atual. */
export function calcularModificadorEfeitosD10(
  ativos: readonly EfeitoAtivoXp[],
  targetCharacterId: string,
  rodadaAtual: number,
  acaoCriadaEm: string,
): number {
  const instanteAcao = new Date(acaoCriadaEm);
  if (!targetCharacterId.trim() || !Number.isSafeInteger(rodadaAtual) || rodadaAtual < 1
    || !Number.isFinite(instanteAcao.getTime())) {
    throw new Error("contexto_modificador_efeito_d10_invalido");
  }
  let total = 0;
  for (const efeito of ativos) {
    const instanteAplicacao = new Date(efeito.inicioEm);
    if (efeito.targetCharacterId !== targetCharacterId
      || efeito.expiresAtRoundExclusive <= rodadaAtual
      || !efeito.modificadorD10
      || !Number.isFinite(instanteAplicacao.getTime())
      || instanteAplicacao.getTime() >= instanteAcao.getTime()) continue;
    if (efeito.unidade !== "dados_d10" || !Number.isSafeInteger(efeito.magnitude)
      || efeito.magnitude <= 0) throw new Error("modificador_efeito_d10_invalido");
    total += efeito.modificadorD10 === "bonus_dados" ? efeito.magnitude : -efeito.magnitude;
    if (!Number.isSafeInteger(total)) throw new Error("modificador_efeito_d10_fora_do_intervalo");
  }
  return total;
}

/** Aplica o modificador respeitando o piso zero e o teto de 30 dados do D10. */
export function aplicarModificadorEfeitosD10AoPool(
  poolBase: number,
  modificadorSolicitado: number,
): { dadosFinais: number; modificadorAplicado: number } {
  if (!Number.isSafeInteger(poolBase) || poolBase < 0 || poolBase > LIMITE_POOL_D10_EFEITOS
    || !Number.isSafeInteger(modificadorSolicitado)) {
    throw new Error("pool_modificador_d10_invalido");
  }
  const dadosFinais = Math.min(LIMITE_POOL_D10_EFEITOS,
    Math.max(0, poolBase + modificadorSolicitado));
  return { dadosFinais, modificadorAplicado: dadosFinais - poolBase };
}

/**
 * Soma magnitude × rodadas efetivamente alcançadas no encontro. Unidades são
 * homogêneas por categoria (validado no catálogo); resistido nunca pontua.
 */
export function resumirContribuicaoEfeitosXp(
  eventos: readonly unknown[],
  rodadaFinal: number,
): Map<string, { controle: number; suporte: number }> {
  if (!Number.isSafeInteger(rodadaFinal) || rodadaFinal < 1) throw new Error("efeitos_rodada_invalida");
  const estadoValidado = projetarEfeitosXp(eventos, rodadaFinal);
  if (estadoValidado.invalidos.length) throw new Error(estadoValidado.invalidos[0]);
  const porId = new Map<string, EventoEfeitoXp>();
  const encerrados = new Map<string, { rodada: number; evento: "removido" | "expirado" }>();
  const aplicacoes: EventoEfeitoXp[] = [];
  const seenRequests = new Set<string>();
  for (const bruto of eventos) {
    const parsed = eventoEfeitoXpSchema.safeParse(bruto);
    if (!parsed.success) throw new Error("evento_efeito_invalido");
    const evento = parsed.data;
    if (seenRequests.has(evento.requestId)) throw new Error("evento_efeito_request_duplicado");
    seenRequests.add(evento.requestId);
    if (evento.evento === "resistido") continue;
    if (evento.evento === "aplicado") {
      if (porId.has(evento.effectId)) throw new Error("efeito_ja_ativo");
      porId.set(evento.effectId, evento);
      aplicacoes.push(evento);
    } else if (evento.evento === "renovado") {
      if (!porId.has(evento.effectId)) throw new Error("transicao_efeito_sem_estado_ativo");
      porId.set(evento.effectId, evento);
    } else {
      if (!porId.has(evento.effectId)) throw new Error("transicao_efeito_sem_estado_ativo");
      encerrados.set(evento.effectId, { rodada: evento.rodada, evento: evento.evento });
      porId.delete(evento.effectId);
    }
  }
  const porPersonagem = new Map<string, { controle: number; suporte: number }>();
  // O XP usa a primeira ocorrência canônica por alvo/categoria/rodada.
  // Stacks e efeitos diferentes sobrepostos não fabricam contribuição
  // duplicada; o primeiro evento do ledger recebe cada rodada ainda livre.
  const primeiraOcorrenciaPorAlvoRodada = new Map<
    string,
    Map<number, { sourceCharacterId: string; magnitude: number }>
  >();
  for (const evento of aplicacoes) {
    if (evento.categoria !== "controle" && evento.categoria !== "suporte") continue;
    const ultimo = porId.get(evento.effectId);
    const fim = encerrados.get(evento.effectId);
    const expiresAt = ultimo?.expiresAtRoundExclusive ?? evento.expiresAtRoundExclusive;
    const fimExclusivo = fim
      ? (fim.evento === "expirado" ? fim.rodada : fim.rodada + 1)
      : Math.min(rodadaFinal + 1, expiresAt);
    const fimLimitado = Math.min(rodadaFinal + 1, fimExclusivo);
    if (fimLimitado <= evento.rodada) continue;

    const chave = JSON.stringify([evento.targetCharacterId, evento.categoria]);
    const porRodada = primeiraOcorrenciaPorAlvoRodada.get(chave) ?? new Map<
      number, { sourceCharacterId: string; magnitude: number }
    >();
    for (let rodada = evento.rodada; rodada < fimLimitado; rodada++) {
      if (!porRodada.has(rodada)) {
        porRodada.set(rodada, {
          sourceCharacterId: evento.sourceCharacterId,
          magnitude: evento.magnitude,
        });
      }
    }
    primeiraOcorrenciaPorAlvoRodada.set(chave, porRodada);
  }

  for (const [chave, porRodada] of primeiraOcorrenciaPorAlvoRodada) {
    const [, categoria] = JSON.parse(chave) as [string, "controle" | "suporte"];
    for (const contribuicao of porRodada.values()) {
      const metrica = porPersonagem.get(contribuicao.sourceCharacterId)
        ?? { controle: 0, suporte: 0 };
      metrica[categoria] += contribuicao.magnitude;
      porPersonagem.set(contribuicao.sourceCharacterId, metrica);
    }
  }
  return porPersonagem;
}

/** Hash canônico de payload para eventos gravados em combat_encounter_actions. */
export function hashEventoEfeitoXp(payload: unknown): string {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}
