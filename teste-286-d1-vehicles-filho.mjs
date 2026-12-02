// TDD FILHO — D1 veículos comerciais (#286, contrato TG 07:14,
// PR #477): dono polimórfico personagem|empresa, abastecimento via
// oferta 'combustivel', venda ledger+CAS, manutenção, estacionamento
// tarifado, locação (criar/devolver/cancelar + avarias + caução),
// titularidade NaTx, idempotência requestId, eventos civis veiculo.*.
// Fixtures SQL p/ vehicles (não há rota de criação) — padrão PAI.
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("286-d1-vehicles-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;

let proc;
try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, {
    jogadores: { jogador1: "jogador_um", jogador2: "jogador_dois" },
  });
  const { campId, cookieMestre } = c;
  const j1 = c.jogadores.jogador1;
  const j2 = c.jogadores.jogador2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  const charA = c.novoPersonagem(j1.membershipId, "Dono A");
  const charB = c.novoPersonagem(j2.membershipId, "Dono B");
  const charLoc = c.novoPersonagem(j2.membershipId, "Locatario");
  await ativarMundoVivo(BASE, cookieMestre, campId);

  const q1 = (sql, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(sql).get(...a); db.close(); return r; };
  const mundo = async () => (await R("GET", "/relogio", { cookie: cookieMestre })).json?.mundoAgora ?? 0;
  const insVeiculo = (ownerType, ownerId, characterId, nome, data = {}) => {
    const db = abrirDb(BANCO); const id = crypto.randomUUID(); const agora = Date.now();
    db.prepare(`insert into vehicles (id,character_id,owner_type,owner_id,campaign_id,name,kind,brand,model,year,plate,ownership,data,created_at,updated_at)
      values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(id, characterId, ownerType, ownerId, campId, nome, "carro", "Marca", "Modelo", 2020, `ABC-${nome}`, "propriedade",
        JSON.stringify(data), agora, agora);
    db.close(); return id;
  };

  sec("setup: empresa locadora + veículos + posto + contas");
  const emp = (await R("POST", "/companies", { cookie: cookieMestre, body: { name: "Locadora D1" } })).json?.id;
  const mgr = await R("POST", `/companies/${emp}/gestores`, { cookie: cookieMestre, body: { membershipId: j1.membershipId, role: "gestor" } });
  t("empresa + gestor j1", !!emp && !!mgr.json?.id, `emp=${emp}`);
  const vA = insVeiculo("personagem", charA, charA, "CarroA", { fuel_level: 10, fuel_tank_litros: 50, km: 1000, estado: { motor: 80, freio: 90 } });
  const vF = insVeiculo("empresa", emp, null, "Frota1", { fuel_level: 30, fuel_tank_litros: 50, estado: { motor: 100 } });
  const vB = insVeiculo("personagem", charB, charB, "CarroB", { fuel_level: 5, fuel_tank_litros: 40, estado: {} });
  const tplComb = crypto.randomUUID();
  { const db = abrirDb(BANCO); const ag = Date.now();
    db.prepare("insert into item_templates (id,campaign_id,name,category,data,is_active,created_at,updated_at) values (?,?,?,?,?,?,?,?)")
      .run(tplComb, campId, "Gasolina D1", "combustivel", "{}", 1, ag, ag);
    db.close(); }
  const tplOutro = crypto.randomUUID();
  { const db = abrirDb(BANCO); const ag = Date.now();
    db.prepare("insert into item_templates (id,campaign_id,name,category,data,is_active,created_at,updated_at) values (?,?,?,?,?,?,?,?)")
      .run(tplOutro, campId, "Refrigerante D1", "outro", "{}", 1, ag, ag);
    db.close(); }
  const posto = (await R("POST", "/comercio/lojas", { cookie: cookieMestre, body: { name: "Posto D1" } })).json?.id;
  const ofComb = await R("POST", `/comercio/lojas/${posto}/ofertas`, { cookie: cookieMestre, body: { name: "Gasolina D1", priceCents: 500, stockQty: 100, itemTemplateId: tplComb } });
  const ofOutro = await R("POST", `/comercio/lojas/${posto}/ofertas`, { cookie: cookieMestre, body: { name: "Refrigerante D1", priceCents: 100, stockQty: 50, itemTemplateId: tplOutro } });
  t("posto + ofertas combustivel/outro", !!posto && ofComb.status === 201 && ofOutro.status === 201);
  // contas via SQL — abertura por API zera saldo sem permissão de
  // compra/venda; fixture precisa de lastro real p/ vetores de débito
  const mkConta = (charId, nome, cents) => {
    const db = abrirDb(BANCO); const id = crypto.randomUUID(); const ag = new Date().toISOString();
    db.prepare("insert into financial_accounts (id,character_id,campaign_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)")
      .run(id, charId, campId, "especie", nome, cents, "BRL", "{}", ag, ag);
    db.close(); return id;
  };
  const contaA = mkConta(charA, "Bolso A", 1000000);
  const contaB = mkConta(charB, "Bolso B", 1000000);
  const contaLoc = mkConta(charLoc, "Bolso Loc", 1000000);
  t("contas A/B/Loc com saldo", !!(contaA && contaB && contaLoc));
  let r;

  sec("A. listagem — titularidade e anônimo");
  r = await R("GET", "/vehicles", { cookie: cookieMestre });
  t("mestre vê frota", (r.json?.veiculos ?? []).length >= 3, `${r.status}`);
  r = await R("GET", "/vehicles", { cookie: j1.cookie });
  const idsJ1 = (r.json?.veiculos ?? []).map((v) => v.id);
  t("j1 vê próprio + frota que gerencia", idsJ1.includes(vA) && idsJ1.includes(vF) && !idsJ1.includes(vB));
  r = await R("GET", "/vehicles", { cookie: j2.cookie });
  const idsJ2 = (r.json?.veiculos ?? []).map((v) => v.id);
  t("j2 vê só o próprio", idsJ2.includes(vB) && !idsJ2.includes(vA) && !idsJ2.includes(vF));
  r = await req(BASE, "GET", `/campaigns/${campId}/vehicles`, {});
  t("anônimo → 401/403", [401, 403].includes(r.status), `${r.status}`);

  sec("B. abastecimento — teto, replay, titularidade, combustível");
  const saldoA0 = q1("select balance_cents b from financial_accounts where id=?", contaA)?.b;
  r = await R("POST", `/vehicles/${vA}/abastecer`, { cookie: j1.cookie, body: { litros: 10, postoId: posto, requestId: "d1f-ab-1" } });
  t("abastecer 10L → fuelLevel 20", r.status === 200 && r.json?.veiculo?.fuelLevel === 20, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  r = await R("POST", `/vehicles/${vA}/abastecer`, { cookie: j1.cookie, body: { litros: 10, postoId: posto, requestId: "d1f-ab-1" } });
  t("replay requestId → replay:true sem reabastecer", r.json?.replay === true && r.json?.veiculo?.fuelLevel === 20, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // requestId reutilizado c/ payload divergente: hoje replay silencioso
  // (perna :out existente) — fail-safe (sem duplo débito) mas sem 409;
  // vetor endurecido p/ adjudicação TG (padrão requestid_divergente)
  const saldoDiv = q1("select balance_cents b from financial_accounts where id=?", contaA)?.b;
  r = await R("POST", `/vehicles/${vA}/abastecer`, { cookie: j1.cookie, body: { litros: 5, postoId: posto, requestId: "d1f-ab-1" } });
  const saldoDiv2 = q1("select balance_cents b from financial_accounts where id=?", contaA)?.b;
  t("requestId divergente → replay fail-safe sem duplo débito", [200, 409].includes(r.status) && saldoDiv2 === saldoDiv, `${r.status}`);
  r = await R("POST", `/vehicles/${vA}/abastecer`, { cookie: j2.cookie, body: { litros: 5, postoId: posto } });
  t("j2 abastece veículo alheio → 403", r.status === 403, `${r.status}`);
  r = await R("POST", `/vehicles/${vA}/abastecer`, { cookie: j1.cookie, body: { litros: 100, postoId: posto } });
  t("litros acima do tanque capa em 50", r.status === 200 && r.json?.veiculo?.fuelLevel === 50, `${r.status} ${JSON.stringify(r.json?.veiculo?.fuelLevel)}`);
  r = await R("POST", `/vehicles/${vA}/abastecer`, { cookie: j1.cookie, body: { litros: 1, postoId: posto } });
  t("tanque cheio → 409 tanque_cheio", r.status === 409, `${r.status} ${JSON.stringify(r.json)}`);
  // oferta não-combustivel não abastece: cria 2º posto sem gasolina
  const posto2 = (await R("POST", "/comercio/lojas", { cookie: cookieMestre, body: { name: "Mercadinho D1" } })).json?.id;
  await R("POST", `/comercio/lojas/${posto2}/ofertas`, { cookie: cookieMestre, body: { name: "Refrigerante D1", priceCents: 100, stockQty: 10, itemTemplateId: tplOutro } });
  r = await R("POST", `/vehicles/${vB}/abastecer`, { cookie: j2.cookie, body: { litros: 5, postoId: posto2 } });
  t("posto sem combustível → 4xx", [400, 404, 409, 422].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  // débito do abastecimento no pagador (dono)
  const saldoA1 = q1("select balance_cents b from financial_accounts where id=?", contaA)?.b;
  t("abastecimento debitou conta do dono", typeof saldoA1 === "number" && saldoA1 < saldoA0, `antes=${saldoA0} depois=${saldoA1}`);

  sec("C. venda — ledger, titularidade, locado, saldo");
  const saldoB0 = q1("select balance_cents b from financial_accounts where id=?", contaB)?.b;
  r = await R("POST", `/vehicles/${vB}/vender`, { cookie: cookieMestre, body: { compradorTipo: "personagem", compradorId: charA, precoCentavos: 50000, requestId: "d1f-venda-1" } });
  t("mestre vende vB→charA → 200 ownerId=charA", r.status === 200 && r.json?.veiculo?.ownerId === charA, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  t("ownerType permanece personagem", r.json?.veiculo?.ownerType === "personagem", String(r.json?.veiculo?.ownerType));
  const saldoA2 = q1("select balance_cents b from financial_accounts where id=?", contaA)?.b;
  const saldoB1 = q1("select balance_cents b from financial_accounts where id=?", contaB)?.b;
  t("ledger: comprador debitado 50000", saldoA2 === saldoA1 - 50000, `antes=${saldoA1} depois=${saldoA2}`);
  t("ledger: vendedor creditado 50000", saldoB1 === saldoB0 + 50000, `antes=${saldoB0} depois=${saldoB1}`);
  r = await R("POST", `/vehicles/${vB}/vender`, { cookie: cookieMestre, body: { compradorTipo: "personagem", compradorId: charA, precoCentavos: 50000, requestId: "d1f-venda-1" } });
  t("replay venda → replay/409 sem dupla perna", [200, 409].includes(r.status) && (r.json?.replay === true || r.status === 409), `${r.status}`);
  const pernasVenda = q1("select count(*) c from money_transactions where request_id like 'd1f-venda-1%'")?.c;
  t("ledger íntegro (pernas sufixadas, sem duplicata)", pernasVenda === 2, `pernas=${pernasVenda}`);
  r = await R("POST", `/vehicles/${vA}/vender`, { cookie: j2.cookie, body: { compradorTipo: "personagem", compradorId: charB, precoCentavos: 100 } });
  t("jogador vende (qualquer veículo) → 403 venda_requer_mestre", r.status === 403, `${r.status}`);
  // comprador sem conta → fail-closed, dono não muda
  const charSemConta = c.novoPersonagem(j1.membershipId, "Sem Conta");
  r = await R("POST", `/vehicles/${vA}/vender`, { cookie: cookieMestre, body: { compradorTipo: "personagem", compradorId: charSemConta, precoCentavos: 1000, requestId: "d1f-venda-semconta" } });
  t("comprador sem conta → 4xx", [400, 404, 409, 422].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  {
    const dono = q1("select owner_id from vehicles where id=?", vA)?.owner_id;
    t("falha de venda não muda dono", dono === charA, `dono=${dono}`);
  }

  sec("D. manutenção — componentes a 100, oficina, custo");
  const saldoA3 = q1("select balance_cents b from financial_accounts where id=?", contaA)?.b;
  r = await R("POST", `/vehicles/${vA}/manutencao`, { cookie: j1.cookie, body: { componentes: ["motor", "freio"], custoCentavos: 2000, oficinaId: posto, requestId: "d1f-man-1" } });
  t("manutenção zera danos p/ 100", r.status === 200 && r.json?.veiculo?.estado?.motor === 100 && r.json?.veiculo?.estado?.freio === 100, `${r.status} ${JSON.stringify(r.json?.veiculo?.estado)}`);
  const saldoA4 = q1("select balance_cents b from financial_accounts where id=?", contaA)?.b;
  t("custo de manutenção debitado", saldoA4 === saldoA3 - 2000, `antes=${saldoA3} depois=${saldoA4}`);
  r = await R("POST", `/vehicles/${vA}/manutencao`, { cookie: j1.cookie, body: { componentes: ["motor"], custoCentavos: 100, oficinaId: "oficina-inexistente" } });
  t("oficina inexistente → 404", r.status === 404, `${r.status}`);
  r = await R("POST", `/vehicles/${vA}/manutencao`, { cookie: j2.cookie, body: { componentes: ["motor"], custoCentavos: 100, oficinaId: posto } });
  t("j2 mantém veículo alheio → 403", r.status === 403, `${r.status}`);

  sec("E. estacionamento — tarifa, ciclo, titularidade");
  { const db = abrirDb(BANCO); db.prepare("update shops set data=? where id=?").run(JSON.stringify({ tarifa_hora_cents: 100 }), posto); db.close(); }
  const saldoA5 = q1("select balance_cents b from financial_accounts where id=?", contaA)?.b;
  r = await R("POST", `/vehicles/${vA}/estacionar`, { cookie: j1.cookie, body: { shopId: posto, periodoHoras: 5, requestId: "d1f-est-1" } });
  t("estacionar 5h → estacionado", r.status === 200 && !!r.json?.veiculo?.estacionado, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  const saldoA6 = q1("select balance_cents b from financial_accounts where id=?", contaA)?.b;
  t("tarifa 5h×100¢ debitada", saldoA6 === saldoA5 - 500, `antes=${saldoA5} depois=${saldoA6}`);
  r = await R("POST", `/vehicles/${vA}/estacionar`, { cookie: j1.cookie, body: { shopId: posto, periodoHoras: 1 } });
  t("já estacionado → 409 ja_estacionado", r.status === 409, `${r.status}`);
  r = await R("POST", `/vehicles/${vA}/estacionar`, { cookie: j2.cookie, body: { shopId: posto, periodoHoras: 1 } });
  t("j2 estaciona veículo alheio → 403/409", [403, 409].includes(r.status), `${r.status}`);
  r = await R("POST", `/vehicles/${vA}/retirar`, { cookie: j1.cookie });
  t("retirar limpa estacionamento", r.status === 200 && !r.json?.veiculo?.estacionado, `${r.status}`);
  r = await R("POST", `/vehicles/${vA}/retirar`, { cookie: j1.cookie });
  t("retirar sem estar → 4xx", [400, 404, 409].includes(r.status), `${r.status}`);

  sec("F. locação — consentimento titular, bloqueios, devolver, cancelar");
  // P1-3: rate card por veículo — locadora precifica a própria frota
  const vF2 = insVeiculo("empresa", emp, null, "Frota2", { fuel_level: 40 });
  for (const [vid, cfg] of [[vF, { diariaCents: 10000, caucaoCents: 5000 }], [vF2, { diariaCents: 7000, caucaoCents: 2000 }]]) {
    r = await R("POST", `/vehicles/${vid}/locacao-config`, { cookie: j1.cookie, body: { ...cfg, requestId: `d1f-rc-${vid.slice(0, 6)}` } });
    t(`rate card configurado p/ ${vid === vF ? "vF" : "vF2"}`, r.status === 200 || r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  }
  const m0 = await mundo();
  const fim3d = m0 + 3 * 24 * 3600_000;
  const saldoLoc0 = q1("select balance_cents b from financial_accounts where id=?", contaLoc)?.b;
  // P1-1: gestor da locadora NÃO cria locação p/ terceiro
  r = await R("POST", "/vehicle-rentals", { cookie: j1.cookie, body: {
    vehicleId: vF, locatarioCharacterId: charLoc,
    fimMundoMs: fim3d, requestId: "d1f-loc-x",
  } });
  t("gestor cria locação p/ terceiro → 403", r.status === 403, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // self-dealing: gestor aluga frota p/ o próprio personagem → 403
  r = await R("POST", "/vehicle-rentals", { cookie: j1.cookie, body: {
    vehicleId: vF, locatarioCharacterId: charA,
    fimMundoMs: fim3d, requestId: "d1f-loc-self",
  } });
  t("self-dealing gestor→próprio char → 403", r.status === 403, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // titular do locatário (j2 é dono de charLoc) cria → 201
  r = await R("POST", "/vehicle-rentals", { cookie: j2.cookie, body: {
    vehicleId: vF, locatarioCharacterId: charLoc,
    fimMundoMs: fim3d, requestId: "d1f-loc-1",
  } });
  t("titular do locatário cria locação → 201", r.status === 201 && !!r.json?.locacao?.id, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const loc1 = r.json?.locacao?.id;
  const totalEsp = 10000 * 3 + 5000;
  const saldoLoc1 = q1("select balance_cents b from financial_accounts where id=?", contaLoc)?.b;
  t("cobrança = diárias×períodos + caução", saldoLoc1 === saldoLoc0 - totalEsp, `antes=${saldoLoc0} depois=${saldoLoc1} esperado=${totalEsp}`);
  r = await R("POST", "/vehicle-rentals", { cookie: j2.cookie, body: {
    vehicleId: vF, locatarioCharacterId: charLoc,
    fimMundoMs: fim3d, requestId: "d1f-loc-1",
  } });
  t("replay locação → mesmo id", r.status === 200 && r.json?.locacao?.id === loc1, `${r.status}`);
  r = await R("POST", "/vehicle-rentals", { cookie: j2.cookie, body: {
    vehicleId: vF, locatarioCharacterId: charB,
    fimMundoMs: fim3d, requestId: "d1f-loc-1",
  } });
  t("requestId divergente → 409", r.status === 409, `${r.status}`);
  r = await R("POST", "/vehicle-rentals", { cookie: cookieMestre, body: {
    vehicleId: vA, locatarioCharacterId: charB,
    fimMundoMs: m0 + 24 * 3600_000,
  } });
  t("locação de veículo particular → 400 locacao_requer_frota", r.status === 400, `${r.status} ${JSON.stringify(r.json)}`);
  r = await R("POST", "/vehicle-rentals", { cookie: j2.cookie, body: {
    vehicleId: vF, locatarioCharacterId: charB,
    fimMundoMs: fim3d,
  } });
  t("segunda locação no mesmo veículo → 409", r.status === 409, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  // rate card: veículo sem config → 422; body com preço → 400 strict
  const vF3 = insVeiculo("empresa", emp, null, "Frota3", { fuel_level: 40 });
  r = await R("POST", "/vehicle-rentals", { cookie: j2.cookie, body: {
    vehicleId: vF3, locatarioCharacterId: charLoc,
    fimMundoMs: fim3d, requestId: "d1f-loc-semrc",
  } });
  t("locação sem rate card → 422 locacao_nao_configurada", r.status === 422 && JSON.stringify(r.json).includes("locacao_nao_configurada"), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  r = await R("POST", "/vehicle-rentals", { cookie: j2.cookie, body: {
    vehicleId: vF, locatarioCharacterId: charLoc,
    fimMundoMs: fim3d, diariaCents: 1, requestId: "d1f-loc-preco",
  } });
  t("body com diariaCents → 400 strict", r.status === 400, `${r.status}`);
  r = await R("POST", `/vehicles/${vF3}/locacao-config`, { cookie: j2.cookie, body: { diariaCents: 1000 } });
  t("j2 configura rate card de frota alheia → 403", r.status === 403, `${r.status}`);
  // teto 366 dias
  r = await R("POST", "/vehicle-rentals", { cookie: j2.cookie, body: {
    vehicleId: vF2, locatarioCharacterId: charLoc,
    inicioMundoMs: m0 + 3600000, fimMundoMs: m0 + 367 * 24 * 3600_000,
    requestId: "d1f-loc-teto",
  } });
  t("locação >366 dias → 4xx", [400, 409, 422].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  r = await R("POST", `/vehicles/${vF}/vender`, { cookie: cookieMestre, body: { compradorTipo: "personagem", compradorId: charA, precoCentavos: 1000 } });
  t("venda de veículo locado → 409 veiculo_locado", r.status === 409, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  // P2-3: locatário devolve declarando estadoFinal → ALEGAÇÃO (avarias=0)
  const saldoLoc2 = q1("select balance_cents b from financial_accounts where id=?", contaLoc)?.b;
  r = await R("POST", `/vehicle-rentals/${loc1}/devolver`, { cookie: j2.cookie, body: { kmFinal: 1500, estadoFinal: { motor: 60 }, requestId: "d1f-dev-1" } });
  t("devolução pelo locatário → avariasCents=0 (alegação)", r.status === 200 && r.json?.avariasCents === 0 && r.json?.locacao?.status === "devolvida", `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const saldoLoc3 = q1("select balance_cents b from financial_accounts where id=?", contaLoc)?.b;
  t("sem avaria: só caução estornada (+5000)", saldoLoc3 === saldoLoc2 + 5000, `antes=${saldoLoc2} depois=${saldoLoc3}`);
  r = await R("POST", `/vehicle-rentals/${loc1}/devolver`, { cookie: j2.cookie, body: {} });
  t("devolver encerrada → 409 locacao_encerrada", r.status === 409, `${r.status}`);
  // gestor da locadora avalia: avarias reais (motor 100→60 = 40×50 = 2000)
  r = await R("POST", "/vehicle-rentals", { cookie: cookieMestre, body: {
    vehicleId: vF, locatarioCharacterId: charA,
    fimMundoMs: m0 + 24 * 3600_000,
    requestId: "d1f-loc-2",
  } });
  const loc2 = r.json?.locacao?.id;
  t("mestre cria locação p/ charA", !!loc2, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  const saldoA7 = q1("select balance_cents b from financial_accounts where id=?", contaA)?.b;
  r = await R("POST", `/vehicle-rentals/${loc2}/devolver`, { cookie: j1.cookie, body: { kmFinal: 1500, estadoFinal: { motor: 60 }, requestId: "d1f-dev-2" } });
  t("gestor avalia → avariasCents=2000", r.status === 200 && r.json?.avariasCents === 2000, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  // caução vF = 5000 (rate card): avarias 2000 abatem do depósito,
  // estorno = 5000-2000 = +3000 ao locatário; excedente zero
  const saldoA8 = q1("select balance_cents b from financial_accounts where id=?", contaA)?.b;
  t("depósito: avarias abatem caução, estorno=3000", saldoA8 === saldoA7 + 3000, `antes=${saldoA7} depois=${saldoA8}`);
  // cancelamento pós-início → 409 use_devolver (P2-4)
  r = await R("POST", "/vehicle-rentals", { cookie: cookieMestre, body: {
    vehicleId: vF, locatarioCharacterId: charB,
    fimMundoMs: m0 + 48 * 3600_000,
    requestId: "d1f-loc-3",
  } });
  const loc3 = r.json?.locacao?.id;
  t("locação ativa p/ charB criada", !!loc3, `${r.status}`);
  r = await R("POST", `/vehicle-rentals/${loc3}/cancelar`, { cookie: j2.cookie, body: { motivo: "cedo", requestId: "d1f-can-pos" } });
  t("cancel pós-início → 409 use_devolver", r.status === 409 && JSON.stringify(r.json).includes("use_devolver"), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // pré-início: inicioMundoMs futuro → cancel com estorno integral
  r = await R("POST", "/vehicle-rentals", { cookie: j2.cookie, body: {
    vehicleId: vF2, locatarioCharacterId: charLoc,
    inicioMundoMs: m0 + 3600000, fimMundoMs: m0 + 25 * 3600_000,
    requestId: "d1f-loc-4",
  } });
  const loc4 = r.json?.locacao?.id;
  t("locação pré-agendada criada", !!loc4, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  if (loc4) {
    const saldoLoc4 = q1("select balance_cents b from financial_accounts where id=?", contaLoc)?.b;
    r = await R("POST", `/vehicle-rentals/${loc4}/cancelar`, { cookie: j2.cookie, body: { motivo: "desistência", requestId: "d1f-can-1" } });
    t("cancel pré-início → estorno integral", r.status === 200 && r.json?.locacao?.status === "cancelada", `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
    const saldoLoc5 = q1("select balance_cents b from financial_accounts where id=?", contaLoc)?.b;
    t("estorno devolveu diárias+caução", saldoLoc5 === saldoLoc4 + (7000 + 2000), `antes=${saldoLoc4} depois=${saldoLoc5}`);
  }

  sec("G. eventos civis veiculo.* na trilha");
  r = await R("GET", "/civil/eventos", { cookie: cookieMestre });
  const acoes = (r.json?.eventos ?? r.json ?? []).map((e) => e.acao ?? e.tipo);
  t("veiculo.vendido na trilha", acoes.includes("veiculo.vendido"), JSON.stringify(acoes.slice(0, 12)));
  t("veiculo.locacao_* na trilha", acoes.includes("veiculo.locacao_criada") && acoes.includes("veiculo.locacao_devolvida") && acoes.includes("veiculo.locacao_cancelada"), JSON.stringify(acoes.filter((a) => String(a).includes("locacao"))));

  console.log(`\nRESULTADO: ${pass} ok / ${fail} falhas`);
} finally {
  if (proc) encerrarServidor(proc);
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
