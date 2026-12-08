// Motor de simulação orçamentada de NPCs — N-VIVO-1 (#522, contrato
// TG `7506791566`, barra de qualidade Dono `7506656230`).
//
// Infra de processamento incremental no avanço do relógio: a cada
// `avancarTempoNaTx` não-replay, uma FATIA ORÇAMENTADA de NPCs ativos
// é processada (budget fixo, round-robin por cursor persistido em
// campaigns.settings). Nesta fatia a única ação é `ocioso(motivo)` —
// os vocabulários canônicos (deslocar/trabalhar/consumir/...) chegam
// em N-VIVO-2/3/4.
//
// Invariantes do contrato:
//  - nunca "todos a cada tick", nunca timer/setInterval — só dentro da
//    tx do avanço de mundo (congelamento natural: pausa/servidor
//    desligado não processa, sem catch-up);
//  - falha de um NPC grava `ultimoErroSimulacao` no cursor e segue —
//    nunca rollback do relógio;
//  - NPC sem `currentPlaceId` não entra na fila de ação: skip com
//    motivo `sem_localizacao` registrado em `__simulacao`;
//  - idempotência por `__simulacao.mundoMs === mundoMs` do avanço;
//  - morto (epoch `__morte` vigente) e status não-ativo nunca entram
//    na fila;
//  - `__simulacao` é chave interna server-managed — não projetada.
import crypto from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { campaigns, characters } from "../db/schema.js";
import { morteVigente } from "./morte.js";
import type { Tx } from "./titularidade.js";

export const NPC_SIM_BUDGET_PADRAO = 32;
export const NPC_SIM_BUDGET_MIN = 1;
export const NPC_SIM_BUDGET_MAX = 256;

const CHAVE_BUDGET = "npcSimBudget";
const CHAVE_CURSOR = "npcSimulacao";

/** Status de personagem que participa da simulação — mesmo critério
 *  de "ativo" de npc-visibility (aprovada|reaberta). */
const STATUS_SIMULACAO = ["aprovada", "reaberta"] as const;

export interface CursorSimulacaoNpc {
  cursorCharacterId: string | null;
  processadosNoAvanco: number;
  ultimoAvancoEm: number | null; // mundoMs do último avanço processado
  ultimoErroSimulacao?: string | null;
}

export interface TelemetriaSimulacaoNpc {
  processados: number;
  pulados: number;
  erros: number;
  duracaoMs: number;
}

function objetoOuVazio(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v)
    ? v as Record<string, unknown> : {};
}

/** Budget por avanço: `settings.npcSimBudget`, default 32, clamp
 *  [1,256]. Inválido/ausente ⇒ default (nunca quebra o avanço). */
export function lerNpcSimBudget(settings: unknown): number {
  const bruto = objetoOuVazio(settings)[CHAVE_BUDGET];
  if (typeof bruto !== "number" || !Number.isFinite(bruto)) return NPC_SIM_BUDGET_PADRAO;
  return Math.min(NPC_SIM_BUDGET_MAX, Math.max(NPC_SIM_BUDGET_MIN, Math.floor(bruto)));
}

export function lerCursorSimulacaoNpc(settings: unknown): CursorSimulacaoNpc {
  const bruto = objetoOuVazio(settings)[CHAVE_CURSOR];
  const o = objetoOuVazio(bruto);
  return {
    cursorCharacterId: typeof o.cursorCharacterId === "string" ? o.cursorCharacterId : null,
    processadosNoAvanco: typeof o.processadosNoAvanco === "number" ? o.processadosNoAvanco : 0,
    ultimoAvancoEm: typeof o.ultimoAvancoEm === "number" ? o.ultimoAvancoEm : null,
    ultimoErroSimulacao: typeof o.ultimoErroSimulacao === "string" ? o.ultimoErroSimulacao : null,
  };
}

export function salvarCursorSimulacaoNpc(
  settings: unknown,
  cursor: CursorSimulacaoNpc,
): Record<string, unknown> {
  return { ...objetoOuVazio(settings), [CHAVE_CURSOR]: cursor };
}

/** sequencia = hash estável do mundoMs — mesmo instante de mundo gera
 *  a mesma sequência em qualquer campanha/NPC (detecção de
 *  reprocessamento e auditoria de lote). */
function sequenciaDoAvanco(mundoMs: number): string {
  return crypto.createHash("sha256").update(`npc-sim:${mundoMs}`).digest("hex").slice(0, 16);
}

function dadosPersonagem(data: unknown): Record<string, unknown> {
  return objetoOuVazio(data);
}

interface SimulacaoGravada {
  mundoMs?: unknown;
  motivo?: unknown;
}

/** Processa uma fatia orçamentada de NPCs ativos no avanço de mundo.
 *  Retorna telemetria para o caller expor na resposta/auditoria.
 *  Nunca lança por falha individual — erro por NPC é contido e
 *  registrado no cursor (`ultimoErroSimulacao`). */
export function materializarSimulacaoNpcNaTx(
  tx: Tx, campaignId: string, mundoMs: number,
): TelemetriaSimulacaoNpc {
  const inicio = Date.now();
  const telemetria: TelemetriaSimulacaoNpc = { processados: 0, pulados: 0, erros: 0, duracaoMs: 0 };

  const [campanha] = tx.select({ settings: campaigns.settings })
    .from(campaigns).where(eq(campaigns.id, campaignId)).limit(1).all();
  if (!campanha) return telemetria;
  const settings = objetoOuVazio(campanha.settings);
  const budget = lerNpcSimBudget(settings);
  const cursorAnterior = lerCursorSimulacaoNpc(settings);

  // Candidatos: NPCs ativos ordenados por id — dedup de mortos e de
  // já-processados-no-instante acontece na fatia (barato: dados já
  // vêm na linha; lote de NPCs é limitado por design).
  const rows = tx.select({
    id: characters.id,
    data: characters.data,
    currentPlaceId: characters.currentPlaceId,
  }).from(characters).where(and(
    eq(characters.campaignId, campaignId),
    eq(characters.isNpc, true),
    inArray(characters.status, [...STATUS_SIMULACAO]),
  )).orderBy(characters.id).all();

  const elegiveis = rows.filter((r) => !morteVigente(dadosPersonagem(r.data)));

  // Round-robin: primeiro id > cursor, wrap-around — cobre todos os
  // elegíveis em ~ceil(N/budget) avanços sem estado extra.
  let inicioFatia = 0;
  if (cursorAnterior.cursorCharacterId) {
    const idx = elegiveis.findIndex((r) => r.id > cursorAnterior.cursorCharacterId!);
    inicioFatia = idx === -1 ? 0 : idx;
  }
  const rotacionados = elegiveis.slice(inicioFatia).concat(elegiveis.slice(0, inicioFatia));
  const fatia = rotacionados.slice(0, budget);

  const sequencia = sequenciaDoAvanco(mundoMs);
  const agoraIso = new Date().toISOString();
  let ultimoErro: string | null = cursorAnterior.ultimoErroSimulacao ?? null;

  for (const p of fatia) {
    try {
      const dados = dadosPersonagem(p.data);
      const simBruta = dados.__simulacao;
      const sim = simBruta && typeof simBruta === "object" && !Array.isArray(simBruta)
        ? simBruta as SimulacaoGravada : null;
      // Idempotência por instante de mundo: já processado neste
      // mundoMs ⇒ conta como pulado, não reprocessa.
      if (sim?.mundoMs === mundoMs) { telemetria.pulados++; continue; }

      const motivo = p.currentPlaceId ? "aguardando_fatia" : "sem_localizacao";
      const novosDados = {
        ...dados,
        __simulacao: {
          mundoMs,
          ultimoAvancoEm: agoraIso,
          motivo,
          sequencia,
          acao: "ocioso",
        },
      };
      tx.update(characters)
        .set({ data: novosDados, updatedAt: new Date() })
        .where(eq(characters.id, p.id)).run();
      if (p.currentPlaceId) {
        telemetria.processados++;
      } else {
        telemetria.pulados++;
      }
    } catch (e) {
      telemetria.erros++;
      ultimoErro = String(e instanceof Error ? e.message : e).slice(0, 200);
    }
  }

  // Cursor = último avaliado da fatia (processado, pulado ou erro) —
  // round-robin cobre TODOS os elegíveis em ~ceil(N/budget) avanços;
  // se avançasse só em "processados", NPCs sem_localizacao travariam
  // a cobertura da fila.
  const cursor: CursorSimulacaoNpc = {
    cursorCharacterId: fatia.length ? fatia[fatia.length - 1].id : cursorAnterior.cursorCharacterId,
    processadosNoAvanco: telemetria.processados,
    ultimoAvancoEm: mundoMs,
    ultimoErroSimulacao: ultimoErro,
  };
  tx.update(campaigns)
    .set({ settings: salvarCursorSimulacaoNpc(settings, cursor), updatedAt: new Date() })
    .where(eq(campaigns.id, campaignId)).run();

  telemetria.duracaoMs = Date.now() - inicio;
  return telemetria;
}
