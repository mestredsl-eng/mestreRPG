// TDD FILHO — C-E1 ELEIÇÕES (#411, contrato-iii TG 7361619933)
// Realinhada à superfície real da PR #485: POST/GET /eleicoes
// (+/:id, /:id/candidatos, /:id/votos, /:id/encerrar), snake_case,
// {eleicao}/{votou}.
//
// Pinado: voto secreto — ballots nunca projetados; status derivado do
// relógio (convocatoria→votacao→apurada); 1 voto por eleitor×eleição
// (UNIQUE); eleitor = 1º personagem do usuário c/ membership ativa;
// candidato = personagem membership ativa OU NPC aprovado; apuração no
// hook do relógio em fim_mundo_ms → vencedores ordenados + evento
// eleicao.apurada + entrada gazette; encerrar mestre; janela inválida
// 422; requestId+payloadHash.
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " =");

const DIR = dirTeste("411-ce1-eleicoes-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
const DIA_MS = 24 * 3600 * 1000;

let proc;
try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, { jogadores: { jogador1: "jog1", jogador2: "jog2", jogador3: "jog3" } });
  const { campId, cookieMestre } = c;
  const j1 = c.jogadores.jogador1, j2 = c.jogadores.jogador2, j3 = c.jogadores.jogador3;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, cookieMestre, campId);

  const q1 = (sql, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(sql).get(...a); db.close(); return r; };
  const dbW = () => abrirDb(BANCO);
  const temTabela = (tb) => q1("select count(*) c from sqlite_master where type='table' and name=?", tb)?.c > 0;
  const mundoAgora = () => {
    const r = q1("select acumulado_ms a, segmento_inicio_ms s, vivo v from campaign_relogio_mundo where campaign_id=?", campId);
    return (r?.a ?? 0) + (r?.v && r?.s ? Math.max(0, Date.now() - r.s) : 0);
  };

  sec("setup C-E1: território, candidatos, eleitores");
  let r = await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Cid F9e1", slug: "cid-f9e1", tipo: "cidade" } });
  const tCid = r.json?.territorio?.id;
  // 1 char por usuário (eleitor = 1º personagem — determinístico)
  const charA = c.novoPersonagem(j1.membershipId, "Candidata A F9e1");
  const charB = c.novoPersonagem(j2.membershipId, "Candidato B F9e1");
  const charC = c.novoPersonagem(j3.membershipId, "Eleitora C F9e1");
  const charNpc = c.novoPersonagem(j3.membershipId, "Candidato NPC F9e1");
  const charRasc = c.novoPersonagem(j1.membershipId, "Rascunho F9e1"); // sem aprovação → inelegível? (membership ativa pode bastar)
  {
    const db = dbW();
    for (const id of [charA, charB, charC, charNpc]) {
      db.prepare("update characters set status='aprovada' where id=?").run(id);
    }
    db.prepare("update characters set is_npc=1 where id=?").run(charNpc);
    db.close();
  }
  t("setup completo", !!tCid && !!charA && !!charB && !!charC, `cid=${tCid}`);

  const novaEleicao = (body, cookie = cookieMestre) => R("POST", "/eleicoes", { cookie, body });
  const M0 = mundoAgora();
  const ini = Math.max(1, M0 - 1000); // já iniciada → votacao ao materializar
  const fim = M0 + 2 * DIA_MS;     // apura após +2d

  sec("E1-1. criação + validações + idempotência");
  r = await novaEleicao({ territory_id: tCid, tipo: "cargo_executivo", titulo: "Eleição F9e1", inicio_mundo_ms: ini, fim_mundo_ms: fim, candidatos: [charA, charB, charNpc], requestId: "ce1-el-001" });
  t("mestre convoca → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  const el = r.json?.eleicao;
  t("status inicial + candidatos", el?.status === "convocatoria" && el?.candidatos?.length === 3, JSON.stringify(el).slice(0, 140));
  r = await novaEleicao({ territory_id: tCid, tipo: "cargo_executivo", titulo: "Eleição F9e1", inicio_mundo_ms: ini, fim_mundo_ms: fim, candidatos: [charA, charB, charNpc], requestId: "ce1-el-001" });
  t("replay requestId → mesmo id", r.status === 200 && r.json?.eleicao?.id === el?.id, `${r.status}`);
  r = await novaEleicao({ territory_id: tCid, tipo: "cargo_executivo", titulo: "Outra", inicio_mundo_ms: ini, fim_mundo_ms: fim, requestId: "ce1-el-001" });
  t("requestId divergente → 409", r.status === 409, `${r.status}`);
  r = await novaEleicao({ territory_id: tCid, tipo: "cargo_executivo", titulo: "x", inicio_mundo_ms: fim, fim_mundo_ms: ini }, j1.cookie);
  t("jogador convoca → 403", r.status === 403, `${r.status}`);
  r = await novaEleicao({ territory_id: tCid, tipo: "cargo_executivo", titulo: "Janela ruim", inicio_mundo_ms: fim, fim_mundo_ms: ini }, cookieMestre);
  t("fim<=inicio → 422 janela_invalida", r.status === 422, `${r.status}`);
  r = await novaEleicao({ territory_id: "ter-inexistente", tipo: "outro", titulo: "x", inicio_mundo_ms: ini, fim_mundo_ms: fim }, cookieMestre);
  t("território inexistente → 404", r.status === 404, `${r.status}`);
  r = await novaEleicao({ territory_id: tCid, tipo: "cargo_executivo", titulo: "Candidato ruim", inicio_mundo_ms: ini, fim_mundo_ms: fim, candidatos: ["char-inexistente"] }, cookieMestre);
  t("candidato inexistente → 422", r.status === 422, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  // candidato tardio via rota dedicada
  r = await R("POST", `/eleicoes/${el.id}/candidatos`, { cookie: cookieMestre, body: { character_id: charRasc } });
  t("candidatura tardia charRasc → 200 ou 422 (elegibilidade)", [200, 422].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  if (r.status === 200) {
    r = await R("POST", `/eleicoes/${el.id}/candidatos`, { cookie: cookieMestre, body: { character_id: "char-inexistente" } });
    t("candidatura inexistente → 422", r.status === 422, `${r.status}`);
  }

  sec("E1-2. janela de votação + sigilo + unicidade");
  // materializa: GET detalhe dispara sincronizarStatus → votacao (ini já passou)
  r = await R("GET", `/eleicoes/${el.id}`, { cookie: j1.cookie });
  t("status votacao após início", r.json?.eleicao?.status === "votacao", String(r.json?.eleicao?.status));
  // voto: j1→charA, j2→charA, j3→charB  (vencedor esperado charA=2)
  r = await R("POST", `/eleicoes/${el.id}/votos`, { cookie: j1.cookie, body: { candidate_character_id: charA } });
  t("j1 vota → 201", r.status === 201 && r.json?.votou === true, `${r.status}`);
  r = await R("POST", `/eleicoes/${el.id}/votos`, { cookie: j1.cookie, body: { candidate_character_id: charB } });
  t("j1 voto duplicado → 409", r.status === 409, `${r.status}`);
  r = await R("POST", `/eleicoes/${el.id}/votos`, { cookie: j2.cookie, body: { candidate_character_id: charA } });
  t("j2 vota → 201", r.status === 201, `${r.status}`);
  r = await R("POST", `/eleicoes/${el.id}/votos`, { cookie: j3.cookie, body: { candidate_character_id: charB } });
  t("j3 vota → 201", r.status === 201, `${r.status}`);
  r = await R("POST", `/eleicoes/${el.id}/votos`, { cookie: j1.cookie, body: { candidate_character_id: "char-inexistente" } });
  t("voto p/ não-candidato → 422/409", [409, 422].includes(r.status), `${r.status}`);
  // sigilo: nenhuma projeção expõe votos/candidato votado
  r = await R("GET", `/eleicoes/${el.id}`, { cookie: j1.cookie });
  const det = JSON.stringify(r.json ?? {});
  t("GET detalhe sem vencedores/votos (sigilo)", !det.includes("vencedores") && !det.includes("ballot"), det.slice(0, 160));
  r = await R("GET", "/eleicoes", { cookie: j1.cookie });
  const lst = JSON.stringify(r.json ?? {});
  t("GET lista sem vencedores", !lst.includes("vencedores"), lst.slice(0, 160));
  if (temTabela("ballots")) {
    const n = q1("select count(*) c from ballots where election_id=?", el.id)?.c ?? 0;
    t("3 ballots gravados", n === 3, `n=${n}`);
  }

  sec("E1-3. eleição futura → voto fechado; apuração no relógio");
  const M1 = mundoAgora();
  r = await novaEleicao({ territory_id: tCid, tipo: "vereador", titulo: "Eleição futura F9e1", inicio_mundo_ms: M1 + 4 * DIA_MS, fim_mundo_ms: M1 + 6 * DIA_MS, candidatos: [charA] });
  const elFut = r.json?.eleicao;
  t("eleição futura criada", r.status === 201, `${r.status}`);
  r = await R("POST", `/eleicoes/${elFut.id}/votos`, { cookie: j1.cookie, body: { candidate_character_id: charA } });
  t("voto antes da janela → 409 votacao_fechada", r.status === 409, `${r.status}`);
  // apuração da eleição principal: avança além do fim (+2d)
  const avancar = (dias, cmd) => R("POST", "/relogio/avancar", { cookie: cookieMestre, body: { tipo: "periodo", periodo: { dias }, comandoId: cmd } });
  await avancar(3, "ce1-av-3d");
  r = await R("GET", `/eleicoes/${el.id}`, { cookie: j1.cookie });
  const elFin = r.json?.eleicao ?? {};
  t("status apurada", elFin.status === "apurada", String(elFin.status));
  t("vencedores ordenados charA(2)>charB(1)", Array.isArray(elFin.vencedores) && elFin.vencedores[0]?.characterId === charA && elFin.vencedores[0]?.votos === 2 && elFin.vencedores[1]?.characterId === charB && elFin.vencedores[1]?.votos === 1, JSON.stringify(elFin.vencedores));
  // voto após apuração → fechado
  r = await R("POST", `/eleicoes/${el.id}/votos`, { cookie: j3.cookie, body: { candidate_character_id: charNpc } });
  t("voto após apuração → 409", r.status === 409, `${r.status}`);
  // diário oficial recebeu apuração
  if (temTabela("gazette_entries")) {
    const ent = q1("select id, titulo from gazette_entries where campaign_id=? and ref_id=?", campId, el.id);
    t("apuração publicada no diário", !!ent?.id, JSON.stringify(ent).slice(0, 120));
  }
  if (temTabela("civil_registry_events")) {
    const ev = q1("select count(*) c from civil_registry_events where campaign_id=? and acao='eleicao.apurada'", campId)?.c ?? 0;
    t("evento eleicao.apurada", ev >= 1, `n=${ev}`);
  }

  sec("E1-4. encerrar + candidatura tardia bloqueada");
  r = await R("POST", `/eleicoes/${elFut.id}/candidatos`, { cookie: cookieMestre, body: { character_id: charB } });
  t("candidatura em eleição futura → 200", r.status === 200, `${r.status}`);
  r = await R("POST", `/eleicoes/${el.id}/encerrar`, { cookie: j1.cookie, body: {} });
  t("jogador encerra → 403", r.status === 403, `${r.status}`);
  // encerra a futura antes da janela
  r = await R("POST", `/eleicoes/${elFut.id}/encerrar`, { cookie: cookieMestre, body: { motivo: "anulada" } });
  t("mestre encerra → 200 encerrada", r.status === 200 && r.json?.eleicao?.status === "encerrada", `${r.status}`);
  r = await R("POST", `/eleicoes/${elFut.id}/encerrar`, { cookie: cookieMestre, body: {} });
  t("dupla encerrada → 409", r.status === 409, `${r.status}`);
  r = await R("POST", `/eleicoes/${el.id}/candidatos`, { cookie: cookieMestre, body: { character_id: charC } });
  t("candidatura em apurada → 409 eleicao_encerrada", r.status === 409, `${r.status}`);

} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\nRESULTADO: ${pass} ok / ${fail} falhas`);
process.exit(fail ? 1 : 0);
