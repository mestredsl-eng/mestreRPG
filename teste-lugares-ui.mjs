// Homologação visual da aba Lugares físicos da campanha.
// Prova cadastro via UI de casa, igreja/templo e tipo personalizado,
// associação ao território e posição utilizável pelo estimador de distância.
import { chromium } from "playwright";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, req, encerrarServidor, limparDir, comDb, abrirDb,
  selecionarAbaCampanha,
} from "./teste-base.mjs";

const DIR = dirTeste("lugares-ui");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const ARQ = join(DIR, "arquivos", "campanhas");
const BKS = join(DIR, "backups");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc, browser, pass = 0, fail = 0;
const t = (nome, ok, detalhe = "") => {
  if (ok) { pass++; console.log("  ok", nome); }
  else { fail++; console.log("  FALHOU", nome, detalhe); }
};

const fonteLugares = readFileSync("site/src/paginas/Lugares.tsx", "utf8");
const inicioCallbackConflito = fonteLugares.indexOf("const buscarVersaoAtualMarcador = useCallback");
const fimCallbackConflito = fonteLugares.indexOf("  useEffect(() => {", inicioCallbackConflito);
const callbackConflito = inicioCallbackConflito >= 0 && fimCallbackConflito > inicioCallbackConflito
  ? fonteLugares.slice(inicioCallbackConflito, fimCallbackConflito)
  : "";
t("recuperação de conflito acompanha personagem e papel atuais",
  callbackConflito.includes("}, [campaignId, personagemId, souMestre]);"));

const inicioCallbackMaisCaminhos = fonteLugares.indexOf("const carregarMaisCaminhos = useCallback");
const fimCallbackMaisCaminhos = fonteLugares.indexOf("  useEffect(() => {", inicioCallbackMaisCaminhos);
const callbackMaisCaminhos = inicioCallbackMaisCaminhos >= 0 && fimCallbackMaisCaminhos > inicioCallbackMaisCaminhos
  ? fonteLugares.slice(inicioCallbackMaisCaminhos, fimCallbackMaisCaminhos)
  : "";
const inicioEfeitoCaminhos = fonteLugares.lastIndexOf("  useEffect(() => {", fonteLugares.indexOf("void api.caminhosPagina(campaignId, { limite: 50 })"));
const fimEfeitoCaminhos = fonteLugares.indexOf("}, [campaignId, editorAberto, souMestre]);", inicioEfeitoCaminhos);
const efeitoCaminhos = inicioEfeitoCaminhos >= 0 && fimEfeitoCaminhos > inicioEfeitoCaminhos
  ? fonteLugares.slice(inicioEfeitoCaminhos, fimEfeitoCaminhos)
  : "";
t("paginação de caminhos descarta respostas da campanha/editor anterior",
  callbackMaisCaminhos.includes("const geracao = geracaoCaminhos.current;")
  && callbackMaisCaminhos.includes("if (geracao !== geracaoCaminhos.current) return;")
  && callbackMaisCaminhos.includes("if (geracao === geracaoCaminhos.current) setCarregandoMaisCaminhos(false);")
  && efeitoCaminhos.includes("const geracao = ++geracaoCaminhos.current;")
  && efeitoCaminhos.includes("geracaoCaminhos.current += 1;")
  && efeitoCaminhos.includes("if (!ativo || geracao !== geracaoCaminhos.current) return;"));

async function login(page) {
  await page.goto(BASE);
  await page.getByLabel("Usuário").fill("mestre_teste");
  await page.getByLabel("Senha").fill("senha-forte-123");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await page.getByText("Servidor online").waitFor({ timeout: 15000 });
}

async function abrirCampanha(page) {
  await page.getByRole("button", { name: "Campanhas" }).click();
  await page.getByText("Campanha Lugares UI", { exact: true }).first().click();
  await selecionarAbaCampanha(page, "Lugares");
  await page.getByRole("heading", { name: "Lugares físicos", exact: true }).waitFor({ timeout: 10000 });
}

async function cadastrar(page, { nome, tipo, custom, territorio, x, y }) {
  await page.getByRole("button", { name: "Cadastrar lugar", exact: true }).first().click();
  const form = page.locator("form.formulario").last();
  await form.getByLabel("Nome").fill(nome);
  await form.getByLabel("Tipo de lugar").selectOption(String(tipo));
  if (tipo === "__custom__") await form.getByLabel("Tipo personalizado").fill(custom);
  if (territorio) await form.getByLabel("Território").selectOption(territorio);
  if (x !== undefined && y !== undefined) {
    await form.getByLabel("Coordenada X").fill(String(x));
    await form.getByLabel("Coordenada Y").fill(String(y));
  }
  await form.getByRole("button", { name: "Cadastrar lugar", exact: true }).click();
  await page.getByText(nome, { exact: true }).waitFor({ timeout: 10000 });
  return true;
}

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: ARQ, backups: BKS });
  proc.stderr.on("data", () => {});
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, { campanha: "Campanha Lugares UI" });
  const { campId, cookieMestre } = c;

  const planoIndices = comDb(BANCO, (db) => {
    const nomes = {
      lugaresAtivos: db.pragma("index_list(world_places)").map((i) => i.name),
      lugaresTodos: db.pragma("index_list(world_places)").map((i) => i.name),
      lugaresMapa: db.pragma("index_list(world_places)").map((i) => i.name),
      lugaresPendentes: db.pragma("index_list(world_places)").map((i) => i.name),
      caminhos: db.pragma("index_list(world_routes)").map((i) => i.name),
      imagens: db.pragma("index_list(files)").map((i) => i.name),
      pedidos: db.pragma("index_list(shop_orders)").map((i) => i.name),
      inventario: db.pragma("index_list(inventory_entries)").map((i) => i.name),
      catalogo: db.pragma("index_list(item_templates)").map((i) => i.name),
      membros: db.pragma("index_list(memberships)").map((i) => i.name),
      orgaos: db.pragma("index_list(public_organs)").map((i) => i.name),
      territorios: db.pragma("index_list(territories)").map((i) => i.name),
      historicoCivil: db.pragma("index_list(civil_registry_events)").map((i) => i.name),
      historicoMensagens: db.pragma("index_list(chat_messages)").map((i) => i.name),
      historicoTestes: db.pragma("index_list(tests)").map((i) => i.name),
      historicoRolagens: db.pragma("index_list(rolls)").map((i) => i.name),
      historicoAuditorias: db.pragma("index_list(audit_logs)").map((i) => i.name),
    };
    const plano = (sql, ...params) => db.prepare("EXPLAIN QUERY PLAN " + sql)
      .all(...params).map((linha) => linha.detail).join(" | ");
    return {
      nomes,
      ativos: plano("SELECT id FROM world_places WHERE campaign_id=? AND arquivado=0 ORDER BY created_at ASC,id ASC LIMIT 51", campId),
      todos: plano("SELECT id FROM world_places WHERE campaign_id=? ORDER BY created_at ASC,id ASC LIMIT 51", campId),
      mapa: plano("SELECT id FROM world_places WHERE campaign_id=? AND arquivado=0 AND mapa_file_id=? AND pos_x IS NOT NULL ORDER BY created_at ASC,id ASC LIMIT 201", campId, "mapa-teste"),
      pendentes: plano("SELECT id FROM world_places WHERE campaign_id=? AND arquivado=0 AND pos_x IS NULL ORDER BY created_at ASC,id ASC LIMIT 51", campId),
      caminhos: plano("SELECT id FROM world_routes WHERE campaign_id=? AND arquivado=0 ORDER BY id ASC LIMIT 51", campId),
      imagens: plano("SELECT id FROM files WHERE campaign_id=? AND status='aprovado' AND mime_type LIKE 'image/%' ORDER BY created_at DESC,id DESC LIMIT 51", campId),
      pedidos: plano("SELECT id FROM shop_orders WHERE campaign_id=? AND buyer_character_id=? ORDER BY created_at DESC,id DESC LIMIT 31", campId, "personagem-teste"),
      pedidosDirecao: plano("SELECT id FROM shop_orders WHERE campaign_id=? AND buyer_character_id=? AND direction=? ORDER BY created_at DESC,id DESC LIMIT 31", campId, "personagem-teste", "compra"),
      inventario: plano("SELECT id FROM inventory_entries WHERE character_id=? ORDER BY name ASC,id ASC LIMIT 51", "personagem-teste"),
      catalogo: plano("SELECT id FROM item_templates WHERE campaign_id=? AND is_active=1 AND (name LIKE ? OR category LIKE ?) ORDER BY name ASC,id ASC LIMIT 51", campId, "%busca%", "%busca%"),
      membros: plano("SELECT memberships.id FROM memberships INNER JOIN users ON memberships.user_id=users.id WHERE memberships.campaign_id=? AND memberships.status=? AND memberships.role<>? AND (users.display_name LIKE ? OR users.username LIKE ?) ORDER BY memberships.joined_at ASC,memberships.id ASC LIMIT 31", campId, "ativo", "mestre", "%busca%", "%busca%"),
      orgaos: plano("SELECT id FROM public_organs WHERE campaign_id=? ORDER BY nome ASC,id ASC LIMIT 51", campId),
      contagemOrgaosTerritorio: plano("SELECT territory_id,count(*) FROM public_organs WHERE campaign_id=? AND territory_id IS NOT NULL GROUP BY territory_id", campId),
      territorios: plano("SELECT id FROM territories WHERE campaign_id=? ORDER BY nome ASC,id ASC LIMIT 501", campId),
      filhosTerritorios: plano("SELECT id FROM territories WHERE campaign_id=? AND parent_id=? ORDER BY nome ASC,id ASC LIMIT 501", campId, "pai-teste"),
      historicoMensagens: plano("SELECT id FROM chat_messages WHERE campaign_id=? AND session_id=? ORDER BY created_at ASC,id ASC LIMIT 101", campId, "sessao-teste"),
      historicoTestes: plano("SELECT id FROM tests WHERE campaign_id=? AND session_id=? ORDER BY created_at ASC,id ASC LIMIT 101", campId, "sessao-teste"),
      historicoRolagens: plano("SELECT id FROM rolls WHERE campaign_id=? AND session_id=? ORDER BY created_at ASC,id ASC LIMIT 101", campId, "sessao-teste"),
      historicoAuditorias: plano("SELECT id FROM audit_logs WHERE campaign_id=? AND created_at>=? AND created_at<=? ORDER BY created_at ASC,id ASC LIMIT 101", campId, 1, 9999999999999),
      historicoCivilOrgao: plano("SELECT id FROM civil_registry_events WHERE campaign_id=? AND organ_id=? ORDER BY created_at DESC,id DESC LIMIT 51", campId, "orgao-teste"),
      historicoCivilPersonagem: plano("SELECT id FROM civil_registry_events WHERE campaign_id=? AND character_id=? ORDER BY created_at DESC,id DESC LIMIT 51", campId, "personagem-teste"),
    };
  });
  t("SQLite mantém índices compostos para diretório, pinos, pendentes, caminhos e imagens",
    planoIndices.nomes.lugaresAtivos.includes("world_places_campaign_archive_created_idx")
      && planoIndices.nomes.lugaresTodos.includes("world_places_campaign_created_idx")
      && planoIndices.nomes.lugaresMapa.includes("world_places_campaign_archive_map_created_idx")
      && planoIndices.nomes.lugaresPendentes.includes("world_places_campaign_archive_pos_created_idx")
      && planoIndices.nomes.caminhos.includes("world_routes_campaign_archive_id_idx")
      && planoIndices.nomes.imagens.includes("files_campaign_status_created_idx")
      && planoIndices.nomes.pedidos.includes("shop_orders_character_created_idx")
      && planoIndices.nomes.pedidos.includes("shop_orders_character_direction_created_idx")
      && planoIndices.nomes.inventario.includes("inventory_entries_character_name_id_idx")
      && planoIndices.nomes.catalogo.includes("item_templates_campaign_active_name_id_idx")
      && planoIndices.nomes.membros.includes("memberships_campaign_status_joined_id_idx")
      && planoIndices.nomes.historicoMensagens.includes("chat_messages_campaign_session_created_idx")
      && planoIndices.nomes.historicoTestes.includes("tests_campaign_session_created_idx")
      && planoIndices.nomes.historicoRolagens.includes("rolls_campaign_session_created_idx")
      && planoIndices.nomes.historicoAuditorias.includes("audit_logs_campaign_created_id_idx")
      && planoIndices.nomes.orgaos.includes("organs_campaign_name_id_idx")
      && planoIndices.nomes.orgaos.includes("organs_campaign_territory_idx")
      && planoIndices.nomes.historicoCivil.includes("civil_events_campaign_organ_created_id_idx")
      && planoIndices.nomes.historicoCivil.includes("civil_events_campaign_character_created_id_idx")
      && planoIndices.nomes.territorios.includes("territories_campaign_nome_id_idx")
      && planoIndices.nomes.territorios.includes("territories_campaign_parent_nome_id_idx"),
    JSON.stringify(planoIndices.nomes));
  t("plano SQL da primeira página de Lugares usa índice composto",
    planoIndices.ativos.includes("world_places_campaign_archive_created_idx"),
    planoIndices.ativos);
  t("plano SQL dos pinos filtra pelo mapa sem varrer a campanha",
    planoIndices.mapa.includes("world_places_campaign_archive_map_created_idx"),
    planoIndices.mapa);
  t("plano SQL dos pendentes usa índice por coordenada ausente",
    planoIndices.pendentes.includes("world_places_campaign_archive_pos_created_idx"),
    planoIndices.pendentes);
  t("plano SQL do catálogo que inclui arquivados usa índice composto",
    planoIndices.todos.includes("world_places_campaign_created_idx"),
    planoIndices.todos);
  t("plano SQL das conexões usa índice composto",
    planoIndices.caminhos.includes("world_routes_campaign_archive_id_idx"),
    planoIndices.caminhos);
  t("plano SQL das imagens aprovadas usa índice composto",
    planoIndices.imagens.includes("files_campaign_status_created_idx"),
    planoIndices.imagens);

  t("plano SQL do histórico de pedidos usa índice por personagem e data",
    planoIndices.pedidos.includes("shop_orders_character_created_idx"),
    planoIndices.pedidos);
  t("plano SQL do histórico filtrado por direção usa índice dedicado",
    planoIndices.pedidosDirecao.includes("shop_orders_character_direction_created_idx"),
    planoIndices.pedidosDirecao);
  t("plano SQL do inventário usa índice por personagem, nome e ID",
    planoIndices.inventario.includes("inventory_entries_character_name_id_idx"),
    planoIndices.inventario);
  t("plano SQL do catálogo da loja usa índice por campanha, ativo e nome",
    planoIndices.catalogo.includes("item_templates_campaign_active_name_id_idx"),
    planoIndices.catalogo);
  t("plano SQL do seletor de participantes usa índice de campanha e status",
    planoIndices.membros.includes("memberships_campaign_status_joined_id_idx"),
    planoIndices.membros);
  t("plano SQL do histórico de mensagens usa índice por campanha/sessão/data",
    planoIndices.historicoMensagens.includes("chat_messages_campaign_session_created_idx"), planoIndices.historicoMensagens);
  t("plano SQL dos testes usa índice por campanha/sessão/data",
    planoIndices.historicoTestes.includes("tests_campaign_session_created_idx"), planoIndices.historicoTestes);
  t("plano SQL das rolagens usa índice por campanha/sessão/data",
    planoIndices.historicoRolagens.includes("rolls_campaign_session_created_idx"), planoIndices.historicoRolagens);
  t("plano SQL das auditorias usa índice por campanha/data/ID",
    planoIndices.historicoAuditorias.includes("audit_logs_campaign_created_id_idx"), planoIndices.historicoAuditorias);
  t("plano SQL do diretório de órgãos usa índice por campanha/nome/ID",
    planoIndices.orgaos.includes("organs_campaign_name_id_idx"), planoIndices.orgaos);
  t("plano SQL da contagem de órgãos por território usa índice campanha/território",
    planoIndices.contagemOrgaosTerritorio.includes("organs_campaign_territory_idx"), planoIndices.contagemOrgaosTerritorio);
  t("plano SQL do histórico civil por órgão usa índice de campanha/órgão/data/ID",
    planoIndices.historicoCivilOrgao.includes("civil_events_campaign_organ_created_id_idx"), planoIndices.historicoCivilOrgao);
  t("plano SQL do histórico civil por personagem usa índice de campanha/personagem/data/ID",
    planoIndices.historicoCivilPersonagem.includes("civil_events_campaign_character_created_id_idx"), planoIndices.historicoCivilPersonagem);
  t("plano SQL da árvore territorial usa índice por campanha/nome/ID",
    planoIndices.territorios.includes("territories_campaign_nome_id_idx"), planoIndices.territorios);
  t("plano SQL dos filhos territoriais usa índice por campanha/pai/nome/ID",
    planoIndices.filhosTerritorios.includes("territories_campaign_parent_nome_id_idx"), planoIndices.filhosTerritorios);


  const terr = await req(BASE, "POST", `/campaigns/${campId}/territorios`, {
    cookie: cookieMestre,
    body: { nome: "Manhattan UI", slug: "manhattan-ui", tipo: "borough" },
  });
  const territoryId = terr.json?.territorio?.id;
  t("território de teste criado", terr.status === 201 && !!territoryId, JSON.stringify(terr.json));

  const tipoResp = await req(BASE, "GET", "/place-types", { cookie: cookieMestre });
  const casa = tipoResp.json?.tipos?.find((x) => x.slug === "casa");
  const templo = tipoResp.json?.tipos?.find((x) => x.slug === "templo");
  t("catálogo contém casa e igreja/templo", !!casa && !!templo, JSON.stringify(tipoResp.json?.tipos?.map((x) => x.slug)));

  // Um registro inicial permite provar que a primeira página aparece
  // enquanto a segunda ainda está pendente, sem depender do tamanho real
  // da campanha ou de dezenas de milhares de fixtures.
  const lugarInicial = await req(BASE, "POST", `/campaigns/${campId}/lugares`, {
    cookie: cookieMestre,
    body: {
      nome: "Lugar inicial para carga progressiva",
      tipo: "casa",
      placeTypeId: casa.id,
      territoryId,
      acesso: "livre",
    },
  });
  t("fixture inicial criado", lugarInicial.status === 201, JSON.stringify(lugarInicial.json));

  // Busca do diretório: curingas SQL devem ser pesquisados como texto literal.
  const nonceBuscaLiteral = Date.now().toString(36);
  const nomesBuscaLiteral = [
    { chave: "percentual", literal: `Lugar ${nonceBuscaLiteral} 100% final`, curinga: `Lugar ${nonceBuscaLiteral} 100X final`, termo: `Lugar ${nonceBuscaLiteral} 100%` },
    { chave: "sublinhado", literal: `Lugar ${nonceBuscaLiteral} sala_azul final`, curinga: `Lugar ${nonceBuscaLiteral} salaXazul final`, termo: `Lugar ${nonceBuscaLiteral} sala_azul` },
    { chave: "barra", literal: `Lugar ${nonceBuscaLiteral} rota\\final`, curinga: `Lugar ${nonceBuscaLiteral} rotaXfinal`, termo: `Lugar ${nonceBuscaLiteral} rota\\final` },
  ];
  for (const fixture of nomesBuscaLiteral) {
    const [literal, curinga] = await Promise.all([
      req(BASE, "POST", `/campaigns/${campId}/lugares`, {
        cookie: cookieMestre,
        body: { nome: fixture.literal, tipo: "casa", placeTypeId: casa.id, territoryId, acesso: "livre" },
      }),
      req(BASE, "POST", `/campaigns/${campId}/lugares`, {
        cookie: cookieMestre,
        body: { nome: fixture.curinga, tipo: "casa", placeTypeId: casa.id, territoryId, acesso: "livre" },
      }),
    ]);
    const buscaLiteral = await req(BASE, "GET",
      `/campaigns/${campId}/lugares?busca=${encodeURIComponent(fixture.termo)}&limite=50`,
      { cookie: cookieMestre });
    const encontrados = buscaLiteral.json?.lugares ?? [];
    t(`busca de lugares trata ${fixture.chave} como caractere literal`,
      literal.status === 201 && curinga.status === 201 && buscaLiteral.status === 200
        && encontrados.length === 1 && encontrados[0].nome === fixture.literal,
      JSON.stringify(encontrados.map((lugar) => lugar.nome)));
  }

  const lugarInicialId = lugarInicial.json?.lugar?.id;
  const lugaresPorIds = await req(BASE, "GET",
    `/campaigns/${campId}/lugares?ids=${encodeURIComponent(lugarInicialId)}&incluirArquivados=true&limite=100`,
    { cookie: cookieMestre });
  t("consulta pontual de lugares resolve somente IDs da conexão",
    !!lugarInicialId && lugaresPorIds.status === 200
      && lugaresPorIds.json?.lugares?.length === 1
      && lugaresPorIds.json.lugares[0].id === lugarInicialId,
    JSON.stringify(lugaresPorIds.json?.lugares?.map((lugar) => lugar.id)));

  const lugaresSemPosicao = await req(BASE, "GET",
    `/campaigns/${campId}/lugares?semPosicao=true&limite=50`, { cookie: cookieMestre });
  const lugaresComPosicaoVazios = await req(BASE, "GET",
    `/campaigns/${campId}/lugares?comPosicao=true&limite=50`, { cookie: cookieMestre });
  t("filtro de pendentes retorna só lugares sem coordenadas",
    lugaresSemPosicao.status === 200
      && lugaresSemPosicao.json?.lugares?.some((lugar) => lugar.id === lugarInicialId)
      && !lugaresSemPosicao.json?.lugares?.some((lugar) => lugar.posX !== null || lugar.posY !== null),
    JSON.stringify(lugaresSemPosicao.json?.lugares?.map((lugar) => lugar.nome)));
  t("filtro de posições não inclui lugar sem coordenadas",
    lugaresComPosicaoVazios.status === 200
      && !lugaresComPosicaoVazios.json?.lugares?.some((lugar) => lugar.id === lugarInicialId),
    JSON.stringify(lugaresComPosicaoVazios.json?.lugares?.map((lugar) => lugar.nome)));

  const imagensMapaVazias = await req(BASE, "GET",
    `/campaigns/${campId}/arquivos/mapas?limite=20`, { cookie: cookieMestre });
  t("catálogo enxuto de imagens do mapa responde sem biblioteca integral",
    imagensMapaVazias.status === 200 && Array.isArray(imagensMapaVazias.json?.arquivos)
      && imagensMapaVazias.json?.nextCursor === null,
    JSON.stringify(imagensMapaVazias.json));
  const imagemPendenteId = "mapa-pendente-legado-teste";
  // Esta fixture precisa gravar uma imagem pendente para provar que a
  // consulta pontual por ID preserva itens legados fora do catálogo normal.
  // comDb é intencionalmente somente leitura; use abrirDb apenas neste INSERT.
  const dbFixture = abrirDb(BANCO);
  try {
    const mestre = dbFixture.prepare("select id from users where username=?").get("mestre_teste");
    if (!mestre?.id) throw new Error("Usuário mestre do cenário não encontrado");
    dbFixture.prepare(
      "insert into files (id,campaign_id,file_name,mime_type,status,uploaded_by,visibility,created_at) values (?,?,?,?,?,?,?,?)",
    ).run(imagemPendenteId, campId, "mapa-pendente.png", "image/png", "pendente", mestre.id, "mestre", Date.now());
  } finally {
    dbFixture.close();
  }
  const imagemPendentePorId = await req(BASE, "GET",
    `/campaigns/${campId}/arquivos/mapas?ids=${encodeURIComponent(imagemPendenteId)}`, { cookie: cookieMestre });
  t("consulta por ID preserva mapa legado pendente com status real",
    imagemPendentePorId.status === 200
      && imagemPendentePorId.json?.arquivos?.length === 1
      && imagemPendentePorId.json.arquivos[0].id === imagemPendenteId
      && imagemPendentePorId.json.arquivos[0].status === "pendente",
    JSON.stringify(imagemPendentePorId.json));
  const catalogoSemId = await req(BASE, "GET",
    `/campaigns/${campId}/arquivos/mapas?limite=20`, { cookie: cookieMestre });
  t("catálogo de seleção normal continua ocultando imagens pendentes",
    catalogoSemId.status === 200
      && !catalogoSemId.json?.arquivos?.some((arquivo) => arquivo.id === imagemPendenteId),
    JSON.stringify(catalogoSemId.json?.arquivos?.map((arquivo) => arquivo.id)));
  const imagensMapaLimiteInvalido = await req(BASE, "GET",
    `/campaigns/${campId}/arquivos/mapas?limite=51`, { cookie: cookieMestre });
  t("catálogo de imagens rejeita página acima de 50", imagensMapaLimiteInvalido.status === 400,
    JSON.stringify(imagensMapaLimiteInvalido.json));

  // Number.MAX_SAFE_INTEGER passa no teste de inteiro seguro, mas excede
  // o intervalo temporal aceito por Date; validação só numérica não basta.
  const cursorDataForaDaFaixa = Buffer.from(JSON.stringify({ ms: Number.MAX_SAFE_INTEGER, id: "cursor-invalido" })).toString("base64url");
  const lugaresCursorInvalido = await req(BASE, "GET",
    `/campaigns/${campId}/lugares?cursor=${cursorDataForaDaFaixa}`, { cookie: cookieMestre });
  t("diretório rejeita cursor com timestamp fora do intervalo de Date",
    lugaresCursorInvalido.status === 400, JSON.stringify(lugaresCursorInvalido.json));
  const mapasCursorInvalido = await req(BASE, "GET",
    `/campaigns/${campId}/arquivos/mapas?cursor=${cursorDataForaDaFaixa}`, { cookie: cookieMestre });
  t("catálogo de imagens rejeita cursor com timestamp fora do intervalo de Date",
    mapasCursorInvalido.status === 400, JSON.stringify(mapasCursorInvalido.json));

  const caminhosPaginaVazia = await req(BASE, "GET",
    `/campaigns/${campId}/caminhos?limite=50`, { cookie: cookieMestre });
  t("conexões físicas aceitam consulta paginada de 50", caminhosPaginaVazia.status === 200
    && Array.isArray(caminhosPaginaVazia.json?.caminhos)
    && caminhosPaginaVazia.json?.nextCursor == null,
    JSON.stringify(caminhosPaginaVazia.json));
  const caminhosLimiteInvalido = await req(BASE, "GET",
    `/campaigns/${campId}/caminhos?limite=501`, { cookie: cookieMestre });
  t("conexões físicas rejeitam limite acima de 500", caminhosLimiteInvalido.status === 400,
    JSON.stringify(caminhosLimiteInvalido.json));

  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page);

  let liberarSegundaPagina;
  let avisarSegundaPagina;
  let segundaPaginaSolicitadaFlag = false;
  let lugarDaSegundaPagina = null;
  const segundaPaginaSolicitada = new Promise((resolve) => { avisarSegundaPagina = resolve; });
  const segundaPaginaBloqueada = new Promise((resolve) => { liberarSegundaPagina = resolve; });
  const cursorTeste = "cursor-teste-progressivo";
  const rotaLugares = `**/campaigns/${campId}/lugares**`;
  await page.route(rotaLugares, async (route) => {
    const url = new URL(route.request().url());
    const cursor = url.searchParams.get("cursor");
    if (cursor === cursorTeste) {
      segundaPaginaSolicitadaFlag = true;
      avisarSegundaPagina();
      await segundaPaginaBloqueada;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ lugares: [lugarDaSegundaPagina], nextCursor: null }),
      });
      return;
    }
    if (!cursor) {
      const resposta = await route.fetch();
      const dados = await resposta.json();
      lugarDaSegundaPagina = {
        ...dados.lugares[0],
        id: "lugar-segunda-pagina-teste",
        nome: "Lugar da segunda página",
      };
      await route.fulfill({
        response: resposta,
        json: { ...dados, nextCursor: cursorTeste },
      });
      return;
    }
    await route.continue();
  });

  await abrirCampanha(page);
  await page.getByText("Lugar inicial para carga progressiva", { exact: true }).waitFor({ state: "visible" });
  t("primeira página fica visível imediatamente", await page.getByText("Lugar inicial para carga progressiva", { exact: true }).isVisible());
  t("diretório NÃO solicita páginas seguintes automaticamente", !segundaPaginaSolicitadaFlag);
  t("botão de carregar mais aparece só quando existe cursor", await page.getByRole("button", { name: "Carregar mais lugares" }).isVisible());
  await page.getByRole("button", { name: "Carregar mais lugares" }).click();
  await segundaPaginaSolicitada;
  t("primeira página permanece visível durante a próxima consulta", await page.getByText("Lugar inicial para carga progressiva", { exact: true }).isVisible());
  t("botão sinaliza o carregamento sob demanda", await page.getByRole("button", { name: "Carregando mais lugares…" }).isVisible());
  liberarSegundaPagina();
  await page.getByText("Lugar da segunda página", { exact: true }).waitFor({ state: "visible", timeout: 5000 });
  t("segunda página é anexada após solicitação explícita", await page.getByText("Lugar da segunda página", { exact: true }).isVisible());
  t("botão some quando o cursor termina", await page.getByRole("button", { name: "Carregar mais lugares" }).count() === 0);
  await page.unroute(rotaLugares);

  await cadastrar(page, { nome: "Casa da Avenida", tipo: casa.id, territorio: territoryId, x: 0.12, y: 0.24 });
  t("casa cadastrada pela interface", await page.getByText("Casa da Avenida", { exact: true }).isVisible());
  t("casa mostra posição para estimativa de distância", await page.getByText(/X 0\.120 · Y 0\.240/).count() === 1);

  const lugaresSemMapaPosicionados = await req(BASE, "GET",
    `/campaigns/${campId}/lugares?semMapa=true&comPosicao=true&limite=50`, { cookie: cookieMestre });
  t("filtro do canvas sem imagem retorna só pontos posicionados sem mapa",
    lugaresSemMapaPosicionados.status === 200
      && lugaresSemMapaPosicionados.json?.lugares?.some((lugar) => lugar.nome === "Casa da Avenida")
      && !lugaresSemMapaPosicionados.json?.lugares?.some((lugar) => lugar.nome === "Lugar inicial para carga progressiva"),
    JSON.stringify(lugaresSemMapaPosicionados.json?.lugares?.map((lugar) => lugar.nome)));

  const pinosLeves = await req(BASE, "GET",
    `/campaigns/${campId}/lugares?projecao=mapa&semMapa=true&comPosicao=true&limite=50`,
    { cookie: cookieMestre });
  const pinoCasa = pinosLeves.json?.lugares?.find((lugar) => lugar.nome === "Casa da Avenida");
  t("canvas recebe projeção leve sem dados privados do lugar",
    pinosLeves.status === 200 && !!pinoCasa
      && !("data" in pinoCasa) && !("acessoRegra" in pinoCasa)
      && !("territoryId" in pinoCasa) && typeof pinoCasa.posX === "number",
    JSON.stringify(pinoCasa && Object.keys(pinoCasa)));

  await cadastrar(page, { nome: "Igreja da Praça", tipo: templo.id, territorio: territoryId, x: 0.2, y: 0.3 });
  t("igreja/templo cadastrado pela interface", await page.getByText("Igreja da Praça", { exact: true }).isVisible());

  await cadastrar(page, { nome: "Casa Noturna Privada", tipo: "__custom__", custom: "casa_prostituicao", territorio: territoryId, x: 0.35, y: 0.4 });
  t("tipo não catalogado cadastrado como personalizado", await page.getByText("Casa Noturna Privada", { exact: true }).isVisible()
    && await page.getByText("casa_prostituicao", { exact: true }).isVisible());

  const lugares = await req(BASE, "GET", `/campaigns/${campId}/lugares?limite=200`, { cookie: cookieMestre });
  const nomesQuatroLugaresPrincipais = new Set([
    "Lugar inicial para carga progressiva", "Casa da Avenida", "Igreja da Praça", "Casa Noturna Privada",
  ]);
  const lugaresPrincipais = (lugares.json?.lugares ?? []).filter((lugar) => nomesQuatroLugaresPrincipais.has(lugar.nome));
  t("quatro lugares principais persistidos no backend",
    lugares.status === 200 && lugaresPrincipais.length === 4,
    JSON.stringify(lugaresPrincipais.map((x) => x.nome)));
  const territorios = await req(BASE, "GET", `/campaigns/${campId}/territorios`, { cookie: cookieMestre });
  t("cadastro de lugares não alterou a hierarquia territorial", territorios.json?.territorios?.length === 1
    && territorios.json.territorios[0].id === territoryId);
  const rota = `/campaigns/${campId}`;
  const marcadores = `${rota}/mapa/marcadores`;
  const criado = await req(BASE, "POST", marcadores, {
    cookie: cookieMestre, body: { tipo: "pista", titulo: "Pista restaurada" },
  });
  const pacote = await req(BASE, "GET", `${rota}/exportar`, { cookie: cookieMestre });
  const alterado = await req(BASE, "PATCH", `${marcadores}/${criado.json.id}`, {
    cookie: cookieMestre, body: { titulo: "Pista anterior", expectedUpdatedAt: criado.json.updatedAt },
  });
  t("marcador alterado após exportação", alterado.status === 200);
  const requisicoesEditor = [];
  page.on("request", (request) => {
    if (request.method() !== "GET") return;
    const url = new URL(request.url());
    const caminhoApi = url.pathname.replace(/^\/api(?=\/)/, "");
    if (caminhoApi === `/campaigns/${campId}/arquivos`
      || caminhoApi === `/campaigns/${campId}/arquivos/mapas`
      || caminhoApi === `/campaigns/${campId}/characters`
      || caminhoApi === `/campaigns/${campId}/lugares`
      || caminhoApi === `/campaigns/${campId}/caminhos`) {
      requisicoesEditor.push({ path: caminhoApi, query: url.searchParams.toString() });
    }
  });
  await page.getByRole("button", { name: "Editor do mapa" }).click();
  await page.getByLabel("Buscar imagem de mapa").waitFor({ state: "visible", timeout: 5000 });
  t("abrir Editor não busca endpoints para o formulário de conexão antes de abri-lo",
    !requisicoesEditor.some((item) => item.path === `/campaigns/${campId}/lugares`
      && item.query.includes("incluirArquivados=true")),
    JSON.stringify(requisicoesEditor));
  await page.getByRole("button", { name: "Novo caminho", exact: true }).click();
  const respostaBuscaEndpoints = page.waitForResponse((resposta) => {
    const url = new URL(resposta.url());
    const caminhoApi = url.pathname.replace(/^\/api(?=\/)/, "");
    return resposta.request().method() === "GET"
      && caminhoApi === `/campaigns/${campId}/lugares`
      && url.searchParams.get("busca") === "Casa da Avenida";
  }, { timeout: 10000 });
  await page.getByLabel("Buscar lugar para conexão").fill("Casa da Avenida");
  await respostaBuscaEndpoints;
  await page.getByLabel("Origem").locator("option", { hasText: "Casa da Avenida" }).waitFor({ state: "attached" });
  t("Editor pesquisa endpoints por nome sem carregar toda a árvore",
    requisicoesEditor.some((item) => item.path === `/campaigns/${campId}/lugares`
      && item.query.includes("busca=Casa+da+Avenida") && item.query.includes("limite=50")),
    JSON.stringify(requisicoesEditor));
  t("Editor busca somente imagens aprovadas pelo endpoint dedicado",
    requisicoesEditor.some((item) => item.path === `/campaigns/${campId}/arquivos/mapas`
      && item.query.includes("limite=50")),
    JSON.stringify(requisicoesEditor));
  t("Editor busca somente a primeira página de conexões ao abrir",
    requisicoesEditor.some((item) => item.path === `/campaigns/${campId}/caminhos`
      && item.query.includes("limite=50") && !item.query.includes("cursor=")),
    JSON.stringify(requisicoesEditor));
  t("Editor não solicita a biblioteca de arquivos inteira",
    !requisicoesEditor.some((item) => item.path === `/campaigns/${campId}/arquivos`),
    JSON.stringify(requisicoesEditor));
  t("Editor não varre todos os personagens ao abrir",
    !requisicoesEditor.some((item) => item.path === `/campaigns/${campId}/characters`),
    JSON.stringify(requisicoesEditor));
  await page.locator(".editor-form-caminho").getByRole("button", { name: "Cancelar", exact: true }).click();
  const item = page.locator(".editor-marcador-item");
  const requisicoesPersonagens = [];
  page.on("request", (request) => {
    if (request.method() !== "GET") return;
    const url = new URL(request.url());
    const caminhoApi = url.pathname.replace(/^\/api(?=\/)/, "");
    if (caminhoApi === `/campaigns/${campId}/characters`) {
      requisicoesPersonagens.push(url.searchParams.toString());
    }
  });
  const requisicoesLugaresMarcador = [];
  page.on("request", (request) => {
    if (request.method() !== "GET") return;
    const url = new URL(request.url());
    const caminhoApi = url.pathname.replace(/^\/api(?=\/)/, "");
    if (caminhoApi === `/campaigns/${campId}/lugares`) {
      requisicoesLugaresMarcador.push(url.searchParams.toString());
    }
  });
  await page.getByRole("button", { name: "Novo marcador", exact: true }).click();
  const respostaBuscaMarcador = page.waitForResponse((resposta) => {
    const url = new URL(resposta.url());
    const caminhoApi = url.pathname.replace(/^\/api(?=\/)/, "");
    return resposta.request().method() === "GET"
      && caminhoApi === `/campaigns/${campId}/lugares`
      && url.searchParams.get("busca") === "Casa da Avenida";
  }, { timeout: 10000 });
  await page.getByLabel("Buscar lugar associado").fill("Casa da Avenida");
  await respostaBuscaMarcador;
  t("seletor de lugar associado pesquisa sob demanda em páginas de 50",
    requisicoesLugaresMarcador.some((query) => query.includes("busca=Casa+da+Avenida") && query.includes("limite=50")),
    JSON.stringify(requisicoesLugaresMarcador));
  await page.getByLabel("Lugar associado").locator("option", { hasText: "Casa da Avenida" }).waitFor({ state: "attached" });
  await page.getByLabel("Visibilidade").selectOption("descoberta");
  const respostaBuscaDescobridores = page.waitForResponse((resposta) => {
    const url = new URL(resposta.url());
    const caminhoApi = url.pathname.replace(/^\/api(?=\/)/, "");
    return resposta.request().method() === "GET"
      && caminhoApi === `/campaigns/${campId}/characters`
      && url.searchParams.get("q") === "nome-sem-resultados-teste";
  }, { timeout: 10000 });
  await page.getByLabel("Buscar personagens que descobriram").fill("nome-sem-resultados-teste");
  await respostaBuscaDescobridores;
  t("seletor de descobridores pesquisa personagens sob demanda em páginas de 50",
    requisicoesPersonagens.some((query) => query.includes("q=nome-sem-resultados-teste") && query.includes("limite=50")),
    JSON.stringify(requisicoesPersonagens));
  await page.locator(".editor-marcador-form").getByRole("button", { name: "Cancelar", exact: true }).click();
  await item.filter({ hasText: "Pista anterior" }).getByRole("button", { name: "Editar" }).click();
  const form = page.locator(".editor-marcador-form");
  await form.getByLabel("Título").fill("Rascunho antigo");
  const restauracao = await req(BASE, "POST", "/campaigns/importar", {
    cookie: cookieMestre, body: { pacote: pacote.json, modo: "substituir", campaignId: campId, confirmacao: "SUBSTITUIR" },
  });
  t("substituição aplicada com editor aberto", restauracao.status === 200, JSON.stringify(restauracao.json));
  await form.waitFor({ state: "detached", timeout: 5000 });
  await item.filter({ hasText: "Pista restaurada" }).getByRole("button", { name: "Editar" }).click({ timeout: 5000 });
  t("restauração descarta rascunho e recarrega marcadores", await form.getByLabel("Título").inputValue() === "Pista restaurada"
    && await item.filter({ hasText: "Pista anterior" }).count() === 0);
  t("sem erros de página", errors.length === 0, errors.join(" | "));
} finally {
  if (browser) await browser.close().catch(() => {});
  if (proc) await encerrarServidor(proc).catch(() => {});
  limparDir(DIR);
}
console.log(`\n${pass} ok / ${fail} falhas`);
process.exit(fail ? 1 : 0);
