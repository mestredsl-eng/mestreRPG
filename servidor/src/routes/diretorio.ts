// Diretório público de habitantes NPC (#411 — contrato TG 7272581748).
// GET /api/campaigns/:campaignId/diretorio — leitura pública por
// natureza (jogador/mestre/espectador), projeção ALLOWLIST: nunca a
// ficha, atributos, __npc*, membershipId ou dadosRestritos. A ficha
// continua privada — characterId é só um ponteiro opaco.
// Elegibilidade: isNpc ∧ status∈{aprovada,reaberta} ∧
// data.__npcDiretorio.visivel===true — flag independente de
// __npcVisivel (lib/npc-diretorio.ts).
import { Router, type Request, type Response } from "express";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  characters, civilRecords, orgMembers, publicOrgans, territories,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";
import { nomePublicoCanonico } from "../lib/civil-organs.js";
import { npcExpostoPublicamente } from "../lib/npc-visibility.js";
import { tierNpcDe } from "../lib/npc-tier.js";
import { mundoAgoraNaTx } from "../lib/relogio-mundo.js";
import { retratoPublico } from "./personagens.js";

const db = getDb();
export const diretorioRouter = Router({ mergeParams: true });
diretorioRouter.use(requireAuth);

const campanhaId = (req: Request) => req.params.campaignId as string;
const erro = (res: Response, status: number, mensagem: string) => res.status(status).json({ erro: mensagem });

const LIMITE_PADRAO = 50;
const LIMITE_MAX = 100; // contrato §1: limite ≤ 100

function escaparLike(q: string): string {
  return q.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** Nome público canônico em SQL — espelho de nomePublicoCanonico():
 *  civil ativo → nomeSocial ?? nomeCivil ?? characters.name; demais
 *  casos → characters.name. Usado para ordenação, cursor e busca. */
function nomePublicoSql() {
  return sql`case when ${civilRecords.situacao} = 'ativo'
    then coalesce(${civilRecords.nomeSocial}, ${civilRecords.nomeCivil}, ${characters.name})
    else ${characters.name} end`;
}

/** GET / — ?territorioId=&busca=&limite=&cursor=. Cursor opaco
 *  base64(JSON [nomePublico, id]) — ordenação (nomePublico ASC
 *  case-insensitive, id ASC), estável e sem COUNT. */
diretorioRouter.get("/", requirePapel("mestre", "jogador", "espectador"), (req, res) => {
  const cid = campanhaId(req);

  const territorioId = typeof req.query.territorioId === "string" && req.query.territorioId.trim()
    ? req.query.territorioId.trim() : null;
  if (territorioId) {
    const [t] = db.select({ id: territories.id }).from(territories)
      .where(and(eq(territories.id, territorioId), eq(territories.campaignId, cid)))
      .limit(1).all();
    if (!t) return erro(res, 400, "territorio_invalido");
  }

  const busca = typeof req.query.busca === "string" ? req.query.busca.trim().slice(0, 120) : "";

  let limite = LIMITE_PADRAO;
  if (req.query.limite !== undefined) {
    const n = Number(req.query.limite);
    if (!Number.isInteger(n) || n < 1) return erro(res, 400, "limite_invalido");
    limite = Math.min(LIMITE_MAX, n);
  }

  let cursor: { nome: string; id: string } | null = null;
  if (typeof req.query.cursor === "string" && req.query.cursor) {
    try {
      const dec = JSON.parse(Buffer.from(req.query.cursor, "base64").toString("utf8"));
      if (!Array.isArray(dec) || typeof dec[0] !== "string" || typeof dec[1] !== "string") throw new Error("formato");
      cursor = { nome: dec[0], id: dec[1] };
    } catch {
      return erro(res, 400, "cursor_invalido");
    }
  }

  const nomeExpr = nomePublicoSql();
  // lower() dos DOIS lados no SQL: sqlite lower() é ASCII-only e JS
  // toLowerCase() não — comparar no banco evita divergência de cursor.
  const nomeOrd = sql`lower(${nomeExpr})`;

  const rows = db.select({
    personagem: characters,
    civilNomeCivil: civilRecords.nomeCivil,
    civilNomeSocial: civilRecords.nomeSocial,
    civilSituacao: civilRecords.situacao,
  }).from(characters)
    .leftJoin(civilRecords, and(
      eq(civilRecords.characterId, characters.id),
      eq(civilRecords.campaignId, cid),
    ))
    .where(and(
      eq(characters.campaignId, cid),
      eq(characters.isNpc, true),
      inArray(characters.status, ["aprovada", "reaberta"]),
      sql`json_type(${characters.data}, '$.__npcDiretorio.visivel') = 'true'`,
      territorioId
        ? sql`json_extract(${characters.data}, '$.__npc.territorioId') = ${territorioId}`
        : undefined,
      busca
        ? sql`(${nomeExpr} LIKE ${`%${escaparLike(busca)}%`} ESCAPE '\\'
            OR json_extract(${characters.data}, '$.__npc.perfil') LIKE ${`%${escaparLike(busca)}%`} ESCAPE '\\')`
        : undefined,
      cursor
        ? sql`(${nomeOrd} > lower(${cursor.nome})
            OR (${nomeOrd} = lower(${cursor.nome}) AND ${characters.id} > ${cursor.id}))`
        : undefined,
    ))
    .orderBy(sql`${nomeOrd} ASC`, asc(characters.id))
    .limit(limite + 1)
    .all();

  const pagina = rows.slice(0, limite);
  const idsPagina = pagina.map((r) => r.personagem.id);

  // Territórios de origem (nome público) — batch, sem N+1.
  const terrIds = [...new Set(pagina.map((r) => {
    const t = (r.personagem.data as Record<string, unknown> | null)?.__npc as Record<string, unknown> | undefined;
    return typeof t?.territorioId === "string" ? t.territorioId : null;
  }).filter((x): x is string => !!x))];
  const terrMap = new Map<string, { id: string; nome: string }>();
  if (terrIds.length) {
    for (const t of db.select({ id: territories.id, nome: territories.nome }).from(territories)
      .where(and(eq(territories.campaignId, cid), inArray(territories.id, terrIds))).all()) {
      terrMap.set(t.id, t);
    }
  }

  // Vínculo orgânico público vigente — batch por personagem.
  // F5b-B: mandatoEncerrado derivado do relógio de mundo (fim <=
  // mundoAgora) — expõe a marca, nunca oculta o vínculo (δ1 §3d).
  const mundo = db.transaction((tx) => mundoAgoraNaTx(tx, cid));
  const orgMap = new Map<string, { id: string; nome: string; sigla: string | null; cargo: string; mandatoEncerrado: boolean }>();
  if (idsPagina.length) {
    for (const m of db.select({
      characterId: orgMembers.characterId,
      organId: orgMembers.organId,
      cargo: orgMembers.cargo,
      mandatoFimMundoMs: orgMembers.mandatoFimMundoMs,
      nome: publicOrgans.nome,
      sigla: publicOrgans.sigla,
    }).from(orgMembers)
      .innerJoin(publicOrgans, eq(publicOrgans.id, orgMembers.organId))
      .where(and(
        eq(orgMembers.campaignId, cid),
        eq(orgMembers.status, "ativo"),
        inArray(orgMembers.characterId, idsPagina),
      )).all()) {
      if (!orgMap.has(m.characterId)) orgMap.set(m.characterId, {
        id: m.organId, nome: m.nome, sigla: m.sigla, cargo: m.cargo,
        mandatoEncerrado: m.mandatoFimMundoMs != null && m.mandatoFimMundoMs <= mundo,
      });
    }
  }

  const ultimo = pagina[pagina.length - 1];
  // Cursor guarda o nome ORIGINAL (sem toLowerCase JS): o predicado e o
  // ORDER BY aplicam lower() do SQLite (ASCII-only) dos dois lados —
  // lower("Érica")="Érica" no SQL, mas "érica" em JS; gravar o valor
  // rebaixado em JS fazia a linha que gerou o cursor (e vizinhas
  // acentuadas) serem excluídas da página seguinte (P2 Dono 7279095350).
  const nextCursor = rows.length > limite && ultimo
    ? Buffer.from(JSON.stringify([nomePublicoCanonico(
        ultimo.civilSituacao == null ? null : {
          nomeCivil: ultimo.civilNomeCivil ?? "",
          nomeSocial: ultimo.civilNomeSocial,
          situacao: ultimo.civilSituacao,
        },
        ultimo.personagem.name), ultimo.personagem.id]), "utf8").toString("base64")
    : null;

  res.json({
    diretorio: pagina.map((r) => {
      const p = r.personagem;
      const dados = (p.data ?? {}) as Record<string, unknown>;
      const npc = (dados.__npc ?? {}) as Record<string, unknown>;
      const civil = r.civilSituacao == null ? null : {
        nomeCivil: r.civilNomeCivil ?? "",
        nomeSocial: r.civilNomeSocial,
        situacao: r.civilSituacao,
      };
      const nomePublico = nomePublicoCanonico(civil, p.name);
      const terrId = typeof npc.territorioId === "string" ? npc.territorioId : null;
      const terr = terrId ? terrMap.get(terrId) ?? null : null;
      return {
        characterId: p.id,
        nomePublico,
        perfil: typeof npc.perfil === "string" ? npc.perfil : null,
        tier: tierNpcDe(dados),
        // Lacuna declarada (contrato §5): ocupação institucional exige
        // futura ampliação do catálogo de perfis — hoje null.
        ocupacao: null,
        territorioId: terr?.id ?? null,
        territorio: terr?.nome ?? null,
        orgao: orgMap.get(p.id) ?? null,
        // Retrato só quando a ficha já está exposta — diretório nunca
        // antecipa a liberação da ficha (npcExpostoPublicamente).
        retrato: npcExpostoPublicamente(p) ? retratoPublico(p) : null,
      };
    }),
    nextCursor,
  });
});
