// Motor de simulação orçamentada de NPCs — N-VIVO-1 (#522, contrato
// TG `7506791566`, barra de qualidade Dono `7506656230`).
//
// Infra de processamento incremental no avanço do relógio: a cada
// `avancarTempoNaTx` não-replay, uma FATIA ORÇAMENTADA de NPCs ativos
// é processada (budget fixo, round-robin por cursor persistido em
// campaigns.settings). N-SOCIAL-1 permite consultar notícias públicas
// de campanha em intervalos do relógio de mundo, usando o gate real de
// Internet e memória individual; sem conta/sessão e sem leitura de contatos.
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
import { and, eq, gt, inArray, lte } from "drizzle-orm";
import { campaigns, characters } from "../db/schema.js";
import { morteVigente } from "./morte.js";
import { lerNoticiasPublicasNpcNaTx, type CursorNoticiasNpc } from "./npc-internet.js";
import type { Tx } from "./titularidade.js";

export const NPC_SIM_BUDGET_PADRAO = 32;
export const NPC_SIM_BUDGET_MIN = 1;
export const NPC_SIM_BUDGET_MAX = 256;
export const NPC_INTERNET_INTERVALO_MUNDO_MS = 6 * 60 * 60 * 1000;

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
  /** Linhas de characters efetivamente LIDAS do SQLite neste avanço
   *  (keyset LIMIT) — prova do teto de leitura do contrato. */
  candidatosLidos: number;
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
  ultimaLeituraInternetMundoMs?: unknown;
  cursorNoticiasInternet?: unknown;
}

/** Fator de página keyset: cada SELECT lê até budget×FATOR candidatos
 *  (ou TETO absoluto). O budget limita AÇÕES gravadas; este teto
 *  limita LEITURAS — auditoria Dono 7507189136: sem varredura O(N)
 *  por avanço, mesmo com população grande ou muitos mortos. */
const FATOR_PAGINA_CANDIDATOS = 4;
const TETO_CANDIDATOS_AVANCO = 512;

interface CandidatoNpc {
  id: string;
  data: unknown;
  currentPlaceId: string | null;
}

/** Processa uma fatia orçamentada de NPCs ativos no avanço de mundo.
 *  Seleção keyset no SQLite (`id > pos ORDER BY id LIMIT n`, wrap
 *  `id <= cursor`) — leitura limitada por página, nunca .all() global.
 *  Retorna telemetria para o caller expor na resposta/auditoria.
 *  Nunca lança por falha individual — erro por NPC é contido e
 *  registrado no cursor (`ultimoErroSimulacao`). */
export function materializarSimulacaoNpcNaTx(
  tx: Tx, campaignId: string, mundoMs: number,
): TelemetriaSimulacaoNpc {
  const inicio = Date.now();
  const telemetria: TelemetriaSimulacaoNpc = { processados: 0, pulados: 0, erros: 0, candidatosLidos: 0, duracaoMs: 0 };

  const [campanha] = tx.select({ settings: campaigns.settings })
    .from(campaigns).where(eq(campaigns.id, campaignId)).limit(1).all();
  if (!campanha) return telemetria;
  const settings = objetoOuVazio(campanha.settings);
  const budget = lerNpcSimBudget(settings);
  const cursorAnterior = lerCursorSimulacaoNpc(settings);
  const cursorId = cursorAnterior.cursorCharacterId;

  const acoesRestantes = () => budget - (telemetria.processados + telemetria.pulados + telemetria.erros);
  const pageSize = Math.min(TETO_CANDIDATOS_AVANCO, Math.max(budget * FATOR_PAGINA_CANDIDATOS, budget));

  const sequencia = sequenciaDoAvanco(mundoMs);
  const agoraIso = new Date().toISOString();
  let ultimoErro: string | null = cursorAnterior.ultimoErroSimulacao ?? null;

  // Varredura intercalada: cada página keyset é processada antes da
  // próxima — o loop para quando o budget de ações enche OU o teto de
  // leituras estoura, o que vier primeiro. Mortos consomem leitura
  // (data é necessário p/ morteVigente) mas nunca ação.
  let apos: string | null = cursorId;   // exclusivo, fase principal
  let ate: string | null = null;        // inclusivo, só na volta
  let voltas = 0;                        // 0 = id>cursor..fim; 1 = inicio..cursor
  let cursorFinal: string | null = cursorId;

  while (acoesRestantes() > 0 && telemetria.candidatosLidos < TETO_CANDIDATOS_AVANCO) {
    const limite = Math.min(pageSize, TETO_CANDIDATOS_AVANCO - telemetria.candidatosLidos);
    const pagina = tx.select({
      id: characters.id, data: characters.data, currentPlaceId: characters.currentPlaceId,
    }).from(characters).where(and(
      eq(characters.campaignId, campaignId),
      eq(characters.isNpc, true),
      inArray(characters.status, [...STATUS_SIMULACAO]),
      ...(apos ? [gt(characters.id, apos)] : []),
      ...(ate ? [lte(characters.id, ate)] : []),
    )).orderBy(characters.id).limit(limite).all() as unknown as CandidatoNpc[];

    if (pagina.length === 0) {
      // Fim do espaço: se ainda há cursor e não demos a volta, recomeça
      // do início até o cursor (cada linha lida no máx. 1×/avanço).
      if (cursorId && voltas === 0) { voltas = 1; apos = null; ate = cursorId; continue; }
      break;
    }

    for (const p of pagina) {
      // Budget cheio ⇒ para ANTES de marcar o candidato como examinado:
      // senão o cursor avançaria sobre uma linha nunca avaliada e ela
      // ficaria permanentemente atrás da fila (furo de cobertura).
      if (acoesRestantes() <= 0) break;
      telemetria.candidatosLidos++;
      apos = p.id;
      cursorFinal = p.id;
      try {
        // Memória e cursor pertencem à mesma unidade lógica. O savepoint
        // garante que uma falha ao persistir __simulacao também desfaça
        // qualquer memória de notícia criada durante esta leitura, sem
        // abortar o avanço do relógio nem confirmar estado parcial do NPC.
        const resultado = tx.transaction((txNpc) => {
          const dados = dadosPersonagem(p.data);
          if (morteVigente(dados)) return "morto" as const; // leitura sim, ação não
          const simBruta = dados.__simulacao;
          const sim = simBruta && typeof simBruta === "object" && !Array.isArray(simBruta)
            ? simBruta as SimulacaoGravada : null;
          // Idempotência por instante de mundo: já processado neste
          // mundoMs ⇒ conta como pulado, não reprocessa.
          if (sim?.mundoMs === mundoMs) return "pulado" as const;

          const ultimaLeituraAnterior = typeof sim?.ultimaLeituraInternetMundoMs === "number"
            ? sim.ultimaLeituraInternetMundoMs
            : null;
          let ultimaLeituraInternetMundoMs = ultimaLeituraAnterior;
          let cursorNoticiasInternet: CursorNoticiasNpc | null =
            sim?.cursorNoticiasInternet
            && typeof sim.cursorNoticiasInternet === "object"
            && typeof (sim.cursorNoticiasInternet as CursorNoticiasNpc).ordem === "updated_at_v1"
            && typeof (sim.cursorNoticiasInternet as CursorNoticiasNpc).ordenadoEmMs === "number"
            && typeof (sim.cursorNoticiasInternet as CursorNoticiasNpc).id === "string"
              ? sim.cursorNoticiasInternet as CursorNoticiasNpc
              : null;
          let acao = "ocioso";
          let motivo = p.currentPlaceId ? "intervalo_internet_ainda_nao_vencido" : "sem_localizacao";

          if (p.currentPlaceId && (
            ultimaLeituraAnterior === null
            || mundoMs - ultimaLeituraAnterior >= NPC_INTERNET_INTERVALO_MUNDO_MS
          )) {
            const leitura = lerNoticiasPublicasNpcNaTx(txNpc, campaignId, p.id, new Date(), 2, cursorNoticiasInternet);
            ultimaLeituraInternetMundoMs = mundoMs;
            cursorNoticiasInternet = leitura.cursor;
            motivo = leitura.motivo;
            if (leitura.lidas > 0) acao = "consultar_internet";
          }

          const novosDados = {
            ...dados,
            __simulacao: {
              mundoMs,
              ultimoAvancoEm: agoraIso,
              motivo,
              sequencia,
              acao,
              ultimaLeituraInternetMundoMs,
              cursorNoticiasInternet,
            },
          };
          txNpc.update(characters)
            .set({ data: novosDados, updatedAt: new Date() })
            .where(eq(characters.id, p.id)).run();
          return p.currentPlaceId ? "processado" as const : "pulado" as const;
        });
        if (resultado === "processado") telemetria.processados++;
        else if (resultado === "pulado") telemetria.pulados++;
      } catch (e) {
        telemetria.erros++;
        ultimoErro = String(e instanceof Error ? e.message : e).slice(0, 200);
      }
    }
    if (pagina.length < limite) {
      if (cursorId && voltas === 0) { voltas = 1; apos = null; ate = cursorId; continue; }
      break;
    }
  }

  // Cursor = último candidato EXAMINADO (vivo, morto, pulado ou erro)
  // — round-robin cobre a fila inteira em ~ceil(N/budget) avanços sem
  // travar em trechos sem_localizacao/mortos; se a volta já ocorreu,
  // o ciclo recomeça naturalmente do início na próxima página.
  const cursor: CursorSimulacaoNpc = {
    cursorCharacterId: cursorFinal,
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
