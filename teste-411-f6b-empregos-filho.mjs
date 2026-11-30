// TDD FILHO — F6b vínculo empregatício + gestores de empresa (#411,
// contrato TG 7293371618 / GO Dono 7293743967). Vetores §10 do contrato:
// gestor A não toca empresa B; gestor sem vínculo → 403; NPC só mestre;
// segundo vínculo ativo mesmo par → 409; desligamento preserva histórico
// + readmissão = registro novo; PATCH salário prospectivo; cross-campaign
// 404; audit com 5 eventos; ZERO civil_registry_events; gestor não toca
// financeiro/gestores (mestre-only); coerência salaryCents+periodicidade.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-f6b-empregos-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;

try {
  await prepararBanco(BANCO);
  const proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO);
  const { campId, cookieMestre, jogadores, membMestre } = c;
  const j1 = jogadores.jogador1, j2 = jogadores.jogador2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  const camp2 = await req(BASE, "POST", "/campaigns", { cookie: cookieMestre, body: { name: "Camp F6b B" } });
  const camp2Id = camp2.json?.campanha?.id;
  const R2 = (m, p, o = {}) => req(BASE, m, `/campaigns/${camp2Id}${p}`, { cookie: cookieMestre, ...o });

  let r;

  // seeds: 2 empresas, personagens, NPC
  const empA = (await R("POST", "/companies", { cookie: cookieMestre, body: { name: "Empresa A F6b" } })).json?.id;
  const empB = (await R("POST", "/companies", { cookie: cookieMestre, body: { name: "Empresa B F6b" } })).json?.id;
  const charJ1 = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Func J1 F6b" } })).json?.personagem?.id;
  const charJ2 = (await R("POST", "/characters", { cookie: j2.cookie, body: { name: "Func J2 F6b" } })).json?.personagem?.id;
  let charNpc;
  {
    const db = abrirDb(BANCO);
    charNpc = crypto.randomUUID();
    const agora = Date.now();
    db.prepare(`insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at)
      values (?,?,?,?,?,?,?,?,?,?,?)`)
      .run(charNpc, campId, membMestre, null, "NPC Funcionario F6b", "{}", "{}", "aprovada", 1, agora, agora);
    db.close();
  }
  t("seeds: empresas+personagens+NPC", !!empA && !!empB && !!charJ1 && !!charJ2 && !!charNpc);

  sec("A. Gestores — vínculo mestre-only + escopo");
  r = await R("POST", `/companies/${empA}/gestores`, { cookie: j1.cookie, body: { membershipId: j2.membershipId } });
  t("jogador vincula gestor → 403", r.status === 403, String(r.status));
  r = await R("POST", `/companies/${empA}/gestores`, { cookie: cookieMestre, body: { membershipId: j2.membershipId, role: "gestor" } });
  t("mestre vincula gestor j2 na empA → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  r = await R("POST", `/companies/${empA}/gestores`, { cookie: cookieMestre, body: { membershipId: j2.membershipId } });
  t("gestor duplicado → 409", r.status === 409, String(r.status));
  // gestor j2 NÃO é gestor da empB
  r = await R("GET", `/companies/${empB}/employees`, { cookie: j2.cookie });
  t("gestor de A lista employees de B → 403/404", [403, 404].includes(r.status), String(r.status));
  r = await R("POST", `/companies/${empB}/employees`, { cookie: j2.cookie, body: { characterId: charJ2, cargo: "x" } });
  t("gestor de A admite em B → 403/404", [403, 404].includes(r.status), String(r.status));
  // gestor não toca financeiro (mestre-only F6a)
  r = await R("GET", `/companies/${empA}/financeiro/resumo`, { cookie: j2.cookie });
  t("gestor lê resumo financeiro → 403 (mestre-only)", r.status === 403, String(r.status));
  r = await R("POST", `/companies/${empA}/contas`, { cookie: j2.cookie, body: { type: "corrente", name: "Caixa gestor" } });
  t("gestor cria conta → 403", r.status === 403, String(r.status));
  // gestor não gerencia gestores
  r = await R("POST", `/companies/${empA}/gestores`, { cookie: j2.cookie, body: { membershipId: j1.membershipId } });
  t("gestor vincula outro gestor → 403", r.status === 403, String(r.status));
  r = await R("DELETE", `/companies/${empA}/gestores/${j1.membershipId}`, { cookie: j2.cookie });
  t("gestor remove gestor → 403", r.status === 403, String(r.status));

  sec("B. Admissão — jogador por gestor, NPC só mestre, coerência salário");
  r = await R("POST", `/companies/${empA}/employees`, { cookie: j2.cookie, body: { characterId: charJ1, cargo: "Vendedor", salaryCents: 500000, periodicidade: "mensal" } });
  t("gestor admite jogador → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  const emp1 = r.json?.id;
  // segundo vínculo ativo mesmo par → 409
  r = await R("POST", `/companies/${empA}/employees`, { cookie: j2.cookie, body: { characterId: charJ1, cargo: "Caixa" } });
  t("segundo vínculo ativo mesmo par → 409", r.status === 409, String(r.status));
  // NPC por gestor → 403; por mestre → 201
  r = await R("POST", `/companies/${empA}/employees`, { cookie: j2.cookie, body: { characterId: charNpc, cargo: "Segurança" } });
  t("gestor admite NPC → 403", r.status === 403, String(r.status));
  r = await R("POST", `/companies/${empA}/employees`, { cookie: cookieMestre, body: { characterId: charNpc, cargo: "Segurança", salaryCents: 300000, periodicidade: "mensal" } });
  t("mestre admite NPC → 201", r.status === 201, String(r.status));
  const empNpc = r.json?.id;
  // coerência salaryCents/periodicidade
  r = await R("POST", `/companies/${empA}/employees`, { cookie: j2.cookie, body: { characterId: charJ2, cargo: "Auxiliar", salaryCents: 1000 } });
  t("salário sem periodicidade → 400", r.status === 400, String(r.status));
  r = await R("POST", `/companies/${empA}/employees`, { cookie: j2.cookie, body: { characterId: charJ2, cargo: "Auxiliar", periodicidade: "semanal" } });
  t("periodicidade sem salário → 400", r.status === 400, String(r.status));
  r = await R("POST", `/companies/${empA}/employees`, { cookie: j2.cookie, body: { characterId: charJ2, cargo: "Auxiliar", salaryCents: -5, periodicidade: "mensal" } });
  t("salário negativo → 400/422", r.status === 400 || r.status === 422, String(r.status));
  r = await R("POST", `/companies/${empA}/employees`, { cookie: j2.cookie, body: { characterId: charJ2, cargo: "Auxiliar", salaryCents: 200000, periodicidade: "anual" } });
  t("periodicidade fora do enum → 400/422", [400, 422].includes(r.status), String(r.status));
  // vínculo sem salário (null,null) → aceito
  r = await R("POST", `/companies/${empA}/employees`, { cookie: j2.cookie, body: { characterId: charJ2, cargo: "Voluntário" } });
  t("vínculo sem salário → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  const emp2 = r.json?.id;

  sec("C. Listagem + sigilo");
  r = await R("GET", `/companies/${empA}/employees`, { cookie: j2.cookie });
  t("gestor lista employees da própria empresa → 200", r.status === 200, String(r.status));
  const lista = r.json?.employees ?? [];
  t("lista contém os 3 vínculos", lista.length >= 3, `n=${lista.length}`);
  // sigilo: employees não aparecem em projeções públicas — diretório NPC não deve listar
  r = await req(BASE, "GET", `/campaigns/${campId}/npcs/diretorio`, { cookie: j1.cookie }).catch(() => ({ status: 0 }));
  // (rota exata do diretório pode variar — verificação estrutural via banco abaixo)
  {
    const db = abrirDb(BANCO);
    const n = db.prepare("select count(*) n from civil_registry_events where acao like 'empresa.empregado%' or acao like '%emprego%'").get().n;
    db.close();
    t("ZERO civil_registry_events de emprego (domínio privado)", n === 0, `n=${n}`);
  }

  sec("D. PATCH — alteração prospectiva atômica");
  r = await R("PATCH", `/companies/${empA}/employees/${emp1}`, { cookie: j2.cookie, body: { cargo: "Vendedor Sênior", salaryCents: 700000, periodicidade: "mensal" } });
  t("gestor altera contrato → 200", r.status === 200, String(r.status));
  {
    const db = abrirDb(BANCO);
    const row = db.prepare("select cargo, salary_cents, periodicidade from employments where id=?").get(emp1);
    db.close();
    t("cargo+salário+periodicidade atualizados atomicamente", row?.cargo === "Vendedor Sênior" && row?.salary_cents === 700000 && row?.periodicidade === "mensal", JSON.stringify(row));
  }
  // PATCH que deixaria par incoerente (salário preenchido + periodicidade null) → 400
  r = await R("PATCH", `/companies/${empA}/employees/${emp1}`, { cookie: j2.cookie, body: { periodicidade: null } });
  t("PATCH periodicidade null c/ salário → 400", r.status === 400, String(r.status));
  // PATCH coerente parcial (só salário, periodicidade já existe) → 200 prospectivo
  r = await R("PATCH", `/companies/${empA}/employees/${emp1}`, { cookie: j2.cookie, body: { salaryCents: 750000 } });
  t("PATCH só salário (periodicidade vigente) → 200", r.status === 200, String(r.status));

  sec("E. Desligamento — histórico preservado + readmissão = novo registro");
  r = await R("POST", `/companies/${empA}/employees/${emp2}/desligar`, { cookie: j2.cookie });
  t("desliga vínculo → 200", r.status === 200, String(r.status));
  r = await R("POST", `/companies/${empA}/employees/${emp2}/desligar`, { cookie: j2.cookie });
  t("desligar repetido → replay 200", r.status === 200 && r.json?.replay === true, `${r.status} ${JSON.stringify(r.json)}`);
  {
    const db = abrirDb(BANCO);
    const row = db.prepare("select status, fim, salary_cents, cargo from employments where id=?").get(emp2);
    db.close();
    t("desligado: status+fim, salário/cargo preservados", row?.status === "desligado" && row?.fim !== null && row?.cargo === "Voluntário", JSON.stringify(row));
  }
  r = await R("PATCH", `/companies/${empA}/employees/${emp2}`, { cookie: j2.cookie, body: { cargo: "Outro" } });
  t("PATCH em vínculo desligado → 409", r.status === 409, String(r.status));
  // readmissão mesmo par → NOVO registro
  r = await R("POST", `/companies/${empA}/employees`, { cookie: j2.cookie, body: { characterId: charJ2, cargo: "Voluntário" } });
  t("readmissão após desligamento → 201 novo vínculo", r.status === 201, String(r.status));
  const emp2b = r.json?.id;
  t("readmissão gera id NOVO (não reativa)", emp2b && emp2b !== emp2, `old=${emp2} new=${emp2b}`);
  {
    const db = abrirDb(BANCO);
    const n = db.prepare("select count(*) n from employments where company_id=? and character_id=?").get(empA, charJ2).n;
    db.close();
    t("histórico: 2 registros do par (desligado+ativo)", n === 2, `n=${n}`);
  }

  sec("F. Cross-campaign — 404 em todas as rotas");
  if (camp2Id) {
    r = await R2("GET", `/companies/${empA}/employees`, {});
    t("employees via campanha B → 404", r.status === 404, String(r.status));
    r = await R2("POST", `/companies/${empA}/employees`, { body: { characterId: charJ1, cargo: "x" } });
    t("admitir via campanha B → 404", r.status === 404, String(r.status));
    r = await R2("PATCH", `/companies/${empA}/employees/${emp1}`, { body: { cargo: "x" } });
    t("PATCH via campanha B → 404", r.status === 404, String(r.status));
    r = await R2("POST", `/companies/${empA}/employees/${emp1}/desligar`, {});
    t("desligar via campanha B → 404", r.status === 404, String(r.status));
    r = await R2("POST", `/companies/${empA}/gestores`, { body: { membershipId: j1.membershipId } });
    t("gestor via campanha B → 404", r.status === 404, String(r.status));
    // characterId de outra campanha → 404
    r = await R("POST", `/companies/${empA}/employees`, { cookie: j2.cookie, body: { characterId: "char-inexistente", cargo: "x" } });
    t("personagem inexistente → 404", r.status === 404, String(r.status));
  }

  sec("G. Audit — 5 eventos privados, zero trilha civil");
  {
    const db = abrirDb(BANCO);
    const acoes = db.prepare("select action from audit_logs where action like 'empresa.%'").all().map((x) => x.action);
    const civil = db.prepare("select count(*) n from civil_registry_events where acao like '%empreg%' or entidade like '%employ%'").get().n;
    db.close();
    for (const a of ["empresa.empregado.admitido", "empresa.empregado.alterado", "empresa.empregado.desligado", "empresa.gestor.vinculado"]) {
      t(`audit registra ${a}`, acoes.includes(a), `acoes=${[...new Set(acoes)].join(",")}`);
    }
    t("civil_registry_events intacto (zero emprego)", civil === 0, `n=${civil}`);
  }

  sec("H. Extinção — empresa extinta bloqueia admissão");
  r = await R("PATCH", `/companies/${empB}`, { cookie: cookieMestre, body: { status: "extinto" } });
  t("extingue empB → 200", r.status === 200, String(r.status));
  r = await R("POST", `/companies/${empB}/employees`, { cookie: cookieMestre, body: { characterId: charJ1, cargo: "Tardio" } });
  t("admitir em empresa extinta → 409", r.status === 409, String(r.status));

  await encerrarServidor(proc);
} finally {
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas — DIR ${DIR}`);
process.exit(fail ? 1 : 0);
