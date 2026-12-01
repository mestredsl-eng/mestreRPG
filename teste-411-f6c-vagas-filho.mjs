// TDD FILHO — F6c vagas e candidaturas (#411, contrato TG 7295621414 +
// caminhos DEFINITIVOS 7296072821 + threat model INTER 7296582154 R1–R12).
// Baseline: deve falhar (404) até o PAI entregar.
// Rotas canônicas: candidaturas são POR VAGA
//   POST /campaigns/:cid/companies/:id/vagas/:vid/candidaturas {characterId, requestId?}
//   POST .../candidaturas/:aid/aceitar|recusar|desistir
// Status candidatura: pendente|aceita|recusada|desistida|encerrada.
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
  const { campId, cookieMestre, jogadores } = c;
  const j1 = jogadores.jogador1, j2 = jogadores.jogador2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  const T = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}/trabalho${p}`, o); // board self-scope
  const E = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}/companies${p}`, o); // gestão
  const camp2 = await req(BASE, "POST", "/campaigns", { cookie: cookieMestre, body: { name: "Camp F6c B" } });
  const camp2Id = camp2.json?.campanha?.id;

  let r;

  // seeds: empresa + vagas + gestor j2 + personagens aprovados
  const empA = (await E("POST", "/", { cookie: cookieMestre, body: { name: "Empresa Vagas F6c" } })).json?.id;
  const charJ1 = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Candidato J1" } })).json?.personagem?.id;
  const charJ2 = (await R("POST", "/characters", { cookie: j2.cookie, body: { name: "Candidato J2" } })).json?.personagem?.id;
  const charJ3 = (await R("POST", "/characters", { cookie: j2.cookie, body: { name: "Candidato J3" } })).json?.personagem?.id;
  // candidaturas exigem status='aprovada' — aprovação via SQL (setup, não vetor)
  {
    const db = abrirDb(BANCO);
    for (const id of [charJ1, charJ2, charJ3]) if (id) db.prepare("update characters set status='aprovada' where id=?").run(id);
    db.close();
  }
  r = await E("POST", `/${empA}/gestores`, { cookie: cookieMestre, body: { membershipId: j2.membershipId, role: "gestor" } });
  const vaga1 = (await E("POST", `/${empA}/vagas`, { cookie: cookieMestre, body: { cargo: "Vendedor", descricao: "Vaga teste F6c", salaryCents: 300000, periodicidade: "mensal" } })).json?.id;
  const vaga2 = (await E("POST", `/${empA}/vagas`, { cookie: cookieMestre, body: { cargo: "Auxiliar", descricao: "Vaga2 F6c", salaryCents: 150000, periodicidade: "mensal" } })).json?.id;
  t("seeds: empresa+vagas+gestor+personagens", !!empA && !!vaga1 && !!vaga2 && !!charJ1 && !!charJ2 && !!charJ3, `emp=${empA} v1=${vaga1} v2=${vaga2}`);

  const candPath = (vid, aid = "") => `/${empA}/vagas/${vid}/candidaturas${aid ? `/${aid}` : ""}`;

  sec("A. Board global + self-scope");
  r = await T("GET", "/vagas", { cookie: j1.cookie });
  t("jogador lista board → 200", r.status === 200, String(r.status));
  const board = r.json?.vagas ?? r.json?.openings ?? [];
  t("board contém as vagas abertas", board.some((v) => v.id === vaga1) && board.some((v) => v.id === vaga2), `n=${board.length}`);
  // projeção não vaza dados de terceiros: sem lista de candidatos alheios
  t("board sem dados de terceiros", !JSON.stringify(r.json).includes(charJ2) && !JSON.stringify(r.json).includes(charJ3), "");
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

  sec("C. Candidatura — self-scope, unicidade, requestId");
  // rota canônica por vaga
  r = await E("POST", candPath(vaga1), { cookie: j1.cookie, body: { characterId: charJ1 } });
  t("jogador candidata próprio personagem → 201/200", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  const cand1 = r.json?.id ?? r.json?.candidatura?.id;
  // candidatura em nome de personagem alheio → 403/404
  r = await E("POST", candPath(vaga1), { cookie: j1.cookie, body: { characterId: charJ2 } });
  t("candidatura em nome alheio → 403/404", [403, 404].includes(r.status), String(r.status));
  // 2ª pendente mesmo par (vaga×personagem) → 409
  r = await E("POST", candPath(vaga1), { cookie: j1.cookie, body: { characterId: charJ1 } });
  t("segunda pendente mesmo par → 409", r.status === 409, String(r.status));
  // R8 (INTER): mesmo requestId em vaga DIFERENTE não pode replay silencioso
  r = await E("POST", candPath(vaga1), { cookie: j2.cookie, body: { characterId: charJ2, requestId: "req-cross-vaga" } });
  const candV1 = r.json?.id;
  r = await E("POST", candPath(vaga2), { cookie: j2.cookie, body: { characterId: charJ3, requestId: "req-cross-vaga" } });
  t("R8: mesmo requestId em vaga diferente → 409 (hash cobre openingId)", r.status === 409, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  // replay legítimo: mesmo requestId + mesmo payload → 200 replay mesmo id
  if (candV1) {
    r = await E("POST", candPath(vaga1), { cookie: j2.cookie, body: { characterId: charJ2, requestId: "req-cross-vaga" } });
    t("replay requestId mesmo payload → 200 mesmo id", r.status === 200 && (r.json?.id === candV1 || r.json?.replay === true), `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  }
  // self-scope: j1 não vê candidaturas de j2
  r = await T("GET", "/candidaturas", { cookie: j1.cookie });
  const listaJ1 = r.json?.candidaturas ?? [];
  t("j1 não vê candidaturas de j2", !listaJ1.some((x) => x.id === candV1), `n=${listaJ1.length}`);

  sec("D. Decisão do empregador + aceite atômico");
  r = await E("GET", candPath(vaga1), { cookie: j2.cookie });
  t("gestor lista candidaturas da vaga → 200", r.status === 200, String(r.status));
  // aceitar via gestor — rota canônica por vaga
  r = await E("POST", `${candPath(vaga1)}/${cand1}/aceitar`, { cookie: j2.cookie, body: {} });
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
  // aceitar de novo → 4xx (CAS pendente)
  r = await E("POST", `${candPath(vaga1)}/${cand1}/aceitar`, { cookie: j2.cookie, body: {} });
  t("aceitar candidatura já decidida → 4xx", r.status >= 400 && r.status < 500, String(r.status));
  // novo vínculo manual no mesmo par → 409 (UNIQUE parcial F6b)
  r = await E("POST", `/${empA}/employees`, { cookie: j2.cookie, body: { characterId: charJ1, cargo: "Outro" } });
  t("segundo vínculo ativo mesmo par → 409", r.status === 409, String(r.status));

  sec("E. Concorrência — candidaturas simultâneas");
  {
    // vaga3 fresca para corrida limpa (vaga2 tem candV1? não — vaga2 ficou sem candidatura do charJ3 por causa do requestId cross)
    const vaga3 = (await E("POST", `/${empA}/vagas`, { cookie: cookieMestre, body: { cargo: "Corrida", salaryCents: 100000, periodicidade: "mensal" } })).json?.id;
    const [r1, r2] = await Promise.all([
      E("POST", candPath(vaga3), { cookie: j1.cookie, body: { characterId: charJ1 } }),
      E("POST", candPath(vaga3), { cookie: j1.cookie, body: { characterId: charJ1 } }),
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
    t("board da campanha B não contém vaga de A", !(r.json?.vagas ?? []).some((v) => v.id === vaga1), `status=${r.status}`);
    r = await req(BASE, "GET", `/campaigns/${camp2Id}/companies/${empA}/vagas`, { cookie: cookieMestre });
    t("vagas da empresa A via campanha B → 404", r.status === 404, String(r.status));
    // R2 (INTER): vaga de empA referenciada via empB na MESMA campanha → 404
    if (empB) {
      r = await E("POST", `/${empB}/vagas/${vaga1}/candidaturas`, { cookie: j1.cookie, body: { characterId: charJ1 } });
      t("R2: vaga de A via empresa B → 404", r.status === 404, String(r.status));
    }
  }
  // fechar vaga1 → sai do board; candidatura nova rejeitada
  r = await E("POST", `/${empA}/vagas/${vaga1}/fechar`, { cookie: cookieMestre, body: {} });
  if (r.status === 404) r = await E("PATCH", `/${empA}/vagas/${vaga1}`, { cookie: cookieMestre, body: { status: "fechada" } });
  t("fechar vaga → 2xx", r.status >= 200 && r.status < 300, String(r.status));
  r = await T("GET", "/vagas", { cookie: j1.cookie });
  t("vaga fechada some do board", !(r.json?.vagas ?? []).some((v) => v.id === vaga1), "");
  // R5: aceitar candidatura em vaga fechada → 4xx sem efeito parcial
  // (vaga1 já teve aceite; usar vaga2 que está aberta com pendente de charJ2? charJ2 candidatou vaga1, não vaga2)
  // criar candidatura em vaga2 e fechar antes de aceitar
  r = await E("POST", candPath(vaga2), { cookie: j2.cookie, body: { characterId: charJ3 } });
  const candV2 = r.json?.id;
  if (candV2) {
    await E("POST", `/${empA}/vagas/${vaga2}/fechar`, { cookie: cookieMestre, body: {} });
    r = await E("POST", `${candPath(vaga2)}/${candV2}/aceitar`, { cookie: cookieMestre, body: {} });
    t("R5: aceitar em vaga fechada → 4xx", r.status >= 400 && r.status < 500, String(r.status));
    {
      const db = abrirDb(BANCO);
      const emp = db.prepare("select id from employments where company_id=? and character_id=? and status='ativo'").get(empA, charJ3);
      const cand = db.prepare("select status from job_applications where id=?").get(candV2);
      db.close();
      t("R5: aceite abortado sem employment nem decisão", !emp && (cand?.status === "pendente" || cand?.status === "encerrada"), `emp=${!!emp} cand=${cand?.status}`);
    }
  } else {
    t("R5: candidatura vaga2 criada", false, `status=${r.status}`);
  }

  sec("H. Threat model INTER — R6/R7");
  // R6: desistir dono ok + replay determinístico
  const vaga4 = (await E("POST", `/${empA}/vagas`, { cookie: cookieMestre, body: { cargo: "Desistir", salaryCents: 90000, periodicidade: "mensal" } })).json?.id;
  r = await E("POST", candPath(vaga4), { cookie: j2.cookie, body: { characterId: charJ3 } });
  const candD = r.json?.id;
  if (candD) {
    r = await E("POST", `${candPath(vaga4)}/${candD}/desistir`, { cookie: j2.cookie, body: {} });
    t("R6: dono desiste → 2xx", r.status >= 200 && r.status < 300, String(r.status));
    const s1 = r.status;
    r = await E("POST", `${candPath(vaga4)}/${candD}/desistir`, { cookie: j2.cookie, body: {} });
    t("R6: desistir repetido → determinístico (200 replay ou 409)", [200, 409].includes(r.status), `${s1}→${r.status}`);
    const s2 = r.status;
    r = await E("POST", `${candPath(vaga4)}/${candD}/desistir`, { cookie: j2.cookie, body: {} });
    t("R6: 3ª desistência mesmo status", r.status === s2, `${s2}→${r.status}`);
  } else {
    t("R6: candidatura vaga4 criada", false, `status=${r.status}`);
  }
  // R7: janela temporal — personagem bloqueado entre candidatura e aceite
  const vaga5 = (await E("POST", `/${empA}/vagas`, { cookie: cookieMestre, body: { cargo: "Janela", salaryCents: 80000, periodicidade: "mensal" } })).json?.id;
  r = await E("POST", candPath(vaga5), { cookie: j2.cookie, body: { characterId: charJ3 } });
  const candJ = r.json?.id;
  if (candJ) {
    { const db = abrirDb(BANCO); db.prepare("update characters set status='bloqueada' where id=?").run(charJ3); db.close(); }
    r = await E("POST", `${candPath(vaga5)}/${candJ}/aceitar`, { cookie: cookieMestre, body: {} });
    t("R7: aceite com personagem bloqueado → 4xx", r.status >= 400 && r.status < 500, String(r.status));
    {
      const db = abrirDb(BANCO);
      const emp = db.prepare("select id from employments where company_id=? and character_id=? and status='ativo'").get(empA, charJ3);
      const cand = db.prepare("select status from job_applications where id=?").get(candJ);
      db.close();
      t("R7: aceite abortado sem efeito parcial", !emp && cand?.status === "pendente", `emp=${!!emp} cand=${cand?.status}`);
    }
    { const db = abrirDb(BANCO); db.prepare("update characters set status='aprovada' where id=?").run(charJ3); db.close(); }
  } else {
    t("R7: candidatura vaga5 criada", false, `status=${r.status}`);
  }

  sec("I. Backup/restore — round-trip");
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
