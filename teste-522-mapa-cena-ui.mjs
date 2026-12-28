// Homologação Playwright do mapa da cena: projeção individual de jogador,
// camada de NPCs/pistas e visão administrativa do Mestre. Banco 100% temporário.
import crypto from "node:crypto";
import { chromium } from "playwright";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, encerrarServidor, limparDir, req,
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
    jogadores: { j1: "mapa_cena_jogador", j2: "mapa_cena_amigo" },
  });
  const jogador = c.jogadores.j1;
  const amigo = c.jogadores.j2;
  const personagemJogador = c.novoPersonagem(jogador.membershipId, "Explorador da Cena", {
    __retrato: { tipo: "galeria", id: "homem-01" },
  });
  const personagemAmigo = "00000000-0000-4000-8000-000000000001";
  const npcVisivel = crypto.randomUUID();
  const npcSecreto = crypto.randomUUID();
  const npcSemLocal = "z-npc-sem-local";
  const npcSyncPopulacao = "!npc-sync-populacao";
  const npcPrivadoNaCena = crypto.randomUUID();
  const npcVisibilidadeNumerica = crypto.randomUUID();
  const npcVisibilidadeNumericaExtra = crypto.randomUUID();
  const npcMorto = crypto.randomUUID();
  const npcMortoExtra = crypto.randomUUID();
  const npcRotaRestrita = crypto.randomUUID();
  const npcMapaPrivado = crypto.randomUUID();
  const npcMapaSelecionado = crypto.randomUUID();
  const npcMapaSelecionadoNegado = crypto.randomUUID();
  const lugarA = crypto.randomUUID();
  const lugarB = crypto.randomUUID();
  const lugarC = crypto.randomUUID();
  const lugarIsolado = crypto.randomUUID();
  const lugarMapaPrivado = crypto.randomUUID();
  const rotaBC = crypto.randomUUID();
  const rotaCD = crypto.randomUUID();
  const rotaRestritaBC = crypto.randomUUID();
  const rotaMapaPrivadoBC = crypto.randomUUID();
  const rotaPaginacaoMapaPrivado1 = "00000000-0000-4000-8000-000000000001";
  const rotaPaginacaoMapaPrivado2 = "00000000-0000-4000-8000-000000000002";
  const rotaPaginacaoPublica = "00000000-0000-4000-8000-000000000003";
  const rotasBfsMapaPrivado = Array.from({ length: 257 }, (_, i) =>
    `00000000-0000-4000-8000-${String(1000 + i).padStart(12, "0")}`);
  const rotaBfsPublica = "00000000-0000-4000-8000-000000009999";
  const rotaMapaSelecionadoBC = "00000000-0000-4000-8000-000000000004";
  const rotaMapaSelecionadoNegadoBC = crypto.randomUUID();
  const rotaCampanhaCruzada = crypto.randomUUID();
  const npcRotaCampanhaCruzada = crypto.randomUUID();
  const rotaMapaCampanhaCruzada = crypto.randomUUID();
  const npcMapaCampanhaCruzada = crypto.randomUUID();
  const arquivoMapaPrivado = crypto.randomUUID();
  const arquivoCenaPublica = crypto.randomUUID();
  const arquivoCenaMestre = crypto.randomUUID();
  const arquivoMapaSelecionado = crypto.randomUUID();
  const arquivoMapaSelecionadoNegado = crypto.randomUUID();
  const markerConhecido = crypto.randomUUID();
  const markerNaoDescoberto = crypto.randomUUID();
  const markerMapaPrivado = crypto.randomUUID();
  const agora = Date.now();
  const db = abrirDb(BANCO);
  try {
    db.prepare(`insert into characters
      (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,
       current_place_id,created_at,updated_at)
      values (?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(personagemAmigo, c.campId, amigo.membershipId, null, "Companheiro da Cena",
        JSON.stringify({ __retrato: { tipo: "galeria", id: "homem-02" } }),
        "{}", "aprovada", 0, lugarB, agora, agora);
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
    db.prepare("update characters set current_place_id=? where id=?")
      .run(lugarB, personagemAmigo);

    const inserirNpc = db.prepare(`insert into characters
      (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,
       current_place_id,created_at,updated_at)
      values (?,?,?,?,?,?,?,?,?,?,?,?)`);
    inserirNpc.run(
      npcVisivel, c.campId, c.membMestre, null, "NPC Visível da Cena",
      JSON.stringify({
        __npcVisivel: { visivel: true },
        __simulacao: { acao: "trabalhar", motivo: "Expediente Global", mundoMs: agora },
        __retrato: { tipo: "galeria", id: "criatura-mumia-02" },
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
      npcPrivadoNaCena, c.campId, c.membMestre, null, "NPC Privado Dentro do Alcance",
      JSON.stringify({
        __retrato: { tipo: "galeria", id: "homem-03" },
        segredoInterno: "NPC-PRIVADO-NA-CENA",
      }),
      "{}", "aprovada", 1, lugarC, agora, agora,
    );
    inserirNpc.run(
      npcRotaRestrita, c.campId, c.membMestre, null, "NPC em Rota Restrita",
      JSON.stringify({
        __npcVisivel: { visivel: true },
        __viagem: {
          status: "em_transito", placeIds: [lugarB, lugarC], routeIds: [rotaRestritaBC],
          passo: 0, modoTransporte: "veiculo_proprio",
        },
      }),
      "{}", "aprovada", 1, lugarB, agora, agora,
    );
    inserirNpc.run(
      npcMapaPrivado, c.campId, c.membMestre, null, "NPC em Mapa Privado",
      JSON.stringify({
        __npcVisivel: { visivel: true },
        __viagem: {
          status: "em_transito", placeIds: [lugarB, lugarC], routeIds: [rotaMapaPrivadoBC],
          passo: 0, modoTransporte: "bicicleta",
        },
      }),
      "{}", "aprovada", 1, lugarB, agora, agora,
    );
    inserirNpc.run(
      npcMapaSelecionado, c.campId, c.membMestre, null, "NPC em Mapa Selecionado",
      JSON.stringify({
        __npcVisivel: { visivel: true },
        __viagem: {
          status: "em_transito", placeIds: [lugarB, lugarC], routeIds: [rotaMapaSelecionadoBC],
          passo: 0, modoTransporte: "transporte_publico",
        },
      }),
      "{}", "aprovada", 1, lugarB, agora, agora,
    );
    inserirNpc.run(
      npcMapaSelecionadoNegado, c.campId, c.membMestre, null, "NPC em Mapa Selecionado sem Acesso",
      JSON.stringify({
        __npcVisivel: { visivel: true },
        __viagem: {
          status: "em_transito", placeIds: [lugarB, lugarC], routeIds: [rotaMapaSelecionadoNegadoBC],
          passo: 0, modoTransporte: "veiculo_alugado",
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
    // ID ordenado antes dos fillers para testar atualização Socket.IO no conjunto
    // visível enquanto mais de uma página já foi carregada.
    inserirNpc.run(
      npcSyncPopulacao, c.campId, c.membMestre, null, "NPC Sincronização Externa",
      JSON.stringify({ __simulacao: { acao: "ocioso", motivo: "Teste Socket.IO", mundoMs: agora } }),
      "{}", "aprovada", 1, null, agora, agora,
    );
    // Valores truthy não são autorização: a aplicação exige boolean true literal.
    inserirNpc.run(
      npcVisibilidadeNumerica, c.campId, c.membMestre, null, "NPC com visibilidade numérica",
      JSON.stringify({ __npcVisivel: { visivel: 1 } }),
      "{}", "aprovada", 1, lugarIsolado, agora, agora,
    );
    inserirNpc.run(
      npcVisibilidadeNumericaExtra, c.campId, c.membMestre, null, "NPC com visibilidade numérica extra",
      JSON.stringify({ __npcVisivel: { visivel: 1 } }),
      "{}", "aprovada", 1, lugarIsolado, agora, agora,
    );
    inserirNpc.run(
      npcMorto, c.campId, c.membMestre, null, "NPC com morte vigente",
      JSON.stringify({
        __npcVisivel: { visivel: true },
        __morte: [{ em: new Date(agora - 1000).toISOString(), causa: null, revertidaEm: null }],
      }),
      "{}", "aprovada", 1, lugarIsolado, agora, agora,
    );
    inserirNpc.run(
      npcMortoExtra, c.campId, c.membMestre, null, "NPC com morte vigente extra",
      JSON.stringify({
        __npcVisivel: { visivel: true },
        __morte: [{ em: new Date(agora - 2000).toISOString(), causa: null, revertidaEm: null }],
      }),
      "{}", "aprovada", 1, lugarIsolado, agora, agora,
    );

    // População maior que a primeira página: os dois alvos reais ficam
    // depois de 100 NPCs filler na ordenação keyset, para a busca UI provar
    // que consulta o servidor em toda a campanha e não só filtra memória.
    for (let i = 0; i < 505; i++) {
      inserirNpc.run(
        `0-filler-${String(i).padStart(3, "0")}`,
        c.campId, c.membMestre, null, `NPC Filler ${i}`,
        JSON.stringify({}), "{}", "aprovada", 1, null, agora, agora,
      );
    }

    // Ocupantes adicionais para homologar paginação sem truncar uma cena densa.
    for (let i = 1; i <= 60; i++) {
      const id = `ffffffff-ffff-4fff-8fff-${String(i).padStart(12, "0")}`;
      inserirNpc.run(
        id, c.campId, c.membMestre, null, `NPC de Lote ${String(i).padStart(2, "0")}`,
        JSON.stringify({ __npcVisivel: { visivel: true } }),
        "{}", "aprovada", 1, lugarB, agora + i, agora + i,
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
    inserirRota.run(rotaRestritaBC, c.campId, lugarB, lugarC, "passagem", "bidirecional",
      "restrito", "mestre", JSON.stringify([]), 0, agora, agora);
    db.prepare(`insert into files
      (id,campaign_id,folder_path,display_name,status,file_name,uploaded_by,visibility,
       recipients,created_at,updated_at)
      values (?,?,'/',?,'aprovado',?,?, 'mestre','[]',?,?)`)
      .run(arquivoMapaPrivado, c.campId, "Mapa privado de regressão", "mapa-privado.png",
        c.adminId, agora, agora);
    const inserirImagemCena = db.prepare(`insert into files
      (id,campaign_id,folder_path,display_name,status,file_name,mime_type,size_bytes,
       uploaded_by,visibility,recipients,created_at,updated_at)
      values (?,?,'/',?,'aprovado',?,'image/png',0,?,?,'[]',?,?)`);
    inserirImagemCena.run(arquivoCenaPublica, c.campId, "Cena panorâmica pública",
      "cena-publica.png", c.adminId, "publica", agora, agora);
    inserirImagemCena.run(arquivoCenaMestre, c.campId, "Cena privada do Mestre",
      "cena-mestre.png", c.adminId, "mestre", agora, agora);
    const dadosLugarOrigem = db.prepare("select data from world_places where id=?").get(lugarA);
    const dadosOrigem = typeof dadosLugarOrigem?.data === "string"
      ? JSON.parse(dadosLugarOrigem.data) : dadosLugarOrigem?.data ?? {};
    dadosOrigem.vizinhos = [...new Set([...(dadosOrigem.vizinhos ?? []), lugarMapaPrivado])];
    dadosOrigem.imagemCenaFileId = arquivoCenaPublica;
    db.prepare("update world_places set data=? where id=?")
      .run(JSON.stringify(dadosOrigem), lugarA);
    const dadosLugarVizinho = db.prepare("select data from world_places where id=?").get(lugarB);
    const dadosVizinho = typeof dadosLugarVizinho?.data === "string"
      ? JSON.parse(dadosLugarVizinho.data) : dadosLugarVizinho?.data ?? {};
    dadosVizinho.imagemCenaFileId = arquivoCenaMestre;
    db.prepare("update world_places set data=? where id=?")
      .run(JSON.stringify(dadosVizinho), lugarB);
    db.prepare(`insert into world_places
      (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at,mapa_file_id,pos_x,pos_y)
      values (?,?,?,'poi','livre','{}',0,?,?,?,?,?)`)
      .run(lugarMapaPrivado, c.campId, "Lugar com mapa privado", agora, agora,
        arquivoMapaPrivado, 0.31, 0.42);
    db.prepare(`insert into world_routes
      (id,campaign_id,origem_place_id,destino_place_id,tipo,sentido,acesso,visibilidade,
       mapa_file_id,geometria,arquivado,created_at,updated_at)
      values (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(rotaMapaPrivadoBC, c.campId, lugarB, lugarC, "rua", "bidirecional",
        "livre", "publica", arquivoMapaPrivado, JSON.stringify([]), 0, agora, agora);
    // Duas rotas públicas em termos de acesso, mas ligadas a mapa privado,
    // precedem uma rota sem mapa. Elas não podem consumir páginas/cursor
    // visíveis ao jogador antes de a ACL do arquivo ser aplicada.
    const inserirRotaPaginacao = db.prepare(`insert into world_routes
      (id,campaign_id,origem_place_id,destino_place_id,tipo,sentido,acesso,visibilidade,
       mapa_file_id,geometria,arquivado,created_at,updated_at)
      values (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    for (const id of [rotaPaginacaoMapaPrivado1, rotaPaginacaoMapaPrivado2]) {
      inserirRotaPaginacao.run(id, c.campId, lugarB, lugarC, "rua", "bidirecional",
        "livre", "publica", arquivoMapaPrivado, JSON.stringify([]), 0, agora, agora);
    }
    inserirRotaPaginacao.run(rotaPaginacaoPublica, c.campId, lugarB, lugarC, "rua", "bidirecional",
      "livre", "publica", null, JSON.stringify([{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.9 }]), 0, agora, agora);
    // 257 arestas com mapa privado ultrapassariam o teto BFS de 256 se a
    // ACL fosse aplicada somente depois de LIMIT. A aresta pública direta
    // precisa continuar encontrável para o jogador.
    for (const id of rotasBfsMapaPrivado) {
      inserirRotaPaginacao.run(id, c.campId, lugarA, lugarB, "rua", "bidirecional",
        "livre", "publica", arquivoMapaPrivado, JSON.stringify([]), 0, agora, agora);
    }
    inserirRotaPaginacao.run(rotaBfsPublica, c.campId, lugarA, lugarC, "rua", "bidirecional",
      "livre", "publica", null, JSON.stringify([]), 0, agora, agora);
    const inserirArquivoSelecionado = db.prepare(`insert into files
      (id,campaign_id,folder_path,display_name,status,file_name,uploaded_by,visibility,
       recipients,created_at,updated_at)
      values (?,?,'/',?,'aprovado',?,?, 'selecionada',?,?,?)`);
    inserirArquivoSelecionado.run(
      arquivoMapaSelecionado, c.campId, "Mapa selecionado permitido", "mapa-selecionado.png",
      c.adminId, JSON.stringify([jogador.membershipId]), agora, agora,
    );
    inserirArquivoSelecionado.run(
      arquivoMapaSelecionadoNegado, c.campId, "Mapa selecionado sem acesso", "mapa-selecionado-negado.png",
      c.adminId, JSON.stringify(["membership-de-outro-jogador"]), agora, agora,
    );
    db.prepare(`insert into world_routes
      (id,campaign_id,origem_place_id,destino_place_id,tipo,sentido,acesso,visibilidade,
       mapa_file_id,geometria,arquivado,created_at,updated_at)
      values (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(rotaMapaSelecionadoBC, c.campId, lugarB, lugarC, "rua", "bidirecional",
        "livre", "publica", arquivoMapaSelecionado,
        JSON.stringify([{ x: 0.2, y: 0.2 }, { x: 0.8, y: 0.8 }]), 0, agora, agora);
    db.prepare(`insert into world_routes
      (id,campaign_id,origem_place_id,destino_place_id,tipo,sentido,acesso,visibilidade,
       mapa_file_id,geometria,arquivado,created_at,updated_at)
      values (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(rotaMapaSelecionadoNegadoBC, c.campId, lugarB, lugarC, "rua", "bidirecional",
        "livre", "publica", arquivoMapaSelecionadoNegado, JSON.stringify([]), 0, agora, agora);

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
    inserirMarcador.run(
      markerMapaPrivado, c.campId, "pista", "Pista em Mapa Privado",
      "O conteúdo é público, mas a posição depende de imagem privada.",
      lugarMapaPrivado, 0.44, 0.55, "publica", JSON.stringify([]), 0, agora, agora,
    );
  } finally {
    db.close();
  }

  // Cinco campanhas independentes, cada uma com seu próprio arquivo de mapa.
  // Os arquivos são metadados sintéticos de teste: nenhum binário é publicado.
  const mapasDeCincoCampanhas = [];
  const dbMapas = abrirDb(BANCO);
  try {
    const inserirCampanha = dbMapas.prepare(`insert into campaigns
      (id,name,status,owner_id,settings,created_at,updated_at)
      values (?,?,'preparacao',?,'{}',?,?)`);
    const inserirMembership = dbMapas.prepare(`insert into memberships
      (id,campaign_id,user_id,role,status,joined_at,created_at,updated_at)
      values (?,?,?,?,'ativo',?,?,?)`);
    const inserirArquivoMapa = dbMapas.prepare(`insert into files
      (id,campaign_id,folder_path,display_name,status,file_name,mime_type,size_bytes,
       uploaded_by,visibility,recipients,created_at,updated_at)
      values (?,?,'/',?,'aprovado',?,'image/png',0,?,'publica','[]',?,?)`);
    const inserirLugarMapa = dbMapas.prepare(`insert into world_places
      (id,campaign_id,nome,tipo,acesso,pos_x,pos_y,mapa_file_id,data,arquivado,created_at,updated_at)
      values (?,?,?,'poi','livre',0.5,0.5,?,'{}',0,?,?)`);
    for (let i = 1; i <= 5; i++) {
      const campaignId = crypto.randomUUID();
      const membershipMestreId = crypto.randomUUID();
      const membershipJogadorId = crypto.randomUUID();
      const fileId = crypto.randomUUID();
      const placeId = crypto.randomUUID();
      inserirCampanha.run(campaignId, `Campanha Mapa Isolado ${i}`, c.adminId, agora, agora);
      inserirMembership.run(membershipMestreId, campaignId, c.adminId, "mestre", agora, agora, agora);
      inserirMembership.run(membershipJogadorId, campaignId, jogador.id, "jogador", agora, agora, agora);
      inserirArquivoMapa.run(fileId, campaignId, `Mapa exclusivo ${i}`, `campanha-${i}.png`,
        c.adminId, agora, agora);
      inserirLugarMapa.run(placeId, campaignId, `Local da Campanha ${i}`, fileId, agora, agora);
      mapasDeCincoCampanhas.push({ campaignId, fileId, placeId });
    }
    const lugarComArquivoDeOutraCampanha = crypto.randomUUID();
    inserirLugarMapa.run(
      lugarComArquivoDeOutraCampanha,
      mapasDeCincoCampanhas[0].campaignId,
      "Local com referência cruzada inválida",
      mapasDeCincoCampanhas[1].fileId,
      agora,
      agora,
    );
    mapasDeCincoCampanhas[0].lugarComArquivoDeOutraCampanha = lugarComArquivoDeOutraCampanha;

    // Rota de campanha A apontando para um lugar da campanha B: fail-closed.
    dbMapas.prepare(`insert into world_routes
      (id,campaign_id,origem_place_id,destino_place_id,tipo,sentido,acesso,visibilidade,
       geometria,arquivado,created_at,updated_at)
      values (?,?,?,?,?,'bidirecional','livre','publica','[]',0,?,?)`)
      .run(rotaCampanhaCruzada, c.campId, lugarB, mapasDeCincoCampanhas[1].placeId,
        "rua", agora, agora);
    dbMapas.prepare(`insert into characters
      (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,
       current_place_id,created_at,updated_at)
      values (?,?,?,NULL,?,?,'{}','aprovada',1,?,?,?)`)
      .run(npcRotaCampanhaCruzada, c.campId, c.membMestre, "NPC com rota de outra campanha",
        JSON.stringify({
          __npcVisivel: { visivel: true },
          __viagem: {
            status: "em_transito", placeIds: [lugarB, mapasDeCincoCampanhas[1].placeId],
            routeIds: [rotaCampanhaCruzada], passo: 0, modoTransporte: "caminhada",
          },
        }), lugarB, agora, agora);
    dbMapas.prepare(`insert into world_routes
      (id,campaign_id,origem_place_id,destino_place_id,tipo,sentido,acesso,visibilidade,
       mapa_file_id,geometria,arquivado,created_at,updated_at)
      values (?,?,?,?,?,'bidirecional','livre','publica',?,'[]',0,?,?)`)
      .run(rotaMapaCampanhaCruzada, c.campId, lugarB, lugarC, "rua",
        mapasDeCincoCampanhas[1].fileId, agora, agora);
    dbMapas.prepare(`insert into characters
      (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,
       current_place_id,created_at,updated_at)
      values (?,?,?,NULL,?,?,'{}','aprovada',1,?,?,?)`)
      .run(npcMapaCampanhaCruzada, c.campId, c.membMestre, "NPC com arquivo de outra campanha",
        JSON.stringify({
          __npcVisivel: { visivel: true },
          __viagem: {
            status: "em_transito", placeIds: [lugarB, lugarC],
            routeIds: [rotaMapaCampanhaCruzada], passo: 0, modoTransporte: "caminhada",
          },
        }), lugarB, agora, agora);
  } finally {
    dbMapas.close();
  }

  const respostasCincoMapas = await Promise.all(mapasDeCincoCampanhas.map(async (mapa) => {
    const resposta = await fetch(
      `${BASE}/api/campaigns/${mapa.campaignId}/lugares/${mapa.placeId}`,
      { headers: { cookie: jogador.cookie } },
    );
    return { status: resposta.status, json: await resposta.json() };
  }));
  t("cinco campanhas retornam somente seus próprios mapas",
    respostasCincoMapas.length === 5
      && respostasCincoMapas.every((r, i) => r.status === 200
        && r.json?.lugar?.mapaFileId === mapasDeCincoCampanhas[i].fileId)
      && new Set(mapasDeCincoCampanhas.map((m) => m.fileId)).size === 5);
  const tentativaMapaCruzado = await fetch(
    `${BASE}/api/campaigns/${mapasDeCincoCampanhas[0].campaignId}/lugares/${mapasDeCincoCampanhas[0].lugarComArquivoDeOutraCampanha}`,
    { headers: { cookie: jogador.cookie } },
  );
  const dadoMapaCruzado = await tentativaMapaCruzado.json();
  t("referência de arquivo de outra campanha não vaza mapa para jogador",
    tentativaMapaCruzado.status === 200 && dadoMapaCruzado?.lugar?.mapaFileId === undefined);
  const tentativaMapaCruzadoMestre = await fetch(
    `${BASE}/api/campaigns/${mapasDeCincoCampanhas[0].campaignId}/lugares/${mapasDeCincoCampanhas[0].lugarComArquivoDeOutraCampanha}`,
    { headers: { cookie: c.cookieMestre } },
  );
  const dadoMapaCruzadoMestre = await tentativaMapaCruzadoMestre.json();
  t("referência de arquivo de outra campanha não vaza mapa para Mestre",
    tentativaMapaCruzadoMestre.status === 200
      && dadoMapaCruzadoMestre?.lugar?.mapaFileId === undefined);
  const caminhosCampanha = await fetch(
    `${BASE}/api/campaigns/${c.campId}/caminhos?limite=100`,
    { headers: { cookie: c.cookieMestre } },
  );
  const dadosCaminhosCampanha = await caminhosCampanha.json();
  const rotaComMapaExterno = dadosCaminhosCampanha.caminhos?.find((x) => x.id === rotaMapaCampanhaCruzada);
  t("Mestre não recebe mapFileId vinculado a outra campanha nas rotas",
    caminhosCampanha.status === 200
      && rotaComMapaExterno?.mapaFileId !== mapasDeCincoCampanhas[1].fileId);
  const caminhosJogadorPagina1 = await fetch(
    `${BASE}/api/campaigns/${c.campId}/caminhos?personagem=${personagemJogador}&limite=1`,
    { headers: { cookie: jogador.cookie } },
  );
  const dadosCaminhosJogadorPagina1 = await caminhosJogadorPagina1.json();
  t("ACL de mapas é aplicada antes do limite e não cria páginas vazias/cursor inferível",
    caminhosJogadorPagina1.status === 200
      && dadosCaminhosJogadorPagina1.caminhos?.length === 1
      && dadosCaminhosJogadorPagina1.caminhos[0].id === rotaPaginacaoPublica
      && !JSON.stringify(dadosCaminhosJogadorPagina1).includes(rotaPaginacaoMapaPrivado1)
      && !JSON.stringify(dadosCaminhosJogadorPagina1).includes(rotaPaginacaoMapaPrivado2),
    JSON.stringify({ status: caminhosJogadorPagina1.status, data: dadosCaminhosJogadorPagina1 }));
  const caminhosJogadorTodos = await fetch(
    `${BASE}/api/campaigns/${c.campId}/caminhos?personagem=${personagemJogador}&limite=100`,
    { headers: { cookie: jogador.cookie } },
  );
  const dadosCaminhosJogadorTodos = await caminhosJogadorTodos.json();
  const idsCaminhosJogadorTodos = (dadosCaminhosJogadorTodos.caminhos ?? []).map((x) => x.id);
  const caminhoPublicoSemMapa = dadosCaminhosJogadorTodos.caminhos?.find((x) => x.id === rotaPaginacaoPublica);
  const caminhoMapaSelecionado = dadosCaminhosJogadorTodos.caminhos?.find((x) => x.id === rotaMapaSelecionadoBC);
  t("listagem de caminhos respeita ACL e só entrega geometria com mapa autorizado",
    caminhosJogadorTodos.status === 200
      && idsCaminhosJogadorTodos.includes(rotaMapaSelecionadoBC)
      && !idsCaminhosJogadorTodos.includes(rotaMapaSelecionadoNegadoBC)
      && !idsCaminhosJogadorTodos.includes(rotaMapaPrivadoBC)
      && !idsCaminhosJogadorTodos.includes(rotaPaginacaoMapaPrivado1)
      && !idsCaminhosJogadorTodos.includes(rotaPaginacaoMapaPrivado2)
      && caminhoPublicoSemMapa?.mapaFileId === undefined
      && caminhoPublicoSemMapa?.geometria?.length === 0
      && caminhoMapaSelecionado?.mapaFileId === arquivoMapaSelecionado
      && caminhoMapaSelecionado?.geometria?.length === 2);
  const movimentoBfsComMapasPrivados = await req(
    BASE, "POST", `/campaigns/${c.campId}/personagens/${personagemJogador}/deslocamento`,
    {
      cookie: jogador.cookie,
      body: {
        toPlaceId: lugarC,
        modo: "caminhada",
        requestId: "mapa-acl-bfs-ignora-arestas-privadas-001",
      },
    },
  );
  const idPedidoBfs = movimentoBfsComMapasPrivados.json?.deslocamento?.id;
  const dbBfs = abrirDb(BANCO);
  let rotaBfsPublicaPersistida = false;
  try {
    const pedido = idPedidoBfs
      ? dbBfs.prepare("select data from travel_requests where id=?").get(idPedidoBfs)
      : null;
    const dadosPedido = typeof pedido?.data === "string" ? JSON.parse(pedido.data) : pedido?.data;
    rotaBfsPublicaPersistida = dadosPedido?.caminhoFisico?.routeIds?.includes(rotaBfsPublica) === true;
  } finally {
    dbBfs.close();
  }
  t("BFS encontra caminho público mesmo com 257 arestas privadas no mesmo nó",
    movimentoBfsComMapasPrivados.status === 201 && rotaBfsPublicaPersistida,
    JSON.stringify({ status: movimentoBfsComMapasPrivados.status, body: movimentoBfsComMapasPrivados.json, rotaBfsPublicaPersistida }));
  const lugarDeOutraCampanha = await fetch(
    `${BASE}/api/campaigns/${mapasDeCincoCampanhas[0].campaignId}/lugares/${mapasDeCincoCampanhas[1].placeId}`,
    { headers: { cookie: jogador.cookie } },
  );
  t("lugar de campanha diferente não pode ser consultado por ID",
    lugarDeOutraCampanha.status === 404);

  // Antes da UI: confirma o contrato do servidor que a tela consome.
  const projJogador = await fetch(
    `${BASE}/api/campaigns/${c.campId}/mapa?personagem=${personagemJogador}&cursorPersonagens=0&limitePersonagens=50`,
    { headers: { cookie: jogador.cookie } },
  );
  const dadosJogador = await projJogador.json();
  t("API do jogador retorna apenas a cena autorizada", projJogador.status === 200
    && dadosJogador.proprio?.id === personagemJogador
    && dadosJogador.npcs?.some((x) => x.id === npcVisivel)
    && dadosJogador.jogadores?.some((x) => x.id === personagemAmigo)
    && !dadosJogador.npcs?.some((x) => x.id === npcSecreto)
    && !dadosJogador.npcs?.some((x) => x.id === npcPrivadoNaCena),
  JSON.stringify({ status: projJogador.status, npcs: dadosJogador.npcs?.map((x) => x.nome) }));
  const retratoDoJogador = dadosJogador.proprio?.retrato;
  const retratoDoAmigo = dadosJogador.jogadores?.find((x) => x.id === personagemAmigo)?.retrato;
  const retratoDoNpc = dadosJogador.npcs?.find((x) => x.id === npcVisivel)?.retrato;
  t("projeção fornece retratos do próprio personagem, aliado e NPC",
    retratoDoJogador?.url === "/retratos/homem-01.svg"
      && retratoDoAmigo?.url === "/retratos/homem-02.svg"
      && retratoDoNpc?.url === "/retratos/criatura-mumia-02.svg");
  t("projeção não inclui retrato de NPC privado",
    !JSON.stringify(dadosJogador).includes("NPC Privado Dentro do Alcance")
      && !JSON.stringify(dadosJogador).includes("homem-03.svg"));
  const lugarCenaPublicaJogador = dadosJogador.lugares?.find((x) => x.id === lugarA);
  const lugarCenaPrivadaJogador = dadosJogador.lugares?.find((x) => x.id === lugarB);
  t("projeção entrega a imagem panorâmica pública do local atual",
    lugarCenaPublicaJogador?.imagemCenaFileId === arquivoCenaPublica);
  t("projeção não revela a imagem panorâmica privada de outro local",
    lugarCenaPrivadaJogador?.imagemCenaFileId === null
      && !JSON.stringify(dadosJogador).includes(arquivoCenaMestre));

  const lugarComMapaPrivadoJogador = dadosJogador.lugares?.find((x) => x.id === lugarMapaPrivado);
  t("jogador não recebe mapa nem coordenadas relativas a arquivo privado",
    !!lugarComMapaPrivadoJogador
      && lugarComMapaPrivadoJogador.mapaFileId === undefined
      && lugarComMapaPrivadoJogador.posX === null
      && lugarComMapaPrivadoJogador.posY === null);
  const marcadorMapaPrivadoJogador = dadosJogador.marcadores?.find((x) => x.id === markerMapaPrivado);
  t("pista pública em lugar com mapa privado não expõe coordenadas da imagem",
    !!marcadorMapaPrivadoJogador
      && marcadorMapaPrivadoJogador.posX === null
      && marcadorMapaPrivadoJogador.posY === null);
  const idsPaginaOcupantes1 = [...(dadosJogador.npcs ?? []), ...(dadosJogador.jogadores ?? [])].map((x) => x.id);
  const cursorOcupantes = dadosJogador.proximoCursorPersonagens;
  const paginaOcupantes2 = await fetch(
    `${BASE}/api/campaigns/${c.campId}/mapa?personagem=${personagemJogador}&cursorPersonagens=${encodeURIComponent(cursorOcupantes ?? "")}&limitePersonagens=50`,
    { headers: { cookie: jogador.cookie } },
  );
  const dadosOcupantes2 = await paginaOcupantes2.json();
  const idsPaginaOcupantes2 = [...(dadosOcupantes2.npcs ?? []), ...(dadosOcupantes2.jogadores ?? [])].map((x) => x.id);
  t("API pagina ocupantes sem revelar IDs filtrados e sem duplicar personagens",
    cursorOcupantes === "50" && paginaOcupantes2.status === 200
      && idsPaginaOcupantes2.includes("ffffffff-ffff-4fff-8fff-000000000060")
      && !idsPaginaOcupantes1.some((id) => idsPaginaOcupantes2.includes(id))
      && dadosOcupantes2.proximoCursorPersonagens === null,
    JSON.stringify({ cursorOcupantes, pagina2: idsPaginaOcupantes2.length, next: dadosOcupantes2.proximoCursorPersonagens }));
  // O cursor não pode denunciar NPC privado quando ele é o único outro
  // registro no local; a regra de visibilidade deve valer antes da paginação.
  const dbCursorPrivacidade = abrirDb(BANCO);
  try {
    // Dois privados, dois com flag numérica e dois mortos: qualquer filtro
    // ausente por si só já excede o limite 1 e precisa gerar cursor (falha).
    dbCursorPrivacidade.prepare("update characters set current_place_id=? where id=?")
      .run(lugarIsolado, personagemJogador);
    dbCursorPrivacidade.prepare("update characters set current_place_id=? where id=?")
      .run(lugarIsolado, npcPrivadoNaCena);
    const respostaCursorPrivacidade = await fetch(
      `${BASE}/api/campaigns/${c.campId}/mapa?personagem=${personagemJogador}&cursorPersonagens=0&limitePersonagens=1`,
      { headers: { cookie: jogador.cookie } },
    );
    const dadosCursorPrivacidade = await respostaCursorPrivacidade.json();
    t("cursor não denuncia NPC privado fora da projeção",
      respostaCursorPrivacidade.status === 200
        && dadosCursorPrivacidade.proprio?.id === personagemJogador
        && (dadosCursorPrivacidade.npcs ?? []).length === 0
        && (dadosCursorPrivacidade.jogadores ?? []).length === 0
        && !(dadosCursorPrivacidade.npcs ?? []).some((p) => p.id === npcVisibilidadeNumerica || p.id === npcMorto)
        && dadosCursorPrivacidade.proximoCursorPersonagens === null,
      JSON.stringify({ status: respostaCursorPrivacidade.status, next: dadosCursorPrivacidade.proximoCursorPersonagens }));
  } finally {
    dbCursorPrivacidade.prepare("update characters set current_place_id=? where id=?")
      .run(lugarA, personagemJogador);
    dbCursorPrivacidade.prepare("update characters set current_place_id=? where id=?")
      .run(lugarC, npcPrivadoNaCena);
    dbCursorPrivacidade.close();
  }

  const npcProjetado = dadosJogador.npcs?.find((x) => x.id === npcVisivel);
  t("projeção expõe apenas o trecho atual observável da viagem",
    npcProjetado?.deslocamento?.estado === "em_transito"
      && npcProjetado.deslocamento.modoTransporte === "app_transporte"
      && npcProjetado.deslocamento.origemTrechoPlaceId === lugarB
      && npcProjetado.deslocamento.destinoTrechoPlaceId === lugarC
      && npcProjetado.deslocamento.routeId === rotaBC
      && npcProjetado.deslocamento.objetivoPlaceId === null
      && npcProjetado.deslocamento.finalidade === null);
  const npcRotaRestritaProjetado = dadosJogador.npcs?.find((x) => x.id === npcRotaRestrita);
  const npcMapaPrivadoProjetado = dadosJogador.npcs?.find((x) => x.id === npcMapaPrivado);
  const npcMapaSelecionadoProjetado = dadosJogador.npcs?.find((x) => x.id === npcMapaSelecionado);
  const npcMapaSelecionadoNegadoProjetado = dadosJogador.npcs?.find((x) => x.id === npcMapaSelecionadoNegado);
  t("jogador não recebe ID, endpoints ou modalidade de rota restrita",
    npcRotaRestritaProjetado?.deslocamento?.estado === "em_transito"
      && npcRotaRestritaProjetado.deslocamento.routeId === null
      && npcRotaRestritaProjetado.deslocamento.modoTransporte === null
      && npcRotaRestritaProjetado.deslocamento.origemTrechoPlaceId === null
      && npcRotaRestritaProjetado.deslocamento.destinoTrechoPlaceId === null);
  t("jogador não recebe ID, endpoints ou modalidade de rota com mapa privado",
    npcMapaPrivadoProjetado?.deslocamento?.estado === "em_transito"
      && npcMapaPrivadoProjetado.deslocamento.routeId === null
      && npcMapaPrivadoProjetado.deslocamento.modoTransporte === null
      && npcMapaPrivadoProjetado.deslocamento.origemTrechoPlaceId === null
      && npcMapaPrivadoProjetado.deslocamento.destinoTrechoPlaceId === null);
  t("jogador autorizado recebe rota com mapa selecionado",
    npcMapaSelecionadoProjetado?.deslocamento?.routeId === rotaMapaSelecionadoBC
      && npcMapaSelecionadoProjetado.deslocamento.modoTransporte === "transporte_publico");
  t("jogador sem destinatário não recebe rota com mapa selecionado",
    npcMapaSelecionadoNegadoProjetado?.deslocamento?.estado === "em_transito"
      && npcMapaSelecionadoNegadoProjetado.deslocamento.routeId === null
      && npcMapaSelecionadoNegadoProjetado.deslocamento.modoTransporte === null);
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
  const npcEncontradoPeloLocal = dadosBuscaLocalNpc.npcs?.find((npc) => npc.id === npcSecreto);
  t("busca global encontra NPC pelo nome do local atual, mesmo com outros NPCs no mesmo lugar",
    buscaLocalNpc.status === 200
      && npcEncontradoPeloLocal?.lugarAtual?.id === lugarIsolado);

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

  const projMestreCena = await fetch(
    `${BASE}/api/campaigns/${c.campId}/mapa?personagem=${personagemJogador}&visao=mestre`,
    { headers: { cookie: c.cookieMestre } },
  );
  const dadosMestreCena = await projMestreCena.json();
  const lugarComMapaPrivadoMestre = dadosMestreCena.lugares?.find((x) => x.id === lugarMapaPrivado);
  t("Mestre preserva coordenadas e vínculo administrativo do mapa privado",
    lugarComMapaPrivadoMestre?.mapaFileId === arquivoMapaPrivado
      && lugarComMapaPrivadoMestre?.posX === 0.31
      && lugarComMapaPrivadoMestre?.posY === 0.42);
  const marcadorMapaPrivadoMestre = dadosMestreCena.marcadores?.find((x) => x.id === markerMapaPrivado);
  t("Mestre preserva posição da pista no mapa privado",
    marcadorMapaPrivadoMestre?.posX === 0.44 && marcadorMapaPrivadoMestre?.posY === 0.55);
  const npcPrivadoMestre = dadosMestreCena.npcs?.find((x) => x.id === npcPrivadoNaCena);
  const npcRotaRestritaMestre = dadosMestreCena.npcs?.find((x) => x.id === npcRotaRestrita);
  const npcMapaPrivadoMestre = dadosMestreCena.npcs?.find((x) => x.id === npcMapaPrivado);
  t("Mestre mantém visão de NPC privado dentro do alcance",
    projMestreCena.status === 200 && !!npcPrivadoMestre);
  t("Mestre mantém detalhes administrativos da rota restrita",
    projMestreCena.status === 200
      && npcRotaRestritaMestre?.deslocamento?.routeId === rotaRestritaBC
      && npcRotaRestritaMestre?.deslocamento?.modoTransporte === "veiculo_proprio");
  t("Mestre mantém detalhes de rota com mapa privado",
    projMestreCena.status === 200
      && npcMapaPrivadoMestre?.deslocamento?.routeId === rotaMapaPrivadoBC
      && npcMapaPrivadoMestre?.deslocamento?.modoTransporte === "bicicleta");
  t("Mestre não aceita rota que aponta para lugar de outra campanha",
    projMestreCena.status === 200
      && !dadosMestreCena.npcs?.find((x) => x.id === npcRotaCampanhaCruzada)?.deslocamento?.routeId);
  t("Mestre não recebe rota ligada a arquivo de outra campanha",
    projMestreCena.status === 200
      && !dadosMestreCena.npcs?.find((x) => x.id === npcMapaCampanhaCruzada)?.deslocamento?.routeId);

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

  const residenciaMapa = await req(BASE, "PUT", `/campaigns/${c.campId}/personagens/${personagemJogador}/residencia`, {
    cookie: c.cookieMestre,
    body: {
      anchorPlaceId: lugarA,
      displayName: "Residência fictícia do Explorador, Brasília, Brasil",
      city: "Brasília", country: "Brasil", lat: -15.7939, lon: -47.8828,
      osmType: "way", osmId: "10001", osmClass: "place", osmCategory: "house",
    },
  });
  t("Mestre define residência pela API sem alterar ficha", residenciaMapa.status === 200,
    JSON.stringify(residenciaMapa.json));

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
  await pageJogador.getByRole("heading", { name: "Visão do Personagem", exact: true }).waitFor({ timeout: 10000 });
  const imagemVisaoJogador = pageJogador.locator('img[alt="Visão da cena: Praça da Cena"]');
  t("tela do jogador renderiza a visão panorâmica do local atual",
    await imagemVisaoJogador.count() === 1
      && (await imagemVisaoJogador.getAttribute("src") ?? "").includes(arquivoCenaPublica));
  await pageJogador.getByRole("heading", { name: "Residência de Explorador da Cena", exact: true }).waitFor({ timeout: 15000 });
  // O título do cartão é renderizado antes da consulta assíncrona da residência.
  // Aguarde o dado real e o controle dependente dele; contar imediatamente
  // após o heading cria uma corrida intermitente no Playwright.
  const enderecoResidencialJogador = pageJogador.getByText(
    "Residência fictícia do Explorador, Brasília, Brasil", { exact: true },
  );
  await enderecoResidencialJogador.waitFor({ state: "visible", timeout: 15000 });
  const voltarParaCasaJogador = pageJogador.getByRole("button", {
    name: "Voltar para casa", exact: true,
  });
  await voltarParaCasaJogador.waitFor({ state: "visible", timeout: 10000 });
  t("jogador vê o endereço residencial e o comando Voltar para casa",
    await enderecoResidencialJogador.count() === 1
      && await voltarParaCasaJogador.count() === 1
      && await pageJogador.getByRole("button", { name: "Buscar endereço", exact: true }).count() === 0);

  await pageJogador.locator(".mapa-cena-visao").getByRole("button", { name: /NPC Visível da Cena/ }).waitFor({ timeout: 15000 });
  t("jogador vê NPC perceptível no painel de personagens",
    await pageJogador.getByText("NPC Visível da Cena", { exact: true }).count() > 0);
  await pageJogador.locator('img[alt="Retrato de NPC Visível da Cena"]').first()
    .waitFor({ state: "visible", timeout: 10000 });
  await pageJogador.locator('img[alt="Retrato de Companheiro da Cena"]').first()
    .waitFor({ state: "visible", timeout: 10000 });
  t("mapa exibe os retratos do aliado e do NPC visível",
    await pageJogador.locator('img[alt="Retrato de NPC Visível da Cena"]').count() >= 1
      && await pageJogador.locator('img[alt="Retrato de Companheiro da Cena"]').count() >= 1);
  t("jogador vê o estado e a modalidade fisicamente observáveis da viagem",
    await pageJogador.getByText(/em trânsito/).count() > 0
      && await pageJogador.getByText(/por aplicativo/).count() > 0
      && !(await pageJogador.locator("body").innerText()).includes("Finalidade: trabalho")
      && !(await pageJogador.locator("body").innerText()).includes("Lugar Isolado"));
  t("jogador vê a pista descoberta",
    await pageJogador.getByText("Pista Descoberta pelo Jogador", { exact: true }).count() > 0);
  t("jogador não vê NPCs privados nem dados secretos",
    await pageJogador.getByText("NPC Oculto do Mestre", { exact: true }).count() === 0
      && await pageJogador.getByText("NPC Privado Dentro do Alcance", { exact: true }).count() === 0
      && !(await pageJogador.locator("body").innerText()).includes("SEGREDO-NAO-PODE-VAZAR")
      && !(await pageJogador.locator("body").innerText()).includes("NPC-PRIVADO-NA-CENA")
      && !(await pageJogador.locator("body").innerText()).includes("LOCAL-ULTRA-PRIVADO"));
  t("jogador tem controle independente das camadas",
    await pageJogador.getByLabel("NPCs", { exact: true }).count() === 1
      && await pageJogador.getByLabel("Pistas e evidências", { exact: true }).count() === 1);
  await pageJogador.locator(".mapa-cena-painel").getByRole("button", { name: /NPC Visível da Cena/ }).click();
  await pageJogador.getByRole("heading", { name: "NPC Visível da Cena" }).waitFor({ timeout: 5000 });
  t("selecionar NPC abre o trecho de viagem que o personagem pode observar",
    await pageJogador.getByText("NPC", { exact: true }).count() > 0
      && await pageJogador.getByText(/Modalidade: por aplicativo/).count() === 1
      && await pageJogador.getByText(/Trecho observado: Beco Vizinho → Rua em Frente/).count() === 1
      && !(await pageJogador.locator("body").innerText()).includes("Finalidade: trabalho")
      && !(await pageJogador.locator("body").innerText()).includes("Lugar Isolado")
      && !(await pageJogador.locator("body").innerText()).includes("SEGREDO-NAO-PODE-VAZAR"));
  await pageJogador.getByText(/Nenhuma imagem vinculada a esta cena|Imagem de mapa indisponível/)
    .waitFor({ timeout: 7000 });
  const resumoMapaSemImagem = await pageJogador.locator(".mapa-cena-layout").innerText();
  t("jogador não recebe coordenadas inventadas quando a cena não tem imagem utilizável",
    await pageJogador.getByText(/Nenhuma imagem vinculada a esta cena|Imagem de mapa indisponível/).count() === 1
      && await pageJogador.getByText(/sem posição neste mapa/).count() > 0
      && await pageJogador.locator(".mapa-cena-ponto").count() === 0,
    resumoMapaSemImagem);
  const marcadorTempoReal = await req(BASE, "POST", `/campaigns/${c.campId}/mapa/marcadores`, {
    cookie: c.cookieMestre,
    body: {
      tipo: "pista", titulo: "Pista sincronizada sem recarregar",
      descricao: "Marcador criado após o jogador abrir a cena.",
      placeId: lugarB, visibilidade: "descoberta", descobertoPor: [personagemJogador],
    },
  });
  t("Mestre cria marcador de cena pela API", marcadorTempoReal.status === 201,
    JSON.stringify(marcadorTempoReal.json));
  await pageJogador.getByText("Pista sincronizada sem recarregar", { exact: true })
    .waitFor({ timeout: 7000 });
  t("mapa do jogador recebe marcador atualizado por Socket.IO sem refresh manual",
    await pageJogador.getByText("Pista sincronizada sem recarregar", { exact: true }).count() === 1);
  t("jogador não recebe ação para alterar imagem de outros personagens",
    await pageJogador.getByRole("button", { name: "Definir imagem", exact: true }).count() === 0);
  t("jogador recebe controle para paginar ocupantes da cena",
    await pageJogador.getByRole("button", { name: "Carregar mais ocupantes", exact: true }).count() === 1);
  await pageJogador.getByRole("button", { name: "Carregar mais ocupantes", exact: true }).click();
  // O nome também aparece no marcador do mapa (.mapa-cena-ponto) —
  // getByText solto era ambíguo; escopo na lista de ocupantes.
  const ocupanteLote60 = pageJogador.locator(".mapa-cena-lista-nome",
    { hasText: /^NPC de Lote 60$/ });
  await ocupanteLote60.waitFor({ timeout: 7000 });
  t("jogador recebe ocupantes além da primeira página sem duplicação",
    await ocupanteLote60.count() === 1);

  // Reutiliza o pedido criado pela regressão BFS acima. Criar outro deslocamento
  // para o mesmo personagem deixaria o primeiro pendente e seria rejeitado como
  // deslocamento_em_andamento, impedindo testar a conclusão em tempo real.
  const viagemRealtime = movimentoBfsComMapasPrivados;
  t("pedido BFS válido é reutilizado para testar sincronização de cena",
    viagemRealtime.status === 201 && Boolean(idPedidoBfs), JSON.stringify(viagemRealtime.json));
  if (viagemRealtime.status === 201 && idPedidoBfs) {
    const viagemId = idPedidoBfs;
    const autorizacaoRealtime = await req(BASE, "POST",
      `/campaigns/${c.campId}/deslocamentos/${viagemId}/decidir`,
      { cookie: c.cookieMestre, body: { acao: "autorizar" } });
    t("Mestre autoriza viagem de regressão Socket.IO", autorizacaoRealtime.status === 200,
      JSON.stringify(autorizacaoRealtime.json));
    const inicioRealtime = autorizacaoRealtime.status === 200
      ? await req(BASE, "POST", `/campaigns/${c.campId}/deslocamentos/${viagemId}/iniciar`,
        { cookie: c.cookieMestre })
      : { status: 0, json: {} };
    t("viagem de regressão entra em andamento", inicioRealtime.status === 200,
      JSON.stringify(inicioRealtime.json));
    const conclusaoRealtime = inicioRealtime.status === 200
      ? await req(BASE, "POST", `/campaigns/${c.campId}/deslocamentos/${viagemId}/concluir`,
        { cookie: c.cookieMestre })
      : { status: 0, json: {} };
    t("Mestre conclui viagem e o servidor confirma persistência", conclusaoRealtime.status === 200,
      JSON.stringify(conclusaoRealtime.json));
    if (conclusaoRealtime.status === 200) {
      await pageJogador.waitForFunction(() =>
        document.querySelector(".mapa-cena-visao-local")?.textContent?.trim() === "Rua em Frente",
      null, { timeout: 10000 });
      t("mapa do jogador atualiza após concluir viagem sem refresh manual",
        await pageJogador.locator(".mapa-cena-visao-local").textContent() === "Rua em Frente");

      const reposicionamentoRealtime = await req(BASE, "POST",
        `/campaigns/${c.campId}/personagens/${personagemJogador}/reposicionar`, {
          cookie: c.cookieMestre, body: { placeId: lugarA },
        });
      t("Mestre reposiciona personagem para testar segunda invalidação",
        reposicionamentoRealtime.status === 200, JSON.stringify(reposicionamentoRealtime.json));
      if (reposicionamentoRealtime.status === 200) {
        await pageJogador.waitForFunction(() =>
          document.querySelector(".mapa-cena-visao-local")?.textContent?.trim() === "Praça da Cena",
        null, { timeout: 10000 });
        t("mapa do jogador atualiza após reposicionamento sem refresh manual",
          await pageJogador.locator(".mapa-cena-visao-local").textContent() === "Praça da Cena");
      }
    }
  }
  t("sem erros de página para jogador", errosJogador.length === 0, errosJogador.join(" | "));

  const dbRetratoArquivo = abrirDb(BANCO);
  const arquivoRetratoId = crypto.randomUUID();
  try {
    const atual = dbRetratoArquivo.prepare("select data from characters where id=?").get(personagemAmigo);
    const dadosRetrato = typeof atual?.data === "string" ? JSON.parse(atual.data) : (atual?.data ?? {});
    dadosRetrato.__retrato = { tipo: "arquivo", arquivoId: arquivoRetratoId };
    dbRetratoArquivo.prepare("update characters set data=? where id=?")
      .run(JSON.stringify(dadosRetrato), personagemAmigo);
  } finally {
    dbRetratoArquivo.close();
  }
  const projRetratoArquivo = await req(BASE, "GET",
    `/campaigns/${c.campId}/mapa?personagem=${personagemJogador}`, { cookie: jogador.cookie });
  const urlRetratoArquivo = projRetratoArquivo.json?.jogadores
    ?.find((x) => x.id === personagemAmigo)?.retrato?.url;
  const leituraRetratoVisivel = urlRetratoArquivo
    ? await fetch(`${BASE}${urlRetratoArquivo}`, { headers: { cookie: jogador.cookie } })
    : null;
  const leituraRetratoForaDaCena = await fetch(
    `${BASE}/api/characters/${personagemAmigo}/retrato/imagem?observador=${crypto.randomUUID()}`,
    { headers: { cookie: jogador.cookie } },
  );
  t("imagem privada de outro jogador exige personagem observador perceptível",
    typeof urlRetratoArquivo === "string"
      && urlRetratoArquivo.includes(`observador=${personagemJogador}`)
      && leituraRetratoVisivel?.status === 404
      && leituraRetratoForaDaCena.status === 403,
    JSON.stringify({ urlRetratoArquivo, visivel: leituraRetratoVisivel?.status, fora: leituraRetratoForaDaCena.status }));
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

  // Regressão da corrida de paginação: segurar uma página antiga, iniciar
  // uma busca nova e só então liberar a resposta obsoleta. O carregamento
  // integral precisa limpar carregandoMais, ou o botão ficará travado.
  let segurarPaginaNpc = true;
  let sinalizarPaginaNpc = null;
  let liberarPaginaNpc = null;
  const paginaNpcInterceptada = new Promise((resolve) => {
    sinalizarPaginaNpc = resolve;
  });
  const gatePaginaNpc = new Promise((resolve) => {
    liberarPaginaNpc = resolve;
  });
  const rotaPopulacao = `**/api/campaigns/${c.campId}/mapa/populacao?*`;
  await pageMestre.route(rotaPopulacao, async (route) => {
    const url = new URL(route.request().url());
    if (segurarPaginaNpc && url.searchParams.has("cursor")) {
      segurarPaginaNpc = false;
      sinalizarPaginaNpc?.();
      await gatePaginaNpc;
    }
    await route.continue();
  });
  await painelPopulacao.getByRole("button", { name: "Carregar mais NPCs", exact: true }).click();
  await paginaNpcInterceptada;
  await buscaGlobalMestre.fill("NPC Oculto do Mestre");
  await pageMestre.waitForFunction(() => {
    const painel = document.querySelector(".mapa-populacao");
    return painel && painel.querySelectorAll(".mapa-populacao-npc-btn").length === 1
      && painel.querySelector(".mapa-populacao-npc-btn")?.textContent?.includes("NPC Oculto do Mestre");
  }, null, { timeout: 10000 });
  const respostaObsoleta = pageMestre.waitForResponse((resposta) => {
    const url = new URL(resposta.url());
    return url.pathname.endsWith(`/campaigns/${c.campId}/mapa/populacao`)
      && url.searchParams.has("cursor") && resposta.status() === 200;
  }, { timeout: 10000 });
  liberarPaginaNpc?.();
  await respostaObsoleta;
  await buscaGlobalMestre.fill("");
  await pageMestre.waitForFunction(() => {
    const painel = document.querySelector(".mapa-populacao");
    const botao = [...(painel?.querySelectorAll("button") ?? [])]
      .find((el) => el.textContent?.includes("Carregar mais NPCs"));
    return painel?.querySelectorAll(".mapa-populacao-npc-btn").length === 100
      && botao instanceof HTMLButtonElement && !botao.disabled;
  }, null, { timeout: 15000 });
  const carregarMaisAposBusca = painelPopulacao.getByRole("button", {
    name: "Carregar mais NPCs", exact: true,
  });
  t("refresh/busca durante paginação não deixa Carregar mais NPCs preso",
    await carregarMaisAposBusca.isEnabled(), await carregarMaisAposBusca.textContent());
  const segundaPaginaUi = pageMestre.waitForResponse((resposta) => {
    const url = new URL(resposta.url());
    return url.pathname.endsWith(`/campaigns/${c.campId}/mapa/populacao`)
      && url.searchParams.has("cursor") && resposta.status() === 200;
  }, { timeout: 10000 });
  await carregarMaisAposBusca.click();
  await segundaPaginaUi;
  await pageMestre.waitForFunction(() =>
    document.querySelectorAll(".mapa-populacao .mapa-populacao-npc-btn").length > 100,
  null, { timeout: 10000 });
  t("paginação continua funcional depois de descartar a página obsoleta",
    await painelPopulacao.locator(".mapa-populacao-npc-btn").count() > 100);

  const npcSocketPopulacao = painelPopulacao.getByRole("button", {
    name: "NPC Sincronização Externa", exact: true,
  });
  await npcSocketPopulacao.waitFor({ state: "visible", timeout: 10000 });
  await npcSocketPopulacao.click();
  const detalheSocketPopulacao = painelPopulacao.locator(
    '.mapa-populacao-detalhe[aria-label="Detalhes de NPC Sincronização Externa"]',
  );
  await detalheSocketPopulacao.waitFor({ state: "visible", timeout: 5000 });
  const reposicaoExternaPopulacao = await fetch(
    `${BASE}/api/campaigns/${c.campId}/personagens/${npcSyncPopulacao}/reposicionar`,
    {
      method: "POST",
      headers: { cookie: c.cookieMestre, "content-type": "application/json" },
      body: JSON.stringify({ placeId: lugarA }),
    },
  );
  t("reposicionamento externo do NPC confirma a atualização de origem",
    reposicaoExternaPopulacao.status === 200);
  await pageMestre.waitForFunction(() => {
    const detalhe = document.querySelector(
      '.mapa-populacao-detalhe[aria-label="Detalhes de NPC Sincronização Externa"]',
    );
    return !!detalhe && detalhe.textContent?.includes("Praça da Cena");
  }, null, { timeout: 10000 });
  t("mapa:atualizado sincroniza a localização no painel sem descartar páginas carregadas",
    (await detalheSocketPopulacao.innerText()).includes("Praça da Cena")
      && await painelPopulacao.locator(".mapa-populacao-npc-btn").count() > 100
      && await painelPopulacao.getByRole("button", {
        name: "Carregar mais NPCs", exact: true,
      }).isEnabled());

  await pageMestre.unroute(rotaPopulacao);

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
    `${BASE}/api/campaigns/${c.campId}/mapa/populacao?limite=100&busca=${encodeURIComponent(npcVisivel)}`,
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
    const select = detalhe?.querySelector("select[aria-label='Lugar de destino']");
    return select instanceof HTMLSelectElement
      && Array.from(select.options).some((option) => option.textContent?.includes("Praça da Cena"));
  }, null, { timeout: 10000 });
  const destinoReposicao = detalheSemLocal.getByLabel("Lugar de destino", { exact: true });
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
  const opcaoNpcOculto = seletorReferencia.locator(`option[value="${npcSecreto}"]`);
  const opcaoPersonagemJogador = seletorReferencia.locator(`option[value="${personagemJogador}"]`);
  let paginasAdicionaisReferencia = 0;
  // Aguarda a primeira resposta terminar antes de iniciar a paginação. Sem
  // isso, o crescimento da primeira página pode satisfazer a espera da página
  // seguinte e deixar o teste avançar com um cursor ainda não consumido.
  await pageMestre.waitForFunction(() => {
    const label = [...document.querySelectorAll("label")]
      .find((el) => el.textContent?.includes("Personagem de referência"));
    const select = label?.querySelector("select");
    const botao = [...document.querySelectorAll("button")]
      .find((el) => el.textContent?.includes("Carregar mais personagens"));
    return !!select && select.options.length > 1 && !!botao && !botao.disabled;
  }, null, { timeout: 15000 });

  // Força uma invalidação real enquanto o seletor já tem a primeira página.
  // O Socket.IO deve atualizar os dados sem reiniciar os cursores acumulados.
  const refreshJogadoresSocket = pageMestre.waitForResponse((resposta) => {
    const url = new URL(resposta.url());
    return url.pathname.endsWith(`/campaigns/${c.campId}/characters`)
      && !url.searchParams.has("cursor") && resposta.status() === 200;
  }, { timeout: 15000 });
  const refreshNpcsSocket = pageMestre.waitForResponse((resposta) => {
    const url = new URL(resposta.url());
    return url.pathname.endsWith(`/campaigns/${c.campId}/mapa/populacao`)
      && !url.searchParams.has("cursor") && resposta.status() === 200;
  }, { timeout: 15000 });
  const reposicaoDurantePaginacao = await fetch(
    `${BASE}/api/campaigns/${c.campId}/personagens/${npcSemLocal}/reposicionar`,
    {
      method: "POST",
      headers: { cookie: c.cookieMestre, "content-type": "application/json" },
      body: JSON.stringify({ placeId: lugarB }),
    },
  );
  t("reposicionamento válido dispara atualização durante a paginação do seletor",
    reposicaoDurantePaginacao.status === 200);
  await Promise.all([refreshJogadoresSocket, refreshNpcsSocket]);
  t("Socket.IO atualiza as primeiras páginas sem bloquear o seletor paginado",
    await seletorReferencia.locator("option").count() > 1
      && await pageMestre.getByRole("button", { name: "Carregar mais personagens", exact: true }).isEnabled());

  for (let pagina = 0; pagina < 200 && ((await opcaoNpcOculto.count() === 0) || (await opcaoPersonagemJogador.count() === 0)); pagina++) {
    const carregarMais = pageMestre.getByRole("button", { name: "Carregar mais personagens", exact: true });
    if (await carregarMais.count() === 0) break;
    const opcoesAntes = await seletorReferencia.locator("option").count();
    const respostaPagina = pageMestre.waitForResponse((resposta) => {
      const url = new URL(resposta.url());
      const paginaJogadores = url.pathname.endsWith(`/campaigns/${c.campId}/characters`);
      const paginaNpcs = url.pathname.endsWith(`/campaigns/${c.campId}/mapa/populacao`);
      return (paginaJogadores || paginaNpcs)
        && url.searchParams.has("cursor") && resposta.status() === 200;
    }, { timeout: 15000 });
    await carregarMais.click();
    await respostaPagina;
    await pageMestre.waitForFunction(({ quantidadeAntes }) => {
      const label = [...document.querySelectorAll("label")]
        .find((el) => el.textContent?.includes("Personagem de referência"));
      const select = label?.querySelector("select");
      return !!select && select.options.length > quantidadeAntes;
    }, { quantidadeAntes: opcoesAntes }, { timeout: 10000 });
    paginasAdicionaisReferencia++;
  }
  await opcaoNpcOculto.waitFor({ state: "attached", timeout: 10000 });
  await opcaoPersonagemJogador.waitFor({ state: "attached", timeout: 10000 });
  await seletorReferencia.selectOption(personagemJogador);
  await pageMestre.getByRole("heading", { name: "Residência de Explorador da Cena", exact: true }).waitFor({ timeout: 15000 });
  await pageMestre.locator(".mapa-cena-painel").getByRole("button", { name: /NPC Visível da Cena/ }).click();
  await pageMestre.getByRole("button", { name: "Definir imagem", exact: true }).waitFor({ timeout: 10000 });
  await pageMestre.getByRole("button", { name: "Definir imagem", exact: true }).click();
  await pageMestre.getByRole("dialog", { name: "Retrato de NPC Visível da Cena", exact: true })
    .waitFor({ timeout: 10000 });
  t("Mestre consegue abrir o campo de imagem de inimigos e NPCs pelo mapa",
    await pageMestre.getByRole("button", { name: "Enviar imagem própria…" }).count() === 1
      && await pageMestre.getByRole("button", { name: "Galeria", exact: true }).count() === 1
      && await pageMestre.getByRole("button", { name: "Biblioteca", exact: true }).count() === 1);
  await pageMestre.getByRole("button", { name: "Fechar", exact: true }).click();
  t("Mestre recebe controles para pesquisar endereço e ponto de acesso",
    await pageMestre.getByRole("button", { name: "Buscar endereço", exact: true }).count() === 1
      && await pageMestre.getByLabel("Buscar endereço, bairro ou ponto público").count() === 1
      && (await pageMestre.locator(".mapa-cena-residencia").innerText()).includes("OpenStreetMap"));

  t("Mestre pagina personagens para localizar referências além da primeira página",
    paginasAdicionaisReferencia > 0, `páginas adicionais=${paginasAdicionaisReferencia}`);
  t("Mestre consegue escolher NPC sem divulgação pública", await opcaoNpcOculto.count() === 1);
  await seletorReferencia.selectOption(npcSecreto);
  await pageMestre.getByText(/Referência: NPC Oculto do Mestre/).waitFor({ timeout: 10000 });
  t("Mestre pode usar NPC oculto como referência da cena",
    await pageMestre.getByText(/Referência: NPC Oculto do Mestre/).count() === 1);

  // Regressão: um NPC já carregado fora da primeira página muda de nome.
  // O evento do mapa deve revalidar todas as páginas abertas, sem reiniciar
  // o cursor nem manter a cópia antiga no seletor.
  const nomeNpcAtualizado = "NPC Oculto Atualizado após paginação";
  const dbAtualizacaoNpcPaginado = abrirDb(BANCO);
  try {
    dbAtualizacaoNpcPaginado.prepare(
      "update characters set name=?,updated_at=? where id=? and campaign_id=?",
    ).run(nomeNpcAtualizado, Date.now(), npcSecreto, c.campId);
  } finally {
    dbAtualizacaoNpcPaginado.close();
  }
  const eventoAtualizacaoPaginaPosterior = await fetch(
    `${BASE}/api/campaigns/${c.campId}/personagens/${npcSemLocal}/reposicionar`,
    {
      method: "POST",
      headers: { cookie: c.cookieMestre, "content-type": "application/json" },
      body: JSON.stringify({ placeId: lugarA }),
    },
  );
  t("alteração real em NPC fora da primeira página dispara o evento de atualização",
    eventoAtualizacaoPaginaPosterior.status === 200);
  await pageMestre.waitForFunction(({ id, nome }) => {
    const label = [...document.querySelectorAll("label")]
      .find((el) => el.textContent?.includes("Personagem de referência"));
    const select = label?.querySelector("select");
    const opcao = select?.querySelector(`option[value="${id}"]`);
    return opcao?.textContent?.includes(nome) === true;
  }, { id: npcSecreto, nome: nomeNpcAtualizado }, { timeout: 15000 });
  t("Socket.IO atualiza NPC de página posterior e preserva o restante da paginação",
    await seletorReferencia.locator(`option[value="${npcSecreto}"]`).textContent()
      .then((texto) => texto?.includes(nomeNpcAtualizado) === true)
      && await pageMestre.getByRole("button", {
        name: "Carregar mais personagens", exact: true,
      }).isEnabled());

  // Restauração da paginação em uma campanha limpa e isolada.
  // A campanha principal contém fixtures negativas de referências cruzadas
  // entre campanhas (criadas para testar rejeição NAV); essas linhas inválidas
  // são deliberadas e tornam essa campanha imprópria para um restore íntegro.
  const nomeCampanhaRestore = "Campanha Restore Paginação Limpa";
  const campanhaRestoreResp = await req(BASE, "POST", "/campaigns", {
    cookie: c.cookieMestre,
    body: { name: nomeCampanhaRestore },
  });
  const campanhaRestoreId = campanhaRestoreResp.json?.campanha?.id;
  t("cria campanha limpa para homologar restauração com paginação",
    campanhaRestoreResp.status === 201 && typeof campanhaRestoreId === "string");
  if (!campanhaRestoreId) throw new Error("Campanha limpa de restore não foi criada.");

  const npcRestoreId = "zz-restore-target";
  const nomeNpcRestoreOriginal = "NPC Original para Restaurar";
  const nomeNpcTemporarioRestore = "NPC Temporário antes da restauração";
  const lugarRestoreA = crypto.randomUUID();
  const lugarRestoreB = crypto.randomUUID();
  const dbCampanhaRestore = abrirDb(BANCO);
  try {
    const membroRestore = dbCampanhaRestore.prepare(
      "select id from memberships where campaign_id=? and user_id=? and role='mestre' and status='ativo'",
    ).get(campanhaRestoreId, c.adminId)?.id;
    if (!membroRestore) throw new Error("Membership Mestre da campanha limpa não encontrada.");

    const inserirLugarRestore = dbCampanhaRestore.prepare(`insert into world_places
      (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at)
      values (?,?,?,'poi','livre','{}',0,?,?)`);
    const agoraRestore = Date.now();
    inserirLugarRestore.run(lugarRestoreA, campanhaRestoreId, "Local original do NPC", agoraRestore, agoraRestore);
    inserirLugarRestore.run(lugarRestoreB, campanhaRestoreId, "Local temporário do NPC", agoraRestore, agoraRestore);

    const inserirNpcRestore = dbCampanhaRestore.prepare(`insert into characters
      (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,
       current_place_id,created_at,updated_at)
      values (?,?,?,NULL,?,'{}','{}','aprovada',1,?,?,?)`);
    // IDs 0-* ordenam antes do alvo z-*; assim o NPC-alvo só aparece
    // depois de atravessar a primeira página keyset.
    for (let i = 0; i < 65; i++) {
      const id = `0-restore-filler-${String(i).padStart(3, "0")}`;
      inserirNpcRestore.run(
        id, campanhaRestoreId, membroRestore, `NPC Restore Filler ${i}`,
        lugarRestoreA, agoraRestore, agoraRestore,
      );
    }
    inserirNpcRestore.run(
      npcRestoreId, campanhaRestoreId, membroRestore, nomeNpcRestoreOriginal,
      lugarRestoreA, agoraRestore, agoraRestore,
    );
  } finally {
    dbCampanhaRestore.close();
  }

  await pageMestre.getByRole("button", { name: "Campanhas" }).first().click();
  const cartaoCampanhaRestore = pageMestre.locator(".cartao-campanha", {
    hasText: nomeCampanhaRestore,
  }).first();
  await cartaoCampanhaRestore.waitFor({ state: "visible", timeout: 15000 });
  await cartaoCampanhaRestore.click();
  await pageMestre.locator(".abas").waitFor({ timeout: 15000 });
  await pageMestre.getByRole("tab", { name: "Mapa" }).click();
  await pageMestre.getByRole("heading", { name: "Mapa da cena", exact: true })
    .waitFor({ timeout: 15000 });

  const seletorRestore = pageMestre.getByLabel("Personagem de referência");
  const botaoMaisRestore = pageMestre.getByRole("button", {
    name: "Carregar mais personagens", exact: true,
  });
  await pageMestre.waitForFunction(() => {
    const select = [...document.querySelectorAll("label")]
      .find((el) => el.textContent?.includes("Personagem de referência"))?.querySelector("select");
    const botao = [...document.querySelectorAll("button")]
      .find((el) => el.textContent?.includes("Carregar mais personagens"));
    return !!select && select.options.length > 1
      && botao instanceof HTMLButtonElement && !botao.disabled;
  }, null, { timeout: 15000 });

  for (let paginaRestore = 0; paginaRestore < 8
    && await seletorRestore.locator(`option[value="${npcRestoreId}"]`).count() === 0;
    paginaRestore++) {
    const quantidadeAntes = await seletorRestore.locator("option").count();
    const respostaPaginaRestore = pageMestre.waitForResponse((resposta) => {
      const url = new URL(resposta.url());
      return url.pathname.endsWith(`/campaigns/${campanhaRestoreId}/mapa/populacao`)
        && url.searchParams.has("cursor") && resposta.status() === 200;
    }, { timeout: 15000 });
    await botaoMaisRestore.click();
    await respostaPaginaRestore;
    await pageMestre.waitForFunction((quantidade) => {
      const select = [...document.querySelectorAll("label")]
        .find((el) => el.textContent?.includes("Personagem de referência"))?.querySelector("select");
      return !!select && select.options.length > quantidade;
    }, quantidadeAntes, { timeout: 10000 });
  }
  const opcaoNpcRestore = seletorRestore.locator(`option[value="${npcRestoreId}"]`);
  await opcaoNpcRestore.waitFor({ state: "attached", timeout: 10000 });
  t("NPC-alvo da restauração está fora da primeira página do seletor",
    await opcaoNpcRestore.textContent().then((texto) => texto?.includes(nomeNpcRestoreOriginal) === true));

  const snapshotMapa = await req(BASE, "POST", `/campaigns/${campanhaRestoreId}/snapshots`, {
    cookie: c.cookieMestre,
    body: { description: "Regressão de restauração da população NPC paginada" },
  });
  const snapshotIdMapa = snapshotMapa.json?.id;
  t("cria snapshot real da campanha limpa para a regressão de restore",
    snapshotMapa.status === 201 && typeof snapshotIdMapa === "string");
  if (!snapshotIdMapa) throw new Error("Snapshot de regressão não foi criado.");

  const dbNpcTemporarioRestore = abrirDb(BANCO);
  try {
    dbNpcTemporarioRestore.prepare(
      "update characters set name=?,updated_at=? where id=? and campaign_id=?",
    ).run(nomeNpcTemporarioRestore, Date.now(), npcRestoreId, campanhaRestoreId);
  } finally {
    dbNpcTemporarioRestore.close();
  }
  const eventoNpcTemporarioRestore = await fetch(
    `${BASE}/api/campaigns/${campanhaRestoreId}/personagens/${npcRestoreId}/reposicionar`,
    {
      method: "POST",
      headers: { cookie: c.cookieMestre, "content-type": "application/json" },
      body: JSON.stringify({ placeId: lugarRestoreB }),
    },
  );
  t("mudança temporária do NPC dispara atualização antes do restore",
    eventoNpcTemporarioRestore.status === 200);
  await pageMestre.waitForFunction(({ id, nome }) => {
    const select = [...document.querySelectorAll("label")]
      .find((el) => el.textContent?.includes("Personagem de referência"))?.querySelector("select");
    return select?.querySelector(`option[value="${id}"]`)?.textContent?.includes(nome) === true;
  }, { id: npcRestoreId, nome: nomeNpcTemporarioRestore }, { timeout: 15000 });

  const respostaRestoreJogadores = pageMestre.waitForResponse((resposta) => {
    const url = new URL(resposta.url());
    return url.pathname.endsWith(`/campaigns/${campanhaRestoreId}/characters`)
      && !url.searchParams.has("cursor") && resposta.status() === 200;
  }, { timeout: 20000 });
  const respostaRestoreNpcs = pageMestre.waitForResponse((resposta) => {
    const url = new URL(resposta.url());
    return url.pathname.endsWith(`/campaigns/${campanhaRestoreId}/mapa/populacao`)
      && !url.searchParams.has("cursor") && resposta.status() === 200;
  }, { timeout: 20000 });
  const restauracaoMapa = await req(
    BASE, "POST", `/campaigns/${campanhaRestoreId}/snapshots/${snapshotIdMapa}/restaurar`,
    { cookie: c.cookieMestre, body: { confirmacao: "RESTAURAR" } },
  );
  const restoreConfirmado = restauracaoMapa.status === 200 && restauracaoMapa.json?.ok === true;
  t("rota oficial restaura snapshot da campanha com sucesso",
    restoreConfirmado,
    `HTTP ${restauracaoMapa.status}: ${JSON.stringify(restauracaoMapa.json)}`);
  if (!restoreConfirmado) {
    void respostaRestoreJogadores.catch(() => null);
    void respostaRestoreNpcs.catch(() => null);
    throw new Error(
      `restore da campanha limpa falhou: HTTP ${restauracaoMapa.status} — ${JSON.stringify(restauracaoMapa.json)}`,
    );
  }
  await Promise.all([respostaRestoreJogadores, respostaRestoreNpcs]);
  await pageMestre.waitForFunction(() => {
    const label = [...document.querySelectorAll("label")]
      .find((el) => el.textContent?.includes("Personagem de referência"));
    const select = label?.querySelector("select");
    const botao = [...document.querySelectorAll("button")]
      .find((el) => el.textContent?.includes("Carregar mais personagens"));
    return !!select && select.options.length > 1
      && select.options.length <= 60
      && !select.textContent?.includes("NPC Temporário antes da restauração")
      && botao instanceof HTMLButtonElement && !botao.disabled;
  }, null, { timeout: 20000 });
  t("campanha:restaurada reinicia a paginação e remove a lista antiga do seletor",
    await seletorRestore.locator("option").count() <= 60
      && await botaoMaisRestore.isEnabled());

  for (let paginaRestore = 0; paginaRestore < 8
    && await seletorRestore.locator(`option[value="${npcRestoreId}"]`).count() === 0;
    paginaRestore++) {
    const quantidadeAntes = await seletorRestore.locator("option").count();
    const respostaPaginaRestore = pageMestre.waitForResponse((resposta) => {
      const url = new URL(resposta.url());
      return url.pathname.endsWith(`/campaigns/${campanhaRestoreId}/mapa/populacao`)
        && url.searchParams.has("cursor") && resposta.status() === 200;
    }, { timeout: 15000 });
    await botaoMaisRestore.click();
    await respostaPaginaRestore;
    await pageMestre.waitForFunction((quantidade) => {
      const select = [...document.querySelectorAll("label")]
        .find((el) => el.textContent?.includes("Personagem de referência"))?.querySelector("select");
      return !!select && select.options.length > quantidade;
    }, quantidadeAntes, { timeout: 10000 });
  }
  const opcaoNpcRestaurado = seletorRestore.locator(`option[value="${npcRestoreId}"]`);
  await opcaoNpcRestaurado.waitFor({ state: "attached", timeout: 15000 });
  t("restore recupera dados anteriores do NPC de página posterior sem perder a paginação",
    await opcaoNpcRestaurado.textContent()
      .then((texto) => texto?.includes(nomeNpcRestoreOriginal) === true
        && !texto.includes(nomeNpcTemporarioRestore)));
  t("sem erros de página para Mestre", errosMestre.length === 0, errosMestre.join(" | "));
  // Regressão real: geometria de caminho sem mapa associado nunca pode
  // aparecer sobre o painel vazio (mapaId=null).
  const campanhaSemMapaResp = await req(BASE, "POST", "/campaigns", {
    cookie: c.cookieMestre,
    body: { name: "Campanha Cena Sem Mapa" },
  });
  t("criar campanha isolada para regressão de geometria sem imagem",
    campanhaSemMapaResp.status === 201, JSON.stringify(campanhaSemMapaResp.json));
  const campanhaSemMapaId = campanhaSemMapaResp.json?.campanha?.id;
  if (!campanhaSemMapaId) throw new Error("Campanha sem mapa não foi criada.");
  const dbSemMapa = abrirDb(BANCO);
  const lugarSemMapaA = crypto.randomUUID();
  const lugarSemMapaB = crypto.randomUUID();
  const personagemSemMapa = crypto.randomUUID();
  const rotaSemMapa = crypto.randomUUID();
  const membroSemMapa = dbSemMapa.prepare(
    "select id from memberships where campaign_id=? and user_id=? and status='ativo'"
  ).get(campanhaSemMapaId, c.adminId)?.id;
  if (!membroSemMapa) throw new Error("Membership Mestre da campanha sem mapa não encontrada.");
  try {
    const inserirLugarSemMapa = dbSemMapa.prepare(`insert into world_places
      (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at)
      values (?,?,?,'poi','livre',?,0,?,?)`);
    inserirLugarSemMapa.run(lugarSemMapaA, campanhaSemMapaId, "Entrada sem mapa",
      JSON.stringify({ vizinhos: [lugarSemMapaB] }), agora, agora);
    inserirLugarSemMapa.run(lugarSemMapaB, campanhaSemMapaId, "Sala sem mapa",
      JSON.stringify({ vizinhos: [] }), agora, agora);
    // Referência deliberadamente cruzada: arquivo pertence à campanha original,
    // enquanto o lugar/NPC abaixo pertence à campanha isolada.
    dbSemMapa.prepare(
      "update world_places set mapa_file_id=? where id=? and campaign_id=?"
    ).run(arquivoMapaSelecionado, lugarSemMapaA, campanhaSemMapaId);
    dbSemMapa.prepare(`insert into characters
      (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,
       current_place_id,created_at,updated_at)
      values (?,?,?,NULL,?,'{}','{}','aprovada',1,?,?,?)`)
      .run(personagemSemMapa, campanhaSemMapaId, membroSemMapa, "NPC Referência Sem Mapa",
        lugarSemMapaA, agora, agora);
    dbSemMapa.prepare(`insert into world_routes
      (id,campaign_id,origem_place_id,destino_place_id,tipo,sentido,acesso,visibilidade,
       geometria,arquivado,created_at,updated_at)
      values (?,?,?,?,?,'bidirecional','livre','publica',?,0,?,?)`)
      .run(rotaSemMapa, campanhaSemMapaId, lugarSemMapaA, lugarSemMapaB, "rua",
        JSON.stringify([{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.9 }]), agora, agora);
  } finally {
    dbSemMapa.close();
  }
  const populacaoReferenciaCruzada = await req(BASE, "GET",
    `/campaigns/${campanhaSemMapaId}/mapa/populacao?limite=100`, { cookie: c.cookieMestre });
  const npcReferenciaCruzada = populacaoReferenciaCruzada.json?.npcs?.find((x) => x.id === personagemSemMapa);
  t("população NPC omite mapaFileId de arquivo pertencente a outra campanha",
    populacaoReferenciaCruzada.status === 200
      && npcReferenciaCruzada?.lugarAtual?.id === lugarSemMapaA
      && npcReferenciaCruzada?.lugarAtual?.mapaFileId == null,
    JSON.stringify(npcReferenciaCruzada?.lugarAtual));

  const caminhoSemMapaApi = await req(BASE, "GET", `/campaigns/${campanhaSemMapaId}/caminhos`, {
    cookie: c.cookieMestre,
  });
  t("API mantém caminho com geometria sem imagem para a visão administrativa",
    caminhoSemMapaApi.status === 200
      && caminhoSemMapaApi.json?.caminhos?.some((x) => x.id === rotaSemMapa
        && x.mapaFileId == null && x.geometria?.length === 2));

  await pageMestre.getByRole("button", { name: "Campanhas" }).first().click();
  await pageMestre.locator(".cartao-campanha", { hasText: "Campanha Cena Sem Mapa" }).first().click();
  await pageMestre.locator(".abas").waitFor({ timeout: 15000 });
  await pageMestre.getByRole("tab", { name: "Mapa" }).click();
  await pageMestre.getByRole("heading", { name: "Mapa da cena", exact: true }).waitFor({ timeout: 15000 });
  await pageMestre.getByText(/Nenhuma imagem vinculada a esta cena/).waitFor({ timeout: 10000 });
  t("geometria sem mapa associado não é renderizada sem imagem selecionada",
    await pageMestre.locator(".mapa-cena-svg").count() === 0
      && await pageMestre.getByText(/Nenhuma imagem vinculada a esta cena/).count() === 1);

  // Mesmo com um ID de arquivo associado, falha ao carregar a imagem deve
  // impedir qualquer camada espacial sobre o placeholder vazio.
  const padraoImagemMapa = `**/campaigns/${c.campId}/arquivos/${arquivoMapaSelecionado}*`;
  await pageMestre.route(padraoImagemMapa, (route) => route.fulfill({
    status: 404, contentType: "text/plain", body: "imagem ausente",
  }));
  await pageMestre.getByRole("button", { name: "Campanhas" }).first().click();
  await pageMestre.locator(".cartao-campanha", { hasText: NOME_CAMPANHA }).first().click();
  await pageMestre.locator(".abas").waitFor({ timeout: 15000 });
  await pageMestre.getByRole("tab", { name: "Mapa" }).click();
  await pageMestre.getByRole("heading", { name: "Mapa da cena", exact: true }).waitFor({ timeout: 15000 });
  const seletorImagemFalha = pageMestre.getByLabel("Personagem de referência");
  for (let pagina = 0; pagina < 100
    && await seletorImagemFalha.locator(`option[value="${personagemJogador}"]`).count() === 0;
    pagina++) {
    const carregarMais = pageMestre.getByRole("button", { name: "Carregar mais personagens", exact: true });
    // A seleção da campanha monta o mapa e carrega a primeira página de forma
    // assíncrona. Não conclua que não há cursor antes de a carga inicial acabar.
    await Promise.race([
      seletorImagemFalha.locator(`option[value="${personagemJogador}"]`).waitFor({ state: "attached", timeout: 15000 }),
      carregarMais.waitFor({ state: "visible", timeout: 15000 }),
    ]).catch(() => {});
    if (await seletorImagemFalha.locator(`option[value="${personagemJogador}"]`).count()) break;
    if (await carregarMais.count() === 0) break;
    const opcoesAntes = await seletorImagemFalha.locator("option").count();
    await carregarMais.click();
    await pageMestre.waitForFunction(({ id, quantidadeAntes }) => {
      const select = [...document.querySelectorAll("label")]
        .find((el) => el.textContent?.includes("Personagem de referência"))?.querySelector("select");
      return !!select && ([...select.options].some((opcao) => opcao.value === id)
        || select.options.length > quantidadeAntes);
    }, { id: personagemJogador, quantidadeAntes: opcoesAntes }, { timeout: 15000 });
  }
  await seletorImagemFalha.locator(`option[value="${personagemJogador}"]`)
    .waitFor({ state: "attached", timeout: 15000 });
  await seletorImagemFalha.selectOption(personagemJogador);
  const seletorMapaFalha = pageMestre.getByLabel("Imagem do mapa");
  // A projeção da cena e os detalhes dos lugares são carregados após a
  // seleção do personagem; aguarde a opção autorizada antes de selecionar.
  await pageMestre.waitForFunction((id) => {
    const select = [...document.querySelectorAll("label")]
      .find((el) => el.textContent?.trim().startsWith("Imagem do mapa"))
      ?.querySelector("select");
    return !!select && !select.disabled
      && [...select.options].some((opcao) => opcao.value === id);
  }, arquivoMapaSelecionado, { timeout: 15000 });
  await seletorMapaFalha.selectOption(arquivoMapaSelecionado);
  await pageMestre.getByText(/Imagem de mapa indisponível/).waitFor({ timeout: 10000 });
  t("imagem ausente impede renderização de rotas, lugares, personagens e pistas",
    await pageMestre.locator(".mapa-cena-svg").count() === 0
      && await pageMestre.locator(".mapa-cena-ponto").count() === 0);

  // O relógio do mundo deve congelar de verdade em pausa e voltar do estado
  // persistido na retomada, sem aceitar avanços enquanto a campanha está pausada.
  const sessaoMundoVivo = await ativarMundoVivo(BASE, c.cookieMestre, c.campId);
  t("cenário de homologação ativa campanha e sessão para testar o relógio",
    typeof sessaoMundoVivo === "string" && sessaoMundoVivo.length > 0);
  const relogioAtivo = await req(BASE, "GET", `/campaigns/${c.campId}/relogio`, {
    cookie: c.cookieMestre,
  });
  t("relógio está ativo antes da pausa", relogioAtivo.status === 200
    && relogioAtivo.json?.vivo === true);
  const avancarAntesPausa = await req(BASE, "POST",
    `/campaigns/${c.campId}/relogio/avancar`, {
      cookie: c.cookieMestre,
      body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: crypto.randomUUID() },
    });
  t("campanha ativa aceita avanço de mundo", avancarAntesPausa.status === 200
    && avancarAntesPausa.json?.ok === true);

  const pausarCampanha = await req(BASE, "PATCH", `/campaigns/${c.campId}`, {
    cookie: c.cookieMestre, body: { status: "pausada" },
  });
  const relogioPausado = await req(BASE, "GET", `/campaigns/${c.campId}/relogio`, {
    cookie: c.cookieMestre,
  });
  t("pausar a campanha congela o relógio persistido",
    pausarCampanha.status === 200 && relogioPausado.status === 200
      && relogioPausado.json?.vivo === false);
  const avancarDurantePausa = await req(BASE, "POST",
    `/campaigns/${c.campId}/relogio/avancar`, {
      cookie: c.cookieMestre,
      body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: crypto.randomUUID() },
    });
  t("campanha pausada rejeita avanço sem alterar o mundo",
    avancarDurantePausa.status === 409
      && avancarDurantePausa.json?.erro === "mundo_inativo");

  const retomarCampanha = await req(BASE, "PATCH", `/campaigns/${c.campId}`, {
    cookie: c.cookieMestre, body: { status: "andamento" },
  });
  const relogioRetomado = await req(BASE, "GET", `/campaigns/${c.campId}/relogio`, {
    cookie: c.cookieMestre,
  });
  t("retomada reabre o relógio sem catch-up do período pausado",
    retomarCampanha.status === 200 && relogioRetomado.status === 200
      && relogioRetomado.json?.vivo === true
      && relogioRetomado.json?.mundoAgora >= relogioPausado.json?.mundoAgora);
  const avancarAposRetomada = await req(BASE, "POST",
    `/campaigns/${c.campId}/relogio/avancar`, {
      cookie: c.cookieMestre,
      body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: crypto.randomUUID() },
    });
  t("campanha retomada aceita novo avanço do mundo",
    avancarAposRetomada.status === 200 && avancarAposRetomada.json?.ok === true);

  await pageMestre.unroute(padraoImagemMapa);
  await ctxMestre.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}

console.log(`Mapa da cena UI: ${pass} aprovadas; ${fail} falhas.`);
if (fail) process.exitCode = 1;
