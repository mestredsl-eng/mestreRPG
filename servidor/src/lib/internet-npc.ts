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
//
// Endurecimentos editoriais (#411 — Dono 7259422483 + TG 7259507737):
//  - validarGateNpcNaTx: TODOS os gates (personagem, profissão D8,
//    mandato vigente, órgão emissor único) rodam DENTRO da tx de
//    escrita — TOCTOU fechado, um único caminho para publicarComoNpc
//    e para o executor de pautas;
//  - fonte tipada OBRIGATÓRIA (Dono P1 7264445133): resolvida e
//    persistida em internet_publicacao_fontes dentro da mesma tx —
//    reportagem/comunicado nunca publicam sem fato verificável;
//  - idempotência no serviço: UNIQUE(campaignId,fonteRef) parcial
//    WHERE origem='npc' + replay devolve a publicação existente;
//  - corrige_publicacao_id: mesma campanha + aciclicidade por
//    traversal completo da cadeia (Dono P2-6 — 1 salto não basta).
import crypto from "node:crypto";
import { and, eq, isNull, or, gt, lte } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  auditLogs, characters, internetPublicacaoFontes, internetPublicacoes,
  npcMemoria, orgMembers, publicOrgans,
} from "../db/schema.js";
import { ehJornalistaD8NaTx } from "./jornalista.js";
import { mandatoVigenteSql, mundoAgoraNaTx } from "./relogio-mundo.js";
import { resolverFontePublicaNaTx, type FonteTipada } from "./internet-fontes.js";
import type { Tx } from "./titularidade.js";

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
  fonteRef: string;             // chave estável de idempotência (ex.: 'npc_pauta:<id>')
  orgaoId?: string;             // só p/ comunicado: intenção do emissor — revalidada na tx
  /** Referência de fonte tipada OBRIGATÓRIA (campanha implícita =
   *  campaignId) — Dono P1 proveniência `7264445133`: reportagem e
   *  comunicado nunca publicam sem fato verificável; `fonteRef` é só
   *  chave de idempotência, nunca prova. Resolvida+validada na tx e
   *  persistida em internet_publicacao_fontes. */
  fonte: FonteTipada;
  /** Retificação: publicação corrigida (mesma campanha, acíclica). */
  corrigePublicacaoId?: string;
  /** Edição editorial do mestre (Dono P1-4): quando o texto vem do
   *  chamador humano, o audit marca — sem atribuir ao NPC conhecimento
   *  que ele não adquiriu pela fonte. */
  textoFornecidoPeloMestre?: boolean;
  /** Quando informado, todo o trabalho roda DENTRO desta tx (executor
   *  de pautas); omitido → o serviço abre a própria tx. */
  tx?: Tx;
}

export type ResultadoPublicacaoNpc =
  | { ok: true; publicacaoId: string; replay?: boolean }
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

/** Vínculos oficiais efetivos do NPC na campanha (NaTx — mandato
 *  vigente: status='ativo' + fim wall-clock nulo/futuro + mandato de
 *  MUNDO vigente F5b-B + cargo efetivo — vice/substituto são reservas,
 *  não porta-voz). ÚNICO gate fail-closed de ofício do NPC. */
export function vinculosOficiaisAtivosNaTx(
  tx: Tx, cid: string, characterId: string,
): { organId: string; cargo: string }[] {
  const agora = new Date();
  const mundo = mundoAgoraNaTx(tx, cid);
  const rows = tx.select({ organId: orgMembers.organId, cargo: orgMembers.cargo })
    .from(orgMembers)
    .where(and(
      eq(orgMembers.campaignId, cid),
      eq(orgMembers.characterId, characterId),
      eq(orgMembers.status, "ativo"),
      or(isNull(orgMembers.fim), gt(orgMembers.fim, agora)),
      mandatoVigenteSql(mundo),
    )).all();
  return rows.filter((r) => r.cargo !== "vice" && r.cargo !== "substituto");
}

export type GateNpc =
  | { ok: true; orgaoEmissorId: string | null }
  | { ok: false; codigo: string };

/** Gate único de ofício do ator NPC — SEMPRE dentro da tx de escrita
 *  (Dono P1-1/TG 7259507737): campanha, personagem is_npc+aprovado,
 *  profissão D8 (reportagem) ou mandato vigente (comunicado) e
 *  exatamente um órgão emissor. Nunca pré-checa fora da tx. */
export function validarGateNpcNaTx(
  tx: Tx, cid: string, characterId: string,
  natureza: NaturezaPublicacaoNpc, orgaoId?: string,
): GateNpc {
  const [pers] = tx.select({ isNpc: characters.isNpc, status: characters.status })
    .from(characters)
    .where(and(eq(characters.id, characterId), eq(characters.campaignId, cid)))
    .limit(1).all();
  if (!pers?.isNpc) return { ok: false, codigo: "personagem_inexistente_ou_nao_npc" };
  if (pers.status !== "aprovada" && pers.status !== "reaberta") {
    return { ok: false, codigo: "npc_nao_aprovado" };
  }

  if (natureza === "reportagem") {
    // Reportagem nunca carrega órgão emissor (contrato TG adendo P1-2).
    if (orgaoId) return { ok: false, codigo: "orgao_emissor_invalido" };
    if (!ehJornalistaD8NaTx(tx, cid, characterId)) {
      return { ok: false, codigo: "profissao_jornalista_obrigatoria" };
    }
    return { ok: true, orgaoEmissorId: null };
  }

  // comunicado: exatamente um órgão emissor — o orgaoId é intenção do
  // chamador, revalidada contra o vínculo vigente NAQUELE órgão.
  const vinculos = vinculosOficiaisAtivosNaTx(tx, cid, characterId);
  if (!vinculos.length) return { ok: false, codigo: "vinculo_oficial_obrigatorio" };
  if (orgaoId) {
    const orgao = vinculos.find((v) => v.organId === orgaoId);
    if (!orgao) return { ok: false, codigo: "vinculo_oficial_obrigatorio" };
    // órgão precisa existir e estar ativo na campanha
    const [o] = tx.select({ status: publicOrgans.status }).from(publicOrgans)
      .where(and(eq(publicOrgans.id, orgaoId), eq(publicOrgans.campaignId, cid)))
      .limit(1).all();
    if (!o || o.status !== "ativo") return { ok: false, codigo: "orgao_emissor_invalido" };
    return { ok: true, orgaoEmissorId: orgaoId };
  }
  if (vinculos.length > 1) return { ok: false, codigo: "orgao_ambiguo" };
  return { ok: true, orgaoEmissorId: vinculos[0].organId };
}

/** Acyclicidade de corrige_publicacao_id — traversal completo da
 *  cadeia nas DUAS direções, restrito à campanha, com conjunto de
 *  visitados (Dono P2-6: ciclo de 3+ nós existe; 1 salto não basta).
 *  Retorna codigo de erro ou null. */
export function validarCorrecaoSemCicloNaTx(
  tx: Tx, cid: string, publicacaoId: string, corrigeId: string,
): string | null {
  if (publicacaoId === corrigeId) return "correcao_ciclica";
  const [alvo] = tx.select({ id: internetPublicacoes.id })
    .from(internetPublicacoes)
    .where(and(eq(internetPublicacoes.id, corrigeId), eq(internetPublicacoes.campaignId, cid)))
    .limit(1).all();
  if (!alvo) return "correcao_alvo_inexistente";

  // Segue a cadeia corrige_publicacao_id a partir de `de`; retorna
  // 'atinge' se alcançar `ate`, 'ciclo' se a cadeia revisita um nó
  // (ciclo pré-existente — fail-closed) ou 'limpo' ao terminar.
  const alcanca = (de: string, ate: string): "atinge" | "ciclo" | "limpo" => {
    const visitados = new Set<string>();
    let atual: string | null = de;
    while (atual) {
      if (atual === ate) return "atinge";
      if (visitados.has(atual)) return "ciclo";
      visitados.add(atual);
      if (visitados.size > 10_000) return "ciclo";
      const [row] = tx.select({ prox: internetPublicacoes.corrigePublicacaoId })
        .from(internetPublicacoes)
        .where(and(eq(internetPublicacoes.id, atual), eq(internetPublicacoes.campaignId, cid)))
        .limit(1).all();
      atual = row?.prox ?? null;
    }
    return "limpo";
  };
  // O novo vínculo publicacaoId→corrigeId fecha ciclo se a cadeia a
  // partir de corrigeId já alcança publicacaoId, se a cadeia a partir
  // de publicacaoId alcança corrigeId, ou se qualquer lado já é cíclico.
  if (alcanca(corrigeId, publicacaoId) !== "limpo") return "correcao_ciclica";
  if (alcanca(publicacaoId, corrigeId) !== "limpo") return "correcao_ciclica";
  return null;
}

function publicacaoNpcExistenteNaTx(tx: Tx, cid: string, fonteRef: string) {
  const [row] = tx.select({
    id: internetPublicacoes.id,
    respondePublicacaoId: internetPublicacoes.respondePublicacaoId,
  })
    .from(internetPublicacoes)
    .where(and(
      eq(internetPublicacoes.campaignId, cid),
      eq(internetPublicacoes.fonteRef, fonteRef),
      eq(internetPublicacoes.origem, "npc"),
    )).limit(1).all();
  return row ?? null;
}

/** Núcleo transacional — roda integralmente dentro de `tx` (do caller
 *  ou da tx própria do wrapper). Ordem: idempotência → formato →
 *  gate NaTx → fonte tipada → correção → INSERT+fontes+audit. */
export function publicarComoNpcNaTx(tx: Tx, input: PublicacaoNpcInput): ResultadoPublicacaoNpc {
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

  // Idempotência no serviço (Dono P1-3): replay da mesma fonteRef
  // estável devolve a publicação já criada — nunca duplica.
  const existente = publicacaoNpcExistenteNaTx(tx, cid, fonteRef);
  if (existente) return { ok: true, publicacaoId: existente.id, replay: true };

  // Gate único — dentro da tx, incluindo profissão/mandato/órgão.
  const gate = validarGateNpcNaTx(tx, cid, characterId, natureza, input.orgaoId);
  if (!gate.ok) return { ok: false, codigo: gate.codigo };

  // Fonte tipada OBRIGATÓRIA no núcleo (Dono P1 `7264445133`) —
  // defesa em profundidade: nenhum caller publica reportagem/comunicado
  // sem fato verificável. Resolve visibilidade dentro da tx;
  // inexistente/privada/pendente/outra campanha rejeita. Publicação
  // nunca é fonte.
  if (!input.fonte) return { ok: false, codigo: "fonte_obrigatoria" };
  const fonteResolvida = resolverFontePublicaNaTx(tx, cid, input.fonte);
  if (!fonteResolvida.ok) return { ok: false, codigo: fonteResolvida.codigo };

  const agora = new Date();
  const id = crypto.randomUUID();

  // Retificação: mesma campanha + cadeia inteira sem ciclo.
  if (input.corrigePublicacaoId) {
    const ciclo = validarCorrecaoSemCicloNaTx(tx, cid, id, input.corrigePublicacaoId);
    if (ciclo) return { ok: false, codigo: ciclo };
  }
  tx.insert(internetPublicacoes).values({
    id, campaignId: cid, tipo: "noticia",
    titulo, corpo, formato: "markdown-subset",
    status: "publicado", visibilidade: "campanha",
    autorModo: "identificado", pseudoNome: null,
    autorContaId: null, origem: "npc", natureza,
    fonteRef,
    personagemId: characterId,
    orgaoEmissorId: gate.orgaoEmissorId,
    corrigePublicacaoId: input.corrigePublicacaoId ?? null,
    publicadoEm: agora, expiresAt: null,
    createdAt: agora, updatedAt: agora,
  }).run();

  // Vínculo tipado gravado pelo próprio serviço — fonte validada acima.
  tx.insert(internetPublicacaoFontes).values({
    id: crypto.randomUUID(), campaignId: cid, publicacaoId: id,
    fonteTipo: input.fonte.fonteTipo, fonteId: input.fonte.fonteId,
    createdAt: agora,
  }).onConflictDoNothing().run();

  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: null, campaignId: cid, guildId: null,
    action: "internet.publicacao_npc",
    detail: {
      publicacaoId: id, characterId, natureza, fonteRef, tipo: "noticia",
      orgaoEmissorId: gate.orgaoEmissorId,
      fonte: input.fonte,
      corrigePublicacaoId: input.corrigePublicacaoId ?? null,
      // Dono P1-4: texto do mestre marcado como edição editorial — o
      // NPC é autor da publicação, mas o conhecimento não é atribuído
      // a ele quando o texto não veio da composição da fonte.
      edicaoEditorialMestre: !!input.textoFornecidoPeloMestre,
    },
    createdAt: agora,
  }).run();
  return { ok: true, publicacaoId: id };
}

/**
 * Publica uma opinião/resposta social de NPC sobre uma notícia que ele já leu.
 *
 * Caminho irmão do publicador editorial, no MESMO serviço canônico: não usa
 * publicarComoNpcNaTx porque aquela API publica reportagem/comunicado e exige
 * fonte factual tipada. Uma resposta social é post_perfil/opiniao e aponta para
 * a notícia em respondePublicacaoId; ela NÃO transforma a notícia em fonte
 * factual nem grava internet_publicacao_fontes.
 *
 * O chamador só pode fornecer a memória retornada pela consulta JOIN que já
 * validou notícia publicada, pública, vigente e pertencente à mesma campanha.
 */
export interface PublicarOpiniaoNpcNaTxInput {
  campaignId: string;
  characterId: string;
  fonteLida: { fonteId: string };
  corpo: string;
  agora: Date;
}

export function publicarOpiniaoNpcNaTx(
  tx: Tx,
  input: PublicarOpiniaoNpcNaTxInput,
): ResultadoPublicacaoNpc {
  const { campaignId, characterId, fonteLida, agora } = input;
  const titulo = "Comentário";
  const corpo = input.corpo;
  const fonteId = fonteLida?.fonteId;
  if (!fonteId || fonteId.length > 128) {
    return { ok: false, codigo: "fonte_nao_memorizada" };
  }
  // Defesa em profundidade: o ID recebido precisa corresponder a uma memória
  // persistida deste NPC, adquirida até agora e ainda vigente.
  const [memoria] = tx.select({ id: npcMemoria.id }).from(npcMemoria).where(and(
    eq(npcMemoria.campaignId, campaignId),
    eq(npcMemoria.characterId, characterId),
    eq(npcMemoria.fonteTipo, "internet_publicacao"),
    eq(npcMemoria.fonteId, fonteId),
    eq(npcMemoria.canal, "informado"),
    isNull(npcMemoria.desatualizadoEm),
    lte(npcMemoria.adquiridoEm, agora),
  )).limit(1).all();
  if (!memoria) return { ok: false, codigo: "fonte_nao_memorizada" };
  if (!corpo || corpo.length > 50_000) return { ok: false, codigo: "corpo_invalido" };
  const invalido = formatoInvalido(corpo);
  if (invalido) return { ok: false, codigo: invalido };

  const fonteRef = "npc_resposta_publicacao:" + characterId + ":" + fonteId;
  const existente = publicacaoNpcExistenteNaTx(tx, campaignId, fonteRef);
  if (existente) {
    if (existente.respondePublicacaoId !== fonteId) {
      return { ok: false, codigo: "conflito_idempotencia" };
    }
    return { ok: true, publicacaoId: existente.id, replay: true };
  }

  const id = crypto.randomUUID();
  const insercao = tx.insert(internetPublicacoes).values({
    id,
    campaignId,
    tipo: "post_perfil",
    titulo,
    corpo,
    formato: "markdown-subset",
    status: "publicado",
    visibilidade: "campanha",
    autorModo: "identificado",
    pseudoNome: null,
    autorContaId: null,
    autorAnonRef: null,
    origem: "npc",
    natureza: "opiniao",
    fonteRef,
    personagemId: characterId,
    orgaoEmissorId: null,
    corrigePublicacaoId: null,
    respondePublicacaoId: fonteId,
    publicadoEm: agora,
    expiresAt: null,
    retiradoEm: null,
    retiradoMotivo: null,
    createdAt: agora,
    updatedAt: agora,
  }).onConflictDoNothing().run();

  if ((insercao.changes ?? 0) === 0) {
    const replay = publicacaoNpcExistenteNaTx(tx, campaignId, fonteRef);
    if (!replay || replay.respondePublicacaoId !== fonteId) {
      return { ok: false, codigo: "conflito_idempotencia" };
    }
    return { ok: true, publicacaoId: replay.id, replay: true };
  }

  tx.insert(auditLogs).values({
    id: crypto.randomUUID(),
    actorId: null,
    campaignId,
    guildId: null,
    action: "internet.interacao_npc",
    detail: {
      publicacaoId: id,
      personagemId: characterId,
      respondePublicacaoId: fonteId,
      natureza: "opiniao",
      fonteTipo: "internet_publicacao",
      fonteId,
    },
    createdAt: agora,
  }).run();
  return { ok: true, publicacaoId: id };
}

/** Publica notícia/comunicado em nome de um NPC — serviço interno,
 *  sem conta, sem sessão, sem rota. Com `input.tx` roda dentro da tx
 *  do executor (pauta); sem, abre tx própria. Idempotente por
 *  fonteRef estável (índice parcial no banco + replay na tx). */
export async function publicarComoNpc(input: PublicacaoNpcInput): Promise<ResultadoPublicacaoNpc> {
  if (input.tx) return publicarComoNpcNaTx(input.tx, input);
  let resultado: ResultadoPublicacaoNpc = { ok: false, codigo: "falha_interna" };
  try {
    db.transaction((tx) => {
      resultado = publicarComoNpcNaTx(tx, { ...input, tx });
      if (!resultado.ok) {
        // Aborta a tx — nada de publicação/fontes/audit parcial.
        throw Object.assign(new Error(resultado.codigo), { codigo: resultado.codigo });
      }
    });
  } catch (e) {
    const codigo = (e as { codigo?: string }).codigo;
    if (codigo) return { ok: false, codigo };
    throw e;
  }
  return resultado;
}
