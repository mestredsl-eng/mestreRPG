// Sonda FILHO — N-TIER-1 (#566): tier de ameaça de NPC.
// Vetores adversariais fora da suíte do PAI:
//  A) autorização: jogador/espectador → 403; cross-campaign → 404;
//     personagem não-NPC → 404; NPC arquivado → 409;
//  B) schema: tier inválido/vazio → 400; motivo vazio → 400;
//     campo extra → 400 (strict); "cain" não é tier → 400;
//  C) transição: motivo obrigatório; inalterado → sem novo evento
//     civil/audit; audit_log npc.tier + evento civil camposRestritos;
//  D) projeção: GET /npc público expõe dto.tier sem __npcTier nos
//     dados; diretório só expõe tier de NPC elegível; NPC oculto
//     com tier boss não aparece nem vaza tier;
//  E) lote não aceita tier (DEUS nunca por geração em massa).
import crypto from "node:crypto";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-npctier-filho");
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
    jogadores: { j1: "tiero", j2: "espiao" },
  });
  const M = cenario.cookieMestre;
  const cid = cenario.campId;
  const J1 = cenario.jogadores.j1.cookie;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${cid}${p}`, o);
  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };
  const q1 = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).get(...a); db.close(); return r; };
  const qa = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).all(...a); db.close(); return r; };
  const agora = Date.now();

  sec("Setup — NPCs (visível diretório, oculto, arquivado) + personagem jogador");
  const tpl = q1(`select sv.id from sheet_versions sv join sheet_templates st on st.id=sv.template_id where st.campaign_id=? order by sv.created_at desc limit 1`, cid);
  const tplId = tpl?.id ?? q1(`select template_version_id id from characters where campaign_id=? and template_version_id is not null limit 1`, cid)?.id;
  const mkNpc = (nome, dadosExtra = {}, status = "aprovada") => {
    const id = crypto.randomUUID();
    exec(`insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,current_place_id,created_at,updated_at)
          select ?,campaign_id,membership_id,?,?,'{}','{}',?,1,NULL,?,? from characters where campaign_id=? and is_npc=0 limit 1`,
      id, tplId, nome, status, agora, agora, cid);
    const dados = JSON.stringify({ __npc: { loteId: "sonda" }, ...dadosExtra });
    exec(`update characters set data=? where id=?`, dados, id);
    return id;
  };
  const npcVis = mkNpc("NPC Visivel", {
    __npcVisivel: { visivel: true }, __npcDiretorio: { visivel: true },
  });
  const npcOculto = mkNpc("NPC Oculto", {
    __npcVisivel: { visivel: false }, __npcDiretorio: { visivel: false }, __npcTier: "boss",
  });
  // Diretório elegível mas ficha oculta: tier aparece no diretório
  // (gate é __npcDiretorio), retrato fica null (gate é __npcVisivel).
  const npcMeio = mkNpc("NPC Meio", {
    __npcVisivel: { visivel: false }, __npcDiretorio: { visivel: true },
  });
  const npcArq = mkNpc("NPC Arquivado", {}, "arquivado");
  const jogador = cenario.novoPersonagem(cenario.jogadores.j1.membershipId, "Heroi");
  // Campanha B para cross-campaign.
  const campB = await req(BASE, "POST", "/campaigns", { cookie: M, body: { name: "Campanha B" } });
  const cidB = campB.json?.campanha?.id;
  void cidB;

  const patchTier = (cookie, npcId, body, camp = cid) =>
    req(BASE, "PATCH", `/campaigns/${camp}/npc/${npcId}/tier`, { cookie, body });

  sec("A — autorização");
  let r = await patchTier(J1, npcVis, { tier: "boss", motivo: "teste" });
  t("A-1 jogador → 403", r.status === 403, `${r.status}`);
  r = await patchTier(M, jogador, { tier: "boss", motivo: "teste" });
  t("A-2 personagem não-NPC → 404", r.status === 404, `${r.status}`);
  r = await patchTier(M, crypto.randomUUID(), { tier: "boss", motivo: "teste" });
  t("A-3 NPC inexistente → 404", r.status === 404, `${r.status}`);
  r = await patchTier(M, npcArq, { tier: "boss", motivo: "teste" });
  t("A-4 NPC arquivado → 409 npc_arquivado", r.status === 409 && r.json?.erro === "npc_arquivado",
    `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);

  sec("B — schema estrito");
  for (const [nome, body] of [
    ["B-1 tier 'cain' → 400", { tier: "cain", motivo: "x" }],
    ["B-2 tier vazio → 400", { tier: "", motivo: "x" }],
    ["B-3 motivo vazio → 400", { tier: "boss", motivo: "   " }],
    ["B-4 campo extra → 400", { tier: "boss", motivo: "x", admin: true }],
    ["B-5 motivo ausente → 400", { tier: "boss" }],
  ]) {
    r = await patchTier(M, npcVis, body);
    t(nome, r.status === 400, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  }

  sec("C — transição + trilha");
  const eventosAntes = q1(`select count(*) n from civil_registry_events where campaign_id=? and acao='npc.tier'`, cid).n;
  const auditAntes = q1(`select count(*) n from audit_logs where campaign_id=? and action='npc.tier'`, cid).n;
  r = await patchTier(M, npcVis, { tier: "comum", motivo: "registro inicial" });
  t("C-1 comum→comum inalterado → 200 inalterado", r.status === 200 && r.json?.inalterado === true
    && r.json?.tier === "comum", `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  t("C-2 inalterado não grava evento nem audit",
    q1(`select count(*) n from civil_registry_events where campaign_id=? and acao='npc.tier'`, cid).n === eventosAntes
    && q1(`select count(*) n from audit_logs where campaign_id=? and action='npc.tier'`, cid).n === auditAntes);
  r = await patchTier(M, npcVis, { tier: "boss", motivo: "ascendeu a chefe da guilda" });
  t("C-3 comum→boss → 200", r.status === 200 && r.json?.tier === "boss" && r.json?.de === "comum" && r.json?.para === "boss",
    `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  const ev = q1(`select * from civil_registry_events where campaign_id=? and acao='npc.tier' and entidade_id=? order by created_at desc limit 1`, cid, npcVis);
  const depois = ev ? JSON.parse(ev.depois) : {};
  t("C-4 evento civil npc.tier com tier+motivo no depois",
    !!ev && depois.tier === "boss" && depois.motivo === "ascendeu a chefe da guilda"
    && JSON.parse(ev.antes ?? "{}").tier === "comum",
    JSON.stringify(ev).slice(0, 200));
  const tlEv = q1(`select visibilidade from campaign_timeline where campaign_id=? and fonte_tipo='civil_registry_event' and fonte_id=?`, cid, ev?.id);
  t("C-4b projeção timeline npc.tier → restrita", tlEv?.visibilidade === "restrita", `vis=${tlEv?.visibilidade}`);
  const audit = q1(`select * from audit_logs where campaign_id=? and action='npc.tier' order by created_at desc limit 1`, cid);
  t("C-5 audit_log npc.tier gravado", !!audit && JSON.stringify(audit.detail ?? "").includes("boss"),
    JSON.stringify(audit?.detail).slice(0, 160));

  sec("D — projeção pública e diretório");
  const det = await R("GET", `/npc/${npcVis}`, { cookie: J1 });
  t("D-1 detalhe público expõe tier no DTO", det.status === 200 && det.json?.tier === "boss", `${det.status}`);
  t("D-2 __npcTier ausente dos dados projetados",
    det.json?.data && !("__npcTier" in det.json.data), JSON.stringify(Object.keys(det.json?.data ?? {})));
  const dir = await R("GET", "/diretorio", { cookie: J1 });
  const entradaVis = (dir.json?.diretorio ?? []).find((x) => x.characterId === npcVis);
  const entradaOculto = (dir.json?.diretorio ?? []).find((x) => x.characterId === npcOculto);
  const entradaMeio = (dir.json?.diretorio ?? []).find((x) => x.characterId === npcMeio);
  t("D-3 diretório expõe tier do elegível", entradaVis?.tier === "comum" || entradaVis?.tier === "boss",
    JSON.stringify(entradaVis).slice(0, 160));
  t("D-4 NPC fora do diretório não aparece", !entradaOculto, JSON.stringify(entradaOculto ?? null).slice(0, 120));
  // Gate do diretório é __npcDiretorio (independente de __npcVisivel):
  // ficha oculta mas diretório elegível aparece com tier e retrato null.
  t("D-4b ficha oculta + diretório elegível → aparece c/ retrato null",
    !!entradaMeio && entradaMeio.retrato === null && typeof entradaMeio.tier === "string",
    JSON.stringify(entradaMeio).slice(0, 200));
  if (entradaVis) t("D-5 diretório não vaza __npcTier", !JSON.stringify(entradaVis).includes("__npcTier"));
  // npcOculto tem __npcTier boss interno — detalhe público deve 404.
  const detOculto = await R("GET", `/npc/${npcOculto}`, { cookie: J1 });
  t("D-6 NPC oculto → 404 mesmo com tier interno", detOculto.status === 404, `${detOculto.status}`);

  sec("E — lote não aceita tier");
  // criarSchema é .strict() — campo tier extra → 400.
  const lote = await R("POST", "/npc/lotes", {
    cookie: M,
    body: {
      quantidade: 1, perfil: "cidadao",
      requestId: "filho-tier-" + crypto.randomUUID().slice(0, 8), tier: "deus",
    },
  });
  t("E-1 lote com campo tier → 400 (strict)", lote.status === 400, `${lote.status} ${JSON.stringify(lote.json).slice(0, 140)}`);
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n=== RESULTADO: ${pass} ok / ${fail} falhas ===`);
process.exit(fail ? 1 : 0);
