// TDD FILHO — F9g-2 corridas: MOTORISTA JOGADOR (#411)
// Contrato executável TG 7360322246 (ordem Dono 7359573845 §FILHO-2).
// API-only sobre ride_requests/0081 — sem domínio paralelo.
//
// Pinado: aceitar c/ motoristaCharacterId = personagem do REQUISITANTE
// (jogador); E1 self_corrida 409 · E2 motorista_ocupado 409 ·
// E3 veiculo_nao_autorizado 422 / veiculo_ambiguo 422 · E4
// habilitacao_exigida 409 (só se settings.regras.conducao_exigida);
// fila aberta GET /corridas?status=solicitada&fila=abertas (sem
// motorista designado, projeção c/ tarifa); idempotência
// requestId+payloadHash; ciclo inalterado executado pelo titular;
// ledger 3 pernas (motorista jamais sem conta); cancelada_pelo_
// motorista c/ taxa; no_show lado=motorista sem penalidade MVP.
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
  const C = (m, p, o = {}) => req(BASE, m, `/characters${p}`, o);
  await ativarMundoVivo(BASE, cookieMestre, campId);

  const q1 = (sql, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(sql).get(...a); db.close(); return r; };
  const dbW = () => abrirDb(BANCO);
  const temTabela = (tb) => q1("select count(*) c from sqlite_master where type='table' and name=?", tb)?.c > 0;

  sec("setup F9g-2: lugares, personagens, plataforma, veículos");
  const mkLugar = async (nome, x, y) => {
    const l = await R("POST", "/lugares", { cookie: cookieMestre, body: { nome, tipo: "comercio" } });
    const id = l.json?.lugar?.id ?? l.json?.place?.id ?? l.json?.id;
    if (id) { const db = dbW(); db.prepare("update world_places set pos_x=?, pos_y=? where id=?").run(x, y, id); db.close(); }
    return id;
  };
  const lugarA = await mkLugar("Praca F9g2", 0.1, 0.1);
  const lugarB = await mkLugar("Terminal F9g2", 0.5, 0.5);
  const charPax = novoPersonagem(j1.membershipId, "Passageiro F9g2");
  const charMotor = novoPersonagem(j2.membershipId, "Motorista Principal F9g2");
  const charMotorB = novoPersonagem(j3.membershipId, "Motorista Isento F9g2");
  const charMotorC = novoPersonagem(j3.membershipId, "Motorista CNH F9g2");
  const charTerceiro = novoPersonagem(j3.membershipId, "Dono de Outro Carro");
  const npcMotor = novoPersonagem(j2.membershipId, "Motorista NPC F9g2");
  // F9g-3c: motoristas-jogador precisam de modo_motorista ON p/ aceitar
  // e ver a fila — realinhamento pós-#492 (antes: sem flag).
  const presenca = (character_id, cookie) => R("POST", "/corridas/presenca", { cookie, body: { character_id, modo_motorista: true } });
  await presenca(charMotor, j2.cookie);
  await presenca(charMotorB, j3.cookie);
  await presenca(charMotorC, j3.cookie);
  {
    const db = dbW();
    for (const ch of [charPax, charMotor, charMotorB, charMotorC, charTerceiro]) {
      db.prepare("update characters set status='aprovada', current_place_id=? where id=?").run(lugarA, ch);
    }
    db.prepare("update characters set status='aprovada', is_npc=1, current_place_id=? where id=?").run(lugarA, npcMotor);
    db.close();
  }
  // contas: passageiro (débito), motorista principal (crédito), pax (self-ride E3)
  const contaPax = (await C("POST", `/${charPax}/financeiro/contas`, { cookie: j1.cookie, body: { type: "especie", name: "Carteira F9g2", balanceReais: 1000 } })).json?.id;
  const contaMotor = (await C("POST", `/${charMotor}/financeiro/contas`, { cookie: j2.cookie, body: { type: "especie", name: "Ganhos F9g2", balanceReais: 0 } })).json?.id;
  t("contas criadas", !!contaPax && !!contaMotor, `pax=${contaPax} mot=${contaMotor}`);

  // plataforma app_transporte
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

  // veículos via patrimônio real: próprio do charMotor, de charPax,
  // de charMotorB, de charMotorC, de terceiro; locado via seed D1
  const mkVeiculo = async (charId, cookie, nome) => {
    const r = await C("POST", `/${charId}/veiculos`, { cookie, body: { name: nome, kind: "carro" } });
    return r.json?.id ?? r.json?.veiculo?.id ?? null;
  };
  const veicProprio = await mkVeiculo(charMotor, j2.cookie, "Carro Motorista F9g2");
  const veicPax = await mkVeiculo(charPax, j1.cookie, "Carro do Pax");
  const veicB = await mkVeiculo(charMotorB, j3.cookie, "Carro Motorista B");
  const veicC = await mkVeiculo(charMotorC, j3.cookie, "Carro Motorista C");
  const veicTerceiro = await mkVeiculo(charTerceiro, j3.cookie, "Carro de Terceiro");
  t("5 veículos criados", [veicProprio, veicPax, veicB, veicC, veicTerceiro].every(Boolean), `p=${veicProprio} pax=${veicPax} b=${veicB} c=${veicC} t=${veicTerceiro}`);
  let veicLocado = null;
  {
    const db = dbW(); const agora = new Date().toISOString();
    const empFrota = (await E("POST", "/", { cookie: cookieMestre, body: { name: "Locadora F9g2" } })).json?.id;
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
  t("veículo locado vigente p/ charMotor", !!veicLocado, `loc=${veicLocado}`);

  const setHabilitacao = (charId, habilitado) =>
    R("PATCH", `/characters/${charId}/habilitacao-conducao`, { cookie: cookieMestre, body: { habilitado } });
  const setConducaoExigida = (on) => {
    const db = dbW();
    const atual = JSON.parse(q1("select settings s from campaigns where id=?", campId)?.s ?? "{}");
    atual.regras = { ...(atual.regras ?? {}), conducao_exigida: on };
    db.prepare("update campaigns set settings=? where id=?").run(JSON.stringify(atual), campId);
    db.close();
  };
  const novaCorrida = (body, cookie = j1.cookie) => R("POST", "/corridas", { cookie, body });
  const aceitar = (rideId, body, cookie) => R("POST", `/corridas/${rideId}/aceitar`, { cookie, body });
  const filaAbertas = (cookie) => R("GET", "/corridas?status=solicitada&fila=abertas", { cookie });

  sec("F9g2-1. fila aberta — despacho visível só p/ solicitada sem motorista");
  const rideOpen = (await novaCorrida({ destinoPlaceId: lugarB, origemPlaceId: lugarA, requestId: "f9g2-open-1" })).json?.corrida;
  t("corrida aberta criada (sem pool NPC ainda)", !!rideOpen?.id && !rideOpen?.motoristaCharacterId, `id=${rideOpen?.id} mot=${rideOpen?.motoristaCharacterId}`);
  let r = await filaAbertas(j2.cookie);
  const filaJ2 = JSON.stringify(r.json ?? {});
  t("jogador vê corrida na fila aberta", r.status === 200 && filaJ2.includes(rideOpen?.id), `${r.status} ${filaJ2.slice(0, 160)}`);
  t("projeção da fila traz tarifa/km", filaJ2.includes("tarifa") && (filaJ2.includes("km") || filaJ2.includes("distancia")), filaJ2.slice(0, 200));

  sec("F9g2-2. aceite — E3 veículo + idempotência + ciclo/ledger");
  // E3a: múltiplos elegíveis sem veiculoId → 422 veiculo_ambiguo
  r = await aceitar(rideOpen.id, { motoristaCharacterId: charMotor }, j2.cookie);
  t("sem veiculoId c/ 2 elegíveis → 422 veiculo_ambiguo", r.status === 422 && JSON.stringify(r.json).includes("veiculo_ambiguo"), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // E3b: veículo de terceiro → 422 veiculo_nao_autorizado
  r = await aceitar(rideOpen.id, { motoristaCharacterId: charMotor, veiculoId: veicTerceiro }, j2.cookie);
  t("veículo de terceiro → 422 veiculo_nao_autorizado", r.status === 422 && JSON.stringify(r.json).includes("veiculo_nao_autorizado"), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // E3c: veículo próprio → aceite ok
  r = await aceitar(rideOpen.id, { motoristaCharacterId: charMotor, veiculoId: veicProprio, requestId: "f9g2-ace-1" }, j2.cookie);
  t("aceite c/ veículo próprio → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 180)}`);
  const stOpen = q1("select status, motorista_character_id mot from ride_requests where id=?", rideOpen.id);
  t("status aceita + motorista=jogador", stOpen?.status === "aceita" && stOpen?.mot === charMotor, JSON.stringify(stOpen));
  const dataOpen = q1("select data from ride_requests where id=?", rideOpen.id)?.data;
  t("data.veiculo_id gravado", JSON.parse(dataOpen ?? "{}").veiculo_id === veicProprio || JSON.stringify(dataOpen).includes(veicProprio), String(dataOpen).slice(0, 120));
  // some da fila aberta
  r = await filaAbertas(j2.cookie);
  t("aceita some da fila aberta", !JSON.stringify(r.json ?? {}).includes(`"${rideOpen.id}"`), `${r.status}`);
  // E2: motorista ocupado não aceita 2ª
  const rideOcup = (await novaCorrida({ destinoPlaceId: lugarB, origemPlaceId: lugarA, requestId: "f9g2-ocup-1" })).json?.corrida;
  r = await aceitar(rideOcup.id, { motoristaCharacterId: charMotor, veiculoId: veicProprio }, j2.cookie);
  t("motorista ocupado → 409 motorista_ocupado", r.status === 409 && JSON.stringify(r.json).includes("motorista_ocupado"), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // E1: self-ride → 409 self_corrida (pax tem veicPax → passa E3)
  const rideSelf = (await novaCorrida({ destinoPlaceId: lugarB, origemPlaceId: lugarA, requestId: "f9g2-self-1" })).json?.corrida;
  r = await aceitar(rideSelf.id, { motoristaCharacterId: charPax, veiculoId: veicPax }, j1.cookie);
  t("self_corrida → 409", r.status === 409 && JSON.stringify(r.json).includes("self_corrida"), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // idempotência: replay mesmo requestId+body → mesma corrida; divergente → 409
  r = await aceitar(rideOpen.id, { motoristaCharacterId: charMotor, veiculoId: veicProprio, requestId: "f9g2-ace-1" }, j2.cookie);
  const replayOk = [200, 201, 409].includes(r.status);
  t("replay requestId não quebra", replayOk, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  r = await aceitar(rideOcup.id, { motoristaCharacterId: charMotor, veiculoId: veicProprio, requestId: "f9g2-ace-1" }, j2.cookie);
  t("requestId divergente → 409", r.status === 409, `${r.status}`);

  sec("F9g2-3. ciclo pelo titular + ledger 3 pernas");
  const saldoPax0 = q1("select balance_cents b from financial_accounts where id=?", contaPax)?.b;
  const saldoMot0 = q1("select balance_cents b from financial_accounts where id=?", contaMotor)?.b;
  const saldoPlat0 = q1("select balance_cents b from financial_accounts where id=?", contaPlat)?.b;
  const tarifaOpen = q1("select tarifa_cents t, comissao_cents c from ride_requests where id=?", rideOpen.id) ?? {};
  for (const verbo of ["a-caminho", "iniciar", "concluir"]) {
    r = await R("POST", `/corridas/${rideOpen.id}/${verbo}`, { cookie: j2.cookie, body: {} });
    if (![200, 201].includes(r.status)) t(`ciclo ${verbo}`, false, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  }
  const stFim = q1("select status from ride_requests where id=?", rideOpen.id)?.status;
  t("corrida concluída pelo motorista-jogador", stFim === "concluida", String(stFim));
  if (tarifaOpen.t) {
    const sP = q1("select balance_cents b from financial_accounts where id=?", contaPax)?.b;
    const sM = q1("select balance_cents b from financial_accounts where id=?", contaMotor)?.b;
    const sPl = q1("select balance_cents b from financial_accounts where id=?", contaPlat)?.b;
    t("pax debitado tarifa integral", sP === saldoPax0 - tarifaOpen.t, `antes=${saldoPax0} depois=${sP} tarifa=${tarifaOpen.t}`);
    t("motorista creditado tarifa−comissão", sM === saldoMot0 + (tarifaOpen.t - (tarifaOpen.c ?? 0)), `antes=${saldoMot0} depois=${sM} esp=${tarifaOpen.t - (tarifaOpen.c ?? 0)}`);
    t("plataforma creditada comissão", sPl === saldoPlat0 + (tarifaOpen.c ?? 0), `antes=${saldoPlat0} depois=${sPl} com=${tarifaOpen.c}`);
  }

  sec("F9g2-4. veículo locado vigente → aceite ok");
  const rideLoc = (await novaCorrida({ destinoPlaceId: lugarB, origemPlaceId: lugarA, requestId: "f9g2-loc-1" })).json?.corrida;
  r = await aceitar(rideLoc.id, { motoristaCharacterId: charMotor, veiculoId: veicLocado }, j2.cookie);
  t("locado vigente → aceite 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  const dataLoc = JSON.stringify(q1("select data from ride_requests where id=?", rideLoc.id)?.data ?? {});
  t("data.veiculo_id = locado", dataLoc.includes(veicLocado), dataLoc.slice(0, 120));

  sec("F9g2-5. habilitação — exigida×isenta");
  // isenção primeiro: flag OFF → charMotorB aceita sem CNH
  const rideIsen = (await novaCorrida({ destinoPlaceId: lugarB, origemPlaceId: lugarA, requestId: "f9g2-isen-1" })).json?.corrida;
  r = await aceitar(rideIsen.id, { motoristaCharacterId: charMotorB, veiculoId: veicB }, j3.cookie);
  t("flag off → aceite isento de CNH", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // flag ON → charMotorC sem CNH → 409; mestre habilita → ok
  setConducaoExigida(true);
  const rideHab = (await novaCorrida({ destinoPlaceId: lugarB, origemPlaceId: lugarA, requestId: "f9g2-hab-1" })).json?.corrida;
  r = await aceitar(rideHab.id, { motoristaCharacterId: charMotorC, veiculoId: veicC }, j3.cookie);
  t("flag on sem CNH → 409 habilitacao_exigida", r.status === 409 && JSON.stringify(r.json).includes("habilitacao_exigida"), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  await setHabilitacao(charMotorC, true);
  r = await aceitar(rideHab.id, { motoristaCharacterId: charMotorC, veiculoId: veicC }, j3.cookie);
  t("CNH concedida → aceite 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  setConducaoExigida(false);

  sec("F9g2-6. corrida c/ motorista designado — fora da fila e não-aceitável por jogador");
  // employment ativo do NPC na plataforma → pool volta a designar
  {
    const db = dbW(); const agora = Date.now();
    db.prepare("insert into employments (id,campaign_id,company_id,character_id,membership_id,cargo,salary_cents,periodicidade,inicio,fim,inicio_mundo_ms,fim_mundo_ms,status,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), campId, empPlat, npcMotor, null, "motorista", null, null, agora, null, 0, null, "ativo", agora, agora);
    db.close();
  }
  const rideDesig = (await novaCorrida({ destinoPlaceId: lugarB, origemPlaceId: lugarA, requestId: "f9g2-desig-1" })).json?.corrida;
  t("corrida designada p/ NPC", rideDesig?.motoristaCharacterId === npcMotor, `mot=${rideDesig?.motoristaCharacterId}`);
  r = await filaAbertas(j2.cookie);
  t("designada NÃO aparece na fila aberta", !JSON.stringify(r.json ?? {}).includes(`"${rideDesig.id}"`), `${r.status}`);
  r = await aceitar(rideDesig.id, { motoristaCharacterId: charMotorB, veiculoId: veicB }, j3.cookie);
  t("jogador não aceita designada → 4xx", [400, 403, 404, 409, 422].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // caminho NPC do #478 intacto: mestre aceita designada → 2xx
  r = await R("POST", `/corridas/${rideDesig.id}/aceitar`, { cookie: cookieMestre, body: {} });
  t("mestre/NPC path intacto → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);

  sec("F9g2-7. cancelamento + no_show lado motorista + projeção");
  // rideLoc está 'aceita' por charMotor → motorista cancela (j2)
  r = await R("POST", `/corridas/${rideLoc.id}/cancelar`, { cookie: j2.cookie, body: { motivo: "quebra", requestId: "f9g2-can-mot" } });
  t("motorista titular cancela → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  const stLoc = q1("select status from ride_requests where id=?", rideLoc.id)?.status;
  t("status cancelada_pelo_motorista", String(stLoc).startsWith("cancelada"), String(stLoc));
  // no_show lado=motorista sem penalidade: rideIsen aceita → no-show
  r = await R("POST", `/corridas/${rideIsen.id}/no-show`, { cookie: cookieMestre, body: { lado: "motorista", motivo: "motorista não apareceu", requestId: "f9g2-ns-mot" } });
  t("no_show lado=motorista → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  const stNs = q1("select status from ride_requests where id=?", rideIsen.id)?.status;
  t("status no_show", stNs === "no_show", String(stNs));
  // projeção pública sem valores p/ não-envolvido (j1 não é parte de ridePub)
  const ridePub = (await novaCorrida({ destinoPlaceId: lugarB, origemPlaceId: lugarA, passageiroCharacterId: charPax, requestId: "f9g2-pub-1" }, j1.cookie)).json?.corrida;
  // j3 é envolvido? charMotorB/C são motoristas de OUTRAS corridas — ridePub nova sem motorista → j3 não envolvido
  r = await R("GET", `/corridas/${ridePub?.id}`, { cookie: j3.cookie });
  const det = JSON.stringify(r.json ?? {});
  t("GET terceiro → sem tarifaCents", r.status !== 200 || !det.includes("tarifaCents"), `${r.status} ${det.slice(0, 120)}`);

  console.log(`\nRESULTADO: ${pass} ok / ${fail} falhas`);
} finally {
  if (proc) encerrarServidor(proc);
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
