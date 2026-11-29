// TDD FILHO — TEST-1 fluxo do jogador: associação semântica
// acao/acaoCategoria × competência da ficha (#411, contrato TG
// `7264437783` por adjudicação Dono `7264200443` §2).
// Servidor já implementa o contrato em main (mesa.ts TEST-1):
//   - jogador exige personagem próprio (membershipId), ativo;
//   - campoId real da ficha obrigatório (capacidade, nunca perícia
//     paralela); elementoKey viaja junto p/ selecao_nivel;
//   - acao obrigatória ≤200 chars; acaoCategoria ∈ CATEGORIAS_ACAO_D10
//     (seed, zero efeito mecânico); fora do seed → rejeitado;
//   - mecânica (minimo/bonus/malus/dadosLados/dadosCount/skillRef/
//     oponenteRef) e visibilidade≠publica PROIBIDAS p/ jogador;
//   - mestre: acao/acaoCategoria opcionais, mecânica permitida,
//     skillRef manual livre sem campoId.
// Lacuna conhecida: cliente Mesa.tsx DesafioD10 — vetores UI saem
// quando o PAI entregar a prescrição §3; esta suíte cobre o contrato
// server-side + persistência (tests.acao/acao_categoria) e serve de
// regressão do fluxo.
import crypto from "node:crypto";
import { join } from "node:path";
import { io as ioClient } from "socket.io-client";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, sessao, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-test1-fluxo-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;
const sockets = [];

const conectar = (cookie) => {
  const token = decodeURIComponent(cookie.split("=")[1]);
  const s = ioClient(BASE, {
    path: "/socket.io",
    transports: ["websocket", "polling"],
    extraHeaders: { cookie: `mestre_rpg_session=${encodeURIComponent(token)}` },
    reconnection: false,
  });
  sockets.push(s);
  return s;
};
const pronto = (s) => new Promise((res, rej) => { s.on("connect", res); s.on("connect_error", rej); });
const emitirCb = (s, ev, payload) => new Promise((res) => s.emit(ev, payload, res));
const entrar = (s, sessionId) => emitirCb(s, "mesa:entrar", { sessionId });

// ficha mínima com campos elegíveis: atributo (inteiro+semantico) e
// habilidade (inteiro+usadoEmTestes); moeda/texto NÃO elegíveis
const ESTRUTURA = {
  versao: 1,
  secoes: [
    { id: "s-attr", titulo: "Atributos", ordem: 0, campos: [
      { id: "forca", label: "Força", tipo: "inteiro", semantico: "atributo", usadoEmTestes: true },
      { id: "percepcao", label: "Percepção", tipo: "inteiro", semantico: "atributo" },
      { id: "furtividade", label: "Furtividade", tipo: "inteiro", semantico: "habilidade", usadoEmTestes: true },
      { id: "pontos_sangue", label: "Pontos de Sangue", tipo: "inteiro", semantico: "livre" },
    ]},
    { id: "s-outros", titulo: "Outros", ordem: 1, campos: [
      { id: "ouro", label: "Ouro", tipo: "decimal", semantico: "moeda" },
      { id: "diario", label: "Diário", tipo: "texto", semantico: "livre" },
    ]},
  ],
  pontos: { habilitado: false, pontosIniciais: 0, pools: [], custos: {} },
};

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, { jogadores: { jogador1: "t1_j1", jogador2: "t1_j2" }, ficha: false });
  const { campId, cookieMestre, jogadores } = c;
  const j1 = jogadores.jogador1, j2 = jogadores.jogador2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);

  sec("Seeds — ficha, personagens, sessão de mesa");
  const agora = Date.now();
  const tplId = crypto.randomUUID(), verId = crypto.randomUUID();
  { const db = abrirDb(BANCO);
    db.prepare("insert into sheet_templates (id,campaign_id,name,description,owner_id,is_active,is_default,created_at,updated_at) values (?,?,?,?,?,1,1,?,?)")
      .run(tplId, campId, "Ficha T1", null, c.adminId, agora, agora);
    db.prepare("insert into sheet_versions (id,template_id,version,structure,published_at,created_at) values (?,?,1,?,?,?)")
      .run(verId, tplId, JSON.stringify(ESTRUTURA), agora, agora);
    db.prepare("update sheet_templates set current_version_id=? where id=?").run(verId, tplId);
    db.close(); }
  const pjJ1 = crypto.randomUUID(), pjJ2 = crypto.randomUUID();
  const dadosFicha = JSON.stringify({ forca: 4, percepcao: 3, furtividade: 5, pontos_sangue: 1, ouro: 99, diario: "x" });
  { const db = abrirDb(BANCO);
    for (const [pid, mid, nome] of [[pjJ1, j1.membershipId, "PJ J1 T1"], [pjJ2, j2.membershipId, "PJ J2 T1"]]) {
      db.prepare("insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)")
        .run(pid, campId, mid, verId, nome, dadosFicha, "{}", "aprovada", 0, agora, agora);
    }
    db.close(); }
  await R("PUT", "/regras/config", { cookie: cookieMestre, body: { dados: { d10SucessoMinimo: 6 } } });
  const sess = await R("POST", "/sessoes", { cookie: cookieMestre, body: { name: "Mesa T1" } });
  const sid = sess.json?.sessao?.id;
  t("sessão de mesa criada", !!sid, JSON.stringify(sess.json).slice(0, 120));

  const sockM = conectar(cookieMestre), sockJ1 = conectar(j1.cookie), sockJ2 = conectar(j2.cookie);
  await Promise.all([pronto(sockM), pronto(sockJ1), pronto(sockJ2)]);
  for (const s of [sockM, sockJ1, sockJ2]) await entrar(s, sid);

  const contarTests = () => { const db = abrirDb(BANCO); const n = db.prepare("select count(*) n from tests where session_id=?").get(sid).n; db.close(); return n; };
  const lerTest = (id) => { const db = abrirDb(BANCO); const row = db.prepare("select * from tests where id=?").get(id); db.close(); return row; };

  sec("Jogador — declaração semântica válida");
  // §4.1: ação + categoria válidas persistem; skillRef autoritativo do campo
  let r = await emitirCb(sockJ1, "mesa:teste:pedir", {
    sessionId: sid, characterId: pjJ1, campoId: "furtividade",
    acao: "Esgueirar-se pelo telhado", acaoCategoria: "exploracao",
    requestId: "t1-" + crypto.randomUUID().slice(0, 8),
  });
  t("jogador declara ação válida → ok", r?.ok === true, JSON.stringify(r).slice(0, 160));
  const testId1 = r?.id;
  if (testId1) {
    const row = lerTest(testId1);
    t("tests.acao persistida verbatim", row?.acao === "Esgueirar-se pelo telhado", String(row?.acao));
    t("tests.acao_categoria persistida", row?.acao_categoria === "exploracao", String(row?.acao_categoria));
    const sr = typeof row?.skill_ref === "string" ? row.skill_ref : JSON.stringify(row?.skill_ref ?? "");
    t("skill_ref autoritativo deriva do campoId (furtividade)", /furtividade/i.test(sr), sr.slice(0, 160));
    t("visibility pública fixa", row?.visibility === "publica", String(row?.visibility));
  }

  // categoria válida + campo elegível diferente → aceito (sem mapa rígido)
  r = await emitirCb(sockJ1, "mesa:teste:pedir", {
    sessionId: sid, characterId: pjJ1, campoId: "percepcao",
    acao: "Escutar atrás da porta", acaoCategoria: "investigacao",
    requestId: "t1-" + crypto.randomUUID().slice(0, 8),
  });
  t("categoria válida + outro campo elegível → aceito (sem mapa rígido)", r?.ok === true, JSON.stringify(r).slice(0, 140));

  // acaoCategoria OMITIDA → aceita (opcional, zero efeito mecânico)
  r = await emitirCb(sockJ1, "mesa:teste:pedir", {
    sessionId: sid, characterId: pjJ1, campoId: "forca",
    acao: "Arrombar a porta",
    requestId: "t1-" + crypto.randomUUID().slice(0, 8),
  });
  t("sem acaoCategoria → aceito (opcional)", r?.ok === true, JSON.stringify(r).slice(0, 140));

  sec("Jogador — rejeições semânticas (nada gravado)");
  const nAntes = contarTests();
  // categoria fora do seed → rejeitado
  r = await emitirCb(sockJ1, "mesa:teste:pedir", {
    sessionId: sid, characterId: pjJ1, campoId: "forca",
    acao: "Teste inválido", acaoCategoria: "categoria_inventada",
    requestId: "t1-" + crypto.randomUUID().slice(0, 8),
  });
  t("acaoCategoria fora do seed → rejeitado", r?.ok === false, JSON.stringify(r).slice(0, 140));
  // acao ausente → obrigatória p/ jogador
  r = await emitirCb(sockJ1, "mesa:teste:pedir", {
    sessionId: sid, characterId: pjJ1, campoId: "forca",
    requestId: "t1-" + crypto.randomUUID().slice(0, 8),
  });
  t("sem acao → rejeitado (obrigatória p/ jogador)", r?.ok === false, JSON.stringify(r).slice(0, 140));
  // campoId ausente → capacidade real obrigatória
  r = await emitirCb(sockJ1, "mesa:teste:pedir", {
    sessionId: sid, characterId: pjJ1,
    acao: "Ação sem campo", requestId: "t1-" + crypto.randomUUID().slice(0, 8),
  });
  t("sem campoId → rejeitado (capacidade da ficha obrigatória)", r?.ok === false, JSON.stringify(r).slice(0, 140));
  // campoId que NÃO é elegível (moeda) → rejeitado
  r = await emitirCb(sockJ1, "mesa:teste:pedir", {
    sessionId: sid, characterId: pjJ1, campoId: "ouro",
    acao: "Gastar ouro", requestId: "t1-" + crypto.randomUUID().slice(0, 8),
  });
  t("campoId moeda não elegível → rejeitado", r?.ok === false, JSON.stringify(r).slice(0, 140));
  t("rejeições não gravaram nada", contarTests() === nAntes, `antes=${nAntes} depois=${contarTests()}`);

  sec("Jogador — forja de mecânica rejeitada");
  const vetoresForge = [
    ["malus", { malus: 5 }],
    ["minimo", { minimo: 3 }],
    ["bonus", { bonus: 10 }],
    ["dadosLados", { dadosLados: 20 }],
    ["dadosCount", { dadosCount: 4 }],
    ["skillRef", { skillRef: { campoId: "forca", forjado: true } }],
    ["oponenteRef", { oponenteRef: "x" }],
    ["visibilidade privada", { visibilidade: "privada" }],
    ["visibilidade secreta", { visibilidade: "secreta" }],
  ];
  for (const [nome, extra] of vetoresForge) {
    r = await emitirCb(sockJ1, "mesa:teste:pedir", {
      sessionId: sid, characterId: pjJ1, campoId: "forca",
      acao: "Ação forjada", acaoCategoria: "combate", ...extra,
      requestId: "t1-" + crypto.randomUUID().slice(0, 8),
    });
    t(`jogador forja ${nome} → rejeitado`, r?.ok === false, JSON.stringify(r).slice(0, 120));
  }
  t("nenhuma forja gravou teste", contarTests() === nAntes, `n=${contarTests()}`);

  sec("Pertencimento — personagem alheio/espectador");
  // j1 tenta declarar ação no personagem do j2 → rejeitado (membership)
  r = await emitirCb(sockJ1, "mesa:teste:pedir", {
    sessionId: sid, characterId: pjJ2, campoId: "forca",
    acao: "Agir pelo outro", requestId: "t1-" + crypto.randomUUID().slice(0, 8),
  });
  t("jogador declara no personagem alheio → rejeitado", r?.ok === false, JSON.stringify(r).slice(0, 140));
  // espectador sem personagem/cargo → rejeitado
  const uidEsp = crypto.randomUUID(); const agoraE = Date.now();
  { const db = abrirDb(BANCO);
    db.prepare("insert into users (id,username,display_name,password_hash,is_admin,status,created_at,updated_at) values (?,?,?,?,0,'ativo',?,?)")
      .run(uidEsp, "t1_esp", "Esp T1", "x", agoraE, agoraE);
    db.prepare("insert into memberships (id,campaign_id,user_id,role,status,joined_at,created_at,updated_at) values (?,?,?,'espectador','ativo',?,?,?)")
      .run(crypto.randomUUID(), campId, uidEsp, agoraE, agoraE, agoraE);
    db.close(); }
  const cookieEsp = sessao(BANCO, uidEsp);
  const sockEsp = conectar(cookieEsp);
  await pronto(sockEsp); await entrar(sockEsp, sid);
  r = await emitirCb(sockEsp, "mesa:teste:pedir", {
    sessionId: sid, characterId: pjJ1, campoId: "forca",
    acao: "Espectador tenta", requestId: "t1-" + crypto.randomUUID().slice(0, 8),
  });
  t("espectador pede teste → rejeitado", r?.ok === false, JSON.stringify(r).slice(0, 140));

  sec("Mestre — regressão do fluxo (opcional, mecânica permitida)");
  const nMestre = contarTests();
  // mestre SEM acao → aceito (opcional p/ mestre)
  r = await emitirCb(sockM, "mesa:teste:pedir", {
    sessionId: sid, characterId: pjJ1, campoId: "forca",
    requestId: "t1-" + crypto.randomUUID().slice(0, 8),
  });
  t("mestre sem acao → aceito (regressão)", r?.ok === true, JSON.stringify(r).slice(0, 140));
  // mestre COM acao+categoria → persistidas
  r = await emitirCb(sockM, "mesa:teste:pedir", {
    sessionId: sid, characterId: pjJ1, campoId: "furtividade",
    acao: "Perseguição noturna", acaoCategoria: "combate",
    requestId: "t1-" + crypto.randomUUID().slice(0, 8),
  });
  t("mestre com acao+categoria → aceito", r?.ok === true, JSON.stringify(r).slice(0, 140));
  if (r?.id) {
    const row = lerTest(r.id);
    t("mestre: acao/categoria persistidas", row?.acao === "Perseguição noturna" && row?.acao_categoria === "combate", `${row?.acao}|${row?.acao_categoria}`);
  }
  // mestre categoria fora do seed → rejeitado também (seed é servidor)
  r = await emitirCb(sockM, "mesa:teste:pedir", {
    sessionId: sid, characterId: pjJ1, campoId: "forca",
    acao: "X", acaoCategoria: "inexistente",
    requestId: "t1-" + crypto.randomUUID().slice(0, 8),
  });
  t("mestre categoria fora do seed → rejeitado", r?.ok === false, JSON.stringify(r).slice(0, 140));
  // mestre skillRef manual SEM campoId → aceito (livre p/ teste sem campo)
  r = await emitirCb(sockM, "mesa:teste:pedir", {
    sessionId: sid, characterId: pjJ1, skillRef: { livre: "Prova de coragem" },
    requestId: "t1-" + crypto.randomUUID().slice(0, 8),
  });
  t("mestre skillRef manual sem campoId → aceito", r?.ok === true, JSON.stringify(r).slice(0, 140));
  t("mestre criou os testes esperados", contarTests() >= nMestre + 3, `n=${contarTests()}`);
} finally {
  for (const s of sockets) { try { s.disconnect(); } catch {} }
  if (proc) await encerrarServidor(proc).catch(() => {});
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas — DIR ${DIR}`);
process.exit(fail ? 1 : 0);
