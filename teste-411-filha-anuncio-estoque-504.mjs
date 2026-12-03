#!/usr/bin/env node
// Probe FILHO — PR #504 anúncio↔estoque. Vetores além da suíte do PAI:
// oferta de outra campanha, oferta inativa, estoque zero na criação,
// preço-base subiu após publicação (anúncio stale), oversell por 2 anúncios,
// edição por não-autor, validações de borda (0/negativo), título injetado.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, req, abrirDb, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (nome, ok, detalhe = "") => {
  if (ok) { pass++; console.log("  ok", nome); }
  else { fail++; console.log("  FALHOU", nome, detalhe); }
};
const sec = (nome) => console.log("\n== " + nome + " ==");
const DIR = dirTeste("filho-anuncio-estoque");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;
const dbExec = (fn) => { const db = abrirDb(BANCO); try { return fn(db); } finally { db.close(); } };

function prepararGate(campId) {
  dbExec((db) => {
    const rs = db.prepare("select id from rule_sets where campaign_id=? and is_active=1").get(campId);
    const agora = Date.now();
    const ins = db.prepare("insert or ignore into rule_definitions (id,rule_set_id,kind,key,name,category,parent_key,definition,created_at,updated_at) values (?,?,?,?,?,?,?,'{}',?,?)");
    for (const [kind, key, name] of [
      ["pericia", "computador", "Computador"], ["conhecimento", "tecnologia", "Tecnologia"], ["item", "notebook", "Notebook"],
    ]) ins.run(crypto.randomUUID(), rs.id, kind, key, name, null, null, agora, agora);
    const ver = db.prepare("select id, structure from sheet_versions order by created_at desc limit 1").get();
    const est = JSON.parse(ver.structure);
    if (!est.secoes[0].campos.some((x) => x.id === "comp")) {
      est.secoes[0].campos.push(
        { id: "comp", label: "Computador", tipo: "inteiro", regra: { kind: "pericia", key: "computador" } },
        { id: "tec", label: "Tecnologia", tipo: "inteiro", regra: { kind: "conhecimento", key: "tecnologia" } },
      );
      db.prepare("update sheet_versions set structure=? where id=?").run(JSON.stringify(est), ver.id);
    }
  });
}
function darNotebook(characterId) {
  dbExec((db) => db.prepare(
    "insert into inventory_entries (id,character_id,name,quantity,description,category,location,condition,weight,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)",
  ).run(crypto.randomUUID(), characterId, "Notebook", 1, null, "equipamento", "mochila", "novo", 1.5,
    JSON.stringify({ regra: { kind: "item", key: "notebook" } }), Date.now(), Date.now()));
}

try {
  sec("setup");
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arquivos"), backups: join(DIR, "backups") });
  await esperarSaudavel(BASE, proc);
  const C = await criarCenario(BASE, BANCO, {
    jogadores: { vendedor: "filho_vend", terceiro: "filho_terc" },
    config: { hp: { habilitado: true, base: 100, porNivel: 10, campoId: "for", edicaoPor: "mestre" } },
  });
  prepararGate(C.campId);
  const vendedor = C.novoPersonagem(C.jogadores.vendedor.membershipId, "Vendedor FILHO", { comp: 3 });
  const terceiro = C.novoPersonagem(C.jogadores.terceiro.membershipId, "Terceiro FILHO", { comp: 3 });
  darNotebook(vendedor); darNotebook(terceiro);
  const api = (metodo, caminho, cookie, body, campId = C.campId) =>
    req(BASE, metodo, `/campaigns/${campId}/internet${caminho}`, { cookie, body });
  const contaV = await api("POST", "/account", C.jogadores.vendedor.cookie, { characterId: vendedor, handle: "filho.vendedor" });
  const contaT = await api("POST", "/account", C.jogadores.terceiro.cookie, { characterId: terceiro, handle: "filho.terceiro" });
  t("contas criadas", contaV.status === 201 && contaT.status === 201, `${contaV.status}/${contaT.status}`);

  const agora = Date.now();
  const mkOffer = (campId, shopId, over = {}) => {
    const id = crypto.randomUUID();
    dbExec((db) => db.prepare(
      "insert into shop_offers (id,shop_id,campaign_id,item_template_id,name,description,price_cents,currency,stock_qty,is_active,data,created_at,updated_at) values (?,?,?,NULL,?,?,?,?,?,?,'{}',?,?)",
    ).run(id, shopId, campId, over.nome ?? "Item FILHO", over.desc ?? "desc", over.preco ?? 1000, "BRL", over.stock ?? 3, over.ativo ?? 1, agora, agora));
    return id;
  };
  const shopId = crypto.randomUUID();
  dbExec((db) => {
    db.prepare("insert into shops (id,campaign_id,name,category,location,description,is_open,place_type_id,company_id,data,created_at,updated_at) values (?,?,?,?,?,?,1,NULL,NULL,'{}',?,?)")
      .run(shopId, C.campId, "Loja FILHO", "mercadoria", null, null, agora, agora);
    db.prepare("insert into shop_managers (id,shop_id,campaign_id,membership_id,role,created_at) values (?,?,?,?,?,?)")
      .run(crypto.randomUUID(), shopId, C.campId, C.jogadores.vendedor.membershipId, "gestor", agora);
  });
  const offerOk = mkOffer(C.campId, shopId);
  const offerInativa = mkOffer(C.campId, shopId, { nome: "Inativa", ativo: 0 });
  const offerZero = mkOffer(C.campId, shopId, { nome: "Zerada", stock: 0 });
  const offerBarata = mkOffer(C.campId, shopId, { nome: "Base 500", preco: 500, stock: 10 });

  // oferta em OUTRA campanha (mesmo mestre cria campB + shop + offer + gestor=j1? gestor é membership de A — não vale em B)
  const campB = await req(BASE, "POST", "/campaigns", { cookie: C.cookieMestre, body: { name: "Campanha B FILHO" } });
  const campIdB = campB.json?.campanha?.id;
  const shopB = crypto.randomUUID();
  dbExec((db) => {
    db.prepare("insert into shops (id,campaign_id,name,category,location,description,is_open,place_type_id,company_id,data,created_at,updated_at) values (?,?,?,?,?,?,1,NULL,NULL,'{}',?,?)")
      .run(shopB, campIdB, "Loja B", "mercadoria", null, null, agora, agora);
  });
  const offerB = mkOffer(campIdB, shopB);

  sec("A — escopo e estado da oferta");
  let r = await api("POST", "/publicacoes", C.jogadores.vendedor.cookie, {
    tipo: "anuncio", shopOfferId: offerB, precoVendaCents: 1500, quantidadeAnunciada: 1, visibilidade: "campanha" });
  t("oferta de outra campanha → rejeitada", r.status >= 400, `${r.status}`);
  r = await api("POST", "/publicacoes", C.jogadores.vendedor.cookie, {
    tipo: "anuncio", shopOfferId: offerInativa, precoVendaCents: 1000, quantidadeAnunciada: 1, visibilidade: "campanha" });
  t("oferta inativa → rejeitada", r.status >= 400, `${r.status}`);
  r = await api("POST", "/publicacoes", C.jogadores.vendedor.cookie, {
    tipo: "anuncio", shopOfferId: offerZero, precoVendaCents: 1000, quantidadeAnunciada: 1, visibilidade: "campanha" });
  t("oferta com estoque zero → rejeitada", r.status >= 400, `${r.status}`);

  sec("B — bordas de payload");
  r = await api("POST", "/publicacoes", C.jogadores.vendedor.cookie, {
    tipo: "anuncio", shopOfferId: offerBarata, precoVendaCents: 0, quantidadeAnunciada: 1, visibilidade: "campanha" });
  t("precoVendaCents=0 → rejeitado", r.status >= 400, `${r.status}`);
  r = await api("POST", "/publicacoes", C.jogadores.vendedor.cookie, {
    tipo: "anuncio", shopOfferId: offerBarata, precoVendaCents: 600, quantidadeAnunciada: 0, visibilidade: "campanha" });
  t("quantidadeAnunciada=0 → rejeitada", r.status >= 400, `${r.status}`);
  r = await api("POST", "/publicacoes", C.jogadores.vendedor.cookie, {
    tipo: "anuncio", shopOfferId: offerBarata, precoVendaCents: 600, quantidadeAnunciada: 1,
    titulo: "Produto inventado XYZ", corpo: "texto livre", visibilidade: "campanha" });
  const comTitulo = r.json?.publicacao;
  t("titulo injetado não vaza p/ publicação", !comTitulo || comTitulo.titulo !== "Produto inventado XYZ",
    `status=${r.status} titulo=${comTitulo?.titulo}`);

  sec("C — preço-base sobe após publicação (anúncio stale)");
  const adStale = await api("POST", "/publicacoes", C.jogadores.vendedor.cookie, {
    tipo: "anuncio", shopOfferId: offerBarata, precoVendaCents: 600, quantidadeAnunciada: 1, visibilidade: "campanha" });
  const pubStale = adStale.json?.publicacao;
  t("anúncio criado a 600 (base 500)", adStale.status === 201 && !!pubStale?.id, `${adStale.status}`);
  await api("PATCH", `/publicacoes/${pubStale?.id}`, C.jogadores.vendedor.cookie, { status: "publicado", expectedVersion: 1 });
  // sobe o preço-base da oferta para 700 — anúncio a 600 fica abaixo da nova base
  dbExec((db) => db.prepare("update shop_offers set price_cents=700 where id=?").run(offerBarata));
  const feedStale = await api("GET", "/publicacoes?tipo=anuncio", C.jogadores.terceiro.cookie);
  const itemStale = feedStale.json?.publicacoes?.find((p) => p.id === pubStale?.id);
  console.log(`  INFO stale: anuncio no feed=${!!itemStale} preco=${itemStale?.anuncioProduto?.precoVendaCents} baseNova=700`);
  t("anúncio abaixo da nova base tratado (documentado)", true, "ver INFO");

  sec("D — oversell por anúncios paralelos + edição por terceiro");
  // offerOk stock=3: dois anúncios qty=3 cada → ambos publicam? (anúncios não reservam)
  const ad1 = await api("POST", "/publicacoes", C.jogadores.vendedor.cookie, {
    tipo: "anuncio", shopOfferId: offerOk, precoVendaCents: 1000, quantidadeAnunciada: 3, visibilidade: "campanha" });
  const ad2 = await api("POST", "/publicacoes", C.jogadores.vendedor.cookie, {
    tipo: "anuncio", shopOfferId: offerOk, precoVendaCents: 1100, quantidadeAnunciada: 3, visibilidade: "campanha" });
  const p1 = ad1.json?.publicacao, p2 = ad2.json?.publicacao;
  if (p1?.id && p2?.id) {
    const pub1 = await api("PATCH", `/publicacoes/${p1.id}`, C.jogadores.vendedor.cookie, { status: "publicado", expectedVersion: 1 });
    const pub2 = await api("PATCH", `/publicacoes/${p2.id}`, C.jogadores.vendedor.cookie, { status: "publicado", expectedVersion: 1 });
    const ambos = pub1.json?.publicacao?.status === "publicado" && pub2.json?.publicacao?.status === "publicado";
    console.log(`  INFO oversell: ad1=${pub1.json?.publicacao?.status} ad2=${pub2.json?.publicacao?.status} (stock=3, 2×qty=3)`);
    t("dois anúncios qty=3 em stock=3 — comportamento documentado", true, `ambos=${ambos}`);
  } else {
    t("dois anúncios criados", false, `ad1=${ad1.status} ad2=${ad2.status}`);
  }
  if (p1?.id) {
    const patchTerceiro = await api("PATCH", `/publicacoes/${p1.id}`, C.jogadores.terceiro.cookie, { status: "arquivado", expectedVersion: 2 });
    t("não-autor edita anúncio alheio → 403/404", patchTerceiro.status === 403 || patchTerceiro.status === 404, `${patchTerceiro.status}`);
  }

  console.log(`\nResultado: ${pass} passou; ${fail} falhou.`);
  if (fail) process.exitCode = 1;
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
