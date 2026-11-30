// TDD FILHO — convites Internet P1/P2 (PR #449, contrato TG
// `7272560953`, adjudicação Dono `7264588828`+`7264593847`).
// Vetores independentes pedidos pelo PAI: IDOR cross-campaign A×B,
// corrida real aceitar×recusar (contato e convite de grupo),
// requestId socket 119/120/121 chars.
import crypto from "node:crypto";
import { io as ioClient } from "socket.io-client";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-convites-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;
const sockets = [];

function fixtureGate(banco, campId) {
  const db = abrirDb(banco);
  const rs = db.prepare("select id from rule_sets where campaign_id=? and is_active=1").get(campId);
  const agora = Date.now();
  const ins = db.prepare("insert or ignore into rule_definitions (id,rule_set_id,kind,key,name,category,parent_key,definition,created_at,updated_at) values (?,?,?,?,?,?,?, '{}',?,?)");
  for (const [kind, key, name] of [
    ["pericia", "computador", "Computador"],
    ["conhecimento", "tecnologia", "Tecnologia"],
    ["item", "notebook", "Notebook"],
    ["item", "celular_descartavel", "Celular descartável"],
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
function darDispositivo(banco, characterId) {
  const db = abrirDb(banco);
  db.prepare("insert into inventory_entries (id,character_id,name,quantity,description,category,location,condition,weight,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)")
    .run(crypto.randomUUID(), characterId, "Notebook", 1, null, "equipamento", "mochila", "novo", 1.5,
      JSON.stringify({ regra: { kind: "item", key: "notebook" } }), Date.now(), Date.now());
  db.close();
}
const comDb = (fn) => { const db = abrirDb(BANCO); try { return fn(db); } finally { db.close(); } };

function conectar(cookie) {
  const token = decodeURIComponent(cookie.split("=")[1]);
  const s = ioClient(BASE, { path: "/socket.io", transports: ["websocket", "polling"], extraHeaders: { cookie: `mestre_rpg_session=${encodeURIComponent(token)}` }, reconnection: false });
  sockets.push(s);
  return s;
}
const pronto = (s) => new Promise((res, rej) => { s.on("connect", res); s.on("connect_error", rej); });
const emitirCb = (s, ev, p, timeoutMs = 15000) => new Promise((r) => {
  const to = setTimeout(() => r({ ok: false, erro: "timeout_teste" }), timeoutMs);
  s.emit(ev, p, (x) => { clearTimeout(to); r(x); });
});

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const C = await criarCenario(BASE, BANCO, { jogadores: { j1: "cf_j1", j2: "cf_j2", j3: "cf_j3" } });
  const campId = C.campId;
  fixtureGate(BANCO, campId);
  const charJ1 = C.novoPersonagem(C.jogadores.j1.membershipId, "Ada Convite", { comp: 1 });
  const charJ2 = C.novoPersonagem(C.jogadores.j2.membershipId, "Beto Convite", { comp: 1 });
  const charJ3 = C.novoPersonagem(C.jogadores.j3.membershipId, "Cida Convite", { comp: 1 });
  for (const ch of [charJ1, charJ2, charJ3]) darDispositivo(BANCO, ch);
  const j1 = C.jogadores.j1, j2 = C.jogadores.j2, j3 = C.jogadores.j3;
  const API = (m, p, cookie, body, cid = campId) => req(BASE, m, `/campaigns/${cid}/internet${p}`, { cookie, body });

  sec("Setup — contas e arestas");
  const c1 = await API("POST", "/account", j1.cookie, { characterId: charJ1, handle: "ada.cf", displayName: "Ada" });
  const c2 = await API("POST", "/account", j2.cookie, { characterId: charJ2, handle: "beto.cf", displayName: "Beto" });
  const c3 = await API("POST", "/account", j3.cookie, { characterId: charJ3, handle: "cida.cf", displayName: "Cida" });
  const contaJ1 = c1.json?.conta?.id, contaJ2 = c2.json?.conta?.id, contaJ3 = c3.json?.conta?.id;
  t("3 contas criadas", !!(contaJ1 && contaJ2 && contaJ3), `${c1.status}/${c2.status}/${c3.status}`);

  // contato j1→j2 fica PENDENTE p/ corrida aceitar×recusar (§3)
  const ped12 = await API("POST", "/contacts", j1.cookie, { contaId: contaJ2 });
  const contato12Id = ped12.json?.contato?.id;
  t("contato j1→j2 pendente criado", !!contato12Id, `${ped12.status}`);
  // contato j2→j3 pendente p/ vetor cross-campaign de contato
  const ped23 = await API("POST", "/contacts", j2.cookie, { contaId: contaJ3 });
  const contato23Id = ped23.json?.contato?.id;
  t("contato j2→j3 pendente criado", !!contato23Id, `${ped23.status}`);
  // contato j1→j3 aceito p/ compor grupo de 3
  const ped13 = await API("POST", "/contacts", j1.cookie, { contaId: contaJ3 });
  const contato13Id = ped13.json?.contato?.id;
  await API("POST", `/contacts/${contato13Id}/aceitar`, j3.cookie);

  sec("B. P2 — corrida real aceitar×recusar em contato (§3)");
  {
    const [rAcc, rRec] = await Promise.all([
      API("POST", `/contacts/${contato12Id}/aceitar`, j2.cookie),
      API("POST", `/contacts/${contato12Id}/recusar`, j2.cookie),
    ]);
    const statuses = [rAcc.status, rRec.status].sort();
    t("exatamente um vencedor (200) + um perdedor (409)", statuses[0] === 200 && statuses[1] === 409, `acc=${rAcc.status} rec=${rRec.status}`);
    // estado final coerente: OU linha deletada (recusar) OU status=aceito
    const row = comDb((db) => db.prepare("select status from internet_contacts where id=?").get(contato12Id));
    const audits = comDb((db) => db.prepare("select action from audit_logs where campaign_id=? and action in ('internet.contato_aceito','internet.contato_recusado') and detail like ?").all(campId, `%${contato12Id}%`));
    const aceitoGanhou = row?.status === "aceito";
    const recusadoGanhou = !row;
    t("estado final decidido (aceito XOR removido)", aceitoGanhou !== recusadoGanhou, `row=${JSON.stringify(row)}`);
    t("exatamente 1 audit de decisão (sem duplicata na tx perdedora)", audits.length === 1, `audits=${audits.map((a) => a.action).join(",")}`);
    if (!row) {
      // recusar venceu — recrio aresta p/ os próximos vetores
      const ped12b = await API("POST", "/contacts", j1.cookie, { contaId: contaJ2 });
      await API("POST", `/contacts/${ped12b.json?.contato?.id}/aceitar`, j2.cookie);
    }
  }

  sec("C. P1 — IDOR cross-campaign A×B (§1)");
  const camp2 = await req(BASE, "POST", "/campaigns", { cookie: C.cookieMestre, body: { name: "Camp Convites B" } });
  const camp2Id = camp2.json?.campanha?.id;
  t("campanha B criada", !!camp2Id, String(camp2.status));
  // j3 vira membro da campanha B — o vetor IDOR exige usuário com
  // acesso às DUAS campanhas tentando recurso da A pela rota da B
  // (sem membership o 403 é trivial e não prova o escopo da rota).
  if (camp2Id) comDb((db) => {
    const agora = Date.now();
    db.prepare("insert into memberships (id,campaign_id,user_id,role,status,joined_at,created_at,updated_at) values (?,?,?,'jogador','ativo',?,?,?)")
      .run(crypto.randomUUID(), camp2Id, j3.id, agora, agora, agora);
  });
  // contato da campanha A respondido pela rota da campanha B → 404
  {
    const rB = await API("POST", `/contacts/${contato23Id}/aceitar`, j3.cookie, undefined, camp2Id);
    t("contato de A via rota de B → 404", rB.status === 404, String(rB.status));
    const row = comDb((db) => db.prepare("select status from internet_contacts where id=?").get(contato23Id));
    t("contato segue pendente (nada mutado)", row?.status === "pendente", `status=${row?.status}`);
  }
  // grupo da campanha A: convite respondido via rota de B → 404
  let grupoId = null, pidJ2 = null;
  {
    const grp = await API("POST", "/conversations", j1.cookie, { tipo: "grupo", nome: "Celula FILHO", origemContaId: contaJ1, contaIds: [contaJ3] });
    // j3 já tem contato aceito com j1 (ped13); j2 precisa de aresta aceita
    // → grupo com j3 convidado basta p/ vetor de pid cross-campaign
    grupoId = grp.json?.conversa;
    t("grupo criado", grp.status === 201 && !!grupoId, `${grp.status} ${JSON.stringify(grp.json).slice(0, 140)}`);
    if (grupoId) {
      const det = await API("GET", `/conversations/${grupoId}`, j3.cookie);
      pidJ2 = det.json?.conversa?.participantes?.find((p) => p.conta?.id === contaJ3)?.id;
      const rB = await API("POST", `/conversations/${grupoId}/participants/${pidJ2}/responder`, j3.cookie, { aceitar: true }, camp2Id);
      t("responder convite de A via rota de B → 404", rB.status === 404, String(rB.status));
      const st = comDb((db) => db.prepare("select status from internet_participantes where id=?").get(pidJ2)?.status);
      t("participante segue 'convidado' (nada mutado)", st === "convidado", `status=${st}`);
      // pid de OUTRA conversa na rota certa → 404 (agregado resolvido por conversaId)
      const rErr = await API("POST", `/conversations/${grupoId}/participants/${crypto.randomUUID()}/responder`, j3.cookie, { aceitar: true });
      t("pid inexistente → 404", rErr.status === 404, String(rErr.status));
    }
  }

  sec("D. P2 — corrida aceitar×recusar em convite de grupo (§2)");
  if (grupoId && pidJ2) {
    const [rAcc, rRec] = await Promise.all([
      API("POST", `/conversations/${grupoId}/participants/${pidJ2}/responder`, j3.cookie, { aceitar: true }),
      API("POST", `/conversations/${grupoId}/participants/${pidJ2}/responder`, j3.cookie, { aceitar: false }),
    ]);
    const statuses = [rAcc.status, rRec.status].sort((a, b) => a - b);
    t("exatamente um vencedor (200) + um perdedor (409)", statuses[0] === 200 && statuses[1] === 409, `acc=${rAcc.status} rec=${rRec.status}`);
    const st = comDb((db) => db.prepare("select status from internet_participantes where id=?").get(pidJ2)?.status);
    t("estado final ∈ {ativo,recusado} — decidido, nunca pendente", ["ativo", "recusado"].includes(st), `status=${st}`);
    const loser = rAcc.status === 409 ? rAcc : rRec;
    t("perdedor recebe 409 com estado real", loser.status === 409 && ["ativo", "recusado"].includes(loser.json?.status), JSON.stringify(loser.json).slice(0, 140));
    const audits = comDb((db) => db.prepare("select count(*) n from audit_logs where campaign_id=? and action in ('internet.convite_aceito','internet.convite_recusado')").get(campId).n);
    t("exatamente 1 audit de convite (tx perdedora não audita)", audits === 1, `audits=${audits}`);
  }

  sec("E. P2 — requestId socket teto 120 chars (§4)");
  // conversa direta j1↔j2 (contato aceito acima — ou recriado)
  const conv = await API("POST", "/conversations", j1.cookie, { tipo: "direta", contaDestinoId: contaJ2 });
  const conversaId = conv.json?.conversa;
  t("conversa direta criada", !!conversaId, `${conv.status}`);
  const sJ1 = conectar(j1.cookie);
  await pronto(sJ1);
  if (conversaId) {
    for (const len of [119, 120, 121]) {
      const rid = "req-len-" + len + "-" + "x".repeat(len - ("req-len-" + len + "-").length);
      const resp = await emitirCb(sJ1, "internet:mensagem:enviar", {
        conversaId, contaId: contaJ1, requestId: rid, conteudo: `vetor len=${len}`,
      });
      if (len <= 120) {
        t(`requestId ${len} chars → aceito`, resp?.ok === true, JSON.stringify(resp).slice(0, 140));
      } else {
        t(`requestId ${len} chars → rejeitado payload_invalido`, resp?.ok === false && /payload|invalido/i.test(String(resp?.erro ?? resp?.codigo ?? JSON.stringify(resp))), JSON.stringify(resp).slice(0, 160));
      }
    }
    // 121 rejeitado não gravou mensagem
    const nMsgs = comDb((db) => db.prepare("select count(*) n from internet_messages where conversa_id=?").get(conversaId).n);
    t("apenas mensagens válidas gravadas (≤2 do vetor)", nMsgs <= 2, `n=${nMsgs}`);
  }
} finally {
  for (const s of sockets) s.disconnect();
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n===== ${pass} passaram / ${fail} falharam =====`);
process.exit(fail ? 1 : 0);
