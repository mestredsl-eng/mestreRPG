// TDD FILHO — C-V2 EMERGÊNCIA + SOCORRO (#411, contrato TG 7361594371)
// emergency_calls: chamado → despacho NPC-operadora → resolução c/
// custo. Rotas PROVISÓRIAS até o PAI fixar a superfície; vetores
// pinam o contrato (status, ledger, health_record, eventos).
//
// Pinado: criação por personagem no place ou mestre; empresa
// operadora companies.data.app_emergencia (espelho app_transporte);
// custo na conta da operadora; cobrar_cidadao=true → perna extra ao
// chamador; resolução tipo='medica' gera health_record; N ticks =
// settings.regras.emergencia_tempo_resolucao (default 3); eventos
// emergencia.* sanitizados (sem diagnóstico).
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " =");

const DIR = dirTeste("411-cv2-emergencia-filho");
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

  sec("setup C-V2: place, vitima, socorrista NPC, operadora app_emergencia");
  const l = await R("POST", "/lugares", { cookie: cookieMestre, body: { nome: "Predio Fogo F9v2", tipo: "predio" } });
  const placeId = l.json?.lugar?.id ?? l.json?.place?.id ?? l.json?.id;
  { const db = dbW(); db.prepare("update world_places set pos_x=0.2,pos_y=0.2 where id=?").run(placeId); db.close(); }
  const charVitima = novoPersonagem(j1.membershipId, "Vitima Fogo");
  const charSoc = novoPersonagem(j2.membershipId, "Socorrista NPC");
  {
    const db = dbW();
    db.prepare("update characters set status='aprovada', current_place_id=? where id=?").run(placeId, charVitima);
    db.prepare("update characters set status='aprovada', is_npc=1, current_place_id=? where id=?").run(placeId, charSoc);
    db.close();
  }
  const contaVitima = (await C("POST", `/${charVitima}/financeiro/contas`, { cookie: j1.cookie, body: { type: "especie", name: "Carteira V2", balanceReais: 500 } })).json?.id;
  // operadora: empresa app_emergencia + conta
  const E = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}/companies${p}`, o);
  const empOp = (await E("POST", "/", { cookie: cookieMestre, body: { name: "Defesa Civil F9v2" } })).json?.id;
  {
    const db = dbW();
    db.prepare("update companies set data=? where id=?").run(JSON.stringify({ app_emergencia: true, custo_chamado_cents: 8000 }), empOp);
    db.close();
  }
  const contaOp = empOp ? (await E("POST", `/${empOp}/contas`, { cookie: cookieMestre, body: { type: "corrente", name: "Caixa Socorro", balanceReais: 0 } })).json?.id : null;
  // employment do socorrista na operadora
  {
    const db = dbW(); const agora = Date.now();
    db.prepare("insert into employments (id,campaign_id,company_id,character_id,membership_id,cargo,salary_cents,periodicidade,inicio,fim,inicio_mundo_ms,fim_mundo_ms,status,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), campId, empOp, charSoc, null, "socorrista", null, null, agora, null, 0, null, "ativo", agora, agora);
    db.close();
  }
  t("setup completo", !!placeId && !!contaVitima && !!empOp && !!contaOp, `place=${placeId} op=${empOp}`);

  // endpoints PROVISÓRIOS — realinhar à superfície do PAI
  const novoChamado = (body, cookie = j1.cookie) => R("POST", "/emergency-calls", { cookie, body });
  const avancar = (horas, cmd) => R("POST", "/relogio/avancar", { cookie: cookieMestre, body: { tipo: "periodo", periodo: { horas }, comandoId: cmd } });

  sec("V2-1. criação + despacho automático + resolução c/ custo");
  let r = await novoChamado({ placeId, characterId: charVitima, tipo: "incendio", requestId: "cv2-ch-1" });
  t("criar chamado → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const call = r.json?.chamado ?? r.json?.call ?? r.json?.emergencyCall;
  t("status inicial aberto/despachado", ["aberto", "despachado"].includes(call?.status), String(call?.status));
  // avança N ticks (default 3h mundo) → resolvido
  await avancar(4, "cv2-av1");
  const st = temTabela("emergency_calls") ? (q1("select status, despachado_para, custo_cents from emergency_calls where id=?", call?.id) ?? {}) : {};
  t("resolvido após ticks", st.status === "resolvido", JSON.stringify(st));
  t("despachado p/ socorrista NPC", !!st.despachado_para, `desp=${st.despachado_para}`);
  t("custo registrado", typeof st.custo_cents === "number" && st.custo_cents > 0, `custo=${st.custo_cents}`);
  // ledger: crédito na conta da operadora
  const saldoOp = q1("select balance_cents b from financial_accounts where id=?", contaOp)?.b;
  t("operadora creditada custo", temTabela("emergency_calls") && saldoOp === (st.custo_cents ?? -1), `saldoOp=${saldoOp} custo=${st.custo_cents}`);
  // sem cobrar_cidadao → vitima NÃO debitada
  const saldoVit = q1("select balance_cents b from financial_accounts where id=?", contaVitima)?.b;
  t("sem cobrar_cidadao → vitima intacta", saldoVit === 50000, `saldo=${saldoVit}`);

  sec("V2-2. cobrar_cidadao=true → perna extra ao chamador");
  const saldoVit0 = q1("select balance_cents b from financial_accounts where id=?", contaVitima)?.b;
  const saldoOp0 = q1("select balance_cents b from financial_accounts where id=?", contaOp)?.b;
  r = await novoChamado({ placeId, characterId: charVitima, tipo: "medica", cobrarCidadao: true, requestId: "cv2-ch-2" });
  const call2 = r.json?.chamado ?? r.json?.call ?? r.json?.emergencyCall;
  await avancar(4, "cv2-av2");
  const st2 = temTabela("emergency_calls") ? (q1("select status, custo_cents from emergency_calls where id=?", call2?.id) ?? {}) : {};
  t("chamado 2 resolvido", st2.status === "resolvido", JSON.stringify(st2));
  const saldoVit1 = q1("select balance_cents b from financial_accounts where id=?", contaVitima)?.b;
  const saldoOp1 = q1("select balance_cents b from financial_accounts where id=?", contaOp)?.b;
  // vitima debitada (custo ou taxa) E operadora creditada
  t("cobrar_cidadao → vitima debitada", saldoVit1 < saldoVit0, `antes=${saldoVit0} depois=${saldoVit1}`);
  t("operadora creditada", saldoOp1 > saldoOp0, `antes=${saldoOp0} depois=${saldoOp1}`);

  sec("V2-3. resolução medica → health_record automático");
  // contrato: resolução tipo='medica' gera health_record no chamador
  const temHR = q1("select count(*) c from sqlite_master where type='table' and name='health_records'")?.c > 0;
  t("tabela health_records existe", temHR, "ausente");
  if (temHR) {
    const hrCount = q1("select count(*) c from health_records where campaign_id=? and character_id=?", campId, charVitima)?.c ?? 0;
    t("≥1 health_record da vitima (chamado medica)", hrCount >= 1, `n=${hrCount}`);
  }

  sec("V2-4. validações + isolamento");
  r = await novoChamado({ placeId, tipo: "inexistente", requestId: "cv2-bad" });
  t("tipo inválido → 4xx", [400, 422].includes(r.status), `${r.status}`);
  r = await R("GET", "/emergency-calls", { cookie: j2.cookie });
  t("jogador lista chamados", [200].includes(r.status), `${r.status}`);

  console.log(`\nRESULTADO: ${pass} ok / ${fail} falhas`);
} finally {
  if (proc) encerrarServidor(proc);
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
