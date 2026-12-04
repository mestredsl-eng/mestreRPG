// Sonda FILHO — LIMIT-1 (#518, contrato TG 7405642104): vetores
// adversariais NÃO cobertos pela suíte PAI teste-286-limit-1.mjs:
//  A) isolamento entre campanhas (mesmo usuário, limite independente);
//  B) PUT /regras/config por não-mestre → 403;
//  C) validação zod do limite (0, -1, 51, 1.5, string) → rejeitado;
//  D) fronteira limite=2 (2 OK, 3º → 409 com ativos=2);
//  E) bypass isNpc por jogador → 403, nada criado;
//  F) status bloqueada/devolvida ocupam vaga;
//  G) __morte malformado → fail-closed (ocupa vaga, sem 500);
//  H) merge profundo do config não reseta limite;
//  I) corrida com limite=2 → exatamente 2 vencedores.
import crypto from "node:crypto";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, sessao, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-limit1-filho");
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

  const cenario = await criarCenario(BASE, BANCO, {
    campanha: "Campanha LIMIT-1 FILHO",
    jogadores: { j1: "lf_j1", j2: "lf_j2", j3: "lf_j3", j4: "lf_j4", j5: "lf_j5" },
    config: { personagens: { limiteAtivosPorConta: null } }, // isola: cada seção liga o limite explicitamente
  });
  const M = cenario.cookieMestre;
  const cid = cenario.campId;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${cid}${p}`, o);
  const criar = (cookie, nome, extra = {}, camp = cid) =>
    req(BASE, "POST", `/campaigns/${camp}/characters`, { cookie, body: { name: nome, ...extra } });

  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };
  const q1 = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).get(...a); db.close(); return r; };
  const agora = Date.now();
  const idDe = (r) => r.json?.personagem?.id ?? r.json?.id;
  const arqTudo = (apelido) => exec("update characters set status='arquivado' where campaign_id=? and membership_id=? and is_npc=0", cid, cenario.jogadores[apelido].membershipId);

  sec("A — isolamento entre campanhas");
  await R("PUT", "/regras/config", { cookie: M, body: { personagens: { limiteAtivosPorConta: 1 } } });
  let r = await criar(cenario.jogadores.j1.cookie, "J1 Campanha A");
  t("A-1 j1 cria na campanha A → 201", r.status === 201 || r.status === 200, `${r.status}`);
  // Segunda campanha do mesmo mestre; j1 vira membro via SQL.
  const campB = await req(BASE, "POST", "/campaigns", { cookie: M, body: { name: "Campanha B FILHO" } });
  const cidB = campB.json?.campanha?.id;
  t("A-2 segunda campanha criada", !!cidB, JSON.stringify(campB.json).slice(0, 120));
  const midB = crypto.randomUUID();
  exec("insert into memberships (id,campaign_id,user_id,role,status,joined_at,created_at,updated_at) values (?,?,?,'jogador','ativo',?,?,?)",
    midB, cidB, cenario.jogadores.j1.id, agora, agora, agora);
  // Campanha B precisa de ficha publicada — replica o template da A.
  const tplA = q1("select t.id tpl, t.name, t.description, t.owner_id, v.id ver, v.version, v.structure from sheet_templates t join sheet_versions v on v.id=t.current_version_id where t.campaign_id=?", cid);
  const tplB = crypto.randomUUID(), verB = crypto.randomUUID();
  exec("insert into sheet_templates (id,campaign_id,name,description,owner_id,is_active,is_default,created_at,updated_at) values (?,?,?,?,?,1,1,?,?)",
    tplB, cidB, tplA.name, tplA.description, tplA.owner_id, agora, agora);
  exec("insert into sheet_versions (id,template_id,version,structure,published_at,created_at) values (?,?,?, ?,?,?)",
    verB, tplB, tplA.version, tplA.structure, agora, agora);
  exec("update sheet_templates set current_version_id=? where id=?", verB, tplB);
  r = await criar(cenario.jogadores.j1.cookie, "J1 Campanha B", {}, cidB);
  t("A-3 j1 cria na campanha B (limite independente) → 201", r.status === 201 || r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  r = await criar(cenario.jogadores.j1.cookie, "J1 Campanha B 2", {}, cidB);
  t("A-4 2º na campanha B → 409", r.status === 409, `${r.status}`);

  sec("B — config por não-mestre → 403");
  r = await R("PUT", "/regras/config", { cookie: cenario.jogadores.j1.cookie, body: { personagens: { limiteAtivosPorConta: 5 } } });
  t("B-1 jogador PUT /regras/config → 403", r.status === 403, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  const cfgAinda = q1("select config from rule_sets where campaign_id=? and is_active=1", cid)?.config;
  t("B-2 limite permanece 1 após tentativa", JSON.parse(cfgAinda ?? "{}").personagens?.limiteAtivosPorConta === 1, cfgAinda);

  sec("C — validação zod do limite");
  for (const [i, v] of [[0, 0], [1, -1], [2, 51], [3, 1.5], [4, "abc"], [5, true]].entries()) {
    r = await R("PUT", "/regras/config", { cookie: M, body: { personagens: { limiteAtivosPorConta: v } } });
    t(`C-${i + 1} limite=${JSON.stringify(v)} → rejeitado`, r.status === 400 || r.status === 422, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  }
  const cfgAposC = q1("select config from rule_sets where campaign_id=? and is_active=1", cid)?.config;
  t("C-7 config íntegro após rejeições", JSON.parse(cfgAposC ?? "{}").personagens?.limiteAtivosPorConta === 1, cfgAposC);

  sec("D — fronteira limite=2");
  arqTudo("j2");
  r = await R("PUT", "/regras/config", { cookie: M, body: { personagens: { limiteAtivosPorConta: 2 } } });
  t("D-1 PUT limite=2 → 200", r.status === 200, `${r.status}`);
  r = await criar(cenario.jogadores.j2.cookie, "J2 Um");
  t("D-2 j2 cria 1º → 201", r.status === 201 || r.status === 200, `${r.status}`);
  r = await criar(cenario.jogadores.j2.cookie, "J2 Dois");
  t("D-3 j2 cria 2º (limite=2) → 201", r.status === 201 || r.status === 200, `${r.status}`);
  r = await criar(cenario.jogadores.j2.cookie, "J2 Três");
  t("D-4 j2 cria 3º → 409 ativos=2", r.status === 409 && r.json?.limite === 2 && r.json?.ativos === 2, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);

  sec("E — bypass isNpc por jogador → 403");
  arqTudo("j3");
  const antes = q1("select count(*) n from characters where campaign_id=? and membership_id=?", cid, cenario.jogadores.j3.membershipId)?.n;
  r = await criar(cenario.jogadores.j3.cookie, "J3 FakeNPC", { isNpc: true });
  t("E-1 jogador isNpc:true → 403", r.status === 403, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  const depois = q1("select count(*) n from characters where campaign_id=? and membership_id=?", cid, cenario.jogadores.j3.membershipId)?.n;
  t("E-2 nenhum personagem criado", antes === depois, `${antes}→${depois}`);
  // E o bypass falho não deixou vaga: cria normal → 201.
  r = await criar(cenario.jogadores.j3.cookie, "J3 Normal");
  t("E-3 j3 cria normal após tentativa → 201", r.status === 201 || r.status === 200, `${r.status}`);

  sec("F — status bloqueada/devolvida ocupam vaga");
  await R("PUT", "/regras/config", { cookie: M, body: { personagens: { limiteAtivosPorConta: 1 } } });
  arqTudo("j4");
  r = await criar(cenario.jogadores.j4.cookie, "J4 Um");
  const idJ4 = idDe(r);
  t("F-0 j4 cria 1º → 201", r.status === 201 || r.status === 200, `${r.status}`);
  for (const st of ["bloqueada", "devolvida", "reaberta"]) {
    exec("update characters set status=? where id=?", st, idJ4);
    r = await criar(cenario.jogadores.j4.cookie, `J4 apos-${st}`);
    t(`F-1 status=${st} ocupa vaga → 409`, r.status === 409, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  }
  exec("update characters set status='aprovada' where id=?", idJ4);
  r = await criar(cenario.jogadores.j4.cookie, "J4 apos-aprovada");
  t("F-2 status=aprovada ocupa vaga → 409", r.status === 409, `${r.status}`);

  sec("G — __morte malformado → fail-closed");
  arqTudo("j5");
  r = await criar(cenario.jogadores.j5.cookie, "J5 Um");
  const idJ5 = idDe(r);
  t("G-0 j5 cria 1º → 201", r.status === 201 || r.status === 200, `${r.status}`);
  const variantes = [
    ["string", '"lixo"'],
    ["epoch sem em", '[{}]'],
    ["epoch em invalido", '[{"em":12345}]'],
    ["objeto nao-array", '{"em":"2026-01-01"}'],
  ];
  for (const [i, [nome, bruto]] of variantes.entries()) {
    exec("update characters set data=json_set(data,'$.__morte',json(?)) where id=?", bruto, idJ5);
    r = await criar(cenario.jogadores.j5.cookie, `J5 apos-${nome}`);
    t(`G-${i + 1} __morte=${nome} → fail-closed 409`, r.status === 409, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  }
  // Saneamento: morte malformada que o sistema não entende NÃO libera vaga.

  sec("H — merge profundo não reseta limite");
  r = await R("PUT", "/regras/config", { cookie: M, body: { personagens: { limiteAtivosPorConta: 1 }, pontosExtras: 7 } });
  t("H-1 PUT limite=1 + pontosExtras → 200", r.status === 200, `${r.status}`);
  r = await R("PUT", "/regras/config", { cookie: M, body: { pontos: { habilitado: false } } });
  t("H-2 PUT em outra seção → 200", r.status === 200, `${r.status}`);
  const cfgH = JSON.parse(q1("select config from rule_sets where campaign_id=? and is_active=1", cid)?.config ?? "{}");
  t("H-3 limite segue 1 após PUT alheio", cfgH.personagens?.limiteAtivosPorConta === 1, JSON.stringify(cfgH.personagens));
  t("H-4 pontosExtras persistiu", cfgH.pontosExtras === 7, JSON.stringify(cfgH.pontosExtras));

  sec("I — corrida com limite=2");
  arqTudo("j3"); // j3 tem 1 vivo da seção E → arquiva; limite=1 ainda? volta para 2
  await R("PUT", "/regras/config", { cookie: M, body: { personagens: { limiteAtivosPorConta: 2 } } });
  const res = await Promise.all(
    Array.from({ length: 5 }, (_, i) => criar(cenario.jogadores.j3.cookie, `Corrida2-${i}`)),
  );
  const okN = res.filter((x) => x.status === 201 || x.status === 200).length;
  const bloqN = res.filter((x) => x.status === 409).length;
  t("I-1 5 paralelas com limite=2 → exatamente 2 criadas", okN === 2, `ok=${okN} bloq=${bloqN} status=${res.map((x) => x.status).join(",")}`);
  t("I-2 demais → 409", bloqN === 3, `bloqueados=${bloqN}`);

  console.log(`\n${pass} passaram, ${fail} falharam`);
} finally {
  encerrarServidor(proc);
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
