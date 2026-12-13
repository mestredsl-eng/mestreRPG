import { and, desc, eq, gt, inArray, isNotNull, isNull, lt, or } from "drizzle-orm";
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
  /** Timestamp de ordenação por updatedAt (sem alterar a primeira publicação). */
  ordenadoEmMs: number;
  id: string;
  ordem: "updated_at_v1";
  modo?: "recentes" | "historico";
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
  // Cursores anteriores eram ordenados por publicadoEm; reinicia uma vez.
  // updatedAt permite reencontrar conteúdo restaurado/modificado sem reescrever
  // publicadoEm, que continua representando a primeira publicação.
  const cursorValido = cursorAnterior?.ordem === "updated_at_v1"
    && typeof cursorAnterior.ordenadoEmMs === "number"
    && Number.isFinite(cursorAnterior.ordenadoEmMs)
      ? cursorAnterior : null;

  const [personagem] = tx.select().from(characters).where(and(
    eq(characters.id, characterId),
    eq(characters.campaignId, campaignId),
    eq(characters.isNpc, true),
    inArray(characters.status, [...STATUS_NPC_ELEGIVEL]),
  )).limit(1).all();

  if (!personagem || morteVigente((personagem.data ?? {}) as Record<string, unknown>)) {
    return { lidas: 0, examinadas: 0, cursor: cursorValido, motivo: "personagem_inapto" };
  }

  const gate = gateInternetDoNpcNaTx(tx, personagem);
  if (!gate.elegivel) {
    return { lidas: 0, examinadas: 0, cursor: cursorValido, motivo: "gate_internet_nao_atendido" };
  }

  const teto = Number.isNaN(limite) ? NPC_INTERNET_LEITURA_PADRAO
    : Math.max(1, Math.min(Math.floor(limite), NPC_INTERNET_LEITURA_MAX));
  const baseWhere = [
    eq(internetPublicacoes.campaignId, campaignId),
    eq(internetPublicacoes.tipo, "noticia"),
    eq(internetPublicacoes.status, "publicado"),
    eq(internetPublicacoes.visibilidade, "campanha"),
    isNotNull(internetPublicacoes.publicadoEm),
    isNull(internetPublicacoes.retiradoEm),
    or(isNull(internetPublicacoes.expiresAt), gt(internetPublicacoes.expiresAt, agora))!,
  ];
  const modoHistorico = cursorValido?.modo === "historico";
  // Cada llamada usa una sola página acotada. La ordenación por updatedAt
  // vuelve a incorporar publicaciones restauradas o editadas.
  const candidatas = modoHistorico
    ? tx.select({
        id: internetPublicacoes.id,
        natureza: internetPublicacoes.natureza,
        publicadoEm: internetPublicacoes.publicadoEm,
        atualizadoEm: internetPublicacoes.updatedAt,
      }).from(internetPublicacoes).where(and(
        ...baseWhere,
        or(
          lt(internetPublicacoes.updatedAt, new Date(cursorValido!.ordenadoEmMs)),
          and(
            eq(internetPublicacoes.updatedAt, new Date(cursorValido!.ordenadoEmMs)),
            lt(internetPublicacoes.id, cursorValido!.id),
          ),
        )!,
      )).orderBy(desc(internetPublicacoes.updatedAt), desc(internetPublicacoes.id))
        .limit(NPC_INTERNET_CANDIDATAS_MAX).all()
    : tx.select({
        id: internetPublicacoes.id,
        natureza: internetPublicacoes.natureza,
        publicadoEm: internetPublicacoes.publicadoEm,
        atualizadoEm: internetPublicacoes.updatedAt,
      }).from(internetPublicacoes).where(and(...baseWhere))
        .orderBy(desc(internetPublicacoes.updatedAt), desc(internetPublicacoes.id))
        .limit(NPC_INTERNET_CANDIDATAS_MAX).all().reverse();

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
  let cursor: CursorNoticiasNpc | null = cursorValido;
  for (const noticia of candidatas) {
    if (!noticia.publicadoEm) continue;
    examinadas++;
    if (modoHistorico) {
      cursor = {
        ordenadoEmMs: noticia.atualizadoEm.getTime(),
        id: noticia.id,
        ordem: "updated_at_v1",
        modo: "historico",
      };
    }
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
    if (lidas >= teto) {
      if (modoHistorico && cursor) {
        cursor = { ...cursor, modo: "recentes" };
      } else if (!modoHistorico) {
        // Mesmo quando a janela recente atinge o teto, reserva a próxima
        // chamada para o histórico. Sem âncora anterior, inicia abaixo da
        // notícia mais antiga da janela atual; com âncora, retoma de onde
        // a última página histórica parou. Assim, chegadas contínuas não
        // monopolizam o orçamento de leitura.
        if (candidatas.length < NPC_INTERNET_CANDIDATAS_MAX) {
          // Página curta: todas as publicações mais recentes cabem nela.
          // Repetimos o feed para consumir itens posteriores ainda não lidos;
          // não há página histórica abaixo da primeira linha a varrer.
          cursor = cursorValido ? { ...cursorValido, modo: "recentes" } : null;
        } else {
          // Página cheia: pode haver história mais antiga fora do limite.
          const ancora = cursorValido ?? (candidatas[0]?.atualizadoEm
            ? { ordenadoEmMs: candidatas[0].atualizadoEm.getTime(), id: candidatas[0].id, ordem: "updated_at_v1" as const }
            : null);
          cursor = ancora ? { ...ancora, modo: "historico" } : null;
        }
      }
      break;
    }
  }

  if (!modoHistorico) {
    const concluiuJanela = examinadas === candidatas.length && lidas < teto;
    if (concluiuJanela && candidatas.length === NPC_INTERNET_CANDIDATAS_MAX) {
      const ancoraAnterior = cursorValido;
      const maisAntigaDaJanela = candidatas[0];
      const ancora = ancoraAnterior ?? (maisAntigaDaJanela?.atualizadoEm
        ? { ordenadoEmMs: maisAntigaDaJanela.atualizadoEm.getTime(), id: maisAntigaDaJanela.id, ordem: "updated_at_v1" as const }
        : null);
      cursor = ancora ? { ...ancora, modo: "historico" } : null;
    } else if (concluiuJanela && candidatas.length < NPC_INTERNET_CANDIDATAS_MAX) {
      // A janela recente terminou. Se havia uma âncora histórica preservada,
      // retoma a varredura; sem âncora, não há histórico pendente.
      cursor = cursorValido ? { ...cursorValido, modo: "historico" } : null;
    } else if (!concluiuJanela && cursorValido && cursor?.modo !== "historico") {
      // Não sobrescreva o modo histórico definido quando o feed recente
      // consumiu o teto antes de examinar toda a página.
      cursor = { ...cursorValido, modo: "recentes" };
    }
  } else if (examinadas === candidatas.length && lidas < teto) {
    // Intercala o feed recente entre páginas históricas. O cursor conserva
    // a última posição histórica examinada; o refresh do feed não reinicia
    // a varredura e mantém as notícias novas responsivas.
    cursor = candidatas.length === NPC_INTERNET_CANDIDATAS_MAX && cursor
      ? { ...cursor, modo: "recentes" }
      : null;
  }

  return {
    lidas,
    examinadas,
    cursor,
    motivo: lidas > 0 ? "noticias_publicas_lidas" : "sem_noticias_publicas",
  };
}
