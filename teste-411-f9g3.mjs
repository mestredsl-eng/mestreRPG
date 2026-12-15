// Smoke F9g-3 (#411, matriz TG 7361584007): resto do eixo
// app-transporte —
//  3c presença/modo motorista (characters.data.modo_motorista,
//     fila vazia sem modo, aceitar 403 modo_motorista_off, toggle
//     titular-only);
//  3b taxa de no-show do motorista (cancelamento_bp motorista→
//     passageiro, best-effort, rota manual + hook do relógio);
//  3a veículo de empresa (owner_type='empresa' + employment ATIVO
//     na empresa dona — threat model INTER: sem vínculo nunca entra).
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-f9g3");
const BANCO = `${DIR}/teste.db`;
const ARQ = `${DIR}/arq`, BKS = `${DIR}/bks`;
const HORA = 3600000;

await prepararBanco(BANCO);
const porta = await portaLivre();
const BASE = `http://localhost:${porta}`;
let proc;
try {
  proc = subirServidor(porta, { banco: BANCO, arquivos: ARQ, backups: BKS });
  proc.stderr.on("data", (d) => process.stderr.write(d));
  await esperarSaudavel(BASE, proc);

  const cenario = await criarCenario(BASE, BANCO, { jogadores: { j1: "passageiro_f3", j2: "motorista_f3", j3: "intruso_f3" } });
  const mestre = cenario.cookieMestre;
  const campId = cenario.campId;
  const j1 = cenario.jogadores.j1, j2 = cenario.jogadores.j2, j3 = cenario.jogadores.j3;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, mestre, campId);

  const sql = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).all(...a); db.close(); return r; };
  const sql1 = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).get(...a); db.close(); return r; };
  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };
  const agora = Date.now();

  sec("setup: personagens, contas, plataforma, frota empresa, lugares");
  const charP = cenario.novoPersonagem(j1.membershipId, "Passageiro F3");
  const charM = cenario.novoPersonagem(j2.membershipId, "Motorista F3");
  const charX = cenario.novoPersonagem(j3.membershipId, "Intruso F3");
  // contas com saldo (tarifa + taxa no-show)
  for (const [ch, saldo, nome] of [[charP, 100000, "P"], [charM, 50000, "M"], [charX, 0, "X"]]) {
    exec(`insert into financial_accounts (id,campaign_id,character_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
      crypto.randomUUID(), campId, ch, "banco", `Conta ${nome}`, saldo, "BRL", "{}", agora, agora);
  }
  const lugA = await R("POST", "/lugares", { cookie: mestre, body: { nome: "Centro F3", tipo: "cidade", posX: 0.1, posY: 0.1 } });
  const lugB = await R("POST", "/lugares", { cookie: mestre, body: { nome: "Terminal F3", tipo: "transporte", posX: 0.9, posY: 0.9 } });
  const lugAId = lugA.json?.lugar?.id ?? lugA.json?.id;
  const lugBId = lugB.json?.lugar?.id ?? lugB.json?.id;
  exec("update characters set current_place_id=? where id=?", lugAId, charP);
  exec("update characters set current_place_id=? where id=?", lugAId, charM);
  const empPlat = await R("POST", "/companies", { cookie: mestre, body: {
    name: "App F3",
    data: { app_transporte: true, tarifa_app: { base_cents: 500, por_km_cents: 150, por_min_cents: 30, comissao_bp: 2000, velocidade_media_kmh: 30, janela_aceite_mundo_ms: 900000, janela_embarque_mundo_ms: 1800000, cancelamento_bp: 2500 } },
  } });
  const empPlatId = empPlat.json?.id;
  await R("POST", `/companies/${empPlatId}/contas`, { cookie: mestre, body: { type: "corrente", name: "Comissao", balanceReais: 0 } });
  // frota da empresa (charM empregado) + frota de empresa alheia
  const empFrota = await R("POST", "/companies", { cookie: mestre, body: { name: "Transportes F3" } });
  const empFrotaId = empFrota.json?.id;
  const empAlheia = await R("POST", "/companies", { cookie: mestre, body: { name: "Frota Alheia F3" } });
  const empAlheiaId = empAlheia.json?.id;
  const insVeiculo = (ownerType, ownerId, characterId, nome) => {
    const id = crypto.randomUUID();
    exec(`insert into vehicles (id,character_id,owner_type,owner_id,campaign_id,name,kind,ownership,data,created_at,updated_at)
      values (?,?,?,?,?,?,?,?,?,?,?)`,
      id, characterId, ownerType, ownerId, campId, nome, "carro", "propriedade", "{}", agora, agora);
    return id;
  };
  const vFrota = insVeiculo("empresa", empFrotaId, null, "VanFrota");
  const vAlheia = insVeiculo("empresa", empAlheiaId, null, "VanAlheia");
  exec(`insert into employments (id,campaign_id,company_id,character_id,membership_id,cargo,salary_cents,periodicidade,inicio,fim,inicio_mundo_ms,fim_mundo_ms,status,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    crypto.randomUUID(), campId, empFrotaId, charM, j2.membershipId, "motorista", null, null, agora, null, null, null, "ativo", agora, agora);
  t("setup completo", !!charP && !!empPlatId && !!vFrota, `plat=${empPlatId}`);

  const novaCorrida = (body, cookie) => R("POST", "/corridas", { cookie: cookie ?? j1.cookie, body });
  const aceita = (rideId, body, cookie) => R("POST", `/corridas/${rideId}/aceitar`, { cookie: cookie ?? j2.cookie, body: body ?? {} });
  const presenca = (characterId, modo, cookie) => R("POST", "/corridas/presenca", { cookie, body: { character_id: characterId, modo_motorista: modo } });
  const saldoDe = (ch) => sql1("select coalesce(sum(amount_cents),0) s from money_transactions where account_id in (select id from financial_accounts where character_id=?)", ch).s;

  sec("A. F9g-3c — presença/modo motorista");
  let r = await novaCorrida({ destinoPlaceId: lugBId, origemPlaceId: lugAId, requestId: "f3-r-0001" });
  const ride1 = r.json?.corrida?.id;
  t("corrida solicitada aberta", r.json?.corrida?.status === "solicitada" && r.json?.corrida?.motoristaCharacterId == null, `${r.status} ${JSON.stringify(r.json).slice(0,250)} lugA=${lugAId} lugB=${lugBId}`);
  // sem modo → fila vazia p/ jogador
  r = await R("GET", "/corridas?fila=abertas", { cookie: j2.cookie });
  t("jogador SEM modo → fila vazia", r.status === 200 && (r.json?.corridas ?? []).length === 0, `${r.status} n=${r.json?.corridas?.length}`);
  // mestre vê a fila sempre
  r = await R("GET", "/corridas?fila=abertas", { cookie: mestre });
  t("mestre vê fila mesmo sem modo", (r.json?.corridas ?? []).some((c) => c.id === ride1), `${r.status}`);
  // toggle: intruso não liga char alheio
  r = await presenca(charM, true, j3.cookie);
  t("intruso liga char alheio → 403", r.status === 403, `${r.status}`);
  // personagem inexistente/npc → 404
  r = await presenca("char-fake", true, j2.cookie);
  t("personagem inexistente → 404", r.status === 404, `${r.status}`);
  // liga modo
  r = await presenca(charM, true, j2.cookie);
  t("jogador liga próprio modo → 200", r.status === 200 && r.json?.modo_motorista === true, `${r.status} ${JSON.stringify(r.json)}`);
  const chMdata = JSON.parse(sql1("select data from characters where id=?", charM).data || "{}");
  t("characters.data.modo_motorista=true", chMdata.modo_motorista === true, JSON.stringify(chMdata));
  // fila agora mostra
  r = await R("GET", "/corridas?fila=abertas", { cookie: j2.cookie });
  t("com modo → fila mostra corrida", (r.json?.corridas ?? []).some((c) => c.id === ride1), `${r.status}`);
  // aceitar SEM modo → 403 (desliga antes)
  r = await presenca(charM, false, j2.cookie);
  t("desliga modo → 200", r.status === 200 && r.json?.modo_motorista === false, `${r.status}`);
  const chMdata2 = JSON.parse(sql1("select data from characters where id=?", charM).data || "{}");
  t("flag removida do data", !("modo_motorista" in (chMdata2 ?? {})), JSON.stringify(chMdata2));
  r = await aceita(ride1, { veiculoId: vFrota });
  t("aceitar sem modo → 403 modo_motorista_off", r.status === 403 && JSON.stringify(r.json).includes("modo_motorista_off"), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  r = await presenca(charM, true, j2.cookie);
  t("religar modo", r.status === 200, `${r.status}`);

  sec("B. F9g-3a — veículo de empresa (threat model)");
  // veículo de empresa ALHEIA (sem vínculo) → negado
  r = await aceita(ride1, { veiculoId: vAlheia });
  t("veículo empresa sem vínculo → 422 veiculo_nao_autorizado", r.status === 422 && JSON.stringify(r.json).includes("veiculo_nao_autorizado"), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  // veículo da própria empresa (employment ativo) → aceita
  r = await aceita(ride1, { veiculoId: vFrota });
  t("veículo empresa c/ vínculo → aceita", r.status === 200 && r.json?.corrida?.status === "aceita" && r.json?.corrida?.motoristaCharacterId === charM, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);

  sec("C. F9g-3b — taxa no-show do motorista (rota manual)");
  // ride1 está 'aceita' com motorista charM — passageiro marca no-show motorista
  const taxaEsp = sql1("select cancelamento_cents c from ride_requests where id=?", ride1).c;
  t("cancelamento_cents > 0 (bp 2500)", taxaEsp > 0, `taxa=${taxaEsp}`);
  const saldoPAntes = saldoDe(charP), saldoMAntes = saldoDe(charM);
  r = await R("POST", `/corridas/${ride1}/no-show`, { cookie: j1.cookie, body: { lado: "motorista", motivo: "motorista não apareceu", requestId: "f3-noshow-1" } });
  t("passageiro marca no-show motorista → 200", r.status === 200 && r.json?.corrida?.status === "no_show", `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  const rd1 = JSON.parse(sql1("select data from ride_requests where id=?", ride1).data || "{}");
  t("no_show_lado=motorista", rd1.no_show_lado === "motorista", JSON.stringify(rd1.no_show_lado));
  const saldoPDepois = saldoDe(charP), saldoMDepois = saldoDe(charM);
  t("taxa: motorista −taxa / passageiro +taxa", taxaEsp > 0
    && saldoMDepois - saldoMAntes === -taxaEsp && saldoPDepois - saldoPAntes === taxaEsp,
    `taxa=${taxaEsp} m=${saldoMAntes}→${saldoMDepois} p=${saldoPAntes}→${saldoPDepois}`);
  const pernas = sql("select kind, amount_cents from money_transactions where campaign_id=? and request_id like 'noshow:%' or request_id like '%noshow%'", campId);
  // requestId base = 'f3-noshow-1' → pernas 'f3-noshow-1:noshow-mot:*'
  const pernasTaxa = sql("select kind, amount_cents from money_transactions where campaign_id=? and request_id like 'f3-noshow-1:%'", campId);
  t("pernas corrida_cancelamento ±taxa", pernasTaxa.length === 2 && pernasTaxa.every((p) => Math.abs(p.amount_cents) === taxaEsp), JSON.stringify(pernasTaxa));

  sec("D. F9g-3b — taxa no-show via hook do relógio");
  // desligamento → frota sai do conjunto (charM livre após no_show ride1)
  r = await novaCorrida({ destinoPlaceId: lugBId, origemPlaceId: lugAId, requestId: "f3-r-0002" });
  const ride2 = r.json?.corrida?.id;
  t("ride2 criada", !!ride2, `${r.status}`);
  exec("update employments set status='desligado' where company_id=? and character_id=?", empFrotaId, charM);
  r = await aceita(ride2, { veiculoId: vFrota });
  t("após desligamento → 422 veiculo_nao_autorizado", r.status === 422 && JSON.stringify(r.json).includes("veiculo_nao_autorizado"), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  exec("update employments set status='ativo' where company_id=? and character_id=?", empFrotaId, charM);
  r = await aceita(ride2, { veiculoId: vFrota });
  t("aceita ride2 p/ hook", r.status === 200 && r.json?.corrida?.status === "aceita", `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  // marca no_show_lado=motorista no data + embarque vencido → hook materializa
  const rd2 = JSON.parse(sql1("select data from ride_requests where id=?", ride2).data || "{}");
  rd2.no_show_lado = "motorista";
  rd2.embarque_ate_mundo_ms = 1; // já vencido
  exec("update ride_requests set data=? where id=?", JSON.stringify(rd2), ride2);
  const saldoM2Antes = saldoDe(charM), saldoP2Antes = saldoDe(charP);
  await R("POST", "/relogio/avancar", { cookie: mestre, body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: "f3-av-0001" } });
  const row2 = sql1("select status from ride_requests where id=?", ride2);
  t("hook → no_show", row2?.status === "no_show", row2?.status);
  const taxa2 = sql1("select cancelamento_cents c from ride_requests where id=?", ride2).c;
  const saldoM2Depois = saldoDe(charM), saldoP2Depois = saldoDe(charP);
  t("hook cobra taxa motorista→passageiro", taxa2 > 0
    && saldoM2Depois - saldoM2Antes === -taxa2 && saldoP2Depois - saldoP2Antes === taxa2,
    `taxa=${taxa2} m=${saldoM2Antes}→${saldoM2Depois} p=${saldoP2Antes}→${saldoP2Depois}`);
  // idempotência: avançar de novo não re-cobra
  await R("POST", "/relogio/avancar", { cookie: mestre, body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: "f3-av-0002" } });
  const saldoM2Depois2 = saldoDe(charM);
  t("hook idempotente (sem dupla cobrança)", saldoM2Depois2 === saldoM2Depois, `${saldoM2Depois}→${saldoM2Depois2}`);

  sec("E. regressão: NPC/mestre inalterados");
  // mestre aceita corrida nova via pool? pool vazio → criar corrida e mestre aceita c/ motoristaCharacterId charM? mestre designa jogador? F9g-2: mestre pode aceitar fila como jogador? Não — mestre path é NPC. Verifica que GET /corridas normal segue funcionando p/ jogador.
  r = await R("GET", "/corridas", { cookie: j1.cookie });
  t("GET /corridas passageiro ok", r.status === 200 && Array.isArray(r.json?.corridas), `${r.status}`);
  r = await R("POST", "/corridas/presenca", { cookie: mestre, body: { character_id: charX, modo_motorista: true } });
  t("mestre liga modo em char de j3 → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  r = await presenca(charX, false, j3.cookie);
  t("j3 desliga próprio modo → 200", r.status === 200, `${r.status}`);

  console.log(`\n==== ${pass} ok / ${fail} falhas ====`);
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
