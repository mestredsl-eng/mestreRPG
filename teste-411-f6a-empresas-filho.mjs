// TDD FILHO — F6a Empresas do setor privado (#411, GO Dono 7289393257,
// contrato TG 7289170282). Vetores independentes: mestre-only, CRUD,
// lojas 1:N (409 loja_ja_proprietaria), titular financeiro único
// (characterId|shopId|companyId), transferência duas pernas no mesmo tx
// com requestId :out/:in, centavos, replay idempotente, cross-campaign
// 404, extinção lógica preservando histórico, backup/restore round-trip.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, sessao, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-f6a-empresas-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;

try {
  await prepararBanco(BANCO);
  const proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO);
  const { campId, cookieMestre, jogadores } = c;
  const j1 = jogadores.jogador1;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  const camp2 = await req(BASE, "POST", "/campaigns", { cookie: cookieMestre, body: { name: "Camp F6a B" } });
  const camp2Id = camp2.json?.campanha?.id;
  const R2 = (m, p, o = {}) => req(BASE, m, `/campaigns/${camp2Id}${p}`, { cookie: cookieMestre, ...o });

  let r;

  sec("A. Permissões — F6a é mestre-only");
  r = await R("POST", "/companies", { cookie: j1.cookie, body: { name: "Mercadinho do Zé" } });
  t("jogador cria empresa → 403", r.status === 403, String(r.status));
  r = await R("GET", "/companies", { cookie: j1.cookie });
  t("jogador lista empresas → 403", r.status === 403, String(r.status));
  r = await req(BASE, "POST", `/campaigns/${campId}/companies`, { body: { name: "Sem sessão" } });
  t("sem sessão → 401/403", [401, 403].includes(r.status), String(r.status));

  sec("B. CRUD empresa — criar/ler/editar");
  r = await R("POST", "/companies", { cookie: cookieMestre, body: { name: "Padaria Pão Quente", category: "alimentacao", description: "Padaria do centro" } });
  t("mestre cria empresa → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  const empId = r.json?.id ?? r.json?.empresa?.id;
  t("empresa retorna id", !!empId);
  r = await R("GET", "/companies", { cookie: cookieMestre });
  t("lista contém a empresa", (r.json?.empresas ?? []).some((e) => e.id === empId));
  r = await R("GET", `/companies/${empId}`, { cookie: cookieMestre });
  t("detalhe empresa → 200", r.status === 200, String(r.status));
  r = await R("PATCH", `/companies/${empId}`, { cookie: cookieMestre, body: { name: "Padaria Pão Quente LTDA" } });
  t("editar nome → 200", r.status === 200, String(r.status));
  r = await R("POST", "/companies", { cookie: cookieMestre, body: {} });
  t("criar sem nome → 400", r.status === 400, String(r.status));

  sec("C. Lojas 1:N — associação e titularidade única");
  // cria duas lojas via API de comércio (rota existente)
  r = await R("POST", "/comercio/lojas", { cookie: cookieMestre, body: { name: "Loja A F6a", category: "mercearia" } });
  const lojaA = r.json?.id;
  r = await R("POST", "/comercio/lojas", { cookie: cookieMestre, body: { name: "Loja B F6a", category: "mercearia" } });
  const lojaB = r.json?.id;
  t("duas lojas criadas", !!lojaA && !!lojaB, `A=${lojaA} B=${lojaB}`);
  if (lojaA && lojaB) {
    r = await R("PUT", `/companies/${empId}/lojas/${lojaA}`, { cookie: cookieMestre });
    t("associa loja A → 200", r.status === 200, String(r.status));
    r = await R("PUT", `/companies/${empId}/lojas/${lojaA}`, { cookie: cookieMestre });
    t("re-associa mesma loja → replay 200", r.status === 200, String(r.status));
    r = await R("PUT", `/companies/${empId}/lojas/${lojaB}`, { cookie: cookieMestre });
    t("associa loja B → 200 (1:N)", r.status === 200, String(r.status));
    r = await R("GET", `/companies/${empId}`, { cookie: cookieMestre });
    t("detalhe lista 2 lojas", (r.json?.lojas ?? []).length === 2, `n=${(r.json?.lojas ?? []).length}`);
    // segunda empresa tenta roubar loja A → 409
    r = await R("POST", "/companies", { cookie: cookieMestre, body: { name: "Concorrente F6a" } });
    const emp2 = r.json?.id;
    if (emp2) {
      r = await R("PUT", `/companies/${emp2}/lojas/${lojaA}`, { cookie: cookieMestre });
      t("loja já proprietária → 409 loja_ja_proprietaria", r.status === 409, String(r.status));
      // desassocia e re-associa na empresa 2
      r = await R("DELETE", `/companies/${empId}/lojas/${lojaA}`, { cookie: cookieMestre });
      t("desassocia loja A → 200", r.status === 200, String(r.status));
      r = await R("PUT", `/companies/${emp2}/lojas/${lojaA}`, { cookie: cookieMestre });
      t("após desassociar, empresa 2 assume loja A → 200", r.status === 200, String(r.status));
    }
  }

  sec("D. Contas — titular único + saldo em centavos");
  r = await R("POST", `/companies/${empId}/contas`, { cookie: cookieMestre, body: { type: "corrente", name: "Conta Padaria", balanceReais: 1500.5 } });
  t("cria conta empresa → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  const contaEmp = r.json?.id;
  // invariante titular único no banco
  {
    const db = abrirDb(BANCO);
    const row = db.prepare("select character_id, shop_id, company_id from financial_accounts where id=?").get(contaEmp);
    db.close();
    const titulares = [row?.character_id, row?.shop_id, row?.company_id].filter((x) => x !== null && x !== undefined).length;
    t("conta empresa: exatamente 1 titular (companyId)", titulares === 1 && row?.company_id === empId, JSON.stringify(row));
  }
  // conta de personagem via SQL (fixture do outro titular)
  const charJ1 = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Cidadao F6a" } })).json?.personagem?.id;
  let contaChar;
  {
    const db = abrirDb(BANCO);
    contaChar = crypto.randomUUID();
    const agora = Date.now();
    db.prepare(`insert into financial_accounts (id, character_id, shop_id, company_id, campaign_id, type, name, currency, balance_cents, data, created_at, updated_at)
      values (?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(contaChar, charJ1, null, null, campId, "corrente", "Conta Cidadao", "BRL", 100000, "{}", agora, agora);
    db.close();
  }
  {
    const db = abrirDb(BANCO);
    const row = db.prepare("select character_id, shop_id, company_id from financial_accounts where id=?").get(contaChar);
    db.close();
    const titulares = [row?.character_id, row?.shop_id, row?.company_id].filter((x) => x !== null && x !== undefined).length;
    t("conta personagem: exatamente 1 titular (characterId)", titulares === 1 && row?.character_id === charJ1);
  }

  sec("E. Transferência — duas pernas, requestId, centavos, replay");
  const reqId = crypto.randomUUID();
  r = await R("POST", `/companies/${empId}/financeiro/transferir`, {
    cookie: cookieMestre,
    body: { origemAccountId: contaEmp, destinoAccountId: contaChar, valor: 250.75, descricao: "Fatia F6a", requestId: reqId },
  });
  t("transferência empresa→personagem → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  {
    const db = abrirDb(BANCO);
    const pernas = db.prepare("select request_id, amount_cents, company_id, character_id from money_transactions where request_id like ? order by request_id").all(`${reqId}:%`);
    db.close();
    t("duas pernas :out/:in no mesmo requestId", pernas.length === 2 && pernas.some((p) => p.request_id === `${reqId}:out`) && pernas.some((p) => p.request_id === `${reqId}:in`), JSON.stringify(pernas));
    const soma = pernas.reduce((s, p) => s + p.amount_cents, 0);
    t("pernas se anulam em centavos (25075)", soma === 0, `soma=${soma}`);
  }
  {
    const db = abrirDb(BANCO);
    const bEmp = db.prepare("select balance_cents from financial_accounts where id=?").get(contaEmp).balance_cents;
    const bChar = db.prepare("select balance_cents from financial_accounts where id=?").get(contaChar).balance_cents;
    db.close();
    // empresa tinha 150050 cents; -25075 → 124975; personagem 100000 + 25075 → 125075
    t("saldos em centavos corretos", bEmp === 124975 && bChar === 125075, `emp=${bEmp} char=${bChar}`);
  }
  // replay mesmo requestId → 409 duplicado, saldo intacto
  r = await R("POST", `/companies/${empId}/financeiro/transferir`, {
    cookie: cookieMestre,
    body: { origemAccountId: contaEmp, destinoAccountId: contaChar, valor: 250.75, requestId: reqId },
  });
  t("replay requestId → 409 duplicado", r.status === 409, String(r.status));
  {
    const db = abrirDb(BANCO);
    const bEmp = db.prepare("select balance_cents from financial_accounts where id=?").get(contaEmp).balance_cents;
    db.close();
    t("saldo intacto após replay", bEmp === 124975, `emp=${bEmp}`);
  }
  // origem=destino → 400
  r = await R("POST", `/companies/${empId}/financeiro/transferir`, {
    cookie: cookieMestre,
    body: { origemAccountId: contaEmp, destinoAccountId: contaEmp, valor: 1, requestId: crypto.randomUUID() },
  });
  t("origem=destino → 4xx", r.status >= 400 && r.status < 500, String(r.status));
  // transferência que NÃO envolve conta da empresa → 400
  r = await R("POST", `/companies/${empId}/financeiro/transferir`, {
    cookie: cookieMestre,
    body: { origemAccountId: contaChar, destinoAccountId: contaChar, valor: 1, requestId: crypto.randomUUID() },
  });
  t("sem perna da empresa → 4xx", r.status >= 400 && r.status < 500, String(r.status));

  sec("F. Cross-campaign — isolamento 404");
  if (camp2Id) {
    r = await R2("GET", `/companies/${empId}`, {});
    t("empresa da campanha A via campanha B → 404", r.status === 404, String(r.status));
    r = await R2("POST", `/companies/${empId}/contas`, { body: { type: "corrente", name: "Invasao" } });
    t("criar conta via campanha B → 404", r.status === 404, String(r.status));
    r = await R2("POST", `/companies/${empId}/financeiro/transferir`, {
      body: { origemAccountId: contaEmp, destinoAccountId: contaChar, valor: 1, requestId: crypto.randomUUID() },
    });
    t("transferência via campanha B → 404", r.status === 404, String(r.status));
    // conta de outra campanha como perna → bloqueio
    const db = abrirDb(BANCO);
    const contaCamp2 = crypto.randomUUID();
    const agora = Date.now();
    db.prepare(`insert into financial_accounts (id, character_id, shop_id, company_id, campaign_id, type, name, currency, balance_cents, data, created_at, updated_at)
      values (?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(contaCamp2, charJ1, null, null, camp2Id, "corrente", "Conta Camp2", "BRL", 0, "{}", agora, agora);
    db.close();
    r = await R("POST", `/companies/${empId}/financeiro/transferir`, {
      cookie: cookieMestre,
      body: { origemAccountId: contaEmp, destinoAccountId: contaCamp2, valor: 1, requestId: crypto.randomUUID() },
    });
    t("transferência p/ conta de outra campanha → 4xx", r.status >= 400 && r.status < 500, String(r.status));
  }

  sec("G. Extinção lógica — preserva histórico, bloqueia novas obrigações");
  r = await R("PATCH", `/companies/${empId}`, { cookie: cookieMestre, body: { status: "extinto" } });
  t("extingue empresa → 200", r.status === 200, String(r.status));
  r = await R("POST", `/companies/${empId}/contas`, { cookie: cookieMestre, body: { type: "corrente", name: "Conta Tardia" } });
  t("conta em empresa extinta → 409", r.status === 409, String(r.status));
  if (lojaB) {
    r = await R("PUT", `/companies/${empId}/lojas/${lojaB}`, { cookie: cookieMestre });
    t("associar loja em empresa extinta → 409", r.status === 409, String(r.status));
  }
  r = await R("POST", `/companies/${empId}/financeiro/transferir`, {
    cookie: cookieMestre,
    body: { origemAccountId: contaEmp, destinoAccountId: contaChar, valor: 1, requestId: crypto.randomUUID() },
  });
  t("transferência em empresa extinta → 409", r.status === 409, String(r.status));
  r = await R("GET", `/companies/${empId}/financeiro/resumo`, { cookie: cookieMestre });
  t("resumo legível após extinção → 200", r.status === 200, String(r.status));
  {
    const db = abrirDb(BANCO);
    const hist = db.prepare("select count(*) n from money_transactions where company_id=?").get(empId).n;
    const contaExiste = db.prepare("select count(*) n from financial_accounts where company_id=?").get(empId).n;
    db.close();
    t("histórico preservado (transações+conta)", hist >= 2 && contaExiste >= 1, `tx=${hist} contas=${contaExiste}`);
  }

  sec("H. Backup/restore — round-trip + FKs");
  {
    const { mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const dest = join(mkdtempSync(join(tmpdir(), "f6a-bkp-")), "restore.db");
    const srcDb = abrirDb(BANCO);
    await srcDb.backup(dest);
    srcDb.close();
    const dst = abrirDb(dest);
    const nEmp = dst.prepare("select count(*) n from companies where id=?").get(empId).n;
    const nConta = dst.prepare("select count(*) n from financial_accounts where company_id=?").get(empId).n;
    const fk = dst.prepare("pragma foreign_key_check").all();
    const orfaos = dst.prepare("select count(*) n from financial_accounts fa left join companies co on co.id = fa.company_id where fa.company_id is not null and co.id is null").get().n;
    dst.close();
    t("restore: empresa round-trip", nEmp === 1);
    t("restore: contas da empresa round-trip", nConta >= 1, `n=${nConta}`);
    t("restore: foreign_key_check limpo", fk.length === 0, JSON.stringify(fk.slice(0, 3)));
    t("restore: zero contas órfãs de empresa", orfaos === 0, `n=${orfaos}`);
  }

  sec("I. Upgrade v1.1.2 — colunas novas presentes e nullable");
  {
    const db = abrirDb(BANCO);
    const cols = db.prepare("pragma table_info(financial_accounts)").all().map((x) => x.name);
    const colsTx = db.prepare("pragma table_info(money_transactions)").all().map((x) => x.name);
    const colsShop = db.prepare("pragma table_info(shops)").all().map((x) => x.name);
    db.close();
    t("financial_accounts.company_id existe", cols.includes("company_id"));
    t("money_transactions.company_id existe", colsTx.includes("company_id"));
    t("shops.company_id existe", colsShop.includes("company_id"));
  }

  await encerrarServidor(proc);
} finally {
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas — DIR ${DIR}`);
process.exit(fail ? 1 : 0);
