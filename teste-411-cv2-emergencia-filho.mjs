// TDD FILHO — C-V2 EMERGÊNCIA + SOCORRO (#411, contrato TG 7361594371)
// Realinhada à superfície real da PR #480: POST/GET /emergencias,
// body snake_case, resposta {chamada}, rateio erário→chamador→
// operadora, resolução por ticks do hook do relógio.
//
// Pinado: empresa operadora companies.data.app_emergencia; custo
// snapshot company.data.custo_emergencia {por_tipo,padrao};
// despacho automático p/ NPC empregado livre; resolução após N ticks
// (settings.regras.emergencia_tempo_resolucao, default 3); rateio
// fail-soft — erário território > cobrar_cidadao>chamador > operadora
// absorve; tipo medica → lastro p/ health_record (C-V1, emenda TG 7362279760); eventos emergencia.*
// sanitizados; requestId+payloadHash idempotente.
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
    // #520: jogador precisa de telefone canônico p/ ligar 911.
    const agoraInv = Date.now();
    db.prepare("insert into inventory_entries (id,character_id,name,quantity,description,category,location,condition,weight,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), charVitima, "Celular pré-pago", 1, null, "equipamento", "bolso", "novo", 0.18,
        JSON.stringify({ regra: { kind: "item", key: "celular_descartavel" } }), agoraInv, agoraInv);
    db.close();
  }
  // conta corrente da vitima (rateio cobrar_cidadao usa conta corrente)
  const contaVitima = (await C("POST", `/${charVitima}/financeiro/contas`, { cookie: j1.cookie, body: { type: "especie", name: "Conta Vitima", balanceReais: 500 } })).json?.id;
  // operadora: app_emergencia + custo_emergencia {por_tipo,padrao} + conta
  const E = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}/companies${p}`, o);
  const empOp = (await E("POST", "/", { cookie: cookieMestre, body: { name: "Defesa Civil F9v2" } })).json?.id;
  {
    const db = dbW();
    db.prepare("update companies set data=? where id=?").run(JSON.stringify({
      app_emergencia: true,
      custo_emergencia: { por_tipo: { incendio: 8000, medica: 5000, seguranca: 4000 }, padrao: 3000 },
    }), empOp);
    db.close();
  }
  const contaOp = empOp ? (await E("POST", `/${empOp}/contas`, { cookie: cookieMestre, body: { type: "corrente", name: "Caixa Socorro", balanceReais: 0 } })).json?.id : null;
  {
    const db = dbW(); const agora = Date.now();
    db.prepare("insert into employments (id,campaign_id,company_id,character_id,membership_id,cargo,salary_cents,periodicidade,inicio,fim,inicio_mundo_ms,fim_mundo_ms,status,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), campId, empOp, charSoc, null, "socorrista", null, null, agora, null, 0, null, "ativo", agora, agora);
    db.close();
  }
  t("setup completo", !!placeId && !!contaVitima && !!empOp && !!contaOp, `place=${placeId} op=${empOp}`);

  const novoChamado = (body, cookie = j1.cookie) => R("POST", "/emergencias", { cookie, body });
  const avancar = (horas, cmd) => R("POST", "/relogio/avancar", { cookie: cookieMestre, body: { tipo: "periodo", periodo: { horas }, comandoId: cmd } });
  const callDb = (id) => temTabela("emergency_calls") ? q1("select * from emergency_calls where id=?", id) : null;

  sec("V2-1. criação → despacho NPC → resolução por ticks (operadora absorve)");
  let r = await novoChamado({ placeId, characterId: charVitima, tipo: "incendio", requestId: "cv2-ch-1" });
  t("criar chamado → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const call = r.json?.chamada;
  t("status despachado/aberto", ["aberto", "despachado"].includes(call?.status), String(call?.status));
  // replay requestId
  r = await novoChamado({ placeId, characterId: charVitima, tipo: "incendio", requestId: "cv2-ch-1" });
  t("replay requestId → 200 mesmo id", r.status === 200 && r.json?.chamada?.id === call?.id, `${r.status}`);
  // ticks do relógio → resolvido (default 3; avanço 4x garante)
  for (let i = 1; i <= 4; i++) await avancar(1, `cv2-av-${i}`);
  const st = callDb(call?.id) ?? {};
  t("resolvido após ticks", st.status === "resolvido", `st=${st.status}`);
  t("despachado p/ NPC socorrista", st.despachado_para_id === charSoc, `desp=${st.despachado_para_id}`);
  t("custo snapshot 8000 (incendio)", st.custo_cents === 8000, `custo=${st.custo_cents}`);
  // sem erário e sem cobrar_cidadao → operadora absorve, zero pernas
  const dataSt = JSON.parse(st.data ?? "{}");
  t("rateado p/ operadora (absorve)", dataSt.custo_rateado_para === "operadora", `rateado=${dataSt.custo_rateado_para}`);
  const saldoVit0 = q1("select balance_cents b from financial_accounts where id=?", contaVitima)?.b;
  const saldoOp0 = q1("select balance_cents b from financial_accounts where id=?", contaOp)?.b;
  t("vitima intacta (sem cobrança)", saldoVit0 === 50000, `saldo=${saldoVit0}`);
  t("operadora sem crédito (absorção)", saldoOp0 === 0, `saldoOp=${saldoOp0}`);

  sec("V2-2. cobrar_cidadao=true → rateio chamador→operadora (medica)");
  const saldoVitAntes = q1("select balance_cents b from financial_accounts where id=?", contaVitima)?.b;
  const saldoOpAntes = q1("select balance_cents b from financial_accounts where id=?", contaOp)?.b;
  r = await novoChamado({ placeId, characterId: charVitima, tipo: "medica", cobrar_cidadao: true, requestId: "cv2-ch-2", descricao: "crise hipertensiva" });
  const call2 = r.json?.chamada;
  t("chamado medica criado", [200, 201].includes(r.status) && !!call2?.id, `${r.status}`);
  // socorrista ocupado pela chamada 1? resolvida → livre; se não, hook resolve
  for (let i = 1; i <= 4; i++) await avancar(1, `cv2-av2-${i}`);
  const st2 = callDb(call2?.id) ?? {};
  t("chamado 2 resolvido", st2.status === "resolvido", `st=${st2.status}`);
  const data2 = JSON.parse(st2.data ?? "{}");
  t("rateado p/ chamador", data2.custo_rateado_para === "chamador", `rateado=${data2.custo_rateado_para}`);
  const saldoVit1 = q1("select balance_cents b from financial_accounts where id=?", contaVitima)?.b;
  const saldoOp1 = q1("select balance_cents b from financial_accounts where id=?", contaOp)?.b;
  t("vitima debitada 5000 (medica)", saldoVit1 === saldoVitAntes - 5000, `antes=${saldoVitAntes} depois=${saldoVit1}`);
  t("operadora creditada 5000", saldoOp1 === saldoOpAntes + 5000, `antes=${saldoOpAntes} depois=${saldoOp1}`);

  sec("V2-3. resolução medica → lastro p/ C-V1 (emenda TG 7362279760)");
  // C-V2 não cria health_records (descopo p/ fatia C-V1). A call medica
  // resolvida deve persistir tipo+characterId+fim_mundo_ms+custo —
  // é o lastro que C-V1 consumirá no backfill/registros futuros.
  const stMed = temTabela("emergency_calls") ? (callDb(call2?.id) ?? {}) : {};
  const medData = JSON.stringify(stMed.data ?? {});
  t("call medica resolvida carrega lastro C-V1",
    stMed.tipo === "medica" && stMed.status === "resolvido" &&
    stMed.character_id === charVitima && typeof stMed.fim_mundo_ms === "number" && stMed.fim_mundo_ms > 0 &&
    (stMed.custo_cents ?? 0) > 0 && medData.includes("custo_rateado_para"),
    JSON.stringify({ tipo: stMed.tipo, st: stMed.status, ch: stMed.character_id, fim: stMed.fim_mundo_ms, custo: stMed.custo_cents }).slice(0, 200));

  sec("V2-4. validações + projeção sanitizada");
  r = await novoChamado({ placeId, tipo: "inexistente", requestId: "cv2-bad" });
  t("tipo inválido → 400", r.status === 400, `${r.status}`);
  // terceira chamada p/ projeção: terceiro j2 vê pública sem custos
  r = await novoChamado({ placeId, characterId: charVitima, tipo: "seguranca", requestId: "cv2-ch-3" });
  const call3 = r.json?.chamada;
  r = await R("GET", `/emergencias/${call3?.id}`, { cookie: j2.cookie });
  const det = JSON.stringify(r.json ?? {});
  t("GET p/ não-chamador → sem custoCents/descricao", r.status !== 200 || (!det.includes("custoCents") && !det.includes("descricao")), `${r.status} ${det.slice(0, 140)}`);
  r = await R("GET", "/emergencias", { cookie: j2.cookie });
  t("lista p/ jogador → 200", r.status === 200, `${r.status}`);

  console.log(`\nRESULTADO: ${pass} ok / ${fail} falhas`);
} finally {
  if (proc) encerrarServidor(proc);
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
