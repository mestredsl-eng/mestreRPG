import express, { Router } from "express";
import { createReadStream, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { resolve, extname, sep } from "node:path";
import { and, desc, eq, getTableColumns, inArray, isNull, lt, notInArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, CAMINHOS } from "../db/index.js";
import { config } from "../config.js";
import { files, folders, memberships, users, notes, noteAttachments, sessions, worldRoutes } from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel, permissoesDe } from "../lib/permissoes.js";
import { limiteUsuario } from "../lib/ratelimit.js";
import { carregarConfigRegras } from "../lib/regras.js";
import { audit } from "../lib/audit.js";
import { emitirCampanha } from "../lib/io.js";
import { classificarConteudoArquivo, inicioDoArquivo } from "../lib/conteudo-arquivo.js";

const db = getDb();
export const arquivosRouter = Router({ mergeParams: true });
arquivosRouter.use(requireAuth);

type Arquivo = typeof files.$inferSelect;
type Pasta = typeof folders.$inferSelect;

// ---------- constantes de segurança ----------
const EXT_PERMITIDAS = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico",
  "pdf", "txt", "md", "csv", "json", "xml",
  "doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp",
  "mp3", "wav", "ogg", "m4a", "flac",
  "mp4", "webm", "mov", "mkv", "avi",
  "zip", "7z", "rar",
]);
const EXT_BLOQUEADAS = new Set([
  "exe", "dll", "msi", "bat", "cmd", "ps1", "vbs", "js", "jse", "wsf", "scr", "com", "pif",
  "reg", "lnk", "hta", "cpl", "jar", "app", "dmg", "pkg", "deb", "rpm", "run", "sh", "bash",
  "sys", "drv", "iso", "img", "swf", "html", "htm", "svg",
]);
const MIMES_PERIGOSOS = /javascript|ecmascript|x-msdownload|x-sh/i;

function extensaoSegura(nome: string): string {
  const ext = extname(nome).slice(1).toLowerCase().replace(/[^a-z0-9]/g, "");
  return ext.slice(0, 10);
}

/** Valida assinatura real (magic bytes) dos formatos de imagem aceitos. */
export function assinaturaImagemOk(ext: string, buf: Buffer): boolean {
  const b = buf;
  switch (ext) {
    case "png": return b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a;
    case "jpg":
    case "jpeg": return b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    case "gif": return b.length > 6 && b.toString("ascii", 0, 3) === "GIF";
    case "webp": return b.length > 12 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP";
    case "bmp": return b.length > 2 && b[0] === 0x42 && b[1] === 0x4d;
    case "ico": return b.length > 4 && b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0;
    default: return true;
  }
}

function formatoPermitido(ext: string, extras: string[]): boolean {
  const e = ext.toLowerCase();
  if (EXT_BLOQUEADAS.has(e)) return false;
  if (MIMES_PERIGOSOS.test(e)) return false;
  return EXT_PERMITIDAS.has(e) || extras.map((x) => x.toLowerCase().replace(/^\./, "")).includes(e);
}

function dirCampanha(cid: string) {
  return resolve(CAMINHOS.arquivos, cid);
}
export function caminhoFisico(cid: string, storageName: string) {
  const base = dirCampanha(cid);
  const p = resolve(base, storageName);
  return p.startsWith(base + sep) || p === base ? p : null;
}
export function caminhoLixeira(cid: string, storageName: string) {
  return resolve(dirCampanha(cid), ".lixeira", storageName);
}
export function garantirDir(cid: string) {
  mkdirSync(dirCampanha(cid), { recursive: true });
  mkdirSync(resolve(dirCampanha(cid), ".lixeira"), { recursive: true });
}

export function arquivoVisivel(f: Arquivo, usuarioId: string, ehMestre: boolean, membershipIds: Set<string>): boolean {
  if (f.status === "pendente" || f.status === "rejeitado") return f.uploadedBy === usuarioId || ehMestre;
  if (f.visibility === "mestre") return ehMestre;
  if (f.visibility === "publica") return true;
  const recips = (f.recipients ?? []) as string[];
  return recips.includes(usuarioId) || recips.some((r) => membershipIds.has(r));
}

function arquivoSerializavel(f: Arquivo, mapaUsers: Map<string, { username: string; displayName: string | null }>) {
  const u = mapaUsers.get(f.uploadedBy);
  return {
    id: f.id, folderId: f.folderId, folderPath: f.folderPath,
    fileName: f.fileName, displayName: f.displayName ?? f.fileName,
    description: f.description, category: f.category,
    mimeType: f.mimeType, sizeBytes: f.sizeBytes, status: f.status,
    visibility: f.visibility, recipients: f.recipients,
    uploadedBy: f.uploadedBy, uploader: u ? { username: u.username, displayName: u.displayName } : null,
    ehMeu: false, // preenchido na listagem
    createdAt: f.createdAt, updatedAt: f.updatedAt,
  };
}

async function mapaUsuarios(ids: string[]) {
  if (!ids.length) return new Map<string, { username: string; displayName: string | null }>();
  const rows = await db.select({ id: users.id, username: users.username, displayName: users.displayName }).from(users).where(inArray(users.id, ids));
  return new Map(rows.map((r) => [r.id, r]));
}

// ---------- pastas ----------

/** GET /api/campaigns/:cid/arquivos/pastas — árvore de pastas */
arquivosRouter.get("/pastas", requirePapel("mestre", "jogador", "espectador"), async (req, res) => {
  const lista = await db.select().from(folders).where(eq(folders.campaignId, req.params.campaignId));
  res.json({ pastas: lista });
});

const pastaSchema = z.object({
  name: z.string().min(1).max(120),
  parentId: z.string().nullable().optional(),
});

/** POST /api/campaigns/:cid/arquivos/pastas — criar pasta (mestre) */
arquivosRouter.post("/pastas", requirePapel("mestre"), async (req, res) => {
  const body = pastaSchema.safeParse(req.body);
  if (!body.success) { res.status(400).json({ erro: "Dados inválidos" }); return; }
  const cid = req.params.campaignId;
  if (body.data.parentId) {
    const [p] = await db.select().from(folders).where(and(eq(folders.id, body.data.parentId), eq(folders.campaignId, cid))).limit(1);
    if (!p) { res.status(400).json({ erro: "Pasta pai não encontrada" }); return; }
  }
  const id = crypto.randomUUID();
  await db.insert(folders).values({ id, campaignId: cid, parentId: body.data.parentId ?? null, name: body.data.name, createdBy: req.usuario!.id, createdAt: new Date() });
  emitirCampanha(cid, "arquivos:atualizados", {});
  res.status(201).json({ id });
});

/** PATCH /api/campaigns/:cid/arquivos/pastas/:id — renomear/mover/configurar (mestre) */
arquivosRouter.patch("/pastas/:id", requirePapel("mestre"), async (req, res) => {
  const cid = req.params.campaignId;
  const [p] = await db.select().from(folders).where(and(eq(folders.id, req.params.id), eq(folders.campaignId, cid))).limit(1);
  if (!p) { res.status(404).json({ erro: "Pasta não encontrada" }); return; }
  const body = pastaSchema.partial().extend({ allowPlayerUploads: z.boolean().optional() }).safeParse(req.body);
  if (!body.success) { res.status(400).json({ erro: "Dados inválidos" }); return; }
  const d = body.data;
  if (d.parentId !== undefined && d.parentId !== null) {
    if (d.parentId === p.id) { res.status(400).json({ erro: "Pasta não pode ser pai de si mesma" }); return; }
    const [novoPai] = await db.select().from(folders).where(and(eq(folders.id, d.parentId), eq(folders.campaignId, cid))).limit(1);
    if (!novoPai) { res.status(400).json({ erro: "Pasta pai não encontrada" }); return; }
    // previne ciclo: sobe a árvore a partir do novo pai
    let atual: string | null = novoPai.parentId;
    const visitados = new Set<string>([p.id]);
    while (atual) {
      if (visitados.has(atual)) { res.status(400).json({ erro: "Movimento criaria ciclo" }); return; }
      visitados.add(atual);
      const [prox] = await db.select({ parentId: folders.parentId }).from(folders).where(eq(folders.id, atual)).limit(1);
      atual = prox?.parentId ?? null;
    }
  }
  await db.update(folders).set({
    name: d.name ?? p.name,
    parentId: d.parentId !== undefined ? d.parentId : p.parentId,
    allowPlayerUploads: d.allowPlayerUploads ?? p.allowPlayerUploads,
  }).where(eq(folders.id, p.id));
  emitirCampanha(cid, "arquivos:atualizados", {});
  res.json({ ok: true });
});

/** DELETE /api/campaigns/:cid/arquivos/pastas/:id — só se vazia (mestre) */
arquivosRouter.delete("/pastas/:id", requirePapel("mestre"), async (req, res) => {
  const cid = req.params.campaignId;
  const [p] = await db.select().from(folders).where(and(eq(folders.id, req.params.id), eq(folders.campaignId, cid))).limit(1);
  if (!p) { res.status(404).json({ erro: "Pasta não encontrada" }); return; }
  const [filho] = await db.select({ id: folders.id }).from(folders).where(eq(folders.parentId, p.id)).limit(1);
  const [arq] = await db.select({ id: files.id }).from(files).where(eq(files.folderId, p.id)).limit(1);
  if (filho || arq) { res.status(409).json({ erro: "Pasta não está vazia" }); return; }
  await db.delete(folders).where(eq(folders.id, p.id));
  emitirCampanha(cid, "arquivos:atualizados", {});
  res.json({ ok: true });
});

// ---------- arquivos ----------

/** GET /api/campaigns/:cid/arquivos — lista visível ao requisitante.
 * Paginação keyset (createdAt,id); as condições de visibilidade são aplicadas
 * no SQL antes do LIMIT, sem materializar a biblioteca inteira em memória. */
// SQLite lower()/LIKE sem ICU só comparam ASCII sem distinção de caixa.
// Preserve a busca Unicode do antigo filtro JavaScript para conteúdo em português.
function textoArquivoParaBuscaSql(
  coluna: typeof files.displayName | typeof files.fileName | typeof files.description,
) {
  let expressao = sql`lower(coalesce(${coluna}, ''))`;
  const acentos: readonly (readonly [string, string])[] = [
    ["Á", "á"], ["À", "à"], ["Â", "â"], ["Ã", "ã"], ["Ä", "ä"],
    ["É", "é"], ["È", "è"], ["Ê", "ê"], ["Ë", "ë"],
    ["Í", "í"], ["Ì", "ì"], ["Î", "î"], ["Ï", "ï"],
    ["Ó", "ó"], ["Ò", "ò"], ["Ô", "ô"], ["Õ", "õ"], ["Ö", "ö"],
    ["Ú", "ú"], ["Ù", "ù"], ["Û", "û"], ["Ü", "ü"], ["Ç", "ç"],
  ];
  for (const [maiuscula, minuscula] of acentos) {
    expressao = sql`replace(${expressao}, ${maiuscula}, ${minuscula})`;
  }
  return expressao;
}

arquivosRouter.get("/", requirePapel("mestre", "jogador", "espectador"), async (req, res) => {
  const cid = req.params.campaignId;
  const usuarioId = req.usuario!.id;
  const membershipId = req.membership!.id;
  const ehMestre = req.membership!.role === "mestre";
  const ehEspectador = req.membership!.role === "espectador";
  const regras = await carregarConfigRegras(cid);
  if (ehEspectador && (!regras.arquivos.espectadorVe || permissoesDe(req.membership).verBiblioteca === false)) {
    res.status(403).json({ erro: "Espectador sem acesso à biblioteca" }); return;
  }

  const limiteRaw = req.query.limite;
  const buscaRaw = req.query.q;
  const pastaRaw = req.query.pasta;
  const categoriaRaw = req.query.categoria;
  const statusRaw = req.query.status;
  const pediuPaginacao = limiteRaw !== undefined || req.query.cursor !== undefined;
  let limite = 50;
  if (limiteRaw !== undefined) {
    const valorLimite = typeof limiteRaw === "string" && /^\d+$/.test(limiteRaw)
      ? Number(limiteRaw)
      : Number.NaN;
    if (!Number.isSafeInteger(valorLimite) || valorLimite < 1 || valorLimite > 200) {
      res.status(400).json({ erro: "limite_invalido", limiteMaximo: 200 }); return;
    }
    limite = valorLimite;
  }
  if ((buscaRaw !== undefined && (typeof buscaRaw !== "string" || buscaRaw.trim().length > 120))
    || (pastaRaw !== undefined && (typeof pastaRaw !== "string" || pastaRaw.length > 128))
    || (categoriaRaw !== undefined && (typeof categoriaRaw !== "string" || categoriaRaw.trim().length > 120))
    || (statusRaw !== undefined && (typeof statusRaw !== "string"
      || !["", "aprovado", "pendente", "rejeitado"].includes(statusRaw.trim())))) {
    res.status(400).json({ erro: "filtro_invalido" }); return;
  }
  const busca = typeof buscaRaw === "string" ? buscaRaw.trim() : "";
  const pasta = typeof pastaRaw === "string" ? pastaRaw : "";
  const categoria = typeof categoriaRaw === "string" ? categoriaRaw.trim() : "";
  const status = typeof statusRaw === "string" ? statusRaw.trim() : "";
  let cursor: { ms: number; id: string } | null = null;
  if (req.query.cursor !== undefined) {
    const cursorRaw = typeof req.query.cursor === "string" ? req.query.cursor : "";
    if (!cursorRaw || cursorRaw.length > 300) {
      res.status(400).json({ erro: "cursor_invalido" }); return;
    }
    try {
      const valor = JSON.parse(Buffer.from(cursorRaw, "base64url").toString("utf8"));
      if (typeof valor.ms === "number"
        && Number.isSafeInteger(valor.ms)
        && Number.isFinite(new Date(valor.ms).getTime())
        && typeof valor.id === "string"
        && valor.id.length > 0
        && valor.id.length <= 128) cursor = valor;
    } catch { /* cursor inválido tratado abaixo */ }
    if (!cursor) { res.status(400).json({ erro: "cursor_invalido" }); return; }
  }
  if (status && !["aprovado", "pendente", "rejeitado"].includes(status)) {
    res.status(400).json({ erro: "status_invalido" }); return;
  }

  // Equivalente SQL exato de arquivoVisivel: pendente/rejeitado só para
  // o remetente ou Mestre; os demais respeitam mestre/pública/selecionada.
  const pendenteOuRejeitado = inArray(files.status, ["pendente", "rejeitado"]);
  const destinatario = sql`EXISTS (
    SELECT 1
    FROM json_each(
      CASE
        WHEN json_valid(${files.recipients}) = 1 THEN
          CASE
            WHEN json_type(${files.recipients}) = 'array'
              THEN ${files.recipients}
            ELSE '[]'
          END
        ELSE '[]'
      END
    ) AS recipient
    WHERE recipient.value IN (${usuarioId}, ${membershipId})
  )`;
  const visibilidade = or(
    and(pendenteOuRejeitado, ehMestre ? sql`1 = 1` : eq(files.uploadedBy, usuarioId)),
    and(
      notInArray(files.status, ["pendente", "rejeitado"]),
      or(
        ...(ehMestre ? [eq(files.visibility, "mestre")] : []),
        eq(files.visibility, "publica"),
        and(eq(files.visibility, "selecionada"), destinatario),
      )!,
    ),
  )!;
  const conds = [eq(files.campaignId, cid), visibilidade];
  if (status) conds.push(eq(files.status, status));
  if (pasta === "raiz") conds.push(isNull(files.folderId));
  else if (pasta && pasta !== "todos") conds.push(eq(files.folderId, pasta));
  if (categoria) conds.push(sql`trim(coalesce(${files.category}, '')) = ${categoria}`);
  if (busca) {
    const q = busca.toLowerCase().replace(/[\\%_]/g, (char) => `\\${char}`);
    const padrao = `%${q}%`;
    const nome = textoArquivoParaBuscaSql(files.displayName);
    const nomeOriginal = textoArquivoParaBuscaSql(files.fileName);
    const descricao = textoArquivoParaBuscaSql(files.description);
    conds.push(sql`(
      ${nome} LIKE ${padrao} ESCAPE '\\'
      OR ${nomeOriginal} LIKE ${padrao} ESCAPE '\\'
      OR ${descricao} LIKE ${padrao} ESCAPE '\\'
    )`);
  }
  if (cursor) {
    conds.push(or(
      lt(files.createdAt, new Date(cursor.ms)),
      and(eq(files.createdAt, new Date(cursor.ms)), lt(files.id, cursor.id)),
    )!);
  }

  // recipients usa mode=json no schema. Projete-o como texto validado para
  // que uma linha legada corrompida não seja desserializada por Drizzle antes
  // da normalização fail-closed; mantém arrays válidos e converte o restante em [].
  const { recipients: _colunaRecipientsIgnorada, ...colunasSemRecipients } = getTableColumns(files);
  void _colunaRecipientsIgnorada;
  const consulta = db.select({
    ...colunasSemRecipients,
    recipients: sql<string>`CASE
      WHEN json_valid(${files.recipients}) = 1 THEN
        CASE
          WHEN json_type(${files.recipients}) = 'array'
            THEN ${files.recipients}
          ELSE '[]'
        END
      ELSE '[]'
    END`,
  }).from(files)
    .where(and(...conds))
    .orderBy(desc(files.createdAt), desc(files.id));
  // Sem limite/cursor explícito, preserva a resposta histórica completa.
  // As telas otimizadas sempre pedem limite e percorrem as páginas por cursor.
  const rows = pediuPaginacao ? await consulta.limit(limite + 1) : await consulta;
  const paginaBruta = pediuPaginacao ? rows.slice(0, limite) : rows;
  const pagina: Arquivo[] = paginaBruta.map((f) => {
    let recipients: string[] = [];
    try {
      const valor = JSON.parse(f.recipients ?? "[]") as unknown;
      if (Array.isArray(valor)) recipients = valor.filter((item): item is string => typeof item === "string");
    } catch { /* SQL já falha fechado; proteção adicional para qualquer driver */ }
    return { ...f, recipients };
  });
  const ultimo = pagina[pagina.length - 1];
  const nextCursor = pediuPaginacao && rows.length > limite && ultimo
    ? Buffer.from(JSON.stringify({ ms: ultimo.createdAt.getTime(), id: ultimo.id })).toString("base64url")
    : null;
  const mapa = await mapaUsuarios([...new Set(pagina.map((f) => f.uploadedBy))]);
  res.json({
    arquivos: pagina.map((f) => ({ ...arquivoSerializavel(f, mapa), ehMeu: f.uploadedBy === usuarioId })),
    nextCursor,
    limites: { tamanhoMaxMb: config.arquivos.tamanhoMaxMb },
    config: { jogadoresEnviam: regras.arquivos.jogadoresEnviam ?? true, espectadorVe: regras.arquivos.espectadorVe ?? true },
  });
});

/** POST /api/campaigns/:cid/arquivos/upload — corpo binário cru (octet-stream) */
// Upload é a operação mais custosa da API (grava até ~30MB em disco).
// O limiter vem antes do express.raw para rejeitar excesso sem bufferizar o corpo.
arquivosRouter.post("/upload", requirePapel("mestre", "jogador"), limiteUsuario({ nome: "upload", janelaMs: 5 * 60_000, max: 40 }), express.raw({ type: () => true, limit: `${config.arquivos.tamanhoMaxMb + 5}mb` }), async (req, res) => {
  const cid = req.params.campaignId;
  const papel = req.membership!.role;
  const nomeHeader = String(req.headers["x-file-name"] ?? "");
  let fileName: string;
  try {
    fileName = decodeURIComponent(nomeHeader).slice(0, 255) || "arquivo";
  } catch {
    res.status(400).json({ erro: "Nome de arquivo inválido" });
    return;
  }
  const ext = extensaoSegura(fileName);
  const buffer = req.body as Buffer;

  const regras = await carregarConfigRegras(cid);
  const maxMb = config.arquivos.tamanhoMaxMb;
  const extras = [...(regras.arquivos.formatosExtras ?? []), ...(config.arquivos.formatosExtras ?? [])];
  if (!formatoPermitido(ext, extras)) { res.status(415).json({ erro: `Formato .${ext || "?"} não permitido` }); return; }
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) { res.status(400).json({ erro: "Arquivo vazio" }); return; }
  if (buffer.length > maxMb * 1024 * 1024) { res.status(413).json({ erro: `Arquivo excede o limite de ${maxMb} MB` }); return; }

  // conteúdo real: para extensões de imagem, valida a assinatura (magic bytes)
  // — impede renomear executável/script como .png para burlar a extensão.
  if (["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico"].includes(ext) && !assinaturaImagemOk(ext, buffer)) {
    res.status(415).json({ erro: "Conteúdo do arquivo não corresponde a uma imagem válida" }); return;
  }

  const mimeDeclarado = String(req.headers["x-file-mime"] ?? "application/octet-stream").slice(0, 120);
  if (MIMES_PERIGOSOS.test(mimeDeclarado)) { res.status(415).json({ erro: "Tipo de arquivo não permitido" }); return; }

  const folderId = typeof req.headers["x-folder-id"] === "string" && req.headers["x-folder-id"] ? String(req.headers["x-folder-id"]) : null;
  if (folderId) {
    const [p] = await db.select().from(folders).where(and(eq(folders.id, folderId), eq(folders.campaignId, cid))).limit(1);
    if (!p) { res.status(400).json({ erro: "Pasta não encontrada" }); return; }
  }

  // permissões de envio
  let status = "aprovado";
  let visibility = "mestre";
  let recipients: string[] | null = null;
  if (papel !== "mestre") {
    if (!regras.arquivos.jogadoresEnviam) { res.status(403).json({ erro: "Envio de arquivos bloqueado nesta campanha" }); return; }
    status = "pendente";
    visibility = "mestre"; // jogador envia p/ aprovação do mestre
  } else {
    const vis = String(req.headers["x-visibility"] ?? "mestre");
    if (["mestre", "publica", "selecionada"].includes(vis)) visibility = vis;
    const rec = String(req.headers["x-recipients"] ?? "");
    if (vis === "selecionada" && rec) {
      const ids = rec.split(",").map((s) => s.trim()).filter(Boolean);
      const validos = await db.select({ userId: memberships.userId }).from(memberships)
        .where(and(eq(memberships.campaignId, cid), eq(memberships.status, "ativo"), inArray(memberships.userId, ids)));
      if (validos.length !== ids.length) { res.status(400).json({ erro: "Destinatários inválidos" }); return; }
      recipients = ids;
    }
  }

  // anexo direto a uma anotação (Etapa 11): x-note-id vincula o arquivo à nota
  const noteId = typeof req.headers["x-note-id"] === "string" && req.headers["x-note-id"] ? String(req.headers["x-note-id"]).slice(0, 64) : null;
  if (noteId) {
    const [nota] = await db.select({ id: notes.id, ownerId: notes.ownerId }).from(notes)
      .where(and(eq(notes.id, noteId), eq(notes.campaignId, cid))).limit(1);
    if (!nota) { res.status(400).json({ erro: "Anotação não encontrada" }); return; }
    if (nota.ownerId !== req.usuario!.id && papel !== "mestre") { res.status(403).json({ erro: "Só o dono da anotação anexa arquivos" }); return; }
  }

  const id = crypto.randomUUID();
  const storageName = `${id}.${ext || "bin"}`;
  // O MIME persistido é o canônico da classificação de conteúdo —
  // nunca o valor arbitrário declarado pelo cliente. A entrega GET
  // reclassifica de qualquer forma (arquivos antigos/incluídos).
  const classeUpload = classificarConteudoArquivo(storageName, buffer.subarray(0, 8192));
  const mimeType = classeUpload.mime === "text/plain; charset=utf-8" ? "text/plain" : classeUpload.mime;
  const displayName = String(req.headers["x-display-name"] ?? "").slice(0, 200) || null;
  const description = String(req.headers["x-description"] ?? "").slice(0, 2000) || null;
  const category = String(req.headers["x-category"] ?? "").slice(0, 120) || null;

  garantirDir(cid);
  const destino = caminhoFisico(cid, storageName)!;
  try {
    // O nome é UUID, mas wx também garante que uma colisão nunca sobrescreva
    // um arquivo preexistente que não pertence a esta requisição.
    writeFileSync(destino, buffer, { flag: "wx" });
  } catch {
    res.status(500).json({ erro: "Falha ao gravar arquivo" }); return;
  }

  try {
    // Metadados e vínculo à anotação confirmam juntos; se qualquer FK/trigger
    // falhar, SQLite reverte ambos antes da compensação no filesystem.
    db.transaction((tx) => {
      tx.insert(files).values({
        id, campaignId: cid, folderId, folderPath: "/",
        fileName, displayName, description, category,
        storageName, mimeType, sizeBytes: buffer.length,
        status, visibility, recipients,
        uploadedBy: req.usuario!.id, createdAt: new Date(), updatedAt: new Date(),
      }).run();
      if (noteId) {
        tx.insert(noteAttachments).values({
          id: crypto.randomUUID(), noteId, fileId: id,
          createdBy: req.usuario!.id, createdAt: new Date(),
        }).onConflictDoNothing().run();
      }
    });
  } catch (erro) {
    // O arquivo só é removido porque writeFileSync(wx) confirmou posse exclusiva.
    try {
      rmSync(destino, { force: true });
    } catch (erroLimpeza) {
      console.error("[arquivos] rollback físico do upload falhou", {
        fileId: id,
        erro: String(erroLimpeza),
      });
    }
    console.error("[arquivos] registro transacional do upload falhou", {
      fileId: id,
      campanhaId: cid,
      erro: String(erro),
    });
    res.status(500).json({ erro: "Falha ao registrar o arquivo e seu vínculo" });
    return;
  }
  await audit(req, "arquivo.enviado", { fileId: id, fileName, status });
  emitirCampanha(cid, "arquivos:atualizados", {});
  res.status(201).json({ id });
});

/** GET /api/campaigns/:cid/arquivos/:fileId — download/visualização (permissão revalidada) */
/** GET /mapas — catálogo enxuto de imagens aprovadas para o Editor cartográfico.
 *  Não carrega documentos, anexos nem arquivos invisíveis; páginas por cursor.
 *  `ids` resolve referências já usadas por caminhos/lugares, sem varrer a biblioteca. */
arquivosRouter.get("/mapas", requirePapel("mestre"), async (req, res) => {
  const cid = req.params.campaignId;
  const idsRaw = req.query.ids;
  const limiteRaw = req.query.limite;
  const cursorRaw = req.query.cursor;
  const buscaRaw = req.query.busca;
  const busca = typeof buscaRaw === "string" ? buscaRaw.trim() : "";
  const ids = typeof idsRaw === "string"
    ? [...new Set(idsRaw.split(",").map((id) => id.trim()))]
    : null;
  if (idsRaw !== undefined && (typeof idsRaw !== "string" || !ids || ids.length < 1
    || ids.length > 100 || ids.some((id) => !id || id.length > 128))
    || (buscaRaw !== undefined && typeof buscaRaw !== "string") || busca.length > 120) {
    res.status(400).json({ erro: "filtro_invalido", limiteMaximo: 100 });
    return;
  }

  const limite = limiteRaw === undefined ? 50 : Number(limiteRaw);
  if ((limiteRaw !== undefined && (typeof limiteRaw !== "string" || ! /^\d+$/.test(limiteRaw)))
    || !Number.isSafeInteger(limite) || limite < 1 || limite > 50) {
    res.status(400).json({ erro: "paginacao_invalida", limiteMaximo: 50 });
    return;
  }

  let cursor: { ms: number; id: string } | null = null;
  if (cursorRaw !== undefined) {
    if (typeof cursorRaw !== "string" || cursorRaw.length > 300) {
      res.status(400).json({ erro: "cursor_invalido" });
      return;
    }
    try {
      const dec = JSON.parse(Buffer.from(cursorRaw, "base64url").toString());
      const data = new Date(dec?.ms);
      if (!Number.isSafeInteger(dec?.ms) || !Number.isFinite(data.getTime())
        || typeof dec?.id !== "string" || !dec.id || dec.id.length > 128) throw new Error("cursor");
      cursor = { ms: dec.ms, id: dec.id };
    } catch {
      res.status(400).json({ erro: "cursor_invalido" });
      return;
    }
  }

  const filtros = [
    eq(files.campaignId, cid),
    // A vitrine normal mostra apenas imagens aprovadas. A consulta pontual
    // por IDs serve para resolver mapas já vinculados, inclusive legado pendente/rejeitado.
    ...(!ids ? [eq(files.status, "aprovado")] : []),
    sql`${files.mimeType} LIKE 'image/%'`,
    ...(ids ? [inArray(files.id, ids)] : []),
    ...(!ids && busca ? [(() => {
      const q = busca.toLowerCase().replace(/[\\%_]/g, (char) => `\\${char}`);
      const padrao = `%${q}%`;
      const nome = textoArquivoParaBuscaSql(files.displayName);
      const nomeOriginal = textoArquivoParaBuscaSql(files.fileName);
      return or(
        sql`${nome} LIKE ${padrao} ESCAPE '\\'`,
        sql`${nomeOriginal} LIKE ${padrao} ESCAPE '\\'`,
      )!;
    })()] : []),
    ...(!ids && cursor ? [or(
      lt(files.createdAt, new Date(cursor.ms)),
      and(eq(files.createdAt, new Date(cursor.ms)), lt(files.id, cursor.id)),
    )!] : []),
  ];
  const rows = await db.select({
    id: files.id,
    displayName: files.displayName,
    fileName: files.fileName,
    mimeType: files.mimeType,
    status: files.status,
    createdAt: files.createdAt,
  }).from(files).where(and(...filtros))
    .orderBy(desc(files.createdAt), desc(files.id))
    .limit(ids ? 100 : limite + 1)
    .all();
  const pagina = ids ? rows : rows.slice(0, limite);
  const ultimo = pagina[pagina.length - 1];
  const nextCursor = !ids && rows.length > limite && ultimo
    ? Buffer.from(JSON.stringify({ ms: ultimo.createdAt.getTime(), id: ultimo.id })).toString("base64url")
    : null;
  res.json({
    arquivos: pagina.map(({ createdAt: _createdAt, ...arquivo }) => ({
      ...arquivo,
    })),
    nextCursor,
  });
});

arquivosRouter.get("/:fileId", requirePapel("mestre", "jogador", "espectador"), async (req, res) => {
  const cid = req.params.campaignId;
  const [f] = await db.select().from(files).where(and(eq(files.id, req.params.fileId), eq(files.campaignId, cid))).limit(1);
  if (!f) { res.status(404).json({ erro: "Arquivo não encontrado" }); return; }
  const ehMestre = req.membership!.role === "mestre";
  if (req.membership!.role === "espectador") {
    const regras = await carregarConfigRegras(cid);
    if (!regras.arquivos.espectadorVe || permissoesDe(req.membership).verBiblioteca === false) {
      res.status(403).json({ erro: "Sem permissão" }); return;
    }
  }
  const membershipIds = new Set([req.usuario!.id, req.membership!.id]);
  if (!arquivoVisivel(f, req.usuario!.id, ehMestre, membershipIds)) { res.status(403).json({ erro: "Sem permissão" }); return; }
  if (!f.storageName) { res.status(404).json({ erro: "Arquivo físico não registrado" }); return; }
  const caminho = caminhoFisico(cid, f.storageName);
  if (!caminho || !existsSync(caminho)) {
    // tenta recuperar da lixeira
    const lix = caminhoLixeira(cid, f.storageName);
    if (existsSync(lix)) {
      try { renameSync(lix, caminho!); } catch { res.status(404).json({ erro: "Arquivo indisponível" }); return; }
    } else { res.status(404).json({ erro: "Arquivo indisponível" }); return; }
  }
  const querDownload = req.query.download === "1";
  const nomeExib = f.displayName ?? f.fileName;
  // Entrega segura: o mimeType persistido/declarante não é prova —
  // a classificação usa extensão do storageName + conteúdo real.
  // Vale para arquivos novos, antigos, importados e restaurados.
  const classe = classificarConteudoArquivo(f.storageName ?? "", inicioDoArquivo(caminho!));
  const inline = classe.inline && !querDownload;
  res.setHeader("Content-Type", classe.mime);
  res.setHeader("Content-Disposition", `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(nomeExib)}`);
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (!inline) {
    // camada extra para qualquer resposta não-preview: sandbox impede
    // script mesmo que um cliente ignore o Content-Disposition.
    res.setHeader("Content-Security-Policy", "sandbox; frame-ancestors 'self'");
  }
  createReadStream(caminho!).pipe(res);
});

const editarSchema = z.object({
  fileName: z.string().min(1).max(255).optional(),
  displayName: z.string().max(200).nullable().optional(),
  description: z.string().max(2000).nullable().optional(),
  category: z.string().max(120).nullable().optional(),
  folderId: z.string().nullable().optional(),
  visibility: z.enum(["mestre", "publica", "selecionada"]).optional(),
  recipients: z.array(z.string()).max(100).optional(),
});

/** PATCH /api/campaigns/:cid/arquivos/:fileId — editar/mover (dono ou mestre) */
arquivosRouter.patch("/:fileId", requirePapel("mestre", "jogador"), async (req, res) => {
  const cid = req.params.campaignId;
  const [f] = await db.select().from(files).where(and(eq(files.id, req.params.fileId), eq(files.campaignId, cid))).limit(1);
  if (!f) { res.status(404).json({ erro: "Arquivo não encontrado" }); return; }
  const ehMestre = req.membership!.role === "mestre";
  const ehDono = f.uploadedBy === req.usuario!.id;
  if (!ehMestre && !ehDono) { res.status(403).json({ erro: "Sem permissão" }); return; }
  const body = editarSchema.safeParse(req.body);
  if (!body.success) { res.status(400).json({ erro: "Dados inválidos", detalhes: body.error.issues }); return; }
  const d = body.data;

  // não-mestre só edita o próprio arquivo enquanto pendente, e só campos básicos
  if (!ehMestre) {
    if (f.status !== "pendente") { res.status(403).json({ erro: "Arquivo já moderado" }); return; }
    if (d.folderId !== undefined || d.visibility !== undefined || d.recipients !== undefined || d.fileName !== undefined) {
      res.status(403).json({ erro: "Apenas o mestre move/altera visibilidade" }); return;
    }
  }
  if (d.folderId) {
    const [p] = await db.select().from(folders).where(and(eq(folders.id, d.folderId), eq(folders.campaignId, cid))).limit(1);
    if (!p) { res.status(400).json({ erro: "Pasta não encontrada" }); return; }
  }
  // se o arquivo está em uso como mapa de mesa virtual, tirar a visibilidade
  // pública quebraria a exibição para jogadores/espectadores — bloqueia (P3)
  const novaVisibilidade = d.visibility ?? f.visibility;
  if (novaVisibilidade !== "publica") {
    const rows = await db.select({ v: sql<string | null>`vtt_state` }).from(sessions).where(eq(sessions.campaignId, cid));
    const emUso = rows.some((r) => {
      if (!r.v) return false;
      try {
        const vtt = JSON.parse(r.v) as { mapa?: { fileId?: string } | null };
        return vtt?.mapa?.fileId === f.id;
      } catch { return false; }
    });
    if (emUso) {
      res.status(409).json({ erro: "Arquivo está em uso como mapa de uma sessão — remova o mapa antes de alterar a visibilidade" });
      return;
    }
  }
  let recips: string[] | null | undefined;
  if (d.visibility === "selecionada" && d.recipients !== undefined) {
    const validos = await db.select({ userId: memberships.userId }).from(memberships)
      .where(and(eq(memberships.campaignId, cid), eq(memberships.status, "ativo"), inArray(memberships.userId, d.recipients)));
    if (validos.length !== d.recipients.length) { res.status(400).json({ erro: "Destinatários inválidos" }); return; }
    recips = d.recipients;
  }
  await db.update(files).set({
    fileName: d.fileName ?? f.fileName,
    displayName: d.displayName !== undefined ? d.displayName : f.displayName,
    description: d.description !== undefined ? d.description : f.description,
    category: d.category !== undefined ? d.category : f.category,
    folderId: d.folderId !== undefined ? d.folderId : f.folderId,
    visibility: d.visibility ?? f.visibility,
    recipients: recips !== undefined ? recips : (d.visibility && d.visibility !== "selecionada" ? null : f.recipients),
    updatedAt: new Date(),
  }).where(eq(files.id, f.id));
  await audit(req, "arquivo.atualizado", { fileId: f.id });
  emitirCampanha(cid, "arquivos:atualizados", {});
  res.json({ ok: true });
});

/** PATCH /api/campaigns/:cid/arquivos/:fileId/moderacao — aprovar/rejeitar (mestre) */
arquivosRouter.patch("/:fileId/moderacao", requirePapel("mestre"), async (req, res) => {
  const cid = req.params.campaignId;
  const acao = String((req.body as { acao?: string })?.acao ?? "");
  if (!["aprovar", "rejeitar"].includes(acao)) { res.status(400).json({ erro: "Ação inválida" }); return; }
  const [f] = await db.select().from(files).where(and(eq(files.id, req.params.fileId), eq(files.campaignId, cid))).limit(1);
  if (!f) { res.status(404).json({ erro: "Arquivo não encontrado" }); return; }
  await db.update(files).set({ status: acao === "aprovar" ? "aprovado" : "rejeitado", updatedAt: new Date() }).where(eq(files.id, f.id));
  await audit(req, `arquivo.${acao === "aprovar" ? "aprovado" : "rejeitado"}`, { fileId: f.id });
  emitirCampanha(cid, "arquivos:atualizados", {});
  res.json({ ok: true });
});

/** DELETE /api/campaigns/:cid/arquivos/:fileId — dono ou mestre; físico vai p/ lixeira */
arquivosRouter.delete("/:fileId", requirePapel("mestre", "jogador", "espectador"), async (req, res) => {
  const cid = req.params.campaignId;
  const [f] = await db.select().from(files).where(and(eq(files.id, req.params.fileId), eq(files.campaignId, cid))).limit(1);
  if (!f) { res.status(404).json({ erro: "Arquivo não encontrado" }); return; }
  const ehMestre = req.membership!.role === "mestre";
  const ehDono = f.uploadedBy === req.usuario!.id;
  if (!ehMestre && !ehDono) { res.status(403).json({ erro: "Sem permissão" }); return; }
  const rotaReferenciada = await db.select({ id: worldRoutes.id }).from(worldRoutes)
    .where(and(eq(worldRoutes.campaignId, cid), eq(worldRoutes.mapaFileId, f.id))).limit(1).get();
  if (rotaReferenciada) {
    res.status(409).json({
      erro: "arquivo_referenciado_em_caminho",
      mensagem: "Este mapa está vinculado a um ou mais caminhos. Remova a referência antes de excluir o arquivo.",
    });
    return;
  }
  if (f.storageName) {
    const origem = caminhoFisico(cid, f.storageName);
    const destino = caminhoLixeira(cid, f.storageName);
    if (origem && existsSync(origem)) {
      try { mkdirSync(resolve(dirCampanha(cid), ".lixeira"), { recursive: true }); renameSync(origem, destino); } catch { /* segue sem mover */ }
    }
  }
  await db.delete(files).where(eq(files.id, f.id));
  await audit(req, "arquivo.removido", { fileId: f.id, fileName: f.fileName });
  emitirCampanha(cid, "arquivos:atualizados", {});
  res.json({ ok: true });
});
