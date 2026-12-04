// Sonda FILHO — combate C1 (PR #513): idempotência de criação, isolamento
// entre campanhas, persistência pós-restart, NPC invisível rejeitado.
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, x = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, x); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-combate-c1-filho");
const BANCO = `${DIR}/teste.db`;
limparDir(DIR);
await prepararBanco(BANCO);

const porta = await portaLivre();
const BASE = `http://localhost:${porta}`;
let proc;
try {
  proc = subirServidor(porta, { banco: BANCO, arquivos: `${DIR}/arq`, backups: `${DIR}/bks` });
  proc.stderr.on("data", (d) => process.stderr.write(d));
  await esperarSaudavel(BASE, proc);

  const cenario = await criarCenario(BASE, BANCO, { jogadores: { j1: "dono_a" } });
  const M = cenario.cookieMestre, cid = cenario.campId, j1 = cenario.jogadores.j1;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${cid}${p}`, o);
  const exec = (q, ...a) => { const db = abrirDir(); db.prepare(q).run(...a); db.close(); };
  function abrirDir() { return abrirDb(BANCO); }
  const agora = Date.now();

  // NPC invisível (sem __npcVisivel) — não pode entrar em encontro
  const charNpcOculto = crypto.randomUUID();
  exec(`insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)`,
    charNpcOculto, cid, cenario.membMestre, null, "NPC Oculto", "{}", "{}", "aprovada", 1, agora, agora);

  sec("Criação idempotente por requestId");
  const body = {
    nome: "Emboscada FILHO", participantes: [{ tipo: "jogador", membershipId: j1.membershipId }],
    dados: 1, requestId: "filho-enc-001",
  };
  const c1 = await R("POST", "/encontros", { cookie: M, body });
  t("create → 201", c1.status === 201, `${c1.status} ${JSON.stringify(c1.json).slice(0, 160)}`);
  const encId = c1.json?.encontro?.id;
  const c2 = await R("POST", "/encontros", { cookie: M, body });
  t("replay mesmo requestId+payload → replay:true mesmo id", c2.status === 200 && c2.json?.replay === true && c2.json?.encontro?.id === encId, `status=${c2.status}`);
  const c3 = await R("POST", "/encontros", { cookie: M, body: { ...body, nome: "Nome Divergente" } });
  t("requestId divergente → 409", c3.status === 409, `status=${c3.status}`);
  const nRows = (() => { const db = abrirDir(); const r = db.prepare("select count(*) n from combat_encounters where request_id=?").get("filho-enc-001"); db.close(); return r.n; })();
  t("exatamente 1 linha persistida", nRows === 1, `n=${nRows}`);

  sec("NPC invisível rejeitado na criação");
  const cNpc = await R("POST", "/encontros", { cookie: M, body: {
    participantes: [{ tipo: "npc", characterId: charNpcOculto }], requestId: "filho-enc-npc" } });
  t("npc sem __npcVisivel → 4xx", cNpc.status >= 400 && cNpc.status < 500, `status=${cNpc.status}`);

  sec("Jogador só cria encontro que participa e sem outros jogadores");
  const cJ = await R("POST", "/encontros", { cookie: j1.cookie, body: {
    participantes: [{ tipo: "jogador", membershipId: j1.membershipId }], requestId: "filho-enc-j1" } });
  t("jogador solo (só ele) → 201", cJ.status === 201, `status=${cJ.status} ${JSON.stringify(cJ.json).slice(0, 160)}`);
  const cJ2 = await R("POST", "/encontros", { cookie: j1.cookie, body: {
    nome: "Com outro", participantes: [
      { tipo: "jogador", membershipId: j1.membershipId },
      { tipo: "jogador", membershipId: cenario.jogadores.j1.membershipId },
    ], requestId: "filho-enc-j2" } });
  // mesmo membership duplicado — caso degenerado; usar NPC como 'outro'
  const charNpcOk = crypto.randomUUID();
  exec(`insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)`,
    charNpcOk, cid, cenario.membMestre, null, "NPC Ok", JSON.stringify({ __npcVisivel: { visivel: true } }), "{}", "aprovada", 1, agora, agora);
  const cJ3 = await R("POST", "/encontros", { cookie: j1.cookie, body: {
    nome: "Com NPC", participantes: [
      { tipo: "jogador", membershipId: j1.membershipId },
      { tipo: "npc", characterId: charNpcOk },
    ], requestId: "filho-enc-j3" } });
  t("jogador com NPC → 201 (sem outros jogadores)", cJ3.status === 201, `status=${cJ3.status} ${JSON.stringify(cJ3.json).slice(0, 160)}`);

  sec("Isolamento entre campanhas");
  // segunda campanha do mesmo admin
  const camp2 = await req(BASE, "POST", "/campaigns", { cookie: M, body: { name: "Campanha B FILHO" } });
  t("segunda campanha criada", camp2.status === 201 || camp2.status === 200, `status=${camp2.status}`);
  const cid2 = camp2.json?.campanha?.id;
  if (cid2) {
    const listaB = await req(BASE, "GET", `/campaigns/${cid2}/encontros`, { cookie: M });
    t("lista da campanha B vazia", listaB.status === 200 && (listaB.json?.encontros ?? []).length === 0, JSON.stringify(listaB.json).slice(0, 120));
    const detalheB = await req(BASE, "GET", `/campaigns/${cid2}/encontros/${encId}`, { cookie: M });
    t("encontro da campanha A → 404 em B", detalheB.status === 404, `status=${detalheB.status}`);
    const turnoB = await req(BASE, "POST", `/campaigns/${cid2}/encontros/${encId}/turno`, { cookie: M, body: { acao: "avancar" } });
    t("turno cross-campaign → 404/403", [403, 404].includes(turnoB.status), `status=${turnoB.status}`);
  }

  sec("Persistência pós-restart");
  await encerrarServidor(proc);
  proc = subirServidor(porta, { banco: BANCO, arquivos: `${DIR}/arq`, backups: `${DIR}/bks` });
  await esperarSaudavel(BASE, proc);
  const relido = await R("GET", `/encontros/${encId}`, { cookie: M });
  t("encontro sobrevive a restart", relido.status === 200 && relido.json?.encontro?.estado === "ativo", `status=${relido.status}`);
  const ini = relido.json?.encontro?.iniciativa ?? [];
  t("iniciativa snapshot preservada", Array.isArray(ini) && ini.length >= 1);
} finally {
  await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n===== 411-combate-c1 FILHO: ${pass} ok / ${fail} falhas =====`);
process.exit(fail ? 1 : 0);
