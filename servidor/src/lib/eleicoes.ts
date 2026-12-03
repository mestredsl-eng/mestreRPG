// C-E1 (#411, contrato contratos-iii): eleições — ciclo
// convocatoria→votacao→apurada→encerrada dirigido pelo relógio de
// mundo; voto secreto (ballots NUNCA projetados — só agregado em
// vencedores após apuração); entrada no diário oficial (C-D1).
import { and, eq } from "drizzle-orm";
import {
  ballots, elections, characters, memberships,
} from "../db/schema.js";
import { registrarEventoCivil } from "./civil-organs.js";
import { entradaDiarioNaTx, issueDoDiaNaTx } from "./legislacao.js";
import type { Tx } from "./folha.js";

export const TIPOS_ELEICAO = ["cargo_executivo", "vereador", "outro"] as const;
export const STATUS_ELEICAO = ["convocatoria", "em_campanha", "votacao", "apurada", "encerrada"] as const;

type ElectionRow = typeof elections.$inferSelect;

/** Candidato elegível: personagem da campanha com membership ativa
 *  (jogador) OU NPC aprovado (is_npc). Contrato: "personagens com
 *  membership ativa no território OU NPCs". */
export function candidatoElegivelNaTx(tx: Tx, campaignId: string, characterId: string): boolean {
  const ch = tx.select().from(characters)
    .where(and(eq(characters.id, characterId), eq(characters.campaignId, campaignId))).get();
  if (!ch) return false;
  if (ch.isNpc) return ch.status === "aprovada";
  const mem = tx.select({ status: memberships.status }).from(memberships)
    .where(eq(memberships.id, ch.membershipId!)).get();
  return mem?.status === "ativo";
}

/** Transição temporal: antes do início → convocatoria; entre início
 *  e fim → votacao; 'em_campanha' fica reservada (campanha política
 *  é V2). Chamado pelo hook do relógio. */
export function statusEleicaoEm(tx: Tx, e: ElectionRow, mundoMs: number): string {
  if (e.status === "apurada" || e.status === "encerrada") return e.status;
  if (mundoMs < e.inicioMundoMs) return "convocatoria";
  if (mundoMs < e.fimMundoMs) return "votacao";
  return e.status; // fim atingido → materializarApurada assume
}

/** Apuração: conta votos por candidato, grava vencedores ordenados,
 *  status→apurada, evento civil público + entrada no diário. Só roda
 *  uma vez (gate status). Retorna a eleição atualizada ou null. */
export function apurarEleicaoNaTx(
  tx: Tx, e: ElectionRow, mundoMs: number,
): ElectionRow | null {
  const upd = tx.update(elections).set({
    status: "apurada", updatedAt: new Date(),
  }).where(and(eq(elections.id, e.id), eq(elections.status, "votacao"))).returning().all();
  const atual = upd[0];
  if (!atual) return null;
  const contagem = new Map<string, number>();
  for (const b of tx.select().from(ballots).where(eq(ballots.electionId, e.id)).all()) {
    contagem.set(b.candidateCharacterId, (contagem.get(b.candidateCharacterId) ?? 0) + 1);
  }
  const vencedores = [...contagem.entries()]
    .map(([characterId, votos]) => ({ characterId, votos }))
    .sort((a, b) => b.votos - a.votos || a.characterId.localeCompare(b.characterId));
  tx.update(elections).set({ vencedores, updatedAt: new Date() })
    .where(eq(elections.id, e.id)).run();
  const final = tx.select().from(elections).where(eq(elections.id, e.id)).get()!;
  registrarEventoCivil(tx, {
    campaignId: e.campaignId, acao: "eleicao.apurada", entidade: "election" as never,
    entidadeId: e.id, antes: null,
    depois: {
      status: "apurada", tipo: e.tipo, titulo: e.titulo,
      territoryId: e.territoryId, totalVotos: [...contagem.values()].reduce((a, b) => a + b, 0),
      vencedores,
    },
  });
  const issue = issueDoDiaNaTx(tx, e.campaignId, mundoMs);
  const vencedorNome = vencedores.length
    ? `Vencedor: ${vencedores[0].characterId} (${vencedores[0].votos} votos)`
    : "Sem votos";
  entradaDiarioNaTx(tx, e.campaignId, issue, {
    tipo: "outro", refTipo: "election", refId: e.id,
    titulo: `Apuração — ${e.titulo}`,
    resumo: vencedorNome,
    dados: { tipo: e.tipo, territorio_id: e.territoryId, vencedores },
  });
  return final;
}

/** Hook do relógio: transição convocatoria→votacao e apuração em
 *  fim_mundo_ms (só status 'votacao' apura — eleição ainda em
 *  convocatoria com fim passado é inconsistente, fica para o mestre
 *  corrigir via encerrar). */
export function materializarEleicoesNaTx(tx: Tx, campaignId: string, mundoMs: number) {
  const lista = tx.select().from(elections)
    .where(and(eq(elections.campaignId, campaignId))).all();
  for (const e of lista) {
    // Janela já iniciada (inclusive totalmente vencida): abre votacao
    // e, se o fim também passou, apura na mesma passada.
    if (e.status === "convocatoria" && mundoMs >= e.inicioMundoMs) {
      tx.update(elections).set({ status: "votacao", updatedAt: new Date() })
        .where(and(eq(elections.id, e.id), eq(elections.status, "convocatoria"))).run();
      if (mundoMs >= e.fimMundoMs) {
        const aberta = tx.select().from(elections).where(eq(elections.id, e.id)).get()!;
        apurarEleicaoNaTx(tx, aberta, mundoMs);
      }
      continue;
    }
    if (e.status === "votacao" && mundoMs >= e.fimMundoMs) {
      apurarEleicaoNaTx(tx, e, mundoMs);
    }
  }
}

/** Voto: UNIQUE (election_id, voter_character_id) é a trava —
 *  conflito → voto_duplicado. Retorna true se inseriu. */
export function registrarVotoNaTx(
  tx: Tx, e: ElectionRow, voterCharacterId: string, candidateCharacterId: string, mundoMs: number,
): "ok" | "duplicado" {
  const r = tx.insert(ballots).values({
    id: crypto.randomUUID(), electionId: e.id,
    voterCharacterId, candidateCharacterId, castMundoMs: mundoMs,
    createdAt: new Date(),
  }).onConflictDoNothing({ target: [ballots.electionId, ballots.voterCharacterId] }).run();
  return r.changes > 0 ? "ok" : "duplicado";
}

