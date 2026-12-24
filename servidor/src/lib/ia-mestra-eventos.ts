import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { chatMessages, iaMestreSessionConfigs, iaMestreTurnJobs, memberships, sessions } from "../db/schema.js";

const db = getDb();
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type EventoPublicoMestreIA =
  | "encontro_iniciado"
  | "iniciativa_redefinida"
  | "turno_atualizado"
  | "encontro_encerrado"
  | "turnos_encerrados"
  | "ataque_sucesso"
  | "ataque_sem_sucesso"
  | "turnos_iniciados"
  | "iniciativa_definida"
  | "turno_avancado"
  | "turno_anterior_restaurado"
  | "turno_pulado"
  | "ordem_turnos_atualizada";

const RESUMOS_PUBLICOS: Record<EventoPublicoMestreIA, string> = {
  encontro_iniciado: "EVENTO_PUBLICO_COMBATE: encontro iniciado.",
  iniciativa_redefinida: "EVENTO_PUBLICO_COMBATE: iniciativa redefinida.",
  turno_atualizado: "EVENTO_PUBLICO_COMBATE: turno atualizado.",
  encontro_encerrado: "EVENTO_PUBLICO_COMBATE: encontro encerrado.",
  turnos_encerrados: "EVENTO_PUBLICO_COMBATE: sequência de turnos encerrada.",
  ataque_sucesso: "EVENTO_PUBLICO_COMBATE: ataque bem-sucedido.",
  ataque_sem_sucesso: "EVENTO_PUBLICO_COMBATE: ataque sem sucesso.",
  turnos_iniciados: "EVENTO_PUBLICO_COMBATE: sequência de turnos iniciada.",
  iniciativa_definida: "EVENTO_PUBLICO_COMBATE: iniciativa definida.",
  turno_avancado: "EVENTO_PUBLICO_COMBATE: turno avançado.",
  turno_anterior_restaurado: "EVENTO_PUBLICO_COMBATE: turno anterior restaurado.",
  turno_pulado: "EVENTO_PUBLICO_COMBATE: turno pulado.",
  ordem_turnos_atualizada: "EVENTO_PUBLICO_COMBATE: ordem de turnos atualizada.",
};

export function resumirEventoPublicoMestreIA(evento: EventoPublicoMestreIA): string {
  const resumo = RESUMOS_PUBLICOS[evento];
  if (!resumo) throw new TypeError("Evento público da IA Mestra inválido.");
  return resumo;
}

/**
 * Persiste somente um código de evento convertido em frase fixa e seu job
 * na mesma transação do motor autoritativo. O chamador nunca fornece texto
 * livre: nomes, IDs, pools, posições, armas e dados táticos não entram aqui.
 */
export function enfileirarEventoCombatePublicoParaMestreIATx(
  tx: Tx,
  input: {
    campaignId: string;
    sessionId: string;
    authorId: string;
    evento: EventoPublicoMestreIA;
  },
): string | null {
  const sessao = tx.select({ status: sessions.status }).from(sessions).where(and(
    eq(sessions.id, input.sessionId),
    eq(sessions.campaignId, input.campaignId),
  )).get();
  if (!sessao || sessao.status !== "ativa") return null;

  const config = tx.select({ status: iaMestreSessionConfigs.status })
    .from(iaMestreSessionConfigs).where(and(
      eq(iaMestreSessionConfigs.sessionId, input.sessionId),
      eq(iaMestreSessionConfigs.campaignId, input.campaignId),
    )).get();
  if (config?.status !== "ativa") return null;

  const autor = tx.select({ role: memberships.role, status: memberships.status })
    .from(memberships).where(and(
      eq(memberships.campaignId, input.campaignId),
      eq(memberships.userId, input.authorId),
    )).get();
  if (!autor || autor.status !== "ativo" ||
      (autor.role !== "mestre" && autor.role !== "jogador")) return null;

  const agora = new Date();
  const sourceMessageId = randomUUID();
  tx.insert(chatMessages).values({
    id: sourceMessageId,
    campaignId: input.campaignId,
    sessionId: input.sessionId,
    authorId: input.authorId,
    kind: "rolagem",
    content: resumirEventoPublicoMestreIA(input.evento),
    visibility: "publica",
    createdAt: agora,
  }).run();
  tx.insert(iaMestreTurnJobs).values({
    id: randomUUID(),
    campaignId: input.campaignId,
    sessionId: input.sessionId,
    sourceMessageId,
    status: "pendente",
    attemptCount: 0,
    providerCallCount: 0,
    lastProviderCallAt: null,
    availableAt: agora,
    leaseOwner: null,
    leaseExpiresAt: null,
    resultJson: null,
    errorCode: null,
    createdAt: agora,
    updatedAt: agora,
    completedAt: null,
  }).run();
  return sourceMessageId;
}

export type AcaoTurnoMesaMestreIA =
  | "iniciar" | "iniciativa" | "avancar" | "voltar"
  | "pular" | "definirOrdem" | "encerrar";

export function tipoEventoTurnoMesaMestreIA(acao: AcaoTurnoMesaMestreIA): EventoPublicoMestreIA {
  switch (acao) {
    case "iniciativa":
      return "iniciativa_definida";
    case "iniciar":
      return "turnos_iniciados";
    case "encerrar":
      return "turnos_encerrados";
    case "definirOrdem":
      return "ordem_turnos_atualizada";
    case "avancar":
      return "turno_avancado";
    case "voltar":
      return "turno_anterior_restaurado";
    case "pular":
      return "turno_pulado";
  }
}

/** Mantém uma representação fixa para logs/testes, sem aceitar detalhes táticos. */
export function resumirEventoTurnoMesaMestreIA(acao: AcaoTurnoMesaMestreIA): string {
  return resumirEventoPublicoMestreIA(tipoEventoTurnoMesaMestreIA(acao));
}
