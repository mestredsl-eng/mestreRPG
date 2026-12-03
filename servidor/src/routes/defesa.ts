// C-DC1 (#411, contrato contratos-iii): defesa civil + fundo de
// emergência — desastres por território (gatilho V1: só mestre;
// emergency_calls tipo 'desastre' já existe para a resposta em
// massa); verbas/doações na conta 'fundo_emergencia' do território;
// custo rateado na encerramento. Eventos defesa.* públicos
// sanitizados. Idempotência requestId+payloadHash.
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  auditLogs, characters, companies, disasters, financialAccounts,
  memberships, moneyTransactions, territories, worldPlaces,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";
import { registrarEventoCivil } from "../lib/civil-organs.js";
import { mundoAgoraNaTx } from "../lib/relogio-mundo.js";
import {
  contaCorrentePersonagemNaTx, pernaFolha,
} from "../lib/folha.js";
import {
  erarioTerritorioNaTx, fundoEmergenciaNaTx, INTENSIDADES_DESASTRE,
  materializarDesastresNaTx, proximaTransicaoDesastre, ratearCustoDesastreNaTx,
  respostaDesastreNaTx, TIPOS_DESASTRE,
} from "../lib/defesa.js";

const db = getDb();
export const defesaRouter = Router({ mergeParams: true });
defesaRouter.use(requireAuth);

const cid = (req: Request) => req.params.campaignId as string;
const erro = (res: Response, status: number, mensagem: string) => res.status(status).json({ erro: mensagem });
const isMestre = (req: Request) => req.membership?.role === "mestre";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type DbLike = Tx | typeof db;
type DisasterRow = typeof disasters.$inferSelect;

const requestIdCampo = z.string().trim().min(8).max(100).optional();

const desastreSchema = z.object({
  territory_id: z.string().trim().min(1).max(200),
  tipo: z.enum(TIPOS_DESASTRE),
  intensidade: z.enum(INTENSIDADES_DESASTRE).optional(),
  status: z.enum(["monitoramento", "ativo"]).optional(),
  inicio_mundo_ms: z.number().int().positive().optional(),
  fim_mundo_ms: z.number().int().positive().optional(),
  affected_places: z.array(z.union([
    z.string().trim().min(1).max(200),
    z.object({ place_id: z.string().trim().min(1).max(200), severidade: z.string().max(50).optional() }).strict(),
  ])).max(500).optional(),
  custo_cents: z.number().int().min(0).max(1_000_000_000).optional(),
  requestId: requestIdCampo,
}).strict();

const verboSchema = z.object({
  motivo: z.string().max(500).optional(),
}).strict();

const doacaoSchema = z.object({
  amount_cents: z.number().int().min(1).max(1_000_000_000),
  // origem do doador: conta_id explícita OU character_id OU company_id
  conta_id: z.string().trim().min(1).max(200).optional(),
  character_id: z.string().trim().min(1).max(200).optional(),
  company_id: z.string().trim().min(1).max(200).optional(),
  descricao: z.string().max(500).optional(),
  requestId: requestIdCampo,
}).strict();

const verbaSchema = z.object({
  amount_cents: z.number().int().min(1).max(1_000_000_000),
  descricao: z.string().max(500).optional(),
  requestId: requestIdCampo,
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

/** Evento civil PÚBLICO sanitizado — sem custos/descrição interna. */
function eventoDefesa(tx: Tx, campaignId: string, acao: string, desastre: DisasterRow) {
  registrarEventoCivil(tx, {
    campaignId,
    acao: acao as never,
    entidade: "disaster" as never,
    entidadeId: desastre.id,
    antes: null,
    depois: {
      status: desastre.status, tipo: desastre.tipo,
      intensidade: desastre.intensidade, territoryId: desastre.territoryId,
    },
  });
}

function desastrePublicoJson(d: DisasterRow) {
  return {
    id: d.id, territoryId: d.territoryId, tipo: d.tipo,
    intensidade: d.intensidade, status: d.status,
    inicioMundoMs: d.inicioMundoMs, fimMundoMs: d.fimMundoMs,
    affectedPlaces: d.affectedPlaces, custoCents: d.custoCents,
    createdAt: d.createdAt, updatedAt: d.updatedAt,
  };
}

function desastreNaTx(tx: Tx, campaignId: string, desastreId: string): DisasterRow {
  const d = tx.select().from(disasters)
    .where(and(eq(disasters.id, desastreId), eq(disasters.campaignId, campaignId))).get();
  if (!d) fail(404, "desastre_inexistente");
  return d;
}

function territorioNaTx(tx: Tx, campaignId: string, territoryId: string) {
  const t = tx.select().from(territories)
    .where(and(eq(territories.id, territoryId), eq(territories.campaignId, campaignId))).get();
  if (!t) fail(404, "territorio_inexistente");
  return t;
}

function sincronizar(tx: Tx, campaignId: string, mundoMs: number) {
  materializarDesastresNaTx(tx, campaignId, mundoMs);
}

// ------------------------------------------------------------ DESASTRES
// Leitura pública: fatos do mundo (status/tipo/território/affected).
defesaRouter.get("/desastres", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const territoryId = typeof req.query.territory_id === "string" ? req.query.territory_id : null;
  const rows = db.select().from(disasters).where(eq(disasters.campaignId, campaignId)).all()
    .filter((d) => !territoryId || d.territoryId === territoryId)
    .sort((a, b) => b.inicioMundoMs - a.inicioMundoMs);
  res.json({ desastres: rows.map(desastrePublicoJson) });
});

defesaRouter.get("/desastres/:desastreId", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  try {
    const out = db.transaction((tx) => {
      const d = desastreNaTx(tx, campaignId, req.params.desastreId);
      sincronizar(tx, campaignId, mundoAgoraNaTx(tx, campaignId));
      return { desastre: tx.select().from(disasters).where(eq(disasters.id, d.id)).get() ?? d };
    });
    res.json({ desastre: desastrePublicoJson(out.desastre) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404) return erro(res, 404, (e as Error).message);
    throw e;
  }
});

// Criação: mestre-only (V1 — gatilho manual; emergency_calls tipo
// 'desastre' cobre a resposta, não a criação do desastre).
defesaRouter.post("/desastres", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  const b = desastreSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  if (d.fim_mundo_ms != null && d.inicio_mundo_ms != null && d.fim_mundo_ms <= d.inicio_mundo_ms) {
    return erro(res, 422, "janela_invalida");
  }
  const hash = d.requestId ? hashPartes(req.membership!.id, { ...d }) : null;
  try {
    const out = db.transaction((tx) => {
      territorioNaTx(tx, campaignId, d.territory_id);
      if (d.requestId) {
        const ex = tx.select().from(disasters)
          .where(and(eq(disasters.campaignId, campaignId), eq(disasters.requestId, d.requestId!))).get();
        if (ex) {
          if (ex.payloadHash === hash) return { replay: true, desastre: ex };
          fail(409, "request_divergente");
        }
      }
      // affected_places: normaliza strings/objetos → [{place_id}];
      // valida existência na campanha (place arquivado é aceito —
      // desastre atinge ruína também).
      const afetados = (d.affected_places ?? []).map((a) =>
        typeof a === "string" ? { place_id: a } : { place_id: a.place_id, ...(a.severidade ? { severidade: a.severidade } : {}) });
      const ids = afetados.map((a) => a.place_id);
      if (ids.length) {
        const places = tx.select({ id: worldPlaces.id }).from(worldPlaces)
          .where(and(eq(worldPlaces.campaignId, campaignId))).all();
        const ok = new Set(places.map((p) => p.id));
        const invalidos = ids.filter((id) => !ok.has(id));
        if (invalidos.length) fail(422, `place_invalido:${invalidos[0]}`);
      }
      const mundoMs = mundoAgoraNaTx(tx, campaignId);
      const id = crypto.randomUUID();
      const agora = new Date();
      tx.insert(disasters).values({
        id, campaignId, territoryId: d.territory_id,
        tipo: d.tipo, intensidade: d.intensidade ?? "moderada",
        status: d.status ?? "ativo",
        inicioMundoMs: d.inicio_mundo_ms ?? mundoMs,
        fimMundoMs: d.fim_mundo_ms ?? null,
        affectedPlaces: afetados,
        custoCents: d.custo_cents ?? null,
        requestId: d.requestId ?? null, payloadHash: hash,
        data: {}, createdAt: agora, updatedAt: agora,
      }).run();
      const [desastre] = tx.select().from(disasters).where(eq(disasters.id, id)).all();
      eventoDefesa(tx, campaignId, "defesa.incidente", desastre);
      auditNaTx(tx, req.usuario!.id, campaignId, "defesa.desastre_criado", {
        desastreId: id, tipo: d.tipo, territoryId: d.territory_id, status: desastre.status,
      });
      return { replay: false, desastre };
    });
    res.status(out.replay ? 200 : 201).json({
      desastre: desastrePublicoJson(out.desastre),
      ...(out.replay ? { replay: true } : {}),
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 404) return erro(res, 404, msg.split(":")[0]);
    if (s === 409) return erro(res, 409, msg);
    if (s === 422) return erro(res, 422, msg);
    throw e;
  }
});

// Resposta em massa: emergency_calls tipo 'desastre' nos lugares
// afetados (ou todo o território). Idempotente por requestId.
defesaRouter.post("/desastres/:desastreId/resposta", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  const b = verboSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  try {
    const out = db.transaction((tx) => {
      const desastre = desastreNaTx(tx, campaignId, req.params.desastreId);
      if (desastre.status === "encerrado") fail(409, "desastre_encerrado");
      const mundoMs = mundoAgoraNaTx(tx, campaignId);
      const r = respostaDesastreNaTx(tx, desastre, mundoMs);
      const atual = tx.select().from(disasters).where(eq(disasters.id, desastre.id)).get()!;
      eventoDefesa(tx, campaignId, "defesa.resposta", atual);
      auditNaTx(tx, req.usuario!.id, campaignId, "defesa.resposta", {
        desastreId: desastre.id, criadas: r.criadas, puladas: r.puladas,
      });
      return { desastre: atual, ...r };
    });
    res.status(200).json({
      desastre: desastrePublicoJson(out.desastre),
      chamadasCriadas: out.criadas, chamadasPuladas: out.puladas,
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 404) return erro(res, 404, msg);
    if (s === 409) return erro(res, 409, msg);
    throw e;
  }
});


// Verbo genérico de transição: ativar|conter|encerrar (mestre).
defesaRouter.post("/desastres/:desastreId/:verbo", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  const verbo = req.params.verbo;
  if (!["ativar", "conter", "encerrar"].includes(verbo)) return erro(res, 404, "verbo_inexistente");
  const b = verboSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  try {
    const out = db.transaction((tx) => {
      const desastre = desastreNaTx(tx, campaignId, req.params.desastreId);
      const alvo = proximaTransicaoDesastre(desastre.status, verbo);
      if (!alvo) fail(409, "transicao_invalida");
      const mundoMs = mundoAgoraNaTx(tx, campaignId);
      tx.update(disasters).set({
        status: alvo,
        fimMundoMs: alvo === "encerrado" ? (desastre.fimMundoMs ?? mundoMs) : desastre.fimMundoMs,
        updatedAt: new Date(),
      }).where(eq(disasters.id, desastre.id)).run();
      const atual = tx.select().from(disasters).where(eq(disasters.id, desastre.id)).get()!;
      if (alvo === "encerrado") ratearCustoDesastreNaTx(tx, atual, req.usuario!.id ?? null);
      const final = tx.select().from(disasters).where(eq(disasters.id, desastre.id)).get()!;
      eventoDefesa(tx, campaignId, "defesa.incidente", final);
      auditNaTx(tx, req.usuario!.id, campaignId, `defesa.desastre_${verbo}`, {
        desastreId: desastre.id, de: desastre.status, para: alvo, motivo: d.motivo ?? null,
      });
      return { desastre: final };
    });
    res.status(200).json({ desastre: desastrePublicoJson(out.desastre) });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 404) return erro(res, 404, msg);
    if (s === 409) return erro(res, 409, msg);
    throw e;
  }
});

// ------------------------------------------------------------ FUNDOS
// GET fundo do território: conta + saldo (público — transparência).
defesaRouter.get("/fundos/:territoryId", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const terr = db.select().from(territories)
    .where(and(eq(territories.id, req.params.territoryId), eq(territories.campaignId, campaignId))).get();
  if (!terr) return erro(res, 404, "territorio_inexistente");
  const fundo = db.select().from(financialAccounts).where(and(
    eq(financialAccounts.campaignId, campaignId),
    eq(financialAccounts.territoryId, terr.id),
    eq(financialAccounts.type, "fundo_emergencia"),
  )).get();
  res.json({
    fundo: fundo ? {
      accountId: fundo.id, territoryId: terr.id, territoryNome: terr.nome,
      balanceCents: fundo.balanceCents, currency: fundo.currency,
    } : { accountId: null, territoryId: terr.id, territoryNome: terr.nome, balanceCents: 0 },
  });
});

/** Resolve a conta do doador: conta_id explícita (deve pertencer à
 *  campanha), character_id (conta corrente on-demand) ou company_id
 *  (conta única da empresa). Jogador não-mestre só doa pela própria
 *  conta de personagem. */
function contaDoadorNaTx(
  tx: Tx, campaignId: string, d: z.infer<typeof doacaoSchema>, userId: string, ehMestre: boolean,
): { contaId: string } | "sem_conta" | "conta_ambigua" | "proibido" {
  if (d.conta_id) {
    const conta = tx.select().from(financialAccounts)
      .where(and(eq(financialAccounts.id, d.conta_id), eq(financialAccounts.campaignId, campaignId))).get();
    if (!conta) return "proibido";
    if (!ehMestre) {
      // não-mestre: conta precisa ser de personagem seu
      if (!conta.characterId) return "proibido";
      const ch = tx.select({ membershipId: characters.membershipId }).from(characters)
        .where(and(eq(characters.id, conta.characterId), eq(characters.campaignId, campaignId))).get();
      if (!ch?.membershipId) return "proibido";
      const mem = tx.select({ userId: memberships.userId, status: memberships.status }).from(memberships)
        .where(eq(memberships.id, ch.membershipId)).get();
      if (mem?.userId !== userId || mem.status !== "ativo") return "proibido";
    }
    return { contaId: conta.id };
  }
  if (d.character_id) {
    if (!ehMestre) {
      const meus = tx.select({ id: characters.id }).from(characters)
        .innerJoin(memberships, eq(characters.membershipId, memberships.id))
        .where(and(
          eq(characters.campaignId, campaignId),
          eq(memberships.userId, userId),
          eq(memberships.status, "ativo"),
        )).all().map((c) => c.id);
      if (!meus.includes(d.character_id)) return "proibido";
    }
    const conta = contaCorrentePersonagemNaTx(tx, campaignId, d.character_id);
    if (typeof conta === "string") return conta;
    return { contaId: conta.id };
  }
  if (d.company_id) {
    if (!ehMestre) return "proibido";
    const emp = tx.select({ id: companies.id }).from(companies)
      .where(and(eq(companies.id, d.company_id), eq(companies.campaignId, campaignId))).get();
    if (!emp) return "sem_conta";
    const contas = tx.select().from(financialAccounts).where(and(
      eq(financialAccounts.campaignId, campaignId), eq(financialAccounts.companyId, d.company_id),
    )).all();
    if (!contas.length) return "sem_conta";
    if (contas.length > 1) return "conta_ambigua";
    return { contaId: contas[0].id };
  }
  return "sem_conta";
}

// Doação: doador→fundo. Qualquer autenticado (autorização por conta).
defesaRouter.post("/fundos/:territoryId/doacoes", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = doacaoSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  const ehMestre = isMestre(req);
  const hash = d.requestId ? hashPartes(req.membership!.id, { ...d }) : null;
  const origens = [d.conta_id, d.character_id, d.company_id].filter(Boolean).length;
  if (origens !== 1) return erro(res, 422, "origem_obrigatoria");
  try {
    const out = db.transaction((tx) => {
      const terr = territorioNaTx(tx, campaignId, req.params.territoryId);
      if (d.requestId) {
        // replay via money_transactions requestId determinístico
        const ex = tx.select({ id: moneyTransactions.id }).from(moneyTransactions)
          .where(and(eq(moneyTransactions.campaignId, campaignId), eq(moneyTransactions.requestId, `doacao:${d.requestId}:debito`))).get();
        if (ex) return { replay: true };
      }
      const doador = contaDoadorNaTx(tx, campaignId, d, req.usuario!.id, ehMestre);
      if (doador === "proibido") fail(403, "conta_nao_eh_sua");
      if (doador === "sem_conta") fail(422, "doador_sem_conta");
      if (doador === "conta_ambigua") fail(422, "conta_ambigua");
      const contaDoador = tx.select().from(financialAccounts).where(eq(financialAccounts.id, doador.contaId)).get()!;
      if (contaDoador.balanceCents < d.amount_cents) fail(422, "saldo_insuficiente");
      const fundo = fundoEmergenciaNaTx(tx, campaignId, terr.id);
      const base = d.requestId ? `doacao:${d.requestId}` : `doacao:${crypto.randomUUID()}`;
      pernaFolha(tx, contaDoador.id, campaignId, {
        kind: "defesa_doacao", amountCents: -d.amount_cents,
        requestId: `${base}:debito`, counterparty: fundo.id,
        description: d.descricao ?? "Doação ao fundo de emergência",
        createdBy: req.usuario!.id,
      });
      pernaFolha(tx, fundo.id, campaignId, {
        kind: "defesa_doacao", amountCents: d.amount_cents,
        requestId: `${base}:credito`, counterparty: contaDoador.id,
        description: d.descricao ?? "Doação ao fundo de emergência",
        createdBy: req.usuario!.id,
      });
      // defesa.verba pública sanitizada — entidade territory (o
      // fundo é da cidade, não do desastre).
      registrarEventoCivil(tx, {
        campaignId, acao: "defesa.verba", entidade: "territory" as never,
        entidadeId: terr.id, antes: null,
        depois: { tipo: "doacao", territoryId: terr.id, amountCents: d.amount_cents },
      });
      auditNaTx(tx, req.usuario!.id, campaignId, "defesa.doacao", {
        territoryId: terr.id, doadorContaId: contaDoador.id,
        fundoAccountId: fundo.id, amountCents: d.amount_cents,
      });
      return { replay: false, fundo };
    });
    res.status(out.replay ? 200 : 201).json({
      doacao: { registrada: true, ...(out.replay ? { replay: true } : {}) },
      fundo: { accountId: out.fundo?.id ?? null, balanceCents: out.fundo?.balanceCents ?? null },
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    const msg = (e as Error).message;
    if (s === 404) return erro(res, 404, msg);
    if (s === 403) return erro(res, 403, msg);
    if (s === 409) return erro(res, 409, msg);
    if (s === 422) return erro(res, 422, msg);
    throw e;
  }
});

// Verba: fundo→erário do território (despesa de socorro autorizada
// pelo mestre). Sem fundo → 422; saldo insuficiente → 422.
defesaRouter.post("/fundos/:territoryId/verbas", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  const b = verbaSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  const hash = d.requestId ? hashPartes(req.membership!.id, { ...d }) : null;
  void hash;
  try {
    const out = db.transaction((tx) => {
      const terr = territorioNaTx(tx, campaignId, req.params.territoryId);
      if (d.requestId) {
        const ex = tx.select({ id: moneyTransactions.id }).from(moneyTransactions)
          .where(and(eq(moneyTransactions.campaignId, campaignId), eq(moneyTransactions.requestId, `verba:${d.requestId}:debito`))).get();
        if (ex) return { replay: true };
      }
      const fundo = tx.select().from(financialAccounts).where(and(
        eq(financialAccounts.campaignId, campaignId),
        eq(financialAccounts.territoryId, terr.id),
        eq(financialAccounts.type, "fundo_emergencia"),
      )).get();
      if (!fundo) fail(422, "fundo_inexistente");
      if (fundo.balanceCents < d.amount_cents) fail(422, "saldo_insuficiente");
      const erario = erarioTerritorioNaTx(tx, campaignId, terr.id);
      const base = d.requestId ? `verba:${d.requestId}` : `verba:${crypto.randomUUID()}`;
      pernaFolha(tx, fundo.id, campaignId, {
        kind: "defesa_verba", amountCents: -d.amount_cents,
        requestId: `${base}:debito`, counterparty: erario.id,
        description: d.descricao ?? "Verba de socorro",
        createdBy: req.usuario!.id,
      });
      pernaFolha(tx, erario.id, campaignId, {
        kind: "defesa_verba", amountCents: d.amount_cents,
        requestId: `${base}:credito`, counterparty: fundo.id,
        description: d.descricao ?? "Verba de socorro",
        createdBy: req.usuario!.id,
      });
      registrarEventoCivil(tx, {
        campaignId, acao: "defesa.verba", entidade: "territory" as never,
        entidadeId: terr.id, antes: null,
        depois: { tipo: "verba", territoryId: terr.id, amountCents: d.amount_cents },
      });
      auditNaTx(tx, req.usuario!.id, campaignId, "defesa.verba", {
        territoryId: terr.id, fundoAccountId: fundo.id,
        erarioAccountId: erario.id, amountCents: d.amount_cents,
      });
      return { replay: false, fundo };
    });
    res.status(out.replay ? 200 : 201).json({
      verba: { registrada: true, ...(out.replay ? { replay: true } : {}) },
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
