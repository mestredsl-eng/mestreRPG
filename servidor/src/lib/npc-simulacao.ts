// Motor de simulação orçamentada de NPCs — N-VIVO-1/N-VIVO-2 (#522).
//
// Cada avanço processa uma fatia keyset. N-VIVO-2 reutiliza NEC-F1 para
// consumir necessidades reais do inventário e registra sono na residência.
// Emprego/folha pertencem à #552; deslocamento depende do grafo explícito
// e de um serviço NAV interno autorizado após #554.
//
// Invariantes do contrato:
//  - nunca "todos a cada tick", nunca timer/setInterval — só dentro da
//    tx do avanço de mundo (congelamento natural: pausa/servidor
//    desligado não processa, sem catch-up);
//  - falha de um NPC grava `ultimoErroSimulacao` no cursor e segue —
//    nunca rollback do relógio;
//  - NPC sem `currentPlaceId` pode consumir comida/bebida do próprio
//    inventário, mas nunca usa saneamento, dorme ou se desloca sem local;
//  - idempotência por `__simulacao.mundoMs === mundoMs` do avanço;
//  - morto (epoch `__morte` vigente) e status não-ativo nunca entram
//    na fila;
//  - `__simulacao` é chave interna server-managed — não projetada.
import crypto from "node:crypto";
import { and, eq, gt, inArray, lte, sql } from "drizzle-orm";
import { auditLogs, campaigns, characters, properties, worldPlaces } from "../db/schema.js";
import { horaMundo } from "./fase-temporal-mundo.js";
import { morteVigente } from "./morte.js";
import { lerNoticiasPublicasNpcNaTx, type CursorNoticiasNpc } from "./npc-internet.js";
import {
  faixaDeNecessidade,
  materializarNecessidadesPersonagemNaTx,
  primeiroItemCompativelComNecessidadeNaTx,
  NecessidadeErro,
  satisfazerNecessidadeNaTx,
  type MedidoresNecessidade,
} from "./necessidades.js";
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
  acao?: unknown;
  localId?: unknown;
  desdeMundoMs?: unknown;
  ultimaLeituraInternetMundoMs?: unknown;
  cursorNoticiasInternet?: unknown;
}

/** NEC-F1: ações reais de sobrevivência e estados de repouso. */
export type AcaoNpcSimulada = "comer" | "beber" | "sanitario" | "dormir" | "em_casa" | "ocioso";
export type TipoNecessidadeNpc = "comer" | "beber" | "sanitario";

export interface ContextoAtividadeNpc {
  horaMundo: number;
  naResidencia: boolean;
}

export interface ResultadoAtividadeNpc {
  acao: AcaoNpcSimulada;
  motivo: string;
}

/** Decisão determinística: não inventa jornada, rota ou expediente. */
export function escolherAtividadeNpc(contexto: ContextoAtividadeNpc): ResultadoAtividadeNpc {
  if (contexto.naResidencia) {
    const noite = contexto.horaMundo >= 20 || contexto.horaMundo < 6;
    return noite
      ? { acao: "dormir", motivo: "residencia_no_periodo_noturno" }
      : { acao: "em_casa", motivo: "na_residencia_no_periodo_diurno" };
  }
  return { acao: "ocioso", motivo: "sem_rotina_local_elegivel" };
}

/** Ordena somente necessidades em faixa crítica/colapso.
 *  Maior urgência primeiro; empate determinístico: fome, hidratação, sanitário. */
export function ordenarNecessidadesCriticasNpc(medidores: MedidoresNecessidade): TipoNecessidadeNpc[] {
  return [
    { tipo: "comer" as const, valor: medidores.fome, ordem: 0 },
    { tipo: "beber" as const, valor: medidores.hidratacao, ordem: 1 },
    { tipo: "sanitario" as const, valor: medidores.sanitario, ordem: 2 },
  ].filter(({ valor }) => {
    if (!Number.isFinite(valor)) return false;
    const faixa = faixaDeNecessidade(valor);
    return faixa === "critico" || faixa === "colapso";
  })
    .sort((a, b) => b.valor - a.valor || a.ordem - b.ordem)
    .map((n) => n.tipo);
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
  templateVersionId: string | null;
  currentPlaceId: string | null;
  residencePropertyId: string | null;
}

interface ContextosAtividadeNpcNaTx {
  residenciaPersonagens: Set<string>;
}

/** Resolve somente o vínculo residencial no mesmo território/campanha.
 *  Emprego, estabelecimento, folha e rotina de expediente pertencem à #552. */
function contextosAtividadeNpcNaTx(
  tx: Tx,
  campaignId: string,
  candidatos: CandidatoNpc[],
): ContextosAtividadeNpcNaTx {
  const idsResidencias = [...new Set(candidatos.flatMap((p) => p.residencePropertyId ? [p.residencePropertyId] : []))];
  const propriedades = idsResidencias.length
    ? tx.select({ id: properties.id, worldPlaceId: properties.worldPlaceId })
        .from(properties)
        .innerJoin(worldPlaces, and(
          eq(properties.worldPlaceId, worldPlaces.id),
          eq(worldPlaces.campaignId, campaignId),
          eq(worldPlaces.arquivado, false),
        ))
        .where(and(
          eq(properties.campaignId, campaignId),
          inArray(properties.id, idsResidencias),
        )).all()
    : [];
  const propriedadePorId = new Map(propriedades.map((p) => [p.id, p]));
  const residenciaPersonagens = new Set<string>();
  for (const p of candidatos) {
    if (!p.residencePropertyId || !p.currentPlaceId) continue;
    if (propriedadePorId.get(p.residencePropertyId)?.worldPlaceId === p.currentPlaceId) {
      residenciaPersonagens.add(p.id);
    }
  }
  return { residenciaPersonagens };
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
      id: characters.id,
      data: characters.data,
      currentPlaceId: characters.currentPlaceId,
      residencePropertyId: characters.residencePropertyId,
      templateVersionId: characters.templateVersionId,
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

    // Conta todas as linhas materializadas pelo SELECT, inclusive as que
    // não cabem no orçamento de ações e serão examinadas no próximo avanço.
    telemetria.candidatosLidos += pagina.length;
    const contextosAtividade = contextosAtividadeNpcNaTx(tx, campaignId, pagina);
    const horaAtualMundo = horaMundo(mundoMs);

    for (const p of pagina) {
      // Budget cheio ⇒ para ANTES de marcar o candidato como examinado:
      // senão o cursor avançaria sobre uma linha nunca avaliada e ela
      // ficaria permanentemente atrás da fila (furo de cobertura).
      if (acoesRestantes() <= 0) break;
      apos = p.id;
      cursorFinal = p.id;
      let savepoint: string | null = null;
      try {
        const dadosOriginais = dadosPersonagem(p.data);
        if (morteVigente(dadosOriginais)) continue;
        const simBruta = dadosOriginais.__simulacao;
        const sim = simBruta && typeof simBruta === "object" && !Array.isArray(simBruta)
          ? simBruta as SimulacaoGravada : null;
        if (sim?.mundoMs === mundoMs) { telemetria.pulados++; continue; }

        // Savepoint cobre decaimento, consumo do inventário, estado e
        // trilha. Falha em qualquer etapa desfaz tudo para este NPC.
        savepoint = `npc_simulacao_${telemetria.candidatosLidos - pagina.length + pagina.indexOf(p) + 1}`;
        tx.run(sql.raw(`SAVEPOINT ${savepoint}`));
        let dadosBase = dadosOriginais;
        let acaoNecessidade: TipoNecessidadeNpc | null = null;
        let necessidadeSemRecurso = false;

        const necessidades = materializarNecessidadesPersonagemNaTx(
          tx, campaignId,
          { id: p.id, templateVersionId: p.templateVersionId, data: dadosBase, currentPlaceId: p.currentPlaceId },
          mundoMs,
        );
        if (necessidades) {
          dadosBase = necessidades.dados;
          for (const tipo of ordenarNecessidadesCriticasNpc(necessidades.medidores)) {
            const itemId = tipo === "sanitario" ? undefined
              : primeiroItemCompativelComNecessidadeNaTx(tx, p.id, tipo);
            if (tipo !== "sanitario" && !itemId) {
              necessidadeSemRecurso = true;
              continue;
            }
            if (tipo === "sanitario" && !p.currentPlaceId) {
              necessidadeSemRecurso = true;
              continue;
            }
            try {
              satisfazerNecessidadeNaTx(
                tx, campaignId,
                { id: p.id, templateVersionId: p.templateVersionId, data: dadosBase, currentPlaceId: p.currentPlaceId },
                {
                  tipo,
                  ...(itemId ? { itemId } : {}),
                  requestId: "npc:" + p.id + ":" + mundoMs + ":" + tipo,
                  actorId: null,
                  origemPrivadaNpc: true,
                },
                mundoMs,
              );
              const atual = tx.select({ data: characters.data }).from(characters)
                .where(and(eq(characters.id, p.id), eq(characters.campaignId, campaignId)))
                .limit(1).all()[0];
              dadosBase = dadosPersonagem(atual?.data ?? dadosBase);
              acaoNecessidade = tipo;
              break; // no máximo uma ação de consumo por NPC/tick
            } catch (erro) {
              if (!(erro instanceof NecessidadeErro)) throw erro;
              necessidadeSemRecurso = true;
            }
          }
        }

        const escolha = acaoNecessidade
          ? { acao: acaoNecessidade, motivo: "necessidade_critica_" + acaoNecessidade }
          : necessidadeSemRecurso
            ? { acao: "ocioso" as const, motivo: "necessidade_critica_sem_recurso" }
            : p.currentPlaceId
              ? escolherAtividadeNpc({ horaMundo: horaAtualMundo, naResidencia: contextosAtividade.residenciaPersonagens.has(p.id) })
              : { acao: "ocioso" as const, motivo: "sem_localizacao" };
        const mesmaAtividade = sim?.acao === escolha.acao
          && sim?.motivo === escolha.motivo
          && sim?.localId === p.currentPlaceId;
        const desdeMundoMs = mesmaAtividade && typeof sim?.desdeMundoMs === "number"
          ? sim.desdeMundoMs
          : mundoMs;
        // A leitura social usa o mesmo savepoint do tick: memória e cursor
        // nunca avançam parcialmente em relação à atividade/necessidades do NPC.
        const ultimaLeituraAnterior = typeof sim?.ultimaLeituraInternetMundoMs === "number"
          ? sim.ultimaLeituraInternetMundoMs
          : null;
        let ultimaLeituraInternetMundoMs = ultimaLeituraAnterior;
        let cursorNoticiasInternet: CursorNoticiasNpc | null =
          sim?.cursorNoticiasInternet
          && typeof sim.cursorNoticiasInternet === "object"
          && (sim.cursorNoticiasInternet as CursorNoticiasNpc).ordem === "updated_at_v1"
          && typeof (sim.cursorNoticiasInternet as CursorNoticiasNpc).ordenadoEmMs === "number"
          && typeof (sim.cursorNoticiasInternet as CursorNoticiasNpc).id === "string"
            ? sim.cursorNoticiasInternet as CursorNoticiasNpc
            : null;

        if (p.currentPlaceId && (
          ultimaLeituraAnterior === null
          || mundoMs - ultimaLeituraAnterior >= NPC_INTERNET_INTERVALO_MUNDO_MS
        )) {
          const leitura = lerNoticiasPublicasNpcNaTx(
            tx, campaignId, p.id, new Date(), 2, cursorNoticiasInternet,
          );
          ultimaLeituraInternetMundoMs = mundoMs;
          cursorNoticiasInternet = leitura.cursor;
        }

        const novosDados = {
          ...dadosBase,
          __simulacao: {
            mundoMs, ultimoAvancoEm: agoraIso, motivo: escolha.motivo,
            sequencia, acao: escolha.acao, localId: p.currentPlaceId, desdeMundoMs,
            ultimaLeituraInternetMundoMs, cursorNoticiasInternet,
          },
        };
        tx.update(characters).set({ data: novosDados, updatedAt: new Date() })
          .where(and(eq(characters.id, p.id), eq(characters.campaignId, campaignId))).run();

        if (!mesmaAtividade) {
          tx.insert(auditLogs).values({
            id: crypto.randomUUID(), actorId: null, campaignId, guildId: null,
            action: "npc.atividade",
            detail: {
              npcId: p.id, mundoMs, sequencia,
              anterior: typeof sim?.acao === "string"
                ? { acao: sim.acao, motivo: sim.motivo ?? null, localId: sim.localId ?? null }
                : null,
              nova: { acao: escolha.acao, motivo: escolha.motivo, localId: p.currentPlaceId },
              desdeMundoMs,
            },
            createdAt: new Date(),
          }).run();
        }
        tx.run(sql.raw(`RELEASE SAVEPOINT ${savepoint}`));
        savepoint = null;
        if (p.currentPlaceId || acaoNecessidade) telemetria.processados++;
        else telemetria.pulados++;
      } catch (e) {
        // Se uma gravação individual falhou, nenhum dos seus efeitos
        // (estado atual, medidores, inventário ou auditoria) pode ficar parcial.
        if (savepoint) {
          tx.run(sql.raw(`ROLLBACK TO SAVEPOINT ${savepoint}`));
          tx.run(sql.raw(`RELEASE SAVEPOINT ${savepoint}`));
        }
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
