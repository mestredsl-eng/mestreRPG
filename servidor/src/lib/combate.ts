// Combate C1 (#286, contrato TG 7403336502): encontro persistido
// próprio, independente de sessão de Mesa/turns. Reuso do cálculo de
// iniciativa.ts (mesma rolagem d20 do sistema) com a ordem gravada no
// encontro. C1 cobre SOMENTE entidade+iniciativa+cursor — resolução de
// ação/defesa/dano é C2–C4.
import { randomInt, createHash } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  auditLogs, characters, combatEncounters, memberships, users,
} from "../db/schema.js";
import { calcularIniciativa, INICIATIVA_DADOS_MAX, INICIATIVA_DADOS_MIN } from "./iniciativa.js";
import { npcFichaVisivel } from "./npc-visibility.js";

const db = getDb();

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type CombatEncounterRow = typeof combatEncounters.$inferSelect;

export interface ParticipanteResolvido {
  atorId: string;
  nome: string;
  tipo: "jogador" | "npc";
  refId: string; // membershipId ou characterId
}

export type ParticipanteEntrada =
  | { tipo: "jogador"; membershipId: string }
  | { tipo: "npc"; characterId: string };

function rolarD20(quantidade: number): number[] {
  return Array.from({ length: quantidade }, () => randomInt(1, 21));
}

/** Resolve e valida participantes do encontro. Jogador = membership
 *  ativa com papel 'jogador'; NPC = personagem aprovado de NPC com
 *  ficha visível (mesmos critérios da iniciativa da mesa). atorId
 *  segue a convenção da mesa: membershipId para jogador,
 *  'npc:{characterId}' para NPC. */
export function resolverParticipantesNaTx(
  tx: Tx,
  campaignId: string,
  entradas: readonly ParticipanteEntrada[],
): ParticipanteResolvido[] {
  if (!entradas.length) throw new Error("participantes_vazio");
  const vistos = new Set<string>();
  for (const e of entradas) {
    if (e.tipo === "jogador") {
      if (vistos.has(`j:${e.membershipId}`)) throw new Error("participante_duplicado");
      vistos.add(`j:${e.membershipId}`);
    } else {
      if (vistos.has(`n:${e.characterId}`)) throw new Error("participante_duplicado");
      vistos.add(`n:${e.characterId}`);
    }
  }

  const jogIds = entradas.filter((e): e is Extract<ParticipanteEntrada, { tipo: "jogador" }> => e.tipo === "jogador").map((e) => e.membershipId);
  const npcIds = entradas.filter((e): e is Extract<ParticipanteEntrada, { tipo: "npc" }> => e.tipo === "npc").map((e) => e.characterId);

  const jogRows = jogIds.length
    ? tx.select({
        membershipId: memberships.id, userId: memberships.userId,
        username: users.username, displayName: users.displayName,
      }).from(memberships).innerJoin(users, eq(memberships.userId, users.id)).where(and(
        eq(memberships.campaignId, campaignId),
        eq(memberships.role, "jogador"), eq(memberships.status, "ativo"),
        inArray(memberships.id, jogIds),
      )).all()
    : [];
  const jogMap = new Map(jogRows.map((j) => [j.membershipId, j]));

  const npcRows = npcIds.length
    ? tx.select({
        id: characters.id, name: characters.name, data: characters.data,
      }).from(characters).innerJoin(memberships, eq(characters.membershipId, memberships.id)).where(and(
        eq(characters.campaignId, campaignId), eq(characters.isNpc, true),
        eq(characters.status, "aprovada"), eq(memberships.status, "ativo"),
        inArray(characters.id, npcIds),
      )).all()
    : [];
  const npcMap = new Map(npcRows.filter((n) => npcFichaVisivel(n.data)).map((n) => [n.id, n]));

  const out: ParticipanteResolvido[] = [];
  for (const e of entradas) {
    if (e.tipo === "jogador") {
      const j = jogMap.get(e.membershipId);
      if (!j) throw new Error("jogador_invalido");
      out.push({ atorId: j.membershipId, nome: j.displayName || j.username, tipo: "jogador", refId: j.membershipId });
    } else {
      const n = npcMap.get(e.characterId);
      if (!n) throw new Error("npc_invalido");
      out.push({ atorId: `npc:${n.id}`, nome: n.name, tipo: "npc", refId: n.id });
    }
  }
  return out;
}

/** Rola a ordem de iniciativa do encontro com o cálculo canônico
 *  (mesma função da mesa) — dados d20 por participante. */
export function rolarOrdemIniciativa(
  participantes: readonly Pick<ParticipanteResolvido, "atorId" | "nome">[],
  dadosPorAtor: number,
) {
  if (!Number.isInteger(dadosPorAtor) || dadosPorAtor < INICIATIVA_DADOS_MIN || dadosPorAtor > INICIATIVA_DADOS_MAX) {
    throw new RangeError(`dados de iniciativa fora do intervalo ${INICIATIVA_DADOS_MIN}–${INICIATIVA_DADOS_MAX}`);
  }
  return calcularIniciativa(participantes, dadosPorAtor, rolarD20);
}

/** Cursor do encontro: 'avancar' dá a vez ao próximo (wrap → nova
 *  rodada, deltaRodada=+1); 'voltar' retrocede (wrap → rodada
 *  anterior, deltaRodada=-1, piso aplicado na rota); 'definir'
 *  posiciona direto sem tocar a rodada. */
export function avancarCursorEncontro(
  ordem: readonly string[],
  atual: number | null,
  acao: "avancar" | "voltar" | "definir",
  indice?: number,
): { atual: number; deltaRodada: -1 | 0 | 1 } {
  const n = ordem.length;
  if (!n) throw new Error("ordem_vazia");
  if (acao === "definir") {
    if (indice === undefined || !Number.isInteger(indice) || indice < 0 || indice >= n) {
      throw new Error("indice_invalido");
    }
    return { atual: indice, deltaRodada: 0 };
  }
  const base = atual ?? -1;
  if (acao === "avancar") {
    const proximo = (base + 1) % n;
    // wrap n-1→0 fecha o ciclo da rodada; null→0 é só o início
    return { atual: proximo, deltaRodada: proximo === 0 && base >= 0 ? 1 : 0 };
  }
  // voltar: null conta como "primeiro" → wrap para o último
  const baseVoltar = atual ?? 0;
  const anterior = (baseVoltar - 1 + n) % n;
  // wrap →n-1 retrocede para a rodada anterior
  return { atual: anterior, deltaRodada: anterior === n - 1 && baseVoltar === 0 ? -1 : 0 };
}

export function hashRequest(membershipId: string, partes: Record<string, unknown>): string {
  return createHash("sha256").update(JSON.stringify({ ator: membershipId, ...partes })).digest("hex");
}

export function auditNaTx(tx: Tx, actorId: string | undefined, campaignId: string, action: string, detail: unknown) {
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: actorId ?? null, campaignId,
    guildId: null, action, detail: detail ?? null, createdAt: new Date(),
  }).run();
}

/** Replay de requestId: devolve o encontro existente quando o hash
 *  bate; hash divergente = 409 (mesmo padrão dos demais módulos). */
export function encontroPorRequestIdNaTx(
  tx: Tx,
  campaignId: string,
  requestId: string,
): CombatEncounterRow | null {
  return tx.select().from(combatEncounters).where(and(
    eq(combatEncounters.campaignId, campaignId),
    eq(combatEncounters.requestId, requestId),
  )).get() ?? null;
}
