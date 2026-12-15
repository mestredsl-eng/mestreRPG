// Smoke J1 (#286, contrato TG 7337359508): pedido de balcão atendido
// por funcionário NPC — attendantKind, resolução determinística NaTx
// do employment mais antigo, evento civil, guardas E1 compostas.
import { existsSync, writeFileSync, rmSync } from "node:fs";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, comDb, abrirDb, req, encerrarServidor, limparDir, sessao, ativarMundoVivo,
} from "./teste-base.mjs";
import { hashSenha } from "./servidor/dist/lib/password.js";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("286-j1-atendente");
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

  const cenario = await criarCenario(BASE, BANCO, { jogadores: { jogador1: "jogador_um" } });
  const mestre = cenario.cookieMestre;
  const campId = cenario.campId;
  const j1 = cenario.jogadores.jogador1;

  // Fixture gate Internet (mesma do teste-comercio-lojas)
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
  const charOk = cenario.novoPersonagem(j1.membershipId, "Cliente", { comp: 1 });
  {
    const db = abrirDb(BANCO);
    const agora = Date.now();
    db.prepare("insert into inventory_entries (id,character_id,name,quantity,data,created_at,updated_at) values (?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), charOk, "Notebook", 1, JSON.stringify({ regra: { kind: "item", key: "notebook" } }), agora, agora);
    db.close();
  }
  const contaComprador = await req(BASE, "POST", `/characters/${charOk}/financeiro/contas`, {
    cookie: j1.cookie, body: { type: "especie", name: "Bolso", balanceReais: 500 },
  });
  const contaId = contaComprador.json?.id;

  // Loja da empresa + caixa + oferta
  const emp = await req(BASE, "POST", `/campaigns/${campId}/companies`, { cookie: mestre, body: { name: "Loja da Esquina" } });
  const empId = emp.json?.id ?? emp.json?.empresa?.id;
  const loja = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas`, { cookie: mestre, body: { name: "Balcão Central" } });
  const shopId = loja.json?.id;
  await req(BASE, "PUT", `/campaigns/${campId}/companies/${empId}/lojas/${shopId}`, { cookie: mestre });
  await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/contas`, { cookie: mestre, body: { type: "especie", name: "Caixa", balanceReais: 0 } });
  const of = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/ofertas`, {
    cookie: mestre, body: { name: "Pão", priceCents: 100, stockQty: 50 },
  });
  const offerId = of.json?.id;

  // Personagem NPC (is_npc=1; membership_id é NOT NULL no schema —
  // NPCs usam a membership do mestre como âncora, padrão F6b) + vínculo.
  let npcCharId, empId2;
  {
    const db = abrirDb(BANCO);
    const agora = Date.now();
    npcCharId = crypto.randomUUID();
    db.prepare("insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)")
      .run(npcCharId, campId, cenario.membMestre, null, "Balconista NPC", "{}", "{}", "aprovada", 1, agora, agora);
    db.close();
  }
  const adm = await req(BASE, "POST", `/campaigns/${campId}/companies/${empId}/employees`, {
    cookie: mestre, body: { characterId: npcCharId, cargo: "atendente" },
  });
  empId2 = adm.json?.employment?.id ?? adm.json?.id ?? adm.json?.vinculo?.id;
  t("NPC admitido como funcionário", adm.status === 200 || adm.status === 201, `${adm.status} ${JSON.stringify(adm.json).slice(0, 140)}`);
  if (!empId2) {
    const db = abrirDb(BANCO);
    empId2 = db.prepare("select id from employments where company_id=? and membership_id is null").get(empId)?.id;
    db.close();
  }

  const comprar = (body, cookie = j1.cookie) => req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, { cookie, body });

  sec("A — attendantKind= npc");
  // Loja ainda desabilitada (default) → 400
  const r1 = await comprar({ shopId, accountId: contaId, items: [{ offerId, qty: 1 }], requestId: "j1-req-a1", attendantKind: "npc" });
  t("desabilitado → 400 atendente_npc_desabilitado", r1.status === 400 && r1.json?.erro === "atendente_npc_desabilitado", `${r1.status} ${JSON.stringify(r1.json)}`);

  // Habilita atendimento NPC
  const ph = await req(BASE, "PATCH", `/campaigns/${campId}/comercio/lojas/${shopId}`, { cookie: mestre, body: { atendimentoNpc: "habilitado" } });
  t("atendimento_npc habilitado", ph.status === 200, `${ph.status}`);

  const r2 = await comprar({ shopId, accountId: contaId, items: [{ offerId, qty: 2 }], requestId: "j1-req-a2", attendantKind: "npc" });
  t("pedido NPC → 201", r2.status === 200 || r2.status === 201, `${r2.status} ${JSON.stringify(r2.json)}`);
  {
    const db = abrirDb(BANCO);
    const order = db.prepare("select attendant_kind, attendant_employment_id from shop_orders where request_id='j1-req-a2'").get();
    t("order attendant_kind=npc + employment", order?.attendant_kind === "npc" && order?.attendant_employment_id === empId2, JSON.stringify(order));
    const ev = db.prepare("select count(*) c from civil_registry_events where campaign_id=? and acao='comercio.pedido_atendido_npc'").get(campId).c;
    t("evento pedido_atendido_npc", ev === 1, `eventos=${ev}`);
    db.close();
  }

  sec("B — variantes");
  const r3 = await comprar({ shopId, accountId: contaId, items: [{ offerId, qty: 1 }], requestId: "j1-req-b1", attendantKind: "jogador" });
  t("attendantKind=jogador → 201", r3.status === 200 || r3.status === 201, `${r3.status}`);
  {
    const db = abrirDb(BANCO);
    const order = db.prepare("select attendant_kind, attendant_employment_id from shop_orders where request_id='j1-req-b1'").get();
    t("order kind=jogador, employment null", order?.attendant_kind === "jogador" && order?.attendant_employment_id === null, JSON.stringify(order));
    db.close();
  }

  // attendantKind entra no fingerprint: mesmo requestId, kind divergente → 409
  const r4 = await comprar({ shopId, accountId: contaId, items: [{ offerId, qty: 1 }], requestId: "j1-req-b1", attendantKind: "npc" });
  t("requestId + kind divergente → 409", r4.status === 409, `${r4.status}`);

  const r5 = await comprar({ shopId, accountId: contaId, items: [{ offerId, qty: 2 }], requestId: "j1-req-a2", attendantKind: "npc" });
  t("replay idêntico → replay", r5.json?.replay === true, JSON.stringify(r5.json));

  sec("C — desligamento NaTx");
  await req(BASE, "POST", `/campaigns/${campId}/companies/${empId}/employees/${empId2}/desligar`, { cookie: mestre, body: {} });
  const r6 = await comprar({ shopId, accountId: contaId, items: [{ offerId, qty: 1 }], requestId: "j1-req-c1", attendantKind: "npc" });
  t("sem NPC ativo → 409 sem_atendente_npc", r6.status === 409 && r6.json?.erro === "sem_atendente_npc", `${r6.status} ${JSON.stringify(r6.json)}`);

  sec("resumo");
  console.log(`\n${pass} ok / ${fail} falhas`);
} finally {
  await encerrarServidor(proc);
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
