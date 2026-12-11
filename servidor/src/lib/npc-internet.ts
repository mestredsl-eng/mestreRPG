import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { characters, internetPublicacoes, npcMemoria } from "../db/schema.js";
import { morteVigente } from "./morte.js";
import { gateInternetDoNpcNaTx } from "./gate-internet.js";
import { registrarMemoriaNpc, type ConfiancaMemoria } from "./npc-memoria.js";
import type { Tx } from "./titularidade.js";

const STATUS_NPC_ELEGIVEL = ["aprovada", "reaberta"] as const;
export const NPC_INTERNET_LEITURA_PADRAO = 2;
export const NPC_INTERNET_LEITURA_MAX = 3;

/** Natureza editorial define confiança, nunca o título/corpo da notícia. */
export function confiancaDaNaturezaPublicacao(natureza: string | null): ConfiancaMemoria {
  if (natureza === "fato") return "certeza";
  if (natureza === "rumor") return "duvidoso";
  return "provavel";
}

export interface CursorNoticiasNpc {
  publicadoEmMs: number;
  id: string;
}

export interface ResultadoLeituraNoticiasNpc {
  lidas: number;
  examinadas: number;
  cursor: CursorNoticiasNpc | null;
  motivo: "noticias_publicas_lidas" | "gate_internet_nao_atendido" | "sem_noticias_publicas" | "personagem_inapto";
}

export const NPC_INTERNET_CANDIDATAS_MAX = 50;

/**
 * NPC consulta somente notícias publicadas com visibilidade de campanha.
 * Não cria conta/sessão, não lê feed de contatos, não copia título/corpo
 * e não incrementa viewsCount de contas humanas.
 *
 * O gate reutiliza o mesmo avaliador puro de competência/conhecimento/
 * dispositivo do Internet humano, mas não exige membership ou socket.
 */
export function lerNoticiasPublicasNpcNaTx(
  tx: Tx,
  campaignId: string,
  characterId: string,
  agora: Date,
  limite = NPC_INTERNET_LEITURA_PADRAO,
  cursorAnterior: CursorNoticiasNpc | null = null,
): ResultadoLeituraNoticiasNpc {
  const [personagem] = tx.select().from(characters).where(and(
    eq(characters.id, characterId),
    eq(characters.campaignId, campaignId),
    eq(characters.isNpc, true),
    inArray(characters.status, [...STATUS_NPC_ELEGIVEL]),
  )).limit(1).all();

  if (!personagem || morteVigente((personagem.data ?? {}) as Record<string, unknown>)) {
    return { lidas: 0, examinadas: 0, cursor: cursorAnterior, motivo: "personagem_inapto" };
  }

  const gate = gateInternetDoNpcNaTx(tx, personagem);
  if (!gate.elegivel) {
    return { lidas: 0, examinadas: 0, cursor: cursorAnterior, motivo: "gate_internet_nao_atendido" };
  }

  const teto = Math.max(1, Math.min(Math.floor(limite), NPC_INTERNET_LEITURA_MAX));
  const baseWhere = [
    eq(internetPublicacoes.campaignId, campaignId),
    eq(internetPublicacoes.tipo, "noticia"),
    eq(internetPublicacoes.status, "publicado"),
    eq(internetPublicacoes.visibilidade, "campanha"),
    isNotNull(internetPublicacoes.publicadoEm),
    isNull(internetPublicacoes.retiradoEm),
    or(isNull(internetPublicacoes.expiresAt), gt(internetPublicacoes.expiresAt, agora))!,
  ];
  // Primeira leitura: somente a janela das 50 notícias mais recentes,
  // processada da mais antiga para a mais nova. Leituras seguintes usam
  // keyset (publicadoEm,id) persistido em __simulacao. Assim o custo por
  // NPC fica limitado a 50 publicações + 50 memórias, sem anti-join que
  // possa varrer indefinidamente milhares de notícias já conhecidas.
  const loteDesc = cursorAnterior
    ? null
    : tx.select({
        id: internetPublicacoes.id,
        natureza: internetPublicacoes.natureza,
        publicadoEm: internetPublicacoes.publicadoEm,
      }).from(internetPublicacoes).where(and(...baseWhere))
        .orderBy(desc(internetPublicacoes.publicadoEm), desc(internetPublicacoes.id))
        .limit(NPC_INTERNET_CANDIDATAS_MAX).all();
  const candidatas = cursorAnterior
    ? tx.select({
        id: internetPublicacoes.id,
        natureza: internetPublicacoes.natureza,
        publicadoEm: internetPublicacoes.publicadoEm,
      }).from(internetPublicacoes).where(and(
        ...baseWhere,
        or(
          gt(internetPublicacoes.publicadoEm, new Date(cursorAnterior.publicadoEmMs)),
          and(
            eq(internetPublicacoes.publicadoEm, new Date(cursorAnterior.publicadoEmMs)),
            gt(internetPublicacoes.id, cursorAnterior.id),
          ),
        )!,
      )).orderBy(asc(internetPublicacoes.publicadoEm), asc(internetPublicacoes.id))
        .limit(NPC_INTERNET_CANDIDATAS_MAX).all()
    : (loteDesc ?? []).reverse();

  const idsCandidatas = candidatas.map((noticia) => noticia.id);
  const memoriasExistentes = idsCandidatas.length
    ? tx.select({ fonteId: npcMemoria.fonteId }).from(npcMemoria).where(and(
        eq(npcMemoria.campaignId, campaignId),
        eq(npcMemoria.characterId, characterId),
        eq(npcMemoria.fonteTipo, "internet_publicacao"),
        inArray(npcMemoria.fonteId, idsCandidatas),
      )).all()
    : [];
  const fontesConhecidas = new Set(memoriasExistentes.map((memoria) => memoria.fonteId));

  let lidas = 0;
  let examinadas = 0;
  let cursor: CursorNoticiasNpc | null = cursorAnterior;
  for (const noticia of candidatas) {
    if (!noticia.publicadoEm) continue;
    examinadas++;
    cursor = { publicadoEmMs: noticia.publicadoEm.getTime(), id: noticia.id };
    if (fontesConhecidas.has(noticia.id)) continue;

    const criada = registrarMemoriaNpc(tx, {
      campaignId,
      characterId,
      fonteTipo: "internet_publicacao",
      fonteId: noticia.id,
      canal: "informado",
      confianca: confiancaDaNaturezaPublicacao(noticia.natureza),
      visibilidadeFonte: "publica",
      // Registra quando o NPC realmente tomou conhecimento, não a data
      // em que o evento aconteceu/publicação saiu.
      adquiridoEm: agora,
    });
    if (criada) lidas++;
    if (lidas >= teto) break;
  }

  return {
    lidas,
    examinadas,
    cursor,
    motivo: lidas > 0 ? "noticias_publicas_lidas" : "sem_noticias_publicas",
  };
}
