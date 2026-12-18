// Testes de regressão — GET /pedidos (#589).
// Histórico de pedidos da Internet: contrato legado sem parâmetros,
// paginação SQL real (limite, offset, ambos), filtro de direção, projeção
// leve (sem items/moneyTransactionIds) e recibo pontual /pedidos/:id.
// Banco temporário exclusivo com migrações oficiais. Nunca toca no banco real.
// Executar: npm run build -w servidor && npx tsx --test servidor/testes/comercio-paginacao-legacy.test.ts
import assert from "node:assert/strict";
import { describe, it, before, after, beforeEach } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { hashToken } from "../src/lib/password.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const RAIZ_REPO = resolve(__dirname, "..", "..");

const TMP = mkdtempSync(join(tmpdir(), "comercio-paginacao-legacy-"));
const BANCO = join(TMP, "banco", "mestre-rpg.db");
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

type Sqlite = InstanceType<typeof Database>;
let sqlite: Sqlite | null = null;
let db: ReturnType<typeof drizzle<typeof import("../src/db/schema.js")>>;
let schema: typeof import("../src/db/schema.js");
let servidor: ChildProcess | null = null;
let BASE = "";
let saida = { out: "", err: "" };

interface PedidoResumo {
  id: string;
  shopId: string;
  shopName?: string | null;
  totalCents: number;
  currency: string;
  status: string;
  direction: string;
  direcao: string;
  createdAt: string;
  items?: unknown;
  moneyTransactionIds?: unknown;
  data?: Record<string, unknown>;
  requestId?: string;
  createdBy?: string;
  buyerCharacterId?: string | null;
}

interface Paginacao {
  limite: number;
  offset: number;
  temMais: boolean;
}

interface RespostaPedidos {
  pedidos: PedidoResumo[];
  paginacao?: Paginacao;
}

interface RespostaRecibo {
  id: string;
  pedido: PedidoResumo & { items: unknown[]; moneyTransactionIds: string[] };
}

function portaLivre(): Promise<number> {
  return new Promise((resolvePorta, reject) => {
    const s = createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const endereco = s.address();
      if (!endereco || typeof endereco === "string") {
        s.close();
        reject(new Error("não foi possível obter porta livre"));
        return;
      }
      const porta = endereco.port;
      s.close(() => resolvePorta(porta));
    });
  });
}

async function bootstrap() {
  const auth = spawnSync("node", [join(RAIZ_REPO, "scripts", "autorizar-bootstrap.mjs"), "--confirmar-provisionamento"], {
    env: { ...process.env }, encoding: "utf8",
  });
  assert.equal(auth.status, 0, `autorizar-bootstrap falhou: ${auth.stdout}${auth.stderr}`);
  const mig = spawnSync("node", [join(RAIZ_REPO, "servidor", "dist", "db", "migrate.js")], {
    env: { ...process.env }, encoding: "utf8",
  });
  assert.equal(mig.status, 0, `migrate falhou: ${mig.stderr}`);

  schema = await import("../src/db/schema.js");
  // Conexão própria (não usa getDb): o teste não pode segurar a trava de
  // instância única que o servidor filho precisa para subir.
  sqlite = new Database(BANCO);
  db = drizzle(sqlite, { schema }) as unknown as typeof db;

  await db.insert(schema.users).values({
    id: userId, username: "mestre-loja-pag", passwordHash: "x", createdAt: agora, updatedAt: agora,
  });
  await db.insert(schema.campaigns).values({
    id: campaignId, name: "Campanha Loja Paginação", ownerId: userId, createdAt: agora, updatedAt: agora,
  });
  await db.insert(schema.memberships).values({
    id: membershipId, campaignId, userId, role: "mestre", status: "ativo", permissions: {},
    createdAt: agora, updatedAt: agora,
  });
  await db.insert(schema.ruleSets).values({
    id: "rs-loja-pag", campaignId, name: "Regras Loja", version: 1, isActive: true,
    config: { pontos: {} }, createdAt: agora, updatedAt: agora,
  });
  await db.insert(schema.ruleDefinitions).values([
    {
      id: "rd-pericia-computador", ruleSetId: "rs-loja-pag", kind: "pericia", key: "computador",
      name: "Computador", category: "Tecnologia", definition: {}, createdAt: agora, updatedAt: agora,
    },
    {
      id: "rd-item-notebook", ruleSetId: "rs-loja-pag", kind: "item", key: "notebook",
      name: "Notebook", category: "Dispositivo", definition: {}, createdAt: agora, updatedAt: agora,
    },
  ]);
  await db.insert(schema.sheetTemplates).values({
    id: "tpl-loja-pag", campaignId, name: "Ficha Loja", ownerId: userId, isActive: true,
    currentVersionId: "sv-loja-pag", createdAt: agora, updatedAt: agora,
  });
  await db.insert(schema.sheetVersions).values({
    id: "sv-loja-pag", campaignId, templateId: "tpl-loja-pag", version: 1,
    structure: {
      versao: 1,
      secoes: [{
        id: "s1",
        titulo: "Perícias",
        campos: [{
          id: "comp", label: "Computador", tipo: "inteiro",
          regra: { kind: "pericia", key: "computador" },
        }],
      }],
      pontos: { habilitado: false, pontosIniciais: 0, pools: [], custos: {} },
    },
    createdAt: agora, updatedAt: agora,
  } as typeof schema.sheetVersions.$inferInsert);
  await db.insert(schema.characters).values({
    id: charId, campaignId, membershipId, templateVersionId: "sv-loja-pag",
    name: "Comprador", data: { comp: 1 }, createdAt: agora, updatedAt: agora,
  });
  await db.insert(schema.itemTemplates).values({
    id: "tpl-notebook", campaignId, name: "Notebook",
    data: { regra: { kind: "item", key: "notebook" } }, createdAt: agora, updatedAt: agora,
  });
  await db.insert(schema.inventoryEntries).values({
    id: "inv-notebook", characterId: charId, name: "Notebook", quantity: 1,
    data: { regra: { kind: "item", key: "notebook" }, templateId: "tpl-notebook" },
    createdAt: agora, updatedAt: agora,
  });
  await db.insert(schema.authSessions).values({
    id: "sess-loja-paginacao",
    userId,
    tokenHash: hashToken(SESSION_TOKEN),
    userAgent: "testes",
    ip: "127.0.0.1",
    expiresAt: new Date(agora.getTime() + 1000 * 60 * 60),
    createdAt: agora,
  });
}

async function subirServidor() {
  const porta = await portaLivre();
  BASE = `http://127.0.0.1:${porta}`;
  servidor = spawn(process.execPath, [join(RAIZ_REPO, "servidor", "dist", "index.js")], {
    env: { ...process.env, NODE_ENV: "test", MESTRE_PORTA: String(porta) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  servidor.stdout?.on("data", (d) => { saida.out = (saida.out + String(d)).slice(-8000); });
  servidor.stderr?.on("data", (d) => { saida.err = (saida.err + String(d)).slice(-8000); });

  const prazo = Date.now() + 60_000;
  while (Date.now() < prazo) {
    if (servidor.exitCode !== null) {
      throw new Error(`servidor morreu (${servidor.exitCode})\nstdout:\n${saida.out}\nstderr:\n${saida.err}`);
    }
    try {
      const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) });
      if (r.ok) return;
    } catch { /* aguardando subir */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`timeout aguardando /api/health\nstdout:\n${saida.out}\nstderr:\n${saida.err}`);
}

async function encerrarServidor() {
  if (!servidor) return;
  const proc = servidor;
  servidor = null;
  if (proc.exitCode !== null || proc.signalCode !== null) return;
  const saiu = new Promise<void>((resolveExit) => proc.once("exit", () => resolveExit()));
  proc.kill("SIGTERM");
  const timeout = new Promise<"timeout">((resolveTimeout) => {
    const timer = setTimeout(() => resolveTimeout("timeout"), 5000);
    timer.unref();
  });
  if (await Promise.race([saiu.then(() => "ok" as const), timeout]) === "timeout") {
    try { proc.kill("SIGKILL"); } catch { /* já encerrou */ }
    await Promise.race([saiu, new Promise((r) => setTimeout(r, 2000))]);
  }
}

async function request(path: string) {
  const res = await fetch(`${BASE}/api/characters/${charId}${path}`, {
    headers: { cookie: `mestre_rpg_session=${SESSION_TOKEN}` },
  });
  const texto = await res.text();
  return {
    status: res.status,
    text: texto,
    json: <T>() => JSON.parse(texto) as T,
  };
}

describe("GET /pedidos — compatibilidade legada e paginada", () => {
  before(async () => {
    await bootstrap();
    await subirServidor();
  });

  after(async () => {
    await encerrarServidor();
    try { sqlite?.close(); } catch { /* ignora */ }
    sqlite = null;
    try { rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* tmp */ }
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
        data: { fingerprint: `fp-loja-pag-${i}`, direction: i % 2 === 0 ? "venda_para_loja" : "compra" },
        createdAt: new Date(base.getTime() + i * 1000),
      });
    }
  });

  it("sem paginação: preserva payload completo e ordenação do contrato legado", async () => {
    const res = await request(`/comercio/pedidos`);
    assert.equal(res.status, 200, res.text);
    const json = res.json<RespostaPedidos>();
    assert.equal(json.pedidos.length, 12);
    assert.equal(json.paginacao, undefined, "sem paginação explícita não deve retornar paginação");
    for (const pedido of json.pedidos) {
      assert.equal(pedido.direcao, pedido.direction);
      assert.ok(Array.isArray(pedido.items), "contrato legado inclui items");
      assert.deepEqual(pedido.moneyTransactionIds, [], "contrato legado inclui moneyTransactionIds");
      assert.deepEqual(pedido.data, {
        fingerprint: `fp-loja-pag-${Number(pedido.id.split("-").at(-1))}`,
        direction: pedido.direction,
      }, "contrato legado inclui data integral");
      assert.equal(pedido.requestId, `req-loja-pag-${Number(pedido.id.split("-").at(-1))}`);
      assert.equal(pedido.createdBy, userId);
      assert.equal(pedido.buyerCharacterId, charId);
    }
    assert.equal(json.pedidos[0].id, "sord-loja-pag-1", "ordem histórica ascendente por createdAt");
  });

  it("com direcao e sem paginação: filtra e preserva todos os campos legados", async () => {
    const res = await request(`/comercio/pedidos?direcao=compra`);
    assert.equal(res.status, 200, res.text);
    const json = res.json<RespostaPedidos>();
    assert.equal(json.pedidos.length, 6);
    assert.ok(json.pedidos.every((p) => p.direcao === "compra" && p.direction === "compra"));
    assert.ok(json.pedidos.every((p) => Array.isArray(p.items)));
    assert.ok(json.pedidos.every((p) => Array.isArray(p.moneyTransactionIds)));
    assert.ok(json.pedidos.every((p) => p.data?.direction === "compra"));
    assert.equal(json.paginacao, undefined);
  });

  it("com limite explícito: consulta limitada, projeção resumida e temMais", async () => {
    const res = await request(`/comercio/pedidos?limite=5`);
    assert.equal(res.status, 200, res.text);
    const json = res.json<RespostaPedidos>();
    assert.equal(json.pedidos.length, 5);
    assert.deepEqual(json.paginacao, { limite: 5, offset: 0, temMais: true });
    for (const pedido of json.pedidos) {
      assert.ok(!("items" in pedido));
      assert.ok(!("moneyTransactionIds" in pedido));
      assert.equal(pedido.direcao, pedido.direction);
    }
    assert.deepEqual(json.pedidos.map((p) => p.id), [
      "sord-loja-pag-12", "sord-loja-pag-11", "sord-loja-pag-10", "sord-loja-pag-9", "sord-loja-pag-8",
    ]);
  });

  it("somente offset: usa limite padrão 30 no SQL e calcula temMais", async () => {
    // Mais de 30 registros após o offset prova que o limite padrão é aplicado
    // pelo SQL e que temMais é detectado pela linha extra (31ª consulta).
    const adicionais = [];
    for (let i = 13; i <= 42; i++) {
      adicionais.push({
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
        data: { fingerprint: `fp-loja-pag-${i}`, direction: i % 2 === 0 ? "venda_para_loja" : "compra" },
        createdAt: new Date(agora.getTime() + i * 1000),
      });
    }
    await db.insert(schema.shopOrders).values(adicionais);

    const res = await request(`/comercio/pedidos?offset=5`);
    assert.equal(res.status, 200, res.text);
    const json = res.json<RespostaPedidos>();
    assert.equal(json.pedidos.length, 30, "offset sem limite não pode retornar mais que o limite padrão");
    assert.deepEqual(json.paginacao, { limite: 30, offset: 5, temMais: true });
    assert.equal(json.pedidos[0].id, "sord-loja-pag-37");
    assert.equal(json.pedidos.at(-1)?.id, "sord-loja-pag-8");

    const vazio = await request(`/comercio/pedidos?offset=100`);
    assert.equal(vazio.status, 200, vazio.text);
    assert.deepEqual(vazio.json<RespostaPedidos>(), {
      pedidos: [], paginacao: { limite: 30, offset: 100, temMais: false },
    });
  });

  it("páginas sucessivas preservam ordenação estável e não repetem itens", async () => {
    const p1 = await request(`/comercio/pedidos?limite=5&offset=0`);
    const j1 = p1.json<RespostaPedidos>();
    assert.equal(j1.pedidos.length, 5);
    assert.ok(j1.pedidos.every((pedido) => typeof pedido.shopName === "string" && pedido.shopName.length > 0));
    assert.deepEqual(j1.paginacao, { limite: 5, offset: 0, temMais: true });

    const p2 = await request(`/comercio/pedidos?limite=5&offset=5`);
    const j2 = p2.json<RespostaPedidos>();
    assert.equal(j2.pedidos.length, 5);
    assert.deepEqual(j2.paginacao, { limite: 5, offset: 5, temMais: true });

    const p3 = await request(`/comercio/pedidos?limite=5&offset=10`);
    const j3 = p3.json<RespostaPedidos>();
    assert.equal(j3.pedidos.length, 2);
    assert.deepEqual(j3.paginacao, { limite: 5, offset: 10, temMais: false });

    const ids = [...j1.pedidos, ...j2.pedidos, ...j3.pedidos].map((p) => p.id);
    assert.equal(new Set(ids).size, 12);
    assert.equal(ids.length, 12);
    assert.ok(j1.pedidos.map((p) => p.id).every((id) => !j2.pedidos.some((p) => p.id === id)));
  });

  it("filtro de direção é aplicado antes de paginar", async () => {
    const p1 = await request(`/comercio/pedidos?direcao=compra&limite=3&offset=0`);
    const j1 = p1.json<RespostaPedidos>();
    assert.equal(j1.pedidos.length, 3);
    assert.deepEqual(j1.pedidos.map((p) => p.id), [
      "sord-loja-pag-11", "sord-loja-pag-9", "sord-loja-pag-7",
    ]);
    assert.ok(j1.pedidos.every((p) => p.direcao === "compra"));
    assert.deepEqual(j1.paginacao, { limite: 3, offset: 0, temMais: true });

    const p2 = await request(`/comercio/pedidos?direcao=compra&limite=3&offset=3`);
    const j2 = p2.json<RespostaPedidos>();
    assert.deepEqual(j2.pedidos.map((p) => p.id), [
      "sord-loja-pag-5", "sord-loja-pag-3", "sord-loja-pag-1",
    ]);
    assert.ok(j2.pedidos.every((p) => p.direcao === "compra"));
    assert.deepEqual(j2.paginacao, { limite: 3, offset: 3, temMais: false });

    const vendas = await request(`/comercio/pedidos?direcao=venda_para_loja&limite=50`);
    const jv = vendas.json<RespostaPedidos>();
    assert.equal(jv.pedidos.length, 6);
    assert.ok(jv.pedidos.every((p) => p.direcao === "venda_para_loja"));
    assert.deepEqual(jv.paginacao, { limite: 50, offset: 0, temMais: false });
  });

  it("parâmetros inválidos retornam 400", async () => {
    for (const query of [
      "limite=0", "limite=51", "limite=abc", "limite=1.5", "limite=5&limite=6",
      "offset=-1", "offset=abc", "offset=100001", "direcao=invalida",
    ]) {
      const res = await request(`/comercio/pedidos?${query}`);
      assert.equal(res.status, 400, `${query}: ${res.text}`);
      const json = res.json<{ erro: string; limiteMaximo: number }>();
      assert.equal(json.erro, "paginacao_ou_direcao_invalida", query);
      assert.equal(json.limiteMaximo, 50, query);
    }
  });

  it("recibo pontual /pedidos/:id retorna itens e direção canônica", async () => {
    const lista = await request(`/comercio/pedidos?limite=1`);
    const primeiro = lista.json<RespostaPedidos>().pedidos[0];
    assert.equal(primeiro.id, "sord-loja-pag-12");
    assert.equal(primeiro.shopName, "Loja 4", "a projeção paginada inclui o nome da loja sem depender da vitrine");

    const recibo = await request(`/comercio/pedidos/${primeiro.id}`);
    assert.equal(recibo.status, 200, recibo.text);
    const json = recibo.json<RespostaRecibo>();
    assert.equal(json.id, primeiro.id);
    assert.equal(json.pedido.id, primeiro.id);
    assert.equal(json.pedido.direcao, "venda_para_loja");
    assert.equal(json.pedido.direction, "venda_para_loja");
    assert.equal(json.pedido.items.length, 1);
    assert.deepEqual(json.pedido.items[0], {
      offerId: "oferta-12", name: "Item 12", qty: 1, unitCents: 1200,
    });
    assert.deepEqual(json.pedido.moneyTransactionIds, []);

    const inexistente = await request(`/comercio/pedidos/nao-existe`);
    assert.equal(inexistente.status, 404, inexistente.text);
    assert.equal(inexistente.json<{ erro: string }>().erro, "pedido_nao_encontrado");
  });

  it("contrato de direção é garantido para todo pedido legado e novo", async () => {
    // shop_orders.direction é NOT NULL e sempre preenchido na criação (compra |
    // venda_para_loja | compra_para_empresa), portanto data.direction é fallback
    // morto: toda listagem e todo ?direcao= entrega direcao == direction.
    const todos = await request(`/comercio/pedidos`);
    assert.equal(todos.status, 200, todos.text);
    const json = todos.json<RespostaPedidos>();
    assert.equal(json.pedidos.length, 12);
    for (const p of json.pedidos) {
      assert.equal(p.direcao, p.direction, `direcao deve bater com direction em ${p.id}`);
      assert.ok(p.direcao === "compra" || p.direcao === "venda_para_loja");
    }

    const compras = await request(`/comercio/pedidos?direcao=compra`);
    assert.equal(compras.status, 200, compras.text);
    const cj = compras.json<RespostaPedidos>();
    assert.equal(cj.pedidos.length, 6);
    assert.ok(cj.pedidos.every((p) => p.direcao === "compra" && p.direction === "compra"));

    const vendas = await request(`/comercio/pedidos?direcao=venda_para_loja`);
    assert.equal(vendas.status, 200, vendas.text);
    const vj = vendas.json<RespostaPedidos>();
    assert.equal(vj.pedidos.length, 6);
    assert.ok(vj.pedidos.every((p) => p.direcao === "venda_para_loja" && p.direction === "venda_para_loja"));
  });
});
