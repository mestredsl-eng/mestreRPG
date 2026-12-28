// COMUNIDADE-2 (v1.1.4, contrato-mãe COMUNIDADE-1 #623): instituições e
// instalações — cadastro operacional do Mestre.
//
// Fronteira: nenhum prédio, unidade, capacidade, horário, acessibilidade ou
// coordenada é inventado; refs a lugares/territórios/empresas/órgãos/personagens
// são fracas e validadas NaTx (mesma campanha). Leitura por membro ativo com
// projeção allowlist; mutações exclusivas do Mestre; idempotência por requestId
// + payloadHash; auditoria transacional em audit_logs com data de mundo.
import { Router, type Request, type Response } from "express";
import { randomUUID } from "node:crypto";
import { and, asc, count, eq, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/index.js";
import {
  institutionInstallations, institutionRequests, institutions,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";
import { mundoAgoraNaTx } from "../lib/relogio-mundo-tx.js";
import {
  arquivarSchema, CAMPOS_INSTALACAO_MUTAVEIS, CAMPOS_INSTITUICAO_MUTAVEIS,
  ESTADOS_OPERACIONAIS, TIPOS_INSTITUICAO, auditarInstituicaoNaTx,
  consultarPedidoInstituicaoNaTx, gravarPedidoInstituicaoNaTx, hashInstituicao,
  instalacaoCreateSchema, instalacaoPatchSchema, instituicaoCreateSchema,
  instituicaoPatchSchema, projetarInstalacao, projetarInstituicao,
  resolverNomesInstituicoes, snapshotInstalacao, snapshotInstituicao,
  validarCoerenciaInstituicao, validarRefsInstituicaoNaTx,
} from "../lib/instituicoes.js";

const db = getDb();
export const instituicoesRouter = Router({ mergeParams: true });
instituicoesRouter.use(requireAuth);

const campanhaId = (req: Request) => req.params.campaignId as string;
const erro = (res: Response, status: number, corpo: unknown) => {
  res.status(status).json(typeof corpo === "string" ? { erro: corpo } : corpo);
};
const isMestre = (req: Request) => req.membership?.role === "mestre";

const LIMITE_PADRAO = 50;
const LIMITE_MAX = 100;

function lerPaginacao(req: Request, res: Response): { limite: number; offset: number } | null {
  const rawLim = req.query.limite ?? String(LIMITE_PADRAO);
  const rawOff = req.query.offset ?? "0";
  if (typeof rawLim !== "string" || typeof rawOff !== "string"
    || !/^\d+$/.test(rawLim) || !/^\d+$/.test(rawOff)) {
    erro(res, 400, "paginacao_invalida");
    return null;
  }
  const limite = Number(rawLim);
  const offset = Number(rawOff);
  if (!Number.isSafeInteger(limite) || limite < 1 || limite > LIMITE_MAX
    || !Number.isSafeInteger(offset) || offset < 0) {
    erro(res, 400, "paginacao_invalida");
    return null;
  }
  return { limite, offset };
}

function querArquivados(req: Request): boolean {
  return req.query.arquivados === "1" || req.query.arquivados === "true";
}

function classificarErro(e: unknown): { status: number; erro: string } | null {
  const msg = e instanceof Error ? e.message : "";
  if (!msg) return null;
  if (msg === "requestid_divergente" || msg === "instituicao_alterada"
    || msg === "instituicao_arquivada" || msg === "instalacao_arquivada") {
    return { status: 409, erro: msg };
  }
  if (msg.includes("UNIQUE") && msg.includes("institution_requests")) {
    return { status: 409, erro: "requestid_divergente" };
  }
  if (msg === "lugar_arquivado" || msg === "personagem_arquivado") {
    return { status: 422, erro: msg };
  }
  if (msg === "territorio_inexistente" || msg === "lugar_inexistente"
    || msg === "empresa_inexistente" || msg === "orgao_inexistente"
    || msg === "personagem_inexistente") return { status: 404, erro: msg };
  if (msg === "mantenedora_ambigua" || msg === "instituicao_inexistente"
    || msg === "instalacao_inexistente") {
    return { status: msg === "mantenedora_ambigua" ? 400 : 404, erro: msg };
  }
  return null;
}

function falhaOperacao(res: Response, e: unknown): boolean {
  const c = classificarErro(e);
  if (!c) return false;
  erro(res, c.status, c.erro);
  return true;
}

function refsDe(row: {
  territoryId?: string | null; worldPlaceId?: string | null;
  mantenedoraCompanyId?: string | null; mantenedoraOrganId?: string | null;
  responsavelCharacterId?: string | null;
}) {
  return {
    territoryId: row.territoryId ?? null,
    worldPlaceId: row.worldPlaceId ?? null,
    mantenedoraCompanyId: row.mantenedoraCompanyId ?? null,
    mantenedoraOrganId: row.mantenedoraOrganId ?? null,
    responsavelCharacterId: row.responsavelCharacterId ?? null,
  };
}

type InstitutionRow = typeof institutions.$inferSelect;
type InstallationRow = typeof institutionInstallations.$inferSelect;

function instituicaoProjetada(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  cid: string,
  row: InstitutionRow,
  mestre: boolean,
) {
  if (mestre) return snapshotInstituicao(row);
  const nomes = resolverNomesInstituicoes(tx, cid, [row]).get(row.id);
  return projetarInstituicao(row, false, nomes);
}

function instalacaoProjetada(row: InstallationRow, mestre: boolean) {
  return mestre ? snapshotInstalacao(row) : projetarInstalacao(row, false);
}

function buscarInstituicaoNaTx(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  cid: string, id: string,
): InstitutionRow | null {
  return tx.select().from(institutions)
    .where(and(eq(institutions.id, id), eq(institutions.campaignId, cid)))
    .limit(1).get() ?? null;
}

function buscarInstalacaoNaTx(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  cid: string, institutionId: string, id: string,
): InstallationRow | null {
  return tx.select().from(institutionInstallations)
    .where(and(
      eq(institutionInstallations.id, id),
      eq(institutionInstallations.institutionId, institutionId),
      eq(institutionInstallations.campaignId, cid),
    )).limit(1).get() ?? null;
}

function validarFiltros(req: Request, res: Response): {
  tipo?: (typeof TIPOS_INSTITUICAO)[number];
  estadoOperacional?: (typeof ESTADOS_OPERACIONAIS)[number];
  territoryId?: string;
  worldPlaceId?: string;
  q?: string;
} | null {
  const out: {
    tipo?: (typeof TIPOS_INSTITUICAO)[number];
    estadoOperacional?: (typeof ESTADOS_OPERACIONAIS)[number];
    territoryId?: string;
    worldPlaceId?: string;
    q?: string;
  } = {};
  const { tipo, estadoOperacional, territoryId, worldPlaceId, q } = req.query;
  if (tipo !== undefined) {
    const p = z.enum(TIPOS_INSTITUICAO).safeParse(tipo);
    if (!p.success) { erro(res, 400, "filtro_invalido"); return null; }
    out.tipo = p.data;
  }
  if (estadoOperacional !== undefined) {
    const p = z.enum(ESTADOS_OPERACIONAIS).safeParse(estadoOperacional);
    if (!p.success) { erro(res, 400, "filtro_invalido"); return null; }
    out.estadoOperacional = p.data;
  }
  if (territoryId !== undefined) {
    if (typeof territoryId !== "string" || !territoryId.trim() || territoryId.length > 120) {
      erro(res, 400, "filtro_invalido"); return null;
    }
    out.territoryId = territoryId.trim();
  }
  if (worldPlaceId !== undefined) {
    if (typeof worldPlaceId !== "string" || !worldPlaceId.trim() || worldPlaceId.length > 120) {
      erro(res, 400, "filtro_invalido"); return null;
    }
    out.worldPlaceId = worldPlaceId.trim();
  }
  if (q !== undefined) {
    if (typeof q !== "string" || q.length > 160) {
      erro(res, 400, "filtro_invalido"); return null;
    }
    const termo = q.trim();
    if (termo) out.q = termo;
  }
  return out;
}

// ---------- Leitura (membros ativos) ----------

instituicoesRouter.get("/", requirePapel("mestre", "jogador", "espectador"), (req, res) => {
  const cid = campanhaId(req);
  const mestre = isMestre(req);
  const pag = lerPaginacao(req, res);
  if (!pag) return;
  const filtros = validarFiltros(req, res);
  if (!filtros) return;
  const incluirArquivados = querArquivados(req);
  if (incluirArquivados && !mestre) return erro(res, 403, "sem_permissao");

  try {
    const out = db.transaction((tx) => {
      const condicoes: SQL[] = [eq(institutions.campaignId, cid)];
      if (!incluirArquivados) condicoes.push(eq(institutions.arquivado, false));
      if (filtros.tipo) condicoes.push(eq(institutions.tipo, filtros.tipo));
      if (filtros.estadoOperacional) {
        condicoes.push(eq(institutions.estadoOperacional, filtros.estadoOperacional));
      }
      if (filtros.territoryId) condicoes.push(eq(institutions.territoryId, filtros.territoryId));
      if (filtros.worldPlaceId) condicoes.push(eq(institutions.worldPlaceId, filtros.worldPlaceId));
      if (filtros.q) {
        condicoes.push(sql`instr(lower(${institutions.nome}), lower(${filtros.q})) > 0` as SQL);
      }
      const onde = and(...condicoes);
      const total = tx.select({ total: count() }).from(institutions).where(onde).get()?.total ?? 0;
      const rows = tx.select().from(institutions).where(onde)
        .orderBy(asc(institutions.nome), asc(institutions.id))
        .limit(pag.limite).offset(pag.offset).all();
      const nomes = mestre ? new Map() : resolverNomesInstituicoes(tx, cid, rows);
      const instituicoes = rows.map((row) => (mestre
        ? snapshotInstituicao(row)
        : projetarInstituicao(row, false, nomes.get(row.id))));
      return { instituicoes, total };
    });
    res.json({ ...out, limite: pag.limite, offset: pag.offset });
  } catch (e) {
    if (falhaOperacao(res, e)) return;
    throw e;
  }
});

instituicoesRouter.get("/:id", requirePapel("mestre", "jogador", "espectador"), (req, res) => {
  const cid = campanhaId(req);
  const mestre = isMestre(req);
  const incluirArquivados = querArquivados(req);
  if (incluirArquivados && !mestre) return erro(res, 403, "sem_permissao");
  try {
    const out = db.transaction((tx) => {
      const row = buscarInstituicaoNaTx(tx, cid, req.params.id);
      if (!row) return { status: 404 as const, erro: "instituicao_inexistente" as const };
      if (row.arquivado && !mestre) {
        return { status: 404 as const, erro: "instituicao_inexistente" as const };
      }
      const condicoes: SQL[] = [
        eq(institutionInstallations.campaignId, cid),
        eq(institutionInstallations.institutionId, row.id),
      ];
      if (!incluirArquivados) condicoes.push(eq(institutionInstallations.arquivado, false));
      const instRows = tx.select().from(institutionInstallations)
        .where(and(...condicoes))
        .orderBy(asc(institutionInstallations.nome), asc(institutionInstallations.id))
        .all();
      return {
        status: 200 as const,
        instituicao: instituicaoProjetada(tx, cid, row, mestre),
        instalacoes: instRows.map((r) => instalacaoProjetada(r, mestre)),
      };
    });
    if (out.status === 404) return erro(res, 404, out.erro);
    res.json({ instituicao: out.instituicao, instalacoes: out.instalacoes });
  } catch (e) {
    if (falhaOperacao(res, e)) return;
    throw e;
  }
});

instituicoesRouter.get("/:id/instalacoes", requirePapel("mestre", "jogador", "espectador"), (req, res) => {
  const cid = campanhaId(req);
  const mestre = isMestre(req);
  const pag = lerPaginacao(req, res);
  if (!pag) return;
  const incluirArquivados = querArquivados(req);
  if (incluirArquivados && !mestre) return erro(res, 403, "sem_permissao");
  try {
    const out = db.transaction((tx) => {
      const inst = buscarInstituicaoNaTx(tx, cid, req.params.id);
      if (!inst || (inst.arquivado && !mestre)) {
        return { status: 404 as const, erro: "instituicao_inexistente" as const };
      }
      const condicoes: SQL[] = [
        eq(institutionInstallations.campaignId, cid),
        eq(institutionInstallations.institutionId, inst.id),
      ];
      if (!incluirArquivados) condicoes.push(eq(institutionInstallations.arquivado, false));
      const onde = and(...condicoes);
      const total = tx.select({ total: count() }).from(institutionInstallations)
        .where(onde).get()?.total ?? 0;
      const rows = tx.select().from(institutionInstallations).where(onde)
        .orderBy(asc(institutionInstallations.nome), asc(institutionInstallations.id))
        .limit(pag.limite).offset(pag.offset).all();
      return {
        status: 200 as const,
        instalacoes: rows.map((r) => instalacaoProjetada(r, mestre)),
        total,
      };
    });
    if (out.status === 404) return erro(res, 404, out.erro);
    res.json({ ...out, limite: pag.limite, offset: pag.offset });
  } catch (e) {
    if (falhaOperacao(res, e)) return;
    throw e;
  }
});

// ---------- Escrita (Mestre) ----------

instituicoesRouter.post("/", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const b = instituicaoCreateSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, { erro: "dados_invalidos", detalhes: b.error.issues });
  const d = b.data;
  const ambiguo = validarCoerenciaInstituicao(d);
  if (ambiguo) return erro(res, 400, ambiguo);

  const membershipId = req.membership!.id;
  const atorId = req.usuario!.id;
  const payloadHash = d.requestId
    ? hashInstituicao(membershipId, "instituicao.criar", d)
    : null;
  const agora = new Date();

  try {
    const out = db.transaction((tx) => {
      if (d.requestId) {
        const replay = consultarPedidoInstituicaoNaTx(tx, cid, d.requestId, payloadHash);
        if (replay) {
          const row = buscarInstituicaoNaTx(tx, cid, replay.institutionId);
          if (!row) throw new Error("instituicao_inexistente");
          return { status: 200, instituicao: snapshotInstituicao(row), replay: true };
        }
      }
      const refErro = validarRefsInstituicaoNaTx(tx, cid, refsDe(d));
      if (refErro) throw new Error(refErro);
      const id = randomUUID();
      const row = {
        id, campaignId: cid, nome: d.nome, tipo: d.tipo,
        unidade: d.unidade ?? null, descricao: d.descricao ?? null,
        endereco: d.endereco ?? null,
        territoryId: d.territoryId ?? null, worldPlaceId: d.worldPlaceId ?? null,
        mantenedoraNome: d.mantenedoraNome ?? null,
        mantenedoraCompanyId: d.mantenedoraCompanyId ?? null,
        mantenedoraOrganId: d.mantenedoraOrganId ?? null,
        responsavelNome: d.responsavelNome ?? null,
        responsavelCharacterId: d.responsavelCharacterId ?? null,
        capacidadeTotal: d.capacidadeTotal ?? null,
        acessibilidade: d.acessibilidade ?? null,
        horarios: d.horarios ?? null,
        estadoOperacional: d.estadoOperacional,
        notasMestre: d.notasMestre ?? null,
        arquivado: false, versao: 1, createdAt: agora, updatedAt: agora,
      } satisfies typeof institutions.$inferInsert;
      tx.insert(institutions).values(row).run();
      const mundoAgoraMs = mundoAgoraNaTx(tx, cid);
      auditarInstituicaoNaTx(tx, atorId, cid, "instituicao.criada", {
        instituicaoId: id, instalacaoId: null, mundoAgoraMs,
        motivo: d.motivo ?? null, versaoAnterior: null, versaoNova: 1,
        registroAnterior: null, registroNovo: snapshotInstituicao({
          ...row, createdAt: agora, updatedAt: agora,
        }), op: "instituicao.criar",
      });
      if (d.requestId) {
        gravarPedidoInstituicaoNaTx(tx, cid, d.requestId, id, null, "instituicao.criar", payloadHash);
      }
      return { status: 201, instituicao: snapshotInstituicao({
        ...row, createdAt: agora, updatedAt: agora,
      }), replay: false };
    });
    res.status(out.status).json({ instituicao: out.instituicao, replay: out.replay });
  } catch (e) {
    if (falhaOperacao(res, e)) return;
    throw e;
  }
});

instituicoesRouter.patch("/:id", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const instituicaoId = req.params.id;
  const b = instituicaoPatchSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, { erro: "dados_invalidos", detalhes: b.error.issues });
  const d = b.data;
  const membershipId = req.membership!.id;
  const atorId = req.usuario!.id;
  const payloadHash = d.requestId
    ? hashInstituicao(membershipId, "instituicao.alterar", { instituicaoId, dados: d })
    : null;
  const agora = new Date();

  try {
    const out = db.transaction((tx) => {
      if (d.requestId) {
        const replay = consultarPedidoInstituicaoNaTx(tx, cid, d.requestId, payloadHash);
        if (replay) {
          const row = buscarInstituicaoNaTx(tx, cid, replay.institutionId);
          if (!row) throw new Error("instituicao_inexistente");
          return { instituicao: snapshotInstituicao(row), replay: true };
        }
      }
      const atual = buscarInstituicaoNaTx(tx, cid, instituicaoId);
      if (!atual) throw new Error("instituicao_inexistente");
      if (atual.arquivado) throw new Error("instituicao_arquivada");
      const estado = {
        nome: d.nome ?? atual.nome,
        tipo: d.tipo ?? atual.tipo,
        unidade: d.unidade === undefined ? atual.unidade : d.unidade,
        descricao: d.descricao === undefined ? atual.descricao : d.descricao,
        endereco: d.endereco === undefined ? atual.endereco : d.endereco,
        territoryId: d.territoryId === undefined ? atual.territoryId : d.territoryId,
        worldPlaceId: d.worldPlaceId === undefined ? atual.worldPlaceId : d.worldPlaceId,
        mantenedoraNome: d.mantenedoraNome === undefined ? atual.mantenedoraNome : d.mantenedoraNome,
        mantenedoraCompanyId: d.mantenedoraCompanyId === undefined
          ? atual.mantenedoraCompanyId : d.mantenedoraCompanyId,
        mantenedoraOrganId: d.mantenedoraOrganId === undefined
          ? atual.mantenedoraOrganId : d.mantenedoraOrganId,
        responsavelNome: d.responsavelNome === undefined ? atual.responsavelNome : d.responsavelNome,
        responsavelCharacterId: d.responsavelCharacterId === undefined
          ? atual.responsavelCharacterId : d.responsavelCharacterId,
        capacidadeTotal: d.capacidadeTotal === undefined ? atual.capacidadeTotal : d.capacidadeTotal,
        acessibilidade: d.acessibilidade === undefined ? atual.acessibilidade : d.acessibilidade,
        horarios: d.horarios === undefined ? atual.horarios : d.horarios,
        estadoOperacional: d.estadoOperacional ?? atual.estadoOperacional,
        notasMestre: d.notasMestre === undefined ? atual.notasMestre : d.notasMestre,
      };
      const ambiguo = validarCoerenciaInstituicao(estado);
      if (ambiguo) throw new Error(ambiguo);
      const refErro = validarRefsInstituicaoNaTx(tx, cid, refsDe(estado));
      if (refErro) throw new Error(refErro);
      const versaoNova = atual.versao + 1;
      const alteradas: string[] = [];
      for (const k of CAMPOS_INSTITUICAO_MUTAVEIS) {
        if (JSON.stringify(atual[k] ?? null) !== JSON.stringify(estado[k] ?? null)) alteradas.push(k);
      }
      const mudou = tx.update(institutions).set({
        ...estado,
        versao: versaoNova,
        updatedAt: agora,
      }).where(and(
        eq(institutions.id, atual.id),
        eq(institutions.campaignId, cid),
        eq(institutions.versao, atual.versao),
      )).run();
      if (mudou.changes !== 1) throw new Error("instituicao_alterada");
      const depois = { ...atual, ...estado, versao: versaoNova, updatedAt: agora };
      const mundoAgoraMs = mundoAgoraNaTx(tx, cid);
      auditarInstituicaoNaTx(tx, atorId, cid, "instituicao.alterada", {
        instituicaoId: atual.id, instalacaoId: null, mundoAgoraMs,
        motivo: d.motivo, versaoAnterior: atual.versao, versaoNova,
        registroAnterior: snapshotInstituicao(atual),
        registroNovo: snapshotInstituicao(depois),
        camposAlterados: alteradas,
        op: "instituicao.alterar",
      });
      if (d.requestId) {
        gravarPedidoInstituicaoNaTx(tx, cid, d.requestId, atual.id, null,
          "instituicao.alterar", payloadHash);
      }
      return { instituicao: snapshotInstituicao(depois), replay: false };
    });
    res.json(out);
  } catch (e) {
    if (falhaOperacao(res, e)) return;
    throw e;
  }
});

function transitarArquivoInstituicao(req: Request, res: Response, arquivar: boolean) {
  const cid = campanhaId(req);
  const instituicaoId = req.params.id;
  const b = arquivarSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, { erro: "dados_invalidos", detalhes: b.error.issues });
  const d = b.data;
  const op = arquivar ? "instituicao.arquivar" : "instituicao.desarquivar";
  const membershipId = req.membership!.id;
  const atorId = req.usuario!.id;
  const payloadHash = d.requestId
    ? hashInstituicao(membershipId, op, { instituicaoId, motivo: d.motivo })
    : null;
  const agora = new Date();
  try {
    const out = db.transaction((tx) => {
      if (d.requestId) {
        const replay = consultarPedidoInstituicaoNaTx(tx, cid, d.requestId, payloadHash);
        if (replay) {
          const row = buscarInstituicaoNaTx(tx, cid, replay.institutionId);
          if (!row) throw new Error("instituicao_inexistente");
          return { instituicao: snapshotInstituicao(row), replay: true };
        }
      }
      const atual = buscarInstituicaoNaTx(tx, cid, instituicaoId);
      if (!atual) throw new Error("instituicao_inexistente");
      if (atual.arquivado === arquivar) {
        if (d.requestId && payloadHash) {
          gravarPedidoInstituicaoNaTx(tx, cid, d.requestId, atual.id, null, op, payloadHash);
        }
        return { instituicao: snapshotInstituicao(atual), replay: true };
      }
      const versaoNova = atual.versao + 1;
      const mudou = tx.update(institutions).set({
        arquivado: arquivar, versao: versaoNova, updatedAt: agora,
      }).where(and(
        eq(institutions.id, atual.id),
        eq(institutions.campaignId, cid),
        eq(institutions.versao, atual.versao),
      )).run();
      if (mudou.changes !== 1) throw new Error("instituicao_alterada");
      const depois = { ...atual, arquivado: arquivar, versao: versaoNova, updatedAt: agora };
      const mundoAgoraMs = mundoAgoraNaTx(tx, cid);
      auditarInstituicaoNaTx(tx, atorId, cid,
        arquivar ? "instituicao.arquivada" : "instituicao.desarquivada", {
          instituicaoId: atual.id, instalacaoId: null, mundoAgoraMs,
          motivo: d.motivo, versaoAnterior: atual.versao, versaoNova,
          registroAnterior: snapshotInstituicao(atual),
          registroNovo: snapshotInstituicao(depois),
          op,
        });
      if (d.requestId) {
        gravarPedidoInstituicaoNaTx(tx, cid, d.requestId, atual.id, null, op, payloadHash);
      }
      return { instituicao: snapshotInstituicao(depois), replay: false };
    });
    res.json(out);
  } catch (e) {
    if (falhaOperacao(res, e)) return;
    throw e;
  }
}

instituicoesRouter.post("/:id/arquivar", requirePapel("mestre"), (req, res) =>
  transitarArquivoInstituicao(req, res, true));

instituicoesRouter.post("/:id/desarquivar", requirePapel("mestre"), (req, res) =>
  transitarArquivoInstituicao(req, res, false));

// ---------- Instalações (Mestre) ----------

instituicoesRouter.post("/:id/instalacoes", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const instituicaoId = req.params.id;
  const b = instalacaoCreateSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, { erro: "dados_invalidos", detalhes: b.error.issues });
  const d = b.data;
  const membershipId = req.membership!.id;
  const atorId = req.usuario!.id;
  const payloadHash = d.requestId
    ? hashInstituicao(membershipId, "instalacao.criar", { instituicaoId, dados: d })
    : null;
  const agora = new Date();
  try {
    const out = db.transaction((tx) => {
      if (d.requestId) {
        const replay = consultarPedidoInstituicaoNaTx(tx, cid, d.requestId, payloadHash);
        if (replay) {
          if (!replay.installationId) throw new Error("instalacao_inexistente");
          const row = buscarInstalacaoNaTx(tx, cid, replay.institutionId, replay.installationId);
          if (!row) throw new Error("instalacao_inexistente");
          return { status: 200, instalacao: snapshotInstalacao(row), replay: true };
        }
      }
      const inst = buscarInstituicaoNaTx(tx, cid, instituicaoId);
      if (!inst) throw new Error("instituicao_inexistente");
      if (inst.arquivado) throw new Error("instituicao_arquivada");
      const refErro = validarRefsInstituicaoNaTx(tx, cid, { worldPlaceId: d.worldPlaceId ?? null });
      if (refErro) throw new Error(refErro);
      const id = randomUUID();
      const row = {
        id, campaignId: cid, institutionId: inst.id, nome: d.nome, tipo: d.tipo,
        descricao: d.descricao ?? null, worldPlaceId: d.worldPlaceId ?? null,
        capacidade: d.capacidade ?? null,
        acessibilidade: d.acessibilidade ?? null,
        horarios: d.horarios ?? null,
        estadoOperacional: d.estadoOperacional,
        notasMestre: d.notasMestre ?? null,
        arquivado: false, versao: 1, createdAt: agora, updatedAt: agora,
      } satisfies typeof institutionInstallations.$inferInsert;
      tx.insert(institutionInstallations).values(row).run();
      const mundoAgoraMs = mundoAgoraNaTx(tx, cid);
      auditarInstituicaoNaTx(tx, atorId, cid, "instalacao.criada", {
        instituicaoId: inst.id, instalacaoId: id, mundoAgoraMs,
        motivo: d.motivo ?? null, versaoAnterior: null, versaoNova: 1,
        registroAnterior: null, registroNovo: snapshotInstalacao(row),
        op: "instalacao.criar",
      });
      if (d.requestId) {
        gravarPedidoInstituicaoNaTx(tx, cid, d.requestId, inst.id, id,
          "instalacao.criar", payloadHash);
      }
      return { status: 201, instalacao: snapshotInstalacao(row), replay: false };
    });
    res.status(out.status).json({ instalacao: out.instalacao, replay: out.replay });
  } catch (e) {
    if (falhaOperacao(res, e)) return;
    throw e;
  }
});

instituicoesRouter.patch("/:id/instalacoes/:instalacaoId", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const instituicaoId = req.params.id;
  const instalacaoId = req.params.instalacaoId;
  const b = instalacaoPatchSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, { erro: "dados_invalidos", detalhes: b.error.issues });
  const d = b.data;
  const membershipId = req.membership!.id;
  const atorId = req.usuario!.id;
  const payloadHash = d.requestId
    ? hashInstituicao(membershipId, "instalacao.alterar", {
        instituicaoId, instalacaoId, dados: d,
      })
    : null;
  const agora = new Date();
  try {
    const out = db.transaction((tx) => {
      if (d.requestId) {
        const replay = consultarPedidoInstituicaoNaTx(tx, cid, d.requestId, payloadHash);
        if (replay) {
          if (!replay.installationId) throw new Error("instalacao_inexistente");
          const row = buscarInstalacaoNaTx(tx, cid, replay.institutionId, replay.installationId);
          if (!row) throw new Error("instalacao_inexistente");
          return { instalacao: snapshotInstalacao(row), replay: true };
        }
      }
      const instPai = buscarInstituicaoNaTx(tx, cid, instituicaoId);
      if (!instPai) throw new Error("instituicao_inexistente");
      if (instPai.arquivado) throw new Error("instituicao_arquivada");
      const atual = buscarInstalacaoNaTx(tx, cid, instituicaoId, instalacaoId);
      if (!atual) throw new Error("instalacao_inexistente");
      if (atual.arquivado) throw new Error("instalacao_arquivada");
      const estado = {
        nome: d.nome ?? atual.nome,
        tipo: d.tipo ?? atual.tipo,
        descricao: d.descricao === undefined ? atual.descricao : d.descricao,
        worldPlaceId: d.worldPlaceId === undefined ? atual.worldPlaceId : d.worldPlaceId,
        capacidade: d.capacidade === undefined ? atual.capacidade : d.capacidade,
        acessibilidade: d.acessibilidade === undefined ? atual.acessibilidade : d.acessibilidade,
        horarios: d.horarios === undefined ? atual.horarios : d.horarios,
        estadoOperacional: d.estadoOperacional ?? atual.estadoOperacional,
        notasMestre: d.notasMestre === undefined ? atual.notasMestre : d.notasMestre,
      };
      const refErro = validarRefsInstituicaoNaTx(tx, cid, {
        worldPlaceId: estado.worldPlaceId,
      });
      if (refErro) throw new Error(refErro);
      const versaoNova = atual.versao + 1;
      const alteradas: string[] = [];
      for (const k of CAMPOS_INSTALACAO_MUTAVEIS) {
        if (JSON.stringify(atual[k] ?? null) !== JSON.stringify(estado[k] ?? null)) alteradas.push(k);
      }
      const mudou = tx.update(institutionInstallations).set({
        ...estado,
        versao: versaoNova,
        updatedAt: agora,
      }).where(and(
        eq(institutionInstallations.id, atual.id),
        eq(institutionInstallations.campaignId, cid),
        eq(institutionInstallations.versao, atual.versao),
      )).run();
      if (mudou.changes !== 1) throw new Error("instituicao_alterada");
      const depois = { ...atual, ...estado, versao: versaoNova, updatedAt: agora };
      const mundoAgoraMs = mundoAgoraNaTx(tx, cid);
      auditarInstituicaoNaTx(tx, atorId, cid, "instalacao.alterada", {
        instituicaoId, instalacaoId: atual.id, mundoAgoraMs,
        motivo: d.motivo, versaoAnterior: atual.versao, versaoNova,
        registroAnterior: snapshotInstalacao(atual),
        registroNovo: snapshotInstalacao(depois),
        camposAlterados: alteradas,
        op: "instalacao.alterar",
      });
      if (d.requestId) {
        gravarPedidoInstituicaoNaTx(tx, cid, d.requestId, instituicaoId, atual.id,
          "instalacao.alterar", payloadHash);
      }
      return { instalacao: snapshotInstalacao(depois), replay: false };
    });
    res.json(out);
  } catch (e) {
    if (falhaOperacao(res, e)) return;
    throw e;
  }
});

function transitarArquivoInstalacao(req: Request, res: Response, arquivar: boolean) {
  const cid = campanhaId(req);
  const instituicaoId = req.params.id;
  const instalacaoId = req.params.instalacaoId;
  const b = arquivarSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, { erro: "dados_invalidos", detalhes: b.error.issues });
  const d = b.data;
  const op = arquivar ? "instalacao.arquivar" : "instalacao.desarquivar";
  const membershipId = req.membership!.id;
  const atorId = req.usuario!.id;
  const payloadHash = d.requestId
    ? hashInstituicao(membershipId, op, {
        instituicaoId, instalacaoId, motivo: d.motivo,
      })
    : null;
  const agora = new Date();
  try {
    const out = db.transaction((tx) => {
      if (d.requestId) {
        const replay = consultarPedidoInstituicaoNaTx(tx, cid, d.requestId, payloadHash);
        if (replay) {
          if (!replay.installationId) throw new Error("instalacao_inexistente");
          const row = buscarInstalacaoNaTx(tx, cid, replay.institutionId, replay.installationId);
          if (!row) throw new Error("instalacao_inexistente");
          return { instalacao: snapshotInstalacao(row), replay: true };
        }
      }
      const instPai = buscarInstituicaoNaTx(tx, cid, instituicaoId);
      if (!instPai) throw new Error("instituicao_inexistente");
      if (instPai.arquivado) throw new Error("instituicao_arquivada");
      const atual = buscarInstalacaoNaTx(tx, cid, instituicaoId, instalacaoId);
      if (!atual) throw new Error("instalacao_inexistente");
      if (atual.arquivado === arquivar) {
        if (d.requestId && payloadHash) {
          gravarPedidoInstituicaoNaTx(tx, cid, d.requestId, instituicaoId, atual.id, op, payloadHash);
        }
        return { instalacao: snapshotInstalacao(atual), replay: true };
      }
      const versaoNova = atual.versao + 1;
      const mudou = tx.update(institutionInstallations).set({
        arquivado: arquivar, versao: versaoNova, updatedAt: agora,
      }).where(and(
        eq(institutionInstallations.id, atual.id),
        eq(institutionInstallations.campaignId, cid),
        eq(institutionInstallations.versao, atual.versao),
      )).run();
      if (mudou.changes !== 1) throw new Error("instituicao_alterada");
      const depois = { ...atual, arquivado: arquivar, versao: versaoNova, updatedAt: agora };
      const mundoAgoraMs = mundoAgoraNaTx(tx, cid);
      auditarInstituicaoNaTx(tx, atorId, cid,
        arquivar ? "instalacao.arquivada" : "instalacao.desarquivada", {
          instituicaoId, instalacaoId: atual.id, mundoAgoraMs,
          motivo: d.motivo, versaoAnterior: atual.versao, versaoNova,
          registroAnterior: snapshotInstalacao(atual),
          registroNovo: snapshotInstalacao(depois),
          op,
        });
      if (d.requestId) {
        gravarPedidoInstituicaoNaTx(tx, cid, d.requestId, instituicaoId, atual.id, op, payloadHash);
      }
      return { instalacao: snapshotInstalacao(depois), replay: false };
    });
    res.json(out);
  } catch (e) {
    if (falhaOperacao(res, e)) return;
    throw e;
  }
}

instituicoesRouter.post("/:id/instalacoes/:instalacaoId/arquivar", requirePapel("mestre"), (req, res) =>
  transitarArquivoInstalacao(req, res, true));

instituicoesRouter.post("/:id/instalacoes/:instalacaoId/desarquivar", requirePapel("mestre"), (req, res) =>
  transitarArquivoInstalacao(req, res, false));
