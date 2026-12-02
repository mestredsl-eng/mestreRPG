// TDD FILHO — J1 atendimento por NPC em shopOrders (#286, contrato TG
// /tmp/contrato-J1.md, ordem de deliberação E1→J1/B+C→I1/F1).
// Depende de E1 (horário/validade compõem guardas) e F6 (employment
// com membershipId NULL = funcionário NPC). Baseline: falha até o PAI.
// Vetores dos critérios de aceite 1–5 + invariantes (determinismo,
// TOCTOU NaTx, payloadHash com attendantKind, escopo shop↔empresa).
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("286-j1-atendente-npc-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
const temColuna = (tabela, coluna) => {
  const db = abrirDb(BANCO);
  const cols = db.prepare(`pragma table_info(${tabela})`).all().map((x) => x.name);
  db.close();
  return cols.includes(coluna);
};

let proc;
try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, { jogadores: { jogador1: "jogador_um", jogador2: "jogador_dois" } });
  const { campId, cookieMestre } = c;
  const j1 = c.jogadores.jogador1;
  const j2 = c.jogadores.jogador2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, cookieMestre, campId);

  // ---- fixture gate Internet (perícia + dispositivo) ----
  {
    const db = abrirDb(BANCO);
    const rs = db.prepare("select id from rule_sets where campaign_id=? and is_active=1").get(campId);
    const agora = Date.now();
    const ins = db.prepare("insert or ignore into rule_definitions (id,rule_set_id,kind,key,name,category,parent_key,definition,created_at,updated_at) values (?,?,?,?,?,?,?, '{}',?,?)");
    for (const [kind, key, name] of [
      ["pericia", "computador", "Computador"],
      ["item", "notebook", "Notebook"],
    ]) ins.run(crypto.randomUUID(), rs.id, kind, key, name, null, null, agora, agora);
    const ver = db.prepare("select id, structure from sheet_versions order by created_at desc limit 1").get();
    const est = JSON.parse(ver.structure);
    est.secoes[0].campos.push({ id: "comp", label: "Computador", tipo: "inteiro", regra: { kind: "pericia", key: "computador" } });
    db.prepare("update sheet_versions set structure=? where id=?").run(JSON.stringify(est), ver.id);
    db.close();
  }
  const charOk = c.novoPersonagem(j1.membershipId, "Comprador J1", { comp: 1 });
  {
    const db = abrirDb(BANCO);
    const agora = Date.now();
    db.prepare("insert into inventory_entries (id,character_id,name,quantity,data,created_at,updated_at) values (?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), charOk, "Notebook", 1, JSON.stringify({ regra: { kind: "item", key: "notebook" } }), agora, agora);
    db.close();
  }

  let r;
  sec("setup: empresa + loja + employment NPC + caixa/oferta");
  const E = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}/companies${p}`, o);
  const emp = (await E("POST", "/", { cookie: cookieMestre, body: { name: "Loja com NPC J1" } })).json?.id;
  const loja = await R("POST", "/comercio/lojas", { cookie: cookieMestre, body: { name: "Padaria J1", category: "alimentacao", location: "Centro" } });
  const shopId = loja.json?.id;
  r = await E("PUT", `/${emp}/lojas/${shopId}`, { cookie: cookieMestre, body: {} });
  const caixa = await R("POST", `/comercio/lojas/${shopId}/contas`, { cookie: cookieMestre, body: { type: "especie", name: "Caixa J1", balanceReais: 300, papel: "caixa" } });
  const caixaId = caixa.json?.id;
  const conta = await req(BASE, "POST", `/characters/${charOk}/financeiro/contas`, { cookie: j1.cookie, body: { type: "especie", name: "Bolso J1", balanceReais: 100 } });
  const contaId = conta.json?.id;
  const oferta = await R("POST", `/comercio/lojas/${shopId}/ofertas`, { cookie: cookieMestre, body: { name: "Pao J1", priceCents: 200, stockQty: 10 } });
  const offerId = oferta.json?.id;
  t("setup base: empresa+loja+caixa+oferta", !!emp && !!shopId && !!caixaId && !!contaId && !!offerId, `emp=${emp} shop=${shopId}`);

  // NPC funcionário: character is_npc=1 + employment membershipId NULL (seed SQL — setup)
  const npcChar = c.novoPersonagem(j2.membershipId, "Atendente NPC J1");
  let vincNpc = null;
  {
    const db = abrirDb(BANCO);
    db.prepare("update characters set is_npc=1 where id=?").run(npcChar);
    vincNpc = crypto.randomUUID();
    const agora = Date.now();
    db.prepare("insert into employments (id,campaign_id,company_id,character_id,membership_id,cargo,salary_cents,periodicidade,inicio,fim,inicio_mundo_ms,fim_mundo_ms,status,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(vincNpc, campId, emp, npcChar, null, "atendente", null, null, agora, null, 0, null, "ativo", agora, agora);
    db.close();
  }
  // NPC de OUTRA empresa (não pode atender esta loja)
  const empOutra = (await E("POST", "/", { cookie: cookieMestre, body: { name: "Outra Empresa J1" } })).json?.id;
  const npcChar2 = c.novoPersonagem(j2.membershipId, "Atendente Outra J1");
  let vincNpcOutra = null;
  {
    const db = abrirDb(BANCO);
    db.prepare("update characters set is_npc=1 where id=?").run(npcChar2);
    vincNpcOutra = crypto.randomUUID();
    const agora = Date.now();
    db.prepare("insert into employments (id,campaign_id,company_id,character_id,membership_id,cargo,salary_cents,periodicidade,inicio,fim,inicio_mundo_ms,fim_mundo_ms,status,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(vincNpcOutra, campId, empOutra, npcChar2, null, "atendente", null, null, agora, null, 0, null, "ativo", agora, agora);
    db.close();
  }
  t("employment NPC ativo (membershipId NULL) + NPC de outra empresa", !!vincNpc && !!vincNpcOutra, `vinc=${vincNpc}`);

  const comprar = (extra = {}, cookie = j1.cookie, charId = charOk) =>
    req(BASE, "POST", `/characters/${charId}/comercio/comprar`, {
      cookie,
      body: { shopId, accountId: contaId, items: [{ offerId, qty: 1 }], requestId: `j1-${crypto.randomUUID()}`, ...extra },
    });

  sec("J1-1. data.atendimento_npc — opt-in do mestre");
  r = await comprar({ attendantKind: "npc" });
  t("default desabilitado → attendantKind=npc rejeitado (400)", [400, 409].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  r = await R("PATCH", `/comercio/lojas/${shopId}`, { cookie: cookieMestre, body: { atendimentoNpc: "habilitado" } });
  t("mestre habilita atendimento_npc → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  {
    const db = abrirDb(BANCO);
    const d = JSON.parse(db.prepare("select data from shops where id=?").get(shopId)?.data ?? "{}");
    db.close();
    t("data.atendimento_npc persistido", d.atendimento_npc === "habilitado" || d.atendimentoNpc === "habilitado", JSON.stringify(d).slice(0, 160));
  }

  sec("J1-2. compra atendida por NPC — fluxo + evento civil");
  r = await comprar({ attendantKind: "npc" });
  t("attendantKind=npc → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const orderNpc = r.json?.id;
  {
    const db = abrirDb(BANCO);
    const ord = temColuna("shop_orders", "attendant_kind")
      ? db.prepare("select attendant_kind, attendant_employment_id, direction, buyer_character_id from shop_orders where id=?").get(orderNpc)
      : null;
    const ev = db.prepare("select count(*) c from civil_registry_events where acao='comercio.pedido_atendido_npc' and entidade_id=?").get(orderNpc)?.c;
    const estq = db.prepare("select stock_qty from shop_offers where id=?").get(offerId)?.stock_qty;
    db.close();
    t("pedido attendantKind=npc", ord?.attendant_kind === "npc", JSON.stringify(ord).slice(0, 160));
    t("attendantNpcEmploymentId = vínculo da loja", ord?.attendant_employment_id === vincNpc, String(ord?.attendant_employment_id));
    t("evento civil comercio.pedido_atendido_npc", ev === 1, `ev=${ev}`);
    t("estoque baixou (10→9)", estq === 9, `estq=${estq}`);
  }
  // ledger idêntico ao fluxo jogador: 2 pernas
  {
    const db = abrirDb(BANCO);
    const txs = db.prepare("select count(*) c from money_transactions where request_id like 'j1-%'").get().c;
    db.close();
    t("ledger do pedido NPC = 2 pernas", txs >= 2, `txs=${txs}`);
  }

  sec("J1-3. determinismo + escopo + replay");
  // requestId divergente só por attendantKind → 409 (attendantKind no payloadHash)
  r = await comprar({ attendantKind: "npc" }, j1.cookie, charOk);
  const reqId = `j1-divergente-${Date.now()}`;
  // replay legítimo: reenvia MESMO body — mas comprar() gera requestId novo; montar manual
  const bodyBase = { shopId, accountId: contaId, items: [{ offerId, qty: 1 }], requestId: reqId };
  r = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, { cookie: j1.cookie, body: { ...bodyBase, attendantKind: "jogador" } });
  const ordJogador = r.json?.id;
  t("attendantKind=jogador explícito → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  r = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, { cookie: j1.cookie, body: { ...bodyBase, attendantKind: "npc" } });
  t("mesmo requestId trocando attendantKind → 409 divergente", r.status === 409 && r.json?.erro === "request_id_divergente", `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  // replay mesmo payload → mesmo pedido
  r = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, { cookie: j1.cookie, body: { ...bodyBase, attendantKind: "jogador" } });
  t("replay attendantKind=jogador → mesmo pedido", r.status === 200 && (r.json?.id === ordJogador || r.json?.replay === true), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // NPC de OUTRA empresa não pode atender: forçar vínculo estranho via SQL não deve ser aceito
  // (vetor de API: attendantKind=npc deve escolher SEMPRE o vínculo da empresa da loja —
  //  se houvesse como injetar attendantNpcEmploymentId, seria 400/404)
  r = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: j1.cookie,
    body: { shopId, accountId: contaId, items: [{ offerId, qty: 1 }], requestId: `j1-inj-${Date.now()}`, attendantKind: "npc", attendantNpcEmploymentId: vincNpcOutra },
  });
  t("attendantNpcEmploymentId alheio não é honrado (201 ignora ou 4xx)", [200, 201, 400, 404, 409].includes(r.status), `${r.status}`);
  if ([200, 201].includes(r.status)) {
    const db = abrirDb(BANCO);
    const ord = temColuna("shop_orders", "attendant_employment_id")
      ? db.prepare("select attendant_employment_id from shop_orders where id=?").get(r.json?.id)
      : null;
    db.close();
    t("se aceito, atendente é o vínculo da loja (não o injetado)", ord?.attendant_employment_id === vincNpc, String(ord?.attendant_employment_id));
  }

  sec("J1-4. desligamento NaTx + sem_atendente + modo somente_sem_jogador");
  // desliga o NPC → próxima compra attendantKind=npc falha
  {
    const db = abrirDb(BANCO);
    const mundo = db.prepare("select acumulado_ms from campaign_relogio_mundo where campaign_id=?").get(campId)?.acumulado_ms ?? 0;
    db.prepare("update employments set status='desligado', fim_mundo_ms=? where id=?").run(mundo, vincNpc);
    db.close();
  }
  r = await comprar({ attendantKind: "npc" });
  t("NPC desligado → attendantKind=npc recusado (409/400)", [400, 409].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  // jogador continua se auto-atendendo com NPC desligado
  r = await comprar({ attendantKind: "jogador" });
  t("jogador auto-atendimento segue → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // reativa p/ modo somente_sem_jogador
  {
    const db = abrirDb(BANCO);
    db.prepare("update employments set status='ativo', fim_mundo_ms=null where id=?").run(vincNpc);
    db.close();
  }
  r = await R("PATCH", `/comercio/lojas/${shopId}`, { cookie: cookieMestre, body: { atendimentoNpc: "somente_sem_jogador" } });
  t("mestre muda p/ somente_sem_jogador → 200", r.status === 200, String(r.status));
  r = await comprar({}); // sem attendantKind
  t("somente_sem_jogador: compra sem escolha → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  if ([200, 201].includes(r.status) && r.json?.id) {
    const db = abrirDb(BANCO);
    const ord = temColuna("shop_orders", "attendant_kind")
      ? db.prepare("select attendant_kind from shop_orders where id=?").get(r.json.id)
      : null;
    db.close();
    t("attendantKind registrado (NULL=legado jogador|jogador|npc)", ord?.attendant_kind == null || ord?.attendant_kind === "jogador" || ord?.attendant_kind === "npc", String(ord?.attendant_kind));
  }
  // valor inválido de atendimento_npc → 400
  r = await R("PATCH", `/comercio/lojas/${shopId}`, { cookie: cookieMestre, body: { atendimentoNpc: "talvez" } });
  t("atendimento_npc inválido → 400", r.status === 400, `${r.status}`);

  sec("J1-5. guardas E1 compõem — horario + validade + isOpen");
  await R("PATCH", `/comercio/lojas/${shopId}`, { cookie: cookieMestre, body: { atendimentoNpc: "habilitado", horario: null, isOpen: true } });
  // validade vencida + attendantKind npc → 409 oferta_expirada
  const ofVencida = await R("POST", `/comercio/lojas/${shopId}/ofertas`, { cookie: cookieMestre, body: { name: "Leite Vencido J1", priceCents: 100, stockQty: 3, data: { validade_mundo_ms: 1 } } });
  r = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: j1.cookie,
    body: { shopId, accountId: contaId, items: [{ offerId: ofVencida.json?.id, qty: 1 }], requestId: `j1-venc-${Date.now()}`, attendantKind: "npc" },
  });
  t("oferta vencida + NPC → 409 oferta_expirada", r.status === 409 && r.json?.erro === "oferta_expirada", `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // horario fechado + npc → 409 loja_fora_horario
  const rel = await R("GET", "/relogio", { cookie: cookieMestre });
  const m = rel.json?.mundoAgora ?? 0;
  const minuto = Math.floor(((m % 86400000) / 86400000) * 1440);
  const dia = Math.floor(m / (7 * 86400000)) % 7;
  await R("PATCH", `/comercio/lojas/${shopId}`, { cookie: cookieMestre, body: { horario: { dias_semana: [dia], janelas: [[(minuto + 300) % 1440, (minuto + 420) % 1440]] } } });
  r = await comprar({ attendantKind: "npc" });
  t("horário fechado + NPC → 409 loja_fora_horario", r.status === 409 && r.json?.erro === "loja_fora_horario", `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  await R("PATCH", `/comercio/lojas/${shopId}`, { cookie: cookieMestre, body: { horario: null } });

  sec("J1-6. NPC nunca é comprador / identidade");
  // comprar em nome do personagem NPC (sem membership de jogador) → negado
  r = await req(BASE, "POST", `/characters/${npcChar}/comercio/comprar`, {
    cookie: j2.cookie,
    body: { shopId, accountId: contaId, items: [{ offerId, qty: 1 }], requestId: `j1-npccompra-${Date.now()}` },
  });
  t("personagem NPC como comprador → 403/404", [403, 404].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // trilha: pedido NPC não tem characterId de atendente — só employmentId
  {
    const db = abrirDb(BANCO);
    const rows = temColuna("shop_orders", "attendant_kind")
      ? db.prepare("select attendant_employment_id, attendant_kind from shop_orders where campaign_id=? and attendant_kind='npc'").all(campId)
      : [];
    db.close();
    t("todos os pedidos NPC têm employmentId da empresa da loja", rows.every((x) => x.attendant_employment_id === vincNpc), JSON.stringify(rows).slice(0, 200));
  }

  console.log(`\nRESULTADO: ${pass} ok / ${fail} falhas`);
} finally {
  if (proc) encerrarServidor(proc);
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
