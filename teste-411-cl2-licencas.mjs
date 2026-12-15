// Smoke C-L2 (#411, contrato TG 7361605249): licenciamento
// empresa↔órgão — pedido por gestor/mestre, decisão mestre-only,
// taxa fail-soft empresa→tesouraria do território, publicação no
// diário oficial, revogação, vencimento via relógio de mundo,
// idempotência, eventos civis públicos.
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-cl2-licencas");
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

  const cenario = await criarCenario(BASE, BANCO, { jogadores: { j1: "gestor_um", j2: "fora_gestao" } });
  const mestre = cenario.cookieMestre;
  const campId = cenario.campId;
  const j1 = cenario.jogadores.j1, j2 = cenario.jogadores.j2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, mestre, campId);

  const sql = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).all(...a); db.close(); return r; };
  const sql1 = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).get(...a); db.close(); return r; };
  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };

  sec("setup: empresa + contas + órgão + gestor");
  const empresaId = crypto.randomUUID();
  const empresa2Id = crypto.randomUUID(); // sem conta → taxa fail-soft
  const agora = Date.now();
  {
    const db = abrirDb(BANCO);
    const ins = db.prepare("insert into companies (id,campaign_id,name,category,status,data,created_at,updated_at) values (?,?,?,?,?,?,?,?)");
    ins.run(empresaId, campId, "Padaria L2", "comercio", "ativo", "{}", agora, agora);
    ins.run(empresa2Id, campId, "Serralheria L2", "industria", "ativo", "{}", agora, agora);
    db.close();
  }
  const contaEmpresaId = crypto.randomUUID();
  const terr = await R("POST", "/territorios", { cookie: mestre, body: { nome: "Cidade L2", slug: "cidade-l2" } });
  const terrId = terr.json?.territorio?.id ?? terr.json?.id;
  const contaErarioId = crypto.randomUUID();
  exec(`insert into financial_accounts (id,campaign_id,territory_id,company_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)`,
    contaErarioId, campId, terrId, null, "tesouraria", "Erário L2", 0, "BRL", "{}", agora, agora);
  exec(`insert into financial_accounts (id,campaign_id,company_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    contaEmpresaId, campId, empresaId, "banco", "Conta Padaria", 100000, "BRL", "{}", agora, agora);
  const orgao = await R("POST", "/lugares", { cookie: mestre, body: { nome: "Prefeitura L2", tipo: "prefeitura", posX: 0.5, posY: 0.5, territoryId: terrId } });
  const orgaoId = orgao.json?.lugar?.id ?? orgao.json?.id;
  // gestor: j1 vinculado à empresaId
  exec(`insert into company_managers (id,company_id,campaign_id,membership_id,role,created_at) values (?,?,?,?,?,?)`,
    crypto.randomUUID(), empresaId, campId, j1.membershipId, "gestor", agora);
  t("setup completo", !!empresaId && !!orgaoId && !!terrId, `orgao=${orgaoId}`);

  const pedir = (body, cookie) => R("POST", "/licencas", { cookie: cookie ?? mestre, body });
  const licId = (r) => r.json?.licenca?.id ?? r.json?.id;

  sec("A — pedido: gestor/mestre, validações, idempotência");
  let r = await pedir({ company_id: empresaId, organ_id: orgaoId, tipo_licenca: "alvara", dados: { atividade: "padaria" }, requestId: "l2-lic-1" });
  t("mestre pede → 201 pedida", [200, 201].includes(r.status) && r.json?.licenca?.status === "pedida", `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const lic1 = licId(r);
  t("jogador gestor pede → 201", (await pedir({ company_id: empresaId, tipo_licenca: "certidao" }, j1.cookie)).status === 201);
  t("jogador não-gestor → 403", (await pedir({ company_id: empresaId, tipo_licenca: "certidao" }, j2.cookie)).status === 403);
  t("empresa inexistente → 404", (await pedir({ company_id: "emp-fake", tipo_licenca: "x" })).status === 404);
  t("órgão inexistente → 404", (await pedir({ company_id: empresaId, organ_id: "org-fake", tipo_licenca: "x" })).status === 404);
  const rRep = await pedir({ company_id: empresaId, organ_id: orgaoId, tipo_licenca: "alvara", dados: { atividade: "padaria" }, requestId: "l2-lic-1" });
  t("replay requestId → replay:true", rRep.status === 200 && rRep.json?.replay === true && licId(rRep) === lic1);
  t("requestId divergente → 409", (await pedir({ company_id: empresaId, tipo_licenca: "outro", requestId: "l2-lic-1" })).status === 409);
  const evsPed = sql("select acao from civil_registry_events where campaign_id=? and entidade_id=?", campId, lic1).map((e) => e.acao);
  t("evento licenca.pedida", evsPed.includes("licenca.pedida"), evsPed.join(","));

  sec("B — decisão: negativa e aprovação com taxa + diário");
  t("jogador não decide → 403", (await R("POST", `/licencas/${lic1}/decidir`, { cookie: j1.cookie, body: { deferido: true } })).status === 403);
  // lic2: aprovada com taxa
  r = await pedir({ company_id: empresaId, organ_id: orgaoId, tipo_licenca: "alvara", requestId: "l2-lic-2" });
  const lic2 = licId(r);
  r = await R("POST", `/licencas/${lic2}/decidir`, { cookie: mestre, body: { deferido: true, taxa_cents: 500, validade_mundo_ms: Date.now() + 365 * 24 * 3600 * 1000 } });
  t("aprovar → 200 aprovada + numero", r.status === 200 && r.json?.licenca?.status === "aprovada" && !!r.json?.licenca?.numero, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  t("taxa cobrada → taxa.cobrada true", r.json?.taxa?.cobrada === true, JSON.stringify(r.json?.taxa));
  // ledger: empresa -500, erário +500
  const txs = sql("select kind, amount_cents, account_id from money_transactions where campaign_id=? and kind='licenca_taxa' order by created_at", campId);
  t("2 pernas licenca_taxa (500)", txs.length === 2 && txs.every((x) => Math.abs(x.amount_cents) === 500), JSON.stringify(txs));
  const saldos = sql1("select balance_cents from financial_accounts where id=?", contaEmpresaId).balance_cents;
  t("conta empresa debitada 500", saldos === 99500, `saldo=${saldos}`);
  const saldoErario = sql1("select balance_cents from financial_accounts where id=?", contaErarioId).balance_cents;
  t("erário creditado 500", saldoErario === 500, `saldo=${saldoErario}`);
  // diário: entrada ref company_license
  const entries = sql("select tipo, ref_tipo, ref_id, titulo from gazette_entries where campaign_id=? and ref_id=?", campId, lic2);
  t("licença publicada no diário", entries.length >= 1 && entries[0].ref_tipo === "company_license" && entries[0].tipo === "outro", JSON.stringify(entries));
  const evsApr = sql("select acao from civil_registry_events where campaign_id=? and entidade_id=?", campId, lic2).map((e) => e.acao);
  t("evento licenca.aprovada", evsApr.includes("licenca.aprovada"), evsApr.join(","));
  t("re-decidir → 409", (await R("POST", `/licencas/${lic2}/decidir`, { cookie: mestre, body: { deferido: false } })).status === 409);

  sec("C — negativa com motivo");
  r = await pedir({ company_id: empresa2Id, tipo_licenca: "alvara", requestId: "l2-lic-3" });
  const lic3 = licId(r);
  r = await R("POST", `/licencas/${lic3}/decidir`, { cookie: mestre, body: { deferido: false, motivo: "Atividade irregular na zona" } });
  t("indeferir → negada + motivo", r.status === 200 && r.json?.licenca?.status === "negada" && r.json?.licenca?.motivo?.includes("irregular"), JSON.stringify(r.json).slice(0, 200));
  t("negada NÃO publica no diário", sql("select count(*) c from gazette_entries where campaign_id=? and ref_id=?", campId, lic3)[0].c === 0);

  sec("D — taxa fail-soft (empresa sem conta)");
  r = await pedir({ company_id: empresa2Id, organ_id: orgaoId, tipo_licenca: "registro", requestId: "l2-lic-4" });
  const lic4 = licId(r);
  r = await R("POST", `/licencas/${lic4}/decidir`, { cookie: mestre, body: { deferido: true, taxa_cents: 300 } });
  t("aprova mesmo sem conta → taxa.cobrada false", r.status === 200 && r.json?.licenca?.status === "aprovada" && r.json?.taxa?.cobrada === false, JSON.stringify(r.json).slice(0, 250));
  const dadosLic4 = JSON.parse(sql1("select dados from company_licenses where id=?", lic4).dados);
  t("taxa_pendente marcada em dados", dadosLic4?.taxa_pendente?.motivo === "empresa_sem_conta", JSON.stringify(dadosLic4));

  sec("E — revogação e vencimento");
  t("revogar lic2 → revogada", (await R("POST", `/licencas/${lic2}/revogar`, { cookie: mestre, body: { motivo: "Descumprimento" } })).status === 200);
  t("revogar pedida → 409", (await R("POST", `/licencas/${lic1}/revogar`, { cookie: mestre, body: {} })).status === 409);
  t("revogar negada → 409", (await R("POST", `/licencas/${lic3}/revogar`, { cookie: mestre, body: {} })).status === 409);
  t("jogador não revoga → 403", (await R("POST", `/licencas/${lic2}/revogar`, { cookie: j1.cookie, body: {} })).status === 403);
  const evsRev = sql("select acao from civil_registry_events where campaign_id=? and entidade_id=?", campId, lic2).map((e) => e.acao);
  t("evento licenca.revogada", evsRev.includes("licenca.revogada"), evsRev.join(","));

  // Vencimento: lic4 aprovada com validade default (null) — crio uma com validade curta
  r = await pedir({ company_id: empresaId, tipo_licenca: "certidao", requestId: "l2-lic-5" });
  const lic5 = licId(r);
  await R("POST", `/licencas/${lic5}/decidir`, { cookie: mestre, body: { deferido: true, validade_mundo_ms: 1 } });
  await R("POST", "/relogio/avancar", { cookie: mestre, body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: "l2-av-1" } });
  const st5 = sql1("select status from company_licenses where id=?", lic5).status;
  t("licença vencida pelo relógio → vencida", st5 === "vencida", st5);
  const st2 = sql1("select status from company_licenses where id=?", lic2).status;
  t("licença revogada NÃO vira vencida", st2 === "revogada", st2);

  sec("F — listagem e leitura pública");
  const lista = await R("GET", "/licencas?company_id=" + empresaId, { cookie: j1.cookie });
  t("GET lista filtra por empresa", lista.status === 200 && lista.json?.licencas?.length >= 3, `n=${lista.json?.licencas?.length}`);
  const det = await R("GET", `/licencas/${lic2}`, { cookie: j2.cookie });
  t("jogador lê detalhe → 200", det.status === 200 && det.json?.licenca?.status === "revogada");
  t("GET detalhe inexistente → 404", (await R("GET", "/licencas/lic-fake", { cookie: mestre })).status === 404);
  const evsAll = sql("select distinct acao from civil_registry_events where campaign_id=? and entidade='company_license'", campId).map((e) => e.acao).sort();
  t("4 verbos licenca.* emitidos", ["licenca.aprovada", "licenca.negada", "licenca.pedida", "licenca.revogada"].every((a) => evsAll.includes(a)), evsAll.join(","));
} finally {
  encerrarServidor(proc);
  limparDir(DIR);
}

console.log(`\n${pass} ok / ${fail} falhas`);
process.exit(fail ? 1 : 0);
