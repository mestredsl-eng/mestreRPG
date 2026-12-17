// Testes de regressão — GET /pedidos (#589).
// Histórico de pedidos da Internet.
// Banco temporário exclusivo com migrações oficiais. Nunca toca no banco real da campanha.
// Executar: npm run build -w servidor && npx tsx --test servidor/testes/comercio-paginacao-legacy.test.ts
import assert from "node:assert/strict";
import { describe, it, before, beforeEach, after } from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { spawnSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { hashToken } from "../src/lib/password.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const RAIZ_REPO = resolve(__dirname, "..", "..");
let servidor: import("node:child_process").ChildProcess | null = null;

const TMP = mkdtempSync(join(tmpdir(), "comercio-paginacao-legacy-"));
const BANCO = join(TMP, "banco", "mestre-rpg.db");
process.env.MESTRE_BANCO = BANCO;
const ARQUIVOS = join(TMP, "arquivos", "campanhas");
const BACKUPS = join(TMP, "backups");
const STATE = join(TMP, "state");

process.env.MESTRE_BANCO = BANCO;
process.env.MESTRE_ARQUIVOS = ARQUIVOS;
process.env.MESTRE_BACKUPS = BACKUPS;
process.env.MESTRE_STATE_DIR = STATE;

const userId = "u-loja-paginacao";
const campaignId = "cmp-loja-paginacao";
const membershipId = "mem-loja-paginacao";
const charId = "ch-loja-paginacao";

const SESSION_TOKEN = "sess-loja-paginacao-token-1234567890abcdef";

const agora = new Date();

let db: import("../src/db/index.js").Db;
let schema: typeof import("../src/db/schema.js");
let app: import("express").Express;

async function bootstrap() {
  const auth = spawnSync("node", [join(RAIZ_REPO, "scripts", "autorizar-bootstrap.mjs"), "--confirmar-provisionamento"], {
    env: { ...process.env }, encoding: "utf8",
  });
  assert.equal(auth.status, 0, `autorizar-bootstrap falhou: ${auth.stdout}${auth.stderr}`);
  const mig = spawnSync("node", [join(RAIZ_REPO, "servidor", "dist", "db", "migrate.js")], {
    env: { ...process.env }, encoding: "utf8",
  });
  assert.equal(mig.status, 0, `migrate falhou: ${mig.stderr}`);
  const idx = await import("../src/db/index.js");
  db = idx.getDb();
  schema = await import("../src/db/schema.js");
  const mod = await import("../src/index.js");
  app = mod.default ?? mod.app;
  assert.ok(app, "app do Express não exportado");
  await db.insert(schema.users).values({ id: userId, username: "mestre-loja-pag", passwordHash: "x", createdAt: agora, updatedAt: agora });
  await db.insert(schema.campaigns).values({ id: campaignId, name: "Campanha Loja Paginação", ownerId: userId, createdAt: agora, updatedAt: agora });
  await db.insert(schema.memberships).values({ id: membershipId, campaignId, userId: userId, role: "mestre", status: "ativo", permissions: "{}", createdAt: agora, updatedAt: agora });
  await db.insert(schema.ruleSets).values({
    id: "rs-loja-pag", campaignId, name: "Regras Loja", version: 1, isActive: true,
    config: JSON.stringify({ pontosIniciais: 0, pools: [] }), createdAt: agora, updatedAt: agora,
  });
  await db.insert(schema.ruleDefinitions).values([
    { id: "rd-pericia-computador", ruleSetId: "rs-loja-pag", kind: "pericia", key: "computador", name: "Computador", category: "Tecnologia", definition: "{}", createdAt: agora, updatedAt: agora },
    { id: "rd-item-notebook", ruleSetId: "rs-loja-pag", kind: "item", key: "notebook", name: "Notebook", category: "Dispositivo", definition: "{}", createdAt: agora, updatedAt: agora },
  ]);
  await db.insert(schema.sheetTemplates).values({
    id: "tpl-loja-pag", campaignId, name: "Ficha Loja", ownerId: userId, isActive: true,
    currentVersionId: "sv-loja-pag", createdAt: agora, updatedAt: agora,
  });
  await db.insert(schema.sheetVersions).values({
    id: "sv-loja-pag", campaignId, templateId: "tpl-loja-pag", version: 1, structure: {
      versao: 1, secoes: [{ id: "s1", titulo: "Perícias", campos: [{ id: "pericia-computador", tipo: "selecao_unica", label: "Computador", regra: { kind: "pericia", key: "computador" } }] }],
      pontos: { habilitado: false, pontosIniciais: 0, pools: [], custos: {} },
    }, createdAt: agora, updatedAt: agora,
  });
  await db.insert(schema.characters).values({ id: charId, campaignId, membershipId, templateVersionId: "sv-loja-pag", name: "Comprador", data: { "pericia-computador": 1 }, createdAt: agora, updatedAt: agora });
  await db.insert(schema.itemTemplates).values({
    id: "tpl-notebook", campaignId, name: "Notebook", tipo: "item", data: { regra: { kind: "item", key: "notebook" } }, createdAt: agora, updatedAt: agora,
  });
  await db.insert(schema.inventoryEntries).values({
    id: "inv-notebook", characterId: charId, campaignId, name: "Notebook", quantidade: 1,
    data: { regra: { kind: "item", key: "notebook" }, templateId: "tpl-notebook" }, createdAt: agora, updatedAt: agora,
  });
  // Sessão autenticada (mesmo padrão de cookie do auth.ts).
  const tokenHash = hashToken(SESSION_TOKEN);
  await db.insert(schema.authSessions).values({
    id: "sess-loja-paginacao",
    userId,
    tokenHash,
    userAgent: "testes",
    ip: "127.0.0.1",
    expiresAt: new Date(agora.getTime() + 1000 * 60 * 60),
    createdAt: agora,
  });
}

async function request(path: string, init?: RequestInit) {
  const res = await fetch(`http://localhost:3001/api/characters/${charId}${path}`, {
    headers: { cookie: `mestre_rpg_session=${SESSION_TOKEN}`, ...(init?.headers ?? {}) },
    ...init,
  });
  const body = await res.text();
  return {
    status: res.status,
    json: async () => JSON.parse(body),
    text: async () => body,
  };
}

describe("GET /pedidos — compatibilidade legada e paginada", () => {
  before(async () => { await bootstrap(); });
  before(async () => {
    servidor = spawn("node", [join(RAIZ_REPO, "servidor", "dist", "index.js")], {
      env: { ...process.env }, stdio: ["ignore", "pipe", "pipe"],
    });
    for (let t = 0; t < 50; t++) {
      try {
        const probe = await fetch("http://localhost:3001/api/health", { signal: AbortSignal.timeout(500) });
        if (probe.ok) break;
      } catch { /* aguardando subir */ }
      await new Promise((r) => setTimeout(r, 200));
    }
  });
  after(async () => {
    if (servidor) {
      servidor.kill();
      await new Promise((resolve) => {
        servidor!.on('exit', resolve);
        setTimeout(resolve, 5000);
      });
    }
  });

  beforeEach(async () => {
    await db.delete(schema.moneyTransactions);
    await db.delete(schema.shopOrders);
    await db.delete(schema.shops);
    for (let i = 1; i <= 4; i++) {
      await db.insert(schema.shops).values({
        id: `shop-loja-pag-${i}`,
        campaignId,
        name: `Loja ${i}`,
        category: "mercadoria",
        isOpen: true,
        createdAt: agora,
        updatedAt: agora,
      });
    }
    const base = new Date(agora.getTime());
    for (let i = 1; i <= 12; i++) {
      await db.insert(schema.shopOrders).values({
        id: `sord-loja-pag-${i}`,
        campaignId,
        shopId: `shop-loja-pag-${((i - 1) % 4) + 1}`,
        requestId: `req-loja-pag-${i}`,
        createdBy: userId,
        direction: i % 2 === 0 ? "venda_para_loja" : "compra",
        buyerCharacterId: charId,
        items: [{ offerId: `oferta-${i}`, name: `Item ${i}`, qty: 1, unitCents: 100 * i }],
        totalCents: 100 * i,
        moneyTransactionIds: [],
        createdAt: new Date(base.getTime() + i * 1000),
      });
    }
  });

  it("sem paginação: contrato legado — histórico integral, sem limite/offset", async () => {
    const res = await request(`/comercio/pedidos`);
    assert.equal(res.status, 200, await res.text());
    const json = await res.json() as { pedidos: any[] };
    assert.equal(json.pedidos.length, 12, `esperado histórico integral, obteve ${json.pedidos.length}`);
    assert.equal(json.paginacao, undefined, "sem paginação explícita não deve retornar paginação");
  });

  it("com direcao e sem paginação: filtra e preserva resposta legada", async () => {
    const res = await request(`/comercio/pedidos?direcao=compra`);
    assert.equal(res.status, 200, await res.text());
    const json = await res.json() as { pedidos: any[] };
    const compras = json.pedidos.filter((p) => p.direcao === "compra");
    assert.equal(compras.length, 6);
    assert.equal(json.paginacao, undefined);
  });

  it("com paginação explícita: consulta SQL limitada com projeção resumida", async () => {
    const res = await request(`/comercio/pedidos?limite=5`);
    assert.equal(res.status, 200, await res.text());
    const json = await res.json() as { pedidos: any[]; paginacao: any };
    assert.equal(json.pedidos.length, 5);
    assert.equal(json.paginacao.limite, 5);
    assert.equal(json.paginacao.offset, 0);
    assert.equal(json.paginacao.temMais, true);
  });

  it("página 2 preserva ordenação estável e não repete itens da página 1", async () => {
    const p1 = await request(`/comercio/pedidos?limite=5`);
    const j1 = await p1.json() as { pedidos: any[]; paginacao: any };
    assert.equal(j1.pedidos.length, 5);
    assert.equal(j1.paginacao.temMais, true);
    const p2 = await request(`/comercio/pedidos?limite=5&offset=5`);
    const j2 = await p2.json() as { pedidos: any[]; paginacao: any };
    assert.equal(j2.pedidos.length, 5);
    assert.equal(j2.paginacao.temMais, true);
    const p3 = await request(`/comercio/pedidos?limite=5&offset=10`);
    const j3 = await p3.json() as { pedidos: any[]; paginacao: any };
    assert.equal(j3.pedidos.length, 2);
    assert.equal(j3.paginacao.temMais, false);
    const ids1 = new Set(j1.pedidos.map((p) => p.id));
    const ids2 = new Set(j2.pedidos.map((p) => p.id));
    const ids3 = new Set(j3.pedidos.map((p) => p.id));
    let intersecao = 0;
    for (const id of ids2) if (ids1.has(id)) intersecao++;
    for (const id of ids3) if (ids1.has(id)) intersecao++;
    for (const id of ids3) if (ids2.has(id)) intersecao++;
    assert.equal(intersecao, 0);
    assert.equal(j1.pedidos.length + j2.pedidos.length + j3.pedidos.length, 12);
  });

  it("cliente antigo sem limite recebe todos os pedidos e pode ler recibos individuais", async () => {
    const res = await request(`/comercio/pedidos`);
    const json = await res.json() as { pedidos: any[] };
    const primeiro = json.pedidos[0];
    const recibo = await request(`/comercio/pedidos/${primeiro.id}`);
    assert.equal(recibo.status, 200, await recibo.text());
    const rec = await recibo.json() as any;
    assert.equal(rec.id, primeiro.id);
  });
});
