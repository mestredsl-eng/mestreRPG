// Órgãos públicos campanhados (1.1.3 fatia 1, #411): prefeitura,
// polícia, justiça etc. Diretório legível por qualquer membro ativo;
// escrita só mestre. Vínculos em org_members — membershipId NULL =
// NPC do órgão; sucessão fecha mandato anterior e abre novo na mesma
// tx com 2 eventos (orgao.exonerar + orgao.sucessao).
import { Router, type Request, type Response } from "express";
import { createHash } from "node:crypto";
import { z } from "zod";
import { and, asc, count, eq, gt, inArray, isNotNull, or, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  auditLogs, characters, civilRecords, companies, equipmentEntries, inventoryEntries, memberships,
  orgMemberAvaliacoes, orgMembers, publicOrganCompanies, publicOrgans, publicOrganDispatchRules,
  publicOrganJurisdictions, publicOrganResources, publicOrganShiftMembers,
  publicOrganShiftExceptions, publicOrganShifts, territories, vehicles,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";
import {
  CARGOS_RESERVADOS, mandatoSnapshot, membroCreateSchema, nomePublicoCanonico,
  orgaoCreateSchema, orgaoPatchSchema, orgaoSnapshot, registrarEventoCivil,
  sucessaoSchema, validarTitularidadeMembroNaTx,
} from "../lib/civil-organs.js";
import { DIA_MUNDO_MS, mandatoVigenteSql, mundoAgoraNaTx } from "../lib/relogio-mundo.js";
import { mestreAtivoNaTx } from "../lib/faccoes.js";
import { validarRegraDespachoPolicial } from "../lib/pol2-escala.js";
import { morteVigente } from "../lib/morte.js";

const db = getDb();
export const orgaosRouter = Router({ mergeParams: true });
orgaosRouter.use(requireAuth);

const campanhaId = (req: Request) => req.params.campaignId as string;
const erro = (res: Response, status: number, mensagem: string) => res.status(status).json({ erro: mensagem });
const isMestre = (req: Request) => req.membership?.role === "mestre";

type OrgaoRow = typeof publicOrgans.$inferSelect;
type MembroRow = {
  id: string; characterId: string; membershipId: string | null; cargo: string;
  inicio: Date; status: string; nome: string; isNpc: boolean; nomePublico: string;
  personagemStatus: string;
  mandatoInicioMundoMs: number | null; mandatoFimMundoMs: number | null;
  mandatoVencido: boolean;
};

// F3 (adjudicação TG #411): diretório público ≠ payload integral.
// `data` é configuração institucional do mestre — só ele recebe;
// membershipId vincula cargo público → conta de usuário — nunca sai.
function orgaoPublico(o: OrgaoRow) {
  return {
    id: o.id, nome: o.nome, sigla: o.sigla, tipo: o.tipo,
    territoryId: o.territoryId, status: o.status,
  };
}
function membroPublico(m: MembroRow) {
  // Minimização (Dono 7264519978): characterId é UUID interno — a
  // projeção pública não o expõe (a UI usa chave local, sem navegação
  // que o exija). Mestre recebe a linha integral para administração.
  // F5b-B: mandatoVencido é flag derivada do relógio de mundo —
  // mandato encerrado NÃO oculta o vínculo (decisão δ1 §3d).
  return {
    cargo: m.cargo, inicio: m.inicio,
    status: m.status, nome: m.nomePublico ?? m.nome, isNpc: m.isNpc,
    mandatoVencido: m.mandatoVencido,
  };
}

// Paginação keyset dos ocupantes (Dono 7264519978): ordem estável
// (inicio, org_members.id); cursor opaco base64 "<ms>|<id>" — mesmo
// padrão da /timeline. Sem materializar milhares de vínculos de uma vez.
const MEMBROS_LIMITE_PADRAO = 100;
const MEMBROS_LIMITE_MAX = 500;

function codificarCursorMembros(inicioMs: number, id: string): string {
  return Buffer.from(`${inicioMs}|${id}`, "utf8").toString("base64");
}
function decodificarCursorMembros(raw: string): { ms: number; id: string } | null {
  const dec = Buffer.from(raw, "base64").toString("utf8");
  const m = /^(\d{1,15})\|(.{1,128})$/.exec(dec);
  return m ? { ms: Number(m[1]), id: m[2] } : null;
}
function limiteMembrosReq(req: Request): number {
  return Math.min(MEMBROS_LIMITE_MAX, Math.max(1, Number(req.query.limite) || MEMBROS_LIMITE_PADRAO));
}
function cursorMembrosReq(req: Request, res: Response): { ms: number; id: string } | null | undefined {
  const raw = typeof req.query.cursor === "string" ? req.query.cursor : "";
  if (!raw) return null;
  const c = decodificarCursorMembros(raw);
  if (!c) { erro(res, 400, "cursor_invalido"); return undefined; }
  return c;
}

/** Histórico do órgão: mestre sempre; não-mestre só com vínculo ativo
 *  (mesma regra do GET /civil/eventos?organId=). Usado para o flag
 *  `podeVerHistorico` do detalhe — a rota de eventos revalida sozinha. */
function podeVerHistoricoDoOrgao(cid: string, organId: string, userId: string): boolean {
  // F5b-B: vínculo com mandato de mundo vencido não autoriza histórico.
  const v = db.transaction((tx) => tx.select({ id: orgMembers.id }).from(orgMembers)
    .innerJoin(memberships, eq(orgMembers.membershipId, memberships.id))
    .where(and(
      eq(orgMembers.campaignId, cid), eq(orgMembers.organId, organId),
      eq(orgMembers.status, "ativo"), eq(memberships.userId, userId),
      eq(memberships.status, "ativo"),
      mandatoVigenteSql(mundoAgoraNaTx(tx, cid)),
    )).limit(1).all()[0]);
  return !!v;
}

/** Ocupante visível na projeção pública do órgão (S2/S3 Dono
 *  7261497112): personagem arquivado nunca ocupa vaga pública; NPC só
 *  expõe mandato quando aprovado/reaberto; início futuro não é posse
 *  vigente. Mestre recebe a lista integral para administrar. */
function ocupanteVisivelPublico(m: MembroRow): boolean {
  const agora = Date.now();
  if (m.personagemStatus === "arquivado") return false;
  if (m.isNpc && m.personagemStatus !== "aprovada" && m.personagemStatus !== "reaberta") return false;
  return m.inicio.getTime() <= agora;
}

function orgaoDaCampanha(cid: string, id: string) {
  const [o] = db.select().from(publicOrgans)
    .where(and(eq(publicOrgans.id, id), eq(publicOrgans.campaignId, cid)))
    .limit(1).all();
  return o ?? null;
}

function membrosAtivos(
  organId: string, cid: string,
  cursor: { ms: number; id: string } | null, limite: number,
) {
  // F5b-B: relógio de mundo lido 1× por página — flag mandatoVencido
  // derivada (fim <= mundoAgora); nunca scheduler, nunca wall-clock.
  const mundo = db.transaction((tx) => mundoAgoraNaTx(tx, cid));
  const rows = db.select({
    id: orgMembers.id, characterId: orgMembers.characterId,
    membershipId: orgMembers.membershipId, cargo: orgMembers.cargo,
    inicio: orgMembers.inicio, status: orgMembers.status,
    mandatoInicioMundoMs: orgMembers.mandatoInicioMundoMs,
    mandatoFimMundoMs: orgMembers.mandatoFimMundoMs,
    nome: characters.name, isNpc: characters.isNpc,
    personagemStatus: characters.status,
  }).from(orgMembers)
    .innerJoin(characters, eq(orgMembers.characterId, characters.id))
    // Isolamento defensivo (Dono 7261716699): a validação do writer não
    // prova igualdade de campanha em linhas legadas/importadas — os DOIS
    // lados do join exigem campaignId = cid. Linha cruzada nunca serializa
    // nome/estado de personagem fora do escopo, nem para o mestre.
    .where(and(
      eq(orgMembers.organId, organId), eq(orgMembers.status, "ativo"),
      eq(orgMembers.campaignId, cid), eq(characters.campaignId, cid),
      cursor
        ? or(
            gt(orgMembers.inicio, new Date(cursor.ms)),
            and(eq(orgMembers.inicio, new Date(cursor.ms)), gt(orgMembers.id, cursor.id)),
          )
        : undefined,
    ))
    .orderBy(asc(orgMembers.inicio), asc(orgMembers.id))
    .limit(limite + 1) // +1 detecta próxima página sem COUNT
    .all();
  const pagina = rows.slice(0, limite);
  const ultimo = pagina[pagina.length - 1];
  const nextCursor = rows.length > limite && ultimo
    ? codificarCursorMembros(ultimo.inicio.getTime(), ultimo.id)
    : null;
  if (!pagina.length) return { membros: [] as (MembroRow & { nomePublico: string })[], nextCursor };
  // P2 (TG 7260852877): nome público canônico — registro civil ativo
  // expõe nomeSocial/nomeCivil; demais casos caem na ficha. O mestre
  // recebe `nome` (ficha) + `nomePublico` (canônico) p/ o alerta de
  // divergência do seletor de ocupante.
  const civis = db.select({
    characterId: civilRecords.characterId,
    nomeCivil: civilRecords.nomeCivil, nomeSocial: civilRecords.nomeSocial,
    situacao: civilRecords.situacao,
  }).from(civilRecords)
    .where(and(
      eq(civilRecords.campaignId, cid),
      inArray(civilRecords.characterId, pagina.map((r) => r.characterId)),
    )).all();
  const mapa = new Map(civis.map((cv) => [cv.characterId, cv]));
  return {
    membros: pagina.map((m) => ({
      ...m,
      mandatoVencido: m.mandatoFimMundoMs != null && m.mandatoFimMundoMs <= mundo,
      nomePublico: nomePublicoCanonico(mapa.get(m.characterId), m.nome),
    })),
    nextCursor,
  };
}

// ---------- Diretório (leitura pública da campanha) ----------

/** GET /orgaos — filtros territoryId/tipo/q; ordenado por nome.
 *  P2 (TG 7260852877, auditoria SELECT *): q é LIKE escapado no SQL
 *  (nunca filtro em memória sobre a tabela inteira). Chamadas legadas
 *  preservam teto 500; o diretório moderno usa keyset sob demanda. */
orgaosRouter.get("/", requirePapel("mestre", "jogador", "espectador"), (req, res) => {
  const cid = campanhaId(req);
  const { territoryId, tipo, q, status } = req.query as Record<string, string | undefined>;
  const pediuPaginacao = req.query.limite !== undefined || req.query.cursor !== undefined;
  // Chamadas antigas sem parâmetros preservam o limite/contrato de 500;
  // a UI usa keyset de 50 e só consulta a página seguinte sob demanda.
  let limite = 500;
  if (pediuPaginacao) {
    const limiteRaw = req.query.limite ?? "50";
    if (typeof limiteRaw !== "string" || !/^\d+$/.test(limiteRaw)) {
      return erro(res, 400, "paginacao_invalida");
    }
    limite = Number(limiteRaw);
    if (!Number.isSafeInteger(limite) || limite < 1 || limite > 100) {
      return erro(res, 400, "paginacao_invalida");
    }
  }
  if (status && status !== "ativo" && status !== "extinto") return erro(res, 400, "status_invalido");

  let cursor: { nome: string; id: string } | null = null;
  if (pediuPaginacao && req.query.cursor !== undefined) {
    const raw = typeof req.query.cursor === "string" ? req.query.cursor : "";
    if (!raw || raw.length > 600) return erro(res, 400, "cursor_invalido");
    try {
      const decoded = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
      if (!decoded || typeof decoded.nome !== "string" || !decoded.nome
        || decoded.nome.length > 200 || typeof decoded.id !== "string"
        || !decoded.id || decoded.id.length > 128) throw new Error("cursor");
      cursor = { nome: decoded.nome, id: decoded.id };
    } catch {
      return erro(res, 400, "cursor_invalido");
    }
  }

  const qEsc = typeof q === "string" && q.trim()
    ? `%${q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`
    : null;
  const filtros = [
    eq(publicOrgans.campaignId, cid),
    territoryId ? eq(publicOrgans.territoryId, territoryId) : undefined,
    tipo ? eq(publicOrgans.tipo, tipo) : undefined,
    status ? eq(publicOrgans.status, status) : undefined,
    qEsc ? or(
      sql`${publicOrgans.nome} LIKE ${qEsc} ESCAPE '\\'`,
      sql`${publicOrgans.sigla} LIKE ${qEsc} ESCAPE '\\'`,
    ) : undefined,
    cursor ? or(
      gt(publicOrgans.nome, cursor.nome),
      and(eq(publicOrgans.nome, cursor.nome), gt(publicOrgans.id, cursor.id)),
    ) : undefined,
  ];
  const linhas = db.select().from(publicOrgans)
    .where(and(...filtros))
    .orderBy(asc(publicOrgans.nome), asc(publicOrgans.id))
    .limit(pediuPaginacao ? limite + 1 : limite)
    .all();
  const rows = pediuPaginacao ? linhas.slice(0, limite) : linhas;
  const ultimo = rows[rows.length - 1];
  const nextCursor = pediuPaginacao && linhas.length > limite && ultimo
    ? Buffer.from(JSON.stringify({ nome: ultimo.nome, id: ultimo.id }), "utf8").toString("base64url")
    : null;
  const mestre = isMestre(req);
  res.json({
    orgaos: rows.map((o) => (mestre ? o : orgaoPublico(o))),
    ...(pediuPaginacao ? { nextCursor } : {}),
  });
});

// GET /orgaos/:id/membros — páginas seguintes do quadro de ocupantes
// (Dono 7264519978): mesma projeção S2/S3 do detalhe; cursor keyset.
orgaosRouter.get("/:id/membros", requirePapel("mestre", "jogador", "espectador"), (req, res) => {
  const cid = campanhaId(req);
  const o = orgaoDaCampanha(cid, req.params.id);
  if (!o) return erro(res, 404, "orgao_inexistente");
  const mestre = isMestre(req);
  const cursor = cursorMembrosReq(req, res);
  if (cursor === undefined) return;
  const { membros, nextCursor } = membrosAtivos(o.id, cid, cursor, limiteMembrosReq(req));
  res.json({
    membros: mestre
      ? membros
      : membros.filter(ocupanteVisivelPublico).map(membroPublico),
    nextCursor,
  });
});

/** Contagem compacta de órgãos por território — não transfira até 500 linhas
 *  apenas para exibir os totais da árvore territorial. Conta todos os estados,
 *  preservando o significado anterior do contador da UI. */
orgaosRouter.get("/resumo-territorios", requirePapel("mestre", "jogador", "espectador"), (req, res) => {
  const cid = campanhaId(req);
  const rows = db.select({
    territoryId: publicOrgans.territoryId,
    total: count(),
  }).from(publicOrgans)
    .where(and(
      eq(publicOrgans.campaignId, cid),
      isNotNull(publicOrgans.territoryId),
    ))
    .groupBy(publicOrgans.territoryId)
    .all();
  res.json({
    contagens: rows.map((row) => ({
      territoryId: row.territoryId!,
      total: Number(row.total),
    })),
  });
});

orgaosRouter.get("/:id", requirePapel("mestre", "jogador", "espectador"), (req, res) => {
  const cid = campanhaId(req);
  const o = orgaoDaCampanha(cid, req.params.id);
  if (!o) return erro(res, 404, "orgao_inexistente");
  const mestre = isMestre(req);
  const [territorio] = o.territoryId
    ? db.select({ id: territories.id, nome: territories.nome }).from(territories)
        .where(eq(territories.id, o.territoryId)).limit(1).all()
    : [null];
  const cursor = cursorMembrosReq(req, res);
  if (cursor === undefined) return;
  const { membros, nextCursor } = membrosAtivos(o.id, cid, cursor, limiteMembrosReq(req));
  res.json({
    orgao: mestre ? o : orgaoPublico(o),
    territorio: territorio ?? null,
    // S2 (Dono 7261497112): projeção pública nunca expõe NPC fora do ciclo
    // aprovado — rascunho/aguardando_aprovacao/devolvida/bloqueada/arquivado
    // ficam restritos ao mestre (administração). S3: mandato com inicio
    // futuro não é ocupação vigente — some da projeção pública até entrar
    // em exercício (escrita já rejeita inicio futuro, fail-closed).
    // Paginação keyset (7264519978): `membrosCursor` aponta a próxima
    // página em GET /orgaos/:id/membros — nunca materializa milhares.
    membros: mestre
      ? membros
      : membros.filter(ocupanteVisivelPublico).map(membroPublico),
    membrosCursor: nextCursor,
    podeVerHistorico: mestre || podeVerHistoricoDoOrgao(cid, o.id, req.usuario!.id),
  });
});

// ---------- Escrita (mestre) ----------

orgaosRouter.post("/", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const b = orgaoCreateSchema.safeParse(req.body);
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const agora = new Date();
  const id = crypto.randomUUID();
  try {
    db.transaction((tx) => {
      if (b.data.territoryId) {
        const [t] = tx.select({ id: territories.id }).from(territories)
          .where(and(eq(territories.id, b.data.territoryId), eq(territories.campaignId, cid)))
          .limit(1).all();
        if (!t) throw Object.assign(new Error("territorio_inexistente"), { status: 404 });
      }
      tx.insert(publicOrgans).values({
        id, campaignId: cid, territoryId: b.data.territoryId ?? null,
        tipo: b.data.tipo, nome: b.data.nome, sigla: b.data.sigla ?? null,
        data: b.data.data ?? {}, status: "ativo", createdAt: agora, updatedAt: agora,
      }).run();
      registrarEventoCivil(tx, {
        campaignId: cid, atorId: req.usuario!.id,
        organId: id, // P2: o evento do próprio órgão carrega organId
        acao: "orgao.criar", entidade: "public_organ", entidadeId: id,
        depois: orgaoSnapshot({
          nome: b.data.nome, tipo: b.data.tipo, sigla: b.data.sigla ?? null,
          territoryId: b.data.territoryId ?? null, data: b.data.data ?? {},
          status: "ativo",
        }),
      });
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404) return erro(res, 404, "territorio_inexistente");
    throw e;
  }
  res.status(201).json({ orgao: { id } });
});

orgaosRouter.patch("/:id", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const b = orgaoPatchSchema.safeParse(req.body);
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const agora = new Date();
  try {
    db.transaction((tx) => {
      const [atual] = tx.select().from(publicOrgans)
        .where(and(eq(publicOrgans.id, req.params.id), eq(publicOrgans.campaignId, cid)))
        .limit(1).all();
      if (!atual) throw Object.assign(new Error("inexistente"), { status: 404 });
      if (b.data.territoryId) {
        const [t] = tx.select({ id: territories.id }).from(territories)
          .where(and(eq(territories.id, b.data.territoryId), eq(territories.campaignId, cid)))
          .limit(1).all();
        if (!t) throw Object.assign(new Error("territorio_inexistente"), { status: 404 });
      }
      const estadoNovo = {
        ...atual,
        nome: b.data.nome ?? atual.nome,
        tipo: b.data.tipo ?? atual.tipo,
        sigla: b.data.sigla === undefined ? atual.sigla : b.data.sigla,
        territoryId: b.data.territoryId === undefined ? atual.territoryId : b.data.territoryId,
        data: b.data.data ?? atual.data,
      };
      tx.update(publicOrgans).set({
        nome: estadoNovo.nome, tipo: estadoNovo.tipo, sigla: estadoNovo.sigla,
        territoryId: estadoNovo.territoryId, data: estadoNovo.data, updatedAt: agora,
      }).where(eq(publicOrgans.id, atual.id)).run();
      registrarEventoCivil(tx, {
        campaignId: cid, atorId: req.usuario!.id,
        organId: atual.id, // P2: evento do próprio órgão carrega organId
        acao: "orgao.alterar", entidade: "public_organ", entidadeId: atual.id,
        antes: orgaoSnapshot(atual), depois: orgaoSnapshot(estadoNovo),
      });
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404) return erro(res, 404, "orgao_ou_territorio_inexistente");
    throw e;
  }
  res.json({ ok: true });
});


// ---------- POL-2A: escala, jurisdição, regras e recursos policiais ----------

const diasSemanaSchema = z.array(z.number().int().min(0).max(6)).min(1).max(7)
  .refine((dias) => new Set(dias).size === dias.length, "dias_semana_duplicados");
const escalaPolicialSchema = z.object({
  requestId: z.string().uuid().transform((value) => value.toLowerCase()),
  nome: z.string().trim().min(2).max(100),
  diasSemana: diasSemanaSchema,
  inicioMinuto: z.number().int().min(0).max(1439),
  fimMinuto: z.number().int().min(0).max(1439),
  orgMemberIds: z.array(z.string().trim().min(1).max(200)).min(1).max(100)
    .refine((ids) => new Set(ids).size === ids.length, "membros_duplicados"),
}).strict().refine((d) => d.inicioMinuto !== d.fimMinuto, {
  message: "intervalo_vazio",
  path: ["fimMinuto"],
});

const jurisdicaoPolicialSchema = z.object({
  territoryId: z.string().trim().min(1).max(200),
}).strict();

const regraPolicialSchema = z.object({
  occurrenceType: z.enum(["roubo", "assalto", "vandalismo", "perturbacao", "medica", "incendio", "seguranca", "desastre"]),
  mission: z.string().trim().min(1).max(80),
  requiredCargos: z.array(z.string().trim().min(1).max(80)).min(1).max(32),
  requiredVehicleKinds: z.array(z.string().trim().min(1).max(80)).max(32).default([]),
  requiredEquipmentKinds: z.array(z.string().trim().min(1).max(80)).max(32).default([]),
  allowedTransportModes: z.array(z.enum([
    "caminhada", "bicicleta", "veiculo_proprio", "veiculo_compartilhado",
    "veiculo_alugado", "app_transporte", "transporte_publico",
  ])).min(1).max(7),
  priorityBase: z.number().int().min(1).max(100),
}).strict();

const recursoPolicialSchema = z.object({
  resourceType: z.enum(["veiculo", "equipamento", "inventario"]),
  resourceId: z.string().trim().min(1).max(200),
  assignedOrgMemberId: z.string().trim().min(1).max(200).nullable().optional(),
}).strict();

const statusRecursoPolicialSchema = z.object({
  status: z.enum(["disponivel", "indisponivel", "arquivado"]),
}).strict();

const statusEscalaPolicialSchema = z.object({
  status: z.enum(["ativo", "pausado", "arquivado"]),
}).strict();

const statusJurisdicaoPolicialSchema = z.object({
  status: z.enum(["ativo", "revogado"]),
}).strict();

const statusRegraPolicialSchema = z.object({
  status: z.enum(["ativo", "desativado"]),
}).strict();

function exigirMestrePolicialNaTx(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], req: Request) {
  const membership = req.membership;
  if (!membership || !req.usuario || !mestreAtivoNaTx(tx, {
    membershipId: membership.id,
    campaignId: campanhaId(req),
    userId: req.usuario.id,
  })) {
    throw Object.assign(new Error("sem_permissao"), { status: 403 });
  }
}

function exigirOrgaoPoliciaNaTx(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], cid: string, organId: string) {
  const [orgao] = tx.select().from(publicOrgans).where(and(
    eq(publicOrgans.id, organId),
    eq(publicOrgans.campaignId, cid),
    eq(publicOrgans.tipo, "policia"),
    eq(publicOrgans.status, "ativo"),
  )).limit(1).all();
  if (!orgao) throw Object.assign(new Error("orgao_policial_inexistente_ou_inativo"), { status: 404 });
  return orgao;
}

function validarMembrosEscalaNaTx(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  cid: string,
  organId: string,
  memberIds: string[],
) {
  const rows = tx.select({
    id: orgMembers.id,
    status: orgMembers.status,
    membershipId: orgMembers.membershipId,
    characterId: characters.id,
    characterMembershipId: characters.membershipId,
    characterStatus: characters.status,
    isNpc: characters.isNpc,
    characterData: characters.data,
    membershipStatus: memberships.status,
    membershipCampaignId: memberships.campaignId,
  }).from(orgMembers)
    .innerJoin(characters, and(
      eq(orgMembers.characterId, characters.id),
      eq(orgMembers.campaignId, characters.campaignId),
    ))
    .leftJoin(memberships, eq(orgMembers.membershipId, memberships.id))
    .where(and(
      eq(orgMembers.campaignId, cid),
      eq(orgMembers.organId, organId),
      inArray(orgMembers.id, memberIds),
    )).all();
  if (rows.length !== memberIds.length || rows.some((row) =>
    row.status !== "ativo"
      || (row.characterStatus !== "aprovada" && row.characterStatus !== "reaberta")
      || row.isNpc !== true
      || morteVigente(row.characterData && typeof row.characterData === "object" && !Array.isArray(row.characterData)
        ? row.characterData as Record<string, unknown> : {}) !== null
      || (row.membershipId !== null && (
        row.membershipId !== row.characterMembershipId
        || row.membershipStatus !== "ativo"
        || row.membershipCampaignId !== cid
      ))
  )) {
    throw Object.assign(new Error("membro_de_escala_invalido"), { status: 422 });
  }
  return rows;
}

function auditarConfiguracaoPolicialNaTx(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  req: Request,
  cid: string,
  acao: string,
  detalhe: unknown,
) {
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(),
    actorId: req.usuario!.id,
    campaignId: cid,
    guildId: null,
    action: acao,
    detail: detalhe,
    createdAt: new Date(),
  }).run();
}

function respostaPolicialErro(res: Response, e: unknown) {
  const status = (e as { status?: number }).status;
  const mensagem = (e as Error).message;
  if (status === 400 || status === 403 || status === 404 || status === 409 || status === 422) {
    return erro(res, status, mensagem);
  }
  throw e;
}

/** GET /orgaos/:id/policia — configuração administrativa integral, Mestre only. */
orgaosRouter.get("/:id/policia", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  try {
    const resposta = db.transaction((tx) => {
      exigirMestrePolicialNaTx(tx, req);
      exigirOrgaoPoliciaNaTx(tx, cid, req.params.id);
      const jurisdicoes = tx.select({
        id: publicOrganJurisdictions.id,
        territoryId: publicOrganJurisdictions.territoryId,
        territorioNome: territories.nome,
        status: publicOrganJurisdictions.status,
      }).from(publicOrganJurisdictions)
        .innerJoin(territories, and(
          eq(publicOrganJurisdictions.territoryId, territories.id),
          eq(publicOrganJurisdictions.campaignId, territories.campaignId),
        ))
        .where(and(
          eq(publicOrganJurisdictions.campaignId, cid),
          eq(publicOrganJurisdictions.organId, req.params.id),
        )).orderBy(asc(territories.nome)).all();

      const escalas = tx.select({
        id: publicOrganShifts.id,
        campaignId: publicOrganShifts.campaignId,
        organId: publicOrganShifts.organId,
        nome: publicOrganShifts.nome,
        diasSemana: publicOrganShifts.diasSemana,
        inicioMinuto: publicOrganShifts.inicioMinuto,
        fimMinuto: publicOrganShifts.fimMinuto,
        status: publicOrganShifts.status,
        createdAt: publicOrganShifts.createdAt,
        updatedAt: publicOrganShifts.updatedAt,
      }).from(publicOrganShifts).where(and(
        eq(publicOrganShifts.campaignId, cid),
        eq(publicOrganShifts.organId, req.params.id),
      )).orderBy(asc(publicOrganShifts.nome), asc(publicOrganShifts.id)).all();
      const escalaIds = escalas.map((escala) => escala.id);
      const membrosEscala = escalaIds.length ? tx.select({
        id: publicOrganShiftMembers.id,
        shiftId: publicOrganShiftMembers.shiftId,
        orgMemberId: orgMembers.id,
        characterId: characters.id,
        nome: characters.name,
        cargo: orgMembers.cargo,
        status: publicOrganShiftMembers.status,
      }).from(publicOrganShiftMembers)
        .innerJoin(orgMembers, and(
          eq(publicOrganShiftMembers.orgMemberId, orgMembers.id),
          eq(publicOrganShiftMembers.campaignId, orgMembers.campaignId),
        ))
        .innerJoin(characters, and(
          eq(orgMembers.characterId, characters.id),
          eq(orgMembers.campaignId, characters.campaignId),
        ))
        .where(and(
          eq(publicOrganShiftMembers.campaignId, cid),
          inArray(publicOrganShiftMembers.shiftId, escalaIds),
        )).orderBy(asc(characters.name), asc(orgMembers.id)).all() : [];

      const regras = tx.select().from(publicOrganDispatchRules).where(and(
        eq(publicOrganDispatchRules.campaignId, cid),
        eq(publicOrganDispatchRules.organId, req.params.id),
      )).orderBy(asc(publicOrganDispatchRules.occurrenceType), asc(publicOrganDispatchRules.mission)).all();

      const recursos = tx.select({
        id: publicOrganResources.id,
        resourceType: publicOrganResources.resourceType,
        resourceId: publicOrganResources.resourceId,
        assignedOrgMemberId: publicOrganResources.assignedOrgMemberId,
        status: publicOrganResources.status,
        createdAt: publicOrganResources.createdAt,
      }).from(publicOrganResources).where(and(
        eq(publicOrganResources.campaignId, cid),
        eq(publicOrganResources.organId, req.params.id),
      )).orderBy(asc(publicOrganResources.resourceType), asc(publicOrganResources.resourceId)).all();

      const excecoes = tx.select().from(publicOrganShiftExceptions).where(and(
        eq(publicOrganShiftExceptions.campaignId, cid),
        eq(publicOrganShiftExceptions.organId, req.params.id),
        eq(publicOrganShiftExceptions.status, "ativo"),
      )).orderBy(asc(publicOrganShiftExceptions.inicioMundoMs)).all();

      return {
        jurisdicoes,
        escalas: escalas.map((escala) => ({
          ...escala,
          membros: membrosEscala.filter((membro) => membro.shiftId === escala.id),
        })),
        regras,
        recursos,
        excecoes,
      };
    });
    res.json(resposta);
  } catch (e) {
    return respostaPolicialErro(res, e);
  }
});

/** POST /orgaos/:id/policia/jurisdicoes — registra jurisdição explícita; sede não concede jurisdição. */
orgaosRouter.post("/:id/policia/jurisdicoes", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const body = jurisdicaoPolicialSchema.safeParse(req.body ?? {});
  if (!body.success) return erro(res, 400, "dados_invalidos");
  try {
    const id = db.transaction((tx) => {
      exigirMestrePolicialNaTx(tx, req);
      exigirOrgaoPoliciaNaTx(tx, cid, req.params.id);
      const [territorio] = tx.select({ id: territories.id }).from(territories).where(and(
        eq(territories.id, body.data.territoryId),
        eq(territories.campaignId, cid),
      )).limit(1).all();
      if (!territorio) throw Object.assign(new Error("territorio_inexistente"), { status: 404 });
      const [anterior] = tx.select().from(publicOrganJurisdictions).where(and(
        eq(publicOrganJurisdictions.campaignId, cid),
        eq(publicOrganJurisdictions.organId, req.params.id),
        eq(publicOrganJurisdictions.territoryId, territorio.id),
      )).limit(1).all();
      const agora = new Date();
      if (anterior) {
        tx.update(publicOrganJurisdictions).set({ status: "ativo", updatedAt: agora })
          .where(eq(publicOrganJurisdictions.id, anterior.id)).run();
        auditarConfiguracaoPolicialNaTx(tx, req, cid, "policia.jurisdicao_reativar", {
          organId: req.params.id, territoryId: territorio.id,
        });
        return anterior.id;
      }
      const novoId = crypto.randomUUID();
      tx.insert(publicOrganJurisdictions).values({
        id: novoId, campaignId: cid, organId: req.params.id, territoryId: territorio.id,
        status: "ativo", createdAt: agora, updatedAt: agora,
      }).run();
      auditarConfiguracaoPolicialNaTx(tx, req, cid, "policia.jurisdicao_criar", {
        organId: req.params.id, territoryId: territorio.id,
      });
      return novoId;
    });
    res.status(201).json({ id });
  } catch (e) {
    return respostaPolicialErro(res, e);
  }
});

orgaosRouter.patch("/:id/policia/jurisdicoes/:jurisdicaoId", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const body = statusJurisdicaoPolicialSchema.safeParse(req.body ?? {});
  if (!body.success) return erro(res, 400, "dados_invalidos");
  try {
    db.transaction((tx) => {
      exigirMestrePolicialNaTx(tx, req);
      exigirOrgaoPoliciaNaTx(tx, cid, req.params.id);
      const [linha] = tx.select().from(publicOrganJurisdictions).where(and(
        eq(publicOrganJurisdictions.id, req.params.jurisdicaoId),
        eq(publicOrganJurisdictions.campaignId, cid),
        eq(publicOrganJurisdictions.organId, req.params.id),
      )).limit(1).all();
      if (!linha) throw Object.assign(new Error("jurisdicao_inexistente"), { status: 404 });
      tx.update(publicOrganJurisdictions).set({ status: body.data.status, updatedAt: new Date() })
        .where(eq(publicOrganJurisdictions.id, linha.id)).run();
      auditarConfiguracaoPolicialNaTx(tx, req, cid, "policia.jurisdicao_status", {
        jurisdicaoId: linha.id, de: linha.status, para: body.data.status,
      });
    });
    res.json({ ok: true });
  } catch (e) {
    return respostaPolicialErro(res, e);
  }
});

/** POST /orgaos/:id/policia/escalas — cria turno e vínculos de pessoas atomicamente. */
orgaosRouter.post("/:id/policia/escalas", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const body = escalaPolicialSchema.safeParse(req.body ?? {});
  if (!body.success) return erro(res, 400, "dados_invalidos");
  try {
    const resultado = db.transaction((tx) => {
      exigirMestrePolicialNaTx(tx, req);
      exigirOrgaoPoliciaNaTx(tx, cid, req.params.id);
      const payloadCanonico = JSON.stringify({
        nome: body.data.nome,
        diasSemana: [...body.data.diasSemana].sort((a, b) => a - b),
        inicioMinuto: body.data.inicioMinuto,
        fimMinuto: body.data.fimMinuto,
        orgMemberIds: [...body.data.orgMemberIds].sort(),
      });
      const payloadHash = createHash("sha256").update(payloadCanonico).digest("hex");
      const localizarRepeticao = () => tx.select({
        id: publicOrganShifts.id,
        requestPayloadHash: publicOrganShifts.requestPayloadHash,
      }).from(publicOrganShifts).where(and(
        eq(publicOrganShifts.campaignId, cid),
        eq(publicOrganShifts.organId, req.params.id),
        eq(publicOrganShifts.requestId, body.data.requestId),
      )).limit(1).all()[0];

      const anterior = localizarRepeticao();
      if (anterior) {
        if (anterior.requestPayloadHash !== payloadHash) {
          throw Object.assign(new Error("request_id_reutilizado_com_payload_diferente"), { status: 409 });
        }
        return { id: anterior.id, repetida: true };
      }

      validarMembrosEscalaNaTx(tx, cid, req.params.id, body.data.orgMemberIds);
      const agora = new Date();
      const shiftId = crypto.randomUUID();
      const insercao = tx.insert(publicOrganShifts).values({
        id: shiftId, campaignId: cid, organId: req.params.id, nome: body.data.nome,
        diasSemana: body.data.diasSemana, inicioMinuto: body.data.inicioMinuto,
        fimMinuto: body.data.fimMinuto, status: "ativo", createdAt: agora, updatedAt: agora,
        requestId: body.data.requestId, requestPayloadHash: payloadHash,
      }).onConflictDoNothing({
        target: [publicOrganShifts.campaignId, publicOrganShifts.organId, publicOrganShifts.requestId],
      }).run();

      if ((insercao.changes ?? 0) === 0) {
        const concorrente = localizarRepeticao();
        if (!concorrente) throw new Error("escala_idempotente_indisponivel");
        if (concorrente.requestPayloadHash !== payloadHash) {
          throw Object.assign(new Error("request_id_reutilizado_com_payload_diferente"), { status: 409 });
        }
        return { id: concorrente.id, repetida: true };
      }

      tx.insert(publicOrganShiftMembers).values(body.data.orgMemberIds.map((orgMemberId) => ({
        id: crypto.randomUUID(), campaignId: cid, shiftId, orgMemberId,
        status: "ativo", createdAt: agora, updatedAt: agora,
      }))).run();
      auditarConfiguracaoPolicialNaTx(tx, req, cid, "policia.escala_criar", {
        organId: req.params.id, shiftId, requestId: body.data.requestId,
        membros: body.data.orgMemberIds, diasSemana: body.data.diasSemana,
        inicioMinuto: body.data.inicioMinuto, fimMinuto: body.data.fimMinuto,
      });
      return { id: shiftId, repetida: false };
    });
    res.status(resultado.repetida ? 200 : 201).json({ id: resultado.id, replayed: resultado.repetida });
  } catch (e) {
    return respostaPolicialErro(res, e);
  }
});

orgaosRouter.patch("/:id/policia/escalas/:escalaId", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const body = statusEscalaPolicialSchema.safeParse(req.body ?? {});
  if (!body.success) return erro(res, 400, "dados_invalidos");
  try {
    db.transaction((tx) => {
      exigirMestrePolicialNaTx(tx, req);
      exigirOrgaoPoliciaNaTx(tx, cid, req.params.id);
      const [linha] = tx.select().from(publicOrganShifts).where(and(
        eq(publicOrganShifts.id, req.params.escalaId),
        eq(publicOrganShifts.campaignId, cid),
        eq(publicOrganShifts.organId, req.params.id),
      )).limit(1).all();
      if (!linha) throw Object.assign(new Error("escala_inexistente"), { status: 404 });
      tx.update(publicOrganShifts).set({ status: body.data.status, updatedAt: new Date() })
        .where(eq(publicOrganShifts.id, linha.id)).run();
      auditarConfiguracaoPolicialNaTx(tx, req, cid, "policia.escala_status", {
        shiftId: linha.id, de: linha.status, para: body.data.status,
      });
    });
    res.json({ ok: true });
  } catch (e) {
    return respostaPolicialErro(res, e);
  }
});

/** POST /orgaos/:id/policia/regras — configura requisitos por tipo de ocorrência e missão. */
orgaosRouter.post("/:id/policia/regras", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const body = regraPolicialSchema.safeParse(req.body ?? {});
  if (!body.success) return erro(res, 400, "dados_invalidos");
  const regra = validarRegraDespachoPolicial(body.data);
  if (!regra) return erro(res, 422, "regra_despacho_incompleta");
  try {
    const id = db.transaction((tx) => {
      exigirMestrePolicialNaTx(tx, req);
      exigirOrgaoPoliciaNaTx(tx, cid, req.params.id);
      const [anterior] = tx.select().from(publicOrganDispatchRules).where(and(
        eq(publicOrganDispatchRules.campaignId, cid),
        eq(publicOrganDispatchRules.organId, req.params.id),
        eq(publicOrganDispatchRules.occurrenceType, regra.tipoOcorrencia),
        eq(publicOrganDispatchRules.mission, regra.missao),
      )).limit(1).all();
      const agora = new Date();
      if (anterior) {
        tx.update(publicOrganDispatchRules).set({
          requiredCargos: regra.cargosObrigatorios,
          requiredVehicleKinds: regra.veiculosObrigatorios,
          requiredEquipmentKinds: regra.equipamentosObrigatorios,
          allowedTransportModes: regra.transportesPermitidos,
          priorityBase: regra.prioridadeBase, status: "ativo", updatedAt: agora,
        }).where(eq(publicOrganDispatchRules.id, anterior.id)).run();
        auditarConfiguracaoPolicialNaTx(tx, req, cid, "policia.regra_alterar", {
          organId: req.params.id, ruleId: anterior.id, occurrenceType: regra.tipoOcorrencia, mission: regra.missao,
        });
        return anterior.id;
      }
      const novoId = crypto.randomUUID();
      tx.insert(publicOrganDispatchRules).values({
        id: novoId, campaignId: cid, organId: req.params.id,
        occurrenceType: regra.tipoOcorrencia, mission: regra.missao,
        requiredCargos: regra.cargosObrigatorios,
        requiredVehicleKinds: regra.veiculosObrigatorios,
        requiredEquipmentKinds: regra.equipamentosObrigatorios,
        allowedTransportModes: regra.transportesPermitidos,
        priorityBase: regra.prioridadeBase, status: "ativo", createdAt: agora, updatedAt: agora,
      }).run();
      auditarConfiguracaoPolicialNaTx(tx, req, cid, "policia.regra_criar", {
        organId: req.params.id, ruleId: novoId, occurrenceType: regra.tipoOcorrencia, mission: regra.missao,
      });
      return novoId;
    });
    res.status(201).json({ id });
  } catch (e) {
    return respostaPolicialErro(res, e);
  }
});

/** PATCH /orgaos/:id/policia/regras/:regraId — ativa/desativa sem apagar histórico. */
orgaosRouter.patch("/:id/policia/regras/:regraId", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const body = statusRegraPolicialSchema.safeParse(req.body ?? {});
  if (!body.success) return erro(res, 400, "dados_invalidos");
  try {
    db.transaction((tx) => {
      exigirMestrePolicialNaTx(tx, req);
      exigirOrgaoPoliciaNaTx(tx, cid, req.params.id);
      const [linha] = tx.select().from(publicOrganDispatchRules).where(and(
        eq(publicOrganDispatchRules.id, req.params.regraId),
        eq(publicOrganDispatchRules.campaignId, cid),
        eq(publicOrganDispatchRules.organId, req.params.id),
      )).limit(1).all();
      if (!linha) throw Object.assign(new Error("regra_policial_inexistente"), { status: 404 });
      if (linha.status === body.data.status) return;
      tx.update(publicOrganDispatchRules).set({
        status: body.data.status,
        updatedAt: new Date(),
      }).where(eq(publicOrganDispatchRules.id, linha.id)).run();
      auditarConfiguracaoPolicialNaTx(tx, req, cid, "policia.regra_status", {
        ruleId: linha.id,
        occurrenceType: linha.occurrenceType,
        mission: linha.mission,
        de: linha.status,
        para: body.data.status,
      });
    });
    res.json({ ok: true });
  } catch (e) {
    return respostaPolicialErro(res, e);
  }
});

/** POST /orgaos/:id/policia/recursos — associa ativo real já existente à estrutura pública. */
orgaosRouter.post("/:id/policia/recursos", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const body = recursoPolicialSchema.safeParse(req.body ?? {});
  if (!body.success) return erro(res, 400, "dados_invalidos");
  try {
    const id = db.transaction((tx) => {
      exigirMestrePolicialNaTx(tx, req);
      exigirOrgaoPoliciaNaTx(tx, cid, req.params.id);

      let characterIdDoAtivo: string | null = null;
      if (body.data.resourceType === "veiculo") {
        const [asset] = tx.select({
          id: vehicles.id, characterId: vehicles.characterId, ownerType: vehicles.ownerType,
        }).from(vehicles).where(and(
          eq(vehicles.id, body.data.resourceId),
          eq(vehicles.campaignId, cid),
        )).limit(1).all();
        if (!asset) throw Object.assign(new Error("veiculo_inexistente"), { status: 404 });
        characterIdDoAtivo = asset.characterId;
      } else if (body.data.resourceType === "equipamento") {
        const [asset] = tx.select({
          id: equipmentEntries.id, characterId: equipmentEntries.characterId,
        }).from(equipmentEntries).innerJoin(characters, and(
          eq(equipmentEntries.characterId, characters.id),
          eq(characters.campaignId, cid),
        )).where(eq(equipmentEntries.id, body.data.resourceId)).limit(1).all();
        if (!asset) throw Object.assign(new Error("equipamento_inexistente"), { status: 404 });
        characterIdDoAtivo = asset.characterId;
      } else {
        const [asset] = tx.select({
          id: inventoryEntries.id, characterId: inventoryEntries.characterId,
          quantity: inventoryEntries.quantity,
        }).from(inventoryEntries).innerJoin(characters, and(
          eq(inventoryEntries.characterId, characters.id),
          eq(characters.campaignId, cid),
        )).where(eq(inventoryEntries.id, body.data.resourceId)).limit(1).all();
        if (!asset || asset.quantity <= 0) throw Object.assign(new Error("item_inventario_indisponivel"), { status: 404 });
        characterIdDoAtivo = asset.characterId;
      }

      let membro: typeof orgMembers.$inferSelect | null = null;
      if (body.data.assignedOrgMemberId) {
        validarMembrosEscalaNaTx(tx, cid, req.params.id, [body.data.assignedOrgMemberId]);
        const [linha] = tx.select().from(orgMembers).where(and(
          eq(orgMembers.id, body.data.assignedOrgMemberId),
          eq(orgMembers.campaignId, cid),
          eq(orgMembers.organId, req.params.id),
          eq(orgMembers.status, "ativo"),
        )).limit(1).all();
        if (!linha) throw Object.assign(new Error("membro_responsavel_inexistente"), { status: 422 });
        membro = linha;
      }
      if (body.data.resourceType !== "veiculo" && (!membro || membro.characterId !== characterIdDoAtivo)) {
        throw Object.assign(new Error("equipamento_exige_titular_escalado"), { status: 422 });
      }
      if (body.data.resourceType === "veiculo" && membro && characterIdDoAtivo
        && characterIdDoAtivo !== membro.characterId) {
        const [vehicle] = tx.select({ ownerType: vehicles.ownerType }).from(vehicles)
          .where(and(eq(vehicles.id, body.data.resourceId), eq(vehicles.campaignId, cid))).limit(1).all();
        if (vehicle?.ownerType !== "empresa") {
          throw Object.assign(new Error("veiculo_nao_pertence_ao_agente_designado"), { status: 422 });
        }
      }

      const [recursoExistente] = tx.select().from(publicOrganResources).where(and(
        eq(publicOrganResources.campaignId, cid),
        eq(publicOrganResources.resourceType, body.data.resourceType),
        eq(publicOrganResources.resourceId, body.data.resourceId),
      )).limit(1).all();
      if (recursoExistente && recursoExistente.organId !== req.params.id) {
        throw Object.assign(new Error("recurso_ja_vinculado_a_outro_orgao"), { status: 409 });
      }
      const agora = new Date();
      if (recursoExistente) {
        tx.update(publicOrganResources).set({
          assignedOrgMemberId: body.data.assignedOrgMemberId ?? null,
          status: "disponivel", updatedAt: agora,
        }).where(eq(publicOrganResources.id, recursoExistente.id)).run();
        auditarConfiguracaoPolicialNaTx(tx, req, cid, "policia.recurso_reativar", {
          organId: req.params.id, resourceType: body.data.resourceType, resourceId: body.data.resourceId,
        });
        return recursoExistente.id;
      }
      const novoId = crypto.randomUUID();
      tx.insert(publicOrganResources).values({
        id: novoId, campaignId: cid, organId: req.params.id,
        resourceType: body.data.resourceType, resourceId: body.data.resourceId,
        assignedOrgMemberId: body.data.assignedOrgMemberId ?? null,
        status: "disponivel", createdAt: agora, updatedAt: agora,
      }).run();
      auditarConfiguracaoPolicialNaTx(tx, req, cid, "policia.recurso_associar", {
        organId: req.params.id, resourceType: body.data.resourceType, resourceId: body.data.resourceId,
        assignedOrgMemberId: body.data.assignedOrgMemberId ?? null,
      });
      return novoId;
    });
    res.status(201).json({ id });
  } catch (e) {
    return respostaPolicialErro(res, e);
  }
});

orgaosRouter.patch("/:id/policia/recursos/:recursoId", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const body = statusRecursoPolicialSchema.safeParse(req.body ?? {});
  if (!body.success) return erro(res, 400, "dados_invalidos");
  try {
    db.transaction((tx) => {
      exigirMestrePolicialNaTx(tx, req);
      exigirOrgaoPoliciaNaTx(tx, cid, req.params.id);
      const [linha] = tx.select().from(publicOrganResources).where(and(
        eq(publicOrganResources.id, req.params.recursoId),
        eq(publicOrganResources.campaignId, cid),
        eq(publicOrganResources.organId, req.params.id),
      )).limit(1).all();
      if (!linha) throw Object.assign(new Error("recurso_inexistente"), { status: 404 });
      tx.update(publicOrganResources).set({ status: body.data.status, updatedAt: new Date() })
        .where(eq(publicOrganResources.id, linha.id)).run();
      auditarConfiguracaoPolicialNaTx(tx, req, cid, "policia.recurso_status", {
        resourceId: linha.resourceId, resourceType: linha.resourceType, de: linha.status, para: body.data.status,
      });
    });
    res.json({ ok: true });
  } catch (e) {
    return respostaPolicialErro(res, e);
  }
});

orgaosRouter.post("/:id/policia/afastamentos", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const body = z.object({
    orgMemberId: z.string().trim().min(1).max(200),
    inicioMundoMs: z.number().int().nonnegative(),
    fimMundoMs: z.number().int().positive(),
    tipo: z.enum(["afastamento", "indisponivel"]),
    motivo: z.string().trim().max(500).optional(),
  }).strict().safeParse(req.body ?? {});
  if (!body.success || (body.success && body.data.inicioMundoMs >= body.data.fimMundoMs)) {
    return erro(res, 400, "dados_invalidos");
  }
  try {
    const id = db.transaction((tx) => {
      exigirMestrePolicialNaTx(tx, req);
      exigirOrgaoPoliciaNaTx(tx, cid, req.params.id);
      validarMembrosEscalaNaTx(tx, cid, req.params.id, [body.data.orgMemberId]);
      const [membro] = tx.select({ id: orgMembers.id }).from(orgMembers).where(and(
        eq(orgMembers.id, body.data.orgMemberId),
        eq(orgMembers.campaignId, cid),
        eq(orgMembers.organId, req.params.id),
        eq(orgMembers.status, "ativo"),
      )).limit(1).all();
      if (!membro) throw Object.assign(new Error("membro_inexistente"), { status: 404 });
      const agora = new Date();
      const novoId = crypto.randomUUID();
      tx.insert(publicOrganShiftExceptions).values({
        id: novoId, campaignId: cid, organId: req.params.id, orgMemberId: membro.id,
        inicioMundoMs: body.data.inicioMundoMs, fimMundoMs: body.data.fimMundoMs,
        tipo: body.data.tipo, motivo: body.data.motivo ?? null,
        status: "ativo", createdAt: agora, updatedAt: agora,
      }).run();
      auditarConfiguracaoPolicialNaTx(tx, req, cid, "policia.afastamento_criar", {
        organId: req.params.id, orgMemberId: membro.id,
        inicioMundoMs: body.data.inicioMundoMs, fimMundoMs: body.data.fimMundoMs, tipo: body.data.tipo,
      });
      return novoId;
    });
    res.status(201).json({ id });
  } catch (e) {
    return respostaPolicialErro(res, e);
  }
});



orgaosRouter.patch("/:id/policia/afastamentos/:afastamentoId", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const body = z.object({ status: z.literal("cancelado") }).strict().safeParse(req.body ?? {});
  if (!body.success) return erro(res, 400, "dados_invalidos");
  try {
    db.transaction((tx) => {
      exigirMestrePolicialNaTx(tx, req);
      exigirOrgaoPoliciaNaTx(tx, cid, req.params.id);
      const [linha] = tx.select().from(publicOrganShiftExceptions).where(and(
        eq(publicOrganShiftExceptions.id, req.params.afastamentoId),
        eq(publicOrganShiftExceptions.campaignId, cid),
        eq(publicOrganShiftExceptions.organId, req.params.id),
      )).limit(1).all();
      if (!linha) throw Object.assign(new Error("afastamento_inexistente"), { status: 404 });
      tx.update(publicOrganShiftExceptions).set({ status: "cancelado", updatedAt: new Date() })
        .where(eq(publicOrganShiftExceptions.id, linha.id)).run();
      auditarConfiguracaoPolicialNaTx(tx, req, cid, "policia.afastamento_cancelar", {
        afastamentoId: linha.id, orgMemberId: linha.orgMemberId,
      });
    });
    res.json({ ok: true });
  } catch (e) {
    return respostaPolicialErro(res, e);
  }
});


// ---------- Membros / ocupação ----------

/** POST /orgaos/:id/membros — nomear ocupante. Cargo comum ocupado →
 *  409 (use /sucessao para troca atômica); 'vice'/'substituto' podem
 *  coexistir. membershipId NULL = NPC puro. */
orgaosRouter.post("/:id/membros", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const b = membroCreateSchema.safeParse(req.body);
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const [orgao] = db.select({ id: publicOrgans.id }).from(publicOrgans)
    .where(and(eq(publicOrgans.id, req.params.id), eq(publicOrgans.campaignId, cid)))
    .limit(1).all();
  if (!orgao) return erro(res, 404, "orgao_inexistente");
  const agora = new Date();
  // S3 (Dono 7261497112): sem estado de mandato programado — início
  // futuro é rejeitado fail-closed (não antecipa posse nem reserva
  // cargo como se já estivesse em exercício). Fronteira: inicio == agora
  // passa; rejeição acontece antes da tx → nenhum mandato fecha nem
  // evento é gravado.
  if (b.data.inicio != null && b.data.inicio > agora.getTime()) {
    return erro(res, 422, "inicio_futuro");
  }
  const id = crypto.randomUUID();
  try {
    db.transaction((tx) => {
      // P1-1 (TG 7260852877): titularidade validada DENTRO da tx —
      // jogador exige membershipId = characters.membershipId; NPC
      // exige NULL. Divergência → 422, nunca silencioso.
      const titular = validarTitularidadeMembroNaTx(tx, cid, b.data.characterId, b.data.membershipId ?? null);
      if (!titular.ok) {
        throw Object.assign(new Error(titular.codigo), { status: titular.status });
      }
      // re-check dentro da tx (índice parcial é a última linha):
      // cargo comum → um ativo por órgão; reservados podem repetir
      if (!CARGOS_RESERVADOS.has(b.data.cargo)) {
        const [ocupado] = tx.select({ id: orgMembers.id }).from(orgMembers)
          .where(and(
            eq(orgMembers.organId, orgao.id), eq(orgMembers.cargo, b.data.cargo),
            eq(orgMembers.status, "ativo"), eq(orgMembers.campaignId, cid),
          )).limit(1).all();
        if (ocupado) throw Object.assign(new Error("cargo_ocupado"), { status: 409 });
      }
      const [pessoaJa] = tx.select({ id: orgMembers.id }).from(orgMembers)
        .where(and(eq(orgMembers.organId, orgao.id), eq(orgMembers.characterId, b.data.characterId),
          eq(orgMembers.status, "ativo"), eq(orgMembers.campaignId, cid))).limit(1).all();
      if (pessoaJa) throw Object.assign(new Error("pessoa_ja_no_orgao"), { status: 409 });
      const inicio = new Date(b.data.inicio ?? agora.getTime());
      // F5b-B (§5): mandatoDias → par (inicio,fim) em MS DE MUNDO
      // computado na tx (mundoAgoraNaTx — campanha sem linha → 0);
      // ausente → NULL/NULL (sem recorte temporal, vigente).
      const mundo = mundoAgoraNaTx(tx, cid);
      const mandatoInicioMundoMs = b.data.mandatoDias != null ? mundo : null;
      const mandatoFimMundoMs = b.data.mandatoDias != null ? mundo + b.data.mandatoDias * DIA_MUNDO_MS : null;
      tx.insert(orgMembers).values({
        id, campaignId: cid, organId: orgao.id, characterId: titular.character.id,
        membershipId: titular.membershipId, cargo: b.data.cargo,
        inicio, fim: null,
        mandatoInicioMundoMs, mandatoFimMundoMs,
        status: "ativo", createdAt: agora, updatedAt: agora,
      }).run();
      registrarEventoCivil(tx, {
        campaignId: cid, atorId: req.usuario!.id, characterId: titular.character.id,
        organId: orgao.id, acao: "orgao.nomear", entidade: "org_member", entidadeId: id,
        // P2: snapshot completo do mandato (cargo/membership/status/
        // inicio/fim + par de mundo F5b-B).
        depois: {
          cargo: b.data.cargo, membershipId: titular.membershipId,
          status: "ativo", inicio, fim: null,
          mandatoInicioMundoMs, mandatoFimMundoMs,
        },
        // Ato de pessoal que nomeia o próprio NPC — ele é PARTE do ato
        // (contrato TG 7271524221 §C): 'participacao' → 'participou'/certeza.
        memoria: { evidencia: "participacao" },
      });
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 409) return erro(res, 409, String((e as Error).message));
    if (s === 422 || s === 404) return erro(res, s, String((e as Error).message));
    if (String((e as Error).message).includes("UNIQUE")) {
      return erro(res, 409, "vinculo_duplicado");
    }
    throw e;
  }
  res.status(201).json({ membro: { id } });
});

/** POST /orgaos/:id/sucessao — troca atômica: fecha o mandato
 *  EXPLICITAMENTE indicado por substituiMembroId (P2 TG 7260852877 —
 *  sempre obrigatório, sem exceção; elimina o limit(1) ambíguo: dois
 *  vices ativos → o chamador diz qual morre) e abre o novo na MESMA
 *  tx; 2 eventos civis com snapshots completos de mandato. */
orgaosRouter.post("/:id/sucessao", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const b = sucessaoSchema.safeParse(req.body);
  if (!b.success) return erro(res, 400, "dados_invalidos");
  if (!b.data.substituiMembroId) return erro(res, 400, "substitui_obrigatorio");
  const [orgao] = db.select({ id: publicOrgans.id }).from(publicOrgans)
    .where(and(eq(publicOrgans.id, req.params.id), eq(publicOrgans.campaignId, cid)))
    .limit(1).all();
  if (!orgao) return erro(res, 404, "orgao_inexistente");
  const agora = new Date();
  const novoId = crypto.randomUUID();
  try {
    db.transaction((tx) => {
      // P1-1 (TG 7260852877): mesma regra de titularidade do /membros,
      // validada dentro da tx antes de fechar o mandato anterior.
      const titular = validarTitularidadeMembroNaTx(tx, cid, b.data.characterId, b.data.membershipId ?? null);
      if (!titular.ok) {
        throw Object.assign(new Error(titular.codigo), { status: titular.status });
      }
      // mandato substituído: explícito — existe, é DESTE órgão, está
      // ativo e seu cargo é compatível com a sucessão (mesmo cargo ou
      // cadeia reserva→titular: vice/substituto pode suceder qualquer
      // mandato; mandato comum só sucede o mesmo cargo).
      const [alvo] = tx.select().from(orgMembers)
        .where(and(
          eq(orgMembers.id, b.data.substituiMembroId!),
          eq(orgMembers.campaignId, cid),
        )).limit(1).all();
      if (!alvo || alvo.organId !== orgao.id || alvo.status !== "ativo") {
        throw Object.assign(new Error("vinculo_inexistente"), { status: 404 });
      }
      if (alvo.cargo !== b.data.cargo && !CARGOS_RESERVADOS.has(alvo.cargo)) {
        throw Object.assign(new Error("cargo_sucessao_incompativel"), { status: 409 });
      }
      tx.update(orgMembers).set({
        fim: agora, status: "exonerado", updatedAt: agora,
      }).where(eq(orgMembers.id, alvo.id)).run();
      registrarEventoCivil(tx, {
        campaignId: cid, atorId: req.usuario!.id, characterId: alvo.characterId,
        organId: orgao.id, acao: "orgao.exonerar", entidade: "org_member",
        entidadeId: alvo.id,
        antes: mandatoSnapshot(alvo),
        depois: { ...mandatoSnapshot(alvo), status: "exonerado", fim: agora, motivo: b.data.motivo ?? null },
        memoria: { evidencia: "participacao" },
      });
      const [pessoaJa] = tx.select({ id: orgMembers.id }).from(orgMembers)
        .where(and(eq(orgMembers.organId, orgao.id), eq(orgMembers.characterId, b.data.characterId),
          eq(orgMembers.status, "ativo"), eq(orgMembers.campaignId, cid))).limit(1).all();
      if (pessoaJa) throw Object.assign(new Error("pessoa_ja_no_orgao"), { status: 409 });
      // F5b-B: sucessor pode nascer com recorte de mundo próprio —
      // o mandato do extinto NUNCA é herdado (par novo ou NULL/NULL).
      const mundo = mundoAgoraNaTx(tx, cid);
      const mandatoInicioMundoMs = b.data.mandatoDias != null ? mundo : null;
      const mandatoFimMundoMs = b.data.mandatoDias != null ? mundo + b.data.mandatoDias * DIA_MUNDO_MS : null;
      tx.insert(orgMembers).values({
        id: novoId, campaignId: cid, organId: orgao.id, characterId: titular.character.id,
        membershipId: titular.membershipId, cargo: b.data.cargo,
        inicio: agora, fim: null,
        mandatoInicioMundoMs, mandatoFimMundoMs,
        status: "ativo", createdAt: agora, updatedAt: agora,
      }).run();
      registrarEventoCivil(tx, {
        campaignId: cid, atorId: req.usuario!.id, characterId: titular.character.id,
        organId: orgao.id, acao: "orgao.sucessao", entidade: "org_member", entidadeId: novoId,
        antes: mandatoSnapshot(alvo),
        depois: {
          cargo: b.data.cargo, membershipId: titular.membershipId,
          status: "ativo", inicio: agora, fim: null,
          mandatoInicioMundoMs, mandatoFimMundoMs,
          motivo: b.data.motivo ?? null,
          // mandato substituído explícito (input substituiMembroId =
          // org_members.id validado; `substitui` mantido p/ leitura
          // histórica do campo).
          substituiMembroId: alvo.id, substitui: alvo.id,
        },
        memoria: { evidencia: "participacao" },
      });
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 409) return erro(res, 409, String((e as Error).message));
    if (s === 422 || s === 404) return erro(res, s, String((e as Error).message));
    if (String((e as Error).message).includes("UNIQUE")) {
      return erro(res, 409, "vinculo_duplicado");
    }
    throw e;
  }
  res.status(201).json({ membro: { id: novoId } });
});

/** POST /orgaos/membros/:memberId/exonerar — encerra mandato avulso
 *  (afastado|exonerado via body.status, default exonerado). */
orgaosRouter.post("/membros/:memberId/exonerar", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const b = z.object({ status: z.enum(["afastado", "exonerado"]).default("exonerado") })
    .safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const agora = new Date();
  try {
    db.transaction((tx) => {
      const [atual] = tx.select().from(orgMembers)
        .where(and(eq(orgMembers.id, req.params.memberId), eq(orgMembers.campaignId, cid)))
        .limit(1).all();
      if (!atual || atual.status !== "ativo") throw Object.assign(new Error("inexistente"), { status: 404 });
      tx.update(orgMembers).set({
        fim: agora, status: b.data.status, updatedAt: agora,
      }).where(eq(orgMembers.id, atual.id)).run();
      registrarEventoCivil(tx, {
        campaignId: cid, atorId: req.usuario!.id, characterId: atual.characterId,
        organId: atual.organId, acao: "orgao.exonerar", entidade: "org_member",
        entidadeId: atual.id,
        antes: mandatoSnapshot(atual),
        depois: { ...mandatoSnapshot(atual), status: b.data.status, fim: agora },
        memoria: { evidencia: "participacao" },
      });
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404) return erro(res, 404, "vinculo_inexistente");
    throw e;
  }
  res.json({ ok: true });
});

// ---------- F5b-B — mandato temporal no relógio de mundo (#411) ----------
// Adendo TG relógio `7298478019` + contrato δ1 `7299132230` + matriz
// FILHO §6 `teste-411-f5bb-mandato-filho.mjs`: o par
// (mandato_inicio/fim_mundo_ms) é tempo de MUNDO — computado na tx por
// mundoAgoraNaTx; nunca timestamp wall-clock. Sem scheduler: o poder
// nega lazy nos pontos de leitura/escrita (fail-closed).

const prorrogarSchema = z.object({
  membroId: z.string().min(1),
  mandatoDias: z.number().int().positive().max(1_000_000),
});

/** POST /orgaos/:id/mandato-prorrogar — novo par de mundo
 *  (mundoAgora, mundoAgora + dias). Membro precisa existir, ser DESTE
 *  órgão e estar ativo; o par anterior é substituído (não acumulado).
 *  Evento orgao.mandato_prorrogar com snapshots antes/depois — ms de
 *  mundo, nunca wall-clock. */
orgaosRouter.post("/:id/mandato-prorrogar", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const b = prorrogarSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const [orgao] = db.select({ id: publicOrgans.id }).from(publicOrgans)
    .where(and(eq(publicOrgans.id, req.params.id), eq(publicOrgans.campaignId, cid)))
    .limit(1).all();
  if (!orgao) return erro(res, 404, "orgao_inexistente");
  try {
    db.transaction((tx) => {
      const [atual] = tx.select().from(orgMembers)
        .where(and(
          eq(orgMembers.id, b.data.membroId),
          eq(orgMembers.campaignId, cid),
          eq(orgMembers.organId, orgao.id),
        )).limit(1).all();
      if (!atual || atual.status !== "ativo") {
        throw Object.assign(new Error("vinculo_inexistente"), { status: 404 });
      }
      const mundo = mundoAgoraNaTx(tx, cid);
      const inicioMundo = mundo;
      const fimMundo = mundo + b.data.mandatoDias * DIA_MUNDO_MS;
      tx.update(orgMembers).set({
        mandatoInicioMundoMs: inicioMundo, mandatoFimMundoMs: fimMundo,
        updatedAt: new Date(),
      }).where(eq(orgMembers.id, atual.id)).run();
      registrarEventoCivil(tx, {
        campaignId: cid, atorId: req.usuario!.id, characterId: atual.characterId,
        organId: orgao.id, acao: "orgao.mandato_prorrogar", entidade: "org_member",
        entidadeId: atual.id,
        antes: mandatoSnapshot(atual),
        depois: {
          ...mandatoSnapshot(atual),
          // chaves canônicas do contrato δ1 — ms de mundo, nunca wall
          mandatoInicioMs: inicioMundo, mandatoFimMs: fimMundo,
          mandatoInicioMundoMs: inicioMundo, mandatoFimMundoMs: fimMundo,
        },
        memoria: { evidencia: "participacao" },
      });
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404) return erro(res, 404, "vinculo_inexistente");
    throw e;
  }
  res.json({ ok: true });
});

// ---------- F5b-A — avaliação e progressão de cargo (#411) ----------
// Contrato TG v2 `7298291059` + GO parcial Dono `7298456382`: somente
// avaliação + progressão manual + UI. mandato_fim_* e prorrogação ficam
// para F5b-B (adendo relógio lógico `7298478019`) — NÃO implementar aqui.
// Avaliações são append-only (trigger 0068) e internas: o evento civil
// orgao.avaliar classifica 'restrita' — justificativa nunca projeta.

const avaliacaoSchema = z.object({
  periodo: z.string().trim().min(1).max(60),
  resultado: z.enum(["insuficiente", "adequada", "destaque"]),
  justificativa: z.string().trim().min(10).max(2000),
  characterId: z.string().min(1).optional(),
});
const progressaoSchema = z.object({
  novoCargo: z.string().trim().min(1).max(80),
  justificativa: z.string().trim().min(10).max(2000),
});

/** Membro ativo da campanha por id — cross-campanha → null (404). */
function membroAtivoNaCampanha(tx: Parameters<Parameters<typeof db.transaction>[0]>[0] | typeof db, cid: string, memberId: string) {
  return tx.select().from(orgMembers)
    .where(and(eq(orgMembers.id, memberId), eq(orgMembers.campaignId, cid)))
    .limit(1).all()[0] ?? null;
}

/** POST /orgaos/membros/:memberId/avaliacoes — avaliação de desempenho.
 *  tx dupla: INSERT append-only + evento civil orgao.avaliar na mesma
 *  transação. avaliadorId = user do ator (nunca do body); characterId
 *  opcional = avaliador NPC declarado. */
orgaosRouter.post("/membros/:memberId/avaliacoes", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const b = avaliacaoSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  const agora = new Date();
  try {
    db.transaction((tx) => {
      const atual = membroAtivoNaCampanha(tx, cid, req.params.memberId);
      if (!atual || atual.status !== "ativo") {
        throw Object.assign(new Error("vinculo_inexistente"), { status: 404 });
      }
      // characterId = avaliador NPC declarado — valida existência na
      // campanha DENTRO da tx (cross-campanha → 404, nunca FK 500) e
      // exige is_npc (P3-1 INTER #463: "NPC X avaliou" não pode ser
      // forjado com personagem de jogador) e ≠ personagem avaliado.
      if (d.characterId) {
        const [av] = tx.select({ id: characters.id, isNpc: characters.isNpc }).from(characters)
          .where(and(eq(characters.id, d.characterId), eq(characters.campaignId, cid)))
          .limit(1).all();
        if (!av) throw Object.assign(new Error("personagem_inexistente"), { status: 404 });
        if (!av.isNpc || av.id === atual.characterId) {
          throw Object.assign(new Error("avaliador_invalido"), { status: 422 });
        }
      }
      const id = crypto.randomUUID();
      tx.insert(orgMemberAvaliacoes).values({
        id, campaignId: cid, organId: atual.organId, memberId: atual.id,
        avaliadoEm: agora, periodo: d.periodo, resultado: d.resultado,
        justificativa: d.justificativa,
        avaliadorId: req.usuario!.id, characterId: d.characterId ?? null,
        createdAt: agora,
      }).run();
      registrarEventoCivil(tx, {
        campaignId: cid, atorId: req.usuario!.id, characterId: atual.characterId,
        organId: atual.organId, acao: "orgao.avaliar", entidade: "org_member",
        entidadeId: atual.id,
        depois: {
          memberId: atual.id, cargo: atual.cargo, periodo: d.periodo,
          resultado: d.resultado, justificativa: d.justificativa,
        },
      });
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404 || s === 422) return erro(res, s, String((e as Error).message));
    throw e;
  }
  res.status(201).json({ ok: true });
});

/** GET /orgaos/membros/:memberId/avaliacoes — histórico do membro.
 *  MVP: somente mestre (avaliação é interna — contrato §4/§6). */
orgaosRouter.get("/membros/:memberId/avaliacoes", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const membro = membroAtivoNaCampanha(db, cid, req.params.memberId);
  if (!membro) return erro(res, 404, "vinculo_inexistente");
  const lista = db.select().from(orgMemberAvaliacoes)
    .where(and(
      eq(orgMemberAvaliacoes.memberId, membro.id),
      eq(orgMemberAvaliacoes.campaignId, cid),
    ))
    .orderBy(orgMemberAvaliacoes.avaliadoEm, orgMemberAvaliacoes.createdAt)
    .all();
  res.json({ avaliacoes: lista });
});

/** POST /orgaos/membros/:memberId/progressao — promoção de cargo no
 *  MESMO vínculo (inicio/fim/status intactos). tx atômica: UPDATE
 *  cargo + evento orgao.promover. vice/substituto → 400 (são reservas,
 *  use /nomear); mesmo cargo → 400; cargo ocupado por outro ativo →
 *  409. */
orgaosRouter.post("/membros/:memberId/progressao", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const b = progressaoSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const novoCargo = b.data.novoCargo.toLowerCase().trim();
  if (CARGOS_RESERVADOS.has(novoCargo)) return erro(res, 400, "cargo_reservado");
  const agora = new Date();
  try {
    db.transaction((tx) => {
      const atual = membroAtivoNaCampanha(tx, cid, req.params.memberId);
      if (!atual || atual.status !== "ativo") {
        throw Object.assign(new Error("vinculo_inexistente"), { status: 404 });
      }
      if (atual.cargo === novoCargo) {
        throw Object.assign(new Error("sem_mudanca"), { status: 400 });
      }
      const [ocupado] = tx.select({ id: orgMembers.id }).from(orgMembers)
        .where(and(
          eq(orgMembers.organId, atual.organId), eq(orgMembers.cargo, novoCargo),
          eq(orgMembers.status, "ativo"), eq(orgMembers.campaignId, cid),
          sql`${orgMembers.id} != ${atual.id}`,
        )).limit(1).all();
      if (ocupado) throw Object.assign(new Error("cargo_ocupado"), { status: 409 });
      tx.update(orgMembers).set({ cargo: novoCargo, updatedAt: agora })
        .where(eq(orgMembers.id, atual.id)).run();
      registrarEventoCivil(tx, {
        campaignId: cid, atorId: req.usuario!.id, characterId: atual.characterId,
        organId: atual.organId, acao: "orgao.promover", entidade: "org_member",
        entidadeId: atual.id,
        antes: { cargo: atual.cargo },
        depois: { cargo: novoCargo, justificativa: b.data.justificativa },
        memoria: { evidencia: "participacao" },
      });
    });
  } catch (e) {
    const msg = String((e as Error).message);
    if (msg.includes("UNIQUE")) return erro(res, 409, "cargo_ocupado");
    const s = (e as { status?: number }).status;
    if (s === 404) return erro(res, 404, "vinculo_inexistente");
    if (s === 400) return erro(res, 400, msg);
    if (s === 409) return erro(res, 409, msg);
    throw e;
  }
  res.json({ ok: true });
});


// ---------- Representação financeira do órgão ----------

const empresaFinanceiraInput = z.object({
  companyId: z.string().min(1).max(128).optional(),
}).strict();

/** GET /orgaos/:id/empresa-financeira — vínculo administrativo, Mestre-only. */
orgaosRouter.get("/:id/empresa-financeira", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const organ = orgaoDaCampanha(cid, req.params.id);
  if (!organ) return erro(res, 404, "orgao_inexistente");
  const [vinculo] = db.select({
    id: publicOrganCompanies.id,
    companyId: companies.id,
    companyName: companies.name,
    companyCategory: companies.category,
    createdAt: publicOrganCompanies.createdAt,
  }).from(publicOrganCompanies)
    .innerJoin(companies, eq(publicOrganCompanies.companyId, companies.id))
    .where(and(
      eq(publicOrganCompanies.campaignId, cid),
      eq(publicOrganCompanies.organId, organ.id),
      eq(companies.campaignId, cid),
    )).limit(1).all();
  res.json({ vinculo: vinculo ?? null });
});

/** POST /orgaos/:id/empresa-financeira — cria ou associa empresa existente.
 *  Repetir a chamada é seguro: um órgão e uma empresa só podem participar
 *  de um vínculo; não cria empresa nem auditoria duplicada. */
orgaosRouter.post("/:id/empresa-financeira", requirePapel("mestre"), (req, res) => {
  const cid = campanhaId(req);
  const b = empresaFinanceiraInput.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const agora = new Date();
  try {
    const resultado = db.transaction((tx) => {
      const organ = tx.select().from(publicOrgans).where(and(
        eq(publicOrgans.id, req.params.id),
        eq(publicOrgans.campaignId, cid),
      )).limit(1).get();
      if (!organ) throw Object.assign(new Error("orgao_inexistente"), { status: 404 });

      const existente = tx.select().from(publicOrganCompanies).where(and(
        eq(publicOrganCompanies.campaignId, cid),
        eq(publicOrganCompanies.organId, organ.id),
      )).limit(1).get();
      if (existente) {
        if (b.data.companyId && b.data.companyId !== existente.companyId) {
          throw Object.assign(new Error("orgao_ja_vinculado"), { status: 409 });
        }
        const company = tx.select().from(companies).where(and(
          eq(companies.id, existente.companyId), eq(companies.campaignId, cid),
        )).limit(1).get();
        if (!company) throw new Error("vinculo_financeiro_inconsistente");
        return { vinculoId: existente.id, companyId: company.id, companyName: company.name, criado: false };
      }

      let company = b.data.companyId
        ? tx.select().from(companies).where(and(
            eq(companies.id, b.data.companyId), eq(companies.campaignId, cid),
          )).limit(1).get()
        : undefined;
      if (b.data.companyId && !company) {
        throw Object.assign(new Error("empresa_inexistente"), { status: 404 });
      }
      if (company) {
        const dados = (company.data ?? {}) as Record<string, unknown>;
        const organAnterior = dados.app_orgao_id;
        if (typeof organAnterior === "string" && organAnterior !== organ.id) {
          throw Object.assign(new Error("empresa_ja_vinculada"), { status: 409 });
        }
        tx.update(companies).set({
          data: {
            ...dados,
            app_orgao_publico: true,
            app_orgao_id: organ.id,
            app_banco: organ.tipo === "banco" || dados.app_banco === true,
          },
          updatedAt: agora,
        }).where(and(eq(companies.id, company.id), eq(companies.campaignId, cid))).run();
      } else {
        const companyId = crypto.randomUUID();
        const nomeEmpresa = organ.tipo === "banco"
          ? `${organ.nome} — Operações Bancárias`
          : `${organ.nome} — Administração Financeira`;
        tx.insert(companies).values({
          id: companyId, campaignId: cid, name: nomeEmpresa,
          category: "setor_publico",
          description: `Representação financeira do órgão público ${organ.nome}.`,
          status: "ativo",
          data: {
            app_orgao_publico: true,
            app_orgao_id: organ.id,
            app_banco: organ.tipo === "banco",
          },
          createdAt: agora, updatedAt: agora,
        }).run();
        company = tx.select().from(companies).where(eq(companies.id, companyId)).get();
      }
      if (!company) throw new Error("empresa_financeira_nao_criada");

      const vinculoId = crypto.randomUUID();
      tx.insert(publicOrganCompanies).values({
        id: vinculoId, campaignId: cid, organId: organ.id,
        companyId: company.id, createdBy: req.usuario!.id, createdAt: agora,
      }).run();
      tx.insert(auditLogs).values({
        id: crypto.randomUUID(), actorId: req.usuario!.id, campaignId: cid,
        guildId: null, action: "orgao.empresa_financeira.vincular",
        detail: {
          organId: organ.id, companyId: company.id,
          companyName: company.name, criada: !b.data.companyId,
        },
        createdAt: agora,
      }).run();
      return { vinculoId, companyId: company.id, companyName: company.name, criado: true };
    });
    res.status(resultado.criado ? 201 : 200).json({ vinculo: resultado });
  } catch (e) {
    const msg = String((e as Error).message);
    const status = (e as { status?: number }).status;
    if (status === 404) return erro(res, 404, msg);
    if (status === 409 || msg.includes("UNIQUE")) return erro(res, 409, msg.includes("UNIQUE") ? "vinculo_ja_existente" : msg);
    throw e;
  }
});
