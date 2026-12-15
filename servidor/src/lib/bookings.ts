// F1 (#286): materialização temporal de bookings no hook do relógio —
// status derivados NUNCA por leitura nem wall-clock (enum adjudicado
// tg-286-adjudicacao.md): aberta vencida → 'expirada'; confirmada/
// em_curso com fim atingido → 'realizada'; confirmada com janela
// corrente → 'em_curso'. 'no_show' é marcação manual (fatia futura).
// Idempotente por natureza (UPDATE com predicado de status).
import { and, eq, inArray, lt, lte, gt } from "drizzle-orm";
import { bookings } from "../db/schema.js";
import type { Tx } from "./folha.js";

export function materializarBookingsNaTx(tx: Tx, campaignId: string, mundoMs: number) {
  // Fim atingido: reserva nunca confirmada expirou; confirmada/em_curso
  // realizada. Predicados disjuntos por status — ordem indiferente.
  tx.update(bookings).set({ status: "expirada", updatedAt: new Date() })
    .where(and(eq(bookings.campaignId, campaignId),
      eq(bookings.status, "aberta"),
      lt(bookings.endMundoMs, mundoMs))).run();
  tx.update(bookings).set({ status: "realizada", updatedAt: new Date() })
    .where(and(eq(bookings.campaignId, campaignId),
      inArray(bookings.status, ["confirmada", "em_curso"]),
      lt(bookings.endMundoMs, mundoMs))).run();
  // em_curso: confirmada e janela corrente (início atingido, fim futuro).
  tx.update(bookings).set({ status: "em_curso", updatedAt: new Date() })
    .where(and(eq(bookings.campaignId, campaignId),
      eq(bookings.status, "confirmada"),
      lte(bookings.startMundoMs, mundoMs), gt(bookings.endMundoMs, mundoMs))).run();
}
