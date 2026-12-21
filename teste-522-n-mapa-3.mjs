// Smoke N-MAPA-3 — arestas físicas explícitas, projeção e gate de NAV.
// Usa banco temporário; não toca em campanhas reais.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (name, ok, extra = "") => {
  if (ok) { pass++; console.log("  ok", name); }
  else { fail++; console.log("  FALHOU", name, extra); }
};
const sec = (name) => console.log("\n== " + name + " ==");

const DIR = dirTeste("522-n-mapa-3");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);

  const c = await criarCenario(BASE, BANCO, { jogadores: { j1: "mapa3_j1", j2: "mapa3_j2" } });
  const cid = c.campId;
  const M = c.cookieMestre;
  const j1 = c.jogadores.j1;
  const j2 = c.jogadores.j2;
  const p1 = c.novoPersonagem(j1.membershipId, "Explorador A");
  const p2 = c.novoPersonagem(j2.membershipId, "Explorador C");

  const A = crypto.randomUUID(), B = crypto.randomUUID(), C = crypto.randomUUID(), D = crypto.randomUUID();
  const agora = Date.now();
  const db = abrirDb(BANCO);
  const inserirLugar = (id, nome, vizinhos, x, y) => db.prepare(
    "insert into world_places (id,campaign_id,nome,tipo,acesso,data,pos_x,pos_y,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)",
  ).run(id, cid, nome, "poi", "livre", JSON.stringify({ vizinhos }), x, y, 0, agora, agora);
  inserirLugar(A, "Origem", [B, C, D], 0.1, 0.1);
  inserirLugar(B, "Intermediário", [A, C], 0.5, 0.5);
  inserirLugar(C, "Destino", [A, B], 0.9, 0.9);
  // D usa as mesmas coordenadas de A: pixels coincidentes não criam caminho.
  inserirLugar(D, "Sem conexão", [A], 0.1, 0.1);
  db.prepare("update characters set current_place_id=? where id=?").run(A, p1);
  db.prepare("update characters set current_place_id=? where id=?").run(C, p2);
  db.close();

  const R = (cookie, method, path, body) => req(BASE, method, `/campaigns/${cid}${path}`, {
    cookie, ...(body !== undefined ? { body } : {}),
  });

  sec("A. criação de arestas");
  const rotaAB = {
    origemPlaceId: A, destinoPlaceId: B, tipo: "trilha",
    sentido: "origem_para_destino", acesso: "livre", visibilidade: "publica",
    geometria: [], requestId: "nmap3-edge-ab-001",
  };
  let r = await R(M, "POST", "/caminhos", rotaAB);
  t("A-1 cria caminho A→B", r.status === 201 && r.json?.caminho?.sentido === "origem_para_destino", JSON.stringify(r.json));
  const idAB = r.json?.caminho?.id;

  r = await R(M, "POST", "/caminhos", rotaAB);
  t("A-2 replay idempotente devolve a mesma aresta", r.status === 200 && r.json?.replay === true && r.json?.caminho?.id === idAB, JSON.stringify(r.json));

  // Retry idempotente continua válido mesmo se o destino foi arquivado após o POST.
  const destinoReplay = crypto.randomUUID();
  const dbReplayCreate = abrirDb(BANCO);
  dbReplayCreate.prepare(
    "insert into world_places (id,campaign_id,nome,tipo,acesso,data,pos_x,pos_y,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)",
  ).run(destinoReplay, cid, "Destino do replay", "poi", "livre", "{}", 0.25, 0.3, 0, agora, agora);
  dbReplayCreate.close();
  const payloadReplay = {
    origemPlaceId: A, destinoPlaceId: destinoReplay, tipo: "beco",
    sentido: "bidirecional", acesso: "livre", visibilidade: "publica",
    geometria: [], requestId: "nmap3-replay-destino-arquivado",
  };
  r = await R(M, "POST", "/caminhos", payloadReplay);
  const idReplay = r.json?.caminho?.id;
  t("A-2a cria aresta usada no teste de replay", r.status === 201 && !!idReplay, JSON.stringify(r.json));
  const dbReplayArchive = abrirDb(BANCO);
  dbReplayArchive.prepare("update world_places set arquivado=1 where id=?").run(destinoReplay);
  dbReplayArchive.close();
  r = await R(M, "POST", "/caminhos", payloadReplay);
  t("A-2b replay retorna a mesma aresta após arquivar o destino",
    r.status === 200 && r.json?.replay === true && r.json?.caminho?.id === idReplay, JSON.stringify(r.json));
  r = await R(M, "POST", "/caminhos", { ...payloadReplay, tipo: "corredor" });
  t("A-2c requestId reaproveitado com payload diferente → 409",
    r.status === 409 && r.json?.erro === "requestId_conflito", JSON.stringify(r.json));

  const rotaBC = {
    origemPlaceId: B, destinoPlaceId: C, tipo: "ponte",
    sentido: "bidirecional", acesso: "livre", visibilidade: "publica",
    geometria: [], requestId: "nmap3-edge-bc-001",
  };
  r = await R(M, "POST", "/caminhos", rotaBC);
  const idBC = r.json?.caminho?.id;
  t("A-3 cria segunda aresta B↔C", r.status === 201 && !!idBC, JSON.stringify(r.json));

  const mapaPatchId = crypto.randomUUID();
  const dbMapaPatch = abrirDb(BANCO);
  dbMapaPatch.prepare(
    "insert into files (id,campaign_id,file_name,uploaded_by,status,visibility,created_at,updated_at) values (?,?,?,?,?,?,?,?)",
  ).run(mapaPatchId, cid, "mapa-patch.png", c.adminId, "aprovado", "mestre", agora, agora);
  dbMapaPatch.close();
  const caminhoPatch = {
    origemPlaceId: D, destinoPlaceId: B, tipo: "passagem",
    sentido: "origem_para_destino", acesso: "condicionado", acessoRegra: "chave azul",
    visibilidade: "mestre", mapaFileId: mapaPatchId, geometria: [{ x: 0.3, y: 0.4 }, { x: 0.7, y: 0.8 }],
  };
  r = await R(M, "POST", "/caminhos", caminhoPatch);
  const idCaminhoPatch = r.json?.caminho?.id;
  t("A-3a cria caminho condicionado para regressão de PATCH", r.status === 201 && !!idCaminhoPatch, JSON.stringify(r.json));
  r = await R(M, "PATCH", `/caminhos/${idCaminhoPatch}`, { tipo: "passagem editada" });
  const dbPatch = abrirDb(BANCO);
  const caminhoDepoisPatch = dbPatch.prepare(
    "select tipo,sentido,acesso,acesso_regra,visibilidade,mapa_file_id,geometria from world_routes where id=?",
  ).get(idCaminhoPatch);
  dbPatch.close();
  t("A-3b PATCH altera o tipo e preserva acesso, sentido, visibilidade, mapa e geometria",
    r.status === 200 && caminhoDepoisPatch?.tipo === "passagem editada"
      && caminhoDepoisPatch?.sentido === caminhoPatch.sentido
      && caminhoDepoisPatch?.acesso === caminhoPatch.acesso
      && caminhoDepoisPatch?.acesso_regra === caminhoPatch.acessoRegra
      && caminhoDepoisPatch?.visibilidade === caminhoPatch.visibilidade
      && caminhoDepoisPatch?.mapa_file_id === mapaPatchId
      && JSON.stringify(JSON.parse(caminhoDepoisPatch?.geometria ?? "[]")) === JSON.stringify(caminhoPatch.geometria),
    JSON.stringify({ status: r.status, caminho: caminhoDepoisPatch, body: r.json }));

  // Mais de 500 arestas ativas não podem desaparecer do editor nem da projeção.
  const fixturePaginationIds = Array.from({ length: 501 }, () => crypto.randomUUID());
  const dbPaginacao = abrirDb(BANCO);
  const inserirPaginacao = dbPaginacao.prepare(
    "insert into world_routes (id,campaign_id,origem_place_id,destino_place_id,tipo,sentido,acesso,acesso_regra,visibilidade,mapa_file_id,geometria,arquivado,request_id,payload_hash,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
  );
  const inserirLotePaginacao = dbPaginacao.transaction(() => {
    for (const id of fixturePaginationIds) inserirPaginacao.run(
      id, cid, A, B, "fixture_paginacao", "bidirecional", "livre", null, "publica",
      null, "[]", 0, null, null, agora, agora,
    );
  });
  inserirLotePaginacao();
  dbPaginacao.close();
  r = await R(M, "GET", "/caminhos");
  const paginaMestre1 = r.json?.caminhos ?? [];
  const cursorMestre = r.json?.nextCursor;
  r = await R(M, "GET", `/caminhos?cursor=${encodeURIComponent(cursorMestre ?? "")}`);
  const idsPaginadosMestre = new Set([...paginaMestre1, ...(r.json?.caminhos ?? [])].map((x) => x.id));
  t("A-3a Mestre pagina além de 500 caminhos sem perder registros",
    paginaMestre1.length === 500 && !!cursorMestre && r.status === 200
      && fixturePaginationIds.every((id) => idsPaginadosMestre.has(id)),
    `p1=${paginaMestre1.length},p2=${r.json?.caminhos?.length},cursor=${!!cursorMestre}`);
  r = await R(j1.cookie, "GET", `/caminhos?personagem=${p1}`);
  const paginaJogador1 = r.json?.caminhos ?? [];
  const cursorJogador = r.json?.nextCursor;
  r = await R(j1.cookie, "GET", `/caminhos?personagem=${p1}&cursor=${encodeURIComponent(cursorJogador ?? "")}`);
  const idsPaginadosJogador = new Set([...paginaJogador1, ...(r.json?.caminhos ?? [])].map((x) => x.id));
  t("A-3b projeção do jogador pagina além de 500 caminhos",
    paginaJogador1.length === 500 && !!cursorJogador && r.status === 200
      && fixturePaginationIds.every((id) => idsPaginadosJogador.has(id)),
    `p1=${paginaJogador1.length},p2=${r.json?.caminhos?.length},cursor=${!!cursorJogador}`);
  const dbLimparPaginacao = abrirDb(BANCO);
  dbLimparPaginacao.prepare("update world_routes set arquivado=1 where campaign_id=? and tipo='fixture_paginacao'").run(cid);
  dbLimparPaginacao.close();

  // A ACL do mapa é aplicada antes do LIMIT/OFFSET: rotas privadas não
  // consomem a página. O cursor do jogador é offset numérico, nunca ID de rota.
  const idsOcultosCursor = Array.from({ length: 500 }, (_, i) =>
    `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`);
  const idsVisiveisCursor = Array.from({ length: 500 }, (_, i) =>
    `ffffffff-ffff-4fff-8fff-${String(i + 1).padStart(12, "0")}`);
  const dbCursorPrivado = abrirDb(BANCO);
  const inserirCursorPrivado = dbCursorPrivado.prepare(
    "insert into world_routes (id,campaign_id,origem_place_id,destino_place_id,tipo,sentido,acesso,acesso_regra,visibilidade,mapa_file_id,geometria,arquivado,request_id,payload_hash,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
  );
  const inserirCursorPrivadoLote = dbCursorPrivado.transaction(() => {
    for (const id of idsOcultosCursor) inserirCursorPrivado.run(
      id, cid, A, B, "fixture_acl_oculto", "bidirecional", "livre", null, "publica",
      mapaPatchId, "[]", 0, null, null, agora, agora,
    );
    for (const id of idsVisiveisCursor) inserirCursorPrivado.run(
      id, cid, A, B, "fixture_acl_visivel", "bidirecional", "livre", null, "publica",
      null, "[]", 0, null, null, agora, agora,
    );
  });
  inserirCursorPrivadoLote();
  dbCursorPrivado.close();

  r = await R(j1.cookie, "GET", `/caminhos?personagem=${p1}`);
  const primeiraPaginaAcl = r.json?.caminhos ?? [];
  const cursorAcl = r.json?.nextCursor;
  const idsAclRecebidos = new Set(primeiraPaginaAcl.map((c) => c.id));
  const cursoresAcl = [];
  let cursorAclAtual = cursorAcl;
  let paginasAcl = 1;
  while (cursorAclAtual && paginasAcl < 6) {
    cursoresAcl.push(cursorAclAtual);
    r = await R(j1.cookie, "GET",
      `/caminhos?personagem=${p1}&cursor=${encodeURIComponent(cursorAclAtual)}`);
    for (const caminho of (r.json?.caminhos ?? [])) idsAclRecebidos.add(caminho.id);
    cursorAclAtual = r.json?.nextCursor ?? null;
    paginasAcl++;
  }
  t("A-3c cursor do jogador não revela IDs de rotas filtradas e atravessa página oculta",
    primeiraPaginaAcl.length === 500
      && typeof cursorAcl === "string"
      && Number.isSafeInteger(Number(cursorAcl)) && Number(cursorAcl) >= 0
      && String(Number(cursorAcl)) === cursorAcl
      && cursoresAcl.every((c) => Number.isSafeInteger(Number(c)) && Number(c) >= 0
        && String(Number(c)) === c)
      && idsOcultosCursor.every((id) => !idsAclRecebidos.has(id))
      && idsVisiveisCursor.every((id) => idsAclRecebidos.has(id)),
    `primeira=${primeiraPaginaAcl.length},cursor=${cursorAcl},paginas=${paginasAcl},visiveis=${idsVisiveisCursor.filter((id) => idsAclRecebidos.has(id)).length}`);
  const dbLimparCursorPrivado = abrirDb(BANCO);
  dbLimparCursorPrivado.prepare(
    "update world_routes set arquivado=1 where campaign_id=? and tipo in ('fixture_acl_oculto','fixture_acl_visivel')",
  ).run(cid);
  dbLimparCursorPrivado.close();

  r = await R(M, "POST", "/caminhos", {
    origemPlaceId: A, destinoPlaceId: C, tipo: "passagem",
    sentido: "bidirecional", acesso: "livre", visibilidade: "mestre", geometria: [],
  });
  t("A-4 caminho oculto mestre-only criado", r.status === 201 && r.json?.caminho?.visibilidade === "mestre");
  const idHidden = r.json?.caminho?.id;

  r = await R(M, "POST", "/caminhos", {
    origemPlaceId: A, destinoPlaceId: D, tipo: "túnel",
    sentido: "bidirecional", acesso: "condicionado", acessoRegra: "Somente com autorização",
    visibilidade: "publica", geometria: [],
  });
  t("A-5 caminho condicionado criado com regra explícita", r.status === 201, JSON.stringify(r.json));
  const idCondicionado = r.json?.caminho?.id;

  r = await R(M, "POST", "/caminhos", {
    origemPlaceId: crypto.randomUUID(), destinoPlaceId: C, tipo: "rua",
    geometria: [],
  });
  t("A-6 endpoint fora da campanha rejeitado", r.status === 422 && r.json?.erro === "place_invalido", JSON.stringify(r.json));

  r = await R(M, "POST", "/caminhos", {
    origemPlaceId: A, destinoPlaceId: A, tipo: "rua", geometria: [],
  });
  t("A-7 origem igual ao destino rejeitada", r.status === 422 && r.json?.erro === "origem_igual_destino", JSON.stringify(r.json));

  sec("B. projeção por alcance perceptível");
  r = await R(M, "POST", "/caminhos", {
    origemPlaceId: C, destinoPlaceId: D, tipo: "rua",
    sentido: "bidirecional", acesso: "restrito", visibilidade: "publica", geometria: [],
  });
  const idRestrito = r.json?.caminho?.id;
  t("B-1 caminho restrito criado", r.status === 201, JSON.stringify(r.json));

  r = await R(j1.cookie, "GET", `/caminhos?personagem=${p1}`);
  const caminhosPlayer = r.json?.caminhos ?? [];
  const idsPlayer = caminhosPlayer.map(x => x.id);
  t("B-2 jogador vê só as arestas públicas/livres com ambos endpoints perceptíveis",
    r.status === 200 && idsPlayer.includes(idAB) && idsPlayer.includes(idBC)
      && !idsPlayer.includes(idHidden) && !idsPlayer.includes(idCondicionado) && !idsPlayer.includes(idRestrito),
    JSON.stringify(idsPlayer));
  t("B-3 projeção pública não revela acessoRegra/visibilidade administrativa",
    caminhosPlayer.every(x => !("acessoRegra" in x) && !("visibilidade" in x) && !("arquivado" in x)));
  r = await R(j1.cookie, "GET", `/caminhos?personagem=${p2}`);
  t("B-4 jogador não consulta personagem pertencente a outro membro", r.status === 403, JSON.stringify(r.json));

  r = await R(M, "GET", "/caminhos");
  const caminhosMestre = r.json?.caminhos ?? [];
  t("B-5 Mestre vê caminhos públicos, restritos e ocultos", r.status === 200
    && [idAB, idBC, idHidden, idCondicionado, idRestrito].every(id => caminhosMestre.some(x => x.id === id)));

  // Mapa selecionado: a rota só pode revelar geometria/mapa ao destinatário.
  const mapaSelecionadoId = crypto.randomUUID();
  const dbMapa = abrirDb(BANCO);
  dbMapa.prepare(
    "insert into files (id,campaign_id,file_name,uploaded_by,status,visibility,recipients,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)",
  ).run(mapaSelecionadoId, cid, "mapa-selecionado.png", c.adminId, "aprovado", "selecionada",
    JSON.stringify([j2.id]), agora, agora);
  dbMapa.close();
  r = await R(M, "POST", "/caminhos", {
    origemPlaceId: A, destinoPlaceId: D, tipo: "rua",
    sentido: "bidirecional", acesso: "livre", visibilidade: "publica",
    mapaFileId: mapaSelecionadoId,
    geometria: [{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.5 }],
    requestId: "nmap3-selected-map",
  });
  const idMapaSelecionado = r.json?.caminho?.id;
  t("B-6 cria caminho público associado a mapa de destinatários", r.status === 201 && !!idMapaSelecionado, JSON.stringify(r.json));

  // Ambos observam a partir de A, onde A e D estão no alcance perceptível.
  const dbSolicitanteMapa = abrirDb(BANCO);
  dbSolicitanteMapa.prepare("update characters set current_place_id=? where id=?").run(A, p2);
  dbSolicitanteMapa.close();

  r = await R(j1.cookie, "GET", `/caminhos?personagem=${p1}`);
  const caminhosJ1Selecionado = r.json?.caminhos ?? [];
  t("B-7 não destinatário não recebe rota, mapaFileId nem geometria selecionados",
    r.status === 200 && !caminhosJ1Selecionado.some(x => x.id === idMapaSelecionado),
    JSON.stringify(caminhosJ1Selecionado));

  r = await R(j2.cookie, "GET", `/caminhos?personagem=${p2}`);
  const caminhoJ2Selecionado = (r.json?.caminhos ?? []).find(x => x.id === idMapaSelecionado);
  t("B-8 destinatário recebe a rota e seu mapa selecionado",
    r.status === 200 && caminhoJ2Selecionado?.mapaFileId === mapaSelecionadoId
      && caminhoJ2Selecionado?.geometria?.length === 2,
    JSON.stringify({ status: r.status, caminho: caminhoJ2Selecionado, resposta: r.json }));

  // A listagem filtrada não basta: a criação HTTP direta também precisa
  // aplicar a ACL do mapa. A mesma ACL é revalidada na conclusão pelo Mestre.
  const pedidoMapaOculto = await R(j1.cookie, "POST", `/personagens/${p1}/deslocamento`, {
    toPlaceId: D, modo: "caminhada",
  });
  t("B-8a não destinatário não solicita deslocamento por mapa selecionado",
    pedidoMapaOculto.status === 409 && pedidoMapaOculto.json?.erro === "caminho_inexistente",
    JSON.stringify(pedidoMapaOculto.json));

  const pedidoDestinatarioMapa = await R(j2.cookie, "POST", `/personagens/${p2}/deslocamento`, {
    toPlaceId: D, modo: "caminhada",
  });
  const idPedidoDestinatarioMapa = pedidoDestinatarioMapa.json?.deslocamento?.id;
  t("B-8b destinatário cria deslocamento e grava identidade do solicitante",
    pedidoDestinatarioMapa.status === 201 && !!idPedidoDestinatarioMapa,
    JSON.stringify(pedidoDestinatarioMapa.json));
  if (idPedidoDestinatarioMapa) {
    const dbRevogarMapa = abrirDb(BANCO);
    dbRevogarMapa.prepare("update files set recipients=? where id=?")
      .run(JSON.stringify([]), mapaSelecionadoId);
    dbRevogarMapa.close();
    const autorizarMapa = await R(M, "POST", `/deslocamentos/${idPedidoDestinatarioMapa}/decidir`, { acao: "autorizar" });
    const concluirMapaRevogado = await R(M, "POST", `/deslocamentos/${idPedidoDestinatarioMapa}/concluir`, {});
    const dbPosicaoMapa = abrirDb(BANCO);
    const localPosRevogacao = dbPosicaoMapa.prepare("select current_place_id from characters where id=?").get(p2)?.current_place_id;
    dbPosicaoMapa.prepare("update files set recipients=? where id=?")
      .run(JSON.stringify([j2.id]), mapaSelecionadoId);
    dbPosicaoMapa.close();
    t("B-8c revogar destinatário antes da conclusão bloqueia o trajeto e não move o personagem",
      autorizarMapa.status === 200
        && concluirMapaRevogado.status === 409
        && ["caminho_inexistente", "caminho_alterado"].includes(concluirMapaRevogado.json?.erro)
        && localPosRevogacao === A,
      JSON.stringify({ autorizar: autorizarMapa.json, concluir: concluirMapaRevogado.json, localPosRevogacao }));
    await R(M, "POST", `/deslocamentos/${idPedidoDestinatarioMapa}/interromper`, { motivo: "Teste de revogação de ACL" });
  }
  const dbRestaurarPosicaoMapa = abrirDb(BANCO);
  dbRestaurarPosicaoMapa.prepare("update characters set current_place_id=? where id=?").run(C, p2);
  dbRestaurarPosicaoMapa.close();

  const dbLugarMapa = abrirDb(BANCO);
  dbLugarMapa.prepare("update world_places set mapa_file_id=? where id=?").run(mapaSelecionadoId, A);
  dbLugarMapa.close();
  r = await R(j1.cookie, "GET", `/lugares/${A}`);
  t("B-9 detalhe de lugar não projeta mapa selecionado a não destinatário",
    r.status === 200 && !("mapaFileId" in (r.json?.lugar ?? {})), JSON.stringify(r.json?.lugar));
  r = await R(j2.cookie, "GET", `/lugares/${A}`);
  t("B-10 detalhe de lugar projeta mapa selecionado ao destinatário",
    r.status === 200 && r.json?.lugar?.mapaFileId === mapaSelecionadoId, JSON.stringify(r.json?.lugar));

  r = await R(M, "POST", `/caminhos/${idMapaSelecionado}/arquivar`, {});
  t("B-11 arquiva a aresta-fixture para não interferir nos testes de deslocamento",
    r.status === 200 && r.json?.caminho?.arquivado === true, JSON.stringify(r.json));
  const exclusaoMapaAntesDesvinculo = await R(M, "DELETE", `/arquivos/${mapaSelecionadoId}`);
  t("B-11a arquivo referenciado continua protegido contra exclusão",
    exclusaoMapaAntesDesvinculo.status === 409
      && exclusaoMapaAntesDesvinculo.json?.erro === "arquivo_referenciado_em_caminho",
    JSON.stringify(exclusaoMapaAntesDesvinculo.json));
  const desvinculoArquivado = await R(M, "PATCH", `/caminhos/${idMapaSelecionado}`, {
    mapaFileId: null, geometria: [],
  });
  t("B-11b Mestre desvincula mapa de caminho arquivado sem reabri-lo",
    desvinculoArquivado.status === 200
      && desvinculoArquivado.json?.caminho?.arquivado === true
      && desvinculoArquivado.json?.caminho?.mapaFileId === null
      && JSON.stringify(desvinculoArquivado.json?.caminho?.geometria) === "[]",
    JSON.stringify(desvinculoArquivado.json));
  const dbLimparMapa = abrirDb(BANCO);
  dbLimparMapa.prepare("update world_places set mapa_file_id=NULL where id=?").run(A);
  dbLimparMapa.close();
  const exclusaoMapaDepoisDesvinculo = await R(M, "DELETE", `/arquivos/${mapaSelecionadoId}`);
  t("B-11c arquivo é excluível após remover todas as referências do caminho",
    exclusaoMapaDepoisDesvinculo.status === 200,
    JSON.stringify(exclusaoMapaDepoisDesvinculo.json));

  // Revogar o mapa não pode tornar o backup/restauro da rota irrestaurável.
  const dbMapaPrivado = abrirDb(BANCO);
  dbMapaPrivado.prepare("update files set visibility='mestre', recipients=NULL where id=?").run(mapaSelecionadoId);
  dbMapaPrivado.close();

  sec("C. busca e gate de deslocamento");
  r = await R(j1.cookie, "POST", `/personagens/${p1}/deslocamento`, { toPlaceId: C, modo: "caminhada" });
  t("C-1 deslocamento usa caminho A→B→C", r.status === 201, JSON.stringify(r.json));
  const deslocamentoId = r.json?.deslocamento?.id;
  if (deslocamentoId) {
    const detalhe = await R(M, "GET", `/deslocamentos/${deslocamentoId}`);
    t("C-2 pedido grava snapshot da cadeia física e IDs das arestas",
      detalhe.status === 200
        && JSON.stringify(detalhe.json?.deslocamento?.data?.caminhoFisico?.placeIds) === JSON.stringify([A, B, C])
        && JSON.stringify(detalhe.json?.deslocamento?.data?.caminhoFisico?.routeIds) === JSON.stringify([idAB, idBC])
        && detalhe.json?.deslocamento?.data?.caminhoFisico?.visaoMestre === false,
      JSON.stringify(detalhe.json?.deslocamento?.data?.caminhoFisico));
  } else {
    t("C-2 pedido grava snapshot da cadeia física e IDs das arestas", false, "sem ID de deslocamento");
  }

  r = await R(j2.cookie, "POST", `/personagens/${p2}/deslocamento`, { toPlaceId: A, modo: "caminhada" });
  t("C-3 caminho inverso respeita sentido; B→A não é inferido", r.status === 409 && r.json?.erro === "caminho_inexistente", JSON.stringify(r.json));

  r = await R(j1.cookie, "POST", `/personagens/${p1}/deslocamento`, { toPlaceId: D, modo: "caminhada" });
  t("C-4 coordenadas coincidentes/condição de acesso não criam caminho público", r.status === 409 && r.json?.erro === "caminho_inexistente", JSON.stringify(r.json));

  sec("D. revalidação ao consumir e arquivamento");
  r = await R(M, "POST", `/deslocamentos/${deslocamentoId}/decidir`, { acao: "autorizar" });
  t("D-1 Mestre autoriza viagem antes de alterar o grafo", r.status === 200 && r.json?.deslocamento?.status === "autorizado", JSON.stringify(r.json));
  r = await R(M, "POST", `/caminhos/${idBC}/arquivar`, {});
  t("D-2 arquiva aresta sem apagar histórico", r.status === 200 && r.json?.caminho?.arquivado === true);
  r = await R(M, "POST", `/deslocamentos/${deslocamentoId}/concluir`, {});
  t("D-3 viagem não consome aresta arquivada após autorização", r.status === 409 && r.json?.erro === "caminho_inexistente", JSON.stringify(r.json));

  // Criar uma rota alternativa depois da autorização não pode substituir
  // silenciosamente a cadeia A→B→C que estava no snapshot aprovado.
  // A alternativa é só A→C para não reabrir C→A→B no teste D-5.
  r = await R(M, "POST", "/caminhos", {
    origemPlaceId: A, destinoPlaceId: C, tipo: "rua",
    sentido: "origem_para_destino", acesso: "livre", visibilidade: "publica",
    geometria: [], requestId: "nmap3-edge-ac-alternativa",
  });
  t("D-3a rota alternativa é criada após autorização", r.status === 201, JSON.stringify(r.json));
  r = await R(M, "POST", `/deslocamentos/${deslocamentoId}/concluir`, {});
  t("D-3b rota alternativa não substitui caminho aprovado", r.status === 409 && r.json?.erro === "caminho_alterado", JSON.stringify(r.json));

  const dbPos = abrirDb(BANCO);
  const localP1 = dbPos.prepare("select current_place_id from characters where id=?").get(p1)?.current_place_id;
  dbPos.close();
  t("D-4 falha no consumo não altera a localização do personagem", localP1 === A, `local atual=${localP1}`);

  // p2 está em C; a aresta C↔B era bidirecional e deixou de ligar após arquivamento.
  r = await R(j2.cookie, "POST", `/personagens/${p2}/deslocamento`, { toPlaceId: B, modo: "caminhada" });
  t("D-5 aresta arquivada deixa de conectar", r.status === 409 && r.json?.erro === "caminho_inexistente", JSON.stringify(r.json));

  // N7: o destino pode ser arquivado durante o trajeto, desde que a cadeia
  // de arestas continue ativa; a conclusão deve preservar a exceção existente.
  r = await R(M, "POST", "/caminhos", {
    origemPlaceId: C, destinoPlaceId: D, tipo: "rua",
    sentido: "bidirecional", acesso: "livre", visibilidade: "publica",
    geometria: [], requestId: "nmap3-edge-cd-n7",
  });
  const idCD = r.json?.caminho?.id;
  t("D-6 cria caminho livre para testar o destino arquivado", r.status === 201 && !!idCD, JSON.stringify(r.json));
  r = await R(j2.cookie, "POST", `/personagens/${p2}/deslocamento`, { toPlaceId: D, modo: "caminhada" });
  const viagemN7 = r.json?.deslocamento?.id;
  t("D-7 jogador solicita viagem antes do arquivamento do destino", r.status === 201 && !!viagemN7, JSON.stringify(r.json));
  if (viagemN7) {
    r = await R(M, "POST", `/deslocamentos/${viagemN7}/decidir`, { acao: "autorizar" });
    t("D-8 Mestre autoriza viagem N7", r.status === 200 && r.json?.deslocamento?.status === "autorizado", JSON.stringify(r.json));
    r = await R(M, "POST", `/lugares/${D}/arquivar`, {});
    t("D-9 arquiva apenas o destino durante a viagem", r.status === 200 && r.json?.lugar?.arquivado === true, JSON.stringify(r.json));
    r = await R(M, "POST", `/deslocamentos/${viagemN7}/concluir`, {});
    t("D-10 N7 permite concluir no destino arquivado com arestas ativas", r.status === 200
      && r.json?.deslocamento?.status === "concluido" && r.json?.destinoArquivado === true, JSON.stringify(r.json));
  } else {
    for (const nome of ["D-8 Mestre autoriza viagem N7", "D-9 arquiva apenas o destino durante a viagem", "D-10 N7 permite concluir no destino arquivado com arestas ativas"]) {
      t(nome, false, "viagem não foi criada");
    }
  }

  sec("E. trajeto aprovado permanece válido quando aparece um atalho");
  r = await R(M, "POST", `/deslocamentos/${deslocamentoId}/interromper`, { motivo: "Aresta arquivada" });
  t("E-1 encerra o pedido anterior", r.status === 200, JSON.stringify(r.json));
  const dbAtalho = abrirDb(BANCO);
  const E = crypto.randomUUID();
  dbAtalho.prepare(
    "insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)",
  ).run(E, cid, "Novo destino", "poi", "livre", "{}", 0, agora, agora);
  dbAtalho.close();
  r = await R(M, "POST", "/caminhos", {
    origemPlaceId: B, destinoPlaceId: E, tipo: "rua",
    sentido: "origem_para_destino", acesso: "livre", visibilidade: "publica",
  });
  const idBE = r.json?.caminho?.id;
  t("E-2 liga B ao novo destino", r.status === 201 && !!idBE, JSON.stringify(r.json));
  r = await R(j1.cookie, "POST", `/personagens/${p1}/deslocamento`, { toPlaceId: E, modo: "caminhada" });
  const viagemAtalho = r.json?.deslocamento?.id;
  t("E-3 jogador solicita A→B→E", r.status === 201 && !!viagemAtalho, JSON.stringify(r.json));
  r = await R(M, "POST", `/deslocamentos/${viagemAtalho}/decidir`, { acao: "autorizar" });
  t("E-4 Mestre autoriza o trajeto original", r.status === 200, JSON.stringify(r.json));
  r = await R(M, "POST", "/caminhos", {
    origemPlaceId: A, destinoPlaceId: E, tipo: "rua",
    sentido: "origem_para_destino", acesso: "livre", visibilidade: "publica",
  });
  t("E-5 cria atalho A→E depois da autorização", r.status === 201, JSON.stringify(r.json));
  r = await R(M, "POST", `/deslocamentos/${viagemAtalho}/concluir`, {});
  t("E-6 conclui pelo trajeto original, que continua válido",
    r.status === 200 && r.json?.deslocamento?.status === "concluido"
      && JSON.stringify(r.json?.deslocamento?.data?.caminhoFisico?.routeIds) === JSON.stringify([idAB, idBE]),
    JSON.stringify(r.json));

  sec("F. exportação, importação e compatibilidade de pacotes antigos");
  const exportado = await R(M, "GET", "/exportar");
  const pacoteRotas = exportado.json?.estado?.worldRoutes;
  const idsRotasExportadas = Array.isArray(pacoteRotas) ? pacoteRotas.map(x => x.id).sort() : [];
  t("F-1 exportação inclui a coleção worldRoutes", exportado.status === 200
    && Array.isArray(pacoteRotas) && idsRotasExportadas.includes(idAB)
    && idsRotasExportadas.includes(idHidden), JSON.stringify(pacoteRotas));

  const importarSubstituindo = (pacote) => req(BASE, "POST", "/campaigns/importar", {
    cookie: M,
    body: { pacote, modo: "substituir", campaignId: cid, confirmacao: "SUBSTITUIR" },
  });
  let importado = await importarSubstituindo(exportado.json);
  let dbRotas = abrirDb(BANCO);
  let idsRotasRestauradas = dbRotas.prepare(
    "select id from world_routes where campaign_id=? order by id",
  ).all(cid).map(x => x.id);
  dbRotas.close();
  t("F-2 importação substituída restaura todas as arestas exportadas",
    importado.status === 200
      && JSON.stringify(idsRotasRestauradas) === JSON.stringify(idsRotasExportadas),
    JSON.stringify({ status: importado.status, idsRotasRestauradas, idsRotasExportadas, body: importado.json }));

  const pacoteAntigo = structuredClone(exportado.json);
  delete pacoteAntigo.estado.worldRoutes;
  const arquivoPosteriorId = crypto.randomUUID();
  const rotaLegadaComMapaId = crypto.randomUUID();
  const dbLegadoMapa = abrirDb(BANCO);
  dbLegadoMapa.prepare(
    "insert into files (id,campaign_id,file_name,uploaded_by,created_at) values (?,?,?,?,?)",
  ).run(arquivoPosteriorId, cid, "mapa-criado-depois-do-snapshot.png", c.adminId, agora);
  dbLegadoMapa.prepare(
    "insert into world_routes (id,campaign_id,origem_place_id,destino_place_id,tipo,sentido,acesso,acesso_regra,visibilidade,mapa_file_id,geometria,arquivado,request_id,payload_hash,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
  ).run(
    rotaLegadaComMapaId, cid, A, B, "passagem", "bidirecional", "livre", null,
    "publica", arquivoPosteriorId, JSON.stringify([{ x: 0.2, y: 0.4 }, { x: 0.8, y: 0.6 }]),
    0, null, null, agora, agora,
  );
  dbLegadoMapa.close();
  importado = await importarSubstituindo(pacoteAntigo);
  dbRotas = abrirDb(BANCO);
  const rotasLegadas = dbRotas.prepare(
    "select id,mapa_file_id,geometria,visibilidade from world_routes where campaign_id=? order by id",
  ).all(cid);
  const idsRotasLegado = rotasLegadas.map(x => x.id);
  const rotaLegadaDesanexada = rotasLegadas.find(x => x.id === rotaLegadaComMapaId);
  dbRotas.close();
  const rotasJogadorAposSnapshotAntigo = await R(j1.cookie, "GET", `/caminhos?personagem=${p1}`);
  const rotaOmitidaJogador = !(rotasJogadorAposSnapshotAntigo.json?.caminhos ?? [])
    .some(x => x.id === rotaLegadaComMapaId);
  const rotasMestreAposSnapshotAntigo = await R(M, "GET", "/caminhos");
  const rotaPreservadaMestre = (rotasMestreAposSnapshotAntigo.json?.caminhos ?? [])
    .find(x => x.id === rotaLegadaComMapaId);
  t("F-3 pacote antigo preserva conectividade, mas mantém rota sem mapa privada",
    importado.status === 200
      && idsRotasExportadas.every(id => idsRotasLegado.includes(id))
      && idsRotasLegado.includes(rotaLegadaComMapaId)
      && rotaLegadaDesanexada?.mapa_file_id === null
      && JSON.stringify(JSON.parse(rotaLegadaDesanexada?.geometria ?? "[]")) === "[]"
      && rotaLegadaDesanexada?.visibilidade === "mestre"
      && rotasJogadorAposSnapshotAntigo.status === 200 && rotaOmitidaJogador
      && rotaPreservadaMestre?.visibilidade === "mestre",
    JSON.stringify({ status: importado.status, rotaLegadaDesanexada, rotaOmitidaJogador, rotaPreservadaMestre, body: importado.json }));

  // Um trajeto criado com mapa selecionado deve sobreviver à restauração
  // quando o solicitante original ainda consta entre os destinatários.
  // D permanece arquivado pelo teste N7; use um destino ativo e sem outra rota.
  const destinoRestoreAcl = crypto.randomUUID();
  const mapaRestoreAclId = crypto.randomUUID();
  const dbMapaRestoreAcl = abrirDb(BANCO);
  dbMapaRestoreAcl.prepare(
    "insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)",
  ).run(destinoRestoreAcl, cid, "Destino do teste de restauração", "poi", "livre", "{}", 0, agora, agora);
  dbMapaRestoreAcl.prepare(
    "insert into files (id,campaign_id,file_name,uploaded_by,status,visibility,recipients,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)",
  ).run(mapaRestoreAclId, cid, "mapa-restore-acl.png", c.adminId, "aprovado", "selecionada",
    JSON.stringify([j2.id]), agora, agora);
  dbMapaRestoreAcl.prepare("update characters set current_place_id=? where id=?").run(A, p2);
  dbMapaRestoreAcl.close();
  const rotaRestoreAcl = await R(M, "POST", "/caminhos", {
    origemPlaceId: A, destinoPlaceId: destinoRestoreAcl, tipo: "rua",
    sentido: "bidirecional", acesso: "livre", visibilidade: "publica",
    mapaFileId: mapaRestoreAclId,
    geometria: [{ x: 0.1, y: 0.1 }, { x: 0.8, y: 0.8 }],
  });
  const idRotaRestoreAcl = rotaRestoreAcl.json?.caminho?.id;
  const pedidoRestoreAcl = await R(j2.cookie, "POST", `/personagens/${p2}/deslocamento`, {
    toPlaceId: destinoRestoreAcl, modo: "caminhada",
  });
  const idPedidoRestoreAcl = pedidoRestoreAcl.json?.deslocamento?.id;
  const pacoteRestoreAcl = await R(M, "GET", "/exportar");
  const respostaRestoreAcl = await importarSubstituindo(pacoteRestoreAcl.json);
  const dbRestoreAcl = abrirDb(BANCO);
  const estadoPedidoRestoreAcl = dbRestoreAcl.prepare(
    "select status,data from travel_requests where id=?",
  ).get(idPedidoRestoreAcl);
  dbRestoreAcl.close();
  const dadosPedidoRestoreAcl = typeof estadoPedidoRestoreAcl?.data === "string"
    ? JSON.parse(estadoPedidoRestoreAcl.data) : (estadoPedidoRestoreAcl?.data ?? {});
  const autorizacaoRestoreAcl = await R(M, "POST", `/deslocamentos/${idPedidoRestoreAcl}/decidir`, { acao: "autorizar" });
  const conclusaoRestoreAcl = await R(M, "POST", `/deslocamentos/${idPedidoRestoreAcl}/concluir`, {});
  t("F-3b restauração preserva trajeto selecionado ao solicitante original",
    rotaRestoreAcl.status === 201 && !!idRotaRestoreAcl
      && pedidoRestoreAcl.status === 201 && !!idPedidoRestoreAcl
      && pacoteRestoreAcl.status === 200 && respostaRestoreAcl.status === 200
      && estadoPedidoRestoreAcl?.status === "pendente"
      && dadosPedidoRestoreAcl.caminhoFisico?.solicitanteUserId === j2.id
      && dadosPedidoRestoreAcl.caminhoFisico?.solicitanteMembershipId === j2.membershipId
      && JSON.stringify(dadosPedidoRestoreAcl.caminhoFisico?.routeIds) === JSON.stringify([idRotaRestoreAcl])
      && autorizacaoRestoreAcl.status === 200 && conclusaoRestoreAcl.status === 200
      && conclusaoRestoreAcl.json?.deslocamento?.status === "concluido",
    JSON.stringify({
      route: rotaRestoreAcl.json,
      request: pedidoRestoreAcl.json,
      restored: respostaRestoreAcl.json,
      restoredStatus: estadoPedidoRestoreAcl?.status,
      requester: dadosPedidoRestoreAcl.caminhoFisico,
      authorize: autorizacaoRestoreAcl.json,
      complete: conclusaoRestoreAcl.json,
    }));

  // Restauração de snapshot anterior a uma rota: pedidos ativos que dependem
  // dela são interrompidos atomicamente, e não ficam pendentes para falhar depois.
  r = await R(M, "POST", "/caminhos", {
    origemPlaceId: E, destinoPlaceId: A, tipo: "rua",
    sentido: "origem_para_destino", acesso: "livre", visibilidade: "publica",
  });
  const idRotaPosterior = r.json?.caminho?.id;
  t("F-4a cria uma rota posterior ao snapshot", r.status === 201 && !!idRotaPosterior, JSON.stringify(r.json));
  const pedidoPosterior = await R(j1.cookie, "POST", `/personagens/${p1}/deslocamento`, {
    toPlaceId: A, modo: "caminhada",
  });
  const pedidoPosteriorId = pedidoPosterior.json?.deslocamento?.id;
  t("F-4b cria pedido ativo dependente da rota posterior",
    pedidoPosterior.status === 201 && !!pedidoPosteriorId, JSON.stringify(pedidoPosterior.json));

  const snapshotAnterior = structuredClone(exportado.json);
  snapshotAnterior.estado.worldRoutes = (snapshotAnterior.estado.worldRoutes ?? [])
    .filter(x => x.id !== idRotaPosterior);
  importado = await importarSubstituindo(snapshotAnterior);
  const pedidoDepoisRestore = await R(M, "GET", `/deslocamentos/${pedidoPosteriorId}`);
  dbRotas = abrirDb(BANCO);
  const rotaPosteriorDepoisRestore = dbRotas.prepare(
    "select id from world_routes where campaign_id=? and id=?",
  ).get(cid, idRotaPosterior);
  dbRotas.close();
  t("F-4c restore remove rota posterior e interrompe o pedido incompatível",
    importado.status === 200 && !rotaPosteriorDepoisRestore
      && pedidoDepoisRestore.json?.deslocamento?.status === "interrompido"
      && String(pedidoDepoisRestore.json?.deslocamento?.motivo ?? "").includes("restauração"),
    JSON.stringify({ status: importado.status, rotaPosteriorDepoisRestore, pedido: pedidoDepoisRestore.json }));

  const cidNovo = crypto.randomUUID();
  const lugarNovoA = crypto.randomUUID(), lugarNovoB = crypto.randomUUID(), rotaNova = crypto.randomUUID();
  const dataPacote = new Date(agora).toISOString();
  const pacoteNovaCampanha = {
    versao: 1,
    exportadoEm: dataPacote,
    campanhaId: cidNovo,
    estado: {
      campanha: { name: "Importação de rotas N-MAPA-3", status: "preparacao", settings: {} },
      memberships: [],
      characters: [],
      files: [],
      worldPlaces: [
        { id: lugarNovoA, campaignId: cidNovo, nome: "Novo A", tipo: "poi", placeTypeId: null,
          organId: null, shopId: null, territoryId: null, parentId: null, acesso: "livre",
          acessoRegra: null, posX: null, posY: null, mapaFileId: null, data: {}, arquivado: false,
          createdAt: dataPacote, updatedAt: dataPacote },
        { id: lugarNovoB, campaignId: cidNovo, nome: "Novo B", tipo: "poi", placeTypeId: null,
          organId: null, shopId: null, territoryId: null, parentId: null, acesso: "livre",
          acessoRegra: null, posX: null, posY: null, mapaFileId: null, data: {}, arquivado: false,
          createdAt: dataPacote, updatedAt: dataPacote },
      ],
      worldRoutes: [
        { id: rotaNova, campaignId: cidNovo, origemPlaceId: lugarNovoA, destinoPlaceId: lugarNovoB,
          tipo: "rua", sentido: "bidirecional", acesso: "livre", acessoRegra: null,
          visibilidade: "publica", mapaFileId: null, geometria: [], arquivado: false,
          requestId: null, payloadHash: null, createdAt: dataPacote, updatedAt: dataPacote },
      ],
    },
    arquivos: {},
  };
  importado = await req(BASE, "POST", "/campaigns/importar", {
    cookie: M, body: { pacote: pacoteNovaCampanha, modo: "nova" },
  });
  dbRotas = abrirDb(BANCO);
  const rotaNovaGravada = dbRotas.prepare(
    "select id, origem_place_id, destino_place_id from world_routes where campaign_id=?",
  ).get(cidNovo);
  const lugaresNovosGravados = dbRotas.prepare(
    "select count(*) as total from world_places where campaign_id=?",
  ).get(cidNovo)?.total;
  dbRotas.close();
  t("F-5 importação como nova campanha recria lugares e grafo físico",
    importado.status === 201 && rotaNovaGravada?.id === rotaNova
      && rotaNovaGravada?.origem_place_id === lugarNovoA
      && rotaNovaGravada?.destino_place_id === lugarNovoB
      && lugaresNovosGravados === 2,
    JSON.stringify({ status: importado.status, rotaNovaGravada, lugaresNovosGravados, body: importado.json }));

  const cidLote = crypto.randomUUID();
  const pacoteLote = structuredClone(pacoteNovaCampanha);
  pacoteLote.campanhaId = cidLote;
  pacoteLote.estado.worldPlaces = pacoteLote.estado.worldPlaces.map(x => ({
    ...x, id: crypto.randomUUID(), campaignId: cidLote,
  }));
  const rotaBaseLote = pacoteNovaCampanha.estado.worldRoutes[0];
  pacoteLote.estado.worldRoutes = Array.from({ length: 3_000 }, () => ({
    ...rotaBaseLote,
    id: crypto.randomUUID(),
    campaignId: cidLote,
    origemPlaceId: pacoteLote.estado.worldPlaces[0].id,
    destinoPlaceId: pacoteLote.estado.worldPlaces[1].id,
    requestId: null,
    payloadHash: null,
  }));
  importado = await req(BASE, "POST", "/campaigns/importar", {
    cookie: M, body: { pacote: pacoteLote, modo: "nova" },
  });
  dbRotas = abrirDb(BANCO);
  const totalRotasLote = dbRotas.prepare(
    "select count(*) as total from world_routes where campaign_id=?",
  ).get(cidLote)?.total;
  dbRotas.close();
  t("F-5a importação em nova campanha restaura 3.000 caminhos sem estourar limite SQLite",
    importado.status === 201 && totalRotasLote === 3_000,
    JSON.stringify({ status: importado.status, totalRotasLote, body: importado.json }));

  const cidMalformado = crypto.randomUUID();
  const pacoteRotasMalformadas = structuredClone(pacoteNovaCampanha);
  pacoteRotasMalformadas.campanhaId = cidMalformado;
  pacoteRotasMalformadas.estado.worldPlaces = pacoteRotasMalformadas.estado.worldPlaces
    .map(x => ({ ...x, campaignId: cidMalformado }));
  pacoteRotasMalformadas.estado.worldRoutes = { rotas: [] };
  const respostaMalformada = await req(BASE, "POST", "/campaigns/importar", {
    cookie: M, body: { pacote: pacoteRotasMalformadas, modo: "nova" },
  });
  const dbMalformado = abrirDb(BANCO);
  const campanhaMalformadaCriada = dbMalformado.prepare(
    "select id from campaigns where id=?",
  ).get(cidMalformado);
  dbMalformado.close();
  t("F-6 coleção worldRoutes malformada recebe 400 sem criar campanha",
    respostaMalformada.status === 400 && !campanhaMalformadaCriada,
    JSON.stringify({ status: respostaMalformada.status, body: respostaMalformada.json, campanhaMalformadaCriada }));

  console.log(`\n===== ${pass} passaram / ${fail} falharam =====`);
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
if (fail > 0) process.exitCode = 1;
