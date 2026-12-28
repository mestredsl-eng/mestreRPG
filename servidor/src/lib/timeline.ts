// Timeline compartilhada da campanha (1.1.3, #411 — contrato TG
// tg-411-timeline-memoria): projeção INDEXADA das fontes verdadeiras.
// Nunca segunda fonte de verdade, nunca ingestão de audit_logs, nunca
// conteúdo copiado — só ponteiros + metadados de acesso.
// Servidor desligado = mundo congelado: nada aqui roda por timer.
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { campaignTimeline, civilRegistryEvents, characters } from "../db/schema.js";
import type { Tx } from "./titularidade.js";
import { registrarMemoriaNpc } from "./npc-memoria.js";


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
 *  - civil.* com depois desconhecido (null) → fail-closed 'restrita'
 *    (estado não reconstruível — Dono 7260059292: nunca público por
 *    inferência do estado atual);
 *  - visibilidade='restrita' quando proposto OU
 *    camposRestritosAlterados. */
/** Allowlist de verbos orgao.* com visibilidade 'publica' (atos
 *  institucionais). orgao.avaliar ausente de propósito — avaliação de
 *  desempenho é interna/restrita (contrato TG 7298291059 §3). */
const ORGAO_EVENTOS_PUBLICOS = new Set([
  "orgao.criar", "orgao.alterar", "orgao.nomear", "orgao.exonerar",
  "orgao.sucessao", "orgao.perder_sede", "orgao.promover",
  "orgao.mandato_prorrogar",
]);

/** NAV (#411, contrato TG rev3.1): verbos das famílias lugar e
 *  deslocamento conhecidos → 'publica'; qualquer outro → 'restrita'
 *  (fail-closed, mesmo padrão orgao e procedimento). */
const NAV_EVENTOS_PUBLICOS = new Set([
  "lugar.criar", "lugar.alterar", "lugar.arquivar",
  "deslocamento.criar", "deslocamento.decidir", "deslocamento.iniciar",
  "deslocamento.concluir", "deslocamento.interromper", "deslocamento.cancelar",
  "deslocamento.reposicionar",
  "deslocamento.conducao_exigir", "deslocamento.conducao_revogar",
  "deslocamento.conducao_vincular",
]);

/** F6 fiscal (#411, contrato v2 + adjudicação TG 7323963279 §3):
 *  gestão fiscal (tributo/orçamento/competência/despesa) é ATO
 *  PÚBLICO por natureza — transparência de quem opera o erário.
 *  fiscal.cobranca_* NUNCA emite evento civil (só audit_logs) — se um
 *  dia entrar, cai fora da allowlist → 'restrita' fail-closed. */
const FISCAL_EVENTOS_PUBLICOS = new Set([
  "fiscal.tributo_criar", "fiscal.orcamento_criar", "fiscal.orcamento_encerrar",
  "fiscal.competencia_alterar", "fiscal.despesa", "fiscal.despesa_estornar",
]);

/** P2 (#411, contrato TG 7333843506 §1): registro imobiliário é ato
 *  público por natureza (cartório/território) — os 4 verbos do corte
 *  são 'publica'; qualquer imovel.* futuro fora da allowlist →
 *  'restrita' fail-closed. */
const IMOVEL_EVENTOS_PUBLICOS = new Set([
  "imovel.registrar", "imovel.transferir", "imovel.locar", "imovel.desocupar",
]);
/** E1 (#286, contrato TG 7337358843 + adjudicação 7337524946):
 *  eventos comerciais de loja — perda de estoque por validade e
 *  exceção de horário (gestão justificada). Todo o resto de
 *  comercio.* fica 'restrita' fail-closed. */
const COMERCIO_EVENTOS_PUBLICOS = new Set([
  "comercio.estoque_perdido", "comercio.horario_excecao", "comercio.pedido_atendido_npc",
]);
/** D1 (#286, contrato TG 07:14): fatos veiculares de titularidade/
 *  locação são públicos (cartório/contrato); qualquer veiculo.*
 *  fora da allowlist → 'restrita' fail-closed. */
const VEICULO_EVENTOS_PUBLICOS = new Set([
  "veiculo.vendido", "veiculo.locacao_criada",
  "veiculo.locacao_devolvida", "veiculo.locacao_cancelada",
]);

/** F1 (#286): cancelamento de reserva é fato público do recurso —
 *  'publica' por allowlist; verbo reserva.* novo → 'restrita'. */
const RESERVA_EVENTOS_PUBLICOS = new Set([
  "reserva.cancelada",
]);
/** B+C (#286): produção é fato público do mundo — receita criada e
 *  job concluído são 'publica'; verbo producao.* novo → 'restrita'
 *  fail-closed. */
const PRODUCAO_EVENTOS_PUBLICOS = new Set([
  "producao.receita_criada", "producao.concluida",
]);
/** I1 (#286): interrupção/manutenção de utilidade é fato público do
 *  território — 'publica' por allowlist; verbo novo → 'restrita'. */
const INFRA_EVENTOS_PUBLICOS = new Set([
  "infraestrutura.utilidade_status",
]);
/** F9g-1 (#411): ciclo da corrida é fato público do mundo (quem
 *  pediu/aceitou é dado da campanha) — 'publica' por allowlist; a
 *  projeção `depois` já sai sanitizada da rota (sem valores). Verbo
 *  corrida.* novo → 'restrita' fail-closed. */
const CORRIDA_EVENTOS_PUBLICOS = new Set([
  "corrida.solicitada", "corrida.aceita", "corrida.a_caminho",
  "corrida.iniciada", "corrida.concluida", "corrida.cancelada",
  "corrida.disputada", "corrida.expirada", "corrida.no_show",
  "corrida.resolvida",
]);
/** C-V2 (#411): chamado de emergência é fato público do mundo —
 *  'publica' por allowlist; verbo emergencia.* novo → 'restrita'. */
const EMERGENCIA_EVENTOS_PUBLICOS = new Set([
  "emergencia.chamado", "emergencia.despachado", "emergencia.em_campo",
  "emergencia.resolvido", "emergencia.cancelado",
]);
/** C-J1 (#411): tramitação judicial pública por allowlist — verbo
 *  justica.* novo → 'restrita' fail-closed. */
const JUSTICA_EVENTOS_PUBLICOS = new Set([
  "justica.acao_aberta", "justica.audiencia", "justica.sentenca",
  "justica.cumprida", "justica.arquivada",
]);
/** C-L1+C-D1 (#411): atos legislativos e publicação do diário são
 *  fatos públicos por allowlist — verbo legislacao/diario novo
 *  → 'restrita' fail-closed. */
const LEGISLACAO_EVENTOS_PUBLICOS = new Set([
  "legislacao.proposta", "legislacao.promulgada", "legislacao.revogada",
]);
const DIARIO_EVENTOS_PUBLICOS = new Set([
  "diario.publicado",
]);
/** C-L2 (#411): ciclo da licença pública por allowlist — verbo
 *  licenca.* novo → 'restrita' fail-closed. */
const LICENCA_EVENTOS_PUBLICOS = new Set([
  "licenca.pedida", "licenca.aprovada", "licenca.negada", "licenca.revogada",
]);

export function classificarEventoCivil(e: {
  acao: string;
  situacaoRegistro?: { antes: string | null; depois: string | null } | null;
  camposRestritosAlterados?: boolean;
}): { statusCanonico: StatusCanonicoTimeline; visibilidade: VisibilidadeTimeline } {
  const sr = e.situacaoRegistro ?? null;
  // F5a fail-closed (adendo TG v1.2.1 `7272511934` §1): TODO ato
  // procedimento.* é confirmado/restrita em F5a — a allowlist de atos
  // públicos está VAZIA; promoção futura exige adjudicação por acao.
  // Sem este branch o default 'publica' vazaria protocolo civil.
  if (e.acao.startsWith("procedimento.")) {
    return { statusCanonico: "confirmado", visibilidade: "restrita" };
  }
  // F5b (#411, contrato TG 7298291059 §3 + revisão #463): classificação
  // EXPLÍCITA de todo orgao.* — allowlist pública; qualquer verbo fora
  // dela → 'restrita' (fail-closed real, não convenção de comentário:
  // verbo novo não vaza 'publica' por default). orgao.avaliar é
  // DESEMPENHO INTERNO — deliberadamente fora da allowlist.
  if (e.acao.startsWith("orgao.")) {
    const publica = ORGAO_EVENTOS_PUBLICOS.has(e.acao);
    return { statusCanonico: "confirmado", visibilidade: publica ? "publica" : "restrita" };
  }
  // NAV fail-closed: famílias lugar.*/deslocamento.* classificadas por
  // allowlist — verbo novo/desconhecido nunca vaza 'publica' por default.
  if (e.acao.startsWith("lugar.") || e.acao.startsWith("deslocamento.")) {
    return { statusCanonico: "confirmado", visibilidade: NAV_EVENTOS_PUBLICOS.has(e.acao) ? "publica" : "restrita" };
  }
  // F6 fiscal fail-closed: gestão pública por allowlist; qualquer
  // verbo fiscal.* fora dela (incl. futuros fiscal.cobranca_*) →
  // 'restrita'.
  if (e.acao.startsWith("fiscal.")) {
    return { statusCanonico: "confirmado", visibilidade: FISCAL_EVENTOS_PUBLICOS.has(e.acao) ? "publica" : "restrita" };
  }
  // P2 imóveis fail-closed: registro público por allowlist — verbo
  // imovel.* desconhecido nunca vaza 'publica' por default.
  if (e.acao.startsWith("imovel.")) {
    return { statusCanonico: "confirmado", visibilidade: IMOVEL_EVENTOS_PUBLICOS.has(e.acao) ? "publica" : "restrita" };
  }
  if (e.acao.startsWith("reserva.")) {
    return { statusCanonico: "confirmado", visibilidade: RESERVA_EVENTOS_PUBLICOS.has(e.acao) ? "publica" : "restrita" };
  }
  // B+C produção fail-closed: mesmos 2 verbos do contrato são
  // 'publica'; qualquer producao.* futuro → 'restrita'.
  if (e.acao.startsWith("producao.")) {
    return { statusCanonico: "confirmado", visibilidade: PRODUCAO_EVENTOS_PUBLICOS.has(e.acao) ? "publica" : "restrita" };
  }
  // I1 infraestrutura fail-closed: status de utilidade público por
  // allowlist — verbo desconhecido nunca vaza 'publica' por default.
  if (e.acao.startsWith("infraestrutura.")) {
    return { statusCanonico: "confirmado", visibilidade: INFRA_EVENTOS_PUBLICOS.has(e.acao) ? "publica" : "restrita" };
  }
  // E1 lojas fail-closed: perda de estoque e exceção de horário são
  // fatos comerciais públicos; verbo comercio.* desconhecido →
  // 'restrita'.
  if (e.acao.startsWith("comercio.")) {
    return { statusCanonico: "confirmado", visibilidade: COMERCIO_EVENTOS_PUBLICOS.has(e.acao) ? "publica" : "restrita" };
  }
  // D1 veículos fail-closed: venda e ciclo de locação públicos por
  // allowlist — verbo veiculo.* desconhecido → 'restrita'.
  if (e.acao.startsWith("veiculo.")) {
    return { statusCanonico: "confirmado", visibilidade: VEICULO_EVENTOS_PUBLICOS.has(e.acao) ? "publica" : "restrita" };
  }
  // F9g-1 corridas fail-closed: mesmos verbos do contrato são
  // 'publica'; qualquer corrida.* futuro → 'restrita'.
  if (e.acao.startsWith("corrida.")) {
    return { statusCanonico: "confirmado", visibilidade: CORRIDA_EVENTOS_PUBLICOS.has(e.acao) ? "publica" : "restrita" };
  }
  // C-V2 emergências fail-closed: mesmos verbos do contrato são
  // 'publica'; qualquer emergencia.* futuro → 'restrita'.
  if (e.acao.startsWith("emergencia.")) {
    return { statusCanonico: "confirmado", visibilidade: EMERGENCIA_EVENTOS_PUBLICOS.has(e.acao) ? "publica" : "restrita" };
  }
  // C-J1 justiça fail-closed: mesmos verbos do contrato são 'publica';
  // qualquer justica.* futuro → 'restrita'.
  if (e.acao.startsWith("justica.")) {
    return { statusCanonico: "confirmado", visibilidade: JUSTICA_EVENTOS_PUBLICOS.has(e.acao) ? "publica" : "restrita" };
  }
  // C-L1+C-D1 estado fail-closed: mesmos verbos do contrato são
  // 'publica'; legislacao/diario novo → 'restrita'.
  if (e.acao.startsWith("legislacao.")) {
    return { statusCanonico: "confirmado", visibilidade: LEGISLACAO_EVENTOS_PUBLICOS.has(e.acao) ? "publica" : "restrita" };
  }
  if (e.acao.startsWith("diario.")) {
    return { statusCanonico: "confirmado", visibilidade: DIARIO_EVENTOS_PUBLICOS.has(e.acao) ? "publica" : "restrita" };
  }
  // C-L2 licenças fail-closed: mesmos verbos do contrato são
  // 'publica'; licenca.* novo → 'restrita'.
  if (e.acao.startsWith("licenca.")) {
    return { statusCanonico: "confirmado", visibilidade: LICENCA_EVENTOS_PUBLICOS.has(e.acao) ? "publica" : "restrita" };
  }
  // C-B1 empréstimos fail-closed TOTAL: domínio financeiro privado —
  // todo emprestimo.* é 'restrita' mesmo nos verbos do contrato.
  if (e.acao.startsWith("emprestimo.")) {
    return { statusCanonico: "confirmado", visibilidade: "restrita" };
  }
  // C-E1 eleições fail-closed: apuração/encerramento públicos por
  // allowlist (agregado sanitizado); eleicao.* novo → 'restrita'.
  if (e.acao.startsWith("eleicao.")) {
    const publica = e.acao === "eleicao.apurada" || e.acao === "eleicao.encerrada";
    return { statusCanonico: "confirmado", visibilidade: publica ? "publica" : "restrita" };
  }
  // C-ED1 educação fail-closed: matrícula/conclusão públicos por
  // allowlist (fatos do mundo sanitizados); educacao.* novo → 'restrita'.
  if (e.acao.startsWith("educacao.")) {
    const publica = e.acao === "educacao.matricula" || e.acao === "educacao.conclusao";
    return { statusCanonico: "confirmado", visibilidade: publica ? "publica" : "restrita" };
  }
  // C-S1 segurança fail-closed: incidente/resolução públicos por
  // allowlist (sanitizados); seguranca.* novo → 'restrita'.
  if (e.acao.startsWith("seguranca.")) {
    const publica = e.acao === "seguranca.incidente" || e.acao === "seguranca.resolucao";
    return { statusCanonico: "confirmado", visibilidade: publica ? "publica" : "restrita" };
  }
  // C-DC1 defesa civil fail-closed: incidente/verba/resposta
  // públicos por allowlist; defesa.* novo → 'restrita'.
  if (e.acao.startsWith("defesa.")) {
    const publica = e.acao === "defesa.incidente" || e.acao === "defesa.verba" || e.acao === "defesa.resposta";
    return { statusCanonico: "confirmado", visibilidade: publica ? "publica" : "restrita" };
  }
  // C-T2 transporte fail-closed: rota/frete/entrega públicos por
  // allowlist; transporte.* novo → 'restrita'.
  if (e.acao.startsWith("transporte.")) {
    const publica = e.acao === "transporte.rota" || e.acao === "transporte.frete" || e.acao === "transporte.entregue";
    return { statusCanonico: "confirmado", visibilidade: publica ? "publica" : "restrita" };
  }
  // Combate C1 (#286) fail-closed: ciclo do encontro público por
  // allowlist (DEPOIS sanitizado pelo emissor); combate.* novo →
  // 'restrita'.
  if (e.acao.startsWith("combate.")) {
    const publica = e.acao === "combate.encontro" || e.acao === "combate.encerrado" || e.acao === "combate.iniciativa";
    return { statusCanonico: "confirmado", visibilidade: publica ? "publica" : "restrita" };
  }
  // N1 (#286, contrato TG 7390226907): nível de detalhe do habitante
  // NPC é decisão interna do mestre — npc.* fail-closed 'restrita'.
  if (e.acao.startsWith("npc.")) {
    return { statusCanonico: "confirmado", visibilidade: "restrita" };
  }
  // NEC-F1 (#286, contrato TG 7390227384): colapso fisiológico e
  // satisfação de necessidades são domínio privado do personagem —
  // personagem.*/necessidade.* fail-closed 'restrita'.
  if (e.acao.startsWith("personagem.") || e.acao.startsWith("necessidade.")) {
    return { statusCanonico: "confirmado", visibilidade: "restrita" };
  }
  const ehCivil = e.acao === "civil.criar" || e.acao === "civil.alterar" || e.acao === "civil.validar";
  // Estado resultante incognoscível → fail-closed total: 'proposto' +
  // 'restrita' (não é fato validado nem público — Dono 7260124908).
  const estadoDesconhecido = ehCivil && sr !== null && sr.depois == null;
  const proposto = estadoDesconhecido
    || (!!sr && sr.depois === "registro_pendente"
      && (e.acao === "civil.criar" || e.acao === "civil.alterar"));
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
  const db = getDb();
  let projetados = 0;
  let memorias = 0;
  // Reconstrução temporal da situação (Dono 7260059292 P2): eventos
  // processados em ordem cronológica determinística; a situação de cada
  // registro civil é HERDADA do stream (depois.situacao → antes.situacao
  // → última situação conhecida do mesmo registro). A situação ATUAL
  // do registro nunca é usada como verdade retroativa — evento sem
  // estado reconstruível fica fail-closed 'restrita' no classificador.
  const eventos = (campaignId
    ? db.select().from(civilRegistryEvents).where(eq(civilRegistryEvents.campaignId, campaignId)).all()
    : db.select().from(civilRegistryEvents).all()
  ).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
  // Empate temporal (TG 7259841438/Dono 7260124908): UUID não prova
  // ordem causal. Pré-passe marca (entidadeId,createdAt) com >1 evento
  // civil.* — evento legado sem situacao em antes/depois que herda
  // estado dentro de um empate é ambíguo → depois=null → 'restrita'.
  const empates = new Set<string>();
  // Tupla codificada sem ambiguidade (Dono 7260300134 §1): concatenação
  // crua colide — "ab"+"1123" === "ab1"+"123". JSON da tupla é injetivo.
  const chaveEmpate = (entidadeId: string, ms: number) => JSON.stringify([entidadeId, ms]);
  {
    const cont = new Map<string, number>();
    for (const ev of eventos) {
      if (!ev.acao.startsWith("civil.")) continue;
      const k = chaveEmpate(ev.entidadeId, ev.createdAt.getTime());
      cont.set(k, (cont.get(k) ?? 0) + 1);
    }
    for (const [k, n] of cont) if (n > 1) empates.add(k);
  }
  const situacaoConhecida = new Map<string, string>();
  for (const ev of eventos) {
    db.transaction((tx) => {
      const antes = (ev.antes ?? {}) as Record<string, unknown>;
      const depois = (ev.depois ?? {}) as Record<string, unknown>;
      const str = (v: unknown) => (typeof v === "string" ? v : null);
      let situacaoRegistro: { antes: string | null; depois: string | null } | null = null;
      if (ev.acao.startsWith("civil.")) {
        const sitAntes = ev.acao === "civil.criar"
          ? null
          : str(antes.situacao) ?? situacaoConhecida.get(ev.entidadeId) ?? null;
        // depois.situacao explícito vence; ausente = campo não tocado
        // (herda o antes). civil.criar de lote sem situação no payload:
        // origem 'npc_lote' comprova nascimento 'ativo' (Dono §).
        let sitDepois = ev.acao === "civil.criar"
          ? str(depois.situacao) ?? (depois.origem === "npc_lote" ? "ativo" : null)
          : str(depois.situacao) ?? sitAntes;
        // Evento legado 100% sem situacao (nem antes nem depois) dentro
        // de empate temporal: a ordem causal é incognoscível — forçar
        // estado desconhecido → 'restrita' (fail-closed, nunca público
        // por inferência de UUID/estado atual).
        const legadoSemSituacao = str(antes.situacao) == null && str(depois.situacao) == null;
        if (ev.acao !== "civil.criar" && legadoSemSituacao
          && empates.has(chaveEmpate(ev.entidadeId, ev.createdAt.getTime()))) {
          sitDepois = null;
        }
        if (sitDepois) situacaoConhecida.set(ev.entidadeId, sitDepois);
        situacaoRegistro = { antes: sitAntes, depois: sitDepois };
      }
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
      // Memória: evidência DECLARADA e persistida no evento-fonte
      // (TG 7271524221 §D) — evento legado sem memoria_evidencia projeta
      // timeline mas NUNCA memória (sem fabricar conhecimento retroativo).
      const memoria = MEMORIA_PARTICIPACAO_ACOES.has(ev.acao) && typeof ev.memoriaEvidencia === "string"
        ? { evidencia: ev.memoriaEvidencia }
        : undefined;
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
// F5b-A: "orgao.promover" entra no conjunto — ato institucional público
// como nomear/exonerar (contrato TG 7298291059 §3). "orgao.avaliar"
// NÃO entra: desempenho interno é 'restrita' e nunca gera memória de
// participação (não vaza existência da avaliação ao avaliado).
export const MEMORIA_PARTICIPACAO_ACOES = new Set(["orgao.nomear", "orgao.exonerar", "orgao.sucessao", "orgao.promover"]);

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
  memoria: { evidencia?: unknown } | null | undefined,
  visibilidadeFonte: VisibilidadeTimeline,
  fonteTipo: string,
  fonteId: string,
  adquiridoEm: Date,
): boolean {
  // Domínio fechado (TG 7271524221 §A): ausente/desconhecida → sem
  // memória (fail-closed). evidência decide canal+confiança:
  //   participacao       → 'participou'/'certeza' (NPC é parte do ato)
  //   exposicao_publica  → 'informado'/'provavel' (soube por exposição)
  const evidencia = memoria?.evidencia;
  const canalConfianca =
    evidencia === "participacao" ? { canal: "participou" as const, confianca: "certeza" as const }
    : evidencia === "exposicao_publica" ? { canal: "informado" as const, confianca: "provavel" as const }
    : null;
  if (!canalConfianca || !MEMORIA_PARTICIPACAO_ACOES.has(acao)) return false;
  const [char] = tx.select({ isNpc: characters.isNpc, status: characters.status })
    .from(characters)
    .where(and(eq(characters.id, characterId), eq(characters.campaignId, campaignId)))
    .limit(1).all();
  if (!char || !char.isNpc || char.status !== "aprovada") return false;
  return registrarMemoriaNpc(tx, {
    campaignId, characterId, fonteTipo, fonteId,
    ...canalConfianca, adquiridoEm,
    visibilidadeFonte,
  });
}
