// Serviço interno de publicação Internet por NPC — #411 (Dono §3,
// contrato retificado: NPC NÃO possui conta/credencial/sessão).
//
// Ator tipado interno — NUNCA passa por rota HTTP nem pelos resolvedores
// de usuário (contaAutorizadaPara/titularNaTx/...): esses rejeitam
// is_npc por invariante. Aqui a autorização é diegética:
//   personagem is_npc=1 + status aprovada|reaberta + gate de ofício
//   (ehJornalistaD8 para notícia; org_members ativo p/ comunicado).
//
// A linha nasce já 'publicado' (publicar é ação atômica do executor —
// o ciclo rascunho→PATCH é UX humana, não invariante de domínio).
// Imutável por rotas humanas: PATCH/contestar/contatar já excluem
// origem='npc' (autorContaId NULL sem conta).
import crypto from "node:crypto";
import { and, eq, isNull, or, gt } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  auditLogs, characters, internetPublicacoes, orgMembers,
} from "../db/schema.js";
import { ehJornalistaD8 } from "./jornalista.js";

const db = getDb();

// Natureza editorial canônica do contrato Internet-viva (Dono
// adjudicação): domínio completo aberto, mas o MVP do executor só
// produz 'reportagem' (notícia) e 'comunicado' (órgão).
export const NATUREZAS_PUBLICACAO = [
  "fato", "reportagem", "comunicado", "opiniao", "rumor", "correcao",
] as const;
export type NaturezaPublicacao = (typeof NATUREZAS_PUBLICACAO)[number];
export type NaturezaPublicacaoNpc = "reportagem" | "comunicado";

export interface PublicacaoNpcInput {
  campaignId: string;
  characterId: string;          // personagem NPC autor (is_npc=1)
  natureza?: NaturezaPublicacaoNpc; // default 'reportagem'
  titulo: string;
  corpo: string;
  fonteRef: string;             // proveniência obrigatória (ex.: 'npc_pauta:…', 'civil_event:…')
  orgaoId?: string;             // só p/ comunicado: órgão do vínculo
}

export type ResultadoPublicacaoNpc =
  | { ok: true; publicacaoId: string }
  | { ok: false; codigo: string };

const SCRIPTS_PROIBIDOS = /javascript:|data:|file:|vbscript:/i;
const TAG_HTML = /<\/?[a-zA-Z!]/;

/** Mesma whitelist markdown-subset das rotas humanas (rejeita, não sanitiza). */
function formatoInvalido(corpo: string): string | null {
  if (TAG_HTML.test(corpo)) return "html_nao_permitido";
  if (SCRIPTS_PROIBIDOS.test(corpo)) return "esquema_nao_permitido";
  for (const linha of corpo.split("\n")) {
    if (/^#{1,6}\s/.test(linha) && !/^#{2,3}\s/.test(linha)) {
      return "heading_fora_do_subconjunto";
    }
  }
  return null;
}

/** Vínculo oficial ativo do NPC num órgão da campanha (mandato vigente,
 *  cargo efetivo — vice/substituto são reservas, não porta-voz). */
async function vinculoOficialAtivo(cid: string, characterId: string, orgaoId?: string) {
  const agora = new Date();
  const rows = await db.select({ organId: orgMembers.organId, cargo: orgMembers.cargo })
    .from(orgMembers)
    .where(and(
      eq(orgMembers.campaignId, cid),
      eq(orgMembers.characterId, characterId),
      eq(orgMembers.status, "ativo"),
      or(isNull(orgMembers.fim), gt(orgMembers.fim, agora)),
    ));
  return rows.filter((r) => r.cargo !== "vice" && r.cargo !== "substituto")
    .filter((r) => !orgaoId || r.organId === orgaoId);
}

/** Publica notícia/comunicado em nome de um NPC — serviço interno,
 *  sem conta, sem sessão, sem rota. Idempotência NÃO é deste serviço
 *  (o executor deduplica por npc_pautas.eventoRef antes de chamar). */
export async function publicarComoNpc(input: PublicacaoNpcInput): Promise<ResultadoPublicacaoNpc> {
  const { campaignId: cid, characterId } = input;
  const natureza = input.natureza ?? "reportagem";
  if (natureza !== "reportagem" && natureza !== "comunicado") {
    return { ok: false, codigo: "natureza_invalida" };
  }
  const titulo = input.titulo?.trim();
  const corpo = input.corpo ?? "";
  const fonteRef = input.fonteRef?.trim();

  if (!titulo || titulo.length > 200) return { ok: false, codigo: "titulo_invalido" };
  if (!corpo || corpo.length > 50_000) return { ok: false, codigo: "corpo_invalido" };
  if (!fonteRef || fonteRef.length > 200) return { ok: false, codigo: "fonte_ref_obrigatoria" };
  const invalido = formatoInvalido(corpo);
  if (invalido) return { ok: false, codigo: invalido };

  const [pers] = await db.select().from(characters)
    .where(and(eq(characters.id, characterId), eq(characters.campaignId, cid)))
    .limit(1);
  if (!pers || !pers.isNpc) return { ok: false, codigo: "personagem_inexistente_ou_nao_npc" };
  if (pers.status !== "aprovada" && pers.status !== "reaberta") {
    return { ok: false, codigo: "npc_nao_aprovado" };
  }

  // gate de ofício — reportagem exige profissão canônica; comunicado
  // exige mandato oficial ativo (porta-voz). Sem flags paralelas.
  if (natureza === "reportagem") {
    if (!(await ehJornalistaD8(cid, characterId))) {
      return { ok: false, codigo: "profissao_jornalista_obrigatoria" };
    }
  } else {
    const vinculos = await vinculoOficialAtivo(cid, characterId, input.orgaoId);
    if (!vinculos.length) return { ok: false, codigo: "vinculo_oficial_obrigatorio" };
  }

  const agora = new Date();
  const id = crypto.randomUUID();
  let falhou = false;
  db.transaction((tx) => {
    // revalidação dentro da tx (TOCTOU): personagem segue NPC aprovado
    const [p2] = tx.select({ isNpc: characters.isNpc, status: characters.status })
      .from(characters)
      .where(and(eq(characters.id, characterId), eq(characters.campaignId, cid)))
      .limit(1).all();
    if (!p2?.isNpc || (p2.status !== "aprovada" && p2.status !== "reaberta")) { falhou = true; return; }
    tx.insert(internetPublicacoes).values({
      id, campaignId: cid, tipo: "noticia",
      titulo, corpo, formato: "markdown-subset",
      status: "publicado", visibilidade: "campanha",
      autorModo: "identificado", pseudoNome: null,
      autorContaId: null, origem: "npc", natureza,
      fonteRef: `npc:${characterId}:${fonteRef}`,
      personagemId: characterId,
      publicadoEm: agora, expiresAt: null,
      createdAt: agora, updatedAt: agora,
    }).run();
    tx.insert(auditLogs).values({
      id: crypto.randomUUID(), actorId: null, campaignId: cid, guildId: null,
      action: "internet.publicacao_npc",
      detail: { publicacaoId: id, characterId, natureza, fonteRef, tipo: "noticia" },
      createdAt: agora,
    }).run();
  });
  if (falhou) return { ok: false, codigo: "npc_nao_aprovado" };
  return { ok: true, publicacaoId: id };
}
