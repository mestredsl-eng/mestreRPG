// Cadastro civil (1.1.3 fatia 1, #411): registro institucional do
// personagem, separado da ficha. DP-civil: campos públicos visíveis a
// qualquer membro ativo; dadosRestritos só titular + mestre; titular
// auto-declara apenas dadosRestritos + nomeSocial (campos formais são
// documento institucional — mestre/órgão alteram). Eventos em
// civil_registry_events na mesma tx de cada mutação.
import { Router, type Request, type Response } from "express";
import { and, asc, desc, eq, gt, inArray, lt, or, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { campaignTimeline, characters, civilRecords, civilRegistryEvents, memberships, orgMembers, publicOrgans } from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";
import { codificarCursor, decodificarCursor } from "../lib/conta-internet.js";
import {
  civilCompleto, civilCreateSchema, civilPatchMestreSchema, civilPatchTitularSchema,
  civilPublico, personagemDoUsuario, personagemDoUsuarioNaTx, registrarEventoCivil,
} from "../lib/civil-organs.js";
import { mandatoVigenteSql, mundoAgoraNaTx } from "../lib/relogio-mundo.js";

const db = getDb();
export const civilRouter = Router({ mergeParams: true });
civilRouter.use(requireAuth);

const campanhaId = (req: Request) => req.params.campaignId as string;
const erro = (res: Response, status: number, mensagem: string) => res.status(status).json({ erro: mensagem });
const isMestre = (req: Request) => req.membership?.role === "mestre";

// P2 (TG 7260852877): listagens públicas com cursor opaco + limite
// server-side — /civil keyset por id (imutável/estável); /eventos
// keyset (createdAt,id) DESC como nas rotas Internet. limite default
// 50, teto 500.
const LIMITE_PADRAO = 50;
const LIMITE_MAX = 500;
function limiteDe(req: Request): number {
  return Math.min(LIMITE_MAX, Math.max(1, Number(req.query.limite) || LIMITE_PADRAO));
}
/** Cursor opaco keyset por id: base64url do próprio id. */
function codificarCursorId(id: string): string {
  return Buffer.from(id, "utf8").toString("base64url");
}
function decodificarCursorId(cursor: string): string | null {
  try {
    const s = Buffer.from(cursor, "base64url").toString("utf8");
    // round-trip canônico: base64url do Node ignora chars fora do
    // alfabeto — '!!!x!!!' decodificaria para lixo sem erro.
    if (s.length === 0 || s.length > 100 || codificarCursorId(s) !== cursor) return null;
    return s;
  } catch {
    return null;
  }
}
/** Escapa curingas do LIKE do SQLite (\ % _) — q nunca é padrão. */
function escaparLike(q: string): string {
  return q.replace(/[\\%_]/g, (c) => `\\${c}`);
}

function registroDoPersonagem(cid: string, characterId: string) {
  const [r] = db.select().from(civilRecords)
    .where(and(eq(civilRecords.campaignId, cid), eq(civilRecords.characterId, characterId)))
    .limit(1).all();
  return r ?? null;
}

/** GET /civil/personagens/:characterId — leitura com DP-civil:
 *  mestre e titular veem completo; demais membros veem só público.
 *  404 tanto para "sem registro" quanto cross-campanha (uniforme). */
civilRouter.get("/personagens/:characterId", requirePapel("mestre", "jogador"), (req, res) => {
  const cid = campanhaId(req);
  const characterId = req.params.characterId;
  const registro = registroDoPersonagem(cid, characterId);
  if (!registro) return erro(res, 404, "registro_civil_inexistente");
  const titular = personagemDoUsuario(cid, characterId, req.usuario!.id);
  const veCompleto = isMestre(req) || titular !== null;
  res.json({ registro: veCompleto ? civilCompleto(registro) : civilPublico(registro) });
});

/** GET /civil?q=&limite=&cursor= — busca por nome civil/social paginada
 *  (P2 TG 7260852877): keyset por id ASC, limite default 50/teto 500,
 *  q como LIKE escapado server-side. Só campos públicos na saída —
 *  registro restrito não vaza existência por dados internos. */
civilRouter.get("/", requirePapel("mestre", "jogador"), (req, res) => {
  const cid = campanhaId(req);
  const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
  const limite = limiteDe(req);
  const cursorRaw = typeof req.query.cursor === "string" && req.query.cursor ? req.query.cursor : null;
  const cursor = cursorRaw ? decodificarCursorId(cursorRaw) : null;
  if (cursorRaw && !cursor) return erro(res, 400, "cursor_invalido");
  const padrao = q ? `%${escaparLike(q)}%` : null;
  const rows = db.select().from(civilRecords)
    .where(and(
      eq(civilRecords.campaignId, cid),
      cursor ? gt(civilRecords.id, cursor) : undefined,
      padrao ? or(
        sql`${civilRecords.nomeCivil} LIKE ${padrao} ESCAPE '\\'`,
        sql`${civilRecords.nomeSocial} LIKE ${padrao} ESCAPE '\\'`,
      ) : undefined,
    ))
    .orderBy(asc(civilRecords.id))
    .limit(limite + 1) // +1 detecta próxima página sem COUNT
    .all();
  const pagina = rows.slice(0, limite);
  const proximoCursor = rows.length > limite && pagina.length
    ? codificarCursorId(pagina[pagina.length - 1].id)
    : null;
  res.json({ registros: pagina.map((r) => civilPublico(r)), proximoCursor });
});

/** POST /civil — mestre cria para qualquer personagem; jogador cria
 *  registro próprio (situacao inicial 'registro_pendente' se não
 *  informado — auto-declaração não é registro formal). */
civilRouter.post("/", requirePapel("mestre", "jogador"), (req, res) => {
  const cid = campanhaId(req);
  const b = civilCreateSchema.safeParse(req.body);
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const [char] = db.select({ id: characters.id, status: characters.status })
    .from(characters)
    .where(and(eq(characters.id, b.data.characterId), eq(characters.campaignId, cid)))
    .limit(1).all();
  if (!char) return erro(res, 404, "personagem_inexistente");
  if (char.status === "arquivado") return erro(res, 404, "personagem_inexistente");

  const mestre = isMestre(req);
  if (!mestre) {
    // jogador: só para o próprio personagem e sem forjar situação formal
    const proprio = personagemDoUsuario(cid, b.data.characterId, req.usuario!.id);
    if (!proprio || proprio.isMestre) return erro(res, 404, "personagem_inexistente");
  }
  const agora = new Date();
  const id = crypto.randomUUID();
  const situacao = mestre
    ? (b.data.situacao ?? "ativo")
    : "registro_pendente"; // auto-declaração nunca nasce 'ativo'
  try {
    db.transaction((tx) => {
      // TOCTOU: revalida posse dentro da tx antes do insert
      if (!mestre) {
        if (!personagemDoUsuarioNaTx(tx, cid, b.data.characterId, req.usuario!.id)) {
          throw Object.assign(new Error("perdeu_posse"), { status: 404 });
        }
      }
      tx.insert(civilRecords).values({
        id, campaignId: cid, characterId: b.data.characterId,
        nomeCivil: b.data.nomeCivil, nomeSocial: b.data.nomeSocial ?? null,
        dataNascimento: b.data.dataNascimento ?? null,
        sexo: b.data.sexo ?? null, genero: b.data.genero ?? null,
        estadoCivil: b.data.estadoCivil ?? null, nacionalidade: b.data.nacionalidade ?? null,
        dadosRestritos: b.data.dadosRestritos ?? {},
        situacao, createdAt: agora, updatedAt: agora,
      }).run();
      registrarEventoCivil(tx, {
        campaignId: cid, atorId: req.usuario!.id, characterId: b.data.characterId,
        acao: "civil.criar", entidade: "civil_record", entidadeId: id,
        // P2: snapshot completo dos campos públicos de domínio (sem
        // dadosRestritos — a flag camposRestritosAlterados declara).
        depois: {
          nomeCivil: b.data.nomeCivil, nomeSocial: b.data.nomeSocial ?? null,
          dataNascimento: b.data.dataNascimento ?? null,
          sexo: b.data.sexo ?? null, genero: b.data.genero ?? null,
          estadoCivil: b.data.estadoCivil ?? null,
          nacionalidade: b.data.nacionalidade ?? null, situacao,
        },
        situacaoRegistro: { antes: null, depois: situacao },
        camposRestritosAlterados: !!b.data.dadosRestritos && Object.keys(b.data.dadosRestritos).length > 0,
      });
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404) return erro(res, 404, "personagem_inexistente");
    if (String((e as Error).message).includes("UNIQUE")) {
      return erro(res, 409, "registro_ja_existe");
    }
    throw e;
  }
  res.status(201).json({ registro: { id, situacao } });
});

/** PATCH /civil/:id — mestre altera qualquer campo; titular altera
 *  SOMENTE dadosRestritos + nomeSocial do próprio registro. */
civilRouter.patch("/:id", requirePapel("mestre", "jogador"), (req, res) => {
  const cid = campanhaId(req);
  const [atual] = db.select().from(civilRecords)
    .where(and(eq(civilRecords.id, req.params.id), eq(civilRecords.campaignId, cid)))
    .limit(1).all();
  if (!atual) return erro(res, 404, "registro_inexistente");

  const mestre = isMestre(req);
  const titular = personagemDoUsuario(cid, atual.characterId, req.usuario!.id);
  if (!mestre && !titular) return erro(res, 404, "registro_inexistente"); // IDOR → 404 uniforme

  const agora = new Date();
  try {
    db.transaction((tx) => {
      if (mestre) {
        const b = civilPatchMestreSchema.safeParse(req.body);
        if (!b.success) throw Object.assign(new Error("dados_invalidos"), { status: 400 });
        const d = b.data;
        const depois = {
          nomeCivil: d.nomeCivil ?? atual.nomeCivil,
          nomeSocial: d.nomeSocial === undefined ? atual.nomeSocial : d.nomeSocial,
          dataNascimento: d.dataNascimento === undefined ? atual.dataNascimento : d.dataNascimento,
          sexo: d.sexo === undefined ? atual.sexo : d.sexo,
          genero: d.genero === undefined ? atual.genero : d.genero,
          estadoCivil: d.estadoCivil === undefined ? atual.estadoCivil : d.estadoCivil,
          nacionalidade: d.nacionalidade === undefined ? atual.nacionalidade : d.nacionalidade,
          dadosRestritos: d.dadosRestritos ?? atual.dadosRestritos,
          situacao: d.situacao ?? atual.situacao,
        };
        tx.update(civilRecords).set({ ...depois, updatedAt: agora })
          .where(eq(civilRecords.id, atual.id)).run();
        // Promoção formal pendente→validado emite marcador de domínio
        // 'civil.validar' (TG 7259841438) — civil.alterar nunca promove.
        const promovendo = atual.situacao === "registro_pendente"
          && !!depois.situacao && depois.situacao !== "registro_pendente";
        registrarEventoCivil(tx, {
          campaignId: cid, atorId: req.usuario!.id, characterId: atual.characterId,
          acao: promovendo ? "civil.validar" : "civil.alterar",
          entidade: "civil_record", entidadeId: atual.id,
          // antes carrega dadosRestritos para o diff do evento; a trilha
          // é visível integral só ao mestre — não-mestre recebe projeção
          // mínima {id,acao,createdAt}.
          antes: { ...civilPublico(atual), dadosRestritos: atual.dadosRestritos }, depois,
          situacaoRegistro: { antes: atual.situacao, depois: depois.situacao },
          camposRestritosAlterados: d.dadosRestritos !== undefined,
        });
      } else {
        // titular: allowlist estrita — dadosRestritos + nomeSocial apenas
        const b = civilPatchTitularSchema.safeParse(req.body);
        if (!b.success) throw Object.assign(new Error("dados_invalidos"), { status: 400 });
        // TOCTOU: revalida posse dentro da tx
        if (!personagemDoUsuarioNaTx(tx, cid, atual.characterId, req.usuario!.id)) {
          throw Object.assign(new Error("perdeu_posse"), { status: 404 });
        }
        const depois = {
          nomeSocial: b.data.nomeSocial === undefined ? atual.nomeSocial : b.data.nomeSocial,
          dadosRestritos: b.data.dadosRestritos ?? atual.dadosRestritos,
        };
        tx.update(civilRecords).set({ ...depois, updatedAt: agora })
          .where(eq(civilRecords.id, atual.id)).run();
        registrarEventoCivil(tx, {
          campaignId: cid, atorId: req.usuario!.id, characterId: atual.characterId,
          acao: "civil.alterar", entidade: "civil_record", entidadeId: atual.id,
          // evento do titular registra SÓ o que ele pode mudar — nunca
          // vaza campos formais no diff; situacaoRegistro declara que o
          // titular nunca muda situação (TG 7259841438).
          antes: { nomeSocial: atual.nomeSocial, dadosRestritos: atual.dadosRestritos, situacao: atual.situacao },
          depois,
          situacaoRegistro: { antes: atual.situacao, depois: atual.situacao },
          camposRestritosAlterados: b.data.dadosRestritos !== undefined,
        });
      }
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 400) return erro(res, 400, "dados_invalidos");
    if (s === 404) return erro(res, 404, "registro_inexistente");
    throw e;
  }
  res.json({ ok: true });
});

/** GET /civil/eventos?organId=&characterId= — trilha consultável.
 *  Mestre: qualquer órgão/personagem da campanha. Não-mestre:
 *  - organId: só eventos do órgão onde tem vínculo ativo;
 *  - characterId: só o PRÓPRIO personagem titular (histórico F2);
 *  - sem escopo válido → 404 `escopo_invalido` (sem enumeração).
 *  Filtros combinam por AND quando ambos presentes. */
civilRouter.get("/eventos", requirePapel("mestre", "jogador"), (req, res) => {
  const cid = campanhaId(req);
  const organId = typeof req.query.organId === "string" ? req.query.organId : null;
  const characterId = typeof req.query.characterId === "string" ? req.query.characterId : null;
  const mestre = isMestre(req);
  if (!mestre) {
    // cada escopo pedido precisa estar autorizado — organId exige
    // vínculo ativo no órgão; characterId exige ser o próprio titular.
    // Um parâmetro inválido já nega (AND entre escopos).
    if (organId) {
      // F5b-B: mandato de mundo vencido não autoriza escopo de órgão —
      // tx de leitura para mundoAgoraNaTx (mesmo relógio das mutações).
      const vinculo = db.transaction((tx) => tx.select({ id: orgMembers.id }).from(orgMembers)
        .innerJoin(memberships, eq(orgMembers.membershipId, memberships.id))
        .where(and(
          eq(orgMembers.campaignId, cid), eq(orgMembers.organId, organId),
          eq(orgMembers.status, "ativo"), eq(memberships.userId, req.usuario!.id),
          eq(memberships.status, "ativo"),
          mandatoVigenteSql(mundoAgoraNaTx(tx, cid)),
        )).limit(1).all()[0]);
      if (!vinculo) return erro(res, 404, "escopo_invalido");
    }
    if (characterId) {
      const proprio = personagemDoUsuario(cid, characterId, req.usuario!.id);
      if (!proprio) return erro(res, 404, "escopo_invalido");
    }
    if (!organId && !characterId) return erro(res, 404, "escopo_invalido");
  } else if (characterId) {
    // mestre: personagem precisa ser da campanha (id global de outra
    // campanha não é prova de pertencimento)
    const [char] = db.select({ id: characters.id }).from(characters)
      .where(and(eq(characters.id, characterId), eq(characters.campaignId, cid)))
      .limit(1).all();
    if (!char) return erro(res, 404, "escopo_invalido");
  }
  // P2 (TG 7260852877): mesma paginação de /civil — keyset
  // (createdAt,id) DESC, trilha mais recente primeiro.
  const limite = limiteDe(req);
  const cursorRaw = typeof req.query.cursor === "string" && req.query.cursor ? req.query.cursor : null;
  const cursor = cursorRaw ? decodificarCursor(cursorRaw) : null;
  if (cursorRaw && !cursor) return erro(res, 400, "cursor_invalido");
  // P2-2 (INTER #463): a classificação vive na PROJEÇÃO campaign_timeline,
  // não na tabela-fonte — sem este filtro o escopo mínimo {id,acao,createdAt}
  // vazava a EXISTÊNCIA de atos 'restrita' (ex.: orgao.avaliar) ao avaliado.
  // Não-mestre só recebe eventos cuja projeção é 'publica'; evento sem
  // projeção fica de fora (fail-closed).
  const fontesPublicas = mestre ? null : db.select({ fonteId: campaignTimeline.fonteId })
    .from(campaignTimeline)
    .where(and(
      eq(campaignTimeline.campaignId, cid),
      eq(campaignTimeline.fonteTipo, "civil_registry_event"),
      eq(campaignTimeline.visibilidade, "publica"),
    ));
  const rows = db.select().from(civilRegistryEvents)
    .where(and(
      eq(civilRegistryEvents.campaignId, cid),
      organId ? eq(civilRegistryEvents.organId, organId) : undefined,
      characterId ? eq(civilRegistryEvents.characterId, characterId) : undefined,
      fontesPublicas ? inArray(civilRegistryEvents.id, fontesPublicas) : undefined,
      cursor ? or(
        lt(civilRegistryEvents.createdAt, cursor.createdAt),
        and(
          eq(civilRegistryEvents.createdAt, cursor.createdAt),
          lt(civilRegistryEvents.id, cursor.messageId),
        ),
      ) : undefined,
    ))
    .orderBy(desc(civilRegistryEvents.createdAt), desc(civilRegistryEvents.id))
    .limit(limite + 1)
    .all();
  const pagina = rows.slice(0, limite);
  const ultimo = pagina[pagina.length - 1];
  const proximoCursor = rows.length > limite && ultimo
    ? codificarCursor(ultimo.createdAt, ultimo.id)
    : null;
  // F3 (adjudicação TG #411): membro não-mestre recebe timeline mínima —
  // atorId/antes/depois/entidadeId podem vazar ids internos e dados de
  // terceiros; timeline rica para membros exige desenho próprio.
  res.json({
    eventos: mestre
      ? pagina
      : pagina.map((e) => ({ id: e.id, acao: e.acao, createdAt: e.createdAt })),
    proximoCursor,
  });
});
