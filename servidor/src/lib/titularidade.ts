// Titularidade TOCTOU — revalidação síncrona dentro da tx da mutação.
//
// As checagens assíncronas de titularidade (`titularDoPersonagem`,
// `contaAutorizadaPara`) correm ANTES da transação; entre a leitura e
// o commit uma transferência de personagem/conta passaria
// despercebida (janela confirmada por Ger.Exec/TG nos TOCTOUs de
// patrocínio #401 e live #402 — mesmo padrão do DP-5 de perfil).
// Aqui a titularidade é relida de forma síncrona dentro da tx:
// conta Internet ativa do personagem + personagem não arquivado +
// membership ativa do requisitante + personagem pertencente ao
// requisitante. Gate de elegibilidade não entra — o invariante é
// autorização, não device.
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { characters, internetAccounts, memberships } from "../db/schema.js";

const db = getDb();
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export function titularDePersonagemNaTx(
  tx: Tx, cid: string, characterId: string, userId: string,
): boolean {
  const [conta] = tx.select({ characterId: internetAccounts.characterId })
    .from(internetAccounts)
    .where(and(
      eq(internetAccounts.campaignId, cid),
      eq(internetAccounts.characterId, characterId),
      eq(internetAccounts.status, "ativa"),
    )).limit(1).all();
  if (!conta) return false;
  const [pers] = tx.select({
    membershipId: characters.membershipId,
    status: characters.status,
    isNpc: characters.isNpc,
  }).from(characters)
    .where(and(eq(characters.id, conta.characterId), eq(characters.campaignId, cid)))
    .limit(1).all();
  if (!pers || pers.status === "arquivado" || pers.isNpc) return false;
  const [mu] = tx.select({ role: memberships.role }).from(memberships)
    .where(and(
      eq(memberships.campaignId, cid),
      eq(memberships.userId, userId),
      eq(memberships.status, "ativo"),
    )).limit(1).all();
  if (!mu || (mu.role !== "mestre" && mu.role !== "jogador")) return false;
  const [dono] = tx.select({ userId: memberships.userId, status: memberships.status })
    .from(memberships)
    .where(and(
      eq(memberships.id, pers.membershipId),
      eq(memberships.campaignId, cid),
    )).limit(1).all();
  return !!dono && dono.status === "ativo" && dono.userId === userId;
}

/** F6 0071 (contrato v2 T1 + adjudicação 7322603366): classifica o
 *  titular financeiro de uma linha de financial_accounts/money_transactions.
 *  Exatamente um de characterId|shopId|companyId|territoryId —
 *  0 ou ≥2 → throw titular_invalido (nunca NULL silencioso).
 *  Em money_transactions os 3 primeiros podem coexistir em pernas
 *  históricas de comércio (shop_id = contexto) — use APENAS em
 *  financial_accounts ou em colunas derivadas validadas. */
export function titularFinanceiro(row: {
  characterId?: string | null; shopId?: string | null;
  companyId?: string | null; territoryId?: string | null;
}): { tipo: "personagem" | "loja" | "empresa" | "territorio"; id: string } {
  const titulos = [
    row.characterId ? { tipo: "personagem" as const, id: row.characterId } : null,
    row.shopId ? { tipo: "loja" as const, id: row.shopId } : null,
    row.companyId ? { tipo: "empresa" as const, id: row.companyId } : null,
    row.territoryId ? { tipo: "territorio" as const, id: row.territoryId } : null,
  ].filter((x): x is { tipo: "personagem" | "loja" | "empresa" | "territorio"; id: string } => x !== null);
  if (titulos.length !== 1) throw new Error("titular_invalido");
  return titulos[0];
}
