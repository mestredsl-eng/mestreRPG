// Homologação N-WOLF-1 — bônus no pedido/rolagem real da Mesa.
// Usa campanha, fichas, config oficial de natureza e sockets reais em SQLite temporário.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { join } from "node:path";
import { io as ioClient } from "socket.io-client";
import {
  abrirDb, criarCenario, dirTeste, encerrarServidor, esperarSaudavel,
  limparDir, portaLivre, prepararBanco, req, subirServidor,
} from "./teste-base.mjs";

const DIR = dirTeste("522-n-wolf-mesa");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;
let sockM;
let sockL;

const dbGet = (sql, ...params) => {
  const db = abrirDb(BANCO);
  try { return db.prepare(sql).get(...params); } finally { db.close(); }
};
const dbRun = (sql, ...params) => {
  const db = abrirDb(BANCO);
  try { return db.prepare(sql).run(...params); } finally { db.close(); }
};

function conectar(cookie) {
  const token = decodeURIComponent(cookie.split("=")[1]);
  return ioClient(BASE, {
    path: "/socket.io",
    transports: ["websocket", "polling"],
    extraHeaders: { cookie: `mestre_rpg_session=${encodeURIComponent(token)}` },
    reconnection: false,
  });
}
function pronto(socket) {
  return new Promise((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("connect_error", reject);
  });
}
function esperar(socket, evento, timeout = 8000, pred) {
  return new Promise((resolve, reject) => {
    const handler = (payload) => {
      if (pred && !pred(payload)) return;
      clearTimeout(timer);
      socket.off(evento, handler);
      resolve(payload);
    };
    const timer = setTimeout(() => {
      socket.off(evento, handler);
      reject(new Error(`timeout aguardando ${evento}`));
    }, timeout);
    socket.on(evento, handler);
  });
}
const emitir = (socket, evento, payload) =>
  new Promise((resolve) => socket.emit(evento, payload, resolve));
async function entrar(socket, sessionId) {
  await pronto(socket);
  return emitir(socket, "mesa:entrar", { sessionId });
}

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, {
    banco: BANCO,
    arquivos: join(DIR, "arquivos"),
    backups: join(DIR, "backups"),
  });
  proc.stderr.on("data", () => {});
  await esperarSaudavel(BASE, proc);

  const c = await criarCenario(BASE, BANCO, {
    jogadores: {
      lobo: "n_wolf_lobo",
      humano: "n_wolf_humano",
      meta: "n_wolf_meta",
      vampiro: "n_wolf_vampiro",
    },
    config: {
      sangue: {
        habilitado: true,
        campoCapacidadeId: "cap",
        campoNaturezaId: "nat",
        naturezas: {
          Humano: { categoriaContador: "H" },
          "Meta humano": { categoriaContador: "MH", metaHumanoComPoder: true },
          Vampiro: { categoriaContador: "V", metaHumanoComPoder: true },
          Lobisomem: { categoriaContador: "L", metaHumanoComPoder: true },
        },
      },
    },
  });

  const personagens = {
    lobo: c.novoPersonagem(c.jogadores.lobo.membershipId, "Lobisomem jogador", { for: 5, cap: 0, nat: "Lobisomem" }),
    humano: c.novoPersonagem(c.jogadores.humano.membershipId, "Humano", { for: 5, cap: 0, nat: "Humano" }),
    meta: c.novoPersonagem(c.jogadores.meta.membershipId, "Meta humano", { for: 5, cap: 0, nat: "Meta humano" }),
    vampiro: c.novoPersonagem(c.jogadores.vampiro.membershipId, "Vampiro", { for: 5, cap: 0, nat: "Vampiro" }),
  };
  const templateVersionId = dbGet(
    "select template_version_id from characters where id=?", personagens.lobo,
  ).template_version_id;
  const versao = dbGet("select structure from sheet_versions where id=?", templateVersionId);
  const estrutura = JSON.parse(versao.structure);
  estrutura.secoes[0].campos.push(
    { id: "cap", label: "Capacidade", tipo: "inteiro", semantico: "livre", padrao: 0 },
    {
    id: "nat",
    label: "Natureza",
    tipo: "selecao_unica",
    semantico: "livre",
    opcoes: ["Humano", "Meta humano", "Vampiro", "Lobisomem"],
  });
  dbRun("update sheet_versions set structure=? where id=?", JSON.stringify(estrutura), templateVersionId);

  const npcId = crypto.randomUUID();
  const agora = Date.now();
  dbRun(
    `insert into characters
      (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at)
     values (?,?,?,?,?,?,?,?,?,?,?)`,
    npcId, c.campId, c.membMestre, templateVersionId, "NPC Lobisomem",
    JSON.stringify({ for: 5, cap: 0, nat: "Lobisomem" }), "{}", "aprovada", 1, agora, agora,
  );

  const sessao = await req(BASE, "POST", `/campaigns/${c.campId}/sessoes`, {
    cookie: c.cookieMestre,
    body: { name: "Homologação N-WOLF-1 — Mesa" },
  });
  assert.ok([200, 201].includes(sessao.status), JSON.stringify(sessao.json));
  const sessionId = sessao.json?.sessao?.id ?? sessao.json?.id;
  assert.ok(sessionId, "sessão precisa ter id");

  sockM = conectar(c.cookieMestre);
  sockL = conectar(c.jogadores.lobo.cookie);
  const [entradaM, entradaL] = await Promise.all([
    entrar(sockM, sessionId),
    entrar(sockL, sessionId),
  ]);
  assert.equal(entradaM?.ok, true);
  assert.equal(entradaM?.papel, "mestre");
  assert.equal(entradaL?.ok, true);
  assert.equal(entradaL?.papel, "jogador");

  async function pedir(personagemId, extra = {}) {
    const resposta = await emitir(sockM, "mesa:teste:pedir", {
      sessionId,
      characterId: personagemId,
      visibilidade: "publica",
      ...extra,
    });
    assert.equal(resposta?.ok, true, JSON.stringify(resposta));
    const id = resposta.testId ?? resposta.id;
    assert.ok(id, "pedido precisa retornar testId");
    const row = dbGet("select dice_count, modifiers from tests where id=?", id);
    assert.ok(row, "pedido precisa persistir o teste");
    return { id, row };
  }

  // Matriz de espécies na solicitação de teste baseado em atributo (D10).
  for (const [especie, personagemId, esperado] of [
    ["Lobisomem", personagens.lobo, 6],
    ["Humano", personagens.humano, 5],
    ["Meta humano", personagens.meta, 5],
    ["Vampiro", personagens.vampiro, 5],
  ]) {
    const { row } = await pedir(personagemId, { campoId: "for", dadosLados: 10 });
    assert.equal(row.dice_count, esperado, `${especie}: pool persistido precisa ser ${esperado}`);
    const modifiers = JSON.parse(row.modifiers);
    assert.equal(modifiers.positivos, esperado, `${especie}: positivos persistidos`);
  }

  // Sem campoId, o Mestre informa o pool-base. A natureza ainda é
  // resolvida pela versão publicada da ficha; o bônus deve entrar uma vez.
  const manual = await pedir(personagens.lobo, {
    dadosLados: 10,
    dadosCount: 5,
    bonus: 2,
  });
  assert.equal(manual.row.dice_count, 8, "pool manual: 5 base + 2 do Mestre + 1 de espécie, sem duplicar");
  assert.equal(JSON.parse(manual.row.modifiers).positivos, 8);

  // NPC usa o mesmo caminho de solicitação e recebe o mesmo bônus por
  // natureza oficial — sem depender de membership de jogador.
  const npc = await pedir(npcId, { campoId: "for", dadosLados: 10 });
  assert.equal(npc.row.dice_count, 6, "NPC Lobisomem também recebe +1");

  // Prova ponta a ponta: jogador dono rola teste do próprio Lobisomem.
  // O evento contém o pool/dados, mas não adiciona metadado da natureza.
  // O pedido anterior já foi entregue; solicitar um novo com listeners armados.
  const eventoTestePromise = esperar(sockL, "mesa:teste", 8000, (e) => e?.characterId === personagens.lobo);
  const pedidoFinalPromise = esperar(sockM, "mesa:teste", 8000, (e) => e?.characterId === personagens.lobo);
  const final = await emitir(sockM, "mesa:teste:pedir", {
    sessionId, characterId: personagens.lobo, campoId: "for", dadosLados: 10, visibilidade: "publica",
  });
  assert.equal(final?.ok, true, JSON.stringify(final));
  const testIdFinal = final.testId ?? final.id;
  const [eventoMestre, eventoLobo] = await Promise.all([pedidoFinalPromise, eventoTestePromise]);
  assert.equal(eventoMestre?.id, testIdFinal);
  assert.equal(eventoLobo?.id, testIdFinal);
  assert.equal(eventoLobo?.dados?.count, 6);
  for (const chave of ["natureza", "especie", "bonusEspecie", "categoriaEspecie"]) {
    assert.equal(Object.hasOwn(eventoLobo, chave), false, `evento público não deve expor ${chave}`);
  }

  const eventoRolagemPromise = esperar(sockM, "mesa:rolagem", 8000, (e) => e?.testId === testIdFinal);
  const rolagem = await emitir(sockL, "mesa:teste:rolar", {
    testId: testIdFinal,
    requestId: crypto.randomUUID(),
  });
  assert.equal(rolagem?.ok, true, JSON.stringify(rolagem));
  assert.equal(rolagem.count, 6, "rolagem real usa o pool com +1");
  const eventoRolagem = await eventoRolagemPromise;
  assert.equal(eventoRolagem.count, 6);
  assert.equal(eventoRolagem.dados.length, 6);
  for (const chave of ["natureza", "especie", "bonusEspecie", "categoriaEspecie"]) {
    assert.equal(Object.hasOwn(eventoRolagem, chave), false, `evento de rolagem não deve expor ${chave}`);
  }

  console.log("N-WOLF-1 Mesa: 4 espécies, pool manual sem duplicação, NPC, rolagem real e sigilo — tudo aprovado.");
} finally {
  sockM?.disconnect();
  sockL?.disconnect();
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
