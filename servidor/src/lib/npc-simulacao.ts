// Motor de simulação orçamentada de NPCs — N-VIVO-1 (#522, contrato
// TG `7506791566`, barra de qualidade Dono `7506656230`).
//
// Infra de processamento incremental no avanço do relógio: a cada
// `avancarTempoNaTx` não-replay, uma FATIA ORÇAMENTADA de NPCs ativos
// é processada (budget fixo, round-robin por cursor persistido em
// campaigns.settings). N-VIVO-2 identifica trabalho no estabelecimento
// do vínculo ativo e repouso na residência pela fase do relógio do mundo.
// Deslocamento autônomo segue bloqueado até o grafo de rotas da #554.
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
import { and, eq, gt, inArray, lte, or, sql } from "drizzle-orm";
import { auditLogs, campaigns, characters, companies, employments, properties, shops, worldPlaces } from "../db/schema.js";
import { horaMundo } from "./fase-temporal-mundo.js";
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
  empregoId?: unknown;
}

/** Ações locais deliberadamente limitadas aos vínculos e lugares canônicos já existentes. */
export type AcaoNpcSimulada = "trabalhar" | "dormir" | "em_casa" | "ocioso";

export interface ContextoAtividadeNpc {
  horaMundo: number;
  empregoNoLocalDeTrabalho: boolean;
  naResidencia: boolean;
}

export interface ResultadoAtividadeNpc {
  acao: AcaoNpcSimulada;
  motivo: string;
}

/** Decisão determinística: não inventa jornada, rota ou trabalho sem relação válida. */
export function escolherAtividadeNpc(contexto: ContextoAtividadeNpc): ResultadoAtividadeNpc {
  if (contexto.empregoNoLocalDeTrabalho) {
    return { acao: "trabalhar", motivo: "emprego_ativo_em_estabelecimento_aberto" };
  }
  if (contexto.naResidencia) {
    const noite = contexto.horaMundo >= 20 || contexto.horaMundo < 6;
    return noite
      ? { acao: "dormir", motivo: "residencia_no_periodo_noturno" }
      : { acao: "em_casa", motivo: "na_residencia_no_periodo_diurno" };
  }
  return { acao: "ocioso", motivo: "sem_rotina_local_elegivel" };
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
  residencePropertyId: string | null;
}

interface ContextosAtividadeNpcNaTx {
  empregoPorPersonagem: Map<string, string>;
  residenciaPersonagens: Set<string>;
}

/**
 * Resolve rotina com consultas limitadas à página keyset atual.
 * Trabalho exige, simultaneamente: emprego ativo na campanha, empresa ativa,
 * loja aberta vinculada à empresa e personagem fisicamente naquele world_place.
 * Residência exige o vínculo canônico characters.residencePropertyId,
 * propriedade ocupada/alugada e lugar não arquivado na mesma campanha.
 * A titularidade e a locação são relações independentes da moradia.
 */
function contextosAtividadeNpcNaTx(
  tx: Tx,
  campaignId: string,
  candidatos: CandidatoNpc[],
  mundoMs: number,
): ContextosAtividadeNpcNaTx {
  const idsLugares = [...new Set(candidatos.flatMap((p) => p.currentPlaceId ? [p.currentPlaceId] : []))];
  const idsResidencias = [...new Set(candidatos.flatMap((p) => p.residencePropertyId ? [p.residencePropertyId] : []))];

  const lugares = idsLugares.length
    ? tx.select({ id: worldPlaces.id, shopId: worldPlaces.shopId })
        .from(worldPlaces)
        .where(and(
          eq(worldPlaces.campaignId, campaignId),
          eq(worldPlaces.arquivado, false),
          inArray(worldPlaces.id, idsLugares),
        )).all()
    : [];
  const lojaIds = [...new Set(lugares.flatMap((l) => l.shopId ? [l.shopId] : []))];
  const lojas = lojaIds.length
    ? tx.select({ id: shops.id, companyId: shops.companyId })
        .from(shops)
        .where(and(
          eq(shops.campaignId, campaignId),
          eq(shops.isOpen, true),
          inArray(shops.id, lojaIds),
        )).all()
    : [];
  const empresaPorLoja = new Map<string, string>();
  for (const loja of lojas) {
    if (loja.companyId) empresaPorLoja.set(loja.id, loja.companyId);
  }
  const empresaPorLugar = new Map(lugares.flatMap((l) => {
    const companyId = l.shopId ? empresaPorLoja.get(l.shopId) : undefined;
    return companyId ? [[l.id, companyId] as const] : [];
  }));

  // Consulta somente o vínculo do NPC com a empresa do lugar onde ele está.
  // Cada par (personagem, empresa) tem no máximo um vínculo ativo pelo
  // índice employment_ativo_unico_idx; o LIMIT deixa o custo proporcional
  // ao número de candidatos da página, não ao histórico de empregos.
  const paresEmprego = candidatos.flatMap((p) => {
    const companyId = p.currentPlaceId ? empresaPorLugar.get(p.currentPlaceId) : undefined;
    return companyId ? [{ characterId: p.id, companyId }] : [];
  });
  const filtroParesEmprego = paresEmprego.length
    ? or(...paresEmprego.map((par) => and(
        eq(employments.characterId, par.characterId),
        eq(employments.companyId, par.companyId),
      )))
    : undefined;
  const empregos = filtroParesEmprego
    ? tx.select({
        id: employments.id,
        characterId: employments.characterId,
        companyId: employments.companyId,
      }).from(employments)
        .innerJoin(companies, eq(employments.companyId, companies.id))
        .where(and(
          eq(employments.campaignId, campaignId),
          eq(companies.campaignId, campaignId),
          eq(employments.status, "ativo"),
          eq(companies.status, "ativo"),
          filtroParesEmprego,
          sql`(${employments.inicioMundoMs} IS NULL OR ${employments.inicioMundoMs} <= ${mundoMs})`,
          sql`(${employments.fimMundoMs} IS NULL OR ${employments.fimMundoMs} > ${mundoMs})`,
        )).limit(paresEmprego.length).all()
    : [];
  const empregoPorPersonagem = new Map<string, string>();
  const empresaEmpregadoraPorPar = new Map<string, string>();
  for (const e of empregos) {
    empresaEmpregadoraPorPar.set(`${e.characterId}\u0000${e.companyId}`, e.id);
  }
  for (const p of candidatos) {
    if (!p.currentPlaceId) continue;
    const companyId = empresaPorLugar.get(p.currentPlaceId);
    if (!companyId) continue;
    const empregoId = empresaEmpregadoraPorPar.get(`${p.id}\u0000${companyId}`);
    if (empregoId) empregoPorPersonagem.set(p.id, empregoId);
  }

  const propriedades = idsResidencias.length
    ? tx.select({
        id: properties.id,
        worldPlaceId: properties.worldPlaceId,
      }).from(properties)
        .innerJoin(worldPlaces, and(
          eq(properties.worldPlaceId, worldPlaces.id),
          eq(worldPlaces.campaignId, campaignId),
          eq(worldPlaces.arquivado, false),
        ))
        .where(and(
          eq(properties.campaignId, campaignId),
          inArray(properties.id, idsResidencias),
          inArray(properties.status, ["ocupado", "alugado"]),
        )).all()
    : [];
  const residenciaPersonagens = new Set<string>();
  const propriedadePorId = new Map(propriedades.map((p) => [p.id, p]));
  for (const p of candidatos) {
    if (!p.residencePropertyId || !p.currentPlaceId) continue;
    const residencia = propriedadePorId.get(p.residencePropertyId);
    if (!residencia || residencia.worldPlaceId !== p.currentPlaceId) continue;
    // residencePropertyId é o vínculo canônico do morador: titularidade
    // (characterId/companyId) e locação (occupantCharacterId) são relações
    // independentes e não podem restringir a rotina doméstica.
    residenciaPersonagens.add(p.id);
  }

  return { empregoPorPersonagem, residenciaPersonagens };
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
    const contextosAtividade = contextosAtividadeNpcNaTx(tx, campaignId, pagina, mundoMs);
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
        const dados = dadosPersonagem(p.data);
        if (morteVigente(dados)) continue; // morto: leitura sim, ação não
        const simBruta = dados.__simulacao;
        const sim = simBruta && typeof simBruta === "object" && !Array.isArray(simBruta)
          ? simBruta as SimulacaoGravada : null;
        // Idempotência por instante de mundo: já processado neste
        // mundoMs ⇒ conta como pulado, não reprocessa.
        if (sim?.mundoMs === mundoMs) { telemetria.pulados++; continue; }

        const empregoId = contextosAtividade.empregoPorPersonagem.get(p.id) ?? null;
        const escolha = p.currentPlaceId
          ? escolherAtividadeNpc({
              horaMundo: horaAtualMundo,
              empregoNoLocalDeTrabalho: empregoId !== null,
              naResidencia: contextosAtividade.residenciaPersonagens.has(p.id),
            })
          : { acao: "ocioso" as const, motivo: "sem_localizacao" };
        const mesmaAtividade = sim?.acao === escolha.acao
          && sim?.motivo === escolha.motivo
          && sim?.localId === p.currentPlaceId
          && (sim?.empregoId ?? null) === empregoId;
        const desdeMundoMs = mesmaAtividade && typeof sim?.desdeMundoMs === "number"
          ? sim.desdeMundoMs
          : mundoMs;
        const novosDados = {
          ...dados,
          __simulacao: {
            mundoMs,
            ultimoAvancoEm: agoraIso,
            motivo: escolha.motivo,
            sequencia,
            acao: escolha.acao,
            localId: p.currentPlaceId,
            desdeMundoMs,
            empregoId,
          },
        };
        // Estado e trilha são uma unidade: se a auditoria falhar, o
        // savepoint desfaz também a atualização de characters.data.
        // O nome contém apenas o contador inteiro interno desta fatia.
        savepoint = `npc_simulacao_${telemetria.candidatosLidos - pagina.length + pagina.indexOf(p) + 1}`;
        tx.run(sql.raw(`SAVEPOINT ${savepoint}`));
        tx.update(characters)
          .set({ data: novosDados, updatedAt: new Date() })
          .where(eq(characters.id, p.id)).run();

        // Trilha privada por transição real de atividade. O estado atual
        // segue em characters.data.__simulacao; audit_logs preserva o
        // histórico para consulta administrativa sem criar tabela paralela.
        if (!mesmaAtividade) {
          tx.insert(auditLogs).values({
            id: crypto.randomUUID(),
            actorId: null, // executor interno: nenhuma identidade humana é simulada
            campaignId,
            guildId: null,
            action: "npc.atividade",
            detail: {
              npcId: p.id,
              mundoMs,
              sequencia,
              anterior: typeof sim?.acao === "string"
                ? { acao: sim.acao, motivo: sim.motivo ?? null, localId: sim.localId ?? null }
                : null,
              nova: {
                acao: escolha.acao,
                motivo: escolha.motivo,
                localId: p.currentPlaceId,
                empregoId,
              },
              desdeMundoMs,
            },
            createdAt: new Date(),
          }).run();
        }
        tx.run(sql.raw(`RELEASE SAVEPOINT ${savepoint}`));
        savepoint = null;
        if (p.currentPlaceId) {
          telemetria.processados++;
        } else {
          telemetria.pulados++;
        }
      } catch (e) {
        // Se uma gravação individual falhou, nenhum dos seus efeitos
        // (estado atual ou evento de auditoria) pode permanecer parcial.
        // Falha ao restaurar o savepoint propaga e aborta a tx externa:
        // continuar sem garantia de atomicidade seria inseguro.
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
