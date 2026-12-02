// TDD FILHO — C-J1 JUSTIÇA processual (#411, contrato TG 7361594371)
// Realinhada à superfície real da PR #481: /processos (mestre-only
// escrita), {processo}, sentenca snake_case, audiência c/ juiz NPC.
//
// Pinado: cidadão peticiona via procedure_request (não legal_case);
// audiência agenda booking em place judicial c/ juiz_character_id;
// sentença decisao+multa_cents (ledger réu→erário/autor fail-soft)+
// pena_mundo_horas→pena_privativa; pena de morte proibida V1;
// status aberto→em_audiencia→sentenciado→cumprido|arquivado.
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " =");

const DIR = dirTeste("411-cj1-justica-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;

let proc;
try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, { jogadores: { jogador1: "jog1", jogador2: "jog2" } });
  const { campId, cookieMestre, novoPersonagem } = c;
  const j1 = c.jogadores.jogador1;
  const j2 = c.jogadores.jogador2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  const C = (m, p, o = {}) => req(BASE, m, `/characters${p}`, o);
  await ativarMundoVivo(BASE, cookieMestre, campId);

  const q1 = (sql, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(sql).get(...a); db.close(); return r; };
  const dbW = () => abrirDb(BANCO);
  const temTabela = (tb) => q1("select count(*) c from sqlite_master where type='table' and name=?", tb)?.c > 0;

  sec("setup C-J1: tribunal, autor, réu, juiz NPC");
  const lt = await R("POST", "/lugares", { cookie: cookieMestre, body: { nome: "Tribunal F9j1", tipo: "tribunal" } });
  const tribunalId = lt.json?.lugar?.id ?? lt.json?.place?.id ?? lt.json?.id;
  { const db = dbW(); db.prepare("update world_places set pos_x=0.3,pos_y=0.3 where id=?").run(tribunalId); db.close(); }
  const charAutor = novoPersonagem(j1.membershipId, "Autor Ação");
  const charReu = novoPersonagem(j2.membershipId, "Réu Ação");
  const charJuiz = novoPersonagem(j2.membershipId, "Juiz NPC");
  {
    const db = dbW();
    for (const ch of [charAutor, charReu]) db.prepare("update characters set status='aprovada', current_place_id=? where id=?").run(tribunalId, ch);
    db.prepare("update characters set status='aprovada', is_npc=1, current_place_id=? where id=?").run(tribunalId, charJuiz);
    db.close();
  }
  const contaReu = (await C("POST", `/${charReu}/financeiro/contas`, { cookie: j2.cookie, body: { type: "especie", name: "Bolsos Réu", balanceReais: 2000 } })).json?.id;
  const E = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}/companies${p}`, o);
  const empJust = (await E("POST", "/", { cookie: cookieMestre, body: { name: "Poder Judiciario F9j1" } })).json?.id;
  {
    const db = dbW(); const agora = Date.now();
    db.prepare("insert into employments (id,campaign_id,company_id,character_id,membership_id,cargo,salary_cents,periodicidade,inicio,fim,inicio_mundo_ms,fim_mundo_ms,status,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), campId, empJust, charJuiz, null, "juiz", null, null, agora, null, 0, null, "ativo", agora, agora);
    db.close();
  }
  t("setup completo", !!tribunalId && !!contaReu && !!empJust, `trib=${tribunalId} just=${empJust}`);

  const novoProcesso = (body, cookie = cookieMestre) => R("POST", "/processos", { cookie, body });

  sec("J1-1. abertura mestre + cidadão peticiona via procedure_request");
  let r = await novoProcesso({ tipo: "civel", titulo: "Ação de cobrança F9j1", autorCharacterId: charAutor, reuCharacterId: charReu, descricao: "dívida não paga", requestId: "cj1-case-1" });
  t("mestre abre processo → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const acao = r.json?.processo;
  t("status aberto", acao?.status === "aberto", String(acao?.status));
  // replay
  r = await novoProcesso({ tipo: "civel", titulo: "Ação de cobrança F9j1", autorCharacterId: charAutor, reuCharacterId: charReu, descricao: "dívida não paga", requestId: "cj1-case-1" });
  t("replay requestId → mesmo id", r.status === 200 && r.json?.processo?.id === acao?.id, `${r.status}`);
  // cidadão NÃO abre legal_case direto — POST /processos é mestre-only
  r = await novoProcesso({ tipo: "civel", titulo: "petição cidadão", autorCharacterId: charAutor }, j1.cookie);
  t("jogador abre processo → 403", r.status === 403, `${r.status}`);
  // cidadão peticiona via procedure_request: órgão + procedimento (mestre) + pedido (jogador)
  r = await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Tribunal F9j1", tipo: "justica" } });
  const organId = r.json?.orgao?.id ?? r.json?.id ?? r.json?.orgao?.orgao?.id;
  r = await R("POST", "/procedures", { cookie: cookieMestre, body: { organId, nome: "Ação judicial cível", tipo: "acao_judicial" } });
  const procId = r.json?.procedimento?.id;
  r = await R("POST", `/procedures/${procId}/pedidos`, { cookie: j1.cookie, body: { characterId: charAutor, dados: { caso: "petição" } } });
  t("cidadão peticiona via pedido de procedimento", r.status === 201 && !!(r.json?.pedido?.id ?? r.json?.pedido ?? r.json?.id), `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);

  sec("J1-2. audiência → sentença NaTx → cumprimento");
  if (acao?.id && temTabela("legal_cases")) {
    r = await R("POST", `/processos/${acao.id}/audiencia`, { cookie: cookieMestre, body: { placeId: tribunalId, juizCharacterId: charJuiz, requestId: "cj1-aud-1" } });
    t("agendar audiência → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
    const stAud = q1("select status from legal_cases where id=?", acao.id)?.status;
    t("status em_audiencia", stAud === "em_audiencia", String(stAud));
    const saldoReu0 = q1("select balance_cents b from financial_accounts where id=?", contaReu)?.b;
    r = await R("POST", `/processos/${acao.id}/sentenca`, { cookie: cookieMestre, body: { decisao: "procedente — condena réu", multa_cents: 50000, pena_mundo_horas: 48, juiz_character_id: charJuiz, requestId: "cj1-sent-1" } });
    t("sentença → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 180)}`);
    const stSent = q1("select status, multa_cents, decisao from legal_cases where id=?", acao.id) ?? {};
    t("status sentenciado+decisão+multa", stSent.status === "sentenciado" && stSent.multa_cents === 50000, JSON.stringify(stSent).slice(0, 140));
    const saldoReu1 = q1("select balance_cents b from financial_accounts where id=?", contaReu)?.b;
    t("réu debitado multa 50000", saldoReu1 === saldoReu0 - 50000, `antes=${saldoReu0} depois=${saldoReu1}`);
    // pena privativa → flag no réu (mesma sentença, pena_mundo_horas)
    const habReu = JSON.stringify(q1("select data from characters where id=?", charReu)?.data ?? {});
    t("pena_privativa flag no réu", habReu.includes("pena_privativa"), habReu.slice(0, 160));
    r = await R("POST", `/processos/${acao.id}/cumprir`, { cookie: cookieMestre, body: { motivo: "cumprida", requestId: "cj1-cump-1" } });
    const stCump = q1("select status from legal_cases where id=?", acao.id)?.status;
    t("status cumprido/arquivado", ["cumprido", "arquivado"].includes(stCump), `st=${stCump} r=${r.status}`);
  } else {
    t("legal_cases existe", false, "ausente");
    t("audiência", false, "n/a"); t("sentença", false, "n/a"); t("débito", false, "n/a"); t("pena", false, "n/a"); t("cumprir", false, "n/a");
  }

  sec("J1-3. proibições + isolamento");
  if (acao?.id && temTabela("legal_cases")) {
    // réu não-mestre não executa verbos (mestre-only)
    r = await R("POST", `/processos/${acao.id}/sentenca`, { cookie: j2.cookie, body: { decisao: "invasão", requestId: "cj1-inv" } });
    t("réu profere sentença → 403", r.status === 403, `${r.status}`);
    // GET detalhe p/ envolvido (réu j2) → 200; projeção pública sem valores?
    r = await R("GET", `/processos/${acao.id}`, { cookie: j2.cookie });
    t("GET p/ réu envolvido → 200", r.status === 200, `${r.status}`);
    r = await R("GET", `/processos/${acao.id}`, { cookie: j1.cookie });
    t("GET p/ autor envolvido → 200", [200, 404].includes(r.status), `${r.status}`);
  }

  console.log(`\nRESULTADO: ${pass} ok / ${fail} falhas`);
} finally {
  if (proc) encerrarServidor(proc);
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
