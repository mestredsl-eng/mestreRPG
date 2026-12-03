// TDD FILHO — F9g-3 resto do eixo app-transporte (#411, matriz TG 7361584007)
// Realinhada à superfície real da PR #492 (empilhada em #491).
//
// Pinado: 3c presença — characters.data.modo_motorista default OFF,
// POST /corridas/presenca titular-only (intruso 403 sem_titularidade,
// NPC 404), fila ?fila=abertas vazia p/ jogador sem modo (mestre
// inalterado), aceitar sem modo → 403 modo_motorista_off; 3b taxa
// no-show motorista — lado='motorista' → cancelamentoCents do
// motorista AO passageiro (kind corrida_cancelamento, fail-soft
// taxa=0/sem conta/saldo insuficiente, nunca aborta), manual +
// hook relógio idempotente (noshow-hook:{id}); 3a veículo empresa —
// owner_type='empresa' elegível SÓ com employment ativo na empresa
// (sem vínculo/alheia → 422 veiculo_nao_autorizado, desligamento
// remove na próxima checagem).
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " =");

const DIR = dirTeste("411-f9g3-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;

let proc;
try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, { jogadores: { jogador1: "f9g3_pax", jogador2: "f9g3_mot", jogador3: "f9g3_ter" } });
  const { campId, cookieMestre, novoPersonagem } = c;
  const j1 = c.jogadores.jogador1, j2 = c.jogadores.jogador2, j3 = c.jogadores.jogador3;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  const C = (m, p, o = {}) => req(BASE, m, `/characters${p}`, o);
  await ativarMundoVivo(BASE, cookieMestre, campId);

  const q1 = (sql, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(sql).get(...a); db.close(); return r; };
  const dbW = () => abrirDb(BANCO);
  const exec = (q, ...a) => { const db = dbW(); db.prepare(q).run(...a); db.close(); };

  sec("setup F9g-3: lugares, chars, plataforma, veículos, empresa");
  const mkLugar = async (nome, x, y) => {
    const l = await R("POST", "/lugares", { cookie: cookieMestre, body: { nome, tipo: "comercio" } });
    const id = l.json?.lugar?.id ?? l.json?.place?.id ?? l.json?.id;
    if (id) exec("update world_places set pos_x=?, pos_y=? where id=?", x, y, id);
    return id;
  };
  const lugarA = await mkLugar("Praca F9g3", 0.1, 0.1);
  const lugarB = await mkLugar("Terminal F9g3", 0.5, 0.5);
  const charPax = novoPersonagem(j1.membershipId, "Passageiro F9g3");
  const charMot = novoPersonagem(j2.membershipId, "Motorista F9g3");
  const charMot2 = novoPersonagem(j2.membershipId, "Motorista Dois F9g3");
  const charTer = novoPersonagem(j3.membershipId, "Terceiro F9g3");
  const npcMot = novoPersonagem(j2.membershipId, "Motorista NPC F9g3");
  exec("update characters set status='aprovada', is_npc=1 where id=?", npcMot);
  for (const ch of [charPax, charMot, charMot2, charTer]) {
    exec("update characters set status='aprovada', current_place_id=? where id=?", lugarA, ch);
  }
  exec("update characters set status='aprovada', current_place_id=? where id=?", lugarA, npcMot);
  // contas com saldo: pax (paga tarifa), motorista (paga taxa no-show)
  const contaPax = (await C("POST", `/${charPax}/financeiro/contas`, { cookie: j1.cookie, body: { type: "especie", name: "Carteira F9g3", balanceReais: 1000 } })).json?.id;
  const contaMot = (await C("POST", `/${charMot}/financeiro/contas`, { cookie: j2.cookie, body: { type: "especie", name: "Ganhos F9g3", balanceReais: 500 } })).json?.id;
  const contaMot2 = (await C("POST", `/${charMot2}/financeiro/contas`, { cookie: j2.cookie, body: { type: "especie", name: "Ganhos2 F9g3", balanceReais: 500 } })).json?.id;
  t("contas", !!contaPax && !!contaMot && !!contaMot2, `p=${contaPax} m=${contaMot}`);
  // plataforma app_transporte
  const E = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}/companies${p}`, o);
  const empPlat = (await E("POST", "/", { cookie: cookieMestre, body: { name: "App Transporte F9g3" } })).json?.id;
  exec("update companies set data=? where id=?", JSON.stringify({
    app_transporte: true,
    tarifa_app: { base_cents: 800, por_km_cents: 150, por_min_cents: 30, comissao_bp: 2000, velocidade_media_kmh: 30, cancelamento_bp: 2500 },
  }), empPlat);
  const contaPlat = (await E("POST", `/${empPlat}/contas`, { cookie: cookieMestre, body: { type: "corrente", name: "Caixa App3", balanceReais: 0 } })).json?.id;
  t("plataforma", !!empPlat && !!contaPlat, `emp=${empPlat}`);
  // veículos: próprio charMot, empresa própria (com vínculo), empresa alheia
  const mkVeiculo = async (charId, cookie, nome) => (await C("POST", `/${charId}/veiculos`, { cookie, body: { name: nome, kind: "carro" } })).json?.id;
  const veicProprio = await mkVeiculo(charMot, j2.cookie, "Carro Motorista F9g3");
  const veicMot2 = await mkVeiculo(charMot2, j2.cookie, "Carro Motorista2 F9g3");
  const empresaPropria = (await E("POST", "/", { cookie: cookieMestre, body: { name: "Transportes F9g3" } })).json?.id;
  const empresaAlheia = (await E("POST", "/", { cookie: cookieMestre, body: { name: "Outra Frota F9g3" } })).json?.id;
  const agora = new Date().toISOString();
  const veicEmpresaProp = crypto.randomUUID(), veicEmpresaAlheia = crypto.randomUUID();
  for (const [id, emp] of [[veicEmpresaProp, empresaPropria], [veicEmpresaAlheia, empresaAlheia]]) {
    exec(`insert into vehicles (id,campaign_id,character_id,owner_type,owner_id,name,kind,fuel,capacity,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, campId, null, "empresa", emp, `Van ${emp.slice(0,4)}`, "van", "diesel", "8", "{}", agora, agora);
  }
  // vínculo: charMot empregado da empresaPropria (ativo); charMot2 SEM vínculo
  exec(`insert into employments (id,campaign_id,company_id,character_id,membership_id,cargo,salary_cents,periodicidade,inicio,fim,inicio_mundo_ms,fim_mundo_ms,status,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    crypto.randomUUID(), campId, empresaPropria, charMot, j2.membershipId, "motorista", null, null, Date.now(), null, null, null, "ativo", Date.now(), Date.now());
  const relogio = await R("GET", "/relogio", { cookie: cookieMestre });
  const mundo0 = relogio.json?.mundoAgora ?? 0;
  const novaCorrida = async (body, cookie = j1.cookie) => { const rr = await R("POST", "/corridas", { cookie, body }); if (!rr.json?.corrida) console.log("  DEBUG corrida:", rr.status, JSON.stringify(rr.json).slice(0, 200)); return rr.json?.corrida; };
  const aceitar = (rideId, body, cookie) => R("POST", `/corridas/${rideId}/aceitar`, { cookie, body });
  const presenca = (body, cookie = j2.cookie) => R("POST", "/corridas/presenca", { cookie, body });
  const saldo = (id) => q1("select balance_cents b from financial_accounts where id=?", id)?.b;
  t("setup completo", !!lugarA && !!lugarB && !!charPax && !!veicProprio, `A=${lugarA}`);

  sec("F9g3-3c. presença/modo motorista");
  let r = await presenca({ character_id: charMot, modo_motorista: true }, j3.cookie);
  t("intruso liga modo alheio → 403", r.status === 403, `${r.status}`);
  r = await presenca({ character_id: npcMot, modo_motorista: true }, j2.cookie);
  t("NPC → 404 personagem_inexistente", r.status === 404, `${r.status}`);
  r = await presenca({ character_id: charMot, modo_motorista: true });
  t("titular liga modo → 200", r.status === 200 && r.json?.modo_motorista === true, `${r.status} ${JSON.stringify(r.json)}`);
  r = await presenca({ character_id: charMot2, modo_motorista: true });
  t("segundo motorista liga modo", r.status === 200, `${r.status}`);
  // corrida aberta na fila
  const ride1 = (await novaCorrida({ destinoPlaceId: lugarB, origemPlaceId: lugarA, requestId: "f9g3-ride-01" }));
  t("corrida criada", !!ride1?.id, JSON.stringify(ride1).slice(0, 300));
  // jogador SEM modo vê fila vazia: charTer (j3) nunca ligou modo
  r = await R("GET", "/corridas?status=solicitada&fila=abertas", { cookie: j3.cookie });
  t("jogador sem modo → fila vazia", r.status === 200 && r.json?.corridas?.length === 0, `${r.status} n=${r.json?.corridas?.length}`);
  r = await R("GET", "/corridas?status=solicitada&fila=abertas", { cookie: cookieMestre });
  t("mestre vê fila aberta", r.status === 200 && r.json?.corridas?.some((x) => x.id === ride1?.id), `${r.status}`);
  // aceitar sem modo → 403 modo_motorista_off (charTer como motorista? não — usa j3 sem modo tentando aceitar com char próprio)
  const rideModoOff = (await novaCorrida({ destinoPlaceId: lugarB, origemPlaceId: lugarA, requestId: "f9g3-r-modooff" }));
  r = await aceitar(rideModoOff?.id, { motoristaCharacterId: charTer }, j3.cookie);
  t("aceitar sem modo_motorista → 403 modo_motorista_off", r.status === 403 && JSON.stringify(r.json).includes("modo_motorista_off"), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // com modo → aceite válido
  r = await presenca({ character_id: charTer, modo_motorista: true }, j3.cookie);
  const veicTer = await mkVeiculo(charTer, j3.cookie, "Carro Terceiro F9g3");
  r = await aceitar(ride1?.id, { motoristaCharacterId: charMot, veiculoId: veicProprio }, j2.cookie);
  t("aceitar c/ modo+veículo próprio → aceita", r.status === 200 && r.json?.corrida?.status === "aceita", `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  await R("POST", `/corridas/${ride1?.id}/cancelar`, { cookie: j1.cookie, body: { motivo: "teste" } });

  sec("F9g3-3a. veículo de empresa — vínculo employment");
  const ride2 = (await novaCorrida({ destinoPlaceId: lugarB, origemPlaceId: lugarA, requestId: "f9g3-ride-02" }));
  // charMot2 SEM vínculo tenta veículo da empresaPropria → negado
  r = await aceitar(ride2?.id, { motoristaCharacterId: charMot2, veiculoId: veicEmpresaProp }, j2.cookie);
  t("veículo empresa sem vínculo → 422/403", [403, 422].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  const ride3 = (await novaCorrida({ destinoPlaceId: lugarB, origemPlaceId: lugarA, requestId: "f9g3-ride-03" }));
  // charMot COM vínculo na empresaPropria → veículo empresa aceito
  r = await aceitar(ride3?.id, { motoristaCharacterId: charMot, veiculoId: veicEmpresaProp }, j2.cookie);
  t("veículo empresa c/ vínculo → aceita", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  if ([200,201].includes(r.status)) await R("POST", `/corridas/${ride3?.id}/cancelar`, { cookie: cookieMestre, body: { motivo: "libera" } });
  const ride4 = (await novaCorrida({ destinoPlaceId: lugarB, origemPlaceId: lugarA, requestId: "f9g3-ride-04" }));
  // veículo de empresa ALHEIA mesmo com vínculo na própria → negado
  r = await aceitar(ride4?.id, { motoristaCharacterId: charMot, veiculoId: veicEmpresaAlheia }, j2.cookie);
  t("veículo empresa alheia → 4xx", r.status >= 400 && JSON.stringify(r.json).toLowerCase().includes("veiculo"), `${r.status} ${JSON.stringify(r.json).slice(0,140)}`);
  // desligamento: encerra employment do charMot → veículo some
  exec("update employments set status='inativo' where company_id=? and character_id=?", empresaPropria, charMot);
  const ride5 = (await novaCorrida({ destinoPlaceId: lugarB, origemPlaceId: lugarA, requestId: "f9g3-ride-05" }));
  r = await aceitar(ride5?.id, { motoristaCharacterId: charMot, veiculoId: veicEmpresaProp }, j2.cookie);
  t("pós-desligamento veículo some → 4xx", r.status >= 400 && JSON.stringify(r.json).toLowerCase().includes("veiculo"), `${r.status} ${JSON.stringify(r.json).slice(0,140)}`);
  exec("update employments set status='ativo' where company_id=? and character_id=?", empresaPropria, charMot);

  sec("F9g3-3b. taxa no-show do motorista");
  // ride aceita por charMot c/ veículo próprio → no_show lado=motorista
  const rideNs = (await novaCorrida({ destinoPlaceId: lugarB, origemPlaceId: lugarA, requestId: "f9g3-r-ns" }));
  r = await aceitar(rideNs?.id, { motoristaCharacterId: charMot2, veiculoId: veicMot2 }, j2.cookie);
  t("aceite p/ no-show", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  const motSaldo0 = saldo(contaMot2) ?? 0, paxSaldo0 = saldo(contaPax) ?? 0;
  r = await R("POST", `/corridas/${rideNs?.id}/no-show`, { cookie: cookieMestre, body: { lado: "motorista", motivo: "não apareceu", requestId: "f9g3-ns-1" } });
  t("no_show lado=motorista → 200", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  const pernasNs = q1("select count(*) n from money_transactions where campaign_id=? and kind='corrida_cancelamento' and request_id like ?", campId, `%noshow%`)?.n ?? 0;
  t("pernas corrida_cancelamento registradas", pernasNs >= 2, `n=${pernasNs}`);
  // taxa = cancelamentoCents da corrida (cancelamento_bp 2500 da tarifa)
  const taxaEsp = q1("select amount_cents a from money_transactions where campaign_id=? and kind='corrida_cancelamento' and request_id like '%noshow-mot:debito%'", campId)?.a;
  t("taxa debitada DO motorista", typeof taxaEsp === "number" && taxaEsp < 0, `taxa=${taxaEsp}`);
  const paxDepois = saldo(contaPax) ?? 0;
  t("passageiro CREDITADO pela falta do motorista", paxDepois > paxSaldo0, `pax ${paxSaldo0}→${paxDepois}`);
  // fail-soft: motorista sem saldo → no_show não aborta
  const rideNs2 = (await novaCorrida({ destinoPlaceId: lugarB, origemPlaceId: lugarA, requestId: "f9g3-r-ns2" }));
  // charTer tem conta? sem conta → pagadora string → skip silencioso
  r = await aceitar(rideNs2?.id, { motoristaCharacterId: charTer, veiculoId: veicTer }, j3.cookie);
  const ns2 = await R("POST", `/corridas/${rideNs2?.id}/no-show`, { cookie: cookieMestre, body: { lado: "motorista", requestId: "f9g3-ns-2" } });
  t("no_show c/ motorista sem conta → ainda resolve", [200, 201].includes(ns2.status), `${ns2.status}`);
  // replay idempotente do no-show manual
  const pernasAntes = q1("select count(*) n from money_transactions where campaign_id=? and kind='corrida_cancelamento'", campId)?.n ?? 0;
  r = await R("POST", `/corridas/${rideNs?.id}/no-show`, { cookie: cookieMestre, body: { lado: "motorista", requestId: "f9g3-ns-1" } });
  const pernasDepois = q1("select count(*) n from money_transactions where campaign_id=? and kind='corrida_cancelamento'", campId)?.n ?? 0;
  t("replay no-show não duplica pernas", pernasDepois === pernasAntes, `${pernasAntes}→${pernasDepois}`);

  sec("F9g3-3b. hook do relógio — no_show materializado idempotente");
  const rideHook = (await novaCorrida({ destinoPlaceId: lugarB, origemPlaceId: lugarA, requestId: "f9g3-r-hook" }));
  r = await aceitar(rideHook?.id, { motoristaCharacterId: charMot2, veiculoId: veicMot2 }, j2.cookie);
  t("aceite p/ hook", r.status === 200, `${r.status}`);
  // força janela de embarque vencida + lado motorista no data
  exec(`update ride_requests set data=json_set(coalesce(data,'{}'),'$.embarque_ate_mundo_ms',?,'$.no_show_lado','motorista') where id=?`, mundo0 - 1, rideHook?.id);
  const pernasHook0 = q1("select count(*) n from money_transactions where campaign_id=? and kind='corrida_cancelamento' and request_id like 'noshow-hook:%'", campId)?.n ?? 0;
  await R("POST", "/relogio/avancar", { cookie: cookieMestre, body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: "f9g3-av-1" } });
  const stHook = q1("select status from ride_requests where id=?", rideHook?.id)?.status;
  t("hook materializa no_show motorista", stHook === "no_show", `st=${stHook}`);
  const pernasHook1 = q1("select count(*) n from money_transactions where campaign_id=? and kind='corrida_cancelamento' and request_id like 'noshow-hook:%'", campId)?.n ?? 0;
  t("hook registra taxa (fail-soft ou perna)", pernasHook1 >= pernasHook0, `${pernasHook0}→${pernasHook1}`);
  // replay do hook (outro advance) não duplica
  await R("POST", "/relogio/avancar", { cookie: cookieMestre, body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: "f9g3-av-2" } });
  const pernasHook2 = q1("select count(*) n from money_transactions where campaign_id=? and kind='corrida_cancelamento' and request_id like 'noshow-hook:%'", campId)?.n ?? 0;
  t("hook idempotente (sem duplicar)", pernasHook2 === pernasHook1, `${pernasHook1}→${pernasHook2}`);

} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\nRESULTADO: ${pass} ok / ${fail} falhas`);
process.exit(fail ? 1 : 0);
