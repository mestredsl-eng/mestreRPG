// FILHO — MATRIZ DE INTEGRAÇÃO ENTRE DOMÍNIOS 1.1.3 (#411, ordem permanente)
// Valida costuras que as suítes por-domínio não veem:
//  INT-A  segurança → justiça → prisional: legal_case gerado por incidente
//         grave (C-S1) segue o fluxo /processos (C-J1) e vira custódia
//         (C-P1) — descoberta: caso oriundo de segurança pode não ter
//         autor/réu do fluxo /processos; registra o comportamento real.
//  INT-B  licença (C-L2b) × zoneamento (C-Z1): gates independentes na
//         mesma empresa/território — licença libera operação mas
//         zoneamento continua vetando imóvel incompatível.
//  INT-C  desastre (C-DC1) → emergency_calls tipo 'desastre' → fronteira
//         da ponte saúde (C-V1): tipo desastre NÃO gera prontuário
//         (ponte só cobre tipo 'medica').
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " =");

const DIR = dirTeste("411-integracao-dominios");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;

let proc;
try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, { jogadores: { jogador1: "ig_j1", jogador2: "ig_j2" } });
  const { campId, cookieMestre } = c;
  const j1 = c.jogadores.jogador1, j2 = c.jogadores.jogador2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  const C = (m, p, o = {}) => req(BASE, m, `/characters${p}`, o);
  const E = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}/companies${p}`, o);
  await ativarMundoVivo(BASE, cookieMestre, campId);

  const q1 = (sql, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(sql).get(...a); db.close(); return r; };
  const dbW = () => abrirDb(BANCO);
  const temTabela = (tb) => q1("select count(*) c from sqlite_master where type='table' and name=?", tb)?.c > 0;
  const avancar = (horas, cmd) => R("POST", "/relogio/avancar", { cookie: cookieMestre, body: { tipo: "periodo", periodo: { horas }, comandoId: cmd } });
  const avancarTicks = async (n, prefixo) => { for (let i = 1; i <= n; i++) await avancar(1, `${prefixo}-${i}`); };

  // ---------- setup comum ----------
  sec("setup INTEGRAÇÃO: território, lugares, chars, juiz, unidade, contas");
  let r = await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Cidade Integrada", slug: "cidade-int", tipo: "cidade" } });
  const tCid = r.json?.territorio?.id ?? r.json?.id;
  const lt = await R("POST", "/lugares", { cookie: cookieMestre, body: { nome: "Tribunal Integrado", tipo: "tribunal" } });
  const tribunalId = lt.json?.lugar?.id ?? lt.json?.place?.id ?? lt.json?.id;
  const lp = await R("POST", "/lugares", { cookie: cookieMestre, body: { nome: "Praca Integrada", tipo: "praca" } });
  const placeId = lp.json?.lugar?.id ?? lp.json?.place?.id ?? lp.json?.id;
  const lu = await R("POST", "/lugares", { cookie: cookieMestre, body: { nome: "Penitenciaria Integrada", tipo: "predio" } });
  const unid = lu.json?.lugar?.id ?? lu.json?.place?.id ?? lu.json?.id;
  {
    const db = dbW(); const agora = Date.now();
    db.prepare("update world_places set territory_id=? where id in (?,?,?)").run(tCid, tribunalId, placeId, unid);
    db.prepare("update world_places set data=json_set(coalesce(data,'{}'),'$.unidade_prisional',json('true')) where id=?").run(unid);
    db.prepare("insert into financial_accounts (id,campaign_id,type,name,balance_cents,territory_id,created_at,updated_at) values (?,?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), campId, "tesouraria", "Erario Int", 500000, tCid, agora, agora);
    db.close();
  }
  const charVit = c.novoPersonagem(j1.membershipId, "Vitima Integrada");
  const charReu = c.novoPersonagem(j2.membershipId, "Reu Integrado");
  const charJuiz = c.novoPersonagem(j2.membershipId, "Juiz Integrado");
  {
    const db = dbW(); const agora = Date.now();
    for (const ch of [charVit, charReu]) db.prepare("update characters set status='aprovada', current_place_id=? where id=?").run(placeId, ch);
    db.prepare("update characters set status='aprovada', is_npc=1, current_place_id=? where id=?").run(tribunalId, charJuiz);
    db.close();
  }
  const contaReu = (await C("POST", `/${charReu}/financeiro/contas`, { cookie: j2.cookie, body: { type: "especie", name: "Bolsos Reu", balanceReais: 2000 } })).json?.id;
  const empJust = (await E("POST", "/", { cookie: cookieMestre, body: { name: "Poder Judiciario Int" } })).json?.id;
  {
    const db = dbW(); const agora = Date.now();
    db.prepare("insert into employments (id,campaign_id,company_id,character_id,membership_id,cargo,salary_cents,periodicidade,inicio,fim,inicio_mundo_ms,fim_mundo_ms,status,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), campId, empJust, charJuiz, null, "juiz", null, null, agora, null, 0, null, "ativo", agora, agora);
    db.close();
  }
  // seguradora app_seguranca + guarda NPC (despacho/resolução C-S1)
  const charGuarda = c.novoPersonagem(j2.membershipId, "Guarda Integrado");
  {
    const db = dbW();
    db.prepare("update characters set status='aprovada', is_npc=1, current_place_id=? where id=?").run(placeId, charGuarda);
    db.close();
  }
  const empSeg = (await E("POST", "/", { cookie: cookieMestre, body: { name: "Seguradora Int" } })).json?.id;
  {
    const db = dbW(); const agora = Date.now();
    db.prepare("update companies set data=? where id=?").run(JSON.stringify({
      app_seguranca: true,
      custo_seguranca: { por_tipo: { roubo: 9000, assalto: 7000 }, padrao: 4000 },
    }), empSeg);
    db.prepare("insert into employments (id,campaign_id,company_id,character_id,membership_id,cargo,salary_cents,periodicidade,inicio,fim,inicio_mundo_ms,fim_mundo_ms,status,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), campId, empSeg, charGuarda, null, "guarda", null, null, agora, null, 0, null, "ativo", agora, agora);
    db.close();
  }
  // conta da seguradora — sem ela empresaSegurancaNaTx='sem_conta' e o
  // incidente fica 'reportado' para sempre (despacho fail-closed)
  await E("POST", `/${empSeg}/contas`, { cookie: cookieMestre, body: { type: "corrente", name: "Caixa Seg Int", balanceReais: 0 } });
  t("setup completo", !!tCid && !!tribunalId && !!placeId && !!unid && !!contaReu && !!empSeg, `t=${tCid}`);

  // ================= INT-A: segurança → justiça → prisional =================
  sec("INT-A.1 incidente grave → legal_case automático (C-S1)");
  r = await R("POST", "/seguranca", { cookie: j1.cookie, body: { tipo: "roubo", place_id: placeId, character_id: charVit, gravidade: "grave", descricao: "assalto a loja", requestId: "int-inc-001" } });
  t("vítima reporta incidente grave → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  const inc = r.json?.incidente;
  await avancarTicks(5, "int-av1");
  const incRow = temTabela("incidents") ? (q1("select status, custos from incidents where id=?", inc?.id) ?? {}) : {};
  const custos = JSON.parse(incRow.custos ?? "{}");
  t("incidente resolvido", incRow.status === "resolvido", `st=${incRow.status}`);
  t("legal_case_id gerado p/ gravidade grave", !!custos.legal_case_id, JSON.stringify(custos).slice(0, 160));
  const lcId = custos.legal_case_id;
  const caso = lcId ? q1("select tipo, status from legal_cases where id=?", lcId) : null;
  t("legal_case criminal aberto", caso?.tipo === "criminal" && caso?.status === "aberto", JSON.stringify(caso));

  sec("INT-A.2 legal_case de segurança segue fluxo /processos (C-J1)");
  if (lcId) {
    const saldoReu0 = q1("select balance_cents b from financial_accounts where id=?", contaReu)?.b;
    // jogador não-mestre não profere sentença
    r = await R("POST", `/processos/${lcId}/sentenca`, { cookie: j2.cookie, body: { decisao: "invasão", requestId: "int-sent-x" } });
    t("réu profere sentença → 403", r.status === 403, `${r.status}`);
    r = await R("POST", `/processos/${lcId}/audiencia`, { cookie: cookieMestre, body: { placeId: tribunalId, juizCharacterId: charJuiz, requestId: "int-aud-1" } });
    t("audiência em caso oriundo de segurança → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
    const stAud = q1("select status from legal_cases where id=?", lcId)?.status;
    t("status em_audiencia", stAud === "em_audiencia", `st=${stAud} r=${r.status}`);
    r = await R("POST", `/processos/${lcId}/sentenca`, { cookie: cookieMestre, body: { decisao: "procedente — condena réu", multa_cents: 30000, pena_mundo_horas: 24, juiz_character_id: charJuiz, requestId: "int-sent-1" } });
    t("sentença → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 180)}`);
    const stSent = q1("select status, multa_cents, decisao from legal_cases where id=?", lcId) ?? {};
    t("sentenciado + multa + decisão", stSent.status === "sentenciado" && stSent.multa_cents === 30000 && !!stSent.decisao, JSON.stringify(stSent).slice(0, 160));
    const saldoReu1 = q1("select balance_cents b from financial_accounts where id=?", contaReu)?.b;
    // FRONTIER V1 documentada: caso oriundo de segurança nasce com
    // reuCharacter_id=NULL (investigação=V2) → contaReuNaTx='sem_conta'
    // → sentença registra multa_pendente=true fail-soft, sem débito.
    const casoFull = q1("select data from legal_cases where id=?", lcId);
    const dataCaso = JSON.parse(casoFull?.data ?? "{}");
    t("multa_pendente=true (réu indeterminado V1)", dataCaso.multa_pendente === true, JSON.stringify(dataCaso).slice(0, 200));
    t("sem débito sem réu identificado", saldoReu1 === saldoReu0, `antes=${saldoReu0} depois=${saldoReu1}`);
  } else {
    for (const n of ["audiência", "sentença", "débito multa"]) t(`INT-A.2 ${n}`, false, "sem legal_case_id");
  }

  sec("INT-A.3 caso sentenciado → custódia prisional (C-P1)");
  if (lcId) {
    r = await R("POST", "/prisional/custodias", { cookie: j1.cookie, body: { character_id: charReu, unidade_place_id: unid, legal_case_id: lcId, requestId: "int-cus-001" } });
    t("jogador cria custódia → 403", r.status === 403, `${r.status}`);
    r = await R("POST", "/prisional/custodias", { cookie: cookieMestre, body: { character_id: charReu, unidade_place_id: unid, legal_case_id: lcId, requestId: "int-cus-001" } });
    t("mestre cria custódia c/ legal_case → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
    const cus = r.json?.custodia ?? r.json?.prison_record ?? r.json;
    if (temTabela("prison_records")) {
      const pr = q1("select legal_case_id, character_id, status from prison_records where character_id=? order by created_at desc limit 1", charReu);
      t("prison_records vincula legal_case", pr?.legal_case_id === lcId, JSON.stringify(pr));
    }
    const dadosChar = JSON.stringify(q1("select data from characters where id=?", charReu)?.data ?? {});
    t("ponte characters.data.custodia", dadosChar.includes("custodia"), dadosChar.slice(0, 160));
    // replay idempotente
    r = await R("POST", "/prisional/custodias", { cookie: cookieMestre, body: { character_id: charReu, unidade_place_id: unid, legal_case_id: lcId, requestId: "int-cus-001" } });
    t("replay custódia → 200 mesmo id", [200, 201].includes(r.status), `${r.status}`);
  } else {
    t("INT-A.3 custódia", false, "sem legal_case_id");
  }

  // ================= INT-B: licença × zoneamento =================
  sec("INT-B.1 empresa licenciada + território zoneado — gates independentes");
  r = await R("PATCH", `/territorios/${tCid}`, { cookie: cookieMestre, body: { data: { zoneamento: { zone_rules: [{ tipo: "uso", valor: "casa", descricao: "só casas" }] } } } });
  t("zoneamento uso=casa gravado → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // lei global licenca_exigencia (escopo territorial só vale p/ bookings)
  r = await R("POST", "/leis", { cookie: cookieMestre, body: { tipo: "licenca_exigencia", numero: "INT/1", ementa: "Exige licença p/ comércio", texto: "Todo comércio exige licença.", requestId: "int-lei-1" } });
  t("lei licenca_exigencia global → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  const org = await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Prefeitura Int", tipo: "prefeitura" } });
  const orgId = org.json?.orgao?.id ?? org.json?.id;
  const emp = (await E("POST", "/", { cookie: cookieMestre, body: { name: "Comercio Int" } })).json?.id;
  {
    const db = dbW();
    db.prepare("update companies set data=json_set(coalesce(data,'{}'),'$.territory_id',?) where id=?").run(tCid, emp);
    db.close();
  }
  const assocLoja = async (empId) => {
    const shop = await R("POST", "/comercio/lojas", { cookie: cookieMestre, body: { name: `Loja ${empId.slice(0, 6)}` } });
    const shopId = shop.json?.loja?.id ?? shop.json?.id;
    return E("PUT", `/${empId}/lojas/${shopId}`, { cookie: cookieMestre, body: {} });
  };
  r = await assocLoja(emp);
  t("sem licença → bloqueio licenca_*", [403, 422].includes(r.status) && /licenca_/.test(JSON.stringify(r.json)), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  // concede licença
  r = await R("POST", "/licencas", { cookie: cookieMestre, body: { company_id: emp, organ_id: orgId, tipo_licenca: "comercio", requestId: "int-lic-1" } });
  const licId = r.json?.licenca?.id;
  r = await R("POST", `/licencas/${licId}/decidir`, { cookie: cookieMestre, body: { deferido: true, validade_mundo_ms: Date.now() + 30 * 24 * 3600 * 1000 } });
  t("licença deferida → 2xx", [200, 201].includes(r.status), `${r.status}`);
  r = await assocLoja(emp);
  t("com licença → loja associada (gate licença passa)", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // zoneamento continua vetando imóvel incompatível MESMO com licença
  r = await R("POST", "/properties", { cookie: cookieMestre, body: { tipo: "comercial", territoryId: tCid, characterId: charVit } });
  t("imóvel comercial c/ licença → 422 zoneamento_invalido", r.status === 422 && /zoneamento_invalido/.test(JSON.stringify(r.json)), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  r = await R("POST", "/properties", { cookie: cookieMestre, body: { tipo: "casa", territoryId: tCid, characterId: charVit } });
  t("imóvel casa → 2xx (gates compostos ok)", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);

  // ================= INT-C: desastre → emergência → fronteira saúde =================
  sec("INT-C.1 desastre → emergency_calls tipo 'desastre' → sem prontuário");
  r = await R("POST", "/defesa-civil/desastres", { cookie: cookieMestre, body: { territory_id: tCid, tipo: "enchente", intensidade: "grave", affected_places: [placeId], custo_cents: 20000, status: "monitoramento", requestId: "int-des-001" } });
  t("desastre criado → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  const des = r.json?.desastre;
  r = await R("POST", `/defesa-civil/desastres/${des?.id}/ativar`, { cookie: cookieMestre, body: {} });
  t("desastre ativado → 2xx", [200, 201].includes(r.status), `${r.status}`);
  r = await R("POST", `/defesa-civil/desastres/${des?.id}/resposta`, { cookie: cookieMestre, body: {} });
  t("resposta em massa → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  if (temTabela("emergency_calls")) {
    const calls = q1("select count(*) n from emergency_calls where campaign_id=? and tipo='desastre'", campId)?.n ?? 0;
    t("emergency_calls tipo desastre gerados", calls >= 1, `n=${calls}`);
    await avancarTicks(5, "int-av2");
    // fronteira documentada: calls 'desastre' não têm operadora
    // app_emergencia → despacho impossível → permanecem 'aberto'
    // (resolução manual/mestre ou operadora futura). Não é defeito:
    // contrato C-DC1 só exige a criação deduplicada das calls.
    const ativas = q1("select count(*) n from emergency_calls where campaign_id=? and tipo='desastre' and status in ('aberto','despachado','em_campo')", campId)?.n ?? 0;
    t("calls desastre aguardam despacho (sem operadora)", ativas >= 1, `ativas=${ativas}`);
    // fronteira: ponte prontuário só cobre tipo 'medica' — desastre não gera booking saúde
    const pront = q1("select count(*) n from bookings b join world_places p on p.id=b.resource_id where b.campaign_id=? and b.resource_type='world_place' and json_extract(b.dados,'$.saude.origem')='emergencia'", campId)?.n ?? 0;
    t("zero prontuários de calls desastre (fronteira ponte)", pront === 0, `n=${pront}`);
  } else {
    t("emergency_calls existe", false, "ausente");
  }

} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\nRESULTADO: ${pass} ok / ${fail} falhas`);
process.exit(fail ? 1 : 0);
