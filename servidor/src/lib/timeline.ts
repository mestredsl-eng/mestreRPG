// Timeline compartilhada da campanha (1.1.3, #411 — contrato TG
// tg-411-timeline-memoria): projeção INDEXADA das fontes verdadeiras.
// Nunca segunda fonte de verdade, nunca ingestão de audit_logs, nunca
// conteúdo copiado — só ponteiros + metadados de acesso.
// Servidor desligado = mundo congelado: nada aqui roda por timer.
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { campaignTimeline, civilRecords, civilRegistryEvents, characters } from "../db/schema.js";
import type { Tx } from "./titularidade.js";
import { registrarMemoriaNpc } from "./npc-memoria.js";

const db = getDb();

export type VisibilidadeTimeline = "publica" | "restrita" | "privada";
export type StatusCanonicoTimeline = "confirmado" | "proposto" | "mecanico";

/** Classificação canônica por tipo de evento — ponto ÚNICO de
 *  derivação; recebe SOMENTE metadados declarados pelo emissor no
 *  ponto da mutação (TG 7259841438): `situacaoRegistro` +
 *  `camposRestritosAlterados`. Nunca compara snapshots antes/depois
 *  nem infere de ausência de chave.
 *
 *  Tabela adjudicada:
 *  - civil.criar/alterar com depois='registro_pendente' → 'proposto'
 *    (edição de declaração pendente nunca a promove);
 *  - civil.validar → sempre 'confirmado' (transição formal autorizada
 *    — o marcador de domínio é o único caminho de promoção);
 *  - demais civil.* → 'confirmado';
 *  - org/território (sem situacaoRegistro) → 'confirmado';
 *  - civil.* SEM situacaoRegistro → fail-closed 'restrita' (emissor
 *    não declarou → não vai ao feed público por acidente);
 *  - visibilidade='restrita' quando proposto OU
 *    camposRestritosAlterados. */
export function classificarEventoCivil(e: {
  acao: string;
  situacaoRegistro?: { antes: string | null; depois: string | null } | null;
  camposRestritosAlterados?: boolean;
}): { statusCanonico: StatusCanonicoTimeline; visibilidade: VisibilidadeTimeline } {
  const sr = e.situacaoRegistro ?? null;
  const ehCivil = e.acao === "civil.criar" || e.acao === "civil.alterar" || e.acao === "civil.validar";
  const proposto = !!sr && sr.depois === "registro_pendente"
    && (e.acao === "civil.criar" || e.acao === "civil.alterar");
  const statusCanonico: StatusCanonicoTimeline = proposto ? "proposto" : "confirmado";
  const visibilidade: VisibilidadeTimeline =
    proposto || e.camposRestritosAlterados || (ehCivil && !sr) ? "restrita" : "publica";
  return { statusCanonico, visibilidade };
}

/** Serialização canônica (chaves ordenadas recursivamente) — usada
 *  SOMENTE pelo backfill para derivar camposRestritosAlterados de
 *  eventos persistidos (não é caminho de classificação ao vivo). */
function canon(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return `[${v.map(canon).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canon(o[k])}`).join(",")}}`;
}

/** Insere a projeção do evento-fonte na MESMA tx do evento de domínio.
 *  Idempotente por construção: UNIQUE(campaignId,fonteTipo,fonteId) +
 *  onConflictDoNothing — backfill/replay nunca duplica.
 *  Retorna o id da linha de timeline (novo ou já existente). */
export function projetarTimeline(
  tx: Tx,
  e: {
    campaignId: string;
    fonteTipo: string;
    fonteId: string;
    entidadeTipo?: string | null;
    entidadeId?: string | null;
    personagemId?: string | null;
    tempoMundo?: string | null;
    ocorridoEm?: Date | null;
    statusCanonico: StatusCanonicoTimeline;
    visibilidade: VisibilidadeTimeline;
  },
): string {
  const id = crypto.randomUUID();
  tx.insert(campaignTimeline).values({
    id,
    campaignId: e.campaignId,
    fonteTipo: e.fonteTipo,
    fonteId: e.fonteId,
    entidadeTipo: e.entidadeTipo ?? null,
    entidadeId: e.entidadeId ?? null,
    personagemId: e.personagemId ?? null,
    tempoMundo: e.tempoMundo ?? null,
    ocorridoEm: e.ocorridoEm ?? null,
    statusCanonico: e.statusCanonico,
    visibilidade: e.visibilidade,
    createdAt: new Date(),
  }).onConflictDoUpdate({
    // Replay/backfill REPARA a projeção existente (adjudicação TG
    // 7259500815 §2): ocorrido_em/entidade_*/personagem_id convergem
    // para a fonte sem duplicar linha.
    target: [campaignTimeline.campaignId, campaignTimeline.fonteTipo, campaignTimeline.fonteId],
    set: {
      entidadeTipo: e.entidadeTipo ?? null,
      entidadeId: e.entidadeId ?? null,
      personagemId: e.personagemId ?? null,
      ocorridoEm: e.ocorridoEm ?? null,
      // Classificação também converge no replay (Dono 7259707450 P2) —
      // sem tocar createdAt (instante de materialização da projeção).
      statusCanonico: e.statusCanonico,
      visibilidade: e.visibilidade,
      tempoMundo: e.tempoMundo ?? null,
    },
  }).run();
  const [row] = tx.select({ id: campaignTimeline.id }).from(campaignTimeline)
    .where(and(
      eq(campaignTimeline.campaignId, e.campaignId),
      eq(campaignTimeline.fonteTipo, e.fonteTipo),
      eq(campaignTimeline.fonteId, e.fonteId),
    )).limit(1).all();
  return row?.id ?? id;
}

/** Backfill one-shot idempotente (contrato §2 + adjudicação Dono
 *  7258444251): percorre civil_registry_events e projeta + deriva
 *  memória dos sujeitos NPC. Escopo opcional por campanha.
 *  Execução manual/administrativa — nunca em db:migrate, nunca em
 *  boot (use scripts/backfill-timeline-411.mjs). Reexecutar é
 *  seguro (UNIQUE + dedupe de memória). */
export function backfillTimelineCivil(campaignId?: string): { projetados: number; memorias: number } {
  let projetados = 0;
  let memorias = 0;
  const eventos = campaignId
    ? db.select().from(civilRegistryEvents).where(eq(civilRegistryEvents.campaignId, campaignId)).all()
    : db.select().from(civilRegistryEvents).all();
  // Situação atual dos registros civis — fallback p/ eventos cujo
  // payload persistido não carrega situacao (ex.: civil.criar de lote,
  // PATCH titular antigo). TG 7259841438 §3.
  const registros = db.select({ id: civilRecords.id, situacao: civilRecords.situacao }).from(civilRecords).all();
  const situacaoAtual = new Map(registros.map((r) => [r.id, r.situacao]));
  for (const ev of eventos) {
    db.transaction((tx) => {
      // Deriva situacaoRegistro dos payloads persistidos: depois.situacao
      // → antes.situacao (campo não tocado) → situação atual do registro.
      const antes = (ev.antes ?? {}) as Record<string, unknown>;
      const depois = (ev.depois ?? {}) as Record<string, unknown>;
      const sitAntes = typeof antes.situacao === "string" ? antes.situacao : null;
      const sitDepois = typeof depois.situacao === "string" ? depois.situacao
        : sitAntes ?? (ev.entidade === "civil_record" ? situacaoAtual.get(ev.entidadeId) ?? null : null);
      const situacaoRegistro = ev.acao.startsWith("civil.")
        ? { antes: sitAntes, depois: sitDepois }
        : null;
      const camposRestritosAlterados = canon(antes.dadosRestritos ?? null) !== canon(depois.dadosRestritos ?? null);
      const classif = classificarEventoCivil({ acao: ev.acao, situacaoRegistro, camposRestritosAlterados });
      projetarTimeline(tx, {
        campaignId: ev.campaignId,
        fonteTipo: "civil_registry_event",
        fonteId: ev.id,
        entidadeTipo: ev.entidade,
        entidadeId: ev.entidadeId,
        personagemId: ev.characterId,
        ocorridoEm: ev.createdAt,
        statusCanonico: classif.statusCanonico,
        visibilidade: classif.visibilidade,
      });
      projetados++;
      // Memória: mesmo opt-in do caminho vivo — só atos da whitelist.
      const memoria = MEMORIA_PARTICIPACAO_ACOES.has(ev.acao) ? { evidencia: "exposicao_publica" as const } : undefined;
      if (ev.characterId && memoria && registrarMemoriaDoSujeitoNpc(tx, ev.campaignId, ev.characterId, ev.acao, memoria, classif.visibilidade, "civil_registry_event", ev.id, ev.createdAt)) {
        memorias++;
      }
    });
  }
  return { projetados, memorias };
}

/** Atos em que o NPC é parte necessária — os únicos que podem gerar
 *  memória no MVP (TG 7259841438 §2). Emitter ainda precisa passar
 *  `memoria:{evidencia}` explicitamente. */
export const MEMORIA_PARTICIPACAO_ACOES = new Set(["orgao.nomear", "orgao.exonerar", "orgao.sucessao"]);

/** Regra de memória (contrato §3 + adjudicações Dono 7258444251,
 *  7259707450 P1-2 e TG 7259841438 §2): memória exige evidência
 *  DECLARADA pelo emissor (`memoria.evidencia`) + ato da whitelist +
 *  NPC aprovado + fonte pública. `characterId` prova o sujeito
 *  afetado, não conhecimento — edição administrativa de cadastro
 *  nunca memoriza. */
export function registrarMemoriaDoSujeitoNpc(
  tx: Tx,
  campaignId: string,
  characterId: string,
  acao: string,
  memoria: { evidencia: "exposicao_publica" | "participacao" },
  visibilidadeFonte: VisibilidadeTimeline,
  fonteTipo: string,
  fonteId: string,
  adquiridoEm: Date,
): boolean {
  if (!memoria || !MEMORIA_PARTICIPACAO_ACOES.has(acao)) return false;
  const [char] = tx.select({ isNpc: characters.isNpc, status: characters.status })
    .from(characters)
    .where(and(eq(characters.id, characterId), eq(characters.campaignId, campaignId)))
    .limit(1).all();
  if (!char || !char.isNpc || char.status !== "aprovada") return false;
  return registrarMemoriaNpc(tx, {
    campaignId, characterId, fonteTipo, fonteId,
    canal: "participou", confianca: "certeza", adquiridoEm,
    visibilidadeFonte,
  });
}
