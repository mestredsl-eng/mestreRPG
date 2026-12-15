// Motor de Procedimentos Públicos Comuns — F5a (#411, contrato TG
// v1.2 `7264334383` + adendo v1.2.1 `7272511934`, GO Dono `7278526383`).
//
// `procedures` = catálogo do órgão (sem trilha civil); `procedure_requests`
// = protocolo do cidadão/NPC. Trilha ÚNICA em civil_registry_events com
// os 7 verbos canônicos e entidade='procedure_request' — classificação
// fail-closed confirmado/restrita (classificarEventoCivil). Taxa registra
// pendente SEM ledger (débito/crédito suspensos até F6).
import { and, eq, inArray, isNotNull, ne, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  characters, memberships, procedureRequests, procedures, orgMembers,
} from "../db/schema.js";
import type { Tx } from "./titularidade.js";
import { registrarEventoCivil } from "./civil-organs.js";
import { mandatoVigenteSql, mundoAgoraNaTx } from "./relogio-mundo.js";

const db = getDb();

export class ErroProcedimento extends Error {
  constructor(public status: number, public codigo: string, mensagem?: string) {
    super(mensagem ?? codigo);
  }
}

export type ProcedimentoRow = typeof procedures.$inferSelect;
export type PedidoRow = typeof procedureRequests.$inferSelect;

// Status em andamento — índice parcial anti-duplicidade e "cancelável".
export const STATUS_ANDAMENTO = ["protocolo", "triagem", "em_analise", "aguardando_complemento", "recurso"] as const;
const STATUS_FINAIS = ["deferido", "indeferido", "cancelado"] as const;

/** Snapshot canônico do pedido para a trilha (v1.2 §Δ): SOMENTE shape de
 *  domínio — nunca `dados` do requerente, nunca row crua. */
export function snapshotPedido(p: PedidoRow) {
  const s: Record<string, unknown> = {
    status: p.status,
    protocolo: p.protocolo,
    procedureId: p.procedureId,
    characterId: p.characterId,
  };
  if (p.motivo != null) s.motivo = p.motivo;
  if (p.resultado != null) s.resultado = p.resultado;
  return s;
}

function eventoPedido(
  tx: Tx,
  acao: "procedimento.abrir" | "procedimento.triar" | "procedimento.devolver"
    | "procedimento.decidir" | "procedimento.recorrer" | "procedimento.cancelar"
    | "procedimento.anular",
  pedido: PedidoRow,
  organId: string,
  atorId: string | null,
  characterId: string | null,
  antes: PedidoRow | null,
  depois: PedidoRow,
) {
  registrarEventoCivil(tx, {
    campaignId: pedido.campaignId,
    organId,
    atorId,
    characterId,
    acao,
    entidade: "procedure_request",
    entidadeId: pedido.id,
    antes: antes ? snapshotPedido(antes) : null,
    depois: snapshotPedido(depois),
  });
}

/** Próximo protocolo AAAA-NNNN por (campanha, órgão, ano) — MAX+1 dentro
 *  da tx do ato (sequência nunca queima em rollback porque a tx aborta
 *  junto; concorrentes serializam no SQLite). */
export function proximoProtocoloNaTx(tx: Tx, campaignId: string, organId: string, ano: number): string {
  const rows = tx.select({ protocolo: procedureRequests.protocolo }).from(procedureRequests)
    .where(and(
      eq(procedureRequests.campaignId, campaignId),
      eq(procedureRequests.organId, organId),
      sql`substr(${procedureRequests.protocolo}, 1, 4) = ${String(ano)}`,
    )).all();
  let max = 0;
  for (const r of rows) {
    const n = Number(String(r.protocolo).split("-")[1]);
    if (Number.isInteger(n) && n > max) max = n;
  }
  return `${ano}-${String(max + 1).padStart(4, "0")}`;
}

/** Competência do funcionário (contrato v1.1 decisão 1): org_members
 *  ativo com membershipId de usuário E cargo ∈ procedures.data.cargosAceitos.
 *  cargosAceitos ausente/vazio → nenhum funcionário elegível (fail-closed). */
export function cargosAceitos(proc: ProcedimentoRow): string[] {
  const d = (proc.data ?? {}) as Record<string, unknown>;
  const c = d.cargosAceitos;
  return Array.isArray(c) ? c.filter((x): x is string => typeof x === "string") : [];
}

export function funcionarioElegivelNaTx(
  tx: Tx, campaignId: string, organId: string, proc: ProcedimentoRow,
): boolean {
  const cargos = cargosAceitos(proc);
  if (!cargos.length) return false;
  // F5b-B (#411): mandato de mundo vencido/futuro não confere poder —
  // mundo lido 1× por tx (mesmo valor para elegibilidade e designação).
  const mundo = mundoAgoraNaTx(tx, campaignId);
  const [m] = tx.select({ id: orgMembers.id }).from(orgMembers)
    .where(and(
      eq(orgMembers.campaignId, campaignId),
      eq(orgMembers.organId, organId),
      eq(orgMembers.status, "ativo"),
      isNotNull(orgMembers.membershipId),
      inArray(orgMembers.cargo, cargos),
      mandatoVigenteSql(mundo),
    )).limit(1).all();
  return !!m;
}

/** NPC designado do órgão: org_members ativo cujo personagem é isNpc
 *  e mandato de mundo vigente (F5b-B — NPC com mandato vencido não
 *  processa; pedido fica parado, fail-closed). Retorna o characterId
 *  do primeiro (ordem de inserção). */
export function npcDesignadoNaTx(tx: Tx, campaignId: string, organId: string): string | null {
  const mundo = mundoAgoraNaTx(tx, campaignId);
  const [m] = tx.select({ characterId: orgMembers.characterId }).from(orgMembers)
    .innerJoin(characters, eq(orgMembers.characterId, characters.id))
    .where(and(
      eq(orgMembers.campaignId, campaignId),
      eq(orgMembers.organId, organId),
      eq(orgMembers.status, "ativo"),
      eq(characters.isNpc, true),
      mandatoVigenteSql(mundo),
    )).limit(1).all();
  return m?.characterId ?? null;
}

export function obterPedido(cid: string, pedidoId: string): PedidoRow | null {
  const [p] = db.select().from(procedureRequests)
    .where(and(eq(procedureRequests.id, pedidoId), eq(procedureRequests.campaignId, cid)))
    .limit(1).all();
  return p ?? null;
}

export function obterProcedimento(cid: string, procId: string): ProcedimentoRow | null {
  const [p] = db.select().from(procedures)
    .where(and(eq(procedures.id, procId), eq(procedures.campaignId, cid)))
    .limit(1).all();
  return p ?? null;
}

function obterProcedimentoNaTx(tx: Tx, cid: string, procId: string): ProcedimentoRow | null {
  const [p] = tx.select().from(procedures)
    .where(and(eq(procedures.id, procId), eq(procedures.campaignId, cid)))
    .limit(1).all();
  return p ?? null;
}

/** Abre pedido na tx do caller: insert + evento abrir + decisão NPC
 *  designado quando não há funcionário elegível (mesma tx — nunca fica
 *  pedido 'protocolo' órfão de processamento). Lança ErroProcedimento
 *  em duplicidade (índice parcial) — caller mapeia p/ 409. */
export function abrirPedidoNaTx(
  tx: Tx,
  args: {
    campaignId: string;
    procedure: ProcedimentoRow;
    character: typeof characters.$inferSelect;
    membershipId: string | null;
    dados: Record<string, unknown>;
    atorId: string | null; // userId do requerente/mestre; NULL se NPC abre por conta própria (não ocorre — mestre sempre assina)
  },
): PedidoRow {
  const { campaignId, procedure, character, membershipId, dados, atorId } = args;
  const ano = new Date().getFullYear();
  const protocolo = proximoProtocoloNaTx(tx, campaignId, procedure.organId, ano);
  const taxaCents = procedure.taxaCents;
  const id = crypto.randomUUID();
  const agora = new Date();
  const pedido: PedidoRow = {
    id,
    campaignId,
    procedureId: procedure.id,
    organId: procedure.organId,
    characterId: character.id,
    membershipId,
    status: "protocolo",
    protocolo,
    dados,
    resultado: null,
    taxaCents,
    taxaStatus: taxaCents > 0 ? "pendente" : "isenta",
    decididoPor: null,
    decididoEm: null,
    motivo: null,
    recursoDe: null,
    createdAt: agora,
    updatedAt: agora,
  };
  tx.insert(procedureRequests).values(pedido).run();
  eventoPedido(tx, "procedimento.abrir", pedido, procedure.organId, atorId, character.id, null, pedido);

  // NPC designado (contrato v1.1 §3): posto sem funcionário elegível →
  // o NPC do órgão processa por regra determinística — NUNCA julgamento.
  // Requisitos preenchidos + taxa paga(=0 em F5a) → deferido; senão
  // indeferido com motivo. Atos gravam character_id do NPC + ator_id NULL.
  if (!funcionarioElegivelNaTx(tx, campaignId, procedure.organId, procedure)) {
    const npcId = npcDesignadoNaTx(tx, campaignId, procedure.organId);
    if (npcId) processarComoNpcNaTx(tx, pedido, procedure, npcId);
  }
  return obterPedidoNaTx(tx, campaignId, id) ?? pedido;
}

function obterPedidoNaTx(tx: Tx, campaignId: string, id: string): PedidoRow | null {
  const [p] = tx.select().from(procedureRequests)
    .where(and(eq(procedureRequests.id, id), eq(procedureRequests.campaignId, campaignId)))
    .limit(1).all();
  return p ?? null;
}

/** Regra determinística do NPC designado (v1.1 §3): deferido sse todos
 *  os requisitos declarados estão preenchidos em `dados` E a taxa está
 *  paga — em F5a taxa>0 nunca é paga (sem ledger), logo taxaCents>0 →
 *  indeferido 'taxa_pendente'. Sem LLM, sem narrativa. */
function processarComoNpcNaTx(tx: Tx, pedido: PedidoRow, procedure: ProcedimentoRow, npcId: string) {
  const reqs = Array.isArray(procedure.requisitos) ? procedure.requisitos as { campo?: string }[] : [];
  const dados = (pedido.dados ?? {}) as Record<string, unknown>;
  const requisitosOk = reqs.every((r) => typeof r?.campo === "string" && dados[r.campo] != null && dados[r.campo] !== "");
  const taxaOk = procedure.taxaCents === 0;

  // triagem determinística → em_analise
  const triado: PedidoRow = { ...pedido, status: "em_analise", updatedAt: new Date() };
  tx.update(procedureRequests).set({ status: "em_analise", updatedAt: triado.updatedAt })
    .where(eq(procedureRequests.id, pedido.id)).run();
  eventoPedido(tx, "procedimento.triar", triado, procedure.organId, null, npcId, pedido, triado);

  // decisão determinística
  const deferido = requisitosOk && taxaOk;
  const decidido: PedidoRow = {
    ...triado,
    status: deferido ? "deferido" : "indeferido",
    resultado: deferido ? { documento: `AUTO-${triado.protocolo}`, origem: "npc_designado" } : null,
    motivo: deferido ? null : (!requisitosOk ? "requisitos_pendentes" : "taxa_pendente"),
    decididoEm: new Date(),
    updatedAt: new Date(),
  };
  tx.update(procedureRequests).set({
    status: decidido.status,
    resultado: decidido.resultado,
    motivo: decidido.motivo,
    decididoEm: decidido.decididoEm,
    updatedAt: decidido.updatedAt,
  }).where(eq(procedureRequests.id, pedido.id)).run();
  eventoPedido(tx, "procedimento.decidir", decidido, procedure.organId, null, npcId, triado, decidido);
}

function carregarPedidoTx(tx: Tx, cid: string, pedidoId: string): PedidoRow {
  const p = obterPedidoNaTx(tx, cid, pedidoId);
  if (!p) throw new ErroProcedimento(404, "pedido_inexistente");
  return p;
}

function atualizarPedidoTx(tx: Tx, antes: PedidoRow, patch: Partial<PedidoRow>): PedidoRow {
  const depois: PedidoRow = { ...antes, ...patch, updatedAt: new Date() };
  tx.update(procedureRequests).set(patch).where(eq(procedureRequests.id, antes.id)).run();
  return depois;
}

/** Variante NaTx (F5b-B §4 TOCTOU): a MESMA checagem de poder,
 *  revalidada dentro da tx de escrita/leitura — o relógio de mundo é
 *  lido na tx, então vencimento entre pre-check e commit nega o ato. */
export function funcionarioDaProcedimentoNaTx(
  tx: Tx, cid: string, pedido: PedidoRow, userId: string,
): { membershipId: string } | null {
  const proc = obterProcedimentoNaTx(tx, cid, pedido.procedureId);
  if (!proc) return null;
  const cargos = cargosAceitos(proc);
  if (!cargos.length) return null;
  const mundo = mundoAgoraNaTx(tx, cid);
  const [m] = tx.select({ membershipId: orgMembers.membershipId }).from(orgMembers)
    .innerJoin(memberships, eq(orgMembers.membershipId, memberships.id))
    .where(and(
      eq(orgMembers.campaignId, cid),
      eq(orgMembers.organId, pedido.organId),
      eq(orgMembers.status, "ativo"),
      isNotNull(orgMembers.membershipId),
      inArray(orgMembers.cargo, cargos),
      eq(memberships.userId, userId),
      eq(memberships.status, "ativo"),
      mandatoVigenteSql(mundo),
    )).limit(1).all();
  return m?.membershipId ? { membershipId: m.membershipId } : null;
}

/** Funcionário autorizado a operar o pedido: org_members ativo do órgão
 *  do pedido com membershipId do usuário E cargo ∈ cargosAceitos da
 *  procedure E mandato de mundo vigente (F5b-B). Sem cargo → 403. */
export function funcionarioDaProcedimento(
  cid: string, pedido: PedidoRow, userId: string,
): { membershipId: string } | null {
  return db.transaction((tx) => funcionarioDaProcedimentoNaTx(tx, cid, pedido, userId));
}

/** Requerente do pedido: personagem pertence ao usuário (membership
 *  ativa dona do personagem) — NPC requerente só via mestre. */
export function ehRequerente(
  cid: string, pedido: PedidoRow, userId: string, isMestre: boolean,
): boolean {
  const [c] = db.select({ isNpc: characters.isNpc, membershipId: characters.membershipId })
    .from(characters).where(and(eq(characters.id, pedido.characterId), eq(characters.campaignId, cid))).limit(1).all();
  if (!c) return false;
  if (c.isNpc) return isMestre;
  const [m] = db.select({ id: memberships.id }).from(memberships)
    .where(and(eq(memberships.id, c.membershipId), eq(memberships.userId, userId), eq(memberships.status, "ativo"))).limit(1).all();
  return !!m;
}

// ---------- Atos (cada um: tx do caller + exatamente 1 evento) ----------

export function triagemPedidoNaTx(
  tx: Tx, cid: string, pedidoId: string, userId: string,
  acao: "aceitar" | "devolver", isMestre = false,
): PedidoRow {
  const antes = carregarPedidoTx(tx, cid, pedidoId);
  // F5b-B §4 TOCTOU: poder de funcionário revalidado DENTRO da tx de
  // escrita — mandato pode vencer entre o pre-check da rota e o commit
  // (relógio avança na mesma janela). Mestre é isento.
  if (!isMestre && !funcionarioDaProcedimentoNaTx(tx, cid, antes, userId)) {
    throw new ErroProcedimento(403, "sem_permissao");
  }
  // triagem/devolução operam qualquer pedido em andamento — inclui
  // 'recurso' (sub-instância passa pelo mesmo fluxo, FILHO §Indeferido).
  if (!(STATUS_ANDAMENTO as readonly string[]).includes(antes.status)) {
    throw new ErroProcedimento(409, "status_invalido", `triagem não permitida em '${antes.status}'`);
  }
  const novoStatus = acao === "aceitar" ? "em_analise" : "aguardando_complemento";
  const depois = atualizarPedidoTx(tx, antes, { status: novoStatus });
  eventoPedido(tx, acao === "aceitar" ? "procedimento.triar" : "procedimento.devolver",
    depois, antes.organId, userId, antes.characterId, antes, depois);
  return depois;
}

export function decidirPedidoNaTx(
  tx: Tx, cid: string, pedidoId: string, userId: string | null,
  args: { decisao: "deferido" | "indeferido"; resultado?: unknown; motivo?: string },
  isMestre = false,
): PedidoRow {
  const antes = carregarPedidoTx(tx, cid, pedidoId);
  // F5b-B §4 TOCTOU: mesma revalidação dentro da tx — vencimento do
  // mandato entre pre-check e commit nega a decisão. Mestre é isento.
  if (!isMestre && userId && !funcionarioDaProcedimentoNaTx(tx, cid, antes, userId)) {
    throw new ErroProcedimento(403, "sem_permissao");
  }
  if ((STATUS_FINAIS as readonly string[]).includes(antes.status)) {
    throw new ErroProcedimento(409, "status_invalido", `decisão não permitida em '${antes.status}'`);
  }
  const deferido = args.decisao === "deferido";
  const patch: Partial<PedidoRow> = {
    status: args.decisao,
    resultado: (args.resultado ?? null) as PedidoRow["resultado"],
    motivo: args.motivo ?? null,
    decididoPor: userId,
    decididoEm: new Date(),
  };
  const depois = atualizarPedidoTx(tx, antes, patch);
  eventoPedido(tx, "procedimento.decidir", depois, antes.organId, userId, antes.characterId, antes, depois);
  return depois;
}

/** Recurso = sub-instância ligada (v1.2: recursoDe). Só de 'indeferido',
 *  só pelo requerente. Novo pedido 'recurso' com protocolo próprio. */
export function recorrerPedidoNaTx(
  tx: Tx,
  args: {
    campaignId: string;
    pedidoOriginal: PedidoRow;
    procedure: ProcedimentoRow;
    character: typeof characters.$inferSelect;
    membershipId: string | null;
    motivo: string;
    atorId: string | null;
  },
): PedidoRow {
  const { campaignId, pedidoOriginal, procedure, character, membershipId, motivo, atorId } = args;
  if (pedidoOriginal.status !== "indeferido") {
    throw new ErroProcedimento(409, "status_invalido", "recurso só de pedido indeferido");
  }
  const ano = new Date().getFullYear();
  const protocolo = proximoProtocoloNaTx(tx, campaignId, procedure.organId, ano);
  const agora = new Date();
  const recurso: PedidoRow = {
    ...pedidoOriginal,
    id: crypto.randomUUID(),
    procedureId: procedure.id,
    status: "recurso",
    protocolo,
    dados: pedidoOriginal.dados,
    resultado: null,
    taxaStatus: pedidoOriginal.taxaCents > 0 ? "pendente" : "isenta",
    decididoPor: null,
    decididoEm: null,
    motivo,
    recursoDe: pedidoOriginal.id,
    createdAt: agora,
    updatedAt: agora,
  };
  tx.insert(procedureRequests).values(recurso).run();
  // entidadeId = id do RECURSO (v1.2 §Δ); snapshot.characterId = requerente.
  eventoPedido(tx, "procedimento.recorrer", recurso, procedure.organId, atorId, character.id, null, recurso);
  // NPC designado também processa o recurso quando posto vago.
  if (!funcionarioElegivelNaTx(tx, campaignId, procedure.organId, procedure)) {
    const npcId = npcDesignadoNaTx(tx, campaignId, procedure.organId);
    if (npcId) processarComoNpcNaTx(tx, recurso, procedure, npcId);
  }
  return obterPedidoNaTx(tx, campaignId, recurso.id) ?? recurso;
}

export function cancelarPedidoNaTx(
  tx: Tx, cid: string, pedidoId: string, userId: string | null,
): PedidoRow {
  const antes = carregarPedidoTx(tx, cid, pedidoId);
  if (!(STATUS_ANDAMENTO as readonly string[]).includes(antes.status)) {
    throw new ErroProcedimento(409, "status_invalido", `cancelamento não permitido em '${antes.status}'`);
  }
  const depois = atualizarPedidoTx(tx, antes, { status: "cancelado" });
  eventoPedido(tx, "procedimento.cancelar", depois, antes.organId, userId, antes.characterId, antes, depois);
  return depois;
}

/** Anulação = exceção do mestre sobre decisão (v1.1 §3): reverte
 *  deferido/indeferido de volta a em_analise, sempre com motivo —
 *  auditada via evento procedimento.anular. */
export function anularPedidoNaTx(
  tx: Tx, cid: string, pedidoId: string, userId: string, motivo: string,
): PedidoRow {
  const antes = carregarPedidoTx(tx, cid, pedidoId);
  if (antes.status !== "deferido" && antes.status !== "indeferido") {
    throw new ErroProcedimento(409, "status_invalido", "anulação só sobre decisão (deferido/indeferido)");
  }
  // P3 INTER 7280620738: anular devolve o pedido a 'em_analise' — se um
  // pedido mais novo do mesmo par já está em andamento, o índice parcial
  // UNIQUE explodiria com 409 enganoso. Pré-checa e devolve código de
  // domínio antes do update.
  const [irmao] = tx.select({ id: procedureRequests.id }).from(procedureRequests)
    .where(and(
      eq(procedureRequests.campaignId, cid),
      eq(procedureRequests.procedureId, antes.procedureId),
      eq(procedureRequests.characterId, antes.characterId),
      ne(procedureRequests.id, antes.id),
      inArray(procedureRequests.status, [...STATUS_ANDAMENTO]),
    )).limit(1).all();
  if (irmao) {
    throw new ErroProcedimento(409, "anulacao_bloqueada_por_pedido_aberto",
      "existe pedido mais novo em andamento para o mesmo procedimento/personagem");
  }
  const depois = atualizarPedidoTx(tx, antes, {
    status: "em_analise",
    motivo,
    decididoPor: null,
    decididoEm: null,
  });
  eventoPedido(tx, "procedimento.anular", depois, antes.organId, userId, antes.characterId, antes, depois);
  return depois;
}
