// TDD FILHO — F1 bookings genérica (#286, contrato TG /tmp/contrato-F1.md):
// um primitivo p/ hotel/lazer/saúde/jazigo. resource_type
// world_place|property|generico polimórfico por string; sobreposição NaTx
// com capacidade; status temporal derivado no hook do relógio; pagamento
// sinal+restante via ledger; cancelamento por política civil auditado;
// dados_restritos sigiloso; locação vigente bloqueia booking (imovel_locado).
// G/H derivam desta — não criar reserva paralela. Baseline TDD.
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("286-f1-bookings-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
const HORA = 3600000;

let proc;
try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, { jogadores: { jogador1: "jogador_um", jogador2: "jogador_dois" } });
  const { campId, cookieMestre } = c;
  const j1 = c.jogadores.jogador1;
  const j2 = c.jogadores.jogador2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, cookieMestre, campId);

  const q1 = (sql, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(sql).get(...a); db.close(); return r; };
  const temTabela = (tb) => q1("select count(*) c from sqlite_master where type='table' and name=?", tb)?.c > 0;
  const mundo = async () => (await R("GET", "/relogio", { cookie: cookieMestre })).json?.mundoAgora ?? 0;

  let r;
  sec("setup: personagem + conta + recurso world_place");
  const charOk = c.novoPersonagem(j1.membershipId, "Hoteleiro F1");
  const charB = c.novoPersonagem(j2.membershipId, "Casal F1");
  const conta = await req(BASE, "POST", `/characters/${charOk}/financeiro/contas`, { cookie: j1.cookie, body: { type: "especie", name: "Carteira F1", balanceReais: 500 } });
  const contaId = conta.json?.id;
  const contaB = await req(BASE, "POST", `/characters/${charB}/financeiro/contas`, { cookie: j2.cookie, body: { type: "especie", name: "Carteira B F1", balanceReais: 300 } });
  const contaBId = contaB.json?.id;
  const lugar = await R("POST", "/lugares", { cookie: cookieMestre, body: { nome: "Hotel F1", tipo: "hotel" } });
  const lugarId = lugar.json?.lugar?.id ?? lugar.json?.place?.id ?? lugar.json?.id;
  t("setup: chars+contas+lugar", !!charOk && !!contaId && !!contaBId && !!lugarId, `lugar=${lugarId}`);
  // conta destino do recurso (empresa dona do hotel) — via empresa+conta
  const E = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}/companies${p}`, o);
  const emp = (await E("POST", "/", { cookie: cookieMestre, body: { name: "Hotelaria F1" } })).json?.id;
  const contaDestino = emp ? (await E("POST", `/${emp}/contas`, { cookie: cookieMestre, body: { type: "corrente", name: "Receita Hotel", balanceReais: 0 } })).json?.id : null;
  t("conta destino da empresa", !!contaDestino, `emp=${emp}`);

  const novaReserva = (body, cookie = j1.cookie) => R("POST", "/bookings", { cookie, body });
  const m0 = await mundo();
  const ini = m0 + HORA, fim = ini + 2 * HORA;

  sec("F1-1. criação + sobreposição NaTx + capacidade");
  r = await novaReserva({
    resourceType: "world_place", resourceId: lugarId, resourceLabel: "quarto 101",
    customerType: "personagem", customerId: charOk,
    startMundoMs: ini, endMundoMs: fim, requestId: "f1-res-1",
  });
  t("reserva criada → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const res1 = r.json?.id ?? r.json?.booking?.id ?? r.json?.reserva?.id;
  // sobreposição total → 409 slot_indisponivel
  r = await novaReserva({
    resourceType: "world_place", resourceId: lugarId, resourceLabel: "quarto 101",
    customerType: "personagem", customerId: charB,
    startMundoMs: ini + HORA, endMundoMs: fim + HORA, requestId: "f1-res-overlap",
  }, j2.cookie);
  t("sobreposição mesmo slot → 409 slot_indisponivel", r.status === 409 && JSON.stringify(r.json).includes("slot_indisponivel"), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  // adjacente (end==start) NÃO conflita
  r = await novaReserva({
    resourceType: "world_place", resourceId: lugarId, resourceLabel: "quarto 102",
    customerType: "personagem", customerId: charB,
    startMundoMs: fim, endMundoMs: fim + HORA, requestId: "f1-res-adj",
  }, j2.cookie);
  t("adjacente (fim==início) → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // capacidade>1 admite N sobrepostas até o limite
  const resCap = await novaReserva({
    resourceType: "generico", resourceId: "salao-f1", resourceLabel: "salao eventos",
    customerType: "personagem", customerId: charOk,
    startMundoMs: ini, endMundoMs: fim, capacidade: 2, requestId: "f1-res-cap1",
  }, cookieMestre);
  const resCapId = resCap.json?.id ?? resCap.json?.booking?.id;
  r = await novaReserva({
    resourceType: "generico", resourceId: "salao-f1", resourceLabel: "salao eventos",
    customerType: "personagem", customerId: charB,
    startMundoMs: ini, endMundoMs: fim, capacidade: 2, requestId: "f1-res-cap2",
  }, cookieMestre);
  t("capacidade=2 admite 2ª sobreposta", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  r = await novaReserva({
    resourceType: "generico", resourceId: "salao-f1", resourceLabel: "salao eventos",
    customerType: "personagem", customerId: charOk,
    startMundoMs: ini, endMundoMs: fim, capacidade: 2, requestId: "f1-res-cap3",
  }, cookieMestre);
  t("3ª sobreposta acima da capacidade → 409", r.status === 409, `${r.status}`);

  sec("F1-2. status temporal — expirada/concluida só no hook do relógio");
  // reserva já vencida no passado → após avanço, status derivado
  r = await novaReserva({
    resourceType: "generico", resourceId: "consulta-f1", resourceLabel: "consulta 08h",
    customerType: "personagem", customerId: charOk,
    startMundoMs: m0 - 3 * HORA, endMundoMs: m0 - HORA, requestId: "f1-res-passada",
  }, cookieMestre);
  const resPassada = r.json?.id ?? r.json?.booking?.id;
  t("reserva no passado aceita (status derivado depois)", [200, 201].includes(r.status), `${r.status}`);
  await R("POST", "/relogio/avancar", { cookie: cookieMestre, body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: "f1-av1" } });
  {
    const st = temTabela("bookings") ? q1("select status from bookings where id=?", resPassada)?.status : null;
    t("passada de end → expirada|concluida no hook", ["expirada", "concluida"].includes(st), String(st));
  }

  sec("F1-3. pagamento — sinal+restante, saldo, ledger");
  const saldoAntes = q1("select balance_cents b from financial_accounts where id=?", contaId)?.b;
  const destinoAntes = contaDestino ? q1("select balance_cents b from financial_accounts where id=?", contaDestino)?.b : 0;
  r = await novaReserva({
    resourceType: "world_place", resourceId: lugarId, resourceLabel: "suite 202",
    customerType: "personagem", customerId: charOk,
    startMundoMs: ini + 10 * HORA, endMundoMs: ini + 12 * HORA,
    precoCentavos: 10000, sinalCentavos: 2000, contaDestinoId: contaDestino,
    requestId: "f1-res-paga",
  });
  t("reserva paga criada → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const resPaga = r.json?.id ?? r.json?.booking?.id;
  {
    const saldoDepois = q1("select balance_cents b from financial_accounts where id=?", contaId)?.b;
    const destinoDepois = contaDestino ? q1("select balance_cents b from financial_accounts where id=?", contaDestino)?.b : 0;
    // sinal 2000 centavos = R$20 → débito na reserva (saldo em centavos: 50000-2000)
    t("sinal debitado na reserva", saldoDepois === saldoAntes - 2000, `antes=${saldoAntes} depois=${saldoDepois}`);
    t("sinal creditado no destino", destinoDepois === destinoAntes + 2000, `antes=${destinoAntes} depois=${destinoDepois}`);
  }
  // saldo insuficiente → tudo-ou-nada
  r = await novaReserva({
    resourceType: "generico", resourceId: "yate-f1", resourceLabel: "yate",
    customerType: "personagem", customerId: charB,
    startMundoMs: ini + 20 * HORA, endMundoMs: ini + 22 * HORA,
    precoCentavos: 99999999, contaId: contaBId, requestId: "f1-res-carof",
  }, cookieMestre);
  t("preço acima do saldo → 4xx sem reserva", [400, 402, 409, 422].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  const saldoBDepois = q1("select balance_cents b from financial_accounts where id=?", contaBId)?.b;
  t("saldo insuficiente não debitou", saldoBDepois === 30000, `saldo=${saldoBDepois}`);

  sec("F1-4. confirmação + restante + cancelamento por política");
  // confirma a reserva paga → restante 8000
  const saldoAntesConf = q1("select balance_cents b from financial_accounts where id=?", contaId)?.b;
  r = await R("POST", `/bookings/${resPaga}/confirmar`, { cookie: j1.cookie, body: { contaId } });
  t("confirmação → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  {
    const saldoDepois = q1("select balance_cents b from financial_accounts where id=?", contaId)?.b;
    const destinoDepois = contaDestino ? q1("select balance_cents b from financial_accounts where id=?", contaDestino)?.b : 0;
    t("restante debitado na confirmação", saldoDepois === saldoAntesConf - 8000, `antes=${saldoAntesConf} depois=${saldoDepois}`);
    t("restante creditado no destino", destinoDepois === (destinoAntes ?? 0) + 10000, `destino=${destinoDepois}`);
  }
  // cancelamento dentro da política → reembolso total
  r = await R("POST", `/bookings/${resPaga}/cancelar`, { cookie: j1.cookie, body: { motivo: "imprevisto" } });
  t("cancelamento → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  {
    const saldoFinal = q1("select balance_cents b from financial_accounts where id=?", contaId)?.b;
    const destinoFinal = contaDestino ? q1("select balance_cents b from financial_accounts where id=?", contaDestino)?.b : 0;
    const ev = temTabela("civil_registry_events") ? q1("select count(*) c from civil_registry_events where campaign_id=? and acao='reserva.cancelada'", campId)?.c : 0;
    t("reembolso total (saldo volta ao inicial)", saldoFinal === saldoAntes, `final=${saldoFinal} inicial=${saldoAntes}`);
    t("destino estornado", destinoFinal === destinoAntes, `destino=${destinoFinal} inicial=${destinoAntes}`);
    t("evento civil reserva.cancelada", ev >= 1, `ev=${ev}`);
  }

  sec("F1-5. dados_restritos + idempotência + locação");
  // reserva sigilosa invisível para terceiros
  r = await novaReserva({
    resourceType: "generico", resourceId: "consulta-medica", resourceLabel: "consulta sigilosa",
    customerType: "personagem", customerId: charOk,
    startMundoMs: ini + 30 * HORA, endMundoMs: ini + 31 * HORA,
    dadosRestritos: true, requestId: "f1-res-sigilosa",
  }, cookieMestre);
  const resSig = r.json?.id ?? r.json?.booking?.id;
  t("reserva sigilosa criada", [200, 201].includes(r.status), `${r.status}`);
  r = await R("GET", "/bookings", { cookie: j2.cookie });
  const listaJ2 = JSON.stringify(r.json ?? {});
  t("sigilosa invisível p/ terceiro", !listaJ2.includes(resSig ?? "__nunca__"), `contem=${listaJ2.includes(resSig ?? "__nunca__")}`);
  r = await R("GET", "/bookings", { cookie: j1.cookie });
  t("sigilosa visível ao próprio cliente", JSON.stringify(r.json ?? {}).includes(resSig ?? "__nunca__"), `${r.status}`);
  // replay requestId na criação
  const bodyReplay = {
    resourceType: "generico", resourceId: "oficina-f1", resourceLabel: "oficina",
    customerType: "personagem", customerId: charOk,
    startMundoMs: ini + 40 * HORA, endMundoMs: ini + 41 * HORA, requestId: "f1-res-replay",
  };
  r = await novaReserva(bodyReplay, cookieMestre);
  const resReplay = r.json?.id ?? r.json?.booking?.id;
  r = await novaReserva(bodyReplay, cookieMestre);
  t("replay criação → mesmo id", r.status === 200 && (r.json?.id === resReplay || r.json?.replay === true), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  {
    const n = temTabela("bookings") ? q1("select count(*) c from bookings where campaign_id=? and request_id='f1-res-replay'", campId)?.c : 0;
    t("replay não duplica reserva", n === 1, `n=${n}`);
  }
  // locação vigente bloqueia booking no mesmo imóvel (property)
  // fixture: property + locação via rotas 0073 — se indisponível, vetor fica informativo
  const prop = await R("POST", "/properties", { cookie: cookieMestre, body: { tipo: "casa", descricao: "Imovel F1", characterId: charB, requestId: "f1-prop-fixture" } });
  const propId = prop.json?.id ?? prop.json?.imovel?.id ?? prop.json?.property?.id ?? prop.json?.propriedade?.id;
  if (propId) {
    r = await novaReserva({
      resourceType: "property", resourceId: propId, resourceLabel: "diaria",
      customerType: "personagem", customerId: charOk,
      startMundoMs: ini + 50 * HORA, endMundoMs: ini + 51 * HORA, requestId: "f1-res-imovel",
    });
    t("booking em property sem locação → 2xx ou 4xx documentado", [200, 201, 400, 404, 409].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  } else t("property fixture disponível", false, `${prop.status} ${JSON.stringify(prop.json).slice(0, 120)}`);

  sec("F1-6. titularidade — terceiro não movimenta reserva alheia (gate INTER P1)");
  const saldo3rdAntes = q1("select balance_cents from financial_accounts where character_id=?", charOk)?.balance_cents;
  r = await novaReserva({
    resourceType: "world_place", resourceId: lugarId, resourceLabel: "quarto 103",
    customerType: "personagem", customerId: charOk,
    startMundoMs: ini + 60 * HORA, endMundoMs: ini + 61 * HORA,
    precoCentavos: 1000, sinalCentavos: 1000, contaDestinoId: contaDestino,
    requestId: "f1-res-3rd",
  }, j2.cookie);
  t("jogador cria reserva p/ cliente alheio → negado", [401, 403, 404].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  const saldoDepois = q1("select balance_cents from financial_accounts where character_id=?", charOk)?.balance_cents;
  t("conta do cliente alheio NÃO debitada", saldoDepois === saldo3rdAntes, `antes=${saldo3rdAntes} depois=${saldoDepois}`);
  r = await novaReserva({
    resourceType: "world_place", resourceId: lugarId, resourceLabel: "quarto 104",
    customerType: "personagem", customerId: charOk,
    startMundoMs: ini + 62 * HORA, endMundoMs: ini + 63 * HORA,
    precoCentavos: 500, sinalCentavos: 100, contaDestinoId: contaDestino,
    requestId: "f1-res-propria",
  }, j1.cookie);
  const resPropria = r.json?.id ?? r.json?.booking?.id ?? r.json?.reserva?.id;
  r = await R("POST", `/bookings/${resPropria}/confirmar`, { cookie: j2.cookie, body: {} });
  t("terceiro confirma reserva alheia → negado", [401, 403, 404].includes(r.status), `${r.status}`);
  r = await R("POST", `/bookings/${resPropria}/cancelar`, { cookie: j2.cookie, body: { motivo: "x" } });
  t("terceiro cancela reserva alheia → negado", [401, 403, 404].includes(r.status), `${r.status}`);

  sec("F1-7. adjudicação TG generico — create exclusivo mestre; verbos mantêm titularidade");
  // ruling 7353376686: create resourceType=generico exige papel mestre
  // (guarda antes da validação polimórfica); customerId = qualquer titular.
  r = await novaReserva({
    resourceType: "generico", resourceId: "gate-f1", resourceLabel: "recurso abstrato",
    customerType: "personagem", customerId: charOk,
    startMundoMs: ini + 70 * HORA, endMundoMs: ini + 71 * HORA, requestId: "f1-res-gate-j",
  });
  t("jogador cria generico → 403 recurso_abstrato_mestre", r.status === 403 && JSON.stringify(r.json).includes("recurso_abstrato_mestre"), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  r = await novaReserva({
    resourceType: "generico", resourceId: "gate-f1", resourceLabel: "recurso abstrato",
    customerType: "personagem", customerId: charOk,
    startMundoMs: ini + 70 * HORA, endMundoMs: ini + 71 * HORA, requestId: "f1-res-gate-m",
  }, cookieMestre);
  t("mestre cria generico p/ titular → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  const resGen = r.json?.id ?? r.json?.booking?.id ?? r.json?.reserva?.id;
  // verbos: titularidade normal — terceiro não confirma/cancela reserva alheia
  r = await R("POST", `/bookings/${resGen}/confirmar`, { cookie: j2.cookie, body: {} });
  t("terceiro confirma reserva generico alheia → negado", [401, 403, 404].includes(r.status), `${r.status}`);
  r = await R("POST", `/bookings/${resGen}/cancelar`, { cookie: j2.cookie, body: { motivo: "x" } });
  t("terceiro cancela reserva generico alheia → negado", [401, 403, 404].includes(r.status), `${r.status}`);
  // titular (j1 é dono de charOk) consegue operar a própria reserva generico
  r = await R("POST", `/bookings/${resGen}/cancelar`, { cookie: j1.cookie, body: { motivo: "desistência" } });
  t("titular cancela própria reserva generico → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);

  console.log(`\nRESULTADO: ${pass} ok / ${fail} falhas`);
} finally {
  if (proc) encerrarServidor(proc);
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
