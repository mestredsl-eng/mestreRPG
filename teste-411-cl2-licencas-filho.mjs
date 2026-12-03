// TDD FILHO — C-L2 LICENCIAMENTO empresa↔órgão (#411, contrato TG 7361605249)
// Realinhada à superfície real da PR #483: POST/GET /licencas (+/:id,
// /:id/decidir, /:id/revogar), snake_case, resposta {licenca}/{licenca,taxa}.
//
// Pinado V1 (registro+publicação; bloqueio de operação = V2):
// gate pedido = mestre OU gestor company_managers da empresa (escopo
// fechado); status pedida→aprovada|negada→revogada; numero auto
// LIC-xxxxxxxx na aprovação; taxa fail-soft (empresa_sem_conta|
// orgao_sem_conta|saldo_insuficiente → dados.taxa_pendente, nunca 5xx);
// recebedora = tesouraria do território do órgão; publicação no diário
// C-D1; eventos licenca.*; requestId+payloadHash idempotente.
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " =");

const DIR = dirTeste("411-cl2-licencas-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;

let proc;
try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, { jogadores: { jogador1: "jog1", jogador2: "jog2" } });
  const { campId, cookieMestre } = c;
  const j1 = c.jogadores.jogador1;
  const j2 = c.jogadores.jogador2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, cookieMestre, campId);

  const q1 = (sql, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(sql).get(...a); db.close(); return r; };
  const dbW = () => abrirDb(BANCO);
  const temTabela = (tb) => q1("select count(*) c from sqlite_master where type='table' and name=?", tb)?.c > 0;

  sec("setup C-L2: território, órgão, empresas, gestor, contas");
  let r = await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Cid F9l2", slug: "cid-f9l2", tipo: "cidade" } });
  const tCid = r.json?.territorio?.id;
  r = await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Prefeitura F9l2", tipo: "prefeitura", territoryId: tCid } });
  const organId = r.json?.orgao?.id ?? r.json?.id;
  const E = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}/companies${p}`, o);
  const empA = (await E("POST", "/", { cookie: cookieMestre, body: { name: "Industria A F9l2" } })).json?.id;
  const empB = (await E("POST", "/", { cookie: cookieMestre, body: { name: "Industria B F9l2" } })).json?.id;
  // gestor: j1 vinculado à empresa A (company_managers)
  {
    const db = dbW();
    db.prepare("insert into company_managers (id,company_id,campaign_id,membership_id,role,created_at) values (?,?,?,?,?,?)")
      .run(crypto.randomUUID(), empA, campId, j1.membershipId, "gestor", Date.now());
    db.close();
  }
  // tesouraria do território (recebedora da taxa) — financial_accounts SQL
  {
    const db = dbW();
    const cols = db.prepare("select name from pragma_table_info('financial_accounts')").all().map(x => x.name);
    const agora = Date.now();
    // descobre colunas obrigatórias mínimas: id, campaign_id, type, name?, balance_cents, territory_id
    const id = crypto.randomUUID();
    db.prepare(`insert into financial_accounts (id,campaign_id,type,name,balance_cents,territory_id,created_at,updated_at) values (?,?,?,?,?,?,?,?)`)
      .run(id, campId, "tesouraria", "Tesouraria Cid", 0, tCid, agora, agora);
    db.close();
  }
  t("setup completo", !!tCid && !!organId && !!empA && !!empB, `cid=${tCid} org=${organId} A=${empA}`);

  const novaLic = (body, cookie = j1.cookie) => R("POST", "/licencas", { cookie, body });

  sec("L2-1. pedido + gate gestor/escopo + idempotência");
  r = await novaLic({ company_id: empA, organ_id: organId, tipo_licenca: "alvará_funcionamento", dados: { atividade: "padaria" }, requestId: "cl2-lic-001" });
  t("gestor pede licença → 201 pedida", r.status === 201 && r.json?.licenca?.status === "pedida", `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  const licA = r.json?.licenca;
  r = await novaLic({ company_id: empA, organ_id: organId, tipo_licenca: "alvará_funcionamento", dados: { atividade: "padaria" }, requestId: "cl2-lic-001" });
  t("replay requestId → mesmo id", r.status === 200 && r.json?.licenca?.id === licA?.id, `${r.status}`);
  r = await novaLic({ company_id: empA, organ_id: organId, tipo_licenca: "outro", requestId: "cl2-lic-001" });
  t("requestId divergente → 409", r.status === 409, `${r.status}`);
  // j2 não é gestor de A → 403; gestor de A não pede em nome de B
  r = await novaLic({ company_id: empA, tipo_licenca: "x" }, j2.cookie);
  t("jogador sem vínculo → 403", r.status === 403, `${r.status}`);
  r = await novaLic({ company_id: empB, tipo_licenca: "x" }, j1.cookie);
  t("gestor A pede em nome de B → 403", r.status === 403, `${r.status}`);
  // mestre pede por qualquer empresa
  r = await novaLic({ company_id: empB, organ_id: organId, tipo_licenca: "alvará_funcionamento", requestId: "cl2-lic-mestre" }, cookieMestre);
  t("mestre pede por empresa B → 201", r.status === 201, `${r.status}`);
  const licB = r.json?.licenca;
  // órgão inexistente → 404
  r = await novaLic({ company_id: empA, organ_id: "org-inexistente", tipo_licenca: "x" }, cookieMestre);
  t("órgão inexistente → 404", r.status === 404, `${r.status}`);
  // schema strict — campo extra → 400
  r = await novaLic({ company_id: empA, tipo_licenca: "x", hack: 1 });
  t("campo extra strict → 400", r.status === 400, `${r.status}`);
  // lista filtrada
  r = await R("GET", `/licencas?company_id=${empA}&status=pedida`, { cookie: j1.cookie });
  t("GET lista filtro company+status", r.status === 200 && r.json?.licencas?.every(l => l.companyId === empA && l.status === "pedida"), `${r.status} n=${r.json?.licencas?.length}`);

  sec("L2-2. decisão — deferido/indeferido + diário + eventos");
  // indeferir licB com motivo
  r = await R("POST", `/licencas/${licB.id}/decidir`, { cookie: cookieMestre, body: { deferido: false, motivo: "zoneamento proibido" } });
  t("indeferir → 200 negada+motivo", r.status === 200 && r.json?.licenca?.status === "negada" && r.json?.licenca?.motivo === "zoneamento proibido", `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  // dupla decisão → 409
  r = await R("POST", `/licencas/${licB.id}/decidir`, { cookie: cookieMestre, body: { deferido: true } });
  t("dupla decisão → 409", r.status === 409, `${r.status}`);
  // jogador decide → 403
  r = await R("POST", `/licencas/${licA.id}/decidir`, { cookie: j1.cookie, body: { deferido: true } });
  t("jogador decide → 403", r.status === 403, `${r.status}`);
  // aprovar licA com taxa — empresa A ainda sem conta → taxa_pendente
  r = await R("POST", `/licencas/${licA.id}/decidir`, { cookie: cookieMestre, body: { deferido: true, taxa_cents: 15000, validade_mundo_ms: 4_100_000_000_000 } });
  t("aprovar → 200 aprovada+numero LIC-*", r.status === 200 && r.json?.licenca?.status === "aprovada" && /^LIC-/.test(r.json?.licenca?.numero ?? ""), `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  t("taxa fail-soft empresa_sem_conta", r.json?.taxa?.cobrada === false && r.json?.taxa?.motivo === "empresa_sem_conta", JSON.stringify(r.json?.taxa));
  const licA2 = q1("select dados from company_licenses where id=?", licA.id);
  t("dados.taxa_pendente gravado", JSON.stringify(licA2?.dados ?? {}).includes("taxa_pendente"), JSON.stringify(licA2?.dados).slice(0, 140));
  // publicação no diário C-D1
  const entDia = temTabela("gazette_entries") ? q1("select id from gazette_entries where campaign_id=? and ref_id=?", campId, licA.id) : null;
  t("licença publicada no diário (ref company_license)", !!entDia?.id, `ref=${licA.id}`);
  // eventos
  if (temTabela("civil_registry_events")) {
    const ev = q1("select count(*) c from civil_registry_events where campaign_id=? and acao in ('licenca.pedida','licenca.aprovada','licenca.negada')", campId)?.c ?? 0;
    t("eventos licenca.* emitidos", ev >= 4, `n=${ev}`);
  }

  sec("L2-3. taxa cobrada — conta empresa + tesouraria do território");
  // empresa A ganha conta corrente com saldo
  const contaA = (await E("POST", `/${empA}/contas`, { cookie: cookieMestre, body: { type: "corrente", name: "Caixa A", balanceReais: 1000 } })).json?.id;
  t("conta empresa A criada", !!contaA, String(contaA));
  // nova licença p/ empresa A com taxa → agora cobra
  r = await novaLic({ company_id: empA, organ_id: organId, tipo_licenca: "alvará_ampliacao", requestId: "cl2-lic-002" }, cookieMestre);
  const licA3 = r.json?.licenca;
  t("segunda licença pedida", r.status === 201 && licA3?.status === "pedida", `${r.status}`);
  const saldoAntes = q1("select balance_cents b from financial_accounts where id=?", contaA)?.b;
  const tesAntes = q1("select balance_cents b from financial_accounts where territory_id=? and type='tesouraria' and campaign_id=?", tCid, campId)?.b;
  r = await R("POST", `/licencas/${licA3.id}/decidir`, { cookie: cookieMestre, body: { deferido: true, taxa_cents: 8000 } });
  t("aprovar c/ taxa → cobrada", r.status === 200 && r.json?.taxa?.cobrada === true, `${r.status} ${JSON.stringify(r.json?.taxa)}`);
  const saldoDepois = q1("select balance_cents b from financial_accounts where id=?", contaA)?.b;
  const tesDepois = q1("select balance_cents b from financial_accounts where territory_id=? and type='tesouraria' and campaign_id=?", tCid, campId)?.b;
  t("débito empresa 8000 / crédito tesouraria 8000", saldoDepois === saldoAntes - 8000 && tesDepois === (tesAntes ?? 0) + 8000, `emp ${saldoAntes}→${saldoDepois} tes ${tesAntes}→${tesDepois}`);
  const txLic = temTabela("money_transactions") ? q1("select count(*) c from money_transactions where campaign_id=? and kind='licenca_taxa'", campId)?.c ?? 0 : 0;
  t("ledger licenca_taxa registrado", txLic >= 2, `n=${txLic}`);

  sec("L2-4. saldo insuficiente + revogação + isolamento");
  // empresa B: conta com saldo 0 → taxa falha saldo_insuficiente
  const contaB = (await E("POST", `/${empB}/contas`, { cookie: cookieMestre, body: { type: "corrente", name: "Caixa B", balanceReais: 0 } })).json?.id;
  r = await novaLic({ company_id: empB, organ_id: organId, tipo_licenca: "alvará_b", requestId: "cl2-lic-003" }, cookieMestre);
  const licB2 = r.json?.licenca;
  r = await R("POST", `/licencas/${licB2.id}/decidir`, { cookie: cookieMestre, body: { deferido: true, taxa_cents: 5000 } });
  t("taxa saldo insuficiente → cobrada false", r.status === 200 && r.json?.taxa?.cobrada === false && r.json?.taxa?.motivo === "saldo_insuficiente", JSON.stringify(r.json?.taxa));
  // revogar licA3
  r = await R("POST", `/licencas/${licA3.id}/revogar`, { cookie: cookieMestre, body: { motivo: "irregularidade" } });
  t("revogar → 200 revogada", r.status === 200 && q1("select status from company_licenses where id=?", licA3.id)?.status === "revogada", `${r.status}`);
  r = await R("POST", `/licencas/${licA3.id}/revogar`, { cookie: cookieMestre, body: {} });
  t("dupla revogação → 409", r.status === 409, `${r.status}`);
  // GET detalhe p/ jogador envolvido? gestor vê própria empresa
  r = await R("GET", `/licencas/${licA.id}`, { cookie: j1.cookie });
  t("GET detalhe gestor → 200", r.status === 200 && r.json?.licenca?.id === licA.id, `${r.status}`);
  r = await R("GET", `/licencas/${licA.id}`, { cookie: j2.cookie });
  t("GET detalhe não-gestor → 200 ou 403 (projeção)", [200, 403].includes(r.status), `${r.status}`);

} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\nRESULTADO: ${pass} ok / ${fail} falhas`);
process.exit(fail ? 1 : 0);
