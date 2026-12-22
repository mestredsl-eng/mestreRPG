// Homologação HTTP SOC-1: rotas, guards, escopo de idempotência e
// concessões somente enquanto a facção está ativa. Usa banco descartável.
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (nome, ok, detalhe = "") => {
  if (ok) { pass++; console.log("  ok", nome); }
  else { fail++; console.error("  FALHOU", nome, detalhe); }
};
const DIR = dirTeste("522-soc1-http");
const BANCO = `${DIR}/teste.db`;
const ARQ = `${DIR}/arquivos`;
const BKS = `${DIR}/backups`;
let proc;

try {
  await prepararBanco(BANCO);
  const porta = await portaLivre();
  const base = `http://127.0.0.1:${porta}`;
  proc = subirServidor(porta, { banco: BANCO, arquivos: ARQ, backups: BKS, env: { MESTRE_STATE_DIR: `${DIR}/state` } });
  proc.stderr.on("data", (d) => process.stderr.write(d));
  await esperarSaudavel(base, proc);

  const c = await criarCenario(base, BANCO, {
    jogadores: { jogador: "soc1_http_jogador", outro: "soc1_http_outro" },
  });
  const { campId, cookieMestre: mestre } = c;
  const jogador = c.jogadores.jogador;
  const personagem = c.novoPersonagem(jogador.membershipId, "Agente HTTP");
  const R = (metodo, path, opcoes = {}) => req(base, metodo, `/campaigns/${campId}/faccoes${path}`, opcoes);
  const sql = (query, ...params) => {
    const db = abrirDb(BANCO);
    try { return db.prepare(query).all(...params); } finally { db.close(); }
  };
  const sql1 = (query, ...params) => {
    const db = abrirDb(BANCO);
    try { return db.prepare(query).get(...params); } finally { db.close(); }
  };

  console.log("\n== Guards HTTP e isolamento por observador ==");
  let r = await R("POST", "/", { cookie: jogador.cookie, body: { name: "Não autorizado" } });
  t("jogador não cria facção (403)", r.status === 403, JSON.stringify(r.json));

  const f1r = await R("POST", "/", { cookie: mestre, body: {
    name: "Facção Alpha", discoveryScope: "concedida", requestId: "soc1-http-f1",
  }});
  const f2r = await R("POST", "/", { cookie: mestre, body: {
    name: "Facção Beta", discoveryScope: "concedida", requestId: "soc1-http-f2",
  }});
  const f1 = f1r.json?.id, f2 = f2r.json?.id;
  t("Mestre cria duas facções isoladas", f1r.status === 201 && f2r.status === 201 && f1 !== f2,
    `f1=${f1r.status} f2=${f2r.status}`);

  console.log("\n== requestId de filiação não pode ser reusado entre facções ==");
  const memberBody = { characterId: personagem, affiliation: "infiltrado", functionKey: "pesquisador", requestId: "soc1-shared-member" };
  const m1r = await R("POST", `/${f1}/membros`, { cookie: mestre, body: memberBody });
  const m2Replay = await R("POST", `/${f2}/membros`, { cookie: mestre, body: memberBody });
  t("primeira filiação é criada (201)", m1r.status === 201, JSON.stringify(m1r.json));
  t("mesmo requestId em outra facção é conflito (409)", m2Replay.status === 409,
    `status=${m2Replay.status} ${JSON.stringify(m2Replay.json)}`);
  const member1 = m1r.json?.id;
  const m2r = await R("POST", `/${f2}/membros`, { cookie: mestre, body: {
    characterId: personagem, affiliation: "infiltrado", functionKey: "pesquisador",
  }});
  const member2 = m2r.json?.id;
  t("segunda filiação é criada com requestId próprio", m2r.status === 201 && !!member2,
    JSON.stringify(m2r.json));

  console.log("\n== requestId de conhecimento é limitado à facção ==");
  const knowledgeBody = { key: "operacao", label: "Operação", content: "Dado reservado", accessScope: "concedida", requestId: "soc1-shared-knowledge" };
  const k1r = await R("POST", `/${f1}/conhecimentos`, { cookie: mestre, body: knowledgeBody });
  const k2Replay = await R("POST", `/${f2}/conhecimentos`, { cookie: mestre, body: knowledgeBody });
  t("conhecimento Alpha criado (201)", k1r.status === 201, JSON.stringify(k1r.json));
  t("mesmo requestId de conhecimento em Beta é conflito (409)", k2Replay.status === 409,
    `status=${k2Replay.status} ${JSON.stringify(k2Replay.json)}`);
  const knowledge1 = k1r.json?.id;
  const k2r = await R("POST", `/${f2}/conhecimentos`, { cookie: mestre, body: {
    key: "operacao", label: "Operação", content: "Dado reservado Beta", accessScope: "concedida",
  }});
  const knowledge2 = k2r.json?.id;
  t("conhecimento Beta independente criado", k2r.status === 201 && !!knowledge2, JSON.stringify(k2r.json));

  console.log("\n== Grants, visibilidade e evidências ==");
  const grantBody = { factionMemberId: member1, targetType: "existencia", requestId: "soc1-grant-alpha" };
  const grant1 = await R("POST", `/${f1}/acessos`, { cookie: mestre, body: grantBody });
  t("grant de existência Alpha é criado", grant1.status === 201, JSON.stringify(grant1.json));

  console.log("\n== EXP-2: dossiê compartimentado por conhecimento ==");
  const dossierBody = { targetCharacterId: personagem, knowledgeId: knowledge1, requestId: "exp2-http-dossier" };
  const dossierCreated = await R("POST", `/${f1}/dossies`, { cookie: mestre, body: dossierBody });
  const dossierReplay = await R("POST", `/${f1}/dossies`, { cookie: mestre, body: dossierBody });
  const dossierId = dossierCreated.json?.id;
  t("Mestre cria dossiê ligado a alvo canônico", dossierCreated.status === 201 && !!dossierId,
    JSON.stringify(dossierCreated.json));
  t("criar dossiê com requestId idêntico é replay idempotente", dossierReplay.status === 200 &&
    dossierReplay.json?.id === dossierId && dossierReplay.json?.replay === true,
    JSON.stringify(dossierReplay.json));
  const hiddenDossiers = await R("GET", `/${f1}/dossies?characterId=${encodeURIComponent(personagem)}`, { cookie: jogador.cookie });
  t("dossiê não aparece sem concessão do conhecimento", hiddenDossiers.status === 200 &&
    hiddenDossiers.json?.dossies?.length === 0, JSON.stringify(hiddenDossiers.json));

  const list = await R("GET", `/?characterId=${encodeURIComponent(personagem)}`, { cookie: jogador.cookie });
  t("jogador lista somente facção cuja existência recebeu", list.status === 200 &&
    list.json?.faccoes?.length === 1 && list.json.faccoes[0].id === f1,
    JSON.stringify(list.json).slice(0, 400));

  let view = await R("GET", `/${f1}/visao?characterId=${encodeURIComponent(personagem)}`, { cookie: jogador.cookie });
  t("visão do jogador não expõe membros nem evidências", view.status === 200 &&
    !("membros" in (view.json ?? {})) && !("evidencias" in (view.json ?? {})),
    JSON.stringify(view.json).slice(0, 400));

  const grantKnowledge = await R("POST", `/${f1}/acessos`, { cookie: mestre, body: {
    factionMemberId: member1, targetType: "conhecimento", knowledgeId: knowledge1,
  }});
  t("grant explícito de conhecimento criado", grantKnowledge.status === 201, JSON.stringify(grantKnowledge.json));
  view = await R("GET", `/${f1}/visao?characterId=${encodeURIComponent(personagem)}`, { cookie: jogador.cookie });
  t("jogador recebe somente o fato concedido", view.status === 200 &&
    view.json?.conhecimentos?.some((k) => k.id === knowledge1) &&
    !("evidencias" in (view.json ?? {})),
    JSON.stringify(view.json).slice(0, 400));

  const evidenceBody = { knowledgeId: knowledge1, sourceType: "manual", summary: "Nota do Mestre", confidence: "certeza", requestId: "soc1-shared-evidence" };
  const e1 = await R("POST", `/${f1}/evidencias`, { cookie: mestre, body: evidenceBody });
  const e2Replay = await R("POST", `/${f2}/evidencias`, { cookie: mestre, body: {
    ...evidenceBody, knowledgeId: knowledge2,
  }});
  t("evidência Alpha criada (201)", e1.status === 201, JSON.stringify(e1.json));
  t("requestId de evidência não é replay cross-faction (409)", e2Replay.status === 409,
    `status=${e2Replay.status} ${JSON.stringify(e2Replay.json)}`);

  console.log("\n== EXP-2: proveniência, confirmação e quebra de cadeia ==");
  const exp2e1r = await R("POST", `/${f1}/evidencias`, { cookie: mestre, body: {
    knowledgeId: knowledge1, dossierId, sourceType: "manual", originId: "observacao-primaria-a",
    classification: "direta", nature: "direta", observedAtWorldMs: 1200,
    method: "observação direta", context: "Saguão, durante a sessão",
    summary: "Manifestação observada diretamente.", confidence: "certeza", requestId: "exp2-http-e1",
  }});
  const exp2e1 = exp2e1r.json?.id;
  t("evidência direta salva com origem e metadados", exp2e1r.status === 201 && !!exp2e1 &&
    sql1("select origin_id from faction_evidence where id=?", exp2e1)?.origin_id === "observacao-primaria-a",
    `status=${exp2e1r.status} ${JSON.stringify(exp2e1r.json)}`);

  const derivada = await R("POST", `/${f1}/evidencias`, { cookie: mestre, body: {
    knowledgeId: knowledge1, dossierId, sourceType: "manual", classification: "derivada",
    parentEvidenceId: exp2e1, observedAtWorldMs: 1201, method: "análise do registro",
    context: "Recorte da mesma observação original", summary: "Análise derivada da observação A.",
    requestId: "exp2-http-derived",
  }});
  t("evidência derivada herda a origem original", derivada.status === 201 &&
    sql1("select origin_id from faction_evidence where id=?", derivada.json?.id)?.origin_id === "observacao-primaria-a" &&
    sql1("select parent_evidence_id from faction_evidence where id=?", derivada.json?.id)?.parent_evidence_id === exp2e1,
    `status=${derivada.status} ${JSON.stringify(derivada.json)}`);

  const exp2e2 = await R("POST", `/${f1}/evidencias`, { cookie: mestre, body: {
    knowledgeId: knowledge1, dossierId, sourceType: "manual", originId: "testemunha-independente-b",
    classification: "testemunhal", nature: "indireta", observedAtWorldMs: 1202,
    method: "depoimento", context: "Relato separado, sem acesso à observação A",
    summary: "Testemunho independente.", confidence: "provavel", requestId: "exp2-http-e2",
  }});
  t("duas origens, uma direta, confirmam o dossiê", exp2e2.status === 201 &&
    exp2e2.json?.statusDossie === "sobrenatural_confirmado" &&
    sql1("select status from faction_dossiers where id=?", dossierId)?.status === "sobrenatural_confirmado" &&
    sql1("select count(distinct origin_id) as n from faction_evidence where dossier_id=?", dossierId)?.n === 2,
    `status=${exp2e2.status} ${JSON.stringify(exp2e2.json)}`);

  // A concorrência é testada no endpoint legado, sem adicionar outra origem
  // ao dossiê e alterar o conjunto usado pelos testes de revogação/adjudicação.
  const evidenceConcorrenteBody = {
    knowledgeId: knowledge1, sourceType: "manual",
    summary: "Registro legado repetido em chamadas concorrentes.",
    confidence: "duvidosa", requestId: "exp2-http-concorrente",
  };
  const concorrentes = await Promise.all([
    R("POST", `/${f1}/evidencias`, { cookie: mestre, body: evidenceConcorrenteBody }),
    R("POST", `/${f1}/evidencias`, { cookie: mestre, body: evidenceConcorrenteBody }),
  ]);
  const concorrenteStatuses = concorrentes.map((r) => r.status).sort((a,b)=>a-b);
  t("requests concorrentes com a mesma chave criam uma única evidência", 
    concorrenteStatuses[0] === 200 && concorrenteStatuses[1] === 201 &&
    sql1("select count(*) as n from faction_evidence where campaign_id=? and request_id='exp2-http-concorrente'", campId)?.n === 1 &&
    concorrentes[0].json?.id === concorrentes[1].json?.id,
    JSON.stringify({statuses:concorrenteStatuses,replies:concorrentes.map((r)=>r.json)}));

  const dossierVisible = await R("GET", `/${f1}/dossies?characterId=${encodeURIComponent(personagem)}`, { cookie: jogador.cookie });
  t("observador autorizado vê o dossiê, mas não evidências ou eventos", dossierVisible.status === 200 &&
    dossierVisible.json?.dossies?.some((d) => d.id === dossierId && d.status === "sobrenatural_confirmado") &&
    !( "evidencias" in (dossierVisible.json?.dossies?.find((d) => d.id === dossierId) ?? {})) &&
    !( "eventos" in (dossierVisible.json?.dossies?.find((d) => d.id === dossierId) ?? {})),
    JSON.stringify(dossierVisible.json).slice(0, 500));

  const contestBody = {
    integrityStatus: "contestada",
    reason: "A observação original foi contestada; a derivada perde a mesma cadeia.",
    requestId: "exp2-http-contest-e1",
  };
  const contestada = await R("PATCH", `/${f1}/evidencias/${exp2e1}/integridade`, { cookie: mestre, body: contestBody });
  const contestadaReplay = await R("PATCH", `/${f1}/evidencias/${exp2e1}/integridade`, { cookie: mestre, body: contestBody });
  t("contestar origem retira confirmação e preserva o dossiê", contestada.status === 200 &&
    contestada.json?.statusDossie === "suspeito" &&
    sql1("select status from faction_dossiers where id=?", dossierId)?.status === "suspeito" &&
    sql1("select integrity_status from faction_evidence where id=?", exp2e1)?.integrity_status === "contestada",
    `status=${contestada.status} ${JSON.stringify(contestada.json)}`);
  t("replay da contestação não duplica evento", contestadaReplay.status === 200 &&
    contestadaReplay.json?.replay === true &&
    sql1("select count(*) as n from faction_dossier_events where campaign_id=? and request_id='exp2-http-contest-e1'", campId)?.n === 1,
    `status=${contestadaReplay.status} ${JSON.stringify(contestadaReplay.json)}`);

  const contestWitness = await R("PATCH", `/${f1}/evidencias/${exp2e2.json?.id}/integridade`, { cookie: mestre, body: {
    integrityStatus: "contestada", reason: "O testemunho independente também foi invalidado.",
    requestId: "exp2-http-contest-e2",
  }});
  t("sem qualquer evidência válida, o dossiê volta a pista", contestWitness.status === 200 &&
    contestWitness.json?.statusDossie === "pista" &&
    sql1("select status from faction_dossiers where id=?", dossierId)?.status === "pista",
    `status=${contestWitness.status} ${JSON.stringify(contestWitness.json)}`);

  const adjudicada = await R("POST", `/${f1}/evidencias`, { cookie: mestre, body: {
    knowledgeId: knowledge1, dossierId, sourceType: "manual", originId: "prova-primaria-adjudicada",
    classification: "testemunhal", nature: "direta", observedAtWorldMs: 1204,
    method: "depoimento ocular registrado", context: "O observador presenciou o evento no local",
    adjudicationReason: "O Mestre verificou a origem primária e adjudicou a evidência como inequívoca.",
    summary: "Depoimento ocular inequívoco.", confidence: "certeza", requestId: "exp2-http-adjudicada",
  }});
  t("uma evidência testemunhal direta adjudicada pelo Mestre confirma sozinha", adjudicada.status === 201 &&
    adjudicada.json?.statusDossie === "sobrenatural_confirmado" &&
    sql1("select confirmation_basis from faction_dossiers where id=?", dossierId)?.confirmation_basis === "evidencia_direta_inequivoca" &&
    sql1("select m.role from memberships m join faction_dossiers d on d.confirmed_by_membership_id=m.id where d.id=?", dossierId)?.role === "mestre",
    `status=${adjudicada.status} ${JSON.stringify(adjudicada.json)}`);

  view = await R("GET", `/${f1}/visao`, { cookie: mestre });
  t("Mestre mantém visão administrativa com evidências", view.status === 200 &&
    Array.isArray(view.json?.membros) && Array.isArray(view.json?.evidencias) &&
    view.json.evidencias.some((e) => e.id === e1.json?.id),
    JSON.stringify(view.json).slice(0, 400));

  console.log("\n== Facção arquivada não recebe novo grant ==");
  const archived = await R("PATCH", `/${f2}`, { cookie: mestre, body: { status: "arquivada" } });
  t("facção Beta arquivada", archived.status === 200, JSON.stringify(archived.json));
  const before = sql1("select count(*) as n from faction_access_grants where campaign_id=?", campId)?.n ?? -1;
  const denied = await R("POST", `/${f2}/acessos`, { cookie: mestre, body: {
    factionMemberId: member2, targetType: "existencia", requestId: "soc1-grant-archived",
  }});
  const after = sql1("select count(*) as n from faction_access_grants where campaign_id=?", campId)?.n ?? -1;
  t("grant em facção arquivada é negado (404)", denied.status === 404, JSON.stringify(denied.json));
  t("negação não cria grant", before === after, `before=${before} after=${after}`);

  console.log("\n== Auditoria dos conflitos de idempotência ==");
  const requests = sql("select request_id, count(*) as n from faction_members where campaign_id=? and request_id='soc1-shared-member' group by request_id", campId);
  t("somente um registro persiste para requestId de filiação conflitante", requests.length === 1 && requests[0].n === 1);
  const knowledgeRequests = sql("select request_id, count(*) as n from faction_knowledge where campaign_id=? and request_id='soc1-shared-knowledge' group by request_id", campId);
  t("somente um registro persiste para requestId de conhecimento conflitante", knowledgeRequests.length === 1 && knowledgeRequests[0].n === 1);
  const evidenceRequests = sql("select request_id, count(*) as n from faction_evidence where campaign_id=? and request_id='soc1-shared-evidence' group by request_id", campId);
  t("somente uma evidência persiste para requestId conflitante", evidenceRequests.length === 1 && evidenceRequests[0].n === 1);
} catch (err) {
  fail++;
  console.error("FALHOU exceção:", err?.stack ?? err);
} finally {
  if (proc) {
    try { await encerrarServidor(proc); }
    catch (err) { fail++; console.error("FALHOU encerramento do servidor:", err?.message ?? err); }
  }
  if (!limparDir(DIR)) fail++;
}

console.log(`\nSOC-1 HTTP: ${pass} aprovadas; ${fail} falhas.`);
if (fail) process.exitCode = 1;
