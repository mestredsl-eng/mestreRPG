import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { chatMessages, iaMestreSessionConfigs, iaMestreTurnJobs, memberships, sessions } from "../db/schema.js";

const db = getDb();
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Persiste um evento público mínimo e seu job na mesma transação do motor
 * autoritativo. O payload nunca deve conter pools, posições ou dados privados.
 */
export function enfileirarEventoCombatePublicoParaMestreIATx(
  tx: Tx,
  input: {
    campaignId: string;
    sessionId: string;
    authorId: string;
    conteudo: string;
  },
): string | null {
  const conteudo = input.conteudo.trim().slice(0, 2000);
  if (!conteudo) return null;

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
    content: conteudo,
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

/**
 * Traduz somente o tipo da transição de turno para um evento narrativo público.
 * Não recebe nomes, ordem, IDs, dados ou estrutura tática, evitando que uma
 * iniciativa com participantes ocultos seja projetada para o contexto da IA.
 */
export function resumirEventoTurnoMesaMestreIA(acao: AcaoTurnoMesaMestreIA): string {
  switch (acao) {
    case "iniciativa":
      return "EVENTO_PUBLICO_COMBATE: iniciativa definida.";
    case "iniciar":
      return "EVENTO_PUBLICO_COMBATE: sequência de turnos iniciada.";
    case "encerrar":
      return "EVENTO_PUBLICO_COMBATE: sequência de turnos encerrada.";
    case "definirOrdem":
      return "EVENTO_PUBLICO_COMBATE: ordem de turnos atualizada.";
    case "avancar":
      return "EVENTO_PUBLICO_COMBATE: turno avançado.";
    case "voltar":
      return "EVENTO_PUBLICO_COMBATE: turno anterior restaurado.";
    case "pular":
      return "EVENTO_PUBLICO_COMBATE: turno pulado.";
  }
}
