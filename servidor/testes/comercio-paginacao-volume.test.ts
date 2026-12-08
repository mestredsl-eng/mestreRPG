// Teste de volume — GET /lojas deve paginar, nunca devolver todas as lojas de uma vez.
// Complementa a correção do commit 38e4438c (PR complementar à #541, ref #540).
// Executar: npm run test:comercio -w servidor (após npm run build -w servidor)
import assert from "node:assert/strict";
import { describe, it, before, after } from "node:test";
import express from "express";
import { createServer } from "node:http";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const RAIZ_REPO = resolve(__dirname, "..", "..");

const TMP = mkdtempSync(join(tmpdir(), "comercio-volume-"));
const BANCO = join(TMP, "banco", "mestre-rpg.db");
const ARQUIVOS = join(TMP, "arquivos", "campanhas");
const BACKUPS = join(TMP, "backups");
const STATE = join(TMP, "state");

process.env.MESTRE_BANCO = BANCO;
process.env.MESTRE_ARQUIVOS = ARQUIVOS;
process.env.MESTRE_BACKUPS = BACKUPS;
process.env.MESTRE_STATE_DIR = STATE;
process.env.NODE_ENV = "test";

let httpServer: ReturnType<typeof createServer>;
let porta: number;

const IDS = {
  user: "u-volume-mestre",
  campaign: "c-volume-loja",
  membership: "mem-volume-mestre",
  char: "ch-volume-heroi",
};

describe("comércio — volume GET /lojas", () => {
  before(async () => {
    mkdirSync(BACKUPS, { recursive: true });

    const auth = spawnSync("node", [join(RAIZ_REPO, "scripts", "autorizar-bootstrap.mjs"), "--confirmar-provisionamento"], {
      env: { ...process.env }, encoding: "utf8",
    });
    assert.equal(auth.status, 0, `autorizar-bootstrap falhou: ${auth.stdout}${auth.stderr}`);

    const mig = spawnSync("node", [join(RAIZ_REPO, "servidor", "dist", "db", "migrate.js")], {
      env: { ...process.env }, encoding: "utf8",
    });
    assert.equal(mig.status, 0, `migrate falhou: ${mig.stderr}`);

    const { getDb } = await import(resolve(RAIZ_REPO, "servidor", "src", "db", "index.js"));
    const db = getDb();
    const schema = await import(resolve(RAIZ_REPO, "servidor", "src", "db", "schema.js"));

    const agora = new Date();
    await db.insert(schema.users).values({ id: IDS.user, username: "volume-mestre", passwordHash: "x", createdAt: agora, updatedAt: agora });
    await db.insert(schema.campaigns).values({ id: IDS.campaign, name: "Campanha Volume", ownerId: IDS.user, createdAt: agora, updatedAt: agora });
    await db.insert(schema.memberships).values({ id: IDS.membership, campaignId: IDS.campaign, userId: IDS.user, role: "mestre", createdAt: agora, updatedAt: agora });
    await db.insert(schema.characters).values({ id: IDS.char, campaignId: IDS.campaign, membershipId: IDS.membership, name: "Herói Volume", data: {}, createdAt: agora, updatedAt: agora });

    // semeia 60 lojas para provar que .all() não passa (limite máximo 50)
    for (let i = 1; i <= 60; i++) {
      await db.insert(schema.shops).values({
        id: `shop-volume-${i}`,
        campaignId: IDS.campaign,
        name: `Loja Volume ${i}`,
        category: "mercadoria",
        isOpen: true,
        createdAt: agora,
        updatedAt: agora,
      });
    }

    const app = express();
    app.use(express.json());
    const { comercioLojasRouter } = await import(resolve(RAIZ_REPO, "servidor", "src", "routes", "comercio.js"));
    app.use("/api/campaigns/:campaignId/comercio", comercioLojasRouter);

    httpServer = createServer(app);
    await new Promise<void>((resolve, reject) => {
      httpServer.listen(0, "127.0.0.1", () => {
        porta = (httpServer.address() as any).port;
        resolve();
      });
      httpServer.once("error", reject);
    });
  });

  after(async () => {
    if (httpServer) await new Promise<void>((resolve) => httpServer.close(resolve));
  });

  async function requisitar(path: string): Promise<any> {
    const res = await fetch(`http://127.0.0.1:${porta}${path}`);
    assert.ok(res.ok, `${path} status ${res.status}`);
    return res.json();
  }

  it("primeira página devolve no máximo 50 lojas e metadados de paginação", async () => {
    const body = await requisitar(`/api/campaigns/${IDS.campaign}/comercio/lojas?personagem=${IDS.char}&limite=20&offset=0`);
    assert.ok(Array.isArray(body.lojas), "deve retornar lojas");
    assert.ok(body.lojas.length <= 50, `não deve exceder 50, veio ${body.lojas.length}`);
    assert.ok(body.paginacao, "deve retornar paginação");
    assert.equal(body.paginacao.limite, 20);
    assert.equal(body.paginacao.offset, 0);
    assert.equal(body.paginacao.total, 60);
    assert.ok(body.paginacao.temMais, "temMais deve ser true quando há mais páginas");
  });

  it("requisição sem limite/offset não devolve todas as 60 lojas", async () => {
    const body = await requisitar(`/api/campaigns/${IDS.campaign}/comercio/lojas?personagem=${IDS.char}`);
    assert.ok(body.lojas.length < 60, `não deve devolver todas as 60 lojas, veio ${body.lojas.length}`);
    assert.ok(body.paginacao.temMais, "temMais deve indicar que há mais");
  });

  it("segunda página continua de onde a primeira parou e total é coerente", async () => {
    const p1 = await requisitar(`/api/campaigns/${IDS.campaign}/comercio/lojas?personagem=${IDS.char}&limite=20&offset=0`);
    const p2 = await requisitar(`/api/campaigns/${IDS.campaign}/comercio/lojas?personagem=${IDS.char}&limite=20&offset=20`);
    assert.equal(p1.paginacao.total, 60);
    assert.equal(p2.paginacao.total, 60);
    const ids1 = new Set(p1.lojas.map((l: any) => l.id));
    const ids2 = new Set(p2.lojas.map((l: any) => l.id));
    for (const id of ids2) assert.ok(!ids1.has(id), `id ${id} repetido entre páginas`);
    assert.equal(p2.paginacao.offset, 20);
    assert.ok(p2.paginacao.temMais, "ainda há mais após offset 20");
  });

  it("última página tem temMais falso", async () => {
    const p3 = await requisitar(`/api/campaigns/${IDS.campaign}/comercio/lojas?personagem=${IDS.char}&limite=20&offset=40`);
    assert.equal(p3.paginacao.offset, 40);
    assert.equal(p3.lojas.length, 20);
    assert.ok(!p3.paginacao.temMais, "temMais deve ser false na última página completa");
  });
});
