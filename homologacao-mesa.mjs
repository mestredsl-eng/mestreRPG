// Homologação — mesa multiplayer (FASE 2, Issue #33).
// Mestre + 2 jogadores 100% sintéticos (teste-base.mjs) com clientes
// socket.io reais: entrada/saída/reconexão, chat público/privado,
// rolagens compartilhadas, turno e ampulheta do mestre, permissões e
// persistência após reinício do servidor.
import crypto from "node:crypto";
import { io as ioClient } from "socket.io-client";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, comDb, abrirDb, sessao, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("mesa");
const BANCO = `${DIR}/teste.db`;
const ARQ = `${DIR}/arq`, BKS = `${DIR}/bks`;

await prepararBanco(BANCO);
const porta = await portaLivre();
const BASE = `http://localhost:${porta}`;
let proc, ids, cm, cj1, cj2, sid, sockM, sockMAlt, sockJ1, sockJ2;

function conectar(cookie) {
  const token = decodeURIComponent(cookie.split("=")[1]);
  return ioClient(BASE, {
    path: "/socket.io",
    transports: ["websocket", "polling"],
    extraHeaders: { cookie: `mestre_rpg_session=${encodeURIComponent(token)}` },
    reconnection: false,
  });
}
const pronto = (s) => new Promise((res, rej) => {
  s.on("connect", res);
  s.on("connect_error", rej);
});
function esperar(socket, evento, timeout = 8000, pred) {
  return new Promise((resolve, reject) => {
    const h = (d) => {
      if (pred && !pred(d)) return;
      clearTimeout(t); socket.off(evento, h); resolve(d);
    };
    const t = setTimeout(() => { socket.off(evento, h); reject(new Error(`timeout ${evento}`)); }, timeout);
    socket.on(evento, h);
  });
}
const msgContent = (d) => d?.content ?? "";
const emitirCb = (socket, evento, payload) => new Promise((resolve) => socket.emit(evento, payload, resolve));

async function entrar(socket, sessionId) {
  await pronto(socket);
  return emitirCb(socket, "mesa:entrar", { sessionId });
}

try {
  proc = subirServidor(porta, { banco: BANCO, arquivos: ARQ, backups: BKS });
  proc.stderr.on("data", (d) => process.stderr.write(d));
  await esperarSaudavel(BASE, proc);

  const cenario = await criarCenario(BASE, BANCO, {
    jogadores: { jogador1: "mesa_j1", jogador2: "mesa_j2" },
    config: {
      hp: { habilitado: true, base: 100, porNivel: 10, campoId: "for", edicaoPor: "ambos" },
    },
  });
  ids = {
    admin: cenario.adminId, j1: cenario.jogadores.jogador1.id, j2: cenario.jogadores.jogador2.id,
    camp: cenario.campId,
    charJ1: cenario.novoPersonagem(cenario.jogadores.jogador1.membershipId, "PJ Mesa 1"),
    charJ2: cenario.novoPersonagem(cenario.jogadores.jogador2.membershipId, "PJ Mesa 2"),
  };
  // membership ids p/ ordem de turnos
  const memb = (uid) => comDb(BANCO, (db) => db.prepare("select id from memberships where campaign_id=? and user_id=?").get(ids.camp, uid).id);
  ids.membJ1 = memb(ids.j1); ids.membJ2 = memb(ids.j2); ids.membM = cenario.membMestre;
  cm = cenario.cookieMestre; cj1 = cenario.jogadores.jogador1.cookie; cj2 = cenario.jogadores.jogador2.cookie;

  // Sessão criada pela API (mestre)
  const sess = await req(BASE, "POST", `/campaigns/${ids.camp}/sessoes`, { cookie: cm, body: { name: "Sessão E2E" } });
  t("sessão criada pelo mestre", sess.status === 201 || sess.status === 200, `status=${sess.status}`);
  sid = sess.json?.sessao?.id ?? sess.json?.id;
  t("sessionId obtido", !!sid);

  // ===== Entrada e presença =====
  sec("Entrada, presença e reconexão");
  sockM = conectar(cm); sockJ1 = conectar(cj1); sockJ2 = conectar(cj2);
  // listeners de presença ANTES de qualquer entrada — mesa:presenca é
  // emitida durante mesa:entrar e não pode passar despercebido.
  const presencas = [];
  const hPres = (d) => { if (d?.sessionId === sid) presencas.push(d); };
  sockM.on("mesa:presenca", hPres);
  const [rM, rJ1, rJ2] = await Promise.all([entrar(sockM, sid), entrar(sockJ1, sid), entrar(sockJ2, sid)]);
  t("mestre entra como mestre", rM.ok === true && rM.papel === "mestre", JSON.stringify(rM).slice(0, 120));
  t("jogador1 entra como jogador", rJ1.ok === true && rJ1.papel === "jogador", JSON.stringify(rJ1).slice(0, 120));
  t("jogador2 entra", rJ2.ok === true, JSON.stringify(rJ2).slice(0, 120));

  // espera ativa: a presença completa (3 participantes) tem que chegar;
  // MRPG_PRESENCA_FALSO=1 é o controle de resistência — ids impossíveis → deve FALHAR
  const idsEsp = process.env.MRPG_PRESENCA_FALSO === "1"
    ? ["fake-mestre", "fake-j1", "fake-j2"]
    : [ids.admin, ids.j1, ids.j2];
  let completa = null;
  const limitePres = Date.now() + 8000;
  while (Date.now() < limitePres) {
    completa = [...presencas].reverse().find((d) =>
      d?.sessionId === sid && idsEsp.every((id) => (d.online ?? []).includes(id)));
    if (completa) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const ultimo = [...presencas].reverse().find((d) => d?.sessionId === sid);
  t("evento mesa:presenca emitido para a sala", presencas.length > 0 && Array.isArray(ultimo?.online),
    `eventos=${presencas.length}`);
  t("presença contém os 3 participantes esperados",
    !!completa && completa.online.length === idsEsp.length,
    JSON.stringify(completa ?? ultimo).slice(0, 200));
  sockM.off("mesa:presenca", hPres);

  // ===== Chat =====
  sec("Chat público e privado");
  {
    const ouvinteJ2 = esperar(sockJ2, "mesa:mensagem", 8000, (d) => /Olá mesa/.test(msgContent(d)));
    const r = await emitirCb(sockJ1, "mesa:mensagem", { sessionId: sid, content: "Olá mesa!", clientId: "msg-1" });
    t("mensagem pública aceita", r.ok === true, JSON.stringify(r));
    const msg = await ouvinteJ2;
    t("jogador2 recebeu a mensagem pública", /Olá mesa/.test(msgContent(msg)), JSON.stringify(msg).slice(0, 140));

    // privada J1 → mestre: J2 não deve ver
    let viuPrivada = false;
    const hJ2 = (d) => { if (/segredo/i.test(msgContent(d))) viuPrivada = true; };
    sockJ2.on("mesa:mensagem", hJ2);
    const ouvinteM = esperar(sockM, "mesa:mensagem", 8000, (d) => /segredo/.test(msgContent(d)));
    await emitirCb(sockJ1, "mesa:mensagem", { sessionId: sid, content: "segredo do j1", visibilidade: "privada", destinatarioUserId: ids.admin });
    const mp = await ouvinteM;
    t("mestre recebeu mensagem privada", /segredo/.test(msgContent(mp)), JSON.stringify(mp).slice(0, 140));
    await new Promise((r) => setTimeout(r, 400));
    t("jogador2 NÃO recebeu privada", !viuPrivada);
    sockJ2.off("mesa:mensagem", hJ2);

    // secreta só mestre
    const rSec = await emitirCb(sockJ1, "mesa:mensagem", { sessionId: sid, content: "x", visibilidade: "secreta" });
    t("jogador não envia secreta → erro", rSec.ok === false, JSON.stringify(rSec));
    const rSecM = await emitirCb(sockM, "mesa:mensagem", { sessionId: sid, content: "plano secreto", visibilidade: "secreta" });
    t("mestre envia secreta → ok", rSecM.ok === true, JSON.stringify(rSecM));
  }

  // ===== Rolagens compartilhadas =====
  sec("Rolagens na mesa");
  {
    const ouvinte = esperar(sockJ2, "mesa:rolagem");
    const r = await emitirCb(sockJ1, "mesa:rolar", {
      sessionId: sid, dados: [{ sides: 20, count: 2 }], motivo: "ataque", visibilidade: "publica",
    });
    t("rolagem livre aceita", r.ok === true, JSON.stringify(r).slice(0, 140));
    const roll = await ouvinte;
    t("jogador2 recebeu mesa:rolagem", Array.isArray(roll?.dados) || Array.isArray(roll?.resultados) || !!roll?.total, JSON.stringify(roll).slice(0, 160));

    // rolagem de teste do mestre no personagem do j1
    const pedir = await emitirCb(sockM, "mesa:teste:pedir", {
      sessionId: sid, characterId: ids.charJ1, campoId: "for", dadosLados: 10, visibilidade: "publica",
    });
    t("mestre pede teste D10", pedir.ok === true && !!(pedir.testId ?? pedir.id), JSON.stringify(pedir).slice(0, 160));
    const testId = pedir.testId ?? pedir.id;
    const rolar = await emitirCb(sockJ1, "mesa:teste:rolar", { testId });
    t("dono rola o próprio teste → 200", rolar.ok === true, JSON.stringify(rolar).slice(0, 140));
    const rolar2 = await emitirCb(sockJ1, "mesa:teste:rolar", { testId });
    t("re-rolar teste já rolado → idempotente", rolar2.ok === true && (rolar2.jaRolado === true || rolar2.status === "rolado"), JSON.stringify(rolar2).slice(0, 120));

    // TEST-1: decisão só consome teste rolado, uma única vez, sem replay.
    const contarDecisoes = () => comDb(BANCO, (db) =>
      db.prepare("select count(*) c from chat_messages where session_id=? and kind='decisao'").get(sid).c);
    const pendente = await emitirCb(sockM, "mesa:teste:pedir", {
      sessionId: sid, characterId: ids.charJ1, campoId: "for", dadosLados: 10, visibilidade: "publica",
    });
    const pendenteId = pendente.testId ?? pendente.id;
    const decisoesAntesInvalidos = contarDecisoes();
    const tentarPendente = await emitirCb(sockM, "mesa:teste:decidir", {
      testId: pendenteId, outcome: "acerto", nota: "não deve decidir sem rolagem",
    });
    const statusPendente = comDb(BANCO, (db) =>
      db.prepare("select status from tests where id=?").get(pendenteId)?.status);
    t("TEST-1: pendente não pode ser decidido", tentarPendente?.ok === false && statusPendente === "pendente",
      JSON.stringify({ ack: tentarPendente, status: statusPendente }));

    const cancelado = await emitirCb(sockM, "mesa:teste:pedir", {
      sessionId: sid, characterId: ids.charJ1, campoId: "for", dadosLados: 10, visibilidade: "publica",
    });
    const canceladoId = cancelado.testId ?? cancelado.id;
    const dbCancelar = abrirDb(BANCO);
    try {
      dbCancelar.prepare("update tests set status='cancelado' where id=?").run(canceladoId);
    } finally {
      dbCancelar.close();
    }
    const tentarCancelado = await emitirCb(sockM, "mesa:teste:decidir", {
      testId: canceladoId, outcome: "erro", nota: "não deve reabrir teste cancelado",
    });
    const statusCancelado = comDb(BANCO, (db) =>
      db.prepare("select status from tests where id=?").get(canceladoId)?.status);
    t("TEST-1: cancelado não pode ser ressuscitado", tentarCancelado?.ok === false && statusCancelado === "cancelado",
      JSON.stringify({ ack: tentarCancelado, status: statusCancelado }));
    t("TEST-1: estados inválidos não geram decisão no chat",
      contarDecisoes() === decisoesAntesInvalidos);

    // Segundo socket autenticado como Mestre: concorrência real entre duas sessões.
    sockMAlt = conectar(cm);
    const entradaAlt = await entrar(sockMAlt, sid);
    t("TEST-1: segunda sessão do Mestre entra", entradaAlt?.ok === true && entradaAlt?.papel === "mestre",
      JSON.stringify(entradaAlt).slice(0, 120));
    const eventosDecisao = [];
    const ouvirDecisao = (evento) => { if (evento?.testId === testId) eventosDecisao.push(evento); };
    sockJ2.on("mesa:decisao", ouvirDecisao);
    const decisoesAntesCorrida = contarDecisoes();
    const [decisaoA, decisaoB] = await Promise.all([
      emitirCb(sockM, "mesa:teste:decidir", {
        testId, outcome: "acerto", nota: "decisão concorrente A — homologação",
      }),
      emitirCb(sockMAlt, "mesa:teste:decidir", {
        testId, outcome: "erro", nota: "decisão concorrente B — homologação",
      }),
    ]);
    await new Promise((resolve) => setTimeout(resolve, 150));
    const linhaDecidida = comDb(BANCO, (db) =>
      db.prepare("select status, outcome from tests where id=?").get(testId));
    const vencedora = decisaoA?.ok === true ? "acerto" : decisaoB?.ok === true ? "erro" : null;
    t("TEST-1: corrida de duas decisões aceita exatamente uma",
      (decisaoA?.ok === true) !== (decisaoB?.ok === true),
      JSON.stringify({ decisaoA, decisaoB }));
    t("TEST-1: resultado persistido é o da única decisão vencedora",
      linhaDecidida?.status === "decidido" && linhaDecidida?.outcome === vencedora,
      JSON.stringify({ linhaDecidida, vencedora }));
    t("TEST-1: corrida emite exatamente um evento público",
      eventosDecisao.length === 1, "eventos=" + eventosDecisao.length);
    t("TEST-1: corrida grava exatamente uma mensagem de decisão",
      contarDecisoes() === decisoesAntesCorrida + 1);
    const replay = await emitirCb(sockM, "mesa:teste:decidir", {
      testId, outcome: vencedora, nota: "replay não pode sobrescrever o resultado",
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const linhaAposReplay = comDb(BANCO, (db) =>
      db.prepare("select status, outcome from tests where id=?").get(testId));
    t("TEST-1: replay é rejeitado sem reescrever resultado",
      replay?.ok === false && linhaAposReplay?.status === "decidido" && linhaAposReplay?.outcome === vencedora,
      JSON.stringify({ replay, linhaAposReplay }));
    t("TEST-1: replay não duplica evento nem mensagem",
      eventosDecisao.length === 1 && contarDecisoes() === decisoesAntesCorrida + 1,
      "eventos=" + eventosDecisao.length + ", chat=" + (contarDecisoes() - decisoesAntesCorrida));
    sockJ2.off("mesa:decisao", ouvirDecisao);

    // ===== Issue #147: metadados completos e convenção D10 =====
    // rolagem de teste chega ao ouvinte com papel, solicitante, campo
    // e avaliação por dado — tudo derivado no servidor.
    const ouvinteTeste = esperar(sockJ2, "mesa:rolagem");
    const pedir2 = await emitirCb(sockM, "mesa:teste:pedir", {
      sessionId: sid, characterId: ids.charJ1, campoId: "for", visibilidade: "publica",
    });
    t("mestre pede segundo teste D10", pedir2.ok === true, JSON.stringify(pedir2).slice(0, 140));
    const testId2 = pedir2.testId ?? pedir2.id;
    const rolarT2 = await emitirCb(sockJ1, "mesa:teste:rolar", { testId: testId2 });
    t("dono rola segundo teste", rolarT2.ok === true, JSON.stringify(rolarT2).slice(0, 120));
    const rollTeste = await ouvinteTeste;
    t("evento de teste traz papel do rolador", rollTeste?.papel === "jogador", JSON.stringify(rollTeste?.papel));
    t("evento de teste traz solicitante (mestre)", typeof rollTeste?.solicitante === "string" && rollTeste.solicitante.length > 0, JSON.stringify(rollTeste?.solicitante));
    t("evento de teste traz personagem", rollTeste?.characterName === "J1" || typeof rollTeste?.characterName === "string", JSON.stringify(rollTeste?.characterName));
    t("evento de teste traz campo validado", rollTeste?.campo?.rotulo === "For" || typeof rollTeste?.campo?.rotulo === "string", JSON.stringify(rollTeste?.campo));
    const av = rollTeste?.d10?.avaliacao;
    t("d10.avaliacao tem um item por dado", Array.isArray(av) && av.length === (rollTeste?.count ?? rollTeste?.dados?.length ?? -1), JSON.stringify(av?.length));
    t("avaliacao respeita convenção face/classe",
      Array.isArray(av) && av.every((a) =>
        a.face === (a.valor === 10 ? 0 : a.valor)
        && (a.valor === 10 ? a.classe === "acerto_critico" && a.sucesso === true
          : a.valor === 1 ? a.classe === "erro_critico" && a.sucesso === false
          : true)),
      JSON.stringify(av?.slice(0, 3)));
    t("sucessos/falhas batem com a avaliação", !av || (rollTeste.d10.sucessos === av.filter((a) => a.sucesso).length && rollTeste.d10.falhas === av.filter((a) => !a.sucesso).length), JSON.stringify(rollTeste?.d10));

    // rolagem livre D10 do lançador: papel + avaliacao no evento público
    const ouvinteD10 = esperar(sockJ1, "mesa:rolagem");
    const rD10 = await emitirCb(sockJ2, "mesa:rolar", {
      sessionId: sid, dados: [{ sides: 10, count: 4 }],
      d10: { positivos: 4, negativos: 0 }, visibilidade: "publica",
    });
    t("rolagem livre D10 aceita", rD10.ok === true && Array.isArray(rD10.d10?.avaliacao), JSON.stringify(rD10.d10).slice(0, 140));
    const rollD10 = await ouvinteD10;
    t("evento livre D10 traz papel e avaliacao", rollD10?.papel === "jogador" && Array.isArray(rollD10?.d10?.avaliacao), JSON.stringify({ papel: rollD10?.papel, av: rollD10?.d10?.avaliacao?.length }));
  }

  // ===== N-EFEITOS-1 — efeito real modificando D10 futuro =====
  sec("N-EFEITOS-1 — Buff ativo altera D10 futuro do alvo");
  {
    // Este cenário usa somente o banco temporário da homologação. O campo
    // de Poder é vinculado ao ruleset ativo, e o efeito é aplicado pelo
    // endpoint HTTP após decisão D10 real persistida pelo socket.
    const dbEfeitos = abrirDb(BANCO);
    try {
      const personagemOrigem = dbEfeitos.prepare(
        "select template_version_id, data from characters where id=?",
      ).get(ids.charJ1);
      const personagemAlvo = dbEfeitos.prepare(
        "select data from characters where id=?",
      ).get(ids.charJ2);
      const regraAtiva = dbEfeitos.prepare(
        "select id from rule_sets where campaign_id=? and is_active=1 limit 1",
      ).get(ids.camp);
      t("fixture de ficha/ruleset disponível",
        !!personagemOrigem?.template_version_id && !!regraAtiva,
        JSON.stringify({ template: personagemOrigem?.template_version_id, ruleset: regraAtiva?.id }));

      if (personagemOrigem?.template_version_id && regraAtiva) {
        const versao = dbEfeitos.prepare(
          "select structure from sheet_versions where id=?",
        ).get(personagemOrigem.template_version_id);
        const estrutura = JSON.parse(versao.structure);
        const secao = estrutura.secoes?.[0];
        if (!secao) throw new Error("fixture sem seção de ficha");
        if (!secao.campos.some((campo) => campo.id === "poder_aura")) {
          secao.campos.push({
            id: "poder_aura", label: "Aura", tipo: "inteiro", semantico: "poder",
            usadoEmTestes: true, regra: { kind: "poder", key: "aura" },
          });
          dbEfeitos.prepare("update sheet_versions set structure=? where id=?")
            .run(JSON.stringify(estrutura), personagemOrigem.template_version_id);
        }
        const dataOrigem = JSON.parse(personagemOrigem.data || "{}");
        dataOrigem.poder_aura = 3;
        dbEfeitos.prepare("update characters set data=? where id=?")
          .run(JSON.stringify(dataOrigem), ids.charJ1);
        const dataAlvo = JSON.parse(personagemAlvo?.data || "{}");
        dataAlvo.for = 5;
        dbEfeitos.prepare("update characters set data=? where id=?")
          .run(JSON.stringify(dataAlvo), ids.charJ2);

        const definicaoAura = {
          key: "vigor", categoria: "buff", magnitude: 2, unidade: "dados_d10",
          duracaoRodadas: 2, politicaAcumulo: "acumular", maxStacks: 1,
          modificadorD10: "bonus_dados",
        };
        const regraExistente = dbEfeitos.prepare(
          "select id from rule_definitions where rule_set_id=? and kind='poder' and key='aura'",
        ).get(regraAtiva.id);
        if (regraExistente) {
          dbEfeitos.prepare("update rule_definitions set definition=?, updated_at=? where id=?")
            .run(JSON.stringify({ efeitos: [definicaoAura] }), Date.now(), regraExistente.id);
        } else {
          dbEfeitos.prepare(
            "insert into rule_definitions (id,rule_set_id,kind,key,name,category,parent_key,definition,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)",
          ).run(
            crypto.randomUUID(), regraAtiva.id, "poder", "aura", "Aura", "Buff", null,
            JSON.stringify({ efeitos: [definicaoAura] }), Date.now(), Date.now(),
          );
        }
      }
    } finally {
      dbEfeitos.close();
    }

    const encontroCriado = await req(BASE, "POST", `/campaigns/${ids.camp}/encontros`, {
      cookie: cm,
      body: {
        requestId: "efeitos-e2e-" + crypto.randomUUID(),
        nome: "Homologação de Buff D10",
        participantes: [
          { tipo: "jogador", membershipId: ids.membJ1, characterId: ids.charJ1 },
          { tipo: "jogador", membershipId: ids.membJ2, characterId: ids.charJ2 },
        ],
      },
    });
    t("encontro com os dois personagens criado", encontroCriado.status === 201,
      JSON.stringify(encontroCriado.json).slice(0, 220));

    if (encontroCriado.status === 201) {
      const encontroId = encontroCriado.json?.encontro?.id;
      const dbEncontro = abrirDb(BANCO);
      let atorOrigem, atorAlvo, indiceOrigem, indiceAlvo;
      try {
        const row = dbEncontro.prepare(
          "select ordem, participantes from combat_encounters where id=?",
        ).get(encontroId);
        const ordem = JSON.parse(row.ordem);
        const participantes = JSON.parse(row.participantes);
        atorOrigem = participantes.find((p) => p.characterId === ids.charJ1)?.atorId;
        atorAlvo = participantes.find((p) => p.characterId === ids.charJ2)?.atorId;
        indiceOrigem = ordem.indexOf(atorOrigem);
        indiceAlvo = ordem.indexOf(atorAlvo);
        if (!atorOrigem || !atorAlvo || indiceOrigem < 0 || indiceAlvo < 0) {
          throw new Error("identidades congeladas do encontro ausentes");
        }
        // A iniciativa real do encontro é preservada; o fixture posiciona
        // o cursor no ator escolhido para tornar o cenário determinístico.
        dbEncontro.prepare("update combat_encounters set atual=? where id=?")
          .run(indiceOrigem, encontroId);
      } finally {
        dbEncontro.close();
      }

      const pedirAcao = async (socket, characterId, campoId, categoria, acao) =>
        emitirCb(socket, "mesa:teste:pedir", {
          sessionId: sid, characterId, encontroId, campoId,
          acaoCategoria: categoria, acao, visibilidade: "publica",
        });

      // Declara o teste do alvo antes do Buff, mas deixa a rolagem pendente.
      // O efeito deve ser considerado no instante do D10, não no instante da declaração.
      const dbAlvoAntesBuff = abrirDb(BANCO);
      dbAlvoAntesBuff.prepare("update combat_encounters set atual=? where id=?")
        .run(indiceAlvo, encontroId);
      dbAlvoAntesBuff.close();
      const pedidoAlvoAntesBuff = await pedirAcao(
        sockJ2, ids.charJ2, "for", "investigacao", "Investigar (declaração pré-Buff)",
      );
      t("alvo declara D10 antes do Buff e mantém teste pendente",
        pedidoAlvoAntesBuff?.ok === true, JSON.stringify(pedidoAlvoAntesBuff).slice(0, 180));
      const testIdAlvo = pedidoAlvoAntesBuff?.id ?? pedidoAlvoAntesBuff?.testId;
      const dbOrigemAntesBuff = abrirDb(BANCO);
      dbOrigemAntesBuff.prepare("update combat_encounters set atual=? where id=?")
        .run(indiceOrigem, encontroId);
      dbOrigemAntesBuff.close();

      const pedidoOrigem = await pedirAcao(
        sockJ1, ids.charJ1, "poder_aura", "investigacao", "Conjurar Aura",
      );
      t("Poder Aura cria ação D10 vinculada ao encontro",
        pedidoOrigem?.ok === true, JSON.stringify(pedidoOrigem).slice(0, 180));
      if (pedidoOrigem?.ok === true) {
        const testIdOrigem = pedidoOrigem.id ?? pedidoOrigem.testId;
        const dbRulesetAntesRoll = abrirDb(BANCO);
        let regraAuraAntesRoll;
        let definitionAuraOriginal;
        let updatedAtAuraOriginal;
        try {
          const ruleSetIdAntesRoll = dbRulesetAntesRoll.prepare(
            "select id from rule_sets where campaign_id=? and is_active=1 limit 1",
          ).get(ids.camp)?.id;
          regraAuraAntesRoll = ruleSetIdAntesRoll ? dbRulesetAntesRoll.prepare(
            "select id, definition, updated_at from rule_definitions where rule_set_id=? and kind='poder' and key='aura'",
          ).get(ruleSetIdAntesRoll) : null;
          if (!regraAuraAntesRoll) throw new Error("regra Aura ausente antes da rolagem");
          definitionAuraOriginal = JSON.parse(regraAuraAntesRoll.definition);
          updatedAtAuraOriginal = regraAuraAntesRoll.updated_at;
          const efeitosAuraOriginais = Array.isArray(definitionAuraOriginal.efeitos)
            ? definitionAuraOriginal.efeitos : [];
          const definitionAuraAlterada = {
            ...definitionAuraOriginal,
            efeitos: efeitosAuraOriginais.map((efeito) => ({
              ...efeito,
              magnitude: typeof efeito.magnitude === "number" ? efeito.magnitude + 1 : efeito.magnitude,
            })),
          };
          dbRulesetAntesRoll.prepare("update rule_definitions set definition=?, updated_at=? where id=?")
            .run(JSON.stringify(definitionAuraAlterada), Number(updatedAtAuraOriginal) + 1000, regraAuraAntesRoll.id);
        } finally {
          dbRulesetAntesRoll.close();
        }
        let rolagemRulesetDivergente;
        const dbRulesetRestaurar = abrirDb(BANCO);
        try {
          rolagemRulesetDivergente = await emitirCb(
            sockM, "mesa:teste:rolar", { testId: testIdOrigem },
          );
          t("socket rejeita D10 quando ruleset muda após a declaração",
            rolagemRulesetDivergente?.ok === false,
            JSON.stringify(rolagemRulesetDivergente).slice(0, 200));
        } finally {
          dbRulesetRestaurar.prepare("update rule_definitions set definition=?, updated_at=? where id=?")
            .run(JSON.stringify(definitionAuraOriginal), updatedAtAuraOriginal, regraAuraAntesRoll.id);
          dbRulesetRestaurar.close();
        }
        const rolagemOrigem = await emitirCb(sockM, "mesa:teste:rolar", { testId: testIdOrigem });
        t("primeira rolagem vinculada aceita antes da ativação do Buff",
          rolagemOrigem?.ok === true
            && rolagemOrigem.modificadorEfeitosDados === 0
            && rolagemOrigem.count === 3,
          JSON.stringify(rolagemOrigem).slice(0, 220));

        if (rolagemOrigem?.ok === true) {
          const decisao = await emitirCb(sockM, "mesa:teste:decidir", {
            testId: testIdOrigem,
            outcome: "acerto",
            nota: "Homologação: o Mestre confirma a aplicação da Aura.",
            alvosEfeitoConfirmado: [ids.charJ2],
          });
          t("Mestre decide o D10 e confirma o alvo do Buff",
            decisao?.ok === true, JSON.stringify(decisao).slice(0, 180));

          if (decisao?.ok === true) {
            const aplicarBuff = await req(
              BASE, "POST", `/campaigns/${ids.camp}/encontros/${encontroId}/efeitos`,
              {
                cookie: cm,
                body: {
                  operacao: "aplicar",
                  requestId: "buff-mesa-e2e-" + crypto.randomUUID(),
                  actionRequestId: `teste:${encontroId}:${testIdOrigem}`,
                  efeitoKey: "aura.vigor",
                  targetCharacterId: ids.charJ2,
                  motivo: "O Mestre confirmou o Buff Aura na homologação multiplayer.",
                },
              },
            );
            t("endpoint grava Buff tipado para o alvo", aplicarBuff.status === 200,
              JSON.stringify(aplicarBuff.json).slice(0, 200));

            if (aplicarBuff.status === 200) {
              const dbTurno = abrirDb(BANCO);
              try {
                dbTurno.prepare("update combat_encounters set atual=? where id=?")
                  .run(indiceAlvo, encontroId);
              } finally {
                dbTurno.close();
              }

              if (testIdAlvo) {
                const ouvirRollAlvo = esperar(
                  sockJ2, "mesa:rolagem", 10000,
                  (evento) => evento?.testId === testIdAlvo,
                ).catch(() => null);
                const rollAlvo = await emitirCb(sockM, "mesa:teste:rolar", { testId: testIdAlvo });
                const eventoRollAlvo = await ouvirRollAlvo;
                t("D10 futuro recebe bônus ativo de +2 dados",
                  rollAlvo?.ok === true
                    && rollAlvo.modificadorEfeitosDados === 2
                    && rollAlvo.count === 7
                    && rollAlvo.d10?.lancados === 7,
                  JSON.stringify(rollAlvo).slice(0, 240));
                t("evento multiplayer transmite o modificador aplicado",
                  eventoRollAlvo?.modificadorEfeitosDados === 2
                    && eventoRollAlvo?.count === 7
                    && eventoRollAlvo?.d10?.lancados === 7,
                  JSON.stringify({
                    modificador: eventoRollAlvo?.modificadorEfeitosDados,
                    count: eventoRollAlvo?.count,
                    lancados: eventoRollAlvo?.d10?.lancados,
                  }));

                const persistida = comDb(BANCO, (db) => db.prepare(
                  "select dice, results from rolls where reason=? order by created_at desc limit 1",
                ).get(`teste:${testIdAlvo}`));
                const dadosPersistidos = persistida?.results
                  ? JSON.parse(persistida.results) : null;
                const poolPersistido = persistida?.dice ? JSON.parse(persistida.dice) : [];
                t("ledger da rolagem persiste count e modifier D10",
                  poolPersistido?.[0]?.count === 7
                    && dadosPersistidos?.modificadorEfeitosDados === 2
                    && dadosPersistidos?.d10?.lancados === 7,
                  JSON.stringify({ poolPersistido, modifier: dadosPersistidos?.modificadorEfeitosDados }));
              }
            }
          }
        }
      }
      const encerrarEncontroTeste = await req(
        BASE, "POST", `/campaigns/${ids.camp}/encontros/${encontroId}/encerrar`,
        { cookie: cm, body: { requestId: "encerrar-efeitos-e2e-" + crypto.randomUUID() } },
      );
      t("encontro de homologação encerrado", encerrarEncontroTeste.status === 200,
        JSON.stringify(encerrarEncontroTeste.json).slice(0, 140));
    }
  }

  // ===== Turnos e ampulheta (só mestre) =====
  sec("Turnos e temporizador — controle do mestre");
  {
    const rNegado = await emitirCb(sockJ1, "mesa:turno", { sessionId: sid, acao: "iniciar" });
    t("jogador NÃO controla turno", rNegado.ok === false, JSON.stringify(rNegado));
    const rTimerNegado = await emitirCb(sockJ1, "mesa:timer", { sessionId: sid, acao: "iniciar", duracaoSegundos: 60 });
    t("jogador NÃO controla timer", rTimerNegado.ok === false, JSON.stringify(rTimerNegado));

    const ordem = [ids.membJ1, ids.membJ2, ids.membM];
    const ini = await emitirCb(sockM, "mesa:turno", { sessionId: sid, acao: "iniciar", ordem });
    t("mestre inicia turnos", ini.ok === true && ini.turnos?.ativo === true, JSON.stringify(ini).slice(0, 160));
    const av = await emitirCb(sockM, "mesa:turno", { sessionId: sid, acao: "avancar" });
    t("avançar turno → atual=1", av.ok === true && av.turnos?.atual === 1, JSON.stringify(av.turnos).slice(0, 120));

    const iniciativaEvt = esperar(sockJ1, "mesa:turnos", 8000,
      (evento) => Array.isArray(evento?.turnos?.iniciativa));
    const iniciativa = await emitirCb(sockM, "mesa:turno", { sessionId: sid, acao: "iniciativa", dados: 2 });
    const estadoIniciativa = await iniciativaEvt;
    const resultados = estadoIniciativa.turnos.iniciativa;
    t("mestre rola e transmite iniciativa dos jogadores", iniciativa.ok === true
      && estadoIniciativa.turnos.ativo === true
      && resultados.length === 2
      && estadoIniciativa.turnos.ordem.length === resultados.length
      && resultados.every((r) => r.dados.length === 2 && r.total === r.dados.reduce((soma, d) => soma + d, 0)));
    const iniciativaNegada = await emitirCb(sockJ1, "mesa:turno", { sessionId: sid, acao: "iniciativa", dados: 1 });
    t("jogador NÃO controla iniciativa", iniciativaNegada.ok === false, JSON.stringify(iniciativaNegada));

    const ordemRestaurada = await emitirCb(sockM, "mesa:turno", { sessionId: sid, acao: "iniciar", ordem });
    const avancarNovamente = await emitirCb(sockM, "mesa:turno", { sessionId: sid, acao: "avancar" });
    t("ordem manual segue disponível após iniciativa", ordemRestaurada.ok === true && avancarNovamente.turnos?.atual === 1);

    // ampulheta: listeners instalados ANTES de iniciar — evento final não pode passar despercebido
    const eventosTimer = [];
    const hTimerM = (d) => { if (d?.sessionId === sid) eventosTimer.push(d); };
    const hTimerJ = (d) => { if (d?.sessionId === sid) eventosTimer.push(d); };
    sockM.on("mesa:timer", hTimerM); sockJ1.on("mesa:timer", hTimerJ);
    try {
      const timer = await emitirCb(sockM, "mesa:timer", { sessionId: sid, acao: "iniciar", duracaoSegundos: 60 });
      t("mestre inicia ampulheta", timer.ok === true && timer.timer?.status === "rodando" && timer.timer?.totalMs === 60000, JSON.stringify(timer.timer).slice(0, 140));
      const tickJ = await esperar(sockJ1, "mesa:timer", 8000,
        (d) => d?.sessionId === sid && d.status === "rodando" && d.remainingMs > 0 && d.remainingMs < 60000).catch(() => null);
      t("tick do timer chega ao jogador", !!tickJ && tickJ.remainingMs > 0, JSON.stringify(tickJ).slice(0, 140));

      // pausa: status pausado, sem evento de parada durante a pausa
      const pausado = await emitirCb(sockM, "mesa:timer", { sessionId: sid, acao: "pausar" });
      t("pausar → status pausado", pausado.ok === true && pausado.timer?.status === "pausado" && pausado.timer?.remainingMs > 0, JSON.stringify(pausado.timer).slice(0, 140));
      const dbPausa = comDb(BANCO, (db) => db.prepare("select timer_state from sessions where id=?").get(sid)?.timer_state);
      t("pausa persistida no banco", dbPausa && JSON.parse(dbPausa).status === "pausado", dbPausa);
      await new Promise((r) => setTimeout(r, 1500));
      t("nenhum 'parado' emitido durante a pausa", !eventosTimer.some((d) => d.status === "parado"));

      // retomada: volta a rodando com tempo restante
      const retomado = await emitirCb(sockM, "mesa:timer", { sessionId: sid, acao: "retomar" });
      t("retomar → rodando com restante", retomado.ok === true && retomado.timer?.status === "rodando" && retomado.timer?.remainingMs > 0, JSON.stringify(retomado.timer).slice(0, 140));

      // encerramento manual: evento + persistência imediatos
      const encerrado = await emitirCb(sockM, "mesa:timer", { sessionId: sid, acao: "encerrar" });
      t("encerrar manual → parado", encerrado.ok === true && encerrado.timer?.status === "parado" && encerrado.timer?.remainingMs === 0, JSON.stringify(encerrado.timer).slice(0, 140));
      const dbEnc = comDb(BANCO, (db) => db.prepare("select timer_state from sessions where id=?").get(sid)?.timer_state);
      t("encerramento manual persistido", dbEnc && JSON.parse(dbEnc).status === "parado" && JSON.parse(dbEnc).remainingMs === 0, dbEnc);

      // expiração natural: duração mínima é 60s, então o estado quase expirado é
      // injetado direto no banco — o ticker do servidor deve encerrar e emitir o evento final
      eventosTimer.length = 0;
      const expiraEm = Date.now() + 1500;
      const dbW = abrirDb(BANCO);
      dbW.prepare("update sessions set timer_state=? where id=?")
        .run(JSON.stringify({ status: "rodando", endsAt: expiraEm, remainingMs: 1500, totalMs: 60000 }), sid);
      dbW.close();
      const tsInjetado = comDb(BANCO, (db) => db.prepare("select timer_state from sessions where id=?").get(sid)?.timer_state);
      const tsInj = tsInjetado ? JSON.parse(tsInjetado) : null;
      t("ampulheta reaberta (expiração injetada persistida no servidor)",
        tsInj?.status === "rodando" && tsInj?.endsAt === expiraEm && tsInj?.remainingMs === 1500, tsInjetado);
      // MRPG_TIMER_FALSO=1 é o controle de resistência: exige status impossível → deve FALHAR
      const statusFinal = process.env.MRPG_TIMER_FALSO === "1" ? "status-inexistente" : "parado";
      const fim = await esperar(sockM, "mesa:timer", 15000,
        (d) => d?.sessionId === sid && d.status === statusFinal && d.remainingMs === 0).catch(() => null);
      t("expiração emite evento final explícito ('parado', remainingMs=0)",
        !!fim && fim.status === "parado" && fim.remainingMs === 0, JSON.stringify(fim).slice(0, 140));
      const tsDb = comDb(BANCO, (db) => db.prepare("select timer_state from sessions where id=?").get(sid)?.timer_state);
      const tsFim = tsDb ? JSON.parse(tsDb) : null;
      t("expiração persistida como 'parado' no banco", tsFim?.status === "parado" && tsFim?.remainingMs === 0, tsDb);
    } finally {
      sockM.off("mesa:timer", hTimerM); sockJ1.off("mesa:timer", hTimerJ);
    }
  }

  // ===== Turnos — ordem vazia, estado legado e retomada =====
  sec("Turnos — ordem vazia e estado legado");
  {
    // sessão dedicada: não interfere no estado de `sid` (persistência)
    const sessT = await req(BASE, "POST", `/campaigns/${ids.camp}/sessoes`, { cookie: cm, body: { name: "Sessão Turnos Vazio" } });
    const sidT = sessT.json?.sessao?.id ?? sessT.json?.id;
    t("sessão de turnos criada", !!sidT, `status=${sessT.status}`);
    const entT = await emitirCb(sockM, "mesa:entrar", { sessionId: sidT });
    t("mestre entra na sessão de turnos", entT?.ok === true, JSON.stringify(entT).slice(0, 120));

    // 1. iniciar sem ordem válida → recusado, nada persiste como ativo
    const iniVazio = await emitirCb(sockM, "mesa:turno", { sessionId: sidT, acao: "iniciar" });
    t("iniciar sem ordem → rejeitado", iniVazio.ok === false, JSON.stringify(iniVazio).slice(0, 140));
    const iniVazioOrd = await emitirCb(sockM, "mesa:turno", { sessionId: sidT, acao: "iniciar", ordem: [] });
    t("iniciar com ordem:[] → rejeitado", iniVazioOrd.ok === false, JSON.stringify(iniVazioOrd).slice(0, 140));
    const dbT1 = comDb(BANCO, (db) => db.prepare("select state from turns where session_id=?").get(sidT)?.state);
    const st1 = dbT1 ? JSON.parse(dbT1) : null;
    t("estado persistido continua inativo/vazio", !st1 || (st1.ativo !== true && (st1.ordem ?? []).length === 0), dbT1);

    // 2. definirOrdem povoa; iniciar SEM ordem reutiliza a ordem existente
    const def = await emitirCb(sockM, "mesa:turno", { sessionId: sidT, acao: "definirOrdem", ordem: [ids.membJ1, ids.membJ2] });
    t("definirOrdem grava ordem", def.ok === true && def.turnos?.ordem?.length === 2, JSON.stringify(def.turnos).slice(0, 140));
    const iniReuso = await emitirCb(sockM, "mesa:turno", { sessionId: sidT, acao: "iniciar" });
    t("iniciar reutiliza ordem existente", iniReuso.ok === true && iniReuso.turnos?.ativo === true && iniReuso.turnos?.atual === 0, JSON.stringify(iniReuso.turnos).slice(0, 140));

    // 3. definirOrdem [] com sequência ativa → desativa (sem estado inválido)
    const defVazio = await emitirCb(sockM, "mesa:turno", { sessionId: sidT, acao: "definirOrdem", ordem: [] });
    t("definirOrdem [] desativa a sequência", defVazio.ok === true && defVazio.turnos?.ativo === false && (defVazio.turnos?.ordem ?? []).length === 0, JSON.stringify(defVazio.turnos).slice(0, 140));
    const avVazio = await emitirCb(sockM, "mesa:turno", { sessionId: sidT, acao: "avancar" });
    t("avancar sem ordem é no-op", avVazio.ok === true && avVazio.turnos?.ativo === false, JSON.stringify(avVazio.turnos).slice(0, 120));

    // 4. estado legado inválido injetado direto no banco → entrada o entrega,
    //    e a iniciativa o repara com participantes reais
    const dbL = abrirDb(BANCO);
    const updLegado = dbL.prepare("update turns set state=?, updated_at=? where session_id=?")
      .run(JSON.stringify({ ordem: [], atual: 0, ativo: true }), Date.now(), sidT);
    if (updLegado.changes === 0) {
      dbL.prepare("insert into turns (id, session_id, state, updated_by, updated_at) values (?,?,?,?,?)")
        .run(crypto.randomUUID(), sidT, JSON.stringify({ ordem: [], atual: 0, ativo: true }), ids.admin, Date.now());
    }
    dbL.close();
    const entLegado = await emitirCb(sockM, "mesa:entrar", { sessionId: sidT });
    t("estado legado {ativo:true,ordem:[],atual:0} é entregue na entrada",
      entLegado?.ok === true && entLegado?.turnos?.ativo === true && (entLegado?.turnos?.ordem ?? []).length === 0,
      JSON.stringify(entLegado?.turnos).slice(0, 160));
    const iniLegado = await emitirCb(sockM, "mesa:turno", { sessionId: sidT, acao: "iniciativa", dados: 1 });
    t("iniciativa repara estado legado com ordem real",
      iniLegado.ok === true && iniLegado.turnos?.ativo === true && (iniLegado.turnos?.ordem ?? []).length >= 2 && iniLegado.turnos?.atual === 0,
      JSON.stringify(iniLegado.turnos).slice(0, 160));
    const avPos = await emitirCb(sockM, "mesa:turno", { sessionId: sidT, acao: "avancar" });
    t("controles de turno seguem funcionando após reparo", avPos.ok === true && avPos.turnos?.atual === 1, JSON.stringify(avPos.turnos).slice(0, 140));
  }

  // ===== Persistência após reinício =====
  sec("Persistência após reinício do servidor");
  {
    await encerrarServidor(proc);
    proc = subirServidor(porta, { banco: BANCO, arquivos: ARQ, backups: BKS });
    proc.stderr.on("data", (d) => process.stderr.write(d));
    await esperarSaudavel(BASE, proc);

    // reconexão: novo socket do mestre entra e recebe estado
    const sockM2 = conectar(cm);
    const r2 = await entrar(sockM2, sid);
    t("reconexão recebe sessão", r2.ok === true, JSON.stringify(r2).slice(0, 120));
    t("turnos persistem após restart", r2.turnos?.ativo === true && r2.turnos?.atual === 1, JSON.stringify(r2.turnos).slice(0, 140));

    // histórico de chat persistido: pedir mensagens via API? verificar no banco
    const nMsgs = comDb(BANCO, (db) => db.prepare("select count(*) c from chat_messages where session_id=?").get(sid).c);
    t("chat persistido no banco (≥5)", nMsgs >= 5, `n=${nMsgs}`);
    const nRols = comDb(BANCO, (db) => db.prepare("select count(*) c from rolls where session_id=?").get(sid).c);
    t("rolagens persistidas no banco (≥2)", nRols >= 2, `n=${nRols}`);
    sockM2.disconnect();
  }
} finally {
  try { sockM?.disconnect(); } catch { }
  try { sockMAlt?.disconnect(); } catch { }
  try { sockJ1?.disconnect(); } catch { }
  try { sockJ2?.disconnect(); } catch { }
  await encerrarServidor(proc);
  limparDir(DIR);
}

console.log(`\n==== ${pass} ok, ${fail} falhas ====`);
process.exit(fail ? 1 : 0);
