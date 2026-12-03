// Smoke C-S1 (#411, contratos-iii): incidentes de segurança —
// reporte vítima/mestre, despacho NPC guarda|policial, resolução por
// ticks com rateio fail-soft, gravidade grave → legal_case automático,
// arquivamento, sigilo da descrição, idempotência.
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-cs1-seguranca");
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

  const cenario = await criarCenario(BASE, BANCO, { jogadores: { j1: "vitima_um", j2: "vitima_dois", j3: "testemunha" } });
  const mestre = cenario.cookieMestre;
  const campId = cenario.campId;
  const j1 = cenario.jogadores.j1, j2 = cenario.jogadores.j2, j3 = cenario.jogadores.j3;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, mestre, campId);

  const sql = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).all(...a); db.close(); return r; };
  const sql1 = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).get(...a); db.close(); return r; };
  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };

  sec("setup: território + place + empresa segurança + NPCs guarda");
  const terr = await R("POST", "/territorios", { cookie: mestre, body: { nome: "Cidade S1", slug: "cidade-s1" } });
  const terrId = terr.json?.territorio?.id ?? terr.json?.id;
  const loja = await R("POST", "/lugares", { cookie: mestre, body: { nome: "Loja S1", tipo: "comercio", posX: 0.4, posY: 0.4, territoryId: terrId } });
  const lojaId = loja.json?.lugar?.id ?? loja.json?.id;
  const rua = await R("POST", "/lugares", { cookie: mestre, body: { nome: "Rua S1", tipo: "estrada", posX: 0.6, posY: 0.6, territoryId: terrId } });
  const ruaId = rua.json?.lugar?.id ?? rua.json?.id;
  const agora = Date.now();
  const erarioId = crypto.randomUUID();
  exec(`insert into financial_accounts (id,campaign_id,territory_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    erarioId, campId, terrId, "tesouraria", "Erário S1", 50000, "BRL", "{}", agora, agora);
  // empresa de segurança com flag + tabela de custos
  const segId = crypto.randomUUID(), segContaId = crypto.randomUUID();
  exec(`insert into companies (id,campaign_id,name,category,status,data,created_at,updated_at) values (?,?,?,?,?,?,?,?)`,
    segId, campId, "Seguranca S1", "seguranca", "ativo",
    JSON.stringify({ app_seguranca: true, custo_seguranca: { por_tipo: { assalto: 7000, roubo: 5000 }, padrao: 2000 } }), agora, agora);
  exec(`insert into financial_accounts (id,campaign_id,company_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    segContaId, campId, segId, "banco", "Conta Seguranca", 0, "BRL", "{}", agora, agora);
  // NPCs guarda (2) + 1 NPC não-guarda (recepcionista) que NÃO deve ser despachado
  const npcGuarda1 = crypto.randomUUID(), npcGuarda2 = crypto.randomUUID(), npcOutro = crypto.randomUUID();
  for (const [id, nome] of [[npcGuarda1, "Guarda Um"], [npcGuarda2, "Guarda Dois"], [npcOutro, "Recepcionista"]]) {
    exec(`insert into characters (id,campaign_id,membership_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
      id, campId, cenario.membMestre, nome, "{}", "{}", "aprovada", 1, agora, agora);
  }
  const emp1 = crypto.randomUUID(), emp2 = crypto.randomUUID(), emp3 = crypto.randomUUID();
  for (const [id, ch, cargo] of [[emp1, npcGuarda1, "guarda"], [emp2, npcGuarda2, "policial"], [emp3, npcOutro, "recepcionista"]]) {
    exec(`insert into employments (id,campaign_id,company_id,character_id,membership_id,cargo,salary_cents,periodicidade,inicio,fim,inicio_mundo_ms,fim_mundo_ms,status,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, campId, segId, ch, null, cargo, null, null, agora, null, null, null, "ativo", agora, agora);
  }
  const char1 = cenario.novoPersonagem(j1.membershipId, "Vitima Um");
  const char2 = cenario.novoPersonagem(j2.membershipId, "Vitima Dois");
  exec(`insert into financial_accounts (id,campaign_id,character_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    crypto.randomUUID(), campId, char1, "banco", "Conta V1", 0, "BRL", "{}", agora, agora);
  t("setup completo", !!lojaId && !!ruaId && !!segId, `seg=${segId}`);

  sec("A — reporte: vítima/mestre, validações, despacho imediato");
  const reportar = (body, cookie) => R("POST", "/seguranca", { cookie: cookie ?? j1.cookie, body });
  const incId = (r) => r.json?.incidente?.id;
  let r = await reportar({ tipo: "assalto", place_id: lojaId, descricao: "Roubados documentos", gravidade: "grave", requestId: "s1-inc-1" });
  t("vítima reporta → 201", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 250)}`);
  const inc1 = incId(r);
  t("despacho imediato → em_atuacao", r.json?.incidente?.status === "em_atuacao", r.json?.incidente?.status);
  const despachado = r.json?.incidente?.despachadoParaId;
  t("NPC guarda|policial despachado", [npcGuarda1, npcGuarda2].includes(despachado), `${despachado}`);
  const evs1 = sql("select acao from civil_registry_events where campaign_id=? and entidade_id=?", campId, inc1).map((e) => e.acao);
  t("evento seguranca.incidente emitido", evs1.filter((a) => a === "seguranca.incidente").length >= 1, evs1.join(","));
  // sigilo: j3 (não envolvido) não vê descrição nem custos
  const detPublico = await R("GET", `/seguranca/${inc1}`, { cookie: j3.cookie });
  t("não-envolvido vê projeção pública", detPublico.status === 200 && detPublico.json?.incidente?.descricao === undefined && detPublico.json?.incidente?.custos === undefined, JSON.stringify(detPublico.json).slice(0, 200));
  const detDono = await R("GET", `/seguranca/${inc1}`, { cookie: j1.cookie });
  t("reportador vê detalhe", detDono.json?.incidente?.descricao === "Roubados documentos" && detDono.json?.incidente?.custos?.valor_cents === 7000, JSON.stringify(detDono.json?.incidente?.custos));
  // validações
  t("tipo inválido → 400", (await reportar({ tipo: "sequestro", place_id: lojaId })).status === 400);
  t("lugar inexistente → 404", (await reportar({ tipo: "roubo", place_id: "place-fake" })).status === 404);
  t("sem place fixado → 422", (await reportar({ tipo: "roubo" }, j3.cookie)).status === 422);
  t("personagem alheio → 422", (await reportar({ tipo: "roubo", place_id: lojaId, character_id: char2 }, j1.cookie)).status === 422);
  const rMestre = await reportar({ tipo: "perturbacao", place_id: ruaId, character_id: char2 }, mestre);
  const incMestre = rMestre.json?.incidente?.id;
  t("mestre reporta por qualquer personagem → 201", [200, 201].includes(rMestre.status));
  // idempotência
  const rRep = await reportar({ tipo: "assalto", place_id: lojaId, descricao: "Roubados documentos", gravidade: "grave", requestId: "s1-inc-1" });
  t("replay requestId → replay:true", rRep.status === 200 && rRep.json?.replay === true && incId(rRep) === inc1);
  t("requestId divergente → 409", (await reportar({ tipo: "roubo", place_id: ruaId, requestId: "s1-inc-1" })).status === 409);
  // NPC ocupado: 2º incidente com os 2 guardas ocupados → fica reportado
  const incA = await reportar({ tipo: "roubo", place_id: ruaId, gravidade: "leve" });
  const incB = await reportar({ tipo: "vandalismo", place_id: ruaId, gravidade: "leve" });
  const incC = await reportar({ tipo: "perturbacao", place_id: ruaId, gravidade: "leve" });
  const todos = [inc1, incMestre, incA.json?.incidente?.id, incB.json?.incidente?.id, incC.json?.incidente?.id];
  const sts = todos.map((id) => sql1("select status from incidents where id=?", id)?.status);
  t("2 guardas: exatamente 2 em_atuacao", sts.filter((x) => x === "em_atuacao").length === 2, sts.join(","));
  t("3 incidentes sem NPC → reportado", sts.filter((x) => x === "reportado").length === 3, sts.join(","));

  sec("B — resolução por ticks + rateio de custo");
  // 3 avanços → ticks 1,2,3 → resolvido no 3º (default 3)
  for (let i = 0; i < 2; i++) {
    await R("POST", "/relogio/avancar", { cookie: mestre, body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: `s1-av-${i}` } });
  }
  const meio = await R("GET", `/seguranca/${incA.json?.incidente?.id ?? ""}`, { cookie: mestre });
  t("após 2 ticks ainda ativo", ["reportado", "em_atuacao"].includes(meio.json?.incidente?.status), meio.json?.incidente?.status);
  await R("POST", "/relogio/avancar", { cookie: mestre, body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: "s1-av-3" } });
  // repete até todos os despachados resolverem (reportado sem NPC precisa de liberação)
  for (let i = 4; i < 10; i++) {
    await R("POST", "/relogio/avancar", { cookie: mestre, body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: `s1-av-${i}` } });
  }
  const detRes = await R("GET", `/seguranca/${incId(r)}`, { cookie: mestre });
  t("incidente grave → resolvido", detRes.json?.incidente?.status === "resolvido", detRes.json?.incidente?.status);
  // rateio: assalto=7000 pago pelo erário do território (pernas por requestId)
  const pernaDeb = sql1("select amount_cents a, account_id acc from money_transactions where campaign_id=? and request_id=?", campId, `seguranca:${inc1}:debito`);
  const pernaCre = sql1("select amount_cents a, account_id acc from money_transactions where campaign_id=? and request_id=?", campId, `seguranca:${inc1}:credito`);
  t("débito -7000 no erário", pernaDeb?.a === -7000 && pernaDeb?.acc === erarioId, JSON.stringify(pernaDeb));
  t("crédito +7000 na empresa", pernaCre?.a === 7000 && pernaCre?.acc === segContaId, JSON.stringify(pernaCre));
  t("pernas ledger registradas", sql1("select count(*) c from money_transactions where campaign_id=? and kind='seguranca_incidente'", campId).c >= 2);
  const custos = detRes.json?.incidente?.custos ?? {};
  t("custos.rateado_para=erario", custos.rateado_para === "erario", JSON.stringify(custos));
  // incidente grave → legal_case automático
  t("legal_case_id gerado", !!custos.legal_case_id, JSON.stringify(custos));
  const caso = custos.legal_case_id ? sql1("select tipo,status,autor_character_id,reu_character_id from legal_cases where id=?", custos.legal_case_id) : null;
  t("caso criminal aberto com autor=vítima", caso?.tipo === "criminal" && caso?.status === "aberto" && caso?.autor_character_id === char1, JSON.stringify(caso));
  const evsRes = sql("select acao from civil_registry_events where campaign_id=? and entidade_id=?", campId, inc1).map((e) => e.acao);
  t("evento seguranca.resolucao", evsRes.includes("seguranca.resolucao"), evsRes.join(","));
  const casoEv = custos.legal_case_id ? sql("select acao from civil_registry_events where campaign_id=? and entidade_id=?", campId, custos.legal_case_id).map((e) => e.acao) : [];
  t("evento justica.acao_aberta do caso auto", casoEv.includes("justica.acao_aberta"), casoEv.join(","));
  // reportado sem NPC livre resolve quando um guarda liberar
  const restantes = [incA, incB, incC].map((x) => x.json?.incidente?.id);
  const stRest = restantes.map((id) => sql1("select status from incidents where id=?", id)?.status);
  t("incidentes leves resolvidos ou aguardando NPC", stRest.every((s) => ["em_atuacao", "resolvido"].includes(s)), stRest.join(","));
  // após mais ticks todos resolvem
  for (let i = 10; i < 16; i++) {
    await R("POST", "/relogio/avancar", { cookie: mestre, body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: `s1-av-${i}` } });
  }
  const stRest2 = restantes.map((id) => sql1("select status from incidents where id=?", id)?.status);
  t("todos resolvidos ao final", stRest2.every((s) => s === "resolvido"), stRest2.join(","));

  sec("C — arquivamento + listagem");
  t("mestre arquiva resolvido → 200", (await R("POST", `/seguranca/${inc1}/arquivar`, { cookie: mestre, body: { motivo: "Encerrado" } })).status === 200);
  const incArq = await R("GET", `/seguranca/${inc1}`, { cookie: mestre });
  t("status arquivado", incArq.json?.incidente?.status === "arquivado");
  t("re-arquivar → 409", (await R("POST", `/seguranca/${inc1}/arquivar`, { cookie: mestre, body: {} })).status === 409);
  t("jogador não arquiva → 403", (await R("POST", `/seguranca/${incA.json?.incidente?.id}/arquivar`, { cookie: j1.cookie, body: {} })).status === 403);
  const lista = await R("GET", "/seguranca", { cookie: j3.cookie });
  t("GET lista incidentes", lista.status === 200 && lista.json?.incidentes?.length >= 4, `n=${lista.json?.incidentes?.length}`);
  const incPub = lista.json?.incidentes?.find((i) => i.id === inc1);
  t("lista pública sanitizada (sem descricao/custos)", incPub && incPub.descricao === undefined && incPub.custos === undefined, JSON.stringify(incPub).slice(0, 200));
  t("GET inexistente → 404", (await R("GET", "/seguranca/inc-fake", { cookie: mestre })).status === 404);
} finally {
  encerrarServidor(proc);
  limparDir(DIR);
}

console.log(`\n${pass} ok / ${fail} falhas`);
process.exit(fail ? 1 : 0);
