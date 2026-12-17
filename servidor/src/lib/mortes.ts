// Contadores de mortes H/MH/V/L — contrato docs/CONTRATO-CONTADORES-MORTES.md
// (v1.1.4, #411/#286).
//
// Modelo: ocorrência canônica em `death_occurrences`, criada NA MESMA TX
// do epoch `__morte` (avaliarMorte). Dedup físico por
// UNIQUE(campaignId, victimCharacterId, morteEm) — replay, retry e
// restore nunca duplicam. Contadores são DERIVADOS na leitura
// (ocorrência ativa + atribuição ativa + categoria confirmada): não há
// coluna de contador para editar, corromper ou dessincronizar —
// correção de atribuição/espécie/anulação remove o efeito na hora e o
// histórico permanece na própria ocorrência + audit_logs.
//
// Atribuição: somente vínculos declarados pelo mestre nos registros
// (hp POST `atribuicao` ou endpoints de correção) — o sistema nunca
// infere algoz de texto livre, chat ou teste de dados. Cada personagem
// atribuído recebe o crédito INTEGRAL da morte da vítima (2.2.5–2.2.6);
// o próprio morto nunca se atribui (2.1.2). Vítima com categoria
// desconhecida não alimenta contador até a espécie ser confirmada.

import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { getDb } from "../db/index.js";
import { auditLogs, deathOccurrences, sheetVersions } from "../db/schema.js";
import type { Tx } from "./folha.js";
import { estruturaFichaSchema, type EstruturaFicha } from "./ficha.js";
import { resolverNaturezaSangue, type ConfigSangue } from "./sangue.js";
import { carregarRegrasSincrono, type RegrasCampanha } from "./regras.js";

/**
 * IDs de death_occurrences são PK globais. Ao importar um pacote de outra
 * campanha, uma ocorrência com o mesmo ID já pode existir fora do destino.
 * Remapeia somente a PK em conflito e devolve a correspondência para atualizar
 * marcadores que apontam para a ocorrência. IDs duplicados no pacote falham
 * fechado: não há como decidir qual ocorrência uma referência pretendia usar.
 */
export function reconciliarIdsOcorrenciasMorteEmConflito<T extends { id: string }>(
  rows: readonly T[],
  idsOcupados: ReadonlySet<string>,
): { rows: T[]; idPorOriginal: Map<string, string> } {
  const originais = new Set<string>();
  for (const row of rows) {
    if (originais.has(row.id)) {
      throw new Error(`Pacote contém ID de ocorrência de morte duplicado: ${row.id}`);
    }
    originais.add(row.id);
  }

  const usados = new Set(idsOcupados);
  const idPorOriginal = new Map<string, string>();
  const reconciliadas = rows.map((row) => {
    let id = row.id;
    if (usados.has(id)) {
      do { id = randomUUID(); } while (usados.has(id));
    }
    usados.add(id);
    idPorOriginal.set(row.id, id);
    return id === row.id ? row : { ...row, id };
  });
  return { rows: reconciliadas, idPorOriginal };
}

export type CategoriaMorte = "H" | "MH" | "V" | "L";
export const CATEGORIAS_MORTE: readonly CategoriaMorte[] = ["H", "MH", "V", "L"];
export const ROTULO_CATEGORIA: Record<CategoriaMorte, string> = {
  H: "Humano", MH: "Meta-humano", V: "Vampiro", L: "Lobisomem",
};

export type AtribuicaoMorte = {
  characterId: string;
  papel: "responsavel" | "suspeito";
  estado: "ativo" | "inocentado";
  em: string;
};

export type OcorrenciaMorte = typeof deathOccurrences.$inferSelect;


// ---------- Espécie da vítima → categoria ----------

const norm = (s: string) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();


/** Mapa canônico rótulo→categoria quando a config não declara
 *  `categoriaContador` explícito. Ordem importa: "meta humano" contém
 *  "humano" — termos específicos antes do genérico. */
function categoriaPorRotulo(rotulo: string | null): CategoriaMorte | null {
  if (!rotulo) return null;
  const r = norm(rotulo);
  if (r.includes("vampiro") || r === "v" || r.startsWith("v ")) return "V";
  if (r.includes("meta humano") || r.includes("metahumano") || r.includes("meta-humano")) return "MH";
  if (r.includes("lobisomem") || r.includes("lobo")) return "L";
  if (r === "humano" || r.startsWith("humano ")) return "H";
  return null;
}

/** Resolve a categoria da vítima no momento da confirmação da morte.
 *  Devolve {rotulo, categoria} — categoria null = desconhecida. */
export function categoriaEspecieMorte(
  estrutura: EstruturaFicha,
  dados: Record<string, unknown>,
  configSangue: ConfigSangue | null | undefined,
): { rotulo: string | null; categoria: CategoriaMorte | null } {
  if (!configSangue?.habilitado || !configSangue.campoNaturezaId) {
    return { rotulo: null, categoria: null };
  }
  const res = resolverNaturezaSangue(estrutura, dados, configSangue);
  if (!res.disponivel || !res.rotulo) return { rotulo: res.rotulo ?? null, categoria: null };
  const declarado = res.natureza?.categoriaContador;
  const categoria = declarado ?? categoriaPorRotulo(res.rotulo);
  return { rotulo: res.rotulo, categoria };
}

/** Bônus canônico de testes por natureza. Só é concedido quando a
 *  natureza está configurada e resolvida pela fonte oficial da campanha. */
export function bonusTestesLobisomem(
  estrutura: EstruturaFicha,
  dados: Record<string, unknown>,
  configSangue: ConfigSangue | null | undefined,
): number {
  return categoriaEspecieMorte(estrutura, dados, configSangue).categoria === "L" ? 1 : 0;
}

/** Carrega estrutura do templateVersion dentro da tx (fonte
 *  autoritativa — mesma usada no conflito do PATCH). */
function estruturaNaTx(tx: Tx, templateVersionId: string | null | undefined): EstruturaFicha | null {
  if (!templateVersionId) return null;
  const [ver] = tx.select({ structure: sheetVersions.structure })
    .from(sheetVersions).where(eq(sheetVersions.id, templateVersionId)).limit(1).all();
  if (!ver?.structure) return null;
  const parse = estruturaFichaSchema.safeParse(ver.structure);
  return parse.success ? parse.data : null;
}

function configSangueNaTx(tx: Tx, campaignId: string): ConfigSangue | null {
  const regras = carregarRegrasSincrono(tx, campaignId) as RegrasCampanha | null;
  return (regras?.config?.sangue ?? null) as ConfigSangue | null;
}

// ---------- Ocorrência canônica ----------

export interface EntradaOcorrenciaMorte {
  campaignId: string;
  vitima: { id: string; templateVersionId?: string | null; data?: Record<string, unknown> | null };
  morteEm: string;
  causa?: string | null;
  atribuidos?: { characterId: string; papel?: "responsavel" | "suspeito" }[];
  requestId?: string | null;
}

/** Registra a ocorrência da morte recém-confirmada. IDEMPOTENTE:
 *  UNIQUE(campaignId, vitima, morteEm) + INSERT OR IGNORE — retry,
 *  replay e restore não duplicam. Devolve a ocorrência (existente ou
 *  nova); null quando a tx não a encontrou após o ignore. Chamar
 *  DENTRO da tx que grava o epoch __morte. */
export function registrarOcorrenciaMorteNaTx(tx: Tx, e: EntradaOcorrenciaMorte): OcorrenciaMorte | null {
  const agora = new Date();
  const dadosVitima = (e.vitima.data ?? {}) as Record<string, unknown>;
  const estrutura = estruturaNaTx(tx, e.vitima.templateVersionId);
  const cfg = configSangueNaTx(tx, e.campaignId);
  const especie = estrutura
    ? categoriaEspecieMorte(estrutura, dadosVitima, cfg)
    : { rotulo: null, categoria: null };
  // Auto-atribuição proibida (2.1.2): o morto nunca recebe crédito.
  const atribuidos: AtribuicaoMorte[] = (e.atribuidos ?? [])
    .filter((a) => a.characterId && a.characterId !== e.vitima.id)
    .map((a) => ({
      characterId: a.characterId,
      papel: a.papel ?? "suspeito",
      estado: "ativo" as const,
      em: agora.toISOString(),
    }));
  tx.insert(deathOccurrences).values({
    id: crypto.randomUUID(),
    campaignId: e.campaignId,
    victimCharacterId: e.vitima.id,
    morteEm: e.morteEm,
    especieRotulo: especie.rotulo,
    categoria: especie.categoria,
    causa: e.causa?.trim() || null,
    estado: "ativa",
    atribuidosJson: atribuidos,
    requestId: e.requestId ?? null,
    createdAt: agora,
    updatedAt: agora,
  }).onConflictDoNothing().run();
  const [row] = tx.select().from(deathOccurrences).where(and(
    eq(deathOccurrences.campaignId, e.campaignId),
    eq(deathOccurrences.victimCharacterId, e.vitima.id),
    eq(deathOccurrences.morteEm, e.morteEm),
  )).limit(1).all();
  return row ?? null;
}

// ---------- Contadores derivados ----------

export interface ContadoresMorte { H: number; MH: number; V: number; L: number }
export const CONTADORES_ZERO: ContadoresMorte = { H: 0, MH: 0, V: 0, L: 0 };

function somaOcorrencias(rows: OcorrenciaMorte[], characterId: string): ContadoresMorte {
  const out = { ...CONTADORES_ZERO };
  for (const o of rows) {
    if (o.estado !== "ativa" || !o.categoria || !(o.categoria in out)) continue;
    const lista = Array.isArray(o.atribuidosJson) ? o.atribuidosJson as AtribuicaoMorte[] : [];
    const atrib = lista.find((a) => a.characterId === characterId && a.estado === "ativo");
    if (!atrib) continue;
    out[o.categoria as CategoriaMorte] += 1;
  }
  return out;
}

/** Contadores de UM personagem (ficha). */
export function contadoresMortesDoPersonagem(
  dbLike: Tx | ReturnType<typeof getDb>,
  campaignId: string,
  characterId: string,
): ContadoresMorte {
  const rows = dbLike.select().from(deathOccurrences)
    .where(and(
      eq(deathOccurrences.campaignId, campaignId),
      sql`${deathOccurrences.atribuidosJson} LIKE ${"%" + characterId + "%"}`,
    )).all();
  return somaOcorrencias(rows, characterId);
}

/** Contadores de VÁRIOS personagens de uma vez (listagens). */
export function contadoresMortesLote(
  dbLike: Tx | ReturnType<typeof getDb>,
  campaignId: string,
  characterIds: string[],
): Map<string, ContadoresMorte> {
  const out = new Map<string, ContadoresMorte>();
  if (!characterIds.length) return out;
  const rows = dbLike.select().from(deathOccurrences)
    .where(eq(deathOccurrences.campaignId, campaignId)).all();
  for (const id of characterIds) out.set(id, somaOcorrencias(rows, id));
  return out;
}

// ---------- Ocorrências (leitura e correções, mestre-only nas rotas) ----------

export function listarOcorrenciasMorte(
  dbLike: Tx | ReturnType<typeof getDb>,
  campaignId: string,
  opts: { vitimaId?: string; limite?: number } = {},
): OcorrenciaMorte[] {
  const rows = dbLike.select().from(deathOccurrences)
    .where(and(
      eq(deathOccurrences.campaignId, campaignId),
      opts.vitimaId ? eq(deathOccurrences.victimCharacterId, opts.vitimaId) : undefined,
    ))
    .orderBy(sql`${deathOccurrences.morteEm} DESC`)
    .limit(opts.limite ?? 200)
    .all();
  return rows;
}

export function ocorrenciaMortePorId(dbLike: Tx | ReturnType<typeof getDb>, campaignId: string, id: string): OcorrenciaMorte | null {
  const [row] = dbLike.select().from(deathOccurrences)
    .where(and(eq(deathOccurrences.id, id), eq(deathOccurrences.campaignId, campaignId)))
    .limit(1).all();
  return row ?? null;
}

function auditNaTx(tx: Tx, actorId: string | null, campaignId: string, action: string, detail: unknown) {
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId, campaignId, guildId: null,
    action, detail: detail ?? null, createdAt: new Date(),
  }).run();
}

function salvarAtribuidos(tx: Tx, o: OcorrenciaMorte, lista: AtribuicaoMorte[]) {
  tx.update(deathOccurrences)
    .set({ atribuidosJson: lista, updatedAt: new Date() })
    .where(eq(deathOccurrences.id, o.id)).run();
}

/** Adiciona/reincorpora atribuição à ocorrência. Idempotente: mesmo
 *  characterId já ativo → no-op; inocentado → reativa (novo vínculo
 *  comprovado, 2.3.2). Personagem ≠ vítima (2.1.2). */
export function atribuirMorteNaTx(
  tx: Tx, o: OcorrenciaMorte, characterId: string,
  actorId: string | null, papel: "responsavel" | "suspeito" = "suspeito",
): { ok: true; mudou: boolean } | { ok: false; erro: string } {
  if (o.estado !== "ativa") return { ok: false, erro: "ocorrencia_anulada" };
  if (characterId === o.victimCharacterId) return { ok: false, erro: "auto_atribuicao" };
  const lista = (Array.isArray(o.atribuidosJson) ? o.atribuidosJson : []) as AtribuicaoMorte[];
  const existente = lista.find((a) => a.characterId === characterId);
  if (existente?.estado === "ativo") return { ok: true, mudou: false };
  const agora = new Date().toISOString();
  if (existente) {
    existente.estado = "ativo";
    existente.em = agora;
    if (papel === "responsavel") existente.papel = "responsavel";
  } else {
    lista.push({ characterId, papel, estado: "ativo", em: agora });
  }
  salvarAtribuidos(tx, o, lista);
  auditNaTx(tx, actorId, o.campaignId, "morte_atribuida", {
    ocorrenciaId: o.id, vitimaId: o.victimCharacterId, characterId, papel,
  });
  return { ok: true, mudou: true };
}

/** Inocenta um atribuído — remove SOMENTE o efeito daquele personagem
 *  nos contadores; ocorrência e demais atribuições intactas (2.3.1). */
export function inocentarMorteNaTx(
  tx: Tx, o: OcorrenciaMorte, characterId: string, actorId: string | null,
): { ok: true; mudou: boolean } | { ok: false; erro: string } {
  const lista = (Array.isArray(o.atribuidosJson) ? o.atribuidosJson : []) as AtribuicaoMorte[];
  const alvo = lista.find((a) => a.characterId === characterId);
  if (!alvo || alvo.estado === "inocentado") return { ok: true, mudou: false };
  alvo.estado = "inocentado";
  salvarAtribuidos(tx, o, lista);
  auditNaTx(tx, actorId, o.campaignId, "morte_atribuicao_inocentada", {
    ocorrenciaId: o.id, vitimaId: o.victimCharacterId, characterId,
  });
  return { ok: true, mudou: true };
}

/** Anula a ocorrência inteira (falsa morte, 2.3.3): nenhum contador
 *  dela conta; atribuições e evento permanecem no histórico. */
export function anularMorteNaTx(
  tx: Tx, o: OcorrenciaMorte, actorId: string | null, motivo?: string | null,
): { ok: true; mudou: boolean } {
  if (o.estado === "anulada") return { ok: true, mudou: false };
  tx.update(deathOccurrences)
    .set({ estado: "anulada", updatedAt: new Date() })
    .where(eq(deathOccurrences.id, o.id)).run();
  auditNaTx(tx, actorId, o.campaignId, "morte_ocorrencia_anulada", {
    ocorrenciaId: o.id, vitimaId: o.victimCharacterId, motivo: motivo?.trim() || null,
  });
  return { ok: true, mudou: true };
}

/** Confirma/corrige a espécie da vítima (categoria). Permitido com
 *  ocorrência ativa ou anulada — a correção de categoria é histórica.
 *  null limpa (volta a desconhecida). */
export function definirEspecieMorteNaTx(
  tx: Tx, o: OcorrenciaMorte, especieRotulo: string | null, categoria: CategoriaMorte | null,
  actorId: string | null,
): { ok: true; mudou: boolean } {
  const rotulo = especieRotulo?.trim() || null;
  if (o.especieRotulo === rotulo && o.categoria === categoria) return { ok: true, mudou: false };
  tx.update(deathOccurrences)
    .set({ especieRotulo: rotulo, categoria, updatedAt: new Date() })
    .where(eq(deathOccurrences.id, o.id)).run();
  auditNaTx(tx, actorId, o.campaignId, "morte_especie_definida", {
    ocorrenciaId: o.id, vitimaId: o.victimCharacterId,
    especieRotulo: rotulo, categoria,
  });
  return { ok: true, mudou: true };
}
