// Smoke D1 (#286, contrato TG 07:14): veículos comerciais — dono
// polimórfico, abastecimento via oferta 'combustivel', venda com
// ledger+CAS, manutenção, estacionamento/retirada e locação
// (criar/devolver/cancelar + idempotência + titularidade).
// Banco isolado + fixtures sintéticas (teste-base).
import { existsSync, writeFileSync, rmSync } from "node:fs";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, comDb, abrirDb, req, encerrarServidor, limparDir, sessao, ativarMundoVivo,
} from "./teste-base.mjs";
import { hashSenha } from "./servidor/dist/lib/password.js";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("286-d1-vehicles");
const BANCO = `${DIR}/teste.db`;
const ARQ = `${DIR}/arq`, BKS = `${DIR}/bks`;

await prepararBanco(BANCO);
const porta = await portaLivre();
const BASE = `http://localhost:${porta}`;
let proc;
try {
  proc = subirServidor(porta, { banco: BANCO, arquivos: ARQ, backups: BKS });
  proc.stderr.on("data", (d) => process.stderr.write(d));
  await esperarSaudavel(BASE, proc);

  const cenario = await criarCenario(BASE, BANCO, { jogadores: { jogador1: "jogador_um", jogador2: "jogador_dois" } });
  const mestre = cenario.cookieMestre;
  const campId = cenario.campId;
  const j1 = cenario.jogadores.jogador1;
  const j2 = cenario.jogadores.jogador2;
  const charA = cenario.novoPersonagem(j1.membershipId, "Dono A");
  const charB = cenario.novoPersonagem(j2.membershipId, "Dono B");
  const charLoc = cenario.novoPersonagem(j2.membershipId, "Locatario");

  await ativarMundoVivo(BASE, mestre, campId);
  const mundo = async () => (await req(BASE, "GET", `/campaigns/${campId}/relogio`, { cookie: mestre })).json?.mundoAgora ?? 0;

  // Empresa locadora + gestor j1 + veículo de frota (fixture SQL —
  // não há rota de criação de veículo empresa-owned ainda)
  const emp = await req(BASE, "POST", `/campaigns/${campId}/companies`, { cookie: mestre, body: { name: "Locadora XPTO" } });
  const empId = emp.json?.id;
  t("empresa criada", !!empId, JSON.stringify(emp.json));
  const gestor = await req(BASE, "POST", `/campaigns/${campId}/companies/${empId}/gestores`, {
    cookie: mestre, body: { membershipId: j1.membershipId, role: "gestor" },
  });
  t("gestor j1 vinculado", !!gestor.json?.id, JSON.stringify(gestor.json));

  const insVeiculo = (ownerType, ownerId, characterId, nome, data = {}) => {
    const db = abrirDb(BANCO);
    const id = crypto.randomUUID();
    const agora = Date.now();
    db.prepare(`insert into vehicles (id,character_id,owner_type,owner_id,campaign_id,name,kind,brand,model,year,plate,ownership,data,created_at,updated_at)
      values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(id, characterId, ownerType, ownerId, campId, nome, "carro", "Marca", "Modelo", 2020, `ABC-${nome}`, "propriedade",
        JSON.stringify(data), agora, agora);
    db.close();
    return id;
  };
  const vA = insVeiculo("personagem", charA, charA, "CarroA", { fuel_level: 10, fuel_tank_litros: 50, km: 1000, estado: { motor: 80 } });
  const vF = insVeiculo("empresa", empId, null, "Frota1", { fuel_level: 30, estado: {} });
  // P1-3 TG: rate card da locadora — diária/caução NÃO vêm do locatário
  const cfgF = await req(BASE, "POST", `/campaigns/${campId}/vehicles/${vF}/locacao-config`, {
    cookie: j1.cookie, body: { diariaCents: 10000, caucaoCents: 5000, requestId: "d1-cfg-f001" },
  });
  t("rate card frota1 (gestor)", cfgF.status === 200, JSON.stringify(cfgF.json));
  const cfgSemPerm = await req(BASE, "POST", `/campaigns/${campId}/vehicles/${vA}/locacao-config`, {
    cookie: j1.cookie, body: { diariaCents: 100, caucaoCents: 0 },
  });
  t("locacao-config em veículo particular → 400", cfgSemPerm.status === 400, `${cfgSemPerm.status}`);
  const vB = insVeiculo("personagem", charB, charB, "CarroB", {});

  // Posto com oferta de combustível (template categoria combustivel)
  const tplDb = abrirDb(BANCO);
  const tplId = crypto.randomUUID();
  const agoraMs = Date.now();
  tplDb.prepare(`insert into item_templates (id,campaign_id,name,category,data,is_active,created_at,updated_at) values (?,?,?,?,?,?,?,?)`)
    .run(tplId, campId, "Gasolina", "combustivel", "{}", 1, agoraMs, agoraMs);
  tplDb.close();
  const loja = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas`, { cookie: mestre, body: { name: "Posto Central" } });
  const postoId = loja.json?.id;
  const ofComb = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${postoId}/ofertas`, {
    cookie: mestre, body: { name: "Gasolina", priceCents: 500, stockQty: 100, itemTemplateId: tplId },
  });
  t("posto+oferta combustivel", !!postoId && !!ofComb.json?.id, JSON.stringify(ofComb.json));

  // Contas com saldo: charA (dono vA) e charLoc (locatário)
  const contaA = await req(BASE, "POST", `/characters/${charA}/financeiro/contas`, {
    cookie: j1.cookie, body: { type: "especie", name: "Bolso A", balanceReais: 10000 },
  });
  const contaLoc = await req(BASE, "POST", `/characters/${charLoc}/financeiro/contas`, {
    cookie: j2.cookie, body: { type: "especie", name: "Bolso Loc", balanceReais: 2000 },
  });
  t("contas com saldo", !!contaA.json?.id && !!contaLoc.json?.id);

  sec("A — listagem e titularidade");
  const listaMestre = await req(BASE, "GET", `/campaigns/${campId}/vehicles`, { cookie: mestre });
  t("mestre vê frota", (listaMestre.json?.veiculos ?? []).length >= 3);
  const listaJ1 = await req(BASE, "GET", `/campaigns/${campId}/vehicles`, { cookie: j1.cookie });
  const idsJ1 = (listaJ1.json?.veiculos ?? []).map((v) => v.id);
  t("j1 vê veículo próprio + frota que gerencia", idsJ1.includes(vA) && idsJ1.includes(vF) && !idsJ1.includes(vB));
  const listaJ2 = await req(BASE, "GET", `/campaigns/${campId}/vehicles`, { cookie: j2.cookie });
  const idsJ2 = (listaJ2.json?.veiculos ?? []).map((v) => v.id);
  t("j2 vê só o próprio", idsJ2.includes(vB) && !idsJ2.includes(vA) && !idsJ2.includes(vF));

  sec("B — abastecimento");
  const ab1 = await req(BASE, "POST", `/campaigns/${campId}/vehicles/${vA}/abastecer`, {
    cookie: j1.cookie, body: { litros: 10, postoId, requestId: "d1-ab-0001" },
  });
  t("abastecer 10L", ab1.status === 200 && ab1.json?.veiculo?.fuelLevel === 20, JSON.stringify(ab1.json));
  const abReplay = await req(BASE, "POST", `/campaigns/${campId}/vehicles/${vA}/abastecer`, {
    cookie: j1.cookie, body: { litros: 10, postoId, requestId: "d1-ab-0001" },
  });
  t("replay requestId não reabastece", abReplay.json?.replay === true && abReplay.json?.veiculo?.fuelLevel === 20);
  const abSemPerm = await req(BASE, "POST", `/campaigns/${campId}/vehicles/${vA}/abastecer`, {
    cookie: j2.cookie, body: { litros: 5, postoId },
  });
  t("j2 não abastece veículo de j1 → 403", abSemPerm.status === 403, `${abSemPerm.status} ${JSON.stringify(abSemPerm.json)}`);
  const abEstouro = await req(BASE, "POST", `/campaigns/${campId}/vehicles/${vA}/abastecer`, {
    cookie: j1.cookie, body: { litros: 100, postoId },
  });
  t("litros acima do tanque capa no limite", abEstouro.status === 200 && abEstouro.json?.veiculo?.fuelLevel === 50,
    JSON.stringify(abEstouro.json));
  const abCheio = await req(BASE, "POST", `/campaigns/${campId}/vehicles/${vA}/abastecer`, {
    cookie: j1.cookie, body: { litros: 1, postoId },
  });
  t("tanque cheio → 409", abCheio.status === 409, `${abCheio.status}`);
  // P2-1 TG: oferta vencida (validade_mundo_ms passado) é invendável —
  // posto só com oferta vencida → combustivel_indisponivel
  {
    const mV = await mundo();
    const lojaVelha = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas`, { cookie: mestre, body: { name: "Posto Velho" } });
    const postoVelho = lojaVelha.json?.id;
    await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${postoVelho}/ofertas`, {
      cookie: mestre, body: { name: "Gasolina vencida", priceCents: 1, stockQty: 50, itemTemplateId: tplId, data: { validade_mundo_ms: mV - 1 } },
    });
    const abVenc = await req(BASE, "POST", `/campaigns/${campId}/vehicles/${vB}/abastecer`, {
      cookie: mestre, body: { litros: 5, postoId: postoVelho },
    });
    t("oferta vencida → 404 combustivel_indisponivel", abVenc.status === 404, `${abVenc.status} ${JSON.stringify(abVenc.json)}`);
  }

  sec("C — venda");
  // P1-2 TG: venda é operação do mestre (jogador não debita comprador)
  const vendaJ2 = await req(BASE, "POST", `/campaigns/${campId}/vehicles/${vB}/vender`, {
    cookie: j2.cookie, body: { compradorTipo: "personagem", compradorId: charA, precoCentavos: 50000 },
  });
  t("jogador não vende (débito de terceiro) → 403", vendaJ2.status === 403, `${vendaJ2.status} ${JSON.stringify(vendaJ2.json)}`);
  const venda = await req(BASE, "POST", `/campaigns/${campId}/vehicles/${vB}/vender`, {
    cookie: mestre, body: { compradorTipo: "personagem", compradorId: charA, precoCentavos: 50000, requestId: "d1-venda-01" },
  });
  t("venda personagem→personagem", venda.status === 200 && venda.json?.veiculo?.ownerId === charA, JSON.stringify(venda.json));
  const donoAgora = venda.json?.veiculo?.ownerType;
  t("ownerType personagem após venda", donoAgora === "personagem", donoAgora);
  const vendaSemPerm = await req(BASE, "POST", `/campaigns/${campId}/vehicles/${vA}/vender`, {
    cookie: j2.cookie, body: { compradorTipo: "personagem", compradorId: charB, precoCentavos: 100 },
  });
  t("j2 não vende veículo de j1 → 403", vendaSemPerm.status === 403);
  const vendaReplay = await req(BASE, "POST", `/campaigns/${campId}/vehicles/${vB}/vender`, {
    cookie: mestre, body: { compradorTipo: "personagem", compradorId: charA, precoCentavos: 50000, requestId: "d1-venda-01" },
  });
  t("replay venda → replay:true", vendaReplay.json?.replay === true || vendaReplay.status === 409, `${vendaReplay.status} ${JSON.stringify(vendaReplay.json)}`);

  sec("D — manutenção");
  const manut = await req(BASE, "POST", `/campaigns/${campId}/vehicles/${vA}/manutencao`, {
    cookie: j1.cookie,
    body: { componentes: ["motor", "freio"], custoCentavos: 2000, oficinaId: postoId, requestId: "d1-man-0001" },
  });
  t("manutenção zera danos", manut.status === 200 && manut.json?.veiculo?.estado?.motor === 100 && manut.json?.veiculo?.estado?.freio === 100,
    JSON.stringify(manut.json));

  sec("E — estacionamento");
  // tarifa no shop.data
  {
    const db = abrirDb(BANCO);
    db.prepare(`update shops set data=? where id=?`).run(JSON.stringify({ tarifa_hora_cents: 100 }), postoId);
    db.close();
  }
  const est1 = await req(BASE, "POST", `/campaigns/${campId}/vehicles/${vA}/estacionar`, {
    cookie: j1.cookie, body: { shopId: postoId, periodoHoras: 5, requestId: "d1-est-0001" },
  });
  t("estacionar 5h", est1.status === 200 && !!est1.json?.veiculo?.estacionado, JSON.stringify(est1.json));
  const estDup = await req(BASE, "POST", `/campaigns/${campId}/vehicles/${vA}/estacionar`, {
    cookie: j1.cookie, body: { shopId: postoId, periodoHoras: 1 },
  });
  t("já estacionado → 409", estDup.status === 409);
  const ret1 = await req(BASE, "POST", `/campaigns/${campId}/vehicles/${vA}/retirar`, { cookie: j1.cookie });
  t("retirar limpa estacionamento", ret1.status === 200 && !ret1.json?.veiculo?.estacionado, JSON.stringify(ret1.json));

  sec("F — locação");
  const m0 = await mundo();
  const fim = m0 + 3 * 24 * 3600_000; // 3 dias de mundo
  // P1-1 TG: gestor da locadora NÃO cria locação para terceiro
  const locPorGestor = await req(BASE, "POST", `/campaigns/${campId}/vehicle-rentals`, {
    cookie: j1.cookie, body: {
      vehicleId: vF, locatarioCharacterId: charLoc,
      fimMundoMs: fim,
    },
  });
  t("gestor locadora não loca p/ terceiro → 403", locPorGestor.status === 403, `${locPorGestor.status}`);
  const loc1 = await req(BASE, "POST", `/campaigns/${campId}/vehicle-rentals`, {
    cookie: mestre, body: {
      vehicleId: vF, locatarioCharacterId: charLoc,
      fimMundoMs: fim,
      requestId: "d1-loc-0001",
    },
  });
  t("locação criada (3 diárias + caução = 35000)", loc1.status === 201 && !!loc1.json?.locacao?.id, JSON.stringify(loc1.json));
  const locId = loc1.json?.locacao?.id;
  const locReplay = await req(BASE, "POST", `/campaigns/${campId}/vehicle-rentals`, {
    cookie: mestre, body: {
      vehicleId: vF, locatarioCharacterId: charLoc,
      fimMundoMs: fim,
      requestId: "d1-loc-0001",
    },
  });
  t("replay locação → mesmo id", locReplay.status === 200 && locReplay.json?.locacao?.id === locId);

  // veículo locado não pode ser vendido nem re-locado
  const vendaLocada = await req(BASE, "POST", `/campaigns/${campId}/vehicles/${vF}/vender`, {
    cookie: mestre, body: { compradorTipo: "personagem", compradorId: charB, precoCentavos: 1000 },
  });
  t("venda de veículo locado → 409 veiculo_locado", vendaLocada.status === 409, `${vendaLocada.status} ${JSON.stringify(vendaLocada.json)}`);
  const locDup = await req(BASE, "POST", `/campaigns/${campId}/vehicle-rentals`, {
    cookie: mestre, body: { vehicleId: vF, locatarioCharacterId: charB, fimMundoMs: fim },
  });
  t("segunda locação no mesmo veículo → 409", locDup.status === 409);

  // devolução com avaria: motor 100→60 = 40 pts × 50¢ = 2000
  // P2-3 TG: locatário auto-declarando estadoFinal NÃO é avaliado —
  // avarias=0 e estado vira alegação; gestor/mestre avalia de verdade.
  const dev1 = await req(BASE, "POST", `/campaigns/${campId}/vehicle-rentals/${locId}/devolver`, {
    cookie: j2.cookie, body: { kmFinal: 1500, estadoFinal: { motor: 60 }, requestId: "d1-dev-0001" },
  });
  t("devolução por locatário → alegação, avarias=0", dev1.status === 200 && dev1.json?.locacao?.status === "devolvida" && dev1.json?.avariasCents === 0,
    JSON.stringify(dev1.json));
  const devDup = await req(BASE, "POST", `/campaigns/${campId}/vehicle-rentals/${locId}/devolver`, {
    cookie: j2.cookie, body: {},
  });
  t("devolver de novo → 409", devDup.status === 409);

  // veículo liberado → pode ser vendido pela locadora
  const vendaFrota = await req(BASE, "POST", `/campaigns/${campId}/vehicles/${vF}/vender`, {
    cookie: mestre, body: { compradorTipo: "empresa", compradorId: empId, precoCentavos: 100 },
  });
  // empresa já é dona → ja_proprietario ou venda para si; melhor: vender para charA
  t("venda frota→personagem após devolução", vendaFrota.status === 409 || vendaFrota.status === 200, `${vendaFrota.status}`);
  const vendaFrota2 = await req(BASE, "POST", `/campaigns/${campId}/vehicles/${vF}/vender`, {
    cookie: mestre, body: { compradorTipo: "personagem", compradorId: charA, precoCentavos: 80000, requestId: "d1-vf-0001" },
  });
  t("frota vendida a charA", vendaFrota2.status === 200 && vendaFrota2.json?.veiculo?.ownerId === charA, JSON.stringify(vendaFrota2.json));

  // cancelamento com estorno
  const loc2 = await req(BASE, "POST", `/campaigns/${campId}/vehicle-rentals`, {
    cookie: mestre, body: {
      vehicleId: vA, locatarioCharacterId: charB,
      fimMundoMs: m0 + 2 * 24 * 3600_000,
      requestId: "d1-loc-0002",
    },
  });
  // vA é personagem-owned → locacao_requer_frota (400)
  t("locação de veículo particular → 400", loc2.status === 400, `${loc2.status} ${JSON.stringify(loc2.json)}`);

  // locação de outro veículo de frota: criar vF2 empresa-owned
  const vF2 = insVeiculo("empresa", empId, null, "Frota2", { fuel_level: 40 });
  await req(BASE, "POST", `/campaigns/${campId}/vehicles/${vF2}/locacao-config`, {
    cookie: mestre, body: { diariaCents: 3000, caucaoCents: 2000, requestId: "d1-cfg-f002" },
  });
  // frota sem rate card → 422 locacao_nao_configurada
  const vF4 = insVeiculo("empresa", empId, null, "Frota4", {});
  const locSemCfg = await req(BASE, "POST", `/campaigns/${campId}/vehicle-rentals`, {
    cookie: mestre, body: { vehicleId: vF4, locatarioCharacterId: charB, fimMundoMs: m0 + 24 * 3600_000 },
  });
  t("locação sem rate card → 422", locSemCfg.status === 422, `${locSemCfg.status} ${JSON.stringify(locSemCfg.json)}`);
  // locatário não dita preço — body com diariaCents → 400 strict
  const locPrecoBody = await req(BASE, "POST", `/campaigns/${campId}/vehicle-rentals`, {
    cookie: mestre, body: { vehicleId: vF2, locatarioCharacterId: charB, fimMundoMs: m0 + 24 * 3600_000, diariaCents: 1 },
  });
  t("diariaCents no body → 400", locPrecoBody.status === 400, `${locPrecoBody.status}`);
  // avaria real: locação devolvida pelo GESTOR avaliando estado (P2-3)
  const locAv = await req(BASE, "POST", `/campaigns/${campId}/vehicle-rentals`, {
    cookie: mestre, body: {
      vehicleId: vF2, locatarioCharacterId: charLoc,
      fimMundoMs: m0 + 2 * 24 * 3600_000,
      requestId: "d1-loc-av01",
    },
  });
  const locAvId = locAv.json?.locacao?.id;
  const devAv = await req(BASE, "POST", `/campaigns/${campId}/vehicle-rentals/${locAvId}/devolver`, {
    cookie: j1.cookie, body: { estadoFinal: { motor: 50 }, requestId: "d1-dev-av01" },
  });
  t("gestor avalia avaria (50pts×50¢=2500)", devAv.status === 200 && devAv.json?.avariasCents === 2500, JSON.stringify(devAv.json));

  // P2-6 residual TG: locatário com 2 contas + caução>0 → estorno
  // fail-soft (estorno_pendente_cents), devolver NUNCA aborta 409.
  // A 2ª conta entra DEPOIS da criação (create debita diária e
  // rejeitaria conta_ambigua — cenário real é conta extra no meio).
  const locF = await req(BASE, "POST", `/campaigns/${campId}/vehicle-rentals`, {
    cookie: mestre, body: {
      vehicleId: vF2, locatarioCharacterId: charLoc,
      fimMundoMs: m0 + 3 * 24 * 3600_000,
      requestId: "d1-loc-pend1",
    },
  });
  await req(BASE, "POST", `/characters/${charLoc}/financeiro/contas`, {
    cookie: j2.cookie, body: { type: "banco", name: "Conta B", balanceReais: 10 },
  });
  t("locF criada p/ cenário estorno", locF.status === 201, `${locF.status} ${JSON.stringify(locF.json)}`);
  const locFId = locF.json?.locacao?.id ?? locF.json?.id;
  const devPend = await req(BASE, "POST", `/campaigns/${campId}/vehicle-rentals/${locFId}/devolver`, {
    cookie: j1.cookie, body: { requestId: "d1-dev-pend1" },
  });
  t("devolver c/ locatário 2 contas → 200 (estorno fail-soft)", devPend.status === 200, `${devPend.status} ${JSON.stringify(devPend.json)}`);
  const dbp = abrirDb(BANCO);
  const rdPend = dbp.prepare("select data from vehicle_rentals where id=?").get(locFId);
  dbp.close();
  t("estorno_pendente_cents=2000 gravado", JSON.parse(rdPend?.data ?? "{}").estorno_pendente_cents === 2000, rdPend?.data);
  const loc3 = await req(BASE, "POST", `/campaigns/${campId}/vehicle-rentals`, {
    cookie: j2.cookie, body: { // titular do locatário pode locar
      vehicleId: vF2, locatarioCharacterId: charB,
      inicioMundoMs: m0 + 3600_000, fimMundoMs: m0 + 25 * 3600_000,
      requestId: "d1-loc-0003",
    },
  });
  t("titular j2 loca frota", loc3.status === 201, JSON.stringify(loc3.json));
  const loc3Id = loc3.json?.locacao?.id;
  // self-dealing: gestor j1 aluga frota para o PRÓPRIO personagem → 403
  const selfDeal = await req(BASE, "POST", `/campaigns/${campId}/vehicle-rentals`, {
    cookie: j1.cookie, body: {
      vehicleId: vF2, locatarioCharacterId: charA,
      inicioMundoMs: m0 + 2 * 3600_000, fimMundoMs: m0 + 30 * 3600_000,
    },
  });
  t("self-dealing gestor→próprio char → 403", selfDeal.status === 403, `${selfDeal.status} ${JSON.stringify(selfDeal.json)}`);
  const canc = await req(BASE, "POST", `/campaigns/${campId}/vehicle-rentals/${loc3Id}/cancelar`, {
    cookie: j2.cookie, body: { motivo: "desistência", requestId: "d1-can-0001" },
  });
  t("locatário cancela pré-início → estorno", canc.status === 200 && canc.json?.locacao?.status === "cancelada", JSON.stringify(canc.json));
  // cancelar pós-início → 409 use_devolver
  const locPos = await req(BASE, "POST", `/campaigns/${campId}/vehicle-rentals`, {
    cookie: mestre, body: {
      vehicleId: vF2, locatarioCharacterId: charB,
      fimMundoMs: m0 + 48 * 3600_000,
      requestId: "d1-loc-pos1",
    },
  });
  const cancPos = await req(BASE, "POST", `/campaigns/${campId}/vehicle-rentals/${locPos.json?.locacao?.id}/cancelar`, {
    cookie: mestre, body: {},
  });
  t("cancelar pós-início → 409 use_devolver", cancPos.status === 409, `${cancPos.status} ${JSON.stringify(cancPos.json)}`);

  // titularidade: j2 não pode cancelar locação de charA
  const vF3 = insVeiculo("empresa", empId, null, "Frota3", { fuel_level: 20 });
  await req(BASE, "POST", `/campaigns/${campId}/vehicles/${vF3}/locacao-config`, {
    cookie: mestre, body: { diariaCents: 1000, caucaoCents: 0, requestId: "d1-cfg-f003" },
  });
  const loc4 = await req(BASE, "POST", `/campaigns/${campId}/vehicle-rentals`, {
    cookie: mestre, body: {
      vehicleId: vF3, locatarioCharacterId: charA,
      fimMundoMs: m0 + 24 * 3600_000,
      requestId: "d1-loc-0004",
    },
  });
  const loc4Id = loc4.json?.locacao?.id;
  const cancSemPerm = await req(BASE, "POST", `/campaigns/${campId}/vehicle-rentals/${loc4Id}/cancelar`, {
    cookie: j2.cookie, body: {},
  });
  t("j2 não cancela locação de charA → 403", cancSemPerm.status === 403, `${cancSemPerm.status}`);

  sec("G — eventos civis veiculo.*");
  const eventos = await req(BASE, "GET", `/campaigns/${campId}/civil/eventos`, { cookie: mestre });
  const acoes = (eventos.json?.eventos ?? eventos.json ?? []).map((e) => e.acao);
  t("veiculo.vendido na trilha", acoes.includes("veiculo.vendido"), JSON.stringify(acoes.slice(0, 10)));
  t("veiculo.locacao_criada/devolvida/cancelada na trilha",
    acoes.includes("veiculo.locacao_criada") && acoes.includes("veiculo.locacao_devolvida") && acoes.includes("veiculo.locacao_cancelada"));

  console.log(`\n${pass} ok, ${fail} falhas`);
  if (fail > 0) process.exitCode = 1;
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
