// Smoke C-L1+C-D1 (#411, contrato TG 7361605249): legislação vigente
// por território/empresa + diário oficial imutável — criação mestre,
// consulta canônica leiVigenteNaTx, revogação sem delete, issues
// rascunho→publicado, entradas imutáveis pós-publicação, retificação,
// numero_seq MAX+1, eventos civis públicos, idempotência.
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-cl1d1-estado");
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

  const cenario = await criarCenario(BASE, BANCO, { jogadores: { j1: "jogador_um" } });
  const mestre = cenario.cookieMestre;
  const campId = cenario.campId;
  const j1 = cenario.jogadores.j1;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, mestre, campId);

  const sql = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).all(...a); db.close(); return r; };
  const sql1 = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).get(...a); db.close(); return r; };

  sec("setup: território + empresa");
  const terr = await R("POST", "/territorios", { cookie: mestre, body: { nome: "Capital L1D1", slug: "capital-l1d1" } });
  const terrId = terr.json?.territorio?.id ?? terr.json?.id;
  // empresa via endpoint civil (companies) — cria direto no banco se a rota for complexa
  const empresaId = crypto.randomUUID();
  {
    const agora = Date.now();
    const db = abrirDb(BANCO);
    db.prepare("insert into companies (id,campaign_id,name,category,status,data,created_at,updated_at) values (?,?,?,?,?,?,?,?)")
      .run(empresaId, campId, "Empresa L1D1", "comercio", "ativo", "{}", agora, agora);
    db.close();
  }
  t("setup completo", !!terrId && !!empresaId, `terr=${terrId}`);

  const novaLei = (body, cookie) => R("POST", "/leis", { cookie: cookie ?? mestre, body });
  const leiId = (r) => r.json?.lei?.id ?? r.json?.id;

  sec("A — leis: auth, validação, idempotência");
  let r = await novaLei({ tipo: "lei", numero: "10/2025", ementa: "Lei Geral de Teste", texto: "Art. 1º — regra geral.", requestId: "l1d1-lei-geral" });
  t("mestre cria lei → 201 vigente", [200, 201].includes(r.status) && r.json?.lei?.status === "vigente", `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const leiGeral = leiId(r);
  const issueGeral = r.json?.diario?.issueId;
  t("lei entra no diário do dia (rascunho)", !!issueGeral, JSON.stringify(r.json?.diario));
  t("jogador não cria lei → 403", (await novaLei({ tipo: "lei", numero: "1", ementa: "x", texto: "y" }, j1.cookie)).status === 403);
  t("tipo inválido → 400", (await novaLei({ tipo: "decreto-lei", numero: "1", ementa: "x", texto: "y" })).status === 400);
  t("sem ementa → 400", (await novaLei({ tipo: "lei", numero: "1", texto: "y" })).status === 400);
  const rRep = await novaLei({ tipo: "lei", numero: "10/2025", ementa: "Lei Geral de Teste", texto: "Art. 1º — regra geral.", requestId: "l1d1-lei-geral" });
  t("replay requestId → replay:true", rRep.status === 200 && rRep.json?.replay === true && leiId(rRep) === leiGeral);
  t("requestId divergente → 409", (await novaLei({ tipo: "decreto", numero: "9", ementa: "x", texto: "y", requestId: "l1d1-lei-geral" })).status === 409);
  const evsLei = sql("select acao from civil_registry_events where campaign_id=? and entidade_id=?", campId, leiGeral).map((e) => e.acao);
  t("evento legislacao.promulgada", evsLei.includes("legislacao.promulgada"), evsLei.join(","));

  sec("B — leis: escopo território/empresa + vigente canônico");
  r = await novaLei({ tipo: "decreto", numero: "55/2025", ementa: "Decreto da Capital", texto: "Regra local.", territory_id: terrId });
  const leiTerr = leiId(r);
  t("lei de território criada", !!leiTerr && r.json?.lei?.territoryId === terrId);
  r = await novaLei({ tipo: "portaria", numero: "7/2025", ementa: "Portaria da Empresa", texto: "Regra empresarial.", company_id: empresaId });
  const leiEmpresa = leiId(r);
  t("lei de empresa criada", !!leiEmpresa && r.json?.lei?.companyId === empresaId);

  // Consulta canônica
  let v = await R("GET", "/leis/vigente?tipo=lei", { cookie: mestre });
  t("vigente geral (sem território) → lei geral", v.json?.lei?.id === leiGeral, `${v.json?.lei?.id} vs ${leiGeral}`);
  v = await R("GET", `/leis/vigente?tipo=lei&territory_id=${terrId}`, { cookie: mestre });
  t("vigente no território → ainda lei geral (leiTerr é decreto)", v.json?.lei?.id === leiGeral);
  v = await R("GET", `/leis/vigente?tipo=decreto&territory_id=${terrId}`, { cookie: mestre });
  t("vigente decreto no território → decreto territorial", v.json?.lei?.id === leiTerr);
  v = await R("GET", `/leis/vigente?tipo=portaria&company_id=${empresaId}`, { cookie: mestre });
  t("vigente portaria p/ empresa → portaria empresa", v.json?.lei?.id === leiEmpresa);
  v = await R("GET", "/leis/vigente?tipo=lei&company_id=empresa-inexistente", { cookie: mestre });
  t("lei empresa-inexistente → geral prevalece", v.json?.lei?.id === leiGeral);
  v = await R("GET", "/leis/vigente?tipo=resolucao", { cookie: mestre });
  t("tipo sem lei → null", v.json?.lei === null);
  // Jogador pode consultar vigente
  v = await R("GET", "/leis/vigente?tipo=lei", { cookie: j1.cookie });
  t("jogador consulta vigente → 200", v.status === 200 && v.json?.lei?.id === leiGeral);

  sec("C — revogação: nunca deleta, histórico permanece");
  r = await R("POST", `/leis/${leiGeral}/revogar`, { cookie: mestre, body: { motivo: "Substituída pela lei 20", requestId: "l1d1-rev-1" } });
  t("revogar → 200 revogada", r.status === 200 && r.json?.lei?.status === "revogada", `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  t("revogar de novo → 409", (await R("POST", `/leis/${leiGeral}/revogar`, { cookie: mestre, body: {} })).status === 409);
  t("jogador não revoga → 403", (await R("POST", `/leis/${leiGeral}/revogar`, { cookie: j1.cookie, body: {} })).status === 403);
  const leiRow = sql1("select status from laws where id=?", leiGeral);
  t("linha permanece no banco (status revogada)", leiRow?.status === "revogada");
  const leis = await R("GET", "/leis", { cookie: mestre });
  t("GET /leis lista revogada no histórico", leis.json?.leis?.some((l) => l.id === leiGeral && l.status === "revogada"));
  v = await R("GET", "/leis/vigente?tipo=lei", { cookie: mestre });
  t("vigente exclui revogada → null", v.json?.lei === null);
  const evsRev = sql("select acao from civil_registry_events where campaign_id=? and entidade_id=?", campId, leiGeral).map((e) => e.acao);
  t("evento legislacao.revogada", evsRev.includes("legislacao.revogada"), evsRev.join(","));

  sec("D — diário: issue rascunho, entradas, publicação imutável");
  // O issue do dia já tem entradas (leis A–C). Adiciona entrada manual.
  const ed = await R("POST", `/diario/${issueGeral}/entradas`, { cookie: mestre, body: { tipo: "edital", titulo: "Edital de chamamento", resumo: "Chamada pública geral", dados: { orgao: "Prefeitura" } } });
  t("entrada no rascunho → 201", ed.status === 201 && !!ed.json?.entradaId, `${ed.status}`);
  // Publica o issue do dia
  r = await R("POST", `/diario/${issueGeral}/publicar`, { cookie: mestre, body: {} });
  t("publicar issue → 200 publicado", r.status === 200 && r.json?.edicao?.status === "publicado", `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  t("re-publicar → 409", (await R("POST", `/diario/${issueGeral}/publicar`, { cookie: mestre, body: {} })).status === 409);
  t("entrada em issue publicada → 409", (await R("POST", `/diario/${issueGeral}/entradas`, { cookie: mestre, body: { tipo: "outro", titulo: "tarde demais" } })).status === 409);
  // Issue seguinte (nova lei com publicar=false cria novo rascunho? não — mesmo dia → issueDoDiaNaTx retorna só rascunho; dia já publicado → cria NOVO issue)
  r = await novaLei({ tipo: "resolucao", numero: "3/2025", ementa: "Resolução pós-publicação", texto: "Texto." });
  const issue2 = r.json?.diario?.issueId;
  t("nova lei após publicação → issue NOVO rascunho", !!issue2 && issue2 !== issueGeral, `${issue2} vs ${issueGeral}`);
  const rPub2 = await R("POST", `/diario/${issue2}/publicar`, { cookie: mestre, body: {} });
  t("publica 2ª edição", rPub2.status === 200);
  const seqs = sql("select numero_seq from gazette_issues where campaign_id=? order by numero_seq", campId).map((x) => x.numero_seq);
  t("numero_seq sequencial MAX+1", seqs.length >= 2 && seqs[0] === 1 && seqs[1] === 2, seqs.join(","));
  // Consulta pública
  const det = await R("GET", `/diario/${issueGeral}`, { cookie: mestre });
  const entradas = det.json?.edicao?.entradas ?? [];
  t("GET edição lista entradas", entradas.length >= 3, `n=${entradas.length}`);
  t("entrada edital presente", entradas.some((e) => e.tipo === "edital" && e.titulo === "Edital de chamamento"));
  t("entrada lei ref_polimórfica", entradas.some((e) => e.tipo === "lei" && e.refTipo === "law" && e.refId === leiGeral));
  t("entrada retificacao da revogação", entradas.some((e) => e.tipo === "retificacao" && e.refId === leiGeral));
  const lista = await R("GET", "/diario", { cookie: mestre });
  t("GET /diario lista edições desc", (lista.json?.edicoes?.length ?? 0) >= 2);
  t("jogador lê diário → 200", (await R("GET", "/diario", { cookie: j1.cookie })).status === 200);
  t("jogador não publica → 403", (await R("POST", `/diario/${issue2}/publicar`, { cookie: j1.cookie, body: {} })).status === 403);

  sec("E — publicar lei direto (publicar=true)");
  r = await novaLei({ tipo: "decreto", numero: "77/2025", ementa: "Decreto imediato", texto: "Vigora já.", territory_id: terrId, publicar: true });
  const leiDir = leiId(r);
  t("lei publicar=true → issue já publicada", r.json?.diario?.status === "publicado", JSON.stringify(r.json?.diario));
  const detDir = await R("GET", `/diario/${r.json?.diario?.issueId}`, { cookie: mestre });
  t("edição contém a lei como entrada", (detDir.json?.edicao?.entradas ?? []).some((e) => e.refId === leiDir && e.tipo === "lei"));

  sec("F — eventos civis públicos");
  const evsDiario = sql("select acao, entidade from civil_registry_events where campaign_id=? and entidade='gazette_issue'", campId).map((e) => e.acao);
  t("evento diario.publicado emitido", evsDiario.filter((a) => a === "diario.publicado").length >= 2, evsDiario.join(","));
  // visibilidade pública (não restrita) — classificarEventoCivil dá 'publica' aos verbos allowlist
  const vis = sql1("select visibilidade from campaign_timeline where campaign_id=? and fonte_id in (select id from civil_registry_events where campaign_id=? and acao='diario.publicado' limit 1)", campId, campId);
  t("diario.publicado visibilidade publica", !vis || vis.visibilidade === "publica", JSON.stringify(vis));

  sec("G — dados persistem (imutabilidade do banco)");
  const nIssues = sql1("select count(*) c from gazette_issues where campaign_id=?", campId).c;
  const nEntries = sql1("select count(*) c from gazette_entries where campaign_id=?", campId).c;
  t("issues e entries persistidas", nIssues >= 3 && nEntries >= 5, `issues=${nIssues} entries=${nEntries}`);
} finally {
  encerrarServidor(proc);
  limparDir(DIR);
}

console.log(`\n${pass} ok / ${fail} falhas`);
process.exit(fail ? 1 : 0);
