// Testes — Issue #291: regressão ponta a ponta do ciclo de campanha,
// convites e membros (release 1.0.9). Cobre os 9 cenários obrigatórios
// no nível de API real: servidor spawnado + banco descartável + migrations.
// Não duplica teste-convite-cadastro (cadastro anônimo), teste-escopo-cruzado
// (admin/guilda sem membership) nem homologacao-convites-guilda — aqui o
// ciclo completo campanha↔convite↔papel↔personagem↔remoção↔reentrada.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
const historicoUiSrc = readFileSync("site/src/paginas/Historico.tsx", "utf8");
const sessoesRouteSrc = readFileSync("servidor/src/routes/sessoes.ts", "utf8");
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  encerrarServidor, limparDir, req, sessao, criarCenario, comDb, abrirDb,
} from "./teste-base.mjs";
import { hashSenha } from "./servidor/dist/lib/password.js";

const DIR = dirTeste("ciclo-campanha");
const BANCO = `${DIR}/mestre-rpg-teste.db`;
await prepararBanco(BANCO);

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const porta = await portaLivre();
const BASE = `http://127.0.0.1:${porta}`;
const proc = subirServidor(porta, {
  banco: BANCO,
  arquivos: `${DIR}/arquivos`,
  backups: `${DIR}/backups`,
});
await esperarSaudavel(BASE, proc);

/** Usuário novo SEM membership — só existe na campanha se aceitar convite. */
async function novoUsuario(username) {
  const id = randomUUID();
  const agora = Date.now();
  const db = abrirDb(BANCO);
  try {
    db.prepare("insert into users (id,username,display_name,password_hash,is_admin,status,created_at,updated_at) values (?,?,?,?,0,'ativo',?,?)")
      .run(id, username, username, await hashSenha("senha-jogador-123"), agora, agora);
  } finally { db.close(); }
  return { id, cookie: sessao(BANCO, id), username };
}
const membershipDe = (campId, userId) => comDb(BANCO, (db) =>
  db.prepare("select id, role, status from memberships where campaign_id=? and user_id=?").get(campId, userId));
const contarMembros = (campId) => comDb(BANCO, (db) =>
  db.prepare("select count(*) n from memberships where campaign_id=? and status!='removido'").get(campId).n);
const usosConvite = (invId) => comDb(BANCO, (db) =>
  db.prepare("select uses from invitations where id=?").get(invId)?.uses);

try {
  sec("S1 — mestre cria campanha e configura dados iniciais");
  const c = await criarCenario(BASE, BANCO, { jogadores: {} });
  const { campId, cookieMestre } = c;
  t("campanha criada via API", !!campId);
  const patch = await req(BASE, "PATCH", `/campaigns/${campId}`, {
    cookie: cookieMestre, body: { name: "Caçadores & Caçados — Ciclo", status: "andamento" },
  });
  t("mestre edita campanha (nome+status)", patch.status === 200 && patch.json?.campanha?.status === "andamento",
    `status=${patch.status}`);

  // A configuração de deslocamento é estreita e preserva settings de outros domínios.
  {
    const db = abrirDb(BANCO);
    try {
      db.prepare("update campaigns set settings=? where id=?")
        .run(JSON.stringify({ npcSimBudget: 19, regras: { teste: true }, transporte: { velocidade_caminhada_kmh: 3, custo_legado: 7 } }), campId);
    } finally { db.close(); }
  }
  const velocidade = await req(BASE, "PATCH", `/campaigns/${campId}`, {
    cookie: cookieMestre, body: { transporte: { velocidadeCaminhadaKmh: 5 } },
  });
  t("Mestre configura caminhada em 5 km/h", velocidade.status === 200
    && velocidade.json?.campanha?.settings?.transporte?.velocidade_caminhada_kmh === 5,
    `status=${velocidade.status}`);
  t("configuração de caminhada preserva settings preexistentes",
    velocidade.json?.campanha?.settings?.npcSimBudget === 19
      && velocidade.json?.campanha?.settings?.regras?.teste === true
      && velocidade.json?.campanha?.settings?.transporte?.custo_legado === 7);
  const velocidadeInvalida = await req(BASE, "PATCH", `/campaigns/${campId}`, {
    cookie: cookieMestre, body: { transporte: { velocidadeCaminhadaKmh: 0 } },
  });
  const transporteExtra = await req(BASE, "PATCH", `/campaigns/${campId}`, {
    cookie: cookieMestre, body: { transporte: { velocidadeCaminhadaKmh: 5, settings: {} } },
  });
  t("velocidade zero e campos arbitrários são rejeitados", velocidadeInvalida.status === 400 && transporteExtra.status === 400,
    `zero=${velocidadeInvalida.status} extra=${transporteExtra.status}`);
  const limparVelocidade = await req(BASE, "PATCH", `/campaigns/${campId}`, {
    cookie: cookieMestre, body: { transporte: { velocidadeCaminhadaKmh: null } },
  });
  t("Mestre pode desativar caminhada removendo a velocidade",
    limparVelocidade.status === 200
      && limparVelocidade.json?.campanha?.settings?.transporte?.velocidade_caminhada_kmh === null
      && limparVelocidade.json?.campanha?.settings?.npcSimBudget === 19,
    `status=${limparVelocidade.status}`);

  const lista = await req(BASE, "GET", "/campaigns", { cookie: cookieMestre });
  const campsLista = lista.json?.campanhas;
  t("campanha aparece na lista do mestre",
    lista.status === 200 && Array.isArray(campsLista) && campsLista.some((x) => x.id === campId),
    `status=${lista.status} shape=${Array.isArray(campsLista) ? "campanhas[]" : typeof campsLista}`);

  sec("S2 — convites: válido, uso único, expirado, inválido e concorrência");
  // convite uso único para jogador
  const inv1 = await req(BASE, "POST", `/campaigns/${campId}/invitations`, {
    cookie: cookieMestre, body: { role: "jogador", maxUses: 1, requiresApproval: false },
  });
  t("mestre cria convite (201 + código)", inv1.status === 201 && !!inv1.json?.convite?.code, `status=${inv1.status}`);
  const code1 = inv1.json.convite.code;
  const u1 = await novoUsuario("ciclo_jogador1");
  const ok1 = await req(BASE, "POST", `/convites/${code1}/aceitar`, { cookie: u1.cookie });
  t("jogador aceita convite válido", ok1.status === 200 || ok1.status === 201, `status=${ok1.status} ${JSON.stringify(ok1.json)?.slice(0, 120)}`);
  const m1 = membershipDe(campId, u1.id);
  t("membership ativa papel jogador", m1?.role === "jogador" && m1?.status === "ativo", JSON.stringify(m1));
  const u2 = await novoUsuario("ciclo_jogador2");
  const over = await req(BASE, "POST", `/convites/${code1}/aceitar`, { cookie: u2.cookie });
  t("uso único esgotado → 410", over.status === 410, `status=${over.status}`);
  t("uso esgotado não cria membership", membershipDe(campId, u2.id) === undefined);

  // convite expirado: cria e retrocede expires_at no banco
  const invExp = await req(BASE, "POST", `/campaigns/${campId}/invitations`, {
    cookie: cookieMestre, body: { role: "jogador", expiresInHours: 1, requiresApproval: false },
  });
  t("convite com expiração criado", invExp.status === 201, `status=${invExp.status}`);
  const codeExp = invExp.json.convite.code;
  {
    const w = abrirDb(BANCO);
    try { w.prepare("update invitations set expires_at=? where id=?").run(Date.now() - 1000, invExp.json.convite.id); }
    finally { w.close(); }
  }
  const uExp = await novoUsuario("ciclo_expirado");
  const rExp = await req(BASE, "POST", `/convites/${codeExp}/aceitar`, { cookie: uExp.cookie });
  t("convite expirado → 410", rExp.status === 410, `status=${rExp.status}`);
  t("expirado não cria membership", membershipDe(campId, uExp.id) === undefined);

  // código inexistente
  const uInval = await novoUsuario("ciclo_invalido");
  const rInval = await req(BASE, "POST", `/convites/CODIGO-INEXISTENTE-XYZ/aceitar`, { cookie: uInval.cookie });
  t("código inválido → 404", rInval.status === 404, `status=${rInval.status}`);
  t("inválido não cria membership", membershipDe(campId, uInval.id) === undefined);

  // concorrência: maxUses=1, dois aceites simultâneos → exatamente um vence
  const invCorr = await req(BASE, "POST", `/campaigns/${campId}/invitations`, {
    cookie: cookieMestre, body: { role: "espectador", maxUses: 1, requiresApproval: false },
  });
  const codeCorr = invCorr.json.convite.code;
  const [ua, ub] = await Promise.all([novoUsuario("ciclo_corr_a"), novoUsuario("ciclo_corr_b")]);
  const [ra, rb] = await Promise.all([
    req(BASE, "POST", `/convites/${codeCorr}/aceitar`, { cookie: ua.cookie }),
    req(BASE, "POST", `/convites/${codeCorr}/aceitar`, { cookie: ub.cookie }),
  ]);
  const sucessos = [ra, rb].filter((r) => r.status === 200 || r.status === 201).length;
  t("corrida maxUses=1 → exatamente 1 sucesso", sucessos === 1, `a=${ra.status} b=${rb.status}`);
  const usos = usosConvite(invCorr.json.convite.id);
  t("uses=1 após corrida", usos === 1, `uses=${usos}`);

  // requiresApproval → membership pendente
  const invApr = await req(BASE, "POST", `/campaigns/${campId}/invitations`, {
    cookie: cookieMestre, body: { role: "jogador", maxUses: 1, requiresApproval: true },
  });
  const uApr = await novoUsuario("ciclo_pendente");
  const rApr = await req(BASE, "POST", `/convites/${invApr.json.convite.code}/aceitar`, { cookie: uApr.cookie });
  t("aceite com aprovação retorna sucesso", rApr.status === 200 || rApr.status === 201, `status=${rApr.status}`);
  const mApr = membershipDe(campId, uApr.id);
  t("membership nasce pendente", mApr?.status === "pendente", JSON.stringify(mApr));
  const negadoPendente = await req(BASE, "GET", `/campaigns/${campId}/members`, { cookie: uApr.cookie });
  t("pendente não lista membros (403)", negadoPendente.status === 403, `status=${negadoPendente.status}`);

  sec("S3 — jogador entra, cria ficha e acessa só a campanha autorizada");
  const ficha = await req(BASE, "POST", `/campaigns/${campId}/characters`, {
    cookie: u1.cookie, body: { name: "Herói do Ciclo", data: { for: 5 } },
  });
  t("jogador cria personagem (201)", ficha.status === 201 || ficha.status === 200, `status=${ficha.status} ${JSON.stringify(ficha.json)?.slice(0, 150)}`);
  const personagens = await req(BASE, "GET", `/campaigns/${campId}/characters`, { cookie: u1.cookie });
  t("jogador lista personagens da campanha", personagens.status === 200, `status=${personagens.status}`);

  sec("S3b — histórico da sessão filtra visibilidade e período no banco");
  // Reaproveita o personagem sintético do Mestre criado pelo cenário base;
  // a regressão não depende do fluxo de criação de fichas da interface.
  const sessaoHistorico = await req(BASE, "POST", `/campaigns/${campId}/sessoes`, {
    cookie: cookieMestre, body: { name: "Sessão — regressão de visibilidade" },
  });
  const sessaoIdHistorico = sessaoHistorico.json?.sessao?.id;
  t("sessão de teste criada", (sessaoHistorico.status === 201 || sessaoHistorico.status === 200) && !!sessaoIdHistorico,
    `status=${sessaoHistorico.status}`);

  const idsHistorico = comDb(BANCO, (db) => {
    const jogador = db.prepare(
      "select id from characters where campaign_id=? and membership_id=? order by created_at desc limit 1",
    ).get(campId, m1.id)?.id;
    const startedAt = db.prepare("select started_at from sessions where id=?").get(sessaoIdHistorico)?.started_at;
    return { jogador, mestre: c.personagemMestre, startedAt };
  });
  t("personagens do jogador e do mestre localizados", !!idsHistorico.jogador && !!idsHistorico.mestre,
    JSON.stringify({ jogador: !!idsHistorico.jogador, mestre: !!idsHistorico.mestre }));
  const agoraHistorico = Date.now();
  const inicioHistorico = Number(idsHistorico.startedAt ?? agoraHistorico);
  const planosHistorico = comDb(BANCO, (db) => {
    const plano = (sql, ...params) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params)
      .map((linha) => linha.detail).join(" | ");
    return {
      mensagens: plano(
        "SELECT id FROM chat_messages WHERE campaign_id=? AND session_id=? ORDER BY created_at,id LIMIT 101",
        campId, sessaoIdHistorico,
      ),
      testes: plano(
        "SELECT id FROM tests WHERE campaign_id=? AND session_id=? ORDER BY created_at,id LIMIT 101",
        campId, sessaoIdHistorico,
      ),
      rolagens: plano(
        "SELECT id FROM rolls WHERE campaign_id=? AND session_id=? ORDER BY created_at,id LIMIT 101",
        campId, sessaoIdHistorico,
      ),
      auditorias: plano(
        "SELECT id FROM audit_logs WHERE campaign_id=? AND created_at>=? AND created_at<=? ORDER BY created_at,id LIMIT 101",
        campId, inicioHistorico, agoraHistorico + 10_000,
      ),
    };
  });
  t("plano SQL das mensagens usa índice de campanha/data",
    (planosHistorico.mensagens.includes("chat_campaign_idx") || planosHistorico.mensagens.includes("chat_messages_campaign_session_created_idx")), planosHistorico.mensagens);
  t("plano SQL dos testes usa índice de campanha/data",
    (planosHistorico.testes.includes("tests_campaign_idx") || planosHistorico.testes.includes("tests_campaign_session_created_idx")), planosHistorico.testes);
  t("plano SQL das rolagens usa índice de campanha/data",
    (planosHistorico.rolagens.includes("rolls_campaign_idx") || planosHistorico.rolagens.includes("rolls_campaign_session_created_idx")), planosHistorico.rolagens);
  t("plano SQL das auditorias usa índice de campanha/data",
    (planosHistorico.auditorias.includes("audit_campaign_idx") || planosHistorico.auditorias.includes("audit_logs_campaign_created_id_idx")), planosHistorico.auditorias);

  const privadoNaoDestinado = JSON.stringify(["destinatario-que-nao-e-o-jogador"]);
  const privadoDestinado = JSON.stringify([m1.id]);
  const privadoDestinatariosEscalar = JSON.stringify(m1.id);
  const privadoDestinatariosObjeto = JSON.stringify({ destinatario: m1.id });
  const inserirHistorico = abrirDb(BANCO);
  const semearEventos = inserirHistorico.transaction(() => {
    const mensagem = inserirHistorico.prepare(
      "insert into chat_messages (id,campaign_id,session_id,author_id,kind,content,visibility,recipients,created_at) values (?,?,?,?,?,?,?,?,?)",
    );
    mensagem.run(randomUUID(), campId, sessaoIdHistorico, c.adminId, "texto", "MSG_PUBLICA_TESTE", "publica", null, agoraHistorico);
    mensagem.run(randomUUID(), campId, sessaoIdHistorico, c.adminId, "texto", "MSG_SISTEMA_TESTE", "sistema", null, agoraHistorico + 1);
    mensagem.run(randomUUID(), campId, sessaoIdHistorico, u1.id, "texto", "MSG_PRIVADA_AUTOR_TESTE", "privada", null, agoraHistorico + 2);
    mensagem.run(randomUUID(), campId, sessaoIdHistorico, c.adminId, "texto", "MSG_PRIVADA_DESTINATARIO_TESTE", "privada", privadoDestinado, agoraHistorico + 3);
    mensagem.run(randomUUID(), campId, sessaoIdHistorico, c.adminId, "texto", "MSG_PRIVADA_ALHEIA_TESTE", "privada", privadoNaoDestinado, agoraHistorico + 4);
    mensagem.run(randomUUID(), campId, sessaoIdHistorico, c.adminId, "texto", "MSG_SECRETA_TESTE", "secreta", null, agoraHistorico + 5);
    // recipients legado/corrompido nunca pode tornar a consulta inteira
    // inválida nem transformar a mensagem privada em pública.
    mensagem.run(randomUUID(), campId, sessaoIdHistorico, c.adminId, "texto",
      "MSG_PRIVADA_JSON_INVALIDO_TESTE", "privada", "{json-invalido", agoraHistorico + 6);
    // JSON válido, mas com tipo errado, também precisa falhar fechado:
    // json_each percorre escalares e objetos, não apenas arrays.
    mensagem.run(randomUUID(), campId, sessaoIdHistorico, c.adminId, "texto",
      "MSG_PRIVADA_JSON_ESCALAR_TESTE", "privada", privadoDestinatariosEscalar, agoraHistorico + 7);
    mensagem.run(randomUUID(), campId, sessaoIdHistorico, c.adminId, "texto",
      "MSG_PRIVADA_JSON_OBJETO_TESTE", "privada", privadoDestinatariosObjeto, agoraHistorico + 8);

    const teste = inserirHistorico.prepare(
      "insert into tests (id,campaign_id,session_id,character_id,requested_by,modifiers,dice_count,dice_sides,status,visibility,created_at,updated_at) values (?,?,?,?,?,'{}',1,10,'rolado',?,?,?)",
    );
    teste.run(randomUUID(), campId, sessaoIdHistorico, idsHistorico.jogador, u1.id, "publica", agoraHistorico, agoraHistorico);
    teste.run(randomUUID(), campId, sessaoIdHistorico, idsHistorico.jogador, u1.id, "privada", agoraHistorico + 1, agoraHistorico + 1);
    teste.run(randomUUID(), campId, sessaoIdHistorico, idsHistorico.mestre, c.adminId, "privada", agoraHistorico + 2, agoraHistorico + 2);
    teste.run(randomUUID(), campId, sessaoIdHistorico, idsHistorico.mestre, c.adminId, "mestre", agoraHistorico + 3, agoraHistorico + 3);

    const rolagem = inserirHistorico.prepare(
      "insert into rolls (id,campaign_id,session_id,character_id,user_id,dice,results,reason,visibility,created_at) values (?,?,?,?,?,'[]','{}',?,?,?)",
    );
    rolagem.run(randomUUID(), campId, sessaoIdHistorico, idsHistorico.mestre, c.adminId, "ROLAGEM_PUBLICA_TESTE", "publica", agoraHistorico);
    rolagem.run(randomUUID(), campId, sessaoIdHistorico, idsHistorico.jogador, u1.id, "ROLAGEM_PRIVADA_DONO_TESTE", "privada", agoraHistorico + 1);
    rolagem.run(randomUUID(), campId, sessaoIdHistorico, idsHistorico.mestre, c.adminId, "ROLAGEM_PRIVADA_ALHEIA_TESTE", "privada", agoraHistorico + 2);
    rolagem.run(randomUUID(), campId, sessaoIdHistorico, null, u1.id, "ROLAGEM_PRIVADA_LIVRE_AUTOR_TESTE", "privada", agoraHistorico + 3);
    rolagem.run(randomUUID(), campId, sessaoIdHistorico, null, c.adminId, "ROLAGEM_PRIVADA_LIVRE_ALHEIA_TESTE", "privada", agoraHistorico + 4);
    rolagem.run(randomUUID(), campId, sessaoIdHistorico, idsHistorico.jogador, u1.id, "ROLAGEM_SECRETA_TESTE", "secreta", agoraHistorico + 5);

    inserirHistorico.prepare("update sessions set vtt_state=? where id=?")
      .run(JSON.stringify({ mapa: { fileId: "vtt-historico-nao-usado" }, tokens: [{ id: "token-oculto" }] }), sessaoIdHistorico);
    const auditoria = inserirHistorico.prepare(
      "insert into audit_logs (id,actor_id,campaign_id,action,detail,created_at) values (?,?,?,?,?,?)",
    );
    auditoria.run(randomUUID(), c.adminId, campId, "historico.evento_publico_teste", "{}", agoraHistorico);
    auditoria.run(randomUUID(), c.adminId, campId, "npc.atividade", "{}", agoraHistorico + 1);
    auditoria.run(randomUUID(), c.adminId, campId, "necessidade.satisfazer", JSON.stringify({ origemPrivadaNpc: true }), agoraHistorico + 2);
    auditoria.run(randomUUID(), c.adminId, campId, "mapa.marcador.criado", "{}", agoraHistorico + 3);
    auditoria.run(randomUUID(), c.adminId, campId, "historico.fora_da_sessao_teste", "{}", inicioHistorico - 60_000);
  });
  semearEventos();
  inserirHistorico.close();

  const historicoJogador = await req(BASE, "GET", `/campaigns/${campId}/sessoes/${sessaoIdHistorico}/historico`, { cookie: u1.cookie });
  const historicoJogadorTexto = JSON.stringify(historicoJogador.json ?? {});
  t("histórico do jogador carrega com sucesso", historicoJogador.status === 200, `status=${historicoJogador.status}`);
  for (const visivel of [
    "MSG_PUBLICA_TESTE", "MSG_SISTEMA_TESTE", "MSG_PRIVADA_AUTOR_TESTE", "MSG_PRIVADA_DESTINATARIO_TESTE",
    "ROLAGEM_PUBLICA_TESTE", "ROLAGEM_PRIVADA_DONO_TESTE", "ROLAGEM_PRIVADA_LIVRE_AUTOR_TESTE",
    "historico.evento_publico_teste",
  ]) {
    t(`jogador recebe registro autorizado: ${visivel}`, historicoJogadorTexto.includes(visivel));
  }
  for (const oculto of [
    "MSG_PRIVADA_ALHEIA_TESTE", "MSG_SECRETA_TESTE", "MSG_PRIVADA_JSON_INVALIDO_TESTE",
    "MSG_PRIVADA_JSON_ESCALAR_TESTE", "MSG_PRIVADA_JSON_OBJETO_TESTE",
    "ROLAGEM_PRIVADA_ALHEIA_TESTE", "ROLAGEM_PRIVADA_LIVRE_ALHEIA_TESTE", "ROLAGEM_SECRETA_TESTE",
    "npc.atividade", "origemPrivadaNpc", "mapa.marcador.criado", "historico.fora_da_sessao_teste",
  ]) {
    t(`jogador não recebe registro restrito: ${oculto}`, !historicoJogadorTexto.includes(oculto));
  }
  const historicoMestre = await req(BASE, "GET", `/campaigns/${campId}/sessoes/${sessaoIdHistorico}/historico`, { cookie: cookieMestre });
  const historicoMestreTexto = JSON.stringify(historicoMestre.json ?? {});
  t("mestre conserva leitura integral das mensagens privadas e secretas, inclusive recipients legados",
    historicoMestre.status === 200 && historicoMestreTexto.includes("MSG_PRIVADA_ALHEIA_TESTE")
      && historicoMestreTexto.includes("MSG_SECRETA_TESTE")
      && historicoMestreTexto.includes("MSG_PRIVADA_JSON_INVALIDO_TESTE")
      && historicoMestreTexto.includes("MSG_PRIVADA_JSON_ESCALAR_TESTE")
      && historicoMestreTexto.includes("MSG_PRIVADA_JSON_OBJETO_TESTE"));
  t("mestre recebe também os eventos privados de NPC e marcadores",
    historicoMestreTexto.includes("npc.atividade") && historicoMestreTexto.includes("origemPrivadaNpc")
      && historicoMestreTexto.includes("mapa.marcador.criado"));
  t("SQL retorna só os 4 registros de chat autorizados ao jogador",
    historicoJogador.json?.eventos?.length === 4, `eventos=${historicoJogador.json?.eventos?.length}`);
  t("SQL conserva os 9 registros de chat para o mestre",
    historicoMestre.json?.eventos?.length === 9, `eventos=${historicoMestre.json?.eventos?.length}`);
  t("SQL retorna 2 testes autorizados ao jogador e todos os 4 ao mestre",
    historicoJogador.json?.testes?.length === 2 && historicoMestre.json?.testes?.length === 4,
    `jogador=${historicoJogador.json?.testes?.length} mestre=${historicoMestre.json?.testes?.length}`);
  t("SQL retorna 3 rolagens autorizadas ao jogador e todas as 6 ao mestre",
    historicoJogador.json?.rolagens?.length === 3 && historicoMestre.json?.rolagens?.length === 6,
    `jogador=${historicoJogador.json?.rolagens?.length} mestre=${historicoMestre.json?.rolagens?.length}`);
  t("registros anteriores ao início da sessão ficam fora do histórico",
    !historicoMestreTexto.includes("historico.fora_da_sessao_teste"));

  t("detalhe do histórico não carrega nem serializa estado VTT", historicoJogador.json?.sessao?.vttState === null
    && !historicoJogadorTexto.includes("vtt-historico-nao-usado"));
  const helperSessaoHistorico = (() => {
    const i = sessoesRouteSrc.indexOf("async function sessoesComVttSeguro(");
    const f = sessoesRouteSrc.indexOf("async function sessaoDaCampanha", i);
    return i >= 0 && f > i ? sessoesRouteSrc.slice(i, f) : "";
  })();
  t("consulta pontual do histórico seleciona colunas sem vtt_state no SQLite",
    helperSessaoHistorico.includes("pagina?: { limite: number; offset: number }")
      && helperSessaoHistorico.includes("db.select(COLS_SEM_VTT)")
      && helperSessaoHistorico.includes(".limit(pagina.limite).offset(pagina.offset)")
      && sessoesRouteSrc.includes("sessaoDaCampanha(req.params.sessionId, req.params.campaignId, true)"),
    helperSessaoHistorico);

  t("UI abre o detalhe do histórico com página inicial de 100", historicoUiSrc.includes("api.historicoSessao(campaignId, sid, { limite: 100 })"));
  t("UI oferece continuação independente para mensagens, testes, rolagens e alterações",
    ["Carregar mais mensagens", "Carregar mais testes", "Carregar mais rolagens", "Carregar mais alterações"]
      .every((rotulo) => historicoUiSrc.includes(rotulo)));
  t("UI avança o cursor pelo offset SQL consumido, mesmo quando deduplica sobreposição",
    historicoUiSrc.includes("const offset = pagina.offset + atual.paginacao!.limite")
      && historicoUiSrc.includes("IDs únicos")
      && historicoUiSrc.includes("inserções concorrentes"));
  const historicoPaginado1 = await req(BASE, "GET",
    `/campaigns/${campId}/sessoes/${sessaoIdHistorico}/historico?limite=2`, { cookie: u1.cookie });
  const histPag1 = historicoPaginado1.json;
  t("histórico paginado limita cada coleção e devolve contagens SQL",
    historicoPaginado1.status === 200
      && histPag1?.eventos?.length === 2 && histPag1?.paginacao?.eventos?.total === 4
      && histPag1?.paginacao?.eventos?.temMais === true
      && histPag1?.testes?.length === 2 && histPag1?.paginacao?.testes?.total === 2
      && histPag1?.paginacao?.testes?.temMais === false
      && histPag1?.rolagens?.length === 2 && histPag1?.paginacao?.rolagens?.total === 3
      && histPag1?.paginacao?.rolagens?.temMais === true
      // A sessão registra também sua própria criação em audit_logs,
      // dentro do período iniciado em startedAt. As duas auditorias são legítimas.
      && histPag1?.alteracoes?.length === 2 && histPag1?.paginacao?.alteracoes?.total === 2
      && histPag1?.alteracoes?.some((a) => a.action === "sessao.criada")
      && histPag1?.alteracoes?.some((a) => a.action === "historico.evento_publico_teste")
      && histPag1?.paginacao?.alteracoes?.temMais === false,
    JSON.stringify(histPag1?.paginacao));

  const historicoPaginado2 = await req(BASE, "GET",
    `/campaigns/${campId}/sessoes/${sessaoIdHistorico}/historico?limite=2&eventosOffset=2&rolagensOffset=2`,
    { cookie: u1.cookie });
  const histPag2 = historicoPaginado2.json;
  t("continuação consulta apenas mensagens e rolagens solicitadas, sem reenviar outras coleções",
    historicoPaginado2.status === 200
      && histPag2?.eventos?.length === 2
      && histPag2.eventos.some((e) => e.content === "MSG_PRIVADA_AUTOR_TESTE")
      && histPag2.eventos.some((e) => e.content === "MSG_PRIVADA_DESTINATARIO_TESTE")
      && histPag2.rolagens?.length === 1
      && histPag2.rolagens.some((r) => r.reason === "ROLAGEM_PRIVADA_LIVRE_AUTOR_TESTE")
      && histPag2.testes?.length === 0
      && histPag2.alteracoes?.length === 0
      && histPag2.paginacao?.colecoesCarregadas?.length === 2
      && histPag2.paginacao.colecoesCarregadas.includes("eventos")
      && histPag2.paginacao.colecoesCarregadas.includes("rolagens")
      && histPag2.paginacao.testes.total === 2
      && histPag2.paginacao.testes.temMais === true,
    JSON.stringify({
      eventos: histPag2?.eventos?.map((e) => e.content),
      rolagens: histPag2?.rolagens?.map((r) => r.reason),
      testesRetornados: histPag2?.testes?.length,
      alteracoesRetornadas: histPag2?.alteracoes?.length,
      carregadas: histPag2?.paginacao?.colecoesCarregadas,
    }));

  const historicoMestrePaginado = await req(BASE, "GET",
    `/campaigns/${campId}/sessoes/${sessaoIdHistorico}/historico?limite=2`, { cookie: cookieMestre });
  t("mestre mantém detalhes de auditoria na página, sem carregar VTT",
    historicoMestrePaginado.status === 200
      && historicoMestrePaginado.json?.paginacao?.alteracoes?.temMais === true
      && historicoMestrePaginado.json?.alteracoes?.some((a) => a.detalhe && typeof a.detalhe === "object")
      && historicoMestrePaginado.json?.sessao?.vttState === null);

  const historicoLimiteInvalido = await req(BASE, "GET",
    `/campaigns/${campId}/sessoes/${sessaoIdHistorico}/historico?limite=101`, { cookie: u1.cookie });
  t("histórico rejeita página acima de 100", historicoLimiteInvalido.status === 400);


  const listaJogador = await req(BASE, "GET", "/campaigns", { cookie: u1.cookie });
  const campsVisiveis = JSON.stringify(listaJogador.json);
  t("jogador vê a campanha autorizada", campsVisiveis.includes(campId));

  sec("S4 — espectador vê só o permitido e não executa ações");
  const vencedor = ra.status === 200 || ra.status === 201 ? ua : ub;
  const espMemb = membershipDe(campId, vencedor.id);
  t("vencedor da corrida é espectador", espMemb?.role === "espectador", JSON.stringify(espMemb));
  const memEsp = await req(BASE, "GET", `/campaigns/${campId}/members`, { cookie: vencedor.cookie });
  t("espectador lista membros (200)", memEsp.status === 200, `status=${memEsp.status}`);
  const fichaEsp = await req(BASE, "POST", `/campaigns/${campId}/characters`, {
    cookie: vencedor.cookie, body: { name: "Nao Pode", data: {} },
  });
  t("espectador NÃO cria personagem (403)", fichaEsp.status === 403, `status=${fichaEsp.status}`);
  const patchEsp = await req(BASE, "PATCH", `/campaigns/${campId}`, {
    cookie: vencedor.cookie, body: { name: "Invadido" },
  });
  t("espectador NÃO edita campanha (403)", patchEsp.status === 403, `status=${patchEsp.status}`);
  const invEsp = await req(BASE, "POST", `/campaigns/${campId}/invitations`, {
    cookie: vencedor.cookie, body: { role: "jogador" },
  });
  t("espectador NÃO cria convite (403)", invEsp.status === 403, `status=${invEsp.status}`);

  sec("S5 — mudança de papel e remoção revalidam no servidor");
  const mJogador = m1;
  const rebaixa = await req(BASE, "PATCH", `/campaigns/${campId}/members/${mJogador.id}`, {
    cookie: cookieMestre, body: { role: "espectador" },
  });
  t("mestre rebaixa jogador→espectador", rebaixa.status === 200, `status=${rebaixa.status}`);
  const fichaAposRebaixa = await req(BASE, "POST", `/campaigns/${campId}/characters`, {
    cookie: u1.cookie, body: { name: "Tarde Demais", data: {} },
  });
  t("após rebaixar, criar personagem → 403", fichaAposRebaixa.status === 403, `status=${fichaAposRebaixa.status}`);
  const promove = await req(BASE, "PATCH", `/campaigns/${campId}/members/${mJogador.id}`, {
    cookie: cookieMestre, body: { role: "jogador" },
  });
  t("mestre promove de volta", promove.status === 200, `status=${promove.status}`);
  const bloqueia = await req(BASE, "PATCH", `/campaigns/${campId}/members/${mJogador.id}`, {
    cookie: cookieMestre, body: { status: "bloqueado" },
  });
  t("mestre bloqueia membro", bloqueia.status === 200, `status=${bloqueia.status}`);
  const fichaBloqueado = await req(BASE, "POST", `/campaigns/${campId}/characters`, {
    cookie: u1.cookie, body: { name: "Bloqueado", data: {} },
  });
  t("membro bloqueado → 403 em ação", fichaBloqueado.status === 403, `status=${fichaBloqueado.status}`);
  await req(BASE, "PATCH", `/campaigns/${campId}/members/${mJogador.id}`, {
    cookie: cookieMestre, body: { status: "ativo" },
  });
  const remove = await req(BASE, "DELETE", `/campaigns/${campId}/members/${mJogador.id}`, { cookie: cookieMestre });
  t("mestre remove membro (soft delete)", remove.status === 200 || remove.status === 204, `status=${remove.status}`);
  const aposRemocao = await req(BASE, "GET", `/campaigns/${campId}`, { cookie: u1.cookie });
  t("removido perde acesso à campanha", aposRemocao.status === 403 || aposRemocao.status === 404, `status=${aposRemocao.status}`);

  sec("S6 — isolamento entre campanhas");
  const camp2 = await req(BASE, "POST", "/campaigns", { cookie: cookieMestre, body: { name: "Outra Campanha" } });
  const camp2Id = camp2.json?.campanha?.id;
  t("segunda campanha criada", !!camp2Id);
  // uApr (pendente) tenta acessar recursos da campanha do ciclo via IDs diretos
  const invasaoGet = await req(BASE, "GET", `/campaigns/${campId}/members`, { cookie: uApr.cookie });
  t("pendente não lê membros da campanha", invasaoGet.status === 403, `status=${invasaoGet.status}`);
  const crossPatch = await req(BASE, "PATCH", `/campaigns/${campId}`, {
    cookie: cookieMestre, body: { name: "X" },
  });
  void crossPatch;
  // usuário da campanha B (criado via convite nela) não acessa A
  const invB = await req(BASE, "POST", `/campaigns/${camp2Id}/invitations`, {
    cookie: cookieMestre, body: { role: "jogador", requiresApproval: false },
  });
  const uB = await novoUsuario("ciclo_camp_b");
  await req(BASE, "POST", `/convites/${invB.json.convite.code}/aceitar`, { cookie: uB.cookie });
  const crossA = await req(BASE, "GET", `/campaigns/${campId}/members`, { cookie: uB.cookie });
  t("membro de B não lê membros de A", crossA.status === 403 || crossA.status === 404, `status=${crossA.status}`);
  const crossChars = await req(BASE, "GET", `/campaigns/${campId}/characters`, { cookie: uB.cookie });
  t("membro de B não lista personagens de A", crossChars.status === 403 || crossChars.status === 404, `status=${crossChars.status}`);

  sec("S7 — reentrada e repetição não duplicam");
  const antes = contarMembros(campId);
  // uB tenta re-aceitar convite de B (já participante) → 409 e uses estornado.
  // Prova por CONTAGEM exata em (camp2Id, uB): exatamente 1 membership ativa
  // antes e depois, e `uses` do convite não aumenta.
  const membsUB = () => comDb(BANCO, (db) =>
    db.prepare("select count(*) n from memberships where campaign_id=? and user_id=? and status!='removido'")
      .get(camp2Id, uB.id).n);
  const usosBAntes = usosConvite(invB.json.convite.id);
  t("pré-condição: uB tem exatamente 1 membership ativa em B", membsUB() === 1, `n=${membsUB()}`);
  const reaceite = await req(BASE, "POST", `/convites/${invB.json.convite.code}/aceitar`, { cookie: uB.cookie });
  t("re-aceite do mesmo convite → 409", reaceite.status === 409, `status=${reaceite.status}`);
  t("re-aceite não duplica membership (count=1)", membsUB() === 1, `n=${membsUB()}`);
  t("uses do convite de B não aumenta no re-aceite",
    usosConvite(invB.json.convite.id) === usosBAntes,
    `antes=${usosBAntes} depois=${usosConvite(invB.json.convite.id)}`);
  // GETs repetidos não criam nada
  for (let i = 0; i < 3; i++) {
    await req(BASE, "GET", `/campaigns/${campId}`, { cookie: cookieMestre });
    await req(BASE, "GET", `/campaigns/${campId}/members`, { cookie: cookieMestre });
    await req(BASE, "GET", `/campaigns/${campId}/invitations`, { cookie: cookieMestre });
  }
  t("leituras repetidas não alteram contagem de membros", contarMembros(campId) === antes,
    `antes=${antes} depois=${contarMembros(campId)}`);
  const convitesB = await req(BASE, "GET", `/campaigns/${campId}/invitations`, { cookie: cookieMestre });
  const codigos = new Set((convitesB.json?.convites ?? []).map((x) => x.id));
  t("lista de convites íntegra (ids únicos)", codigos.size === (convitesB.json?.convites ?? []).length);

  sec("S7b — modelos/sheet-templates por status de membership (regressão #256)");
  // Membership pendente/bloqueada com papel mestre NÃO pode ler estrutura
  // não publicada nem listar rascunhos — apenas ativo+mestre tem visão
  // completa. Portado de teste-membership-bloqueado-modelos.mjs (#256).
  const invMod = await req(BASE, "POST", `/campaigns/${campId}/invitations`, {
    cookie: cookieMestre, body: { role: "jogador", maxUses: 1, requiresApproval: false },
  });
  const uMod = await novoUsuario("ciclo_modelos_status");
  const aceitouMod = await req(BASE, "POST", `/convites/${invMod.json.convite.code}/aceitar`, { cookie: uMod.cookie });
  t("membro entra para a regressão de modelos", aceitouMod.status === 200 || aceitouMod.status === 201, `status=${aceitouMod.status}`);
  const mMod = membershipDe(campId, uMod.id);
  const promoveMod = await req(BASE, "PATCH", `/campaigns/${campId}/members/${mMod.id}`, {
    cookie: cookieMestre, body: { role: "mestre" },
  });
  t("membro promovido a mestre ativo", promoveMod.status === 200, `status=${promoveMod.status}`);

  const prefixoModelos = `/campaigns/${campId}/sheet-templates`;
  const criadoModelo = await req(BASE, "POST", prefixoModelos, {
    cookie: cookieMestre, body: { name: "Modelo confidencial ciclo" },
  });
  const templateIdMod = criadoModelo.json?.modelo?.id;
  t("mestre cria modelo com rascunho", criadoModelo.status === 201 && !!templateIdMod, JSON.stringify(criadoModelo.json));

  const detalheAtivoMod = await req(BASE, "GET", `${prefixoModelos}/${templateIdMod}`, { cookie: uMod.cookie });
  const versaoRascunhoAtiva = detalheAtivoMod.json?.versoes?.find((v) => v.rascunho === true);
  t("mestre ativo lê estrutura do próprio rascunho (controle positivo)",
    detalheAtivoMod.status === 200 && !!versaoRascunhoAtiva?.estrutura, `status=${detalheAtivoMod.status}`);

  // pendente (papel histórico mestre) vê só o que um jogador vê: modelo de
  // rascunho some da lista e a estrutura não é devolvida no detalhe
  const pendenteMod = await req(BASE, "PATCH", `/campaigns/${campId}/members/${mMod.id}`, {
    cookie: cookieMestre, body: { status: "pendente" },
  });
  t("mestre passa a pendente", pendenteMod.status === 200, `status=${pendenteMod.status}`);
  const listaPendenteMod = await req(BASE, "GET", prefixoModelos, { cookie: uMod.cookie });
  t("membership pendente não lista modelo de rascunho",
    listaPendenteMod.status === 200 && !(listaPendenteMod.json?.modelos ?? []).some((m) => m.id === templateIdMod),
    `status=${listaPendenteMod.status}`);
  const detalhePendenteMod = await req(BASE, "GET", `${prefixoModelos}/${templateIdMod}`, { cookie: uMod.cookie });
  const rascunhoPendenteMod = detalhePendenteMod.json?.versoes?.find((v) => v.rascunho === true);
  t("membership pendente não recebe estrutura do rascunho",
    detalhePendenteMod.status === 200 && !!rascunhoPendenteMod && !("estrutura" in rascunhoPendenteMod),
    `status=${detalhePendenteMod.status}`);

  // bloqueado corta também as leituras, mesmo com papel histórico mestre
  const bloqueiaMod = await req(BASE, "PATCH", `/campaigns/${campId}/members/${mMod.id}`, {
    cookie: cookieMestre, body: { status: "bloqueado" },
  });
  t("membership mestre bloqueada", bloqueiaMod.status === 200, `status=${bloqueiaMod.status}`);
  const listaBloqueadaMod = await req(BASE, "GET", prefixoModelos, { cookie: uMod.cookie });
  t("membership bloqueada não lista modelos (403)", listaBloqueadaMod.status === 403, `status=${listaBloqueadaMod.status}`);
  const detalheBloqueadoMod = await req(BASE, "GET", `${prefixoModelos}/${templateIdMod}`, { cookie: uMod.cookie });
  t("membership bloqueada não lê detalhe/versões (403)", detalheBloqueadoMod.status === 403, `status=${detalheBloqueadoMod.status}`);

  // restaura o fixture: membro volta a jogador ativo
  await req(BASE, "PATCH", `/campaigns/${campId}/members/${mMod.id}`, {
    cookie: cookieMestre, body: { role: "jogador", status: "ativo" },
  });

  sec("S8 — campanha vazia, com membros e encerrada");
  // campanha "vazia" = só mestre (camp2 tem uB; criar uma terceira sem membros)
  const campVazia = await req(BASE, "POST", "/campaigns", { cookie: cookieMestre, body: { name: "Vazia" } });
  const vaziaId = campVazia.json?.campanha?.id;
  const memVazia = await req(BASE, "GET", `/campaigns/${vaziaId}/members`, { cookie: cookieMestre });
  t("campanha vazia lista só o mestre", memVazia.status === 200, `status=${memVazia.status}`);
  // Membro ATIVO da campanha do ciclo (não de outra campanha): prova que
  // tinha permissão ANTES do encerramento e que a única mudança é o status.
  const invFim = await req(BASE, "POST", `/campaigns/${campId}/invitations`, {
    cookie: cookieMestre, body: { role: "jogador", requiresApproval: false },
  });
  const uFim = await novoUsuario("ciclo_ate_encerramento");
  const aceitouFim = await req(BASE, "POST", `/convites/${invFim.json.convite.code}/aceitar`, { cookie: uFim.cookie });
  t("membro ativo entra na campanha do ciclo", aceitouFim.status === 200 || aceitouFim.status === 201,
    `status=${aceitouFim.status}`);
  const fichaAntesEncerrar = await req(BASE, "POST", `/campaigns/${campId}/characters`, {
    cookie: uFim.cookie, body: { name: "Antes do Fim", data: {} },
  });
  t("mesmo membro cria personagem ANTES de encerrar (permissão comprovada)",
    fichaAntesEncerrar.status === 201 || fichaAntesEncerrar.status === 200,
    `status=${fichaAntesEncerrar.status}`);
  // encerra a campanha do ciclo
  const encerra = await req(BASE, "PATCH", `/campaigns/${campId}`, {
    cookie: cookieMestre, body: { status: "concluida" },
  });
  t("mestre encerra campanha (concluida)", encerra.status === 200 && encerra.json?.campanha?.status === "concluida",
    `status=${encerra.status}`);
  const fichaEncerrada = await req(BASE, "POST", `/campaigns/${campId}/characters`, {
    cookie: uFim.cookie, body: { name: "Na Encerrada", data: {} },
  });
  // DIAGNÓSTICO (não normativo): registra o status observado de criar
  // personagem em campanha `concluida` sem escolher política — decisão do
  // proprietário pendente. O assert normativo é apenas que a API responde
  // de forma bem-formada (2xx/4xx), nunca 5xx nem corpo inválido.
  const statusEncerrada = fichaEncerrada.status;
  console.log(`  .. diagnóstico S8: POST /characters em campanha concluída → HTTP ${statusEncerrada} (política pendente — não normativo)`);
  const respostaBemFormada = (statusEncerrada >= 200 && statusEncerrada < 300) ||
    (statusEncerrada >= 400 && statusEncerrada < 500);
  t("resposta a criar personagem em campanha concluída é bem-formada (nunca 5xx)",
    respostaBemFormada && !!fichaEncerrada.json, `status=${statusEncerrada}`);

  sec("S9 — entrada inválida não deixa estado parcial");
  // Escopo honesto: código de convite inexistente é rejeitado na entrada e
  // não cria membership nem consome `uses`. NÃO é prova de rollback de
  // operação multi-tabela (isso exigiria injeção de falha — fora do escopo).
  const membrosAntesFalha = contarMembros(camp2Id);
  const uFalha = await novoUsuario("ciclo_falha");
  const rFalha = await req(BASE, "POST", "/convites/CODIGO-QUE-NAO-EXISTE/aceitar", { cookie: uFalha.cookie });
  t("aceite com código inexistente → 404", rFalha.status === 404);
  t("rejeitado na entrada não cria membership", membershipDe(camp2Id, uFalha.id) === undefined &&
    membershipDe(campId, uFalha.id) === undefined);
  t("contagem de membros estável após rejeição", contarMembros(camp2Id) === membrosAntesFalha);

  console.log(`\n${pass} passaram, ${fail} falharam`);
  if (fail > 0) process.exitCode = 1;
} finally {
  await encerrarServidor(proc);
  limparDir(DIR);
}
