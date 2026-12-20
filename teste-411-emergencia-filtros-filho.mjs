// Sonda FILHO — #612 (fix emergencia: filtrar despachantes inelegíveis).
// Vetores NÃO cobertos pela suíte do PAI (teste-411-cv2-emergencia):
//  A) NPC com morte REVERSA (revertidaEm) volta a ser elegível;
//  B) status 'reaberta' elegível, 'bloqueada'/'rascunho'/'devolvida'
//     inelegíveis; humano (is_npc=0) empregado → inelegível;
//  C) ordem determinística entre elegíveis: mais antigo primeiro,
//     ocupação bloqueia o próximo, fila 'aberto' despacha ao liberar.
import crypto from "node:crypto";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-emerg-filtros-filho");
const BANCO = `${DIR}/teste.db`;
const ARQ = `${DIR}/arq`, BKS = `${DIR}/bks`;

await prepararBanco(BANCO);
const porta = await portaLivre();
const BASE = `http://localhost:${porta}`;
let proc;
try {
  proc = subirServidor(porta, { banco: BANCO, arquivos: ARQ, backups: BKS });
  proc.stderr.on("data", () => {});
  await esperarSaudavel(BASE, proc);

  const cenario = await criarCenario(BASE, BANCO, { jogadores: { j1: "vitima_f" } });
  const mestre = cenario.cookieMestre;
  const campId = cenario.campId;
  const j1 = cenario.jogadores.j1;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, mestre, campId);

  const sql1 = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).get(...a); db.close(); return r; };
  const qa = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).all(...a); db.close(); return r; };
  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };
  const avancar = async (horas, id) => R("POST", "/relogio/avancar", { cookie: mestre, body: { tipo: "periodo", periodo: { horas }, comandoId: id } });

  sec("setup: vítima + operadora + 7 candidatos ordenados por employment.created_at");
  const charV = cenario.novoPersonagem(j1.membershipId, "Vitima FILHO");
  const agora = Date.now();
  const terr = await R("POST", "/territorios", { cookie: mestre, body: { nome: "Distrito FILHO", slug: "distrito-filho" } });
  const terrId = terr.json?.territorio?.id ?? terr.json?.id;
  const lug = await R("POST", "/lugares", { cookie: mestre, body: { nome: "Praca FILHO", tipo: "cidade", posX: 0.5, posY: 0.5, territoryId: terrId } });
  const lugId = lug.json?.lugar?.id ?? lug.json?.id;
  exec("update characters set current_place_id=? where id=?", lugId, charV);
  exec(`insert into inventory_entries (id,character_id,name,quantity,description,category,location,condition,weight,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)`,
    crypto.randomUUID(), charV, "Celular pré-pago", 1, null, "equipamento", "bolso", "novo", 0.18,
    JSON.stringify({ regra: { kind: "item", key: "celular_descartavel" } }), agora, agora);

  const empOp = await R("POST", "/companies", { cookie: mestre, body: {
    name: "Emergencia FILHO",
    data: { app_emergencia: true, custo_emergencia: { por_tipo: { medica: 1000 }, padrao: 1000 } },
  } });
  const empOpId = empOp.json?.id;
  await R("POST", `/companies/${empOpId}/contas`, { cookie: mestre, body: { type: "corrente", name: "Op", balanceReais: 0 } });

  // mais velho → mais novo: bloqueado, rascunho, humano, devolvido,
  // morto-revertido (1º elegível), reaberta, aprovada
  const mk = (nome, { status = "aprovada", isNpc = 1, data = "{}" } = {}) => {
    const id = crypto.randomUUID();
    exec(`insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)`,
      id, campId, cenario.membMestre, null, nome, data, "{}", status, isNpc, agora, agora);
    return id;
  };
  const addEmp = async (charId, empAt) => {
    const adm = await R("POST", `/companies/${empOpId}/employees`, { cookie: mestre, body: { characterId: charId, cargo: "socorrista" } });
    const emp = sql1("select id from employments where company_id=? and character_id=?", empOpId, charId);
    if (emp?.id) exec("update employments set created_at=? where id=?", empAt, emp.id);
    return adm.status;
  };

  const ids = {
    bloqueado: mk("Bloqueado FILHO", { status: "bloqueada" }),
    rascunho: mk("Rascunho FILHO", { status: "rascunho" }),
    humano: mk("Humano FILHO", { isNpc: 0 }),
    devolvido: mk("Devolvido FILHO", { status: "devolvida" }),
    mortoRev: mk("MortoRevertido FILHO", { data: JSON.stringify({ __morte: [{ em: new Date(agora - 90000).toISOString(), causa: "revivido", revertidaEm: new Date(agora - 80000).toISOString() }] }) }),
    reaberta: mk("Reaberta FILHO", { status: "reaberta" }),
    aprovada: mk("Aprovada FILHO", { status: "aprovada" }),
  };
  const ordem = [["bloqueado", -70000], ["rascunho", -60000], ["humano", -50000], ["devolvido", -40000], ["mortoRev", -30000], ["reaberta", -20000], ["aprovada", -10000]];
  const sts = [];
  for (const [k, at] of ordem) sts.push(await addEmp(ids[k], agora + at));
  t("setup: 7 empregados admitidos", sts.every((s) => s < 300), sts.join(","));

  const novoChamado = (requestId) => R("POST", "/emergencias", { cookie: j1.cookie, body: { tipo: "medica", descricao: "FILHO", cobrar_cidadao: false, requestId } });
  const inelegiveis = new Set([ids.bloqueado, ids.rascunho, ids.humano, ids.devolvido]);

  sec("A — 3 chamados despacham nos 3 elegíveis em ordem (pulando 4 inelegíveis)");
  const calls = [];
  for (const [i, esperado] of [[1, "mortoRev"], [2, "reaberta"], [3, "aprovada"]]) {
    const r = await novoChamado(`filho-em-${i}`);
    const ch = r.json?.chamada;
    calls.push(ch?.id);
    t(`call${i} → ${esperado}`, ch?.status === "despachado" && ch?.despachadoParaId === ids[esperado],
      `status=${ch?.status} veio=${ch?.despachadoParaId} esperado=${ids[esperado]} resp=${JSON.stringify(r.json).slice(0, 160)}`);
  }

  sec("B — 4º chamado fica aberto (todos elegíveis ocupados)");
  const r4 = await novoChamado("filho-em-4");
  const call4 = r4.json?.chamada?.id ?? r4.json?.id;
  t("call4 status aberto sem despachadoParaId", r4.json?.chamada?.status === "aberto" && !r4.json?.chamada?.despachadoParaId,
    JSON.stringify(r4.json?.chamada).slice(0, 200));

  sec("C — ticks resolvem call1 e call4 herda o NPC liberado mais antigo");
  for (let i = 0; i < 3; i++) await avancar(1, `filho-tick-${i}`);
  const call4Db = sql1("select status, despachado_para_id from emergency_calls where id=?", call4);
  t("call4 despachada após liberação", ["despachado", "em_campo"].includes(call4Db?.status), JSON.stringify(call4Db));
  t("call4 → morto-revertido (elegível mais antigo liberado)", call4Db?.despachado_para_id === ids.mortoRev,
    `veio=${call4Db?.despachado_para_id} esperado=${ids.mortoRev}`);

  sec("D — auditoria: nenhum inelegível jamais despachado");
  const todos = qa(`select despachado_para_id from emergency_calls where campaign_id=? and despachado_para_id is not null`, campId);
  const viol = todos.filter((x) => inelegiveis.has(x.despachado_para_id));
  t("zero violações de elegibilidade", viol.length === 0, `${viol.length} violações`);
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n${pass} ok / ${fail} falhas`);
process.exit(fail ? 1 : 0);
