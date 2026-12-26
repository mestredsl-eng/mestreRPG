// Sonda de regressão C-V2 — PR #612 (elegibilidade do despachante).
// Vetores cobertos:
//  A) NPC com morte revertida (revertidaEm) volta a ser elegível;
//  B) ficha reaberta é elegível; bloqueada/rascunho/devolvida e humano não são;
//  C) ordenação determinística, ocupação exclusiva e fila aberta após liberação.
// Todo o cenário roda em SQLite temporário; nunca usa o banco de uma campanha real.
import crypto from "node:crypto";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => {
  if (c) { pass++; console.log("  ok", n); }
  else { fail++; console.log("  FALHOU", n, extra); }
};
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("612-cv2-emergencia-elegibilidade");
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

  const cenario = await criarCenario(BASE, BANCO, { jogadores: { j1: "vitima_cv2_filtros" } });
  const mestre = cenario.cookieMestre;
  const campId = cenario.campId;
  const j1 = cenario.jogadores.j1;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, mestre, campId);

  const sql1 = (q, ...a) => {
    const db = abrirDb(BANCO);
    try { return db.prepare(q).get(...a); } finally { db.close(); }
  };
  const qa = (q, ...a) => {
    const db = abrirDb(BANCO);
    try { return db.prepare(q).all(...a); } finally { db.close(); }
  };
  const exec = (q, ...a) => {
    const db = abrirDb(BANCO);
    try { return db.prepare(q).run(...a); } finally { db.close(); }
  };
  const avancar = async (horas, id) =>
    R("POST", "/relogio/avancar", {
      cookie: mestre,
      body: { tipo: "periodo", periodo: { horas }, comandoId: id },
    });

  sec("setup: vítima + operadora + sete candidatos em ordem controlada");
  const charV = cenario.novoPersonagem(j1.membershipId, "Vitima CV2 filtros");
  const agora = Date.now();
  const terr = await R("POST", "/territorios", {
    cookie: mestre, body: { nome: "Distrito CV2 filtros", slug: "distrito-cv2-filtros" },
  });
  const terrId = terr.json?.territorio?.id ?? terr.json?.id;
  const lug = await R("POST", "/lugares", {
    cookie: mestre,
    body: { nome: "Praca CV2 filtros", tipo: "cidade", posX: 0.5, posY: 0.5, territoryId: terrId },
  });
  const lugId = lug.json?.lugar?.id ?? lug.json?.id;
  t("território e lugar criados", !!terrId && !!lugId, JSON.stringify({ terr: terr.status, lug: lug.status }));
  exec("update characters set current_place_id=? where id=?", lugId, charV);
  exec(
    "insert into inventory_entries (id,character_id,name,quantity,description,category,location,condition,weight,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)",
    crypto.randomUUID(), charV, "Celular pré-pago", 1, null, "equipamento", "bolso", "novo", 0.18,
    JSON.stringify({ regra: { kind: "item", key: "celular_descartavel" } }), agora, agora,
  );

  const empOp = await R("POST", "/companies", {
    cookie: mestre,
    body: {
      name: "Emergencia CV2 filtros",
      data: { app_emergencia: true, custo_emergencia: { por_tipo: { medica: 1000 }, padrao: 1000 } },
    },
  });
  const empOpId = empOp.json?.id;
  const conta = empOpId ? await R("POST", `/companies/${empOpId}/contas`, {
    cookie: mestre, body: { type: "corrente", name: "Operacao CV2 filtros", balanceReais: 0 },
  }) : { status: 0 };
  t("operadora e conta configuradas", !!empOpId && conta.status < 300, `empresa=${empOp.status} conta=${conta.status}`);

  const mk = (nome, { status = "aprovada", isNpc = 1, data = "{}" } = {}) => {
    const id = crypto.randomUUID();
    exec(
      "insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)",
      id, campId, cenario.membMestre, null, nome, data, "{}", status, isNpc, agora, agora,
    );
    return id;
  };
  const addEmp = async (charId, empAt) => {
    const adm = await R("POST", `/companies/${empOpId}/employees`, {
      cookie: mestre, body: { characterId: charId, cargo: "socorrista" },
    });
    const emp = sql1("select id from employments where company_id=? and character_id=?", empOpId, charId);
    if (emp?.id) exec("update employments set created_at=? where id=?", empAt, emp.id);
    return { status: adm.status, employmentId: emp?.id ?? null };
  };

  // Antigos primeiro: quatro inválidos, seguidos de três elegíveis.
  const ids = {
    bloqueada: mk("Ficha bloqueada", { status: "bloqueada" }),
    rascunho: mk("Ficha rascunho", { status: "rascunho" }),
    humano: mk("Funcionário humano", { isNpc: 0 }),
    devolvida: mk("Ficha devolvida", { status: "devolvida" }),
    morteRevertida: mk("NPC com morte revertida", {
      data: JSON.stringify({
        __morte: [{
          em: new Date(agora - 90000).toISOString(),
          causa: "morte do cenário",
          revertidaEm: new Date(agora - 80000).toISOString(),
        }],
      }),
    }),
    reaberta: mk("Ficha reaberta", { status: "reaberta" }),
    aprovada: mk("Ficha aprovada", { status: "aprovada" }),
  };
  const ordem = [
    ["bloqueada", -70000],
    ["rascunho", -60000],
    ["humano", -50000],
    ["devolvida", -40000],
    ["morteRevertida", -30000],
    ["reaberta", -20000],
    ["aprovada", -10000],
  ];
  const admiss = [];
  for (const [k, delta] of ordem) admiss.push(await addEmp(ids[k], agora + delta));
  t(
    "sete vínculos de emprego criados",
    admiss.every((x) => x.status < 300 && x.employmentId),
    JSON.stringify(admiss),
  );

  const novoChamado = (requestId) => R("POST", "/emergencias", {
    cookie: j1.cookie,
    body: { tipo: "medica", descricao: "Teste de elegibilidade CV2", cobrar_cidadao: false, requestId },
  });
  const inelegiveis = new Set([ids.bloqueada, ids.rascunho, ids.humano, ids.devolvida]);

  sec("A — chamados escolhem os três elegíveis na ordem determinística");
  const chamadas = [];
  for (const [i, esperado] of [[1, "morteRevertida"], [2, "reaberta"], [3, "aprovada"]]) {
    const r = await novoChamado(`cv2-filtros-${i}`);
    const ch = r.json?.chamada;
    chamadas.push(ch?.id);
    t(
      `chamado ${i} → ${esperado}`,
      ch?.status === "despachado" && ch?.despachadoParaId === ids[esperado],
      `status=${ch?.status}; atribuído=${ch?.despachadoParaId}; esperado=${ids[esperado]}; HTTP=${r.status}`,
    );
  }

  sec("B — quarto chamado aguarda todos os elegíveis ocupados");
  const r4 = await novoChamado("cv2-filtros-4");
  const call4 = r4.json?.chamada?.id ?? r4.json?.id;
  t(
    "quarto chamado permanece aberto sem despachante",
    r4.json?.chamada?.status === "aberto" && !r4.json?.chamada?.despachadoParaId,
    JSON.stringify(r4.json?.chamada),
  );

  sec("C — após liberar o primeiro NPC, a fila o reutiliza");
  for (let i = 1; i <= 3; i++) {
    const av = await avancar(1, `cv2-filtros-tick-${i}`);
    t(`tick ${i} aceito`, av.status === 200, `HTTP=${av.status}`);
  }
  const call4Db = sql1("select status, despachado_para_id from emergency_calls where id=?", call4);
  t(
    "quarto chamado é despachado após liberação",
    ["despachado", "em_campo"].includes(call4Db?.status),
    JSON.stringify(call4Db),
  );
  t(
    "quarto chamado recebe o NPC elegível mais antigo liberado",
    call4Db?.despachado_para_id === ids.morteRevertida,
    `atribuído=${call4Db?.despachado_para_id}; esperado=${ids.morteRevertida}`,
  );

  sec("D — nenhum candidato inelegível foi despachado");
  const todos = qa(
    "select despachado_para_id from emergency_calls where campaign_id=? and despachado_para_id is not null",
    campId,
  );
  const violacoes = todos.filter((x) => inelegiveis.has(x.despachado_para_id));
  t("zero violações de elegibilidade", violacoes.length === 0, `${violacoes.length} violações`);
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n${pass} ok / ${fail} falhas`);
process.exit(fail ? 1 : 0);
