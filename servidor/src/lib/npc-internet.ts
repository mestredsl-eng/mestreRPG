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
  publicadoEmMs: number;
  id: string;
  /** Alterna feed recente e varredura histórica para capturar notícias antigas
   *  desconhecidas sem deixar de detectar publicações novas. Ausente = legado/recentes. */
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
  const modoHistorico = cursorAnterior?.modo === "historico";
  // Cada chamada consulta no máximo uma página de 50 registros:
  // - recentes: prioriza a janela atual e detecta publicações novas;
  // - histórico: caminha para trás a partir da última página examinada.
  // A alternância impede que um cursor avançado até a notícia mais recente
  // abandone para sempre uma notícia antiga ainda desconhecida.
  const candidatas = modoHistorico
    ? tx.select({
        id: internetPublicacoes.id,
        natureza: internetPublicacoes.natureza,
        publicadoEm: internetPublicacoes.publicadoEm,
      }).from(internetPublicacoes).where(and(
        ...baseWhere,
        or(
          lt(internetPublicacoes.publicadoEm, new Date(cursorAnterior!.publicadoEmMs)),
          and(
            eq(internetPublicacoes.publicadoEm, new Date(cursorAnterior!.publicadoEmMs)),
            lt(internetPublicacoes.id, cursorAnterior!.id),
          ),
        )!,
      )).orderBy(desc(internetPublicacoes.publicadoEm), desc(internetPublicacoes.id))
        .limit(NPC_INTERNET_CANDIDATAS_MAX).all()
    : tx.select({
        id: internetPublicacoes.id,
        natureza: internetPublicacoes.natureza,
        publicadoEm: internetPublicacoes.publicadoEm,
      }).from(internetPublicacoes).where(and(...baseWhere))
        .orderBy(desc(internetPublicacoes.publicadoEm), desc(internetPublicacoes.id))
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
  let cursor: CursorNoticiasNpc | null = cursorAnterior;
  for (const noticia of candidatas) {
    if (!noticia.publicadoEm) continue;
    examinadas++;
    if (modoHistorico) {
      cursor = {
        publicadoEmMs: noticia.publicadoEm.getTime(),
        id: noticia.id,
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
        const ancora = cursorAnterior ?? (candidatas[0]?.publicadoEm
          ? { publicadoEmMs: candidatas[0].publicadoEm.getTime(), id: candidatas[0].id }
          : null);
        cursor = ancora ? { ...ancora, modo: "historico" } : null;
      }
      break;
    }
  }

  if (!modoHistorico) {
    const concluiuJanela = examinadas === candidatas.length && lidas < teto;
    if (concluiuJanela && candidatas.length === NPC_INTERNET_CANDIDATAS_MAX) {
      const ancoraAnterior = cursorAnterior;
      const maisAntigaDaJanela = candidatas[0];
      const ancora = ancoraAnterior ?? (maisAntigaDaJanela?.publicadoEm
        ? { publicadoEmMs: maisAntigaDaJanela.publicadoEm.getTime(), id: maisAntigaDaJanela.id }
        : null);
      cursor = ancora ? { ...ancora, modo: "historico" } : null;
    } else if (concluiuJanela && candidatas.length < NPC_INTERNET_CANDIDATAS_MAX && !cursorAnterior) {
      cursor = null;
    } else if (!concluiuJanela && cursorAnterior) {
      cursor = { ...cursorAnterior, modo: "recentes" };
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
