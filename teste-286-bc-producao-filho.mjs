// TDD FILHO — B+C primitivo unificado de produção (#286, contrato TG
// /tmp/contrato-BC.md): recipes + production_jobs, um motor dois domínios
// (rural/industrial/artesanal). Tempo 100% ms de mundo; inputs consumidos
// atomicamente na criação; conclusão SÓ no hook do relógio; cancel em
// `fila` reembolsa, em `producao` → 409 irreversível (override mestre
// perde inputs com audit). Baseline: falha até o PAI entregar.
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("286-bc-producao-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
const temTabela = (tabela) => {
  const db = abrirDb(BANCO);
  const r = db.prepare("select count(*) c from sqlite_master where type='table' and name=?").get(tabela)?.c;
  db.close();
  return !!r;
};
const DIA = 24 * 60 * 60 * 1000;

let proc;
try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, { jogadores: { jogador1: "jogador_um", jogador2: "jogador_dois" } });
  const { campId, cookieMestre } = c;
  const j1 = c.jogadores.jogador1;
  const j2 = c.jogadores.jogador2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, cookieMestre, campId);

  const charOk = c.novoPersonagem(j1.membershipId, "Produtor J1");

  // templates + estoque do personagem (setup SQL — inventário direto)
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
  const tplTrigo = tpl("Trigo BC", "rural");
  const tplFarinha = tpl("Farinha BC", "rural");
  const tplPao = tpl("Pão BC", "rural");
  const tplFerro = tpl("Minério BC", "industrial");
  const tplBarra = tpl("Barra BC", "industrial");
  item(charOk, tplTrigo, "Trigo BC", 10);
  item(charOk, tplFerro, "Minério BC", 5);

  const estoque = (characterId, nome) => abrirDb(BANCO).prepare("select quantity from inventory_entries where character_id=? and name=?").get(characterId, nome)?.quantity;
  const mundoAgora = async () => (await R("GET", "/relogio", { cookie: cookieMestre })).json?.mundoAgora ?? 0;

  let r;
  sec("setup: receitas rural + industrial (mesmo endpoint)");
  const recRural = await R("POST", "/recipes", { cookie: cookieMestre, body: {
    slug: "pao-caseiro", nome: "Pão Caseiro", domain: "rural",
    inputs: [{ itemTemplateId: tplTrigo, qty: 2 }],
    outputs: [{ itemTemplateId: tplFarinha, qty: 1 }, { itemTemplateId: tplPao, qty: 3 }],
    tempo_mundo_ms: 3600000, empresa_id: null,
  } });
  t("receita rural criada", [200, 201].includes(recRural.status), `${recRural.status} ${JSON.stringify(recRural.json).slice(0, 160)}`);
  const recId = recRural.json?.id ?? recRural.json?.receita?.id;
  const recInd = await R("POST", "/recipes", { cookie: cookieMestre, body: {
    slug: "barra-metal", nome: "Barra de Metal", domain: "industrial",
    inputs: [{ itemTemplateId: tplFerro, qty: 1 }],
    outputs: [{ itemTemplateId: tplBarra, qty: 2 }],
    tempo_mundo_ms: 7200000,
  } });
  t("receita industrial mesmo endpoint → 201", [200, 201].includes(recInd.status), `${recInd.status} ${JSON.stringify(recInd.json).slice(0, 160)}`);
  const recIndId = recInd.json?.id ?? recInd.json?.receita?.id;
  // slug duplicado → 409
  r = await R("POST", "/recipes", { cookie: cookieMestre, body: { slug: "pao-caseiro", nome: "Dup", domain: "rural", inputs: [], outputs: [], tempo_mundo_ms: 1 } });
  t("slug duplicado → 409", r.status === 409, `${r.status}`);
  // domain inválido → 400
  r = await R("POST", "/recipes", { cookie: cookieMestre, body: { slug: "x-bad", nome: "X", domain: "magica", inputs: [], outputs: [], tempo_mundo_ms: 1 } });
  t("domain fora do CHECK → 400", r.status === 400, `${r.status}`);

  sec("B1. criação de job — consumo atômico de inputs");
  r = await R("POST", "/production-jobs", { cookie: j1.cookie, body: {
    recipeId: recId, executorType: "personagem", executorId: charOk,
    requestId: "bc-job-1",
  } });
  t("job criado → 201", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const job1 = r.json?.id ?? r.json?.job?.id;
  t("inputs consumidos atomicamente (trigo 10→8)", estoque(charOk, "Trigo BC") === 8, `qty=${estoque(charOk, "Trigo BC")}`);
  {
    const db = abrirDb(BANCO);
    const j = temTabela("production_jobs")
      ? db.prepare("select status, executor_type, concluido_mundo_ms, iniciado_mundo_ms from production_jobs where id=?").get(job1)
      : null;
    db.close();
    t("status inicial fila|producao", j && ["fila", "producao"].includes(j.status), JSON.stringify(j));
    t("conclui_mundo_ms = inicio + tempo (imutável)", j && typeof j.concluido_mundo_ms === "number" && j.concluido_mundo_ms > j.iniciado_mundo_ms, JSON.stringify(j).slice(0, 160));
  }
  // inputs insuficientes → tudo-ou-nada
  const antesTrigo = estoque(charOk, "Trigo BC");
  r = await R("POST", "/production-jobs", { cookie: j1.cookie, body: {
    recipeId: recId, executorType: "personagem", executorId: charOk, requestId: "bc-job-sem-input",
  } });
  // repete até estoque insuficiente? melhor: receita que exige mais que o resto
  t("segundo job consome de novo (trigo 8→6)", estoque(charOk, "Trigo BC") === 6, `qty=${estoque(charOk, "Trigo BC")}`);
  // receita com input inexistente no inventário → falha sem consumo parcial
  const tplRaro = tpl("Safira BC", "rural");
  const recSemItem = (await R("POST", "/recipes", { cookie: cookieMestre, body: {
    slug: "item-raro", nome: "Item Raro", domain: "artesanal",
    inputs: [{ itemTemplateId: tplRaro, qty: 1 }], outputs: [{ itemTemplateId: tplPao, qty: 1 }], tempo_mundo_ms: 1000,
  } })).json?.id;
  const trigoAntes = estoque(charOk, "Trigo BC");
  r = await R("POST", "/production-jobs", { cookie: j1.cookie, body: { recipeId: recSemItem, executorType: "personagem", executorId: charOk, requestId: "bc-job-fail" } });
  t("input ausente → 4xx", [400, 404, 409, 422].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  t("falha não consome nada (trigo intacto)", estoque(charOk, "Trigo BC") === trigoAntes, `qty=${estoque(charOk, "Trigo BC")}`);

  sec("B2. conclusão só via hook do relógio + evento civil");
  // avança 2h de mundo → job1 (1h) e job2 (1h) concluem
  const m0 = await mundoAgora();
  r = await R("POST", "/relogio/avancar", { cookie: cookieMestre, body: { tipo: "periodo", periodo: { horas: 2 }, comandoId: "bc-av1" } });
  t("avanço 2h aceito", [200, 201].includes(r.status), `${r.status}`);
  {
    const db = abrirDb(BANCO);
    const j1r = temTabela("production_jobs") ? db.prepare("select status from production_jobs where id=?").get(job1) : null;
    const ev = db.prepare("select count(*) c from civil_registry_events where acao='producao.concluida'").get().c;
    const po = estoque(charOk, "Pão BC");
    const fa = estoque(charOk, "Farinha BC");
    db.close();
    t("job concluído no hook", j1r?.status === "concluido", String(j1r?.status));
    t("evento civil producao.concluida", ev >= 1, `ev=${ev}`);
    t("outputs entregues (pão 6 = 2 jobs × 3)", po === 6, `pao=${po}`);
    t("outputs entregues (farinha 2 = 2 jobs × 1)", fa === 2, `farinha=${fa}`);
  }
  // job concluído é imutável: cancelar → 409/4xx
  r = await R("POST", `/production-jobs/${job1}/cancelar`, { cookie: j1.cookie, body: {} });
  t("cancelar job concluído → 4xx", [400, 404, 409].includes(r.status), `${r.status}`);

  sec("B3. cancel — fila reembolsa, producao irreversível, override mestre");
  // novo job (ainda em produção/fila — 1h)
  r = await R("POST", "/production-jobs", { cookie: j1.cookie, body: { recipeId: recId, executorType: "personagem", executorId: charOk, requestId: "bc-job-cancel" } });
  const jobC = r.json?.id ?? r.json?.job?.id;
  const trigoAposJob = estoque(charOk, "Trigo BC");
  r = await R("POST", `/production-jobs/${jobC}/cancelar`, { cookie: j1.cookie, body: {} });
  const stC = (() => { const db = abrirDb(BANCO); const s = temTabela("production_jobs") ? db.prepare("select status from production_jobs where id=?").get(jobC)?.status : null; db.close(); return s; })();
  t("cancel aceito (200/201) ou 409 se já em producao", [200, 201, 409].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  if ([200, 201].includes(r.status)) {
    t("cancel → status cancelado", stC === "cancelado", String(stC));
    t("reembolso: trigo devolvido", estoque(charOk, "Trigo BC") === trigoAposJob + 2, `qty=${estoque(charOk, "Trigo BC")} esperado=${trigoAposJob + 2}`);
  }
  // override mestre em producao → perde inputs
  const ferroAntes = estoque(charOk, "Minério BC");
  r = await R("POST", "/production-jobs", { cookie: j1.cookie, body: { recipeId: recIndId, executorType: "personagem", executorId: charOk, requestId: "bc-job-ind" } });
  const jobInd = r.json?.id ?? r.json?.job?.id;
  t("job industrial criado (minério consumido)", estoque(charOk, "Minério BC") === ferroAntes - 1, `qty=${estoque(charOk, "Minério BC")}`);
  r = await R("POST", `/production-jobs/${jobInd}/cancelar`, { cookie: cookieMestre, body: { forcarMundo: true, motivo: "desistência auditada" } });
  t("override mestre → 200/201", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  if ([200, 201].includes(r.status)) {
    t("override: status cancelado", (() => { const db = abrirDb(BANCO); const s = temTabela("production_jobs") ? db.prepare("select status from production_jobs where id=?").get(jobInd)?.status : null; db.close(); return s === "cancelado"; })(), "");
    t("override: inputs PERDIDOS (sem reembolso)", estoque(charOk, "Minério BC") === ferroAntes - 1, `qty=${estoque(charOk, "Minério BC")}`);
    {
      const db = abrirDb(BANCO);
      const aud = db.prepare("select count(*) c from audit_logs where action like '%producao%' or action like '%production%'").get().c;
      db.close();
      t("override auditado", aud >= 1, `aud=${aud}`);
    }
  }

  sec("B4. idempotência requestId + executor empresa");
  r = await R("POST", "/production-jobs", { cookie: j1.cookie, body: { recipeId: recId, executorType: "personagem", executorId: charOk, requestId: "bc-job-idem" } });
  const jobIdem = r.json?.id ?? r.json?.job?.id;
  const trigoAntesReplay = estoque(charOk, "Trigo BC");
  r = await R("POST", "/production-jobs", { cookie: j1.cookie, body: { recipeId: recId, executorType: "personagem", executorId: charOk, requestId: "bc-job-idem" } });
  t("replay requestId → mesmo job", [200, 201].includes(r.status) && (r.json?.id === jobIdem || r.json?.replay === true), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  t("replay não consome de novo", estoque(charOk, "Trigo BC") === trigoAntesReplay, `qty=${estoque(charOk, "Trigo BC")}`);
  r = await R("POST", "/production-jobs", { cookie: j1.cookie, body: { recipeId: recIndId, executorType: "personagem", executorId: charOk, requestId: "bc-job-idem" } });
  t("requestId divergente → 409", r.status === 409, `${r.status}`);

  // executor empresa: consome/entrega via shopOffers da vitrine
  const E = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}/companies${p}`, o);
  const emp = (await E("POST", "/", { cookie: cookieMestre, body: { name: "Fábrica BC" } })).json?.id;
  const lojaEmp = await R("POST", "/comercio/lojas", { cookie: cookieMestre, body: { name: "Vitrine Fábrica", category: "industria" } });
  const shopEmp = lojaEmp.json?.id;
  await E("PUT", `/${emp}/lojas/${shopEmp}`, { cookie: cookieMestre, body: {} });
  // oferta de insumo na vitrine da empresa (estoque B2B)
  const ofInsumo = await R("POST", `/comercio/lojas/${shopEmp}/ofertas`, { cookie: cookieMestre, body: { name: "Minério BC", priceCents: 50, stockQty: 10, itemTemplateId: tplFerro } });
  const ofProduto = await R("POST", `/comercio/lojas/${shopEmp}/ofertas`, { cookie: cookieMestre, body: { name: "Barra BC", priceCents: 200, stockQty: 0, itemTemplateId: tplBarra } });
  t("vitrine da empresa com insumo+produto", ofInsumo.status === 201 && ofProduto.status === 201, `${ofInsumo.status}/${ofProduto.status}`);
  // receita da empresa
  const recEmp = (await R("POST", "/recipes", { cookie: cookieMestre, body: {
    slug: "barra-empresa", nome: "Barra Empresa", domain: "industrial", empresa_id: emp,
    inputs: [{ itemTemplateId: tplFerro, qty: 1 }], outputs: [{ itemTemplateId: tplBarra, qty: 1 }], tempo_mundo_ms: 1000,
  } })).json?.id;
  r = await R("POST", "/production-jobs", { cookie: cookieMestre, body: { recipeId: recEmp, executorType: "empresa", executorId: emp, requestId: "bc-job-emp" } });
  t("job executor empresa → 201", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  {
    const db = abrirDb(BANCO);
    const estIn = db.prepare("select stock_qty from shop_offers where id=?").get(ofInsumo.json?.id)?.stock_qty;
    db.close();
    t("empresa: insumo consumido da vitrine (10→9)", estIn === 9, `est=${estIn}`);
  }
  // empresa SEM vitrine → 400 empresa_sem_vitrine
  const empSem = (await E("POST", "/", { cookie: cookieMestre, body: { name: "Sem Vitrine BC" } })).json?.id;
  const recSemVitrine = (await R("POST", "/recipes", { cookie: cookieMestre, body: {
    slug: "sem-vitrine", nome: "Sem Vitrine", domain: "industrial", empresa_id: empSem,
    inputs: [{ itemTemplateId: tplFerro, qty: 1 }], outputs: [{ itemTemplateId: tplBarra, qty: 1 }], tempo_mundo_ms: 1000,
  } })).json?.id;
  r = await R("POST", "/production-jobs", { cookie: cookieMestre, body: { recipeId: recSemVitrine, executorType: "empresa", executorId: empSem, requestId: "bc-job-semvitrine" } });
  t("empresa sem vitrine → 400 empresa_sem_vitrine", r.status === 400 && JSON.stringify(r.json).includes("empresa_sem_vitrine"), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);

  sec("B5. gates de autorização — ofertas R$0, cancel alheio, receita envenenada");
  // B5a: output de empresa SEM oferta prévia não pode virar oferta pública a R$0
  const tplNovo = tpl("Peça BC", "industrial");
  const recEmp2 = (await R("POST", "/recipes", { cookie: cookieMestre, body: {
    slug: "peca-empresa", nome: "Peça Empresa", domain: "industrial", empresa_id: emp,
    inputs: [{ itemTemplateId: tplFerro, qty: 1 }], outputs: [{ itemTemplateId: tplNovo, qty: 1 }], tempo_mundo_ms: 1000,
  } })).json?.id;
  r = await R("POST", "/production-jobs", { cookie: cookieMestre, body: { recipeId: recEmp2, executorType: "empresa", executorId: emp, requestId: "bc-job-emp2" } });
  t("job empresa p/ template sem oferta → criado", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  await R("POST", "/relogio/avancar", { cookie: cookieMestre, body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: "bc-av2" } });
  {
    const db = abrirDb(BANCO);
    const of = temTabela("shop_offers") ? db.prepare("select is_active, price_cents from shop_offers where shop_id=? and item_template_id=?").get(shopEmp, tplNovo) : null;
    db.close();
    t("output empresa não vira oferta pública a R$0", !(of && of.is_active === 1 && of.price_cents === 0), JSON.stringify(of));
  }
  // B5b: jogador cancela job em FILA de outro → negado; mestre segue podendo
  const mw = await mundoAgora();
  r = await R("POST", "/production-jobs", { cookie: j1.cookie, body: {
    recipeId: recId, executorType: "personagem", executorId: charOk,
    inicioMundoMs: mw + 3600000, requestId: "bc-job-alvo",
  } });
  const jobAlvo = r.json?.id ?? r.json?.job?.id;
  t("job alvo em fila criado", !!jobAlvo, `${r.status}`);
  r = await R("POST", `/production-jobs/${jobAlvo}/cancelar`, { cookie: j2.cookie, body: {} });
  t("jogador cancela job alheio em fila → negado", [401, 403, 404].includes(r.status), `${r.status}`);
  r = await R("POST", `/production-jobs/${jobAlvo}/cancelar`, { cookie: cookieMestre, body: {} });
  t("mestre cancela job alheio em fila → 2xx", [200, 201].includes(r.status), `${r.status}`);
  // B5c: receita com empresa_id de empresa que o jogador não gerencia → negado
  r = await R("POST", "/recipes", { cookie: j1.cookie, body: {
    slug: "rec-alheia", nome: "Receita Alheia", domain: "rural", empresa_id: emp,
    inputs: [], outputs: [], tempo_mundo_ms: 1000,
  } });
  t("jogador cria receita p/ empresa alheia → negado", [401, 403, 404].includes(r.status), `${r.status}`);

  sec("B6. ordem Dono — POST /recipes exclusivo mestre; leitura ampla");
  // Gate do P1 Dono: criação de receita é exclusiva do Mestre nesta fatia.
  r = await R("POST", "/recipes", { cookie: j1.cookie, body: {
    slug: "rec-jogador-b6", nome: "Receita do Jogador", domain: "rural",
    inputs: [], outputs: [], tempo_mundo_ms: 1000,
  } });
  t("jogador cria receita própria → 403 (só mestre)", r.status === 403, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  r = await R("GET", "/recipes", { cookie: j1.cookie });
  t("jogador lê catálogo de receitas → 200", r.status === 200, `${r.status}`);
  r = await R("POST", "/recipes", { cookie: cookieMestre, body: {
    slug: "rec-mestre-b6", nome: "Receita Mestre B6", domain: "rural",
    inputs: [], outputs: [], tempo_mundo_ms: 1000,
  } });
  t("mestre cria receita → 2xx", [200, 201].includes(r.status), `${r.status}`);

  console.log(`\nRESULTADO: ${pass} ok / ${fail} falhas`);
} finally {
  if (proc) encerrarServidor(proc);
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
