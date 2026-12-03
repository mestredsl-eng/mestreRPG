// C-J1 (#411, contrato TG 7361594371): processos judiciais —
// máquina de estados, efeitos de sentença NaTx (multa via ledger +
// pena_privativa em characters.data) e rateio fail-soft. Tudo NaTx;
// dinheiro via pernaFolha.
import { and, eq } from "drizzle-orm";
import {
  characters, financialAccounts, legalCases, worldPlaces,
} from "../db/schema.js";
import { contaCorrentePersonagemNaTx, pernaFolha, type Tx } from "./folha.js";

export const TIPOS_CASO = ["civel", "criminal"] as const;
export const STATUS_CASO_ATIVOS = ["aberto", "em_audiencia", "sentenciado"] as const;

const HORA_MS = 3600000;

type CasoRow = typeof legalCases.$inferSelect;
type ContaRow = typeof financialAccounts.$inferSelect;

/** Transição válida da máquina processual (contrato C-J1):
 *  aberto→em_audiencia→sentenciado→cumprido + arquivado de qualquer
 *  estado não-terminal-anterior. Devolve status ou null → 409. */
export function proximaTransicaoCaso(atual: string, verbo: string): string | null {
  const mapa: Record<string, Record<string, string>> = {
    aberto: { audiencia: "em_audiencia", arquivar: "arquivado" },
    em_audiencia: { sentenciar: "sentenciado", arquivar: "arquivado" },
    sentenciado: { cumprir: "cumprido", arquivar: "arquivado" },
  };
  return mapa[atual]?.[verbo] ?? null;
}

/** Conta do réu para a multa: personagem → conta corrente
 *  determinística; empresa → conta única da empresa. */
export function contaReuNaTx(
  tx: Tx, campaignId: string, caso: CasoRow,
): ContaRow | "sem_conta" | "conta_ambigua" {
  if (caso.reuCharacterId) {
    const r = contaCorrentePersonagemNaTx(tx, campaignId, caso.reuCharacterId);
    return typeof r === "string" ? r : r;
  }
  if (caso.reuCompanyId) {
    const contas = tx.select().from(financialAccounts).where(and(
      eq(financialAccounts.campaignId, campaignId),
      eq(financialAccounts.companyId, caso.reuCompanyId),
    )).all();
    if (!contas.length) return "sem_conta";
    if (contas.length > 1) return "conta_ambigua";
    return contas[0];
  }
  return "sem_conta";
}

/** Credor da multa: erário tesouraria do território do caso; sem
 *  erário e autor personagem → conta do autor; senão null (réu paga
 *  a ninguém — multa registrada sem perna, fail-soft). */
function credorMultaNaTx(tx: Tx, campaignId: string, caso: CasoRow): ContaRow | null {
  if (caso.territoryId) {
    const erarios = tx.select().from(financialAccounts).where(and(
      eq(financialAccounts.campaignId, campaignId),
      eq(financialAccounts.type, "tesouraria"),
      eq(financialAccounts.territoryId, caso.territoryId),
    )).all();
    if (erarios.length === 1) return erarios[0];
  }
  if (caso.autorCharacterId) {
    const r = contaCorrentePersonagemNaTx(tx, campaignId, caso.autorCharacterId);
    if (typeof r !== "string") return r;
  }
  return null;
}

/** Aplica os efeitos de uma sentença já validada (status
 *  em_audiencia→sentenciado): multa ledger réu→credor fail-soft
 *  (multa_pendente se sem saldo/credor) e pena_privativa em
 *  characters.data do réu-personagem. Retorna o data atualizado. */
export function aplicarSentencaNaTx(
  tx: Tx, caso: CasoRow, d: { decisao: string; multaCents?: number; penaMundoHoras?: number; juizCharacterId?: string },
  mundoMs: number, actorId: string | null,
) {
  let data = { ...((caso.data ?? {}) as Record<string, unknown>) };
  if (d.juizCharacterId) data = { ...data, juiz_character_id: d.juizCharacterId };
  // Multa: réu paga → erário do território (fallback autor). Fail-soft:
  // pré-checa devedor+credor+saldo; insuficiência → multa_pendente.
  const multa = typeof d.multaCents === "number" && d.multaCents > 0 ? Math.round(d.multaCents) : 0;
  if (multa > 0) {
    const devedor = contaReuNaTx(tx, caso.campaignId, caso);
    const credor = credorMultaNaTx(tx, caso.campaignId, caso);
    if ((typeof devedor === "string" || devedor.balanceCents < multa) || !credor) {
      data = { ...data, multa_pendente: true };
    } else {
      const base = `justica:${caso.id}:multa`;
      pernaFolha(tx, devedor.id, caso.campaignId, {
        kind: "justica_multa", amountCents: -multa,
        requestId: `${base}:debito`, counterparty: credor.id, createdBy: actorId,
      });
      pernaFolha(tx, credor.id, caso.campaignId, {
        kind: "justica_multa", amountCents: multa,
        requestId: `${base}:credito`, counterparty: devedor.id, createdBy: actorId,
      });
      data = { ...data, multa_cents_aplicada: multa, multa_pendente: false };
    }
  }
  // Pena privativa: flag em characters.data do réu-personagem —
  // a linha prisional (C-P1) consome; cumprimento manual limpa.
  const penaHoras = typeof d.penaMundoHoras === "number" && d.penaMundoHoras > 0 ? Math.floor(d.penaMundoHoras) : 0;
  if (penaHoras > 0 && caso.reuCharacterId) {
    const ch = tx.select().from(characters)
      .where(and(eq(characters.id, caso.reuCharacterId), eq(characters.campaignId, caso.campaignId))).get();
    if (ch) {
      const chData = { ...((ch.data ?? {}) as Record<string, unknown>) };
      chData.pena_privativa = {
        ate_mundo_ms: mundoMs + penaHoras * HORA_MS,
        legal_case_id: caso.id,
        inicio_mundo_ms: mundoMs,
      };
      tx.update(characters).set({ data: chData, updatedAt: new Date() })
        .where(eq(characters.id, ch.id)).run();
      data = { ...data, pena_aplicada_horas: penaHoras };
    }
  }
  return data;
}

/** Cumprimento: sentenciado→cumprido; se o réu tinha pena_privativa
 *  deste caso, limpa a flag (cumprimento integral V1 — progressão/
 *  regime ficam para C-P1). */
export function aplicarCumprimentoNaTx(tx: Tx, caso: CasoRow) {
  let data = { ...((caso.data ?? {}) as Record<string, unknown>) };
  if (caso.reuCharacterId) {
    const ch = tx.select().from(characters)
      .where(and(eq(characters.id, caso.reuCharacterId), eq(characters.campaignId, caso.campaignId))).get();
    const chData = { ...((ch?.data ?? {}) as Record<string, unknown>) };
    const pena = chData.pena_privativa as Record<string, unknown> | undefined;
    if (pena && pena.legal_case_id === caso.id) {
      delete chData.pena_privativa;
      if (ch) {
        tx.update(characters).set({ data: chData, updatedAt: new Date() })
          .where(eq(characters.id, ch.id)).run();
      }
      data = { ...data, pena_cumprida: true };
    }
  }
  return data;
}

/** Place judicial: world_place cujo tipo indica tribunal/vara —
 *  contrato C-J1 "agendada via bookings no world_place tipo
 *  tribunal|vara". Match tolerante a variações (forum/judiciario). */
export function lugarJudicialNaTx(tx: Tx, campaignId: string, placeId: string) {
  const p = tx.select().from(worldPlaces)
    .where(and(eq(worldPlaces.id, placeId), eq(worldPlaces.campaignId, campaignId))).get();
  if (!p || p.arquivado) return null;
  const tipo = (p.tipo ?? "").toLowerCase();
  const judicial = /tribunal|vara|forum|judici/.test(tipo);
  return judicial ? p : "nao_judicial";
}

