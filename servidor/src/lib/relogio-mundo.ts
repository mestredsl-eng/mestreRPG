// Relógio lógico de mundo por campanha (contrato TG 7271009273 v2,
// spec TG 7271559136, vereditos Dono 7270363828 + 7270710997, #411):
//
// `campaign_relogio_mundo` é a única fonte de tempo de mundo.
//   mundoAgoraNaTx = acumulado_ms + (vivo ? agora_wall − segmento_inicio : 0)
// O segmento vivo é DERIVADO, nunca somado — não existe tick de acúmulo.
//
// Regras do contrato:
//  - Fechamento EXATO nas txs que mutam as entradas do predicado
//    mundo-vivo (campaigns.status, sessions.status, criação de sessão):
//    fechar ANTES da mutação (acumula o segmento aberto até `agora` da
//    própria tx — zero drift), mutar, reabrir DEPOIS recomputando o
//    predicado (verdadeiro → segmento novo em `agora`; falso → congela).
//  - Heartbeat do sweep 60s: vivo → só confirma (não move inicio);
//    congelado → reavalia predicado e inicia segmento se ficou vivo por
//    via não instrumentada (subconta o trecho ambíguo — conservador).
//  - Boot: linhas vivo=1 creditam SOMENTE até o último heartbeat
//    confirmado — o intervalo [heartbeat→boot] inclui a morte do
//    processo e NUNCA é creditado (perda ≤ intervalo do heartbeat,
//    sempre para o lado conservador). Predicado reavaliado no boot.
//  - Campanha sem linha de relógio (importada) → inicializa no primeiro
//    heartbeat/transição com acumulado=0 (subconta, nunca inventa).
//
// Colunas de tempo de mundo são ms inteiros puros (não timestamp_ms):
// acumulado/em_mundo são tempo de MUNDO; heartbeat/atualizado/segmento
// são wall-clock ms.
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  auditLogs, campaignRelogioMundo, campaigns, internetPatrocinios,
  orgMembers, relogioComandos,
} from "../db/schema.js";
import { mundoVivoAtivoNaTx } from "./mundo-vivo.js";
import type { Tx } from "./titularidade.js";

const db = getDb();

export const DIA_MUNDO_MS = 24 * 60 * 60 * 1000;
export const HORA_MUNDO_MS = 60 * 60 * 1000;
export const TETO_AVANCO_MS = 30 * DIA_MUNDO_MS;

/** CONTRATO FASE-TEMPO (TG #522): fase dia/noite canônica do mundo.
 *  `horaMundo` = hora 0–23 do ciclo de 24h de mundo (hora 0 = 00:00).
 *  Noite = 20:00–06:00 (horas {20..23,0..5}); Dia = 06:00–20:00.
 *  Fonte única — UI e regras de espécie consomem esta função; nunca
 *  derivar fase por Date.now() nem offset paralelo. */
export function horaMundo(mundoAgora: number): number {
  const ms = ((mundoAgora % DIA_MUNDO_MS) + DIA_MUNDO_MS) % DIA_MUNDO_MS;
  return Math.floor(ms / HORA_MUNDO_MS);
}

export type FaseTemporalMundo = "diurno" | "noturno";
const INICIO_DIA = 6;
const INICIO_NOITE = 20;

export function faseTemporalMundo(mundoAgora: number): FaseTemporalMundo {
  const h = horaMundo(mundoAgora);
  return h >= INICIO_DIA && h < INICIO_NOITE ? "diurno" : "noturno";
}

/** Janela da próxima noite (a noite em curso não pode contar como a próxima). */
export function proximaNoiteMundo(mundoMs: number) {
  const hoje = Math.floor(mundoMs / DIA_MUNDO_MS) * DIA_MUNDO_MS;
  const hojeInicio = hoje + INICIO_NOITE * HORA_MUNDO_MS;
  return noiteMundo(mundoMs < hojeInicio ? hojeInicio : hojeInicio + DIA_MUNDO_MS);
}

export function noiteMundo(inicio: number) {
  return { inicio, fim: inicio + DIA_MUNDO_MS - (INICIO_NOITE - INICIO_DIA) * HORA_MUNDO_MS };
}

/** Predicado SQL de mandato de mundo VIGENTE em org_members (F5b-B
 *  #411, adendo TG relógio `7298478019`): NULL/NULL = sem recorte
 *  temporal → vigente (não-regressão V7); início no futuro ou fim já
 *  alcançado (fim <= mundo — contrato: vencido quando fim <= agora)
 *  → fora. `mundoMs` é tempo de MUNDO (mundoAgoraNaTx), nunca wall. */
export function mandatoVigenteSql(mundoMs: number) {
  return sql`(${orgMembers.mandatoInicioMundoMs} IS NULL OR ${orgMembers.mandatoInicioMundoMs} <= ${mundoMs})
    AND (${orgMembers.mandatoFimMundoMs} IS NULL OR ${orgMembers.mandatoFimMundoMs} > ${mundoMs})`;
}

/** Mandato de mundo ENCERRADO (fim alcançado) — flag derivada de
 *  projeção; não esconde o vínculo, só o marca (decisão δ1 §3d). */
export function mandatoEncerradoSql(mundoMs: number) {
  return sql`${orgMembers.mandatoFimMundoMs} IS NOT NULL AND ${orgMembers.mandatoFimMundoMs} <= ${mundoMs}`;
}

type LinhaRelogio = typeof campaignRelogioMundo.$inferSelect;

function linhaNaTx(tx: Tx, cid: string): LinhaRelogio | undefined {
  return tx.select().from(campaignRelogioMundo)
    .where(eq(campaignRelogioMundo.campaignId, cid)).limit(1).all()[0];
}

function gravarNaTx(tx: Tx, cid: string, valores: Partial<LinhaRelogio>, agoraMs: number): void {
  const atual = linhaNaTx(tx, cid);
  if (atual) {
    tx.update(campaignRelogioMundo).set({ ...valores, atualizadoEm: agoraMs })
      .where(eq(campaignRelogioMundo.campaignId, cid)).run();
  } else {
    tx.insert(campaignRelogioMundo).values({
      campaignId: cid,
      acumuladoMs: valores.acumuladoMs ?? 0,
      segmentoInicioMs: valores.segmentoInicioMs ?? null,
      vivo: valores.vivo ?? false,
      heartbeatMs: valores.heartbeatMs ?? 0,
      atualizadoEm: agoraMs,
    }).run();
  }
}

/** Tempo de mundo acumulado da campanha (ms). Sem linha → 0
 *  (fail-closed: relógio zerado, nada amadurece). */
export function mundoAgoraNaTx(tx: Tx, cid: string, agoraMs = Date.now()): number {
  const r = linhaNaTx(tx, cid);
  if (!r) return 0;
  const seg = r.vivo && r.segmentoInicioMs != null
    ? Math.max(0, agoraMs - r.segmentoInicioMs)
    : 0;
  return r.acumuladoMs + seg;
}

/** Passo 1 do fechamento exato: credita o segmento aberto até `agora`
 *  da tx e ancora o início do próximo segmento em `agora` — leituras
 *  intermediárias dentro da mesma tx veem o valor congelado correto. */
export function fecharIntervaloVivoNaTx(tx: Tx, cid: string, agoraMs = Date.now()): void {
  const r = linhaNaTx(tx, cid);
  if (!r || !r.vivo || r.segmentoInicioMs == null) return;
  const delta = Math.max(0, agoraMs - r.segmentoInicioMs);
  tx.update(campaignRelogioMundo).set({
    acumuladoMs: r.acumuladoMs + delta,
    segmentoInicioMs: agoraMs,
    atualizadoEm: agoraMs,
  }).where(eq(campaignRelogioMundo.campaignId, cid)).run();
}

/** Passo 3 do fechamento: DEPOIS da mutação das entradas do predicado,
 *  reavalia mundoVivoAtivoNaTx e fixa segmento/vivo. */
function reabrirIntervaloVivoNaTx(tx: Tx, cid: string, agoraMs: number): void {
  const pred = mundoVivoAtivoNaTx(tx, cid);
  const r = linhaNaTx(tx, cid);
  gravarNaTx(tx, cid, {
    acumuladoMs: r?.acumuladoMs ?? 0,
    segmentoInicioMs: pred ? agoraMs : null,
    vivo: pred,
    heartbeatMs: r?.heartbeatMs ?? 0,
  }, agoraMs);
}

/** Atalho para txs que mudam o predicado (spec §2
 *  transicionarPredicadoNaTx): fecha → muta → reabre. */
export function transicionarPredicadoNaTx(tx: Tx, cid: string, mutar: () => void, agoraMs = Date.now()): void {
  fecharIntervaloVivoNaTx(tx, cid, agoraMs);
  mutar();
  reabrirIntervaloVivoNaTx(tx, cid, agoraMs);
}

/** Heartbeat por campanha dentro de tx (spec §2): vivo → só confirma
 *  (heartbeat_ms=agora, NÃO move segmento_inicio); congelado/ausente →
 *  reavalia predicado e inicia segmento em `agora` se verdadeiro
 *  (subconta o trecho ambíguo — conservador). Garante linha para
 *  campanhas importadas (acumulado=0 — subconta, nunca inventa). */
export function heartbeatRelogioNaTx(tx: Tx, cid: string, agoraMs = Date.now()): void {
  const r = linhaNaTx(tx, cid);
  if (r?.vivo) {
    tx.update(campaignRelogioMundo).set({ heartbeatMs: agoraMs, atualizadoEm: agoraMs })
      .where(eq(campaignRelogioMundo.campaignId, cid)).run();
    return;
  }
  const pred = mundoVivoAtivoNaTx(tx, cid);
  gravarNaTx(tx, cid, {
    acumuladoMs: r?.acumuladoMs ?? 0,
    segmentoInicioMs: pred ? agoraMs : null,
    vivo: pred,
    heartbeatMs: agoraMs,
  }, agoraMs);
}

/** Varredura global leve do sweep 60s (spec §3 permite "global leve"):
 *  uma tx por campanha — uma ruim não derruba as demais. */
export async function sincronizarRelogioMundo(): Promise<void> {
  const agora = Date.now();
  const todas = await db.select({ id: campaigns.id }).from(campaigns);
  for (const { id: cid } of todas) {
    try {
      db.transaction((tx) => heartbeatRelogioNaTx(tx, cid, agora));
    } catch { /* uma campanha ruim não derruba o sweep das demais */ }
  }
}

/** Boot/restart (spec §2 reancorarBoot): para cada linha vivo=1 credita
 *  SOMENTE até o último heartbeat confirmado — [heartbeat→boot] inclui
 *  a morte do processo e nunca é creditado. Reavalia o predicado:
 *  verdadeiro → segmento novo do zero em `agora`; falso → vivo=0.
 *  Linhas ausentes: nada (nascem no primeiro heartbeat). */
export async function reancorarBoot(): Promise<void> {
  const agora = Date.now();
  const linhas = await db.select().from(campaignRelogioMundo)
    .where(eq(campaignRelogioMundo.vivo, true));
  for (const r of linhas) {
    try {
      db.transaction((tx) => {
        const credito = r.segmentoInicioMs != null
          ? Math.max(0, r.heartbeatMs - r.segmentoInicioMs)
          : 0;
        const pred = mundoVivoAtivoNaTx(tx, r.campaignId);
        tx.update(campaignRelogioMundo).set({
          acumuladoMs: r.acumuladoMs + credito,
          vivo: pred,
          segmentoInicioMs: pred ? agora : null,
          heartbeatMs: pred ? agora : r.heartbeatMs,
          atualizadoEm: agora,
        }).where(eq(campaignRelogioMundo.campaignId, r.campaignId)).run();
      });
    } catch { /* segue para a próxima campanha */ }
  }
}

export type AvancoRelogio =
  | { replay: true; resultado: Record<string, unknown> }
  | { replay: false; mundoAntes: number; mundoDepois: number };

/** Avanço manual do tempo de mundo dentro de tx (spec §2/§6):
 *  gate mundoVivoAtivoNaTx (senão lança "mundo_inativo" → 409);
 *  idempotência por (campaignId,comandoId) — conflito devolve o
 *  resultado reconstruído das colunas gravadas, nunca reaplica;
 *  acumulado += duracaoMs; audit relogio.avancar na mesma tx.
 *  NÃO reativa pausa/concluída nem é tick automático. */
export function avancarTempoNaTx(
  tx: Tx, cid: string, duracaoMs: number, comandoId: string, atorId: string | null,
  tipo: string = "periodo", agoraMs = Date.now(),
): AvancoRelogio {
  const [cmd] = tx.select().from(relogioComandos)
    .where(and(eq(relogioComandos.campaignId, cid), eq(relogioComandos.comandoId, comandoId)))
    .limit(1).all();
  if (cmd) {
    return {
      replay: true,
      resultado: {
        ok: true, mundoAntes: cmd.mundoAntesMs, mundoDepois: cmd.mundoDepoisMs,
        duracaoMs: cmd.duracaoMs, replay: false,
      },
    };
  }
  if (!mundoVivoAtivoNaTx(tx, cid)) throw new Error("mundo_inativo");

  const mundoAntes = mundoAgoraNaTx(tx, cid, agoraMs);
  const [linha] = tx.select().from(campaignRelogioMundo)
    .where(eq(campaignRelogioMundo.campaignId, cid)).limit(1).all();
  if (linha) {
    tx.update(campaignRelogioMundo).set({
      acumuladoMs: linha.acumuladoMs + duracaoMs, atualizadoEm: agoraMs,
    }).where(eq(campaignRelogioMundo.campaignId, cid)).run();
  } else {
    // Sem linha mas predicado vivo (campanha importada): abre o segmento
    // já — o trecho anterior é subcontado (conservador), nunca inventado.
    tx.insert(campaignRelogioMundo).values({
      campaignId: cid, acumuladoMs: duracaoMs,
      segmentoInicioMs: agoraMs, vivo: true, heartbeatMs: agoraMs, atualizadoEm: agoraMs,
    }).run();
  }
  const mundoDepois = mundoAntes + duracaoMs;
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: atorId, campaignId: cid, guildId: null,
    action: "relogio.avancar",
    detail: {
      ator: atorId, comandoId, mundo_antes: mundoAntes, mundo_depois: mundoDepois,
      duracao_ms: duracaoMs,
    },
    createdAt: new Date(agoraMs),
  }).run();
  tx.insert(relogioComandos).values({
    campaignId: cid, comandoId, tipo,
    duracaoMs, mundoAntesMs: mundoAntes, mundoDepoisMs: mundoDepois,
    atorId, createdAt: new Date(agoraMs),
  }).run();
  return { replay: false, mundoAntes, mundoDepois };
}

function auditMigracaoNaTx(tx: Tx, cid: string, acordoId: string, motivo: string, agora: Date): void {
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(),
    actorId: null,
    campaignId: cid,
    guildId: null,
    action: "patrocinio.migracao_data_alvo_pendente",
    detail: { acordoId, motivo },
    createdAt: agora,
  }).run();
}

/** Migração conservadora dos acordos `data_alvo` aceitos pré-relógio
 *  (contrato §3 + spec §5): sem trilha histórica confiável de janelas de
 *  elegibilidade, vencidos NO CORTE nunca viram dívida presumida.
 *   - restante_wall > 0 → em_mundo_ms = mundo_corte + restante_wall
 *   - restante_wall <= 0 ou `em` inválido → 'revisao_pendente'
 *     (nunca liquida sozinho; auditado para decisão explícita)
 * Idempotente: em_mundo_ms ou migracao_estado preenchidos → skip.
 * Executada no boot (antes de aceitar tráfego) e reexecutável via
 * scripts/migrar-data-alvo-mundo.mjs para verificação operacional. */
export async function migrarAcordosDataAlvo(): Promise<{ migrados: number; pendentes: number }> {
  const agoraWall = Date.now();
  const alvos = await db.select().from(internetPatrocinios).where(and(
    eq(internetPatrocinios.condicaoTipo, "data_alvo"),
    eq(internetPatrocinios.estado, "aceito"),
    // colunas novas podem não existir em bancos pré-0062 — a migração
    // SQL roda antes no fluxo normal; guarda extra para bancos de teste
    // que subam o código sem migrate completo.
  ));
  let migrados = 0, pendentes = 0;
  const agora = new Date(agoraWall);
  for (const a of alvos) {
    if (a.emMundoMs != null || a.migracaoEstado != null) continue;
    const c = a.condicaoJson as { em?: unknown } | null;
    const alvoWall = typeof c?.em === "string" ? Date.parse(c.em) : NaN;
    const restante = Number.isFinite(alvoWall) ? alvoWall - agoraWall : NaN;
    db.transaction((tx) => {
      // relê dentro da tx — corrida com aceite/sweep não migra estado
      // que mudou desde a seleção
      const [fresco] = tx.select().from(internetPatrocinios)
        .where(eq(internetPatrocinios.id, a.id)).limit(1).all();
      if (!fresco || fresco.condicaoTipo !== "data_alvo" || fresco.estado !== "aceito"
        || fresco.emMundoMs != null || fresco.migracaoEstado != null) return;
      if (!Number.isFinite(restante) || restante <= 0) {
        tx.update(internetPatrocinios).set({
          migracaoEstado: "revisao_pendente", updatedAt: agora,
        }).where(eq(internetPatrocinios.id, a.id)).run();
        auditMigracaoNaTx(tx, a.campaignId, a.id,
          Number.isFinite(restante) ? "vencido_no_corte" : "em_invalido", agora);
        pendentes++;
      } else {
        const corte = mundoAgoraNaTx(tx, a.campaignId, agoraWall);
        tx.update(internetPatrocinios).set({
          emMundoMs: corte + restante, migracaoEstado: "ok", updatedAt: agora,
        }).where(eq(internetPatrocinios.id, a.id)).run();
        migrados++;
      }
    });
  }
  return { migrados, pendentes };
}
