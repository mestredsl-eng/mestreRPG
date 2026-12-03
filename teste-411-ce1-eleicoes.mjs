// Smoke C-E1 (#411, contratos-iii): eleições — criação mestre,
// candidatos (membership ativa ou NPC), voto secreto 1×por eleitor,
// janela temporal no relógio de mundo, apuração→vencedores+evento
// público+diário, encerramento manual, idempotência.
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-ce1-eleicoes");
const BANCO = `${DIR}/teste.db`;
const ARQ = `${DIR}/arq`, BKS = `${DIR}/bks`;
const DIA = 24 * 3600 * 1000;

await prepararBanco(BANCO);
const porta = await portaLivre();
const BASE = `http://localhost:${porta}`;
let proc;
try {
  proc = subirServidor(porta, { banco: BANCO, arquivos: ARQ, backups: BKS });
  proc.stderr.on("data", (d) => process.stderr.write(d));
  await esperarSaudavel(BASE, proc);

  const cenario = await criarCenario(BASE, BANCO, { jogadores: { j1: "cand_um", j2: "cand_dois", j3: "eleitor_tres" } });
  const mestre = cenario.cookieMestre;
  const campId = cenario.campId;
  const j1 = cenario.jogadores.j1, j2 = cenario.jogadores.j2, j3 = cenario.jogadores.j3;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, mestre, campId);
  const mundo = async () => (await R("GET", "/relogio", { cookie: mestre })).json?.mundoAgora ?? 0;
  const agora = await mundo();

  const sql = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).all(...a); db.close(); return r; };
  const sql1 = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).get(...a); db.close(); return r; };
  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };

  sec("setup: território + candidatos + NPC");
  const terr = await R("POST", "/territorios", { cookie: mestre, body: { nome: "Municipio E1", slug: "municipio-e1" } });
  const terrId = terr.json?.territorio?.id ?? terr.json?.id;
  const cand1 = cenario.novoPersonagem(j1.membershipId, "Candidato Um");
  const cand2 = cenario.novoPersonagem(j2.membershipId, "Candidato Dois");
  const eleitor = cenario.novoPersonagem(j3.membershipId, "Eleitor Tres");
  // NPC candidato (is_npc=1, status aprovada, membership do mestre)
  const npcId = crypto.randomUUID();
  {
    const db = abrirDb(BANCO);
    db.prepare("insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)")
      .run(npcId, campId, cenario.membMestre, null, "Candidato NPC", "{}", "{}", "aprovada", 1, Date.now(), Date.now());
    db.close();
  }
  t("setup completo", !!terrId && !!cand1 && !!cand2 && !!eleitor && !!npcId);

  sec("A — criação: mestre-only, validações, idempotência");
  const criar = (body, cookie) => R("POST", "/eleicoes", { cookie: cookie ?? mestre, body });
  const eleiId = (r) => r.json?.eleicao?.id ?? r.json?.id;
  const agora2 = await mundo();
  const INI = agora2, FIM = agora2 + 15 * DIA;
  let r = await criar({ territory_id: terrId, tipo: "cargo_executivo", titulo: "Eleição para Prefeito", inicio_mundo_ms: INI, fim_mundo_ms: FIM, candidatos: [cand1, npcId], requestId: "e1-eleicao-1" });
  t("mestre cria → 201 convocatoria", [200, 201].includes(r.status) && r.json?.eleicao?.status === "convocatoria", `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const eleicao1 = eleiId(r);
  t("jogador não cria → 403", (await criar({ territory_id: terrId, tipo: "outro", titulo: "X", inicio_mundo_ms: INI, fim_mundo_ms: FIM }, j1.cookie)).status === 403);
  t("território inexistente → 404", (await criar({ territory_id: "terr-fake", tipo: "outro", titulo: "X", inicio_mundo_ms: INI, fim_mundo_ms: FIM })).status === 404);
  t("janela invertida → 422", (await criar({ territory_id: terrId, tipo: "outro", titulo: "X", inicio_mundo_ms: FIM, fim_mundo_ms: INI })).status === 422);
  t("candidato inválido na criação → 422", (await criar({ territory_id: terrId, tipo: "outro", titulo: "X", inicio_mundo_ms: INI, fim_mundo_ms: FIM, candidatos: ["char-fake"] })).status === 422);
  const rRep = await criar({ territory_id: terrId, tipo: "cargo_executivo", titulo: "Eleição para Prefeito", inicio_mundo_ms: INI, fim_mundo_ms: FIM, candidatos: [cand1, npcId], requestId: "e1-eleicao-1" });
  t("replay requestId → replay:true", rRep.status === 200 && rRep.json?.replay === true && eleiId(rRep) === eleicao1);
  t("requestId divergente → 409", (await criar({ territory_id: terrId, tipo: "vereador", titulo: "Outra", inicio_mundo_ms: INI, fim_mundo_ms: FIM, requestId: "e1-eleicao-1" })).status === 409);

  // Candidatura posterior (cand2 entra depois)
  r = await R("POST", `/eleicoes/${eleicao1}/candidatos`, { cookie: mestre, body: { character_id: cand2 } });
  t("candidatura posterior → 200", r.status === 200 && (r.json?.eleicao?.candidatos ?? []).includes(cand2), `${r.status}`);
  t("candidato duplicado ok (set)", (await R("POST", `/eleicoes/${eleicao1}/candidatos`, { cookie: mestre, body: { character_id: cand2 } })).status === 200);
  t("candidato inexistente → 422", (await R("POST", `/eleicoes/${eleicao1}/candidatos`, { cookie: mestre, body: { character_id: "char-fake" } })).status === 422);
  t("jogador não registra candidato → 403", (await R("POST", `/eleicoes/${eleicao1}/candidatos`, { cookie: j1.cookie, body: { character_id: cand1 } })).status === 403);

  sec("B — votação: janela temporal + sigilo");
  // eleição futura → votacao_fechada
  r = await criar({ territory_id: terrId, tipo: "outro", titulo: "Eleição futura", inicio_mundo_ms: INI + 30 * DIA, fim_mundo_ms: INI + 45 * DIA });
  const eleicaoFut = eleiId(r);
  t("voto antes da janela → 409 votacao_fechada", (await R("POST", `/eleicoes/${eleicaoFut}/votos`, { cookie: j1.cookie, body: { candidate_character_id: cand1 } })).status === 409);
  // voto em candidato não registrado → 422 (eleicaoFut tem 0 candidatos)
  // (já coberto pelo 409 acima — janela fechada primeiro)

  // Sincroniza status da eleicao1 (inicio já passou → votacao)
  const det1 = await R("GET", `/eleicoes/${eleicao1}`, { cookie: j1.cookie });
  t("status derivado → votacao", det1.json?.eleicao?.status === "votacao", det1.json?.eleicao?.status);
  t("projeção NÃO expõe vencedores antes da apuração", det1.json?.eleicao?.vencedores === undefined);

  t("j1 vota cand1 → 201", (await R("POST", `/eleicoes/${eleicao1}/votos`, { cookie: j1.cookie, body: { candidate_character_id: cand1 } })).status === 201);
  t("j2 vota cand1 → 201", (await R("POST", `/eleicoes/${eleicao1}/votos`, { cookie: j2.cookie, body: { candidate_character_id: cand1 } })).status === 201);
  t("j3 vota cand2 → 201", (await R("POST", `/eleicoes/${eleicao1}/votos`, { cookie: j3.cookie, body: { candidate_character_id: cand2 } })).status === 201);
  t("voto duplicado j1 → 409", (await R("POST", `/eleicoes/${eleicao1}/votos`, { cookie: j1.cookie, body: { candidate_character_id: cand2 } })).status === 409);
  t("candidato não registrado → 422", (await R("POST", `/eleicoes/${eleicao1}/votos`, { cookie: j1.cookie, body: { candidate_character_id: "char-fake-999" } })).status === 422);
  // sigilo: GET não lista votos; banco tem 3 linhas
  t("3 votos persistidos (sigilosos)", sql1("select count(*) c from ballots where election_id=?", eleicao1).c === 3);

  sec("C — apuração no relógio + diário + evento");
  // avança além do fim (15d)
  for (let i = 0; i < 3; i++) {
    await R("POST", "/relogio/avancar", { cookie: mestre, body: { tipo: "periodo", periodo: { dias: 6 }, comandoId: `e1-av-${i}` } });
  }
  const detA = await R("GET", `/eleicoes/${eleicao1}`, { cookie: j3.cookie });
  t("status → apurada", detA.json?.eleicao?.status === "apurada", detA.json?.eleicao?.status);
  const v = detA.json?.eleicao?.vencedores ?? [];
  t("vencedor cand1 com 2 votos", v[0]?.characterId === cand1 && v[0]?.votos === 2, JSON.stringify(v));
  t("segundo cand2 com 1 voto", v[1]?.characterId === cand2 && v[1]?.votos === 1);
  const evsAp = sql("select acao from civil_registry_events where campaign_id=? and entidade_id=?", campId, eleicao1).map((e) => e.acao);
  t("evento eleicao.apurada", evsAp.includes("eleicao.apurada"), evsAp.join(","));
  const ent = sql("select tipo, ref_tipo, ref_id from gazette_entries where campaign_id=? and ref_id=?", campId, eleicao1);
  t("entrada no diário oficial", ent.length >= 1 && ent[0].ref_tipo === "election", JSON.stringify(ent));
  // voto após apuração → 409
  t("voto após apuração → 409", (await R("POST", `/eleicoes/${eleicao1}/votos`, { cookie: j1.cookie, body: { candidate_character_id: cand2 } })).status === 409);
  // candidatura após apuração → 409
  t("candidatura após apuração → 409", (await R("POST", `/eleicoes/${eleicao1}/candidatos`, { cookie: mestre, body: { character_id: npcId } })).status === 409);

  sec("D — encerramento manual");
  r = await criar({ territory_id: terrId, tipo: "vereador", titulo: "Eleição sem votos", inicio_mundo_ms: INI + 40 * DIA, fim_mundo_ms: INI + 50 * DIA });
  const eleicao2 = eleiId(r);
  r = await R("POST", `/eleicoes/${eleicao2}/encerrar`, { cookie: mestre, body: { motivo: "Cancelada por decisão" } });
  t("encerrar → encerrada", r.status === 200 && r.json?.eleicao?.status === "encerrada", `${r.status}`);
  t("re-encerrar → 409", (await R("POST", `/eleicoes/${eleicao2}/encerrar`, { cookie: mestre, body: {} })).status === 409);
  const evsEnc = sql("select acao from civil_registry_events where campaign_id=? and entidade_id=?", campId, eleicao2).map((e) => e.acao);
  t("evento eleicao.encerrada", evsEnc.includes("eleicao.encerrada"), evsEnc.join(","));
  t("jogador não encerra → 403", (await R("POST", `/eleicoes/${eleicao2}/encerrar`, { cookie: j1.cookie, body: {} })).status === 403);

  sec("E — listagem pública");
  const lista = await R("GET", `/eleicoes?territory_id=${terrId}`, { cookie: j3.cookie });
  t("GET lista por território", lista.status === 200 && lista.json?.eleicoes?.length >= 3, `n=${lista.json?.eleicoes?.length}`);
  t("lista sem votos expostos", !JSON.stringify(lista.json).includes("ballots"));
  t("GET inexistente → 404", (await R("GET", "/eleicoes/ele-fake", { cookie: mestre })).status === 404);
} finally {
  encerrarServidor(proc);
  limparDir(DIR);
}

console.log(`\n${pass} ok / ${fail} falhas`);
process.exit(fail ? 1 : 0);
