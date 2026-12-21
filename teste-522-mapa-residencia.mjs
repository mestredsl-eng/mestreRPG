import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, encerrarServidor, limparDir, req,
} from "./teste-base.mjs";

const DIR = dirTeste("522-mapa-residencia");
const BANCO = `${DIR}/mestre-rpg.db`;
const PORTA = await portaLivre();
const BASE = `http://127.0.0.1:${PORTA}`;
let proc;

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, {
    banco: BANCO,
    arquivos: `${DIR}/arquivos`,
    backups: `${DIR}/backups`,
  });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, {
    campanha: "Campanha Residência Geográfica",
    ficha: false,
    personagemMestre: false,
    jogadores: { j1: "residencia_jogador", j2: "residencia_proprietario_revogado" },
  });
  const jogador = c.jogadores.j1;
  const personagemId = c.novoPersonagem(jogador.membershipId, "Explorador de Brasília");
  const personagemProprietarioRevogado = c.novoPersonagem(
    c.jogadores.j2.membershipId, "Personagem de Associação Revogada",
  );
  const origemId = crypto.randomUUID();
  const ancoraId = crypto.randomUUID();
  const isoladoId = crypto.randomUUID();
  const agora = Date.now();
  const db = abrirDb(BANCO);
  try {
    const inserir = db.prepare(`INSERT INTO world_places
      (id,campaign_id,nome,tipo,acesso,acesso_regra,pos_x,pos_y,mapa_file_id,data,arquivado,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    inserir.run(origemId,c.campId,"Praça Inicial","poi","livre",null,null,null,null,"{}",0,agora,agora);
    inserir.run(ancoraId,c.campId,"Esquina da Residência","poi","livre",null,null,null,null,"{}",0,agora,agora);
    inserir.run(isoladoId,c.campId,"Local Isolado","poi","livre",null,null,null,null,"{}",0,agora,agora);
    db.prepare(`INSERT INTO world_routes
      (id,campaign_id,origem_place_id,destino_place_id,tipo,sentido,acesso,visibilidade,geometria,arquivado,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        crypto.randomUUID(),c.campId,origemId,ancoraId,"rua","bidirecional","livre","publica","[]",0,agora,agora,
      );
    db.prepare("UPDATE characters SET current_place_id=? WHERE id=?").run(origemId,personagemId);
  } finally { db.close(); }

  const before = (() => {
    const w = abrirDb(BANCO);
    try { return w.prepare("SELECT data,residence_property_id FROM characters WHERE id=?").get(personagemId); }
    finally { w.close(); }
  })();

  const homePayload = {
    anchorPlaceId: ancoraId,
    displayName: "Quadra residencial fictícia, Brasília, Brasil",
    city: "Brasília",
    country: "Brasil",
    lat: -15.7939,
    lon: -47.8828,
    osmType: "way",
    osmId: "987654",
    osmClass: "place",
    osmCategory: "house",
  };

  const invalida = await req(BASE,"GET",`/campaigns/${c.campId}/geocodificar?q=x`,{cookie:c.cookieMestre});
  assert.equal(invalida.status,400,"consulta curta não deve atingir provedor");
  const geoJogador = await req(BASE,"GET",`/campaigns/${c.campId}/geocodificar?q=Brasília`,{cookie:jogador.cookie});
  assert.equal(geoJogador.status,403,"jogador não pode consultar diretamente geocodificador administrativo");

  const definir = await req(BASE,"PUT",`/campaigns/${c.campId}/personagens/${personagemId}/residencia`,{
    cookie:c.cookieMestre,body:homePayload,
  });
  assert.equal(definir.status,200,JSON.stringify(definir.json));
  assert.equal(definir.json.residencia.anchorPlaceId,ancoraId);
  assert.equal(definir.json.residencia.anchorPlaceName,"Esquina da Residência");
  assert.equal(definir.json.residencia.etapaFinal,"aproximada");

  const lerJogador = await req(BASE,"GET",`/campaigns/${c.campId}/personagens/${personagemId}/residencia`,{cookie:jogador.cookie});
  assert.equal(lerJogador.status,200,JSON.stringify(lerJogador.json));
  assert.equal(lerJogador.json.residencia.displayName,homePayload.displayName);

  const definirResidenciaOutroJogador = await req(BASE,"PUT",
    `/campaigns/${c.campId}/personagens/${personagemProprietarioRevogado}/residencia`,
    { cookie:c.cookieMestre, body:homePayload });
  assert.equal(definirResidenciaOutroJogador.status,200);
  const dbRevogacao = abrirDb(BANCO);
  try {
    dbRevogacao.prepare("UPDATE memberships SET status='removido' WHERE id=?")
      .run(c.jogadores.j2.membershipId);
  } finally { dbRevogacao.close(); }
  const residenciaProprietarioRevogado = await req(BASE,"GET",
    `/campaigns/${c.campId}/personagens/${personagemProprietarioRevogado}/residencia`,
    { cookie:jogador.cookie });
  assert.equal(residenciaProprietarioRevogado.status,404,
    "jogador ativo não pode ler residência de personagem cuja associação foi removida");
  const dbRestauracaoMembership = abrirDb(BANCO);
  try {
    dbRestauracaoMembership.prepare("UPDATE memberships SET status='ativo' WHERE id=?")
      .run(c.jogadores.j2.membershipId);
  } finally { dbRestauracaoMembership.close(); }

  const alterarJogador = await req(BASE,"PUT",`/campaigns/${c.campId}/personagens/${personagemId}/residencia`,{
    cookie:jogador.cookie,body:homePayload,
  });
  assert.equal(alterarJogador.status,403,"somente Mestre define ou altera residência");

  const semRota = await req(BASE,"POST",`/campaigns/${c.campId}/personagens/${personagemId}/deslocamento`,{
    cookie:jogador.cookie,
    body:{toPlaceId:isoladoId,modo:"caminhada",requestId:crypto.randomUUID(),contexto:{finalidade:"voltar_para_casa"}},
  });
  assert.equal(semRota.status,409,"não pode inventar caminho até endereço sem conexão");
  assert.equal(semRota.json.erro,"caminho_inexistente");

  const voltar = await req(BASE,"POST",`/campaigns/${c.campId}/personagens/${personagemId}/deslocamento`,{
    cookie:jogador.cookie,
    body:{toPlaceId:lerJogador.json.residencia.anchorPlaceId,modo:"caminhada",requestId:crypto.randomUUID(),contexto:{finalidade:"voltar_para_casa"}},
  });
  assert.equal(voltar.status,201,JSON.stringify(voltar.json));
  assert.equal(voltar.json.deslocamento.status,"pendente");

  const depois = (() => {
    const w = abrirDb(BANCO);
    try { return w.prepare("SELECT data,residence_property_id FROM characters WHERE id=?").get(personagemId); }
    finally { w.close(); }
  })();
  assert.deepEqual(depois,before,"residência não pode alterar data ou residence_property_id da ficha");
  assert.equal((() => {
    const w = abrirDb(BANCO);
    try { return w.prepare("SELECT count(*) AS n FROM character_residences WHERE campaign_id=? AND character_id=?").get(c.campId,personagemId).n; }
    finally { w.close(); }
  })(),1);

  const remover=await req(BASE,"DELETE",`/campaigns/${c.campId}/personagens/${personagemId}/residencia`,{cookie:c.cookieMestre});
  assert.equal(remover.status,200);
  assert.equal(remover.json.removida,true);
  const semResidencia=await req(BASE,"GET",`/campaigns/${c.campId}/personagens/${personagemId}/residencia`,{cookie:jogador.cookie});
  assert.equal(semResidencia.status,200);
  assert.equal(semResidencia.json.residencia,null);

  console.log("OK — residência isolada da ficha, ACL Mestre/jogador, anchor da campanha, geocoding gate, sem rota inventada e retorno NAV pendente.");
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
