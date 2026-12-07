// Trabalho — board global + descoberta F6c (#411, contrato TG
// 7295866399 + caminhos definitivos 7296072821, GO Dono 7296803143).
// Montado em /api/campaigns/:campaignId/trabalho. Domínio privado:
// zero civil_registry_events, zero projeção pública, zero realtime.
// Gate router-level: membership ATIVA + role mestre|jogador
// (requirePapel); GET /candidaturas exige role='jogador' (self-scope).
import { Router, type Request, type Response } from "express";
import { and, desc, eq, inArray, ne, or, isNull, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  characters, companies, companyManagers, jobApplications, jobOpenings,
  payrollObligations,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";

const db = getDb();
export const trabalhoRouter = Router({ mergeParams: true });
trabalhoRouter.use(requireAuth);
trabalhoRouter.use(requirePapel("mestre", "jogador"));

const campanhaId = (req: Request) => req.params.campaignId as string;
const erro = (res: Response, status: number, corpo: unknown) => res.status(status).json(corpo);

type CandidaturaRow = typeof jobApplications.$inferSelect;

/** Personagens do ator nesta campanha (self-scope R1 — membership AO
 *  VIVO do personagem, adjudicação TG 7296635518). */
function personagensDoAtor(cid: string, membershipId: string) {
  return db.select({ id: characters.id, nome: characters.name })
    .from(characters)
    .where(and(eq(characters.campaignId, cid), eq(characters.membershipId, membershipId)))
    .all();
}

function inteiroQuery(raw: unknown, padrao: number, maximo: number): number | null {
  if (raw === undefined) return padrao;
  if (typeof raw !== "string" || !/^\\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 0 && n <= maximo ? n : null;
}

/** GET /vagas — board global da campanha (paths §A): só vagas
 *  'aberta' de empresas não-extintas; cada vaga projeta as candidaturas
 *  dos personagens DO ATOR (qualquer status). Zero dados de terceiros. */
trabalhoRouter.get("/vagas", (req, res) => {
  const cid = campanhaId(req);
  const membership = req.membership!;
  const limite = inteiroQuery(req.query.limite, 25, 100);
  const offset = inteiroQuery(req.query.offset, 0, 100000);
  if (limite === null || limite < 1 || offset === null) {
    erro(res, 400, { erro: "paginacao_invalida", limiteMaximo: 100 });
    return;
  }
  const meusPersonagens = personagensDoAtor(cid, membership.id);
  const meusIds = new Set(meusPersonagens.map((p) => p.id));
  const nomePorId = new Map(meusPersonagens.map((p) => [p.id, p.nome]));
  const filtros = [
    eq(jobOpenings.campaignId, cid),
    eq(jobOpenings.status, "aberta"),
    ne(companies.status, "extinto"),
  ];
  const categoria = typeof req.query.categoria === "string" ? req.query.categoria.trim() : "";
  if (categoria === "__sem_categoria__") {
    filtros.push(or(isNull(jobOpenings.category), eq(jobOpenings.category, ""))!);
  } else if (categoria) {
    filtros.push(eq(jobOpenings.category, categoria));
  }
  const where = and(...filtros);
  const [contagem] = db.select({ total: sql<number>`count(*)` })
    .from(jobOpenings).innerJoin(companies, eq(companies.id, jobOpenings.companyId))
    .where(where).all();
  const categorias = db.select({ categoria: jobOpenings.category })
    .from(jobOpenings).innerJoin(companies, eq(companies.id, jobOpenings.companyId))
    .where(and(
      eq(jobOpenings.campaignId, cid),
      eq(jobOpenings.status, "aberta"),
      ne(companies.status, "extinto"),
    ))
    .groupBy(jobOpenings.category).all().map((r) => r.categoria?.trim())
    .filter((c): c is string => !!c);

  const vagas = db.select({
    id: jobOpenings.id,
    empresaId: jobOpenings.companyId,
    empresaNome: companies.name,
    cargo: jobOpenings.cargo,
    category: jobOpenings.category,
    descricao: jobOpenings.descricao,
    salaryCents: jobOpenings.salaryCents,
    periodicidade: jobOpenings.periodicidade,
    createdAt: jobOpenings.createdAt,
  }).from(jobOpenings)
    .innerJoin(companies, eq(companies.id, jobOpenings.companyId))
    .where(where)
    .orderBy(desc(jobOpenings.createdAt), desc(jobOpenings.id))
    .limit(limite).offset(offset)
    .all();

  const candidaturas = vagas.length === 0 ? [] : db.select().from(jobApplications)
    .where(and(
      eq(jobApplications.campaignId, cid),
      inArray(jobApplications.openingId, vagas.map((v) => v.id)),
    ))
    .all().filter((c) => meusIds.has(c.characterId));

  const porVaga = new Map<string, CandidaturaRow[]>();
  for (const c of candidaturas) {
    const lista = porVaga.get(c.openingId) ?? [];
    lista.push(c);
    porVaga.set(c.openingId, lista);
  }

  res.json({
    vagas: vagas.map((v) => ({
      ...v,
      minhasCandidaturas: (porVaga.get(v.id) ?? []).map((c) => ({
        id: c.id,
        characterId: c.characterId,
        characterNome: nomePorId.get(c.characterId) ?? null,
        status: c.status,
        createdAt: c.createdAt,
      })),
    })),
    categorias,
    paginacao: {
      total: contagem?.total ?? 0,
      limite,
      offset,
      temMais: offset + vagas.length < (contagem?.total ?? 0),
    },
  });
});

/** GET /empresas — descoberta do gestor (paths §A): somente vínculos
 *  ativos em company_managers do ator. Jogador sem gestão → []. */
trabalhoRouter.get("/empresas", (req, res) => {
  const cid = campanhaId(req);
  const membership = req.membership!;
  const lista = db.select({
    id: companies.id,
    nome: companies.name,
    status: companies.status,
    papel: companyManagers.role,
  }).from(companyManagers)
    .innerJoin(companies, eq(companies.id, companyManagers.companyId))
    .where(and(
      eq(companyManagers.campaignId, cid),
      eq(companyManagers.membershipId, membership.id),
    ))
    .all();
  res.json({ empresas: lista });
});

/** GET /candidaturas — self-scope estrito (paths §A): somente
 *  candidaturas de personagens com membershipId = ator AO VIVO.
 *  Gestor NÃO usa esta rota para ver candidaturas da empresa — usa
 *  /companies/:id/candidaturas (acessoEmpresa). */
trabalhoRouter.get("/candidaturas", (req, res) => {
  const membership = req.membership!;
  if (membership.role !== "jogador") { erro(res, 403, { erro: "Sem permissão" }); return; }
  const cid = campanhaId(req);
  const meus = personagensDoAtor(cid, membership.id);
  const meusIds = meus.map((p) => p.id);
  if (meusIds.length === 0) { res.json({ candidaturas: [] }); return; }

  const rows = db.select({
    id: jobApplications.id,
    status: jobApplications.status,
    motivo: jobApplications.motivo,
    decididoEm: jobApplications.decididoEm,
    createdAt: jobApplications.createdAt,
    vagaId: jobOpenings.id,
    empresaId: jobOpenings.companyId,
    empresaNome: companies.name,
    cargo: jobOpenings.cargo,
    statusDaVaga: jobOpenings.status,
  }).from(jobApplications)
    .innerJoin(jobOpenings, eq(jobOpenings.id, jobApplications.openingId))
    .innerJoin(companies, eq(companies.id, jobOpenings.companyId))
    .where(and(
      eq(jobApplications.campaignId, cid),
      inArray(jobApplications.characterId, meusIds),
    ))
    .orderBy(desc(jobApplications.createdAt))
    .all();
  res.json({ candidaturas: rows });
});

/** GET /folha — self-scope F6d (#411): obrigações de folha dos
 *  personagens DO ATOR (membership ao vivo). O empregado vê apenas os
 *  próprios vencimentos — zero dados de colegas/empresa além do
 *  companyId necessário para contexto. */
trabalhoRouter.get("/folha", (req, res) => {
  const cid = campanhaId(req);
  const meus = personagensDoAtor(cid, req.membership!.id);
  const meusIds = meus.map((p) => p.id);
  if (meusIds.length === 0) { res.json({ obrigacoes: [] }); return; }
  const rows = db.select({
    id: payrollObligations.id,
    companyId: payrollObligations.companyId,
    periodicidade: payrollObligations.periodicidade,
    periodIndex: payrollObligations.periodIndex,
    periodStartMundoMs: payrollObligations.periodStartMundoMs,
    periodEndMundoMs: payrollObligations.periodEndMundoMs,
    amountCents: payrollObligations.amountCents,
    status: payrollObligations.status,
    paidAtMundoMs: payrollObligations.paidAtMundoMs,
    createdAt: payrollObligations.createdAt,
  }).from(payrollObligations)
    .where(and(
      eq(payrollObligations.campaignId, cid),
      inArray(payrollObligations.characterId, meusIds),
    ))
    .orderBy(desc(payrollObligations.periodIndex))
    .all();
  res.json({ obrigacoes: rows });
});
