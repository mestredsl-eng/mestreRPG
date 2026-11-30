// Fonte única de verdade do ciclo de vida do Mundo Vivo
// (veredito Dono 7269631131, contrato técnico TG 7269851733, #411):
// a simulação autônoma do mundo só avança quando, simultaneamente,
//   1. campaigns.status === 'andamento'
//   2. existe sessão de mesa com status='ativa' na campanha
//   3. processo servidor ligado (implícito — com processo morto nada roda)
//
// Fail-closed: status ausente/desconhecido ou sessão corrompida →
// inativo. 'preparacao' é configurável mas nunca vivo; 'concluida'/
// 'arquivada' são terminais — restore de backup não religa o mundo.
// Congelar ≠ pausar clock: nenhum consumidor compensa tempo parado —
// a retomada parte do estado persistido, sem catch-up.
//
// Todo subsistema temporal/autônomo consulta ESTE predicado —
// proibido duplicar a regra por módulo.
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { campaigns, sessions } from "../db/schema.js";
import type { Tx } from "./titularidade.js";

const db = getDb();

/** Predicado síncrono para uso DENTRO de transação (better-sqlite3
 *  serializa — a leitura é consistente com a tx corrente). */
export function mundoVivoAtivoNaTx(tx: Tx, cid: string): boolean {
  const [camp] = tx.select({ status: campaigns.status })
    .from(campaigns).where(eq(campaigns.id, cid)).limit(1).all();
  if (camp?.status !== "andamento") return false;
  const [mesa] = tx.select({ id: sessions.id })
    .from(sessions)
    .where(and(eq(sessions.campaignId, cid), eq(sessions.status, "ativa")))
    .limit(1).all();
  return !!mesa;
}

/** Versão assíncrona para rotas/jobs fora de tx. */
export async function mundoVivoAtivo(cid: string): Promise<boolean> {
  return db.transaction((tx) => mundoVivoAtivoNaTx(tx, cid));
}
