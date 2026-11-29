// Fábrica de NPCs em lote (#411) — contrato TG 7252404297 + paths
// canônicos: processamento em BLOCOTransacionais com checkpoint,
// nunca uma tx única para o lote inteiro. Cada bloco = characters +
// civil_records + civil_registry_events, tudo-ou-nada; cursorBloco/
// cursorItem retomam sem refazer; chaveItem determinística dá
// idempotência fina por item; requestId UNIQUE por campanha dá
// idempotência grossa do lote.
//
// Geracao e DETERMINISTICA: mesmo (seed, indice, perfilVersion)
// produz o mesmo nome/dados — prévia do POST é amostra real do que o
// commit materializará. NPCs do lote nascem 'aprovada' (o lote
// confirmado pelo mestre É a aprovação do grupo — não passam pelo
// ciclo rascunho→edição da criação unitária) e SEM memória/fatos
// retroativos (contrato §5: a história deles começa na criação).
import crypto from "node:crypto";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  characters, civilRecords, civilRegistryEvents,
  memberships, npcLoteItens, npcLotes, publicOrgans, territories,
} from "../db/schema.js";
import { pontoFalha } from "./io.js";

const db = getDb();

// Tamanho de bloco quando o mestre omite blocoTamanho — valor medido
// no benchmark oficial (#426): blocos de 500 tx são o ponto doce
// (throughput estável, lock <2s). Exposto na resposta como efetivo.
export const BLOCO_TAMANHO_PADRAO = 500;

const NOMES = [
  "Ana","Bruno","Carla","Diego","Elena","Fabio","Gabi","Hugo","Iris","Joao",
  "Kaka","Lia","Marcos","Nina","Otto","Paula","Rui","Sara","Teo","Ursula",
  "Vera","Wes","Xica","Yara","Zeca","Adri","Bia","Caio","Duda","Edu",
  "Fefa","Guga","Hana","Ivo","Juca","Kira","Léo","Mila","Nando","Olga",
];
const SOBRENOMES = [
  "Silva","Santos","Oliveira","Souza","Pereira","Costa","Rodrigues","Almeida",
  "Nascimento","Lima","Araújo","Fernandes","Carvalho","Gomes","Martins",
  "Rocha","Ribeiro","Alves","Monteiro","Mendes","Barbosa","Cardoso","Teixeira",
];

/** PRNG determinístico (mulberry32) a partir de hash estável. */
function rngDe(seed: string, indice: number): () => number {
  const h = crypto.createHash("sha256").update(`${seed}:${indice}`).digest();
  let a = h.readUInt32LE(0);
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function nomeGerado(seed: string, indice: number): string {
  const r = rngDe(seed, indice);
  return `${NOMES[Math.floor(r() * NOMES.length)]} ${SOBRENOMES[Math.floor(r() * SOBRENOMES.length)]}`;
}

export function chaveItemDe(requestId: string, loteId: string, indice: number, perfilVersion: number, seed: string): string {
  return crypto.createHash("sha256")
    .update(`${requestId}|${loteId}|${indice}|${perfilVersion}|${seed}`)
    .digest("hex");
}

export interface EscopoLote { territorios?: string[]; orgaos?: string[] }

export interface CriarLoteInput {
  quantidade: number;
  perfil: string;
  perfilVersion?: number;
  escopo?: EscopoLote;
  seed?: string;
  blocoTamanho?: number;
  requestId: string;
}

export type ResultadoLote<T> = { ok: true; valor: T } | { ok: false; codigo: string };

function escopoValido(escopo: EscopoLote | undefined): boolean {
  if (!escopo) return true;
  const t = escopo.territorios ?? [], o = escopo.orgaos ?? [];
  return t.every((x) => typeof x === "string" && x.length > 0 && x.length <= 80)
    && o.every((x) => typeof x === "string" && x.length > 0 && x.length <= 80);
}

/** Cria o lote confirmado + linhas de item pendentes (idempotente por
 *  requestId). Devolve o lote serializado + prévia determinística. */
export async function criarLote(cid: string, userId: string, input: CriarLoteInput) {
  const requestId = input.requestId?.trim();
  if (!requestId || requestId.length > 120) return { ok: false as const, codigo: "request_id_invalido" };
  if (!Number.isInteger(input.quantidade) || input.quantidade < 1) return { ok: false as const, codigo: "quantidade_invalida" };
  const perfil = input.perfil?.trim();
  if (!perfil || perfil.length > 60) return { ok: false as const, codigo: "perfil_invalido" };
  const perfilVersion = input.perfilVersion ?? 1;
  if (!Number.isInteger(perfilVersion) || perfilVersion < 1) return { ok: false as const, codigo: "perfil_version_invalida" };
  if (!escopoValido(input.escopo)) return { ok: false as const, codigo: "escopo_invalido" };
  const blocoTamanho = input.blocoTamanho ?? BLOCO_TAMANHO_PADRAO;
  if (!Number.isInteger(blocoTamanho) || blocoTamanho < 1) return { ok: false as const, codigo: "bloco_tamanho_invalido" };
  const seed = (input.seed?.trim() || requestId).slice(0, 80);

  // replay idempotente: requestId já usado nesta campanha → mesmo lote
  const [existente] = await db.select().from(npcLotes)
    .where(and(eq(npcLotes.campaignId, cid), eq(npcLotes.requestId, requestId))).limit(1);
  if (existente) return { ok: true as const, valor: { lote: existente, replay: true, previa: null } };

  // escopo precisa apontar para território/órgão DESTA campanha
  const escopo = input.escopo ?? {};
  const terrIds = escopo.territorios ?? [], orgIds = escopo.orgaos ?? [];
  if (terrIds.length) {
    const rows = await db.select({ id: territories.id }).from(territories)
      .where(and(eq(territories.campaignId, cid), inArray(territories.id, terrIds)));
    if (rows.length !== new Set(terrIds).size) return { ok: false as const, codigo: "escopo_invalido" };
  }
  if (orgIds.length) {
    const rows = await db.select({ id: publicOrgans.id }).from(publicOrgans)
      .where(and(eq(publicOrgans.campaignId, cid), inArray(publicOrgans.id, orgIds)));
    if (rows.length !== new Set(orgIds).size) return { ok: false as const, codigo: "escopo_invalido" };
  }

  const agora = new Date();
  const loteId = crypto.randomUUID();
  db.transaction((tx) => {
    tx.insert(npcLotes).values({
      id: loteId, campaignId: cid, requestId, status: "confirmado",
      perfil, perfilVersion, escopoJson: escopo, seed,
      totalPlanejado: input.quantidade, blocoTamanho,
      criadoPor: userId, createdAt: agora, updatedAt: agora,
    }).run();
    // itens pendentes — chaveItem precisa do loteId (ordem fixa do contrato)
    const stmt = tx.insert(npcLoteItens);
    for (let i = 0; i < input.quantidade; i++) {
      stmt.values({
        id: crypto.randomUUID(), loteId, indice: i,
        chaveItem: chaveItemDe(requestId, loteId, i, perfilVersion, seed),
        statusItem: "pendente", createdAt: agora,
      }).run();
    }
  });
  const [lote] = await db.select().from(npcLotes).where(eq(npcLotes.id, loteId)).limit(1);
  const amostra = Array.from({ length: Math.min(3, input.quantidade) }, (_, i) => nomeGerado(seed, i));
  return { ok: true as const, valor: { lote: lote!, replay: false, previa: { amostra, estimativa: { total: input.quantidade, blocos: Math.ceil(input.quantidade / blocoTamanho), blocoTamanho } } } };
}

export type LoteSerializado = typeof npcLotes.$inferSelect;

export async function obterLote(cid: string, loteId: string) {
  const [lote] = await db.select().from(npcLotes)
    .where(and(eq(npcLotes.id, loteId), eq(npcLotes.campaignId, cid))).limit(1);
  return lote ?? null;
}

export async function listarLotes(cid: string) {
  return db.select().from(npcLotes)
    .where(eq(npcLotes.campaignId, cid))
    .orderBy(sql`${npcLotes.createdAt} desc`);
}

/** Membership "dona" dos NPCs do lote: a do criador quando ativa;
 *  fallback = primeira membership mestre da campanha. NPCs são
 *  propriedade do mestre (mesmo vínculo das criações unitárias). */
async function membershipParaNpc(cid: string, criadoPor: string | null) {
  if (criadoPor) {
    const [m] = await db.select().from(memberships)
      .where(and(eq(memberships.campaignId, cid), eq(memberships.userId, criadoPor), eq(memberships.status, "ativo")))
      .limit(1);
    if (m) return m.id;
  }
  const [m] = await db.select().from(memberships)
    .where(and(eq(memberships.campaignId, cid), eq(memberships.role, "mestre"), eq(memberships.status, "ativo")))
    .limit(1);
  return m?.id ?? null;
}

/** Materializa UM item dentro da tx do bloco: characters + civil_records
 *  + evento civil + linha do item — tudo-ou-nada com o bloco. */
function materializarItemNaTx(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  lote: typeof npcLotes.$inferSelect,
  item: typeof npcLoteItens.$inferSelect,
  membershipId: string,
  agora: Date,
) {
  const nome = nomeGerado(lote.seed, item.indice);
  const charId = crypto.randomUUID();
  const civilId = crypto.randomUUID();
  const eventoId = crypto.randomUUID();
  tx.insert(characters).values({
    id: charId, campaignId: lote.campaignId, membershipId,
    templateVersionId: null, name: nome,
    data: { perfil: lote.perfil, loteId: lote.id, indice: item.indice, seed: lote.seed },
    overrides: {}, status: "aprovada", isNpc: true,
    createdAt: agora, updatedAt: agora,
  }).run();
  tx.insert(civilRecords).values({
    id: civilId, campaignId: lote.campaignId, characterId: charId,
    nomeCivil: nome, dadosRestritos: {}, situacao: "ativo",
    createdAt: agora, updatedAt: agora,
  }).run();
  tx.insert(civilRegistryEvents).values({
    id: eventoId, campaignId: lote.campaignId, organId: null,
    atorId: lote.criadoPor, characterId: charId,
    acao: "civil.criar", entidade: "civil_record", entidadeId: civilId,
    antes: null, depois: { nomeCivil: nome, origem: "npc_lote", loteId: lote.id, indice: item.indice },
    createdAt: agora,
  }).run();
  tx.update(npcLoteItens).set({
    characterId: charId, civilRecordId: civilId,
    statusItem: "materializado", erro: null, processadoEm: agora,
  }).where(eq(npcLoteItens.id, item.id)).run();
}

/** Processa TODOS os blocos pendentes a partir do cursor. Idempotente:
 *  itens já materializados são pulados; commit repetido continua de
 *  onde parou. Falha de bloco → rollback do bloco + lote 'falhou',
 *  blocos anteriores permanecem íntegros. */
export async function commitarLote(cid: string, loteId: string): Promise<ResultadoLote<{ lote: typeof npcLotes.$inferSelect; concluido: boolean }>> {
  const lote = await obterLote(cid, loteId);
  if (!lote) return { ok: false, codigo: "lote_inexistente" };
  if (lote.status === "concluido" || lote.status === "cancelado") {
    return { ok: false, codigo: "transicao_invalida" };
  }
  const membershipId = await membershipParaNpc(cid, lote.criadoPor);
  if (!membershipId) return { ok: false, codigo: "sem_membership" };

  let atual = lote;
  for (;;) {
    const inicio = atual.cursorBloco * atual.blocoTamanho;
    const itens = await db.select().from(npcLoteItens)
      .where(and(eq(npcLoteItens.loteId, lote.id), eq(npcLoteItens.statusItem, "pendente")))
      .orderBy(asc(npcLoteItens.indice))
      .limit(atual.blocoTamanho);
    if (!itens.length) break;
    void inicio;

    const agora = new Date();
    try {
      db.transaction((tx) => {
        for (const item of itens) materializarItemNaTx(tx, atual, item, membershipId, agora);
        const processados = atual.processados + itens.length;
        const concluido = processados >= atual.totalPlanejado;
        tx.update(npcLotes).set({
          status: concluido ? "concluido" : "processando",
          cursorBloco: atual.cursorBloco + 1,
          cursorItem: 0,
          processados,
          updatedAt: agora,
        }).where(eq(npcLotes.id, lote.id)).run();
      });
    } catch (e) {
      const agora2 = new Date();
      await db.update(npcLotes).set({ status: "falhou", updatedAt: agora2 })
        .where(eq(npcLotes.id, lote.id));
      return { ok: false, codigo: "falha_bloco" };
    }
    // gancho de teste: falha injetada ENTRE blocos (após commit do bloco,
    // antes do próximo) — one-shot via MESTRE_FALHA_FLAG, só NODE_ENV=test
    const restantes = await db.select({ n: sql<number>`count(*)` }).from(npcLoteItens)
      .where(and(eq(npcLoteItens.loteId, lote.id), eq(npcLoteItens.statusItem, "pendente")));
    if (Number(restantes[0]?.n ?? 0) > 0) {
      try { pontoFalha("npc-lote-bloco"); }
      catch {
        await db.update(npcLotes).set({ status: "falhou", updatedAt: new Date() })
          .where(eq(npcLotes.id, lote.id));
        return { ok: false, codigo: "falha_bloco" };
      }
    }
    const [prox] = await db.select().from(npcLotes).where(eq(npcLotes.id, lote.id)).limit(1);
    atual = prox!;
    if (atual.status === "concluido") break;
  }
  const [final] = await db.select().from(npcLotes).where(eq(npcLotes.id, lote.id)).limit(1);
  return { ok: true, valor: { lote: final!, concluido: final!.status === "concluido" } };
}

export async function cancelarLote(cid: string, loteId: string): Promise<ResultadoLote<{ lote: typeof npcLotes.$inferSelect }>> {
  const lote = await obterLote(cid, loteId);
  if (!lote) return { ok: false, codigo: "lote_inexistente" };
  if (lote.status === "concluido") return { ok: false, codigo: "transicao_invalida" };
  if (lote.status === "cancelado") return { ok: true, valor: { lote } }; // replay idempotente
  const agora = new Date();
  await db.update(npcLotes).set({ status: "cancelado", updatedAt: agora })
    .where(eq(npcLotes.id, lote.id));
  const [final] = await db.select().from(npcLotes).where(eq(npcLotes.id, lote.id)).limit(1);
  return { ok: true, valor: { lote: final! } };
}
