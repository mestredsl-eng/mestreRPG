// Smoke B+C (#286, contrato-BC): primitivo unificado de produção —
// recipes (slug UNIQUE, domain CHECK, empresa_id) + production_jobs
// (consumo atômico NaTx, conclusão SÓ no hook do relógio, cancel
// fila→reembolso / producao→409 / override mestre perde inputs,
// replay requestId, executor empresa via vitrine shopOffers,
// empresa_sem_vitrine, skill check + rendimento_faixa).
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("286-bc-producao");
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

  const cenario = await criarCenario(BASE, BANCO, { jogadores: { j1: "jogador_um", j2: "jogador_dois" } });
  const mestre = cenario.cookieMestre;
  const campId = cenario.campId;
  const j1 = cenario.jogadores.j1, j2 = cenario.jogadores.j2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, mestre, campId);

  const charOk = cenario.novoPersonagem(j1.membershipId, "Produtor BC");
  const charOutro = cenario.novoPersonagem(j2.membershipId, "Outro BC");

  // templates + estoque direto no banco (mesmo padrão da suíte FILHO)
  const tpl = (nome, cat) => {
    const id = crypto.randomUUID();
    const db = abrirDb(BANCO);
    const agora = Date.now();
    db.prepare("insert into item_templates (id,campaign_id,name,category,data,is_active,created_at,updated_at) values (?,?,?,?,?,?,?,?)")
      .run(id, campId, nome, cat, "{}", 1, agora, agora);
    db.close();
    return id;
  };
  const item = (characterId, tplId, nome, qty) => {
    const db = abrirDb(BANCO);
    const agora = Date.now();
    db.prepare("insert into inventory_entries (id,character_id,name,quantity,data,created_at,updated_at) values (?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), characterId, nome, qty, JSON.stringify({ itemTemplateId: tplId }), agora, agora);
    db.close();
  };
  const estoque = (characterId, nome) => abrirDb(BANCO).prepare("select quantity from inventory_entries where character_id=? and name=?").get(characterId, nome)?.quantity;
  const mundo = async () => (await R("GET", "/relogio", { cookie: mestre })).json?.mundoAgora ?? 0;

  const tplTrigo = tpl("Trigo BC", "rural");
  const tplFarinha = tpl("Farinha BC", "rural");
  const tplPao = tpl("Pão BC", "rural");
  const tplFerro = tpl("Minério BC", "industrial");
  const tplBarra = tpl("Barra BC", "industrial");
  item(charOk, tplTrigo, "Trigo BC", 10);
  item(charOk, tplFerro, "Minério BC", 5);

  sec("A — receitas rural + industrial no mesmo endpoint");
  let r = await R("POST", "/recipes", { cookie: mestre, body: {
    slug: "pao-caseiro", nome: "Pão Caseiro", domain: "rural",
    inputs: [{ itemTemplateId: tplTrigo, qty: 2 }],
    outputs: [{ itemTemplateId: tplFarinha, qty: 1 }, { itemTemplateId: tplPao, qty: 3 }],
    tempo_mundo_ms: 3600000, empresa_id: null,
  } });
  t("receita rural 201", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  const recId = r.json?.id ?? r.json?.receita?.id;
  r = await R("POST", "/recipes", { cookie: mestre, body: {
    slug: "barra-metal", nome: "Barra de Metal", domain: "industrial",
    inputs: [{ itemTemplateId: tplFerro, qty: 1 }],
    outputs: [{ itemTemplateId: tplBarra, qty: 2 }],
    tempo_mundo_ms: 7200000,
  } });
  t("receita industrial 201", [200, 201].includes(r.status), `${r.status}`);
  const recIndId = r.json?.id ?? r.json?.receita?.id;
  r = await R("POST", "/recipes", { cookie: mestre, body: { slug: "pao-caseiro", nome: "Dup", domain: "rural", inputs: [], outputs: [{ itemTemplateId: tplPao, qty: 1 }], tempo_mundo_ms: 1 } });
  t("slug duplicado → 409", r.status === 409, `${r.status}`);
  r = await R("POST", "/recipes", { cookie: mestre, body: { slug: "x-bad", nome: "X", domain: "magica", inputs: [], outputs: [{ itemTemplateId: tplPao, qty: 1 }], tempo_mundo_ms: 1 } });
  t("domain inválido → 400", r.status === 400, `${r.status}`);
  // P1 (ordem Dono 7353251975): criação de receita é exclusiva do
  // Mestre nesta fatia — jogador → 403; leitura do catálogo segue ampla.
  r = await R("POST", "/recipes", { cookie: j1.cookie, body: {
    slug: "do-jogador", nome: "Receita J1", domain: "artesanal",
    inputs: [{ itemTemplateId: tplTrigo, qty: 1 }],
    outputs: [{ itemTemplateId: tplPao, qty: 1 }],
    tempo_mundo_ms: 1000,
  } });
  t("jogador cria receita → 403 (só mestre)", r.status === 403, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  r = await R("GET", "/recipes", { cookie: j1.cookie });
  t("jogador lê catálogo de receitas", r.status === 200, `${r.status}`);

  sec("B — jobs: consumo atômico + idempotência + authz");
  const bid = (r) => r.json?.id ?? r.json?.job?.id;
  r = await R("POST", "/production-jobs", { cookie: j1.cookie, body: {
    recipeId: recId, executorType: "personagem", executorId: charOk, requestId: "bc-sm-job-1",
  } });
  t("job criado 201", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const job1 = bid(r);
  t("inputs consumidos (trigo 10→8)", estoque(charOk, "Trigo BC") === 8, `qty=${estoque(charOk, "Trigo BC")}`);
  {
    const db = abrirDb(BANCO);
    const j = db.prepare("select status, executor_type, concluido_mundo_ms, iniciado_mundo_ms from production_jobs where id=?").get(job1);
    db.close();
    t("status inicial fila|producao", j && ["fila", "producao"].includes(j.status), JSON.stringify(j));
    t("concluido = iniciado + tempo", j && j.concluido_mundo_ms === j.iniciado_mundo_ms + 3600000, JSON.stringify(j));
  }
  // jogador NÃO pode produzir com personagem alheio
  r = await R("POST", "/production-jobs", { cookie: j1.cookie, body: {
    recipeId: recId, executorType: "personagem", executorId: charOutro, requestId: "bc-sm-alheio",
  } });
  t("executor alheio → 403", r.status === 403, `${r.status}`);
  // insumo insuficiente → tudo-ou-nada
  const tplRaro = tpl("Safira BC", "rural");
  const recSemItem = (await R("POST", "/recipes", { cookie: mestre, body: {
    slug: "item-raro", nome: "Item Raro", domain: "artesanal",
    inputs: [{ itemTemplateId: tplRaro, qty: 1 }], outputs: [{ itemTemplateId: tplPao, qty: 1 }], tempo_mundo_ms: 1000,
  } })).json?.id;
  const trigoAntes = estoque(charOk, "Trigo BC");
  r = await R("POST", "/production-jobs", { cookie: j1.cookie, body: { recipeId: recSemItem, executorType: "personagem", executorId: charOk, requestId: "bc-sm-fail" } });
  t("input ausente → 4xx", [400, 404, 409, 422].includes(r.status), `${r.status}`);
  t("falha não consome nada", estoque(charOk, "Trigo BC") === trigoAntes);

  sec("C — conclusão SÓ no hook do relógio");
  // job ainda não conclui sem avanço
  {
    const db = abrirDb(BANCO);
    const st = db.prepare("select status from production_jobs where id=?").get(job1)?.status;
    db.close();
    t("sem avanço → ainda ativo", ["fila", "producao"].includes(st), String(st));
  }
  await R("POST", "/relogio/avancar", { cookie: mestre, body: { tipo: "periodo", periodo: { horas: 2 }, comandoId: "bc-sm-av1" } });
  {
    const db = abrirDb(BANCO);
    const st = db.prepare("select status from production_jobs where id=?").get(job1)?.status;
    const ev = db.prepare("select count(*) c from civil_registry_events where acao='producao.concluida'").get().c;
    const po = estoque(charOk, "Pão BC");
    const fa = estoque(charOk, "Farinha BC");
    db.close();
    t("job concluído no hook", st === "concluido", String(st));
    t("evento civil producao.concluida", ev >= 1, `ev=${ev}`);
    t("outputs entregues (pão 3)", po === 3, `pao=${po}`);
    t("outputs entregues (farinha 1)", fa === 1, `farinha=${fa}`);
  }
  r = await R("POST", `/production-jobs/${job1}/cancelar`, { cookie: j1.cookie, body: {} });
  t("cancelar concluído → 4xx", [400, 404, 409].includes(r.status), `${r.status}`);

  sec("D — cancel: fila reembolsa, producao irreversível, override mestre");
  // job agendado no futuro → 'fila' → cancel reembolsa
  const m0 = await mundo();
  r = await R("POST", "/production-jobs", { cookie: j1.cookie, body: {
    recipeId: recId, executorType: "personagem", executorId: charOk,
    inicioMundoMs: m0 + 48 * 3600000, requestId: "bc-sm-fila",
  } });
  const jobFila = bid(r);
  t("job futuro criado", [200, 201].includes(r.status), `${r.status}`);
  {
    const db = abrirDb(BANCO);
    const st = db.prepare("select status from production_jobs where id=?").get(jobFila)?.status;
    db.close();
    t("status fila", st === "fila", String(st));
  }
  const trigoAposFila = estoque(charOk, "Trigo BC");
  r = await R("POST", `/production-jobs/${jobFila}/cancelar`, { cookie: j1.cookie, body: {} });
  t("cancel fila → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  t("reembolso inputs (trigo +2)", estoque(charOk, "Trigo BC") === trigoAposFila + 2, `qty=${estoque(charOk, "Trigo BC")} esp=${trigoAposFila + 2}`);
  // producao sem override → 409; com override mestre → perde inputs
  const ferroAntes = estoque(charOk, "Minério BC");
  r = await R("POST", "/production-jobs", { cookie: j1.cookie, body: { recipeId: recIndId, executorType: "personagem", executorId: charOk, requestId: "bc-sm-ind" } });
  const jobInd = bid(r);
  t("job industrial criado (minério −1)", estoque(charOk, "Minério BC") === ferroAntes - 1, `qty=${estoque(charOk, "Minério BC")}`);
  r = await R("POST", `/production-jobs/${jobInd}/cancelar`, { cookie: j1.cookie, body: {} });
  t("cancel producao sem override → 409", r.status === 409, `${r.status}`);
  r = await R("POST", `/production-jobs/${jobInd}/cancelar`, { cookie: mestre, body: { forcarMundo: true, motivo: "desistência auditada" } });
  t("override mestre → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  t("override: inputs PERDIDOS", estoque(charOk, "Minério BC") === ferroAntes - 1, `qty=${estoque(charOk, "Minério BC")}`);
  {
    const db = abrirDb(BANCO);
    const aud = db.prepare("select count(*) c from audit_logs where action like '%producao%'").get().c;
    db.close();
    t("override auditado", aud >= 1, `aud=${aud}`);
  }

  sec("E — idempotência requestId");
  const bodyIdem = { recipeId: recId, executorType: "personagem", executorId: charOk, requestId: "bc-sm-idem" };
  r = await R("POST", "/production-jobs", { cookie: j1.cookie, body: bodyIdem });
  const jobIdem = bid(r);
  const trigoAntesReplay = estoque(charOk, "Trigo BC");
  r = await R("POST", "/production-jobs", { cookie: j1.cookie, body: bodyIdem });
  t("replay → mesmo job", [200, 201].includes(r.status) && (bid(r) === jobIdem || r.json?.replay === true), `${r.status}`);
  t("replay não consome de novo", estoque(charOk, "Trigo BC") === trigoAntesReplay);
  r = await R("POST", "/production-jobs", { cookie: j1.cookie, body: { ...bodyIdem, recipeId: recIndId } });
  t("requestId divergente → 409", r.status === 409, `${r.status}`);

  sec("F — executor empresa via vitrine + empresa_sem_vitrine");
  const E = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}/companies${p}`, o);
  const emp = (await E("POST", "/", { cookie: mestre, body: { name: "Fábrica BC" } })).json?.id;
  const lojaEmp = await R("POST", "/comercio/lojas", { cookie: mestre, body: { name: "Vitrine Fábrica", category: "industria" } });
  const shopEmp = lojaEmp.json?.id;
  await E("PUT", `/${emp}/lojas/${shopEmp}`, { cookie: mestre, body: {} });
  const ofInsumo = await R("POST", `/comercio/lojas/${shopEmp}/ofertas`, { cookie: mestre, body: { name: "Minério BC", priceCents: 50, stockQty: 10, itemTemplateId: tplFerro } });
  const ofProduto = await R("POST", `/comercio/lojas/${shopEmp}/ofertas`, { cookie: mestre, body: { name: "Barra BC", priceCents: 200, stockQty: 0, itemTemplateId: tplBarra } });
  t("vitrine com insumo+produto", ofInsumo.status === 201 && ofProduto.status === 201, `${ofInsumo.status}/${ofProduto.status} ${JSON.stringify(ofInsumo.json).slice(0, 120)}`);
  const recEmp = (await R("POST", "/recipes", { cookie: mestre, body: {
    slug: "barra-empresa", nome: "Barra Empresa", domain: "industrial", empresa_id: emp,
    inputs: [{ itemTemplateId: tplFerro, qty: 1 }], outputs: [{ itemTemplateId: tplBarra, qty: 1 }], tempo_mundo_ms: 1000,
  } })).json?.id;
  r = await R("POST", "/production-jobs", { cookie: mestre, body: { recipeId: recEmp, executorType: "empresa", executorId: emp, requestId: "bc-sm-emp" } });
  t("job executor empresa → 201", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  {
    const db = abrirDb(BANCO);
    const est = db.prepare("select stock_qty from shop_offers where id=?").get(ofInsumo.json?.id)?.stock_qty;
    db.close();
    t("insumo consumido da vitrine (10→9)", est === 9, `est=${est}`);
  }
  const empSem = (await E("POST", "/", { cookie: mestre, body: { name: "Sem Vitrine BC" } })).json?.id;
  const recSemVitrine = (await R("POST", "/recipes", { cookie: mestre, body: {
    slug: "sem-vitrine", nome: "Sem Vitrine", domain: "industrial", empresa_id: empSem,
    inputs: [{ itemTemplateId: tplFerro, qty: 1 }], outputs: [{ itemTemplateId: tplBarra, qty: 1 }], tempo_mundo_ms: 1000,
  } })).json?.id;
  r = await R("POST", "/production-jobs", { cookie: mestre, body: { recipeId: recSemVitrine, executorType: "empresa", executorId: empSem, requestId: "bc-sm-semvit" } });
  t("empresa sem vitrine → 400 empresa_sem_vitrine", r.status === 400 && JSON.stringify(r.json).includes("empresa_sem_vitrine"), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);

  sec("G — skill check + rendimento_faixa");
  // skill impossível (gd 30, pericia 0) com perda_total → job nasce cancelado, inputs consumidos
  const recSkill = (await R("POST", "/recipes", { cookie: mestre, body: {
    slug: "skill-perda", nome: "Skill Perda", domain: "artesanal",
    inputs: [{ itemTemplateId: tplTrigo, qty: 1 }], outputs: [{ itemTemplateId: tplPao, qty: 1 }],
    tempo_mundo_ms: 1000, skill: { pericia: "alquimia", gd: 30, perda_total: true },
  } })).json?.id;
  const trigoAntesSkill = estoque(charOk, "Trigo BC");
  r = await R("POST", "/production-jobs", { cookie: j1.cookie, body: { recipeId: recSkill, executorType: "personagem", executorId: charOk, requestId: "bc-sm-skill" } });
  const jobSkill = bid(r);
  {
    const db = abrirDb(BANCO);
    const j = db.prepare("select status, skill_result from production_jobs where id=?").get(jobSkill);
    db.close();
    // pode passar ou falhar (d20+0 vs 30 — quase sempre falha, mas não determinístico);
    // assert estrutural: skill_result gravado e status coerente
    t("skill_result gravado", !!j?.skill_result, JSON.stringify(j).slice(0, 160));
    if (j?.skill_result) {
      const sr = JSON.parse(j.skill_result);
      t("skill_result tem rolagem/gd/sucesso", typeof sr.rolagem === "number" && sr.gd === 30 && typeof sr.sucesso === "boolean", JSON.stringify(sr));
      if (!sr.sucesso) t("perda_total → status cancelado", j.status === "cancelado", String(j.status));
    }
  }
  // inputs do skill foram consumidos de qualquer forma
  t("inputs consumidos mesmo com skill", estoque(charOk, "Trigo BC") === trigoAntesSkill - 1, `qty=${estoque(charOk, "Trigo BC")}`);

  sec("H — INTER: cancel alheio em fila + empresa_id sem vínculo + oferta sistema inativa");
  // j2 tenta cancelar o job em fila do j1 → 403
  const m1 = await mundo();
  r = await R("POST", "/production-jobs", { cookie: j1.cookie, body: {
    recipeId: recId, executorType: "personagem", executorId: charOk,
    inicioMundoMs: m1 + 72 * 3600000, requestId: "bc-sm-fila-alheia",
  } });
  const jobFilaAlheio = bid(r);
  t("job fila do j1 criado", [200, 201].includes(r.status), `${r.status}`);
  r = await R("POST", `/production-jobs/${jobFilaAlheio}/cancelar`, { cookie: j2.cookie, body: {} });
  t("j2 cancela fila alheia → 403", r.status === 403, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  {
    const db = abrirDb(BANCO);
    const st = db.prepare("select status from production_jobs where id=?").get(jobFilaAlheio)?.status;
    db.close();
    t("job alheio intacto (não cancelado)", st === "fila", String(st));
  }
  // j1 (titular) cancela a própria fila → ok
  r = await R("POST", `/production-jobs/${jobFilaAlheio}/cancelar`, { cookie: j1.cookie, body: {} });
  t("j1 cancela própria fila → 2xx", [200, 201].includes(r.status), `${r.status}`);
  // receita com empresa_id de empresa que j1 NÃO gerencia → 403
  r = await R("POST", "/recipes", { cookie: j1.cookie, body: {
    slug: "envenenada", nome: "Envenenada", domain: "industrial", empresa_id: emp,
    inputs: [], outputs: [{ itemTemplateId: tplPao, qty: 1 }], tempo_mundo_ms: 1000,
  } });
  t("j1 receita c/ empresa alheia → 403", r.status === 403, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // output de empresa sem oferta prévia → oferta do SISTEMA nasce inativa
  const tplNovo = tpl("Produto Novo BC", "industrial");
  const recProd = (await R("POST", "/recipes", { cookie: mestre, body: {
    slug: "produto-novo", nome: "Produto Novo", domain: "industrial", empresa_id: emp,
    inputs: [{ itemTemplateId: tplFerro, qty: 1 }], outputs: [{ itemTemplateId: tplNovo, qty: 1 }], tempo_mundo_ms: 1000,
  } })).json?.id;
  r = await R("POST", "/production-jobs", { cookie: mestre, body: { recipeId: recProd, executorType: "empresa", executorId: emp, requestId: "bc-sm-novo" } });
  const jobNovo = bid(r);
  t("job p/ produto sem oferta → 201", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  await R("POST", "/relogio/avancar", { cookie: mestre, body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: "bc-sm-av2" } });
  {
    const db = abrirDb(BANCO);
    const of = db.prepare("select is_active, price_cents from shop_offers where item_template_id=? and shop_id=(select id from shops where company_id=?)").get(tplNovo, emp);
    db.close();
    t("oferta de sistema INATIVA (não R$0 pública)", !!of && of.is_active === 0, JSON.stringify(of));
  }

  console.log(`\nRESULTADO: ${pass} ok / ${fail} falhas`);
} finally {
  if (proc) encerrarServidor(proc);
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
