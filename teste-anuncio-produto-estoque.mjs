#!/usr/bin/env node
// Regressão da regra de anúncio de venda: produto real de shop_offers,
// nome/descrição derivados do estoque, preço >= base e quantidade limitada.
// Todas as fixtures são descartáveis; nenhuma campanha real é tocada.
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
const DIR = dirTeste("anuncio-produto-estoque");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;
const dbExec = (fn) => {
  const db = abrirDb(BANCO);
  try { return fn(db); } finally { db.close(); }
};

function prepararGate(campId) {
  dbExec((db) => {
    const rs = db.prepare("select id from rule_sets where campaign_id=? and is_active=1").get(campId);
    const agora = Date.now();
    const ins = db.prepare("insert or ignore into rule_definitions (id,rule_set_id,kind,key,name,category,parent_key,definition,created_at,updated_at) values (?,?,?,?,?,?,?,'{}',?,?)");
    for (const [kind, key, name] of [
      ["pericia", "computador", "Computador"],
      ["conhecimento", "tecnologia", "Tecnologia"],
      ["item", "notebook", "Notebook"],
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
  ).run(
    crypto.randomUUID(), characterId, "Notebook", 1, null, "equipamento", "mochila", "novo", 1.5,
    JSON.stringify({ regra: { kind: "item", key: "notebook" } }), Date.now(), Date.now(),
  ));
}

try {
  sec("1. servidor e personagens com acesso à Internet");
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arquivos"), backups: join(DIR, "backups") });
  await esperarSaudavel(BASE, proc);
  const C = await criarCenario(BASE, BANCO, {
    jogadores: { vendedor: "anuncio_vendedor", terceiro: "anuncio_terceiro" },
    config: { hp: { habilitado: true, base: 100, porNivel: 10, campoId: "for", edicaoPor: "mestre" } },
  });
  prepararGate(C.campId);
  const vendedor = C.novoPersonagem(C.jogadores.vendedor.membershipId, "Vendedor da Loja", { comp: 3 });
  const terceiro = C.novoPersonagem(C.jogadores.terceiro.membershipId, "Terceiro", { comp: 3 });
  darNotebook(vendedor);
  darNotebook(terceiro);
  const api = (metodo, caminho, cookie, body) =>
    req(BASE, metodo, `/campaigns/${C.campId}/internet${caminho}`, { cookie, body });
  const contaV = await api("POST", "/account", C.jogadores.vendedor.cookie, {
    characterId: vendedor, handle: "anuncio.vendedor",
  });
  const contaT = await api("POST", "/account", C.jogadores.terceiro.cookie, {
    characterId: terceiro, handle: "anuncio.terceiro",
  });
  t("contas de Internet criadas", contaV.status === 201 && contaT.status === 201,
    `vendedor=${contaV.status}, terceiro=${contaT.status}`);

  sec("2. oferta real, gerente autorizado e tentativas inválidas");
  const shopId = crypto.randomUUID();
  const offerId = crypto.randomUUID();
  const agora = Date.now();
  dbExec((db) => {
    db.prepare("insert into shops (id,campaign_id,name,category,location,description,is_open,place_type_id,company_id,data,created_at,updated_at) values (?,?,?,?,?,?,1,NULL,NULL,'{}',?,?)")
      .run(shopId, C.campId, "Loja do Vendedor", "mercadoria", null, null, agora, agora);
    db.prepare("insert into shop_offers (id,shop_id,campaign_id,item_template_id,name,description,price_cents,currency,stock_qty,is_active,data,created_at,updated_at) values (?,?,?,NULL,?,?,?,?,?,1,'{}',?,?)")
      .run(offerId, shopId, C.campId, "Câmera fotográfica", "Modelo X em bom estado.", 1000, "BRL", 3, agora, agora);
    db.prepare("insert into shop_managers (id,shop_id,campaign_id,membership_id,role,created_at) values (?,?,?,?,?,?)")
      .run(crypto.randomUUID(), shopId, C.campId, C.jogadores.vendedor.membershipId, "gestor", agora);
  });

  const semVinculo = await api("POST", "/publicacoes", C.jogadores.vendedor.cookie, {
    tipo: "anuncio", titulo: "Produto inventado", corpo: "Texto livre", visibilidade: "campanha",
  });
  t("produto livre/fictício rejeitado", semVinculo.status === 400, `status=${semVinculo.status}`);

  const precoBaixo = await api("POST", "/publicacoes", C.jogadores.vendedor.cookie, {
    tipo: "anuncio", shopOfferId: offerId, precoVendaCents: 999, quantidadeAnunciada: 1,
    visibilidade: "campanha",
  });
  t("preço abaixo do valor-base rejeitado", precoBaixo.status === 400, `status=${precoBaixo.status}`);

  const excesso = await api("POST", "/publicacoes", C.jogadores.vendedor.cookie, {
    tipo: "anuncio", shopOfferId: offerId, precoVendaCents: 1000, quantidadeAnunciada: 4,
    visibilidade: "campanha",
  });
  t("quantidade acima do estoque rejeitada", excesso.status === 400, `status=${excesso.status}`);

  const semPermissao = await api("POST", "/publicacoes", C.jogadores.terceiro.cookie, {
    tipo: "anuncio", shopOfferId: offerId, precoVendaCents: 1000, quantidadeAnunciada: 1,
    visibilidade: "campanha",
  });
  t("jogador que não gerencia a loja é bloqueado", semPermissao.status === 403, `status=${semPermissao.status}`);

  sec("3. anúncio válido deriva identidade do produto e preço pode subir");
  const criado = await api("POST", "/publicacoes", C.jogadores.vendedor.cookie, {
    tipo: "anuncio", shopOfferId: offerId, precoVendaCents: 1200, quantidadeAnunciada: 2,
    visibilidade: "campanha",
  });
  const pub = criado.json?.publicacao;
  t("anúncio válido criado como rascunho", criado.status === 201 && pub?.status === "rascunho",
    `status=${criado.status} ${JSON.stringify(criado.json).slice(0, 180)}`);
  t("nome e descrição vêm da oferta", pub?.titulo === "Câmera fotográfica" && pub?.corpo === "Modelo X em bom estado.");
  t("preço e quantidade ficam vinculados à oferta", pub?.anuncioProduto?.precoVendaCents === 1200
    && pub?.anuncioProduto?.quantidadeAnunciada === 2);

  const alterarNome = await api("PATCH", `/publicacoes/${pub?.id}`, C.jogadores.vendedor.cookie, {
    titulo: "Outro produto", expectedVersion: 1,
  });
  t("edição de título livre rejeitada", alterarNome.status === 400, `status=${alterarNome.status}`);

  const reduzirPreco = await api("PATCH", `/publicacoes/${pub?.id}`, C.jogadores.vendedor.cookie, {
    precoVendaCents: 900, expectedVersion: 1,
  });
  t("edição não reduz abaixo do valor-base", reduzirPreco.status === 409, `status=${reduzirPreco.status}`);

  const publicar = await api("PATCH", `/publicacoes/${pub?.id}`, C.jogadores.vendedor.cookie, {
    status: "publicado", expectedVersion: 1,
  });
  t("publicação revalida estoque e publica", publicar.status === 200 && publicar.json?.publicacao?.status === "publicado",
    `status=${publicar.status}`);

  const feed = await api("GET", "/publicacoes?tipo=anuncio", C.jogadores.terceiro.cookie);
  const itemFeed = feed.json?.publicacoes?.find((p) => p.id === pub?.id);
  t("feed público mostra preço anunciado e produto real",
    feed.status === 200 && itemFeed?.titulo === "Câmera fotográfica"
      && itemFeed?.anuncioProduto?.precoVendaCents === 1200);

  sec("4. cada leitura/edição respeita o estoque atual");
  dbExec((db) => db.prepare("update shop_offers set stock_qty=1 where id=?").run(offerId));
  const detalhe = await api("GET", `/publicacoes/${pub?.id}`, C.jogadores.terceiro.cookie);
  t("anúncio reflete redução no estoque atual",
    detalhe.status === 200 && detalhe.json?.publicacao?.anuncioProduto?.quantidadeDisponivel === 1);

  const quantidadeAntiga = await api("PATCH", `/publicacoes/${pub?.id}`, C.jogadores.vendedor.cookie, {
    quantidadeAnunciada: 2, expectedVersion: 2,
  });
  t("edição não anuncia mais unidades que o estoque atual", quantidadeAntiga.status === 409,
    `status=${quantidadeAntiga.status}`);

  dbExec((db) => db.prepare("update shop_offers set stock_qty=0 where id=?").run(offerId));
  const feedSemEstoque = await api("GET", "/publicacoes?tipo=anuncio", C.jogadores.terceiro.cookie);
  t("anúncio sai do feed quando o estoque zera",
    !feedSemEstoque.json?.publicacoes?.some((p) => p.id === pub?.id));
  const detalheSemEstoque = await api("GET", `/publicacoes/${pub?.id}`, C.jogadores.terceiro.cookie);
  t("detalhe sem estoque não fica visível a terceiros", detalheSemEstoque.status === 404,
    `status=${detalheSemEstoque.status}`);

  // TG P2 (débito #504): patch somente-transição não revalida a oferta —
  // com estoque zerado o autor ainda consegue despublicar o anúncio.
  const qtySemEstoque = await api("PATCH", `/publicacoes/${pub?.id}`, C.jogadores.vendedor.cookie, {
    quantidadeAnunciada: 1, expectedVersion: 2,
  });
  t("com estoque zerado, alterar quantidade segue negado", qtySemEstoque.status === 409,
    `status=${qtySemEstoque.status}`);
  const despublicarSemEstoque = await api("PATCH", `/publicacoes/${pub?.id}`, C.jogadores.vendedor.cookie, {
    status: "rascunho", expectedVersion: 2,
  });
  t("com estoque zerado, despublicar é permitido",
    despublicarSemEstoque.status === 200 && despublicarSemEstoque.json?.publicacao?.status === "rascunho",
    `status=${despublicarSemEstoque.status}`);

  sec("5. anúncio legado sem vínculo de estoque: só despublicar");
  // Fixture legada: tipo=anuncio publicado ANTES da regra de estoque —
  // fonte_ref NULL, texto livre. O autor pode retirar (→ rascunho),
  // mas nenhuma outra edição é permitida.
  const legadoId = crypto.randomUUID();
  const contaVId = contaV.json?.conta?.id;
  const agoraMs = Date.now();
  dbExec((db) => db.prepare(
    "insert into internet_publicacoes (id,campaign_id,tipo,titulo,corpo,formato,status,visibilidade,autor_modo,origem,autor_conta_id,fonte_ref,publicado_em,version,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
  ).run(
    legadoId, C.campId, "anuncio", "Classificado antigo", "Vendo bicicleta usada.", "texto",
    "publicado", "campanha", "identificado", "usuario", contaVId, null, agoraMs, 1, agoraMs, agoraMs,
  ));

  const legadoTitulo = await api("PATCH", `/publicacoes/${legadoId}`, C.jogadores.vendedor.cookie, {
    titulo: "Novo título", expectedVersion: 1,
  });
  t("legado: edição de título negada", legadoTitulo.status === 409, `status=${legadoTitulo.status}`);

  const legadoPreco = await api("PATCH", `/publicacoes/${legadoId}`, C.jogadores.vendedor.cookie, {
    precoVendaCents: 500, expectedVersion: 1,
  });
  t("legado: campos de estoque negados", legadoPreco.status === 409, `status=${legadoPreco.status}`);

  const legadoMisturado = await api("PATCH", `/publicacoes/${legadoId}`, C.jogadores.vendedor.cookie, {
    status: "rascunho", corpo: "outro texto", expectedVersion: 1,
  });
  t("legado: despublicar com edição de conteúdo negado", legadoMisturado.status === 409,
    `status=${legadoMisturado.status}`);

  const legadoTerceiro = await api("PATCH", `/publicacoes/${legadoId}`, C.jogadores.terceiro.cookie, {
    status: "rascunho", expectedVersion: 1,
  });
  t("legado: terceiro não despublica anúncio alheio", legadoTerceiro.status === 404,
    `status=${legadoTerceiro.status}`);

  const legadoDespublicar = await api("PATCH", `/publicacoes/${legadoId}`, C.jogadores.vendedor.cookie, {
    status: "rascunho", expectedVersion: 1,
  });
  t("legado: autor despublica para rascunho",
    legadoDespublicar.status === 200 && legadoDespublicar.json?.publicacao?.status === "rascunho",
    `status=${legadoDespublicar.status}`);

  const legadoRepublicar = await api("PATCH", `/publicacoes/${legadoId}`, C.jogadores.vendedor.cookie, {
    status: "publicado", expectedVersion: 2,
  });
  t("legado: republicar segue negado", legadoRepublicar.status === 409,
    `status=${legadoRepublicar.status}`);

  console.log(`\nResultado: ${pass} passou; ${fail} falhou.`);
  if (fail) process.exitCode = 1;
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
