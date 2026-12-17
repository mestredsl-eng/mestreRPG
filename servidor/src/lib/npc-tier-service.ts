import { and, eq } from "drizzle-orm";
import { auditLogs, characters } from "../db/schema.js";
import type { Tx } from "./titularidade.js";
import { registrarEventoCivil } from "./civil-organs.js";
import { comTierNpc, tierNpcDe, type TierNpc } from "./npc-tier.js";

export class TierNpcErro extends Error {
  constructor(public readonly status: number, public readonly codigo: string) {
    super(codigo);
  }
}

/** Transição explícita e Mestre-only do tier de ameaça de um NPC.
 *  A transação e o evento civil mantêm o marcador protegido e auditável;
 *  não modifica espécie, controlador, nível de detalhe, HP ou atributos. */
export function transitarTierNpcNaTx(
  tx: Tx,
  opts: {
    campaignId: string;
    actorId?: string;
    personagem: typeof characters.$inferSelect;
    tier: TierNpc;
    motivo: string;
  },
) {
  const p = opts.personagem;
  if (p.isNpc !== true) throw new TierNpcErro(422, "tier_so_para_npc");
  if (p.status === "arquivado") throw new TierNpcErro(409, "npc_arquivado");

  const dados = p.data && typeof p.data === "object" && !Array.isArray(p.data)
    ? p.data as Record<string, unknown> : {};
  const de = tierNpcDe(dados);
  if (de === opts.tier) {
    return { personagem: p, de, para: opts.tier, inalterado: true };
  }

  const motivo = opts.motivo.trim();
  if (!motivo) throw new TierNpcErro(422, "tier_exige_motivo");
  const data = comTierNpc(dados, opts.tier);
  const agora = new Date();

  tx.update(characters).set({ data, updatedAt: agora })
    .where(and(
      eq(characters.id, p.id),
      eq(characters.campaignId, opts.campaignId),
      eq(characters.isNpc, true),
    )).run();

  const detalhe = { npcId: p.id, de, para: opts.tier, motivo };
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(),
    actorId: opts.actorId ?? null,
    campaignId: opts.campaignId,
    guildId: null,
    action: "npc.tier",
    detail: detalhe,
    createdAt: agora,
  }).run();

  registrarEventoCivil(tx, {
    campaignId: opts.campaignId,
    atorId: opts.actorId ?? null,
    characterId: p.id,
    acao: "npc.tier",
    entidade: "npc_character",
    entidadeId: p.id,
    antes: { tier: de },
    depois: { tier: opts.tier, motivo },
    camposRestritosAlterados: true,
  });

  return { personagem: { ...p, data }, de, para: opts.tier, inalterado: false };
}
