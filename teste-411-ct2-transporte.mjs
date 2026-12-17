// Smoke C-T2 (#411, contratos-iii 7361619933): transporte público +
// carga — transit_routes (mestre-only, leitura pública), embarque
// ônibus via bookings F1 resourceType='transit_route' (horário
// programado, lotação por capacidade, tarifa/destino default),
// freight_jobs (criação contratante, aceite régua F9g-2
// titularidade+veículo+habilitação, NPC de frota app_transporte,
// entrega manual + materializada no relógio, pagamento
// contratante→motorista integral), eventos transporte.* públicos.
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";
import { readFileSync } from "node:fs";
const transporteRouteSrc = readFileSync(new URL("./servidor/src/routes/transporte.ts", import.meta.url), "utf8");

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-ct2-transporte");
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

  const cenario = await criarCenario(BASE, BANCO, { jogadores: { j1: "passageiro_ct2", j2: "motorista_ct2", j3: "terceiro_ct2" } });
  const mestre = cenario.cookieMestre;
  const campId = cenario.campId;
  const j1 = cenario.jogadores.j1, j2 = cenario.jogadores.j2, j3 = cenario.jogadores.j3;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, mestre, campId);

  const sql = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).all(...a); db.close(); return r; };
  const sql1 = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).get(...a); db.close(); return r; };
  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };
  const agora = Date.now();

  sec("setup: território + 2 lugares c/ coords + contas + veículo + frota NPC");
  const terr = await R("POST", "/territorios", { cookie: mestre, body: { nome: "Cidade T2", slug: "cidade-t2" } });
  const terrId = terr.json?.territorio?.id ?? terr.json?.id;
  const origem = await R("POST", "/lugares", { cookie: mestre, body: { nome: "Terminal T2", tipo: "rodoviaria", posX: 0.2, posY: 0.2, territoryId: terrId } });
  const origemId = origem.json?.lugar?.id ?? origem.json?.id;
  const destino = await R("POST", "/lugares", { cookie: mestre, body: { nome: "Centro T2", tipo: "praca", posX: 0.6, posY: 0.6, territoryId: terrId } });
  const destinoId = destino.json?.lugar?.id ?? destino.json?.id;
  const char1 = cenario.novoPersonagem(j1.membershipId, "Passageiro Um");
  const char2 = cenario.novoPersonagem(j2.membershipId, "Motorista Dois");
  const char3 = cenario.novoPersonagem(j3.membershipId, "Terceiro Tres");
  const conta1 = crypto.randomUUID(), conta2 = crypto.randomUUID(), conta3 = crypto.randomUUID();
  for (const [id, ch, saldo] of [[conta1, char1, 500000], [conta2, char2, 0], [conta3, char3, 100000]]) {
    exec(`insert into financial_accounts (id,campaign_id,character_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
      id, campId, ch, "banco", `Conta ${ch.slice(0, 6)}`, saldo, "BRL", "{}", agora, agora);
  }
  // veículo do motorista j2
  const veic2 = crypto.randomUUID();
  exec(`insert into vehicles (id,character_id,owner_type,owner_id,campaign_id,name,kind,brand,model,year,plate,ownership,data,created_at,updated_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    veic2, char2, "personagem", char2, campId, "Caminhão Dois", "caminhao", "Marca", "Modelo", 2020, "XYZ-2", "propriedade", "{}", agora, agora);
  const veic3 = crypto.randomUUID();
  exec(`insert into vehicles (id,character_id,owner_type,owner_id,campaign_id,name,kind,brand,model,year,plate,ownership,data,created_at,updated_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    veic3, char3, "personagem", char3, campId, "Van Tres", "carro", "Marca", "Modelo", 2021, "XYZ-3", "propriedade", "{}", agora, agora);
  // frota NPC (app_transporte) + NPC motorista empregado
  const frotaId = crypto.randomUUID(), npcMotId = crypto.randomUUID(), empNpcId = crypto.randomUUID();
  exec(`insert into companies (id,campaign_id,name,category,status,data,created_at,updated_at) values (?,?,?,?,?,?,?,?)`,
    frotaId, campId, "Transportes T2", "transporte", "ativo",
    JSON.stringify({ app_transporte: true }), agora, agora);
  exec(`insert into financial_accounts (id,campaign_id,company_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    crypto.randomUUID(), campId, frotaId, "banco", "Conta Frota", 0, "BRL", "{}", agora, agora);
  exec(`insert into characters (id,campaign_id,membership_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    npcMotId, campId, cenario.membMestre, "Motorista NPC", "{}", "{}", "aprovada", 1, agora, agora);
  exec(`insert into employments (id,campaign_id,company_id,character_id,membership_id,cargo,salary_cents,periodicidade,inicio,fim,inicio_mundo_ms,fim_mundo_ms,status,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    empNpcId, campId, frotaId, npcMotId, null, "motorista", null, null, agora, null, null, null, "ativo", agora, agora);
  t("setup completo", !!origemId && !!destinoId, `origem=${origemId}`);

  const relogio = await R("GET", "/relogio", { cookie: mestre });
  const mundo0 = relogio.json?.mundoAgora ?? 0;
  const h1 = mundo0 + 3600000, h2 = mundo0 + 7200000;

  sec("A — transit_routes: authz, criação, validações");
  let r = await R("POST", "/transporte/rotas", { cookie: j1.cookie, body: {
    origem_place_id: origemId, destino_place_id: destinoId, tipo: "onibus",
    horarios_mundo_ms: [h1, h2], tarifa_cents: 800, capacidade: 2, requestId: "ct2-rota-1",
  } });
  t("jogador cria rota → 403", r.status === 403, `${r.status}`);
  r = await R("POST", "/transporte/rotas", { cookie: mestre, body: {
    origem_place_id: origemId, destino_place_id: destinoId, tipo: "onibus",
    horarios_mundo_ms: [h2, h1, h1], tarifa_cents: 800, capacidade: 2,
    dados: { duracao_ms: 3600000, empresa_id: frotaId }, requestId: "ct2-rota-1",
  } });
  t("mestre cria rota → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 250)}`);
  const rotaId = r.json?.rota?.id;
  t("horários dedup+ordenados", JSON.stringify(r.json?.rota?.horariosMundoMs) === JSON.stringify([h1, h2]));
  t("capacidade 2", r.json?.rota?.capacidade === 2);
  // replay + divergente
  r = await R("POST", "/transporte/rotas", { cookie: mestre, body: {
    origem_place_id: origemId, destino_place_id: destinoId, tipo: "onibus",
    horarios_mundo_ms: [h2, h1, h1], tarifa_cents: 800, capacidade: 2,
    dados: { duracao_ms: 3600000, empresa_id: frotaId }, requestId: "ct2-rota-1",
  } });
  t("replay requestId → 200", r.status === 200 && r.json?.replay === true, `${r.status}`);
  r = await R("POST", "/transporte/rotas", { cookie: mestre, body: {
    origem_place_id: origemId, destino_place_id: destinoId, tipo: "onibus",
    horarios_mundo_ms: [h1], tarifa_cents: 900, capacidade: 2, requestId: "ct2-rota-1",
  } });
  t("requestId divergente → 409", r.status === 409, `${r.status}`);
  // validações
  r = await R("POST", "/transporte/rotas", { cookie: mestre, body: {
    origem_place_id: origemId, destino_place_id: origemId, tipo: "onibus", horarios_mundo_ms: [h1],
  } });
  t("origem=destino → 422", r.status === 422, `${r.status}`);
  r = await R("POST", "/transporte/rotas", { cookie: mestre, body: {
    origem_place_id: origemId, destino_place_id: "place-fake", tipo: "onibus", horarios_mundo_ms: [h1],
  } });
  t("place inexistente → 422", r.status === 422, `${r.status}`);
  r = await R("POST", "/transporte/rotas", { cookie: mestre, body: {
    origem_place_id: origemId, destino_place_id: destinoId, tipo: "submarino", horarios_mundo_ms: [h1],
  } });
  t("tipo inválido → 400", r.status === 400, `${r.status}`);
  // GET público
  r = await R("GET", "/transporte/rotas", { cookie: j1.cookie });
  t("jogador lista rotas → 200", r.status === 200 && r.json?.rotas?.some((x) => x.id === rotaId), `${r.status}`);
  r = await R("GET", "/transporte/rotas?tipo=onibus", { cookie: j1.cookie });
  t("filtro de tipo da rota é aplicado no servidor",
    r.status === 200 && r.json?.rotas?.every((x) => x.tipo === "onibus") && r.json?.rotas?.some((x) => x.id === rotaId));
  r = await R("GET", `/transporte/rotas/${rotaId}`, { cookie: j1.cookie });
  t("GET rota detalhe", r.json?.rota?.tarifaCents === 800);

  sec("B — embarque ônibus via bookings F1 (transit_route)");
  const booking = (body, cookie) => R("POST", "/bookings", { cookie: cookie ?? j1.cookie, body });
  // horário inválido → 422
  r = await booking({ resourceType: "transit_route", resourceId: rotaId, customerType: "personagem", customerId: char1, startMundoMs: mundo0 + 1000, endMundoMs: mundo0 + 4600000 });
  t("horário fora da grade → 422 horario_invalido", r.status === 422 && JSON.stringify(r.json).includes("horario_invalido"), `${r.status} ${JSON.stringify(r.json).slice(0, 150)}`);
  // rota inexistente → 404
  r = await booking({ resourceType: "transit_route", resourceId: "rota-fake", customerType: "personagem", customerId: char1, startMundoMs: h1, endMundoMs: h1 + 3600000 });
  t("rota inexistente → 404", r.status === 404, `${r.status}`);
  // embarque válido h1 — tarifa default 800, sinal=tarifa, destino=erário auto
  const erarioAntes = sql1("select coalesce(sum(balance_cents),0) s from financial_accounts where campaign_id=? and territory_id=? and type='tesouraria'", campId, terrId)?.s ?? 0;
  r = await booking({ resourceType: "transit_route", resourceId: rotaId, customerType: "personagem", customerId: char1, startMundoMs: h1, endMundoMs: h1 + 3600000, vagas: 1 });
  t("embarque h1 → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 250)}`);
  const bk1 = r.json?.booking?.id;
  t("tarifa default da rota (800)", r.json?.booking?.precoCentavos === 800 && r.json?.booking?.sinalCentavos === 800, JSON.stringify(r.json?.booking).slice(0, 200));
  t("janela fechada por duracao_ms", r.json?.booking?.endMundoMs === h1 + 3600000);
  const conta1Depois = sql1("select balance_cents from financial_accounts where id=?", conta1)?.balance_cents;
  t("passageiro debitado tarifa 800", conta1Depois === 500000 - 800, `saldo=${conta1Depois}`);
  const erarioDepois = sql1("select coalesce(sum(balance_cents),0) s from financial_accounts where campaign_id=? and territory_id=? and type='tesouraria'", campId, terrId)?.s ?? 0;
  t("erário do território creditado 800", erarioDepois === erarioAntes + 800, `${erarioAntes}→${erarioDepois}`);
  // 2º embarque mesma viagem (capacidade 2) → ok; 3º → 409
  r = await booking({ resourceType: "transit_route", resourceId: rotaId, customerType: "personagem", customerId: char3, startMundoMs: h1, endMundoMs: h1 + 3600000 }, j3.cookie);
  t("2º passageiro mesma viagem → 201", r.status === 201, `${r.status}`);
  r = await booking({ resourceType: "transit_route", resourceId: rotaId, customerType: "personagem", customerId: char1, startMundoMs: h1, endMundoMs: h1 + 3600000 });
  t("3º passageiro lotado → 409 slot_indisponivel", r.status === 409, `${r.status} ${JSON.stringify(r.json)}`);
  // outro horário → ok
  r = await booking({ resourceType: "transit_route", resourceId: rotaId, customerType: "personagem", customerId: char1, startMundoMs: h2, endMundoMs: h2 + 3600000 });
  t("embarque h2 → 201", r.status === 201, `${r.status}`);
  // jogador não pode embarcar personagem alheio
  r = await booking({ resourceType: "transit_route", resourceId: rotaId, customerType: "personagem", customerId: char3, startMundoMs: h2, endMundoMs: h2 + 3600000 }, j1.cookie);
  t("embarque char alheio → 403", r.status === 403, `${r.status}`);

  sec("C — freight_jobs: criação, aceite, ciclo, pagamento");
  // jogador cria frete (contratante = char1 próprio)
  r = await R("POST", "/transporte/fretes", { cookie: j1.cookie, body: {
    origem_place_id: origemId, destino_place_id: destinoId, carga_tipo: "mercadoria",
    peso_kg: 500, recompensa_cents: 30000, requestId: "ct2-fr-1",
  } });
  t("jogador cria frete → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 250)}`);
  const fr1 = r.json?.frete?.id;
  t("status aberta + distancia estimada", r.json?.frete?.status === "aberta" && r.json?.frete?.distanciaKm > 0, JSON.stringify(r.json?.frete).slice(0, 200));
  t("contratante = char1", r.json?.frete?.contratanteCharacterId === char1);
  // replay requestId
  r = await R("POST", "/transporte/fretes", { cookie: j1.cookie, body: {
    origem_place_id: origemId, destino_place_id: destinoId, carga_tipo: "mercadoria",
    peso_kg: 500, recompensa_cents: 30000, requestId: "ct2-fr-1",
  } });
  t("replay frete → 200", r.status === 200 && r.json?.replay === true, `${r.status}`);
  // contratante alheio → 403
  r = await R("POST", "/transporte/fretes", { cookie: j1.cookie, body: {
    origem_place_id: origemId, destino_place_id: destinoId, carga_tipo: "outro",
    contratante_character_id: char3, requestId: "ct2-fr-x",
  } });
  t("contratante alheio → 403", r.status === 403, `${r.status}`);
  // mestre cria carga pública (sem contratante → sem pagamento)
  r = await R("POST", "/transporte/fretes", { cookie: mestre, body: {
    origem_place_id: origemId, destino_place_id: destinoId, carga_tipo: "equipamento",
    recompensa_cents: 15000, requestId: "ct2-fr-pub",
  } });
  const frPub = r.json?.frete?.id;
  t("mestre carga pública → 201 sem contratante", r.status === 201 && r.json?.frete?.contratanteCharacterId == null, `${r.status}`);
  // origem=destino → 422
  r = await R("POST", "/transporte/fretes", { cookie: mestre, body: {
    origem_place_id: origemId, destino_place_id: origemId, carga_tipo: "outro",
  } });
  t("origem=destino frete → 422", r.status === 422, `${r.status}`);
  // fr2/fr3/fr4 para os testes de aceite/ciclo (driver pendente)
  r = await R("POST", "/transporte/fretes", { cookie: j1.cookie, body: {
    origem_place_id: origemId, destino_place_id: destinoId, carga_tipo: "pessoa",
    recompensa_cents: 10000, requestId: "ct2-fr-2",
  } });
  const fr2 = r.json?.frete?.id;
  // fr3/fr4 para os testes de aceite (driver pendente)
  r = await R("POST", "/transporte/fretes", { cookie: j1.cookie, body: {
    origem_place_id: origemId, destino_place_id: destinoId, carga_tipo: "outro",
    recompensa_cents: 5000, requestId: "ct2-fr-3",
  } });
  const fr3 = r.json?.frete?.id;
  r = await R("POST", "/transporte/fretes", { cookie: mestre, body: {
    origem_place_id: origemId, destino_place_id: destinoId, carga_tipo: "outro",
    recompensa_cents: 5000, requestId: "ct2-fr-4",
  } });
  const fr4 = r.json?.frete?.id;
  // GET lista: j3 (não envolvido) vê só abertas
  r = await R("GET", "/transporte/fretes", { cookie: j3.cookie });
  t("j3 lista → vê abertas", r.status === 200 && r.json?.fretes?.every((f) => f.status === "aberta"), `${r.status}`);
  t("validação de paginação reconhece números sem escape duplicado",
    transporteRouteSrc.includes("/^\\d+$/")
      && !transporteRouteSrc.includes("/^\\\\d+$/"));

  // Sem parâmetros, a resposta antiga continua integral.
  const fretesLegado = await R("GET", "/transporte/fretes?status=aberta", { cookie: mestre });
  const totalAbertosFixture = sql1("select count(*) as total from freight_jobs where campaign_id=? and status='aberta'", campId)?.total ?? 0;
  t("GET legado de fretes mantém coleção completa sem metadados", fretesLegado.status === 200
    && fretesLegado.json?.fretes?.length === totalAbertosFixture
    && fretesLegado.json?.paginacao === undefined);

  const fretesPagina1 = await R("GET", "/transporte/fretes?status=aberta&limite=1&offset=0", { cookie: mestre });
  const fretesPagina2 = await R("GET", "/transporte/fretes?status=aberta&limite=1&offset=1", { cookie: mestre });
  const fretesPagina3 = await R("GET", "/transporte/fretes?status=aberta&limite=1&offset=2", { cookie: mestre });
  const fretesPagina4 = await R("GET", "/transporte/fretes?status=aberta&limite=1&offset=3", { cookie: mestre });
  const fretesPagina5 = await R("GET", "/transporte/fretes?status=aberta&limite=1&offset=4", { cookie: mestre });
  const idsFretes = [
    ...(fretesPagina1.json?.fretes ?? []),
    ...(fretesPagina2.json?.fretes ?? []),
    ...(fretesPagina3.json?.fretes ?? []),
    ...(fretesPagina4.json?.fretes ?? []),
    ...(fretesPagina5.json?.fretes ?? []),
  ].map((frete) => frete.id);
  t("histórico de fretes limita cada página e calcula contagem no SQLite",
    fretesPagina1.status === 200 && fretesPagina1.json?.fretes?.length === 1
      && fretesPagina1.json?.paginacao?.limite === 1
      && fretesPagina1.json?.paginacao?.total === totalAbertosFixture
      && fretesPagina1.json?.paginacao?.temMais === (totalAbertosFixture > 1));
  t("cinco páginas de fretes não repetem registros e terminam corretamente",
    fretesPagina2.status === 200 && fretesPagina2.json?.fretes?.length === 1
      && fretesPagina3.status === 200 && fretesPagina3.json?.fretes?.length === 1
      && fretesPagina4.status === 200 && fretesPagina4.json?.fretes?.length === 1
      && fretesPagina4.json?.paginacao?.temMais === (totalAbertosFixture > 4)
      && fretesPagina5.status === 200 && fretesPagina5.json?.fretes?.length === 1
      && fretesPagina5.json?.paginacao?.temMais === false
      && idsFretes.length === totalAbertosFixture
      && new Set(idsFretes).size === idsFretes.length);
  const paginaTerceiro = await R("GET", "/transporte/fretes?limite=2&offset=0", { cookie: j3.cookie });
  t("paginação mantém filtro de visibilidade e total por participante",
    paginaTerceiro.status === 200
      && paginaTerceiro.json?.fretes?.length === Math.min(2, totalAbertosFixture)
      && paginaTerceiro.json?.paginacao?.total === totalAbertosFixture
      && paginaTerceiro.json?.fretes?.every((frete) => frete.status === "aberta"));
  const limiteFretesInvalido = await R("GET", "/transporte/fretes?limite=51", { cookie: mestre });
  const offsetFretesInvalido = await R("GET", "/transporte/fretes?limite=2&offset=100001", { cookie: mestre });
  t("paginação rejeita limite e offset acima do máximo", limiteFretesInvalido.status === 400
    && offsetFretesInvalido.status === 400);


  sec("D — aceite frete: régua F9g-2 (titularidade+veículo+ocupação)");
  // self_frete: contratante j1 tenta aceitar o próprio → 409
  r = await R("POST", `/transporte/fretes/${fr1}/aceitar`, { cookie: j1.cookie, body: {} });
  t("self_frete → 409", r.status === 409, `${r.status} ${JSON.stringify(r.json)}`);
  // j2 aceita fr1 com veículo próprio → aceita
  r = await R("POST", `/transporte/fretes/${fr1}/aceitar`, { cookie: j2.cookie, body: { veiculo_id: veic2 } });
  t("motorista j2 aceita c/ veículo → 200", r.status === 200 && r.json?.frete?.status === "aceita", `${r.status} ${JSON.stringify(r.json).slice(0, 250)}`);
  t("driver = char2", r.json?.frete?.driverCharacterId === char2);
  // fr2 já existe → j2 ocupado (fr1 ativa)
  r = await R("POST", `/transporte/fretes/${fr2}/aceitar`, { cookie: j2.cookie, body: { veiculo_id: veic2 } });
  t("motorista ocupado → 409", r.status === 409, `${r.status} ${JSON.stringify(r.json)}`);
  // j3 (livre) com veículo inexistente → 422
  r = await R("POST", `/transporte/fretes/${fr2}/aceitar`, { cookie: j3.cookie, body: { veiculo_id: "veic-fake" } });
  t("veículo inexistente → 422", r.status === 422, `${r.status} ${JSON.stringify(r.json)}`);
  // j3 aceita fr2 com veículo próprio + requestId → idempotente
  r = await R("POST", `/transporte/fretes/${fr2}/aceitar`, { cookie: j3.cookie, body: { veiculo_id: veic3, requestId: "ct2-ace-2" } });
  t("motorista j3 aceita fr2 → 200", r.status === 200 && r.json?.frete?.status === "aceita", `${r.status}`);
  r = await R("POST", `/transporte/fretes/${fr2}/aceitar`, { cookie: j3.cookie, body: { veiculo_id: veic3, requestId: "ct2-ace-2" } });
  t("replay aceite → replay", r.status === 200 && r.json?.replay === true, `${r.status}`);
  // aceite divergente no mesmo requestId → 409
  r = await R("POST", `/transporte/fretes/${fr2}/aceitar`, { cookie: j3.cookie, body: { veiculo_id: "outro", requestId: "ct2-ace-2" } });
  t("aceite divergente → 409", r.status === 409, `${r.status}`);
  // fr3: mestre aceita → pool NPC frota
  r = await R("POST", `/transporte/fretes/${fr3}/aceitar`, { cookie: mestre, body: {} });
  t("mestre aceita → pool NPC", r.status === 200 && r.json?.frete?.driverCharacterId === npcMotId, `${r.status} ${JSON.stringify(r.json).slice(0, 250)}`);
  // fr4: mestre designa char3 (não-NPC) → 422
  r = await R("POST", `/transporte/fretes/${fr4}/aceitar`, { cookie: mestre, body: { motorista_character_id: char3 } });
  t("motorista não-NPC → 422", r.status === 422, `${r.status}`);

  sec("E — iniciar/entregar/cancelar + pagamento");
  // j2 inicia fr1 → em_transito
  r = await R("POST", `/transporte/fretes/${fr1}/iniciar`, { cookie: j2.cookie, body: {} });
  t("iniciar fr1 → em_transito", r.status === 200 && r.json?.frete?.status === "em_transito", `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  t("fim_previsto estimado", r.json?.frete?.fimPrevistoMundoMs > r.json?.frete?.inicioMundoMs);
  // contratante NÃO pode entregar (só motorista/mestre)
  r = await R("POST", `/transporte/fretes/${fr1}/entregar`, { cookie: j1.cookie, body: {} });
  t("contratante entrega → 403", r.status === 403, `${r.status}`);
  // terceiro iniciar frPub (ainda aberta, sem driver) → 403
  r = await R("POST", `/transporte/fretes/${frPub}/iniciar`, { cookie: j3.cookie, body: {} });
  t("terceiro iniciar frPub → 403", r.status === 403, `${r.status}`);
  // j2 entrega fr1 → pagamento contratante→motorista
  const conta1AntesEntrega = sql1("select balance_cents from financial_accounts where id=?", conta1)?.balance_cents;
  const conta2AntesEntrega = sql1("select balance_cents from financial_accounts where id=?", conta2)?.balance_cents;
  r = await R("POST", `/transporte/fretes/${fr1}/entregar`, { cookie: j2.cookie, body: {} });
  t("entregar fr1 → 200", r.status === 200 && r.json?.frete?.status === "entregue", `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const conta1DepoisEntrega = sql1("select balance_cents from financial_accounts where id=?", conta1)?.balance_cents;
  const conta2DepoisEntrega = sql1("select balance_cents from financial_accounts where id=?", conta2)?.balance_cents;
  t("contratante debitado 30000", conta1DepoisEntrega === conta1AntesEntrega - 30000, `${conta1AntesEntrega}→${conta1DepoisEntrega}`);
  t("motorista creditado 30000", conta2DepoisEntrega === conta2AntesEntrega + 30000, `${conta2AntesEntrega}→${conta2DepoisEntrega}`);

  // GET /fretes: a mesma carga entregue deve aparecer apenas para
  // contratante, motorista e Mestre; o terceiro não pode vê-la.
  const fretesEntreguesContratante = await R("GET", "/transporte/fretes?status=entregue", { cookie: j1.cookie });
  const fretesEntreguesMotorista = await R("GET", "/transporte/fretes?status=entregue", { cookie: j2.cookie });
  const fretesEntreguesTerceiro = await R("GET", "/transporte/fretes?status=entregue", { cookie: j3.cookie });
  const fretesEntreguesMestre = await R("GET", "/transporte/fretes?status=entregue", { cookie: mestre });
  t("contratante vê frete entregue no histórico",
    fretesEntreguesContratante.status === 200 && fretesEntreguesContratante.json?.fretes?.some((f) => f.id === fr1));
  t("motorista vê frete entregue no histórico",
    fretesEntreguesMotorista.status === 200 && fretesEntreguesMotorista.json?.fretes?.some((f) => f.id === fr1));
  t("terceiro não vê frete fechado de outros participantes",
    fretesEntreguesTerceiro.status === 200 && !fretesEntreguesTerceiro.json?.fretes?.some((f) => f.id === fr1));
  t("EXISTS de contratante e motorista respeitam também a campanha do vínculo",
    transporteRouteSrc.includes("AND membro_contratante.campaign_id = ${campaignId}")
      && transporteRouteSrc.includes("AND membro_motorista.campaign_id = ${campaignId}"));
  t("Mestre conserva acesso ao histórico integral de fretes",
    fretesEntreguesMestre.status === 200 && fretesEntreguesMestre.json?.fretes?.some((f) => f.id === fr1));

  const pernas = sql("select kind, amount_cents from money_transactions where campaign_id=? and kind='frete' order by created_at", campId);
  const valores = pernas.map((x) => x.amount_cents).sort((a, b) => a - b);
  t("pernas frete registradas", pernas.length === 2 && valores[0] === -30000 && valores[1] === 30000, JSON.stringify(pernas));
  r = await R("POST", `/transporte/fretes/${fr1}/entregar`, { cookie: j2.cookie, body: {} });
  t("re-entregar → 409", r.status === 409, `${r.status}`);
  // cancelar: fr2 aceita por j3 — contratante j1 cancela
  r = await R("POST", `/transporte/fretes/${fr2}/cancelar`, { cookie: j1.cookie, body: { motivo: "desisti" } });
  t("contratante cancela fr2 → 200", r.status === 200 && r.json?.frete?.status === "cancelada", `${r.status}`);
  // j3 (não envolvido em fr3/frPub) tenta cancelar → 403
  r = await R("POST", `/transporte/fretes/${fr3}/cancelar`, { cookie: j3.cookie, body: {} });
  t("terceiro cancela fr3 → 403", r.status === 403, `${r.status}`);
  r = await R("POST", `/transporte/fretes/${fr3}/cancelar`, { cookie: mestre, body: {} });
  t("mestre cancela fr3 → 200", r.status === 200 && r.json?.frete?.status === "cancelada", `${r.status}`);
  r = await R("POST", `/transporte/fretes/${fr1}/cancelar`, { cookie: mestre, body: {} });
  t("cancelar entregue → 409", r.status === 409, `${r.status}`);

  sec("F — entrega materializada no relógio + fail-soft");
  // frPub: mestre inicia? precisa de motorista — frPub ainda aberta; mestre aceita (pool NPC — npcMotId agora livre? fr3 cancelada → npc livre)
  r = await R("POST", `/transporte/fretes/${frPub}/aceitar`, { cookie: mestre, body: {} });
  t("mestre aceita frPub → NPC", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  r = await R("POST", `/transporte/fretes/${frPub}/iniciar`, { cookie: mestre, body: {} });
  t("iniciar frPub → em_transito", r.status === 200 && r.json?.frete?.status === "em_transito", `${r.status}`);
  const fimPrevisto = r.json?.frete?.fimPrevistoMundoMs;
  // avança além do previsto
  await R("POST", "/relogio/avancar", { cookie: mestre, body: { tipo: "periodo", periodo: { horas: 3 }, comandoId: "ct2-av-1" } });
  const frPubRow = sql1("select status, ended_mundo_ms from freight_jobs where id=?", frPub);
  t("relógio entregou frPub", frPubRow?.status === "entregue", frPubRow?.status);
  // carga pública → sem pernas de pagamento
  const pernasPub = sql("select count(*) n from money_transactions where campaign_id=? and kind='frete'", campId)[0].n;
  t("carga pública sem pagamento (só 2 pernas do fr1)", pernasPub === 2, `n=${pernasPub}`);
  // fail-soft: contratante sem saldo → entregar manual 422 / hook marca pendente
  r = await R("POST", "/transporte/fretes", { cookie: j1.cookie, body: {
    origem_place_id: origemId, destino_place_id: destinoId, carga_tipo: "mercadoria",
    recompensa_cents: 999999999, requestId: "ct2-fr-pobre",
  } });
  // aceite vai falhar saldo_insuficiente já na verificação
  const frPobre = r.json?.frete?.id;
  r = await R("POST", `/transporte/fretes/${frPobre}/aceitar`, { cookie: j2.cookie, body: { veiculo_id: veic2 } });
  t("aceite c/ saldo insuficiente → 422", r.status === 422, `${r.status} ${JSON.stringify(r.json)}`);

  sec("G — eventos transporte.* públicos");
  const evs = sql("select acao, entidade from civil_registry_events where campaign_id=? and acao like 'transporte.%'", campId);
  t("eventos transporte registrados", evs.length >= 5, `n=${evs.length}`);
  t("evento rota usa entidade transit_route", evs.some((e) => e.acao === "transporte.rota" && e.entidade === "transit_route"));
  t("evento frete usa entidade freight_job", evs.some((e) => e.entidade === "freight_job"));
  // sanitização: sem valores no depois
  const depoisJson = JSON.stringify(sql("select depois from civil_registry_events where campaign_id=? and acao like 'transporte.%'", campId));
  t("depois sanitizado (sem recompensa)", !depoisJson.includes("30000") && !depoisJson.includes("recompensa"), depoisJson.slice(0, 300));

} finally {
  await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas`);
process.exit(fail ? 1 : 0);
