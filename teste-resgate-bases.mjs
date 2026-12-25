// RESGATE-2: bases de bombeiros, quadro de equipe, escalas e integridade.
// Integração HTTP usando banco SQLite descartável; não toca no banco de campanha.
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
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
  const jogadorEquipeId = jogadorComoEquipe.json?.equipeId;
  const afastarJogador = await R("PATCH", "/resgate/bases/" + baseB + "/equipe/" + jogadorEquipeId, {
    cookie: cookieMestre, body: { status: "afastado" },
  });
  t("vínculo de jogador pode ser afastado", afastarJogador.status === 200, JSON.stringify(afastarJogador.json));
  exec("update memberships set status='removido' where id=?", jogador.membershipId);
  const reativarJogador = await R("PATCH", "/resgate/bases/" + baseB + "/equipe/" + jogadorEquipeId, {
    cookie: cookieMestre, body: { status: "ativo" },
  });
  t("não reativa equipe de personagem com membership removida", reativarJogador.status === 403 &&
    reativarJogador.json?.erro === "membership_inativa", JSON.stringify(reativarJogador.json));

  const afastarBombeiro = await R("PATCH", "/resgate/bases/" + baseA + "/equipe/" + equipeId, {
    cookie: cookieMestre, body: { status: "afastado" },
  });
  t("vínculo de bombeiro pode ser afastado para revalidação", afastarBombeiro.status === 200,
    JSON.stringify(afastarBombeiro.json));

  exec("update employments set character_id=? where id=?", jogadorVoluntarioId, employmentId);
  const reativarEmpregoDeOutraPessoa = await R("PATCH", "/resgate/bases/" + baseA + "/equipe/" + equipeId, {
    cookie: cookieMestre, body: { status: "ativo" },
  });
  t("não reativa bombeiro quando o emprego foi transferido para outro personagem",
    reativarEmpregoDeOutraPessoa.status === 409 &&
    reativarEmpregoDeOutraPessoa.json?.erro === "vinculo_empregaticio_incompativel",
    JSON.stringify(reativarEmpregoDeOutraPessoa.json));

  exec("update employments set character_id=? where id=?", bombeiroNpc, employmentId);
  const reativarEmpregoCorreto = await R("PATCH", "/resgate/bases/" + baseA + "/equipe/" + equipeId, {
    cookie: cookieMestre, body: { status: "ativo" },
  });
  t("reativa bombeiro quando o emprego continua associado ao personagem correto",
    reativarEmpregoCorreto.status === 200, JSON.stringify(reativarEmpregoCorreto.json));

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

  const replayAposExtincao = await R("POST", "/resgate/bases/" + baseA + "/equipe", {
    cookie: cookieMestre,
    body: {
      characterId: bombeiroNpc, employmentId, funcao: "bombeiro",
      qualificacoes: ["combate_estrutural", "primeiros_socorros"],
      escala, requestId: "resgate2-equipe-npc",
    },
  });
  t("retry idêntico continua idempotente após extinção da base",
    replayAposExtincao.status === 200 && replayAposExtincao.json?.replay === true &&
    replayAposExtincao.json?.equipeId === equipeId, JSON.stringify(replayAposExtincao.json));

  const reativar = await R("PATCH", "/resgate/bases/" + baseA, {
    cookie: cookieMestre, body: { status: "ativo" },
  });
  t("base extinta é estado terminal", reativar.status === 409, JSON.stringify(reativar.json));

  t("auditoria registra criação, alterações e designação",
    sql("select action from audit_logs where campaign_id=? and action like 'resgate.%'", campId).length >= 4);

  console.log("\nRESGATE-2: " + pass + " passaram, " + fail + " falharam");
  if (fail) process.exitCode = 1;
} finally {
  await encerrarServidor(proc);
  limparDir(DIR);
}
