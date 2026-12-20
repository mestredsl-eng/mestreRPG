// Sonda FILHO — EXP-1 (#602): instalações experimentais compartimentadas.
// Vetores HTTP não cobertos pela suíte lib-level do PAI:
//  A) create: authz, strict schema, refs cruzadas, idempotência requestId;
//  B) list: só mestre; visao: escopo por concessão (existência obrigatória,
//     seções gated por scope, jogador não vê finalidade/localização sem grant);
//  C) ciclo de vida: ativar replay, suspender revoga acessos em cascata,
//     encerrada é terminal;
//  D) equipe/tarefas: duplicata, cascata de revogação, ACL do jogador
//     (precisa existência + tarefa), cancelar só mestre;
//  E) acessos: escopo/target validados, revogação idempotente;
//  F) isolamento cross-campaign.
import crypto from "node:crypto";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-exp1-filho");
const BANCO = `${DIR}/banco`;
const ARQ = `${DIR}/arq`, BKS = `${DIR}/bks`;
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

const exec = (sql, ...a) => { const db = abrirDb(BANCO); try { return db.prepare(sql).run(...a); } finally { db.close(); } };
const q1 = (sql, ...a) => { const db = abrirDb(BANCO); try { return db.prepare(sql).get(...a); } finally { db.close(); } };

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: ARQ, backups: BKS });
  proc.stderr.on("data", () => {});
  await esperarSaudavel(BASE, proc);

  const c = await criarCenario(BASE, BANCO, { ficha: false, jogadores: { j: "exp1_filho" } });
  const cid = c.campId, M = c.cookieMestre;
  const J = c.jogadores.j;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${cid}${p}`, o);
  const agora = Date.now();

  sec("Setup — facção, imóvel e personagem do jogador");
  const facId = crypto.randomUUID();
  exec(`insert into factions (id,campaign_id,name,category,description,discovery_scope,status,company_id,created_by_membership_id,request_id,payload_hash,created_at,updated_at)
        values (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    facId, cid, "Facção Secreta FILHO", "criminal", "facção de teste", "campanha", "ativa",
    null, c.membMestre, null, null, agora, agora);
  const propId = crypto.randomUUID();
  exec(`insert into properties (id,campaign_id,territory_id,world_place_id,tipo,descricao,endereco_livre,valor_cents,character_id,company_id,occupant_character_id,aluguel_cents,aluguel_periodicidade,status,created_at,updated_at)
        values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    propId, cid, null, null, "outro", "Imóvel FILHO", "Endereço Secreto 42", null,
    c.personagemMestre ?? null, null, null, null, null, "disponivel", agora, agora);
  const charJogador = c.novoPersonagem(J.membershipId, "Agente FILHO");

  sec("A — create: authz, schema, refs, idempotência");
  let r = await R("POST", "/instalacoes-experimentais", { cookie: J.cookie, body: { factionId: facId, propertyId: propId, codename: "X", purpose: "Y" } });
  t("A-1 jogador → 403", r.status === 403, JSON.stringify(r.json));
  r = await R("POST", "/instalacoes-experimentais", { cookie: M, body: { factionId: facId, propertyId: propId, codename: "X", purpose: "Y", extra: 1 } });
  t("A-2 campo extra strict → 400", r.status === 400, JSON.stringify(r.json));
  r = await R("POST", "/instalacoes-experimentais", { cookie: M, body: { factionId: crypto.randomUUID(), propertyId: propId, codename: "X", purpose: "Y" } });
  t("A-3 facção inexistente → 404", r.status === 404 && r.json?.erro === "faccao_nao_encontrada", JSON.stringify(r.json));
  r = await R("POST", "/instalacoes-experimentais", { cookie: M, body: { factionId: facId, propertyId: crypto.randomUUID(), codename: "X", purpose: "Y" } });
  t("A-4 imóvel inexistente → 404", r.status === 404 && r.json?.erro === "imovel_nao_encontrado_na_campanha", JSON.stringify(r.json));
  const reqId = "exp1-" + crypto.randomUUID();
  const bodyCreate = { factionId: facId, propertyId: propId, codename: "Lab FILHO", purpose: "Pesquisa sigilosa", secrecy: "compartimentada", requestId: reqId };
  r = await R("POST", "/instalacoes-experimentais", { cookie: M, body: bodyCreate });
  const instId = r.json?.id;
  t("A-5 create 201", r.status === 201 && !!instId, JSON.stringify(r.json));
  r = await R("POST", "/instalacoes-experimentais", { cookie: M, body: bodyCreate });
  t("A-6 replay requestId → 200 mesmo id", r.status === 200 && r.json?.id === instId && r.json?.replay === true, JSON.stringify(r.json));
  r = await R("POST", "/instalacoes-experimentais", { cookie: M, body: { ...bodyCreate, codename: "Outro" } });
  t("A-7 requestId divergente → 409", r.status === 409 && r.json?.erro === "requestid_divergente", JSON.stringify(r.json));

  sec("B — list e visao com escopo");
  r = await R("GET", "/instalacoes-experimentais", { cookie: J.cookie });
  t("B-1 jogador não lista → 403", r.status === 403, JSON.stringify(r.json));
  r = await R("GET", "/instalacoes-experimentais", { cookie: M });
  t("B-2 mestre lista contém a instalação", r.status === 200 && r.json?.instalacoes?.some(i => i.id === instId), JSON.stringify(r.json?.instalacoes?.length));
  r = await R("GET", `/instalacoes-experimentais/${instId}/visao`, { cookie: J.cookie });
  t("B-3 jogador sem characterId → 400", r.status === 400 && r.json?.erro === "personagem_obrigatorio", JSON.stringify(r.json));
  r = await R("GET", `/instalacoes-experimentais/${instId}/visao?characterId=${charJogador}`, { cookie: J.cookie });
  t("B-4 jogador sem staff/vínculo → 404", r.status === 404, JSON.stringify(r.json));
  r = await R("GET", `/instalacoes-experimentais/${instId}/visao`, { cookie: M });
  t("B-5 mestre vê finalidade e localização", r.status === 200 && r.json?.finalidade === "Pesquisa sigilosa" && !!r.json?.localizacao, JSON.stringify(Object.keys(r.json ?? {})));

  sec("C — ciclo de vida e cascata de revogação");
  r = await R("POST", `/instalacoes-experimentais/${instId}/ativar`, { cookie: M });
  t("C-1 ativar → 200", r.status === 200, JSON.stringify(r.json));
  r = await R("POST", `/instalacoes-experimentais/${instId}/ativar`, { cookie: M });
  t("C-2 ativar replay → 200", r.status === 200 && r.json?.replay === true, JSON.stringify(r.json));

  sec("D — equipe, tarefa e ACL do jogador");
  r = await R("POST", `/instalacoes-experimentais/${instId}/equipe`, { cookie: M, body: { characterId: charJogador, functionKey: "agente" } });
  const staffId = r.json?.id;
  t("D-1 adicionar staff 201", r.status === 201 && !!staffId, JSON.stringify(r.json));
  r = await R("POST", `/instalacoes-experimentais/${instId}/equipe`, { cookie: M, body: { characterId: charJogador } });
  t("D-2 duplicata staff → 409", r.status === 409 && r.json?.erro === "personagem_ja_esta_na_equipe", JSON.stringify(r.json));
  r = await R("POST", `/instalacoes-experimentais/${instId}/tarefas`, { cookie: M, body: { assignedStaffId: staffId, title: "Coletar amostra", instructions: "Traga a amostra ao posto" } });
  const taskId = r.json?.id;
  t("D-3 tarefa atribuída 201", r.status === 201 && !!taskId, JSON.stringify(r.json));
  // Jogador tenta executar sem grant de existência → 403.
  r = await R("PATCH", `/instalacoes-experimentais/${instId}/tarefas/${taskId}`, { cookie: J.cookie, body: { characterId: charJogador, status: "em_andamento" } });
  t("D-4 sem grant existência → 403", r.status === 403, JSON.stringify(r.json));
  // Concede existência + tarefa explícita.
  r = await R("POST", `/instalacoes-experimentais/${instId}/acessos`, { cookie: M, body: { staffId, scope: "existencia" } });
  const grantExiste = r.json?.id;
  t("D-5 grant existência 201", r.status === 201 && !!grantExiste, JSON.stringify(r.json));
  r = await R("PATCH", `/instalacoes-experimentais/${instId}/tarefas/${taskId}`, { cookie: J.cookie, body: { characterId: charJogador, status: "em_andamento" } });
  t("D-6 com grants → 200", r.status === 200, JSON.stringify(r.json));
  r = await R("PATCH", `/instalacoes-experimentais/${instId}/tarefas/${taskId}`, { cookie: J.cookie, body: { characterId: charJogador, status: "cancelada" } });
  t("D-7 jogador não cancela → 403", r.status === 403 && r.json?.erro === "somente_mestre_cancela_tarefa", JSON.stringify(r.json));
  // Revoga existência → tarefa bloqueada de novo.
  r = await R("POST", `/instalacoes-experimentais/${instId}/acessos/${grantExiste}/revogar`, { cookie: M, body: {} });
  t("D-8 revogar grant → 200", r.status === 200, JSON.stringify(r.json));
  r = await R("PATCH", `/instalacoes-experimentais/${instId}/tarefas/${taskId}`, { cookie: J.cookie, body: { characterId: charJogador, status: "concluida" } });
  t("D-9 pós-revogação → 403", r.status === 403, JSON.stringify(r.json));

  sec("E — visao do jogador com grants parciais");
  await R("POST", `/instalacoes-experimentais/${instId}/acessos`, { cookie: M, body: { staffId, scope: "existencia" } });
  await R("POST", `/instalacoes-experimentais/${instId}/acessos`, { cookie: M, body: { staffId, scope: "localizacao" } });
  r = await R("GET", `/instalacoes-experimentais/${instId}/visao?characterId=${charJogador}`, { cookie: J.cookie });
  const view = r.json;
  t("E-1 existência+localização: vê local mas NÃO finalidade/equipe/sujeitos",
    r.status === 200 && !!view?.localizacao && view?.finalidade === undefined
    && view?.equipe === undefined && view?.sujeitos === undefined && view?.recursos === undefined,
    JSON.stringify(Object.keys(view ?? {})));
  t("E-2 view do jogador não vaza worldPlaceId/territoryId do imóvel",
    view?.localizacao && !("worldPlaceId" in view.localizacao) && !("territoryId" in view.localizacao),
    JSON.stringify(view?.localizacao));
  r = await R("GET", `/instalacoes-experimentais/${instId}/visao?characterId=${charJogador}`, { cookie: J.cookie });
  t("E-3 instalacao expõe só campos públicos", !view?.instalacao?.purpose && !view?.instalacao?.notes
    && view?.instalacao?.codename === "Lab FILHO", JSON.stringify(view?.instalacao));

  sec("F — suspensão revoga acessos; encerrada é terminal");
  r = await R("PATCH", `/instalacoes-experimentais/${instId}/status`, { cookie: M, body: { status: "suspensa" } });
  t("F-1 suspender → 200", r.status === 200, JSON.stringify(r.json));
  const grantsAtivos = q1(`select count(*) n from experimental_installation_access where installation_id=? and status='ativa'`, instId)?.n;
  t("F-2 suspensão revogou todos os grants", grantsAtivos === 0, `grantsAtivos=${grantsAtivos}`);
  r = await R("GET", `/instalacoes-experimentais/${instId}/visao?characterId=${charJogador}`, { cookie: J.cookie });
  t("F-3 suspensa → jogador 404 (só ativa visível)", r.status === 404, JSON.stringify(r.json));
  r = await R("PATCH", `/instalacoes-experimentais/${instId}/status`, { cookie: M, body: { status: "ativa" } });
  t("F-4 reativar de suspensa → 200", r.status === 200, JSON.stringify(r.json));
  r = await R("PATCH", `/instalacoes-experimentais/${instId}/status`, { cookie: M, body: { status: "encerrada" } });
  t("F-5 encerrar → 200", r.status === 200, JSON.stringify(r.json));
  r = await R("PATCH", `/instalacoes-experimentais/${instId}/status`, { cookie: M, body: { status: "ativa" } });
  t("F-6 encerrada é terminal → 409", r.status === 409 && r.json?.erro === "instalacao_encerrada_terminal", JSON.stringify(r.json));
  r = await R("POST", `/instalacoes-experimentais/${instId}/equipe`, { cookie: M, body: { characterId: crypto.randomUUID() } });
  t("F-7 equipe em encerrada → 409", r.status === 409 && r.json?.erro === "instalacao_encerrada", JSON.stringify(r.json));

  sec("G — isolamento cross-campaign");
  const camp2 = await req(BASE, "POST", "/campaigns", { cookie: M, body: { name: "Outra Campanha EXP1" } });
  const cid2 = camp2.json?.campanha?.id;
  r = await req(BASE, "GET", `/campaigns/${cid2}/instalacoes-experimentais/${instId}/visao`, { cookie: M });
  t("G-1 visao de outra campanha → 404", r.status === 404, JSON.stringify(r.json));
  r = await req(BASE, "PATCH", `/campaigns/${cid2}/instalacoes-experimentais/${instId}/status`, { cookie: M, body: { status: "ativa" } });
  t("G-2 status de outra campanha → 404", r.status === 404, JSON.stringify(r.json));

  console.log(`\n=== RESULTADO: ${pass} ok / ${fail} falhas ===`);
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
