// TDD FILHO — F6c vagas e candidaturas (#411, contrato TG 7295621414 +
// caminhos 7296072821). Baseline: deve falhar (404) até o PAI entregar.
// Vetores: board global + self-scope, gestor escopo empresa, candidatura
// alheia→404, UNIQUE pendente, aceite atômico→employment, desistir,
// concorrência, audit privado, zero civil_registry_events, backup/restore.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-f6c-vagas-filho");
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
  const T = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}/trabalho${p}`, o); // board self-scope
  const E = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}/companies${p}`, o); // gestão
  const camp2 = await req(BASE, "POST", "/campaigns", { cookie: cookieMestre, body: { name: "Camp F6c B" } });
  const camp2Id = camp2.json?.campanha?.id;

  let r;

  // seeds: empresa + vaga + gestor j2 + personagens
  const empA = (await E("POST", "/", { cookie: cookieMestre, body: { name: "Empresa Vagas F6c" } })).json?.id;
  const charJ1 = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Candidato J1" } })).json?.personagem?.id;
  const charJ2 = (await R("POST", "/characters", { cookie: j2.cookie, body: { name: "Candidato J2" } })).json?.personagem?.id;
  r = await E("POST", `/${empA}/gestores`, { cookie: cookieMestre, body: { membershipId: j2.membershipId, role: "gestor" } });
  const vagaId = (await E("POST", `/${empA}/vagas`, { cookie: cookieMestre, body: { cargo: "Vendedor", descricao: "Vaga teste F6c", salaryCents: 300000, periodicidade: "mensal" } })).json?.id ?? (await E("GET", `/${empA}/vagas`, { cookie: cookieMestre })).json?.vagas?.[0]?.id;
  t("seeds: empresa+vaga+gestor+personagens", !!empA && !!vagaId && !!charJ1 && !!charJ2, `emp=${empA} vaga=${vagaId}`);

  sec("A. Board global + self-scope");
  r = await T("GET", "/vagas", { cookie: j1.cookie });
  t("jogador lista board → 200", r.status === 200, String(r.status));
  const board = r.json?.vagas ?? r.json?.openings ?? [];
  t("board contém a vaga aberta", board.some((v) => v.id === vagaId || v.openingId === vagaId), `n=${board.length}`);
  // projeção não vaza dados de terceiros: sem lista de candidatos alheios
  t("board sem dados de terceiros", !JSON.stringify(r.json).includes(charJ2), "");
  r = await T("GET", "/empresas", { cookie: j2.cookie });
  t("gestor lista próprias empresas → 200", r.status === 200, String(r.status));
  r = await T("GET", "/empresas", { cookie: j1.cookie });
  t("jogador sem vínculo lista empresas → 200 vazio ou 403", [200, 403].includes(r.status), String(r.status));
  if (r.status === 200) t("sem vínculo → zero empresas", (r.json?.empresas ?? []).length === 0, `n=${(r.json?.empresas ?? []).length}`);
  r = await T("GET", "/candidaturas", { cookie: j1.cookie });
  t("self-scope candidaturas → 200", r.status === 200, String(r.status));

  sec("B. Gestão de vagas — acessoEmpresa");
  r = await E("GET", `/${empA}/vagas`, { cookie: j2.cookie });
  t("gestor lista vagas da empresa → 200", r.status === 200, String(r.status));
  r = await E("POST", `/${empA}/vagas`, { cookie: j1.cookie, body: { cargo: "Invasor" } });
  t("jogador sem vínculo cria vaga → 403", r.status === 403, String(r.status));
  r = await E("POST", `/${empA}/vagas`, { cookie: j2.cookie, body: { cargo: "Auxiliar", salaryCents: 100 } });
  t("gestor cria vaga salário sem periodicidade → 400", r.status === 400, String(r.status));
  // gestor de A não toca empresa B
  const empB = (await E("POST", "/", { cookie: cookieMestre, body: { name: "Empresa B F6c" } })).json?.id;
  if (empB) {
    r = await E("GET", `/${empB}/vagas`, { cookie: j2.cookie });
    t("gestor de A lista vagas de B → 403/404", [403, 404].includes(r.status), String(r.status));
    r = await E("POST", `/${empB}/vagas`, { cookie: j2.cookie, body: { cargo: "x" } });
    t("gestor de A cria vaga em B → 403/404", [403, 404].includes(r.status), String(r.status));
  }

  sec("C. Candidatura — self-scope, unicidade, desistir");
  r = await E("POST", `/${empA}/candidaturas`, { cookie: j1.cookie, body: { characterId: charJ1 } });
  t("jogador candidata próprio personagem → 201/200", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  const cand1 = r.json?.id ?? r.json?.candidatura?.id;
  // candidatura em nome de personagem alheio → 404
  r = await E("POST", `/${empA}/candidaturas`, { cookie: j1.cookie, body: { characterId: charJ2 } });
  t("candidatura em nome alheio → 403/404", [403, 404].includes(r.status), String(r.status));
  // 2ª pendente mesmo par → 409
  r = await E("POST", `/${empA}/candidaturas`, { cookie: j1.cookie, body: { characterId: charJ1 } });
  t("segunda pendente mesmo par → 409", r.status === 409, String(r.status));
  // self-scope: j2 não vê candidatura de j1
  r = await T("GET", "/candidaturas", { cookie: j2.cookie });
  const listaJ2 = r.json?.candidaturas ?? [];
  t("j2 não vê candidatura de j1", !listaJ2.some((x) => x.id === cand1), `n=${listaJ2.length}`);
  // desistir: dono ok, alheio 404
  r = await E("POST", `/${empA}/candidaturas/${cand1}/desistir`, { cookie: j2.cookie, body: { characterId: charJ2 } });
  t("desistir candidatura alheia → 403/404", [403, 404].includes(r.status), String(r.status));

  sec("D. Decisão do empregador + aceite atômico");
  r = await E("GET", `/${empA}/candidaturas`, { cookie: j2.cookie });
  t("gestor lista candidaturas da empresa → 200", r.status === 200, String(r.status));
  // aceitar via gestor
  r = await E("POST", `/${empA}/candidaturas/${cand1}/aceitar`, { cookie: j2.cookie, body: {} });
  t("gestor aceita candidatura → 2xx", r.status >= 200 && r.status < 300, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  {
    const db = abrirDb(BANCO);
    const temTabela = db.prepare("select count(*) n from sqlite_master where type='table' and name='job_applications'").get().n > 0;
    if (!temTabela) { db.close(); t("tabelas F6c existem (baseline falha até implementação)", false, "job_applications ausente"); }
    else {
    const emp = db.prepare("select id, company_id, character_id, status, cargo, salary_cents from employments where company_id=? and character_id=? and status='ativo'").get(empA, charJ1);
    const cand = db.prepare("select status from job_applications where id=?").get(cand1);
    db.close();
    t("aceite atômico criou employment ativo", !!emp, JSON.stringify(emp));
    t("candidatura marcada aceita", cand?.status === "aceita" || cand?.status === "aceito", JSON.stringify(cand));
    t("employment herdou cargo/salário da vaga", emp?.cargo === "Vendedor" && emp?.salary_cents === 300000, JSON.stringify(emp));
    }
  }
  // aceitar de novo → 4xx
  r = await E("POST", `/${empA}/candidaturas/${cand1}/aceitar`, { cookie: j2.cookie, body: {} });
  t("aceitar candidatura já decidida → 4xx", r.status >= 400 && r.status < 500, String(r.status));
  // novo vínculo manual no mesmo par → 409 (UNIQUE parcial F6b)
  r = await E("POST", `/${empA}/employees`, { cookie: j2.cookie, body: { characterId: charJ1, cargo: "Outro" } });
  t("segundo vínculo ativo mesmo par → 409", r.status === 409, String(r.status));

  sec("E. Concorrência — candidaturas simultâneas");
  {
    const [r1, r2] = await Promise.all([
      E("POST", `/${empA}/candidaturas`, { cookie: j2.cookie, body: { characterId: charJ2 } }),
      E("POST", `/${empA}/candidaturas`, { cookie: j2.cookie, body: { characterId: charJ2 } }),
    ]);
    const ok = [r1.status, r2.status].filter((s) => s === 200 || s === 201).length;
    const confl = [r1.status, r2.status].filter((s) => s === 409).length;
    t("corrida mesmo par → 1 vencedor + 1 conflito", ok === 1 && confl === 1, `${r1.status}/${r2.status}`);
  }

  sec("F. Privacidade — trilha e sigilo");
  {
    const db = abrirDb(BANCO);
    const civil = db.prepare("select count(*) n from civil_registry_events where acao like '%vaga%' or acao like '%candidat%' or entidade like '%job%' or entidade like '%opening%'").get().n;
    const audits = db.prepare("select action from audit_logs where action like 'empresa.vaga%' or action like 'empresa.candidatura%'").all().map((x) => x.action);
    db.close();
    t("ZERO civil_registry_events vagas/candidaturas", civil === 0, `n=${civil}`);
    t("audit registra eventos de vaga/candidatura", audits.length >= 1, audits.join(","));
  }

  sec("G. Cross-campaign + encerramento de vaga");
  if (camp2Id) {
    r = await req(BASE, "GET", `/campaigns/${camp2Id}/trabalho/vagas`, { cookie: cookieMestre });
    t("board da campanha B não contém vaga de A", !(r.json?.vagas ?? []).some((v) => v.id === vagaId), `status=${r.status}`);
    r = await req(BASE, "GET", `/campaigns/${camp2Id}/companies/${empA}/vagas`, { cookie: cookieMestre });
    t("vagas da empresa A via campanha B → 404", r.status === 404, String(r.status));
  }
  // fechar vaga → sai do board, candidatura nova rejeitada
  r = await E("POST", `/${empA}/vagas/${vagaId}/fechar`, { cookie: cookieMestre, body: {} });
  if (r.status === 404) r = await E("PATCH", `/${empA}/vagas/${vagaId}`, { cookie: cookieMestre, body: { status: "fechada" } });
  t("fechar vaga → 2xx", r.status >= 200 && r.status < 300, String(r.status));
  r = await T("GET", "/vagas", { cookie: j1.cookie });
  t("vaga fechada some do board", !(r.json?.vagas ?? []).some((v) => v.id === vagaId), "");

  sec("H. Backup/restore — round-trip");
  {
    const { mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const dest = join(mkdtempSync(join(tmpdir(), "f6c-bkp-")), "restore.db");
    const srcDb = abrirDb(BANCO);
    await srcDb.backup(dest);
    srcDb.close();
    const dst = abrirDb(dest);
    const temV = dst.prepare("select count(*) n from sqlite_master where type='table' and name='job_openings'").get().n > 0;
    const nV = temV ? dst.prepare("select count(*) n from job_openings").get().n : 0;
    const nA = temV ? dst.prepare("select count(*) n from job_applications").get().n : 0;
    const fk = dst.prepare("pragma foreign_key_check").all();
    dst.close();
    t("restore: vagas+applications round-trip", temV && nV >= 1 && nA >= 1, `vagas=${nV} apps=${nA}`);
    t("restore: foreign_key_check limpo", fk.length === 0, JSON.stringify(fk.slice(0, 3)));
  }

  await encerrarServidor(proc);
} finally {
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas — DIR ${DIR}`);
process.exit(fail ? 1 : 0);
