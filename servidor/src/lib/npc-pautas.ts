// Pautas editoriais NPC (#411 — contrato TG 7259342819 + adendo
// 7259507737 + reforços Dono 7259422483): trabalho editorial do NPC,
// NUNCA fato — não toca timeline/memória até a publicação. Emissor =
// mestre, ação explícita; NPCs não se auto-atribuem no MVP.
//
// Máquina de estados com CAS dentro da tx:
//   aberta → em_apuracao → pronta → publicada
//   qualquer estado não-final → descartada (aberta→descartada direto)
// Transições auditadas em audit_logs (trilha administrativa — nunca
// narrativa). TETO_COBERTURAS=3 por evento-fonte contado na mesma tx
// do INSERT. Publicação = tx única: revalida pauta pronta + gate de
// ofício NaTx + fonte pública + compõe texto allowlisted + memória
// 'investigou' do autor — tudo ou nada.
import crypto from "node:crypto";
import { and, desc, eq, ne } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  auditLogs, characters, npcPautas,
} from "../db/schema.js";
import type { Tx } from "./titularidade.js";
import { registrarMemoriaNpc } from "./npc-memoria.js";
import { comporDaFonte, resolverFontePublicaNaTx, type FonteTipada } from "./internet-fontes.js";
import { publicarComoNpcNaTx, type NaturezaPublicacaoNpc } from "./internet-npc.js";

const db = getDb();

/** Coberturas simultâneas por evento-fonte (contrato TG §1). */
export const TETO_COBERTURAS = 3;

export type StatusPauta = "aberta" | "em_apuracao" | "pronta" | "publicada" | "descartada";

/** Transições válidas da máquina — 'publicada' só via /publicar. */
const TRANSICOES: Record<StatusPauta, StatusPauta[]> = {
  aberta: ["em_apuracao", "descartada"],
  em_apuracao: ["pronta", "descartada"],
  pronta: ["descartada"],
  publicada: [],
  descartada: [],
};

export interface PautaRow {
  id: string; campaignId: string; eventoRef: string; personagemId: string;
  status: string; publicacaoId: string | null; criadoPor: string | null;
  publicadaEm: Date | null; createdAt: Date; updatedAt: Date;
}

export type ResultadoPauta<T> =
  | { ok: true; valor: T; replay?: boolean }
  | { ok: false; codigo: string };

function parseEventoRef(ref: string): FonteTipada | null {
  const m = /^civil_registry_event:([A-Za-z0-9-]{1,80})$/.exec(ref.trim());
  return m ? { fonteTipo: "civil_registry_event", fonteId: m[1] } : null;
}

function auditPauta(tx: Tx, cid: string, atorId: string | null, acao: string, detail: Record<string, unknown>) {
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: atorId, campaignId: cid, guildId: null,
    action: acao, detail, createdAt: new Date(),
  }).run();
}

/** POST /npc/pautas — cria pauta para um fato civil público
 *  confirmado. Dedupe por UNIQUE(campaignId,eventoRef,personagemId):
 *  replay retorna a existente. Teto de coberturas + INSERT na mesma
 *  tx (Dono P2-5). */
export function criarPauta(
  cid: string, atorId: string,
  input: { eventoRef: string; personagemId: string },
): ResultadoPauta<PautaRow> {
  const fonte = parseEventoRef(input.eventoRef);
  if (!fonte) return { ok: false, codigo: "evento_ref_invalido" };

  let resultado: ResultadoPauta<PautaRow> = { ok: false, codigo: "falha_interna" };
  db.transaction((tx) => {
    // Fonte elegível: evento civil da campanha com projeção
    // confirmado+publica — defesa em profundidade já na criação.
    const src = resolverFontePublicaNaTx(tx, cid, fonte);
    if (!src.ok) { resultado = { ok: false, codigo: src.codigo }; return; }

    // NPC apto a pauta: is_npc + aprovado (mesmo conjunto do gate de
    // publicação — 'reaberta' segue publicável).
    const [pers] = tx.select({ isNpc: characters.isNpc, status: characters.status })
      .from(characters)
      .where(and(eq(characters.id, input.personagemId), eq(characters.campaignId, cid)))
      .limit(1).all();
    if (!pers?.isNpc || (pers.status !== "aprovada" && pers.status !== "reaberta")) {
      resultado = { ok: false, codigo: "personagem_invalido" };
      return;
    }

    // TETO_COBERTURAS sob concorrência: contagem de pautas ativas
    // (não descartadas) por eventoRef + INSERT na MESMA tx.
    const ativas = tx.select({ id: npcPautas.id, personagemId: npcPautas.personagemId })
      .from(npcPautas)
      .where(and(
        eq(npcPautas.campaignId, cid),
        eq(npcPautas.eventoRef, input.eventoRef.trim()),
        ne(npcPautas.status, "descartada"),
      )).all();
    const distintas = new Set(ativas.map((p) => p.personagemId));
    const jaTem = ativas.some((p) => p.personagemId === input.personagemId);
    if (!jaTem && distintas.size >= TETO_COBERTURAS) {
      resultado = { ok: false, codigo: "teto_coberturas" };
      return;
    }

    const agora = new Date();
    const id = crypto.randomUUID();
    const ins = tx.insert(npcPautas).values({
      id, campaignId: cid, eventoRef: input.eventoRef.trim(),
      personagemId: input.personagemId, status: "aberta",
      publicacaoId: null, criadoPor: atorId,
      publicadaEm: null, createdAt: agora, updatedAt: agora,
    }).onConflictDoNothing().run();
    const [row] = tx.select().from(npcPautas)
      .where(and(
        eq(npcPautas.campaignId, cid),
        eq(npcPautas.eventoRef, input.eventoRef.trim()),
        eq(npcPautas.personagemId, input.personagemId),
      )).limit(1).all();
    if (!row) { resultado = { ok: false, codigo: "falha_interna" }; return; }
    const replay = (ins.changes ?? 0) === 0;
    if (!replay) {
      auditPauta(tx, cid, atorId, "npc_pauta.criar", {
        pautaId: row.id, eventoRef: row.eventoRef, personagemId: row.personagemId,
      });
    }
    resultado = { ok: true, valor: row as PautaRow, replay };
  });
  return resultado;
}

export function listarPautas(cid: string, status?: string): PautaRow[] {
  const rows = db.select().from(npcPautas)
    .where(and(
      eq(npcPautas.campaignId, cid),
      status ? eq(npcPautas.status, status) : undefined,
    ))
    .orderBy(desc(npcPautas.createdAt))
    .limit(200)
    .all();
  return rows as PautaRow[];
}

export function obterPauta(cid: string, pautaId: string): PautaRow | null {
  const [row] = db.select().from(npcPautas)
    .where(and(eq(npcPautas.id, pautaId), eq(npcPautas.campaignId, cid)))
    .limit(1).all();
  return (row as PautaRow | undefined) ?? null;
}

/** POST /npc/pautas/:id/avancar — transição com CAS de status dentro
 *  da tx (UPDATE ... WHERE status=<atual>; changes=0 → 409). */
export function avancarPauta(
  cid: string, pautaId: string, para: string, atorId: string,
): ResultadoPauta<PautaRow> {
  if (!(para in TRANSICOES)) return { ok: false, codigo: "transicao_invalida" };
  let resultado: ResultadoPauta<PautaRow> = { ok: false, codigo: "falha_interna" };
  db.transaction((tx) => {
    const [pauta] = tx.select().from(npcPautas)
      .where(and(eq(npcPautas.id, pautaId), eq(npcPautas.campaignId, cid)))
      .limit(1).all();
    if (!pauta) { resultado = { ok: false, codigo: "pauta_inexistente" }; return; }
    const de = pauta.status as StatusPauta;
    if (!TRANSICOES[de]?.includes(para as StatusPauta)) {
      resultado = { ok: false, codigo: "transicao_invalida" };
      return;
    }
    const agora = new Date();
    const upd = tx.update(npcPautas)
      .set({ status: para, updatedAt: agora })
      .where(and(
        eq(npcPautas.id, pautaId),
        eq(npcPautas.campaignId, cid),
        eq(npcPautas.status, de),
      )).run();
    if ((upd.changes ?? 0) === 0) {
      resultado = { ok: false, codigo: "conflito_estado" };
      return;
    }
    auditPauta(tx, cid, atorId, "npc_pauta.transicao", {
      pautaId, de, para, eventoRef: pauta.eventoRef,
    });
    const [row] = tx.select().from(npcPautas)
      .where(eq(npcPautas.id, pautaId)).limit(1).all();
    resultado = { ok: true, valor: row as PautaRow };
  });
  return resultado;
}

/** POST /npc/pautas/:id/publicar — tx única e atômica:
 *  fonte revalidada pública → gate de ofício NaTx → texto (composição
 *  allowlisted ou edição do mestre marcada) → publicação + vínculo
 *  tipado → memória 'investigou' do autor → CAS pauta→publicada.
 *  Qualquer falha aborta TUDO (rollback da tx). */
export function publicarPauta(
  cid: string, pautaId: string, atorId: string,
  input: { titulo?: string; corpo?: string; natureza?: string; orgaoId?: string },
): ResultadoPauta<PautaRow> {
  const natureza = (input.natureza ?? "reportagem") as NaturezaPublicacaoNpc;
  if (natureza !== "reportagem" && natureza !== "comunicado") {
    return { ok: false, codigo: "natureza_invalida" };
  }
  let resultado: ResultadoPauta<PautaRow> = { ok: false, codigo: "falha_interna" };
  // Exceção dentro da tx aborta tudo (rollback) e propaga — nunca
  // commita publicação/memória/pauta parcial.
  db.transaction((tx) => {
      const [pauta] = tx.select().from(npcPautas)
        .where(and(eq(npcPautas.id, pautaId), eq(npcPautas.campaignId, cid)))
        .limit(1).all();
      if (!pauta) { resultado = { ok: false, codigo: "pauta_inexistente" }; return; }
      // Replay idempotente: já publicada → devolve a publicação.
      if (pauta.status === "publicada" && pauta.publicacaoId) {
        resultado = { ok: true, valor: pauta as PautaRow, replay: true };
        return;
      }
      if (pauta.status !== "pronta") {
        resultado = { ok: false, codigo: "estado_invalido" };
        return;
      }

      // Fonte revalidada na tx (defesa em profundidade INTER B1): se a
      // fonte perdeu a projeção pública desde a criação → rejeita sem
      // marcar a pauta.
      const fonte = parseEventoRef(pauta.eventoRef);
      if (!fonte) { resultado = { ok: false, codigo: "evento_ref_invalido" }; return; }
      const src = resolverFontePublicaNaTx(tx, cid, fonte);
      if (!src.ok) { resultado = { ok: false, codigo: src.codigo }; return; }
      const evento = src.fonte.evento;

      // Texto: composição factual allowlisted OU texto do mestre
      // (marcado como edição editorial no audit — Dono P1-4).
      let titulo = input.titulo?.trim();
      let corpo = input.corpo;
      let edicaoMestre = false;
      if (titulo || corpo) {
        if (!titulo || !corpo) { resultado = { ok: false, codigo: "texto_incompleto" }; return; }
        edicaoMestre = true;
      } else {
        const composto = comporDaFonte(tx, cid, src.fonte);
        if (!composto) { resultado = { ok: false, codigo: "dados_insuficientes" }; return; }
        titulo = composto.titulo;
        corpo = composto.corpo;
      }

      // Publicação + gate NaTx + fonte tipada — tudo dentro desta tx.
      const pub = publicarComoNpcNaTx(tx, {
        campaignId: cid, characterId: pauta.personagemId,
        natureza, titulo, corpo: corpo!,
        fonteRef: `npc_pauta:${pauta.id}`,
        orgaoId: input.orgaoId,
        fonte, textoFornecidoPeloMestre: edicaoMestre, tx,
      });
      if (!pub.ok) { resultado = { ok: false, codigo: pub.codigo }; return; }

      // Memória 'investigou' do autor — SÓ após fonte validada e
      // apuração concluída (status 'pronta'); dedupe pela UNIQUE de
      // npc_memoria; adquiridoEm = data do evento-fonte.
      registrarMemoriaNpc(tx, {
        campaignId: cid, characterId: pauta.personagemId,
        fonteTipo: "civil_registry_event", fonteId: evento.id,
        canal: "investigou", confianca: "certeza",
        adquiridoEm: evento.createdAt, visibilidadeFonte: "publica",
      });

      // CAS final: pronta→publicada (changes=0 → conflito; na prática
      // a tx única já serializa, mas a guarda fica para defesa).
      const agora = new Date();
      const upd = tx.update(npcPautas)
        .set({ status: "publicada", publicacaoId: pub.publicacaoId, publicadaEm: agora, updatedAt: agora })
        .where(and(
          eq(npcPautas.id, pautaId),
          eq(npcPautas.campaignId, cid),
          eq(npcPautas.status, "pronta"),
        )).run();
      if ((upd.changes ?? 0) === 0) {
        resultado = { ok: false, codigo: "conflito_estado" };
        return;
      }
      auditPauta(tx, cid, atorId, "npc_pauta.transicao", {
        pautaId, de: "pronta", para: "publicada",
        publicacaoId: pub.publicacaoId, replay: !!pub.replay,
      });
      auditPauta(tx, cid, atorId, "npc_pauta.publicar", {
        pautaId, publicacaoId: pub.publicacaoId, natureza,
        edicaoEditorialMestre: edicaoMestre,
      });
      const [row] = tx.select().from(npcPautas)
        .where(eq(npcPautas.id, pautaId)).limit(1).all();
      resultado = { ok: true, valor: row as PautaRow };
    });
  return resultado;
}
