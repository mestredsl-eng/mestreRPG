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

  const npcRascunho = c.novoPersonagem(membMestre, "Bombeiro em Rascunho");
  exec("update characters set is_npc=1,status='rascunho' where id=?", npcRascunho);
  const designarRascunho = await R("POST", "/resgate/bases/" + baseB + "/equipe", {
    cookie: cookieMestre,
    body: {
      characterId: npcRascunho, funcao: "bombeiro", qualificacoes: [],
      escala: { diasSemana: [6], inicioMinuto: 480, fimMinuto: 720 },
    },
  });
  t("não designa personagem em rascunho", designarRascunho.status === 422 &&
    designarRascunho.json?.erro === "personagem_nao_aprovado", JSON.stringify(designarRascunho.json));

  const npcMorto = c.novoPersonagem(membMestre, "Bombeiro Morto");
  exec("update characters set is_npc=1,status='aprovada',data=? where id=?",
    JSON.stringify({ __morte: [{ em: "2026-12-19T12:00:00.000Z", causa: "teste", revertidaEm: null }] }), npcMorto);
  const designarMorto = await R("POST", "/resgate/bases/" + baseB + "/equipe", {
    cookie: cookieMestre,
    body: {
      characterId: npcMorto, funcao: "bombeiro", qualificacoes: [],
      escala: { diasSemana: [6], inicioMinuto: 720, fimMinuto: 900 },
    },
  });
  t("não designa personagem morto", designarMorto.status === 409 &&
    designarMorto.json?.erro === "personagem_morto", JSON.stringify(designarMorto.json));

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

  exec("update characters set status='rascunho' where id=?", bombeiroNpc);
  const reativarRascunho = await R("PATCH", "/resgate/bases/" + baseA + "/equipe/" + equipeId, {
    cookie: cookieMestre, body: { status: "ativo" },
  });
  t("não reativa equipe de personagem em rascunho", reativarRascunho.status === 422 &&
    reativarRascunho.json?.erro === "personagem_nao_aprovado", JSON.stringify(reativarRascunho.json));
  exec("update characters set status='aprovada' where id=?", bombeiroNpc);

  exec("update characters set data=? where id=?", JSON.stringify({
    __morte: [{ em: "2026-12-19T12:00:00.000Z", causa: "teste", revertidaEm: null }],
  }), bombeiroNpc);
  const reativarMorto = await R("PATCH", "/resgate/bases/" + baseA + "/equipe/" + equipeId, {
    cookie: cookieMestre, body: { status: "ativo" },
  });
  t("não reativa equipe de personagem morto", reativarMorto.status === 409 &&
    reativarMorto.json?.erro === "personagem_morto", JSON.stringify(reativarMorto.json));
  exec("update characters set data='{}' where id=?", bombeiroNpc);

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
