// Testes HTTP do Editor Cartográfico (#546).
// Banco temporário exclusivo com migrações oficiais. Nunca toca no banco real da campanha.
// Executar: npx tsx --test servidor/testes/editor-cartografico-http.test.ts
import assert from "node:assert/strict";
import { describe, it, before, beforeEach, afterEach } from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { AddressInfo } from "node:net";

const RAIZ_REPO = resolve(fileURLToPath(import.meta.url), "..", "..", "..");

// ---------- Banco temporário exclusivo (env definidos antes de qualquer importação que use getDb) ----------
const TMP = mkdtempSync(join(tmpdir(), "editor-cartografico-http-"));
const BANCO = join(TMP, "banco", "mestre-rpg.db");
const ARQUIVOS = join(TMP, "arquivos", "campanhas");
const BACKUPS = join(TMP, "backups");
const STATE = join(TMP, "state");

process.env.MESTRE_BANCO = BANCO;
process.env.MESTRE_ARQUIVOS = ARQUIVOS;
process.env.MESTRE_BACKUPS = BACKUPS;
process.env.MESTRE_STATE_DIR = STATE;

const userId = "usr-editor-http";
const campaignId = "cmp-editor-http";
const token = "token-editor-http-secreto";

let getDb: () => ReturnType<import("../src/db/index.js").Db>;
let schema: typeof import("../src/db/schema.js");
let db: ReturnType<import("../src/db/index.js").Db>;
let navRouter: ReturnType<typeof import("../src/routes/nav.js")>["navRouter"];

async function bootstrap() {
  const auth = spawnSync("node", [join(RAIZ_REPO, "scripts", "autorizar-bootstrap.mjs"), "--confirmar-provisionamento"], {
    env: { ...process.env }, encoding: "utf8",
  });
  if (auth.status !== 0) throw new Error(`autorizar-bootstrap falhou: status=${auth.status}\nstdout=${auth.stdout}\nstderr=${auth.stderr}`);
  const mig = spawnSync("node", [join(RAIZ_REPO, "servidor", "dist", "db", "migrate.js")], {
    env: { ...process.env }, encoding: "utf8",
  });
  if (mig.status !== 0) throw new Error(`migrate falhou: status=${mig.status}\nstdout=${mig.stdout}\nstderr=${mig.stderr}`);
  // Somente após bootstrap+migrate importa módulos que inicializam getDb().
  const idx = await import("../src/db/index.js");
  getDb = idx.getDb;
  db = getDb();
  schema = await import("../src/db/schema.js");
  const nav = await import("../src/routes/nav.js");
  navRouter = nav.navRouter;
}

async function setup() {
  await db.delete(schema.worldPlaces);
  await db.delete(schema.authSessions);
  await db.delete(schema.memberships);
  await db.delete(schema.campaigns);
  await db.delete(schema.users);

  const agora = new Date();
  await db.insert(schema.users).values({
    id: userId, username: "mestre-http", passwordHash: "x", email: "m@e.com",
    displayName: "Mestre HTTP", createdAt: agora, updatedAt: agora,
  });
  await db.insert(schema.campaigns).values({
    id: campaignId, name: "Campanha HTTP", ownerId: userId, createdAt: agora, updatedAt: agora,
  });
  await db.insert(schema.memberships).values({
    id: "mem-http", campaignId, userId, role: "mestre", status: "ativo",
    permissions: "{}", createdAt: agora, updatedAt: agora,
  });
  const password = await import("../src/lib/password.js");
  await db.insert(schema.authSessions).values({
    id: "sess-http", userId, tokenHash: await password.hashToken(token),
    expiresAt: new Date(Date.now() + 1000 * 60 * 60), createdAt: agora,
  });
}

describe("editor cartográfico - rotas lugares (HTTP real)", () => {
  let server: ReturnType<typeof createServer>;
  let baseUrl: string;

  before(async () => {
    try {
      await bootstrap();
      await setup();
    } catch (err: unknown) {
      const causa = err instanceof Error ? err.cause ?? err : String(err);
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`setup falhou: ${msg}\nCAUSA: ${causa instanceof Error ? causa.stack : causa}`);
    }
  });

  beforeEach(async () => {
    const express = await import("express");
    const app = express.default();
    app.use(express.json({ limit: "2mb" }));
    const { campanhaIORouter } = await import("../src/routes/campanha-io.js");
    app.use("/api/campaigns", campanhaIORouter);
    app.use("/api/campaigns/:campaignId", navRouter);
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    try { server.close(); } catch {}
  });

  async function req(method: string, path: string, body?: unknown, headers?: Record<string, string>, auth = true) {
    const url = new URL(path, baseUrl);
    const h: Record<string, string> = auth ? { authorization: `Bearer ${token}` } : {};
    const opts: RequestInit = { method, headers: { ...h, ...headers } };
    if (body !== undefined) {
      opts.headers = { ...opts.headers, "content-type": "application/json" } as Record<string, string>;
      opts.body = JSON.stringify(body);
    }
    return fetch(url.toString(), opts);
  }

  async function criarLugar(body: unknown) {
    return req("POST", `/api/campaigns/${campaignId}/lugares`, body);
  }

  it("POST /lugares cria lugar com placeTypeId válido", async () => {
    const r = await criarLugar({
      nome: "Taverna do Porto",
      tipo: "comercio",
      acesso: "livre",
      placeTypeId: 20,
      posX: 0.2,
      posY: 0.3,
    });
    assert.strictEqual(r.status, 201);
    const json = await r.json() as { lugar: { id: string; nome: string; placeTypeId: number | null } };
    assert.strictEqual(json.lugar.nome, "Taverna do Porto");
    assert.strictEqual(json.lugar.placeTypeId, 20);
  });

  it("importação nova valida os lugares e remove referências a territórios não exportados", async () => {
    const { exportarPacote } = await import("../src/lib/estado.js");
    const criado = await criarLugar({ nome: "Lugar para importar", tipo: "comercio", posX: 0.2, posY: 0.3 });
    assert.equal(criado.status, 201);
    const pacote = await exportarPacote(campaignId);
    const novoId = "cmp-editor-importado";
    const base = { ...pacote, campanhaId: novoId, estado: { ...pacote.estado, memberships: [] } };
    const exportado = pacote.estado.worldPlaces?.find((p) => p.nome === "Lugar para importar");
    assert.ok(exportado);
    const lugar = { ...exportado, campaignId: novoId, id: "lugar-importado", territoryId: "territorio-nao-exportado" };
    const importar = (worldPlaces: unknown) => req("POST", "/api/campaigns/importar", {
      modo: "nova", pacote: { ...base, estado: { ...base.estado, worldPlaces } },
    });

    assert.equal((await importar([{ ...lugar, campaignId }])).status, 400);
    assert.equal((await importar([{ ...lugar, posX: "0.2" }])).status, 400);
    assert.equal((await importar([lugar, lugar])).status, 400);
    const importado = await importar([lugar]);
    assert.equal(importado.status, 201, await importado.text());
    const res = await req("GET", `/api/campaigns/${novoId}/lugares/${lugar.id}`);
    assert.equal(res.status, 200);
    const { lugar: salvo } = await res.json() as { lugar: typeof lugar };
    assert.equal(salvo.posX, 0.2);
    assert.equal(salvo.posY, 0.3);
    assert.equal(salvo.territoryId, null);
  });

  it("POST /lugares rejeita placeTypeId inexistente", async () => {
    const r = await criarLugar({
      nome: "X", tipo: "comercio", acesso: "livre", placeTypeId: 99999,
    });
    assert.strictEqual(r.status, 400);
    const json = await r.json() as { erro: string };
    assert.ok(json.erro.includes("placeTypeId"), json.erro);
  });

  it("GET /lugares lista lugares da campanha", async () => {
    await criarLugar({ nome: "A", tipo: "comercio", acesso: "livre", placeTypeId: null });
    await criarLugar({ nome: "B", tipo: "praça", acesso: "livre", placeTypeId: null });
    const r = await req("GET", `/api/campaigns/${campaignId}/lugares`);
    assert.strictEqual(r.status, 200);
    const json = await r.json() as { lugares: Array<{ id: string }> };
    assert.ok(Array.isArray(json.lugares));
    assert.ok(json.lugares.length >= 2);
  });

  it("PATCH /lugares/:id atualiza", async () => {
    const criacao = await criarLugar({ nome: "Antigo", tipo: "comercio", acesso: "livre", placeTypeId: null });
    const json = await criacao.json() as { lugar: { id: string } };
    const r = await req("PATCH", `/api/campaigns/${campaignId}/lugares/${json.lugar.id}`, { nome: "Novo" });
    assert.strictEqual(r.status, 200);
    const atualizado = await r.json() as { lugar: { nome: string } };
    assert.strictEqual(atualizado.lugar.nome, "Novo");
  });

  it("POST /lugares/:id/arquivar arquiva", async () => {
    const criacao = await criarLugar({ nome: "Arquivar", tipo: "comercio", acesso: "livre", placeTypeId: null });
    const json = await criacao.json() as { lugar: { id: string } };
    const r = await req("POST", `/api/campaigns/${campaignId}/lugares/${json.lugar.id}/arquivar`, {});
    assert.strictEqual(r.status, 200);
    const arquivado = await r.json() as { lugar: { arquivado: boolean } };
    assert.strictEqual(arquivado.lugar.arquivado, true);
  });

  it("DELETE /lugares/:id retorna 409 (exclusão física bloqueada)", async () => {
    const criacao = await criarLugar({ nome: "Deletar", tipo: "comercio", acesso: "livre", placeTypeId: null });
    const json = await criacao.json() as { lugar: { id: string } };
    const r = await req("DELETE", `/api/campaigns/${campaignId}/lugares/${json.lugar.id}`);
    assert.strictEqual(r.status, 409);
  });

  it("sem sessão retorna 401", async () => {
    const r = await req("GET", `/api/campaigns/${campaignId}/lugares`, undefined, {}, false);
    assert.strictEqual(r.status, 401);
  });
});
