import { createHash } from "node:crypto";

export type CategoriaEfeitoCombate = "controle" | "suporte";
export type PoliticaAcumulacaoEfeito = "acumular" | "substituir" | "renovar" | "rejeitar";
export type TipoEventoEfeitoCombate = "aplicado" | "renovado" | "removido" | "expirado" | "resistido";

export interface EfeitoAplicadoCombate {
  tipoEvento: "aplicado";
  requestId: string;
  effectId: string;
  effectKey: string;
  categoria: CategoriaEfeitoCombate;
  unidade: string;
  magnitude: number;
  magnitudeReferenciaXp: number;
  encontroId: string;
  sourceActorId: string;
  sourceCharacterId: string;
  sourceActionRequestId: string;
  sourceRuleKey: string;
  targetCharacterId: string;
  rodada: number;
  expiresAtRound: number;
  politicaAcumulacao: PoliticaAcumulacaoEfeito;
  justificativa: string;
}

export interface EfeitoRenovadoCombate {
  tipoEvento: "renovado";
  requestId: string;
  effectId: string;
  rodada: number;
  expiresAtRound: number;
  magnitude: number;
  justificativa: string;
}

export interface EfeitoEncerradoCombate {
  tipoEvento: "removido" | "expirado" | "resistido";
  requestId: string;
  effectId: string;
  rodada: number;
  justificativa: string;
}

export type EventoEfeitoCombate =
  | EfeitoAplicadoCombate
  | EfeitoRenovadoCombate
  | EfeitoEncerradoCombate;

export interface LinhaEventoEfeitoPersistida {
  sequence: number;
  requestId: string;
  payloadHash: string;
  payload: unknown;
}

export interface EfeitoAtivoCombate extends EfeitoAplicadoCombate {
  expiresAtRound: number;
  magnitude: number;
  rodadaUltimaRenovacao: number;
}

export interface IntervaloEfeitoCombate {
  effectId: string;
  effectKey: string;
  categoria: CategoriaEfeitoCombate;
  unidade: string;
  magnitude: number;
  magnitudeReferenciaXp: number;
  targetCharacterId: string;
  sourceCharacterId: string;
  inicioRodada: number;
  fimExclusivoRodada: number;
}

export interface ResultadoReplayEfeitos {
  completo: boolean;
  motivo: string | null;
  ativos: EfeitoAtivoCombate[];
  intervalos: IntervaloEfeitoCombate[];
  eventosProcessados: number;
}

const objeto = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === "object" && !Array.isArray(v)
    ? v as Record<string, unknown> : null;

const texto = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const inteiroPositivo = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0;
const numeroFinito = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function hashPayload(payload: unknown): string {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

function parseEventoEfeito(value: unknown): EventoEfeitoCombate | null {
  const p = objeto(value);
  if (!p || !texto(p.requestId) || !texto(p.effectId)
    || !inteiroPositivo(p.rodada) || !texto(p.justificativa)
    || p.justificativa.length > 2000) return null;

  if (p.tipoEvento === "aplicado") {
    if (!texto(p.effectKey) || !["controle", "suporte"].includes(String(p.categoria))
      || !texto(p.unidade) || !numeroFinito(p.magnitude)
      || !numeroFinito(p.magnitudeReferenciaXp) || p.magnitudeReferenciaXp <= 0
      || !texto(p.encontroId) || !texto(p.sourceActorId)
      || !texto(p.sourceCharacterId) || !texto(p.sourceActionRequestId)
      || !texto(p.sourceRuleKey) || !texto(p.targetCharacterId)
      || !inteiroPositivo(p.expiresAtRound) || p.expiresAtRound <= p.rodada
      || !["acumular", "substituir", "renovar", "rejeitar"].includes(String(p.politicaAcumulacao))) {
      return null;
    }
    return p as unknown as EfeitoAplicadoCombate;
  }

  if (p.tipoEvento === "renovado") {
    if (!inteiroPositivo(p.expiresAtRound) || p.expiresAtRound <= p.rodada
      || !numeroFinito(p.magnitude)) return null;
    return p as unknown as EfeitoRenovadoCombate;
  }

  if (p.tipoEvento === "removido" || p.tipoEvento === "expirado" || p.tipoEvento === "resistido") {
    return p as unknown as EfeitoEncerradoCombate;
  }
  return null;
}

/**
 * Reproduz a linha temporal a partir da trilha append-only.
 * Qualquer buraco de sequência, requestId repetido, hash divergente ou
 * transição inválida invalida o conjunto inteiro: nenhum efeito parcial
 * pode alimentar cálculo de XP.
 */
export function reproduzirLinhaTemporalEfeitos(
  linhas: readonly LinhaEventoEfeitoPersistida[],
  encontroId: string,
): ResultadoReplayEfeitos {
  const ativos = new Map<string, EfeitoAtivoCombate>();
  const intervalos: IntervaloEfeitoCombate[] = [];
  const requests = new Set<string>();

  const falhar = (motivo: string): ResultadoReplayEfeitos => ({
    completo: false, motivo, ativos: [], intervalos: [], eventosProcessados: 0,
  });

  const ordenadas = [...linhas].sort((a, b) => a.sequence - b.sequence);
  for (let i = 0; i < ordenadas.length; i++) {
    const linha = ordenadas[i]!;
    if (linha.sequence !== i || !texto(linha.requestId) || requests.has(linha.requestId)
      || linha.payloadHash !== hashPayload(linha.payload)) {
      return falhar("trilha_hash_sequencia_ou_request_id_invalido");
    }
    const evento = parseEventoEfeito(linha.payload);
    if (!evento || evento.requestId !== linha.requestId) return falhar("evento_efeito_invalido");
    requests.add(linha.requestId);

    if (evento.tipoEvento === "aplicado") {
      if (evento.encontroId !== encontroId || ativos.has(evento.effectId)
        || intervalos.some((intervalo) => intervalo.effectId === evento.effectId)) {
        return falhar("aplicacao_duplicada_ou_encontro_divergente");
      }
      ativos.set(evento.effectId, { ...evento, rodadaUltimaRenovacao: evento.rodada });
      continue;
    }

    const ativo = ativos.get(evento.effectId);
    if (!ativo) return falhar("transicao_sem_efeito_ativo");

    if (evento.tipoEvento === "renovado") {
      if (evento.rodada < ativo.rodadaUltimaRenovacao
        || evento.expiresAtRound <= evento.rodada) return falhar("renovacao_temporal_invalida");
      if (evento.rodada > ativo.rodadaUltimaRenovacao) {
        intervalos.push({
          effectId: ativo.effectId,
          effectKey: ativo.effectKey,
          categoria: ativo.categoria,
          unidade: ativo.unidade,
          magnitude: ativo.magnitude,
          magnitudeReferenciaXp: ativo.magnitudeReferenciaXp,
          targetCharacterId: ativo.targetCharacterId,
          sourceCharacterId: ativo.sourceCharacterId,
          inicioRodada: ativo.rodadaUltimaRenovacao,
          fimExclusivoRodada: Math.min(evento.rodada, ativo.expiresAtRound),
        });
      }
      ativos.set(evento.effectId, {
        ...ativo,
        magnitude: evento.magnitude,
        expiresAtRound: evento.expiresAtRound,
        rodadaUltimaRenovacao: evento.rodada,
      });
      continue;
    }

    if (evento.rodada < ativo.rodadaUltimaRenovacao) return falhar("encerramento_temporal_invalido");
    intervalos.push({
      effectId: ativo.effectId,
      effectKey: ativo.effectKey,
      categoria: ativo.categoria,
      unidade: ativo.unidade,
      magnitude: ativo.magnitude,
      magnitudeReferenciaXp: ativo.magnitudeReferenciaXp,
      targetCharacterId: ativo.targetCharacterId,
      sourceCharacterId: ativo.sourceCharacterId,
      inicioRodada: ativo.rodadaUltimaRenovacao,
      fimExclusivoRodada: Math.min(evento.rodada, ativo.expiresAtRound),
    });
    ativos.delete(evento.effectId);
  }

  return {
    completo: true,
    motivo: null,
    ativos: [...ativos.values()].sort((a, b) => a.effectId.localeCompare(b.effectId)),
    intervalos,
    eventosProcessados: ordenadas.length,
  };
}

/** Gera eventos de expiração determinísticos para o início da rodada. */
export function efeitosQueDevemExpirar(
  ativos: readonly EfeitoAtivoCombate[],
  rodadaAtual: number,
): EfeitoEncerradoCombate[] {
  if (!inteiroPositivo(rodadaAtual)) throw new Error("rodada_efeito_invalida");
  return ativos
    .filter((efeito) => efeito.expiresAtRound <= rodadaAtual)
    .sort((a, b) => a.effectId.localeCompare(b.effectId))
    .map((efeito) => ({
      tipoEvento: "expirado" as const,
      requestId: "efeito:expirar:" + efeito.effectId + ":" + rodadaAtual,
      effectId: efeito.effectId,
      rodada: rodadaAtual,
      justificativa: "Expiração determinística ao iniciar a rodada " + rodadaAtual,
    }));
}

/**
 * Converte duração e magnitude apenas para efeitos cujo próprio ruleset
 * declarou escala de referência. A unidade é normalizada pelo template
 * individual, não comparada numericamente com unidades diferentes.
 */
export function calcularExposicaoEfeitos(
  replay: ResultadoReplayEfeitos,
  ultimaRodadaIncluida: number,
): Array<{
  characterId: string;
  categoria: CategoriaEfeitoCombate;
  exposicao: number;
  alvosDistintos: number;
}> {
  if (!replay.completo) throw new Error(replay.motivo ?? "trilha_efeitos_incompleta");
  if (!Number.isSafeInteger(ultimaRodadaIncluida) || ultimaRodadaIncluida < 1) {
    throw new Error("rodada_exposicao_invalida");
  }

  const intervalos = [...replay.intervalos];
  for (const ativo of replay.ativos) {
    intervalos.push({
      effectId: ativo.effectId,
      effectKey: ativo.effectKey,
      categoria: ativo.categoria,
      unidade: ativo.unidade,
      magnitude: ativo.magnitude,
      magnitudeReferenciaXp: ativo.magnitudeReferenciaXp,
      targetCharacterId: ativo.targetCharacterId,
      sourceCharacterId: ativo.sourceCharacterId,
      inicioRodada: ativo.rodadaUltimaRenovacao,
      fimExclusivoRodada: Math.min(ativo.expiresAtRound, ultimaRodadaIncluida + 1),
    });
  }

  const porChave = new Map<string, { characterId: string; categoria: CategoriaEfeitoCombate; exposicao: number; alvos: Set<string> }>();
  for (const intervalo of intervalos) {
    const fim = Math.min(intervalo.fimExclusivoRodada, ultimaRodadaIncluida + 1);
    const rodadas = Math.max(0, fim - intervalo.inicioRodada);
    if (!rodadas) continue;
    const exposicao = rodadas * Math.abs(intervalo.magnitude) / intervalo.magnitudeReferenciaXp;
    if (!Number.isFinite(exposicao) || exposicao < 0) throw new Error("exposicao_efeito_invalida");
    const chave = intervalo.categoria + ":" + intervalo.targetCharacterId;
    const atual = porChave.get(chave) ?? {
      characterId: intervalo.targetCharacterId,
      categoria: intervalo.categoria,
      exposicao: 0,
      alvos: new Set<string>(),
    };
    atual.exposicao += exposicao;
    atual.alvos.add(intervalo.targetCharacterId);
    porChave.set(chave, atual);
  }

  return [...porChave.values()]
    .map((valor) => ({
      characterId: valor.characterId,
      categoria: valor.categoria,
      exposicao: valor.exposicao,
      alvosDistintos: valor.alvos.size,
    }))
    .sort((a, b) => a.characterId.localeCompare(b.characterId) || a.categoria.localeCompare(b.categoria));
}
