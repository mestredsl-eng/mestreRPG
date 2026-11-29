// TEST-1 (#411) — ações resolvidas por dados: pedir por jogador,
// confirmação do mestre, motor D10 (4 faixas + tentativas), decidir
// canônico com override-com-nota e disputa por oponenteRef.
// Contrato: TG `7251739053` + adendo `7251847754` + GO Dono `7251870072`.
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, comDb, abrirDb, req, encerrarServidor,
} from "./teste-base.mjs";
import { io as ioClient } from "socket.io-client";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("testes-acoes");
const BANCO = `${DIR}/teste.db`;
const ARQ = `${DIR}/arq`, BKS = `${DIR}/bks`;
const FAIXAS = new Set(["erro_critico", "erro", "acerto", "acerto_critico"]);

await prepararBanco(BANCO);
const porta = await portaLivre();
const BASE = `http://localhost:${porta}`;
let proc, sockM, sockJ1, sockJ2;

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
  s.on("connect", res); s.on("connect_error", rej);
});
const emitirCb = (socket, evento, payload) => new Promise((resolve) => socket.emit(evento, payload, resolve));
const entrar = async (socket, sessionId) => { await pronto(socket); return emitirCb(socket, "mesa:entrar", { sessionId }); };
const db = () => abrirDb(BANCO);
const testeDb = (id) => comDb(BANCO, (d) => d.prepare("select * from tests where id=?").get(id));
const rollDb = (id) => comDb(BANCO, (d) => d.prepare("select * from rolls where id=?").get(id));

try {
  proc = subirServidor(porta, { banco: BANCO, arquivos: ARQ, backups: BKS });
  proc.stderr.on("data", (d) => process.stderr.write(d));
  await esperarSaudavel(BASE, proc);

  const cenario = await criarCenario(BASE, BANCO, {
    jogadores: { jogador1: "ta_j1", jogador2: "ta_j2" },
  });
  const camp = cenario.campId;
  const charJ1 = cenario.novoPersonagem(cenario.jogadores.jogador1.membershipId, "PJ Acoes 1");
  const charJ2 = cenario.novoPersonagem(cenario.jogadores.jogador2.membershipId, "PJ Acoes 2");
  const sess = await req(BASE, "POST", `/campaigns/${camp}/sessoes`, { cookie: cenario.cookieMestre, body: { name: "Sessão TEST-1" } });
  const sid = sess.json?.sessao?.id ?? sess.json?.id;
  t("sessão criada", !!sid, `status=${sess.status}`);

  sockM = conectar(cenario.cookieMestre);
  sockJ1 = conectar(cenario.jogadores.jogador1.cookie);
  sockJ2 = conectar(cenario.jogadores.jogador2.cookie);
  const [rM, rJ1, rJ2] = await Promise.all([entrar(sockM, sid), entrar(sockJ1, sid), entrar(sockJ2, sid)]);
  t("mesa montada (mestre+2 jogadores)", rM.ok && rJ1.ok && rJ2.ok);

  sec("Pedir — jogador declara ação (L1)");
  // sem campoId → rejeita (capacidade real obrigatória)
  let r = await emitirCb(sockJ1, "mesa:teste:pedir", { sessionId: sid, characterId: charJ1, acao: "invadir a câmera", acaoCategoria: "hacking" });
  t("jogador sem campoId → rejeitado", r.ok === false, JSON.stringify(r).slice(0, 120));

  // campos mecânicos proibidos
  r = await emitirCb(sockJ1, "mesa:teste:pedir", { sessionId: sid, characterId: charJ1, campoId: "for", acao: "forçar a porta", minimo: 8 });
  t("jogador com minimo → rejeitado", r.ok === false);
  r = await emitirCb(sockJ1, "mesa:teste:pedir", { sessionId: sid, characterId: charJ1, campoId: "for", acao: "forçar", skillRef: { campoId: "for" } });
  t("jogador com skillRef → rejeitado", r.ok === false);
  r = await emitirCb(sockJ1, "mesa:teste:pedir", { sessionId: sid, characterId: charJ1, campoId: "for", acao: "forçar", visibilidade: "privada" });
  t("jogador com visibilidade privada → rejeitado", r.ok === false);
  r = await emitirCb(sockJ1, "mesa:teste:pedir", { sessionId: sid, characterId: charJ2, campoId: "for", acao: "agir pelo outro" });
  t("jogador no personagem alheio → rejeitado", r.ok === false);
  r = await emitirCb(sockJ1, "mesa:teste:pedir", { sessionId: sid, characterId: charJ1, campoId: "for", acao: "forçar", acaoCategoria: "inexistente" });
  t("categoria fora do seed → rejeitado", r.ok === false);

  // pedido válido
  r = await emitirCb(sockJ1, "mesa:teste:pedir", { sessionId: sid, characterId: charJ1, campoId: "for", acao: "forçar a porta trancada", acaoCategoria: "hacking" });
  t("jogador declara ação válida → teste criado", r.ok === true && !!r.id, JSON.stringify(r).slice(0, 140));
  const testeJogador = r.id;
  const tj = testeDb(testeJogador);
  t("teste pendente com acao/categoria persistidos", tj?.status === "pendente" && tj.acao === "forçar a porta trancada" && tj.acao_categoria === "hacking");
  t("visibilidade pública fixa", tj?.visibility === "publica");
  t("target nulo (dificuldade é do mestre)", tj?.target === null);

  sec("Confirmação — ação de jogador só rola com mestre");
  r = await emitirCb(sockJ1, "mesa:teste:rolar", { testId: testeJogador });
  t("dono(jogador) não rola a própria ação → aguardando mestre", r.ok === false && /mestre/i.test(r.erro ?? ""), JSON.stringify(r).slice(0, 140));
  r = await emitirCb(sockJ2, "mesa:teste:rolar", { testId: testeJogador });
  t("outro jogador também não rola", r.ok === false);
  r = await emitirCb(sockM, "mesa:teste:rolar", { testId: testeJogador });
  t("mestre rola (confirma) → ok", r.ok === true, JSON.stringify(r).slice(0, 200));
  t("ACK traz d10 com faixa canônica", FAIXAS.has(r.d10?.faixa), `faixa=${r.d10?.faixa}`);
  t("ACK traz tentativas auditáveis", Array.isArray(r.d10?.tentativas) && r.d10.tentativas.length >= 1);
  const tj2 = testeDb(testeJogador);
  t("outcomeSugerido persistido = faixa", tj2?.outcome_sugerido === r.d10?.faixa, `sugerido=${tj2?.outcome_sugerido}`);
  const rollJogador = rollDb(r.id);
  const d10j = rollJogador ? JSON.parse(rollJogador.results).d10 : null;
  t("roll.results.d10 tem faixa+tentativas", d10j?.faixa === r.d10?.faixa && Array.isArray(d10j?.tentativas));

  sec("Decidir — 4 faixas canônicas + override-com-nota");
  r = await emitirCb(sockM, "mesa:teste:decidir", { testId: testeJogador, outcome: "sucesso" });
  t("outcome legado 'sucesso' → rejeitado", r.ok === false, JSON.stringify(r).slice(0, 120));
  r = await emitirCb(sockM, "mesa:teste:decidir", { testId: testeJogador, outcome: "parcial" });
  t("outcome 'parcial' → rejeitado", r.ok === false);
  const faixaCalc = tj2.outcome_sugerido;
  const faixaAlternativa = [...FAIXAS].find((f) => f !== faixaCalc);
  r = await emitirCb(sockM, "mesa:teste:decidir", { testId: testeJogador, outcome: faixaAlternativa });
  t("override sem justificativa → rejeitado", r.ok === false && /justificativa/i.test(r.erro ?? ""), JSON.stringify(r).slice(0, 160));
  r = await emitirCb(sockM, "mesa:teste:decidir", { testId: testeJogador, outcome: faixaAlternativa, nota: "a porta cede por outro motivo" });
  t("override COM nota → decidido", r.ok === true, JSON.stringify(r).slice(0, 120));
  const tj3 = testeDb(testeJogador);
  t("outcome canônico persistido", tj3?.outcome === faixaAlternativa && tj3?.outcome_note?.includes("porta"));

  sec("Pedido do mestre — fluxo clássico preservado");
  r = await emitirCb(sockM, "mesa:teste:pedir", { sessionId: sid, characterId: charJ2, campoId: "for", acao: "arrombar o cofre", acaoCategoria: "trabalho", minimo: 7 });
  t("mestre pede com dificuldade → ok", r.ok === true && !!r.id, JSON.stringify(r).slice(0, 140));
  const testeMestre = r.id;
  r = await emitirCb(sockJ2, "mesa:teste:rolar", { testId: testeMestre });
  t("dono do personagem rola teste do mestre → ok", r.ok === true, JSON.stringify(r).slice(0, 160));
  const tm2 = testeDb(testeMestre);
  t("outcomeSugerido do teste do mestre", FAIXAS.has(tm2?.outcome_sugerido), `sugerido=${tm2?.outcome_sugerido}`);
  r = await emitirCb(sockM, "mesa:teste:decidir", { testId: testeMestre, outcome: tm2.outcome_sugerido });
  t("decidir na faixa calculada sem nota → ok", r.ok === true, JSON.stringify(r).slice(0, 120));

  sec("Disputa — oponenteRef resolve os dois lados");
  r = await emitirCb(sockM, "mesa:teste:pedir", { sessionId: sid, characterId: charJ1, campoId: "for", acao: "perseguir o fugitivo" });
  t("teste A da disputa criado", r.ok === true && !!r.id);
  const dispA = r.id;
  r = await emitirCb(sockM, "mesa:teste:pedir", { sessionId: sid, characterId: charJ2, campoId: "for", acao: "disputar a fuga", oponenteRef: dispA });
  t("teste B vinculado via oponenteRef", r.ok === true && !!r.id, JSON.stringify(r).slice(0, 160));
  const dispB = r.id;
  // vínculo inválido: auto-referência / não-pendente / já vinculado
  r = await emitirCb(sockM, "mesa:teste:pedir", { sessionId: sid, characterId: charJ2, campoId: "for", acao: "x", oponenteRef: dispB });
  t("oponente inexistente/auto → rejeitado", r.ok === false);
  r = await emitirCb(sockJ1, "mesa:teste:pedir", { sessionId: sid, characterId: charJ1, campoId: "for", acao: "x", oponenteRef: dispA });
  t("jogador não monta disputa → rejeitado", r.ok === false);

  // jogador não resolve disputa — só mestre
  r = await emitirCb(sockJ1, "mesa:teste:rolar", { testId: dispA });
  t("jogador rola lado de disputa → recusado", r.ok === false, JSON.stringify(r).slice(0, 140));
  r = await emitirCb(sockM, "mesa:teste:rolar", { testId: dispA });
  t("mestre resolve a disputa → ok", r.ok === true, JSON.stringify(r).slice(0, 200));
  const dA = testeDb(dispA), dB = testeDb(dispB);
  t("os DOIS testes ficam rolados na mesma operação", dA?.status === "rolado" && dB?.status === "rolado", `A=${dA?.status} B=${dB?.status}`);
  t("rollIds distintos por participante", !!dA?.roll_id && !!dB?.roll_id && dA.roll_id !== dB.roll_id);
  const rollB = rollDb(dB.roll_id);
  const d10B = rollB ? JSON.parse(rollB.results).d10 : null;
  t("roll do oponente carrega disputa+vencedor+faixas+margens", !!d10B?.disputa && !!d10B.disputa.vencedorTesteId && !!d10B.disputa.faixas && !!d10B.disputa.margens, JSON.stringify(d10B?.disputa).slice(0, 200));
  t("faixas das duas partes são canônicas", FAIXAS.has(d10B?.disputa?.faixas?.[dispA]) && FAIXAS.has(d10B?.disputa?.faixas?.[dispB]));
  t("margens persistidas por participante (sucesso−falha)", typeof d10B?.disputa?.margens?.[dispA] === "number" && typeof d10B?.disputa?.margens?.[dispB] === "number");
  t("vencedor pertence ao par e tem a maior margem", (d10B?.disputa?.vencedorTesteId === dispA || d10B?.disputa?.vencedorTesteId === dispB) && d10B.disputa.margens[d10B.disputa.vencedorTesteId] === Math.max(d10B.disputa.margens[dispA], d10B.disputa.margens[dispB]));
  // rolar o outro lado depois → jaRolado (idempotente, sem efeito duplo)
  r = await emitirCb(sockM, "mesa:teste:rolar", { testId: dispB });
  t("segundo rolar do par → jaRolado idempotente", r.ok === true && (r.jaRolado === true || r.status === "rolado"), JSON.stringify(r).slice(0, 140));
} finally {
  for (const s of [sockM, sockJ1, sockJ2]) { try { s?.disconnect(); } catch {} }
  await encerrarServidor(proc);
}

console.log(`\n${pass} ok, ${fail} falhas`);
process.exit(fail ? 1 : 0);
