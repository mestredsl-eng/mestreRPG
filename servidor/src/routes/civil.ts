// Cadastro civil (1.1.3 fatia 1, #411): registro institucional do
// personagem, separado da ficha. DP-civil: campos públicos visíveis a
// qualquer membro ativo; dadosRestritos só titular + mestre; titular
// auto-declara apenas dadosRestritos + nomeSocial (campos formais são
// documento institucional — mestre/órgão alteram). Eventos em
// civil_registry_events na mesma tx de cada mutação.
import { Router, type Request, type Response } from "express";
import { and, asc, desc, eq, gt, inArray, lt, or, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { campaignTimeline, characters, civilRecords, civilRegistryEvents, memberships, orgMembers, procedures, procedureRequests, publicOrgans, auditLogs } from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";
import { codificarCursor, decodificarCursor } from "../lib/conta-internet.js";
import {
  civilCompleto, civilCreateSchema, civilPatchMestreSchema, civilPatchTitularSchema,
  civilPublico, normalizarTexto, personagemDoUsuario, personagemDoUsuarioNaTx,
  registrarEventoCivil,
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

// ---------- P2 L5 — possivelDuplicata (advisory, sem bloqueio) ----------
// Par normalizado (nomeCivil + dataNascimento) repetido na campanha →
// flag na leitura para o órgão revisar. normalize() do contrato §3.1.
type CivilRow = typeof civilRecords.$inferSelect;
function chaveDuplicata(r: { nomeCivil: string; dataNascimento: string | null }): string {
  return `${normalizarTexto(r.nomeCivil)}|${normalizarTexto(r.dataNascimento ?? "")}`;
}
function mapaDuplicatas(cid: string): Map<string, number> {
  const rows = db.select({ nomeCivil: civilRecords.nomeCivil, dataNascimento: civilRecords.dataNascimento })
    .from(civilRecords).where(eq(civilRecords.campaignId, cid)).all();
  const m = new Map<string, number>();
  for (const r of rows) {
    const k = chaveDuplicata(r);
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return m;
}
function possivelDuplicata(r: CivilRow, mapa: Map<string, number>): boolean {
  return (mapa.get(chaveDuplicata(r)) ?? 0) > 1;
}

// ---------- P2 L2 — gate de lastro civil (contrato 7333843506 §3) ----------
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
function auditNaTx(tx: Tx, actorId: string | undefined, cid: string, action: string, detail: unknown) {
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: actorId ?? null, campaignId: cid,
    guildId: null, action, detail: detail ?? null, createdAt: new Date(),
  }).run();
}

/** Campos formais sensíveis — diff neles exige lastro (contrato §3).
 *  nomeSocial/dadosRestritos seguem PATCH livre. */
const CAMPOS_SENSIVEIS = [
  "situacao", "estadoCivil", "nomeCivil", "dataNascimento",
  "nacionalidade", "sexo", "genero",
] as const;

// Conjuntos de keywords canônicas do mapa tipo↔ato (§3.1) — já
// normalizadas (normalizarTexto remove '_' e acentos).
const KW_OBITO = ["obito"];
const KW_SITUACAO = ["retificacao", "registro", "nascimento", "reconhecimento", "regularizacao"];
const KW_CASAMENTO = ["matrimonio", "uniaoestavel", "casamento"];
const KW_DIVORCIO = ["divorcio", "separacao"];
const KW_RETIFICACAO = ["retificacao", "registro", "nascimento", "reconhecimento", "regularizacao"];

/** Campo dominante + keywords exigidas — prioridade do contrato:
 *  situacao='falecido' > situacao outro > estadoCivil > retificáveis.
 *  Retorna null quando não há diff sensível (PATCH livre). */
function lastroDaMutacao(
  depois: Record<string, unknown>, atual: CivilRow,
): { campo: string; keywords: string[] } | null {
  const mudou = (k: string) => JSON.stringify(depois[k] ?? null) !== JSON.stringify((atual as unknown as Record<string, unknown>)[k] ?? null);
  if (!CAMPOS_SENSIVEIS.some(mudou)) return null;
  if (mudou("situacao")) {
    return depois.situacao === "falecido"
      ? { campo: "situacao", keywords: KW_OBITO }
      : { campo: "situacao", keywords: KW_SITUACAO };
  }
  if (mudou("estadoCivil")) {
    const v = String(depois.estadoCivil ?? "");
    if (/(casad|uniao)/.test(v)) return { campo: "estadoCivil", keywords: KW_CASAMENTO };
    if (/(divorciad|separad)/.test(v)) return { campo: "estadoCivil", keywords: KW_DIVORCIO };
    if (/viuv/.test(v)) return { campo: "estadoCivil", keywords: KW_OBITO };
    return { campo: "estadoCivil", keywords: ["retificacao", "registro"] };
  }
  return { campo: "retificaveis", keywords: KW_RETIFICACAO };
}

/** Valida procedureRequestId NaTx: pedido deferido do MESMO personagem
 *  na campanha, órgão emissor ATIVO (fail-closed extinto), e
 *  procedures.tipo normalizado contém ≥1 keyword do ato dominante. */
function lastroProcedimentoNaTx(
  tx: Tx, cid: string, characterId: string, requestId: string, keywords: string[],
): boolean {
  const [row] = tx.select({ tipo: procedures.tipo })
    .from(procedureRequests)
    .innerJoin(procedures, eq(procedureRequests.procedureId, procedures.id))
    .innerJoin(publicOrgans, eq(procedures.organId, publicOrgans.id))
    .where(and(
      eq(procedureRequests.id, requestId),
      eq(procedureRequests.campaignId, cid),
      eq(procedureRequests.characterId, characterId),
      eq(procedureRequests.status, "deferido"),
      eq(publicOrgans.status, "ativo"),
    )).limit(1).all();
  if (!row) return false;
  const tipoNorm = normalizarTexto(row.tipo);
  return keywords.some((k) => tipoNorm.includes(k));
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
  const papel = isMestre(req) ? "mestre" : titular ? "titular" : "outro";
  const veCompleto = papel !== "outro";
  // L5: advisory de duplicata normalizada — visível a qualquer papel
  // (é metadado de revisão do órgão, não vaza dados restritos).
  const dup = possivelDuplicata(registro, mapaDuplicatas(cid));
  const base = veCompleto ? civilCompleto(registro, papel) : civilPublico(registro);
  res.json({ registro: { ...base, possivelDuplicata: dup } });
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
  // L5: mapa de duplicatas calculado uma vez por request.
  const dups = mapaDuplicatas(cid);
  res.json({
    registros: pagina.map((r) => ({ ...civilPublico(r), possivelDuplicata: possivelDuplicata(r, dups) })),
    proximoCursor,
  });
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
        // L2 (contrato §3): diff em campo sensível exige lastro —
        // procedureRequestId deferido de tipo correspondente ao ato
        // dominante, OU forcarMestre+motivo (override justificado que
        // vai para a trilha + audit). Sem lastro → 409.
        const dominando = lastroDaMutacao(depois, atual);
        let overrideMotivo: string | null = null;
        if (dominando) {
          if (d.procedureRequestId) {
            const ok = lastroProcedimentoNaTx(tx, cid, atual.characterId,
              d.procedureRequestId, dominando.keywords);
            if (!ok) throw Object.assign(new Error("lastro_invalido"), { status: 409, codigo: "lastro_invalido" });
          } else if (d.forcarMestre === true) {
            if (!d.motivo?.trim()) {
              throw Object.assign(new Error("lastro_sem_motivo"), { status: 400, codigo: "lastro_sem_motivo" });
            }
            overrideMotivo = d.motivo;
          } else {
            throw Object.assign(new Error("lastro_obrigatorio"), { status: 409, codigo: "lastro_obrigatorio" });
          }
        }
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
          antes: { ...civilPublico(atual), dadosRestritos: atual.dadosRestritos },
          // Override L2 declarado na trilha: motivo do forcarMestre
          // fica em depois.lastroOverride (contrato §3.2).
          depois: overrideMotivo && dominando
            ? { ...depois, lastroOverride: { motivo: overrideMotivo, campo: dominando.campo } }
            : depois,
          situacaoRegistro: { antes: atual.situacao, depois: depois.situacao },
          camposRestritosAlterados: d.dadosRestritos !== undefined,
        });
        if (overrideMotivo) {
          auditNaTx(tx, req.usuario!.id, cid, "civil.alterar_override_lasttro",
            { registroId: atual.id, characterId: atual.characterId,
              campo: dominando?.campo ?? null, motivo: overrideMotivo });
        }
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
    const cod = (e as { codigo?: string }).codigo;
    if (cod) return erro(res, s ?? 409, cod);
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
