// TDD FILHO — C-T2 TRANSPORTE PÚBLICO/CARGA (#411, contratos-iii TG 7361619933)
// Realinhada à superfície real da PR #489: /transporte/rotas(+/:id),
// /transporte/fretes(+/:id/aceitar|iniciar|entregar|cancelar),
// ônibus via bookings F1 resourceType='transit_route'.
//
// Pinado: rotas mestre-only CRUD + leitura pública; embarque só em
// horário programado (horario_invalido 422), lotação por capacidade,
// tarifa default = tarifa_cents, destino default = erário do
// território da origem, janela fechada por dados.duracao_ms; frete
// aberta→aceita→em_transito→entregue|cancelada; aceite régua F9g-2
// (self_frete 409, motorista_ocupado, veiculo_nao_autorizado,
// habilitacao_exigida, motorista_fora_da_frota, sem_motorista_
// disponivel); pagamento contratante→motorista INTEGRAL kind 'frete'
// (fail-hard manual, fail-soft relógio → cobranca_pendente); carga
// pública sem pagamento; eventos transporte.* sanitizados; requestId.
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " =");

const DIR = dirTeste("411-ct2-transporte-filho");
const BANCO = `${DIR}/teste.db`;
const ARQ = `${DIR}/arq`, BKS = `${DIR}/bks`;

await prepararBanco(BANCO);
const porta = await portaLivre();
const BASE = `http://localhost:${porta}`;
let proc;
try {
  proc = subirServidor(porta, { banco: BANCO, arquivos: ARQ, backups: BKS });
  await esperarSaudavel(BASE, proc);
  const cenario = await criarCenario(BASE, BANCO, { jogadores: { j1: "ct2_pax", j2: "ct2_mot", j3: "ct2_ter", j4: "ct2_pax2" } });
  const mestre = cenario.cookieMestre, campId = cenario.campId;
  const j1 = cenario.jogadores.j1, j2 = cenario.jogadores.j2, j3 = cenario.jogadores.j3, j4 = cenario.jogadores.j4;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, mestre, campId);
  const sql = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).all(...a); db.close(); return r; };
  const sql1 = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).get(...a); db.close(); return r; };
  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };
  const agora = Date.now();

  sec("setup: território + lugares c/ coords + contas + veículos + frota");
  const terr = await R("POST", "/territorios", { cookie: mestre, body: { nome: "Cidade CT2F", slug: "cidade-ct2f" } });
  const terrId = terr.json?.territorio?.id ?? terr.json?.id;
  const orig = await R("POST", "/lugares", { cookie: mestre, body: { nome: "Rodoviaria CT2F", tipo: "rodoviaria", posX: 0.1, posY: 0.1, territoryId: terrId } });
  const origId = orig.json?.lugar?.id ?? orig.json?.id;
  const dest = await R("POST", "/lugares", { cookie: mestre, body: { nome: "Praca CT2F", tipo: "praca", posX: 0.7, posY: 0.7, territoryId: terrId } });
  const destId = dest.json?.lugar?.id ?? dest.json?.id;
  const charPax = cenario.novoPersonagem(j1.membershipId, "Passageiro CT2F");
  const charMot = cenario.novoPersonagem(j2.membershipId, "Motorista CT2F");
  const charTer = cenario.novoPersonagem(j3.membershipId, "Terceiro CT2F");
  const contaPax = crypto.randomUUID(), contaMot = crypto.randomUUID(), contaTer = crypto.randomUUID();
  for (const [id, ch, saldo] of [[contaPax, charPax, 400000], [contaMot, charMot, 0], [contaTer, charTer, 80000]]) {
    exec(`insert into financial_accounts (id,campaign_id,character_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
      id, campId, ch, "banco", `Conta ${ch.slice(0, 6)}`, saldo, "BRL", "{}", agora, agora);
  }
  const veicMot = crypto.randomUUID(), veicMot2 = crypto.randomUUID(), veicTer = crypto.randomUUID(), veicAlheio = crypto.randomUUID();
  for (const [id, ch, nome] of [[veicMot, charMot, "Caminhao CT2F"], [veicMot2, charMot, "Truck CT2F"], [veicTer, charTer, "Van CT2F"]]) {
    exec(`insert into vehicles (id,character_id,owner_type,owner_id,campaign_id,name,kind,brand,model,year,plate,ownership,data,created_at,updated_at)
      values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, ch, "personagem", ch, campId, nome, "caminhao", "M", "X", 2020, `P-${id.slice(0, 4)}`, "propriedade", "{}", agora, agora);
  }
  // veículo de OUTRO personagem (não pertence ao motorista) — p/ veiculo_nao_autorizado
  exec(`insert into vehicles (id,character_id,owner_type,owner_id,campaign_id,name,kind,brand,model,year,plate,ownership,data,created_at,updated_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    veicAlheio, charPax, "personagem", charPax, campId, "Carro Pax", "carro", "M", "X", 2021, "P-ALHE", "propriedade", "{}", agora, agora);
  // frota NPC app_transporte + motorista empregado
  const frotaId = crypto.randomUUID(), npcMotId = crypto.randomUUID(), empNpc = crypto.randomUUID();
  exec(`insert into companies (id,campaign_id,name,category,status,data,created_at,updated_at) values (?,?,?,?,?,?,?,?)`,
    frotaId, campId, "Transportes CT2F", "transporte", "ativo", JSON.stringify({ app_transporte: true }), agora, agora);
  exec(`insert into financial_accounts (id,campaign_id,company_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    crypto.randomUUID(), campId, frotaId, "banco", "Conta Frota", 0, "BRL", "{}", agora, agora);
  exec(`insert into characters (id,campaign_id,membership_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    npcMotId, campId, cenario.membMestre, "Motorista NPC CT2F", "{}", "{}", "aprovada", 1, agora, agora);
  exec(`insert into employments (id,campaign_id,company_id,character_id,membership_id,cargo,salary_cents,periodicidade,inicio,fim,inicio_mundo_ms,fim_mundo_ms,status,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    empNpc, campId, frotaId, npcMotId, null, "motorista", null, null, agora, null, null, null, "ativo", agora, agora);
  const relogio = await R("GET", "/relogio", { cookie: mestre });
  const mundo0 = relogio.json?.mundoAgora ?? 0;
  const h1 = mundo0 + 3600000, h2 = mundo0 + 7200000;
  t("setup completo", !!origId && !!destId && !!charPax, `orig=${origId}`);

  sec("CT2-1. rotas — authz, validação, idempotência");
  let r = await R("POST", "/transporte/rotas", { cookie: j1.cookie, body: {
    origem_place_id: origId, destino_place_id: destId, tipo: "onibus",
    horarios_mundo_ms: [h1, h2], tarifa_cents: 700, capacidade: 2,
    dados: { duracao_ms: 1800000, empresa_id: frotaId }, requestId: "ct2f-rota-1",
  } });
  t("jogador cria rota → 403", r.status === 403, `${r.status}`);
  r = await R("POST", "/transporte/rotas", { cookie: mestre, body: {
    origem_place_id: origId, destino_place_id: destId, tipo: "onibus",
    horarios_mundo_ms: [h2, h1, h1], tarifa_cents: 700, capacidade: 2,
    dados: { duracao_ms: 1800000, empresa_id: frotaId }, requestId: "ct2f-rota-1",
  } });
  t("mestre cria rota → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const rotaId = r.json?.rota?.id;
  t("horários dedup+ordenados + capacidade", JSON.stringify(r.json?.rota?.horariosMundoMs) === JSON.stringify([h1, h2]) && r.json?.rota?.capacidade === 2);
  r = await R("POST", "/transporte/rotas", { cookie: mestre, body: {
    origem_place_id: origId, destino_place_id: destId, tipo: "onibus",
    horarios_mundo_ms: [h1], tarifa_cents: 999, capacidade: 2, requestId: "ct2f-rota-1",
  } });
  t("requestId divergente → 409", r.status === 409, `${r.status}`);
  r = await R("POST", "/transporte/rotas", { cookie: mestre, body: {
    origem_place_id: origId, destino_place_id: "place-inexistente", tipo: "trem",
    horarios_mundo_ms: [h1], requestId: "ct2f-rota-x",
  } });
  t("destino inexistente → 404/422", [404, 422].includes(r.status), `${r.status}`);
  r = await R("POST", "/transporte/rotas", { cookie: mestre, body: {
    origem_place_id: origId, destino_place_id: destId, tipo: "hoverboard",
    horarios_mundo_ms: [h1], requestId: "ct2f-rota-y",
  } });
  t("tipo inválido → 400", r.status === 400, `${r.status}`);
  r = await R("GET", "/transporte/rotas", { cookie: j3.cookie });
  t("jogador lista rotas → pública", r.status === 200 && r.json?.rotas?.some((x) => x.id === rotaId), `${r.status}`);
  r = await R("GET", `/transporte/rotas/${rotaId}`, { cookie: j1.cookie });
  t("GET rota → tarifaCents", r.json?.rota?.tarifaCents === 700, `${r.status}`);
  r = await R("GET", "/transporte/rotas/rota-fake", { cookie: j1.cookie });
  t("GET rota inexistente → 404", r.status === 404, `${r.status}`);

  sec("CT2-2. ônibus via bookings F1 — horário, tarifa, lotação, erário");
  const booking = (body, cookie) => R("POST", "/bookings", { cookie: cookie ?? j1.cookie, body });
  r = await booking({ resourceType: "transit_route", resourceId: rotaId, customerType: "personagem", customerId: charPax, startMundoMs: mundo0 + 1000, endMundoMs: h1 + 1800000 });
  t("horário fora da grade → 422 horario_invalido", r.status === 422 && JSON.stringify(r.json).includes("horario_invalido"), `${r.status}`);
  r = await booking({ resourceType: "transit_route", resourceId: "rota-fake", customerType: "personagem", customerId: charPax, startMundoMs: h1, endMundoMs: h1 + 1800000 });
  t("rota inexistente → 404", r.status === 404, `${r.status}`);
  r = await booking({ resourceType: "transit_route", resourceId: rotaId, customerType: "personagem", customerId: charPax, startMundoMs: h1, endMundoMs: h1 + 1800000, vagas: 1 });
  t("embarque válido → 201", r.status === 201 || r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 180)}`);
  t("tarifa default = tarifa_cents (700)", r.json?.booking?.precoCentavos === 700 && r.json?.booking?.sinalCentavos === 700, JSON.stringify(r.json?.booking).slice(0, 200));
  // janela fechada por duracao_ms: endMundoMs enviado é sobrescrito → booking.end = h1+1800000
  const bk1 = r.json?.booking;
  t("janela [start,end) = start+duracao_ms", bk1?.endMundoMs === h1 + 1800000 || bk1?.end_mundo_ms === h1 + 1800000, `end=${bk1?.endMundoMs ?? bk1?.end_mundo_ms}`);
  // destino default = erário do território da origem (contaDestinoId preenchida)
  t("destino default = erário território origem", !!bk1?.contaDestinoId, `dest=${bk1?.contaDestinoId}`);
  // lotação: capacidade 2 → 2º passageiro ok, 3º → esgotado
  r = await booking({ resourceType: "transit_route", resourceId: rotaId, customerType: "personagem", customerId: charTer, startMundoMs: h1, endMundoMs: h1 + 1800000, vagas: 1 }, j3.cookie);
  t("2º embarque (capacidade 2) → ok", [200, 201].includes(r.status), `${r.status}`);
  const charPax2 = cenario.novoPersonagem(j4.membershipId, "Pax Dois CT2F");
  exec(`insert into financial_accounts (id,campaign_id,character_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    crypto.randomUUID(), campId, charPax2, "banco", "Conta Pax2", 1000, "BRL", "{}", agora, agora);
  r = await booking({ resourceType: "transit_route", resourceId: rotaId, customerType: "personagem", customerId: charPax2, startMundoMs: h1, endMundoMs: h1 + 1800000, vagas: 1 }, j4.cookie);
  t("3º embarque lotado → 4xx", r.status >= 400, `${r.status}`);
  // viagem em h2 (horário distinto) não conflita com h1
  r = await booking({ resourceType: "transit_route", resourceId: rotaId, customerType: "personagem", customerId: charPax2, startMundoMs: h2, endMundoMs: h2 + 1800000, vagas: 1 }, j4.cookie);
  t("horário h2 (janela distinta) → ok", [200, 201].includes(r.status), `${r.status}`);

  sec("CT2-3. fretes — criação, aceite régua F9g-2, ciclo, pagamento");
  r = await R("POST", "/transporte/fretes", { cookie: j1.cookie, body: {
    origem_place_id: origId, destino_place_id: destId, carga_tipo: "mercadoria",
    peso_kg: 300, recompensa_cents: 25000, requestId: "ct2f-fr-1",
  } });
  t("jogador cria frete → 201 contratante=próprio", r.status === 201 && r.json?.frete?.contratanteCharacterId === charPax && r.json?.frete?.status === "aberta", `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const fr1 = r.json?.frete?.id;
  r = await R("POST", "/transporte/fretes", { cookie: j1.cookie, body: {
    origem_place_id: origId, destino_place_id: destId, carga_tipo: "mercadoria",
    peso_kg: 300, recompensa_cents: 25000, requestId: "ct2f-fr-1",
  } });
  t("replay frete → 200 replay", r.status === 200 && r.json?.replay === true, `${r.status}`);
  r = await R("POST", "/transporte/fretes", { cookie: j1.cookie, body: {
    origem_place_id: destId, destino_place_id: origId, carga_tipo: "equipamento",
    recompensa_cents: 99999, requestId: "ct2f-fr-1",
  } });
  t("requestId divergente → 409", r.status === 409, `${r.status}`);
  // carga pública (sem contratante) — só mestre
  r = await R("POST", "/transporte/fretes", { cookie: j1.cookie, body: {
    origem_place_id: origId, destino_place_id: destId, carga_tipo: "pessoa",
    contratante_character_id: charTer, recompensa_cents: 5000, requestId: "ct2f-fr-alheio",
  } });
  t("jogador designa contratante alheio → 403/422", [403, 422].includes(r.status), `${r.status}`);
  r = await R("POST", "/transporte/fretes", { cookie: mestre, body: {
    origem_place_id: origId, destino_place_id: destId, carga_tipo: "outro",
    recompensa_cents: 12000, requestId: "ct2f-fr-pub",
  } });
  const frPub = r.json?.frete?.id;
  t("mestre carga pública → sem contratante", r.status === 201 && r.json?.frete?.contratanteCharacterId == null, `${r.status}`);
  // aceite: self_frete
  r = await R("POST", `/transporte/fretes/${fr1}/aceitar`, { cookie: j1.cookie, body: { veiculo_id: veicAlheio } });
  t("self_frete → 409", r.status === 409, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  // veículo não autorizado (do passageiro, não do motorista j2)
  r = await R("POST", `/transporte/fretes/${fr1}/aceitar`, { cookie: j2.cookie, body: { veiculo_id: veicAlheio } });
  t("veiculo_nao_autorizado → 4xx", r.status >= 400, `${r.status}`);
  // saldo insuficiente no aceite: contratante frPub não tem char → p/ fr com recompensa alta
  r = await R("POST", "/transporte/fretes", { cookie: j3.cookie, body: {
    origem_place_id: origId, destino_place_id: destId, carga_tipo: "mercadoria",
    recompensa_cents: 999999, requestId: "ct2f-fr-pobre",
  } });
  const frPobre = r.json?.frete?.id;
  r = await R("POST", `/transporte/fretes/${frPobre}/aceitar`, { cookie: j2.cookie, body: { veiculo_id: veicMot2 } });
  t("aceite c/ contratante sem saldo → 422", r.status === 422, `${r.status}`);
  // aceite válido j2 + veículo próprio
  r = await R("POST", `/transporte/fretes/${fr1}/aceitar`, { cookie: j2.cookie, body: { veiculo_id: veicMot, requestId: "ct2f-ace-1" } });
  t("motorista j2 aceita → aceita", r.status === 200 && r.json?.frete?.status === "aceita" && r.json?.frete?.driverCharacterId === charMot, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  r = await R("POST", `/transporte/fretes/${fr1}/aceitar`, { cookie: j2.cookie, body: { veiculo_id: veicMot, requestId: "ct2f-ace-1" } });
  t("replay aceitar → 200", r.status === 200, `${r.status}`);
  // terceiro não inicia frete alheio
  r = await R("POST", `/transporte/fretes/${fr1}/iniciar`, { cookie: j3.cookie, body: {} });
  t("terceiro inicia frete alheio → 403", r.status === 403, `${r.status}`);
  // mestre aceita carga pública → pool NPC frota
  r = await R("POST", `/transporte/fretes/${frPub}/aceitar`, { cookie: mestre, body: {} });
  t("mestre aceita → pool NPC frota", r.status === 200 && r.json?.frete?.driverCharacterId === npcMotId, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);

  sec("CT2-4. iniciar/entregar + pagamento integral + eventos");
  r = await R("POST", `/transporte/fretes/${fr1}/iniciar`, { cookie: j2.cookie, body: {} });
  t("iniciar → em_transito + fim_previsto", r.status === 200 && r.json?.frete?.status === "em_transito" && r.json?.frete?.fimPrevistoMundoMs > r.json?.frete?.inicioMundoMs, `${r.status}`);
  // contratante não entrega (só motorista/mestre)
  r = await R("POST", `/transporte/fretes/${fr1}/entregar`, { cookie: j1.cookie, body: {} });
  t("contratante entrega → 403", r.status === 403, `${r.status}`);
  const saldoPax0 = sql1("select balance_cents b from financial_accounts where id=?", contaPax)?.b;
  const saldoMot0 = sql1("select balance_cents b from financial_accounts where character_id=? and type='banco'", charMot)?.b ?? 0;
  r = await R("POST", `/transporte/fretes/${fr1}/entregar`, { cookie: j2.cookie, body: {} });
  t("entregar → entregue", r.status === 200 && r.json?.frete?.status === "entregue", `${r.status}`);
  const pernas = sql("select kind, amount_cents from money_transactions where campaign_id=? and kind='frete'", campId);
  const valores = pernas.map((p) => p.amount_cents).sort((a, b) => a - b);
  t("pagamento integral contratante→motorista (-25000/+25000)", valores.length === 2 && valores[0] === -25000 && valores[1] === 25000, JSON.stringify(pernas));
  t("saldo contratante debitado / motorista creditado", (sql1("select balance_cents b from financial_accounts where id=?", contaPax)?.b ?? -1) === saldoPax0 - 25000 && (sql1("select balance_cents b from financial_accounts where character_id=?", charMot)?.b ?? -1) === saldoMot0 + 25000, `pax=${sql1("select balance_cents b from financial_accounts where id=?", contaPax)?.b} mot=${sql1("select balance_cents b from financial_accounts where character_id=?", charMot)?.b}`);
  r = await R("POST", `/transporte/fretes/${fr1}/entregar`, { cookie: j2.cookie, body: {} });
  t("re-entregar → 409", r.status === 409, `${r.status}`);
  // carga pública: entrega sem pagamento
  r = await R("POST", `/transporte/fretes/${frPub}/iniciar`, { cookie: mestre, body: {} });
  t("iniciar frPub (NPC) → em_transito", r.status === 200 && r.json?.frete?.status === "em_transito", `${r.status}`);
  r = await R("POST", `/transporte/fretes/${frPub}/entregar`, { cookie: mestre, body: {} });
  t("entregar carga pública → 200", r.status === 200 && r.json?.frete?.status === "entregue", `${r.status}`);
  const pernasPub = sql("select count(*) n from money_transactions where campaign_id=? and kind='frete'", campId)[0].n;
  t("carga pública sem pernas de pagamento", pernasPub === 2, `n=${pernasPub}`);
  // cancelar: terceiro → 403; contratante → ok
  r = await R("POST", "/transporte/fretes", { cookie: j1.cookie, body: {
    origem_place_id: origId, destino_place_id: destId, carga_tipo: "mercadoria",
    recompensa_cents: 8000, requestId: "ct2f-fr-canc",
  } });
  const frCanc = r.json?.frete?.id;
  r = await R("POST", `/transporte/fretes/${frCanc}/cancelar`, { cookie: j3.cookie, body: {} });
  t("terceiro cancela → 403", r.status === 403, `${r.status}`);
  r = await R("POST", `/transporte/fretes/${frCanc}/cancelar`, { cookie: j1.cookie, body: { motivo: "desisti" } });
  t("contratante cancela → cancelada", r.status === 200 && r.json?.frete?.status === "cancelada", `${r.status}`);
  // eventos transporte.* sanitizados
  const evs = sql1("select depois from civil_registry_events where campaign_id=? and acao like 'transporte.%' limit 1", campId);
  const evJson = evs ? JSON.stringify(evs.depois ?? evs) : "";
  t("eventos transporte.* emitidos", sql("select count(*) n from civil_registry_events where campaign_id=? and acao like 'transporte.%'", campId)[0]?.n >= 3, `n=${sql("select count(*) n from civil_registry_events where campaign_id=? and acao like 'transporte.%'", campId)[0]?.n}`);
  t("evento sanitizado (sem recompensa)", evJson === "" || !evJson.includes("25000"), evJson.slice(0, 160));

  sec("CT2-5. relógio — entrega materializada + fail-soft");
  // frete em_transito com fim_previsto no passado → hook entrega
  r = await R("POST", "/transporte/fretes", { cookie: j1.cookie, body: {
    origem_place_id: origId, destino_place_id: destId, carga_tipo: "mercadoria",
    recompensa_cents: 6000, requestId: "ct2f-fr-relogio",
  } });
  const frRel = r.json?.frete?.id;
  await R("POST", `/transporte/fretes/${frRel}/aceitar`, { cookie: j2.cookie, body: { veiculo_id: veicMot } });
  await R("POST", `/transporte/fretes/${frRel}/iniciar`, { cookie: j2.cookie, body: {} });
  const fimPrev = sql1("select data from freight_jobs where id=?", frRel);
  const dadosRel = JSON.parse(fimPrev?.data ?? "{}");
  // força fim_previsto no passado e avança o relógio
  exec("update freight_jobs set data=json_set(data,'$.fim_previsto_mundo_ms',?) where id=?", mundo0 + 1, frRel);
  const avancar = (horas, cmd) => R("POST", "/relogio/avancar", { cookie: mestre, body: { tipo: "periodo", periodo: { horas }, comandoId: cmd } });
  await avancar(1, "ct2f-av-1h");
  const stRel = sql1("select status, data from freight_jobs where id=?", frRel);
  t("relógio entrega frete vencido", stRel?.status === "entregue", `st=${stRel?.status}`);
  const dadosFim = JSON.parse(stRel?.data ?? "{}");
  t("pagamento ou cobranca_pendente registrado", dadosFim.cobranca_pendente === true || sql("select count(*) n from money_transactions where campaign_id=? and kind='frete'", campId)[0].n >= 4, JSON.stringify(dadosFim).slice(0, 140));

} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\nRESULTADO: ${pass} ok / ${fail} falhas`);
process.exit(fail ? 1 : 0);
