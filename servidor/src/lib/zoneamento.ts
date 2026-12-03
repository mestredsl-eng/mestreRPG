// C-Z1 (#411, contrato fechamento 7365202040): zoneamento estruturado.
// territories.data.zoneamento era texto livre → promovido a
// { zone_rules: [{tipo, valor, descricao?}] } validado por zod na
// escrita (rota de território). Gates consultam
// zoneamentoDoTerritorioNaTx: POST /properties e production_jobs.
// Sem zoneamento definido → INERTE (retrocompatível). Regras:
//   uso       — candidato.uso (string) deve igualar valor
//   altura    — candidato.alturaM > valor → violação (fonte V1:
//               ainda não há campo de altura nos formulários)
//   max_lotes — count(properties do território) + 1 > valor
//   recuo     — candidato.recuoM < valor → violação (recuo mínimo)
// Atributo ausente no candidato → regra não verificável, não viola
// (V1 fail-open por atributo; o que dá para provar, prova).
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { properties, territories } from "../db/schema.js";
import type { Tx } from "./folha.js";

export const ZONE_TIPOS = ["uso", "altura", "max_lotes", "recuo"] as const;

export const zoneRuleSchema = z.object({
  tipo: z.enum(ZONE_TIPOS),
  valor: z.union([z.string().trim().min(1).max(100), z.number().positive()]),
  descricao: z.string().trim().max(500).optional(),
});
export const zoneamentoSchema = z.object({
  zone_rules: z.array(zoneRuleSchema).max(50),
});
export type Zoneamento = z.infer<typeof zoneamentoSchema>;
export type ZoneRule = z.infer<typeof zoneRuleSchema>;

/** Valida `data.zoneamento` na escrita do território: ausente ou
 *  null → ok (remove/inexistente); presente deve casar o schema. */
export function zoneamentoEmDataValido(data: unknown): boolean {
  if (data == null || typeof data !== "object" || Array.isArray(data)) return true;
  const z = (data as Record<string, unknown>).zoneamento;
  if (z === undefined || z === null) return true;
  return zoneamentoSchema.safeParse(z).success;
}

/** Lê data.zoneamento do território — parse defensivo: JSON legado
 *  texto livre ou shape inválido → null (tratado como sem zoneamento,
 *  inerte). Escrita nova sempre passa pelo zod acima. */
export function zoneamentoDoTerritorioNaTx(
  tx: Tx, territoryId: string,
): Zoneamento | null {
  const [t] = tx.select({ data: territories.data }).from(territories)
    .where(eq(territories.id, territoryId)).limit(1).all();
  if (!t) return null;
  const z = (t.data as Record<string, unknown> | null)?.zoneamento;
  const p = zoneamentoSchema.safeParse(z);
  return p.success ? p.data : null;
}

export interface ZoneamentoCandidato {
  uso?: string | null;
  alturaM?: number | null;
  recuoM?: number | null;
  /** Quando true, conta properties do território para max_lotes. */
  contarLotes?: boolean;
}

/** Avalia as regras do zoneamento contra o candidato. Devolve
 *  { ok:true } ou { ok:false, motivo } — motivo nomeia a regra
 *  violada (a rota embrulha em 422 'zoneamento_invalido'). */
export function checarZoneamentoNaTx(
  tx: Tx, campaignId: string, territoryId: string,
  cand: ZoneamentoCandidato,
): { ok: boolean; motivo?: string } {
  const zone = zoneamentoDoTerritorioNaTx(tx, territoryId);
  if (!zone || zone.zone_rules.length === 0) return { ok: true };
  for (const r of zone.zone_rules) {
    if (r.tipo === "uso") {
      if (cand.uso == null || String(cand.uso) !== String(r.valor)) {
        return { ok: false, motivo: `uso:${String(r.valor)}` };
      }
    } else if (r.tipo === "altura") {
      if (cand.alturaM != null && cand.alturaM > Number(r.valor)) {
        return { ok: false, motivo: `altura_max:${r.valor}` };
      }
    } else if (r.tipo === "max_lotes") {
      const [{ n }] = tx.select({ n: sql<number>`count(*)` }).from(properties)
        .where(and(eq(properties.campaignId, campaignId), eq(properties.territoryId, territoryId))).all();
      if (Number(n) + 1 > Number(r.valor)) {
        return { ok: false, motivo: `max_lotes:${r.valor}` };
      }
    } else if (r.tipo === "recuo") {
      if (cand.recuoM != null && cand.recuoM < Number(r.valor)) {
        return { ok: false, motivo: `recuo_min:${r.valor}` };
      }
    }
  }
  return { ok: true };
}
