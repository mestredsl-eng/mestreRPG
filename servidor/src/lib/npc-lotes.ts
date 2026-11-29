// Fábrica de NPCs em lote (#411) — contrato TG 7252404297 + paths
// canônicos + correções adversariais do Dono (7257232956):
//  - ficha REAL: cada item resolve a versão de ficha gravada no lote,
//    gera dados válidos contra estrutura+regras, valida estrito e
//    sela pontos — nunca aprova ficha vazia (fail-closed já no POST);
//  - escopo territorial/órgão é REJEITADO até o vínculo canônico ser
//    adjudicado — validar-e-ignorar era proibido;
//  - concorrência: claim CAS do lote + revalidação de status dentro
//    de cada tx de bloco + re-check de item pendente (better-sqlite3
//    serializa txs, mas os guards tornam a intenção explícita e à
//    prova de driver futuro);
//  - cancelamento revalidado por bloco: após 'cancelado' nenhum novo
//    NPC nasce e o loop não reativa o lote;
//  - limites server-side: quantidade/bloco com teto, itens criados em
//    fatias, commit processa no máximo MAX_BLOCOS_POR_COMMIT blocos e
//    devolve pausa/retomada real ('pausado' + cursor).
import crypto from "node:crypto";
import { and, asc, eq, inArray, lt, or, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  characters, civilRecords, civilRegistryEvents,
  memberships, npcLoteItens, npcLotes, sheetTemplates, sheetVersions,
} from "../db/schema.js";
import { estruturaFichaSchema } from "./ficha.js";
import { carregarRegrasSincrono } from "./regras.js";
import { gerarFichaNpc } from "./npc-ficha.js";
import { perfilConhecido } from "./npc-perfis.js";
import { pontoFalha } from "./io.js";

const db = getDb();

// Limites server-side (Dono): lote real é "cidade moderada" — o teto
// comporta stress moderado sem permitir request gigante. Bloco de
// 500 é o ponto medido no benchmark #426.
export const MAX_QUANTIDADE = 10_000;
export const MAX_BLOCO_TAMANHO = 500;
export const BLOCO_TAMANHO_PADRAO = 500;
export const MAX_BLOCOS_POR_COMMIT = 20;   // pausa/retomada real
const FATIA_ITENS_CRIACAO = 2_000;          // itens não nascem numa tx única
const LOCK_STALE_MS = 120_000;              // 'processando' órfão de crash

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

export type ResultadoLote<T> = { ok: true; valor: T } | { ok: false; codigo: string };

export interface CriarLoteInput {
  quantidade: number;
  perfil: string;
  perfilVersion?: number;
  escopo?: { territorios?: string[]; orgaos?: string[] };
  seed?: string;
  blocoTamanho?: number;
  requestId: string;
}

export type LoteSerializado = typeof npcLotes.$inferSelect;

/** Versão de ficha publicada que o lote vai usar: template default
 *  ativo da campanha → currentVersionId. Fail-closed sem ela. */
async function resolverVersaoFicha(cid: string) {
  const [tpl] = await db.select().from(sheetTemplates)
    .where(and(eq(sheetTemplates.campaignId, cid), eq(sheetTemplates.isActive, true), eq(sheetTemplates.isDefault, true)))
    .limit(1);
  if (!tpl?.currentVersionId) return null;
  const [ver] = await db.select().from(sheetVersions).where(eq(sheetVersions.id, tpl.currentVersionId)).limit(1);
  return ver ?? null;
}

function estruturaDaVersao(ver: typeof sheetVersions.$inferSelect) {
  const parse = estruturaFichaSchema.safeParse(ver.structure);
  return parse.success ? parse.data : null;
}

/** Cria o lote confirmado + itens pendentes em fatias. Idempotente por
 *  requestId; fail-closed na prévia (perfil desconhecido, ficha
 *  indisponível ou geração que não valida → nada é gravado). */
export async function criarLote(cid: string, userId: string, input: CriarLoteInput) {
  const requestId = input.requestId?.trim();
  if (!requestId || requestId.length > 120) return { ok: false as const, codigo: "request_id_invalido" };
  if (!Number.isInteger(input.quantidade) || input.quantidade < 1 || input.quantidade > MAX_QUANTIDADE) {
    return { ok: false as const, codigo: "quantidade_invalida" };
  }
  const perfil = input.perfil?.trim() ?? "";
  const perfilCat = perfilConhecido(perfil);
  if (!perfilCat) return { ok: false as const, codigo: "perfil_desconhecido" };
  const perfilVersion = input.perfilVersion ?? perfilCat.versao;
  if (perfilVersion !== perfilCat.versao) return { ok: false as const, codigo: "perfil_version_incompativel" };
  // Dono: escopo territorial/órgão só entra quando o vínculo canônico
  // for adjudicado — aceitar-e-ignorar é proibido. Qualquer escopo
  // não-vazio é rejeitado até lá.
  const escopoInformado = !!(input.escopo?.territorios?.length || input.escopo?.orgaos?.length);
  if (escopoInformado) return { ok: false as const, codigo: "escopo_nao_suportado" };
  const blocoTamanho = input.blocoTamanho ?? BLOCO_TAMANHO_PADRAO;
  if (!Number.isInteger(blocoTamanho) || blocoTamanho < 1 || blocoTamanho > MAX_BLOCO_TAMANHO) {
    return { ok: false as const, codigo: "bloco_tamanho_invalido" };
  }
  const seed = (input.seed?.trim() || requestId).slice(0, 80);

  // replay idempotente: requestId já usado nesta campanha → mesmo lote
  const [existente] = await db.select().from(npcLotes)
    .where(and(eq(npcLotes.campaignId, cid), eq(npcLotes.requestId, requestId))).limit(1);
  if (existente) return { ok: true as const, valor: { lote: existente, replay: true, previa: null } };

  // fail-closed na prévia: sem ficha publicada ou perfil que não gera
  // ficha válida → o lote nem nasce.
  const versao = await resolverVersaoFicha(cid);
  const estrutura = versao ? estruturaDaVersao(versao) : null;
  if (!versao || !estrutura) return { ok: false as const, codigo: "ficha_indisponivel" };
  const regras = carregarRegrasSincrono(db, cid);
  const dryRun = gerarFichaNpc(estrutura, regras, rngDe(seed, 0), { id: userId, nome: null });
  if (!dryRun) return { ok: false as const, codigo: "perfil_incompativel" };

  const agora = new Date();
  const loteId = crypto.randomUUID();
  db.transaction((tx) => {
    tx.insert(npcLotes).values({
      id: loteId, campaignId: cid, requestId, status: "confirmado",
      perfil, perfilVersion, templateVersionId: versao.id,
      escopoJson: {}, seed,
      totalPlanejado: input.quantidade, blocoTamanho,
      criadoPor: userId, createdAt: agora, updatedAt: agora,
    }).run();
  });
  // itens pendentes em fatias — nunca uma transação gigante
  for (let ini = 0; ini < input.quantidade; ini += FATIA_ITENS_CRIACAO) {
    const fim = Math.min(ini + FATIA_ITENS_CRIACAO, input.quantidade);
    db.transaction((tx) => {
      const stmt = tx.insert(npcLoteItens);
      for (let i = ini; i < fim; i++) {
        stmt.values({
          id: crypto.randomUUID(), loteId, indice: i,
          chaveItem: chaveItemDe(requestId, loteId, i, perfilVersion, seed),
          statusItem: "pendente", createdAt: agora,
        }).run();
      }
    });
  }
  const [lote] = await db.select().from(npcLotes).where(eq(npcLotes.id, loteId)).limit(1);
  const amostra = Array.from({ length: Math.min(3, input.quantidade) }, (_, i) => nomeGerado(seed, i));
  return {
    ok: true as const,
    valor: {
      lote: lote!, replay: false,
      previa: { amostra, estimativa: { total: input.quantidade, blocos: Math.ceil(input.quantidade / blocoTamanho), blocoTamanho } },
    },
  };
}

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
 *  fallback = primeira membership mestre da campanha. */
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

class LoteAbortado extends Error {}

/** Processa no máximo MAX_BLOCOS_POR_COMMIT blocos a partir do cursor.
 *  Claim CAS do lote (um worker por vez; 'processando' órfão de crash
 *  expira em LOCK_STALE_MS); dentro de cada tx de bloco o status do
 *  lote e o pendente de cada item são revalidados — cancelamento entre
 *  blocos aborta sem reativar, item já materializado por worker
 *  concorrente é pulado. */
export async function commitarLote(cid: string, loteId: string): Promise<ResultadoLote<{ lote: LoteSerializado; concluido: boolean; pausado: boolean }>> {
  const lote = await obterLote(cid, loteId);
  if (!lote) return { ok: false, codigo: "lote_inexistente" };
  if (lote.status === "concluido" || lote.status === "cancelado") {
    return { ok: false, codigo: "transicao_invalida" };
  }
  const membershipId = await membershipParaNpc(cid, lote.criadoPor);
  if (!membershipId) return { ok: false, codigo: "sem_membership" };

  // claim CAS: confirmado|pausado|falhou direto; 'processando' só se
  // o lock estiver stale (crash) — dois commits simultâneos: um vence.
  const agoraClaim = new Date();
  const staleAntes = new Date(agoraClaim.getTime() - LOCK_STALE_MS);
  const claim = await db.update(npcLotes).set({ status: "processando", updatedAt: agoraClaim })
    .where(and(
      eq(npcLotes.id, lote.id), eq(npcLotes.campaignId, cid),
      or(
        inArray(npcLotes.status, ["confirmado", "pausado", "falhou"]),
        and(eq(npcLotes.status, "processando"), lt(npcLotes.updatedAt, staleAntes)),
      ),
    )).run();
  if (claim.changes === 0) {
    const [atual] = await db.select().from(npcLotes).where(eq(npcLotes.id, lote.id)).limit(1);
    return { ok: false, codigo: atual?.status === "processando" ? "commit_em_andamento" : "transicao_invalida" };
  }

  // estrutura/regras resolvidas UMA vez por commit (o lote carrega a
  // versão de ficha da criação — reproduzível mesmo se o template mudar)
  const [ver] = lote.templateVersionId
    ? await db.select().from(sheetVersions).where(eq(sheetVersions.id, lote.templateVersionId)).limit(1)
    : [undefined];
  const estrutura = ver ? estruturaDaVersao(ver) : null;
  if (!estrutura) {
    await db.update(npcLotes).set({ status: "falhou", updatedAt: new Date() }).where(eq(npcLotes.id, lote.id));
    return { ok: false, codigo: "ficha_indisponivel" };
  }
  const seloAutor = { id: lote.criadoPor ?? "sistema", nome: "Gerador de lote NPC" };

  let blocos = 0;
  let abortado: string | null = null;
  for (;;) {
    if (blocos >= MAX_BLOCOS_POR_COMMIT) break;
    const agora = new Date();
    let processadosBloco = 0;
    try {
      db.transaction((tx) => {
        // revalidação DENTRO da tx: lote não pode estar cancelado/
        // concluído — cancelamento entre blocos aborta aqui
        const [loteTx] = tx.select().from(npcLotes).where(eq(npcLotes.id, lote.id)).limit(1).all();
        if (!loteTx || loteTx.status === "cancelado" || loteTx.status === "concluido") {
          throw new LoteAbortado(loteTx?.status ?? "ausente");
        }
        // seleção de pendentes DENTRO da tx — worker concorrente que
        // já commitou enxerga o estado novo e não duplica inserts
        const itens = tx.select().from(npcLoteItens)
          .where(and(eq(npcLoteItens.loteId, lote.id), eq(npcLoteItens.statusItem, "pendente")))
          .orderBy(asc(npcLoteItens.indice))
          .limit(lote.blocoTamanho).all();
        if (!itens.length) return;
        const regrasTx = carregarRegrasSincrono(tx, cid);
        for (const item of itens) {
          // re-check por item: só materializa se ainda pendente
          const [atual] = tx.select({ s: npcLoteItens.statusItem }).from(npcLoteItens)
            .where(eq(npcLoteItens.id, item.id)).limit(1).all();
          if (atual?.s !== "pendente") continue;
          const dados = gerarFichaNpc(estrutura, regrasTx, rngDe(lote.seed, item.indice), seloAutor);
          if (!dados) throw new LoteAbortado("perfil_incompativel");
          const nome = nomeGerado(lote.seed, item.indice);
          const charId = crypto.randomUUID();
          const civilId = crypto.randomUUID();
          tx.insert(characters).values({
            id: charId, campaignId: cid, membershipId,
            templateVersionId: lote.templateVersionId, name: nome,
            data: dados, overrides: {}, status: "aprovada", isNpc: true,
            createdAt: agora, updatedAt: agora,
          }).run();
          tx.insert(civilRecords).values({
            id: civilId, campaignId: cid, characterId: charId,
            nomeCivil: nome, dadosRestritos: {}, situacao: "ativo",
            createdAt: agora, updatedAt: agora,
          }).run();
          tx.insert(civilRegistryEvents).values({
            id: crypto.randomUUID(), campaignId: cid, organId: null,
            atorId: lote.criadoPor, characterId: charId,
            acao: "civil.criar", entidade: "civil_record", entidadeId: civilId,
            antes: null, depois: { nomeCivil: nome, origem: "npc_lote", loteId: lote.id, indice: item.indice },
            createdAt: agora,
          }).run();
          tx.update(npcLoteItens).set({
            characterId: charId, civilRecordId: civilId,
            statusItem: "materializado", erro: null, processadoEm: agora,
          }).where(and(eq(npcLoteItens.id, item.id), eq(npcLoteItens.statusItem, "pendente"))).run();
          processadosBloco++;
        }
        if (processadosBloco > 0) {
          tx.update(npcLotes).set({
            cursorBloco: lote.cursorBloco + blocos + 1,
            processados: sql`${npcLotes.processados} + ${processadosBloco}`,
            updatedAt: agora,
          }).where(eq(npcLotes.id, lote.id)).run();
        }
      });
    } catch (e) {
      if (e instanceof LoteAbortado) { abortado = e.message; break; }
      await db.update(npcLotes).set({ status: "falhou", updatedAt: new Date() }).where(eq(npcLotes.id, lote.id));
      return { ok: false, codigo: "falha_bloco" };
    }
    if (processadosBloco === 0) break; // nada pendente neste bloco
    blocos++;
    // gancho de teste: falha injetada ENTRE blocos — one-shot, só test
    const restantes = await db.select({ n: sql<number>`count(*)` }).from(npcLoteItens)
      .where(and(eq(npcLoteItens.loteId, lote.id), eq(npcLoteItens.statusItem, "pendente")));
    if (Number(restantes[0]?.n ?? 0) > 0) {
      try { pontoFalha("npc-lote-bloco"); }
      catch {
        await db.update(npcLotes).set({ status: "falhou", updatedAt: new Date() }).where(eq(npcLotes.id, lote.id));
        return { ok: false, codigo: "falha_bloco" };
      }
    }
  }

  if (abortado === "cancelado" || abortado === "concluido") {
    // status terminal já gravado pela tx/cancelamento — não reativar
    return { ok: false, codigo: "transicao_invalida" };
  }
  if (abortado === "perfil_incompativel") {
    await db.update(npcLotes).set({ status: "falhou", updatedAt: new Date() })
      .where(and(eq(npcLotes.id, lote.id), sql`${npcLotes.status} NOT IN ('cancelado','concluido')`)).run();
    return { ok: false, codigo: "perfil_incompativel" };
  }
  const pendentes = await db.select({ n: sql<number>`count(*)` }).from(npcLoteItens)
    .where(and(eq(npcLoteItens.loteId, lote.id), eq(npcLoteItens.statusItem, "pendente")));
  const restam = Number(pendentes[0]?.n ?? 0);
  const statusFinal = restam > 0 ? "pausado" : "concluido";
  // não sobrescreve terminal: cancelamento entre blocos já gravou o
  // status correto — este UPDATE é condicional
  await db.update(npcLotes).set({ status: statusFinal, updatedAt: new Date() })
    .where(and(
      eq(npcLotes.id, lote.id),
      sql`${npcLotes.status} NOT IN ('cancelado','concluido')`,
    )).run();
  const [final] = await db.select().from(npcLotes).where(eq(npcLotes.id, lote.id)).limit(1);
  return { ok: true, valor: { lote: final!, concluido: final!.status === "concluido", pausado: final!.status === "pausado" } };
}

export async function cancelarLote(cid: string, loteId: string): Promise<ResultadoLote<{ lote: LoteSerializado }>> {
  const lote = await obterLote(cid, loteId);
  if (!lote) return { ok: false, codigo: "lote_inexistente" };
  if (lote.status === "cancelado") return { ok: true, valor: { lote } }; // replay
  if (lote.status === "concluido") return { ok: false, codigo: "transicao_invalida" };
  // CAS: só transiciona se ainda não terminal — um commit em andamento
  // não consegue reverter para 'processando' depois (revalida por bloco)
  await db.update(npcLotes).set({ status: "cancelado", updatedAt: new Date() })
    .where(and(eq(npcLotes.id, lote.id), sql`${npcLotes.status} != 'concluido'`)).run();
  const [final] = await db.select().from(npcLotes).where(eq(npcLotes.id, lote.id)).limit(1);
  return { ok: true, valor: { lote: final! } };
}
