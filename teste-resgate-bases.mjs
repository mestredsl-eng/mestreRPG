// RESGATE-2: bases de bombeiros, quadro de equipe, escalas e integridade.
// Integração HTTP usando banco SQLite descartável; não toca no banco de campanha.
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (nome, ok, extra = "") => {
  if (ok) { pass++; console.log("  ok", nome); }
  else { fail++; console.log("  FALHOU", nome, extra); }
};
const DIR = dirTeste("resgate-2-bases");
const BANCO = DIR + "/teste.db";
const PORTA = await portaLivre();
const BASE = "http://localhost:" + PORTA;
let proc;

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: DIR + "/arq", backups: DIR + "/bks" });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, { jogadores: { j1: "resgate_jogador" } });
  const campId = c.campId;
  const cookieMestre = c.cookieMestre;
  const membMestre = c.membMestre;
  const jogador = c.jogadores.j1;
  await ativarMundoVivo(BASE, cookieMestre, campId);
  const R = (method, path, options = {}) =>
    req(BASE, method, "/campaigns/" + campId + path, options);
  const sql = (query, ...args) => {
    const db = abrirDb(BANCO);
    try { return db.prepare(query).all(...args); } finally { db.close(); }
  };
  const exec = (query, ...args) => {
    const db = abrirDb(BANCO);
    try { return db.prepare(query).run(...args); } finally { db.close(); }
  };

  console.log("\n== setup sintético: território, lugares e empresa bombeiros ==");
  const territorio = await R("POST", "/territorios", {
    cookie: cookieMestre,
    body: { nome: "Distrito de Teste", slug: "distrito-resgate-2" },
  });
  const territoryId = territorio.json?.territorio?.id;
  t("território de teste criado", territorio.status === 201 && !!territoryId, JSON.stringify(territorio.json));

  const lugarA = await R("POST", "/lugares", {
    cookie: cookieMestre,
    body: { nome: "Base A", tipo: "instalacao_publica", territoryId },
  });
  const placeA = lugarA.json?.lugar?.id;
  t("lugar preexistente criado sem coordenadas fictícias", lugarA.status === 201 && !!placeA &&
    lugarA.json?.lugar?.posX == null && lugarA.json?.lugar?.posY == null, JSON.stringify(lugarA.json));

  const lugarB = await R("POST", "/lugares", {
    cookie: cookieMestre,
    body: { nome: "Base B", tipo: "instalacao_publica", territoryId },
  });
  const placeB = lugarB.json?.lugar?.id;
  t("segundo lugar preexistente criado", lugarB.status === 201 && !!placeB, JSON.stringify(lugarB.json));

  const empresa = await R("POST", "/companies", {
    cookie: cookieMestre,
    body: { name: "Corpo de Bombeiros de Teste", category: "bombeiros", data: { app_bombeiros: true } },
  });
  const companyId = empresa.json?.id;
  t("empresa bombeiros criada explicitamente pelo Mestre", empresa.status === 201 && !!companyId, JSON.stringify(empresa.json));

  const bombeiroNpc = c.novoPersonagem(membMestre, "Bombeiro NPC");
  exec("update characters set is_npc=1 where id=?", bombeiroNpc);
  const admissao = await R("POST", "/companies/" + companyId + "/employees", {
    cookie: cookieMestre,
    body: { characterId: bombeiroNpc, cargo: "bombeiro" },
  });
  const employmentId = admissao.json?.id;
  t("NPC admitido como bombeiro na empresa da campanha", admissao.status === 201 && !!employmentId, JSON.stringify(admissao.json));

  console.log("\n== bases: autenticação, place existente, território e idempotência ==");
  let r = await R("GET", "/resgate/bases", { cookie: jogador.cookie });
  t("jogador não lê quadro administrativo (403)", r.status === 403, String(r.status));

  r = await R("POST", "/resgate/bases", {
    cookie: cookieMestre,
    body: {
      nome: "Quartel A", placeId: placeA, companyId,
      coberturaTerritorios: [territoryId], requestId: "resgate2-base-a",
    },
  });
  const baseA = r.json?.baseId;
  t("Mestre cria base em lugar existente", r.status === 201 && !!baseA, String(r.status) + " " + JSON.stringify(r.json));

  const replay = await R("POST", "/resgate/bases", {
    cookie: cookieMestre,
    body: {
      nome: "Quartel A", placeId: placeA, companyId,
      coberturaTerritorios: [territoryId], requestId: "resgate2-base-a",
    },
  });
  t("retry idêntico de base não duplica", replay.status === 200 && replay.json?.replay === true &&
    replay.json?.baseId === baseA, JSON.stringify(replay.json));

  const divergente = await R("POST", "/resgate/bases", {
    cookie: cookieMestre,
    body: {
      nome: "Outro nome", placeId: placeA, companyId,
      coberturaTerritorios: [territoryId], requestId: "resgate2-base-a",
    },
  });
  t("requestId divergente é rejeitado", divergente.status === 409, JSON.stringify(divergente.json));

  const lugarFalso = await R("POST", "/resgate/bases", {
    cookie: cookieMestre,
    body: { nome: "Base falsa", placeId: "lugar-que-nao-existe" },
  });
  t("base não cria nem aceita lugar inventado", lugarFalso.status === 404, JSON.stringify(lugarFalso.json));

  const territorioFalso = await R("POST", "/resgate/bases", {
    cookie: cookieMestre,
    body: { nome: "Base inválida", placeId: placeB, coberturaTerritorios: ["territorio-falso"] },
  });
  t("cobertura só aceita territórios da campanha", territorioFalso.status === 422, JSON.stringify(territorioFalso.json));

  const duplicada = await R("POST", "/resgate/bases", {
    cookie: cookieMestre,
    body: { nome: "Base duplicada", placeId: placeA },
  });
  t("não cria segunda base ativa no mesmo lugar", duplicada.status === 409, JSON.stringify(duplicada.json));

  const criarB = await R("POST", "/resgate/bases", {
    cookie: cookieMestre,
    body: { nome: "Quartel B", placeId: placeB, companyId, coberturaTerritorios: [territoryId] },
  });
  const baseB = criarB.json?.baseId;
  t("segunda base em outro lugar existente", criarB.status === 201 && !!baseB, JSON.stringify(criarB.json));

  console.log("\n== quadro e escalas: NPC, emprego, qualificações e sobreposição ==");
  const escala = { diasSemana: [1, 2, 3], inicioMinuto: 480, fimMinuto: 960 };
  r = await R("POST", "/resgate/bases/" + baseA + "/equipe", {
    cookie: cookieMestre,
    body: {
      characterId: bombeiroNpc, employmentId, funcao: "bombeiro",
      qualificacoes: ["combate_estrutural", "primeiros_socorros"],
      escala, requestId: "resgate2-equipe-npc",
    },
  });
  const equipeId = r.json?.equipeId;
  t("NPC recebe função, qualificações e escala", r.status === 201 && !!equipeId, JSON.stringify(r.json));

  const replayEquipe = await R("POST", "/resgate/bases/" + baseA + "/equipe", {
    cookie: cookieMestre,
    body: {
      characterId: bombeiroNpc, employmentId, funcao: "bombeiro",
      qualificacoes: ["combate_estrutural", "primeiros_socorros"],
      escala, requestId: "resgate2-equipe-npc",
    },
  });
  t("retry idêntico de equipe não duplica", replayEquipe.status === 200 &&
    replayEquipe.json?.replay === true && replayEquipe.json?.equipeId === equipeId, JSON.stringify(replayEquipe.json));

  const duplicadaEquipe = await R("POST", "/resgate/bases/" + baseA + "/equipe", {
    cookie: cookieMestre,
    body: { characterId: bombeiroNpc, funcao: "motorista", qualificacoes: [], escala },
  });
  t("não duplica pessoa ativa na mesma base", duplicadaEquipe.status === 409, JSON.stringify(duplicadaEquipe.json));

  const overlap = await R("POST", "/resgate/bases/" + baseB + "/equipe", {
    cookie: cookieMestre,
    body: {
      characterId: bombeiroNpc, funcao: "motorista",
      qualificacoes: ["operacao_bomba"], escala,
    },
  });
  t("não escala a mesma pessoa em dois lugares no mesmo horário", overlap.status === 409 &&
    overlap.json?.erro === "escala_sobreposta", JSON.stringify(overlap.json));

  const turnoInvalido = await R("POST", "/resgate/bases/" + baseB + "/equipe", {
    cookie: cookieMestre,
    body: {
      characterId: bombeiroNpc, funcao: "motorista",
      qualificacoes: [], escala: { diasSemana: [1], inicioMinuto: 1200, fimMinuto: 300 },
    },
  });
  t("rejeita turno ambíguo que atravessa meia-noite", turnoInvalido.status === 400, JSON.stringify(turnoInvalido.json));

  const jogadorVoluntarioId = c.novoPersonagem(jogador.membershipId, "Jogador Voluntário");
  const jogadorComoEquipe = await R("POST", "/resgate/bases/" + baseB + "/equipe", {
    cookie: cookieMestre,
    body: {
      characterId: jogadorVoluntarioId,
      funcao: "socorrista", qualificacoes: ["primeiros_socorros"],
      escala: { diasSemana: [4], inicioMinuto: 480, fimMinuto: 720 },
    },
  });
  t("personagem jogador com membership ativo pode ser designado", jogadorComoEquipe.status === 201,
    JSON.stringify(jogadorComoEquipe.json));

  let lista = await R("GET", "/resgate/bases/" + baseA + "/equipe", { cookie: cookieMestre });
  t("Mestre consulta quadro de equipe", lista.status === 200 && lista.json?.equipe?.length === 1 &&
    lista.json.equipe[0]?.personagem?.isNpc === true, JSON.stringify(lista.json).slice(0, 240));

  console.log("\n== RESGATE-3: viaturas empresariais e recursos finitos ==");
  const agoraVeiculo = Date.now();
  const viaturaId = crypto.randomUUID();
  exec(
    "insert into vehicles (id,character_id,owner_type,owner_id,campaign_id,name,kind,condition,fuel,capacity,ownership,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    viaturaId, null, "empresa", companyId, campId, "AB-TESTE-01", "caminhao",
    "bom", "diesel", "500 L", "propriedade",
    JSON.stringify({ fuel_level: 100, fuel_tank: 200, estado: {} }),
    agoraVeiculo, agoraVeiculo,
  );
  const viaturaJogadorId = crypto.randomUUID();
  exec(
    "insert into vehicles (id,character_id,owner_type,owner_id,campaign_id,name,kind,condition,ownership,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)",
    viaturaJogadorId, jogadorVoluntarioId, "personagem", jogadorVoluntarioId,
    campId, "Carro do Jogador", "carro", "bom", "propriedade", "{}",
    agoraVeiculo, agoraVeiculo,
  );

  let rv = await R("POST", "/resgate/bases/" + baseB + "/viaturas", {
    cookie: cookieMestre,
    body: {
      vehicleId: viaturaId, funcao: "combate",
      qualificacoes: ["auto_bomba", "agua"], requestId: "resgate3-viatura-a",
    },
  });
  const vinculoViatura = rv.json?.viaturaId;
  t("Mestre vincula viatura empresarial existente", rv.status === 201 && !!vinculoViatura,
    JSON.stringify(rv.json));

  const veiculoJogador = await R("POST", "/resgate/bases/" + baseB + "/viaturas", {
    cookie: cookieMestre,
    body: { vehicleId: viaturaJogadorId, funcao: "apoio" },
  });
  t("veículo de personagem não pode virar viatura empresarial", veiculoJogador.status === 422,
    JSON.stringify(veiculoJogador.json));

  const duplaViatura = await R("POST", "/resgate/bases/" + baseA + "/viaturas", {
    cookie: cookieMestre,
    body: { vehicleId: viaturaId, funcao: "resgate" },
  });
  t("mesma viatura não pode ficar vinculada a duas bases", duplaViatura.status === 409,
    JSON.stringify(duplaViatura.json));

  let recursos = await R("POST", "/resgate/bases/" + baseB + "/recursos", {
    cookie: cookieMestre,
    body: {
      codigo: "agua", nome: "Água", unidade: "litro", quantidade: 500,
      motivo: "Estoque inicial de teste", requestId: "resgate3-entrada-agua",
    },
  });
  const stockBase = recursos.json?.recurso?.id;
  t("Mestre cadastra estoque real de água no quartel", recursos.status === 201 &&
    recursos.json?.recurso?.quantidade === 500 && !!stockBase, JSON.stringify(recursos.json));

  const replayEntrada = await R("POST", "/resgate/bases/" + baseB + "/recursos", {
    cookie: cookieMestre,
    body: {
      codigo: "agua", nome: "Água", unidade: "litro", quantidade: 500,
      motivo: "Estoque inicial de teste", requestId: "resgate3-entrada-agua",
    },
  });
  t("retry de reposição não duplica estoque", replayEntrada.status === 200 &&
    replayEntrada.json?.replay === true && replayEntrada.json?.recurso?.quantidade === 500,
    JSON.stringify(replayEntrada.json));

  const unidadeDivergente = await R("POST", "/resgate/bases/" + baseB + "/recursos", {
    cookie: cookieMestre,
    body: {
      codigo: "agua", nome: "Água", unidade: "kg", quantidade: 5,
      motivo: "Payload divergente para o mesmo código",
      requestId: "resgate3-agua-unidade",
    },
  });
  t("mesmo código não aceita unidade/nome incompatíveis", unidadeDivergente.status === 409,
    JSON.stringify(unidadeDivergente.json));

  let consumo = await R("POST", "/resgate/bases/" + baseB + "/recursos/" + stockBase + "/consumir", {
    cookie: cookieMestre,
    body: { quantidade: 125, motivo: "Treino controlado", requestId: "resgate3-consumo-agua" },
  });
  t("consumo reduz saldo e registra movimento", consumo.status === 200 &&
    consumo.json?.recurso?.quantidade === 375, JSON.stringify(consumo.json));

  const replayConsumo = await R("POST", "/resgate/bases/" + baseB + "/recursos/" + stockBase + "/consumir", {
    cookie: cookieMestre,
    body: { quantidade: 125, motivo: "Treino controlado", requestId: "resgate3-consumo-agua" },
  });
  t("retry de consumo não consome novamente", replayConsumo.status === 200 &&
    replayConsumo.json?.replay === true && replayConsumo.json?.recurso?.quantidade === 375,
    JSON.stringify(replayConsumo.json));

  const consumoExcessivo = await R("POST", "/resgate/bases/" + baseB + "/recursos/" + stockBase + "/consumir", {
    cookie: cookieMestre,
    body: { quantidade: 400, motivo: "Acima do disponível", requestId: "resgate3-consumo-excesso" },
  });
  t("consumo maior que o saldo é rejeitado sem estoque negativo", consumoExcessivo.status === 422,
    JSON.stringify(consumoExcessivo.json));

  const estoqueViatura = await R("POST", "/resgate/bases/" + baseB + "/recursos", {
    cookie: cookieMestre,
    body: {
      codigo: "agua", nome: "Água", unidade: "litro", quantidade: 50,
      vehicleId: viaturaId, motivo: "Carga de água na viatura",
      requestId: "resgate3-entrada-viatura",
    },
  });
  const stockViatura = estoqueViatura.json?.recurso?.id;
  t("Mestre pode alocar água à viatura vinculada", estoqueViatura.status === 201 &&
    estoqueViatura.json?.recurso?.vehicleId === viaturaId &&
    estoqueViatura.json?.recurso?.quantidade === 50, JSON.stringify(estoqueViatura.json));

  let transferencia = await R("POST", "/resgate/bases/" + baseB + "/recursos/" + stockBase + "/transferir", {
    cookie: cookieMestre,
    body: {
      quantidade: 30, destinoVehicleId: viaturaId, motivo: "Carregamento da viatura",
      requestId: "resgate3-transfer-01",
    },
  });
  t("transferência depósito→viatura debita e credita na mesma operação",
    transferencia.status === 201 &&
    transferencia.json?.origem?.quantidade === 345 &&
    transferencia.json?.destino?.quantidade === 80,
    JSON.stringify(transferencia.json));

  const replayTransferencia = await R("POST", "/resgate/bases/" + baseB + "/recursos/" + stockBase + "/transferir", {
    cookie: cookieMestre,
    body: {
      quantidade: 30, destinoVehicleId: viaturaId, motivo: "Carregamento da viatura",
      requestId: "resgate3-transfer-01",
    },
  });
  t("retry da transferência não duplica entrada ou saída",
    replayTransferencia.status === 200 && replayTransferencia.json?.replay === true &&
    replayTransferencia.json?.origem?.quantidade === 345 &&
    replayTransferencia.json?.destino?.quantidade === 80,
    JSON.stringify(replayTransferencia.json));

  consumo = await R("POST", "/resgate/bases/" + baseB + "/recursos/" + stockViatura + "/consumir", {
    cookie: cookieMestre,
    body: { quantidade: 10, motivo: "Consumo de operação", requestId: "resgate3-consumo-viatura" },
  });
  t("consumo de recurso embarcado requer viatura operacional", consumo.status === 200 &&
    consumo.json?.recurso?.quantidade === 70, JSON.stringify(consumo.json));

  const desvincularComEstoque = await R("PATCH", "/resgate/bases/" + baseB + "/viaturas/" + vinculoViatura, {
    cookie: cookieMestre, body: { status: "desvinculada" },
  });
  t("viatura com recursos não pode ser desvinculada sem reconciliação",
    desvincularComEstoque.status === 409, JSON.stringify(desvincularComEstoque.json));

  transferencia = await R("POST", "/resgate/bases/" + baseB + "/recursos/" + stockViatura + "/transferir", {
    cookie: cookieMestre,
    body: {
      quantidade: 70, motivo: "Retorno ao depósito",
      requestId: "resgate3-transfer-02",
    },
  });
  t("transferência viatura→depósito reconcilia estoque antes da baixa",
    transferencia.status === 201 &&
    transferencia.json?.origem?.quantidade === 0 &&
    transferencia.json?.destino?.quantidade === 415,
    JSON.stringify(transferencia.json));

  const desvincular = await R("PATCH", "/resgate/bases/" + baseB + "/viaturas/" + vinculoViatura, {
    cookie: cookieMestre, body: { status: "desvinculada" },
  });
  t("viatura sem estoque pode ser desvinculada com histórico preservado",
    desvincular.status === 200, JSON.stringify(desvincular.json));

  const listaViaturas = await R("GET", "/resgate/bases/" + baseB + "/viaturas", { cookie: cookieMestre });
  t("Mestre consulta frota e estado dos veículos", listaViaturas.status === 200 &&
    listaViaturas.json?.viaturas?.length === 1 &&
    listaViaturas.json.viaturas[0]?.status === "desvinculada",
    JSON.stringify(listaViaturas.json).slice(0, 300));

  const movimentos = await R("GET", "/resgate/bases/" + baseB + "/recursos/" + stockBase + "/movimentos?limite=100", {
    cookie: cookieMestre,
  });
  t("histórico append-only inclui entradas, consumo e transferências",
    movimentos.status === 200 && movimentos.json?.movimentos?.length === 4,
    JSON.stringify(movimentos.json).slice(0, 300));

  const limiteRuim = await R("GET", "/resgate/bases/" + baseB + "/recursos/" + stockBase + "/movimentos?limite=1.5", {
    cookie: cookieMestre,
  });
  t("histórico rejeita limite fracionário", limiteRuim.status === 400, JSON.stringify(limiteRuim.json));

  const recursosFinais = await R("GET", "/resgate/bases/" + baseB + "/recursos", { cookie: cookieMestre });
  const saldoFinalBase = recursosFinais.json?.recursos?.find((x) => x.id === stockBase)?.quantidade;
  const saldoFinalViatura = recursosFinais.json?.recursos?.find((x) => x.id === stockViatura)?.quantidade;
  t("saldo consolidado preserva 415 L no depósito e zero na viatura",
    recursosFinais.status === 200 && saldoFinalBase === 415 && saldoFinalViatura === 0,
    JSON.stringify(recursosFinais.json).slice(0, 320));

  console.log("\n== RESGATE-4: despacho de incêndio por guarnição, viatura, água e NAV ==");
  const escalaPlantao = {
    diasSemana: [1, 2, 3, 4, 5, 6, 7],
    inicioMinuto: 0,
    fimMinuto: 1440,
  };
  const chefeIncendio = c.novoPersonagem(membMestre, "Chefe de Guarnição Teste");
  const motoristaIncendio = c.novoPersonagem(membMestre, "Motorista de Guarnição Teste");
  exec("update characters set is_npc=1 where id in (?,?)", chefeIncendio, motoristaIncendio);

  const equipeChefe = await R("POST", "/resgate/bases/" + baseB + "/equipe", {
    cookie: cookieMestre,
    body: {
      characterId: chefeIncendio, funcao: "chefe_guarnicao",
      qualificacoes: ["combate_estrutural"], escala: escalaPlantao,
      requestId: "resgate4-chefe-incendio",
    },
  });
  t("designa chefe NPC qualificado para combate estrutural", equipeChefe.status === 201,
    JSON.stringify(equipeChefe.json));

  const equipeMotorista = await R("POST", "/resgate/bases/" + baseB + "/equipe", {
    cookie: cookieMestre,
    body: {
      characterId: motoristaIncendio, funcao: "motorista",
      qualificacoes: [], escala: escalaPlantao,
      requestId: "resgate4-motorista-incendio",
    },
  });
  t("designa motorista NPC em turno compatível", equipeMotorista.status === 201,
    JSON.stringify(equipeMotorista.json));

  const vinculoViaturaIncendio = await R("POST", "/resgate/bases/" + baseB + "/viaturas", {
    cookie: cookieMestre,
    body: {
      vehicleId: viaturaId, funcao: "combate",
      qualificacoes: ["auto_bomba"], requestId: "resgate4-viatura-incendio",
    },
  });
  const vinculoIncendioId = vinculoViaturaIncendio.json?.viaturaId;
  t("vincula viatura empresarial operacional à base", vinculoViaturaIncendio.status === 201 &&
    !!vinculoIncendioId, JSON.stringify(vinculoViaturaIncendio.json));

  const aguaEmbarcada = await R("POST", "/resgate/bases/" + baseB + "/recursos", {
    cookie: cookieMestre,
    body: {
      codigo: "agua", nome: "Água", unidade: "litro", quantidade: 10,
      vehicleId: viaturaId, motivo: "Carga sintética para homologação",
      requestId: "resgate4-agua-embarque",
    },
  });
  const stockAguaIncendio = aguaEmbarcada.json?.recurso?.id;
  t("viatura possui água embarcada em estoque físico", aguaEmbarcada.status === 201 &&
    aguaEmbarcada.json?.recurso?.quantidade === 10 && !!stockAguaIncendio,
    JSON.stringify(aguaEmbarcada.json));

  const rotaFisicaId = crypto.randomUUID();
  const agoraRota = Date.now();
  exec(
    "insert into world_routes (id,campaign_id,origem_place_id,destino_place_id,tipo,sentido,acesso,visibilidade,geometria,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)",
    rotaFisicaId, campId, placeB, placeA, "rua", "bidirecional", "livre",
    "publica", "[]", 0, agoraRota, agoraRota,
  );
  t("grafo físico contém conexão real entre base e ocorrência",
    sql1("select id from world_routes where id=? and campaign_id=?", rotaFisicaId, campId)?.id === rotaFisicaId);

  const lugarC = await R("POST", "/lugares", {
    cookie: cookieMestre,
    body: { nome: "Local sem perfil de fogo", tipo: "instalacao_publica", territoryId },
  });
  const placeC = lugarC.json?.lugar?.id;
  const rotaSemPerfilId = crypto.randomUUID();
  exec(
    "insert into world_routes (id,campaign_id,origem_place_id,destino_place_id,tipo,sentido,acesso,visibilidade,geometria,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)",
    rotaSemPerfilId, campId, placeA, placeC, "rua", "bidirecional", "livre",
    "publica", "[]", 0, agoraRota, agoraRota,
  );
  t("local adicional e rota física existem, mas ainda sem perfil de transmissão",
    lugarC.status === 201 && !!placeC &&
    sql1("select id from world_routes where id=? and campaign_id=?", rotaSemPerfilId, campId)?.id === rotaSemPerfilId);
  const rotaBaseCId = crypto.randomUUID();
  exec(
    "insert into world_routes (id,campaign_id,origem_place_id,destino_place_id,tipo,sentido,acesso,visibilidade,geometria,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)",
    rotaBaseCId, campId, placeB, placeC, "rua", "bidirecional", "livre",
    "publica", "[]", 0, agoraRota, agoraRota,
  );
  t("segunda rota cadastra caminho físico para FIFO da outra ocorrência",
    sql1("select id from world_routes where id=? and campaign_id=?", rotaBaseCId, campId)?.id === rotaBaseCId);

  const perfilA = await R("PUT", "/resgate/lugares/" + placeA + "/perfil-incendio", {
    cookie: cookieMestre,
    body: {
      cargaCombustivel: 100, resistenciaIgnicao: 0,
      geracaoFumaca: 5, geracaoCalor: 5, geracaoGases: 5,
    },
  });
  t("Mestre cadastra combustível e geração de riscos no local de origem",
    perfilA.status === 200 && perfilA.json?.perfil?.cargaCombustivel === 100,
    JSON.stringify(perfilA.json));

  const perfilB = await R("PUT", "/resgate/lugares/" + placeB + "/perfil-incendio", {
    cookie: cookieMestre,
    body: {
      cargaCombustivel: 100, resistenciaIgnicao: 0,
      geracaoFumaca: 3, geracaoCalor: 3, geracaoGases: 3,
    },
  });
  t("Mestre cadastra combustível e resistência no lugar conectado",
    perfilB.status === 200 && perfilB.json?.perfil?.resistenciaIgnicao === 0,
    JSON.stringify(perfilB.json));

  const perfilRota = await R("PUT", "/resgate/rotas/" + rotaFisicaId + "/perfil-incendio", {
    cookie: cookieMestre,
    body: {
      propagacaoFogo: 100, propagacaoFumaca: 100,
      propagacaoCalor: 100, propagacaoGases: 100,
    },
  });
  t("Mestre autoriza transmissibilidade separada para cada risco na rota",
    perfilRota.status === 200 && perfilRota.json?.perfil?.propagacaoFogo === 100,
    JSON.stringify(perfilRota.json));

  const rotaInexistente = await R("PUT", "/resgate/rotas/rota-ficticia/perfil-incendio", {
    cookie: cookieMestre,
    body: {
      propagacaoFogo: 100, propagacaoFumaca: 100,
      propagacaoCalor: 100, propagacaoGases: 100,
    },
  });
  t("perfil não cria nem aceita conexão física inexistente", rotaInexistente.status === 404,
    JSON.stringify(rotaInexistente.json));

  const incendio1 = await R("POST", "/emergencias", {
    cookie: cookieMestre,
    body: {
      tipo: "incendio", characterId: jogadorVoluntarioId, placeId: placeA,
      descricao: "Foco de incêndio sintético para homologação",
      requestId: "resgate4-incendio-01",
    },
  });
  const callIncendio1 = incendio1.json?.chamada?.id;
  t("chamado de incêndio despacha guarnição especializada", incendio1.status === 201 &&
    incendio1.json?.chamada?.status === "despachado" &&
    incendio1.json?.chamada?.despachadoParaId === chefeIncendio,
    JSON.stringify(incendio1.json).slice(0, 400));

  const despacho1 = callIncendio1
    ? sql1("select * from fire_dispatches where campaign_id=? and emergency_call_id=?", campId, callIncendio1)
    : null;
  const incidenteFisico1 = callIncendio1
    ? sql1("select * from fire_incidents where campaign_id=? and emergency_call_id=?", campId, callIncendio1)
    : null;
  t("chamado cria uma única ocorrência física com foco inicial mínimo",
    !!incidenteFisico1 && incidenteFisico1.status === "ativo" && incidenteFisico1.intensidade === 1 &&
    JSON.parse(incidenteFisico1.data).causa === "desconhecida",
    JSON.stringify(incidenteFisico1).slice(0, 300));
  const ajustarIntensidade = await R("PATCH",
    "/resgate/incendios/" + incidenteFisico1?.id + "/intensidade", {
      cookie: cookieMestre,
      body: { intensidade: 3, motivo: "Classificação do Mestre na homologação" },
    });
  t("Mestre ajusta intensidade com registro de motivo",
    ajustarIntensidade.status === 200 &&
    sql1("select intensidade from fire_incidents where id=?", incidenteFisico1?.id)?.intensidade === 3,
    JSON.stringify(ajustarIntensidade));
  t("despacho persiste base, viatura, água e snapshot da rota",
    !!despacho1 && despacho1.stationVehicleId === vinculoIncendioId &&
    despacho1.waterStockId === stockAguaIncendio &&
    JSON.parse(despacho1.routeIds).includes(rotaFisicaId),
    JSON.stringify(despacho1).slice(0, 400));

  const reservas1 = sql(
    "select * from fire_dispatch_crew where campaign_id=? and dispatch_id=? and status='reservado'",
    campId, despacho1?.id,
  );
  t("despacho reserva chefe e motorista sem duplicá-los", reservas1.length === 2 &&
    reservas1.some((x) => x.characterId === chefeIncendio) &&
    reservas1.some((x) => x.characterId === motoristaIncendio));

  const relatoDuplicado = await R("POST", "/emergencias", {
    cookie: cookieMestre,
    body: {
      tipo: "incendio", characterId: jogadorVoluntarioId, placeId: placeA,
      descricao: "Outra testemunha relata o mesmo foco",
      requestId: "resgate4-relato-duplicado",
    },
  });
  const relatoId = relatoDuplicado.json?.chamada?.id;
  const relatoData = relatoId
    ? sql1("select data from emergency_calls where id=?", relatoId)
    : null;
  t("duas testemunhas no mesmo local são associadas a uma ocorrência física",
    relatoDuplicado.status === 201 && !!relatoData &&
    JSON.parse(relatoData.data).fire_incident_id === incidenteFisico1.id,
    JSON.stringify(relatoDuplicado.json).slice(0, 240));
  const cancelarRelato = await R("POST", "/emergencias/" + relatoId + "/cancelar", {
    cookie: cookieMestre,
    body: { requestId: "resgate4-cancelar-relato", motivo: "Relato duplicado de homologação" },
  });
  t("relato duplicado pode ser encerrado sem liberar a guarnição principal",
    cancelarRelato.status === 200 && cancelarRelato.json?.chamada?.status === "cancelado");

  const incendio2 = await R("POST", "/emergencias", {
    cookie: cookieMestre,
    body: {
      tipo: "incendio", characterId: jogadorVoluntarioId, placeId: placeC,
      descricao: "Segundo chamado concorrente em outro lugar físico",
      requestId: "resgate4-incendio-02",
    },
  });
  const callIncendio2 = incendio2.json?.chamada?.id;
  t("segundo incêndio aguarda enquanto equipe e viatura estão reservadas",
    incendio2.status === 201 && incendio2.json?.chamada?.status === "aberto" &&
    !incendio2.json?.chamada?.despachadoParaId,
    JSON.stringify(incendio2.json).slice(0, 300));
  const call2Data = callIncendio2
    ? sql1("select data from emergency_calls where id=?", callIncendio2)
    : null;
  t("chamado em outro lugar mantém ocorrência física independente",
    !!incidenteFisico1 && !!call2Data &&
    JSON.parse(call2Data.data).fire_incident_id !== incidenteFisico1.id,
    JSON.stringify(call2Data));

  const consumoDuranteDespacho = await R("POST",
    "/resgate/bases/" + baseB + "/recursos/" + stockAguaIncendio + "/consumir", {
      cookie: cookieMestre,
      body: { quantidade: 1, motivo: "Tentativa fora da operação", requestId: "resgate4-agua-bloqueio" },
    });
  t("estoque embarcado fica protegido contra consumo externo durante despacho",
    consumoDuranteDespacho.status === 409, JSON.stringify(consumoDuranteDespacho.json));

  const transferenciaDuranteDespacho = await R("POST",
    "/resgate/bases/" + baseB + "/recursos/" + stockAguaIncendio + "/transferir", {
      cookie: cookieMestre,
      body: { quantidade: 1, motivo: "Tentativa de retirada externa", requestId: "resgate4-transfer-bloqueio" },
    });
  t("estoque da viatura não pode ser transferido durante despacho",
    transferenciaDuranteDespacho.status === 409, JSON.stringify(transferenciaDuranteDespacho.json));

  const equipeEmOperacao = await R("PATCH",
    "/resgate/bases/" + baseB + "/equipe/" + equipeChefe.json?.equipeId, {
      cookie: cookieMestre, body: { status: "afastado" },
    });
  t("não afasta integrante enquanto está reservado no despacho", equipeEmOperacao.status === 409,
    JSON.stringify(equipeEmOperacao.json));

  const viaturaEmOperacao = await R("PATCH",
    "/resgate/bases/" + baseB + "/viaturas/" + vinculoIncendioId, {
      cookie: cookieMestre, body: { status: "manutencao" },
    });
  t("não altera viatura enquanto está em operação", viaturaEmOperacao.status === 409,
    JSON.stringify(viaturaEmOperacao.json));

  const baseEmOperacao = await R("PATCH", "/resgate/bases/" + baseB, {
    cookie: cookieMestre, body: { status: "extinto" },
  });
  t("não extingue base com operação de incêndio em andamento", baseEmOperacao.status === 409,
    JSON.stringify(baseEmOperacao.json));

  const chegada = await R("POST", "/emergencias/" + callIncendio1 + "/chegada", {
    cookie: cookieMestre,
    body: { requestId: "resgate4-chegada-01", motivo: "Chegada confirmada pelo Mestre" },
  });
  t("Mestre confirma chegada e muda chamado para em_campo",
    chegada.status === 200 && chegada.json?.chamada?.status === "em_campo",
    JSON.stringify(chegada.json).slice(0, 300));

  const operacaoSemQualificacao = await R("POST",
    "/resgate/incendios/" + incidenteFisico1.id + "/operacoes", {
      cookie: cookieMestre,
      body: {
        dispatchId: despacho1.id, acao: "resfriar", resultado: "sucesso",
        motivo: "Teste de requisito de operador de bomba",
        waterLitros: 1, requestId: "resgate6-sem-operacao-bomba",
      },
    });
  t("resfriamento exige todas as qualificações obrigatórias da ação",
    operacaoSemQualificacao.status === 422 &&
    sql1("select quantidade from fire_station_stocks where id=?", stockAguaIncendio)?.quantidade === 10,
    JSON.stringify(operacaoSemQualificacao.json));

  const operacaoExcessoAgua = await R("POST",
    "/resgate/incendios/" + incidenteFisico1.id + "/operacoes", {
      cookie: cookieMestre,
      body: {
        dispatchId: despacho1.id, acao: "conter", resultado: "sucesso",
        motivo: "Tentativa de consumir acima da água embarcada",
        waterLitros: 11, requestId: "resgate6-agua-excesso",
      },
    });
  t("operação não consome além da água embarcada",
    operacaoExcessoAgua.status === 422 &&
    sql1("select quantidade from fire_station_stocks where id=?", stockAguaIncendio)?.quantidade === 10,
    JSON.stringify(operacaoExcessoAgua.json));

  const operacaoConter = await R("POST",
    "/resgate/incendios/" + incidenteFisico1.id + "/operacoes", {
      cookie: cookieMestre,
      body: {
        dispatchId: despacho1.id, acao: "conter", resultado: "sucesso",
        motivo: "Guarnição aplicou água e conteve o foco",
        waterLitros: 3, requestId: "resgate6-conter-01",
      },
    });
  const saldoAposConter = sql1(
    "select quantidade from fire_station_stocks where id=?", stockAguaIncendio,
  )?.quantidade;
  const incidenteAposConter = sql1(
    "select status from fire_incidents where id=?", incidenteFisico1.id,
  );
  t("ação de contenção consome água e altera estado da ocorrência",
    operacaoConter.status === 201 &&
    operacaoConter.json?.operacao?.acao === "conter" &&
    saldoAposConter === 7 && incidenteAposConter?.status === "contido",
    JSON.stringify({ operacao: operacaoConter.json, saldo: saldoAposConter, incidente: incidenteAposConter }));

  const replayConter = await R("POST",
    "/resgate/incendios/" + incidenteFisico1.id + "/operacoes", {
      cookie: cookieMestre,
      body: {
        dispatchId: despacho1.id, acao: "conter", resultado: "sucesso",
        motivo: "Guarnição aplicou água e conteve o foco",
        waterLitros: 3, requestId: "resgate6-conter-01",
      },
    });
  t("retry da mesma operação não duplica consumo nem registro",
    replayConter.status === 200 && replayConter.json?.replay === true &&
    sql1("select quantidade from fire_station_stocks where id=?", stockAguaIncendio)?.quantidade === 7 &&
    sql1("select count(*) n from fire_operations where request_id='resgate6-conter-01'")?.n === 1,
    JSON.stringify(replayConter.json));
  const movimentoAgua = sql1(
    "select tipo,quantidade,saldo_antes,saldo_depois from fire_station_resource_movements where request_id=?",
    "fire-operation:resgate6-conter-01",
  );
  t("ledger registra consumo interno com saldo anterior e posterior",
    movimentoAgua?.tipo === "consumo" && movimentoAgua?.quantidade === 3 &&
    movimentoAgua?.saldo_antes === 10 && movimentoAgua?.saldo_depois === 7,
    JSON.stringify(movimentoAgua));

  const operacoesRegistradas = await R("GET",
    "/resgate/incendios/" + incidenteFisico1.id + "/operacoes", { cookie: cookieMestre });
  t("Mestre consulta histórico das ações e resultados",
    operacoesRegistradas.status === 200 &&
    operacoesRegistradas.json?.operacoes?.length === 2,
    JSON.stringify(operacoesRegistradas.json).slice(0, 300));



  const avancoIncendio = await R("POST", "/relogio/avancar", {
    cookie: cookieMestre,
    body: { tipo: "periodo", periodo: { horas: 4 }, comandoId: "resgate4-avanco-sem-resolucao" },
  });
  const depoisAvancoIncendio = sql1("select status from emergency_calls where id=?", callIncendio1);
  t("incêndio não é resolvido automaticamente por três ticks genéricos",
    avancoIncendio.status === 200 && depoisAvancoIncendio?.status === "em_campo",
    JSON.stringify({ avanco: avancoIncendio.status, chamada: depoisAvancoIncendio }));
  const riscosOrigem = incidenteFisico1
    ? sql("select tipo,nivel from fire_hazards where campaign_id=? and fire_incident_id=? and place_id=?",
      campId, incidenteFisico1.id, placeA)
    : [];
  const riscosDestino = incidenteFisico1
    ? sql("select tipo,nivel from fire_hazards where campaign_id=? and fire_incident_id=? and place_id=?",
      campId, incidenteFisico1.id, placeB)
    : [];
  t("relógio gera fogo, fumaça, calor e gases conforme perfil cadastrado",
    ["fogo", "fumaca", "calor", "gases"].every((tipo) => riscosOrigem.some((r) => r.tipo === tipo)));
  t("fogo e riscos ambientais propagam apenas pela rota explicitamente configurada",
    ["fogo", "fumaca", "calor", "gases"].every((tipo) => riscosDestino.some((r) => r.tipo === tipo)),
    JSON.stringify(riscosDestino));
  const riscosSemPerfil = incidenteFisico1
    ? sql("select tipo from fire_hazards where campaign_id=? and fire_incident_id=? and place_id=?",
      campId, incidenteFisico1.id, placeC)
    : [];
  t("rota sem perfil não propaga nenhum risco para o local conectado",
    riscosSemPerfil.length === 0, JSON.stringify(riscosSemPerfil));

  const operacaoRescaldo = await R("POST",
    "/resgate/incendios/" + incidenteFisico1.id + "/operacoes", {
      cookie: cookieMestre,
      body: {
        dispatchId: despacho1.id, acao: "rescaldo", resultado: "sucesso",
        motivo: "Rescaldo após contenção, com guarnição ainda no local",
        waterLitros: 2, requestId: "resgate6-rescaldo-01",
      },
    });
  const saldoAposRescaldo = sql1(
    "select quantidade from fire_station_stocks where id=?", stockAguaIncendio,
  )?.quantidade;
  const estadoAposRescaldo = sql1(
    "select status,fim_mundo_ms from fire_incidents where id=?", incidenteFisico1.id,
  );
  t("rescaldo exige contenção, consome água e extingue a ocorrência",
    operacaoRescaldo.status === 201 &&
    operacaoRescaldo.json?.operacao?.acao === "rescaldo" &&
    saldoAposRescaldo === 5 && estadoAposRescaldo?.status === "extinto" &&
    estadoAposRescaldo?.fim_mundo_ms != null,
    JSON.stringify({ operacao: operacaoRescaldo.json, saldo: saldoAposRescaldo, estado: estadoAposRescaldo }));
  t("rescaldo remove focos de chama e preserva riscos residuais para leitura",
    sql1("select count(*) n from fire_hazards where fire_incident_id=? and tipo='fogo'", incidenteFisico1.id)?.n === 0 &&
    sql1("select count(*) n from fire_hazards where fire_incident_id=? and tipo='fumaca'", incidenteFisico1.id)?.n >= 1);

  const replayRescaldo = await R("POST",
    "/resgate/incendios/" + incidenteFisico1.id + "/operacoes", {
      cookie: cookieMestre,
      body: {
        dispatchId: despacho1.id, acao: "rescaldo", resultado: "sucesso",
        motivo: "Rescaldo após contenção, com guarnição ainda no local",
        waterLitros: 2, requestId: "resgate6-rescaldo-01",
      },
    });
  t("retry do rescaldo não extingue/consome duas vezes",
    replayRescaldo.status === 200 && replayRescaldo.json?.replay === true &&
    sql1("select quantidade from fire_station_stocks where id=?", stockAguaIncendio)?.quantidade === 5 &&
    sql1("select count(*) n from fire_operations where request_id='resgate6-rescaldo-01'")?.n === 1,
    JSON.stringify(replayRescaldo.json));

  const resolverIncendio = await R("POST", "/emergencias/" + callIncendio1 + "/resolver", {
    cookie: cookieMestre,
    body: {
      resultado: "controlado", motivo: "Encerramento manual do teste",
      requestId: "resgate4-resolver-01",
    },
  });
  t("Mestre encerra ocorrência e libera os recursos", resolverIncendio.status === 200 &&
    resolverIncendio.json?.chamada?.status === "resolvido",
    JSON.stringify(resolverIncendio.json).slice(0, 300));
  const incendioContido = incidenteFisico1
    ? sql1("select status from fire_incidents where id=?", incidenteFisico1.id)
    : null;
  t("resolução posterior não rebaixa uma ocorrência já extinta pelo rescaldo",
    incendioContido?.status === "extinto", JSON.stringify(incendioContido));

  const despachoEncerrado = sql1("select status from fire_dispatches where id=?", despacho1?.id);
  const reservasLiberadas = sql(
    "select status from fire_dispatch_crew where campaign_id=? and dispatch_id=?",
    campId, despacho1?.id,
  );
  t("resolução conclui despacho e libera toda a guarnição",
    despachoEncerrado?.status === "concluido" && reservasLiberadas.length === 2 &&
    reservasLiberadas.every((x) => x.status === "liberado"));

  const despacho2Retry = await R("POST", "/emergencias", {
    cookie: cookieMestre,
    body: {
      tipo: "incendio", characterId: jogadorVoluntarioId, placeId: placeC,
      descricao: "Retentativa depois da liberação da guarnição",
      requestId: "resgate4-incendio-03",
    },
  });
  const callIncendio3 = despacho2Retry.json?.chamada?.id;
  t("chamada mais nova aguarda a chamada antiga do mesmo lugar (FIFO)",
    despacho2Retry.status === 201 && despacho2Retry.json?.chamada?.status === "aberto",
    JSON.stringify(despacho2Retry.json).slice(0, 300));

  const avancoFifo1 = await R("POST", "/relogio/avancar", {
    cookie: cookieMestre,
    body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: "resgate4-fifo-01" },
  });
  const despacho2 = callIncendio2
    ? sql1("select * from fire_dispatches where campaign_id=? and emergency_call_id=?", campId, callIncendio2)
    : null;
  const call2AposFila = callIncendio2
    ? sql1("select status from emergency_calls where id=?", callIncendio2)
    : null;
  t("relógio despacha primeiro a chamada antiga da fila",
    avancoFifo1.status === 200 && call2AposFila?.status === "despachado" && !!despacho2,
    JSON.stringify({ status: avancoFifo1.status, call: call2AposFila }));

  const cancelarIncendio2 = await R("POST", "/emergencias/" + callIncendio2 + "/cancelar", {
    cookie: cookieMestre,
    body: { requestId: "resgate4-cancelar-02", motivo: "Teste FIFO: liberar chamada antiga" },
  });
  const despacho2Final = despacho2
    ? sql1("select status from fire_dispatches where id=?", despacho2.id)
    : null;
  const reservas2 = despacho2
    ? sql("select status from fire_dispatch_crew where campaign_id=? and dispatch_id=?", campId, despacho2.id)
    : [];
  t("cancelar chamada antiga libera sua equipe e viatura",
    cancelarIncendio2.status === 200 &&
    cancelarIncendio2.json?.chamada?.status === "cancelado" &&
    despacho2Final?.status === "cancelado" &&
    reservas2.length === 2 && reservas2.every((x) => x.status === "liberado"),
    JSON.stringify(cancelarIncendio2.json).slice(0, 300));

  const avancoFifo2 = await R("POST", "/relogio/avancar", {
    cookie: cookieMestre,
    body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: "resgate4-fifo-02" },
  });
  const despacho3 = callIncendio3
    ? sql1("select * from fire_dispatches where campaign_id=? and emergency_call_id=?", campId, callIncendio3)
    : null;
  const call3AposFila = callIncendio3
    ? sql1("select status from emergency_calls where id=?", callIncendio3)
    : null;
  t("chamada seguinte recebe a equipe somente após liberação da anterior",
    avancoFifo2.status === 200 && call3AposFila?.status === "despachado" && !!despacho3,
    JSON.stringify({ status: avancoFifo2.status, call: call3AposFila }));

  const cancelarIncendio3 = await R("POST", "/emergencias/" + callIncendio3 + "/cancelar", {
    cookie: cookieMestre,
    body: { requestId: "resgate4-cancelar-03", motivo: "Teste de liberação por cancelamento" },
  });
  const dispatch3Final = despacho3
    ? sql1("select status from fire_dispatches where id=?", despacho3.id)
    : null;
  const reservas3 = despacho3
    ? sql("select status from fire_dispatch_crew where campaign_id=? and dispatch_id=?", campId, despacho3.id)
    : [];
  t("cancelamento também libera guarnição e viatura da chamada seguinte",
    cancelarIncendio3.status === 200 &&
    cancelarIncendio3.json?.chamada?.status === "cancelado" &&
    dispatch3Final?.status === "cancelado" &&
    reservas3.length === 2 && reservas3.every((x) => x.status === "liberado"),
    JSON.stringify(cancelarIncendio3.json).slice(0, 300));

  console.log("\n== estado operacional e histórico ==");
  r = await R("PATCH", "/resgate/bases/" + baseA, {
    cookie: cookieMestre, body: { status: "suspenso" },
  });
  t("Mestre suspende base", r.status === 200, JSON.stringify(r.json));

  const npc2 = c.novoPersonagem(membMestre, "Bombeiro NPC 2");
  exec("update characters set is_npc=1 where id=?", npc2);
  const designacaoBaseSuspensa = await R("POST", "/resgate/bases/" + baseA + "/equipe", {
    cookie: cookieMestre,
    body: {
      characterId: npc2, funcao: "bombeiro", qualificacoes: [],
      escala: { diasSemana: [5], inicioMinuto: 480, fimMinuto: 720 },
    },
  });
  t("base suspensa não recebe novas designações", designacaoBaseSuspensa.status === 409,
    JSON.stringify(designacaoBaseSuspensa.json));

  r = await R("PATCH", "/resgate/bases/" + baseA, {
    cookie: cookieMestre, body: { status: "extinto" },
  });
  t("Mestre encerra base", r.status === 200, JSON.stringify(r.json));

  lista = await R("GET", "/resgate/bases/" + baseA + "/equipe", { cookie: cookieMestre });
  t("extinção da base encerra vínculos ativos sem apagar histórico",
    lista.status === 200 && lista.json?.equipe?.every((e) => e.status === "desligado"),
    JSON.stringify(lista.json).slice(0, 240));

  const reativar = await R("PATCH", "/resgate/bases/" + baseA, {
    cookie: cookieMestre, body: { status: "ativo" },
  });
  t("base extinta é estado terminal", reativar.status === 409, JSON.stringify(reativar.json));

  t("auditoria registra criação, alterações e designação",
    sql("select action from audit_logs where campaign_id=? and action like 'resgate.%'", campId).length >= 4);

  console.log("\nRESGATE-6 (inclui RESGATE-2/3/4/5): " + pass + " passaram, " + fail + " falharam");
  if (fail) process.exitCode = 1;
} finally {
  await encerrarServidor(proc);
  limparDir(DIR);
}
