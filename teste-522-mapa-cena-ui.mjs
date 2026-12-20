// Homologação Playwright do mapa da cena: projeção individual de jogador,
// camada de NPCs/pistas e visão administrativa do Mestre. Banco 100% temporário.
import crypto from "node:crypto";
import { chromium } from "playwright";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, encerrarServidor, limparDir,
} from "./teste-base.mjs";

const DIR = dirTeste("522-mapa-cena-ui");
const BANCO = `${DIR}/mestre-rpg.db`;
const PORTA = await portaLivre();
const BASE = `http://127.0.0.1:${PORTA}`;
const NOME_CAMPANHA = "Campanha Mapa da Cena UI";
let proc;
let browser;
let pass = 0;
let fail = 0;
const t = (nome, ok, detalhe = "") => {
  if (ok) { pass++; console.log("  ok", nome); }
  else { fail++; console.log("  FALHOU", nome, detalhe); }
};

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, {
    banco: BANCO,
    arquivos: `${DIR}/arquivos`,
    backups: `${DIR}/backups`,
  });
  proc.stderr.on("data", () => {});
  await esperarSaudavel(BASE, proc);

  const c = await criarCenario(BASE, BANCO, {
    campanha: NOME_CAMPANHA,
    ficha: false,
    personagemMestre: false,
    jogadores: { j1: "mapa_cena_jogador" },
  });
  const jogador = c.jogadores.j1;
  const personagemJogador = c.novoPersonagem(jogador.membershipId, "Explorador da Cena");
  const npcVisivel = crypto.randomUUID();
  const npcSecreto = crypto.randomUUID();
  const npcSemLocal = "z-npc-sem-local";
  const lugarA = crypto.randomUUID();
  const lugarB = crypto.randomUUID();
  const lugarC = crypto.randomUUID();
  const lugarIsolado = crypto.randomUUID();
  const rotaBC = crypto.randomUUID();
  const rotaCD = crypto.randomUUID();
  const markerConhecido = crypto.randomUUID();
  const markerNaoDescoberto = crypto.randomUUID();
  const agora = Date.now();
  const db = abrirDb(BANCO);
  try {
    const inserirLugar = db.prepare(`insert into world_places
      (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at)
      values (?,?,?,?,?,?,?,?,?)`);
    inserirLugar.run(lugarA, c.campId, "Praça da Cena", "poi", "livre",
      JSON.stringify({ vizinhos: [lugarB, lugarC] }), 0, agora, agora);
    inserirLugar.run(lugarB, c.campId, "Beco Vizinho", "poi", "livre",
      JSON.stringify({ vizinhos: [lugarC] }), 0, agora, agora);
    inserirLugar.run(lugarC, c.campId, "Rua em Frente", "poi", "livre",
      JSON.stringify({ vizinhos: [lugarIsolado] }), 0, agora, agora);
    inserirLugar.run(lugarIsolado, c.campId, "Lugar Isolado", "poi", "livre",
      JSON.stringify({ vizinhos: [] }), 0, agora, agora);

    db.prepare("update characters set current_place_id=? where id=?")
      .run(lugarA, personagemJogador);

    const inserirNpc = db.prepare(`insert into characters
      (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,
       current_place_id,created_at,updated_at)
      values (?,?,?,?,?,?,?,?,?,?,?,?)`);
    inserirNpc.run(
      npcVisivel, c.campId, c.membMestre, null, "NPC Visível da Cena",
      JSON.stringify({
        __npcVisivel: { visivel: true },
        __simulacao: { acao: "trabalhar", motivo: "Expediente Global", mundoMs: agora },
        segredoInterno: "SEGREDO-NAO-PODE-VAZAR",
        destinoSecreto: "LOCAL-ULTRA-PRIVADO",
        __viagem: {
          status: "em_transito",
          finalidade: "trabalho",
          destinoPlaceId: lugarIsolado,
          placeIds: [lugarB, lugarC, lugarIsolado],
          routeIds: [rotaBC, rotaCD],
          passo: 0,
          inicioMundoMs: agora - 5000,
          duracaoPorArestaMs: [60000, 120000],
          modoTransporte: "app_transporte",
        },
      }),
      "{}", "aprovada", 1, lugarB, agora, agora,
    );
    inserirNpc.run(
      npcSecreto, c.campId, c.membMestre, null, "NPC Oculto do Mestre",
      JSON.stringify({
        segredoInterno: "OUTRO-SEGREDO-NAO-PODE-VAZAR",
        __viagem: {
          status: "pendente",
          finalidade: "sanitario",
          destinoPlaceId: lugarC,
          placeIds: [lugarIsolado, lugarC],
          routeIds: [rotaCD],
          passo: 0,
        },
      }),
      "{}", "aprovada", 1, lugarIsolado, agora, agora,
    );
    inserirNpc.run(
      npcSemLocal, c.campId, c.membMestre, null, "NPC Sem Local para Reposição",
      JSON.stringify({ __simulacao: { acao: "ocioso", motivo: "Aguardando local", mundoMs: agora } }),
      "{}", "aprovada", 1, null, agora, agora,
    );

    // População maior que a primeira página: os dois alvos reais ficam
    // depois de 100 NPCs filler na ordenação keyset, para a busca UI provar
    // que consulta o servidor em toda a campanha e não só filtra memória.
    for (let i = 0; i < 105; i++) {
      inserirNpc.run(
        `0-filler-${String(i).padStart(3, "0")}`,
        c.campId, c.membMestre, null, `NPC Filler ${i}`,
        JSON.stringify({}), "{}", "aprovada", 1, null, agora, agora,
      );
    }

    // População maior que a primeira página: os dois alvos reais ficam
    // depois de 100 NPCs filler na ordenação keyset, para a busca UI provar
    // que consulta o servidor em toda a campanha e não só filtra memória.
    for (let i = 0; i < 105; i++) {
      inserirNpc.run(
        `0-filler-${String(i).padStart(3, "0")}`,
        c.campId, c.membMestre, null, `NPC Filler ${i}`,
        JSON.stringify({}), "{}", "aprovada", 1, null, agora, agora,
      );
    }

    const inserirRota = db.prepare(`insert into world_routes
      (id,campaign_id,origem_place_id,destino_place_id,tipo,sentido,acesso,visibilidade,
       geometria,arquivado,created_at,updated_at)
      values (?,?,?,?,?,?,?,?,?,?,?,?)`);
    inserirRota.run(rotaBC, c.campId, lugarB, lugarC, "rua", "bidirecional",
      "livre", "publica", JSON.stringify([]), 0, agora, agora);
    inserirRota.run(rotaCD, c.campId, lugarC, lugarIsolado, "rua", "bidirecional",
      "livre", "publica", JSON.stringify([]), 0, agora, agora);

    const inserirMarcador = db.prepare(`insert into map_markers
      (id,campaign_id,tipo,titulo,descricao,place_id,pos_x,pos_y,visibilidade,
       descoberto_por,arquivado,created_at,updated_at)
      values (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    inserirMarcador.run(
      markerConhecido, c.campId, "pista", "Pista Descoberta pelo Jogador",
      "Vestígio conhecido pelo personagem.", lugarB, null, null,
      "descoberta", JSON.stringify([personagemJogador]), 0, agora, agora,
    );
    inserirMarcador.run(
      markerNaoDescoberto, c.campId, "evidencia", "Evidência Ainda Oculta",
      "Esta evidência ainda não foi descoberta.", lugarB, null, null,
      "descoberta", JSON.stringify([]), 0, agora, agora,
    );
  } finally {
    db.close();
  }

  // Antes da UI: confirma o contrato do servidor que a tela consome.
  const projJogador = await fetch(
    `${BASE}/api/campaigns/${c.campId}/mapa?personagem=${personagemJogador}`,
    { headers: { cookie: jogador.cookie } },
  );
  const dadosJogador = await projJogador.json();
  t("API do jogador retorna apenas a cena autorizada", projJogador.status === 200
    && dadosJogador.proprio?.id === personagemJogador
    && dadosJogador.npcs?.some((x) => x.id === npcVisivel)
    && !dadosJogador.npcs?.some((x) => x.id === npcSecreto),
  JSON.stringify({ status: projJogador.status, npcs: dadosJogador.npcs?.map((x) => x.nome) }));
  const npcProjetado = dadosJogador.npcs?.find((x) => x.id === npcVisivel);
  t("projeção expõe apenas o trecho atual observável da viagem",
    npcProjetado?.deslocamento?.estado === "em_transito"
      && npcProjetado.deslocamento.modoTransporte === "app_transporte"
      && npcProjetado.deslocamento.origemTrechoPlaceId === lugarB
      && npcProjetado.deslocamento.destinoTrechoPlaceId === lugarC
      && npcProjetado.deslocamento.routeId === rotaBC
      && npcProjetado.deslocamento.objetivoPlaceId === null
      && npcProjetado.deslocamento.finalidade === null);
  t("API do jogador não revela objetivo final nem finalidade da viagem",
    !JSON.stringify(dadosJogador).includes(lugarIsolado)
      && !JSON.stringify(dadosJogador).includes("trabalho"));
  t("API do jogador não devolve dados privados do NPC",
    !JSON.stringify(dadosJogador).includes("SEGREDO-NAO-PODE-VAZAR")
      && !JSON.stringify(dadosJogador).includes("LOCAL-ULTRA-PRIVADO"));
  t("API do jogador entrega somente a pista descoberta",
    dadosJogador.marcadores?.some((x) => x.id === markerConhecido)
      && !dadosJogador.marcadores?.some((x) => x.id === markerNaoDescoberto));

  const populacaoNegada = await fetch(
    `${BASE}/api/campaigns/${c.campId}/mapa/populacao?limite=1`,
    { headers: { cookie: jogador.cookie } },
  );
  t("endpoint da população global é bloqueado para jogador",
    populacaoNegada.status === 403);

  const populacaoPrimeira = await fetch(
    `${BASE}/api/campaigns/${c.campId}/mapa/populacao?limite=1`,
    { headers: { cookie: c.cookieMestre } },
  );
  const dadosPopulacaoPrimeira = await populacaoPrimeira.json();
  const populacaoSegunda = await fetch(
    `${BASE}/api/campaigns/${c.campId}/mapa/populacao?limite=1&cursor=${encodeURIComponent(dadosPopulacaoPrimeira.proximoCursor ?? "")}`,
    { headers: { cookie: c.cookieMestre } },
  );
  const dadosPopulacaoSegunda = await populacaoSegunda.json();
  const populacaoTerceira = await fetch(
    `${BASE}/api/campaigns/${c.campId}/mapa/populacao?limite=1&cursor=${encodeURIComponent(dadosPopulacaoSegunda.proximoCursor ?? "")}`,
    { headers: { cookie: c.cookieMestre } },
  );
  const dadosPopulacaoTerceira = await populacaoTerceira.json();
  t("Mestre consulta população NPC sem personagem de referência",
    populacaoPrimeira.status === 200
      && dadosPopulacaoPrimeira.npcs?.length === 1
      && dadosPopulacaoPrimeira.temMais === true
      && !!dadosPopulacaoPrimeira.proximoCursor);
  t("população usa paginação keyset sem repetir NPC em páginas sucessivas",
    populacaoSegunda.status === 200
      && populacaoTerceira.status === 200
      && dadosPopulacaoSegunda.npcs?.length === 1
      && dadosPopulacaoTerceira.npcs?.length === 1
      && dadosPopulacaoPrimeira.npcs[0]?.id !== dadosPopulacaoSegunda.npcs[0]?.id
      && dadosPopulacaoPrimeira.npcs[0]?.id !== dadosPopulacaoTerceira.npcs[0]?.id
      && dadosPopulacaoSegunda.npcs[0]?.id !== dadosPopulacaoTerceira.npcs[0]?.id
      && dadosPopulacaoTerceira.temMais === true);
  const populacaoCompleta = await fetch(
    `${BASE}/api/campaigns/${c.campId}/mapa/populacao?limite=100&busca=${encodeURIComponent("NPC Visível da Cena")}`,
    { headers: { cookie: c.cookieMestre } },
  );
  const dadosPopulacaoCompleta = await populacaoCompleta.json();
  t("projeção global pesquisa e inclui NPC fora da primeira página sem vazar ficha",
    populacaoCompleta.status === 200
      && dadosPopulacaoCompleta.npcs?.length === 1
      && dadosPopulacaoCompleta.npcs[0]?.id === npcVisivel
      && dadosPopulacaoCompleta.npcs[0]?.lugarAtual?.id === lugarB
      && dadosPopulacaoCompleta.npcs[0]?.deslocamento?.proximaParada?.id === lugarC
      && dadosPopulacaoCompleta.npcs[0]?.deslocamento?.destino?.id === lugarIsolado
      && !JSON.stringify(dadosPopulacaoCompleta).includes("SEGREDO-NAO-PODE-VAZAR")
      && !JSON.stringify(dadosPopulacaoCompleta).includes("LOCAL-ULTRA-PRIVADO"));

  const populacaoNpcSecreto = await fetch(
    `${BASE}/api/campaigns/${c.campId}/mapa/populacao?limite=100&busca=${encodeURIComponent("NPC Oculto do Mestre")}`,
    { headers: { cookie: c.cookieMestre } },
  );
  const dadosNpcSecreto = await populacaoNpcSecreto.json();
  t("projeção global também alcança NPC oculto fora da primeira página sem vazar ficha",
    populacaoNpcSecreto.status === 200
      && dadosNpcSecreto.npcs?.length === 1
      && dadosNpcSecreto.npcs[0]?.id === npcSecreto
      && dadosNpcSecreto.npcs[0]?.lugarAtual?.id === lugarIsolado
      && !JSON.stringify(dadosNpcSecreto).includes("OUTRO-SEGREDO-NAO-PODE-VAZAR")
      && !JSON.stringify(dadosNpcSecreto).includes("LOCAL-ULTRA-PRIVADO"));

  const buscaAtividadeNpc = await fetch(
    `${BASE}/api/campaigns/${c.campId}/mapa/populacao?limite=10&busca=${encodeURIComponent("Expediente Global")}`,
    { headers: { cookie: c.cookieMestre } },
  );
  const dadosBuscaAtividadeNpc = await buscaAtividadeNpc.json();
  t("busca global encontra NPC pelo campo de atividade, mesmo fora da busca local da página",
    buscaAtividadeNpc.status === 200
      && dadosBuscaAtividadeNpc.npcs?.length === 1
      && dadosBuscaAtividadeNpc.npcs[0]?.id === npcVisivel);

  const buscaLocalNpc = await fetch(
    `${BASE}/api/campaigns/${c.campId}/mapa/populacao?limite=10&busca=${encodeURIComponent("Lugar Isolado")}`,
    { headers: { cookie: c.cookieMestre } },
  );
  const dadosBuscaLocalNpc = await buscaLocalNpc.json();
  t("busca global encontra NPC pelo nome do local atual",
    buscaLocalNpc.status === 200
      && dadosBuscaLocalNpc.npcs?.length === 1
      && dadosBuscaLocalNpc.npcs[0]?.id === npcSecreto);

  const buscaLiteralNpc = await fetch(
    `${BASE}/api/campaigns/${c.campId}/mapa/populacao?limite=10&busca=${encodeURIComponent("%")}`,
    { headers: { cookie: c.cookieMestre } },
  );
  const dadosBuscaLiteralNpc = await buscaLiteralNpc.json();
  t("busca global trata % como caractere literal, não curinga",
    buscaLiteralNpc.status === 200 && dadosBuscaLiteralNpc.npcs?.length === 0);

  const reposicaoDuranteViagem = await fetch(
    `${BASE}/api/campaigns/${c.campId}/personagens/${npcVisivel}/reposicionar`,
    { method: "POST", headers: { cookie: c.cookieMestre, "content-type": "application/json" }, body: JSON.stringify({ placeId: lugarA }) },
  );
  t("Mestre não interrompe viagem em trânsito por reposicionamento manual",
    reposicaoDuranteViagem.status === 409
      && (await reposicaoDuranteViagem.json()).erro === "deslocamento_ativo");

  const reposicaoAguardando = await fetch(
    `${BASE}/api/campaigns/${c.campId}/personagens/${npcSecreto}/reposicionar`,
    { method: "POST", headers: { cookie: c.cookieMestre, "content-type": "application/json" }, body: JSON.stringify({ placeId: lugarA }) },
  );
  t("Mestre não interrompe deslocamento pendente por reposicionamento manual",
    reposicaoAguardando.status === 409
      && (await reposicaoAguardando.json()).erro === "deslocamento_ativo");

  const reposicaoSemPermissao = await fetch(
    `${BASE}/api/campaigns/${c.campId}/personagens/${npcSemLocal}/reposicionar`,
    { method: "POST", headers: { cookie: jogador.cookie, "content-type": "application/json" }, body: JSON.stringify({ placeId: lugarA }) },
  );
  t("jogador não pode usar reposicionamento administrativo do Mestre", reposicaoSemPermissao.status === 403);

  const consultaNpcComoJogador = await fetch(
    `${BASE}/api/campaigns/${c.campId}/mapa?personagem=${npcSecreto}`,
    { headers: { cookie: jogador.cookie } },
  );
  t("jogador não consulta NPC controlado pelo Mestre", consultaNpcComoJogador.status === 403,
    `status=${consultaNpcComoJogador.status}`);
  const consultaRotasNpcComoJogador = await fetch(
    `${BASE}/api/campaigns/${c.campId}/caminhos?personagem=${npcSecreto}`,
    { headers: { cookie: jogador.cookie } },
  );
  t("jogador não consulta geometria NAV usando NPC do Mestre", consultaRotasNpcComoJogador.status === 403,
    `status=${consultaRotasNpcComoJogador.status}`);

  const dbPapel = abrirDb(BANCO);
  try {
    dbPapel.prepare("update memberships set role='espectador' where id=?").run(jogador.membershipId);
    const consultaEspectador = await fetch(
      `${BASE}/api/campaigns/${c.campId}/mapa?personagem=${personagemJogador}`,
      { headers: { cookie: jogador.cookie } },
    );
    t("espectador não consulta a projeção mesmo conservando personagem aprovado",
      consultaEspectador.status === 403, `status=${consultaEspectador.status}`);
    const consultaRotasEspectador = await fetch(
      `${BASE}/api/campaigns/${c.campId}/caminhos?personagem=${personagemJogador}`,
      { headers: { cookie: jogador.cookie } },
    );
    t("espectador não consulta geometria NAV com personagem antigo",
      consultaRotasEspectador.status === 403, `status=${consultaRotasEspectador.status}`);
  } finally {
    dbPapel.prepare("update memberships set role='jogador' where id=?").run(jogador.membershipId);
    dbPapel.close();
  }

  const projMestre = await fetch(
    `${BASE}/api/campaigns/${c.campId}/mapa?personagem=${npcSecreto}&visao=mestre`,
    { headers: { cookie: c.cookieMestre } },
  );
  const dadosMestre = await projMestre.json();
  t("Mestre vê espera por modalidade e finalidade do NPC",
    projMestre.status === 200
      && dadosMestre.proprio?.deslocamento?.estado === "aguardando"
      && dadosMestre.proprio.deslocamento.finalidade === "sanitario"
      && dadosMestre.proprio.deslocamento.objetivoPlaceId === null);

  browser = await chromium.launch();
  const ctxJogador = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const tokenJogador = decodeURIComponent(jogador.cookie.split("=").slice(1).join("="));
  await ctxJogador.addCookies([{ name: "mestre_rpg_session", value: tokenJogador, url: BASE }]);
  const pageJogador = await ctxJogador.newPage();
  const errosJogador = [];
  pageJogador.on("pageerror", (e) => errosJogador.push(e.message));

  await pageJogador.goto(BASE, { waitUntil: "networkidle" });
  await pageJogador.getByRole("button", { name: "Campanhas" }).first().click();
  await pageJogador.locator(".cartao-campanha", { hasText: NOME_CAMPANHA }).first().click();
  await pageJogador.locator(".abas").waitFor({ timeout: 15000 });
  const abaMapaJogador = pageJogador.getByRole("tab", { name: "Mapa" });
  t("jogador recebe a aba Mapa", await abaMapaJogador.count() === 1);
  await abaMapaJogador.click();
  await pageJogador.getByRole("heading", { name: "Mapa da cena", exact: true }).waitFor({ timeout: 15000 });
  t("jogador não recebe painel de população mundial", await pageJogador.getByRole("heading", { name: "Visão mundial — população NPC" }).count() === 0);
  await pageJogador.getByRole("button", { name: /NPC Visível da Cena/ }).waitFor({ timeout: 15000 });
  t("jogador vê NPC perceptível no painel de personagens",
    await pageJogador.getByText("NPC Visível da Cena", { exact: true }).count() > 0);
  t("jogador vê o estado e a modalidade fisicamente observáveis da viagem",
    await pageJogador.getByText(/em trânsito/).count() > 0
      && await pageJogador.getByText(/por aplicativo/).count() > 0
      && !(await pageJogador.locator("body").innerText()).includes("Finalidade: trabalho")
      && !(await pageJogador.locator("body").innerText()).includes("Lugar Isolado"));
  t("jogador vê a pista descoberta",
    await pageJogador.getByText("Pista Descoberta pelo Jogador", { exact: true }).count() > 0);
  t("jogador não vê NPC oculto nem dados secretos",
    await pageJogador.getByText("NPC Oculto do Mestre", { exact: true }).count() === 0
      && !(await pageJogador.locator("body").innerText()).includes("SEGREDO-NAO-PODE-VAZAR")
      && !(await pageJogador.locator("body").innerText()).includes("LOCAL-ULTRA-PRIVADO"));
  t("jogador tem controle independente das camadas",
    await pageJogador.getByLabel("NPCs", { exact: true }).count() === 1
      && await pageJogador.getByLabel("Pistas e evidências", { exact: true }).count() === 1);
  await pageJogador.getByRole("button", { name: /NPC Visível da Cena/ }).click();
  await pageJogador.getByRole("heading", { name: "NPC Visível da Cena" }).waitFor({ timeout: 5000 });
  t("selecionar NPC abre o trecho de viagem que o personagem pode observar",
    await pageJogador.getByText("NPC", { exact: true }).count() > 0
      && await pageJogador.getByText(/Modalidade: por aplicativo/).count() === 1
      && await pageJogador.getByText(/Trecho observado: Beco Vizinho → Rua em Frente/).count() === 1
      && !(await pageJogador.locator("body").innerText()).includes("Finalidade: trabalho")
      && !(await pageJogador.locator("body").innerText()).includes("Lugar Isolado")
      && !(await pageJogador.locator("body").innerText()).includes("SEGREDO-NAO-PODE-VAZAR"));
  t("jogador não recebe coordenadas inventadas quando os lugares não têm mapa",
    await pageJogador.getByText(/Nenhuma imagem vinculada a esta cena/).count() === 1
      && await pageJogador.getByText(/sem posição neste mapa/).count() > 0);
  t("sem erros de página para jogador", errosJogador.length === 0, errosJogador.join(" | "));
  await ctxJogador.close();

  const ctxMestre = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const tokenMestre = decodeURIComponent(c.cookieMestre.split("=").slice(1).join("="));
  await ctxMestre.addCookies([{ name: "mestre_rpg_session", value: tokenMestre, url: BASE }]);
  const pageMestre = await ctxMestre.newPage();
  const errosMestre = [];
  pageMestre.on("pageerror", (e) => errosMestre.push(e.message));
  await pageMestre.goto(BASE, { waitUntil: "networkidle" });
  await pageMestre.getByRole("button", { name: "Campanhas" }).first().click();
  await pageMestre.locator(".cartao-campanha", { hasText: NOME_CAMPANHA }).first().click();
  await pageMestre.locator(".abas").waitFor({ timeout: 15000 });
  await pageMestre.getByRole("tab", { name: "Mapa" }).click();
  await pageMestre.getByRole("heading", { name: "Mapa da cena", exact: true }).waitFor({ timeout: 15000 });
  await pageMestre.getByRole("heading", { name: "Visão mundial — população NPC" }).waitFor({ timeout: 15000 });
  const painelPopulacao = pageMestre.locator(".mapa-populacao");
  await pageMestre.waitForFunction(() =>
    document.querySelectorAll(".mapa-populacao .mapa-populacao-npc-btn").length === 100,
  null, { timeout: 15000 });
  t("Mestre recebe primeira página populosa sem carregar todos os NPCs",
    await painelPopulacao.locator(".mapa-populacao-npc-btn").count() === 100
      && await painelPopulacao.getByText("NPC Visível da Cena", { exact: true }).count() === 0
      && await painelPopulacao.getByText("NPC Oculto do Mestre", { exact: true }).count() === 0);

  const buscaGlobalMestre = painelPopulacao.getByLabel("Buscar em toda a população NPC");
  await buscaGlobalMestre.fill("NPC Visível da Cena");
  await pageMestre.waitForFunction(() => {
    const painel = document.querySelector(".mapa-populacao");
    return painel && painel.querySelectorAll(".mapa-populacao-npc-btn").length === 1
      && painel.querySelector(".mapa-populacao-npc-btn")?.textContent?.includes("NPC Visível da Cena");
  }, null, { timeout: 10000 });
  t("Mestre encontra NPC que não estava na primeira página pela busca do servidor",
    await painelPopulacao.locator(".mapa-populacao-npc-btn").count() === 1
      && await painelPopulacao.locator(".mapa-populacao-npc-btn").first().innerText() === "NPC Visível da Cena");
  t("Mestre recebe atividade e situação de localização do NPC pesquisado",
    await painelPopulacao.getByText(/Em trânsito/).count() > 0
      && await painelPopulacao.getByText("Beco Vizinho", { exact: true }).count() > 0);
  await painelPopulacao.locator(".mapa-populacao-npc-btn", { hasText: "NPC Visível da Cena" }).click();
  // setState é assíncrono; aguarde o painel antes das asserções imediatas de count().
  await painelPopulacao.getByRole("heading", { name: "NPC Visível da Cena", exact: true })
    .waitFor({ state: "visible", timeout: 5000 });
  const detalheNpcSelecionado = painelPopulacao.locator(
    ".mapa-populacao-detalhe[aria-label=\"Detalhes de NPC Visível da Cena\"]",
  );
  await detalheNpcSelecionado.waitFor({ state: "visible", timeout: 5000 });
  const textoDetalheNpc = await detalheNpcSelecionado.innerText();
  const temLocalAtual = textoDetalheNpc.includes("Beco Vizinho");
  const temProximaParada = textoDetalheNpc.includes("Próxima parada validada")
    && textoDetalheNpc.includes("Rua em Frente");
  const temDestinoFinal = textoDetalheNpc.includes("Destino final")
    && textoDetalheNpc.includes("Lugar Isolado");
  console.log("[diagnóstico mapa NPC] detalhe:", JSON.stringify({
    localAtual: temLocalAtual,
    proximaParada: temProximaParada,
    destinoFinal: temDestinoFinal,
    texto: textoDetalheNpc,
  }));
  t("Mestre abre detalhe do NPC selecionado na visão mundial",
    temLocalAtual && temProximaParada && temDestinoFinal);
  await painelPopulacao.getByLabel("Buscar em toda a população NPC").fill("NPC Oculto do Mestre");
  await pageMestre.waitForFunction(() => {
    const painel = document.querySelector(".mapa-populacao");
    return painel && painel.querySelectorAll(".mapa-populacao-npc-btn").length === 1
      && painel.querySelector(".mapa-populacao-npc-btn")?.textContent?.includes("NPC Oculto do Mestre");
  }, null, { timeout: 10000 });
  t("busca global localiza NPC fora da primeira página pelo nome no servidor",
    await painelPopulacao.locator(".mapa-populacao-npc-btn").count() === 1
      && await painelPopulacao.locator(".mapa-populacao-npc-btn").first().innerText() === "NPC Oculto do Mestre");

  await painelPopulacao.getByLabel("Buscar em toda a população NPC").fill("Expediente Global");
  await pageMestre.waitForFunction(() => {
    const painel = document.querySelector(".mapa-populacao");
    return painel && painel.querySelectorAll(".mapa-populacao-npc-btn").length === 1
      && painel.querySelector(".mapa-populacao-npc-btn")?.textContent?.includes("NPC Visível da Cena");
  }, null, { timeout: 10000 });
  t("busca global localiza NPC pela atividade registrada no servidor",
    await painelPopulacao.locator(".mapa-populacao-npc-btn").first().innerText() === "NPC Visível da Cena");
  t("painel mundial não exibe segredos privados das fichas",
    !(await pageMestre.locator("body").innerText()).includes("SEGREDO-NAO-PODE-VAZAR")
      && !(await pageMestre.locator("body").innerText()).includes("OUTRO-SEGREDO-NAO-PODE-VAZAR"));

  const dbRotaArquivada = abrirDb(BANCO);
  try {
    dbRotaArquivada.prepare("update world_routes set arquivado=1 where id=?").run(rotaBC);
  } finally {
    dbRotaArquivada.close();
  }
  const mapaComRotaArquivada = await fetch(
    `${BASE}/api/campaigns/${c.campId}/mapa/populacao?limite=100`,
    { headers: { cookie: c.cookieMestre } },
  );
  const dadosComRotaArquivada = await mapaComRotaArquivada.json();
  const npcComRotaArquivada = dadosComRotaArquivada.npcs?.find((x) => x.id === npcVisivel);
  t("rota arquivada depois da viagem não aparece como próxima parada do NPC",
    mapaComRotaArquivada.status === 200
      && npcComRotaArquivada?.lugarAtual?.id === lugarB
      && npcComRotaArquivada?.deslocamento?.proximaParada === null
      && npcComRotaArquivada?.deslocamento?.totalEtapas === null);
  await painelPopulacao.getByLabel("Buscar em toda a população NPC").fill("NPC Sem Local para Reposição");
  await pageMestre.waitForFunction(() => {
    const painel = document.querySelector(".mapa-populacao");
    return painel && painel.querySelectorAll(".mapa-populacao-npc-btn").length === 1
      && painel.querySelector(".mapa-populacao-npc-btn")?.textContent?.includes("NPC Sem Local para Reposição");
  }, null, { timeout: 10000 });
  await painelPopulacao.locator(".mapa-populacao-npc-btn", { hasText: "NPC Sem Local para Reposição" }).click();
  const detalheSemLocal = painelPopulacao.locator(
    '.mapa-populacao-detalhe[aria-label="Detalhes de NPC Sem Local para Reposição"]',
  );
  await detalheSemLocal.waitFor({ state: "visible", timeout: 5000 });
  t("Mestre abre NPC sem localização registrada", await detalheSemLocal.innerText().then((txt) => txt.includes("Sem localização registrada")));

  await detalheSemLocal.getByLabel("Buscar lugar de destino").fill("Praça da Cena");
  await pageMestre.waitForFunction(() => {
    const detalhe = document.querySelector(".mapa-populacao-detalhe");
    const select = detalhe?.querySelector("select[aria-label='Lugar de destino']") as HTMLSelectElement | null;
    return !!select && Array.from(select.options).some((option) => option.textContent?.includes("Praça da Cena"));
  }, null, { timeout: 10000 });
  const destinoReposicao = detalheSemLocal.getByLabel("Lugar de destino");
  const opcaoPraca = await destinoReposicao.locator("option").evaluateAll((options) =>
    options.find((option) => option.textContent?.includes("Praça da Cena"))?.getAttribute("value") ?? "",
  );
  t("Mestre encontra lugar real pelo nome na busca paginada", !!opcaoPraca);
  await destinoReposicao.selectOption(opcaoPraca);
  await detalheSemLocal.getByRole("button", { name: "Mover NPC para este lugar" }).click();
  await detalheSemLocal.getByRole("status").filter({ hasText: "NPC reposicionado para Praça da Cena." })
    .waitFor({ state: "visible", timeout: 10000 });
  await pageMestre.waitForFunction(() => {
    const detalhe = document.querySelector(".mapa-populacao-detalhe");
    return !!detalhe && detalhe.textContent?.includes("Praça da Cena");
  }, null, { timeout: 10000 });
  t("Mestre posiciona o NPC e a visão mundial recebe o local atual confirmado",
    (await detalheSemLocal.innerText()).includes("Local atual") && (await detalheSemLocal.innerText()).includes("Praça da Cena"));

  const seletorReferencia = pageMestre.getByLabel("Personagem de referência");
  await seletorReferencia.waitFor({ timeout: 10000 });
  t("Mestre tem seletor de personagem de referência", await seletorReferencia.count() === 1);
  t("Mestre consegue escolher NPC sem divulgação pública",
    await seletorReferencia.locator("option", { hasText: "NPC Oculto do Mestre" }).count() === 1);
  await seletorReferencia.selectOption(npcSecreto);
  await pageMestre.getByText(/Referência: NPC Oculto do Mestre/).waitFor({ timeout: 10000 });
  t("Mestre pode usar NPC oculto como referência da cena",
    await pageMestre.getByText(/Referência: NPC Oculto do Mestre/).count() === 1);
  t("sem erros de página para Mestre", errosMestre.length === 0, errosMestre.join(" | "));
  await ctxMestre.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}

console.log(`Mapa da cena UI: ${pass} aprovadas; ${fail} falhas.`);
if (fail) process.exitCode = 1;
