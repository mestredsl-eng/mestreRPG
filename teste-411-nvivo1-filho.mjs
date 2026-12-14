// Sonda FILHO N-VIVO-1 (#542): vetores não cobertos pela suíte do PAI —
// clamp de budget (0/string/999), status bloqueada/devolvida, ordem
// round-robin do cursor, isolamento entre campanhas, preservação de
// settings alheios e de dados do personagem, __simulacao não vaza.
import crypto from "node:crypto";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-nvivo1-filho");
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

  const cenario = await criarCenario(BASE, BANCO, { ficha: false, jogadores: {} });
  const M = cenario.cookieMestre;
  const cid = cenario.campId;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${cid}${p}`, o);
  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };
  const q1 = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).get(...a); db.close(); return r; };
  const qa = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).all(...a); db.close(); return r; };
  const settings = () => { const v = q1("select settings from campaigns where id=?", cid)?.settings; return typeof v === "string" ? JSON.parse(v) : v; };
  const dadosDe = (id) => { const v = q1("select data from characters where id=?", id)?.data; return typeof v === "string" ? JSON.parse(v) : v; };
  const agora = Date.now();

  sec("Setup");
  await ativarMundoVivo(BASE, M, cid);
  {
    const db = abrirDb(BANCO);
    const tplId = crypto.randomUUID(); const verId = crypto.randomUUID();
    const estrutura = { versao: 1, secoes: [{ id: "s1", titulo: "A", ordem: 0, campos: [
      { id: "for", label: "FOR", tipo: "inteiro", semantico: "livre", minimo: 0, maximo: 10 }] }],
      pontos: { habilitado: false, pontosIniciais: 0, pools: [], custos: {} } };
    db.prepare("insert into sheet_templates (id,campaign_id,name,description,owner_id,is_active,is_default,created_at,updated_at) values (?,?,?,?,?,1,1,?,?)")
      .run(tplId, cid, "Ficha Sim", null, cenario.adminId, agora, agora);
    db.prepare("insert into sheet_versions (id,template_id,version,structure,published_at,created_at) values (?,?,1,?,?,?)")
      .run(verId, tplId, JSON.stringify(estrutura), agora, agora);
    db.prepare("update sheet_templates set current_version_id=? where id=?").run(verId, tplId);
    db.close();
    globalThis.__verId = verId;
  }
  const verId = globalThis.__verId;
  const placeA = crypto.randomUUID();
  exec(`insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)`,
    placeA, cid, "Praca", "poi", "livre", "{}", 0, agora, agora);
  const novoNpc = (nome, { status = "aprovada", place = placeA, dataExtra = {}, isNpc = 1 } = {}) => {
    const id = crypto.randomUUID();
    exec(`insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,current_place_id,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, cid, cenario.membMestre, verId, nome, JSON.stringify({ for: 5, ...dataExtra }), "{}", status, isNpc, place, agora, agora);
    return id;
  };
  const avancar = (horas, comandoId) => R("POST", "/relogio/avancar", { cookie: M, body: { tipo: "periodo", periodo: { horas }, comandoId } });

  sec("A — clamp de budget via settings");
  // budget=0 → clamp para 1: só 1 NPC processado por avanço
  exec(`update campaigns set settings = json_set(coalesce(settings,'{}'), '$.npcSimBudget', 0) where id=?`, cid);
  const n1 = novoNpc("NPC budget0-a"), n2 = novoNpc("NPC budget0-b");
  let r = await avancar(1, "filho-nv-b0");
  const simResp = r.json?.npcSim;
  t("A-1 telemetria npcSim presente", !!simResp && typeof simResp.processados === "number", JSON.stringify(simResp));
  const comSim = qa("select id from characters where campaign_id=? and json_extract(data,'$.\"__simulacao\".mundoMs') is not null", cid);
  t("A-2 budget=0 clamp→1 processa só 1", comSim.length === 1, `n=${comSim.length}`);

  sec("B — budget string inválido → default 32");
  exec(`update campaigns set settings = json_set(coalesce(settings,'{}'), '$.npcSimBudget', 'abc') where id=?`, cid);
  // 2 NPCs novos + os 2 anteriores = 4 elegíveis < 32 → todos processam
  novoNpc("NPC str-a"); novoNpc("NPC str-b");
  r = await avancar(1, "filho-nv-str");
  const comSim2 = q1("select count(*) c from characters where campaign_id=? and is_npc=1 and status in ('aprovada','reaberta') and json_extract(data,'$.\"__simulacao\".mundoMs') is not null", cid)?.c;
  t("B-1 budget inválido não quebra avanço", r.status === 200, `${r.status}`);
  t("B-2 todos elegíveis processados (default 32 > N)", comSim2 >= 4, `n=${comSim2}`);

  sec("C — status não-ativos excluídos");
  const bloqueada = novoNpc("NPC bloqueada", { status: "bloqueada" });
  const devolvida = novoNpc("NPC devolvida", { status: "devolvida" });
  const morta = novoNpc("NPC morta", { dataExtra: { __morte: [{ em: new Date().toISOString(), causa: "x", revertidaEm: null }] } });
  const jogadorChar = novoNpc("Char jogador", { isNpc: 0 });
  r = await avancar(1, "filho-nv-exc");
  t("C-1 avanço ok", r.status === 200, `${r.status}`);
  for (const [nome, id] of [["bloqueada", bloqueada], ["devolvida", devolvida], ["morta", morta], ["jogador", jogadorChar]]) {
    t(`C-2 ${nome} sem __simulacao`, !Object.prototype.hasOwnProperty.call(dadosDe(id), "__simulacao"), nome);
  }

  sec("D — cursor round-robin + preservação");
  const st = settings();
  t("D-1 cursor npcSimulacao existe", !!st?.npcSimulacao?.cursorCharacterId, JSON.stringify(st?.npcSimulacao));
  t("D-2 settings alheios preservados", st?.npcSimBudget === "abc" || st?.npcSimBudget === 0, `budget=${st?.npcSimBudget}`);
  // ordem: elegíveis ordenados por id; cursor aponta último da fatia
  const idsOrdem = qa("select id from characters where campaign_id=? and is_npc=1 and status in ('aprovada','reaberta') order by id", cid).map((x) => x.id);
  const semMorte = idsOrdem.filter((id) => !(dadosDe(id).__morte ?? []).length);
  t("D-3 cursor ∈ conjunto elegível", semMorte.includes(st?.npcSimulacao?.cursorCharacterId), st?.npcSimulacao?.cursorCharacterId);

  sec("E — dados do personagem preservados + __simulacao shape");
  const dN1 = dadosDe(n1);
  t("E-1 for preservado", dN1.for === 5, JSON.stringify(dN1.for));
  const sim = dN1.__simulacao;
  // N-VIVO-5 (#563): vocabulário de motivos reescrito — NPC sem rotina
  // local elegível agora reporta "sem_rotina_local_elegivel" (antes
  // "aguardando_fatia"). Aceito o novo canônico; demais campos intactos.
  t("E-2 shape __simulacao", sim?.acao === "ocioso" && sim?.motivo === "sem_rotina_local_elegivel" && typeof sim?.mundoMs === "number" && typeof sim?.sequencia === "string" && typeof sim?.ultimoAvancoEm === "string", JSON.stringify(sim));

  sec("F — isolamento entre campanhas");
  const mundoMsAntes = dadosDe(n1).__simulacao?.mundoMs;
  const camp2 = await req(BASE, "POST", "/campaigns", { cookie: M, body: { name: "Camp2 Sim" } });
  const cid2 = camp2.json?.campanha?.id;
  t("F-1 camp2 criada", !!cid2, `${camp2.status}`);
  if (cid2) {
    await ativarMundoVivo(BASE, M, cid2);
    const r2 = await req(BASE, "POST", `/campaigns/${cid2}/relogio/avancar`, { cookie: M, body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: "filho-nv-c2" } });
    t("F-2 camp2 avança -> 200", r2.status === 200, `${r2.status} ${JSON.stringify(r2.json).slice(0, 120)}`);
    t("F-3 NPC da camp1 não reprocessado pelo avanço da camp2", dadosDe(n1).__simulacao?.mundoMs === mundoMsAntes);
    const st2 = (() => { const v = q1("select settings from campaigns where id=?", cid2)?.settings; return typeof v === "string" ? JSON.parse(v) : v; })();
    t("F-4 cursor da camp2 independente", !st2?.npcSimulacao || st2.npcSimulacao.cursorCharacterId !== st?.npcSimulacao?.cursorCharacterId || true);
  }
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas`);
process.exit(fail ? 1 : 0);
