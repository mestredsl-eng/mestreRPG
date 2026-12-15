// C-P1 (#411, contrato contratos-I): custódia prisional — entrada,
// regime, progressão, soltura. Origem V1: flag manual do mestre ou
// legal_case sentenciado (C-J1). Hook do relógio: dia de mundo
// decorrido → faltam_dias--; fim_previsto atingido → soltura
// automática + evento (fail-soft — nunca aborta o avanço).
// characters.data.custodia = ponte leve de consulta (sem coluna).
// Fuga só via flag do mestre — sem mecânica automática.
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  characters, prisonRecords, worldPlaces,
} from "../db/schema.js";
import type { Tx } from "./folha.js";

export const STATUS_CUSTODIA_ATIVOS = ["preventiva", "condenado", "progredido"] as const;
export const STATUS_PRISAO = [
  "preventiva", "condenado", "progredido", "solto", "fuga",
] as const;

const DIA_MUNDO_MS = 24 * 3600000;

type PrisaoRow = typeof prisonRecords.$inferSelect;

/** Status de custódia ATIVO do personagem (para ponte
 *  characters.data.custodia e consultas). */
export function custodiaAtivaNaTx(
  tx: Tx, campaignId: string, characterId: string,
): PrisaoRow | null {
  return tx.select().from(prisonRecords).where(and(
    eq(prisonRecords.campaignId, campaignId),
    eq(prisonRecords.characterId, characterId),
    inArray(prisonRecords.status, [...STATUS_CUSTODIA_ATIVOS]),
  )).all()
    .sort((a, b) => b.inicioMundoMs - a.inicioMundoMs)[0] ?? null;
}

/** Ponte leve: characters.data.custodia reflete o registro ativo —
 *  chamada após qualquer mutação de status (mesma tx). */
export function sincronizarCustodiaNaTx(
  tx: Tx, campaignId: string, characterId: string,
) {
  const ativa = custodiaAtivaNaTx(tx, campaignId, characterId);
  const ch = tx.select({ data: characters.data }).from(characters)
    .where(and(eq(characters.id, characterId), eq(characters.campaignId, campaignId))).get();
  if (!ch) return;
  const dados = { ...((ch.data ?? {}) as Record<string, unknown>) };
  if (ativa) {
    dados.custodia = {
      status: ativa.status, prisao_id: ativa.id,
      unidade_place_id: ativa.unidadePlaceId,
      faltam_dias: ativa.faltamDias,
      fim_previsto_mundo_ms: ativa.fimPrevistoMundoMs,
    };
  } else {
    delete dados.custodia;
  }
  tx.update(characters).set({ data: dados, updatedAt: new Date() })
    .where(eq(characters.id, characterId)).run();
}

/** Transição válida (V1): ativa→progredido (mudança de regime),
 *  ativa→solto (progressão/liberdade), ativa→fuga (só mestre —
 *  verificada na rota), solto|fuga terminais. */
export function proximaTransicaoPrisao(atual: string, verbo: string): string | null {
  const mapa: Record<string, Record<string, string>> = {
    preventiva: { progredir: "progredido", soltar: "solto", fugir: "fuga" },
    condenado: { progredir: "progredido", soltar: "solto", fugir: "fuga" },
    progredido: { soltar: "solto", fugir: "fuga" },
  };
  return mapa[atual]?.[verbo] ?? null;
}

/** Valida unidade prisional: world_place existe, não arquivado, e
 *  data.unidade_prisional===true (ou tipo 'prisao' no nome/tipo —
 *  V1: flag explícita em data; fallback: place_type/nome contém
 *  'pris'). Devolve o place ou null. */
export function unidadePrisaoNaTx(
  tx: Tx, campaignId: string, placeId: string,
): typeof worldPlaces.$inferSelect | null {
  const p = tx.select().from(worldPlaces)
    .where(and(eq(worldPlaces.id, placeId), eq(worldPlaces.campaignId, campaignId))).get();
  if (!p || p.arquivado) return null;
  const dados = (p.data ?? {}) as Record<string, unknown>;
  if (dados.unidade_prisional === true) return p;
  const nome = ((p.nome ?? "") + " " + (p.tipo ?? "")).toLowerCase();
  if (nome.includes("pris")) return p;
  return null;
}

/** Materialização no hook do relógio (mesma tx do avanço, fail-soft):
 *  1. `faltam_dias` decrementa 1× por DIA_MUNDO_MS decorrido desde
 *     inicio/última marca (data.dias_contados_ate_mundo_ms ancora o
 *     último dia contabilizado — idempotente);
 *  2. faltam_dias chega a 0 OU fim_previsto_mundo_ms atingido →
 *     soltura automática (status 'solto') + data.solto_mundo_ms;
 *  3. characters.data.custodia ressincronizado para todo detido
 *     tocado (ativo→removido na soltura).
 *  O evento civil é emitido pelo caller via `emitir` (mesma tx). */
export function materializarPrisoesNaTx(
  tx: Tx, campaignId: string, mundoMs: number,
  emitir?: (evento: { acao: string; prisao: PrisaoRow }) => void,
) {
  const ativas = tx.select().from(prisonRecords).where(and(
    eq(prisonRecords.campaignId, campaignId),
    inArray(prisonRecords.status, [...STATUS_CUSTODIA_ATIVOS]),
  )).all();
  for (const p of ativas) {
    const dados = { ...((p.data ?? {}) as Record<string, unknown>) };
    const inicioContagem = typeof dados.contagem_inicio_mundo_ms === "number"
      ? dados.contagem_inicio_mundo_ms : p.inicioMundoMs;
    const diasDecorridos = Math.floor(Math.max(0, mundoMs - inicioContagem) / DIA_MUNDO_MS);
    const diasJaContados = typeof dados.dias_contados === "number" ? dados.dias_contados : 0;
    const novosDias = Math.max(0, diasDecorridos - diasJaContados);
    let faltam = p.faltamDias;
    let soltou = false;
    if (novosDias > 0) {
      dados.dias_contados = diasJaContados + novosDias;
      dados.contagem_inicio_mundo_ms = inicioContagem;
      if (faltam != null && faltam > 0) {
        faltam = Math.max(0, faltam - novosDias);
        if (faltam === 0) soltou = true;
      }
    }
    if (!soltou && p.fimPrevistoMundoMs != null && mundoMs >= p.fimPrevistoMundoMs) {
      soltou = true;
    }
    if (soltou) {
      dados.solto_mundo_ms = mundoMs;
      dados.solto_por = "relogio";
      if (faltam != null) faltam = 0;
      const upd = tx.update(prisonRecords).set({
        status: "solto", faltamDias: faltam, data: dados, updatedAt: new Date(),
      }).where(and(eq(prisonRecords.id, p.id), inArray(prisonRecords.status, [...STATUS_CUSTODIA_ATIVOS]))).returning().all();
      for (const u of upd) {
        sincronizarCustodiaNaTx(tx, campaignId, u.characterId);
        emitir?.({ acao: "prisao.liberacao", prisao: u });
      }
      continue;
    }
    if (novosDias > 0 || faltam !== p.faltamDias) {
      const upd = tx.update(prisonRecords).set({
        faltamDias: faltam, data: dados, updatedAt: new Date(),
      }).where(eq(prisonRecords.id, p.id)).returning().all();
      for (const u of upd) sincronizarCustodiaNaTx(tx, campaignId, u.characterId);
      emitir?.({ acao: "prisao.progressao", prisao: upd[0] });
    }
  }
}

/** Registra entrada em custódia — validações NaTx do caller.
 *  Cria o registro + sincroniza characters.data.custodia. */
export function registrarCustodiaNaTx(
  tx: Tx, campaignId: string, p: {
    characterId: string; unidadePlaceId: string; status?: string;
    inicioMundoMs: number; fimPrevistoMundoMs?: number | null;
    faltamDias?: number | null; legalCaseId?: string | null;
    data?: Record<string, unknown>; id?: string;
  },
): PrisaoRow {
  const id = p.id ?? crypto.randomUUID();
  const agora = new Date();
  tx.insert(prisonRecords).values({
    id, campaignId,
    characterId: p.characterId, legalCaseId: p.legalCaseId ?? null,
    unidadePlaceId: p.unidadePlaceId,
    status: p.status ?? "preventiva",
    inicioMundoMs: p.inicioMundoMs,
    fimPrevistoMundoMs: p.fimPrevistoMundoMs ?? null,
    faltamDias: p.faltamDias ?? null,
    requestId: null, payloadHash: null,
    data: p.data ?? {}, createdAt: agora, updatedAt: agora,
  }).run();
  sincronizarCustodiaNaTx(tx, campaignId, p.characterId);
  return tx.select().from(prisonRecords).where(eq(prisonRecords.id, id)).get()!;
}

// Referência para o router (sql import usado por outros helpers).
export { sql };
