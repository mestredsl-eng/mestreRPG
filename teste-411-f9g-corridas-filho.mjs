// TDD FILHO — F9g-1 corridas por aplicativo (#411, contrato TG 7357…)
// ride_requests: solicitada→aceita→a_caminho→em_andamento→concluida +
// expirada/no_show/cancelada/disputada/resolvida. Tarifa snapshot
// base+km×por_km+min×por_min; km=euclid(pos)×mundo_km_diametro;
// plataforma company única app_transporte; motorista NPC pool
// determinístico; cobrança 3 pernas NaTx; hook do relógio expira/no_show.
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " =");

const DIR = dirTeste("411-f9g-corridas-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
const HORA = 3600000;

let proc;
try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, { jogadores: { jogador1: "jogador_um", jogador2: "jogador_dois", jogador3: "jogador_tres" } });
  const { campId, cookieMestre, novoPersonagem } = c;
  const j1 = c.jogadores.jogador1;
  const j2 = c.jogadores.jogador2;
  const j3 = c.jogadores.jogador3;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, cookieMestre, campId);

  const q1 = (sql, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(sql).get(...a); db.close(); return r; };
  const temTabela = (tb) => q1("select count(*) c from sqlite_master where type='table' and name=?", tb)?.c > 0;
  const mundo = async () => (await R("GET", "/relogio", { cookie: cookieMestre })).json?.mundoAgora ?? 0;
  const dbW = () => abrirDb(BANCO);

  let r;
  sec("setup: lugares c/ coords, passageiro, plataforma, motorista NPC");
  // lugares com posX/posY — km euclidiana exige coordenada nas DUAS pontas
  const mkLugar = async (nome, x, y) => {
    const l = await R("POST", "/lugares", { cookie: cookieMestre, body: { nome, tipo: "comercio" } });
    const id = l.json?.lugar?.id ?? l.json?.place?.id ?? l.json?.id;
    if (id) { const db = dbW(); db.prepare("update world_places set pos_x=?, pos_y=? where id=?").run(x, y, id); db.close(); }
    return id;
  };
  const lugarA = await mkLugar("Praca Central F9g", 0.1, 0.1);
  const lugarB = await mkLugar("Terminal F9g", 0.5, 0.5);
  t("lugares c/ coordenadas", !!lugarA && !!lugarB, `A=${lugarA} B=${lugarB}`);

  const charOk = novoPersonagem(j1.membershipId, "Passageiro F9g");
  const charB = novoPersonagem(j2.membershipId, "Zé F9g");
  const npcMotorista = novoPersonagem(j2.membershipId, "Motorista NPC F9g");
  const npcSemFrota = novoPersonagem(j3.membershipId, "Motorista Sem Frota F9g");
  {
    const db = dbW(); const agora = new Date().toISOString();
    for (const ch of [charOk, charB, npcMotorista, npcSemFrota]) {
      db.prepare("update characters set status='aprovada', current_place_id=? where id=?").run(lugarA, ch);
    }
    db.prepare("update characters set is_npc=1 where id in (?,?)").run(npcMotorista, npcSemFrota);
    db.close();
  }
  // conta do passageiro (saldo generoso p/ tarifa)
  const contaPax = (await req(BASE, "POST", `/characters/${charOk}/financeiro/contas`, { cookie: j1.cookie, body: { type: "especie", name: "Carteira F9g", balanceReais: 1000 } })).json?.id;
  t("conta passageiro", !!contaPax, `conta=${contaPax}`);

  // plataforma-empresa única app_transporte + tarifa_app + conta única
  const E = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}/companies${p}`, o);
  const empPlat = (await E("POST", "/", { cookie: cookieMestre, body: { name: "App Transporte F9g" } })).json?.id;
  {
    const db = dbW();
    db.prepare("update companies set data=? where id=?").run(JSON.stringify({
      app_transporte: true,
      tarifa_app: { base_cents: 500, por_km_cents: 150, por_min_cents: 30, comissao_bp: 2000, velocidade_media_kmh: 30 },
    }), empPlat);
    db.close();
  }
  const contaPlat = empPlat ? (await E("POST", `/${empPlat}/contas`, { cookie: cookieMestre, body: { type: "corrente", name: "Caixa App", balanceReais: 0 } })).json?.id : null;
  t("plataforma app_transporte + conta", !!empPlat && !!contaPlat, `emp=${empPlat} conta=${contaPlat}`);
  // employment ativo do motorista NPC na plataforma (membershipId NULL)
  {
    const db = dbW(); const agora = Date.now();
    db.prepare("insert into employments (id,campaign_id,company_id,character_id,membership_id,cargo,salary_cents,periodicidade,inicio,fim,inicio_mundo_ms,fim_mundo_ms,status,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), campId, empPlat, npcMotorista, null, "motorista", null, null, agora, null, 0, null, "ativo", agora, agora);
    db.close();
  }

  const novaCorrida = (body, cookie = j1.cookie) => R("POST", "/corridas", { cookie, body });
  const m0 = await mundo();

  sec("F9g-1. create — plataforma, tarifa snapshot, motorista designado");
  const bodyOk = { destinoPlaceId: lugarB, origemPlaceId: lugarA, requestId: "f9g-cria-1" };
  r = await novaCorrida(bodyOk);
  t("create → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const ride = r.json?.corrida;
  t("status solicitada", ride?.status === "solicitada", String(ride?.status));
  t("motorista NPC designado", ride?.motoristaCharacterId === npcMotorista, `motorista=${ride?.motoristaCharacterId}`);
  t("distancia_km snapshot > 0", typeof ride?.distanciaKm === "number" && ride.distanciaKm > 0, `km=${ride?.distanciaKm}`);
  t("tarifa_cents > 0 (snapshot)", typeof ride?.tarifaCents === "number" && ride.tarifaCents > 0, `tarifa=${ride?.tarifaCents}`);
  t("comissao_cents = tarifa×bp", ride?.comissaoCents === Math.round(ride?.tarifaCents * 2000 / 10000), `com=${ride?.comissaoCents}`);
  // replay requestId
  r = await novaCorrida(bodyOk);
  t("replay requestId → 200 mesmo id", r.status === 200 && r.json?.corrida?.id === ride?.id, `${r.status}`);
  const nRide = temTabela("ride_requests") ? q1("select count(*) c from ride_requests where campaign_id=? and request_id='f9g-cria-1'", campId)?.c : 0;
  t("replay não duplica", nRide === 1, `n=${nRide}`);

  sec("F9g-2. plataforma ausente/ambígua → 422/409");
  // remove flag da plataforma → ausente
  {
    const db = dbW();
    db.prepare("update companies set data=? where id=?").run(JSON.stringify({ tarifa_app: { base_cents: 500 } }), empPlat);
    db.close();
  }
  r = await novaCorrida({ destinoPlaceId: lugarB, origemPlaceId: lugarA, requestId: "f9g-sem-plat" });
  t("sem plataforma → 422 plataforma_ausente", r.status === 422 && JSON.stringify(r.json).includes("plataforma_ausente"), `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  // segunda plataforma → ambígua (AMBAS com app_transporte=true)
  const empPlat2 = (await E("POST", "/", { cookie: cookieMestre, body: { name: "App Concorrente" } })).json?.id;
  {
    const db = dbW();
    db.prepare("update companies set data=? where id=?").run(JSON.stringify({
      app_transporte: true,
      tarifa_app: { base_cents: 500, por_km_cents: 150, por_min_cents: 30, comissao_bp: 2000, velocidade_media_kmh: 30 },
    }), empPlat);
    db.prepare("update companies set data=? where id=?").run(JSON.stringify({ app_transporte: true }), empPlat2);
    db.close();
  }
  r = await novaCorrida({ destinoPlaceId: lugarB, origemPlaceId: lugarA, requestId: "f9g-amb-plat" });
  t("2 plataformas → 409 plataforma_ambigua", r.status === 409 && JSON.stringify(r.json).includes("plataforma_ambigua"), `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  // restaura plataforma única (mantém tarifa_app)
  {
    const db = dbW();
    db.prepare("update companies set status='encerrada' where id=?").run(empPlat2);
    db.close();
  }

  sec("F9g-3. ciclo completo — aceitar→a-caminho→iniciar→concluir (3 pernas)");
  const saldoPaxAntes = q1("select balance_cents b from financial_accounts where id=?", contaPax)?.b;
  const saldoPlatAntes = q1("select balance_cents b from financial_accounts where id=?", contaPlat)?.b;
  const rideId = ride?.id;
  r = await R("POST", `/corridas/${rideId}/aceitar`, { cookie: cookieMestre, body: { requestId: "f9g-aceita-1" } });
  t("aceitar (mestre) → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  r = await R("POST", `/corridas/${rideId}/a-caminho`, { cookie: cookieMestre, body: {} });
  t("a-caminho → 2xx", [200, 201].includes(r.status), `${r.status}`);
  r = await R("POST", `/corridas/${rideId}/iniciar`, { cookie: cookieMestre, body: {} });
  t("iniciar → 2xx", [200, 201].includes(r.status), `${r.status}`);
  r = await R("POST", `/corridas/${rideId}/concluir`, { cookie: cookieMestre, body: {} });
  t("concluir → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  {
    const tarifa = ride?.tarifaCents ?? 0, com = ride?.comissaoCents ?? 0;
    const saldoPaxDepois = q1("select balance_cents b from financial_accounts where id=?", contaPax)?.b;
    const saldoPlatDepois = q1("select balance_cents b from financial_accounts where id=?", contaPlat)?.b;
    t("débito passageiro = tarifa integral", saldoPaxDepois === saldoPaxAntes - tarifa, `antes=${saldoPaxAntes} depois=${saldoPaxDepois} tarifa=${tarifa}`);
    t("crédito plataforma = comissão", saldoPlatDepois === saldoPlatAntes + com, `antes=${saldoPlatAntes} depois=${saldoPlatDepois} com=${com}`);
    const pernas = temTabela("money_transactions") ? q1("select count(*) c from money_transactions where campaign_id=? and request_id like ?", campId, `%${rideId}%`)?.c : 0;
    t("pernas de ledger registradas", pernas >= 2, `pernas=${pernas}`);
    const st = q1("select status from ride_requests where id=?", rideId)?.status;
    t("status concluida", st === "concluida", String(st));
  }

  sec("F9g-4. saldo insuficiente → 422 sem pernas");
  // passageiro pobre: charB com conta quase vazia
  const contaPobre = (await req(BASE, "POST", `/characters/${charB}/financeiro/contas`, { cookie: j2.cookie, body: { type: "especie", name: "Moedeiro F9g", balanceReais: 1 } })).json?.id;
  r = await novaCorrida({ destinoPlaceId: lugarB, origemPlaceId: lugarA, passageiroCharacterId: charB, requestId: "f9g-pobre" }, cookieMestre);
  const ridePobre = r.json?.corrida;
  t("create p/ passageiro pobre (mestre) → 201", [200, 201].includes(r.status), `${r.status}`);
  if (ridePobre?.id) {
    const rpId = ridePobre.id;
    // guarda de saldo no ACEITE (contrato §6: verificação antes de designar)
    r = await R("POST", `/corridas/${rpId}/aceitar`, { cookie: cookieMestre, body: {} });
    t("aceitar c/ saldo insuficiente → 422 saldo_insuficiente", r.status === 422 && JSON.stringify(r.json).includes("saldo_insuficiente"), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
    const saldoAntesPobre = q1("select balance_cents b from financial_accounts where id=?", contaPobre)?.b;
    const stPobre = q1("select status from ride_requests where id=?", rpId)?.status;
    t("corrida permanece solicitada (sem transição)", stPobre === "solicitada", String(stPobre));
    const pernasPobre = temTabela("money_transactions") ? q1("select count(*) c from money_transactions where campaign_id=? and request_id like ?", campId, `%${rpId}%`)?.c : 0;
    t("zero pernas de ledger", pernasPobre === 0, `pernas=${pernasPobre}`);
  }

  sec("F9g-5. expirada por hook do relógio + no_show bilateral");
  // corrida criada e NUNCA aceita → aceite_ate vence → expirada no avanço
  const rideExp = (await novaCorrida({ destinoPlaceId: lugarB, origemPlaceId: lugarA, requestId: "f9g-expira" })).json?.corrida;
  t("corrida p/ expirar criada", !!rideExp?.id, `id=${rideExp?.id}`);
  // avança além da janela de aceite (~15min mundo → 1h basta)
  await R("POST", "/relogio/avancar", { cookie: cookieMestre, body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: "f9g-av-exp" } });
  const stExp = q1("select status from ride_requests where id=?", rideExp?.id)?.status;
  t("solicitada vencida → expirada no hook", stExp === "expirada", String(stExp));
  // no_show: corrida aceita→em_andamento, passageiro não comparece → no_show c/ custo
  const rideNs = (await novaCorrida({ destinoPlaceId: lugarB, origemPlaceId: lugarA, requestId: "f9g-noshow" })).json?.corrida;
  if (rideNs?.id) {
    const nsId = rideNs.id;
    await R("POST", `/corridas/${nsId}/aceitar`, { cookie: cookieMestre, body: {} });
    await R("POST", `/corridas/${nsId}/a-caminho`, { cookie: cookieMestre, body: {} });
    const saldoNsAntes = q1("select balance_cents b from financial_accounts where id=?", contaPax)?.b;
    r = await R("POST", `/corridas/${nsId}/no-show`, { cookie: cookieMestre, body: { lado: "passageiro", motivo: "não compareceu", requestId: "f9g-ns-1" } });
    t("no-show passageiro → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
    const stNs = q1("select status from ride_requests where id=?", nsId)?.status;
    t("status no_show", stNs === "no_show", String(stNs));
    // no_show passageiro = tarifa integral debitada (pin contrato)
    const saldoNsDepois = q1("select balance_cents b from financial_accounts where id=?", contaPax)?.b;
    t("no_show passageiro debita tarifa integral", saldoNsDepois === saldoNsAntes - (rideNs?.tarifaCents ?? 0), `antes=${saldoNsAntes} depois=${saldoNsDepois} tarifa=${rideNs?.tarifaCents}`);
  }

  sec("F9g-6. autorização + projeção — jogador não-motorista não aceita; valores fora da pública");
  const rideGate = (await novaCorrida({ destinoPlaceId: lugarB, origemPlaceId: lugarA, requestId: "f9g-gate" })).json?.corrida;
  r = await R("POST", `/corridas/${rideGate?.id}/aceitar`, { cookie: j1.cookie, body: {} });
  // F9g-2: jogador pode tentar aceitar → negação 4xx (self_corrida/
  // sem veículo/etc); nunca 2xx. Antes era 403 fixo (só mestre).
  t("jogador aceita corrida → negado 4xx", [400, 403, 404, 409, 422].includes(r.status), `${r.status}`);
  // terceiro NÃO envolvido (j3 sem personagens na corrida) → projeção
  // sanitizada ou negação — nunca valores monetários
  r = await R("GET", `/corridas/${rideGate?.id}`, { cookie: j3.cookie });
  const detJ3 = JSON.stringify(r.json ?? {});
  t("GET corrida de terceiro → sem tarifaCents", r.status !== 200 || !detJ3.includes("tarifaCents"), `${r.status} ${detJ3.slice(0, 120)}`);
  // envolvido (j1 passageiro) vê detalhe com valores? contrato: detalhe restrito a envolvidos
  r = await R("GET", `/corridas/${rideGate?.id}`, { cookie: j1.cookie });
  t("GET corrida do passageiro → 200", r.status === 200, `${r.status}`);
  // lista pública sanitizada: sem campos monetários — j3 NÃO envolvido
  // em nenhuma corrida (j2 é dono do NPC motorista → envolvido)
  r = await R("GET", "/corridas", { cookie: j3.cookie });
  const listaPub = JSON.stringify(r.json ?? {});
  t("lista não expõe tarifaCents/comissaoCents", !listaPub.includes("tarifaCents") && !listaPub.includes("comissaoCents"), listaPub.slice(0, 140));

  sec("F9g-6b. aceitar — motorista explícito: fora da frota / inválido / ocupado (fix 4642a78f)");
  const rideMot = (await novaCorrida({ destinoPlaceId: lugarB, origemPlaceId: lugarA, requestId: "f9g-motorista-exp" })).json?.corrida;
  if (rideMot?.id) {
    // NPC sem employment ativo na plataforma → 422, corrida intacta
    r = await R("POST", `/corridas/${rideMot.id}/aceitar`, { cookie: cookieMestre, body: { motoristaCharacterId: npcSemFrota, requestId: "f9g-ace-mot1" } });
    t("motorista NPC sem vínculo → 422 motorista_fora_da_frota", r.status === 422 && JSON.stringify(r.json).includes("motorista_fora_da_frota"), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
    let stMot = q1("select status from ride_requests where id=?", rideMot.id)?.status;
    t("corrida permanece solicitada", stMot === "solicitada", String(stMot));
    // personagem não-NPC → 422 motorista_invalido
    r = await R("POST", `/corridas/${rideMot.id}/aceitar`, { cookie: cookieMestre, body: { motoristaCharacterId: charOk } });
    t("motorista não-NPC → 422 motorista_invalido", r.status === 422 && JSON.stringify(r.json).includes("motorista_invalido"), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
    // NPC empregado mas com corrida ativa (ridePobre 'solicitada' o detém) → 409
    r = await R("POST", `/corridas/${rideMot.id}/aceitar`, { cookie: cookieMestre, body: { motoristaCharacterId: npcMotorista } });
    t("motorista ocupado → 409 motorista_indisponivel", r.status === 409 && JSON.stringify(r.json).includes("motorista_indisponivel"), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
    stMot = q1("select status from ride_requests where id=?", rideMot.id)?.status;
    t("corrida segue solicitada após rejeições", stMot === "solicitada", String(stMot));
    // aceite sem corpo: pool sem motorista livre → 409
    r = await R("POST", `/corridas/${rideMot.id}/aceitar`, { cookie: cookieMestre, body: {} });
    t("aceite s/ motorista livre → 409", r.status === 409, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  }

  sec("F9g-7. cancelar por titular + disputa freeze + resolver mestre");
  const rideCanc = (await novaCorrida({ destinoPlaceId: lugarB, origemPlaceId: lugarA, requestId: "f9g-cancela" })).json?.corrida;
  if (rideCanc?.id) {
    // terceiro não cancela
    r = await R("POST", `/corridas/${rideCanc.id}/cancelar`, { cookie: j2.cookie, body: { motivo: "não é meu" } });
    t("terceiro cancela → negado", [401, 403, 404].includes(r.status), `${r.status}`);
    // passageiro titular cancela
    r = await R("POST", `/corridas/${rideCanc.id}/cancelar`, { cookie: j1.cookie, body: { motivo: "desisti", requestId: "f9g-canc-1" } });
    t("titular cancela → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
    const stCanc = q1("select status, cancelamento_cents from ride_requests where id=?", rideCanc.id)?.status;
    t("status cancelada_*", String(stCanc).startsWith("cancelada"), String(stCanc));
  }
  // disputa → freeze → resolver mestre
  const rideDisp = (await novaCorrida({ destinoPlaceId: lugarB, origemPlaceId: lugarA, requestId: "f9g-disputa" })).json?.corrida;
  if (rideDisp?.id) {
    r = await R("POST", `/corridas/${rideDisp.id}/disputar`, { cookie: j1.cookie, body: { motivo: "motorista não veio" } });
    t("disputar → 2xx", [200, 201].includes(r.status), `${r.status}`);
    const stDisp = q1("select status from ride_requests where id=?", rideDisp.id)?.status;
    t("status disputada", stDisp === "disputada", String(stDisp));
    r = await R("POST", `/corridas/${rideDisp.id}/resolver`, { cookie: cookieMestre, body: { destino: "cancelada", motivo: "mestre resolveu", requestId: "f9g-res-1" } });
    t("resolver mestre → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
    const stRes = q1("select status from ride_requests where id=?", rideDisp.id)?.status;
    t("status resolvida/cancelada", ["resolvida_pelo_mestre", "cancelada_pelo_passageiro", "cancelada_pelo_motorista"].includes(stRes), String(stRes));
  }

  console.log(`\nRESULTADO: ${pass} ok / ${fail} falhas`);
} finally {
  if (proc) encerrarServidor(proc);
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
