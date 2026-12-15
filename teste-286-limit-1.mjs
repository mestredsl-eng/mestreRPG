// Smoke #286 — LIMIT-1: 1 personagem ativo por conta de jogador por
// campanha (checklist v1.1.4 §B, contrato TG 7405642104):
//  A) padrão = 1 — 2ª criação do mesmo jogador → 409; contas
//     independentes; NPC isento; conta do mestre também limitada;
//  B) morto (epoch __morte vigente) não ocupa vaga; morte revertida
//     volta a ocupar;
//  C) arquivado não ocupa vaga;
//  D) configurável pelo mestre via PUT /regras/config — subir limite
//     e null = sem limite;
//  E) pendente (aguardando_aprovacao) ocupa vaga;
//  F) criações concorrentes — só `limite` vagas são preenchidas;
//  G) personagem novo não herda XP/dinheiro/atributos (zero
//     transferência — invariante do contrato).
import crypto from "node:crypto";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("286-limit-1");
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
    campanha: "Campanha LIMIT-1",
    jogadores: { j1: "limit_j1", j2: "limit_j2", j3: "limit_j3" },
  });
  const M = cenario.cookieMestre;
  const cid = cenario.campId;
  const j1 = cenario.jogadores.j1, j2 = cenario.jogadores.j2, j3 = cenario.jogadores.j3;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${cid}${p}`, o);
  const criar = (cookie, nome, extra = {}) =>
    req(BASE, "POST", `/campaigns/${cid}/characters`, { cookie, body: { name: nome, ...extra } });

  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };
  const q1 = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).get(...a); db.close(); return r; };
  const agora = Date.now();
  const idDe = (r) => r.json?.personagem?.id ?? r.json?.id;

  sec("A — limite padrão 1 por conta");
  // criarCenario já semeia "Mestre Herói" (não-NPC) para o mestre —
  // conta do mestre começa com 1 ocupante.
  let r = await criar(j1.cookie, "Heroi J1");
  t("A-1 j1 cria 1º personagem → 201", r.status === 201 || r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const charJ1a = idDe(r);
  r = await criar(j1.cookie, "Segundo J1");
  t("A-2 j1 cria 2º → 409 limite", r.status === 409, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  t("A-3 resposta traz limite/ativos", r.json?.limite === 1 && r.json?.ativos === 1, JSON.stringify(r.json).slice(0, 160));
  r = await criar(j2.cookie, "Heroi J2");
  t("A-4 j2 (conta independente) cria → 201", r.status === 201 || r.status === 200, `${r.status}`);
  const charJ2 = idDe(r);
  r = await criar(M, "NPC Isento", { isNpc: true });
  t("A-5 mestre cria NPC → 201 (is_npc não conta)", r.status === 201 || r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  r = await criar(M, "Mestre Player");
  t("A-6 mestre (já tem 1 ativo) cria não-NPC → 409", r.status === 409, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);

  sec("B — morto não ocupa vaga; revertido volta a ocupar");
  // Injeta epoch __morte vigente direto em data (equivale ao que
  // avaliarMorte grava — o limite só lê morteVigente).
  const dataJ1a = JSON.parse(q1("select data from characters where id=?", charJ1a)?.data ?? "{}");
  dataJ1a.__morte = [{ em: new Date(agora - 60_000).toISOString(), causa: "teste", revertidaEm: null }];
  exec("update characters set data=? where id=?", JSON.stringify(dataJ1a), charJ1a);
  r = await criar(j1.cookie, "Heroi J1 Pos-Morte");
  t("B-1 j1 cria após morte → 201 (vaga liberada)", r.status === 201 || r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const charJ1b = idDe(r);
  // Morte revertida (ressurreição) → epoch sem vigência → conta de novo.
  const dataJ1b = JSON.parse(q1("select data from characters where id=?", charJ1b)?.data ?? "{}");
  dataJ1b.__morte = [{ em: new Date(agora - 120_000).toISOString(), causa: "teste", revertidaEm: new Date(agora - 30_000).toISOString() }];
  exec("update characters set data=? where id=?", JSON.stringify(dataJ1b), charJ1b);
  // charJ1a continua morto (não conta); charJ1b revertido → conta = 1 → ainda cabe? não: limite=1 e ocupados=1 → 409
  r = await criar(j1.cookie, "Terceiro J1");
  t("B-2 com 1 vivo (revertido) + 1 morto → 409", r.status === 409, `${r.status}`);
  // Mata o revertido também → zero ocupantes → cria.
  const dataJ1b2 = JSON.parse(q1("select data from characters where id=?", charJ1b)?.data ?? "{}");
  dataJ1b2.__morte = [{ em: new Date(agora - 120_000).toISOString(), causa: "teste", revertidaEm: new Date(agora - 30_000).toISOString() },
    { em: new Date(agora - 10_000).toISOString(), causa: "segunda morte", revertidaEm: null }];
  exec("update characters set data=? where id=?", JSON.stringify(dataJ1b2), charJ1b);
  r = await criar(j1.cookie, "Heroi J1 Vivo");
  t("B-3 ambos mortos → cria → 201", r.status === 201 || r.status === 200, `${r.status}`);
  const charJ1c = idDe(r);

  sec("C — arquivado não ocupa vaga");
  r = await criar(j2.cookie, "Segundo J2");
  t("C-1 j2 com 1 ativo → 409 antes de arquivar", r.status === 409, `${r.status}`);
  const arq = await req(BASE, "POST", `/characters/${charJ2}/arquivar`, { cookie: M, body: { motivo: "teste limite" } });
  t("C-2 j2 arquiva próprio personagem", arq.status === 200 || arq.status === 201, `${arq.status} ${JSON.stringify(arq.json).slice(0, 160)}`);
  r = await criar(j2.cookie, "J2 Pos-Arquivamento");
  t("C-3 j2 cria após arquivar → 201", r.status === 201 || r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);

  sec("D — configurável pelo mestre");
  r = await R("PUT", "/regras/config", { cookie: M, body: { personagens: { limiteAtivosPorConta: 2 } } });
  t("D-1 PUT limite=2 → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  r = await criar(j1.cookie, "J1 Extra 1");
  t("D-2 j1 tem 1 vivo + limite 2 → cria → 201", r.status === 201 || r.status === 200, `${r.status}`);
  r = await criar(j1.cookie, "J1 Extra 2");
  t("D-3 j1 com 2 vivos + limite 2 → 409", r.status === 409, `${r.status}`);
  r = await R("PUT", "/regras/config", { cookie: M, body: { personagens: { limiteAtivosPorConta: null } } });
  t("D-4 PUT limite=null → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  r = await criar(j1.cookie, "J1 Ilimitado");
  t("D-5 limite null → cria → 201", r.status === 201 || r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);

  sec("E — pendente ocupa vaga");
  // Volta limite para 1 e submete charJ1c para aprovação.
  await R("PUT", "/regras/config", { cookie: M, body: { personagens: { limiteAtivosPorConta: 1 } } });
  // j1 tem vários vivos agora — arquiva todos menos charJ1c e o marca pendente.
  const vivosJ1 = q1("select group_concat(id) ids from characters where campaign_id=? and membership_id=? and is_npc=0 and status<>'arquivado'", cid, j1.membershipId)?.ids?.split(",") ?? [];
  for (const id of vivosJ1) {
    if (id !== charJ1c) exec("update characters set status='arquivado' where id=?", id);
  }
  exec("update characters set status='aguardando_aprovacao' where id=?", charJ1c);
  // zera mortes do charJ1c se houver
  const dj1c = JSON.parse(q1("select data from characters where id=?", charJ1c)?.data ?? "{}");
  delete dj1c.__morte; exec("update characters set data=? where id=?", JSON.stringify(dj1c), charJ1c);
  r = await criar(j1.cookie, "J1 Com Pendente");
  t("E-1 pendente (aguardando_aprovacao) ocupa vaga → 409", r.status === 409, `${r.status}`);

  sec("F — concorrência: só 1 vaga");
  // j3 zerado: garante sem chars vivos.
  exec("update characters set status='arquivado' where campaign_id=? and membership_id=? and is_npc=0", cid, j3.membershipId);
  const resultados = await Promise.all(
    Array.from({ length: 5 }, (_, i) => criar(j3.cookie, `Corrida ${i}`)),
  );
  const criados = resultados.filter((x) => x.status === 201 || x.status === 200).length;
  const bloqueados = resultados.filter((x) => x.status === 409).length;
  t("F-1 5 criações paralelas → exatamente 1 criada", criados === 1, `criados=${criados} bloqueados=${bloqueados} status=${resultados.map((x) => x.status).join(",")}`);
  t("F-2 demais → 409", bloqueados === 4, `bloqueados=${bloqueados}`);

  sec("G — zero transferência no personagem novo");
  const ultimo = resultados.find((x) => x.status === 201 || x.status === 200);
  const idNovo = idDe(ultimo);
  const dadosNovo = JSON.parse(q1("select data from characters where id=?", idNovo)?.data ?? "{}");
  const contas = q1("select count(*) n from financial_accounts where character_id=?", idNovo)?.n ?? -1;
  t("G-1 sem contas financeiras herdadas", contas === 0, `contas=${contas}`);
  t("G-2 sem chaves de progresso/sangue no data", !("__xp" in dadosNovo) && !("__sangue" in dadosNovo) && !("__morte" in dadosNovo), Object.keys(dadosNovo).join(","));

  console.log(`\n${pass} passaram, ${fail} falharam`);
} finally {
  encerrarServidor(proc);
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
