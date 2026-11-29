// Timeline compartilhada da campanha (1.1.3, #411 — contrato TG
// tg-411-timeline-memoria): projeção INDEXADA das fontes verdadeiras.
// Nunca segunda fonte de verdade, nunca ingestão de audit_logs, nunca
// conteúdo copiado — só ponteiros + metadados de acesso.
// Servidor desligado = mundo congelado: nada aqui roda por timer.
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { campaignTimeline, civilRegistryEvents, characters } from "../db/schema.js";
import type { Tx } from "./titularidade.js";
import { registrarMemoriaNpc } from "./npc-memoria.js";

const db = getDb();

export type VisibilidadeTimeline = "publica" | "restrita" | "privada";
export type StatusCanonicoTimeline = "confirmado" | "proposto" | "mecanico";

/** Insere a projeção do evento-fonte na MESMA tx do evento de domínio.
 *  Idempotente por construção: UNIQUE(campaignId,fonteTipo,fonteId) +
 *  onConflictDoNothing — backfill/replay nunca duplica.
 *  Retorna o id da linha de timeline (novo ou já existente). */
export function projetarTimeline(
  tx: Tx,
  e: {
    campaignId: string;
    fonteTipo: string;
    fonteId: string;
    entidadeTipo?: string | null;
    entidadeId?: string | null;
    personagemId?: string | null;
    tempoMundo?: string | null;
    statusCanonico: StatusCanonicoTimeline;
    visibilidade: VisibilidadeTimeline;
  },
): string {
  const id = crypto.randomUUID();
  tx.insert(campaignTimeline).values({
    id,
    campaignId: e.campaignId,
    fonteTipo: e.fonteTipo,
    fonteId: e.fonteId,
    entidadeTipo: e.entidadeTipo ?? null,
    entidadeId: e.entidadeId ?? null,
    personagemId: e.personagemId ?? null,
    tempoMundo: e.tempoMundo ?? null,
    statusCanonico: e.statusCanonico,
    visibilidade: e.visibilidade,
    createdAt: new Date(),
  }).onConflictDoNothing().run();
  const [row] = tx.select({ id: campaignTimeline.id }).from(campaignTimeline)
    .where(and(
      eq(campaignTimeline.campaignId, e.campaignId),
      eq(campaignTimeline.fonteTipo, e.fonteTipo),
      eq(campaignTimeline.fonteId, e.fonteId),
    )).limit(1).all();
  return row?.id ?? id;
}

/** Backfill one-shot idempotente (contrato §2 + adjudicação Dono
 *  7258444251): percorre civil_registry_events e projeta + deriva
 *  memória dos sujeitos NPC. Escopo opcional por campanha.
 *  Execução manual/administrativa — nunca em db:migrate, nunca em
 *  boot (use scripts/backfill-timeline-411.mjs). Reexecutar é
 *  seguro (UNIQUE + dedupe de memória). */
export function backfillTimelineCivil(campaignId?: string): { projetados: number; memorias: number } {
  let projetados = 0;
  let memorias = 0;
  const eventos = campaignId
    ? db.select().from(civilRegistryEvents).where(eq(civilRegistryEvents.campaignId, campaignId)).all()
    : db.select().from(civilRegistryEvents).all();
  for (const ev of eventos) {
    db.transaction((tx) => {
      projetarTimeline(tx, {
        campaignId: ev.campaignId,
        fonteTipo: "civil_registry_event",
        fonteId: ev.id,
        entidadeTipo: ev.entidade,
        entidadeId: ev.entidadeId,
        personagemId: ev.characterId,
        statusCanonico: "confirmado",
        visibilidade: "publica",
      });
      projetados++;
      if (ev.characterId && registrarMemoriaDoSujeitoNpc(tx, ev.campaignId, ev.characterId, ev.acao, "civil_registry_event", ev.id, ev.createdAt)) {
        memorias++;
      }
    });
  }
  return { projetados, memorias };
}

/** Regra MVP de memória (contrato §3 + adjudicação Dono 7258444251):
 *  só o SUJEITO do ato civil quando é NPC aprovado ganha 'participou'.
 *  'civil.criar' NUNCA gera memória — NPCs de lote nascem sem memória
 *  (o nascimento é o ato que o materializa, não algo que ele "lembra").
 *  Propagação territorial e demais canais são fatias futuras. */
export function registrarMemoriaDoSujeitoNpc(
  tx: Tx,
  campaignId: string,
  characterId: string,
  acao: string,
  fonteTipo: string,
  fonteId: string,
  adquiridoEm: Date,
): boolean {
  if (acao === "civil.criar") return false;
  const [char] = tx.select({ isNpc: characters.isNpc, status: characters.status })
    .from(characters)
    .where(and(eq(characters.id, characterId), eq(characters.campaignId, campaignId)))
    .limit(1).all();
  if (!char || !char.isNpc || char.status !== "aprovada") return false;
  return registrarMemoriaNpc(tx, {
    campaignId, characterId, fonteTipo, fonteId,
    canal: "participou", confianca: "certeza", adquiridoEm,
    visibilidadeFonte: "publica",
  });
}
