import { createHmac, timingSafeEqual } from "node:crypto";
import { and, eq, inArray, like, or, sql } from "drizzle-orm";
import { auditLogs, campaignRelogioMundo, internetPublicacoes, users } from "../db/schema.js";
import { jsonCanonico } from "./assinatura-xp.js";
import type { EstadoCampanha } from "./estado.js";
import type { Tx } from "./folha.js";
import { CHAVE_MORTE } from "./morte.js";
import { mundoAgoraNaTx } from "./relogio-mundo.js";
import { CHAVE_HP } from "./vida.js";
import { CHAVE_VAMPIRO, lerVampiro } from "./vampiros.js";

export interface HistoricoVampirico {
  mundoMs: number;
  publicacoes: (typeof internetPublicacoes.$inferSelect)[];
  auditoria: (typeof auditLogs.$inferSelect)[];
  assinatura?: string;
}

function fichas(estado: Pick<EstadoCampanha, "characters">) {
  return estado.characters.flatMap((p) => {
    const d = p.data as Record<string, unknown> | null;
    if (!d || !Object.hasOwn(d, CHAVE_VAMPIRO)) return [];
    return [{ id: p.id, campaignId: p.campaignId, vampiro: d[CHAVE_VAMPIRO],
      morte: d[CHAVE_MORTE], hp: d[CHAVE_HP] }];
  });
}

export function capturarHistoricoVampirico(tx: Tx, campaignId: string, chars: EstadoCampanha["characters"]) {
  const ids = fichas({ characters: chars }).map((p) => p.id);
  if (!ids.length) return undefined;
  return {
    mundoMs: mundoAgoraNaTx(tx, campaignId),
    publicacoes: tx.select().from(internetPublicacoes).where(and(
      eq(internetPublicacoes.campaignId, campaignId), eq(internetPublicacoes.origem, "sistema"),
      eq(internetPublicacoes.tipo, "noticia"),
      inArray(internetPublicacoes.fonteRef, ids.map((id) => `morte:${id}`)),
    )).all(),
    auditoria: tx.select().from(auditLogs).where(and(eq(auditLogs.campaignId, campaignId),
      or(like(auditLogs.action, "vampiro.%"), and(
        eq(auditLogs.action, "personagem_morreu"),
        inArray(sql`json_extract(${auditLogs.detail}, '$.characterId')`, ids),
      )),
    )).all(),
  } satisfies HistoricoVampirico;
}

export function assinarHistoricoVampirico(chave: Buffer, campaignId: string, estado: EstadoCampanha): string {
  const ps = fichas(estado);
  const ids = new Set(ps.map((p) => p.id));
  const caixoes = new Set(ps.map((p) => lerVampiro({ [CHAVE_VAMPIRO]: p.vampiro }).caixao?.itemId));
  const { assinatura: _assinatura, ...historico } = estado.historicoVampirico ?? {};
  return createHmac("sha256", chave).update(jsonCanonico({
    dominio: "vampiros.v1", campaignId, fichas: ps, historico,
    inventario: (estado.inventoryEntries ?? []).filter((i) => caixoes.has(i.id)),
    ocorrencias: (estado.deathOccurrences ?? []).filter((m) => ids.has(m.victimCharacterId)),
  })).digest("hex");
}

export function verificarHistoricoVampirico(estado: EstadoCampanha, chave?: Buffer | null, cid?: string | null) {
  if (!estado.historicoVampirico && !fichas(estado).length) return;
  const sig = estado.historicoVampirico?.assinatura;
  if (!chave || !cid || typeof sig !== "string" || !/^[a-f0-9]{64}$/.test(sig)
    || !timingSafeEqual(Buffer.from(sig, "hex"), Buffer.from(assinarHistoricoVampirico(chave, cid, estado), "hex"))) {
    throw new Error("Histórico vampírico sem assinatura válida da instalação");
  }
}

const data = (valor: Date | string | null) => typeof valor === "string" ? new Date(valor) : valor;

export function restaurarHistoricoVampirico(tx: Tx, h: HistoricoVampirico | undefined, cid: string) {
  if (!h) return;
  // Em campanha existente o relógio continua correndo; uma campanha
  // importada sem relógio herda a posição necessária para o retorno.
  tx.insert(campaignRelogioMundo).values({ campaignId: cid, acumuladoMs: h.mundoMs,
    vivo: false, heartbeatMs: 0, atualizadoEm: Date.now(),
  }).onConflictDoNothing().run();
  for (const p of h.publicacoes) {
    tx.insert(internetPublicacoes).values({ ...p, campaignId: cid,
      createdAt: data(p.createdAt)!, updatedAt: data(p.updatedAt)!,
      publicadoEm: data(p.publicadoEm), expiresAt: data(p.expiresAt), retiradoEm: data(p.retiradoEm),
    }).onConflictDoNothing().run();
  }
  for (const a of h.auditoria) {
    const actorId = a.actorId && tx.select({ id: users.id }).from(users).where(eq(users.id, a.actorId)).get() ? a.actorId : null;
    tx.insert(auditLogs).values({ ...a, actorId, guildId: null, campaignId: cid,
      createdAt: data(a.createdAt)!,
    }).onConflictDoNothing().run();
  }
}
