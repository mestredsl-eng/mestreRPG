import { createHash, randomUUID } from "node:crypto";
import type { Server as SocketIOServer } from "socket.io";
import { and, eq, gte, inArray } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { characters, iaMestreSessionConfigs, iaMestreTurnJobs, sessions } from "../db/schema.js";
import { adquirirOperacaoCampanha } from "../lib/io.js";
import { npcExpostoPublicamente } from "../lib/npc-visibility.js";
import { registrarChat, solicitarTesteMestreIA } from "../sockets/mesa.js";
import { montarContextoPublicoTurnoMestreIA, ErroContextoPublicoMestreIA } from "./contexto-publico.js";
import { gerarDecisaoTurnoMestreIA, saidaTurnoMestreIASchema } from "./runtime.js";
import { ErroProvedorIA, lerConfigProvedor } from "./provedor.js";
import {
  adiarTurnoMestreIA, cancelarTurnoMestreIA, concluirTurnoMestreIA,
  ErroTurnoMestreIAObsoleto,
  falharTurnoMestreIA, persistirSaidaTurnoMestreIA, resetarSaidaTurnoMestreIA, renovarLeaseTurnoMestreIA,
  reivindicarProximoTurnoMestreIA,
  type JobTurnoMestreIA, type ResultadoPersistidoTurnoMestreIA,
} from "./fila-turnos.js";

const db = getDb();
const INTERVALO_POLL_MS = 900;
const DURACAO_LEASE_MS = 90_000;
const INTERVALO_RENOVACAO_MS = 20_000;
const MAX_TENTATIVAS = 4;

function idDeterministicoMensagem(jobId: string, indice: number): string {
  const bytes = createHash("sha256").update("ia-mestre:" + jobId + ":" + indice).digest().subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" + hex.slice(12, 16) + "-" + hex.slice(16, 20) + "-" + hex.slice(20);
}

function atrasoRetry(tentativa: number): number {
  return Math.min(60_000, 2_000 * 2 ** Math.max(0, tentativa - 1));
}

function fingerprintContexto(contexto: {
  entrada: unknown;
  identificadores: unknown;
}): string {
  return createHash("sha256")
    .update(JSON.stringify({ entrada: contexto.entrada, identificadores: contexto.identificadores }))
    .digest("hex");
}

function limiteTurnosAutonomiaPorHora(env: NodeJS.ProcessEnv = process.env): number {
  return Math.min(120, Math.max(1, Math.trunc(Number(env.IA_MESTRA_AUTONOMIA_LIMITE_TURNOS_HORA) || 30)));
}

/**
 * Cota por campanha para chamadas externas novas. Jobs apenas retomados com
 * resultJson persistido não consomem uma segunda unidade de orçamento.
 */
function excedeuCotaDeTurnos(job: JobTurnoMestreIA, agora = new Date()): boolean {
  const limite = limiteTurnosAutonomiaPorHora();
  const inicio = new Date(agora.getTime() - 60 * 60 * 1000);
  const tentativas = db.select({ attemptCount: iaMestreTurnJobs.attemptCount })
    .from(iaMestreTurnJobs).where(and(
      eq(iaMestreTurnJobs.campaignId, job.campaignId),
      gte(iaMestreTurnJobs.updatedAt, inicio),
    )).all();
  const utilizados = tentativas.reduce((total, item) => total + item.attemptCount, 0);
  return utilizados > limite;
}

async function buscarConfiguracao(job: JobTurnoMestreIA) {
  const [config] = await db.select().from(iaMestreSessionConfigs).where(and(
    eq(iaMestreSessionConfigs.sessionId, job.sessionId),
    eq(iaMestreSessionConfigs.campaignId, job.campaignId),
  )).limit(1);
  return config ?? null;
}

function configDeContexto(config: NonNullable<Awaited<ReturnType<typeof buscarConfiguracao>>>) {
  return {
    universo: config.universe as "vampire_the_masquerade" | "werewolf_the_apocalypse" | "original",
    edicao: config.edition as "V3" | "Revised" | "V20" | "V5" | "W20" | "W5" | "original",
    incluirContextoReservado: config.reservedContextEnabled === true,
    usuarioConsentiuId: config.reservedContextConsentBy,
  };
}

async function lerResultado(job: JobTurnoMestreIA): Promise<ResultadoPersistidoTurnoMestreIA> {
  if (!job.resultJson || typeof job.resultJson !== "object") {
    throw new ErroProvedorIA("resposta_invalida", "O turno não contém resultado persistido.");
  }
  const stored = job.resultJson as ResultadoPersistidoTurnoMestreIA;
  const output = saidaTurnoMestreIASchema.parse(stored.output);
  if (!stored.identificadores?.npcIdPorAlias) {
    throw new ErroProvedorIA("resposta_invalida", "O turno não contém o mapa de NPCs validado.");
  }
  if (typeof stored.contextFingerprint !== "string" || !/^[a-f0-9]{64}$/.test(stored.contextFingerprint)) {
    throw new ErroProvedorIA("resposta_invalida", "O turno não contém a impressão digital do contexto.");
  }
  return { ...stored, output };
}

async function gerarResultado(job: JobTurnoMestreIA, workerId: string): Promise<ResultadoPersistidoTurnoMestreIA | null> {
  const config = await buscarConfiguracao(job);
  if (!config || config.status === "encerrada") {
    cancelarTurnoMestreIA({ jobId: job.id, workerId, codigo: "autonomia_encerrada" });
    return null;
  }
  if (config.status !== "ativa") {
    adiarTurnoMestreIA({ jobId: job.id, workerId, codigo: "autonomia_pausada", atrasoMs: 5_000 });
    return null;
  }

  // O contexto é o snapshot lógico do instante da mensagem de origem. A
  // chamada externa ocorre sem lease de campanha para não bloquear restore.
  const contexto = await montarContextoPublicoTurnoMestreIA(
    job.campaignId, job.sessionId, job.sourceMessageId, configDeContexto(config),
  );
  const contextFingerprint = fingerprintContexto(contexto);
  const gerado = await gerarDecisaoTurnoMestreIA(contexto.entrada);

  // Depois do provedor, uma lease curta protege a revalidação e a persistência.
  const liberar = adquirirOperacaoCampanha(job.campaignId);
  if (!liberar) {
    adiarTurnoMestreIA({ jobId: job.id, workerId, codigo: "campanha_em_restauracao", atrasoMs: 5_000 });
    return null;
  }
  try {
    const configAtual = await buscarConfiguracao(job);
    if (!configAtual || configAtual.status === "encerrada") {
      cancelarTurnoMestreIA({ jobId: job.id, workerId, codigo: "autonomia_encerrada" });
      return null;
    }
    if (configAtual.status !== "ativa") {
      adiarTurnoMestreIA({ jobId: job.id, workerId, codigo: "autonomia_pausada", atrasoMs: 5_000 });
      return null;
    }
    const contextoAtual = await montarContextoPublicoTurnoMestreIA(
      job.campaignId, job.sessionId, job.sourceMessageId, configDeContexto(configAtual),
    );
    if (fingerprintContexto(contextoAtual) !== contextFingerprint) {
      adiarTurnoMestreIA({ jobId: job.id, workerId, codigo: "contexto_alterado", atrasoMs: 1_000 });
      return null;
    }

    const resultado: ResultadoPersistidoTurnoMestreIA = {
      contextFingerprint,
      output: gerado.output,
      identificadores: contexto.identificadores,
      model: gerado.model,
      promptTokens: gerado.promptTokens,
      completionTokens: gerado.completionTokens,
    };
    return persistirSaidaTurnoMestreIA({ jobId: job.id, workerId, resultado }) ? resultado : null;
  } finally {
    liberar();
  }
}

async function publicarResultado(
  io: SocketIOServer,
  job: JobTurnoMestreIA,
  workerId: string,
  resultado: ResultadoPersistidoTurnoMestreIA,
  leaseValido: () => boolean,
): Promise<boolean> {
  const liberar = adquirirOperacaoCampanha(job.campaignId);
  if (!liberar) {
    adiarTurnoMestreIA({ jobId: job.id, workerId, codigo: "campanha_em_restauracao", atrasoMs: 5_000 });
    return false;
  }
  try {
    const config = await buscarConfiguracao(job);
    if (!config || config.status === "encerrada") {
      cancelarTurnoMestreIA({ jobId: job.id, workerId, codigo: "autonomia_encerrada" });
      return false;
    }
    if (config.status !== "ativa") {
      adiarTurnoMestreIA({ jobId: job.id, workerId, codigo: "autonomia_pausada", atrasoMs: 5_000 });
      return false;
    }
    const contextoAtual = await montarContextoPublicoTurnoMestreIA(
      job.campaignId, job.sessionId, job.sourceMessageId, configDeContexto(config),
    );
    if (fingerprintContexto(contextoAtual) !== resultado.contextFingerprint) {
      resetarSaidaTurnoMestreIA({
        jobId: job.id,
        workerId,
        codigo: "contexto_alterado_antes_da_publicacao",
        atrasoMs: 1_000,
      });
      return false;
    }
    const npcsPermitidos = new Set(Object.values(contextoAtual.identificadores.npcIdPorAlias));
    const mensagens = [...resultado.output.mensagensPublicas];
    if (resultado.output.perguntaAosJogadores) {
      mensagens.push({ tipo: "narracao", npcId: null, conteudo: resultado.output.perguntaAosJogadores });
    }
    for (let indice = 0; indice < mensagens.length; indice += 1) {
      if (!leaseValido()) return false;
      const mensagem = mensagens[indice]!;
      let speakerCharacterId: string | null = null;
      let speakerName = "Narrador";
      if (mensagem.tipo === "dialogo_npc") {
        const npcId = mensagem.npcId ? resultado.identificadores?.npcIdPorAlias?.[mensagem.npcId] : null;
        if (!npcId || !npcsPermitidos.has(npcId)) {
          throw new ErroProvedorIA("resposta_invalida", "A autorização pública deste NPC foi revogada.");
        }
        const [npc] = await db.select({
          id: characters.id, name: characters.name, data: characters.data,
          isNpc: characters.isNpc, status: characters.status,
        }).from(characters).where(and(
          eq(characters.id, npcId), eq(characters.campaignId, job.campaignId), eq(characters.isNpc, true),
        )).limit(1);
        if (!npc || !npcExpostoPublicamente(npc)) {
          throw new ErroProvedorIA("resposta_invalida", "A exposição pública do NPC foi revogada.");
        }
        speakerCharacterId = npc.id;
        speakerName = npc.name;
      }
      const posted = await registrarChat(io, {
        campaignId: job.campaignId, sessionId: job.sessionId, authorId: null,
        kind: "texto", content: mensagem.conteudo, visibility: "publica",
        clientId: idDeterministicoMensagem(job.id, indice), speakerCharacterId, speakerName,
        autonomiaTurno: { jobId: job.id, workerId },
      });
      if (!posted) {
        adiarTurnoMestreIA({ jobId: job.id, workerId, codigo: "publicacao_bloqueada", atrasoMs: 5_000 });
        return false;
      }
    }

    // A IA só pode solicitar capacidades presentes na allowlist da ficha.
    // O serviço da Mesa revalida ACL/estado e deriva o pool do valor atual;
    // o modelo nunca escolhe dados, dificuldade, bônus ou resultado.
    for (let indice = 0; indice < resultado.output.solicitacoesDeTeste.length; indice += 1) {
      if (!leaseValido()) return false;
      const solicitacao = resultado.output.solicitacoesDeTeste[indice]!;
      const characterId = resultado.identificadores?.personagemIdPorAlias?.[solicitacao.personagemId];
      const fieldId = resultado.identificadores?.campoIdPorAlias?.[solicitacao.personagemId]?.[solicitacao.campoId];
      if (!characterId || !fieldId) {
        throw new ErroProvedorIA("resposta_invalida", "A solicitação de teste não corresponde à allowlist persistida da ficha.");
      }
      await solicitarTesteMestreIA(io, {
        campaignId: job.campaignId,
        sessionId: job.sessionId,
        jobId: job.id,
        workerId,
        sourceMessageId: job.sourceMessageId,
        masterUserId: config.externalConsentBy,
        characterId,
        fieldId,
        acao: solicitacao.acao,
        motivo: solicitacao.motivo,
        visibilidade: solicitacao.visibilidade,
        indice,
      });
    }
    return true;
  } finally {
    liberar();
  }
}

async function processarJob(io: SocketIOServer, job: JobTurnoMestreIA, workerId: string): Promise<void> {
  let leasePerdido = false;
  const renovar = () => {
    const ok = renovarLeaseTurnoMestreIA({ jobId: job.id, workerId, leaseMs: DURACAO_LEASE_MS });
    if (!ok) leasePerdido = true;
    return ok && !leasePerdido;
  };
  const heartbeat = setInterval(renovar, INTERVALO_RENOVACAO_MS);
  heartbeat.unref();
  try {
    let resultado: ResultadoPersistidoTurnoMestreIA;
    if (job.resultJson) resultado = await lerResultado(job);
    else {
      if (excedeuCotaDeTurnos(job)) {
        falharTurnoMestreIA({ jobId: job.id, workerId, codigo: "limite_turnos_hora" });
        const config = await buscarConfiguracao(job);
        if (config?.externalConsentBy) {
          io.to("usuario:" + config.externalConsentBy).emit("ia-mestra:limite", {
            campaignId: job.campaignId,
            sessionId: job.sessionId,
            limiteTurnosHora: limiteTurnosAutonomiaPorHora(),
          });
        }
        return;
      }
      const gerado = await gerarResultado(job, workerId);
      if (!gerado) return;
      resultado = gerado;
    }
    if (leasePerdido || !renovar()) return;
    const atual = db.select().from(iaMestreTurnJobs).where(eq(iaMestreTurnJobs.id, job.id)).get();
    if (!atual || atual.status !== "processando" || atual.leaseOwner !== workerId) return;
    if (atual.resultJson) resultado = await lerResultado(atual);
    if (!await publicarResultado(io, atual, workerId, resultado, renovar)) return;
    concluirTurnoMestreIA({ jobId: job.id, workerId });
  } catch (error) {
    const atual = db.select().from(iaMestreTurnJobs).where(eq(iaMestreTurnJobs.id, job.id)).get();
    if (!atual || atual.status !== "processando" || atual.leaseOwner !== workerId) return;
    if (error instanceof ErroTurnoMestreIAObsoleto) {
      if (error.codigo === "lease_obsoleto") return;
      if (error.codigo === "autonomia_pausada" || error.codigo === "sessao_pausada") {
        adiarTurnoMestreIA({ jobId: job.id, workerId, codigo: error.codigo, atrasoMs: 5_000 });
      } else {
        cancelarTurnoMestreIA({ jobId: job.id, workerId, codigo: error.codigo });
      }
      return;
    }
    if (error instanceof ErroContextoPublicoMestreIA) {
      if (error.codigo === "sessao_inativa") {
        const sessao = db.select({ status: sessions.status }).from(sessions)
          .where(eq(sessions.id, job.sessionId)).get();
        if (sessao?.status === "pausada") {
          adiarTurnoMestreIA({ jobId: job.id, workerId, codigo: "sessao_pausada", atrasoMs: 5_000 });
        } else {
          cancelarTurnoMestreIA({ jobId: job.id, workerId, codigo: error.codigo });
        }
      } else {
        cancelarTurnoMestreIA({ jobId: job.id, workerId, codigo: error.codigo });
      }
      return;
    }
    const codigo = error instanceof ErroProvedorIA ? error.codigo : "falha_turno";
    if (atual.attemptCount >= MAX_TENTATIVAS || (error instanceof ErroProvedorIA && error.codigo === "resposta_invalida")) {
      falharTurnoMestreIA({ jobId: job.id, workerId, codigo });
    } else {
      adiarTurnoMestreIA({ jobId: job.id, workerId, codigo, atrasoMs: atrasoRetry(atual.attemptCount) });
    }
  } finally {
    clearInterval(heartbeat);
  }
}

export function iniciarConsumidorTurnosMestreIA(io: SocketIOServer, opcoes: { intervaloMs?: number } = {}): () => Promise<void> {
  const workerId = "ia-mestra-" + process.pid + "-" + randomUUID();
  const intervaloMs = Math.min(10_000, Math.max(250, opcoes.intervaloMs ?? INTERVALO_POLL_MS));
  let encerrando = false;
  let timer: NodeJS.Timeout | null = null;
  let emExecucao: Promise<void> | null = null;
  const agendar = (delay: number) => {
    if (encerrando) return;
    timer = setTimeout(() => {
      emExecucao = (async () => {
        if (!lerConfigProvedor()) return;
        const job = reivindicarProximoTurnoMestreIA({ workerId, leaseMs: DURACAO_LEASE_MS });
        if (job) await processarJob(io, job, workerId);
      })().catch((error) => {
        console.error("[ia-mestra] consumidor de turnos falhou:", error instanceof Error ? error.message : "erro desconhecido");
      }).finally(() => {
        emExecucao = null;
        agendar(intervaloMs);
      });
    }, delay);
    timer.unref();
  };
  agendar(0);
  return async () => {
    encerrando = true;
    if (timer) clearTimeout(timer);
    if (emExecucao) await emExecucao;
  };
}
