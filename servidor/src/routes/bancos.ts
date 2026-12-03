// C-B1 (#411, contrato TG 7361605249): empréstimos — banco é empresa
// com data.app_banco OU override mestre (banco_company_id em dados).
// Mutuário = empresa XOR personagem com conta type='banco'. Concessão
// debita o banco e credita o mutuário na mesma tx; parcelas mensais
// de mundo no hook do relógio; quitado/vencido/perdoado por rota
// mestre. Domínio PRIVADO: eventos civis sempre 'restrita'.
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  auditLogs, bankLoans, characters, companies, companyManagers,
  financialAccounts, memberships,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";
import { pernaFolha } from "../lib/folha.js";
import { mundoAgoraNaTx } from "../lib/relogio-mundo.js";
import {
  bancoDaCampanhaNaTx, contaBancoNaTx, eventoEmprestimoNaTx,
  quitarAntecipadoNaTx, STATUS_EMPRESTIMO,
} from "../lib/bancos.js";

const db = getDb();
export const emprestimosRouter = Router({ mergeParams: true });
emprestimosRouter.use(requireAuth);

const cid = (req: Request) => req.params.campaignId as string;
const erro = (res: Response, status: number, mensagem: string) => res.status(status).json({ erro: mensagem });

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type LoanRow = typeof bankLoans.$inferSelect;

const requestIdCampo = z.string().trim().min(8).max(100).optional();

const concederSchema = z.object({
  company_id: z.string().trim().min(1).max(200).optional(),
  character_id: z.string().trim().min(1).max(200).optional(),
  conta_id: z.string().trim().min(1).max(200),
  principal_cents: z.number().int().positive().max(1_000_000_000),
  juros_bp_ao_periodo: z.number().int().min(0).max(10000).optional(),
  parcelas: z.number().int().min(1).max(360),
  banco_company_id: z.string().trim().min(1).max(200).optional(),
  requestId: requestIdCampo,
}).strict();

const perdoarSchema = z.object({
  motivo: z.string().max(500).optional(),
}).strict();

function auditNaTx(tx: Tx, actorId: string | undefined, campaignId: string, action: string, detail: unknown) {
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: actorId ?? null, campaignId,
    guildId: null, action, detail: detail ?? null, createdAt: new Date(),
  }).run();
}

function hashPartes(membershipId: string, partes: Record<string, unknown>): string {
  return createHash("sha256").update(JSON.stringify({ ator: membershipId, ...partes })).digest("hex");
}

function fail(status: number, msg: string): never {
  throw Object.assign(new Error(msg), { status });
}

function emprestimoNaTx(tx: Tx, campaignId: string, loanId: string): LoanRow {
  const l = tx.select().from(bankLoans)
    .where(and(eq(bankLoans.id, loanId), eq(bankLoans.campaignId, campaignId))).get();
  if (!l) fail(404, "emprestimo_inexistente");
  return l;
}

const emprestimoJson = (l: LoanRow) => ({
  id: l.id, companyId: l.companyId, characterId: l.characterId,
  contaId: l.contaId, lenderCompanyId: l.lenderCompanyId,
  principalCents: l.principalCents, jurosBpAoPeriodo: l.jurosBpAoPeriodo,
  parcelas: l.parcelas, pagoCents: l.pagoCents, status: l.status,
  inicioMundoMs: l.inicioMundoMs, dados: l.dados,
  createdAt: l.createdAt, updatedAt: l.updatedAt,
});

/** Gestor do banco concedente: mestre bypass; jogador precisa de
 *  company_managers no lender (escopo fechado). */
async function acessoBanco(req: Request, res: Response, lenderCompanyId: string): Promise<boolean> {
  const membership = req.membership;
  if (!membership || membership.status !== "ativo") { erro(res, 403, "sem_permissao"); return false; }
  if (membership.role === "mestre") return true;
  const [gm] = await db.select({ id: companyManagers.id }).from(companyManagers)
    .where(and(eq(companyManagers.companyId, lenderCompanyId), eq(companyManagers.membershipId, membership.id))).limit(1);
  if (!gm) { erro(res, 403, "sem_vinculo_gestor_banco"); return false; }
  return true;
}

// ----------------------------------------------------------------- ROTAS
emprestimosRouter.post("/", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = concederSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  if (!!d.company_id === !!d.character_id) return erro(res, 422, "mutuario_xor");
  // INTER P2 (7363355536): banco_company_id é override do mestre —
  // jogador não pode designar banco arbitrário (contornaria app_banco).
  if (d.banco_company_id && req.membership?.role !== "mestre") {
    return erro(res, 403, "override_mestre");
  }
  // Banco concedente (resolve antes do gate — preciso do id p/ gestor)
  const lender = db.transaction((tx) => bancoDaCampanhaNaTx(tx, campaignId, d.banco_company_id ?? null));
  if (!lender) return erro(res, 422, "banco_inexistente");
  if (!(await acessoBanco(req, res, lender.id))) return;
  const hash = d.requestId ? hashPartes(req.membership!.id, { ...d }) : null;
  try {
    const out = db.transaction((tx) => {
      if (d.requestId) {
        const ex = tx.select().from(bankLoans)
          .where(and(eq(bankLoans.campaignId, campaignId), eq(bankLoans.requestId, d.requestId!))).get();
        if (ex) {
          if (ex.payloadHash === hash) return { replay: true, loan: ex };
          fail(409, "request_divergente");
        }
      }
      // Mutuário: exatamente um; empresa/character existem na campanha.
      let mutuarioCompanyId: string | null = null;
      let mutuarioCharacterId: string | null = null;
      let mutuarioMembershipId: string | null = null;
      if (d.company_id) {
        const emp = tx.select().from(companies)
          .where(and(eq(companies.id, d.company_id), eq(companies.campaignId, campaignId))).get();
        if (!emp) fail(404, "empresa_inexistente");
        mutuarioCompanyId = emp.id;
      } else {
        const ch = tx.select().from(characters)
          .where(and(eq(characters.id, d.character_id!), eq(characters.campaignId, campaignId))).get();
        if (!ch) fail(404, "personagem_inexistente");
        // #286 (regra Dono 7394306776): patrimônio de NPC é restrito ao
        // Mestre — jogador não concede nem opera dívida de NPC.
        if (ch.isNpc && req.membership?.role !== "mestre")
          fail(403, "patrimonio_npc_somente_mestre");
        mutuarioCharacterId = ch.id;
        mutuarioMembershipId = ch.membershipId;
      }
      // TG P1 (7363253972): self_emprestimo — gestor do banco não
      // pode conceder a entidade que ELE MESMO controla (mesma
      // classe do self-dealing de veículos/lojas). Mestre isento.
      if (req.membership?.role !== "mestre") {
        const controla = mutuarioCompanyId
          ? !!tx.select({ id: companyManagers.id }).from(companyManagers)
              .where(and(eq(companyManagers.companyId, mutuarioCompanyId),
                eq(companyManagers.membershipId, req.membership!.id))).get()
          : (mutuarioMembershipId != null && !!tx.select({ id: memberships.id }).from(memberships)
              .where(and(eq(memberships.id, mutuarioMembershipId),
                eq(memberships.userId, req.usuario!.id),
                eq(memberships.status, "ativo"))).get());
        if (controla) fail(409, "self_emprestimo");
      }
      // Conta: type='banco', da campanha, pertence ao mutuário.
      const conta = tx.select().from(financialAccounts)
        .where(and(eq(financialAccounts.id, d.conta_id), eq(financialAccounts.campaignId, campaignId))).get();
      if (!conta || conta.type !== "banco") fail(422, "conta_invalida");
      const pertence = mutuarioCompanyId
        ? conta.companyId === mutuarioCompanyId
        : conta.characterId === mutuarioCharacterId;
      if (!pertence) fail(422, "conta_nao_do_mutuario");
      // Banco precisa de conta com saldo para desembolsar.
      const contaBanco = contaBancoNaTx(tx, campaignId, lender.id);
      if (!contaBanco) fail(422, "banco_sem_conta");
      if (contaBanco.balanceCents < d.principal_cents) fail(422, "saldo_insuficiente_banco");
      const mundoMs = mundoAgoraNaTx(tx, campaignId);
      const id = crypto.randomUUID();
      const agora = new Date();
      // Desembolso: banco → mutuário (mesma tx do insert).
      pernaFolha(tx, contaBanco.id, campaignId, {
        kind: "emprestimo_concessao", amountCents: -d.principal_cents,
        requestId: `${id}-deb`, description: "Concessão de empréstimo",
        counterparty: conta.id, createdBy: req.usuario!.id ?? null,
      });
      pernaFolha(tx, conta.id, campaignId, {
        kind: "emprestimo_concessao", amountCents: d.principal_cents,
        requestId: `${id}-cred`, description: "Concessão de empréstimo",
        counterparty: contaBanco.id, createdBy: req.usuario!.id ?? null,
      });
      tx.insert(bankLoans).values({
        id, campaignId,
        companyId: mutuarioCompanyId, characterId: mutuarioCharacterId,
        contaId: conta.id, lenderCompanyId: lender.id,
        principalCents: d.principal_cents,
        jurosBpAoPeriodo: d.juros_bp_ao_periodo ?? 0,
        parcelas: d.parcelas, pagoCents: 0, status: "ativo",
        inicioMundoMs: mundoMs,
        dados: { parcelas_pagas: 0, banco_company_id: lender.id },
        requestId: d.requestId ?? null, payloadHash: hash,
        createdAt: agora, updatedAt: agora,
      }).run();
      const [loan] = tx.select().from(bankLoans).where(eq(bankLoans.id, id)).all();
      eventoEmprestimoNaTx(tx, loan, "emprestimo.concedido");
      auditNaTx(tx, req.usuario!.id, campaignId, "emprestimo.concedido", {
        emprestimoId: id, principalCents: d.principal_cents, parcelas: d.parcelas,
        mutuario: mutuarioCompanyId ? `company:${mutuarioCompanyId}` : `character:${mutuarioCharacterId}`,
      });
      return { replay: false, loan };
    });
    res.status(out.replay ? 200 : 201).json({
      emprestimo: emprestimoJson(out.loan),
      ...(out.replay ? { replay: true } : {}),
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 404) return erro(res, 404, msg);
    if (s === 409) return erro(res, 409, msg);
    if (s === 422) return erro(res, 422, msg);
    throw e;
  }
});

emprestimosRouter.get("/", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  // #286: filtros de consulta para a área de dívidas — mutuário
  // (personagem/empresa) e status. Listagem segue mestre-only
  // (patrimônio de NPC e de jogadores é gestão do Mestre).
  const conds = [eq(bankLoans.campaignId, campaignId)];
  const characterId = typeof req.query.character_id === "string" ? req.query.character_id : null;
  const companyId = typeof req.query.company_id === "string" ? req.query.company_id : null;
  const status = typeof req.query.status === "string" ? req.query.status : null;
  if (characterId) conds.push(eq(bankLoans.characterId, characterId));
  if (companyId) conds.push(eq(bankLoans.companyId, companyId));
  if (status && (STATUS_EMPRESTIMO as readonly string[]).includes(status))
    conds.push(eq(bankLoans.status, status));
  const rows = db.select().from(bankLoans)
    .where(and(...conds)).all()
    .sort((a, b) => b.inicioMundoMs - a.inicioMundoMs);
  res.json({ emprestimos: rows.map(emprestimoJson) });
});

// #286: resumo de dívidas por mutuário — base da área de dívidas do
// painel do Mestre (contagem, principal e amortizado dos ativos).
emprestimosRouter.get("/resumo", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  const rows = db.select().from(bankLoans)
    .where(and(eq(bankLoans.campaignId, campaignId), eq(bankLoans.status, "ativo"))).all();
  const porMutuario = new Map<string, {
    mutuario: string; tipo: "personagem" | "empresa";
    emprestimosAtivos: number; principalCents: number; pagoCents: number;
  }>();
  for (const l of rows) {
    const chave = l.characterId ? `character:${l.characterId}` : `company:${l.companyId}`;
    const tipo = l.characterId ? "personagem" : "empresa";
    const refId = (l.characterId ?? l.companyId) as string;
    const acc = porMutuario.get(chave) ?? {
      mutuario: refId, tipo, emprestimosAtivos: 0, principalCents: 0, pagoCents: 0,
    };
    acc.emprestimosAtivos += 1;
    acc.principalCents += l.principalCents;
    acc.pagoCents += l.pagoCents;
    porMutuario.set(chave, acc);
  }
  res.json({ resumo: [...porMutuario.values()] });
});

emprestimosRouter.get("/:emprestimoId", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  const loan = db.select().from(bankLoans)
    .where(and(eq(bankLoans.id, req.params.emprestimoId), eq(bankLoans.campaignId, campaignId))).get();
  if (!loan) return erro(res, 404, "emprestimo_inexistente");
  res.json({ emprestimo: emprestimoJson(loan) });
});

emprestimosRouter.post("/:emprestimoId/quitar", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  try {
    const out = db.transaction((tx) => {
      const loan = emprestimoNaTx(tx, campaignId, req.params.emprestimoId);
      if (loan.status !== "ativo") fail(409, "emprestimo_nao_ativo");
      const lenderConta = loan.lenderCompanyId ? contaBancoNaTx(tx, campaignId, loan.lenderCompanyId) : null;
      const r = quitarAntecipadoNaTx(tx, loan, lenderConta?.id ?? null, loan.id);
      if (!r.ok) fail(422, "saldo_insuficiente_mutuario");
      const atual = tx.select().from(bankLoans).where(eq(bankLoans.id, loan.id)).get()!;
      eventoEmprestimoNaTx(tx, atual, "emprestimo.quitado");
      auditNaTx(tx, req.usuario!.id, campaignId, "emprestimo.quitado", {
        emprestimoId: loan.id, totalCents: r.totalCents,
      });
      return { loan: atual, totalCents: r.totalCents };
    });
    res.status(200).json({ emprestimo: emprestimoJson(out.loan), quitadoCents: out.totalCents });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 404) return erro(res, 404, msg);
    if (s === 409) return erro(res, 409, msg);
    if (s === 422) return erro(res, 422, msg);
    throw e;
  }
});

emprestimosRouter.post("/:emprestimoId/perdoar", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  const b = perdoarSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  try {
    const out = db.transaction((tx) => {
      const loan = emprestimoNaTx(tx, campaignId, req.params.emprestimoId);
      if (loan.status !== "ativo") fail(409, "emprestimo_nao_ativo");
      const dados = { ...(loan.dados as Record<string, unknown>), perdao_motivo: d.motivo ?? null };
      tx.update(bankLoans).set({ status: "perdoado", dados, updatedAt: new Date() })
        .where(eq(bankLoans.id, loan.id)).run();
      const atual = tx.select().from(bankLoans).where(eq(bankLoans.id, loan.id)).get()!;
      eventoEmprestimoNaTx(tx, atual, "emprestimo.perdoado");
      auditNaTx(tx, req.usuario!.id, campaignId, "emprestimo.perdoado", {
        emprestimoId: loan.id, motivo: d.motivo ?? null,
      });
      return { loan: atual };
    });
    res.status(200).json({ emprestimo: emprestimoJson(out.loan) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 404) return erro(res, 404, msg);
    if (s === 409) return erro(res, 409, msg);
    throw e;
  }
});
