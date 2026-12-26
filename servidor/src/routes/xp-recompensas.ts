import { Router, type Response } from "express";
import { and, asc, desc, eq, inArray, lt, or, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { z } from "zod";
import { getDb } from "../db/index.js";
import { accountIdentityLinks, auditLogs, campaigns, characters, combatEncounters, combatEncounterResolutions, combatEncounterActions, memberships, users, xpLotes } from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";
import { pontosSelados } from "../lib/pontos.js";
import { aplicarXp } from "../lib/progressao.js";
import { emitirCampanha } from "../lib/io.js";
import { morteVigente } from "../lib/morte.js";
import { lerEstadoVampiro } from "../lib/vampiros.js";
import { resumirContribuicaoCombate } from "../lib/xp-contribuicao-combate.js";
import {
  capturarSnapshotsEfeitosXp,
  eventoEfeitoXpSchema,
  hashEventoEfeitoXp,
  resumirContribuicaoEfeitosXp,
} from "../lib/xp-efeitos.js";
import { resolverGruposIdentidadeContas } from "../lib/identidade-contas.js";
import { evidenciaXpImportadaNaoVerificada } from "../lib/xp-recompensas-evidencia.js";
import {
  calcularFatoresAutomaticosXpRodada,
  VERSAO_FORMULA_FATORES_XP,
  combinarAcoesXpNormalizadas,
  validarSnapshotAvaliacaoXpRodada,
  type SnapshotAvaliacaoXpRodada,
} from "../lib/xp-avaliacao-rodada.js";
import {
  CALIBRACAO_INICIAL_XP_RECOMPENSA,
  FATORES_RODADA_XP_PERMITIDOS,
  calcularIndicadoresAutomaticosXp,
  calcularRecompensaXp,
  configuracaoXpRecompensaSchema,
  type IndicadoresAutomaticosXp,
  type ContribuicaoXpPersonagem,
  type FatorRodadaXp,
  type ResultadoCalculoXpRecompensa,
} from "../lib/xp-recompensas.js";

const db = getDb();
export const xpRecompensasRouter = Router();
xpRecompensasRouter.use(requireAuth);

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

function payloadResolucaoConsistente(linha: {
  requestId: string | null;
  payloadHash: string | null;
  payload: unknown;
}): unknown {
  const payload = objeto(linha.payload);
  if (!payload
    || typeof linha.requestId !== "string" || !linha.requestId
    || typeof linha.payloadHash !== "string" || !linha.payloadHash
    || payload.requestId !== linha.requestId
    || payload.hash !== linha.payloadHash) {
    // A posição é mantida como null: o sumarizador conta a entrada inválida
    // e bloqueia XP em vez de descartar silenciosamente evidência inconsistente.
    return null;
  }
  return linha.payload;
}

function combinarResolucoesEncontro(dataValue: unknown, linhas: Array<{ payload: unknown }>): unknown {
  const data = objeto(dataValue) ?? {};
  const legado = data.resolucoes;
  if (legado !== undefined && legado !== null && !Array.isArray(legado)) return legado;
  return [...(Array.isArray(legado) ? legado : []), ...linhas.map((linha) => linha.payload)];
}

function acoesEncontroNoDb(encontro: typeof combatEncounters.$inferSelect) {
  const linhas = db.select({
    sequence: combatEncounterActions.sequence,
    requestId: combatEncounterActions.requestId,
    payloadHash: combatEncounterActions.payloadHash,
    payload: combatEncounterActions.payload,
    createdAt: combatEncounterActions.createdAt,
  }).from(combatEncounterActions)
    .where(eq(combatEncounterActions.encounterId, encontro.id))
    .orderBy(combatEncounterActions.sequence)
    .all();
  const dados = objeto(encontro.data);
  const combinadas = combinarAcoesXpNormalizadas(
    dados?.acoes,
    linhas.map((linha) => ({
      requestId: linha.requestId,
      payloadHash: linha.payloadHash,
      payload: linha.payload,
    })),
  );
  return { combinadas: combinadas.acoes, normalizadas: linhas };
}

function acoesEncontroNaTx(tx: Tx, encontro: typeof combatEncounters.$inferSelect) {
  const linhas = tx.select({
    sequence: combatEncounterActions.sequence,
    requestId: combatEncounterActions.requestId,
    payloadHash: combatEncounterActions.payloadHash,
    payload: combatEncounterActions.payload,
    createdAt: combatEncounterActions.createdAt,
  }).from(combatEncounterActions)
    .where(eq(combatEncounterActions.encounterId, encontro.id))
    .orderBy(combatEncounterActions.sequence)
    .all();
  const dados = objeto(encontro.data);
  const combinadas = combinarAcoesXpNormalizadas(
    dados?.acoes,
    linhas.map((linha) => ({
      requestId: linha.requestId,
      payloadHash: linha.payloadHash,
      payload: linha.payload,
    })),
  );
  return { combinadas: combinadas.acoes, normalizadas: linhas };
}

function resolucoesEncontroNoDb(encontro: typeof combatEncounters.$inferSelect): unknown {
  const linhas = db.select({
    requestId: combatEncounterResolutions.requestId,
    payloadHash: combatEncounterResolutions.payloadHash,
    payload: combatEncounterResolutions.payload,
  }).from(combatEncounterResolutions)
    .where(eq(combatEncounterResolutions.encounterId, encontro.id))
    .orderBy(combatEncounterResolutions.sequence)
    .all()
    .map((linha) => ({ payload: payloadResolucaoConsistente(linha) }));
  return combinarResolucoesEncontro(encontro.data, linhas);
}

/** Lê o histórico dos encontros da página em lotes, evitando uma consulta por
 * NPC/desafio e respeitando o limite de parâmetros do SQLite. */
function resolucoesDosEncontrosNoDb(
  encontros: readonly (typeof combatEncounters.$inferSelect)[],
): Map<string, unknown> {
  const ids = encontros.map((encontro) => encontro.id);
  const linhasPorEncontro = new Map<string, Array<{ payload: unknown }>>();
  for (let inicio = 0; inicio < ids.length; inicio += 900) {
    const lote = ids.slice(inicio, inicio + 900);
    const linhas = db.select({
      encounterId: combatEncounterResolutions.encounterId,
      sequence: combatEncounterResolutions.sequence,
      requestId: combatEncounterResolutions.requestId,
      payloadHash: combatEncounterResolutions.payloadHash,
      payload: combatEncounterResolutions.payload,
    }).from(combatEncounterResolutions)
      .where(inArray(combatEncounterResolutions.encounterId, lote))
      .orderBy(asc(combatEncounterResolutions.encounterId), asc(combatEncounterResolutions.sequence))
      .all();
    for (const linha of linhas) {
      const existentes = linhasPorEncontro.get(linha.encounterId) ?? [];
      existentes.push({ payload: payloadResolucaoConsistente(linha) });
      linhasPorEncontro.set(linha.encounterId, existentes);
    }
  }
  return new Map(encontros.map((encontro) => [
    encontro.id,
    combinarResolucoesEncontro(encontro.data, linhasPorEncontro.get(encontro.id) ?? []),
  ]));
}

function resolucoesEncontroNaTx(tx: Tx, encontro: typeof combatEncounters.$inferSelect): unknown {
  const linhas = tx.select({
    requestId: combatEncounterResolutions.requestId,
    payloadHash: combatEncounterResolutions.payloadHash,
    payload: combatEncounterResolutions.payload,
  }).from(combatEncounterResolutions)
    .where(eq(combatEncounterResolutions.encounterId, encontro.id))
    .orderBy(combatEncounterResolutions.sequence)
    .all()
    .map((linha) => ({ payload: payloadResolucaoConsistente(linha) }));
  return combinarResolucoesEncontro(encontro.data, linhas);
}

type TierXp = "boss" | "mvp" | "deus";
type StatusPropostaXp = "pendente" | "rejeitada" | "aprovada";

interface PropostaXpPersistida {
  id: string;
  requestId: string;
  payloadHash: string;
  status: StatusPropostaXp;
  criadaEm: string;
  criadaPor: string;
  configuracaoRevisao: number;
  desafio: { characterId: string; nome: string; tier: TierXp };
  avaliacao: {
    origem: "complemento_mestre" | "automatica_parcial";
    versaoFormulaRodada?: number;
    fatoresRodada: FatorRodadaXp[];
    justificativas: Record<string, string>;
    indicadoresAutomaticos?: Record<string, IndicadoresAutomaticosXp>;
    acoesObjetivoComSucesso?: Record<string, number>;
    snapshotsRodada: Array<{ rodada: number; hash: string }>;
    janelaEvidencia: { inicio: string; fim: string; rodadas: number };
    hashEvidenciaCombate: string;
    identidadesAntiFarmPorFicha?: Record<string, string>;
    hashIdentidadesAntiFarm?: string;
    titularesMembershipPorFicha?: Record<string, string>;
    hashTitularesMembership?: string;
  };
  calculo: ResultadoCalculoXpRecompensa;
  parcelasAjustadas?: Array<{ membershipId: string; characterId: string; quantidade: number }>;
  ajuste?: { requestId: string; payloadHash: string; motivo: string; autorId: string; em: string };
  ajustes?: Array<{ requestId: string; payloadHash: string; motivo: string; autorId: string; em: string }>;
  rejeicao?: { requestId: string; payloadHash: string; motivo: string; autorId: string; em: string };
  aprovacao?: { requestId: string; loteRequestId: string; em: string; totalXp: number };
}

const objeto = (valor: unknown): Record<string, unknown> | null =>
  valor !== null && typeof valor === "object" && !Array.isArray(valor)
    ? valor as Record<string, unknown> : null;

const numeroPositivo = z.number().finite().gt(0).max(1000);
// Nenhum critério numérico é recebido do navegador: todos os sete valores
// são derivados no servidor a partir dos snapshots e eventos verificáveis.
const fatorRodadaLegadoSchema = z.object({
  rodada: z.number().int().min(1).max(1000),
  dificuldade: numeroPositivo,
  risco: numeroPositivo,
}).strict();

const proporSchema = z.object({
  requestId: z.string().trim().min(8).max(100),
  encontroId: z.string().trim().min(1).max(100),
  desafioCharacterId: z.string().trim().min(1).max(100),
  // Campo legado aceito para compatibilidade, mas nunca usado no cálculo.
  fatoresRodada: z.array(fatorRodadaLegadoSchema).max(1000).optional(),
  contribuicoes: z.array(z.object({
    characterId: z.string().trim().min(1).max(100),
    justificativa: z.string().trim().min(1).max(1000),
  }).strict()).min(1).max(100),
}).strict();

const ajustarSchema = z.object({
  requestId: z.string().trim().min(8).max(100),
  motivo: z.string().trim().min(1).max(500),
  parcelas: z.array(z.object({
    characterId: z.string().trim().min(1).max(100),
    quantidade: z.number().int().min(1).max(1_000_000),
  }).strict()).min(1).max(100),
}).strict();

const decidirSchema = z.object({
  requestId: z.string().trim().min(8).max(100),
  motivo: z.string().trim().min(1).max(500).optional(),
}).strict();

function hashPayload(valor: unknown): string {
  return createHash("sha256").update(JSON.stringify(valor)).digest("hex");
}

/** Canonicaliza arrays que podem refletir a ordem de entrada do cliente/SQLite. */
function hashResultadoCalculoXp(valor: unknown): string | null {
  const calculo = objeto(valor);
  if (!calculo || !Array.isArray(calculo.parcelas)
    || !Array.isArray(calculo.personagensDescartadosPorMembership)) return null;
  const parcelas = calculo.parcelas.map(objeto);
  const descartados = calculo.personagensDescartadosPorMembership.map(objeto);
  if (parcelas.some((item) => !item || typeof item.characterId !== "string")
    || descartados.some((item) => !item
      || typeof item.membershipId !== "string"
      || typeof item.characterId !== "string"
      || typeof item.selecionadoCharacterId !== "string")) return null;
  parcelas.sort((a, b) => (a!.characterId as string).localeCompare(b!.characterId as string));
  descartados.sort((a, b) =>
    (a!.membershipId as string).localeCompare(b!.membershipId as string)
    || (a!.characterId as string).localeCompare(b!.characterId as string)
    || (a!.selecionadoCharacterId as string).localeCompare(b!.selecionadoCharacterId as string),
  );
  return hashPayload({
    ...calculo,
    parcelas,
    personagensDescartadosPorMembership: descartados,
  });
}

const cursorXpSchema = z.object({
  campo: z.enum(["createdAt", "updatedAt"]),
  timestamp: z.number().int().nonnegative().safe(),
  id: z.string().trim().min(1).max(100),
}).strict();

type CampoCursorXp = "createdAt" | "updatedAt";

function decodificarCursorXp(valor: string, campoEsperado: CampoCursorXp) {
  if (!/^[A-Za-z0-9_-]+$/.test(valor) || valor.length > 512) return null;
  try {
    const json = Buffer.from(valor, "base64url").toString("utf8");
    if (Buffer.from(json, "utf8").toString("base64url") !== valor) return null;
    const parsed = cursorXpSchema.safeParse(JSON.parse(json));
    return parsed.success && parsed.data.campo === campoEsperado ? parsed.data : null;
  } catch {
    return null;
  }
}

function codificarCursorXp(
  encontro: typeof combatEncounters.$inferSelect,
  campo: CampoCursorXp,
): string {
  return Buffer.from(JSON.stringify({
    campo,
    timestamp: encontro[campo].getTime(),
    id: encontro.id,
  }), "utf8").toString("base64url");
}

function erro(res: Response, status: number, mensagem: string, codigo?: string) {
  return res.status(status).json({ erro: mensagem, ...(codigo ? { codigo } : {}) });
}

function settingsObjeto(settings: unknown): Record<string, unknown> {
  return objeto(settings) ?? {};
}

function lerConfiguracao(settings: unknown): { revisao: number; configuracao: unknown } {
  const xp = objeto(settingsObjeto(settings).xpRecompensas);
  const revisao = xp && Number.isSafeInteger(xp.revisao) && Number(xp.revisao) >= 1
    ? Number(xp.revisao) : 0;
  return { revisao, configuracao: xp?.configuracao ?? null };
}

function propostaDoEncontro(data: unknown): PropostaXpPersistida | null {
  const proposta = objeto(objeto(data)?.xpRecompensa);
  if (!proposta || typeof proposta.id !== "string" || typeof proposta.status !== "string") return null;
  return proposta as unknown as PropostaXpPersistida;
}

function participantesDoSnapshot(value: unknown): Array<{
  atorId: string; nome: string; tipo: "jogador" | "npc"; refId: string; characterId?: string;
}> {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const p = objeto(item);
    if (!p || typeof p.atorId !== "string" || typeof p.refId !== "string"
      || (p.tipo !== "jogador" && p.tipo !== "npc")) return [];
    return [{
      atorId: p.atorId,
      nome: typeof p.nome === "string" ? p.nome : p.atorId,
      tipo: p.tipo,
      refId: p.refId,
      ...(typeof p.characterId === "string" ? { characterId: p.characterId } : {}),
    }];
  });
}

function validarSnapshotsEfeitosEncontro(
  leitor: Pick<ReturnType<typeof getDb>, "select">,
  encounterId: string,
  dataValue: unknown,
  rodadas: number,
): { ok: boolean; motivo: string | null; encontrados: number } {
  const data = objeto(dataValue) ?? {};
  const possuiSnapshots = Object.prototype.hasOwnProperty.call(data, "__xpEfeitosRodadas");
  const snapshots = Array.isArray(data.__xpEfeitosRodadas) ? data.__xpEfeitosRodadas : [];
  const linhas = leitor.select({
    sequence: combatEncounterActions.sequence,
    requestId: combatEncounterActions.requestId,
    payloadHash: combatEncounterActions.payloadHash,
    payload: combatEncounterActions.payload,
  }).from(combatEncounterActions)
    .where(eq(combatEncounterActions.encounterId, encounterId))
    .orderBy(asc(combatEncounterActions.sequence))
    .all();
  const eventos: { sequence: number; payload: unknown }[] = [];
  for (const linha of linhas) {
    const payload = objeto(linha.payload);
    if (payload?.tipo !== "efeito_evento") continue;
    const parsed = eventoEfeitoXpSchema.safeParse(payload);
    if (!parsed.success || linha.requestId !== parsed.data.requestId
      || linha.payloadHash !== hashEventoEfeitoXp(payload)) {
      return { ok: false, motivo: "historico_efeitos_invalido", encontrados: snapshots.length };
    }
    eventos.push({ sequence: linha.sequence, payload });
  }

  // Encontros legados sem eventos de efeito e sem snapshot próprio continuam
  // válidos; ao gravar o primeiro efeito, a rota gera toda a sequência.
  if (!possuiSnapshots && eventos.length === 0) {
    return { ok: true, motivo: null, encontrados: 0 };
  }
  if (!Array.isArray(data.__xpEfeitosRodadas) || snapshots.length !== rodadas) {
    return { ok: false, motivo: "snapshots_efeitos_ausentes_ou_incompletos", encontrados: snapshots.length };
  }
  try {
    capturarSnapshotsEfeitosXp(eventos, rodadas, snapshots, new Date().toISOString(), false);
    return { ok: true, motivo: null, encontrados: snapshots.length };
  } catch (erro) {
    return {
      ok: false,
      motivo: erro instanceof Error ? erro.message : "snapshots_efeitos_invalidos",
      encontrados: snapshots.length,
    };
  }
}

function avaliarSnapshotsXpEncontro(
  dataValue: unknown,
  participantes: ReturnType<typeof participantesDoSnapshot>,
  rodadas: number,
): {
  ok: boolean;
  motivo: string | null;
  snapshots: SnapshotAvaliacaoXpRodada[];
  encontrados: number;
  invalidos: number;
} {
  const data = objeto(dataValue) ?? {};
  const brutos = Array.isArray(data.__xpRodadas) ? data.__xpRodadas : [];
  const snapshots = brutos.filter(validarSnapshotAvaliacaoXpRodada)
    .sort((a, b) => a.rodada - b.rodada);
  const invalidos = brutos.length - snapshots.length;
  if (!Number.isSafeInteger(rodadas) || rodadas < 1 || brutos.length !== rodadas
    || invalidos > 0 || snapshots.length !== rodadas
    || snapshots.some((snapshot, index) => snapshot.rodada !== index + 1)) {
    return { ok: false, motivo: "snapshots_xp_ausentes_ou_invalidos", snapshots, encontrados: brutos.length, invalidos };
  }
  const identidades = objeto(data.__xpPersonagens) ?? {};
  const atoresEsperados = new Map(participantes.map((p) => [p.atorId, p]));
  for (const snapshot of snapshots) {
    if (!snapshot.completa || snapshot.participantes.length !== participantes.length) {
      return { ok: false, motivo: "snapshot_xp_incompleto", snapshots, encontrados: brutos.length, invalidos };
    }
    const encontrados = new Map(snapshot.participantes.map((p) => [p.atorId, p]));
    if (encontrados.size !== atoresEsperados.size) {
      return { ok: false, motivo: "snapshot_xp_participantes_divergentes", snapshots, encontrados: brutos.length, invalidos };
    }
    for (const [atorId, participante] of atoresEsperados) {
      const perfil = encontrados.get(atorId);
      const characterIdEsperado = participante.tipo === "jogador"
        ? identidades[atorId]
        : participante.refId;
      if (!perfil || perfil.tipo !== participante.tipo
        || typeof characterIdEsperado !== "string"
        || perfil.characterId !== characterIdEsperado
        || (participante.characterId !== undefined && participante.characterId !== characterIdEsperado)) {
        return { ok: false, motivo: "snapshot_xp_identidade_divergente", snapshots, encontrados: brutos.length, invalidos };
      }
    }
  }
  return { ok: true, motivo: null, snapshots, encontrados: brutos.length, invalidos };
}

function hashEvidenciaCombateEncontro(
  encontro: typeof combatEncounters.$inferSelect,
  data: Record<string, unknown>,
  janela: { inicio: string; fim: string; rodadas: number },
  acoesNormalizadas: unknown[] = [],
): string {
  // A proposta depende exatamente destas entradas: janela original,
  // roster/identidade congelada, resoluções e ações vinculadas ao combate.
  // O fim vem da janela persistida, pois salvar a proposta altera updatedAt.
  return hashPayload({
    versao: 1,
    inicio: janela.inicio,
    fim: janela.fim,
    rodadaFinal: janela.rodadas,
    inicioAtual: encontro.createdAt.toISOString(),
    rodadaAtual: encontro.rodada,
    participantes: encontro.participantes ?? null,
    identidades: data.__xpPersonagens ?? null,
    resolucoes: data.resolucoes ?? null,
    acoes: data.acoes ?? null,
    acoesNormalizadas,
    // O estado ativo por rodada é um retrato da mesma trilha de eventos;
    // protegê-lo no hash impede aprovação após adulteração dos snapshots.
    efeitosPorRodada: data.__xpEfeitosRodadas ?? null,
  });
}

function tierNpc(data: unknown): TierXp | null {
  const reservado = objeto(data);
  const metadata = objeto(reservado?.__npcTier);
  const tier = metadata?.tier ?? reservado?.__npcTier;
  return tier === "boss" || tier === "mvp" || tier === "deus" ? tier : null;
}

function instanteDentroDoEncontro(
  instanteValue: unknown,
  encontro: typeof combatEncounters.$inferSelect,
): boolean {
  if (typeof instanteValue !== "string") return false;
  const instante = new Date(instanteValue);
  const inicio = encontro.createdAt.getTime();
  const fim = encontro.updatedAt.getTime();
  return Number.isFinite(instante.getTime())
    && instante.toISOString() === instanteValue
    && Number.isFinite(inicio)
    && Number.isFinite(fim)
    && fim >= inicio
    && instante.getTime() >= inicio
    && instante.getTime() <= fim;
}

/**
 * Morte anterior ao encontro não prova derrota do desafio naquele combate.
 * Para NPC comum, exige a resolução letal do próprio encontro (alvo +
 * danoHp.morte). Para Vampiro, exige que a destruição do caixão e a epoch
 * canônica de morte ocorram dentro da janela do encontro e no mesmo instante.
 */
function desafioDefinitivamenteDerrotado(
  dataValue: unknown,
  characterId: string,
  encontro: typeof combatEncounters.$inferSelect,
  resolucoesOverride?: unknown,
): boolean {
  const data = objeto(dataValue);
  if (!data) return false;
  const morte = morteVigente(data);
  if (!morte || !instanteDentroDoEncontro(morte.em, encontro)) return false;

  if (Object.prototype.hasOwnProperty.call(data, "__vampiro")) {
    const estado = lerEstadoVampiro(data);
    return !!estado
      && !!estado.caixaoDestruidoEm
      && estado.caixaoDestruidoEm === morte.em
      && instanteDentroDoEncontro(estado.caixaoDestruidoEm, encontro);
  }

  const resolucoes = resolucoesOverride === undefined
    ? resolucoesEncontroNoDb(encontro)
    : resolucoesOverride;
  if (!Array.isArray(resolucoes)) return false;
  return resolucoes.some((valor) => {
    const resolucao = objeto(valor);
    const alvo = objeto(resolucao?.alvo);
    const danoHp = objeto(resolucao?.danoHp);
    return alvo?.characterId === characterId
      && danoHp?.morte === true
      && danoHp?.morteEm === morte.em
      && instanteDentroDoEncontro(danoHp?.morteEm, encontro)
      && instanteDentroDoEncontro(resolucao?.em, encontro);
  });
}

function buscarDesafioNaTx(
  tx: Tx,
  campaignId: string,
  encontro: typeof combatEncounters.$inferSelect,
  characterId: string,
  resolucoesOverride?: unknown,
) {
  const participante = participantesDoSnapshot(encontro.participantes)
    .find((p) => p.tipo === "npc" && p.refId === characterId && p.atorId === "npc:" + characterId);
  if (!participante) return { erro: "O desafio selecionado não pertence ao snapshot NPC deste encontro" } as const;
  const personagem = tx.select().from(characters).where(and(
    eq(characters.id, characterId),
    eq(characters.campaignId, campaignId),
    eq(characters.isNpc, true),
  )).limit(1).get();
  if (!personagem) return { erro: "NPC do desafio não encontrado nesta campanha" } as const;
  const tier = tierNpc(personagem.data);
  if (!tier) return { erro: "O NPC precisa estar classificado como Boss, MVP ou DEUS" } as const;
  // O marcador de recompensa é verificado antes da janela de derrota:
  // um replay de outro encontro contra o mesmo indivíduo continua sendo
  // identificado como farm, mesmo que a nova tentativa não tenha novo kill.
  const dadosPersonagem = objeto(personagem.data) ?? {};
  const recompensaAnterior = objeto(dadosPersonagem.__xpRecompensaDefinitiva);
  if (recompensaAnterior) {
    return {
      erro: "Este Boss/MVP/DEUS já teve recompensa aprovada nesta campanha; a derrota é definitiva e não pode ser explorada novamente",
      codigo: "desafio_ja_recompensado",
    } as const;
  }

  const resolucoes = resolucoesOverride === undefined
    ? resolucoesEncontroNaTx(tx, encontro)
    : resolucoesOverride;
  if (!desafioDefinitivamenteDerrotado(personagem.data, characterId, encontro, resolucoes)) {
    return {
      erro: "A derrota definitiva precisa estar registrada dentro deste encontro; morte anterior, HP zero ou torpor de vampiro não bastam",
      codigo: "desafio_nao_derrotado",
    } as const;
  }
  return { personagem, tier } as const;
}

function aplicarEfeitosNaContribuicaoXp(
  resumo: ReturnType<typeof resumirContribuicaoCombate>,
  acoesValue: unknown,
  rodadaFinal: number,
): ReturnType<typeof resumirContribuicaoCombate> {
  const eventos = Array.isArray(acoesValue)
    ? acoesValue.filter((item) => objeto(item)?.tipo === "efeito_evento")
    : [];
  if (!eventos.length) return resumo;
  try {
    const porPersonagem = resumirContribuicaoEfeitosXp(eventos, rodadaFinal);
    return {
      ...resumo,
      participantes: resumo.participantes.map((metrica) => {
        const adicional = porPersonagem.get(metrica.characterId);
        if (!adicional) return metrica;
        return {
          ...metrica,
          alvosControleConfirmados: metrica.alvosControleConfirmados + adicional.controle,
          alvosSuporteConfirmados: metrica.alvosSuporteConfirmados + adicional.suporte,
        };
      }),
    };
  } catch {
    return {
      ...resumo,
      completa: false,
      motivoIncompleto: "acoes_invalidas",
      acoesInvalidas: resumo.acoesInvalidas + 1,
    };
  }
}

function participantesComEvidencia(
  snapshot: ReturnType<typeof participantesDoSnapshot>,
  metricas: ReturnType<typeof resumirContribuicaoCombate>["participantes"],
) {
  return metricas.flatMap((metrica) => {
    const realizouAcao = metrica.ataquesRegistrados > 0
      || metrica.defesasTentadas > 0
      || metrica.esquivasBemSucedidas > 0
      || metrica.danoAbsorvido > 0
      || metrica.movimentos > 0
      || metrica.testesAcao > 0
      || metrica.acoesLivres > 0;
    if (!realizouAcao) return [];
    const vinculo = snapshot.find((p) =>
      p.tipo === "jogador" && metrica.atorIds.includes(p.atorId)
        && (p.characterId === metrica.characterId || (!p.characterId && p.refId === p.atorId)),
    );
    return vinculo ? [{ metrica, membershipId: vinculo.refId }] : [];
  });
}

interface SnapshotIdentidadeAntiFarm {
  gruposPorFicha: Record<string, string>;
  titularesPorFicha: Record<string, string>;
}

function mapearIdentidadesAntiFarm(
  tx: Tx,
  campaignId: string,
  candidatos: Array<{ membershipId: string; metrica: { characterId: string } }>,
): SnapshotIdentidadeAntiFarm | null {
  const membershipIds = [...new Set(candidatos.map((candidato) => candidato.membershipId))];
  if (membershipIds.length === 0) return { gruposPorFicha: {}, titularesPorFicha: {} };
  const linhasMembership = tx.select({
    id: memberships.id,
    userId: memberships.userId,
  }).from(memberships).where(and(
    inArray(memberships.id, membershipIds),
    eq(memberships.campaignId, campaignId),
  )).all();
  if (linhasMembership.length !== membershipIds.length) return null;

  const vinculosAtivos = tx.select({
    userAId: accountIdentityLinks.userAId,
    userBId: accountIdentityLinks.userBId,
    status: accountIdentityLinks.status,
  }).from(accountIdentityLinks).where(eq(accountIdentityLinks.status, "ativo")).all();

  const gruposPorUsuario = resolverGruposIdentidadeContas(
    linhasMembership.map((linha) => linha.userId),
    vinculosAtivos,
  );
  const porMembership = new Map(linhasMembership.map((linha) => [linha.id, linha]));
  const grupos: Record<string, string> = {};
  const titulares: Record<string, string> = {};
  for (const candidato of candidatos) {
    const membership = porMembership.get(candidato.membershipId);
    const grupo = membership ? gruposPorUsuario.get(membership.userId) : undefined;
    if (!membership || !grupo) return null;
    grupos[candidato.metrica.characterId] = hashPayload({ identidadeConta: grupo });
    titulares[candidato.metrica.characterId] = hashPayload({ titularMembership: membership.userId });
  }
  return {
    gruposPorFicha: Object.fromEntries(Object.entries(grupos).sort(([a], [b]) => a.localeCompare(b))),
    titularesPorFicha: Object.fromEntries(Object.entries(titulares).sort(([a], [b]) => a.localeCompare(b))),
  };
}

function sucessosPorCategoriaXp(
  acoesValue: unknown,
  filtro: { characterId: string; atorIds: string[]; rodada?: number },
): Record<string, number> {
  const acoes = Array.isArray(acoesValue) ? acoesValue : [];
  const contagens: Record<string, number> = {};
  const ids = new Set<string>();
  for (const raw of acoes) {
    const acao = objeto(raw);
    if (!acao || acao.tipo !== "teste" || acao.estado !== "decidida"
      || acao.characterId !== filtro.characterId
      || typeof acao.atorId !== "string" || !filtro.atorIds.includes(acao.atorId)
      || (filtro.rodada !== undefined && acao.rodada !== filtro.rodada)
      || typeof acao.requestId !== "string" || typeof acao.hash !== "string"
      || typeof acao.categoria !== "string" || acao.categoria.length === 0
      || !["acerto", "acerto_critico"].includes(String(acao.outcomeMestre))
      || ids.has(acao.requestId)) continue;
    ids.add(acao.requestId);
    contagens[acao.categoria] = (contagens[acao.categoria] ?? 0) + 1;
  }
  return contagens;
}

function somarSucessosPorCategoriaXp(
  acoes: unknown,
  metricas: Array<{ characterId: string; atorIds: string[] }>,
  rodada?: number,
): Record<string, number> {
  const total: Record<string, number> = {};
  for (const metrica of metricas) {
    const parciais = sucessosPorCategoriaXp(acoes, {
      characterId: metrica.characterId,
      atorIds: metrica.atorIds,
      ...(rodada === undefined ? {} : { rodada }),
    });
    for (const [categoria, quantidade] of Object.entries(parciais)) {
      total[categoria] = (total[categoria] ?? 0) + quantidade;
    }
  }
  return total;
}

function gravarAuditoriaNaTx(
  tx: Tx,
  actorId: string,
  campaignId: string,
  action: string,
  detail: unknown,
  agora: Date,
) {
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(),
    actorId,
    campaignId,
    guildId: null,
    action,
    detail,
    createdAt: agora,
  }).run();
}

xpRecompensasRouter.get("/:campaignId/xp-recompensas/config", requirePapel("mestre"), (req, res) => {
  const campanha = db.select().from(campaigns)
    .where(eq(campaigns.id, req.params.campaignId)).limit(1).get();
  if (!campanha) return erro(res, 404, "Campanha não encontrada");
  const estado = lerConfiguracao(campanha.settings);
  return res.json({
    revisao: estado.revisao,
    configuracao: estado.configuracao,
    criterios: ["quantidade", "impactoTatico", "objetivos", "momentoCritico", "controle", "suporte", "resultadoColetivo"],
    calibracaoInicial: CALIBRACAO_INICIAL_XP_RECOMPENSA,
    fatoresRodadaPermitidos: FATORES_RODADA_XP_PERMITIDOS,
    exigeConfiguracaoExplicita: true,
  });
});

xpRecompensasRouter.put("/:campaignId/xp-recompensas/config", requirePapel("mestre"), (req, res) => {
  const parsed = configuracaoXpRecompensaSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ erro: "Configuração de XP inválida", detalhes: parsed.error.issues });
  const campaignId = req.params.campaignId;
  const agora = new Date();
  const atualizada = db.transaction((tx) => {
    const campanha = tx.select().from(campaigns).where(eq(campaigns.id, campaignId)).limit(1).get();
    if (!campanha) return null;
    const settings = settingsObjeto(campanha.settings);
    const anterior = lerConfiguracao(settings);
    const novoEstado = { revisao: anterior.revisao + 1, configuracao: parsed.data };
    tx.update(campaigns).set({
      settings: { ...settings, xpRecompensas: novoEstado },
      updatedAt: agora,
    }).where(eq(campaigns.id, campaignId)).run();
    gravarAuditoriaNaTx(tx, req.usuario!.id, campaignId, "campanha.xp_recompensas.configurada", {
      revisaoAnterior: anterior.revisao,
      revisaoNova: novoEstado.revisao,
      configuracao: parsed.data,
    }, agora);
    return novoEstado;
  });
  if (!atualizada) return erro(res, 404, "Campanha não encontrada");
  emitirCampanha(campaignId, "xp-recompensa:configurada", { revisao: atualizada.revisao });
  return res.json({ ok: true, ...atualizada });
});


xpRecompensasRouter.get("/:campaignId/xp-recompensas/encontros", requirePapel("mestre"), (req, res) => {
  const campaignId = req.params.campaignId;
  const limiteRaw = req.query.limite;
  const cursorRaw = req.query.cursor;
  const limite = limiteRaw === undefined ? 50 : Number(limiteRaw);
  if ((limiteRaw !== undefined && (typeof limiteRaw !== "string" || !/^\d+$/.test(limiteRaw)))
    || !Number.isSafeInteger(limite) || limite < 1 || limite > 100
    || (cursorRaw !== undefined && typeof cursorRaw !== "string")) {
    return erro(res, 400, "Paginação de encontros inválida", "paginacao_invalida");
  }
  const cursor = typeof cursorRaw === "string" ? decodificarCursorXp(cursorRaw, "createdAt") : null;
  if (cursorRaw !== undefined && !cursor) {
    return erro(res, 400, "Cursor de encontros inválido", "cursor_invalido");
  }
  const filtros = [
    eq(combatEncounters.campaignId, campaignId),
    eq(combatEncounters.estado, "encerrado"),
  ];
  if (cursor) {
    const dataCursor = new Date(cursor.timestamp);
    filtros.push(or(
      lt(combatEncounters.createdAt, dataCursor),
      and(
        eq(combatEncounters.createdAt, dataCursor),
        lt(combatEncounters.id, cursor.id),
      ),
    )!);
  }
  const linhas = db.select().from(combatEncounters)
    .where(and(...filtros))
    .orderBy(desc(combatEncounters.createdAt), desc(combatEncounters.id))
    .limit(limite + 1)
    .all();
  const temMais = linhas.length > limite;
  const encontros = linhas.slice(0, limite);
  const ultimo = encontros[encontros.length - 1];
  const resolucoesPorEncontro = resolucoesDosEncontrosNoDb(encontros);
  const idsNpcs = Array.from(new Set(encontros.flatMap((encontro) =>
    participantesDoSnapshot(encontro.participantes)
      .filter((participante) => participante.tipo === "npc")
      .map((participante) => participante.refId),
  )));
  const npcs: (typeof characters.$inferSelect)[] = [];
  for (let inicio = 0; inicio < idsNpcs.length; inicio += 900) {
    const lote = idsNpcs.slice(inicio, inicio + 900);
    npcs.push(...db.select().from(characters).where(and(
      eq(characters.campaignId, campaignId),
      eq(characters.isNpc, true),
      inArray(characters.id, lote),
    )).all());
  }
  const npcPorId = new Map(npcs.map((npc) => [npc.id, npc]));
  const itens = encontros.map((encontro) => {
    const snapshot = participantesDoSnapshot(encontro.participantes);
    const resolucoes = resolucoesPorEncontro.get(encontro.id);
    const desafios = snapshot.filter((p) => p.tipo === "npc").flatMap((p) => {
      const npc = npcPorId.get(p.refId);
      if (!npc) return [];
      const tier = tierNpc(npc.data);
      return tier ? [{
        characterId: npc.id,
        nome: npc.name,
        tier,
        derrotadoDefinitivamente: desafioDefinitivamenteDerrotado(
          npc.data, npc.id, encontro, resolucoes,
        ),
      }] : [];
    });
    const proposta = propostaDoEncontro(encontro.data);
    return {
      id: encontro.id,
      nome: encontro.nome ?? "Encontro sem nome",
      rodada: encontro.rodada,
      atualizadoEm: encontro.updatedAt,
      desafios,
      propostaStatus: proposta?.status ?? null,
      evidenciaVerificavel: !evidenciaXpImportadaNaoVerificada(encontro.data),
    };
  });
  return res.json({
    encontros: itens,
    paginacao: {
      limite,
      temMais,
      proximoCursor: temMais && ultimo ? codificarCursorXp(ultimo, "createdAt") : null,
    },
  });
});

xpRecompensasRouter.get("/:campaignId/xp-recompensas/encontros/:encontroId/evidencias", requirePapel("mestre"), (req, res) => {
  const campanhaId = req.params.campaignId;
  const encontro = db.select().from(combatEncounters).where(and(
    eq(combatEncounters.id, req.params.encontroId),
    eq(combatEncounters.campaignId, campanhaId),
  )).limit(1).get();
  if (!encontro) return erro(res, 404, "Encontro não encontrado nesta campanha");
  const data = objeto(encontro.data) ?? {};
  if (evidenciaXpImportadaNaoVerificada(data)) {
    return erro(
      res,
      409,
      "Este encontro veio de um backup externo. O histórico foi preservado, mas a origem das evidências de combate não pode ser verificada para gerar XP.",
      "evidencia_importada_nao_verificada",
    );
  }
  const snapshot = participantesDoSnapshot(encontro.participantes);
  const avaliacaoXp = avaliarSnapshotsXpEncontro(data, snapshot, encontro.rodada);
  const avaliacaoEfeitos = validarSnapshotsEfeitosEncontro(db, encontro.id, data, encontro.rodada);
  const snapshotsCompletos = avaliacaoXp.ok && avaliacaoEfeitos.ok;
  let fatoresAutomaticosRodada: FatorRodadaXp[] = [];
  let motivoFatoresAutomaticos: string | null = null;
  if (snapshotsCompletos) {
    try {
      fatoresAutomaticosRodada = calcularFatoresAutomaticosXpRodada(avaliacaoXp.snapshots);
    } catch (e) {
      motivoFatoresAutomaticos = e instanceof Error ? e.message : "avaliacao_xp_rodada_indisponivel";
    }
  } else {
    motivoFatoresAutomaticos = !avaliacaoXp.ok
      ? avaliacaoXp.motivo
      : avaliacaoEfeitos.motivo;
  }
  const resolucoes = resolucoesEncontroNoDb(encontro);
  const acoesPersistidas = acoesEncontroNoDb(encontro);
  const acoes = acoesPersistidas.combinadas;
  const resumoBase = resumirContribuicaoCombate(snapshot, resolucoes, acoes, {
    inicio: encontro.createdAt,
    fim: encontro.updatedAt,
    rodadas: encontro.rodada,
  });
  const resumo = aplicarEfeitosNaContribuicaoXp(resumoBase, acoes, encontro.rodada);
  const participantes = participantesComEvidencia(snapshot, resumo.participantes).map((item) => ({
    membershipId: item.membershipId,
    characterId: item.metrica.characterId,
    nome: item.metrica.nome,
    primeiraParticipacaoEm: item.metrica.primeiraAcaoEm,
    indicadoresAutomaticos: calcularIndicadoresAutomaticosXp(item.metrica),
    metricasObservadas: {
      ataquesRegistrados: item.metrica.ataquesRegistrados,
      ataquesBemSucedidos: item.metrica.ataquesBemSucedidos,
      etapasD10: item.metrica.etapasD10,
      etapasD10Passaram: item.metrica.etapasD10Passaram,
      danoAplicado: item.metrica.danoAplicado,
      danoRecebido: item.metrica.danoRecebido,
      danoAbsorvido: item.metrica.danoAbsorvido,
      defesasTentadas: item.metrica.defesasTentadas,
      esquivasBemSucedidas: item.metrica.esquivasBemSucedidas,
      testesAcao: item.metrica.testesAcao,
      testesAcaoBemSucedidos: item.metrica.testesAcaoBemSucedidos,
      acoesLivres: item.metrica.acoesLivres,
      acoesPorCategoria: item.metrica.acoesPorCategoria,
      sucessosPorCategoria: sucessosPorCategoriaXp(acoes, {
        characterId: item.metrica.characterId,
        atorIds: item.metrica.atorIds,
      }),
      acoesObjetivoD10ComSucesso: sucessosPorCategoriaXp(acoes, {
        characterId: item.metrica.characterId,
        atorIds: item.metrica.atorIds,
      }).objetivo ?? 0,
      poderesUsados: item.metrica.poderesUsados,
      poderesPorKey: item.metrica.poderesPorKey,
      sangueGasto: item.metrica.sangueGasto,
      municaoConsumida: item.metrica.municaoConsumida,
      municoesPorTipo: item.metrica.municoesPorTipo,
      evidenciaContribuicaoMinima: {
        acaoPrincipal: item.metrica.ataquesRegistrados + item.metrica.testesAcao + item.metrica.acoesLivres,
        reacao: item.metrica.defesasTentadas,
        movimento: item.metrica.movimentos,
        sangueConsumido: item.metrica.sangueGasto,
        municaoConsumida: item.metrica.municaoConsumida,
        poderesUsados: item.metrica.poderesUsados,
      },
      rodadas: item.metrica.rodadas,
      movimentos: item.metrica.movimentos,
      curaAplicada: item.metrica.curaAplicada,
      alvosControleConfirmados: item.metrica.alvosControleConfirmados,
      alvosSuporteConfirmados: item.metrica.alvosSuporteConfirmados,
      objetivosAvancados: item.metrica.objetivosAvancados,
      objetivosConcluidos: item.metrica.objetivosConcluidos,
      momentosCriticosConfirmados: item.metrica.momentosCriticosConfirmados,
    },
  }));
  const desafios = snapshot.filter((p) => p.tipo === "npc").flatMap((p) => {
    const npc = db.select().from(characters).where(and(
      eq(characters.id, p.refId),
      eq(characters.campaignId, campanhaId),
      eq(characters.isNpc, true),
    )).limit(1).get();
    if (!npc) return [];
    const tier = tierNpc(npc.data);
    return tier ? [{
      characterId: npc.id,
      nome: npc.name,
      tier,
      derrotadoDefinitivamente: desafioDefinitivamenteDerrotado(npc.data, npc.id, encontro, resolucoes),
    }] : [];
  });
  return res.json({
    encontro: { id: encontro.id, nome: encontro.nome ?? "Encontro sem nome", estado: encontro.estado, rodada: encontro.rodada },
    avaliacaoXp: {
      snapshotsCompletos,
      motivo: !avaliacaoXp.ok ? avaliacaoXp.motivo : avaliacaoEfeitos.motivo,
      snapshotsEncontrados: avaliacaoXp.encontrados,
      snapshotsInvalidos: avaliacaoXp.invalidos,
      snapshotsEsperados: encontro.rodada,
      snapshotsEfeitosCompletos: avaliacaoEfeitos.ok,
      snapshotsEfeitosEncontrados: avaliacaoEfeitos.encontrados,
    },
    snapshotsAvaliacaoXp: avaliacaoXp.snapshots,
    fatoresAutomaticosRodada,
    fatoresAutomaticosDisponiveis: fatoresAutomaticosRodada.length === encontro.rodada,
    motivoFatoresAutomaticos,
    evidencia: {
      completa: resumo.completa,
      motivoIncompleto: resumo.motivoIncompleto,
      resolucoesLidas: resumo.resolucoesLidas,
      resolucoesContadas: resumo.resolucoesContadas,
      duplicatasIgnoradas: resumo.duplicatasIgnoradas,
      resolucoesInvalidas: resumo.resolucoesInvalidas,
      acoesLidas: resumo.acoesLidas,
      acoesContadas: resumo.acoesContadas,
      acoesDuplicadas: resumo.acoesDuplicadas,
      acoesInvalidas: resumo.acoesInvalidas,
      acoesNormalizadasLidas: acoesPersistidas.normalizadas.length,
    },
    participantes,
    desafios,
    rodadasNecessarias: Array.from({ length: encontro.rodada }, (_, i) => i + 1),
    evidenciaPorRodada: Array.from({ length: encontro.rodada }, (_, i) => {
      const rodada = i + 1;
      const metricasRodada = resumo.metricasPorRodada.find((m) => m.rodada === rodada) ?? {
        rodada, ataques: 0, defesas: 0, testesAcao: 0, testesAcaoBemSucedidos: 0,
        acoesLivres: 0, acoesPorCategoria: {}, poderesUsados: 0, poderesPorKey: {},
        movimentos: 0, etapasD10: 0, danoAplicado: 0, danoAbsorvido: 0,
        curaAplicada: 0, alvosControleConfirmados: 0, alvosSuporteConfirmados: 0,
        objetivosAvancados: 0, objetivosConcluidos: 0, momentosCriticosConfirmados: 0, sangueGasto: 0,
        municaoConsumida: 0, municoesPorTipo: {}, personagensAtuantes: 0,
      };
      return {
        ...metricasRodada,
        sucessosPorCategoria: somarSucessosPorCategoriaXp(acoes, resumo.participantes, rodada),
      };
    }),
  });
});

xpRecompensasRouter.get("/:campaignId/xp-recompensas/propostas", requirePapel("mestre"), (req, res) => {
  const campaignId = req.params.campaignId;
  const limiteRaw = req.query.limite;
  const cursorRaw = req.query.cursor;
  const limite = limiteRaw === undefined ? 50 : Number(limiteRaw);

  if ((limiteRaw !== undefined && (typeof limiteRaw !== "string" || !/^\d+$/.test(limiteRaw)))
    || !Number.isSafeInteger(limite) || limite < 1 || limite > 100
    || (cursorRaw !== undefined && typeof cursorRaw !== "string")) {
    return erro(res, 400, "Paginação de propostas inválida", "paginacao_invalida");
  }

  const cursor = typeof cursorRaw === "string"
    ? decodificarCursorXp(cursorRaw, "updatedAt")
    : null;
  if (cursorRaw !== undefined && !cursor) {
    return erro(res, 400, "Cursor XP inválido", "cursor_invalido");
  }

  const filtros = [
    eq(combatEncounters.campaignId, campaignId),
    eq(combatEncounters.estado, "encerrado"),
    sql`json_type(${combatEncounters.data}, '$.xpRecompensa') = 'object'`,
  ];
  if (cursor) {
    const dataCursor = new Date(cursor.timestamp);
    filtros.push(or(
      lt(combatEncounters.updatedAt, dataCursor),
      and(
        eq(combatEncounters.updatedAt, dataCursor),
        lt(combatEncounters.id, cursor.id),
      ),
    )!);
  }
  const linhas = db.select().from(combatEncounters)
    .where(and(...filtros))
    .orderBy(desc(combatEncounters.updatedAt), desc(combatEncounters.id))
    .limit(limite + 1)
    .all();
  const temMais = linhas.length > limite;
  const encontros = linhas.slice(0, limite);
  const ultimo = encontros[encontros.length - 1];
  return res.json({
    propostas: encontros.flatMap((encontro) => {
      const proposta = propostaDoEncontro(encontro.data);
      return proposta ? [{
        encontroId: encontro.id,
        encontroNome: encontro.nome ?? "Encontro sem nome",
        encontroRodada: encontro.rodada,
        proposta,
        evidenciaVerificavel: !evidenciaXpImportadaNaoVerificada(encontro.data),
      }] : [];
    }),
    paginacao: {
      limite,
      temMais,
      proximoCursor: temMais && ultimo ? codificarCursorXp(ultimo, "updatedAt") : null,
    },
  });
});

/**
 * A proposta usa evidências canônicas de combate e snapshots imutáveis.
 * Dificuldade/risco são derivados por rodada pela fórmula versionada; a
 * aprovação recalcula fatores, indicadores e cálculo original antes do ledger.
 * Cura mede HP realmente aplicado; Controle/Suporte contam alvos confirmados.
 * Intensidade e duração dos efeitos não-HP continuam sem evento canônico de
 * aplicação/expiração e, portanto, não são presumidas pelo cálculo.
 */
xpRecompensasRouter.post("/:campaignId/xp-recompensas/propostas", requirePapel("mestre"), (req, res) => {
  const parsed = proporSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ erro: "Dados da proposta inválidos", detalhes: parsed.error.issues });
  const campaignId = req.params.campaignId;
  const dados = parsed.data;
  const payloadHash = hashPayload(dados);
  const agora = new Date();

  const resultado = db.transaction((tx) => {
    const campanha = tx.select().from(campaigns).where(eq(campaigns.id, campaignId)).limit(1).get();
    if (!campanha) return { erro: "Campanha não encontrada", status: 404 } as const;
    const estadoConfig = lerConfiguracao(campanha.settings);
    const configValida = configuracaoXpRecompensaSchema.safeParse(estadoConfig.configuracao);
    if (!configValida.success || estadoConfig.revisao < 1) {
      return { erro: "Configure pesos, bases Boss/MVP/DEUS, multiplicadores e arredondamento antes de gerar propostas", codigo: "configuracao_xp_ausente", status: 409 } as const;
    }

    const encontro = tx.select().from(combatEncounters).where(and(
      eq(combatEncounters.id, dados.encontroId),
      eq(combatEncounters.campaignId, campaignId),
    )).limit(1).get();
    if (!encontro) return { erro: "Encontro não encontrado nesta campanha", status: 404 } as const;
    if (encontro.estado !== "encerrado") {
      return { erro: "O encontro precisa estar encerrado antes de gerar uma proposta", codigo: "encontro_nao_encerrado", status: 409 } as const;
    }

    const dataEncontro = objeto(encontro.data) ?? {};
    const resolucoes = resolucoesEncontroNaTx(tx, encontro);
    if (evidenciaXpImportadaNaoVerificada(dataEncontro)) {
      return {
        erro: "Este encontro veio de um backup externo. O histórico foi preservado, mas a origem das evidências não pode ser verificada para gerar XP.",
        codigo: "evidencia_importada_nao_verificada",
        status: 409,
      } as const;
    }
    const snapshot = participantesDoSnapshot(encontro.participantes);
    const avaliacaoXp = avaliarSnapshotsXpEncontro(dataEncontro, snapshot, encontro.rodada);
    const avaliacaoEfeitos = validarSnapshotsEfeitosEncontro(tx, encontro.id, dataEncontro, encontro.rodada);
    const existente = propostaDoEncontro(dataEncontro);
    if (existente) {
      if (existente.requestId === dados.requestId && existente.payloadHash === payloadHash) {
        return { replay: true, proposta: existente } as const;
      }
      return { erro: "Este encontro já possui proposta; ajuste, aprove ou rejeite a proposta existente", codigo: "proposta_existente", status: 409 } as const;
    }
    if (!avaliacaoXp.ok) {
      return {
        erro: "Os snapshots automáticos por rodada estão ausentes, incompletos ou divergentes; não é seguro criar proposta XP",
        codigo: avaliacaoXp.motivo ?? "snapshots_xp_invalidos",
        status: 409,
      } as const;
    }
    if (!avaliacaoEfeitos.ok) {
      return {
        erro: "Os snapshots do ciclo de efeitos estão ausentes, incompletos ou divergentes da trilha append-only; não é seguro criar proposta XP",
        codigo: avaliacaoEfeitos.motivo ?? "snapshots_efeitos_invalidos",
        status: 409,
      } as const;
    }

    const desafio = buscarDesafioNaTx(tx, campaignId, encontro, dados.desafioCharacterId, resolucoes);
    if ("erro" in desafio) {
      return {
        erro: desafio.erro,
        codigo: "codigo" in desafio ? desafio.codigo : "desafio_invalido",
        status: 409,
      } as const;
    }

    const acoesPersistidas = acoesEncontroNaTx(tx, encontro);
    const acoes = acoesPersistidas.combinadas;
    const metricasBase = resumirContribuicaoCombate(snapshot, resolucoes, acoes, {
      inicio: encontro.createdAt,
      fim: encontro.updatedAt,
      rodadas: encontro.rodada,
    });
    const metricas = aplicarEfeitosNaContribuicaoXp(metricasBase, acoes, encontro.rodada);
    if (!metricas.completa) {
      return {
        erro: "A evidência de combate está incompleta; corrija integridade/identidade das resoluções antes de propor XP",
        codigo: metricas.motivoIncompleto ?? "evidencia_incompleta",
        status: 409,
      } as const;
    }
    let fatoresRodada: FatorRodadaXp[];
    try {
      fatoresRodada = calcularFatoresAutomaticosXpRodada(avaliacaoXp.snapshots);
    } catch (e) {
      const codigo = e instanceof Error ? e.message : "avaliacao_xp_rodada_indisponivel";
      return {
        erro: "Não foi possível derivar dificuldade e risco com os dados congelados de todas as rodadas.",
        codigo,
        status: 409,
      } as const;
    }

    const candidatos = participantesComEvidencia(snapshot, metricas.participantes);
    const snapshotIdentidadeAntiFarm = mapearIdentidadesAntiFarm(tx, campaignId, candidatos);
    if (!snapshotIdentidadeAntiFarm
      || Object.keys(snapshotIdentidadeAntiFarm.gruposPorFicha).length !== candidatos.length
      || Object.keys(snapshotIdentidadeAntiFarm.titularesPorFicha).length !== candidatos.length) {
      return {
        erro: "Não foi possível congelar a relação membership→conta para aplicar o anti-farm com segurança.",
        codigo: "identidade_antifarm_indisponivel",
        status: 409,
      } as const;
    }
    const identidadesAntiFarmPorFicha = snapshotIdentidadeAntiFarm.gruposPorFicha;
    const titularesMembershipPorFicha = snapshotIdentidadeAntiFarm.titularesPorFicha;
    const hashIdentidadesAntiFarm = hashPayload(identidadesAntiFarmPorFicha);
    const hashTitularesMembership = hashPayload(titularesMembershipPorFicha);

    const idsEsperados = new Set(candidatos.map((p) => p.metrica.characterId));
    const idsRecebidos = new Set(dados.contribuicoes.map((p) => p.characterId));
    if (idsRecebidos.size !== dados.contribuicoes.length
      || idsRecebidos.size !== idsEsperados.size
      || [...idsEsperados].some((id) => !idsRecebidos.has(id))) {
      return {
        erro: "Informe exatamente uma avaliação para cada personagem jogador com evidência; não omita nem duplique participantes",
        codigo: "contribuicoes_incompletas",
        status: 409,
      } as const;
    }

    const contribuicoes: ContribuicaoXpPersonagem[] = [];
    const justificativas: Record<string, string> = {};
    const indicadoresAutomaticos: Record<string, IndicadoresAutomaticosXp> = {};
    const acoesObjetivoComSucesso: Record<string, number> = {};
    for (const entrada of dados.contribuicoes) {
      const candidato = candidatos.find((p) => p.metrica.characterId === entrada.characterId);
      if (!candidato || !candidato.metrica.primeiraAcaoEm) {
        return { erro: "Personagem sem vínculo/ordem histórica de participação verificável", codigo: "participacao_historica_ausente", status: 409 } as const;
      }
      // O desafio já foi validado como definitivamente derrotado nesta transação;
      // a vitória coletiva precisa integrar tanto o retrato quanto o rateio.
      const indicadores = calcularIndicadoresAutomaticosXp({
        ...candidato.metrica,
        resultadoColetivoConfirmado: true,
      });
      indicadoresAutomaticos[entrada.characterId] = indicadores;
      const sucessosCategoria = sucessosPorCategoriaXp(acoes, {
        characterId: candidato.metrica.characterId,
        atorIds: candidato.metrica.atorIds,
      });
      const quantidadeAcoesObjetivoComSucesso = sucessosCategoria.objetivo ?? 0;
      acoesObjetivoComSucesso[entrada.characterId] = quantidadeAcoesObjetivoComSucesso;
      contribuicoes.push({
        membershipId: candidato.membershipId,
        characterId: candidato.metrica.characterId,
        grupoAntiFarmId: identidadesAntiFarmPorFicha[candidato.metrica.characterId],
        primeiraParticipacaoEm: candidato.metrica.primeiraAcaoEm,
        valores: {
          // Todos os critérios são server-owned. Vitória coletiva vale 10
          // porque a proposta só existe após derrota definitiva do desafio.
          ...indicadores,
          resultadoColetivo: 10,
        },
      });
      justificativas[entrada.characterId] = entrada.justificativa;
    }

    let calculo: ResultadoCalculoXpRecompensa;
    try {
      calculo = calcularRecompensaXp({
        tier: desafio.tier,
        configuracao: configValida.data,
        fatoresRodada,
        contribuicoes,
      });
    } catch (e) {
      const codigo = e && typeof e === "object" && "codigo" in e
        ? String((e as { codigo: unknown }).codigo) : "calculo_invalido";
      return { erro: e instanceof Error ? e.message : "Não foi possível calcular a recompensa", codigo, status: 409 } as const;
    }

    const janelaEvidencia = {
      inicio: encontro.createdAt.toISOString(),
      fim: encontro.updatedAt.toISOString(),
      rodadas: encontro.rodada,
    };
    const hashEvidenciaCombate = hashEvidenciaCombateEncontro(
      encontro, { ...dataEncontro, resolucoes }, janelaEvidencia, acoesPersistidas.normalizadas,
    );
    const proposta: PropostaXpPersistida = {
      id: crypto.randomUUID(),
      requestId: dados.requestId,
      payloadHash,
      status: "pendente",
      criadaEm: agora.toISOString(),
      criadaPor: req.usuario!.id,
      configuracaoRevisao: estadoConfig.revisao,
      desafio: { characterId: desafio.personagem.id, nome: desafio.personagem.name, tier: desafio.tier },
      avaliacao: {
        origem: "automatica_parcial",
        versaoFormulaRodada: VERSAO_FORMULA_FATORES_XP,
        fatoresRodada,
        justificativas,
        indicadoresAutomaticos,
        acoesObjetivoComSucesso,
        janelaEvidencia,
        hashEvidenciaCombate,
        identidadesAntiFarmPorFicha,
        hashIdentidadesAntiFarm,
        titularesMembershipPorFicha,
        hashTitularesMembership,
        snapshotsRodada: avaliacaoXp.snapshots.map((snapshot) => ({
          rodada: snapshot.rodada,
          hash: snapshot.hash,
        })),
      },
      calculo,
    };
    tx.update(combatEncounters).set({
      data: { ...dataEncontro, xpRecompensa: proposta },
      updatedAt: agora,
    }).where(eq(combatEncounters.id, encontro.id)).run();
    gravarAuditoriaNaTx(tx, req.usuario!.id, campaignId, "campanha.xp_recompensa.proposta_criada", {
      encontroId: encontro.id,
      propostaId: proposta.id,
      requestId: dados.requestId,
      tier: desafio.tier,
      totalXp: calculo.totalXp,
      personagens: calculo.parcelas.map((p) => ({ characterId: p.characterId, quantidade: p.quantidade })),
      configuracaoRevisao: estadoConfig.revisao,
      origemAvaliacao: proposta.avaliacao.origem,
      hashEvidenciaCombate,
      hashIdentidadesAntiFarm,
      hashTitularesMembership,
      indicadoresAutomaticos,
      acoesObjetivoComSucesso,
    }, agora);
    return { replay: false, proposta } as const;
  });

  if ("erro" in resultado) return erro(res, typeof resultado.status === "number" ? resultado.status : 409, typeof resultado.erro === "string" ? resultado.erro : "Erro ao processar proposta", resultado.codigo);
  if (!resultado.replay) emitirCampanha(campaignId, "xp-recompensa:atualizada", { encontroId: dados.encontroId, status: "pendente" });
  return res.status(resultado.replay ? 200 : 201).json({ ok: true, replay: resultado.replay, proposta: resultado.proposta });
});

xpRecompensasRouter.post("/:campaignId/xp-recompensas/propostas/:encontroId/ajustar", requirePapel("mestre"), (req, res) => {
  const parsed = ajustarSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ erro: "Ajuste inválido", detalhes: parsed.error.issues });
  const campaignId = req.params.campaignId;
  const agora = new Date();
  const ajusteHash = hashPayload(parsed.data);

  const resultado = db.transaction((tx) => {
    const encontro = tx.select().from(combatEncounters).where(and(
      eq(combatEncounters.id, req.params.encontroId),
      eq(combatEncounters.campaignId, campaignId),
    )).limit(1).get();
    if (!encontro) return { erro: "Encontro não encontrado", status: 404 } as const;
    const data = objeto(encontro.data) ?? {};
    const proposta = propostaDoEncontro(data);
    if (!proposta) return { erro: "Proposta não encontrada", status: 404 } as const;
    if (evidenciaXpImportadaNaoVerificada(data)) {
      return {
        erro: "Propostas de encontros importados sem evidência verificável são somente históricas e não podem ser ajustadas",
        codigo: "evidencia_importada_nao_verificada",
        status: 409,
      } as const;
    }
    // Preserva todos os requestIds usados, não apenas o último ajuste.
    // Sem histórico, um replay antigo poderia reaplicar uma parcela obsoleta
    // depois de um ajuste mais recente e sobrescrever a decisão do Mestre.
    const historicoAjustes = proposta.ajustes
      ?? (proposta.ajuste ? [proposta.ajuste] : []);
    const ajusteRepetido = historicoAjustes.find((item) => item.requestId === parsed.data.requestId);
    if (ajusteRepetido) {
      if (ajusteRepetido.payloadHash === ajusteHash) return { proposta, replay: true } as const;
      return { erro: "requestId de ajuste reutilizado com conteúdo diferente", codigo: "request_id_payload_divergente", status: 409 } as const;
    }
    if (proposta.status !== "pendente") return { erro: "Somente propostas pendentes podem ser ajustadas", status: 409 } as const;
    const campanha = tx.select().from(campaigns)
      .where(eq(campaigns.id, campaignId)).limit(1).get();
    if (!campanha) return { erro: "Campanha não encontrada", status: 404 } as const;
    const estadoConfig = lerConfiguracao(campanha.settings);
    if (estadoConfig.revisao !== proposta.configuracaoRevisao) {
      return {
        erro: "A configuração da campanha mudou após a proposta; gere uma nova proposta antes de ajustar",
        codigo: "configuracao_xp_alterada",
        status: 409,
      } as const;
    }

    const anterior = proposta.parcelasAjustadas ?? proposta.calculo.parcelas.map((p) => ({
      membershipId: p.membershipId, characterId: p.characterId, quantidade: p.quantidade,
    }));
    const antesIds = anterior.map((p) => p.characterId).sort();
    const novosIds = parsed.data.parcelas.map((p) => p.characterId).sort();
    if (antesIds.length !== novosIds.length || antesIds.some((id, i) => id !== novosIds[i])
      || new Set(novosIds).size !== novosIds.length) {
      return { erro: "O ajuste deve preservar os personagens selecionados pelo cálculo", status: 400 } as const;
    }
    const membershipPorCharacter = new Map(anterior.map((p) => [p.characterId, p.membershipId]));
    const parcelasAjustadas = parsed.data.parcelas.map((p) => ({
      membershipId: membershipPorCharacter.get(p.characterId)!,
      characterId: p.characterId,
      quantidade: p.quantidade,
    }));
    const novoAjuste = {
      requestId: parsed.data.requestId,
      payloadHash: ajusteHash,
      motivo: parsed.data.motivo,
      autorId: req.usuario!.id,
      em: agora.toISOString(),
    };
    const novaProposta: PropostaXpPersistida = {
      ...proposta,
      parcelasAjustadas,
      ajustes: [...historicoAjustes, novoAjuste],
      ajuste: novoAjuste,
    };
    tx.update(combatEncounters).set({
      data: { ...data, xpRecompensa: novaProposta },
      updatedAt: agora,
    }).where(eq(combatEncounters.id, encontro.id)).run();
    gravarAuditoriaNaTx(tx, req.usuario!.id, campaignId, "campanha.xp_recompensa.ajustada", {
      encontroId: encontro.id,
      propostaId: proposta.id,
      requestId: parsed.data.requestId,
      motivo: parsed.data.motivo,
      parcelas: parcelasAjustadas,
    }, agora);
    return { proposta: novaProposta, replay: false } as const;
  });

  if ("erro" in resultado) return erro(res, typeof resultado.status === "number" ? resultado.status : 409, typeof resultado.erro === "string" ? resultado.erro : "Erro ao processar proposta", resultado.codigo);
  if (!resultado.replay) emitirCampanha(campaignId, "xp-recompensa:atualizada", { encontroId: req.params.encontroId, status: "pendente" });
  return res.json({ ok: true, replay: resultado.replay, proposta: resultado.proposta });
});

xpRecompensasRouter.post("/:campaignId/xp-recompensas/propostas/:encontroId/rejeitar", requirePapel("mestre"), (req, res) => {
  const parsed = decidirSchema.safeParse(req.body);
  if (!parsed.success) return erro(res, 400, "Informe requestId e motivo da rejeição");
  const motivoRejeicao = parsed.data.motivo;
  if (!motivoRejeicao) return erro(res, 400, "Informe requestId e motivo da rejeição");
  const campaignId = req.params.campaignId;
  const agora = new Date();
  const rejeicaoHash = hashPayload(parsed.data);

  const resultado = db.transaction((tx) => {
    const encontro = tx.select().from(combatEncounters).where(and(
      eq(combatEncounters.id, req.params.encontroId),
      eq(combatEncounters.campaignId, campaignId),
    )).limit(1).get();
    if (!encontro) return { erro: "Encontro não encontrado", status: 404 } as const;
    const data = objeto(encontro.data) ?? {};
    const proposta = propostaDoEncontro(data);
    if (!proposta) return { erro: "Proposta não encontrada", status: 404 } as const;
    if (proposta.rejeicao?.requestId === parsed.data.requestId) {
      if (proposta.rejeicao.payloadHash === rejeicaoHash) return { proposta, replay: true } as const;
      return { erro: "requestId de rejeição reutilizado com conteúdo diferente", codigo: "request_id_payload_divergente", status: 409 } as const;
    }
    if (proposta.status !== "pendente") return { erro: "Somente propostas pendentes podem ser rejeitadas", status: 409 } as const;
    const novaProposta: PropostaXpPersistida = {
      ...proposta,
      status: "rejeitada",
      rejeicao: { requestId: parsed.data.requestId, payloadHash: rejeicaoHash, motivo: motivoRejeicao, autorId: req.usuario!.id, em: agora.toISOString() },
    };
    tx.update(combatEncounters).set({
      data: { ...data, xpRecompensa: novaProposta },
      updatedAt: agora,
    }).where(eq(combatEncounters.id, encontro.id)).run();
    gravarAuditoriaNaTx(tx, req.usuario!.id, campaignId, "campanha.xp_recompensa.rejeitada", {
      encontroId: encontro.id,
      propostaId: proposta.id,
      requestId: parsed.data.requestId,
      payloadHash: rejeicaoHash,
      motivo: motivoRejeicao,
    }, agora);
    return { proposta: novaProposta, replay: false } as const;
  });

  if ("erro" in resultado) return erro(res, typeof resultado.status === "number" ? resultado.status : 409, typeof resultado.erro === "string" ? resultado.erro : "Erro ao processar proposta", resultado.codigo);
  if (!resultado.replay) emitirCampanha(campaignId, "xp-recompensa:atualizada", { encontroId: req.params.encontroId, status: "rejeitada" });
  return res.json({ ok: true, replay: resultado.replay, proposta: resultado.proposta });
});

xpRecompensasRouter.post("/:campaignId/xp-recompensas/propostas/:encontroId/aprovar", requirePapel("mestre"), (req, res) => {
  const parsed = decidirSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ erro: "requestId inválido", detalhes: parsed.error.issues });
  const campaignId = req.params.campaignId;
  const requestId = parsed.data.requestId;
  const agora = new Date();

  const resultado = db.transaction((tx) => {
    const campanha = tx.select().from(campaigns).where(eq(campaigns.id, campaignId)).limit(1).get();
    if (!campanha) return { tipo: "falha", status: 404, erro: "Campanha não encontrada" } as const;
    const encontro = tx.select().from(combatEncounters).where(and(
      eq(combatEncounters.id, req.params.encontroId),
      eq(combatEncounters.campaignId, campaignId),
    )).limit(1).get();
    if (!encontro) return { tipo: "falha", status: 404, erro: "Encontro não encontrado" } as const;
    const data = objeto(encontro.data) ?? {};
    const resolucoes = resolucoesEncontroNaTx(tx, encontro);
    const proposta = propostaDoEncontro(data);
    if (!proposta) return { tipo: "falha", status: 404, erro: "Proposta não encontrada" } as const;
    if (evidenciaXpImportadaNaoVerificada(data)) {
      return {
        tipo: "falha",
        status: 409,
        codigo: "evidencia_importada_nao_verificada",
        erro: "Este encontro veio de um backup externo. O histórico da proposta foi preservado, mas a origem das evidências não pode ser verificada para conceder XP.",
      } as const;
    }

    if (proposta.status === "aprovada" && proposta.aprovacao?.requestId === requestId) {
      const lote = tx.select().from(xpLotes).where(and(
        eq(xpLotes.campaignId, campaignId),
        eq(xpLotes.requestId, proposta.aprovacao.loteRequestId),
      )).limit(1).get();
      if (lote) return { tipo: "repetido", totalXp: lote.totalXp, parcelas: lote.itens } as const;
    }
    if (proposta.status !== "pendente") {
      return { tipo: "falha", status: 409, erro: "A proposta não está pendente de aprovação" } as const;
    }
    if (encontro.estado !== "encerrado") {
      return { tipo: "falha", status: 409, erro: "O encontro não está encerrado" } as const;
    }

    const estadoConfig = lerConfiguracao(campanha.settings);
    if (estadoConfig.revisao !== proposta.configuracaoRevisao) {
      return { tipo: "falha", status: 409, erro: "A configuração da campanha mudou após a proposta; gere uma nova proposta" } as const;
    }
    const snapshotAtual = avaliarSnapshotsXpEncontro(
      data, participantesDoSnapshot(encontro.participantes), encontro.rodada,
    );
    const snapshotsEfeitosAtuais = validarSnapshotsEfeitosEncontro(tx, encontro.id, data, encontro.rodada);
    const hashesSnapshotAtual = snapshotAtual.snapshots.map((snapshot) => ({
      rodada: snapshot.rodada, hash: snapshot.hash,
    }));
    if (!snapshotAtual.ok
      || !snapshotsEfeitosAtuais.ok
      || !Array.isArray(proposta.avaliacao?.snapshotsRodada)
      || JSON.stringify(hashesSnapshotAtual) !== JSON.stringify(proposta.avaliacao.snapshotsRodada)) {
      return { tipo: "falha", status: 409, erro: "Os snapshots factuais do encontro mudaram ou perderam integridade após a proposta" } as const;
    }
    const janelaBruta = objeto(proposta.avaliacao?.janelaEvidencia);
    const janelaEvidencia = janelaBruta
      && typeof janelaBruta.inicio === "string"
      && typeof janelaBruta.fim === "string"
      && typeof janelaBruta.rodadas === "number"
      ? {
          inicio: janelaBruta.inicio,
          fim: janelaBruta.fim,
          rodadas: janelaBruta.rodadas,
        }
      : null;
    const inicioJanela = janelaEvidencia ? new Date(janelaEvidencia.inicio) : null;
    const fimJanela = janelaEvidencia ? new Date(janelaEvidencia.fim) : null;
    const criadaEm = new Date(proposta.criadaEm);
    const janelaValida = !!janelaEvidencia && !!inicioJanela && !!fimJanela
      && Number.isFinite(inicioJanela.getTime())
      && Number.isFinite(fimJanela.getTime())
      && Number.isFinite(criadaEm.getTime())
      && criadaEm.toISOString() === proposta.criadaEm
      && inicioJanela.toISOString() === janelaEvidencia.inicio
      && fimJanela.toISOString() === janelaEvidencia.fim
      && janelaEvidencia.inicio === encontro.createdAt.toISOString()
      && fimJanela.getTime() >= inicioJanela.getTime()
      && fimJanela.getTime() <= criadaEm.getTime()
      && Number.isSafeInteger(janelaEvidencia.rodadas)
      && janelaEvidencia.rodadas === encontro.rodada;
    const acoesPersistidas = acoesEncontroNaTx(tx, encontro);
    const acoes = acoesPersistidas.combinadas;
    const hashEvidenciaCombateAtual = janelaValida
      ? hashEvidenciaCombateEncontro(encontro, { ...data, resolucoes }, janelaEvidencia!, acoesPersistidas.normalizadas)
      : null;
    const evidenciaCombateAtualBase = janelaValida
      ? resumirContribuicaoCombate(
          participantesDoSnapshot(encontro.participantes),
          resolucoes,
          acoes,
          { inicio: inicioJanela!, fim: fimJanela!, rodadas: janelaEvidencia!.rodadas },
        )
      : null;
    const evidenciaCombateAtual = evidenciaCombateAtualBase
      ? aplicarEfeitosNaContribuicaoXp(evidenciaCombateAtualBase, acoes, janelaEvidencia!.rodadas)
      : null;
    if (!janelaValida
      || !evidenciaCombateAtual?.completa
      || typeof proposta.avaliacao?.hashEvidenciaCombate !== "string"
      || proposta.avaliacao.hashEvidenciaCombate !== hashEvidenciaCombateAtual) {
      return { tipo: "falha", status: 409, erro: "A janela, as resoluções, ações ou identidades usadas para calcular a contribuição mudaram ou perderam integridade após a proposta; aprovação bloqueada" } as const;
    }
    const desafio = buscarDesafioNaTx(tx, campaignId, encontro, proposta.desafio.characterId, resolucoes);
    if ("erro" in desafio || desafio.tier !== proposta.desafio.tier) {
      return { tipo: "falha", status: 409, codigo: "desafio_xp_divergente", erro: "Tier ou derrota definitiva do desafio mudou; aprovação bloqueada" } as const;
    }

    const candidatosIdentidadeAtuais = participantesComEvidencia(
      participantesDoSnapshot(encontro.participantes),
      evidenciaCombateAtual.participantes,
    );
    const snapshotIdentidadeAtual = mapearIdentidadesAntiFarm(tx, campaignId, candidatosIdentidadeAtuais);
    if (!snapshotIdentidadeAtual
      || Object.keys(snapshotIdentidadeAtual.gruposPorFicha).length !== candidatosIdentidadeAtuais.length
      || Object.keys(snapshotIdentidadeAtual.titularesPorFicha).length !== candidatosIdentidadeAtuais.length) {
      return {
        tipo: "falha", status: 409, codigo: "identidade_antifarm_indisponivel",
        erro: "Não foi possível revalidar as contas das memberships; aprovação bloqueada.",
      } as const;
    }
    const identidadesAtuais = snapshotIdentidadeAtual.gruposPorFicha;
    const titularesAtuais = snapshotIdentidadeAtual.titularesPorFicha;

    let identidadesAntiFarmPorFichaAtivas = identidadesAtuais;
    const identidadesPersistidas = objeto(proposta.avaliacao.identidadesAntiFarmPorFicha);
    if (identidadesPersistidas) {
      const idsEsperados = candidatosIdentidadeAtuais
        .map((candidato) => candidato.metrica.characterId).sort();
      const idsPersistidos = Object.keys(identidadesPersistidas).sort();
      const mapaValido = idsEsperados.length === idsPersistidos.length
        && idsEsperados.every((id, indice) => id === idsPersistidos[indice])
        && Object.values(identidadesPersistidas).every((valor) => typeof valor === "string" && valor.length > 0);
      const mapaCanonico = Object.fromEntries(
        Object.entries(identidadesPersistidas).sort(([a], [b]) => a.localeCompare(b)),
      );
      if (!mapaValido
        || typeof proposta.avaliacao.hashIdentidadesAntiFarm !== "string"
        || hashPayload(mapaCanonico) !== proposta.avaliacao.hashIdentidadesAntiFarm) {
        return {
          tipo: "falha", status: 409, codigo: "identidade_antifarm_divergente",
          erro: "O retrato congelado de identidade anti-farm perdeu integridade; aprovação bloqueada.",
        } as const;
      }
      const titularesPersistidos = objeto(proposta.avaliacao.titularesMembershipPorFicha);
      const idsTitularesEsperados = candidatosIdentidadeAtuais
        .map((candidato) => candidato.metrica.characterId).sort();
      if (!titularesPersistidos
        || Object.keys(titularesPersistidos).sort().join("\u0000") !== idsTitularesEsperados.join("\u0000")
        || typeof proposta.avaliacao.hashTitularesMembership !== "string"
        || hashPayload(Object.fromEntries(Object.entries(titularesPersistidos).sort(([a], [b]) => a.localeCompare(b))))
          !== proposta.avaliacao.hashTitularesMembership
        || hashPayload(Object.fromEntries(Object.entries(titularesAtuais).sort(([a], [b]) => a.localeCompare(b))))
          !== proposta.avaliacao.hashTitularesMembership) {
        return {
          tipo: "falha", status: 409, codigo: "titular_membership_divergente",
          erro: "A conta proprietária de uma membership mudou desde a proposta; gere uma nova proposta de XP.",
        } as const;
      }
      identidadesAntiFarmPorFichaAtivas = mapaCanonico as Record<string, string>;
    } else {
      return {
        tipo: "falha", status: 409, codigo: "identidade_antifarm_ausente",
        erro: "A proposta não possui retrato congelado de identidade anti-farm; gere uma nova proposta antes de aprovar.",
      } as const;
    }

    // A aprovação reexecuta o cálculo da criação a partir de eventos e snapshots
    // íntegros. Ajustes manuais de parcelas não alteram a base; fatores,
    // indicadores e cálculo persistidos adulterados não podem chegar ao ledger.
    let identidadesAntiFarmPorFichaAtivasParaRateio: Record<string, string> = {};
    if (proposta.avaliacao.origem === "automatica_parcial") {
      const configuracaoAtual = configuracaoXpRecompensaSchema.safeParse(estadoConfig.configuracao);
      if (!configuracaoAtual.success
        || proposta.avaliacao.versaoFormulaRodada !== VERSAO_FORMULA_FATORES_XP) {
        return {
          tipo: "falha", status: 409, codigo: "formula_xp_indisponivel",
          erro: "A configuração ou a versão da fórmula da proposta não pode ser revalidada; gere nova proposta.",
        } as const;
      }

      let fatoresRecalculados: FatorRodadaXp[];
      try {
        fatoresRecalculados = calcularFatoresAutomaticosXpRodada(snapshotAtual.snapshots);
      } catch (e) {
        return {
          tipo: "falha", status: 409,
          codigo: e instanceof Error ? e.message : "fatores_xp_indisponiveis",
          erro: "Não foi possível revalidar os fatores de dificuldade e risco antes da concessão.",
        } as const;
      }
      if (!Array.isArray(proposta.avaliacao.fatoresRodada)
        || hashPayload(fatoresRecalculados) !== hashPayload(proposta.avaliacao.fatoresRodada)) {
        return {
          tipo: "falha", status: 409, codigo: "fatores_rodada_divergentes",
          erro: "Os fatores congelados da proposta divergem dos fatores derivados novamente dos snapshots.",
        } as const;
      }

      const candidatosAtuais = candidatosIdentidadeAtuais;
      identidadesAntiFarmPorFichaAtivasParaRateio = identidadesAntiFarmPorFichaAtivas;
      const indicadoresAtuais: Record<string, IndicadoresAutomaticosXp> = {};
      const contribuicoesAtuais: ContribuicaoXpPersonagem[] = [];
      for (const candidato of candidatosAtuais) {
        if (!candidato.metrica.primeiraAcaoEm) {
          return {
            tipo: "falha", status: 409, codigo: "participacao_historica_ausente",
            erro: "A primeira participação de uma ficha não pode ser revalidada.",
          } as const;
        }
        // O desafio já foi validado como definitivamente derrotado nesta transação;
        // a vitória coletiva precisa integrar tanto o retrato quanto o rateio.
        const indicadores = calcularIndicadoresAutomaticosXp({
          ...candidato.metrica,
          resultadoColetivoConfirmado: true,
        });
        indicadoresAtuais[candidato.metrica.characterId] = indicadores;
        contribuicoesAtuais.push({
          membershipId: candidato.membershipId,
          characterId: candidato.metrica.characterId,
          grupoAntiFarmId: identidadesAntiFarmPorFichaAtivas[candidato.metrica.characterId],
          primeiraParticipacaoEm: candidato.metrica.primeiraAcaoEm,
          valores: indicadores,
        });
      }
      const indicadoresPersistidos = proposta.avaliacao.indicadoresAutomaticos ?? {};
      const ordenarIndicadores = (valores: Record<string, IndicadoresAutomaticosXp>) =>
        Object.fromEntries(Object.keys(valores).sort().map((id) => [id, valores[id]]));
      if (hashPayload(ordenarIndicadores(indicadoresAtuais))
        !== hashPayload(ordenarIndicadores(indicadoresPersistidos))) {
        return {
          tipo: "falha", status: 409, codigo: "indicadores_xp_divergentes",
          erro: "Os indicadores automáticos persistidos divergem dos eventos e métricas atuais.",
        } as const;
      }

      let calculoRevalidado: ResultadoCalculoXpRecompensa;
      try {
        calculoRevalidado = calcularRecompensaXp({
          tier: desafio.tier,
          configuracao: configuracaoAtual.data,
          fatoresRodada: fatoresRecalculados,
          contribuicoes: contribuicoesAtuais,
        });
      } catch (e) {
        return {
          tipo: "falha", status: 409,
          codigo: e && typeof e === "object" && "codigo" in e
            ? String((e as { codigo: unknown }).codigo) : "calculo_xp_indisponivel",
          erro: e instanceof Error ? e.message : "Não foi possível revalidar a recompensa original.",
        } as const;
      }
      const hashCalculoRevalidado = hashResultadoCalculoXp(calculoRevalidado);
      const hashCalculoPersistido = hashResultadoCalculoXp(proposta.calculo);
      if (!hashCalculoRevalidado || !hashCalculoPersistido
        || hashCalculoRevalidado !== hashCalculoPersistido) {
        return {
          tipo: "falha", status: 409, codigo: "calculo_xp_divergente",
          erro: "O cálculo original da proposta diverge da fórmula versionada e dos eventos atuais; concessão bloqueada.",
        } as const;
      }
    }

    const parcelas = proposta.parcelasAjustadas ?? proposta.calculo.parcelas.map((p) => ({
      membershipId: p.membershipId, characterId: p.characterId, quantidade: p.quantidade,
    }));
    if (parcelas.length === 0 || parcelas.some((p) => !Number.isSafeInteger(p.quantidade) || p.quantidade <= 0)
      || new Set(parcelas.map((p) => p.characterId)).size !== parcelas.length
      || new Set(parcelas.map((p) => p.membershipId)).size !== parcelas.length) {
      return { tipo: "falha", status: 409, erro: "Rateio ajustado inválido ou com mais de uma ficha por jogador" } as const;
    }

    const gruposRateados = parcelas.map((parcela) => identidadesAntiFarmPorFichaAtivasParaRateio[parcela.characterId]);
    if (gruposRateados.some((grupo) => typeof grupo !== "string" || !grupo)
      || new Set(gruposRateados).size !== gruposRateados.length) {
      return {
        tipo: "falha", status: 409, codigo: "rateio_antifarm_duplicado",
        erro: "O rateio tenta premiar mais de uma ficha de contas vinculadas; a aprovação foi bloqueada.",
      } as const;
    }

    const planos: Array<{ characterId: string; membershipId: string; quantidade: number; dados: Record<string, unknown> }> = [];
    for (const parcela of parcelas) {
      const personagem = tx.select().from(characters).where(eq(characters.id, parcela.characterId)).limit(1).get();
      if (!personagem || personagem.campaignId !== campaignId || personagem.isNpc
        || personagem.membershipId !== parcela.membershipId || personagem.status !== "aprovada") {
        return {
          tipo: "falha",
          status: 409,
          erro: "Ficha deixou de pertencer à campanha/membership da proposta ou não está mais aprovada",
        } as const;
      }
      const dados = objeto(personagem.data) ?? {};
      if (!pontosSelados(dados)) {
        return { tipo: "falha", status: 409, erro: "Ficha sem selo de pontos; não pode receber XP" } as const;
      }
      if (morteVigente(dados)) {
        return { tipo: "falha", status: 409, erro: "Personagem com morte vigente não pode receber esta recompensa" } as const;
      }
      const membership = tx.select().from(memberships).where(and(
        eq(memberships.id, parcela.membershipId),
        eq(memberships.campaignId, campaignId),
      )).limit(1).get();
      if (!membership) {
        return { tipo: "falha", status: 409, erro: "Membership histórica da participação não foi encontrada nesta campanha" } as const;
      }
      planos.push({ characterId: personagem.id, membershipId: parcela.membershipId, quantidade: parcela.quantidade, dados });
    }

    const [autor] = tx.select({ displayName: users.displayName, username: users.username })
      .from(users).where(eq(users.id, req.usuario!.id)).limit(1).all();
    const autorNome = autor?.displayName || autor?.username || "Mestre";
    const totalXp = planos.reduce((soma, p) => soma + p.quantidade, 0);
    if (!Number.isSafeInteger(totalXp) || totalXp <= 0) {
      return { tipo: "falha", status: 409, erro: "Total XP inválido" } as const;
    }
    const loteRequestId = "xp-encontro-" + encontro.id;
    const payloadHash = hashPayload({
      encontroId: encontro.id,
      propostaId: proposta.id,
      configuracaoRevisao: proposta.configuracaoRevisao,
      itens: planos.map(({ characterId, quantidade }) => ({ characterId, quantidade }))
        .sort((a, b) => a.characterId.localeCompare(b.characterId)),
    });
    const loteExistente = tx.select().from(xpLotes).where(and(
      eq(xpLotes.campaignId, campaignId),
      eq(xpLotes.requestId, loteRequestId),
    )).limit(1).get();
    if (loteExistente) {
      if (loteExistente.payloadHash !== payloadHash) {
        return { tipo: "falha", status: 409, erro: "Já existe lançamento diferente vinculado a este encontro" } as const;
      }
      return { tipo: "repetido", totalXp: loteExistente.totalXp, parcelas: loteExistente.itens } as const;
    }

    const dadosDesafio = objeto(desafio.personagem.data) ?? {};
    const marcadorDesafio = {
      campanhaId: campaignId,
      encontroId: encontro.id,
      propostaId: proposta.id,
      tier: proposta.desafio.tier,
      aprovadoEm: agora.toISOString(),
      loteRequestId,
    };
    const atualizacaoDesafio = tx.update(characters).set({
      data: { ...dadosDesafio, __xpRecompensaDefinitiva: marcadorDesafio },
      updatedAt: agora,
    }).where(and(
      eq(characters.id, proposta.desafio.characterId),
      eq(characters.campaignId, campaignId),
      eq(characters.isNpc, true),
    )).run();
    if (atualizacaoDesafio.changes !== 1) {
      return { tipo: "falha", status: 409, erro: "O desafio mudou ou saiu da campanha antes de selar a recompensa" } as const;
    }

    const itensAplicados: Array<{ characterId: string; quantidade: number; saldoResultante: number }> = [];
    for (const plano of planos) {
      const aplicado = aplicarXp(plano.dados, plano.quantidade, {
        tipo: "concessao",
        motivo: "Recompensa pela derrota de " + proposta.desafio.tier.toUpperCase() + " " + proposta.desafio.nome + " no encontro " + (encontro.nome ?? encontro.id),
        autorId: req.usuario!.id,
        autorNome,
        loteRequestId,
      });
      tx.update(characters).set({ data: aplicado.dados, updatedAt: agora })
        .where(eq(characters.id, plano.characterId)).run();
      itensAplicados.push({
        characterId: plano.characterId,
        quantidade: plano.quantidade,
        saldoResultante: aplicado.estado.saldo,
      });
    }

    tx.insert(xpLotes).values({
      id: crypto.randomUUID(),
      campaignId,
      requestId: loteRequestId,
      payloadHash,
      motivo: "N-XP-1 — " + proposta.desafio.tier.toUpperCase() + " " + proposta.desafio.nome + " — encontro " + encontro.id,
      itens: itensAplicados,
      totalPersonagens: itensAplicados.length,
      totalXp,
      createdBy: req.usuario!.id,
      createdAt: agora,
    }).run();

    const propostaAprovada: PropostaXpPersistida = {
      ...proposta,
      status: "aprovada",
      aprovacao: { requestId, loteRequestId, em: agora.toISOString(), totalXp },
    };
    tx.update(combatEncounters).set({
      data: { ...data, xpRecompensa: propostaAprovada },
      updatedAt: agora,
    }).where(eq(combatEncounters.id, encontro.id)).run();
    gravarAuditoriaNaTx(tx, req.usuario!.id, campaignId, "campanha.xp_recompensa.aprovada", {
      encontroId: encontro.id,
      propostaId: proposta.id,
      requestId,
      loteRequestId,
      totalXp,
      itens: itensAplicados,
    }, agora);
    return { tipo: "ok", totalXp, parcelas: itensAplicados } as const;
  });

  if (resultado.tipo === "falha") return erro(res, typeof resultado.status === "number" ? resultado.status : 409, typeof resultado.erro === "string" ? resultado.erro : "Erro ao processar proposta", typeof resultado.codigo === "string" ? resultado.codigo : undefined);
  if (resultado.tipo === "ok") {
    for (const item of resultado.parcelas) emitirCampanha(campaignId, "personagens:atualizados", { characterId: item.characterId });
    emitirCampanha(campaignId, "xp-recompensa:atualizada", { encontroId: req.params.encontroId, status: "aprovada", totalXp: resultado.totalXp });
  }
  return res.json({ ok: true, replay: resultado.tipo === "repetido", totalXp: resultado.totalXp, parcelas: resultado.parcelas });
});
