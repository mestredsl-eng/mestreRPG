// Suíte F6b — vínculo empregatício + gestores de empresa (#411,
// contrato TG 7293371618, GO Dono 7293743967). Vetores §10: gestor A
// não toca empresa B; gestor sem vínculo → 403; NPC só por mestre;
// vínculo duplicado ativo → 409; desligamento preserva histórico +
// readmissão = novo registro; PATCH prospectivo atômico; coerência
// salário↔periodicidade; cross-campaign 404; gestores mestre-only;
// audit 5 eventos; zero civil_registry_events; CRUD F6a segue
// mestre-only para gestor; backup/restore round-trip + FK.
import Database from "better-sqlite3";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-f6b-empregos");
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
  const j1 = jogadores.jogador1, j2 = jogadores.jogador2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  const RC = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}/companies${p}`, o);

  // ---------- seeds ----------
  sec("Seeds — empresas, personagens (jogador + NPC), gestor");
  const empA = (await RC("POST", "", { cookie: cookieMestre, body: { name: "Empresa A F6b" } })).json?.id;
  const empB = (await RC("POST", "", { cookie: cookieMestre, body: { name: "Empresa B F6b" } })).json?.id;
  const charJ2 = novoPersonagem(j2.membershipId, "Funcionario J2 F6b"); // personagem de jogador
  // NPC: insert direto com is_npc=1 (novoPersonagem fixa is_npc=0)
  const charNpc = (() => {
    const d = abrirDb(BANCO);
    const id = crypto.randomUUID();
    const agora = Date.now();
    d.prepare("insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)")
      .run(id, campId, c.membMestre, null, "NPC Funcionario F6b", "{}", "{}", "aprovada", 1, agora, agora);
    d.close();
    return id;
  })();
  // j1 vira gestor da empresa A (somente mestre pode vincular)
  let r = await RC("POST", `/${empA}/gestores`, { cookie: cookieMestre, body: { membershipId: j1.membershipId, role: "gestor" } });
  t("mestre vincula gestor → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0,120)}`);
  t("seeds completas", !!(empA && empB && charJ2 && charNpc));

  // ---------- permissões ----------
  sec("Permissões — gestor escopo empresa, mestre bypass");
  r = await RC("GET", `/${empA}/employees`, { cookie: j1.cookie });
  t("gestor lista employees da própria empresa → 200", r.status === 200, String(r.status));
  r = await RC("GET", `/${empB}/employees`, { cookie: j1.cookie });
  t("gestor A em empresa B → 403 (IDOR fechado)", r.status === 403, String(r.status));
  r = await RC("GET", "/", { cookie: j1.cookie });
  t("gestor lista empresas (CRUD F6a) → 403 mestre-only", r.status === 403, String(r.status));
  r = await RC("POST", `/${empA}/gestores`, { cookie: j1.cookie, body: { membershipId: j2.membershipId } });
  t("gestor tenta vincular gestor → 403 (autopromoção bloqueada)", r.status === 403, String(r.status));
  r = await RC("GET", `/${empA}/employees`, { cookie: j2.cookie });
  t("jogador sem vínculo → 403", r.status === 403, String(r.status));
  r = await RC("GET", `/${empA}/employees`, { body: undefined });
  t("sem sessão → 401", r.status === 401, String(r.status));

  // ---------- admissão ----------
  sec("Admissão — jogador por gestor, NPC só por mestre");
  r = await RC("POST", `/${empA}/employees`, {
    cookie: j1.cookie,
    body: { characterId: charJ2, cargo: "vendedor", salaryCents: 300000, periodicidade: "mensal" },
  });
  t("gestor admite jogador → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0,160)}`);
  const empJ2 = r.json?.id;
  t("admissão retorna id", !!empJ2);
  // NPC por gestor → 403; por mestre → 201 com membershipId NULL
  r = await RC("POST", `/${empA}/employees`, { cookie: j1.cookie, body: { characterId: charNpc, cargo: "estoquista" } });
  t("gestor admite NPC → 403", r.status === 403, String(r.status));
  r = await RC("POST", `/${empA}/employees`, { cookie: cookieMestre, body: { characterId: charNpc, cargo: "estoquista" } });
  t("mestre admite NPC → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0,160)}`);
  const empNpc = r.json?.id;
  const linhaNpc = (() => {
    const d = abrirDb(BANCO);
    const row = d.prepare("select membership_id, is_npc_check from (select membership_id, 1 as is_npc_check from employments where id=?)").get(empNpc);
    d.close();
    return row;
  })();
  t("NPC: membershipId NULL no vínculo", linhaNpc?.membership_id === null, JSON.stringify(linhaNpc));
  // vínculo duplicado ativo → 409
  r = await RC("POST", `/${empA}/employees`, { cookie: cookieMestre, body: { characterId: charJ2, cargo: "caixa" } });
  t("segundo vínculo ativo mesmo par → 409", r.status === 409 && r.json?.erro === "vinculo_ativo_existente", `${r.status} ${JSON.stringify(r.json)}`);
  // coerência salário↔periodicidade
  r = await RC("POST", `/${empB}/employees`, { cookie: cookieMestre, body: { characterId: charJ2, cargo: "x", salaryCents: 100 } });
  t("salário sem periodicidade → 400", r.status === 400, String(r.status));
  r = await RC("POST", `/${empB}/employees`, { cookie: cookieMestre, body: { characterId: charJ2, cargo: "x", periodicidade: "mensal" } });
  t("periodicidade sem salário → 400", r.status === 400, String(r.status));
  r = await RC("POST", `/${empB}/employees`, { cookie: cookieMestre, body: { characterId: charJ2, cargo: "x", salaryCents: 100, periodicidade: "anual" } });
  t("periodicidade fora do enum → 400", r.status === 400, String(r.status));
  // vínculo sem remuneração é válido
  r = await RC("POST", `/${empB}/employees`, { cookie: cookieMestre, body: { characterId: charNpc, cargo: "voluntario" } });
  // charNpc já tem vínculo ATIVO na empA — empB é par diferente → deve passar
  t("mesmo personagem, empresa diferente → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0,140)}`);

  // ---------- PATCH prospectivo ----------
  sec("PATCH — alteração contratual atômica e prospectiva");
  r = await RC("PATCH", `/${empA}/employees/${empJ2}`, {
    cookie: j1.cookie,
    body: { cargo: "supervisor", salaryCents: 450000, periodicidade: "quinzenal" },
  });
  t("gestor altera cargo+salário+periodicidade numa escrita → 200", r.status === 200, String(r.status));
  const empPos = (() => {
    const d = abrirDb(BANCO);
    const row = d.prepare("select cargo, salary_cents, periodicidade from employments where id=?").get(empJ2);
    d.close();
    return row;
  })();
  t("valores persistidos atomicamente", empPos?.cargo === "supervisor" && empPos?.salary_cents === 450000 && empPos?.periodicidade === "quinzenal", JSON.stringify(empPos));
  // remover salário (volta a NULL junto)
  r = await RC("PATCH", `/${empA}/employees/${empJ2}`, { cookie: j1.cookie, body: { salaryCents: null, periodicidade: null } });
  t("salário→NULL exige periodicidade→NULL junto → 200", r.status === 200, String(r.status));
  r = await RC("PATCH", `/${empA}/employees/${empJ2}`, { cookie: j1.cookie, body: { salaryCents: 100 } });
  t("salário sem periodicidade no PATCH → 400", r.status === 400, String(r.status));
  // editar vínculo de empresa B pelo gestor de A → 403/404
  r = await RC("PATCH", `/${empB}/employees/${empJ2}`, { cookie: j1.cookie, body: { cargo: "invasao" } });
  t("gestor A edita vínculo em empresa B → 403", r.status === 403, String(r.status));

  // ---------- desligamento + readmissão ----------
  sec("Desligamento — histórico preservado, readmissão = novo registro");
  r = await RC("POST", `/${empA}/employees/${empJ2}/desligar`, { cookie: j1.cookie });
  t("gestor desliga → 200", r.status === 200, String(r.status));
  const empDesligado = (() => {
    const d = abrirDb(BANCO);
    const row = d.prepare("select status, fim, cargo, salary_cents from employments where id=?").get(empJ2);
    d.close();
    return row;
  })();
  t("status desligado + fim preenchido + cargo/salário preservados",
    empDesligado?.status === "desligado" && empDesligado?.fim !== null && empDesligado?.cargo === "supervisor",
    JSON.stringify(empDesligado));
  r = await RC("POST", `/${empA}/employees/${empJ2}/desligar`, { cookie: j1.cookie });
  t("desligar de novo → replay idempotente", r.status === 200 && r.json?.replay === true, String(r.status));
  r = await RC("PATCH", `/${empA}/employees/${empJ2}`, { cookie: j1.cookie, body: { cargo: "adulterado" } });
  t("editar vínculo desligado → 409 histórico imutável", r.status === 409, String(r.status));
  // readmissão = NOVO registro (não reativa o antigo)
  r = await RC("POST", `/${empA}/employees`, { cookie: cookieMestre, body: { characterId: charJ2, cargo: "retornado", salaryCents: 500000, periodicidade: "mensal" } });
  t("readmissão após desligamento → 201 novo id", r.status === 201 && r.json?.id !== empJ2, `${r.status} ${JSON.stringify(r.json).slice(0,120)}`);
  const empJ2b = r.json?.id;
  // histórico consultável
  r = await RC("GET", `/${empA}/employees`, { cookie: j1.cookie });
  const todos = r.json?.employees ?? [];
  t("lista contém ativo + desligado (histórico)",
    todos.some((e) => e.id === empJ2 && e.status === "desligado") && todos.some((e) => e.id === empJ2b && e.status === "ativo"),
    `n=${todos.length}`);

  // ---------- Dono 7294056534 §1-§3 ----------
  sec("Revisão Dono — membership validada, idempotência, concorrência");
  const charJ3 = novoPersonagem(j2.membershipId, "Func J3 F6b");
  const charJ4 = novoPersonagem(j2.membershipId, "Func J4 F6b");
  // §1: membership bloqueada → rejeita (não confia no FK do personagem)
  (() => {
    const d = abrirDb(BANCO);
    d.prepare("update memberships set status='bloqueado' where id=?").run(j2.membershipId);
    d.close();
  })();
  r = await RC("POST", `/${empA}/employees`, { cookie: cookieMestre, body: { characterId: charJ3, cargo: "auxiliar" } });
  t("membership bloqueada → 403 membership_inativa", r.status === 403 && r.json?.erro === "membership_inativa", `${r.status} ${JSON.stringify(r.json).slice(0,120)}`);
  (() => {
    const d = abrirDb(BANCO);
    d.prepare("update memberships set status='ativo' where id=?").run(j2.membershipId);
    d.close();
  })();
  // §2: requestId — replay idêntico devolve resultado; divergente → 409
  const bodyIdem = { characterId: charJ3, cargo: "auxiliar", salaryCents: 100000, periodicidade: "mensal", requestId: "adm-req-1" };
  r = await RC("POST", `/${empA}/employees`, { cookie: cookieMestre, body: bodyIdem });
  t("admissão com requestId → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0,120)}`);
  const empIdem = r.json?.id;
  r = await RC("POST", `/${empA}/employees`, { cookie: cookieMestre, body: bodyIdem });
  t("retry mesmo requestId+payload → 200 replay mesmo id",
    r.status === 200 && r.json?.replay === true && r.json?.id === empIdem, `${r.status} ${JSON.stringify(r.json).slice(0,140)}`);
  r = await RC("POST", `/${empA}/employees`, { cookie: cookieMestre, body: { ...bodyIdem, cargo: "gerente" } });
  t("mesmo requestId payload divergente → 409", r.status === 409, `${r.status} ${JSON.stringify(r.json).slice(0,120)}`);
  const nCharJ3 = (() => {
    const d = abrirDb(BANCO);
    const n = d.prepare("select count(*) n from employments where company_id=? and character_id=?").get(empA, charJ3).n;
    d.close();
    return n;
  })();
  t("requestId não duplicou vínculo", nCharJ3 === 1, `n=${nCharJ3}`);
  // §3: duas admissões simultâneas do mesmo par → uma só linha, sem ambiguidade
  const [r1, r2] = await Promise.all([
    RC("POST", `/${empA}/employees`, { cookie: cookieMestre, body: { characterId: charJ4, cargo: "corrida" } }),
    RC("POST", `/${empA}/employees`, { cookie: cookieMestre, body: { characterId: charJ4, cargo: "corrida" } }),
  ]);
  const stCorrida = [r1.status, r2.status].sort();
  t("corrida mesmo par → {201,409} sem ambiguidade", stCorrida[0] === 201 && stCorrida[1] === 409, `st=${stCorrida}`);
  const nCharJ4 = (() => {
    const d = abrirDb(BANCO);
    const n = d.prepare("select count(*) n from employments where company_id=? and character_id=? and status='ativo'").get(empA, charJ4).n;
    d.close();
    return n;
  })();
  t("corrida deixou exatamente 1 vínculo ativo", nCharJ4 === 1, `n=${nCharJ4}`);

  // ---------- cross-campaign ----------
  sec("Isolamento — cross-campaign 404");
  const camp2 = await req(BASE, "POST", "/campaigns", { cookie: cookieMestre, body: { name: "Camp F6b B" } });
  const camp2Id = camp2.json?.campanha?.id;
  if (camp2Id) {
    r = await req(BASE, "GET", `/campaigns/${camp2Id}/companies/${empA}/employees`, { cookie: cookieMestre });
    t("employees de A invisível em B → 404", r.status === 404, String(r.status));
    r = await req(BASE, "POST", `/campaigns/${camp2Id}/companies/${empA}/employees`, { cookie: cookieMestre, body: { characterId: charJ2, cargo: "x" } });
    t("admissão cross-campaign → 404", r.status === 404, String(r.status));
    r = await req(BASE, "POST", `/campaigns/${camp2Id}/companies/${empA}/gestores`, { cookie: cookieMestre, body: { membershipId: j1.membershipId } });
    t("gestor cross-campaign → 404", r.status === 404, String(r.status));
    // §1: personagem de campanha A apontando membership de campanha B → 403
    const charCross = (() => {
      const d = abrirDb(BANCO);
      const userId = d.prepare("select user_id from memberships where id=?").get(j1.membershipId).user_id;
      const memId = crypto.randomUUID();
      const agora = Date.now();
      d.prepare("insert into memberships (id,campaign_id,user_id,role,permissions,status,created_at,updated_at) values (?,?,?,?,?,?,?,?)")
        .run(memId, camp2Id, userId, "jogador", "{}", "ativo", agora, agora);
      const charId = crypto.randomUUID();
      d.prepare("insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)")
        .run(charId, campId, memId, null, "Cross Mem F6b", "{}", "{}", "aprovada", 0, agora, agora);
      d.close();
      return charId;
    })();
    r = await RC("POST", `/${empA}/employees`, { cookie: cookieMestre, body: { characterId: charCross, cargo: "invasor" } });
    t("membership de outra campanha → 403 membership_inativa", r.status === 403 && r.json?.erro === "membership_inativa", `${r.status} ${JSON.stringify(r.json).slice(0,120)}`);
  }

  // ---------- gestores ----------
  sec("Gestores — mestre-only vínculo/remoção, duplicata 409");
  r = await RC("POST", `/${empA}/gestores`, { cookie: cookieMestre, body: { membershipId: j1.membershipId } });
  t("gestor duplicado → 409", r.status === 409, String(r.status));
  r = await RC("POST", `/${empA}/gestores`, { cookie: cookieMestre, body: { membershipId: "membership-inexistente" } });
  t("membership inexistente → 404", r.status === 404, String(r.status));
  r = await RC("GET", `/${empA}/gestores`, { cookie: j1.cookie });
  t("gestor lista gestores da empresa → 200", r.status === 200 && (r.json?.gestores ?? []).length === 1, String(r.status));
  r = await RC("DELETE", `/${empA}/gestores/${j1.membershipId}`, { cookie: j1.cookie });
  t("gestor remove a si mesmo → 403", r.status === 403, String(r.status));
  r = await RC("DELETE", `/${empA}/gestores/${j1.membershipId}`, { cookie: cookieMestre });
  t("mestre remove gestor → 200", r.status === 200, String(r.status));
  r = await RC("GET", `/${empA}/employees`, { cookie: j1.cookie });
  t("ex-gestor perde acesso → 403", r.status === 403, String(r.status));
  // readmissão de gestor para os testes seguintes de audit
  await RC("POST", `/${empA}/gestores`, { cookie: cookieMestre, body: { membershipId: j1.membershipId } });

  // ---------- sigilo + audit ----------
  sec("Sigilo — zero civil_registry_events; audit com 5 eventos");
  const civis = (() => {
    const d = abrirDb(BANCO);
    const n = d.prepare("select count(*) n from civil_registry_events where campaign_id=?").get(campId).n;
    d.close();
    return n;
  })();
  t("zero eventos civis para domínio privado", civis === 0, `n=${civis}`);
  const audits = (() => {
    const d = abrirDb(BANCO);
    const rows = d.prepare("select action from audit_logs where campaign_id=? and action like 'empresa.%'").all(campId);
    d.close();
    return rows.map((x) => x.action);
  })();
  for (const ev of ["empresa.empregado.admitido", "empresa.empregado.alterado", "empresa.empregado.desligado", "empresa.gestor.vinculado", "empresa.gestor.removido"]) {
    t(`audit registra ${ev}`, audits.includes(ev), audits.join(","));
  }

  // ---------- empresa extinta não contrata ----------
  sec("Extinção — empresa extinta não admite");
  await RC("PATCH", `/${empB}`, { cookie: cookieMestre, body: { status: "extinto" } });
  r = await RC("POST", `/${empB}/employees`, { cookie: cookieMestre, body: { characterId: charJ2, cargo: "tardio" } });
  t("admissão em empresa extinta → 409", r.status === 409, String(r.status));
  // mas leitura/histórico segue
  r = await RC("GET", `/${empB}/employees`, { cookie: cookieMestre });
  t("employees de extinta ainda legível → 200", r.status === 200, String(r.status));

  // ---------- backup/restore round-trip ----------
  sec("Backup/restore — employments + companyManagers preservados");
  encerrarServidor(proc); proc = null;
  process.env.MESTRE_BANCO = BANCO;
  process.env.MESTRE_STATE_DIR = join(DIR, "state");
  process.env.MESTRE_BACKUPS = join(DIR, "bks");
  process.env.MESTRE_ARQUIVOS = join(DIR, "arq");
  const { exportarCampanha } = await import("./servidor/dist/lib/estado.js");
  const { restaurarEstado } = await import("./servidor/dist/lib/restaurar.js");
  const estado = await exportarCampanha(campId);
  t("export inclui employments+companyManagers",
    (estado.employments ?? []).length >= 3 && (estado.companyManagers ?? []).length >= 1,
    `emp=${estado.employments?.length} mgr=${estado.companyManagers?.length}`);
  const rr = await restaurarEstado(campId, estado, { gravarArquivos: {} });
  t("restaurarEstado conclui", !rr.erro, JSON.stringify(rr).slice(0, 160));
  const d2 = new Database(BANCO);
  const fk = d2.prepare("pragma foreign_key_check").all();
  t("foreign_key_check limpo pós-restore", fk.length === 0, JSON.stringify(fk).slice(0, 200));
  const empPosR = d2.prepare("select status, cargo from employments where id=?").get(empJ2);
  const mgrPos = d2.prepare("select count(*) n from company_managers where company_id=?").get(empA).n;
  const histPos = d2.prepare("select count(*) n from employments where company_id=?").get(empA).n;
  d2.close();
  t("vínculo desligado + gestor + histórico preservados",
    empPosR?.status === "desligado" && mgrPos >= 1 && histPos >= 3,
    `status=${empPosR?.status} mgr=${mgrPos} hist=${histPos}`);

  console.log(`\n${pass} ok, ${fail} falhas`);
  process.exitCode = fail ? 1 : 0;
} finally {
  if (proc) encerrarServidor(proc);
  limparDir(DIR);
}
