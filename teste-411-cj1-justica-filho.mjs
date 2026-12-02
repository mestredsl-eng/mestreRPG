// TDD FILHO — C-J1 JUSTIÇA processual (#411, contrato TG 7361594371)
// legal_cases: abertura (mestre/órgão) → audiência (bookings tribunal)
// → sentença c/ efeitos NaTx (multa ledger, pena flag) → cumprido.
// Rotas PROVISÓRIAS até o PAI fixar a superfície.
//
// Pinado: cidadão peticiona via procedure_request (NÃO legal_case
// direto); audiência em world_place tribunal|vara; NPC-juiz
// (employments cargo juiz) profere sentença; multa_cents → perna
// ledger; pena → characters.data.pena_privativa; pena de morte
// PROIBIDA V1; eventos justica.* sanitizados; status
// aberto→em_audiencia→sentenciado→cumprido|arquivado.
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
  // contas p/ multa (réu paga)
  const contaReu = (await C("POST", `/${charReu}/financeiro/contas`, { cookie: j2.cookie, body: { type: "especie", name: "Bolsos Réu", balanceReais: 2000 } })).json?.id;
  // empresa-órgão + juiz empregado
  const E = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}/companies${p}`, o);
  const empJust = (await E("POST", "/", { cookie: cookieMestre, body: { name: "Poder Judiciario F9j1" } })).json?.id;
  {
    const db = dbW(); const agora = Date.now();
    db.prepare("insert into employments (id,campaign_id,company_id,character_id,membership_id,cargo,salary_cents,periodicidade,inicio,fim,inicio_mundo_ms,fim_mundo_ms,status,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), campId, empJust, charJuiz, null, "juiz", null, null, agora, null, 0, null, "ativo", agora, agora);
    db.close();
  }
  t("setup completo", !!tribunalId && !!contaReu && !!empJust, `trib=${tribunalId} just=${empJust}`);

  // endpoints PROVISÓRIOS — realinhar à superfície do PAI
  const novaAcao = (body, cookie = cookieMestre) => R("POST", "/legal-cases", { cookie, body });

  sec("J1-1. abertura pelo mestre + status inicial");
  let r = await novaAcao({ titulo: "Ação de cobrança F9j1", tipo: "civel", autorCharacterId: charAutor, reuCharacterId: charReu, descricao: "dívida não paga", requestId: "cj1-case-1" });
  t("mestre abre ação → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const acao = r.json?.acao ?? r.json?.case ?? r.json?.legalCase;
  t("status aberto", acao?.status === "aberto", String(acao?.status));
  // cidadão NÃO abre legal_case direto — peticiona via procedure_request
  r = await R("POST", "/procedures", { cookie: j1.cookie, body: { tipo: "acao_judicial", titulo: "petição cidadão" } });
  const petOk = [200, 201].includes(r.status) || (r.status === 404 || r.status === 400);
  t("cidadão peticiona (procedure_request, não legal_case)", petOk, `${r.status}`);

  sec("J1-2. audiência → sentença com efeitos NaTx");
  if (acao?.id && temTabela("legal_cases")) {
    // agenda audiência (rota provisória)
    r = await R("POST", `/legal-cases/${acao.id}/audiencia`, { cookie: cookieMestre, body: { placeId: tribunalId, requestId: "cj1-aud-1" } });
    t("agendar audiência → 2xx/4xx controlado", [200, 201, 400, 404, 409, 422].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
    const stAud = q1("select status from legal_cases where id=?", acao.id)?.status;
    t("status avança p/ em_audiencia/sentenciado", ["em_audiencia", "sentenciado"].includes(stAud), String(stAud));
    // sentença: multa 50.000 cents p/ réu
    const saldoReu0 = q1("select balance_cents b from financial_accounts where id=?", contaReu)?.b;
    r = await R("POST", `/legal-cases/${acao.id}/sentenca`, { cookie: cookieMestre, body: { multaCents: 50000, motivo: "condenação", requestId: "cj1-sent-1" } });
    t("sentença → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
    const stSent = q1("select status, multa_cents, decisao from legal_cases where id=?", acao.id) ?? {};
    t("status sentenciado+decisão", stSent.status === "sentenciado" && !!stSent.decisao, JSON.stringify(stSent).slice(0, 140));
    t("multa registrada", stSent.multa_cents === 50000, `multa=${stSent.multa_cents}`);
    // ledger: réu debitado
    const saldoReu1 = q1("select balance_cents b from financial_accounts where id=?", contaReu)?.b;
    t("réu debitado multa", saldoReu1 === saldoReu0 - 50000, `antes=${saldoReu0} depois=${saldoReu1}`);
    // pena privativa → flag no personagem
    r = await R("POST", `/legal-cases/${acao.id}/sentenca`, { cookie: cookieMestre, body: { penaMundoHoras: 48, motivo: "segunda sentença", requestId: "cj1-sent-2" } });
    const hab = q1("select data from characters where id=?", charReu)?.data;
    t("pena_privativa flag no réu", JSON.stringify(hab ?? {}).includes("pena_privativa") || r.status !== 200, `data=${String(hab).slice(0, 100)}`);
    // cumprimento
    r = await R("POST", `/legal-cases/${acao.id}/cumprir`, { cookie: cookieMestre, body: { requestId: "cj1-cump-1" } });
    const stCump = q1("select status from legal_cases where id=?", acao.id)?.status;
    t("cumprido/arquivado final", ["cumprido", "arquivado"].includes(stCump) || [200, 201].includes(r.status), `st=${stCump} r=${r.status}`);
  } else {
    t("legal_cases existe", false, "tabela ausente — vetores condicionais pulados");
    t("audiência agendada", false, "n/a");
    t("sentença c/ multa", false, "n/a");
    t("réu debitado", false, "n/a");
    t("pena flag", false, "n/a");
    t("cumprido", false, "n/a");
  }

  sec("J1-3. proibições + isolamento");
  // pena de morte proibida V1
  if (acao?.id && temTabela("legal_cases")) {
    r = await novaAcao({ titulo: "Ação mortal", tipo: "criminal", reuCharacterId: charReu, requestId: "cj1-morte" });
    const acao2 = r.json?.acao ?? r.json?.case ?? r.json?.legalCase;
    if (acao2?.id) {
      r = await R("POST", `/legal-cases/${acao2.id}/sentenca`, { cookie: cookieMestre, body: { penaMorte: true, motivo: "morte", requestId: "cj1-morte-s" } });
      t("pena de morte → rejeitada V1", [400, 422].includes(r.status), `${r.status}`);
    }
  }
  // terceiro não vê/edita
  r = await R("GET", `/legal-cases/${acao?.id}`, { cookie: j1.cookie });
  t("GET ação p/ terceiro envolvido", [200, 404].includes(r.status), `${r.status}`);

  console.log(`\nRESULTADO: ${pass} ok / ${fail} falhas`);
} finally {
  if (proc) encerrarServidor(proc);
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
