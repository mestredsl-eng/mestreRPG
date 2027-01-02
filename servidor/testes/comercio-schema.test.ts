// Testes — fundação de comércio 1.1.0 (Issue #286): schema de lojas,
// titularidade de caixa por estabelecimento (shop_id) no ledger único e
// roundtrip exportarCampanha → restaurarEstado preservando as coleções.
// Executar: npm run test:comercio -w servidor (após npm run build -w servidor)
import assert from "node:assert/strict";
import { describe, it, before } from "node:test";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { comprarNecessidadeNpcNaTx } from "../src/lib/npc-comercio.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const RAIZ_REPO = resolve(__dirname, "..", "..");

const TMP = mkdtempSync(join(tmpdir(), "comercio-schema-"));
const BANCO = join(TMP, "banco", "mestre-rpg.db");
const ARQUIVOS = join(TMP, "arquivos", "campanhas");
const BACKUPS = join(TMP, "backups");
const STATE = join(TMP, "state");

process.env.MESTRE_BANCO = BANCO;
process.env.MESTRE_ARQUIVOS = ARQUIVOS;
process.env.MESTRE_BACKUPS = BACKUPS;
process.env.MESTRE_STATE_DIR = STATE;

let db: import("../src/db/index.js").Db;
let schema: typeof import("../src/db/schema.js");
let estado: typeof import("../src/lib/estado.js");
let restaurar: typeof import("../src/lib/restaurar.js");
let eq: typeof import("drizzle-orm").eq;

const IDS = {
  user: "u-mestre", campaign: "c-loja", membership: "mem-mestre",
  char: "ch-heroi", shop: "shop-zé", manager: "sm-1",
  offer: "so-1", order: "sord-1", shopAccount: "fa-loja", buyerAccount: "fa-heroi",
  shopTx: "tx-loja", buyerTx: "tx-heroi",
};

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
  const idx = await import("../src/db/index.js");
  db = idx.getDb();
  schema = await import("../src/db/schema.js");
  estado = await import("../src/lib/estado.js");
  restaurar = await import("../src/lib/restaurar.js");
  ({ eq } = await import("drizzle-orm"));

  const agora = new Date();
  await db.insert(schema.users).values({ id: IDS.user, username: "mestre-loja", passwordHash: "x", createdAt: agora, updatedAt: agora });
  await db.insert(schema.campaigns).values({ id: IDS.campaign, name: "Campanha Loja", ownerId: IDS.user, createdAt: agora, updatedAt: agora });
  await db.insert(schema.memberships).values({ id: IDS.membership, campaignId: IDS.campaign, userId: IDS.user, role: "mestre", createdAt: agora, updatedAt: agora });
  await db.insert(schema.characters).values({ id: IDS.char, campaignId: IDS.campaign, membershipId: IDS.membership, name: "Herói", data: {}, createdAt: agora, updatedAt: agora });
  // loja + gestor + oferta + pedido
  await db.insert(schema.shops).values({ id: IDS.shop, campaignId: IDS.campaign, name: "Loja do Zé", category: "mercadoria", isOpen: true, createdAt: agora, updatedAt: agora });
  await db.insert(schema.shopManagers).values({ id: IDS.manager, shopId: IDS.shop, campaignId: IDS.campaign, membershipId: IDS.membership, role: "gestor", createdAt: agora });
  await db.insert(schema.shopOffers).values({ id: IDS.offer, shopId: IDS.shop, campaignId: IDS.campaign, name: "Poção", priceCents: 500, stockQty: 3, isActive: true, createdAt: agora, updatedAt: agora });
  await db.insert(schema.shopOrders).values({ id: IDS.order, campaignId: IDS.campaign, shopId: IDS.shop, requestId: "req-1", createdBy: IDS.user, actorKind: "user", actorId: IDS.user, direction: "compra", buyerCharacterId: IDS.char, items: [{ offerId: IDS.offer, name: "Poção", qty: 1, unitCents: 500 }], totalCents: 500, moneyTransactionIds: [IDS.shopTx, IDS.buyerTx], createdAt: agora });
  // caixa da loja: conta SEM personagem (titular = estabelecimento)
  await db.insert(schema.financialAccounts).values({ id: IDS.shopAccount, shopId: IDS.shop, campaignId: IDS.campaign, type: "especie", name: "Caixa da loja", balanceCents: 500, currency: "BRL", createdAt: agora, updatedAt: agora });
  await db.insert(schema.financialAccounts).values({ id: IDS.buyerAccount, characterId: IDS.char, campaignId: IDS.campaign, type: "especie", name: "Bolso", balanceCents: 9500, currency: "BRL", createdAt: agora, updatedAt: agora });
  // perna da loja (characterId NULL + shopId) e perna do comprador (characterId + shopId)
  await db.insert(schema.moneyTransactions).values({ id: IDS.shopTx, shopId: IDS.shop, campaignId: IDS.campaign, kind: "venda", amount: 5, amountCents: 500, balanceBeforeCents: 0, balanceAfterCents: 500, requestId: "req-1:in", accountId: IDS.shopAccount, createdBy: IDS.user, createdAt: agora });
  await db.insert(schema.moneyTransactions).values({ id: IDS.buyerTx, characterId: IDS.char, shopId: IDS.shop, campaignId: IDS.campaign, kind: "compra", amount: -5, amountCents: -500, balanceBeforeCents: 10000, balanceAfterCents: 9500, requestId: "req-1:out", accountId: IDS.buyerAccount, createdBy: IDS.user, createdAt: agora });
});

describe("comércio 1.1.0 — schema e titularidade", () => {
  it("tabelas shops/shop_managers/shop_offers/shop_orders exportadas no schema", async () => {
    const { getTableConfig } = await import("drizzle-orm/sqlite-core");
    const nomes = [schema.shops, schema.shopManagers, schema.shopOffers, schema.shopOrders]
      .map((t) => getTableConfig(t as never).name);
    assert.deepEqual(nomes.sort(), ["shop_managers", "shop_offers", "shop_orders", "shops"]);
    // linhas semeadas provam que as tabelas existem de fato no banco migrado
    const [{ c }] = await db.select({ c: schema.shops.id }).from(schema.shops);
    assert.equal(c, IDS.shop);
  });

  it("pedidos NPC usam ator próprio e não exigem usuário humano", async () => {
    const agora = new Date();
    const npcA = "npc-ator-a";
    const npcB = "npc-ator-b";
    for (const id of [npcA, npcB]) {
      await db.insert(schema.characters).values({
        id, campaignId: IDS.campaign, membershipId: IDS.membership,
        name: id, isNpc: true, status: "aprovada", data: {}, createdAt: agora, updatedAt: agora,
      });
    }
    const pedido = (id: string, actorId: string) => ({
      id, campaignId: IDS.campaign, shopId: IDS.shop, requestId: "npc-same-request",
      createdBy: null, actorKind: "npc" as const, actorId, direction: "compra",
      buyerCharacterId: actorId, items: [], totalCents: 100, currency: "BRL",
      status: "concluido", moneyTransactionIds: [], data: {}, createdAt: agora,
    });
    await db.insert(schema.shopOrders).values(pedido("npc-order-a", npcA));
    await db.insert(schema.shopOrders).values(pedido("npc-order-b", npcB));
    const [a] = await db.select().from(schema.shopOrders).where(eq(schema.shopOrders.id, "npc-order-a"));
    assert.equal(a.createdBy, null);
    assert.equal(a.actorKind, "npc");
    assert.equal(a.actorId, npcA);
    assert.equal(a.buyerCharacterId, npcA);
    assert.equal((await db.select().from(schema.shopOrders).where(eq(schema.shopOrders.requestId, "npc-same-request"))).length, 2);
    assert.throws(() => db.insert(schema.shopOrders).values(pedido("npc-order-a-duplicate", npcA)).run(),
      /UNIQUE constraint failed: shop_orders\.campaign_id, shop_orders\.actor_kind, shop_orders\.actor_id, shop_orders\.direction, shop_orders\.request_id/);
  });

  it("compra NPC debita a conta, credita a loja, baixa estoque e entrega item atomicamente", async () => {
    const agora = new Date();
    const npcId = "npc-comprador";
    const offerId = "offer-comida-npc";
    const npcAccountId = "account-npc-comprador";
    await db.insert(schema.characters).values({
      id: npcId, campaignId: IDS.campaign, membershipId: IDS.membership,
      name: "NPC Comprador", isNpc: true, status: "aprovada", currentPlaceId: "place-npc",
      data: {}, createdAt: agora, updatedAt: agora,
    });
    await db.update(schema.shops).set({
      data: { npcAutonomia: true, worldPlaceId: "place-npc" }, isOpen: true, updatedAt: agora,
    }).where(eq(schema.shops.id, IDS.shop));
    await db.insert(schema.shopOffers).values({
      id: offerId, shopId: IDS.shop, campaignId: IDS.campaign, name: "Pão",
      category: "alimento", priceCents: 300, currency: "BRL", stockQty: 2,
      isActive: true, data: { necessidadeNpc: "comer" }, createdAt: agora, updatedAt: agora,
    });
    await db.insert(schema.financialAccounts).values({
      id: npcAccountId, characterId: npcId, campaignId: IDS.campaign,
      type: "banco", name: "Conta NPC", currency: "BRL", balanceCents: 1000,
      data: { npcAutonomia: true }, createdAt: agora, updatedAt: agora,
    });

    const comprar = () => db.transaction((tx) =>
      comprarNecessidadeNpcNaTx(tx, IDS.campaign, npcId, 60000, "comer"));
    assert.equal(comprar(), true);
    assert.equal(comprar(), true, "retry deve ser replay idempotente");
    const [contaNpc] = await db.select().from(schema.financialAccounts).where(eq(schema.financialAccounts.id, npcAccountId));
    const [caixa] = await db.select().from(schema.financialAccounts).where(eq(schema.financialAccounts.id, IDS.shopAccount));
    const [oferta] = await db.select().from(schema.shopOffers).where(eq(schema.shopOffers.id, offerId));
    const pedidos = await db.select().from(schema.shopOrders).where(eq(schema.shopOrders.actorId, npcId));
    const itens = await db.select().from(schema.inventoryEntries).where(eq(schema.inventoryEntries.characterId, npcId));
    assert.equal(contaNpc.balanceCents, 700);
    assert.equal(caixa.balanceCents, 800);
    assert.equal(oferta.stockQty, 1);
    assert.equal(pedidos.length, 1);
    assert.equal(pedidos[0].createdBy, null);
    assert.equal(pedidos[0].actorKind, "npc");
    assert.equal(itens.length, 1);
    assert.equal(itens[0].name, "Pão");
  });

  it("protege reserva pessoal e só permite usá-la em colapso com opt-in", async () => {
    const agora = new Date();
    const npcId = "npc-reserva-protegida";
    await db.insert(schema.characters).values({
      id: npcId, campaignId: IDS.campaign, membershipId: IDS.membership,
      name: "NPC com reserva", isNpc: true, status: "aprovada", currentPlaceId: "place-npc",
      data: {}, createdAt: agora, updatedAt: agora,
    });
    await db.insert(schema.shopOffers).values({
      id: "offer-npc-reserva", shopId: IDS.shop, campaignId: IDS.campaign, name: "Água",
      priceCents: 300, currency: "BRL", stockQty: 2, isActive: true,
      data: { necessidadeNpc: "beber" }, createdAt: agora, updatedAt: agora,
    });
    await db.insert(schema.financialAccounts).values({
      id: "account-npc-reserva", characterId: npcId, campaignId: IDS.campaign,
      type: "banco", name: "Conta com reserva", currency: "BRL", balanceCents: 1000,
      data: { npcAutonomia: true, reservaMinimaCents: 800 }, createdAt: agora, updatedAt: agora,
    });
    const bloqueada = db.transaction((tx) =>
      comprarNecessidadeNpcNaTx(tx, IDS.campaign, npcId, 180000, "beber", 80));
    assert.equal(bloqueada, false);
    const [contaAntes] = await db.select().from(schema.financialAccounts).where(eq(schema.financialAccounts.id, "account-npc-reserva"));
    assert.equal(contaAntes.balanceCents, 1000);

    await db.update(schema.financialAccounts).set({
      data: { npcAutonomia: true, reservaMinimaCents: 800, permitirUsoReservaEmergencial: true },
      updatedAt: agora,
    }).where(eq(schema.financialAccounts.id, "account-npc-reserva"));
    const emergencia = db.transaction((tx) =>
      comprarNecessidadeNpcNaTx(tx, IDS.campaign, npcId, 240000, "beber", 95));
    assert.equal(emergencia, true);
    const [contaDepois] = await db.select().from(schema.financialAccounts).where(eq(schema.financialAccounts.id, "account-npc-reserva"));
    assert.equal(contaDepois.balanceCents, 700);
    const [pedido] = await db.select().from(schema.shopOrders).where(eq(schema.shopOrders.actorId, npcId));
    assert.equal(pedido.data.orcamento.motivo, "reserva_emergencial");
  });

  it("não compra quando o NPC não tem saldo suficiente", async () => {
    const agora = new Date();
    const npcId = "npc-sem-saldo";
    await db.insert(schema.characters).values({
      id: npcId, campaignId: IDS.campaign, membershipId: IDS.membership,
      name: "NPC sem saldo", isNpc: true, status: "aprovada", currentPlaceId: "place-npc",
      data: {}, createdAt: agora, updatedAt: agora,
    });
    await db.insert(schema.financialAccounts).values({
      id: "account-npc-sem-saldo", characterId: npcId, campaignId: IDS.campaign,
      type: "banco", name: "Conta vazia", currency: "BRL", balanceCents: 50,
      data: { npcAutonomia: true }, createdAt: agora, updatedAt: agora,
    });
    const result = db.transaction((tx) =>
      comprarNecessidadeNpcNaTx(tx, IDS.campaign, npcId, 120000, "comer"));
    assert.equal(result, false);
    assert.equal((await db.select().from(schema.shopOrders).where(eq(schema.shopOrders.actorId, npcId))).length, 0);
    assert.equal((await db.select().from(schema.inventoryEntries).where(eq(schema.inventoryEntries.characterId, npcId))).length, 0);
  });

  it("conta de loja existe sem character_id e com shop_id", async () => {
    const [conta] = await db.select().from(schema.financialAccounts).where(eq(schema.financialAccounts.id, IDS.shopAccount));
    assert.equal(conta.shopId, IDS.shop);
    assert.equal(conta.characterId, null);
    assert.equal(conta.balanceCents, 1100);
  });

  it("transação da loja tem characterId NULL e shopId preenchido; perna do comprador tem ambos", async () => {
    const [txLoja] = await db.select().from(schema.moneyTransactions).where(eq(schema.moneyTransactions.id, IDS.shopTx));
    assert.equal(txLoja.characterId, null);
    assert.equal(txLoja.shopId, IDS.shop);
    const [txHeroi] = await db.select().from(schema.moneyTransactions).where(eq(schema.moneyTransactions.id, IDS.buyerTx));
    assert.equal(txHeroi.characterId, IDS.char);
    assert.equal(txHeroi.shopId, IDS.shop);
  });
});

describe("comércio 1.1.0 — export/restore", () => {
  it("exportarCampanha inclui as 4 coleções de loja com campaignId coerente", async () => {
    const est = await estado.exportarCampanha(IDS.campaign);
    assert.equal(est.shops.length, 1);
    assert.equal(est.shops[0].id, IDS.shop);
    assert.equal(est.shopManagers.length, 1);
    assert.equal(est.shopOffers.length, 3);
    assert.equal(est.shopOrders.length, 5);
    for (const col of [est.shops, est.shopManagers, est.shopOffers, est.shopOrders]) {
      for (const r of col) assert.equal((r as { campaignId: string }).campaignId, IDS.campaign);
    }
    // conta da loja viaja dentro de financialAccounts (mesmo ledger)
    const contaLoja = est.financialAccounts.find((a) => a.id === IDS.shopAccount);
    assert.ok(contaLoja, "conta da loja exportada em financialAccounts");
    assert.equal(contaLoja.characterId, null);
    assert.equal(contaLoja.shopId, IDS.shop);
  });

  it("restaurarEstado (origem interna) preserva lojas, ofertas, pedidos e caixa", async () => {
    const est = await estado.exportarCampanha(IDS.campaign);
    // adultera fora do estado para provar que a restauração realmente reinsere
    await db.delete(schema.shopOrders).where(eq(schema.shopOrders.id, IDS.order));
    await db.delete(schema.shopOffers).where(eq(schema.shopOffers.id, IDS.offer));
    const res = await restaurar.restaurarEstado(IDS.campaign, est, { origem: "interna" });
    assert.ok(res, "restauração retornou relatório");
    const est2 = await estado.exportarCampanha(IDS.campaign);
    assert.equal(est2.shops.length, 1);
    assert.equal(est2.shopManagers.length, 1);
    assert.equal(est2.shopOffers.length, 3);
    assert.equal(est2.shopOrders.length, 5);
    assert.equal(est2.shopOrders.some((order) => order.id === IDS.order && order.requestId === "req-1"), true);
    assert.equal(est2.shopOffers.find((offer) => offer.id === IDS.offer)?.stockQty, 3);
    const conta = est2.financialAccounts.find((a) => a.id === IDS.shopAccount);
    assert.equal(conta?.balanceCents, 1100);
    assert.equal(conta?.shopId, IDS.shop);
  });
});
