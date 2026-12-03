// Smoke C-ED1 (#411, contratos-iii): educação — cursos globais/lugar,
// matrícula com cobrança ledger, conclusão no relógio → certificado,
// evasão, consulta pública de certificado, idempotência.
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-ced1-educacao");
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

  const cenario = await criarCenario(BASE, BANCO, { jogadores: { j1: "aluno_um", j2: "aluno_dois", j3: "aluno_tres" } });
  const mestre = cenario.cookieMestre;
  const campId = cenario.campId;
  const j1 = cenario.jogadores.j1, j2 = cenario.jogadores.j2, j3 = cenario.jogadores.j3;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, mestre, campId);

  const sql = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).all(...a); db.close(); return r; };
  const sql1 = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).get(...a); db.close(); return r; };
  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };

  sec("setup: território + escola + contas + personagens");
  const terr = await R("POST", "/territorios", { cookie: mestre, body: { nome: "Cidade ED1", slug: "cidade-ed1" } });
  const terrId = terr.json?.territorio?.id ?? terr.json?.id;
  const escola = await R("POST", "/lugares", { cookie: mestre, body: { nome: "Escola ED1", tipo: "escola", posX: 0.5, posY: 0.5, territoryId: terrId } });
  const escolaId = escola.json?.lugar?.id ?? escola.json?.id;
  const agora = Date.now();
  const contaErarioId = crypto.randomUUID();
  exec(`insert into financial_accounts (id,campaign_id,territory_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    contaErarioId, campId, terrId, "tesouraria", "Erário ED1", 0, "BRL", "{}", agora, agora);
  const char1 = cenario.novoPersonagem(j1.membershipId, "Aluno Um");
  const char2 = cenario.novoPersonagem(j2.membershipId, "Aluno Dois");
  const char3 = cenario.novoPersonagem(j3.membershipId, "Aluno Tres");
  const conta1Id = crypto.randomUUID(), conta2Id = crypto.randomUUID();
  exec(`insert into financial_accounts (id,campaign_id,character_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    conta1Id, campId, char1, "banco", "Conta A1", 100000, "BRL", "{}", agora, agora);
  exec(`insert into financial_accounts (id,campaign_id,character_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    conta2Id, campId, char2, "banco", "Conta A2", 1000, "BRL", "{}", agora, agora); // saldo baixo → sem_saldo
  t("setup completo", !!escolaId && !!char1 && !!char2, `escola=${escolaId}`);

  sec("A — criação de curso: mestre-only, validações, idempotência");
  const criarCurso = (body, cookie) => R("POST", "/educacao/cursos", { cookie: cookie ?? mestre, body });
  const cursoId = (r) => r.json?.curso?.id;
  let r = await criarCurso({ world_place_id: escolaId, titulo: "Matemática Básica", disciplina: "matematica", nivel: "basico", duracao_mundo_horas: 2, custo_cents: 5000, requestId: "ed1-curso-1" });
  t("mestre cria curso pago → 201", [200, 201].includes(r.status) && r.json?.curso?.titulo === "Matemática Básica", `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const cursoPago = cursoId(r);
  r = await criarCurso({ titulo: "História EAD", disciplina: "historia", nivel: "intermediario", duracao_mundo_horas: 24, custo_cents: null });
  const cursoGratis = cursoId(r);
  t("curso global gratuito → 201", !!cursoGratis);
  r = await criarCurso({ world_place_id: "place-fake", titulo: "X", disciplina: "x", nivel: "x", duracao_mundo_horas: 1 });
  t("lugar inexistente → 404", r.status === 404);
  t("jogador não cria curso → 403", (await criarCurso({ titulo: "Y", disciplina: "y", nivel: "y", duracao_mundo_horas: 1 }, j1.cookie)).status === 403);
  t("duração zero → 400", (await criarCurso({ titulo: "Z", disciplina: "z", nivel: "z", duracao_mundo_horas: 0 })).status === 400);
  const rRep = await criarCurso({ world_place_id: escolaId, titulo: "Matemática Básica", disciplina: "matematica", nivel: "basico", duracao_mundo_horas: 2, custo_cents: 5000, requestId: "ed1-curso-1" });
  t("replay requestId → replay:true", rRep.status === 200 && rRep.json?.replay === true && cursoId(rRep) === cursoPago);
  t("requestId divergente → 409", (await criarCurso({ titulo: "Outra", disciplina: "o", nivel: "o", duracao_mundo_horas: 1, requestId: "ed1-curso-1" })).status === 409);
  const lista = await R("GET", "/educacao/cursos", { cookie: j1.cookie });
  t("GET lista cursos", lista.status === 200 && lista.json?.cursos?.length >= 2, `n=${lista.json?.cursos?.length}`);

  sec("B — matrícula: cobrança ledger + validações");
  const matricular = (curso, body, cookie) => R("POST", `/educacao/cursos/${curso}/matriculas`, { cookie: cookie ?? j1.cookie, body });
  const matId = (r) => r.json?.matricula?.id;
  // j1 sem character_id → usa o próprio personagem
  r = await matricular(cursoPago, {});
  t("j1 matricula (self default) → 201 cursando", [200, 201].includes(r.status) && r.json?.matricula?.status === "cursando", `${r.status} ${JSON.stringify(r.json).slice(0, 300)}`);
  const mat1 = matId(r);
  t("débito 5000 na conta do aluno", sql1("select balance_cents b from financial_accounts where id=?", conta1Id).b === 95000, JSON.stringify(sql1("select balance_cents b from financial_accounts where id=?", conta1Id)));
  t("crédito 5000 no erário", sql1("select balance_cents b from financial_accounts where id=?", contaErarioId).b === 5000);
  t("pernas ledger registradas", sql1("select count(*) c from money_transactions where campaign_id=? and kind='educacao_matricula'", campId).c === 2);
  // duplicata ativa → 409
  t("matrícula ativa duplicada → 409", (await matricular(cursoPago, { character_id: char1 }, j1.cookie)).status === 409);
  // j2 com saldo baixo → 422 sem_saldo
  t("saldo insuficiente → 422", (await matricular(cursoPago, { character_id: char2 }, j2.cookie)).status === 422, `${(await matricular(cursoPago, { character_id: char2 }, j2.cookie)).status}`);
  // curso global COM custo → sem recebedor → 422
  r = await criarCurso({ titulo: "Curso Global Pago", disciplina: "x", nivel: "x", duracao_mundo_horas: 5, custo_cents: 100 });
  const cursoGlobalPago = cursoId(r);
  t("curso global pago sem recebedor → 422", (await matricular(cursoGlobalPago, {}, j3.cookie)).status === 422);
  // gratuito global → ok
  r = await matricular(cursoGratis, {});
  t("matrícula gratuita → 201", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const matGratis = matId(r);
  t("gratuito não movimenta ledger", sql1("select count(*) c from money_transactions where campaign_id=? and kind='educacao_matricula'", campId).c === 2);
  // personagem alheio: j3 tenta matricular char1 → 403
  t("matricular personagem alheio → 403", (await matricular(cursoGratis, { character_id: char1 }, j3.cookie)).status === 403);
  // mestre matricula NPC/jogador alheio → ok
  const char4 = cenario.novoPersonagem(j3.membershipId, "Aluno Quatro");
  t("mestre matricula char alheio → 201", [200, 201].includes((await matricular(cursoGratis, { character_id: char4 }, mestre)).status));
  // personagem inexistente → 422/403
  t("personagem inexistente → 422", (await matricular(cursoGratis, { character_id: "char-fake" }, mestre)).status === 422);
  // replay
  await matricular(cursoGratis, { requestId: "ed1-mat-1" }, j3.cookie);
  const rRep2 = await matricular(cursoGratis, { requestId: "ed1-mat-1" }, j3.cookie);
  t("matrícula replay requestId", rRep2.status === 200 && rRep2.json?.replay === true, `${rRep2.status}`);

  sec("C — conclusão no relógio + certificado + evento");
  // cursoPago duracao 2h — avança 5h
  await R("POST", "/relogio/avancar", { cookie: mestre, body: { tipo: "periodo", periodo: { horas: 5 }, comandoId: "ed1-av-1" } });
  const det = await R("GET", "/educacao/matriculas?character_id=" + char1, { cookie: mestre });
  const m1 = (det.json?.matriculas ?? []).find((m) => m.id === mat1);
  t("matrícula → concluido", m1?.status === "concluido", JSON.stringify(m1));
  t("certificado emitido", !!m1?.certificateId && !!m1?.codigoCertificado, JSON.stringify(m1));
  const cert = await R("GET", `/educacao/certificados/${m1?.codigoCertificado}`, { cookie: j3.cookie });
  t("certificado consultável → 200", cert.status === 200 && cert.json?.certificado?.codigo === m1?.codigoCertificado, `${cert.status}`);
  t("certificado inexistente → 404", (await R("GET", "/educacao/certificados/EDU-FAKE999", { cookie: mestre })).status === 404);
  const evs = sql("select acao from civil_registry_events where campaign_id=? and entidade_id=?", campId, mat1).map((e) => e.acao);
  t("eventos educacao.matricula+conclusao", evs.includes("educacao.matricula") && evs.includes("educacao.conclusao"), evs.join(","));
  const tl = sql("select t.visibilidade from campaign_timeline t join civil_registry_events e on t.fonte_id=e.id where e.campaign_id=? and e.entidade_id=? order by t.created_at", campId, mat1);
  t("timeline pública (sanitizada)", tl.length >= 2 && tl.every((x) => x.visibilidade === "publica"), JSON.stringify(tl));
  // cursoGratis duracao 24h ainda cursando
  const detAll0 = await R("GET", "/educacao/matriculas", { cookie: mestre });
  const mg = (detAll0.json?.matriculas ?? []).find((m) => m.id === matGratis);
  t("curso 24h ainda cursando", mg?.status === "cursando", mg?.status);
  const det2 = await R("GET", "/educacao/matriculas", { cookie: j3.cookie });
  t("j3 vê só as próprias matrículas", (det2.json?.matriculas ?? []).every((m) => [char3, char4].includes(m.characterId)));
  const detAll = await R("GET", "/educacao/matriculas", { cookie: mestre });
  t("mestre vê todas", (detAll.json?.matriculas ?? []).length >= 4, `n=${detAll.json?.matriculas?.length}`);

  sec("D — evasão");
  const ev = await R("POST", `/educacao/matriculas/${matGratis}/evadir`, { cookie: j1.cookie, body: { motivo: "Desistência" } });
  t("dono evade cursando → 200 evadido", ev.status === 200, `${ev.status} ${JSON.stringify(ev.json).slice(0, 200)}`);
  const mg2 = (await R("GET", "/educacao/matriculas?character_id=" + char1, { cookie: mestre })).json?.matriculas?.find((m) => m.id === matGratis);
  t("status evadido", mg2?.status === "evadido", mg2?.status);
  t("re-evadir → 409", (await R("POST", `/educacao/matriculas/${matGratis}/evadir`, { cookie: j1.cookie, body: {} })).status === 409);
  t("concluído não evade → 409", (await R("POST", `/educacao/matriculas/${mat1}/evadir`, { cookie: j1.cookie, body: {} })).status === 409);
  t("alheio não evade → 403", (await R("POST", `/educacao/matriculas/${mat1}/evadir`, { cookie: j3.cookie, body: {} })).status === 403);
  // após evasão, nova matrícula no mesmo curso é permitida
  r = await matricular(cursoGratis, { character_id: char1 }, j1.cookie);
  t("rematrícula após evasão → 201", [200, 201].includes(r.status), `${r.status}`);
} finally {
  encerrarServidor(proc);
  limparDir(DIR);
}

console.log(`\n${pass} ok / ${fail} falhas`);
process.exit(fail ? 1 : 0);
