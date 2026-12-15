// Smoke F1 (#286, contrato-F1 + adjudicação tg-286-adjudicacao):
// bookings genérica — overlap NaTx c/ capacidade derivada, status
// temporal no hook do relógio (aberta→expirada, confirmada→realizada/
// em_curso), sinal+restante via ledger, cancelamento por política +
// evento civil reserva.cancelada, dados_restritos fail-closed,
// replay requestId, imovel_locado, atendente_id, restore.
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("286-f1-bookings");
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

  const cenario = await criarCenario(BASE, BANCO, { jogadores: { j1: "jogador_um", j2: "jogador_dois" } });
  const mestre = cenario.cookieMestre;
  const campId = cenario.campId;
  const j1 = cenario.jogadores.j1, j2 = cenario.jogadores.j2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, mestre, campId);

  const q1 = (sql, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(sql).get(...a); db.close(); return r; };
  const mundo = async () => (await R("GET", "/relogio", { cookie: mestre })).json?.mundoAgora ?? 0;

  sec("setup: chars + contas + lugar + empresa");
  const charOk = cenario.novoPersonagem(j1.membershipId, "Hoteleiro F1");
  const charB = cenario.novoPersonagem(j2.membershipId, "Casal F1");
  const conta = await req(BASE, "POST", `/characters/${charOk}/financeiro/contas`, { cookie: j1.cookie, body: { type: "especie", name: "Carteira F1", balanceReais: 500 } });
  const contaId = conta.json?.id;
  const contaB = await req(BASE, "POST", `/characters/${charB}/financeiro/contas`, { cookie: j2.cookie, body: { type: "especie", name: "Carteira B", balanceReais: 300 } });
  const contaBId = contaB.json?.id;
  const lugar = await R("POST", "/lugares", { cookie: mestre, body: { nome: "Hotel F1", tipo: "hotel" } });
  const lugarId = lugar.json?.lugar?.id ?? lugar.json?.place?.id ?? lugar.json?.id;
  const emp = await R("POST", "/companies", { cookie: mestre, body: { name: "Hotelaria F1" } });
  const empId = emp.json?.id ?? emp.json?.empresa?.id;
  const contaDestino = empId ? (await R("POST", `/companies/${empId}/contas`, { cookie: mestre, body: { type: "corrente", name: "Receita", balanceReais: 0 } })).json?.id : null;
  t("setup completo", !!charOk && !!contaId && !!contaBId && !!lugarId && !!contaDestino,
    `char=${!!charOk} conta=${!!contaId} lugar=${!!lugarId} dest=${!!contaDestino} ${JSON.stringify(lugar.json).slice(0, 120)}`);

  const m0 = await mundo();
  const ini = m0 + HORA, fim = ini + 2 * HORA;
  const novaReserva = (body, cookie) => {
    // adjudicação TG 7353541821: create de 'generico' é exclusivo do
    // mestre — vetores de overlap/capacidade usam o cookie do mestre
    // (customerId continua sendo o jogador/personagem do cenário).
    const ck = cookie ?? (body.resourceType === "generico" ? mestre : j1.cookie);
    return R("POST", "/bookings", { cookie: ck, body });
  };
  const bid = (r) => r.json?.id ?? r.json?.booking?.id ?? r.json?.reserva?.id;

  sec("A — criação + overlap NaTx + capacidade");
  let r = await novaReserva({
    resourceType: "world_place", resourceId: lugarId, resourceLabel: "quarto 101",
    customerType: "personagem", customerId: charOk,
    startMundoMs: ini, endMundoMs: fim, requestId: "f1-sm-res-1",
  });
  t("reserva criada 201", r.status === 201 && !!bid(r), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  const res1 = bid(r);

  r = await novaReserva({
    resourceType: "world_place", resourceId: lugarId, resourceLabel: "quarto 101",
    customerType: "personagem", customerId: charB,
    startMundoMs: ini + HORA, endMundoMs: fim + HORA, requestId: "f1-sm-overlap",
  }, j2.cookie);
  t("overlap → 409 slot_indisponivel", r.status === 409 && JSON.stringify(r.json).includes("slot_indisponivel"), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);

  r = await novaReserva({
    resourceType: "world_place", resourceId: lugarId, resourceLabel: "quarto 102",
    customerType: "personagem", customerId: charB,
    startMundoMs: fim, endMundoMs: fim + HORA, requestId: "f1-sm-adj",
  }, j2.cookie);
  t("adjacente fim==início → 2xx", [200, 201].includes(r.status), `${r.status}`);

  r = await novaReserva({
    resourceType: "generico", resourceId: "salao-sm", resourceLabel: "salao",
    customerType: "personagem", customerId: charOk,
    startMundoMs: ini, endMundoMs: fim, capacidade: 2, requestId: "f1-sm-cap1",
  });
  t("genérico capacidade=2 #1", [200, 201].includes(r.status), `${r.status}`);
  r = await novaReserva({
    resourceType: "generico", resourceId: "salao-sm", resourceLabel: "salao",
    customerType: "personagem", customerId: charB,
    startMundoMs: ini, endMundoMs: fim, capacidade: 2, requestId: "f1-sm-cap2",
  }, mestre);
  t("genérico capacidade=2 #2 sobreposta", [200, 201].includes(r.status), `${r.status}`);
  r = await novaReserva({
    resourceType: "generico", resourceId: "salao-sm", resourceLabel: "salao",
    customerType: "personagem", customerId: charOk,
    startMundoMs: ini, endMundoMs: fim, capacidade: 2, requestId: "f1-sm-cap3",
  });
  t("3ª acima da capacidade → 409", r.status === 409, `${r.status}`);

  sec("B — status temporal no hook do relógio");
  r = await novaReserva({
    resourceType: "generico", resourceId: "consulta-sm", resourceLabel: "consulta",
    customerType: "personagem", customerId: charOk,
    startMundoMs: m0 - 3 * HORA, endMundoMs: m0 - HORA, requestId: "f1-sm-passada",
  });
  const resPassada = bid(r);
  t("reserva no passado aceita", [200, 201].includes(r.status), `${r.status}`);
  await R("POST", "/relogio/avancar", { cookie: mestre, body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: "f1-sm-av1" } });
  {
    const st = q1("select status from bookings where id=?", resPassada)?.status;
    t("passada de end → expirada no hook", st === "expirada", String(st));
  }

  sec("C — pagamento sinal+restante + saldo insuficiente");
  const saldoAntes = q1("select balance_cents b from financial_accounts where id=?", contaId)?.b;
  const destinoAntes = q1("select balance_cents b from financial_accounts where id=?", contaDestino)?.b;
  r = await novaReserva({
    resourceType: "world_place", resourceId: lugarId, resourceLabel: "suite 202",
    customerType: "personagem", customerId: charOk,
    startMundoMs: ini + 10 * HORA, endMundoMs: ini + 12 * HORA,
    precoCentavos: 10000, sinalCentavos: 2000, contaDestinoId: contaDestino,
    requestId: "f1-sm-paga",
  });
  t("reserva paga 201", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  const resPaga = bid(r);
  {
    const sd = q1("select balance_cents b from financial_accounts where id=?", contaId)?.b;
    const dd = q1("select balance_cents b from financial_accounts where id=?", contaDestino)?.b;
    t("sinal debitado (−2000)", sd === saldoAntes - 2000, `antes=${saldoAntes} depois=${sd}`);
    t("sinal creditado no destino (+2000)", dd === destinoAntes + 2000, `antes=${destinoAntes} depois=${dd}`);
  }
  r = await novaReserva({
    resourceType: "generico", resourceId: "yate-sm", resourceLabel: "yate",
    customerType: "personagem", customerId: charB,
    startMundoMs: ini + 20 * HORA, endMundoMs: ini + 22 * HORA,
    precoCentavos: 99999999, contaId: contaBId, requestId: "f1-sm-carof",
  }, mestre);
  t("preço acima do saldo → 4xx", [400, 402, 409, 422].includes(r.status), `${r.status}`);
  t("saldo insuficiente não debitou", q1("select balance_cents b from financial_accounts where id=?", contaBId)?.b === 30000);

  sec("D — confirmação + restante + cancelamento");
  const saldoAntesConf = q1("select balance_cents b from financial_accounts where id=?", contaId)?.b;
  r = await R("POST", `/bookings/${resPaga}/confirmar`, { cookie: j1.cookie, body: { contaId } });
  t("confirmação 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  {
    const sd = q1("select balance_cents b from financial_accounts where id=?", contaId)?.b;
    const dd = q1("select balance_cents b from financial_accounts where id=?", contaDestino)?.b;
    t("restante debitado (−8000)", sd === saldoAntesConf - 8000, `antes=${saldoAntesConf} depois=${sd}`);
    t("destino total +10000", dd === destinoAntes + 10000, `destino=${dd}`);
    t("status confirmada", q1("select status from bookings where id=?", resPaga)?.status === "confirmada");
  }
  // política: reembolso total dentro de ate_mundo_ms — cria reserva com política e cancela
  r = await novaReserva({
    resourceType: "generico", resourceId: "oficina-pol", resourceLabel: "oficina",
    customerType: "personagem", customerId: charOk,
    startMundoMs: ini + 30 * HORA, endMundoMs: ini + 31 * HORA,
    politicaCancelamento: { ate_mundo_ms: m0 + 100 * HORA, reembolsavel: true },
    requestId: "f1-sm-pol",
  });
  const resPol = bid(r);
  r = await R("POST", `/bookings/${resPol}/cancelar`, { cookie: j1.cookie, body: { motivo: "imprevisto", requestId: "f1-sm-cancel-pol" } });
  t("cancelamento → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  t("status cancelada", q1("select status from bookings where id=?", resPol)?.status === "cancelada");
  t("evento civil reserva.cancelada", (q1("select count(*) c from civil_registry_events where campaign_id=? and acao='reserva.cancelada'", campId)?.c ?? 0) >= 1);
  // cancelamento da reserva paga → reembolso total
  r = await R("POST", `/bookings/${resPaga}/cancelar`, { cookie: j1.cookie, body: { motivo: "desistência", requestId: "f1-sm-cancel-paga" } });
  t("cancelar reserva paga → 2xx", [200, 201].includes(r.status), `${r.status}`);
  {
    const sf = q1("select balance_cents b from financial_accounts where id=?", contaId)?.b;
    const df = q1("select balance_cents b from financial_accounts where id=?", contaDestino)?.b;
    t("reembolso total (saldo inicial)", sf === saldoAntes, `final=${sf} inicial=${saldoAntes}`);
    t("destino estornado", df === destinoAntes, `destino=${df} inicial=${destinoAntes}`);
  }

  sec("E — dados_restritos + replay + locação");
  r = await novaReserva({
    resourceType: "generico", resourceId: "consulta-med", resourceLabel: "consulta sigilosa",
    customerType: "personagem", customerId: charOk,
    startMundoMs: ini + 40 * HORA, endMundoMs: ini + 41 * HORA,
    dadosRestritos: true, dados: { queixa: "sigilosa" }, requestId: "f1-sm-sigilosa",
  });
  const resSig = bid(r);
  t("reserva sigilosa criada", [200, 201].includes(r.status), `${r.status}`);
  r = await R("GET", "/bookings", { cookie: j2.cookie });
  const listaJ2 = JSON.stringify(r.json ?? {});
  t("sigilosa invisível p/ terceiro", !listaJ2.includes(resSig ?? "__nunca__"));
  r = await R("GET", "/bookings", { cookie: j1.cookie });
  t("sigilosa visível ao cliente", JSON.stringify(r.json ?? {}).includes(resSig ?? "__nunca__"));
  // dados sigilosos não vazam nem em reserva pública para terceiros
  r = await novaReserva({
    resourceType: "generico", resourceId: "exame-sm", resourceLabel: "exame",
    customerType: "personagem", customerId: charOk,
    startMundoMs: ini + 42 * HORA, endMundoMs: ini + 43 * HORA,
    dados: { laudo: "privado" }, requestId: "f1-sm-dados",
  });
  const resDados = bid(r);
  r = await R("GET", "/bookings", { cookie: j2.cookie });
  const j2lista = r.json?.bookings ?? [];
  const visJ2 = j2lista.find((b) => b.id === resDados);
  t("dados não vazam p/ terceiro (reserva pública)", !!visJ2 && (visJ2.dados == null || visJ2.dados?.laudo == null), JSON.stringify(visJ2?.dados));
  // replay requestId
  const bodyReplay = {
    resourceType: "generico", resourceId: "oficina-rep", resourceLabel: "oficina",
    customerType: "personagem", customerId: charOk,
    startMundoMs: ini + 50 * HORA, endMundoMs: ini + 51 * HORA, requestId: "f1-sm-replay",
  };
  r = await novaReserva(bodyReplay);
  const resReplay = bid(r);
  r = await novaReserva(bodyReplay);
  t("replay criação → 200 mesmo id", r.status === 200 && (bid(r) === resReplay || r.json?.replay === true), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  t("replay não duplica", q1("select count(*) c from bookings where campaign_id=? and request_id='f1-sm-replay'", campId)?.c === 1);
  // divergente mesmo requestId → 409
  r = await novaReserva({ ...bodyReplay, resourceLabel: "oficina OUTRA" });
  t("requestId divergente → 409", r.status === 409, `${r.status}`);

  sec("F — property: inexistente 404, locação vigente → imovel_locado, booking livre ok");
  const prop = await R("POST", "/properties", { cookie: mestre, body: { tipo: "casa", descricao: "Imovel F1", characterId: charOk, requestId: "f1-sm-prop" } });
  const propId = prop.json?.id ?? prop.json?.property?.id ?? prop.json?.imovel?.id ?? prop.json?.propriedade?.id;
  t("property criada", !!propId, `${prop.status} ${JSON.stringify(prop.json).slice(0, 160)}`);
  if (propId) {
    // booking em imóvel livre → ok
    r = await novaReserva({
      resourceType: "property", resourceId: propId, resourceLabel: "diaria",
      customerType: "personagem", customerId: charB,
      startMundoMs: ini + 60 * HORA, endMundoMs: ini + 61 * HORA, requestId: "f1-sm-imovel-livre",
    }, j2.cookie);
    t("booking em imóvel livre → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
    // loca o imóvel → reservas passam a dar imovel_locado
    const loc = await R("POST", `/properties/${propId}/locar`, { cookie: mestre, body: { occupantCharacterId: charB, aluguelCents: 50000, aluguelPeriodicidade: "mensal", requestId: "f1-sm-locar" } });
    t("locação efetivada", [200, 201].includes(loc.status), `${loc.status} ${JSON.stringify(loc.json).slice(0, 140)}`);
    r = await novaReserva({
      resourceType: "property", resourceId: propId, resourceLabel: "diaria 2",
      customerType: "personagem", customerId: charOk,
      startMundoMs: ini + 62 * HORA, endMundoMs: ini + 63 * HORA, requestId: "f1-sm-imovel-locado",
    });
    t("imóvel locado → 409 imovel_locado", r.status === 409 && JSON.stringify(r.json).includes("imovel_locado"), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  }

  sec("G — atendente_id + validações");
  // NPC atendente: employment NPC (membershipId null) — cria via rota de funcionários se existir
  const empJ = await R("POST", "/employees", { cookie: mestre, body: { nome: "Recepcionista F1", cargo: "recepcionista" } }).catch(() => null);
  void empJ;
  r = await novaReserva({
    resourceType: "generico", resourceId: "balcao-sm", resourceLabel: "balcao",
    customerType: "personagem", customerId: charOk,
    startMundoMs: ini + 70 * HORA, endMundoMs: ini + 71 * HORA,
    atendenteId: "emp-inexistente", requestId: "f1-sm-atend-inval",
  });
  t("atendente inexistente → 404", r.status === 404, `${r.status}`);
  r = await novaReserva({
    resourceType: "world_place", resourceId: "lugar-inexistente",
    customerType: "personagem", customerId: charOk,
    startMundoMs: ini + 70 * HORA, endMundoMs: ini + 71 * HORA, requestId: "f1-sm-recurso404",
  });
  t("recurso inexistente → 404", r.status === 404, `${r.status}`);
  r = await novaReserva({
    resourceType: "generico", resourceId: "qualquer",
    customerType: "personagem", customerId: "char-inexistente",
    startMundoMs: ini + 70 * HORA, endMundoMs: ini + 71 * HORA, requestId: "f1-sm-cliente404",
  });
  t("cliente inexistente → 404", r.status === 404, `${r.status}`);
  r = await novaReserva({
    resourceType: "generico", resourceId: "intervalo-ruim",
    customerType: "personagem", customerId: charOk,
    startMundoMs: ini + 80 * HORA, endMundoMs: ini + 70 * HORA, requestId: "f1-sm-intervalo",
  });
  t("end<=start → 400", r.status === 400, `${r.status}`);

  sec("H — em_curso/realizada no hook");
  // reserva confirmada cobrindo janela atual → avança → em_curso → depois fim → realizada
  r = await novaReserva({
    resourceType: "generico", resourceId: "show-sm", resourceLabel: "show",
    customerType: "personagem", customerId: charOk,
    startMundoMs: m0 + 2 * HORA, endMundoMs: m0 + 4 * HORA, requestId: "f1-sm-show",
  });
  const resShow = bid(r);
  await R("POST", `/bookings/${resShow}/confirmar`, { cookie: j1.cookie, body: {} });
  await R("POST", "/relogio/avancar", { cookie: mestre, body: { tipo: "periodo", periodo: { horas: 3 }, comandoId: "f1-sm-av2" } });
  {
    const st = q1("select status from bookings where id=?", resShow)?.status;
    t("confirmada em janela → em_curso|realizada", ["em_curso", "realizada"].includes(st), String(st));
  }

  sec("I — adjudicação TG: generico = recurso abstrato do mestre");
  // (a) jogador NÃO cria reserva generico — 403 recurso_abstrato_mestre
  r = await novaReserva({
    resourceType: "generico", resourceId: "self-service",
    customerType: "personagem", customerId: charOk,
    startMundoMs: ini + 90 * HORA, endMundoMs: ini + 91 * HORA, requestId: "f1-sm-gen-jogador",
  }, j1.cookie);
  t("jogador cria generico → 403 recurso_abstrato_mestre",
    r.status === 403 && JSON.stringify(r.json).includes("recurso_abstrato_mestre"), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // (b) mestre cria generico em nome do jogador → 201
  r = await novaReserva({
    resourceType: "generico", resourceId: "show-mestre", resourceLabel: "show mestre",
    customerType: "personagem", customerId: charOk,
    startMundoMs: ini + 90 * HORA, endMundoMs: ini + 92 * HORA, capacidade: 50,
    requestId: "f1-sm-gen-mestre",
  });
  t("mestre cria generico p/ jogador → 201", [200, 201].includes(r.status), `${r.status}`);
  const resGen = bid(r);
  // (c) jogador confirma/cancela a PRÓPRIA reserva generico → 200
  r = await R("POST", `/bookings/${resGen}/confirmar`, { cookie: j1.cookie, body: {} });
  t("jogador confirma reserva generico própria → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  r = await novaReserva({
    resourceType: "generico", resourceId: "cancela-mestre",
    customerType: "personagem", customerId: charOk,
    startMundoMs: ini + 95 * HORA, endMundoMs: ini + 96 * HORA, requestId: "f1-sm-gen-cancela",
  });
  const resGen2 = bid(r);
  r = await R("POST", `/bookings/${resGen2}/cancelar`, { cookie: j1.cookie, body: { motivo: "desistência", requestId: "f1-sm-gen-canc2" } });
  t("jogador cancela reserva generico própria → 2xx", [200, 201].includes(r.status), `${r.status}`);

  console.log(`\nRESULTADO: ${pass} ok / ${fail} falhas`);
} finally {
  if (proc) encerrarServidor(proc);
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
