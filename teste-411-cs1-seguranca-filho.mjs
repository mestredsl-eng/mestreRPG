// TDD FILHO — C-S1 SEGURANÇA (#411, contrato-iii TG 7361619933)
// Realinhada à superfície real da PR #487: POST/GET /seguranca
// (+/:id, /:id/arquivar), snake_case, {incidente} detalhe/público.
//
// Pinado: empresa app_seguranca (espelho app_emergencia); despacho NPC
// empregado ativo cargo guarda|policial is_npc sem incidente ativa;
// resolução por ticks (settings.regras.seguranca_tempo_resolucao,
// default 3); rateio fail-soft erário território → chamador → operadora
// absorve; insuficiência → cobranca_pendente; gravidade grave →
// legal_case criminal automático + custos.legal_case_id; eventos
// seguranca.* sanitizados; arquivar mestre; requestId+payloadHash.
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " =");

const DIR = dirTeste("411-cs1-seguranca-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;

let proc;
try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, { jogadores: { jogador1: "jog1", jogador2: "jog2" } });
  const { campId, cookieMestre } = c;
  const j1 = c.jogadores.jogador1, j2 = c.jogadores.jogador2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, cookieMestre, campId);

  const q1 = (sql, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(sql).get(...a); db.close(); return r; };
  const dbW = () => abrirDb(BANCO);
  const temTabela = (tb) => q1("select count(*) c from sqlite_master where type='table' and name=?", tb)?.c > 0;
  const incDb = (id) => temTabela("incidents") ? q1("select * from incidents where id=?", id) : null;
  const saldo = (id) => q1("select balance_cents b from financial_accounts where id=?", id)?.b;

  sec("setup C-S1: território+tesouraria, lugar, vitima, guarda NPC, seguradora");
  let r = await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Cid F9s1", slug: "cid-f9s1", tipo: "cidade" } });
  const tCid = r.json?.territorio?.id;
  const l = await R("POST", "/lugares", { cookie: cookieMestre, body: { nome: "Loja F9s1", tipo: "comercio" } });
  const placeId = l.json?.lugar?.id ?? l.json?.place?.id ?? l.json?.id;
  // lugar SEM território → rateio cai p/ chamador (sem erário)
  const l2 = await R("POST", "/lugares", { cookie: cookieMestre, body: { nome: "Rua F9s1", tipo: "via" } });
  const placeSemTerr = l2.json?.lugar?.id ?? l2.json?.place?.id ?? l2.json?.id;
  {
    const db = dbW(); const agora = Date.now();
    db.prepare("update world_places set territory_id=? where id=?").run(tCid, placeId);
    db.prepare("insert into financial_accounts (id,campaign_id,type,name,balance_cents,territory_id,created_at,updated_at) values (?,?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), campId, "tesouraria", "Tesouraria Seg", 0, tCid, agora, agora);
    db.close();
  }
  const charVit = c.novoPersonagem(j1.membershipId, "Vitima F9s1");
  const charGuarda = c.novoPersonagem(j2.membershipId, "Guarda F9s1");
  const charOutro = c.novoPersonagem(j2.membershipId, "Outro F9s1");
  {
    const db = dbW();
    db.prepare("update characters set status='aprovada', current_place_id=? where id=?").run(placeId, charVit);
    db.prepare("update characters set status='aprovada', is_npc=1, current_place_id=? where id=?").run(placeId, charGuarda);
    db.prepare("update characters set status='aprovada' where id=?").run(charOutro);
    db.close();
  }
  // conta pix da vítima (rateio chamador)
  {
    const db = dbW(); const agora = Date.now();
    db.prepare("insert into financial_accounts (id,campaign_id,type,name,balance_cents,character_id,created_at,updated_at) values (?,?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), campId, "pix", "Conta Vit", 0, charVit, agora, agora);
    db.close();
  }
  // seguradora app_seguranca + custo_seguranca {por_tipo,padrao} + conta
  const E = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}/companies${p}`, o);
  const empSeg = (await E("POST", "/", { cookie: cookieMestre, body: { name: "Seguradora F9s1" } })).json?.id;
  {
    const db = dbW();
    db.prepare("update companies set data=? where id=?").run(JSON.stringify({
      app_seguranca: true,
      custo_seguranca: { por_tipo: { roubo: 9000, assalto: 7000 }, padrao: 4000 },
    }), empSeg);
    db.close();
  }
  const contaSeg = empSeg ? (await E("POST", `/${empSeg}/contas`, { cookie: cookieMestre, body: { type: "corrente", name: "Caixa Seg", balanceReais: 0 } })).json?.id : null;
  {
    const db = dbW(); const agora = Date.now();
    db.prepare("insert into employments (id,campaign_id,company_id,character_id,membership_id,cargo,salary_cents,periodicidade,inicio,fim,inicio_mundo_ms,fim_mundo_ms,status,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), campId, empSeg, charGuarda, null, "guarda", null, null, agora, null, 0, null, "ativo", agora, agora);
    db.close();
  }
  t("setup completo", !!tCid && !!placeId && !!empSeg && !!contaSeg, `cid=${tCid} seg=${empSeg}`);

  const novoInc = (body, cookie) => R("POST", "/seguranca", { cookie, body });
  const avancar = (horas, cmd) => R("POST", "/relogio/avancar", { cookie: cookieMestre, body: { tipo: "periodo", periodo: { horas }, comandoId: cmd } });
  const avancarTicks = async (n, prefixo) => { for (let i = 1; i <= n; i++) await avancar(1, `${prefixo}-${i}`); };

  sec("S1-1. reporte + despacho + idempotência + projeção");
  // erário com saldo p/ rateio
  {
    const db = dbW();
    const erId = q1("select id from financial_accounts where territory_id=? and type='tesouraria' and campaign_id=?", tCid, campId)?.id;
    db.prepare("update financial_accounts set balance_cents=100000 where id=?").run(erId);
    db.close();
  }
  r = await novoInc({ tipo: "roubo", place_id: placeId, character_id: charVit, gravidade: "leve", descricao: "furto na loja", requestId: "cs1-inc-001" }, j1.cookie);
  t("vítima reporta → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 180)}`);
  const inc1 = r.json?.incidente;
  t("status despachado/em_atuacao (guarda livre)", ["em_atuacao", "despachado", "reportado"].includes(inc1?.status), String(inc1?.status));
  const st1 = incDb(inc1?.id) ?? {};
  t("despachado_para guarda NPC", !!st1.despachado_para_id, `st=${st1.status} desp=${st1.despachado_para_id}`);
  // replay
  r = await novoInc({ tipo: "roubo", place_id: placeId, character_id: charVit, gravidade: "leve", descricao: "furto na loja", requestId: "cs1-inc-001" }, j1.cookie);
  t("replay requestId → mesmo id", r.status === 200 && r.json?.incidente?.id === inc1?.id, `${r.status}`);
  r = await novoInc({ tipo: "assalto", place_id: placeId, requestId: "cs1-inc-001" }, j1.cookie);
  t("requestId divergente → 409", r.status === 409, `${r.status}`);
  // terceiro vê projeção pública sanitizada
  r = await R("GET", `/seguranca/${inc1.id}`, { cookie: j2.cookie });
  const detPub = JSON.stringify(r.json ?? {});
  t("GET p/ não-envolvido → sem descricao/custos", r.status === 200 && !detPub.includes("furto na loja") && !detPub.includes("custo"), detPub.slice(0, 160));
  // validações
  r = await novoInc({ tipo: "inexistente", place_id: placeId }, j1.cookie);
  t("tipo inválido → 400", r.status === 400, `${r.status}`);
  r = await novoInc({ tipo: "roubo", place_id: "place-inexistente" }, j1.cookie);
  t("lugar inexistente → 404", r.status === 404, `${r.status}`);
  r = await novoInc({ tipo: "roubo", character_id: "char-inexistente" }, j1.cookie);
  t("personagem inválido → 422/404", [404, 422].includes(r.status), `${r.status}`);
  // segundo incidente em lugar sem território, reportado pela vítima → rateio chamador
  r = await novoInc({ tipo: "perturbacao", place_id: placeSemTerr, character_id: charVit, requestId: "cs1-inc-002" }, j1.cookie);
  t("segundo incidente → 201", r.status === 201, `${r.status}`);
  const inc2 = r.json?.incidente;

  sec("S1-2. resolução por ticks + rateio erário→chamador→operadora");
  // ticks default 3 → avança 4h
  await avancarTicks(5, "cs1-av1");
  const stRes = incDb(inc1?.id) ?? {};
  t("incidente resolvido", stRes.status === "resolvido", `st=${stRes.status}`);
  const custos1 = JSON.parse(stRes.custos ?? "{}");
  t("rateado p/ erario", custos1.rateado_para === "erario", `rateado=${custos1.rateado_para}`);
  const erId = q1("select id from financial_accounts where territory_id=? and type='tesouraria' and campaign_id=?", tCid, campId)?.id;
  t("erário debitado 9000 (roubo)", saldo(erId) === 100000 - 9000, `er=${saldo(erId)}`);
  const opId = q1("select id from financial_accounts where company_id=?", empSeg)?.id;
  t("erário→operadora: op creditada 9000", saldo(opId) === 9000, `op=${saldo(opId)}`);
  // força saldo do chamador p/ rateio (erário do placeId segue zerado p/ inc3)
  {
    const db = dbW();
    db.prepare("update financial_accounts set balance_cents=50000 where character_id=? and type='pix'").run(charVit);
    db.close();
  }
  await avancarTicks(5, "cs1-av2");
  const stRes2 = incDb(inc2?.id) ?? {};
  const custos2 = JSON.parse(stRes2.custos ?? "{}");
  t("incidente 2 resolvido", stRes2.status === "resolvido", `st=${stRes2.status}`);
  t("rateado p/ chamador (erário zerado)", custos2.rateado_para === "chamador", `rateado=${custos2.rateado_para}`);
  const contaVit = q1("select id,balance_cents b from financial_accounts where character_id=? and type='pix'", charVit)?.id;
  t("vítima debitada 4000 (perturbacao padrao)", saldo(contaVit) === 50000 - 4000, `vit=${saldo(contaVit)}`);

  sec("S1-3. gravidade grave → legal_case automático + arquivar");
  r = await novoInc({ tipo: "assalto", place_id: placeId, character_id: charVit, gravidade: "grave", descricao: "assalto armado", requestId: "cs1-inc-003" }, j1.cookie);
  const inc3 = r.json?.incidente;
  t("incidente grave → 201", r.status === 201, `${r.status}`);
  await avancarTicks(5, "cs1-av3");
  const stRes3 = incDb(inc3?.id) ?? {};
  const custos3 = JSON.parse(stRes3.custos ?? "{}");
  t("grave resolvido", stRes3.status === "resolvido", `st=${stRes3.status}`);
  t("legal_case_id gravado", !!custos3.legal_case_id, JSON.stringify(custos3).slice(0, 160));
  if (custos3.legal_case_id && temTabela("legal_cases")) {
    const caso = q1("select tipo, status from legal_cases where id=?", custos3.legal_case_id);
    t("legal_case criminal aberto", caso?.tipo === "criminal" && caso?.status === "aberto", JSON.stringify(caso));
  }
  // arquivar: jogador → 403; mestre → 200
  r = await R("POST", `/seguranca/${inc1.id}/arquivar`, { cookie: j1.cookie, body: {} });
  t("jogador arquiva → 403", r.status === 403, `${r.status}`);
  r = await R("POST", `/seguranca/${inc3.id}/arquivar`, { cookie: cookieMestre, body: { motivo: "encerrado" } });
  t("mestre arquiva → 200", r.status === 200, `${r.status}`);
  const stArq = incDb(inc3?.id)?.status;
  t("status arquivado", stArq === "arquivado", String(stArq));
  // eventos
  if (temTabela("civil_registry_events")) {
    const ev = q1("select count(*) c from civil_registry_events where campaign_id=? and acao like 'seguranca.%'", campId)?.c ?? 0;
    t("eventos seguranca.* emitidos", ev >= 3, `n=${ev}`);
  }

} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\nRESULTADO: ${pass} ok / ${fail} falhas`);
process.exit(fail ? 1 : 0);
