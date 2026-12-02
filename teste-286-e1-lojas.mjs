// Smoke E1 (#286, contrato TG 7337524946): validade/perda de estoque
// de lojas no avanço do relógio de mundo + gate de horário comercial
// com exceção de mestre justificada. Banco isolado + fixtures
// sintéticas (teste-base) — mesmo harness do teste-comercio-lojas.
import { existsSync, writeFileSync, rmSync } from "node:fs";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, comDb, abrirDb, req, encerrarServidor, limparDir, sessao, ativarMundoVivo,
} from "./teste-base.mjs";
import { hashSenha } from "./servidor/dist/lib/password.js";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("286-e1-lojas");
const BANCO = `${DIR}/teste.db`;
const ARQ = `${DIR}/arq`, BKS = `${DIR}/bks`;

await prepararBanco(BANCO);
const porta = await portaLivre();
const BASE = `http://localhost:${porta}`;
let proc;
try {
  proc = subirServidor(porta, { banco: BANCO, arquivos: ARQ, backups: BKS });
  proc.stderr.on("data", (d) => process.stderr.write(d));
  await esperarSaudavel(BASE, proc);

  const cenario = await criarCenario(BASE, BANCO, { jogadores: { jogador1: "jogador_um", jogador2: "jogador_dois" } });
  const mestre = cenario.cookieMestre;
  const campId = cenario.campId;
  const j1 = cenario.jogadores.jogador1;
  const j2 = cenario.jogadores.jogador2;

  // Fixture do gate Internet (mesma do teste-comercio-lojas)
  {
    const db = abrirDb(BANCO);
    const rs = db.prepare("select id from rule_sets where campaign_id=? and is_active=1").get(campId);
    const agora = Date.now();
    const ins = db.prepare("insert or ignore into rule_definitions (id,rule_set_id,kind,key,name,category,parent_key,definition,created_at,updated_at) values (?,?,?,?,?,?,?, '{}',?,?)");
    ins.run(crypto.randomUUID(), rs.id, "pericia", "computador", "Computador", null, null, agora, agora);
    ins.run(crypto.randomUUID(), rs.id, "item", "notebook", "Notebook", null, null, agora, agora);
    const ver = db.prepare("select id, structure from sheet_versions order by created_at desc limit 1").get();
    const est = JSON.parse(ver.structure);
    est.secoes[0].campos.push({ id: "comp", label: "Computador", tipo: "inteiro", regra: { kind: "pericia", key: "computador" } });
    db.prepare("update sheet_versions set structure=? where id=?").run(JSON.stringify(est), ver.id);
    db.close();
  }
  const charOk = cenario.novoPersonagem(j1.membershipId, "Conectado", { comp: 1 });
  {
    const db = abrirDb(BANCO);
    const agora = Date.now();
    db.prepare("insert into inventory_entries (id,character_id,name,quantity,data,created_at,updated_at) values (?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), charOk, "Notebook", 1, JSON.stringify({ regra: { kind: "item", key: "notebook" } }), agora, agora);
    db.close();
  }

  await ativarMundoVivo(BASE, mestre, campId);
  const relogio = async () => (await req(BASE, "GET", `/campaigns/${campId}/relogio`, { cookie: mestre })).json;
  const avancar = async (horas, n) => req(BASE, "POST", `/campaigns/${campId}/relogio/avancar`, {
    cookie: mestre, body: { tipo: "periodo", periodo: { horas }, comandoId: `e1-${n}` },
  });
  const mundo = async () => (await relogio()).mundoAgora;

  // Loja + caixa + ofertas
  const loja = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas`, { cookie: mestre, body: { name: "Mercearia E1" } });
  const shopId = loja.json?.id;
  t("loja criada", !!shopId, JSON.stringify(loja.json));
  const caixa = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/contas`, { cookie: mestre, body: { type: "especie", name: "Caixa", balanceReais: 0 } });
  t("caixa criado", !!caixa.json?.id, JSON.stringify(caixa.json));

  const contaComprador = await req(BASE, "POST", `/characters/${charOk}/financeiro/contas`, {
    cookie: j1.cookie, body: { type: "especie", name: "Bolso", balanceReais: 500 },
  });
  const contaId = contaComprador.json?.id;
  t("conta comprador", !!contaId, JSON.stringify(contaComprador.json));

  sec("A — validade e perda de estoque");
  const m0 = await mundo();
  const validade1 = m0 + 3600_000; // +1h de mundo
  const validade2 = m0 + 3 * 3600_000; // +3h
  const ofV = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/ofertas`, {
    cookie: mestre, body: { name: "Perecível", priceCents: 100, stockQty: 4, data: { validade_mundo_ms: validade1 } },
  });
  const ofW = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/ofertas`, {
    cookie: mestre, body: { name: "Semiperceível", priceCents: 100, stockQty: 5, data: { validade_mundo_ms: validade2, perda_total: false } },
  });
  const ofPerm = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/ofertas`, {
    cookie: mestre, body: { name: "Durável", priceCents: 100, stockQty: 7 },
  });
  t("ofertas criadas", !!ofV.json?.id && !!ofW.json?.id && !!ofPerm.json?.id);

  const av1 = await avancar(2, "a1"); // mundo: 0→2h — V (1h) e W? W=3h ainda válido
  t("avanço 2h", av1.status === 200, JSON.stringify(av1.json));
  let db = abrirDb(BANCO);
  let rowV = db.prepare("select stock_qty, data from shop_offers where id=?").get(ofV.json.id);
  let rowW = db.prepare("select stock_qty, data from shop_offers where id=?").get(ofW.json.id);
  t("V zerada após vencer", rowV.stock_qty === 0, `stock=${rowV.stock_qty}`);
  t("W ainda válida (3h > 2h)", rowW.stock_qty === 5, `stock=${rowW.stock_qty}`);
  const ev1 = db.prepare("select count(*) c from civil_registry_events where campaign_id=? and acao='comercio.estoque_perdido'").get(campId).c;
  t("evento estoque_perdido emitido", ev1 === 1, `eventos=${ev1}`);

  await avancar(2, "a2"); // mundo: 2h→4h — W (3h) vence com perda_total=false
  rowW = db.prepare("select stock_qty, data from shop_offers where id=?").get(ofW.json.id);
  rowV = db.prepare("select stock_qty, data from shop_offers where id=?").get(ofV.json.id);
  t("W vencida conserva estoque (perda_total=false)", rowW.stock_qty === 5, `stock=${rowW.stock_qty}`);
  t("V permanece zerada", rowV.stock_qty === 0, `stock=${rowV.stock_qty}`);
  t("marca perdido_em_mundo_ms gravada", JSON.parse(rowV.data).perdido_em_mundo_ms != null);

  await avancar(1, "a3"); // idempotência: nenhuma nova perda
  const ev2 = db.prepare("select count(*) c from civil_registry_events where campaign_id=? and acao='comercio.estoque_perdido'").get(campId).c;
  t("varredura idempotente (2 eventos: V+W)", ev2 === 2, `eventos=${ev2}`);

  // E1-a: oferta vencida é INVENDÁVEL mesmo antes do sweep —
  // cria oferta curta, avança além do prazo e tenta comprar.
  const m1 = await mundo();
  const ofCurta = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/ofertas`, {
    cookie: mestre, body: { name: "Relâmpago", priceCents: 50, stockQty: 3, data: { validade_mundo_ms: m1 + 600_000 } },
  });
  await avancar(1, "a4"); // +1h > 10min de validade
  const compraVencida = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: j1.cookie,
    body: { shopId, accountId: contaId, items: [{ offerId: ofCurta.json.id, qty: 1 }], requestId: "e1-venc-1" },
  });
  t("oferta vencida → 409 oferta_expirada", compraVencida.status === 409 && compraVencida.json?.erro === "oferta_expirada", `${compraVencida.status} ${JSON.stringify(compraVencida.json)}`);
  const vitrine = await req(BASE, "GET", `/campaigns/${campId}/comercio/lojas?personagem=${charOk}`, { cookie: j1.cookie });
  const ofertasPub = vitrine.json?.lojas?.find((l) => l.id === shopId)?.ofertas ?? [];
  t("vitrine pública omite vencida", !ofertasPub.some((o) => o.id === ofCurta.json.id), JSON.stringify(ofertasPub.map((o) => o.name)));
  db.close();

  sec("B — horário comercial");
  // mundo ≈ 5h → minutoDoDia ≈ 300. Janela [0,60) = fechada agora.
  const patchHor = await req(BASE, "PATCH", `/campaigns/${campId}/comercio/lojas/${shopId}`, {
    cookie: mestre, body: { horario: { janelas: [[0, 60]] } },
  });
  t("horário configurado", patchHor.status === 200, JSON.stringify(patchHor.json));

  const compraFechada = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: j1.cookie,
    body: { shopId, accountId: contaId, items: [{ offerId: ofPerm.json.id, qty: 1 }], requestId: "e1-hor-1" },
  });
  t("fora do horário → 409 loja_fora_horario", compraFechada.status === 409 && compraFechada.json?.erro === "loja_fora_horario", `${compraFechada.status} ${JSON.stringify(compraFechada.json)}`);

  const forcaNaoMestre = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: j1.cookie,
    body: { shopId, accountId: contaId, items: [{ offerId: ofPerm.json.id, qty: 1 }], requestId: "e1-hor-2", forcarMestre: true, motivo: "urgente" },
  });
  t("jogador não pode forçar horário", forcaNaoMestre.status === 409, `${forcaNaoMestre.status} ${JSON.stringify(forcaNaoMestre.json)}`);

  const forcaSemMotivo = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: mestre,
    body: { shopId, accountId: contaId, items: [{ offerId: ofPerm.json.id, qty: 1 }], requestId: "e1-hor-3", forcarMestre: true },
  });
  t("mestre sem motivo → 409", forcaSemMotivo.status === 409, `${forcaSemMotivo.status}`);

  const forcaOk = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: mestre,
    body: { shopId, accountId: contaId, items: [{ offerId: ofPerm.json.id, qty: 1 }], requestId: "e1-hor-4", forcarMestre: true, motivo: "Médico de plantão" },
  });
  t("mestre+motivo compra fora do horário", forcaOk.status === 200 || forcaOk.status === 201, `${forcaOk.status} ${JSON.stringify(forcaOk.json)}`);
  db = abrirDb(BANCO);
  const evHor = db.prepare("select count(*) c from civil_registry_events where campaign_id=? and acao='comercio.horario_excecao'").get(campId).c;
  t("evento horario_excecao registrado", evHor === 1, `eventos=${evHor}`);

  // Remove horário → sempre aberto
  await req(BASE, "PATCH", `/campaigns/${campId}/comercio/lojas/${shopId}`, { cookie: mestre, body: { horario: null } });
  const compraAberta = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: j1.cookie,
    body: { shopId, accountId: contaId, items: [{ offerId: ofPerm.json.id, qty: 1 }], requestId: "e1-hor-5" },
  });
  t("horário removido → compra ok", compraAberta.status === 200 || compraAberta.status === 201, `${compraAberta.status} ${JSON.stringify(compraAberta.json)}`);
  db.close();

  sec("C — compra para empresa (E1-b)");
  {
    const dbx = abrirDb(BANCO);
    const agoraC = Date.now();
    dbx.prepare("insert into item_templates (id,campaign_id,name,data,is_active,created_at,updated_at) values (?,?,?,?,1,?,?)")
      .run(crypto.randomUUID(), campId, "Remédio Base", "{}", agoraC, agoraC);
    const tpl = dbx.prepare("select id from item_templates where campaign_id=? and name='Remédio Base'").get(campId).id;
    dbx.close();

    const emp = await req(BASE, "POST", `/campaigns/${campId}/companies`, { cookie: mestre, body: { name: "Drogaria Central" } });
    const empId = emp.json?.id ?? emp.json?.empresa?.id;
    t("empresa criada", !!empId, JSON.stringify(emp.json));
    const lojaDestino = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas`, { cookie: mestre, body: { name: "Drogaria Filial" } });
    const destinoId = lojaDestino.json?.id;
    await req(BASE, "PUT", `/campaigns/${campId}/companies/${empId}/lojas/${destinoId}`, { cookie: mestre });
    const contaEmp = await req(BASE, "POST", `/campaigns/${campId}/companies/${empId}/contas`, { cookie: mestre, body: { type: "banco", name: "Conta Empresa", balanceReais: 1000 } });
    const contaEmpId = contaEmp.json?.id;
    t("conta empresa", !!contaEmpId, JSON.stringify(contaEmp.json));

    const ofBV = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/ofertas`, {
      cookie: mestre, body: { name: "Remédio X", priceCents: 200, stockQty: 10, itemTemplateId: tpl },
    });
    const ofBD = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${destinoId}/ofertas`, {
      cookie: mestre, body: { name: "Remédio X", priceCents: 200, stockQty: 0, itemTemplateId: tpl },
    });
    const compraEmp = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/comprar-empresa`, {
      cookie: mestre,
      body: { companyId: empId, destinoShopId: destinoId, accountId: contaEmpId, items: [{ offerId: ofBV.json.id, qty: 4 }], requestId: "e1-b2b-1" },
    });
    t("compra_para_empresa 201", compraEmp.status === 201, `${compraEmp.status} ${JSON.stringify(compraEmp.json)}`);

    const db2 = abrirDb(BANCO);
    const estV = db2.prepare("select stock_qty from shop_offers where id=?").get(ofBV.json.id).stock_qty;
    const estD = db2.prepare("select stock_qty from shop_offers where id=?").get(ofBD.json.id).stock_qty;
    const saldoEmp = db2.prepare("select balance_cents from financial_accounts where id=?").get(contaEmpId).balance_cents;
    const order = db2.prepare("select direction, buyer_character_id, buyer_company_id, total_cents from shop_orders where request_id='e1-b2b-1'").get();
    t("estoque vendedora 10→6", estV === 6, `stock=${estV}`);
    t("estoque destino 0→4", estD === 4, `stock=${estD}`);
    t("empresa debitada (800 cents)", saldoEmp === 100000 - 800, `saldo=${saldoEmp}`);
    t("order XOR: company set, character null", order?.direction === "compra_para_empresa" && order.buyer_character_id === null && order.buyer_company_id === empId && order.total_cents === 800, JSON.stringify(order));
    const pernas = db2.prepare("select count(*) c from money_transactions where request_id like 'e1-b2b-1:compra_empresa:%'").get().c;
    t("2 pernas ledger", pernas === 2, `pernas=${pernas}`);

    const replay = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/comprar-empresa`, {
      cookie: mestre,
      body: { companyId: empId, destinoShopId: destinoId, accountId: contaEmpId, items: [{ offerId: ofBV.json.id, qty: 4 }], requestId: "e1-b2b-1" },
    });
    t("replay idempotente", replay.json?.replay === true, JSON.stringify(replay.json));
    const estD2 = db2.prepare("select stock_qty from shop_offers where id=?").get(ofBD.json.id).stock_qty;
    t("replay não duplica estoque", estD2 === 4, `stock=${estD2}`);

    const divergente = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/comprar-empresa`, {
      cookie: mestre,
      body: { companyId: empId, destinoShopId: destinoId, accountId: contaEmpId, items: [{ offerId: ofBV.json.id, qty: 5 }], requestId: "e1-b2b-1" },
    });
    t("requestId divergente → 409", divergente.status === 409, `${divergente.status}`);

    const semTpl = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/comprar-empresa`, {
      cookie: mestre,
      body: { companyId: empId, destinoShopId: destinoId, accountId: contaEmpId, items: [{ offerId: ofPerm.json.id, qty: 1 }], requestId: "e1-b2b-2" },
    });
    t("item sem template → 400 item_sem_oferta_destino", semTpl.status === 400 && semTpl.json?.erro === "item_sem_oferta_destino", `${semTpl.status} ${JSON.stringify(semTpl.json)}`);

    // Coordenação A–K (P2 TG): oferta de destino VENCIDA não pode
    // receber estoque — destino só com oferta expirada do mesmo
    // itemTemplateId deve falhar com item_sem_oferta_destino.
    const lojaVencida = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas`, { cookie: mestre, body: { name: "Drogaria Vencida" } });
    const destinoVencidoId = lojaVencida.json?.id;
    await req(BASE, "PUT", `/campaigns/${campId}/companies/${empId}/lojas/${destinoVencidoId}`, { cookie: mestre });
    const mundoB = await mundo();
    await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${destinoVencidoId}/ofertas`, {
      cookie: mestre, body: { name: "Remédio X", priceCents: 200, stockQty: 0, itemTemplateId: tpl, data: { validade_mundo_ms: mundoB - 1000 } },
    });
    const ofOrigV = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/ofertas`, {
      cookie: mestre, body: { name: "Remédio X", priceCents: 200, stockQty: 5, itemTemplateId: tpl },
    });
    const compraVencidaDestino = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/comprar-empresa`, {
      cookie: mestre,
      body: { companyId: empId, destinoShopId: destinoVencidoId, accountId: contaEmpId, items: [{ offerId: ofOrigV.json.id, qty: 2 }], requestId: "e1-b2b-vencida" },
    });
    t("destino só com oferta vencida → 400 item_sem_oferta_destino",
      compraVencidaDestino.status === 400 && compraVencidaDestino.json?.erro === "item_sem_oferta_destino",
      `${compraVencidaDestino.status} ${JSON.stringify(compraVencidaDestino.json)}`);
    db2.close();
  }

  sec("resumo");
  console.log(`\n${pass} ok / ${fail} falhas`);
} finally {
  await encerrarServidor(proc);
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
