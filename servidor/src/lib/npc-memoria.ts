// Memória individual de NPC (1.1.3, #411 — contrato TG
// tg-411-timeline-memoria §3): aquisição lazy e canalizada.
// NPCs de lote nascem SEM memória; cada linha exige canal plausível
// e fonte real. Sem onisciência, sem retroatividade
// (adquiridoEm = createdAt do evento-fonte), sem catch-up — não
// existe job/sweeper; servidor desligado não gera nada.
import { and, eq } from "drizzle-orm";
import { npcMemoria } from "../db/schema.js";
import type { Tx } from "./titularidade.js";

export type CanalMemoria = "presenciou" | "participou" | "informado" | "investigou";
export type ConfiancaMemoria = "certeza" | "provavel" | "duvidoso";
export type VisibilidadeFonteMemoria = "publica" | "restrita" | "privada";

/** Registra memória de NPC com dedupe idempotente
 *  (campaignId, characterId, fonteTipo, fonteId) — backfill/replay
 *  nunca duplica. Retorna true se a linha foi criada.
 *  Gate anti-vazamento: fonte 'restrita'|'privada' NUNCA gera
 *  memória no MVP, independente do canal. */
export function registrarMemoriaNpc(
  tx: Tx,
  e: {
    campaignId: string;
    characterId: string;
    fonteTipo: string;
    fonteId: string;
    canal: CanalMemoria;
    confianca?: ConfiancaMemoria;
    adquiridoEm: Date;
    visibilidadeFonte: VisibilidadeFonteMemoria;
  },
): boolean {
  if (e.visibilidadeFonte !== "publica") return false;
  const [existente] = tx.select({ id: npcMemoria.id }).from(npcMemoria)
    .where(and(
      eq(npcMemoria.campaignId, e.campaignId),
      eq(npcMemoria.characterId, e.characterId),
      eq(npcMemoria.fonteTipo, e.fonteTipo),
      eq(npcMemoria.fonteId, e.fonteId),
    )).limit(1).all();
  if (existente) return false;
  tx.insert(npcMemoria).values({
    id: crypto.randomUUID(),
    campaignId: e.campaignId,
    characterId: e.characterId,
    fonteTipo: e.fonteTipo,
    fonteId: e.fonteId,
    canal: e.canal,
    confianca: e.confianca ?? "certeza",
    adquiridoEm: e.adquiridoEm,
    desatualizadoEm: null,
    createdAt: new Date(),
  }).run();
  return true;
}
