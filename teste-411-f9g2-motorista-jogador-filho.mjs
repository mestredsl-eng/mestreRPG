// TDD FILHO — F9g-2 corridas: MOTORISTA JOGADOR (#411)
// Ordem Dono 7359573845 §FILHO-2 + 7359740923. Contrato TG F9g-2 ainda
// não publicado → endpoints de ação do motorista-jogador marcados
// PROVISÓRIO; realinhar nomes/campos quando o contrato sair. Âncoras
// reais verificadas em main+#478: vehicles/vehicle_rentals (D1),
// characters.data.habilitacao_conducao (PATCH mestre-only),
// ride_requests reutilizado (sem domínio paralelo).
//
// Vetores: veículo próprio / locado / de terceiro negado; habilitação
// exigida×isenta (settings.regras.conducao_exigida); aceite/recusa;
// concorrência 1 corrida ativa; idempotência requestId; ciclo completo
// com ledger (motorista recebe tarifa−comissão); cancel/no-show lado
// motorista.
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " =");

const DIR = dirTeste("411-f9g2-motorista-jogador-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;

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
  const C = (m, p, o = {}) => req(BASE, m, `/characters${p}`, o); // patrimônio: /api/characters/:id/...
  await ativarMundoVivo(BASE, cookieMestre, campId);

  const q1 = (sql, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(sql).get(...a); db.close(); return r; };
  const dbW = () => abrirDb(BANCO);
  const temTabela = (tb) => q1("select count(*) c from sqlite_master where type='table' and name=?", tb)?.c > 0;

  sec("setup F9g-2: lugares, passageiro, plataforma, motorista-jogador, veículos");
  const mkLugar = async (nome, x, y) => {
    const l = await R("POST", "/lugares", { cookie: cookieMestre, body: { nome, tipo: "comercio" } });
    const id = l.json?.lugar?.id ?? l.json?.place?.id ?? l.json?.id;
    if (id) { const db = dbW(); db.prepare("update world_places set pos_x=?, pos_y=? where id=?").run(x, y, id); db.close(); }
    return id;
  };
  const lugarA = await mkLugar("Praca F9g2", 0.1, 0.1);
  const lugarB = await mkLugar("Terminal F9g2", 0.5, 0.5);
  const charPax = novoPersonagem(j1.membershipId, "Passageiro F9g2");
  const charMotor = novoPersonagem(j2.membershipId, "Motorista Jogador F9g2");
  const charTerceiro = novoPersonagem(j3.membershipId, "Dono de Outro Carro");
  {
    const db = dbW();
    for (const ch of [charPax, charMotor, charTerceiro]) {
      db.prepare("update characters set status='aprovada', current_place_id=? where id=?").run(lugarA, ch);
    }
    db.close();
  }
  const contaPax = (await C("POST", `/${charPax}/financeiro/contas`, { cookie: j1.cookie, body: { type: "especie", name: "Carteira F9g2", balanceReais: 1000 } })).json?.id;
  const contaMotor = (await C("POST", `/${charMotor}/financeiro/contas`, { cookie: j2.cookie, body: { type: "especie", name: "Ganhos F9g2", balanceReais: 0 } })).json?.id;
  t("contas passageiro+motorista", !!contaPax && !!contaMotor, `pax=${contaPax} mot=${contaMotor}`);

  // plataforma app_transporte (mesma regra F9g-1)
  const E = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}/companies${p}`, o);
  const empPlat = (await E("POST", "/", { cookie: cookieMestre, body: { name: "App Transporte F9g2" } })).json?.id;
  {
    const db = dbW();
    db.prepare("update companies set data=? where id=?").run(JSON.stringify({
      app_transporte: true,
      tarifa_app: { base_cents: 500, por_km_cents: 150, por_min_cents: 30, comissao_bp: 2000, velocidade_media_kmh: 30 },
    }), empPlat);
    db.close();
  }
  const contaPlat = empPlat ? (await E("POST", `/${empPlat}/contas`, { cookie: cookieMestre, body: { type: "corrente", name: "Caixa App2", balanceReais: 0 } })).json?.id : null;
  t("plataforma + conta", !!empPlat && !!contaPlat, `emp=${empPlat}`);

  // veículos: próprio do motorista, de terceiro, locado (seed SQL —
  // fluxo D1 já homologado; aqui é fixture do gate F9g-2)
  const mkVeiculo = async (charId, cookie, nome) => {
    const r = await C("POST", `/${charId}/veiculos`, { cookie, body: { name: nome, kind: "carro" } });
    return r.json?.id ?? r.json?.veiculo?.id ?? null;
  };
  const veicProprio = await mkVeiculo(charMotor, j2.cookie, "Carro Próprio F9g2");
  const veicTerceiro = await mkVeiculo(charTerceiro, j3.cookie, "Carro de Terceiro");
  t("veículos próprio+terceiro criados", !!veicProprio && !!veicTerceiro, `prop=${veicProprio} terc=${veicTerceiro}`);
  // locado: empresa-frota + locação vigente p/ charMotor (seed direto)
  let veicLocado = null;
  {
    const db = dbW(); const agora = new Date().toISOString();
    const empFrota = (await E("POST", "/", { cookie: cookieMestre, body: { name: "Locadora F9g2" } })).json?.id;
    db.prepare("update companies set status='ativa' where id=?").run(empFrota);
    const vid = crypto.randomUUID();
    db.prepare("insert into vehicles (id,campaign_id,character_id,owner_type,owner_id,name,kind,fuel,capacity,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(vid, campId, null, "empresa", empFrota, "Carro Locado F9g2", "carro", "gasolina", "4", JSON.stringify({ locacao: { diaria_cents: 1000, caucao_cents: 500 } }), agora, agora);
    const rid = crypto.randomUUID();
    const m0 = (await R("GET", "/relogio", { cookie: cookieMestre })).json?.mundoAgora ?? 0;
    db.prepare("insert into vehicle_rentals (id,campaign_id,vehicle_id,locatario_character_id,locadora_company_id,inicio_mundo_ms,fim_mundo_ms,diaria_cents,caucao_cents,status,payload_hash,request_id,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(rid, campId, vid, charMotor, empFrota, m0, m0 + 7 * 24 * 3600 * 1000, 1000, 500, "ativa", "seed-f9g2", "seed-rental-f9g2", agora, agora);
    db.close();
    veicLocado = vid;
  }
  t("veículo locado vigente", !!veicLocado, `loc=${veicLocado}`);

  // habilitação (PATCH mestre-only — já existe p/ F9g-2 consumir)
  const setHabilitacao = (charId, habilitado) =>
    R("PATCH", `/characters/${charId}/habilitacao-conducao`, { cookie: cookieMestre, body: { habilitado } });
  // flag da campanha: settings.regras.conducao_exigida
  const setConducaoExigida = (on) => {
    const db = dbW();
    db.prepare("update campaigns set settings=json_set(coalesce(settings,'{}'),'$.regras.conducao_exigida',?) where id=?").run(on ? 1 : 0, campId);
    db.close();
  };

  // ---- ações do motorista-jogador: PROVISÓRIO até contrato TG ----
  // Hipótese de superfície (reuso ride_requests, sem domínio paralelo):
  //   POST /corridas/:id/aceitar  {vehicleId}   — motorista titular aceita
  //   POST /corridas/:id/recusar {motivo}       — motorista recusa
  //   corrida criada com motoristaCharacterId = personagem-jogador
  //   ou motorista se candidata via POST /corridas/:id/candidatar.
  const aceitarComoMotorista = (rideId, vehicleId, cookie = j2.cookie, extra = {}) =>
    R("POST", `/corridas/${rideId}/aceitar`, { cookie, body: { vehicleId, ...extra } });
  const recusarComoMotorista = (rideId, cookie = j2.cookie, extra = {}) =>
    R("POST", `/corridas/${rideId}/recusar`, { cookie, body: { motivo: "fora da área", ...extra } });
  const novaCorrida = (body, cookie = j1.cookie) => R("POST", "/corridas", { cookie, body });

  sec("F9g2-1. habilitação — exigida×isenta (settings.regras.conducao_exigida)");
  setConducaoExigida(true);
  const rideH1 = (await novaCorrida({ destinoPlaceId: lugarB, origemPlaceId: lugarA, requestId: "f9g2-hab-1" })).json?.corrida;
  t("corrida p/ motorista-jogador criada", !!rideH1?.id, `id=${rideH1?.id}`);
  // motorista SEM habilitação → aceite negado
  let r = await aceitarComoMotorista(rideH1?.id, veicProprio);
  t("sem habilitação → 4xx", [400, 403, 422].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // mestre habilita → aceite ok
  await setHabilitacao(charMotor, true);
  r = await aceitarComoMotorista(rideH1?.id, veicProprio);
  t("habilitado → aceite 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  // flag desligada → isento mesmo sem marca (personagem B sem habilitação)
  setConducaoExigida(false);
  const charMotor2 = novoPersonagem(j2.membershipId, "Motorista Sem Habilitação");
  {
    const db = dbW();
    db.prepare("update characters set status='aprovada', current_place_id=? where id=?").run(lugarA, charMotor2);
    db.close();
  }
  const rideH2 = (await novaCorrida({ destinoPlaceId: lugarB, origemPlaceId: lugarA, passageiroCharacterId: charPax, requestId: "f9g2-hab-2" })).json?.corrida;
  r = await R("POST", `/corridas/${rideH2?.id}/aceitar`, { cookie: j2.cookie, body: { motoristaCharacterId: charMotor2, vehicleId: veicProprio } });
  t("flag off → aceite isento de habilitação", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  setConducaoExigida(true); // restaura p/ seções seguintes

  sec("F9g2-2. veículo — próprio ok / locado ok / de terceiro negado");
  // próprio já aceitou rideH1 acima (se verde). Ciclo até o fim p/ liberar ocupação.
  for (const verbo of ["a-caminho", "iniciar", "concluir"]) {
    await R("POST", `/corridas/${rideH1?.id}/${verbo}`, { cookie: cookieMestre, body: {} });
  }
  // locado vigente → aceite ok
  const rideLoc = (await novaCorrida({ destinoPlaceId: lugarB, origemPlaceId: lugarA, requestId: "f9g2-loc-1" })).json?.corrida;
  r = await aceitarComoMotorista(rideLoc?.id, veicLocado);
  t("veículo locado vigente → aceite 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  // terceiro → negado (titularidade/autorização)
  const rideTer = (await novaCorrida({ destinoPlaceId: lugarB, origemPlaceId: lugarA, requestId: "f9g2-ter-1" })).json?.corrida;
  r = await aceitarComoMotorista(rideTer?.id, veicTerceiro);
  t("veículo de terceiro → 4xx", [400, 403, 404, 422].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  const stTer = q1("select status from ride_requests where id=?", rideTer?.id)?.status;
  t("corrida c/ terceiro segue não-aceita", !["aceita", "a_caminho", "em_andamento", "concluida"].includes(stTer), String(stTer));

  sec("F9g2-3. recusa + concorrência + idempotência");
  // recusa devolve corrida à fila / cancela conforme contrato
  const rideRec = (await novaCorrida({ destinoPlaceId: lugarB, origemPlaceId: lugarA, requestId: "f9g2-rec-1" })).json?.corrida;
  r = await recusarComoMotorista(rideRec?.id);
  t("motorista recusa → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  const stRec = q1("select status from ride_requests where id=?", rideRec?.id)?.status;
  t("status pós-recusa válido", ["solicitada", "sem_motorista", "cancelada", "recusada", "expirada"].includes(stRec) || String(stRec).startsWith("cancelada"), String(stRec));
  // concorrência: motorista com rideLoc aceita não pega 2ª corrida
  const rideConc = (await novaCorrida({ destinoPlaceId: lugarB, origemPlaceId: lugarA, requestId: "f9g2-conc-1" })).json?.corrida;
  r = await aceitarComoMotorista(rideConc?.id, veicProprio);
  t("2ª corrida c/ motorista ocupado → 4xx", [400, 403, 409, 422].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // idempotência: replay do aceite da rideLoc não duplica transição
  r = await aceitarComoMotorista(rideLoc?.id, veicLocado, j2.cookie, { requestId: "f9g2-acep-replay" });
  const stLocAposReplay = q1("select status from ride_requests where id=?", rideLoc?.id)?.status;
  t("replay aceite não quebra estado", ["aceita", "a_caminho", "em_andamento", "concluida", "cancelada_pelo_passageiro"].includes(stLocAposReplay) || [200, 201, 409].includes(r.status), `${r.status} st=${stLocAposReplay}`);

  sec("F9g2-4. ciclo + ledger — motorista recebe tarifa−comissão");
  // conclui rideLoc (está aceita) → pernas: pax debita tarifa, motor
  // credita tarifa−comissão, plataforma comissão
  const saldoPax0 = q1("select balance_cents b from financial_accounts where id=?", contaPax)?.b;
  const saldoMot0 = q1("select balance_cents b from financial_accounts where id=?", contaMotor)?.b;
  const saldoPlat0 = q1("select balance_cents b from financial_accounts where id=?", contaPlat)?.b;
  const tarifaLoc = q1("select tarifa_cents t, comissao_cents c from ride_requests where id=?", rideLoc?.id) ?? {};
  for (const verbo of ["a-caminho", "iniciar", "concluir"]) {
    await R("POST", `/corridas/${rideLoc?.id}/${verbo}`, { cookie: j2.cookie, body: {} });
  }
  const stLocFim = q1("select status from ride_requests where id=?", rideLoc?.id)?.status;
  t("rideLoc concluída pelo motorista", stLocFim === "concluida", String(stLocFim));
  const saldoPax1 = q1("select balance_cents b from financial_accounts where id=?", contaPax)?.b;
  const saldoMot1 = q1("select balance_cents b from financial_accounts where id=?", contaMotor)?.b;
  const saldoPlat1 = q1("select balance_cents b from financial_accounts where id=?", contaPlat)?.b;
  if (tarifaLoc.t) {
    t("pax debitado tarifa integral", saldoPax1 === saldoPax0 - tarifaLoc.t, `antes=${saldoPax0} depois=${saldoPax1} tarifa=${tarifaLoc.t}`);
    t("motorista creditado tarifa−comissão", saldoMot1 === saldoMot0 + (tarifaLoc.t - (tarifaLoc.c ?? 0)), `antes=${saldoMot0} depois=${saldoMot1} esperado=${tarifaLoc.t - (tarifaLoc.c ?? 0)}`);
    t("plataforma creditada comissão", saldoPlat1 === saldoPlat0 + (tarifaLoc.c ?? 0), `antes=${saldoPlat0} depois=${saldoPlat1} com=${tarifaLoc.c}`);
  } else {
    t("rideLoc tem tarifa snapshot", false, "sem tarifa_cents");
  }

  sec("F9g2-5. no-show/cancelamento lado motorista + projeção");
  const rideNs = (await novaCorrida({ destinoPlaceId: lugarB, origemPlaceId: lugarA, requestId: "f9g2-ns-1" })).json?.corrida;
  r = await aceitarComoMotorista(rideNs?.id, veicProprio);
  if ([200, 201].includes(r.status)) {
    // motorista some → no_show lado=passageiro? ou cancelamento pelo motorista
    r = await R("POST", `/corridas/${rideNs.id}/cancelar`, { cookie: j2.cookie, body: { motivo: "quebra", requestId: "f9g2-can-mot" } });
    t("motorista titular cancela → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
    const stNs = q1("select status from ride_requests where id=?", rideNs.id)?.status;
    t("status cancelada_pelo_motorista", String(stNs).startsWith("cancelada"), String(stNs));
  } else {
    t("aceite p/ no-show setup", false, `${r.status}`);
  }
  // terceiro não vê valores na projeção pública
  const ridePub = (await novaCorrida({ destinoPlaceId: lugarB, origemPlaceId: lugarA, requestId: "f9g2-pub-1" })).json?.corrida;
  r = await R("GET", `/corridas/${ridePub?.id}`, { cookie: j3.cookie });
  const det = JSON.stringify(r.json ?? {});
  t("GET terceiro → sem tarifaCents", r.status !== 200 || !det.includes("tarifaCents"), `${r.status} ${det.slice(0, 120)}`);

  console.log(`\nRESULTADO: ${pass} ok / ${fail} falhas`);
} finally {
  if (proc) encerrarServidor(proc);
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
