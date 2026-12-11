import { eq } from "drizzle-orm";
import { campaignRelogioMundo } from "../db/schema.js";
import type { Tx } from "./titularidade.js";

/** Tempo de mundo acumulado dentro de uma transação já aberta.
 *  Sem linha → 0 (fail-closed). Mantém o mesmo relógio lógico
 *  usado pelo serviço operacional, sem inicializar uma conexão SQLite. */
export function mundoAgoraNaTx(tx: Tx, cid: string, agoraMs = Date.now()): number {
  const [r] = tx.select().from(campaignRelogioMundo)
    .where(eq(campaignRelogioMundo.campaignId, cid)).limit(1).all();
  if (!r) return 0;
  const segmento = r.vivo && r.segmentoInicioMs != null
    ? Math.max(0, agoraMs - r.segmentoInicioMs)
    : 0;
  return r.acumuladoMs + segmento;
}
