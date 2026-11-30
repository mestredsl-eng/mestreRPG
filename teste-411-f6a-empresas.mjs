// Suíte F6a — Empresas do setor privado (#411, GO Dono 7289393257,
// contrato TG 7289170282). Vectores: mestre-only CRUD, lojas 1:N,
// titular único (characterId|shopId|companyId), transferência duas
// pernas requestId :out/:in, idempotência replay, extinção lógica,
// isolamento cross-campaign, relatório derivado do ledger,
// round-trip exportarCampanha→restaurarEstado + foreign_key_check.
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-f6a-empresas");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO);
  const { campId, cookieMestre, jogadores, novoPersonagem } = c;
  const j1 = jogadores.jogador1;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  const RC = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}/companies${p}`, o);

  // ---------- seeds ----------
  sec("Seeds — personagem + duas lojas independentes");
  const charJ1 = novoPersonagem(j1.membershipId, "Sócio F6a");
  const lojaA = (await R("POST", "/comercio/lojas", { cookie: cookieMestre, body: { name: "Mercearia F6a", category: "mercearia" } })).json?.id;
  const lojaB = (await R("POST", "/comercio/lojas", { cookie: cookieMestre, body: { name: "Padaria F6a", category: "padaria" } })).json?.id;
  t("seeds: personagem + 2 lojas", !!(charJ1 && lojaA && lojaB));
  // conta do personagem (titular characterId)
  const contaChar = (await req(BASE, "POST", `/characters/${charJ1}/financeiro/contas`, {
    cookie: j1.cookie, body: { type: "banco", name: "Conta PJ F6a", balanceReais: 1000 },
  })).json?.id;
  t("conta do personagem criada", !!contaChar);

  // ---------- CRUD mestre-only ----------
  sec("CRUD — permissões e criação");
  let r = await RC("GET", "", { cookie: j1.cookie });
  t("jogador lista empresas → 403", r.status === 403, String(r.status));
  r = await RC("POST", "", { body: { name: "Sem auth" } });
  t("sem sessão → 401", r.status === 401, String(r.status));
  r = await RC("POST", "", { cookie: cookieMestre, body: { name: "Rede Bom Preço F6a", category: "comercio", description: "Rede de mercearias" } });
  t("mestre cria empresa → 201", r.status === 201, JSON.stringify(r.json).slice(0, 120));
  const empId = r.json?.id;
  t("empresa retorna id", !!empId);
  r = await RC("GET", "", { cookie: cookieMestre });
  t("lista contém a empresa", (r.json?.empresas ?? []).some((e) => e.id === empId));
  const empDetalhe = (await RC("GET", `/${empId}`, { cookie: cookieMestre })).json;
  t("detalhe empresa 200 + status ativo", empDetalhe?.empresa?.status === "ativo");
  r = await RC("PATCH", `/${empId}`, { cookie: cookieMestre, body: { description: "Rede expandida" } });
  t("mestre edita empresa → 200", r.status === 200, String(r.status));
  r = await RC("PATCH", `/${empId}`, { cookie: j1.cookie, body: { name: "Hack" } });
  t("jogador edita empresa → 403", r.status === 403);

  // ---------- lojas 1:N ----------
  sec("Lojas — propriedade 1:N");
  r = await RC("PUT", `/${empId}/lojas/${lojaA}`, { cookie: cookieMestre });
  t("associa loja A → 200", r.status === 200, String(r.status));
  r = await RC("PUT", `/${empId}/lojas/${lojaB}`, { cookie: cookieMestre });
  t("associa loja B → 200 (1:N)", r.status === 200, String(r.status));
  const detalhe = (await RC("GET", `/${empId}`, { cookie: cookieMestre })).json;
  t("detalhe lista 2 lojas", (detalhe?.lojas ?? []).length === 2, `n=${detalhe?.lojas?.length}`);
  // loja já tem proprietária → conflito
  const emp2 = (await RC("POST", "", { cookie: cookieMestre, body: { name: "Concorrente F6a" } })).json?.id;
  r = await RC("PUT", `/${emp2}/lojas/${lojaA}`, { cookie: cookieMestre });
  t("loja de outra empresa → 409", r.status === 409, String(r.status));
  // desassocia e readiciona
  r = await RC("DELETE", `/${empId}/lojas/${lojaB}`, { cookie: cookieMestre });
  t("desassocia loja B → 200", r.status === 200, String(r.status));
  r = await RC("PUT", `/${emp2}/lojas/${lojaB}`, { cookie: cookieMestre });
  t("loja B migra para empresa 2 → 200", r.status === 200, String(r.status));

  // ---------- contas + titular único ----------
  sec("Contas — titular único characterId|shopId|companyId");
  r = await RC("POST", `/${empId}/contas`, { cookie: cookieMestre, body: { type: "banco", name: "Conta Matriz F6a", balanceReais: 5000 } });
  t("cria conta da empresa → 201", r.status === 201, JSON.stringify(r.json).slice(0, 140));
  const contaEmp = r.json?.id;
  const contasEmp = (await RC("GET", `/${empId}/contas`, { cookie: cookieMestre })).json?.contas ?? [];
  const linhaEmp = contasEmp.find((x) => x.id === contaEmp);
  t("conta tem companyId e NENHUM outro titular",
    !!linhaEmp && linhaEmp.companyId === empId && linhaEmp.characterId === null && linhaEmp.shopId === null,
    JSON.stringify(linhaEmp).slice(0, 160));
  // invariante no banco: nenhuma conta com 2+ titulares
  const { Database } = await import("better-sqlite3").then((m) => ({ Database: m.default }));
  const dbx = new Database(BANCO);
  const multiTitular = dbx.prepare(
    "select count(*) n from financial_accounts where (character_id is not null)+(shop_id is not null)+(company_id is not null) > 1",
  ).get().n;
  dbx.close();
  t("invariante: zero contas com >1 titular", multiTitular === 0, `n=${multiTitular}`);

  // ---------- transferência duas pernas ----------
  sec("Transferência — duas pernas, requestId, idempotência");
  r = await RC("POST", `/${empId}/financeiro/transferir`, {
    cookie: cookieMestre,
    body: { origemAccountId: contaChar, destinoAccountId: contaEmp, valor: 250, descricao: "Aporte", requestId: "f6a-aporte-1" },
  });
  t("transferência char→empresa → 201", r.status === 201, JSON.stringify(r.json).slice(0, 140));
  const saldoEmp = async () => {
    const d = (await RC("GET", `/${empId}`, { cookie: cookieMestre })).json;
    return d?.contas?.find((x) => x.id === contaEmp)?.balanceCents;
  };
  t("saldo empresa = 5000+250 reais em cents", (await saldoEmp()) === 525000, `saldo=${await saldoEmp()}`);
  // pernas no ledger: mesmo requestId base :out/:in, titulares corretos
  const pernas = (() => {
    const d = new Database(BANCO);
    const rows = d.prepare("select request_id, account_id, amount_cents, character_id, shop_id, company_id from money_transactions where request_id like 'f6a-aporte-1%'").all();
    d.close();
    return rows;
  })();
  t("duas pernas :out/:in gravadas", pernas.length === 2 && pernas.some((p) => p.request_id === "f6a-aporte-1:out") && pernas.some((p) => p.request_id === "f6a-aporte-1:in"), JSON.stringify(pernas).slice(0, 200));
  const pernaEmpresa = pernas.find((p) => p.request_id === "f6a-aporte-1:in");
  t("perna da empresa carrega companyId (titular próprio)", pernaEmpresa?.company_id === empId && pernaEmpresa?.character_id === null && pernaEmpresa?.shop_id === null);
  // replay: mesmo requestId → 409, saldo não duplica
  r = await RC("POST", `/${empId}/financeiro/transferir`, {
    cookie: cookieMestre,
    body: { origemAccountId: contaChar, destinoAccountId: contaEmp, valor: 250, requestId: "f6a-aporte-1" },
  });
  t("replay requestId → 409", r.status === 409, String(r.status));
  t("saldo não duplicou após replay", (await saldoEmp()) === 525000);
  // saldo insuficiente → 400 sem pernas parciais
  r = await RC("POST", `/${empId}/financeiro/transferir`, {
    cookie: cookieMestre,
    body: { origemAccountId: contaChar, destinoAccountId: contaEmp, valor: 999999, requestId: "f6a-estouro" },
  });
  t("saldo insuficiente → 400", r.status === 400, String(r.status));
  // transferência que NÃO envolve a empresa → 400
  r = await RC("POST", `/${empId}/financeiro/transferir`, {
    cookie: cookieMestre,
    body: { origemAccountId: contaChar, destinoAccountId: contaChar, valor: 1, requestId: "f6a-loop" },
  });
  t("origem=destino → 400", r.status === 400, String(r.status));

  // ---------- isolamento cross-campaign ----------
  sec("Isolamento — cross-campaign");
  const camp2 = await req(BASE, "POST", "/campaigns", { cookie: cookieMestre, body: { name: "Camp F6a B" } });
  const camp2Id = camp2.json?.campanha?.id;
  if (camp2Id) {
    r = await req(BASE, "GET", `/campaigns/${camp2Id}/companies/${empId}`, { cookie: cookieMestre });
    t("empresa de A invisível em B → 404", r.status === 404, String(r.status));
    r = await req(BASE, "PUT", `/campaigns/${camp2Id}/companies/${empId}/lojas/${lojaA}`, { cookie: cookieMestre });
    t("associação cross-campaign → 404", r.status === 404, String(r.status));
  }

  // ---------- extinção lógica ----------
  sec("Extinção — estado lógico preserva histórico");
  r = await RC("PATCH", `/${empId}`, { cookie: cookieMestre, body: { status: "extinto" } });
  t("extingue empresa → 200", r.status === 200, String(r.status));
  r = await RC("GET", `/${empId}`, { cookie: cookieMestre });
  t("empresa extinta ainda legível", r.json?.empresa?.status === "extinto");
  r = await RC("PUT", `/${empId}/lojas/${lojaA}`, { cookie: cookieMestre });
  t("nova associação em extinta → 409 empresa_extinta", r.status === 409 && r.json?.erro === "empresa_extinta", `${r.status} ${JSON.stringify(r.json)}`);
  r = await RC("POST", `/${empId}/contas`, { cookie: cookieMestre, body: { type: "banco", name: "Conta Tardia" } });
  t("nova conta em extinta → 409", r.status === 409, String(r.status));
  r = await RC("POST", `/${empId}/financeiro/transferir`, {
    cookie: cookieMestre,
    body: { origemAccountId: contaChar, destinoAccountId: contaEmp, valor: 10, requestId: "f6a-tardia" },
  });
  t("transferência em extinta → 409", r.status === 409, String(r.status));
  t("saldo preservado após extinção", (await saldoEmp()) === 525000);

  // ---------- contraparte extinta (Dono 7290120969 §1) ----------
  sec("Contraparte extinta — qualquer perna, qualquer direção");
  // emp2 segue ativa; cria conta nela e foncia via personagem
  const contaEmp2 = (await RC("POST", `/${emp2}/contas`, { cookie: cookieMestre, body: { type: "banco", name: "Conta Emp2", balanceReais: 100 } })).json?.id;
  t("conta da empresa ativa criada", !!contaEmp2);
  r = await RC("POST", `/${emp2}/financeiro/transferir`, {
    cookie: cookieMestre,
    body: { origemAccountId: contaChar, destinoAccountId: contaEmp2, valor: 50, requestId: "f6a-fomento-e2" },
  });
  t("empresa ativa recebe de personagem → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0,120)}`);
  // ativa → extinta (contaEmp pertence à empId já extinta)
  r = await RC("POST", `/${emp2}/financeiro/transferir`, {
    cookie: cookieMestre,
    body: { origemAccountId: contaEmp2, destinoAccountId: contaEmp, valor: 10, requestId: "f6a-ativa-p-extinta" },
  });
  t("ativa → contraparte extinta → 409 empresa_extinta", r.status === 409 && r.json?.erro === "empresa_extinta", `${r.status} ${JSON.stringify(r.json)}`);
  // extinta → ativa (origem é conta da empresa extinta)
  r = await RC("POST", `/${emp2}/financeiro/transferir`, {
    cookie: cookieMestre,
    body: { origemAccountId: contaEmp, destinoAccountId: contaEmp2, valor: 10, requestId: "f6a-extinta-p-ativa" },
  });
  t("extinta → ativa → 409 empresa_extinta", r.status === 409 && r.json?.erro === "empresa_extinta", `${r.status} ${JSON.stringify(r.json)}`);
  // empresa↔empresa ambas ativas
  const emp3 = (await RC("POST", "", { cookie: cookieMestre, body: { name: "Terceira F6a" } })).json?.id;
  const contaEmp3 = (await RC("POST", `/${emp3}/contas`, { cookie: cookieMestre, body: { type: "banco", name: "Conta Emp3" } })).json?.id;
  r = await RC("POST", `/${emp2}/financeiro/transferir`, {
    cookie: cookieMestre,
    body: { origemAccountId: contaEmp2, destinoAccountId: contaEmp3, valor: 25, requestId: "f6a-e2-e3" },
  });
  t("empresa↔empresa ambas ativas → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0,120)}`);

  // ---------- DDL efetivo: shops.company_id ON DELETE SET NULL ----------
  sec("DDL — shops.company_id materializa SET NULL");
  const fkLoja = (() => {
    const d = new Database(BANCO);
    const rows = d.prepare("pragma foreign_key_list('shops')").all();
    d.close();
    return rows.find((x) => x.table === "companies");
  })();
  t("FK shops.company_id → companies ON DELETE SET NULL",
    fkLoja?.on_delete === "SET NULL", JSON.stringify(fkLoja));

  // ---------- relatório derivado do ledger ----------
  sec("Relatório — derivado do ledger, sem tabela paralela");
  r = await RC("GET", `/${empId}/financeiro/resumo`, { cookie: cookieMestre });
  const resumo = r.json?.resumo;
  t("resumo 200 com entradas/saídas/saldo", r.status === 200 && resumo?.saldoCents === 525000 && resumo?.entradasCents === 525000, JSON.stringify(resumo));

  // ---------- backup/restore round-trip + FK ----------
  // O servidor filho segura a trava exclusiva do SQLite — o round-trip
  // real (exportarCampanha→restaurarEstado) roda DEPOIS de derrubá-lo,
  // no mesmo processo, com MESTRE_BANCO apontando para o banco de teste.
  sec("Backup/restore — round-trip preserva empresas e titulares");
  encerrarServidor(proc); proc = null;
  process.env.MESTRE_BANCO = BANCO;
  process.env.MESTRE_STATE_DIR = join(DIR, "state");
  process.env.MESTRE_BACKUPS = join(DIR, "bks");
  process.env.MESTRE_ARQUIVOS = join(DIR, "arq");
  const { exportarCampanha } = await import("./servidor/dist/lib/estado.js");
  const { restaurarEstado } = await import("./servidor/dist/lib/restaurar.js");
  const estado = await exportarCampanha(campId);
  t("export inclui companies", (estado.companies ?? []).some((e) => e.id === empId), `n=${estado.companies?.length}`);
  // restauro no MESMO banco (idempotente por ids) — exercita o caminho real
  const rr = await restaurarEstado(campId, estado, { gravarArquivos: {} });
  t("restaurarEstado conclui", !rr.erro, JSON.stringify(rr).slice(0, 160));
  const d2 = new Database(BANCO);
  const fk = d2.prepare("pragma foreign_key_check").all();
  t("foreign_key_check limpo pós-restore", fk.length === 0, JSON.stringify(fk).slice(0, 200));
  const empPos = d2.prepare("select status from companies where id=?").get(empId);
  const contasPos = d2.prepare("select count(*) n from financial_accounts where company_id=?").get(empId).n;
  const pernasPos = d2.prepare("select count(*) n from money_transactions where request_id like 'f6a-aporte-1%'").get().n;
  const saldoPos = d2.prepare("select balance_cents from financial_accounts where id=?").get(contaEmp)?.balance_cents;
  d2.close();
  t("empresa extinta + conta + saldo preservados",
    empPos?.status === "extinto" && contasPos === 1 && saldoPos === 525000,
    `status=${empPos?.status} contas=${contasPos} saldo=${saldoPos}`);
  t("pernas do ledger preservadas (sem duplicar)", pernasPos === 2, `n=${pernasPos}`);

  console.log(`\n${pass} ok, ${fail} falhas`);
  process.exitCode = fail ? 1 : 0;
} finally {
  if (proc) encerrarServidor(proc);
  limparDir(DIR);
}
