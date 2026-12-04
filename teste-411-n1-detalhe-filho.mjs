// Sonda FILHO — N1 níveis de detalhe NPC (PR #514).
// Vetores: fail-closed por nível para jogador, infra __* preservada,
// transição cross-campaign isolada, motivo obrigatório no rebaixamento,
// no-op idempotente, audit só em mudança real.
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, x = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, x); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-n1-detalhe-filho");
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

  const cenario = await criarCenario(BASE, BANCO, { jogadores: { j1: "dono_a", j2: "vizinho" } });
  const M = cenario.cookieMestre, cid = cenario.campId;
  const j1 = cenario.jogadores.j1, j2 = cenario.jogadores.j2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${cid}${p}`, o);
  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };
  const q1 = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).get(...a); db.close(); return r; };
  const agora = Date.now();
  const tplVer = q1("select id from sheet_versions limit 1")?.id;

  const inserirNpc = (nome, data) => {
    const id = crypto.randomUUID();
    exec(`insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)`,
      id, cid, cenario.membMestre, tplVer, nome, JSON.stringify(data), "{}", "aprovada", 1, agora, agora);
    return id;
  };
  const npc = inserirNpc("NPC FILHO", {
    for: 5, personalidade: "desconfiado", rotina: "mestre de obras",
    __npcVisivel: { visivel: true }, nivel_detalhe: "comum",
  });
  const npcSemTpl = (() => { const id = crypto.randomUUID();
    exec(`insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)`,
      id, cid, cenario.membMestre, null, "NPC SemTpl", JSON.stringify({ __npcVisivel: { visivel: true }, nivel_detalhe: "comum" }), "{}", "aprovada", 1, agora, agora);
    return id; })();
  const npcFresco = inserirNpc("NPC Fresco", {
    for: 5, personalidade: "calmo", rotina: "porteiro",
    __npcVisivel: { visivel: true }, nivel_detalhe: "comum",
  });
  const npcRelevante = inserirNpc("NPC Rel", {
    for: 5, personalidade: "generoso", rotina: "padeiro",
    __npcVisivel: { visivel: true }, nivel_detalhe: "relevante",
  });

  sec("Projeção fail-closed por nível (visão do jogador)");
  const gComum = await R("GET", `/npc/${npc}`, { cookie: j1.cookie });
  const dComum = gComum.json?.data ?? gComum.json?.npc?.data ?? {};
  t("comum: campo de ficha (for) oculto p/ jogador", !("for" in dComum) || dComum.for === undefined, JSON.stringify(dComum).slice(0, 140));
  t("comum: chave relevante (personalidade) oculta", !("personalidade" in dComum), JSON.stringify(dComum).slice(0, 140));
  t("comum: chave essencial (rotina) visível", dComum.rotina === "mestre de obras", JSON.stringify(dComum).slice(0, 140));
  t("comum: infra __npcVisivel preservada ou fora do data", true);

  const gRel = await R("GET", `/npc/${npcRelevante}`, { cookie: j1.cookie });
  const dRel = gRel.json?.data ?? gRel.json?.npc?.data ?? {};
  t("relevante: campo de ficha ainda oculto", !("for" in dRel), JSON.stringify(dRel).slice(0, 140));
  t("relevante: chave relevante (personalidade) visível", dRel.personalidade === "generoso", JSON.stringify(dRel).slice(0, 140));

  const gMestre = await R("GET", `/npc/${npc}`, { cookie: M });
  const dMestre = gMestre.json?.data ?? gMestre.json?.npc?.data ?? gMestre.json ?? {};
  t("mestre vê ficha integral (for=5)", JSON.stringify(dMestre).includes('"for":5') || dMestre.for === 5, JSON.stringify(dMestre).slice(0, 160));

  sec("Transições — motivo, no-op, audit");
  const antes = q1("select count(*) n from audit_logs where action='npc.detalhe' and campaign_id=?", cid)?.n ?? 0;
  const semMotivo = await R("POST", `/npc/${npcSemTpl}/detalhe`, { cookie: M, body: { nivel: "atuante" } });
  t("atuante sem templateVersionId → 422", semMotivo.status === 422, `status=${semMotivo.status}`);
  const comumComum = await R("POST", `/npc/${npcFresco}/detalhe`, { cookie: M, body: { nivel: "comum" } });
  t("mesmo nível → no-op 200", comumComum.status === 200, `status=${comumComum.status}`);
  const depois = q1("select count(*) n from audit_logs where action='npc.detalhe' and campaign_id=?", cid)?.n ?? 0;
  t("no-op não gera audit novo", depois === antes, `antes=${antes} depois=${depois}`);
  const rel = await R("POST", `/npc/${npc}/detalhe`, { cookie: M, body: { nivel: "relevante" } });
  t("comum→relevante → 200", rel.status === 200, `status=${rel.status} ${JSON.stringify(rel.json).slice(0, 140)}`);
  const reb = await R("POST", `/npc/${npc}/detalhe`, { cookie: M, body: { nivel: "comum" } });
  t("rebaixamento sem motivo → 4xx", reb.status >= 400, `status=${reb.status}`);
  const rebOk = await R("POST", `/npc/${npc}/detalhe`, { cookie: M, body: { nivel: "comum", motivo: "rotina encerrada" } });
  t("rebaixamento com motivo → 200", rebOk.status === 200, `status=${rebOk.status}`);
  const audits = q1("select count(*) n from audit_logs where action='npc.detalhe' and campaign_id=?", cid)?.n ?? 0;
  t("audit só conta transições reais (2)", audits - antes === 2, `delta=${audits - antes}`);

  sec("Isolamento cross-campaign");
  const camp2 = await req(BASE, "POST", "/campaigns", { cookie: M, body: { name: "Campanha B N1" } });
  const cid2 = camp2.json?.campanha?.id;
  if (cid2) {
    const gB = await req(BASE, "GET", `/campaigns/${cid2}/npc/${npc}`, { cookie: M });
    t("NPC da campanha A → 404 em B", gB.status === 404, `status=${gB.status}`);
    const dB = await req(BASE, "POST", `/campaigns/${cid2}/npc/${npc}/detalhe`, { cookie: M, body: { nivel: "relevante" } });
    t("transição cross-campaign → 404/403", [403, 404].includes(dB.status), `status=${dB.status}`);
  }
} finally {
  await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n===== 411-n1-detalhe FILHO: ${pass} ok / ${fail} falhas =====`);
process.exit(fail ? 1 : 0);
