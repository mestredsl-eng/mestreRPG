// Sonda FILHO EXP-2 — dossiês e evidências de facção via HTTP.
// Vetores: authz por papel, ACL de conhecimento no GET, idempotência
// requestId, coerência classificação/nature/parent/origin, cross-campaign.
import crypto from "node:crypto";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

const DIR = dirTeste("411-exp2-filho");
const BANCO = `${DIR}/mestre-rpg.db`;
const ARQ = `${DIR}/arquivos`;
const BKS = `${DIR}/backups`;
let proc;
let pass = 0, fail = 0;
const t = (nome, ok, detalhe = "") => {
  if (ok) { pass++; console.log("  ok", nome); }
  else { fail++; console.log("  FALHOU", nome, detalhe); }
};

try {
  await prepararBanco(BANCO);
  const porta = await portaLivre();
  const base = `http://127.0.0.1:${porta}`;
  proc = subirServidor(porta, { banco: BANCO, arquivos: ARQ, backups: BKS, env: { MESTRE_STATE_DIR: `${DIR}/state` } });
  await esperarSaudavel(base, proc);

  const c = await criarCenario(base, BANCO, { jogadores: { j1: "exp2_j1", j2: "exp2_j2" } });
  const { campId, cookieMestre: mestre } = c;
  const j1 = c.jogadores.j1;
  const alvo = c.novoPersonagem(j1.membershipId, "Alvo do Dossiê");
  const R = (metodo, path, opcoes = {}, camp = campId) =>
    req(base, metodo, `/campaigns/${camp}/faccoes${path}`, opcoes);

  // segunda campanha para isolamento
  const camp2 = await req(base, "POST", "/campaigns", { cookie: mestre, body: { name: "Campanha EXP2 B" } });
  const camp2Id = camp2.json?.campanha?.id;

  console.log("\n== A — guards de papel ==");
  let r = await R("POST", "/", { cookie: j1.cookie, body: { name: "X" } });
  t("A-1 jogador não cria facção", r.status === 403, `status=${r.status}`);

  const f1 = (await R("POST", "/", { cookie: mestre, body: { name: "Ordem Sigma", discoveryScope: "concedida" } })).json?.id;
  const k1 = (await R("POST", `/${f1}/conhecimentos`, { cookie: mestre, body: {
    key: "ritual", label: "Ritual", content: "Segredo", accessScope: "concedida",
  } })).json?.id;
  t("A-2 mestre cria facção+conhecimento", !!f1 && !!k1, `f=${f1} k=${k1}`);

  r = await R("POST", `/${f1}/dossies`, { cookie: j1.cookie, body: { targetCharacterId: alvo, knowledgeId: k1 } });
  t("A-3 jogador não cria dossiê (403)", r.status === 403, `status=${r.status}`);
  r = await R("POST", `/${f1}/evidencias`, { cookie: j1.cookie, body: { knowledgeId: k1, summary: "x" } });
  t("A-4 jogador não cria evidência (403)", r.status === 403, `status=${r.status}`);

  console.log("\n== B — dossiê: idempotência e coerência ==");
  const dBody = { targetCharacterId: alvo, knowledgeId: k1, requestId: "exp2-dossie-1" };
  const d1 = await R("POST", `/${f1}/dossies`, { cookie: mestre, body: dBody });
  const d1Replay = await R("POST", `/${f1}/dossies`, { cookie: mestre, body: dBody });
  t("B-1 dossiê criado 201", d1.status === 201, `status=${d1.status} ${JSON.stringify(d1.json)}`);
  t("B-2 replay idêntico → 200 mesmo id", d1Replay.status === 200 && d1Replay.json?.id === d1.json?.id,
    `status=${d1Replay.status}`);
  const dDiv = await R("POST", `/${f1}/dossies`, { cookie: mestre, body: { ...dBody, requestId: "exp2-dossie-1", targetCharacterId: c.novoPersonagem(j1.membershipId, "Outro") } });
  t("B-3 requestId divergente → 409", dDiv.status === 409, `status=${dDiv.status}`);
  const dSemReq = await R("POST", `/${f1}/dossies`, { cookie: mestre, body: { targetCharacterId: alvo, knowledgeId: k1 } });
  t("B-4 mesmo alvo+conhecimento sem requestId → replay 200", dSemReq.status === 200, `status=${dSemReq.status}`);

  r = await R("POST", `/${f1}/dossies`, { cookie: mestre, body: { targetCharacterId: "00000000-0000-4000-8000-00000000dead", knowledgeId: k1 } });
  t("B-5 alvo inexistente → 400", r.status === 400, `status=${r.status}`);
  const f2 = (await R("POST", "/", { cookie: mestre, body: { name: "Ordem Beta", discoveryScope: "concedida" } })).json?.id;
  const k2 = (await R("POST", `/${f2}/conhecimentos`, { cookie: mestre, body: { key: "outro", label: "Outro", content: "x", accessScope: "concedida" } })).json?.id;
  r = await R("POST", `/${f1}/dossies`, { cookie: mestre, body: { targetCharacterId: alvo, knowledgeId: k2 } });
  t("B-6 conhecimento de outra facção → 404", r.status === 404, `status=${r.status}`);

  console.log("\n== C — evidências: coerência classificação/origem ==");
  const dossieId = d1.json?.id;
  const evBase = { knowledgeId: k1, dossierId: dossieId, sourceType: "manual", originId: "testemunha-1",
    classification: "indireta", summary: "Relato de testemunha", confidence: "provavel",
    observedAtWorldMs: 1000, method: "entrevista", context: "ponto de encontro" };
  r = await R("POST", `/${f1}/evidencias`, { cookie: mestre, body: { ...evBase, observedAtWorldMs: undefined, method: undefined, context: undefined } });
  t("C-1 dossiê sem instante/método/contexto → 400", r.status === 400, `status=${r.status}`);
  r = await R("POST", `/${f1}/evidencias`, { cookie: mestre, body: { ...evBase, classification: "derivada" } });
  t("C-2 derivada sem parentEvidenceId → 400", r.status === 400, `status=${r.status}`);
  const ev1 = await R("POST", `/${f1}/evidencias`, { cookie: mestre, body: { ...evBase, requestId: "exp2-ev-1" } });
  t("C-3 evidência indireta criada", ev1.status === 201 || ev1.status === 200, `status=${ev1.status} ${JSON.stringify(ev1.json)}`);
  const ev1id = ev1.json?.id;
  r = await R("POST", `/${f1}/evidencias`, { cookie: mestre, body: { ...evBase, classification: "derivada", parentEvidenceId: ev1id, originId: undefined, requestId: "exp2-ev-2" } });
  t("C-4 derivada com parent válido → criada", r.status === 201 || r.status === 200, `status=${r.status} ${JSON.stringify(r.json)}`);
  r = await R("POST", `/${f1}/evidencias`, { cookie: mestre, body: { ...evBase, classification: "direta", nature: "indireta", requestId: "exp2-ev-3" } });
  t("C-5 direta com nature indireta → 400", r.status === 400, `status=${r.status}`);
  r = await R("POST", `/${f1}/evidencias`, { cookie: mestre, body: { knowledgeId: k1, dossierId: dossieId, sourceType: "manual", summary: "sem origem" } });
  t("C-6 manual+dossiê sem originId → 400", r.status === 400, `status=${r.status}`);

  // filia o personagem do jogador à facção e concede existência (sem conhecimento)
  const memb = await R("POST", `/${f1}/membros`, { cookie: mestre, body: {
    characterId: alvo, affiliation: "simpatizante", functionKey: "informante",
  } });
  const membId = memb.json?.id;
  t("A-5 filiação criada para observador", memb.status === 201 && !!membId, `status=${memb.status}`);
  const gExist = await R("POST", `/${f1}/acessos`, { cookie: mestre, body: {
    factionMemberId: membId, targetType: "existencia",
  } });
  t("A-6 grant de existência criado", gExist.status === 201, `status=${gExist.status}`);

  console.log("\n== D — GET dossiês: ACL por conhecimento ==");
  const gM = await R("GET", `/${f1}/dossies`, { cookie: mestre });
  t("D-1 mestre vê dossiê com evidências", gM.status === 200 && (gM.json?.dossies ?? []).some((d) => d.id === dossieId),
    `status=${gM.status}`);
  const gJ = await R("GET", `/${f1}/dossies?characterId=${alvo}`, { cookie: j1.cookie });
  const dossiesJ = gJ.json?.dossies ?? [];
  t("D-2 jogador com existência mas sem conhecimento → 200 lista vazia", gJ.status === 200 && dossiesJ.length === 0,
    `status=${gJ.status} n=${dossiesJ.length}`);
  const gKnow = await R("POST", `/${f1}/acessos`, { cookie: mestre, body: {
    factionMemberId: membId, targetType: "conhecimento", knowledgeId: k1,
  } });
  t("D-3 grant de conhecimento criado", gKnow.status === 201, `status=${gKnow.status}`);
  const gJ2 = await R("GET", `/${f1}/dossies?characterId=${alvo}`, { cookie: j1.cookie });
  const dossiesJ2 = gJ2.json?.dossies ?? [];
  t("D-4 jogador com conhecimento vê o dossiê (sem evidências internas?)", gJ2.status === 200
    && dossiesJ2.some((d) => d.id === dossieId), `status=${gJ2.status} n=${dossiesJ2.length}`);

  console.log("\n== E — isolamento cross-campaign ==");
  r = await R("GET", `/${f1}/dossies`, { cookie: mestre }, camp2Id);
  t("E-1 facção de outra campanha → 404/vazio sem vazar", r.status === 404 || (r.status === 200 && (r.json?.dossies ?? []).length === 0),
    `status=${r.status}`);

  console.log(`\n=== RESULTADO: ${pass} ok / ${fail} falhas ===`);
} finally {
  try { proc && encerrarServidor(proc); } catch {}
  try { browser?.close?.(); } catch {}
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
