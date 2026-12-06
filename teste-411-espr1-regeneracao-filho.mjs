// Sonda FILHO ESP-R1 (#538): regeneração natural 1D4/hora de mundo p/ Lobisomem.
// Vetores: cura real por hora completa, teto HP, não-L sem âncora, morto não
// ressuscita, HP cheio não rola, âncora corrompida/futura fail-closed,
// avanço 0h sem cura, replay idempotente, troca de espécie remove âncora.
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, req, abrirDb, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-espr1-regen");
const BANCO = `${DIR}/teste.db`;
const ARQ = `${DIR}/arq`, BKS = `${DIR}/bks`;

await prepararBanco(BANCO);
const porta = await portaLivre();
const BASE = `http://localhost:${porta}`;
let proc;
try {
  proc = subirServidor(porta, { banco: BANCO, arquivos: ARQ, backups: BKS });
  proc.stderr.on("data", (d) => process.stderr.write(d));
  await esperarSaudavel(BASE, proc);

  const cenario = await criarCenario(BASE, BANCO, { ficha: false, jogadores: {} });
  const { cookieMestre: M, campId: cid, membMestre } = cenario;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${cid}${p}`, o);
  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };
  const dadosDe = (charId) => {
    const db = abrirDb(BANCO);
    const v = db.prepare("select data from characters where id=?").get(charId)?.data;
    db.close();
    return typeof v === "string" ? JSON.parse(v) : v;
  };
  const setDados = (charId, dados) =>
    exec("update characters set data=?, updated_at=? where id=?", JSON.stringify(dados), Date.now(), charId);
  const agora = Date.now();

  sec("Config + template");
  {
    const r = await R("PUT", "/regras/config", {
      cookie: M,
      body: {
        hp: { habilitado: true, base: 100, porNivel: 0, edicaoPor: "ambos" },
        conversaoFerimento: { habilitada: false, limiares: [] },
        sangue: {
          habilitado: true, campoCapacidadeId: "for", campoNaturezaId: "nat",
          capacidade: { modo: "valor" },
          naturezas: { "Humano": {}, "Vampiro": {}, "Meta humano": {}, "Lobisomem": {} },
        },
      },
    });
    t("PUT config -> 200", r.status === 200, `${r.status}`);
  }
  let verId;
  {
    const db = abrirDb(BANCO);
    const tplId = crypto.randomUUID(); verId = crypto.randomUUID();
    const int = (id, label) => ({ id, label, tipo: "inteiro", semantico: "livre", minimo: 0, maximo: 30 });
    const estrutura = {
      versao: 1,
      secoes: [{
        id: "s1", titulo: "Combate", ordem: 0, campos: [
          int("for", "Força"), int("nat_nivel", "Nível"),
          { id: "nat", label: "Natureza", tipo: "selecao_unica", opcoes: ["Humano", "Vampiro", "Meta humano", "Lobisomem"] },
        ],
      }],
      pontos: { habilitado: false, pontosIniciais: 0, pools: [], custos: {} },
    };
    db.prepare("insert into sheet_templates (id,campaign_id,name,description,owner_id,is_active,is_default,created_at,updated_at) values (?,?,?,?,?,1,1,?,?)")
      .run(tplId, cid, "Ficha Regen", null, cenario.adminId, agora, agora);
    db.prepare("insert into sheet_versions (id,template_id,version,structure,published_at,created_at) values (?,?,1,?,?,?)")
      .run(verId, tplId, JSON.stringify(estrutura), agora, agora);
    db.prepare("update sheet_templates set current_version_id=? where id=?").run(verId, tplId);
    db.close();
  }
  const novoChar = (nome, data) => {
    const id = crypto.randomUUID();
    exec(`insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)`,
      id, cid, membMestre, verId, nome, JSON.stringify(data), "{}", "aprovada", 1, agora, agora);
    return id;
  };
  const hp = (atual) => ({ atual, historico: [] });
  const lobFerido = novoChar("Lobisomem Ferido", { nat: "Lobisomem", for: 5, nat_nivel: 1, __hp: hp(50) });
  const lobCheio = novoChar("Lobisomem Cheio", { nat: "Lobisomem", for: 5, nat_nivel: 1, __hp: hp(100) });
  const lobMorto = novoChar("Lobisomem Morto", {
    nat: "Lobisomem", for: 5, nat_nivel: 1, __hp: hp(0),
    __morte: [{ em: new Date().toISOString(), causa: "teste", revertidaEm: null }],
  });
  const humFerido = novoChar("Humano Ferido", { nat: "Humano", for: 5, nat_nivel: 1, __hp: hp(50) });
  const lobCorrompido = novoChar("Lobisomem Âncora Corrompida", {
    nat: "Lobisomem", for: 5, nat_nivel: 1, __hp: hp(50),
    __regeneracaoLobisomem: { mundoMs: "abc" },
  });
  const lobFuturo = novoChar("Lobisomem Âncora Futura", {
    nat: "Lobisomem", for: 5, nat_nivel: 1, __hp: hp(50),
    __regeneracaoLobisomem: { mundoMs: Number.MAX_SAFE_INTEGER },
  });

  const avancar = (horas, comandoId) =>
    R("POST", "/relogio/avancar", { cookie: M, body: { tipo: "periodo", periodo: { horas }, comandoId } });

  sec("Mundo ativo + primeiro avanço de 3h");
  await ativarMundoVivo(BASE, M, cid);
  let r = await avancar(3, "espr1-av1");
  t("avançar 3h -> 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);

  const dLob = dadosDe(lobFerido);
  const curado = dLob.__hp.atual - 50;
  t("L-1 Lobisomem ferido curou 3-12 HP (1D4×3h)", curado >= 3 && curado <= 12, `atual=${dLob.__hp.atual} curado=${curado}`);
  t("L-2 âncora materializada", typeof dLob.__regeneracaoLobisomem?.mundoMs === "number", JSON.stringify(dLob.__regeneracaoLobisomem));
  t("L-3 histórico tem recuperação", (dLob.__hp.historico ?? []).some((h) => h.tipo === "recuperacao" || /Regenera/.test(h.motivo ?? "")), JSON.stringify(dLob.__hp.historico?.slice(-1)));

  const dHum = dadosDe(humFerido);
  t("H-1 Humano ferido NÃO curou", dHum.__hp.atual === 50, `atual=${dHum.__hp.atual}`);
  t("H-2 Humano sem âncora", !Object.prototype.hasOwnProperty.call(dHum, "__regeneracaoLobisomem"));

  const dCheio = dadosDe(lobCheio);
  t("C-1 Lobisomem em HP cheio não passa do máximo", dCheio.__hp.atual === 100, `atual=${dCheio.__hp.atual}`);
  t("C-2 âncora criada mesmo sem cura (observação)", typeof dCheio.__regeneracaoLobisomem?.mundoMs === "number");

  const dMorto = dadosDe(lobMorto);
  t("M-1 morto não ressuscita (HP continua 0)", dMorto.__hp.atual === 0, `atual=${dMorto.__hp.atual}`);
  t("M-2 epoch __morte preservada", Array.isArray(dMorto.__morte) && dMorto.__morte.length === 1 && !dMorto.__morte[0].revertidaEm);

  const dCorr = dadosDe(lobCorrompido);
  t("X-1 âncora corrompida fail-closed: sem cura retroativa", dCorr.__hp.atual === 50, `atual=${dCorr.__hp.atual}`);
  t("X-2 âncora reancorada (número)", typeof dCorr.__regeneracaoLobisomem?.mundoMs === "number", JSON.stringify(dCorr.__regeneracaoLobisomem));

  const dFut = dadosDe(lobFuturo);
  t("X-3 âncora futura fail-closed: sem cura", dFut.__hp.atual === 50, `atual=${dFut.__hp.atual}`);
  t("X-4 âncora futura reancorada p/ depois", typeof dFut.__regeneracaoLobisomem?.mundoMs === "number" && dFut.__regeneracaoLobisomem.mundoMs < Number.MAX_SAFE_INTEGER, JSON.stringify(dFut.__regeneracaoLobisomem));

  sec("Avanço 0h rejeitado + replay + troca de espécie");
  const hpAntes0 = dadosDe(lobFerido).__hp.atual;
  r = await avancar(0, "espr1-av0");
  t("avançar 0h -> 400 duracao_invalida (fronteira do relógio)", r.status === 400 && r.json?.erro === "duracao_invalida", `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  t("Z-1 nenhum avanço = nenhuma cura", dadosDe(lobFerido).__hp.atual === hpAntes0, `antes=${hpAntes0} depois=${dadosDe(lobFerido).__hp.atual}`);

  r = await R("POST", "/relogio/avancar", { cookie: M, body: { tipo: "periodo", periodo: { horas: 3 }, comandoId: "espr1-av1" } });
  t("Z-2 replay comandoId -> replay sem cura extra", r.status === 200 && (r.json?.replay === true || r.json?.resultado?.replay === true || JSON.stringify(r.json).includes('"replay":true')), JSON.stringify(r.json).slice(0, 140));
  const hpAposReplay = dadosDe(lobFerido).__hp.atual;
  t("Z-3 HP inalterado no replay", hpAposReplay === hpAntes0, `hp=${hpAposReplay}`);

  // Lobisomem vira Humano: próxima hora não cura e âncora some
  const dTroca = dadosDe(lobFerido);
  dTroca.nat = "Humano";
  setDados(lobFerido, dTroca);
  r = await avancar(2, "espr1-av2");
  t("avançar 2h -> 200", r.status === 200, `${r.status}`);
  const dTrocado = dadosDe(lobFerido);
  t("Z-4 ex-Lobisomem não cura como Humano", dTrocado.__hp.atual === hpAntes0, `atual=${dTrocado.__hp.atual}`);
  t("Z-5 âncora removida ao deixar de ser L", !Object.prototype.hasOwnProperty.call(dTrocado, "__regeneracaoLobisomem"), JSON.stringify(dTrocado.__regeneracaoLobisomem));
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas`);
process.exit(fail ? 1 : 0);
