// Homologação HTTP/SQLite N-VAMP — banco temporário, sem DB real.
// Prova: HP→caixão, caixão→HP, vínculo pessoal, geração, bloqueios,
// projeção privada, cascata e ocorrência idempotente.
import assert from "node:assert/strict";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, req, abrirDb, encerrarServidor, limparDir, ativarMundoVivo,
} from "./teste-base.mjs";

const DIR = dirTeste("522-vampiros-http");
const BANCO = join(DIR, "banco.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

const dbRun = (sql, ...params) => {
  const db = abrirDb(BANCO);
  try { return db.prepare(sql).run(...params); } finally { db.close(); }
};
const dbGet = (sql, ...params) => {
  const db = abrirDb(BANCO);
  try { return db.prepare(sql).get(...params); } finally { db.close(); }
};
const dados = (characterId) => JSON.parse(dbGet("select data from characters where id=?", characterId).data);
const morte = (characterId) => Array.isArray(dados(characterId).__morte)
  ? dados(characterId).__morte.filter(x => !x.revertidaEm).length : 0;
const ocorrencias = (characterId) => dbGet(
  "select count(*) as n from death_occurrences where victim_character_id=?",
  characterId,
)?.n ?? 0;

async function criarVampiro(c, nome) {
  const r = await req(BASE, "POST", `/campaigns/${c.campId}/characters`, {
    cookie: c.cookieMestre,
    body: {
      name: nome,
      templateVersionId: c.templateVersionId,
      data: { for: 5, cap: 0, nat: "Vampiro" },
    },
  });
  assert.equal(r.status, 201, `criar ${nome}: ${JSON.stringify(r.json)}`);
  return r.json.personagem.id;
}
async function criarDoadorHumano(c, nome) {
  const r = await req(BASE, "POST", `/campaigns/${c.campId}/characters`, {
    cookie: c.cookieMestre,
    body: {
      name: nome,
      templateVersionId: c.templateVersionId,
      data: { for: 5, cap: 0, nat: "Humano" },
    },
  });
  assert.equal(r.status, 201, `criar doador ${nome}: ${JSON.stringify(r.json)}`);
  return r.json.personagem.id;
}
async function criarCaixao(c, characterId, nome) {
  const r = await req(BASE, "POST", `/characters/${characterId}/inventario`, {
    cookie: c.cookieMestre,
    body: { name: nome, quantity: 1, data: { material: "madeira" } },
  });
  assert.equal(r.status, 201, `inventário ${nome}: ${JSON.stringify(r.json)}`);
  return r.json.id;
}
async function vincular(c, characterId, inventoryEntryId, progenitorCharacterId) {
  return req(BASE, "POST", `/characters/${characterId}/vampiro/caixao`, {
    cookie: c.cookieMestre,
    body: { inventoryEntryId, ...(progenitorCharacterId ? { progenitorCharacterId } : {}) },
  });
}
async function danoLetal(c, characterId) {
  return req(BASE, "POST", `/characters/${characterId}/hp`, {
    cookie: c.cookieMestre,
    body: { acao: "dano", quantidade: 10, motivo: "teste isolado N-VAMP" },
  });
}
async function danoEspecial(c, characterId, naturezaDanoEspecial, quantidade = 1) {
  return req(BASE, "POST", `/characters/${characterId}/hp`, {
    cookie: c.cookieMestre,
    body: {
      acao: "dano", quantidade, motivo: "teste de dano especial N-VAMP",
      naturezaDanoEspecial,
    },
  });
}

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, {
    banco: BANCO,
    arquivos: join(DIR, "arquivos"),
    backups: join(DIR, "backups"),
  });
  await esperarSaudavel(BASE, proc);

  const c = await criarCenario(BASE, BANCO, {
    jogadores: { jogador1: "vampiro_http_jogador" },
    config: {
      personagens: { limiteAtivosPorConta: null },
      hp: { habilitado: true, base: 10, porNivel: 0, semantico: "atributo", edicaoPor: "mestre" },
      sangue: {
        habilitado: true,
        campoCapacidadeId: "cap",
        campoNaturezaId: "nat",
        naturezas: {
          Humano: { categoriaContador: "H" },
          Vampiro: { categoriaContador: "V" },
        },
      },
    },
  });
  // O endpoint de torpor ancora o prazo no relógio canônico; ativar a sessão
  // antes dos primeiros pedidos garante a linha campaign_relogio_mundo.
  await ativarMundoVivo(BASE, c.cookieMestre, c.campId);

  // criarCenario não devolve templateVersionId; resolve o template padrão
  // da campanha criada e injeta o identificador no contexto usado pelas rotas.
  const template = dbGet(
    "select current_version_id from sheet_templates where campaign_id=? and is_default=1 limit 1",
    c.campId,
  );
  assert.ok(template?.current_version_id, "template padrão de ficha precisa existir");
  c.templateVersionId = template.current_version_id;

  // Reutiliza o modelo publicado do helper; só acrescenta os dois campos
  // necessários para os vínculos canônicos de sangue/espécie.
  const versao = dbGet("select structure from sheet_versions where id=?", c.templateVersionId);
  assert.ok(versao?.structure, "estrutura publicada precisa existir");
  const estrutura = JSON.parse(versao.structure);
  estrutura.secoes[0].campos.push(
    { id: "cap", label: "Capacidade", tipo: "inteiro", semantico: "livre", padrao: 0 },
    { id: "nat", label: "Natureza", tipo: "selecao_unica", semantico: "livre", opcoes: ["Humano", "Vampiro"] },
  );
  dbRun("update sheet_versions set structure=? where id=?", JSON.stringify(estrutura), c.templateVersionId);

  // Ordem 1: HP chega a zero primeiro. Com o caixão intacto não há morte.
  const raizHpPrimeiro = await criarVampiro(c, "Vampiro HP primeiro");
  const caixaoRaiz = await criarCaixao(c, raizHpPrimeiro, "Caixão raiz");
  const linkRaiz = await vincular(c, raizHpPrimeiro, caixaoRaiz);
  assert.equal(linkRaiz.status, 201, `vínculo raiz: ${JSON.stringify(linkRaiz.json)}`);
  assert.equal(linkRaiz.json.geracao, 1);
  assert.equal(lerEstadoDb(raizHpPrimeiro).geracao, 1);

  // DELETE da ficha apagaria inventory_entries por FK CASCADE. Isso não é
  // uma destruição válida do caixão nem pode apagar o elo da genealogia.
  const excluirVampiroComCaixao = await req(BASE, "DELETE",
    `/characters/${raizHpPrimeiro}`, { cookie: c.cookieMestre });
  assert.equal(excluirVampiroComCaixao.status, 409,
    `exclusão física de vampiro vinculado: ${JSON.stringify(excluirVampiroComCaixao.json)}`);
  assert.equal(excluirVampiroComCaixao.json?.codigo, "linhagem_vampirica");
  assert.ok(dbGet("select id from characters where id=?", raizHpPrimeiro),
    "ficha vampírica deve permanecer para preservar a genealogia");
  assert.ok(dbGet("select id from inventory_entries where id=? and character_id=?",
    caixaoRaiz, raizHpPrimeiro),
    "a exclusão da ficha não pode apagar o caixão por cascata");

  // Um descendente real fica na geração 2. Item do progenitor não serve.
  const descendente = await criarVampiro(c, "Descendente geração dois");
  const terceiroItem = await vincular(c, descendente, caixaoRaiz, raizHpPrimeiro);
  assert.equal(terceiroItem.status, 404, "item pertencente a outro personagem não pode vincular");
  const caixaoDesc = await criarCaixao(c, descendente, "Caixão descendente");
  const linkDesc = await vincular(c, descendente, caixaoDesc, raizHpPrimeiro);
  assert.equal(linkDesc.status, 201, `vínculo descendente: ${JSON.stringify(linkDesc.json)}`);
  assert.equal(linkDesc.json.geracao, 2);
  assert.equal(lerEstadoDb(descendente).geracao, 2);

  // A projeção do inventário não revela a chave server-managed.
  const inventario = await req(BASE, "GET", `/characters/${raizHpPrimeiro}/inventario`, { cookie: c.cookieMestre });
  assert.equal(inventario.status, 200);
  assert.equal(JSON.stringify(inventario.json).includes("__caixaoVampirico"), false);

  // Edição e transferência não podem tirar a identidade do item.
  const editarCaixao = await req(BASE, "PATCH", `/characters/${raizHpPrimeiro}/inventario/${caixaoRaiz}`, {
    cookie: c.cookieMestre, body: { name: "Caixão alterado" },
  });
  assert.equal(editarCaixao.status, 409, `editar caixão: ${JSON.stringify(editarCaixao.json)}`);

  const transferirCaixao = await req(BASE, "POST",
    `/characters/${raizHpPrimeiro}/inventario/${caixaoRaiz}/transferir`, {
      cookie: c.cookieMestre,
      body: { destinoCharacterId: descendente, quantidade: 1 },
    });
  assert.equal(transferirCaixao.status, 409,
    `transferir caixão: ${JSON.stringify(transferirCaixao.json)}`);

  // A venda financeira não é um caminho alternativo para remover o item:
  // só o DELETE explícito pode marcar destruição e processar morte/cascata.
  const contaVenda = await req(BASE, "POST",
    `/characters/${raizHpPrimeiro}/financeiro/contas`, {
      cookie: c.cookieMestre,
      body: { type: "especie", name: "Conta de teste para caixão" },
    });
  assert.equal(contaVenda.status, 201,
    `criar conta para regressão: ${JSON.stringify(contaVenda.json)}`);
  const vendaCaixao = await req(BASE, "POST",
    `/characters/${raizHpPrimeiro}/financeiro/operacao`, {
      cookie: c.cookieMestre,
      body: {
        tipo: "venda",
        accountId: contaVenda.json.id,
        valor: 100,
        itemId: caixaoRaiz,
        quantidade: 1,
        requestId: "venda-nao-pode-remover-caixao-001",
      },
    });
  assert.equal(vendaCaixao.status, 409,
    `venda de caixão: ${JSON.stringify(vendaCaixao.json)}`);
  assert.ok(dbGet("select id from inventory_entries where id=? and character_id=?",
    caixaoRaiz, raizHpPrimeiro), "venda recusada preserva o item do caixão");
  assert.equal(dados(raizHpPrimeiro).__vampiro.caixaoDestruidoEm, null,
    "venda recusada não registra destruição do caixão");
  assert.equal(morte(raizHpPrimeiro), 0,
    "venda recusada não confirma morte definitiva");
  assert.equal(dbGet("select id from money_transactions where request_id=?",
    "venda-nao-pode-remover-caixao-001"), undefined,
    "venda recusada não credita nem grava transação financeira");

  // Também não se pode remover o caixão pelo estorno de uma compra anterior.
  const vampiroCompraEstorno = await criarVampiro(c, "Vampiro compra estorno");
  const contaCompra = await req(BASE, "POST",
    `/characters/${vampiroCompraEstorno}/financeiro/contas`, {
      cookie: c.cookieMestre,
      body: { type: "especie", name: "Conta de compra", balanceReais: 1000 },
    });
  assert.equal(contaCompra.status, 201,
    `criar conta de compra: ${JSON.stringify(contaCompra.json)}`);
  const compraId = "compra-caixao-antes-do-vinculo-001";
  const compraCaixao = await req(BASE, "POST",
    `/characters/${vampiroCompraEstorno}/financeiro/operacao`, {
      cookie: c.cookieMestre,
      body: {
        tipo: "compra",
        accountId: contaCompra.json.id,
        valor: 100,
        item: { name: "Caixão comprado", quantity: 1, data: { material: "madeira" } },
        requestId: compraId,
      },
    });
  assert.equal(compraCaixao.status, 201,
    `comprar item que será vinculado como caixão: ${JSON.stringify(compraCaixao.json)}`);
  const caixaoComprado = dbGet(
    "select id from inventory_entries where character_id=? and name=? order by created_at desc limit 1",
    vampiroCompraEstorno, "Caixão comprado",
  )?.id;
  assert.ok(caixaoComprado, "item comprado precisa existir antes do vínculo");
  const vinculoCompra = await vincular(c, vampiroCompraEstorno, caixaoComprado);
  assert.equal(vinculoCompra.status, 201,
    `vincular item comprado: ${JSON.stringify(vinculoCompra.json)}`);
  const estornarCompraCaixao = await req(BASE, "POST",
    `/characters/${vampiroCompraEstorno}/financeiro/operacoes/${compraId}/estornar`, {
      cookie: c.cookieMestre,
      body: {},
    });
  assert.equal(estornarCompraCaixao.status, 409,
    `estornar compra do caixão vinculado: ${JSON.stringify(estornarCompraCaixao.json)}`);
  assert.ok(dbGet("select id from inventory_entries where id=? and character_id=?",
    caixaoComprado, vampiroCompraEstorno),
    "estorno recusado preserva o item vinculado");
  assert.equal(dados(vampiroCompraEstorno).__vampiro.caixaoDestruidoEm, null,
    "estorno recusado não marca destruição");
  assert.equal(dbGet("select id from money_transactions where request_id=?",
    `${compraId}:estorno`), undefined,
    "estorno recusado não movimenta saldo nem registra estorno");

  // Defesa em profundidade: mesmo se um pacote/estado inconsistente
  // classificar o dono como humano, o vínculo do item continua impedindo
  // que o motor de necessidades consuma o caixão como alimento.
  const vampiroNecessidade = await criarVampiro(c, "Vampiro proteção de necessidade");
  const caixaoNecessidade = await criarCaixao(c, vampiroNecessidade, "Caixão comida bloqueada");
  const linkNecessidade = await vincular(c, vampiroNecessidade, caixaoNecessidade);
  assert.equal(linkNecessidade.status, 201,
    `vincular caixão para teste de necessidade: ${JSON.stringify(linkNecessidade.json)}`);
  const estadoNecessidade = dados(vampiroNecessidade);
  estadoNecessidade.nat = "Humano";
  dbRun("update characters set data=? where id=?",
    JSON.stringify(estadoNecessidade), vampiroNecessidade);
  dbRun("update inventory_entries set category='comida' where id=?", caixaoNecessidade);
  const regraAtivaNecessidade = dbGet(
    "select id,config from rule_sets where campaign_id=? and is_active=1 limit 1",
    c.campId,
  );
  assert.ok(regraAtivaNecessidade?.id, "ruleset ativo necessário para a regressão de consumo");
  const configNecessidade = typeof regraAtivaNecessidade.config === "string"
    ? JSON.parse(regraAtivaNecessidade.config) : regraAtivaNecessidade.config;
  configNecessidade.necessidades = {
    habilitado: true,
    taxaPorHoraMundo: { fome: 0, hidratacao: 0, sanitario: 0 },
    pontosPorUnidade: { comer: 30, beber: 30 },
  };
  dbRun("update rule_sets set config=?,updated_at=? where id=?",
    JSON.stringify(configNecessidade), Date.now(), regraAtivaNecessidade.id);
  const consumoCaixaoComoComida = await req(BASE, "POST",
    `/characters/${vampiroNecessidade}/necessidades/satisfazer`, {
      cookie: c.cookieMestre,
      body: {
        tipo: "comer",
        itemId: caixaoNecessidade,
        requestId: "caixao-nao-consumivel-como-alimento-001",
      },
    });
  assert.equal(consumoCaixaoComoComida.status, 409,
    `consumo de caixão recusado: ${JSON.stringify(consumoCaixaoComoComida.json)}`);
  assert.ok(dbGet("select id from inventory_entries where id=? and character_id=?",
    caixaoNecessidade, vampiroNecessidade),
    "motor de necessidades não pode apagar o caixão pessoal");
  assert.equal(dbGet("select quantity from inventory_entries where id=?", caixaoNecessidade)?.quantity, 1,
    "tentativa de consumo não pode baixar a quantidade do caixão");

  const danoAntes = await danoLetal(c, raizHpPrimeiro);
  assert.equal(danoAntes.status, 200, `HP→0: ${JSON.stringify(danoAntes.json)}`);
  assert.equal(morte(raizHpPrimeiro), 0, "HP zero com caixão intacto não declara morte definitiva");
  const estadoAposHpZero = dados(raizHpPrimeiro).__vampiro;
  assert.equal(estadoAposHpZero.torporDentroCaixao, false,
    "HP zero não prova que o vampiro foi colocado fisicamente no caixão");
  assert.equal(estadoAposHpZero.torporInicioMundoMs, null,
    "HP zero não inicia nem adianta o relógio de torpor");

  const colocarNoCaixao = await req(BASE, "POST",
    `/characters/${raizHpPrimeiro}/vampiro/torpor`, {
      cookie: c.cookieMestre,
      body: { acao: "colocar" },
    });
  assert.equal(colocarNoCaixao.status, 200,
    `colocar vampiro no próprio caixão: ${JSON.stringify(colocarNoCaixao.json)}`);
  const estadoNoCaixao = dados(raizHpPrimeiro).__vampiro;
  assert.equal(estadoNoCaixao.torporDentroCaixao, true);
  assert.ok(Number.isSafeInteger(estadoNoCaixao.torporInicioMundoMs)
    && estadoNoCaixao.torporInicioMundoMs >= 0,
    "o relógio de mundo inicia no ato explícito de colocação dentro do caixão");

  const repetirColocacao = await req(BASE, "POST",
    `/characters/${raizHpPrimeiro}/vampiro/torpor`, {
      cookie: c.cookieMestre,
      body: { acao: "colocar" },
    });
  assert.equal(repetirColocacao.status, 200);
  assert.equal(dados(raizHpPrimeiro).__vampiro.torporInicioMundoMs,
    estadoNoCaixao.torporInicioMundoMs,
    "retry da colocação não reinicia o prazo");

  const retirarDoCaixao = await req(BASE, "POST",
    `/characters/${raizHpPrimeiro}/vampiro/torpor`, {
      cookie: c.cookieMestre,
      body: { acao: "retirar" },
    });
  assert.equal(retirarDoCaixao.status, 200);
  assert.equal(dados(raizHpPrimeiro).__vampiro.torporDentroCaixao, false);
  assert.equal(dados(raizHpPrimeiro).__vampiro.torporInicioMundoMs, null,
    "retirar do caixão zera o progresso acumulado");

  const recolocarNoCaixao = await req(BASE, "POST",
    `/characters/${raizHpPrimeiro}/vampiro/torpor`, {
      cookie: c.cookieMestre,
      body: { acao: "colocar" },
    });
  assert.equal(recolocarNoCaixao.status, 200);
  assert.equal(dados(raizHpPrimeiro).__vampiro.torporDentroCaixao, true);

  // Deslocamento físico: a decisão do Mestre declara se o caixão
  // acompanha o vampiro. O contexto livre do solicitante não pode forçar
  // a preservação do torpor.
  const vampiroTransporte = await criarVampiro(c, "Vampiro transporte com caixão");
  // NAV recusa fichas em rascunho; a homologação de transporte precisa usar
  // um personagem efetivamente aprovado, como no fluxo de jogo.
  dbRun("update characters set status=? where id=?", "aprovada", vampiroTransporte);
  const caixaoTransporte = await criarCaixao(c, vampiroTransporte, "Caixão transporte");
  assert.equal((await vincular(c, vampiroTransporte, caixaoTransporte)).status, 201);
  const locaisTransporte = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  const rotasTransporte = [[0, 1], [1, 2]];
  const agoraTransporte = Date.now();
  dbRun(
    "insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)",
    locaisTransporte[0], c.campId, "Origem torpor", "poi", "livre", "{}", 0, agoraTransporte, agoraTransporte,
  );
  dbRun(
    "insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)",
    locaisTransporte[1], c.campId, "Destino torpor", "poi", "livre", "{}", 0, agoraTransporte, agoraTransporte,
  );
  dbRun(
    "insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)",
    locaisTransporte[2], c.campId, "Destino sem caixão", "poi", "livre", "{}", 0, agoraTransporte, agoraTransporte,
  );
  dbRun("update characters set current_place_id=? where id=?", locaisTransporte[0], vampiroTransporte);
  for (const [origemIndex, destinoIndex] of rotasTransporte) {
    dbRun(
      "insert into world_routes (id,campaign_id,origem_place_id,destino_place_id,tipo,sentido,acesso,visibilidade,geometria,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)",
      crypto.randomUUID(), c.campId, locaisTransporte[origemIndex], locaisTransporte[destinoIndex],
      "rua", "bidirecional", "livre", "publica", "[]", 0, agoraTransporte, agoraTransporte,
    );
  }

  const colocarTransporte = await req(BASE, "POST",
    `/characters/${vampiroTransporte}/vampiro/torpor`, {
      cookie: c.cookieMestre, body: { acao: "colocar" },
    });
  assert.equal(colocarTransporte.status, 200);
  const inicioTransporte = dados(vampiroTransporte).__vampiro.torporInicioMundoMs;

  const criarPedidoTransporte = async (destino, requestId, contexto = {}) => req(
    BASE, "POST", `/campaigns/${c.campId}/personagens/${vampiroTransporte}/deslocamento`, {
      cookie: c.cookieMestre,
      body: { toPlaceId: destino, modo: "caminhada", requestId, contexto },
    },
  );
  const decidirPedidoTransporte = async (id, body) => req(
    BASE, "POST", `/campaigns/${c.campId}/deslocamentos/${id}/decidir`, {
      cookie: c.cookieMestre, body,
    },
  );
  const iniciarPedidoTransporte = async (id) => req(
    BASE, "POST", `/campaigns/${c.campId}/deslocamentos/${id}/iniciar`, {
      cookie: c.cookieMestre, body: {},
    },
  );
  const concluirPedidoTransporte = async (id) => req(
    BASE, "POST", `/campaigns/${c.campId}/deslocamentos/${id}/concluir`, {
      cookie: c.cookieMestre, body: {},
    },
  );

  let pedidoTransporte = await criarPedidoTransporte(
    locaisTransporte[1], "vampiro-caixao-acompanha-001",
    { transportaCaixaoPessoal: false },
  );
  assert.equal(pedidoTransporte.status, 201,
    `pedido com caixão: ${JSON.stringify(pedidoTransporte.json)}`);
  let idPedidoTransporte = pedidoTransporte.json.deslocamento.id;
  let decisaoTransporte = await decidirPedidoTransporte(idPedidoTransporte, {
    acao: "autorizar", transportaCaixaoPessoal: true,
  });
  assert.equal(decisaoTransporte.status, 200,
    `Mestre confirma caixão no transporte: ${JSON.stringify(decisaoTransporte.json)}`);
  let inicioPedidoTransporte = await iniciarPedidoTransporte(idPedidoTransporte);
  assert.equal(inicioPedidoTransporte.status, 200,
    `iniciar viagem com caixão: ${JSON.stringify(inicioPedidoTransporte.json)}`);
  assert.equal(dados(vampiroTransporte).__vampiro.torporDentroCaixao, true);
  assert.equal(dados(vampiroTransporte).__vampiro.torporInicioMundoMs, inicioTransporte,
    "viagem com o próprio caixão preserva o início e o progresso do torpor");
  let fimPedidoTransporte = await concluirPedidoTransporte(idPedidoTransporte);
  assert.equal(fimPedidoTransporte.status, 200,
    `concluir viagem com caixão: ${JSON.stringify(fimPedidoTransporte.json)}`);

  // Na viagem seguinte o Mestre não declara o caixão como carga. A retirada
  // ocorre no início efetivo do deslocamento, e o progresso não acompanha.
  pedidoTransporte = await criarPedidoTransporte(
    locaisTransporte[2], "vampiro-caixao-nao-acompanha-002",
    { transportaCaixaoPessoal: true },
  );
  assert.equal(pedidoTransporte.status, 201);
  idPedidoTransporte = pedidoTransporte.json.deslocamento.id;
  decisaoTransporte = await decidirPedidoTransporte(idPedidoTransporte, { acao: "autorizar" });
  assert.equal(decisaoTransporte.status, 200);
  inicioPedidoTransporte = await iniciarPedidoTransporte(idPedidoTransporte);
  assert.equal(inicioPedidoTransporte.status, 200,
    `iniciar viagem sem caixão: ${JSON.stringify(inicioPedidoTransporte.json)}`);
  assert.equal(dados(vampiroTransporte).__vampiro.torporDentroCaixao, false);
  assert.equal(dados(vampiroTransporte).__vampiro.torporInicioMundoMs, null,
    "viagem sem o caixão zera o progresso iniciado anteriormente");

  // Reposicionamento administrativo também não pode preservar torpor por
  // padrão. Só a declaração explícita do Mestre, com o item pessoal íntegro,
  // mantém a contagem.
  const recolocarTransporte = await req(BASE, "POST",
    `/characters/${vampiroTransporte}/vampiro/torpor`, {
      cookie: c.cookieMestre, body: { acao: "colocar" },
    });
  assert.equal(recolocarTransporte.status, 200);
  const inicioReposicao = dados(vampiroTransporte).__vampiro.torporInicioMundoMs;
  const reposicionarComCaixao = await req(BASE, "POST",
    `/campaigns/${c.campId}/personagens/${vampiroTransporte}/reposicionar`, {
      cookie: c.cookieMestre,
      body: { placeId: locaisTransporte[0], transportaCaixaoPessoal: true },
    });
  assert.equal(reposicionarComCaixao.status, 200,
    `reposicionar com caixão: ${JSON.stringify(reposicionarComCaixao.json)}`);
  assert.equal(dados(vampiroTransporte).__vampiro.torporInicioMundoMs, inicioReposicao);
  const reposicionarSemCaixao = await req(BASE, "POST",
    `/campaigns/${c.campId}/personagens/${vampiroTransporte}/reposicionar`, {
      cookie: c.cookieMestre, body: { placeId: locaisTransporte[1] },
    });
  assert.equal(reposicionarSemCaixao.status, 200,
    `reposicionar sem caixão: ${JSON.stringify(reposicionarSemCaixao.json)}`);
  assert.equal(dados(vampiroTransporte).__vampiro.torporDentroCaixao, false);
  assert.equal(dados(vampiroTransporte).__vampiro.torporInicioMundoMs, null);

  // Dano/cura comuns não passam pelo endpoint de HP durante torpor.
  // A chama e o ataque sobrenatural passam, mas não encerram o torpor.
  const fichaTorporTeste = dados(raizHpPrimeiro);
  fichaTorporTeste.__hp = { atual: 5, historico: [] };
  dbRun("update characters set data=? where id=?",
    JSON.stringify(fichaTorporTeste), raizHpPrimeiro);
  const danoComumBloqueado = await danoLetal(c, raizHpPrimeiro);
  assert.equal(danoComumBloqueado.status, 400,
    `dano comum durante torpor: ${JSON.stringify(danoComumBloqueado.json)}`);
  assert.equal(dados(raizHpPrimeiro).__hp.atual, 5);

  const curaBloqueada = await req(BASE, "POST",
    `/characters/${raizHpPrimeiro}/hp`, {
      cookie: c.cookieMestre,
      body: { acao: "recuperar", quantidade: 1, motivo: "teste de cura durante torpor" },
    });
  assert.equal(curaBloqueada.status, 400,
    `cura durante torpor: ${JSON.stringify(curaBloqueada.json)}`);
  assert.equal(dados(raizHpPrimeiro).__hp.atual, 5);

  const danoFogo = await danoEspecial(c, raizHpPrimeiro, "fogo", 1);
  assert.equal(danoFogo.status, 200, `fogo em torpor: ${JSON.stringify(danoFogo.json)}`);
  assert.equal(dados(raizHpPrimeiro).__hp.atual, 4);
  assert.equal(dados(raizHpPrimeiro).__vampiro.torporDentroCaixao, true,
    "dano especial não desperta");

  const danoSobrenatural = await danoEspecial(c, raizHpPrimeiro, "sobrenatural", 10);
  assert.equal(danoSobrenatural.status, 200,
    `dano sobrenatural até HP zero: ${JSON.stringify(danoSobrenatural.json)}`);
  assert.equal(dados(raizHpPrimeiro).__hp.atual, 0);
  assert.equal(dados(raizHpPrimeiro).__vampiro.torporDentroCaixao, true,
    "HP zero por dano especial mantém o torpor até o prazo");
  assert.equal(morte(raizHpPrimeiro), 0,
    "dano especial a HP zero com caixão intacto não cria morte definitiva");
  assert.equal(morte(descendente), 0, "descendente ainda não morre antes da morte definitiva do progenitor");

  const destruirRaiz = await req(BASE, "DELETE", `/characters/${raizHpPrimeiro}/inventario/${caixaoRaiz}`, { cookie: c.cookieMestre });
  assert.equal(destruirRaiz.status, 200, `destruir caixão: ${JSON.stringify(destruirRaiz.json)}`);
  assert.equal(destruirRaiz.json.caixaoDestruido, true);
  assert.equal(destruirRaiz.json.morteDefinitiva, true);
  assert.equal(morte(raizHpPrimeiro), 1, "HP→caixão cria uma única epoch");
  assert.equal(ocorrencias(raizHpPrimeiro), 1, "ocorrência canônica única do progenitor");

  // A causa sobrenatural fica preservada no estado/auditoria privada, mas a
  // notícia pública da campanha não pode revelar o caixão nem sua destruição.
  const noticiaRaiz = dbGet(
    "select titulo, corpo from internet_publicacoes where campaign_id=? and fonte_ref=?",
    c.campId,
    "morte:" + raizHpPrimeiro,
  );
  assert.ok(noticiaRaiz, "morte definitiva publica uma notícia de sistema");
  assert.equal(noticiaRaiz.corpo, "Vampiro HP primeiro morreu.",
    "a notícia pública não divulga a destruição do caixão pessoal");
  assert.equal(dados(raizHpPrimeiro).__morte.at(-1)?.causa, "Destruição do caixão pessoal",
    "a causa detalhada permanece na epoch privada");
  assert.equal(morte(descendente), 1, "morte definitiva do progenitor encerra descendente");
  assert.equal(ocorrencias(descendente), 1, "cascata cria uma ocorrência canônica no descendente");

  // Irmão/linhagem separada não é afetado pela cascata.
  const outraRaiz = await criarVampiro(c, "Outra linhagem");
  const caixaoOutraRaiz = await criarCaixao(c, outraRaiz, "Caixão outra raiz");
  const linkOutraRaiz = await vincular(c, outraRaiz, caixaoOutraRaiz);
  assert.equal(linkOutraRaiz.status, 201);
  assert.equal(morte(outraRaiz), 0);

  // Ordem 2: destruir caixão primeiro deixa a morte pendente; HP zero
  // depois confirma a mesma epoch canônica.
  const caixaoPrimeiro = await criarVampiro(c, "Vampiro caixão primeiro");
  const itemCaixaoPrimeiro = await criarCaixao(c, caixaoPrimeiro, "Caixão primeiro");
  const linkSegundo = await vincular(c, caixaoPrimeiro, itemCaixaoPrimeiro);
  assert.equal(linkSegundo.status, 201);
  const destruicaoAntes = await req(BASE, "DELETE", `/characters/${caixaoPrimeiro}/inventario/${itemCaixaoPrimeiro}`, { cookie: c.cookieMestre });
  assert.equal(destruicaoAntes.status, 200, `caixão→HP: ${JSON.stringify(destruicaoAntes.json)}`);
  assert.equal(destruicaoAntes.json.morteDefinitiva, false);
  assert.equal(morte(caixaoPrimeiro), 0, "destruir caixão com HP positivo não mata");
  assert.equal(dados(caixaoPrimeiro).__vampiro.caixaoDestruidoEm !== null, true);

  const danoDepois = await danoLetal(c, caixaoPrimeiro);
  assert.equal(danoDepois.status, 200, `HP após destruição: ${JSON.stringify(danoDepois.json)}`);
  assert.equal(morte(caixaoPrimeiro), 1, "caixão→HP também cria uma única epoch");
  assert.equal(ocorrencias(caixaoPrimeiro), 1, "caixão→HP cria ocorrência única");

  // Retry não duplica epoch/ocorrência.
  await danoLetal(c, caixaoPrimeiro);
  assert.equal(morte(caixaoPrimeiro), 1);
  assert.equal(ocorrencias(caixaoPrimeiro), 1);

  // Cascata profunda: não duplica descendente já morto, mas continua
  // atravessando-o; descendente ressuscitado volta a morrer, e ancestrais/
  // irmãos fora da subárvore do progenitor morto permanecem vivos.
  const raizProfunda = await criarVampiro(c, "Raiz da cascata profunda");
  const caixaoRaizProfunda = await criarCaixao(c, raizProfunda, "Caixão raiz profunda");
  assert.equal((await vincular(c, raizProfunda, caixaoRaizProfunda)).status, 201);

  const alvoProfundo = await criarVampiro(c, "Progenitor da subárvore");
  const caixaoAlvoProfundo = await criarCaixao(c, alvoProfundo, "Caixão do progenitor");
  assert.equal((await vincular(c, alvoProfundo, caixaoAlvoProfundo, raizProfunda)).status, 201);

  const irmaoDoAlvo = await criarVampiro(c, "Irmão fora da subárvore");
  const caixaoIrmao = await criarCaixao(c, irmaoDoAlvo, "Caixão do irmão");
  assert.equal((await vincular(c, irmaoDoAlvo, caixaoIrmao, raizProfunda)).status, 201);

  const descendenteJaMorto = await criarVampiro(c, "Descendente com morte vigente");
  const caixaoJaMorto = await criarCaixao(c, descendenteJaMorto, "Caixão do descendente morto");
  assert.equal((await vincular(c, descendenteJaMorto, caixaoJaMorto, alvoProfundo)).status, 201);

  const descendenteAbaixoDoMorto = await criarVampiro(c, "Descendente abaixo de morte vigente");
  const caixaoAbaixo = await criarCaixao(c, descendenteAbaixoDoMorto, "Caixão abaixo do morto");
  assert.equal((await vincular(c, descendenteAbaixoDoMorto, caixaoAbaixo, descendenteJaMorto)).status, 201);

  const descendenteRessuscitado = await criarVampiro(c, "Descendente com morte revertida");
  const caixaoRessuscitado = await criarCaixao(c, descendenteRessuscitado, "Caixão do ressuscitado");
  assert.equal((await vincular(c, descendenteRessuscitado, caixaoRessuscitado, alvoProfundo)).status, 201);

  const descendenteVivo = await criarVampiro(c, "Descendente vivo na cascata");
  const caixaoVivo = await criarCaixao(c, descendenteVivo, "Caixão do descendente vivo");
  assert.equal((await vincular(c, descendenteVivo, caixaoVivo, alvoProfundo)).status, 201);

  const morteAnteriorAtiva = "2026-12-14T08:00:00.000Z";
  const morteAnteriorRevertida = "2026-12-14T08:10:00.000Z";
  const agoraSeed = Date.now();
  const semearMorteAnterior = (characterId, em, reversao) => {
    const estado = dados(characterId);
    estado.__morte = [{ em, causa: "morte anterior de teste", revertidaEm: reversao }];
    dbRun("update characters set data=? where id=?", JSON.stringify(estado), characterId);
    dbRun(
      `insert into death_occurrences
       (id,campaign_id,victim_character_id,morte_em,especie_rotulo,categoria,causa,estado,atribuicoes_json,request_id,created_at,updated_at)
       values (?,?,?,?,?,?,?,?,?,?,?,?)`,
      crypto.randomUUID(), c.campId, characterId, em, "Vampiro", "V",
      "morte anterior de teste", "ativa", "[]", null, agoraSeed, agoraSeed,
    );
  };
  semearMorteAnterior(descendenteJaMorto, morteAnteriorAtiva, null);
  semearMorteAnterior(descendenteRessuscitado, morteAnteriorRevertida, null);
  const reversaoAnterior = await req(
    BASE, "POST", `/characters/${descendenteRessuscitado}/ressuscitar`,
    { cookie: c.cookieMestre, body: { motivo: "Preparar regressão da cascata profunda" } },
  );
  assert.equal(reversaoAnterior.status, 200, "o descendente deve ser ressuscitado pela rota canônica");
  assert.equal(morte(descendenteRessuscitado), 0);
  assert.ok(dados(descendenteRessuscitado).__morte[0].revertidaEm,
    "a epoch anterior deve permanecer no histórico como revertida");

  const colocarDescendenteEmTorpor = await req(BASE, "POST",
    `/characters/${descendenteVivo}/vampiro/torpor`, {
      cookie: c.cookieMestre,
      body: { acao: "colocar" },
    });
  assert.equal(colocarDescendenteEmTorpor.status, 200,
    `descendente entra em torpor antes da quebra da linhagem: ${JSON.stringify(colocarDescendenteEmTorpor.json)}`);
  assert.equal(dados(descendenteVivo).__vampiro.torporDentroCaixao, true);

  const danoAlvoProfundo = await danoLetal(c, alvoProfundo);
  assert.equal(danoAlvoProfundo.status, 200, "HP zero do progenitor inicia torpor com caixão intacto");
  assert.equal(morte(alvoProfundo), 0);
  const destruirAlvoProfundo = await req(
    BASE, "DELETE", `/characters/${alvoProfundo}/inventario/${caixaoAlvoProfundo}`,
    { cookie: c.cookieMestre },
  );
  assert.equal(destruirAlvoProfundo.status, 200, `destruir caixão do progenitor: ${JSON.stringify(destruirAlvoProfundo.json)}`);
  assert.equal(destruirAlvoProfundo.json.morteDefinitiva, true);

  assert.equal(morte(descendenteJaMorto), 1,
    "descendente com morte vigente não recebe uma segunda epoch");
  assert.equal(ocorrencias(descendenteJaMorto), 1,
    "ocorrência anterior do descendente já morto permanece única");
  assert.equal(morte(descendenteAbaixoDoMorto), 1,
    "a travessia continua abaixo do descendente que já estava morto");
  assert.equal(ocorrencias(descendenteAbaixoDoMorto), 1);
  assert.equal(morte(descendenteRessuscitado), 1,
    "descendente com morte revertida recebe nova epoch de morte");
  assert.equal(dados(descendenteRessuscitado).__morte.length, 2,
    "a epoch anterior revertida permanece no histórico");
  assert.equal(ocorrencias(descendenteRessuscitado), 2,
    "a morte anterior permanece no histórico e a cascata cria uma nova ocorrência própria");
  assert.equal(morte(descendenteVivo), 1,
    "descendente ainda vivo é encerrado pela cascata");
  assert.equal(dados(descendenteVivo).__vampiro.torporDentroCaixao, false,
    "morte em cascata encerra o estado físico de torpor do descendente");
  assert.equal(dados(descendenteVivo).__vampiro.torporInicioMundoMs, null,
    "morte em cascata remove o prazo de torpor para não bloquear ticks futuros");
  assert.equal(morte(raizProfunda), 0,
    "a cascata não sobe para o ancestral do progenitor morto");
  assert.equal(morte(irmaoDoAlvo), 0,
    "a cascata não atinge o irmão que está fora da subárvore");

  // Ciclo real de relógio: entrada no caixão com HP positivo é permitida;
  // no prazo, o vampiro acorda a 25% do máximo.

  const vampiroVinteCinco = await criarVampiro(c, "Vampiro desperta a 25 por cento");
  const caixaoVinteCinco = await criarCaixao(c, vampiroVinteCinco, "Caixão despertar 25");
  assert.equal((await vincular(c, vampiroVinteCinco, caixaoVinteCinco)).status, 201);
  const colocarVinteCinco = await req(BASE, "POST",
    `/characters/${vampiroVinteCinco}/vampiro/torpor`, {
      cookie: c.cookieMestre, body: { acao: "colocar" },
    });
  assert.equal(colocarVinteCinco.status, 200,
    `entrada no caixão com HP positivo: ${JSON.stringify(colocarVinteCinco.json)}`);
  assert.equal(dados(vampiroVinteCinco).__vampiro.torporDentroCaixao, true);

  // Outro vampiro chega a HP 0 antes de entrar. Saldo legado sem origem
  // comprovada não pode satisfazer a exceção de despertar.
  const vampiroSemSangue = await criarVampiro(c, "Vampiro aguarda sangue armazenado");
  const caixaoSemSangue = await criarCaixao(c, vampiroSemSangue, "Caixão aguarda sangue");
  assert.equal((await vincular(c, vampiroSemSangue, caixaoSemSangue)).status, 201);
  const danoAntesDoTorpor = await danoLetal(c, vampiroSemSangue);
  assert.equal(danoAntesDoTorpor.status, 200);
  const colocarSemSangue = await req(BASE, "POST",
    `/characters/${vampiroSemSangue}/vampiro/torpor`, {
      cookie: c.cookieMestre, body: { acao: "colocar" },
    });
  assert.equal(colocarSemSangue.status, 200);
  // Simula saldo histórico sem origem rastreável: não deve ser consumido
  // nem aceito como prova de doador na hora do despertar.
  const fichaComSaldoLegado = dados(vampiroSemSangue);
  fichaComSaldoLegado.__sangue = { saldo: 1, usos: {}, historico: [] };
  dbRun("update characters set data=? where id=?",
    JSON.stringify(fichaComSaldoLegado), vampiroSemSangue);

  const avancarDoisDias = await req(BASE, "POST",
    `/campaigns/${c.campId}/relogio/avancar`, {
      cookie: c.cookieMestre,
      body: { tipo: "periodo", periodo: { dias: 2 }, comandoId: "torpor-despertar-duas-noites-001" },
    });
  assert.equal(avancarDoisDias.status, 200,
    `avançar duas noites: ${JSON.stringify(avancarDoisDias.json)}`);

  const estadoDespertado25 = dados(vampiroVinteCinco);
  assert.equal(estadoDespertado25.__hp.atual, 2.5,
    "sem HP persistido, usa o máximo canônico e desperta com 25%");
  assert.equal(estadoDespertado25.__vampiro.torporDentroCaixao, false);
  assert.equal(estadoDespertado25.__vampiro.torporInicioMundoMs, null);

  const estadoAguardandoSangue = dados(vampiroSemSangue);
  assert.equal(estadoAguardandoSangue.__hp.atual, 0);
  assert.equal(estadoAguardandoSangue.__vampiro.torporDentroCaixao, true,
    "HP 0 sem sangue mantém o vampiro no torpor após o prazo");
  assert.equal(estadoAguardandoSangue.__vampiro.torporInicioMundoMs !== null, true);
  assert.equal(estadoAguardandoSangue.__sangue?.saldo, 1,
    "saldo legado continua armazenado, mas não prova origem");
  assert.equal(estadoAguardandoSangue.__sangue?.fontes, undefined,
    "ledger legado não recebe proveniência fabricada");

  // Sangue armazenado de criatura não vampírica com origem preservada é
  // válido; o despertar consome uma única unidade do lote comprovado.
  const doadorDespertar = await criarDoadorHumano(c, "Humano doador do despertar");
  const fichaComSangueArmazenado = dados(vampiroSemSangue);
  fichaComSangueArmazenado.__sangue = {
    saldo: 1,
    usos: {},
    historico: [],
    fontes: [{
      origem: "alimentacao",
      doadorCharacterId: doadorDespertar,
      categoriaDoador: "H",
      quantidade: 1,
      restante: 1,
      em: new Date().toISOString(),
    }],
  };
  dbRun("update characters set data=? where id=?",
    JSON.stringify(fichaComSangueArmazenado), vampiroSemSangue);
  const avancarAposSangue = await req(BASE, "POST",
    `/campaigns/${c.campId}/relogio/avancar`, {
      cookie: c.cookieMestre,
      body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: "torpor-despertar-com-sangue-002" },
    });
  assert.equal(avancarAposSangue.status, 200,
    `avançar após abastecer sangue: ${JSON.stringify(avancarAposSangue.json)}`);
  const estadoDespertadoComSangue = dados(vampiroSemSangue);
  assert.equal(estadoDespertadoComSangue.__hp.atual, 1);
  assert.equal(estadoDespertadoComSangue.__sangue.saldo, 0,
    "exatamente 1 ponto de sangue comprovado é debitado");
  assert.equal(estadoDespertadoComSangue.__sangue.fontes.length, 0,
    "o lote do doador fica totalmente consumido");
  assert.equal(estadoDespertadoComSangue.__vampiro.torporDentroCaixao, false);
  assert.equal(estadoDespertadoComSangue.__vampiro.torporInicioMundoMs, null);

  // Estados vampíricos inconsistentes são visíveis em auditoria, sem
  // inferir morte nem criar um evento novo a cada tentativa/tick.
  const contarInconsistencias = (characterId, motivo) => dbGet(
    `select count(*) as n from audit_logs
     where campaign_id=? and action='vampiro_estado_inconsistente'
       and json_extract(detail,'$.characterId')=?
       and json_extract(detail,'$.motivo')=?`,
    c.campId, characterId, motivo,
  )?.n ?? 0;

  const vampiroSemMetadata = await criarVampiro(c, "Vampiro sem metadata de caixão");
  const danoSemMetadata = await danoLetal(c, vampiroSemMetadata);
  assert.equal(danoSemMetadata.status, 200,
    `HP zero sem metadata: ${JSON.stringify(danoSemMetadata.json)}`);
  assert.equal(morte(vampiroSemMetadata), 0,
    "falta de metadata não pode ser interpretada como caixão destruído");
  assert.equal(contarInconsistencias(
    vampiroSemMetadata, "metadata_vampirica_ausente_ou_invalida",
  ), 1, "metadata ausente gera uma ocorrência administrativa");
  await danoLetal(c, vampiroSemMetadata);
  assert.equal(contarInconsistencias(
    vampiroSemMetadata, "metadata_vampirica_ausente_ou_invalida",
  ), 1, "repetir a tentativa de dano não duplica a ocorrência administrativa");
  const caixaoReconciliacaoMetadata = await criarCaixao(
    c, vampiroSemMetadata, "Caixão para reconciliar metadata ausente",
  );
  const repararMetadataSemConfirmacao = await req(BASE, "POST",
    `/characters/${vampiroSemMetadata}/vampiro/caixao`, {
      cookie: c.cookieMestre,
      body: { inventoryEntryId: caixaoReconciliacaoMetadata, progenitorCharacterId: null },
    });
  assert.equal(repararMetadataSemConfirmacao.status, 409,
    "uma inconsistência pendente exige confirmação explícita de reconciliação");
  const repararMetadata = await req(BASE, "POST",
    `/characters/${vampiroSemMetadata}/vampiro/caixao`, {
      cookie: c.cookieMestre,
      body: {
        inventoryEntryId: caixaoReconciliacaoMetadata,
        progenitorCharacterId: null,
        reconciliar: true,
      },
    });
  assert.equal(repararMetadata.status, 201,
    `reconciliação de metadata ausente: ${JSON.stringify(repararMetadata.json)}`);
  assert.equal(repararMetadata.json?.reconciliado, true);
  assert.equal(repararMetadata.json?.geracao, 1);
  assert.equal(dados(vampiroSemMetadata).__vampiro.torporDentroCaixao, false,
    "reconciliação sem prova de entrada física não inventa torpor");
  assert.equal(morte(vampiroSemMetadata), 0,
    "reconciliação nunca converte HP zero em destruição/morte");
  assert.equal(dbGet(
    `select count(*) as n from audit_logs where campaign_id=?
     and action='vampiro_estado_inconsistente'
     and json_extract(detail,'$.characterId')=?
     and json_extract(detail,'$.status')='reconciliacao_mestre_pendente'`,
    c.campId, vampiroSemMetadata,
  )?.n ?? -1, 0, "alerta fica marcado como reconciliado");
  assert.equal(dbGet(
    `select count(*) as n from audit_logs where campaign_id=?
     and action='vampiro_estado_reconciliado'
     and json_extract(detail,'$.characterId')=?`,
    c.campId, vampiroSemMetadata,
  )?.n ?? -1, 1, "reconciliação gera trilha administrativa própria");

  const vampiroMarcadorInvalido = await criarVampiro(c, "Vampiro com marcador de caixão inválido");
  const itemMarcadorInvalido = await criarCaixao(c, vampiroMarcadorInvalido, "Caixão marcador inválido");
  assert.equal((await vincular(c, vampiroMarcadorInvalido, itemMarcadorInvalido)).status, 201);
  const entradaMarcadorInvalido = await req(BASE, "POST",
    `/characters/${vampiroMarcadorInvalido}/vampiro/torpor`, {
      cookie: c.cookieMestre, body: { acao: "colocar" },
    });
  assert.equal(entradaMarcadorInvalido.status, 200);
  const inicioTorporAntesReconciliacao = dados(vampiroMarcadorInvalido).__vampiro.torporInicioMundoMs;
  dbRun("update inventory_entries set data=? where id=?",
    JSON.stringify({}), itemMarcadorInvalido);

  for (const comandoId of ["torpor-marker-invalido-001", "torpor-marker-invalido-002"]) {
    const tickInvalido = await req(BASE, "POST",
      `/campaigns/${c.campId}/relogio/avancar`, {
        cookie: c.cookieMestre,
        body: { tipo: "periodo", periodo: { horas: 1 }, comandoId },
      });
    assert.equal(tickInvalido.status, 200,
      `tick com marcador de caixão inválido: ${JSON.stringify(tickInvalido.json)}`);
  }
  assert.equal(dados(vampiroMarcadorInvalido).__vampiro.torporDentroCaixao, true,
    "marcador inválido bloqueia o despertar sem presumir destruição/retirada");
  assert.equal(morte(vampiroMarcadorInvalido), 0);
  assert.equal(contarInconsistencias(
    vampiroMarcadorInvalido, "marcador_caixao_invalido",
  ), 1, "ticks repetidos mantêm uma única ocorrência administrativa");

  const vinculoSemReconciliacao = await req(BASE, "POST",
    `/characters/${vampiroMarcadorInvalido}/vampiro/caixao`, {
      cookie: c.cookieMestre,
      body: { inventoryEntryId: itemMarcadorInvalido, progenitorCharacterId: null },
    });
  assert.equal(vinculoSemReconciliacao.status, 409,
    "marcador inconsistente não pode ser sobrescrito sem ação explícita do Mestre");
  const repararMarcador = await req(BASE, "POST",
    `/characters/${vampiroMarcadorInvalido}/vampiro/caixao`, {
      cookie: c.cookieMestre,
      body: {
        inventoryEntryId: itemMarcadorInvalido,
        progenitorCharacterId: null,
        reconciliar: true,
      },
    });
  assert.equal(repararMarcador.status, 201,
    `reconciliação do marcador: ${JSON.stringify(repararMarcador.json)}`);
  assert.equal(repararMarcador.json?.reconciliado, true);
  assert.equal(repararMarcador.json?.torporPreservado, true,
    "a metadata íntegra e o mesmo item provam que o torpor pode ser preservado");
  assert.equal(dados(vampiroMarcadorInvalido).__vampiro.torporDentroCaixao, true);
  assert.equal(dados(vampiroMarcadorInvalido).__vampiro.torporInicioMundoMs, inicioTorporAntesReconciliacao,
    "reparar o marcador não reinicia nem zera o prazo de torpor");
  assert.equal(lerMarcadorDb(vampiroMarcadorInvalido, itemMarcadorInvalido), true,
    "o marcador server-managed volta a coincidir com o proprietário e o item");
  assert.equal(dbGet(
    `select count(*) as n from audit_logs where campaign_id=?
     and action='vampiro_estado_inconsistente'
     and json_extract(detail,'$.characterId')=?
     and json_extract(detail,'$.status')='reconciliacao_mestre_pendente'`,
    c.campId, vampiroMarcadorInvalido,
  )?.n ?? -1, 0);
  assert.equal(dbGet(
    `select count(*) as n from audit_logs where campaign_id=?
     and action='vampiro_estado_reconciliado'
     and json_extract(detail,'$.characterId')=?`,
    c.campId, vampiroMarcadorInvalido,
  )?.n ?? -1, 1);

  console.log("N-VAMP HTTP: homologação funcional concluída com sucesso.");
} finally {
  await encerrarServidor(proc).catch(() => {});
  limparDir(DIR);
}

function lerMarcadorDb(characterId, itemId) {
  const raw = dbGet("select data from inventory_entries where id=? and character_id=?", itemId, characterId)?.data;
  if (!raw) return false;
  const dadosItem = typeof raw === "string" ? JSON.parse(raw) : raw;
  const marcador = dadosItem?.__caixaoVampirico;
  return marcador?.ownerCharacterId === characterId && marcador?.inventoryEntryId === itemId;
}

function lerEstadoDb(characterId) {
  return dados(characterId).__vampiro;
}
