// F5a — Motor de Procedimentos Públicos Comuns (#411, contrato TG v1.2
// `7264334383` + adendo v1.2.1 `7272511934`, GO Dono `7278526383`).
// Montado em /api/campaigns/:campaignId — paths /procedures e /pedidos.
// Catálogo `procedures` é configuração do órgão (sem trilha civil);
// todo ato de `procedure_requests` grava exatamente 1 evento
// civil_registry_events na mesma tx (7 verbos canônicos, entidade
// 'procedure_request', classificação fail-closed restrita).
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  characters, memberships, orgMembers, procedureRequests, procedures,
  publicOrgans,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";
import { personagemDoUsuario } from "../lib/civil-organs.js";
import { mandatoVigenteSql, mundoAgoraNaTx } from "../lib/relogio-mundo.js";
import {
  ErroProcedimento, abrirPedidoNaTx, anularPedidoNaTx, cancelarPedidoNaTx,
  decidirPedidoNaTx, ehRequerente, funcionarioDaProcedimento, obterPedido,
  obterProcedimento, recorrerPedidoNaTx, triagemPedidoNaTx,
  cargosAceitos,
  type PedidoRow, type ProcedimentoRow,
} from "../lib/procedimentos.js";

const db = getDb();
export const procedimentosRouter = Router({ mergeParams: true });
procedimentosRouter.use(requireAuth);

const campanhaId = (req: Request) => req.params.campaignId as string;
const erro = (res: Response, status: number, mensagem: string) => res.status(status).json({ erro: mensagem });
const isMestre = (req: Request) => req.membership?.role === "mestre";
const userId = (req: Request) => req.usuario!.id;

function mapearErro(res: Response, e: unknown) {
  if (e instanceof ErroProcedimento) return erro(res, e.status, e.codigo);
  const msg = String(e);
  if (/UNIQUE constraint failed/i.test(msg)) {
    // P3 TG 7280433714: corrida MAX+1 em protocolo ≠ pedido duplicado.
    if (/proc_req_protocolo_idx/.test(msg)) return erro(res, 409, "protocolo_conflito");
    return erro(res, 409, "pedido_em_andamento");
  }
  throw e;
}

// ---------- Catálogo: procedures (sem trilha civil — configuração) ----------

const requisitoSchema = z.object({
  campo: z.string().min(1).max(80),
  rotulo: z.string().max(160).optional(),
  restrito: z.boolean().optional(),
});

const procedureCreateSchema = z.object({
  organId: z.string().min(1),
  nome: z.string().min(2).max(200),
  tipo: z.string().min(1).max(40).default("outro"),
  descricao: z.string().max(4000).nullish(),
  requisitos: z.array(requisitoSchema).max(50).default([]),
  taxaCents: z.number().int().min(0).max(100_000_000).default(0),
  prazoDias: z.number().int().min(0).max(3650).nullish(),
  status: z.enum(["ativo", "suspenso", "extinto"]).default("ativo"),
  data: z.record(z.string(), z.unknown()).default({}),
});

const procedurePatchSchema = procedureCreateSchema.partial().omit({ organId: true });

function procedureJson(p: ProcedimentoRow) {
  return {
    id: p.id, organId: p.organId, tipo: p.tipo, nome: p.nome,
    descricao: p.descricao, requisitos: p.requisitos, taxaCents: p.taxaCents,
    prazoDias: p.prazoDias, status: p.status, data: p.data,
    createdAt: p.createdAt, updatedAt: p.updatedAt,
  };
}

procedimentosRouter.post("/procedures", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const parsed = procedureCreateSchema.safeParse(req.body);
  if (!parsed.success) return erro(res, 400, "dados_invalidos");
  const b = parsed.data;
  const [orgao] = db.select({ id: publicOrgans.id }).from(publicOrgans)
    .where(and(eq(publicOrgans.id, b.organId), eq(publicOrgans.campaignId, cid))).limit(1).all();
  if (!orgao) return erro(res, 404, "orgao_inexistente");
  const id = crypto.randomUUID();
  const agora = new Date();
  db.insert(procedures).values({
    id, campaignId: cid, organId: b.organId, tipo: b.tipo, nome: b.nome,
    descricao: b.descricao ?? null, requisitos: b.requisitos,
    taxaCents: b.taxaCents, prazoDias: b.prazoDias ?? null, status: b.status,
    data: b.data, createdAt: agora, updatedAt: agora,
  }).run();
  const p = obterProcedimento(cid, id)!;
  res.status(201).json({ procedimento: procedureJson(p) });
});

procedimentosRouter.get("/procedures", requirePapel("mestre", "jogador", "espectador"), (req, res) => {
  const cid = campanhaId(req);
  const lista = db.select().from(procedures)
    .where(eq(procedures.campaignId, cid))
    .orderBy(asc(procedures.nome)).all();
  res.json({ procedimentos: lista.map(procedureJson) });
});

procedimentosRouter.get("/procedures/:procId", requirePapel("mestre", "jogador", "espectador"), (req, res) => {
  const p = obterProcedimento(campanhaId(req), req.params.procId);
  if (!p) return erro(res, 404, "procedimento_inexistente");
  res.json({ procedimento: procedureJson(p) });
});

procedimentosRouter.patch("/procedures/:procId", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const p = obterProcedimento(cid, req.params.procId);
  if (!p) return erro(res, 404, "procedimento_inexistente");
  const parsed = procedurePatchSchema.safeParse(req.body);
  if (!parsed.success) return erro(res, 400, "dados_invalidos");
  const b = parsed.data;
  const patch: Record<string, unknown> = { updatedAt: new Date() };
  for (const k of ["nome", "tipo", "descricao", "requisitos", "taxaCents", "prazoDias", "status", "data"] as const) {
    if (b[k] !== undefined) patch[k] = b[k];
  }
  db.update(procedures).set(patch).where(eq(procedures.id, p.id)).run();
  res.json({ procedimento: procedureJson(obterProcedimento(cid, p.id)!) });
});

// ---------- Pedidos ----------

const pedidoCreateSchema = z.object({
  characterId: z.string().min(1),
  dados: z.record(z.string(), z.unknown()).default({}),
});

/** Projeção por papel (v1.2 §5): lista nunca carrega `dados`/`resultado`
 *  (sigilo); detalhe autorizado recebe o pedido integral. */
function pedidoListaJson(p: PedidoRow) {
  return {
    id: p.id, protocolo: p.protocolo, status: p.status,
    procedureId: p.procedureId, organId: p.organId, characterId: p.characterId,
    taxaStatus: p.taxaStatus, motivo: p.motivo, recursoDe: p.recursoDe,
    decididoEm: p.decididoEm, createdAt: p.createdAt,
  };
}
function pedidoDetalheJson(p: PedidoRow) {
  return { ...pedidoListaJson(p), dados: p.dados, resultado: p.resultado, taxaCents: p.taxaCents };
}

procedimentosRouter.post("/procedures/:procId/pedidos", requirePapel("mestre", "jogador"), (req, res) => {
  const cid = campanhaId(req);
  const proc = obterProcedimento(cid, req.params.procId);
  if (!proc) return erro(res, 404, "procedimento_inexistente");
  if (proc.status !== "ativo") return erro(res, 409, "procedimento_inativo");
  const [orgao] = db.select({ status: publicOrgans.status }).from(publicOrgans)
    .where(eq(publicOrgans.id, proc.organId)).limit(1).all();
  if (orgao?.status === "extinto") return erro(res, 409, "orgao_extinto");
  const parsed = pedidoCreateSchema.safeParse(req.body);
  if (!parsed.success) return erro(res, 400, "dados_invalidos");
  const { characterId, dados } = parsed.data;
  const [char] = db.select().from(characters)
    .where(and(eq(characters.id, characterId), eq(characters.campaignId, cid))).limit(1).all();
  if (!char) return erro(res, 404, "personagem_inexistente");
  // Requerente: dono do personagem; personagem NPC somente via mestre
  // (v1.1 decisão — mestre opera NPC designado, auditado por atorId).
  if (char.isNpc) {
    if (!isMestre(req)) return erro(res, 403, "sem_permissao");
  } else {
    const dono = personagemDoUsuario(cid, characterId, userId(req));
    if (!dono) return erro(res, 404, "personagem_inexistente");
  }
  try {
    const pedido = db.transaction((tx) => abrirPedidoNaTx(tx, {
      campaignId: cid,
      procedure: proc,
      character: char,
      membershipId: char.isNpc ? null : char.membershipId,
      dados,
      atorId: userId(req),
    }));
    res.status(201).json({ pedido: pedidoDetalheJson(pedido) });
  } catch (e) {
    mapearErro(res, e);
  }
});

/** GET /pedidos — escopo explícito (adjudicação Dono `7280426941`,
 *  30/11/2026 — interpretação mais restritiva, sem união implícita):
 *  - sem `escopo` ou `escopo=meus`: somente pedidos dos próprios
 *    personagens (default do jogador — nunca inclui fila do órgão);
 *  - `escopo=orgao&organId=<id>`: fila do órgão — exige org_members
 *    ativo + membership ativa do usuário e cargo ∈ cargosAceitos da
 *    procedure de cada pedido (autorização server-side por pedido;
 *    organId do cliente nunca é confiado);
 *  - mestre: visão completa da campanha (comportamento já existente);
 *  - espectador: lista vazia.
 *  A lista nunca carrega `dados`/`resultado`/`taxaCents` (sigilo §5). */
procedimentosRouter.get("/pedidos", requirePapel("mestre", "jogador", "espectador"), (req, res) => {
  const cid = campanhaId(req);
  const role = req.membership?.role;
  if (role === "espectador") return res.json({ pedidos: [] });
  if (role !== "mestre") {
    const escopo = typeof req.query.escopo === "string" ? req.query.escopo : "meus";
    if (escopo === "orgao") {
      const organId = typeof req.query.organId === "string" ? req.query.organId : "";
      if (!organId) return erro(res, 400, "dados_invalidos");
      const [orgao] = db.select({ id: publicOrgans.id }).from(publicOrgans)
        .where(and(eq(publicOrgans.id, organId), eq(publicOrgans.campaignId, cid))).limit(1).all();
      if (!orgao) return erro(res, 404, "orgao_inexistente");
      // cargos ativos do usuário neste órgão (membership ativa) —
      // F5b-B: mandato de mundo vencido não enxerga a fila do órgão.
      // Leitura em tx curta para ter mundoAgoraNaTx (relógio de mundo).
      const cargosRows = db.transaction((tx) => tx.select({ cargo: orgMembers.cargo }).from(orgMembers)
        .innerJoin(memberships, eq(orgMembers.membershipId, memberships.id))
        .where(and(
          eq(orgMembers.campaignId, cid),
          eq(orgMembers.organId, organId),
          eq(orgMembers.status, "ativo"),
          isNotNull(orgMembers.membershipId),
          eq(memberships.userId, userId(req)),
          eq(memberships.status, "ativo"),
          mandatoVigenteSql(mundoAgoraNaTx(tx, cid)),
        )).all());
      const cargosUser = new Set(
        cargosRows.map((r) => r.cargo).filter((c): c is string => typeof c === "string"),
      );
      if (!cargosUser.size) return erro(res, 403, "sem_permissao");
      // procedures do órgão → quais têm cargosAceitos ∩ cargos do usuário
      const procs = db.select({ id: procedures.id, data: procedures.data }).from(procedures)
        .where(and(eq(procedures.campaignId, cid), eq(procedures.organId, organId))).all();
      const elegiveis = new Set(
        procs.filter((p) => cargosAceitos(p as ProcedimentoRow).some((c) => cargosUser.has(c))).map((p) => p.id),
      );
      const pedidosOrgao = db.select().from(procedureRequests)
        .where(and(eq(procedureRequests.campaignId, cid), eq(procedureRequests.organId, organId)))
        .orderBy(asc(procedureRequests.createdAt)).all();
      return res.json({ pedidos: pedidosOrgao.filter((p) => elegiveis.has(p.procedureId)).map(pedidoListaJson) });
    }
    if (escopo !== "meus") return erro(res, 400, "dados_invalidos");
    // escopo=meus (default): somente pedidos dos próprios personagens
    const chars = db.select({ id: characters.id }).from(characters)
      .where(and(eq(characters.campaignId, cid), eq(characters.membershipId, req.membership!.id))).all();
    const charIds = chars.map((c) => c.id);
    if (!charIds.length) return res.json({ pedidos: [] });
    const lista = db.select().from(procedureRequests)
      .where(and(eq(procedureRequests.campaignId, cid), inArray(procedureRequests.characterId, charIds)))
      .orderBy(asc(procedureRequests.createdAt)).all();
    return res.json({ pedidos: lista.map(pedidoListaJson) });
  }
  const lista = db.select().from(procedureRequests)
    .where(eq(procedureRequests.campaignId, cid))
    .orderBy(asc(procedureRequests.createdAt)).all();
  res.json({ pedidos: lista.map(pedidoListaJson) });
});

function carregarPedidoOu404(res: Response, cid: string, pedidoId: string): PedidoRow | null {
  const p = obterPedido(cid, pedidoId);
  if (!p) erro(res, 404, "pedido_inexistente");
  return p;
}

/** Autorização de leitura do detalhe (P2 TG `7280433714` + adjudicação
 *  Dono `7280426941`): mestre | requerente | funcionário da procedure
 *  do pedido (cargo ∈ cargosAceitos — não mera membership). Qualquer
 *  outro → 404 (padrão de sigilo). */
function podeLerPedido(req: Request, cid: string, pedido: PedidoRow): boolean {
  if (isMestre(req)) return true;
  if (ehRequerente(cid, pedido, userId(req), false)) return true;
  return !!funcionarioDaProcedimento(cid, pedido, userId(req));
}

procedimentosRouter.get("/pedidos/:pedidoId", requirePapel("mestre", "jogador", "espectador"), (req, res) => {
  const cid = campanhaId(req);
  const pedido = carregarPedidoOu404(res, cid, req.params.pedidoId);
  if (!pedido) return;
  if (!podeLerPedido(req, cid, pedido)) return erro(res, 404, "pedido_inexistente");
  res.json({ pedido: pedidoDetalheJson(pedido) });
});

const triagemSchema = z.object({ acao: z.enum(["aceitar", "devolver"]) });
const decidirSchema = z.object({
  decisao: z.enum(["deferido", "indeferido"]),
  resultado: z.unknown().optional(),
  motivo: z.string().max(2000).optional(),
}).superRefine((d, ctx) => {
  // P2 L3 (adjudicação TG 7329260571, contrato 7333843506 §4):
  // indeferimento SEM motivo é anti-transparência — obrigatório.
  if (d.decisao === "indeferido" && !d.motivo?.trim()) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["motivo"],
      message: "motivo_obrigatorio_indeferido" });
  }
});
const motivoSchema = z.object({ motivo: z.string().min(1).max(2000) });
const recursoSchema = z.object({ motivo: z.string().min(1).max(2000) });

/** Gate de funcionário: cargo ∈ cargosAceitos do procedimento do
 *  pedido (ou mestre). Retorna true se autorizado. */
function autorizadoFuncionario(req: Request, cid: string, pedido: PedidoRow): boolean {
  if (isMestre(req)) return true;
  return !!funcionarioDaProcedimento(cid, pedido, userId(req));
}

function rotaAtuacao(
  handler: (req: Request, res: Response, pedido: PedidoRow) => void,
) {
  return (req: Request, res: Response) => {
    const cid = campanhaId(req);
    const pedido = obterPedido(cid, req.params.pedidoId);
    if (!pedido) return erro(res, 404, "pedido_inexistente");
    try {
      handler(req, res, pedido);
    } catch (e) {
      mapearErro(res, e);
    }
  };
}

procedimentosRouter.post("/pedidos/:pedidoId/triagem", requirePapel("mestre", "jogador"), rotaAtuacao((req, res, pedido) => {
  const cid = campanhaId(req);
  if (!autorizadoFuncionario(req, cid, pedido)) return erro(res, 403, "sem_permissao");
  const parsed = triagemSchema.safeParse(req.body);
  if (!parsed.success) return erro(res, 400, "dados_invalidos");
  const depois = db.transaction((tx) => triagemPedidoNaTx(tx, cid, pedido.id, userId(req), parsed.data.acao, isMestre(req)));
  res.json({ pedido: pedidoDetalheJson(depois) });
}));

procedimentosRouter.post("/pedidos/:pedidoId/decidir", requirePapel("mestre", "jogador"), rotaAtuacao((req, res, pedido) => {
  const cid = campanhaId(req);
  if (!autorizadoFuncionario(req, cid, pedido)) return erro(res, 403, "sem_permissao");
  const parsed = decidirSchema.safeParse(req.body);
  if (!parsed.success) return erro(res, 400, "dados_invalidos");
  const depois = db.transaction((tx) => decidirPedidoNaTx(tx, cid, pedido.id, userId(req), parsed.data, isMestre(req)));
  res.json({ pedido: pedidoDetalheJson(depois) });
}));

procedimentosRouter.post("/pedidos/:pedidoId/recurso", requirePapel("mestre", "jogador"), rotaAtuacao((req, res, pedido) => {
  const cid = campanhaId(req);
  if (!ehRequerente(cid, pedido, userId(req), isMestre(req))) return erro(res, 403, "sem_permissao");
  const parsed = recursoSchema.safeParse(req.body);
  if (!parsed.success) return erro(res, 400, "dados_invalidos");
  const proc = obterProcedimento(cid, pedido.procedureId);
  const [char] = db.select().from(characters)
    .where(and(eq(characters.id, pedido.characterId), eq(characters.campaignId, cid))).limit(1).all();
  if (!proc || !char) return erro(res, 404, "pedido_inexistente");
  const recurso = db.transaction((tx) => recorrerPedidoNaTx(tx, {
    campaignId: cid, pedidoOriginal: pedido, procedure: proc, character: char,
    membershipId: char.isNpc ? null : char.membershipId,
    motivo: parsed.data.motivo, atorId: userId(req),
  }));
  res.status(201).json({ pedido: pedidoDetalheJson(recurso) });
}));

procedimentosRouter.post("/pedidos/:pedidoId/cancelar", requirePapel("mestre", "jogador"), rotaAtuacao((req, res, pedido) => {
  const cid = campanhaId(req);
  // requerente cancela o próprio; mestre pode cancelar qualquer um
  if (!isMestre(req) && !ehRequerente(cid, pedido, userId(req), false)) return erro(res, 403, "sem_permissao");
  const depois = db.transaction((tx) => cancelarPedidoNaTx(tx, cid, pedido.id, userId(req)));
  res.json({ pedido: pedidoDetalheJson(depois) });
}));

procedimentosRouter.post("/pedidos/:pedidoId/anular", requirePapel("mestre"), rotaAtuacao((req, res, pedido) => {
  const parsed = motivoSchema.safeParse(req.body);
  if (!parsed.success) return erro(res, 400, "dados_invalidos");
  const depois = db.transaction((tx) => anularPedidoNaTx(tx, campanhaId(req), pedido.id, userId(req), parsed.data.motivo));
  res.json({ pedido: pedidoDetalheJson(depois) });
}));
