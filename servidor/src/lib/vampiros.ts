/**
 * Ciclo vampírico — extensão do domínio canônico de HP/morte/inventário.
 *
 * Os dados permanecem em characters.data.__vampiro e o vínculo do caixão
 * em inventory_entries.data.__caixaoVampirico. Não cria tabela de morte,
 * inventário, linhagem ou contador paralelo.
 */
import { and, eq } from "drizzle-orm";
import { characters, inventoryEntries, sheetVersions } from "../db/schema.js";
import type { Tx } from "./folha.js";
import { estruturaFichaSchema, type EstruturaFicha } from "./ficha.js";
import { carregarRegrasSincrono, type RegrasCampanha } from "./regras.js";
import { categoriaEspecieMorte } from "./mortes.js";
import { avaliarMorte, type ResultadoMorte } from "./morte.js";

export const CHAVE_VAMPIRO = "__vampiro";
export const CHAVE_CAIXAO_VAMPIRICO = "__caixaoVampirico";

export interface EstadoVampiro {
  progenitorCharacterId: string | null;
  geracao: number;
  caixaoInventoryEntryId: string;
  caixaoDestruidoEm: string | null;
  caixaoDestruidoPor: string | null;
}

export interface MarcadorCaixaoVampirico {
  ownerCharacterId: string;
  inventoryEntryId: string;
}

const objeto = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null;

const texto = (v: unknown): string | null =>
  typeof v === "string" && v.trim().length > 0 ? v : null;

const isoValida = (v: unknown): v is string =>
  typeof v === "string" && Number.isFinite(Date.parse(v));

/** Lê metadata reservada sem corrigir nem completar dados inválidos. */
export function lerEstadoVampiro(dados: Record<string, unknown>): EstadoVampiro | null {
  const bruto = objeto(dados[CHAVE_VAMPIRO]);
  if (!bruto) return null;
  const geracao = bruto.geracao;
  const caixaoInventoryEntryId = texto(bruto.caixaoInventoryEntryId);
  const progenitorCharacterId = bruto.progenitorCharacterId === null
    ? null : texto(bruto.progenitorCharacterId);
  const caixaoDestruidoEm = bruto.caixaoDestruidoEm === null
    ? null : (isoValida(bruto.caixaoDestruidoEm) ? bruto.caixaoDestruidoEm : undefined);
  const caixaoDestruidoPor = bruto.caixaoDestruidoPor === null
    ? null : texto(bruto.caixaoDestruidoPor);
  if (!Number.isSafeInteger(geracao) || (geracao as number) < 1
    || !caixaoInventoryEntryId
    || progenitorCharacterId === undefined
    || caixaoDestruidoEm === undefined
    || caixaoDestruidoPor === undefined) return null;
  if (progenitorCharacterId === null && geracao !== 1) return null;
  if (progenitorCharacterId !== null && geracao < 2) return null;
  return {
    geracao: geracao as number,
    progenitorCharacterId,
    caixaoInventoryEntryId,
    caixaoDestruidoEm,
    caixaoDestruidoPor,
  };
}

/** Determina espécie pelo campo/configuração canônicos da ficha. */
export function ehVampiroNaFicha(
  estrutura: EstruturaFicha,
  dados: Record<string, unknown>,
  config: RegrasCampanha["config"]["sangue"] | null | undefined,
): boolean {
  return categoriaEspecieMorte(estrutura, dados, config).categoria === "V";
}

/** Confirma a espécie por estrutura publicada e ruleset da campanha. */
export function ehVampiroNaTx(
  tx: Tx,
  personagem: { campaignId: string; templateVersionId: string | null },
  dados: Record<string, unknown>,
): boolean {
  // A metadata foi escrita exclusivamente pelo servidor. Mesmo se a ficha
  // ou ruleset estiver temporariamente indisponível, nunca rebaixe um
  // personagem já vinculado como Vampiro para a regra genérica de morte.
  if (objeto(dados[CHAVE_VAMPIRO])) return true;
  if (!personagem.templateVersionId) return false;
  const [versao] = tx.select({ structure: sheetVersions.structure })
    .from(sheetVersions).where(eq(sheetVersions.id, personagem.templateVersionId))
    .limit(1).all();
  const parse = estruturaFichaSchema.safeParse(versao?.structure);
  if (!parse.success) return false;
  const regras = carregarRegrasSincrono(tx, personagem.campaignId);
  return ehVampiroNaFicha(parse.data, dados, regras?.config.sangue);
}

/**
 * Usa o avaliador de morte existente, mas aplica o requisito adicional
 * aprovado para Vampiros: HP zero só confirma morte quando o caixão
 * pessoal foi destruído intencionalmente e isso está registrado.
 *
 * Falta de metadata, caixão não vinculado, item ausente sem marcação de
 * destruição ou estrutura/configuração não resolvida nunca significam
 * "caixão destruído". Nesses casos, a morte fica pendente.
 */
export function avaliarMorteComRegraDoCaixaoNaTx(
  tx: Tx,
  personagem: { campaignId: string; templateVersionId: string | null },
  dados: Record<string, unknown>,
  opts: { hpAtual: number | null; em: string; causa?: string | null },
): ResultadoMorte {
  if (!ehVampiroNaTx(tx, personagem, dados)) return avaliarMorte(dados, opts);
  const estado = lerEstadoVampiro(dados);
  if (!estado?.caixaoDestruidoEm) {
    return { dados, morteNova: null, primeiraMorte: false };
  }
  return avaliarMorte(dados, opts);
}

/** Valida se inventory_entries.data contém o marcador servidor do caixão. */
export function lerMarcadorCaixaoVampirico(data: unknown): MarcadorCaixaoVampirico | null {
  const bruto = objeto(objeto(data)?.[CHAVE_CAIXAO_VAMPIRICO]);
  if (!bruto) return null;
  const ownerCharacterId = texto(bruto.ownerCharacterId);
  const inventoryEntryId = texto(bruto.inventoryEntryId);
  if (!ownerCharacterId || !inventoryEntryId) return null;
  return { ownerCharacterId, inventoryEntryId };
}

/**
 * Marca destruição do caixão no mesmo TX da exclusão de inventory_entries.
 * Não infere destruição de um registro ausente. O chamador deve excluir
 * a linha do inventário somente depois desta função retornar ok.
 */
export function marcarCaixaoVampiricoDestruidoNaTx(
  tx: Tx,
  opts: { characterId: string; inventoryEntryId: string; actorId: string; em: string },
): { ok: true; personagem: typeof characters.$inferSelect; dados: Record<string, unknown>; jaDestruido: boolean }
  | { ok: false; erro: "caixao_nao_encontrado" | "vinculo_caixao_invalido" } {
  const [personagem] = tx.select().from(characters)
    .where(eq(characters.id, opts.characterId)).limit(1).all();
  if (!personagem) return { ok: false, erro: "caixao_nao_encontrado" };
  const dados = (personagem.data ?? {}) as Record<string, unknown>;
  const estado = lerEstadoVampiro(dados);
  if (!estado || estado.caixaoInventoryEntryId !== opts.inventoryEntryId) {
    return { ok: false, erro: "vinculo_caixao_invalido" };
  }
  if (estado.caixaoDestruidoEm) {
    return { ok: true, personagem, dados, jaDestruido: true };
  }
  const [item] = tx.select().from(inventoryEntries).where(and(
    eq(inventoryEntries.id, opts.inventoryEntryId),
    eq(inventoryEntries.characterId, opts.characterId),
  )).limit(1).all();
  if (!item) return { ok: false, erro: "caixao_nao_encontrado" };
  const marcador = lerMarcadorCaixaoVampirico(item.data);
  if (!marcador || marcador.ownerCharacterId !== opts.characterId
    || marcador.inventoryEntryId !== opts.inventoryEntryId) {
    return { ok: false, erro: "vinculo_caixao_invalido" };
  }
  const novoEstado: EstadoVampiro = {
    ...estado,
    caixaoDestruidoEm: opts.em,
    caixaoDestruidoPor: opts.actorId,
  };
  const novosDados = { ...dados, [CHAVE_VAMPIRO]: novoEstado };
  tx.update(characters).set({ data: novosDados, updatedAt: new Date(opts.em) })
    .where(eq(characters.id, opts.characterId)).run();
  return { ok: true, personagem: { ...personagem, data: novosDados }, dados: novosDados, jaDestruido: false };
}
