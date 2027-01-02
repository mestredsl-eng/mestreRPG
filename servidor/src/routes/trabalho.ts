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

function inteiroQuery(raw: unknown, padrao: number, maximo: number): number | null {
  if (raw === undefined) return padrao;
  if (typeof raw !== "string" || !/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 0 && n <= maximo ? n : null;
}

function lerPaginacao(req: Request, res: Response) {
  const limite = inteiroQuery(req.query.limite, 50, 100);
  const offset = inteiroQuery(req.query.offset, 0, 100000);
  if (limite === null || limite < 1 || offset === null) {
    erro(res, 400, { erro: "paginacao_invalida", limiteMaximo: 100 });
    return null;
  }
  return { limite, offset };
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

  // O escopo do ator é aplicado no SQL; não materializar candidaturas
  // de terceiros para descartá-las em memória.
  const candidaturas = vagas.length === 0 ? [] : db.select({
    id: jobApplications.id,
    openingId: jobApplications.openingId,
    characterId: jobApplications.characterId,
    characterNome: characters.name,
    status: jobApplications.status,
    createdAt: jobApplications.createdAt,
  }).from(jobApplications)
    .innerJoin(characters, eq(characters.id, jobApplications.characterId))
    .where(and(
      eq(jobApplications.campaignId, cid),
      eq(characters.campaignId, cid),
      eq(characters.membershipId, membership.id),
      inArray(jobApplications.openingId, vagas.map((v) => v.id)),
    ))
    .all();

  const porVaga = new Map<string, (typeof candidaturas)[number][]>();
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
        characterNome: c.characterNome,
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
  const filtro = and(
    eq(companyManagers.campaignId, cid),
    eq(companyManagers.membershipId, membership.id),
  );

  // Sem query string, mantém compatibilidade com clientes antigos.
  if (req.query.limite === undefined && req.query.offset === undefined) {
    const lista = db.select({
      id: companies.id,
      nome: companies.name,
      status: companies.status,
      papel: companyManagers.role,
    }).from(companyManagers)
      .innerJoin(companies, eq(companies.id, companyManagers.companyId))
      .where(filtro)
      .all();
    res.json({ empresas: lista });
    return;
  }

  const pagina = lerPaginacao(req, res);
  if (!pagina) return;
  const [contagem] = db.select({ total: sql<number>`count(*)` })
    .from(companyManagers)
    .innerJoin(companies, eq(companies.id, companyManagers.companyId))
    .where(filtro)
    .all();
  const lista = db.select({
    id: companies.id,
    nome: companies.name,
    status: companies.status,
    papel: companyManagers.role,
  }).from(companyManagers)
    .innerJoin(companies, eq(companies.id, companyManagers.companyId))
    .where(filtro)
    .orderBy(companies.name, companies.id)
    .limit(pagina.limite).offset(pagina.offset)
    .all();
  const total = contagem?.total ?? 0;
  res.json({
    empresas: lista,
    paginacao: {
      total, limite: pagina.limite, offset: pagina.offset,
      temMais: pagina.offset + lista.length < total,
    },
  });
});

/** GET /candidaturas — self-scope estrito e paginação limitada.
 *  Gestor usa /companies/:id/candidaturas (acessoEmpresa). */
trabalhoRouter.get("/candidaturas", (req, res) => {
  const membership = req.membership!;
  if (membership.role !== "jogador") { erro(res, 403, { erro: "Sem permissão" }); return; }
  const pagina = lerPaginacao(req, res);
  if (!pagina) return;
  const cid = campanhaId(req);
  const filtro = and(
    eq(jobApplications.campaignId, cid),
    eq(characters.campaignId, cid),
    eq(characters.membershipId, membership.id),
  );
  const [contagem] = db.select({ total: sql<number>`count(*)` })
    .from(jobApplications)
    .innerJoin(characters, eq(characters.id, jobApplications.characterId))
    .where(filtro)
    .all();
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
    .innerJoin(characters, eq(characters.id, jobApplications.characterId))
    .innerJoin(jobOpenings, eq(jobOpenings.id, jobApplications.openingId))
    .innerJoin(companies, eq(companies.id, jobOpenings.companyId))
    .where(filtro)
    .orderBy(desc(jobApplications.createdAt), desc(jobApplications.id))
    .limit(pagina.limite).offset(pagina.offset)
    .all();
  const total = contagem?.total ?? 0;
  res.json({
    candidaturas: rows,
    paginacao: {
      total, limite: pagina.limite, offset: pagina.offset,
      temMais: pagina.offset + rows.length < total,
    },
  });
});

/** GET /folha — self-scope F6d (#411), com paginação limitada.
 *  O empregado vê apenas os próprios vencimentos. */
trabalhoRouter.get("/folha", (req, res) => {
  const pagina = lerPaginacao(req, res);
  if (!pagina) return;
  const cid = campanhaId(req);
  const membershipId = req.membership!.id;
  const filtro = and(
    eq(payrollObligations.campaignId, cid),
    eq(characters.campaignId, cid),
    eq(characters.membershipId, membershipId),
  );
  const [contagem] = db.select({ total: sql<number>`count(*)` })
    .from(payrollObligations)
    .innerJoin(characters, eq(characters.id, payrollObligations.characterId))
    .where(filtro)
    .all();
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
    .innerJoin(characters, eq(characters.id, payrollObligations.characterId))
    .where(filtro)
    .orderBy(desc(payrollObligations.periodIndex), desc(payrollObligations.createdAt), desc(payrollObligations.id))
    .limit(pagina.limite).offset(pagina.offset)
    .all();
  const total = contagem?.total ?? 0;
  res.json({
    obrigacoes: rows,
    paginacao: {
      total, limite: pagina.limite, offset: pagina.offset,
      temMais: pagina.offset + rows.length < total,
    },
  });
});
