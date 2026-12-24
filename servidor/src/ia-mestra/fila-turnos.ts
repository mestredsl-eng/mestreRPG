import { and, asc, eq, gte, gt, inArray, isNotNull, isNull, lte, or } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { iaMestreSessionConfigs, iaMestreTurnJobs, sessions } from "../db/schema.js";
import type { SaidaTurnoMestreIA } from "./runtime.js";

export class ErroTurnoMestreIAObsoleto extends Error {
  constructor(public readonly codigo: string) {
    super(codigo);
    this.name = "ErroTurnoMestreIAObsoleto";
  }
}

export type StatusJobTurnoMestreIA = "pendente" | "processando" | "concluido" | "falhou" | "cancelado";
export type ResultadoPersistidoTurnoMestreIA = {
  contextFingerprint: string;
  output: {
    mensagensPublicas: { tipo: "narracao" | "dialogo_npc"; npcId: string | null; conteudo: string }[];
    perguntaAosJogadores: string | null;
    solicitacoesDeTeste: SaidaTurnoMestreIA["solicitacoesDeTeste"];
    notaPrivadaMestre: string | null;
    resumoContinuidade: string;
  };
  identificadores?: {
    personagemIdPorAlias?: Record<string, string>;
    npcIdPorAlias?: Record<string, string>;
    campoIdPorAlias?: Record<string, Record<string, string>>;
  };
  model?: string;
  promptTokens?: number | null;
  completionTokens?: number | null;
};
export type JobTurnoMestreIA = typeof iaMestreTurnJobs.$inferSelect;

const db = getDb();

function normalizarAgora(value?: Date): Date {
  const now = value ?? new Date();
  if (!Number.isFinite(now.getTime())) throw new TypeError("Data inválida para a fila da IA Mestra.");
  return now;
}

/**
 * Claim serial por sessão. A transação SQLite é curta e nunca contém I/O
 * externo. Jobs anteriores em backoff bloqueiam os posteriores da mesma sessão.
 */
export function reivindicarProximoTurnoMestreIA(input: {
  workerId: string;
  agora?: Date;
  leaseMs: number;
}): JobTurnoMestreIA | null {
  const workerId = input.workerId.trim();
  if (!workerId || workerId.length > 120) throw new TypeError("workerId inválido.");
  const agora = normalizarAgora(input.agora);
  const leaseMs = Math.min(5 * 60_000, Math.max(1_000, Math.trunc(input.leaseMs)));
  return db.transaction((tx) => {
    const candidatos = tx.select().from(iaMestreTurnJobs).where(and(
      lte(iaMestreTurnJobs.availableAt, agora),
      or(
        eq(iaMestreTurnJobs.status, "pendente"),
        and(
          eq(iaMestreTurnJobs.status, "processando"),
          or(isNull(iaMestreTurnJobs.leaseExpiresAt), lte(iaMestreTurnJobs.leaseExpiresAt, agora)),
        ),
      ),
    )).orderBy(asc(iaMestreTurnJobs.createdAt), asc(iaMestreTurnJobs.id)).all();

    for (const candidate of candidatos) {
      const config = tx.select({ status: iaMestreSessionConfigs.status })
        .from(iaMestreSessionConfigs)
        .where(eq(iaMestreSessionConfigs.sessionId, candidate.sessionId))
        .get();
      const sessao = tx.select({ status: sessions.status }).from(sessions)
        .where(eq(sessions.id, candidate.sessionId)).get();
      if (!sessao || sessao.status === "encerrada") {
        tx.update(iaMestreTurnJobs).set({
          status: "cancelado", leaseOwner: null, leaseExpiresAt: null,
          errorCode: "sessao_encerrada", updatedAt: agora,
        }).where(and(
          eq(iaMestreTurnJobs.id, candidate.id),
          inArray(iaMestreTurnJobs.status, ["pendente", "processando"]),
        )).run();
        continue;
      }
      if (sessao.status !== "ativa") continue;

      if (!config || config.status === "encerrada") {
        tx.update(iaMestreTurnJobs).set({
          status: "cancelado",
          leaseOwner: null,
          leaseExpiresAt: null,
          errorCode: "autonomia_encerrada",
          updatedAt: agora,
        }).where(and(
          eq(iaMestreTurnJobs.id, candidate.id),
          inArray(iaMestreTurnJobs.status, ["pendente", "processando"]),
        )).run();
        continue;
      }
      if (config.status !== "ativa") continue;

      const anteriores = tx.select({
        id: iaMestreTurnJobs.id,
        createdAt: iaMestreTurnJobs.createdAt,
      }).from(iaMestreTurnJobs).where(and(
        eq(iaMestreTurnJobs.sessionId, candidate.sessionId),
        inArray(iaMestreTurnJobs.status, ["pendente", "processando"]),
      )).orderBy(asc(iaMestreTurnJobs.createdAt), asc(iaMestreTurnJobs.id)).all();
      if (anteriores[0]?.id !== candidate.id) continue;

      const changed = tx.update(iaMestreTurnJobs).set({
        status: "processando",
        attemptCount: candidate.attemptCount + 1,
        leaseOwner: workerId,
        leaseExpiresAt: new Date(agora.getTime() + leaseMs),
        updatedAt: agora,
      }).where(and(
        eq(iaMestreTurnJobs.id, candidate.id),
        or(
          eq(iaMestreTurnJobs.status, "pendente"),
          and(
            eq(iaMestreTurnJobs.status, "processando"),
            or(isNull(iaMestreTurnJobs.leaseExpiresAt), lte(iaMestreTurnJobs.leaseExpiresAt, agora)),
          ),
        ),
      )).run();
      if (changed.changes !== 1) continue;
      return tx.select().from(iaMestreTurnJobs).where(eq(iaMestreTurnJobs.id, candidate.id)).get() ?? null;
    }
    return null;
  });
}

/** Renova somente um lease ainda pertencente ao worker atual. */
export function renovarLeaseTurnoMestreIA(input: {
  jobId: string;
  workerId: string;
  agora?: Date;
  leaseMs: number;
}): boolean {
  const agora = normalizarAgora(input.agora);
  const leaseMs = Math.min(5 * 60_000, Math.max(1_000, Math.trunc(input.leaseMs)));
  const changed = db.update(iaMestreTurnJobs).set({
    leaseExpiresAt: new Date(agora.getTime() + leaseMs),
    updatedAt: agora,
  }).where(and(
    eq(iaMestreTurnJobs.id, input.jobId),
    eq(iaMestreTurnJobs.status, "processando"),
    eq(iaMestreTurnJobs.leaseOwner, input.workerId),
    gt(iaMestreTurnJobs.leaseExpiresAt, agora),
  )).run();
  return changed.changes === 1;
}

/**
 * Reserva atomicamente uma chamada externa ao provedor dentro da cota móvel
 * da campanha. A transação SQLite serializa workers de sessões diferentes;
 * retries que reutilizam resultJson não precisam reservar novamente.
 */
export function reservarChamadaProvedorTurnoMestreIA(input: {
  jobId: string;
  workerId: string;
  limite: number;
  agora?: Date;
}): { reservada: boolean; retryAfterMs: number } {
  const agora = normalizarAgora(input.agora);
  const limite = Math.min(120, Math.max(1, Math.trunc(input.limite)));
  const inicioJanela = new Date(agora.getTime() - 60 * 60 * 1000);
  return db.transaction((tx) => {
    const job = tx.select().from(iaMestreTurnJobs).where(and(
      eq(iaMestreTurnJobs.id, input.jobId),
      eq(iaMestreTurnJobs.status, "processando"),
      eq(iaMestreTurnJobs.leaseOwner, input.workerId),
      gt(iaMestreTurnJobs.leaseExpiresAt, agora),
    )).get();
    if (!job) throw new ErroTurnoMestreIAObsoleto("lease_obsoleto");

    const tentativasRecentes = tx.select({
      providerCallCount: iaMestreTurnJobs.providerCallCount,
      lastProviderCallAt: iaMestreTurnJobs.lastProviderCallAt,
    }).from(iaMestreTurnJobs).where(and(
      eq(iaMestreTurnJobs.campaignId, job.campaignId),
      gte(iaMestreTurnJobs.lastProviderCallAt, inicioJanela),
    )).all();
    const utilizadas = tentativasRecentes.reduce((total, item) => total + item.providerCallCount, 0);
    if (utilizadas >= limite) {
      const maisAntiga = tentativasRecentes.reduce<Date | null>((maisAntiga, item) => {
        const data = item.lastProviderCallAt;
        return data && (!maisAntiga || data.getTime() < maisAntiga.getTime()) ? data : maisAntiga;
      }, null);
      const retryAfterMs = maisAntiga
        ? Math.max(1_000, maisAntiga.getTime() + 60 * 60 * 1000 - agora.getTime() + 1_000)
        : 60_000;
      return { reservada: false, retryAfterMs: Math.min(60 * 60 * 1000, retryAfterMs) };
    }

    const changed = tx.update(iaMestreTurnJobs).set({
      providerCallCount: job.providerCallCount + 1,
      lastProviderCallAt: agora,
      updatedAt: agora,
    }).where(and(
      eq(iaMestreTurnJobs.id, input.jobId),
      eq(iaMestreTurnJobs.status, "processando"),
      eq(iaMestreTurnJobs.leaseOwner, input.workerId),
      gt(iaMestreTurnJobs.leaseExpiresAt, agora),
    )).run();
    if (changed.changes !== 1) throw new ErroTurnoMestreIAObsoleto("lease_obsoleto");
    return { reservada: true, retryAfterMs: 0 };
  });
}

/**
 * Persiste a decisão antes de publicar. Se o lease expirou ou foi reivindicado
 * por outro worker, a gravação é recusada; o próximo worker reutiliza resultJson.
 */
export function persistirSaidaTurnoMestreIA(input: {
  jobId: string;
  workerId: string;
  resultado: ResultadoPersistidoTurnoMestreIA;
  agora?: Date;
}): boolean {
  const agora = normalizarAgora(input.agora);
  const changed = db.update(iaMestreTurnJobs).set({
    resultJson: input.resultado,
    updatedAt: agora,
  }).where(and(
    eq(iaMestreTurnJobs.id, input.jobId),
    eq(iaMestreTurnJobs.status, "processando"),
    eq(iaMestreTurnJobs.leaseOwner, input.workerId),
    gt(iaMestreTurnJobs.leaseExpiresAt, agora),
    isNull(iaMestreTurnJobs.resultJson),
  )).run();
  return changed.changes === 1;
}

export function resetarSaidaTurnoMestreIA(input: {
  jobId: string;
  workerId: string;
  codigo: string;
  agora?: Date;
  atrasoMs?: number;
}): boolean {
  const agora = normalizarAgora(input.agora);
  const atrasoMs = Math.min(60_000, Math.max(0, Math.trunc(input.atrasoMs ?? 0)));
  const changed = db.update(iaMestreTurnJobs).set({
    status: "pendente",
    availableAt: new Date(agora.getTime() + atrasoMs),
    leaseOwner: null,
    leaseExpiresAt: null,
    resultJson: null,
    errorCode: input.codigo.slice(0, 80),
    updatedAt: agora,
  }).where(and(
    eq(iaMestreTurnJobs.id, input.jobId),
    eq(iaMestreTurnJobs.status, "processando"),
    eq(iaMestreTurnJobs.leaseOwner, input.workerId),
    gt(iaMestreTurnJobs.leaseExpiresAt, agora),
    isNotNull(iaMestreTurnJobs.resultJson),
  )).run();
  return changed.changes === 1;
}

export function concluirTurnoMestreIA(input: {
  jobId: string;
  workerId: string;
  agora?: Date;
}): boolean {
  const agora = normalizarAgora(input.agora);
  const changed = db.update(iaMestreTurnJobs).set({
    status: "concluido",
    leaseOwner: null,
    leaseExpiresAt: null,
    errorCode: null,
    completedAt: agora,
    updatedAt: agora,
  }).where(and(
    eq(iaMestreTurnJobs.id, input.jobId),
    eq(iaMestreTurnJobs.status, "processando"),
    eq(iaMestreTurnJobs.leaseOwner, input.workerId),
    gt(iaMestreTurnJobs.leaseExpiresAt, agora),
    isNotNull(iaMestreTurnJobs.resultJson),
    // Não finalizar antes da decisão ser durável.
    // O resultado nulo é reservado somente a cancelamentos/falhas.
  )).run();
  return changed.changes === 1;
}

export function adiarTurnoMestreIA(input: {
  jobId: string;
  workerId: string;
  codigo: string;
  agora?: Date;
  atrasoMs: number;
}): boolean {
  const agora = normalizarAgora(input.agora);
  const atrasoMs = Math.min(15 * 60_000, Math.max(1_000, Math.trunc(input.atrasoMs)));
  const changed = db.update(iaMestreTurnJobs).set({
    status: "pendente",
    availableAt: new Date(agora.getTime() + atrasoMs),
    leaseOwner: null,
    leaseExpiresAt: null,
    errorCode: input.codigo.slice(0, 80),
    updatedAt: agora,
  }).where(and(
    eq(iaMestreTurnJobs.id, input.jobId),
    eq(iaMestreTurnJobs.status, "processando"),
    eq(iaMestreTurnJobs.leaseOwner, input.workerId),
    gt(iaMestreTurnJobs.leaseExpiresAt, agora),
  )).run();
  return changed.changes === 1;
}

export function falharTurnoMestreIA(input: {
  jobId: string;
  workerId: string;
  codigo: string;
  agora?: Date;
}): boolean {
  const agora = normalizarAgora(input.agora);
  const changed = db.update(iaMestreTurnJobs).set({
    status: "falhou",
    leaseOwner: null,
    leaseExpiresAt: null,
    errorCode: input.codigo.slice(0, 80),
    updatedAt: agora,
  }).where(and(
    eq(iaMestreTurnJobs.id, input.jobId),
    eq(iaMestreTurnJobs.status, "processando"),
    eq(iaMestreTurnJobs.leaseOwner, input.workerId),
    gt(iaMestreTurnJobs.leaseExpiresAt, agora),
  )).run();
  return changed.changes === 1;
}

export function cancelarTurnoMestreIA(input: {
  jobId: string;
  workerId: string;
  codigo: string;
  agora?: Date;
}): boolean {
  const agora = normalizarAgora(input.agora);
  const changed = db.update(iaMestreTurnJobs).set({
    status: "cancelado",
    leaseOwner: null,
    leaseExpiresAt: null,
    errorCode: input.codigo.slice(0, 80),
    updatedAt: agora,
  }).where(and(
    eq(iaMestreTurnJobs.id, input.jobId),
    eq(iaMestreTurnJobs.status, "processando"),
    eq(iaMestreTurnJobs.leaseOwner, input.workerId),
    gt(iaMestreTurnJobs.leaseExpiresAt, agora),
  )).run();
  return changed.changes === 1;
}

export function cancelarJobsPendentesMestreIA(sessionId: string, agora = new Date()): number {
  const changed = db.update(iaMestreTurnJobs).set({
    status: "cancelado",
    leaseOwner: null,
    leaseExpiresAt: null,
    errorCode: "autonomia_encerrada",
    updatedAt: agora,
  }).where(and(
    eq(iaMestreTurnJobs.sessionId, sessionId),
    inArray(iaMestreTurnJobs.status, ["pendente", "processando"]),
  )).run();
  return changed.changes;
}
