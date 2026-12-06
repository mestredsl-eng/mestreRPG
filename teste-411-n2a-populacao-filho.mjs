// Sonda FILHO N2a (#522/#535): GET/PUT /campaigns/:id/npc/config/populacao-inicial
// Vetores adversariais: authz jogador, zod strict (negativo/float/falta/chave extra),
// zero explícito, preservação de settings, corrupção persistida -> 409, audit,
// isolamento entre campanhas.
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-n2a-pop");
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

  const cenario = await criarCenario(BASE, BANCO, { jogadores: { j1: "pop_j1" } });
  const mestre = cenario.cookieMestre;
  const campId = cenario.campId;
  const j1 = cenario.jogadores.j1;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  const CFG = "/npc/config/populacao-inicial";
  await ativarMundoVivo(BASE, mestre, campId);

  const sql = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).all(...a); db.close(); return r; };
  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };
  const settingsAtual = () => {
    const db = abrirDb(BANCO);
    const v = db.prepare(`select settings from campaigns where id = ?`).get(campId)?.settings;
    db.close();
    return typeof v === "string" ? JSON.parse(v) : v;
  };

  sec("A — leitura inicial e authz");
  let r = await R("GET", CFG, { cookie: mestre });
  t("A-1 GET mestre antes de configurar -> 200 configurada=false", r.status === 200 && r.json?.configurada === false && r.json?.populacao === null && r.json?.total === 0, `${r.status} ${JSON.stringify(r.json)}`);
  r = await R("GET", CFG, { cookie: j1.cookie });
  t("A-2 GET jogador -> 403", r.status === 403, `${r.status}`);
  r = await R("GET", CFG);
  t("A-3 GET sem sessão -> 401", r.status === 401, `${r.status}`);
  r = await R("PUT", CFG, { cookie: j1.cookie, body: { H: 1, MH: 0, V: 0, L: 0 } });
  t("A-4 PUT jogador -> 403", r.status === 403, `${r.status}`);
  r = await R("PUT", CFG, { body: { H: 1, MH: 0, V: 0, L: 0 } });
  t("A-5 PUT sem sessão -> 401", r.status === 401, `${r.status}`);

  sec("B — zod strict na escrita");
  const casosInvalidos = [
    ["negativo", { H: -1, MH: 0, V: 0, L: 0 }],
    ["float", { H: 1.5, MH: 0, V: 0, L: 0 }],
    ["chave faltando", { H: 1, MH: 0, V: 0 }],
    ["chave extra", { H: 1, MH: 0, V: 0, L: 0, X: 9 }],
    ["string", { H: "2", MH: 0, V: 0, L: 0 }],
    ["null", null],
    ["array", [1, 2, 3, 4]],
  ];
  for (const [nome, body] of casosInvalidos) {
    r = await R("PUT", CFG, { cookie: mestre, body });
    t(`B-${nome} -> 400`, r.status === 400, `${r.status} ${JSON.stringify(r.json).slice(0, 80)}`);
  }
  r = await R("GET", CFG, { cookie: mestre });
  t("B-persist nothing after rejects", r.json?.configurada === false, JSON.stringify(r.json));

  sec("C — escrita válida + round-trip");
  r = await R("PUT", CFG, { cookie: mestre, body: { H: 2, MH: 1, V: 3, L: 4 } });
  t("C-1 PUT válido -> 200 total=10", r.status === 200 && r.json?.configurada === true && r.json?.total === 10, `${r.status} ${JSON.stringify(r.json)}`);
  r = await R("GET", CFG, { cookie: mestre });
  t("C-2 GET reflete valores", r.json?.populacao?.H === 2 && r.json?.populacao?.MH === 1 && r.json?.populacao?.V === 3 && r.json?.populacao?.L === 4 && r.json?.total === 10, JSON.stringify(r.json));

  sec("D — preservação de settings + zero explícito");
  exec(`update campaigns set settings = json_set(coalesce(settings,'{}'), '$.marca_teste', 'xyz') where id = ?`, campId);
  r = await R("PUT", CFG, { cookie: mestre, body: { H: 0, MH: 0, V: 0, L: 0 } });
  t("D-1 PUT zeros -> 200 configurada=true total=0", r.status === 200 && r.json?.configurada === true && r.json?.total === 0, `${r.status}`);
  const settings = settingsAtual();
  t("D-2 settings alheios preservados", settings?.marca_teste === "xyz" && settings?.npcPopulacaoInicial?.H === 0, JSON.stringify(settings));
  r = await R("GET", CFG, { cookie: mestre });
  t("D-3 GET zeros -> configurada=true (zero é escolha explícita)", r.json?.configurada === true && r.json?.total === 0, JSON.stringify(r.json));

  sec("E — corrupção persistida -> 409 + recuperação");
  exec(`update campaigns set settings = json_set(coalesce(settings,'{}'), '$.npcPopulacaoInicial', 'lixo') where id = ?`, campId);
  r = await R("GET", CFG, { cookie: mestre });
  t("E-1 GET com config corrompida -> 409", r.status === 409 && r.json?.erro === "configuracao_populacao_inicial_invalida", `${r.status} ${JSON.stringify(r.json)}`);
  r = await R("PUT", CFG, { cookie: mestre, body: { H: 5, MH: 0, V: 0, L: 0 } });
  t("E-2 PUT válido recupera -> 200", r.status === 200 && r.json?.populacao?.H === 5, `${r.status}`);
  r = await R("GET", CFG, { cookie: mestre });
  t("E-3 GET pós-recuperação ok", r.status === 200 && r.json?.configurada === true && r.json?.total === 5, `${r.status}`);

  sec("F — audit + isolamento entre campanhas");
  const audits = sql(`select action, detail from audit_logs where campaign_id = ? and action = 'npc.populacao_inicial.configurada' order by created_at`, campId);
  t("F-1 audit registrado", audits.length >= 2, `n=${audits.length}`);
  t("F-2 audit detail tem populacao+total", audits.length > 0 && audits[audits.length - 1].detail?.includes('"total"'), audits[audits.length - 1]?.detail?.slice(0, 120));

  // segunda campanha do mesmo mestre — config não vaza
  const camp2 = await req(BASE, "POST", "/campaigns", { cookie: mestre, body: { name: "Campanha Pop 2" } });
  const camp2Id = camp2.json?.campanha?.id;
  t("F-3 segunda campanha criada", !!camp2Id, `${camp2.status}`);
  if (camp2Id) {
    const r2 = await req(BASE, "GET", `/campaigns/${camp2Id}/npc/config/populacao-inicial`, { cookie: mestre });
    t("F-4 camp2 GET independente -> configurada=false", r2.status === 200 && r2.json?.configurada === false, `${r2.status} ${JSON.stringify(r2.json)}`);
    await req(BASE, "PUT", `/campaigns/${camp2Id}/npc/config/populacao-inicial`, { cookie: mestre, body: { H: 9, MH: 9, V: 9, L: 9 } });
    const r1 = await R("GET", CFG, { cookie: mestre });
    t("F-5 camp1 inalterada após PUT em camp2", r1.json?.populacao?.H === 5 && r1.json?.total === 5, JSON.stringify(r1.json?.populacao));
  }
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas`);
process.exit(fail ? 1 : 0);
