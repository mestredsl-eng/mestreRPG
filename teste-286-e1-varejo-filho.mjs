// TDD FILHO — E1 varejo/alimentação (#286, contrato TG 7337358843 +
// adjudicação implementação 7337524946). Cobre E1-a validade/perda de
// estoque, E1-c horário comercial (gate loja_fora_horario + exceção
// mestre) e E1-b superfície de compra. E1-b compra_para_empresa é
// contrato B+C separado — fora desta suíte.
// Invariantes: ms de mundo (nunca wall-clock), requestId replay,
// revalidação TOCTOU dentro da tx, sweep idempotente na mesma tx do
// avanço do relógio, evento civil publico fail-closed.
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("286-e1-varejo-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
const DIA = 24 * 60 * 60 * 1000;

let proc;
try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, { jogadores: { jogador1: "jogador_um", jogador2: "jogador_dois" } });
  const { campId, cookieMestre } = c;
  await ativarMundoVivo(BASE, cookieMestre, campId);
  const j1 = c.jogadores.jogador1;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);

  // ---- fixture do gate de Internet (mesma de teste-comercio-lojas) ----
  {
    const db = abrirDb(BANCO);
    const rs = db.prepare("select id from rule_sets where campaign_id=? and is_active=1").get(campId);
    const agora = Date.now();
    const ins = db.prepare("insert or ignore into rule_definitions (id,rule_set_id,kind,key,name,category,parent_key,definition,created_at,updated_at) values (?,?,?,?,?,?,?, '{}',?,?)");
    for (const [kind, key, name] of [
      ["pericia", "computador", "Computador"],
      ["conhecimento", "tecnologia", "Tecnologia"],
      ["item", "notebook", "Notebook"],
    ]) ins.run(crypto.randomUUID(), rs.id, kind, key, name, null, null, agora, agora);
    const ver = db.prepare("select id, structure from sheet_versions order by created_at desc limit 1").get();
    const est = JSON.parse(ver.structure);
    est.secoes[0].campos.push(
      { id: "comp", label: "Computador", tipo: "inteiro", regra: { kind: "pericia", key: "computador" } },
      { id: "tec", label: "Tecnologia", tipo: "inteiro", regra: { kind: "conhecimento", key: "tecnologia" } },
    );
    db.prepare("update sheet_versions set structure=? where id=?").run(JSON.stringify(est), ver.id);
    db.close();
  }

  const charOk = c.novoPersonagem(j1.membershipId, "Conectado E1", { comp: 1 });
  const charMestre = c.personagemMestre; // mestre também compra (exceção de horário)
  {
    const db = abrirDb(BANCO);
    const agora = Date.now();
    const ins = db.prepare("insert into inventory_entries (id,character_id,name,quantity,data,created_at,updated_at) values (?,?,?,?,?,?,?)");
    for (const id of [charOk, charMestre]) {
      if (!id) continue;
      ins.run(crypto.randomUUID(), id, "Notebook", 1, JSON.stringify({ regra: { kind: "item", key: "notebook" } }), agora, agora);
      // ficha do mestre precisa da pericia p/ gate de Internet
      db.prepare("update characters set data=json_set(data,'$.comp',1) where id=?").run(id);
    }
    db.close();
  }

  // relógio de mundo — leitura canônica p/ derivar minuto/dia do mundo
  const relogio = async () => (await R("GET", "/relogio", { cookie: cookieMestre })).json;
  const mundoDe = (m) => ({
    minuto: Math.floor(((m % DIA) / DIA) * 1440),
    dia: Math.floor(m / (7 * DIA)) % 7,
  });

  let r;
  sec("setup: loja + gestor + caixas + ofertas");
  const loja = await R("POST", "/comercio/lojas", { cookie: cookieMestre, body: { name: "Mercearia E1", category: "mercadoria", location: "Centro" } });
  const shopId = loja.json?.id;
  t("mestre cria loja", loja.status === 201 && !!shopId, JSON.stringify(loja.json));
  r = await R("POST", `/comercio/lojas/${shopId}/gestores`, { cookie: cookieMestre, body: { membershipId: j1.membershipId, role: "gestor" } });
  t("gestor vinculado", r.status === 201, JSON.stringify(r.json));
  const caixa = await R("POST", `/comercio/lojas/${shopId}/contas`, { cookie: j1.cookie, body: { type: "especie", name: "Caixa E1", balanceReais: 500, papel: "caixa" } });
  const caixaId = caixa.json?.id;
  t("caixa da loja", caixa.status === 201 && !!caixaId, JSON.stringify(caixa.json));
  const conta = await req(BASE, "POST", `/characters/${charOk}/financeiro/contas`, { cookie: j1.cookie, body: { type: "especie", name: "Bolso E1", balanceReais: 200 } });
  const contaId = conta.json?.id;
  t("conta do comprador", !!contaId, JSON.stringify(conta.json));
  const contaMestre = await req(BASE, "POST", `/characters/${charMestre}/financeiro/contas`, { cookie: cookieMestre, body: { type: "especie", name: "Bolso Mestre E1", balanceReais: 200 } });
  const contaMestreId = contaMestre.json?.id;

  const mkOferta = async (body, tag) => {
    const o = await R("POST", `/comercio/lojas/${shopId}/ofertas`, { cookie: j1.cookie, body: { priceCents: 100, stockQty: 5, ...body } });
    return { status: o.status, id: o.json?.id, json: o.json };
  };
  const ofNormal = await mkOferta({ name: "Pao E1" }, "normal");
  t("oferta normal criada", ofNormal.status === 201 && !!ofNormal.id, JSON.stringify(ofNormal.json));
  const ofValida = await mkOferta({ name: "Leite E1", data: { validade_mundo_ms: (await relogio()).mundoAgora + 3600000 } }, "valida");
  t("oferta com validade futura criada", ofValida.status === 201 && !!ofValida.id, JSON.stringify(ofValida.json));
  const ofVencida = await mkOferta({ name: "Iogurte E1", data: { validade_mundo_ms: (await relogio()).mundoAgora - 1000 } }, "vencida");
  t("oferta já vencida aceita no cadastro (regra é na venda)", ofVencida.status === 201 && !!ofVencida.id, JSON.stringify(ofVencida.json));

  sec("A. regressão balcão (contrato critério 5)");
  r = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: j1.cookie,
    body: { shopId, accountId: contaId, items: [{ offerId: ofNormal.id, qty: 1 }], requestId: "e1-compra-normal-1" },
  });
  t("compra balcão sem horario/validade → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  const saldoApos1 = abrirDb(BANCO).prepare("select balance_cents from financial_accounts where id=?").get(contaId)?.balance_cents;
  { const db = abrirDb(BANCO); db.close(); }

  sec("B. E1-c horário comercial — janela fechada");
  const m0 = (await relogio()).mundoAgora;
  const { minuto: min0, dia: dia0 } = mundoDe(m0);
  // janela fechada: 5h–7h à frente do minuto atual (nunca contém min0)
  const iniF = (min0 + 300) % 1440, fimF = (min0 + 420) % 1440;
  const horarioFechado = { dias_semana: [dia0], janelas: [[iniF, fimF]] };
  r = await R("PATCH", `/comercio/lojas/${shopId}`, { cookie: cookieMestre, body: { horario: horarioFechado } });
  t("mestre define horario fechado → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  r = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: j1.cookie,
    body: { shopId, accountId: contaId, items: [{ offerId: ofNormal.id, qty: 1 }], requestId: "e1-horario-fechado-1" },
  });
  t("compra fora do horário → 409 loja_fora_horario", r.status === 409 && r.json?.erro === "loja_fora_horario", `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  // rollback total: saldo/estoque/ledger intactos
  {
    const db = abrirDb(BANCO);
    const saldo = db.prepare("select balance_cents from financial_accounts where id=?").get(contaId)?.balance_cents;
    const estq = db.prepare("select stock_qty from shop_offers where id=?").get(ofNormal.id)?.stock_qty;
    const txs = db.prepare("select count(*) c from money_transactions where request_id='e1-horario-fechado-1'").get().c;
    db.close();
    t("fora de horário: saldo intacto", saldo === saldoApos1, `saldo=${saldo} esperado=${saldoApos1}`);
    t("fora de horário: estoque intacto (4)", estq === 4, `estq=${estq}`);
    t("fora de horário: zero ledger", txs === 0, `txs=${txs}`);
  }

  sec("C. E1-c exceção de horário — só mestre com motivo");
  // jogador NÃO consegue furar com flag
  r = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: j1.cookie,
    body: { shopId, accountId: contaId, items: [{ offerId: ofNormal.id, qty: 1 }], requestId: "e1-horario-furta-1", forcarMestre: true, motivo: "tenta furar" },
  });
  t("jogador com forcarMestre → ainda 409", r.status === 409 && r.json?.erro === "loja_fora_horario", `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // mestre SEM motivo → 409
  r = await req(BASE, "POST", `/characters/${charMestre}/comercio/comprar`, {
    cookie: cookieMestre,
    body: { shopId, accountId: contaMestreId, items: [{ offerId: ofNormal.id, qty: 1 }], requestId: "e1-horario-mestre-sem-motivo", forcarMestre: true },
  });
  t("mestre sem motivo → 409", r.status === 409 && r.json?.erro === "loja_fora_horario", `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // mestre COM motivo → 201 + evento civil publico
  r = await req(BASE, "POST", `/characters/${charMestre}/comercio/comprar`, {
    cookie: cookieMestre,
    body: { shopId, accountId: contaMestreId, items: [{ offerId: ofNormal.id, qty: 1 }], requestId: "e1-horario-mestre-1", forcarMestre: true, motivo: "urgência diegética do teste" },
  });
  t("mestre + motivo → compra passa", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  {
    const db = abrirDb(BANCO);
    const ev = db.prepare("select count(*) c from civil_registry_events where campaign_id=? and acao='comercio.horario_excecao' and entidade_id=?").get(campId, shopId)?.c;
    db.close();
    t("exceção gera evento civil comercio.horario_excecao", ev === 1, `ev=${ev}`);
  }

  sec("D. E1-c janela aberta + isOpen veto + horario null");
  // janela contendo o minuto atual: ±60min ao redor de min0 (cruza meia-noite ok)
  const iniA = (min0 - 60 + 1440) % 1440, fimA = (min0 + 60) % 1440;
  const horarioAberto = { dias_semana: [dia0], janelas: [[iniA, fimA]] };
  r = await R("PATCH", `/comercio/lojas/${shopId}`, { cookie: cookieMestre, body: { horario: horarioAberto } });
  t("mestre define janela aberta → 200", r.status === 200, String(r.status));
  r = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: j1.cookie,
    body: { shopId, accountId: contaId, items: [{ offerId: ofNormal.id, qty: 1 }], requestId: "e1-horario-aberto-1" },
  });
  t("compra dentro da janela → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  // isOpen=false é veto absoluto mesmo com janela aberta
  r = await R("PATCH", `/comercio/lojas/${shopId}`, { cookie: cookieMestre, body: { isOpen: false } });
  t("mestre fecha loja → 200", r.status === 200, String(r.status));
  r = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: j1.cookie,
    body: { shopId, accountId: contaId, items: [{ offerId: ofNormal.id, qty: 1 }], requestId: "e1-loja-fechada-1" },
  });
  t("isOpen=false → 409 loja_fechada (veto absoluto)", r.status === 409 && r.json?.erro === "loja_fechada", `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // horario null remove restrição; reabre loja
  r = await R("PATCH", `/comercio/lojas/${shopId}`, { cookie: cookieMestre, body: { isOpen: true, horario: null } });
  t("reabre + horario null → 200", r.status === 200, String(r.status));
  r = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: j1.cookie,
    body: { shopId, accountId: contaId, items: [{ offerId: ofNormal.id, qty: 1 }], requestId: "e1-horario-null-1" },
  });
  t("horario null não restringe → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);

  sec("E. E1-a validade — filtro vitrine + TOCTOU 409");
  // vitrine marca expirada
  const vit = await R("GET", `/comercio/lojas?personagem=${charOk}`, { cookie: j1.cookie });
  const lojaVit = (vit.json?.lojas ?? []).find((l) => l.id === shopId);
  const ofertasVit = lojaVit?.ofertas ?? [];
  const vitVencida = ofertasVit.find((o) => o.id === ofVencida.id);
  const vitValida = ofertasVit.find((o) => o.id === ofValida.id);
  t("vitrine expõe flag expirada na oferta vencida", vitVencida?.expirada === true, JSON.stringify(vitVencida).slice(0, 160));
  t("vitrine marca oferta válida como não expirada", vitValida?.expirada === false, JSON.stringify(vitValida).slice(0, 160));
  // pedido de oferta vencida → 409 oferta_expirada (TOCTOU dentro da tx)
  r = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: j1.cookie,
    body: { shopId, accountId: contaId, items: [{ offerId: ofVencida.id, qty: 1 }], requestId: "e1-vencida-1" },
  });
  t("compra de oferta vencida → 409 oferta_expirada", r.status === 409 && r.json?.erro === "oferta_expirada", `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  {
    const db = abrirDb(BANCO);
    const estq = db.prepare("select stock_qty from shop_offers where id=?").get(ofVencida.id)?.stock_qty;
    const txs = db.prepare("select count(*) c from money_transactions where request_id='e1-vencida-1'").get().c;
    db.close();
    t("oferta vencida: estoque preservado até sweep (5)", estq === 5, `estq=${estq}`);
    t("oferta vencida: zero ledger", txs === 0, `txs=${txs}`);
  }
  // oferta válida compra normal
  r = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: j1.cookie,
    body: { shopId, accountId: contaId, items: [{ offerId: ofValida.id, qty: 1 }], requestId: "e1-valida-1" },
  });
  t("oferta dentro da validade → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);

  sec("F. E1-a sweep no avanço do relógio — perda + evento + idempotência");
  const ofSweep = await mkOferta({ name: "Iogurte Sweep E1", data: { validade_mundo_ms: (await relogio()).mundoAgora + 60000 } }, "sweep");
  t("oferta a vencer no curto prazo criada", ofSweep.status === 201 && !!ofSweep.id, JSON.stringify(ofSweep.json));
  // antes do avanço: estoque intacto, sem evento
  {
    const db = abrirDb(BANCO);
    const estq = db.prepare("select stock_qty from shop_offers where id=?").get(ofSweep.id)?.stock_qty;
    const ev = db.prepare("select count(*) c from civil_registry_events where acao='comercio.estoque_perdido' and entidade_id=?").get(ofSweep.id)?.c;
    db.close();
    t("antes do avanço: estoque 5", estq === 5, `estq=${estq}`);
    t("antes do avanço: zero evento de perda", ev === 0, `ev=${ev}`);
  }
  // avanço de 1 dia de mundo → validade (5s) ultrapassada → sweep
  r = await R("POST", "/relogio/avancar", { cookie: cookieMestre, body: { tipo: "proximo_dia", comandoId: "e1-avanco-1" } });
  t("avanço de mundo aceito", r.status === 200 || r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  {
    const db = abrirDb(BANCO);
    const row = db.prepare("select stock_qty, data from shop_offers where id=?").get(ofSweep.id);
    const ev = db.prepare("select count(*) c from civil_registry_events where campaign_id=? and acao='comercio.estoque_perdido' and entidade_id=?").get(campId, ofSweep.id)?.c;
    db.close();
    t("sweep: stockQty → 0", row?.stock_qty === 0, `stock=${row?.stock_qty}`);
    const d = JSON.parse(row?.data ?? "{}");
    t("sweep: marca perdido_em_mundo_ms", typeof d.perdido_em_mundo_ms === "number", JSON.stringify(d).slice(0, 200));
    t("sweep: evento civil comercio.estoque_perdido", ev === 1, `ev=${ev}`);
  }
  // compra pós-sweep → 409 (estoque 0 e/ou expirada)
  r = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: j1.cookie,
    body: { shopId, accountId: contaId, items: [{ offerId: ofSweep.id, qty: 1 }], requestId: "e1-sweep-compra-1" },
  });
  t("pós-sweep: compra recusada (409)", r.status === 409, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // segundo avanço → idempotente: sem novo evento, estoque segue 0
  r = await R("POST", "/relogio/avancar", { cookie: cookieMestre, body: { tipo: "proximo_dia", comandoId: "e1-avanco-2" } });
  t("segundo avanço aceito", r.status === 200 || r.status === 201, String(r.status));
  {
    const db = abrirDb(BANCO);
    const row = db.prepare("select stock_qty from shop_offers where id=?").get(ofSweep.id);
    const ev = db.prepare("select count(*) c from civil_registry_events where acao='comercio.estoque_perdido' and entidade_id=?").get(ofSweep.id)?.c;
    db.close();
    t("sweep idempotente: evento não duplica", ev === 1, `ev=${ev}`);
    t("sweep idempotente: estoque segue 0", row?.stock_qty === 0, `stock=${row?.stock_qty}`);
  }

  sec("G. requestId replay — pedido não duplica estoque/ledger");
  const ofReplay = await mkOferta({ name: "Arroz E1", stockQty: 3 }, "replay");
  const compraReplay = {
    shopId, accountId: contaId, items: [{ offerId: ofReplay.id, qty: 1 }], requestId: "e1-replay-1",
  };
  r = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, { cookie: j1.cookie, body: compraReplay });
  const orderId = r.json?.id;
  t("compra replay-setup → 201", r.status === 201 && !!orderId, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  r = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, { cookie: j1.cookie, body: compraReplay });
  t("replay mesmo requestId → 200 mesmo pedido", r.status === 200 && r.json?.id === orderId, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  {
    const db = abrirDb(BANCO);
    const estq = db.prepare("select stock_qty from shop_offers where id=?").get(ofReplay.id)?.stock_qty;
    const txs = db.prepare("select count(*) c from money_transactions where request_id like 'e1-replay-1%'").get().c;
    const pedidos = db.prepare("select count(*) c from shop_orders where request_id='e1-replay-1'").get().c;
    db.close();
    t("replay: estoque baixou só 1 (3→2)", estq === 2, `estq=${estq}`);
    t("replay: ledger íntegro (2 pernas)", txs === 2, `txs=${txs}`);
    t("replay: um único pedido", pedidos === 1, `pedidos=${pedidos}`);
  }

  console.log(`\nRESULTADO: ${pass} ok / ${fail} falhas`);
} finally {
  encerrarServidor(proc);
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
