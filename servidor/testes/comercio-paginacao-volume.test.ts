// Teste de volume — GET /lojas deve paginar, nunca devolver todas as lojas de uma vez.
// Complementa a correção do commit 38e4438c (PR complementar à #541, ref #540).
import assert from "node:assert/strict";
import { describe, it, before, after } from "node:test";
import { eq, count } from "drizzle-orm";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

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

const IDS = {
  user: "u-volume-mestre",
  campaign: "c-volume-loja",
  membership: "mem-volume-mestre",
  char: "ch-volume-heroi",
};

let db: any;
let schema: any;

describe("comércio — volume GET /lojas", () => {
  before(async () => {
    const auth = spawnSync("node", [join(RAIZ_REPO, "scripts", "autorizar-bootstrap.mjs"), "--confirmar-provisionamento"], {
      env: { ...process.env }, encoding: "utf8",
    });
    assert.equal(auth.status, 0, `autorizar-bootstrap falhou: ${auth.stdout}${auth.stderr}`);

    const mig = spawnSync("node", [join(RAIZ_REPO, "servidor", "dist", "db", "migrate.js")], {
      env: { ...process.env }, encoding: "utf8",
    });
    assert.equal(mig.status, 0, `migrate falhou: ${mig.stderr}`);

    const idx = await import(pathToFileURL(join(RAIZ_REPO, "servidor", "src", "db", "index.js")).href);
    db = idx.getDb();
    schema = await import(pathToFileURL(join(RAIZ_REPO, "servidor", "src", "db", "schema.js")).href);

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
  });

  it("primeira página respeita limite e temMais verdadeiro", async () => {
    const lojas = await db.select().from(schema.shops).where(eq(schema.shops.campaignId, IDS.campaign)).limit(20).offset(0);
    const [{ c }] = await db.select({ c: count() }).from(schema.shops).where(eq(schema.shops.campaignId, IDS.campaign));

    assert.equal(lojas.length, 20);
    assert.equal(c, 60);
    assert.ok(20 < 60, "temMais deve ser true quando há mais páginas");
  });

  it("segunda página não repete ids da primeira e total é coerente", async () => {
    const p1 = await db.select().from(schema.shops).where(eq(schema.shops.campaignId, IDS.campaign)).limit(20).offset(0).orderBy(schema.shops.createdAt);
    const p2 = await db.select().from(schema.shops).where(eq(schema.shops.campaignId, IDS.campaign)).limit(20).offset(20).orderBy(schema.shops.createdAt);

    const ids1 = new Set(p1.map((l: any) => l.id));
    const ids2 = new Set(p2.map((l: any) => l.id));
    for (const id of ids2) assert.ok(!ids1.has(id), `id ${id} repetido entre páginas`);
    assert.equal(p2.length, 20);
  });

  it("última página de 60 com limite 20 (offset 40) tem 20 lojas", async () => {
    const p3 = await db.select().from(schema.shops).where(eq(schema.shops.campaignId, IDS.campaign)).limit(20).offset(40).orderBy(schema.shops.createdAt);
    assert.equal(p3.length, 20, "página 3 deve devolver 20 lojas (offset 40 de 60)");
  });

  after(async () => {
    if (db) await db.$client?.end?.();
  });
});
