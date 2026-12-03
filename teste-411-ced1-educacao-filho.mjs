// TDD FILHO — C-ED1 EDUCAÇÃO (#411, contrato-iii TG 7361619933)
// Realinhada à superfície real da PR #486: /educacao/cursos(+/:id,
// /:id/matriculas), /educacao/matriculas(+/:id/evadir),
// /educacao/certificados/:codigo, snake_case, {curso}/{matricula}/{certificado}.
//
// Pinado: curso global (place NULL=EAD) ou por lugar; recebedor =
// tesouraria do território do lugar OU conta única da empresa da loja;
// curso pago sem recebedor → 422 curso_sem_recebedor; conta ambígua →
// 422 conta_ambigua; saldo → 422 matricula_sem_saldo; ledger
// educacao_matricula débito char/crédito recebedor; ciclo
// matriculado→cursando→concluido|evadido no relógio; certificado EDU-*
// único consultável; matrícula dona-ou-mestre; UNIQUE ativa;
// rematrícula após evadir; eventos educacao.*.
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " =");

const DIR = dirTeste("411-ced1-educacao-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
const HORA_MS = 3600 * 1000;

let proc;
try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, { jogadores: { jogador1: "jog1", jogador2: "jog2", jogador3: "jog3", jogador4: "jog4" } });
  const { campId, cookieMestre } = c;
  const j1 = c.jogadores.jogador1, j2 = c.jogadores.jogador2, j3 = c.jogadores.jogador3, j4 = c.jogadores.jogador4;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  const C = (m, p, o = {}) => req(BASE, m, `/characters${p}`, o);
  await ativarMundoVivo(BASE, cookieMestre, campId);

  const q1 = (sql, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(sql).get(...a); db.close(); return r; };
  const dbW = () => abrirDb(BANCO);
  const temTabela = (tb) => q1("select count(*) c from sqlite_master where type='table' and name=?", tb)?.c > 0;
  const saldo = (id) => q1("select balance_cents b from financial_accounts where id=?", id)?.b;
  const mundoAgora = () => {
    const r = q1("select acumulado_ms a, segmento_inicio_ms s, vivo v from campaign_relogio_mundo where campaign_id=?", campId);
    return (r?.a ?? 0) + (r?.v && r?.s ? Math.max(0, Date.now() - r.s) : 0);
  };

  sec("setup C-ED1: território+tesouraria, lugar, alunos");
  let r = await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Cid F9ed", slug: "cid-f9ed", tipo: "cidade" } });
  const tCid = r.json?.territorio?.id;
  const l = await R("POST", "/lugares", { cookie: cookieMestre, body: { nome: "Escola F9ed", tipo: "escola" } });
  const placeId = l.json?.lugar?.id ?? l.json?.place?.id ?? l.json?.id;
  {
    const db = dbW(); const agora = Date.now();
    db.prepare("update world_places set territory_id=? where id=?").run(tCid, placeId);
    db.prepare("insert into financial_accounts (id,campaign_id,type,name,balance_cents,territory_id,created_at,updated_at) values (?,?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), campId, "tesouraria", "Tesouraria Ed", 0, tCid, agora, agora);
    db.close();
  }
  const charA = c.novoPersonagem(j1.membershipId, "Aluno A F9ed");
  const charB = c.novoPersonagem(j2.membershipId, "Aluno B F9ed");
  const charPobre = c.novoPersonagem(j3.membershipId, "Pobre F9ed");
  const charAmb = c.novoPersonagem(j4.membershipId, "Ambíguo F9ed");
  {
    const db = dbW(); const agora = Date.now();
    const contaA = crypto.randomUUID();
    db.prepare("insert into financial_accounts (id,campaign_id,type,name,balance_cents,character_id,created_at,updated_at) values (?,?,?,?,?,?,?,?)")
      .run(contaA, campId, "pix", "Conta A", 100000, charA, agora, agora);
    db.prepare("insert into financial_accounts (id,campaign_id,type,name,balance_cents,character_id,created_at,updated_at) values (?,?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), campId, "pix", "Conta Pobre", 0, charPobre, agora, agora);
    // ambíguo: 2 contas pix
    db.prepare("insert into financial_accounts (id,campaign_id,type,name,balance_cents,character_id,created_at,updated_at) values (?,?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), campId, "pix", "Pix1", 5000, charAmb, agora, agora);
    db.prepare("insert into financial_accounts (id,campaign_id,type,name,balance_cents,character_id,created_at,updated_at) values (?,?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), campId, "pix", "Pix2", 5000, charAmb, agora + 1, agora + 1);
    db.close();
  }
  t("setup completo", !!tCid && !!placeId && !!charA, `cid=${tCid} place=${placeId}`);

  const novoCurso = (body, cookie = cookieMestre) => R("POST", "/educacao/cursos", { cookie, body });
  const cursoBase = { titulo: "Curso F9ed", disciplina: "Matemática", nivel: "básico", duracao_mundo_horas: 48 };

  sec("ED1-1. cursos + RBAC + idempotência");
  r = await novoCurso({ ...cursoBase, world_place_id: placeId, custo_cents: 20000, requestId: "ced1-cur-001" });
  t("mestre cria curso presencial → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  const curPres = r.json?.curso;
  t("curso com place+custo", curPres?.world_place_id === placeId || curPres?.worldPlaceId === placeId, JSON.stringify(curPres).slice(0, 140));
  r = await novoCurso({ ...cursoBase, world_place_id: placeId, custo_cents: 20000, requestId: "ced1-cur-001" });
  t("replay requestId → mesmo id", r.status === 200 && r.json?.curso?.id === curPres?.id, `${r.status}`);
  r = await novoCurso({ titulo: "x" }, j1.cookie);
  t("jogador cria curso → 403", r.status === 403, `${r.status}`);
  // curso global EAD grátis
  r = await novoCurso({ titulo: "EAD Grátis", disciplina: "História", nivel: "intro", duracao_mundo_horas: 24, custo_cents: 0 });
  const curEad = r.json?.curso;
  t("curso global EAD grátis → 201", r.status === 201 && !curEad?.world_place_id && !curEad?.worldPlaceId, `${r.status}`);
  // curso global PAGO → sem recebedor
  r = await novoCurso({ titulo: "EAD Pago", disciplina: "Física", nivel: "adv", duracao_mundo_horas: 24, custo_cents: 10000 });
  const curPago = r.json?.curso;
  t("curso global pago criado (recebedor falha só na matrícula)", r.status === 201, `${r.status}`);
  r = await R("GET", "/educacao/cursos", { cookie: j1.cookie });
  t("GET cursos p/ jogador → 200", r.status === 200 && r.json?.cursos?.length >= 3, `${r.status} n=${r.json?.cursos?.length}`);

  sec("ED1-2. matrícula — custo via ledger + gates");
  const matricular = (cursoId, body = {}, cookie) => R("POST", `/educacao/cursos/${cursoId}/matriculas`, { cookie, body });
  // global pago sem recebedor → 422
  r = await matricular(curPago.id, { character_id: charA }, j1.cookie);
  t("matrícula curso pago global → 422 curso_sem_recebedor", r.status === 422, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  // ambíguo → 422 conta_ambigua (precisa curso pago — grátis pula cobrança)
  r = await matricular(curPres.id, { character_id: charAmb }, j4.cookie);
  t("matrícula conta ambígua → 422", r.status === 422, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  // pobre com curso pago presencial → sem_saldo
  r = await matricular(curPres.id, { character_id: charPobre }, j3.cookie);
  t("matrícula saldo insuficiente → 422 matricula_sem_saldo", r.status === 422, `${r.status}`);
  // personagem alheio → 403
  r = await matricular(curEad.id, { character_id: charB }, j1.cookie);
  t("matricular personagem alheio → 403", r.status === 403, `${r.status}`);
  // feliz: charA no curso presencial 20000 → débito pix / crédito tesouraria
  const tesAntes = q1("select balance_cents b from financial_accounts where territory_id=? and type='tesouraria' and campaign_id=?", tCid, campId)?.b;
  const contaAId = q1("select id from financial_accounts where character_id=? and type='pix'", charA)?.id;
  const saldoA0 = saldo(contaAId);
  r = await matricular(curPres.id, { character_id: charA, requestId: "ced1-mat-001" }, j1.cookie);
  t("matrícula presencial → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  const matA = r.json?.matricula;
  t("status inicial matriculado/cursando", ["matriculado", "cursando"].includes(matA?.status), String(matA?.status));
  t("ledger: char -20000 / tesouraria +20000", saldo(contaAId) === saldoA0 - 20000 && saldo(q1("select id from financial_accounts where territory_id=? and type='tesouraria' and campaign_id=?", tCid, campId)?.id) === (tesAntes ?? 0) + 20000, `a=${saldo(contaAId)} tes=${saldo(q1("select id from financial_accounts where territory_id=? and type='tesouraria' and campaign_id=?", tCid, campId)?.id)}`);
  if (temTabela("money_transactions")) {
    const tx = q1("select count(*) c from money_transactions where campaign_id=? and kind='educacao_matricula'", campId)?.c ?? 0;
    t("ledger educacao_matricula 2 pernas", tx >= 2, `n=${tx}`);
  }
  // replay
  r = await matricular(curPres.id, { character_id: charA, requestId: "ced1-mat-001" }, j1.cookie);
  t("replay matrícula → mesmo id", r.status === 200 && r.json?.matricula?.id === matA?.id, `${r.status}`);
  // UNIQUE ativa: segunda matrícula ativa no mesmo curso → 409
  r = await matricular(curPres.id, { character_id: charA }, j1.cookie);
  t("matrícula ativa dupla → 409", r.status === 409, `${r.status}`);
  // EAD grátis p/ charB
  r = await matricular(curEad.id, {}, j2.cookie); // default: personagem do usuário
  const matB = r.json?.matricula;
  t("matrícula EAD grátis default char → 201", r.status === 201 && matB?.characterId === charB || matB?.character_id === charB, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // GET lista: jogador vê só as próprias
  r = await R("GET", "/educacao/matriculas", { cookie: j1.cookie });
  const mats = r.json?.matriculas ?? [];
  t("GET matrículas p/ jogador → só próprias", r.status === 200 && mats.every(m => m.characterId === charA || m.character_id === charA), `${r.status} n=${mats.length}`);

  sec("ED1-3. ciclo no relógio — cursando→concluído→certificado");
  // duracao 48h; avança 3 dias → conclui (matriculado→cursando→concluido)
  const avancar = (dias, cmd) => R("POST", "/relogio/avancar", { cookie: cookieMestre, body: { tipo: "periodo", periodo: { dias }, comandoId: cmd } });
  await avancar(3, "ced1-av-3d");
  const stA = q1("select status from enrollments where id=?", matA?.id);
  const stB = q1("select status from enrollments where id=?", matB?.id);
  t("matrículas concluídas após duração", stA?.status === "concluido" && stB?.status === "concluido", `A=${stA?.status} B=${stB?.status}`);
  // certificado EDU-*
  const cert = temTabela("certificates") ? q1("select codigo from certificates where character_id=?", charA) : null;
  t("certificado EDU-* emitido", /^EDU-/.test(cert?.codigo ?? ""), String(cert?.codigo));
  if (cert?.codigo) {
    r = await R("GET", `/educacao/certificados/${cert.codigo}`, { cookie: j1.cookie });
    t("GET certificado por código → 200", r.status === 200 && r.json?.certificado?.codigo === cert.codigo, `${r.status}`);
    r = await R("GET", `/educacao/certificados/${cert.codigo}`, { cookie: j2.cookie });
    t("certificado consultável por outro jogador → 200", r.status === 200, `${r.status}`);
  }
  // evento educacao.conclusao
  if (temTabela("civil_registry_events")) {
    const ev = q1("select count(*) c from civil_registry_events where campaign_id=? and acao like 'educacao.%'", campId)?.c ?? 0;
    t("eventos educacao.* emitidos", ev >= 2, `n=${ev}`);
  }

  sec("ED1-4. evasão + rematrícula + encerrada");
  // curso novo p/ evasão
  r = await novoCurso({ ...cursoBase, titulo: "Curso Evasão", disciplina: "Química", nivel: "med", duracao_mundo_horas: 24, custo_cents: 0 });
  const curEv = r.json?.curso;
  r = await matricular(curEv.id, { character_id: charB }, j2.cookie);
  const matEv = r.json?.matricula;
  t("matrícula p/ evasão → 201", r.status === 201, `${r.status}`);
  // j1 tenta evadir matrícula alheia → 403
  r = await R("POST", `/educacao/matriculas/${matEv.id}/evadir`, { cookie: j1.cookie, body: {} });
  t("evadir matrícula alheia → 403", r.status === 403, `${r.status}`);
  r = await R("POST", `/educacao/matriculas/${matEv.id}/evadir`, { cookie: j2.cookie, body: { motivo: "desistência" } });
  t("evadir própria → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  const stEv = q1("select status from enrollments where id=?", matEv.id)?.status;
  t("status evadido", stEv === "evadido", String(stEv));
  // rematrícula após evadir → permitida
  r = await matricular(curEv.id, { character_id: charB }, j2.cookie);
  t("rematrícula após evasão → 201", r.status === 201, `${r.status}`);
  // evasão de concluída → 409
  r = await R("POST", `/educacao/matriculas/${matA.id}/evadir`, { cookie: j1.cookie, body: {} });
  t("evadir concluída → 409", r.status === 409, `${r.status}`);

} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\nRESULTADO: ${pass} ok / ${fail} falhas`);
process.exit(fail ? 1 : 0);
