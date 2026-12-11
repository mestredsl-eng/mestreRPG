import { and, desc, eq, gt, inArray, isNotNull, isNull, or } from "drizzle-orm";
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

export interface ResultadoLeituraNoticiasNpc {
  lidas: number;
  motivo: "noticias_publicas_lidas" | "gate_internet_nao_atendido" | "sem_noticias_publicas" | "personagem_inapto";
}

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
): ResultadoLeituraNoticiasNpc {
  const [personagem] = tx.select().from(characters).where(and(
    eq(characters.id, characterId),
    eq(characters.campaignId, campaignId),
    eq(characters.isNpc, true),
    inArray(characters.status, [...STATUS_NPC_ELEGIVEL]),
  )).limit(1).all();

  if (!personagem || morteVigente((personagem.data ?? {}) as Record<string, unknown>)) {
    return { lidas: 0, motivo: "personagem_inapto" };
  }

  const gate = gateInternetDoNpcNaTx(tx, personagem);
  if (!gate.elegivel) {
    return { lidas: 0, motivo: "gate_internet_nao_atendido" };
  }

  const teto = Math.max(1, Math.min(Math.floor(limite), NPC_INTERNET_LEITURA_MAX));
  // Mesma superfície pública do feed W4: só campanha, publicada e não
  // retirada/expirada. 'contatos' exige contas e arestas aceitas; NPCs não
  // têm conta diegética e portanto jamais leem esse conteúdo.
  const candidatas = tx.select({
    id: internetPublicacoes.id,
    natureza: internetPublicacoes.natureza,
    publicadoEm: internetPublicacoes.publicadoEm,
  }).from(internetPublicacoes).where(and(
    eq(internetPublicacoes.campaignId, campaignId),
    eq(internetPublicacoes.tipo, "noticia"),
    eq(internetPublicacoes.status, "publicado"),
    eq(internetPublicacoes.visibilidade, "campanha"),
    isNotNull(internetPublicacoes.publicadoEm),
    isNull(internetPublicacoes.retiradoEm),
    or(isNull(internetPublicacoes.expiresAt), gt(internetPublicacoes.expiresAt, agora))!,
  )).orderBy(desc(internetPublicacoes.publicadoEm), desc(internetPublicacoes.id))
    .limit(12).all();

  if (candidatas.length === 0) {
    return { lidas: 0, motivo: "sem_noticias_publicas" };
  }

  // Consultar só as referências desta pequena página mantém a leitura
  // limitada por NPC/tick; o UNIQUE no banco continua sendo a trava final.
  const ids = candidatas.map((p) => p.id);
  const existentes = tx.select({ fonteId: npcMemoria.fonteId }).from(npcMemoria).where(and(
    eq(npcMemoria.campaignId, campaignId),
    eq(npcMemoria.characterId, characterId),
    eq(npcMemoria.fonteTipo, "internet_publicacao"),
    inArray(npcMemoria.fonteId, ids),
    isNull(npcMemoria.desatualizadoEm),
  )).all();
  const jaLidas = new Set(existentes.map((m) => m.fonteId));

  let lidas = 0;
  for (const noticia of candidatas) {
    if (lidas >= teto) break;
    if (jaLidas.has(noticia.id) || !noticia.publicadoEm) continue;

    // adquirida a partir do instante em que a publicação se tornou pública;
    // a memória guarda somente a referência e sua confiança editorial.
    const criada = registrarMemoriaNpc(tx, {
      campaignId,
      characterId,
      fonteTipo: "internet_publicacao",
      fonteId: noticia.id,
      canal: "informado",
      confianca: confiancaDaNaturezaPublicacao(noticia.natureza),
      visibilidadeFonte: "publica",
      adquiridoEm: noticia.publicadoEm,
    });
    if (criada) {
      jaLidas.add(noticia.id);
      lidas++;
    }
  }

  return lidas > 0
    ? { lidas, motivo: "noticias_publicas_lidas" }
    : { lidas: 0, motivo: "sem_noticias_publicas" };
}
