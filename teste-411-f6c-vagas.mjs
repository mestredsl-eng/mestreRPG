// Suíte F6c — vagas e candidaturas (#411, contrato TG 7295866399 +
// caminhos 7296072821 + adjudicações 7295485945/7295595711/7296635518,
// GO Dono 7296803143). Cobre critérios §10 + threat model INTER R1-R12:
// board global sem vazamento, descoberta gestor-scoped, gestão via
// acessoEmpresa, self-scope candidato (membership AO VIVO), NPC/mestre
// proibidos, UNIQUE pendente, requestId idempotente, desistir replay,
// aceitar atômico (employment+audit na mesma tx), vínculo pré-existente
// → 409 sem efeito parcial, fechar/cancelar em lote + replay, corridas,
// cross-campaign 404, audit privado, backup/restore + FK.
import Database from "better-sqlite3";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-f6c-vagas");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO);
  const { campId, cookieMestre, jogadores, novoPersonagem } = c;
  const j1 = jogadores.jogador1, j2 = jogadores.jogador2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  const RC = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}/companies${p}`, o);
  const RT = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}/trabalho${p}`, o);

  // ---------- seeds ----------
  sec("Seeds — empresas, gestor, personagens (jogador + NPC)");
  const empA = (await RC("POST", "", { cookie: cookieMestre, body: { name: "Empresa A F6c" } })).json?.id;
  const empB = (await RC("POST", "", { cookie: cookieMestre, body: { name: "Empresa B F6c" } })).json?.id;
  await RC("POST", `/${empA}/gestores`, { cookie: cookieMestre, body: { membershipId: j1.membershipId, role: "gestor" } });
  const empresasLegada = await R("GET", "/companies", { cookie: cookieMestre });
  t("listagem legada do Mestre mantém coleção completa sem metadados",
    empresasLegada.status === 200 && empresasLegada.json?.empresas?.length === 2
      && empresasLegada.json?.paginacao === undefined);
  const empresasLimiteInvalido = await R("GET", "/companies?limite=101", { cookie: cookieMestre });
  const empresasOffsetInvalido = await R("GET", "/companies?offset=100001", { cookie: cookieMestre });
  t("listagem paginada de empresas rejeita limite acima de 100", empresasLimiteInvalido.status === 400);
  t("listagem paginada de empresas rejeita offset acima de 100000", empresasOffsetInvalido.status === 400);

  const empresasPagina1 = await R("GET", "/companies?limite=1&offset=0", { cookie: cookieMestre });
  const empresasPagina2 = await R("GET", "/companies?limite=1&offset=1", { cookie: cookieMestre });
  t("lista de empresas pagina no SQL com total e continuação",
    empresasPagina1.status === 200 && empresasPagina1.json?.empresas?.length === 1
      && empresasPagina1.json?.paginacao?.total === 2
      && empresasPagina1.json?.paginacao?.temMais === true);
  t("segunda página de empresas não repete a primeira",
    empresasPagina2.status === 200 && empresasPagina2.json?.empresas?.length === 1
      && empresasPagina2.json?.empresas?.[0]?.id !== empresasPagina1.json?.empresas?.[0]?.id
      && empresasPagina2.json?.paginacao?.temMais === false);
  const charJ2 = novoPersonagem(j2.membershipId, "Candidato J2 F6c");
  const charJ1 = novoPersonagem(j1.membershipId, "Candidato J1 F6c");
  const charNpc = (() => {
    const d = abrirDb(BANCO);
    const id = crypto.randomUUID();
    const agora = Date.now();
    d.prepare("insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)")
      .run(id, campId, c.membMestre, null, "NPC Candidato F6c", "{}", "{}", "aprovada", 1, agora, agora);
    d.close();
    return id;
  })();
  t("seeds completas", !!(empA && empB && charJ2 && charJ1 && charNpc));

  // ---------- vagas — gestão empresa-side ----------
  sec("Vagas — CRUD via acessoEmpresa (gestor escopo, mestre bypass)");
  let r = await RC("POST", `/${empA}/vagas`, { cookie: j1.cookie, body: { cargo: "Vendedor", salaryCents: 250000, periodicidade: "mensal", descricao: "Vaga teste" } });
  t("gestor cria vaga → 201 aberta", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0,140)}`);
  const vagaA1 = r.json?.id;
  r = await RC("POST", `/${empB}/vagas`, { cookie: j1.cookie, body: { cargo: "Invasor" } });
  t("gestor de A não cria vaga em B → 403", r.status === 403, String(r.status));
  r = await RC("POST", `/${empA}/vagas`, { cookie: cookieMestre, body: { cargo: "Cozinheiro", salaryCents: 100 } });
  t("salário sem periodicidade → 400", r.status === 400, String(r.status));
  r = await RC("POST", `/${empA}/vagas`, { cookie: cookieMestre, body: { cargo: "Auxiliar", requestId: "vaga-req-1", periodicidade: "semanal", salaryCents: 50000 } });
  t("mestre cria vaga c/ requestId → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0,120)}`);
  const vagaReq = r.json?.id;
  r = await RC("POST", `/${empA}/vagas`, { cookie: cookieMestre, body: { cargo: "Auxiliar", requestId: "vaga-req-1", periodicidade: "semanal", salaryCents: 50000 } });
  t("retry requestId mesma vaga → 200 replay", r.status === 200 && r.json?.replay === true && r.json?.id === vagaReq, `${r.status} ${JSON.stringify(r.json).slice(0,120)}`);
  r = await RC("POST", `/${empA}/vagas`, { cookie: cookieMestre, body: { cargo: "Diferente", requestId: "vaga-req-1" } });
  t("requestId divergente → 409", r.status === 409, String(r.status));
  r = await RC("GET", `/${empA}/vagas`, { cookie: j1.cookie });
  t("gestor lista vagas da própria empresa → 200 (contrato legado)", r.status === 200
    && (r.json?.vagas ?? []).length >= 2 && r.json?.paginacao === undefined, String(r.status));
  const vagasEmpresaPagina1 = await RC("GET", `/${empA}/vagas?limite=1&offset=0`, { cookie: j1.cookie });
  const vagasEmpresaPagina2 = await RC("GET", `/${empA}/vagas?limite=1&offset=1`, { cookie: j1.cookie });
  t("gestão pagina vagas no SQL e informa total", vagasEmpresaPagina1.status === 200
    && vagasEmpresaPagina1.json?.vagas?.length === 1
    && vagasEmpresaPagina1.json?.paginacao?.total >= 2
    && vagasEmpresaPagina1.json?.paginacao?.temMais === true);
  t("segunda página da gestão não repete vaga", vagasEmpresaPagina2.status === 200
    && vagasEmpresaPagina2.json?.vagas?.length === 1
    && vagasEmpresaPagina2.json?.vagas?.[0]?.id !== vagasEmpresaPagina1.json?.vagas?.[0]?.id
    && vagasEmpresaPagina2.json?.paginacao?.temMais === false);
  const vagasEmpresaLimiteInvalido = await RC("GET", `/${empA}/vagas?limite=101`, { cookie: j1.cookie });
  t("gestão rejeita limite de vagas acima do máximo → 400", vagasEmpresaLimiteInvalido.status === 400);
  r = await RC("GET", `/${empB}/vagas`, { cookie: j1.cookie });
  t("gestor lista vagas de B → 403", r.status === 403, String(r.status));
  // PATCH prospectivo
  r = await RC("PATCH", `/${empA}/vagas/${vagaA1}`, { cookie: j1.cookie, body: { cargo: "Vendedor Sênior", salaryCents: 300000 } });
  t("gestor edita vaga aberta → 200", r.status === 200, String(r.status));

  // ---------- board global /trabalho ----------
  sec("Board global — só abertas + não-extintas + minhasCandidaturas do ator");
  r = await RT("GET", "/vagas", { cookie: j2.cookie });
  t("jogador2 vê board → 200", r.status === 200, String(r.status));
  const boardVagas = r.json?.vagas ?? [];
  t("board contém vaga da empresa A", boardVagas.some((v) => v.id === vagaA1 && v.empresaNome === "Empresa A F6c"), JSON.stringify(boardVagas).slice(0,160));
  t("board sem candidaturas de terceiros (vazio antes de candidatar)", boardVagas.every((v) => (v.minhasCandidaturas ?? []).length === 0));
  r = await RT("GET", "/empresas", { cookie: j1.cookie });
  t("gestor descobre só a própria empresa → 200 [empA] (contrato legado)", r.status === 200
    && (r.json?.empresas ?? []).length === 1 && r.json.empresas[0].id === empA
    && r.json?.paginacao === undefined, JSON.stringify(r.json).slice(0,160));
  const empresasGestorLimiteInvalido = await RT("GET", "/empresas?limite=101", { cookie: j1.cookie });
  const empresasGestorOffsetInvalido = await RT("GET", "/empresas?offset=-1", { cookie: j1.cookie });
  t("lista de empresas do gestor rejeita limite acima de 100", empresasGestorLimiteInvalido.status === 400);
  t("lista de empresas do gestor rejeita offset negativo", empresasGestorOffsetInvalido.status === 400);
  const empresasGestorPagina = await RT("GET", "/empresas?limite=1&offset=0", { cookie: j1.cookie });
  t("empresas gerenciadas aceitam paginação com escopo do gestor",
    empresasGestorPagina.status === 200 && empresasGestorPagina.json?.empresas?.length === 1
      && empresasGestorPagina.json?.empresas?.[0]?.id === empA
      && empresasGestorPagina.json?.paginacao?.total === 1
      && empresasGestorPagina.json?.paginacao?.temMais === false);
  r = await RT("GET", "/empresas", { cookie: j2.cookie });
  t("jogador comum sem gestão → []", r.status === 200 && (r.json?.empresas ?? []).length === 0, JSON.stringify(r.json));
  r = await RT("GET", "/candidaturas", { cookie: j2.cookie });
  t("jogador2 lista próprias candidaturas → 200 []", r.status === 200 && (r.json?.candidaturas ?? []).length === 0, String(r.status));
  r = await RT("GET", "/candidaturas", { cookie: cookieMestre });
  t("mestre em /trabalho/candidaturas → 403 (self-scope jogador)", r.status === 403, String(r.status));

  // ---------- candidatura — self-scope ----------
  sec("Candidatura — self-scope, NPC/mestre proibidos, idempotência");
  r = await RC("POST", `/${empA}/vagas/${vagaA1}/candidaturas`, { cookie: j2.cookie, body: { characterId: charJ2 } });
  t("jogador candidata próprio personagem → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0,140)}`);
  const candJ2 = r.json?.id;
  r = await RC("POST", `/${empA}/vagas/${vagaA1}/candidaturas`, { cookie: j2.cookie, body: { characterId: charJ2 } });
  t("segunda candidatura pendente mesmo par → 409", r.status === 409 && r.json?.erro === "candidatura_pendente_existente", `${r.status} ${JSON.stringify(r.json).slice(0,120)}`);
  
  // ---------- paginação de leituras self-scope ----------
  sec("Paginação — candidaturas e folha sem materialização integral");
  const vagaPagina = (await RC("POST", `/${empA}/vagas`, { cookie: cookieMestre, body: { cargo: "Vaga Paginação F6c" } })).json?.id;
  const candidaturaPagina = await RC("POST", `/${empA}/vagas/${vagaPagina}/candidaturas`, {
    cookie: j2.cookie, body: { characterId: charJ2 },
  });
  t("segunda vaga recebe candidatura do mesmo personagem", candidaturaPagina.status === 201, String(candidaturaPagina.status));
  const filaEmpresaLegada = await RC("GET", `/${empA}/candidaturas`, { cookie: j1.cookie });
  t("GET legado da empresa preserva todas as candidaturas sem metadados", filaEmpresaLegada.status === 200
    && filaEmpresaLegada.json?.candidaturas?.length === 2
    && filaEmpresaLegada.json?.paginacao === undefined);
  const filaVagaLegada = await RC("GET", `/${empA}/vagas/${vagaA1}/candidaturas`, { cookie: j1.cookie });
  t("GET legado da vaga preserva coleção sem metadados", filaVagaLegada.status === 200
    && filaVagaLegada.json?.candidaturas?.length === 1
    && filaVagaLegada.json?.paginacao === undefined);
  const candidaturasEmpresa1 = await RC("GET", `/${empA}/candidaturas?limite=1&offset=0`, { cookie: j1.cookie });
  t("fila da empresa entrega primeira página limitada", candidaturasEmpresa1.status === 200
    && candidaturasEmpresa1.json?.candidaturas?.length === 1
    && candidaturasEmpresa1.json?.paginacao?.total === 2
    && candidaturasEmpresa1.json?.paginacao?.temMais === true,
    JSON.stringify(candidaturasEmpresa1.json?.paginacao));
  const candidaturasEmpresa2 = await RC("GET", `/${empA}/candidaturas?limite=1&offset=1`, { cookie: j1.cookie });
  t("fila da empresa entrega segunda página sem duplicação", candidaturasEmpresa2.status === 200
    && candidaturasEmpresa2.json?.candidaturas?.length === 1
    && candidaturasEmpresa2.json?.candidaturas?.[0]?.id !== candidaturasEmpresa1.json?.candidaturas?.[0]?.id
    && candidaturasEmpresa2.json?.paginacao?.temMais === false,
    JSON.stringify(candidaturasEmpresa2.json?.paginacao));
  const filaDaVaga = await RC("GET", `/${empA}/vagas/${vagaA1}/candidaturas?limite=1`, { cookie: j1.cookie });
  t("fila individual da vaga também retorna metadados de paginação", filaDaVaga.status === 200
    && filaDaVaga.json?.candidaturas?.length === 1
    && filaDaVaga.json?.paginacao?.total === 1,
    JSON.stringify(filaDaVaga.json?.paginacao));
  const paginaCand1 = await RT("GET", "/candidaturas?limite=1&offset=0", { cookie: j2.cookie });
  t("primeira página de candidaturas limita resposta a 1 e anuncia continuação",
    paginaCand1.status === 200 && paginaCand1.json?.candidaturas?.length === 1
      && paginaCand1.json?.paginacao?.total === 2
      && paginaCand1.json?.paginacao?.temMais === true,
    JSON.stringify(paginaCand1.json?.paginacao));
  const paginaCand2 = await RT("GET", "/candidaturas?limite=1&offset=1", { cookie: j2.cookie });
  t("segunda página de candidaturas termina sem duplicar a primeira",
    paginaCand2.status === 200 && paginaCand2.json?.candidaturas?.length === 1
      && paginaCand2.json?.candidaturas?.[0]?.id !== paginaCand1.json?.candidaturas?.[0]?.id
      && paginaCand2.json?.paginacao?.temMais === false,
    JSON.stringify(paginaCand2.json?.paginacao));
  const folhaPagina = await RT("GET", "/folha?limite=1", { cookie: j2.cookie });
  t("folha retorna no máximo 1 obrigação e metadados de paginação",
    folhaPagina.status === 200 && (folhaPagina.json?.obrigacoes?.length ?? 999) <= 1
      && folhaPagina.json?.paginacao?.limite === 1
      && Number.isInteger(folhaPagina.json?.paginacao?.total),
    JSON.stringify(folhaPagina.json?.paginacao));
  const limiteInvalido = await RT("GET", "/folha?limite=101", { cookie: j2.cookie });
  t("folha rejeita limite acima de 100", limiteInvalido.status === 400);

  r = await RC("POST", `/${empA}/vagas/${vagaA1}/candidaturas`, { cookie: j1.cookie, body: { characterId: charJ2 } });
  t("candidatar personagem alheio → 404", r.status === 404, `${r.status} ${JSON.stringify(r.json).slice(0,120)}`);
  r = await RC("POST", `/${empA}/vagas/${vagaA1}/candidaturas`, { cookie: cookieMestre, body: { characterId: c.personagemMestre } });
  t("mestre não se candidata → 403", r.status === 403, String(r.status));
  // NPC pertencente a um jogador → 403 npc_nao_candidata (mestre já cai
  // no gate role='jogador' antes do check de NPC).
  const charNpcJ2 = (() => {
    const d = abrirDb(BANCO);
    const id = crypto.randomUUID();
    const agora = Date.now();
    d.prepare("insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)")
      .run(id, campId, j2.membershipId, null, "NPC do J2 F6c", "{}", "{}", "aprovada", 1, agora, agora);
    d.close();
    return id;
  })();
  r = await RC("POST", `/${empA}/vagas/${vagaA1}/candidaturas`, { cookie: j2.cookie, body: { characterId: charNpcJ2 } });
  t("NPC não se candidata → 403 npc_nao_candidata", r.status === 403 && r.json?.erro === "npc_nao_candidata", `${r.status} ${JSON.stringify(r.json).slice(0,120)}`);
  // personagem não aprovado
  const charRascunho = (() => {
    const d = abrirDb(BANCO);
    const id = crypto.randomUUID();
    const agora = Date.now();
    d.prepare("insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)")
      .run(id, campId, j2.membershipId, null, "Rascunho F6c", "{}", "{}", "rascunho", 0, agora, agora);
    d.close();
    return id;
  })();
  r = await RC("POST", `/${empA}/vagas/${vagaA1}/candidaturas`, { cookie: j2.cookie, body: { characterId: charRascunho } });
  t("personagem não-aprovada → 403 personagem_nao_elegivel", r.status === 403 && r.json?.erro === "personagem_nao_elegivel", `${r.status} ${JSON.stringify(r.json).slice(0,120)}`);
  // requestId idempotente
  r = await RC("POST", `/${empA}/vagas/${vagaReq}/candidaturas`, { cookie: j1.cookie, body: { characterId: charJ1, requestId: "cand-req-1" } });
  t("candidatura c/ requestId → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0,120)}`);
  const candReq = r.json?.id;
  r = await RC("POST", `/${empA}/vagas/${vagaReq}/candidaturas`, { cookie: j1.cookie, body: { characterId: charJ1, requestId: "cand-req-1" } });
  t("retry requestId → 200 replay mesmo id", r.status === 200 && r.json?.replay === true && r.json?.id === candReq, `${r.status} ${JSON.stringify(r.json).slice(0,120)}`);
  // board reflete minhasCandidaturas do ator
  r = await RT("GET", "/vagas", { cookie: j2.cookie });
  const vagaNoBoard = (r.json?.vagas ?? []).find((v) => v.id === vagaA1);
  t("board mostra minha candidatura pendente", vagaNoBoard?.minhasCandidaturas?.some((x) => x.id === candJ2 && x.status === "pendente"), JSON.stringify(vagaNoBoard?.minhasCandidaturas).slice(0,140));
  r = await RT("GET", "/vagas", { cookie: j1.cookie });
  const vagaBoardJ1 = (r.json?.vagas ?? []).find((v) => v.id === vagaA1);
  t("board do j1 NÃO vê candidatura do j2", !(vagaBoardJ1?.minhasCandidaturas ?? []).some((x) => x.characterId === charJ2), JSON.stringify(vagaBoardJ1?.minhasCandidaturas).slice(0,140));
  r = await RT("GET", "/candidaturas", { cookie: j2.cookie });
  t("/trabalho/candidaturas lista a do j2", (r.json?.candidaturas ?? []).some((x) => x.id === candJ2 && x.vagaId === vagaA1 && x.empresaNome === "Empresa A F6c"), JSON.stringify(r.json?.candidaturas).slice(0,200));

  // ---------- desistir ----------
  sec("Desistir — dono sim, alheio 404, replay, terminal 409");
  r = await RC("POST", `/${empA}/vagas/${vagaA1}/candidaturas/${candJ2}/desistir`, { cookie: j1.cookie });
  t("outro jogador desiste candidatura alheia → 404", r.status === 404, String(r.status));
  r = await RC("POST", `/${empA}/vagas/${vagaA1}/candidaturas/${candJ2}/desistir`, { cookie: j2.cookie });
  t("dono desiste → 200", r.status === 200, String(r.status));
  r = await RC("POST", `/${empA}/vagas/${vagaA1}/candidaturas/${candJ2}/desistir`, { cookie: j2.cookie });
  t("repetir desistência → 200 replay", r.status === 200 && r.json?.replay === true, `${r.status} ${JSON.stringify(r.json)}`);
  // recandidatura após terminal é permitida (R9)
  r = await RC("POST", `/${empA}/vagas/${vagaA1}/candidaturas`, { cookie: j2.cookie, body: { characterId: charJ2 } });
  t("recandidatura após desistida → 201 novo id", r.status === 201 && r.json?.id !== candJ2, `${r.status} ${JSON.stringify(r.json).slice(0,120)}`);
  const candJ2b = r.json?.id;

  // ---------- aceitar atômico ----------
  sec("Aceitar — tx atômica: employment + candidatura + audit");
  r = await RC("POST", `/${empA}/vagas/${vagaA1}/candidaturas/${candJ2b}/aceitar`, { cookie: j1.cookie });
  t("gestor aceita → 201 employmentId", r.status === 201 && !!r.json?.employmentId, `${r.status} ${JSON.stringify(r.json).slice(0,140)}`);
  const empId = r.json?.employmentId;
  const estadoAceite = (() => {
    const d = abrirDb(BANCO);
    const emp = d.prepare("select cargo, salary_cents, periodicidade, status, membership_id from employments where id=?").get(empId);
    const cand = d.prepare("select status, decidido_por from job_applications where id=?").get(candJ2b);
    const aud = d.prepare("select count(*) n from audit_logs where campaign_id=? and action='empresa.candidatura.aceita'").get(campId).n;
    d.close();
    return { emp, cand, aud };
  })();
  t("employment herdou cargo/salário da vaga", estadoAceite.emp?.cargo === "Vendedor Sênior" && estadoAceite.emp?.salary_cents === 300000 && estadoAceite.emp?.periodicidade === "mensal", JSON.stringify(estadoAceite.emp));
  t("candidatura → aceita com decidido_por", estadoAceite.cand?.status === "aceita" && estadoAceite.cand?.decidido_por === j1.membershipId, JSON.stringify(estadoAceite.cand));
  t("audit aceita gravado", estadoAceite.aud >= 1, `n=${estadoAceite.aud}`);
  // aceitar de novo → 409
  r = await RC("POST", `/${empA}/vagas/${vagaA1}/candidaturas/${candJ2b}/aceitar`, { cookie: j1.cookie });
  t("aceitar candidatura já aceita → 409", r.status === 409 && r.json?.erro === "candidatura_encerrada", `${r.status} ${JSON.stringify(r.json).slice(0,120)}`);
  // vínculo ativo pré-existente → 409 + candidatura segue pendente
  const charJ1b = novoPersonagem(j1.membershipId, "Candidato J1b F6c");
  // j1 já tem charJ1 pendente em vagaReq — aceitar gera employment; antes testar vínculo pré-existente com charJ2 em OUTRA vaga? charJ2 já tem vínculo ativo em empA (via aceite). Nova candidatura em vagaReq (empA também) → aceite deve falhar vínculo_ativo_existente.
  r = await RC("POST", `/${empA}/vagas/${vagaReq}/candidaturas`, { cookie: j2.cookie, body: { characterId: charJ2 } });
  t("j2 candidata vagaReq (empA) → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0,120)}`);
  const candConflito = r.json?.id;
  r = await RC("POST", `/${empA}/vagas/${vagaReq}/candidaturas/${candConflito}/aceitar`, { cookie: cookieMestre });
  t("aceitar com vínculo ativo pré-existente → 409", r.status === 409 && r.json?.erro === "vinculo_ativo_existente", `${r.status} ${JSON.stringify(r.json).slice(0,140)}`);
  const candAposConflito = (() => {
    const d = abrirDb(BANCO);
    const row = d.prepare("select status from job_applications where id=?").get(candConflito);
    const empExtra = d.prepare("select count(*) n from employments where company_id=? and character_id=? and status='ativo'").get(empA, charJ2).n;
    d.close();
    return { row, empExtra };
  })();
  t("candidatura segue pendente + só 1 vínculo ativo", candAposConflito.row?.status === "pendente" && candAposConflito.empExtra === 1, JSON.stringify(candAposConflito));

  // ---------- recusar ----------
  sec("Recusar — motivo persistido, terminal");
  r = await RC("POST", `/${empA}/vagas/${vagaReq}/candidaturas/${candReq}/recusar`, { cookie: j1.cookie, body: { motivo: "perfil insuficiente" } });
  t("gestor recusa com motivo → 200", r.status === 200, String(r.status));
  const candRecusada = (() => {
    const d = abrirDb(BANCO);
    const row = d.prepare("select status, motivo, decidido_por from job_applications where id=?").get(candReq);
    d.close();
    return row;
  })();
  t("recusada + motivo + decidido_por", candRecusada?.status === "recusada" && candRecusada?.motivo === "perfil insuficiente" && candRecusada?.decidido_por === j1.membershipId, JSON.stringify(candRecusada));
  r = await RC("POST", `/${empA}/vagas/${vagaReq}/candidaturas/${candReq}/desistir`, { cookie: j1.cookie });
  t("desistir candidatura recusada → 404? (alheia) ou 409", r.status === 404 || r.status === 409 || r.status === 403, `${r.status}`);

  // ---------- fechar/cancelar ----------
  sec("Fechar vaga — encerra pendentes em lote, replay, histórico preservado");
  // criar vaga dedicada p/ fechar com 2 pendentes
  const vagaFecha = (await RC("POST", `/${empA}/vagas`, { cookie: cookieMestre, body: { cargo: "Temporária" } })).json?.id;
  const c1 = (await RC("POST", `/${empA}/vagas/${vagaFecha}/candidaturas`, { cookie: j2.cookie, body: { characterId: charJ2 } })).json?.id;
  const charJ1c = novoPersonagem(j1.membershipId, "Candidato J1c F6c");
  const c2 = (await RC("POST", `/${empA}/vagas/${vagaFecha}/candidaturas`, { cookie: j1.cookie, body: { characterId: charJ1c } })).json?.id;
  r = await RC("POST", `/${empA}/vagas/${vagaFecha}/fechar`, { cookie: j1.cookie });
  t("gestor fecha vaga → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json)}`);
  const posFecha = (() => {
    const d = abrirDb(BANCO);
    const v = d.prepare("select status from job_openings where id=?").get(vagaFecha);
    const pend = d.prepare("select count(*) n from job_applications where opening_id=? and status='pendente'").get(vagaFecha).n;
    const enc = d.prepare("select count(*) n from job_applications where opening_id=? and status='encerrada'").get(vagaFecha).n;
    const dec = d.prepare("select decidido_por from job_applications where id=?").get(c1);
    d.close();
    return { v, pend, enc, dec };
  })();
  t("vaga fechada + pendentes encerradas em lote", posFecha.v?.status === "fechada" && posFecha.pend === 0 && posFecha.enc === 2, JSON.stringify(posFecha));
  t("encerrada gravou decidido_por=ator", posFecha.dec?.decidido_por === j1.membershipId, JSON.stringify(posFecha.dec));
  r = await RC("POST", `/${empA}/vagas/${vagaFecha}/fechar`, { cookie: j1.cookie });
  t("repetir fechar → 200 replay", r.status === 200 && r.json?.replay === true, `${r.status} ${JSON.stringify(r.json)}`);
  r = await RC("POST", `/${empA}/vagas/${vagaFecha}/cancelar`, { cookie: j1.cookie });
  t("cancelar vaga já fechada → 409 vaga_encerrada", r.status === 409, `${r.status} ${JSON.stringify(r.json).slice(0,120)}`);
  // vaga fechada some do board
  r = await RT("GET", "/vagas", { cookie: j2.cookie });
  t("vaga fechada fora do board", !(r.json?.vagas ?? []).some((v) => v.id === vagaFecha), String(r.status));
  // candidatura em vaga fechada → 409
  const charJ2d = novoPersonagem(j2.membershipId, "Candidato J2d F6c");
  r = await RC("POST", `/${empA}/vagas/${vagaFecha}/candidaturas`, { cookie: j2.cookie, body: { characterId: charJ2d } });
  t("candidatura em vaga fechada → 409", r.status === 409, `${r.status} ${JSON.stringify(r.json).slice(0,120)}`);

  // ---------- corrida aceitar×desistir ----------
  sec("Corrida — aceitar×desistir: um vencedor, zero ambiguidade");
  const vagaCorrida = (await RC("POST", `/${empA}/vagas`, { cookie: cookieMestre, body: { cargo: "Corrida" } })).json?.id;
  const charJ1d = novoPersonagem(j1.membershipId, "Candidato J1d F6c");
  const candCorrida = (await RC("POST", `/${empA}/vagas/${vagaCorrida}/candidaturas`, { cookie: j1.cookie, body: { characterId: charJ1d } })).json?.id;
  const [ra, rd] = await Promise.all([
    RC("POST", `/${empA}/vagas/${vagaCorrida}/candidaturas/${candCorrida}/aceitar`, { cookie: j1.cookie }),
    RC("POST", `/${empA}/vagas/${vagaCorrida}/candidaturas/${candCorrida}/desistir`, { cookie: j1.cookie }),
  ]);
  const st = [ra.status, rd.status].sort();
  t("corrida aceitar×desistir → {200|201, 409|404} sem ambiguidade", (st[0] === 200 || st[0] === 201 || st[0] === 404) && st[1] === 409, `st=${st} ${JSON.stringify(ra.json).slice(0,80)} ${JSON.stringify(rd.json).slice(0,80)}`);
  const statusFinal = (() => {
    const d = abrirDb(BANCO);
    const row = d.prepare("select status from job_applications where id=?").get(candCorrida);
    d.close();
    return row?.status;
  })();
  t("candidatura em estado terminal único", ["aceita", "desistida"].includes(statusFinal), statusFinal);

  // ---------- isolamento + sigilo ----------
  sec("Isolamento — cross-campaign 404 + zero civil_registry_events");
  const camp2 = await req(BASE, "POST", "/campaigns", { cookie: cookieMestre, body: { name: "Camp F6c B" } });
  const camp2Id = camp2.json?.campanha?.id;
  if (camp2Id) {
    // mestre é membro das duas campanhas — ids de A em contexto B → 404
    r = await req(BASE, "GET", `/campaigns/${camp2Id}/trabalho/vagas`, { cookie: cookieMestre });
    t("board de B não vê vagas de A → 200 vazio", r.status === 200 && (r.json?.vagas ?? []).length === 0, `${r.status} ${JSON.stringify(r.json).slice(0,120)}`);
    r = await req(BASE, "POST", `/campaigns/${camp2Id}/companies/${empA}/vagas`, { cookie: cookieMestre, body: { cargo: "x" } });
    t("criar vaga cross-campaign → 404", r.status === 404, String(r.status));
    r = await req(BASE, "POST", `/campaigns/${camp2Id}/companies/${empA}/vagas/${vagaA1}/candidaturas`, { cookie: cookieMestre, body: { characterId: charJ2 } });
    t("candidatura cross-campaign → 404", r.status === 404, String(r.status));
  }
  const civis = (() => {
    const d = abrirDb(BANCO);
    const n = d.prepare("select count(*) n from civil_registry_events where campaign_id=?").get(campId).n;
    d.close();
    return n;
  })();
  t("zero eventos civis (domínio privado)", civis === 0, `n=${civis}`);
  const audits = (() => {
    const d = abrirDb(BANCO);
    const rows = d.prepare("select action from audit_logs where campaign_id=? and action like 'empresa.%'").all(campId);
    d.close();
    return rows.map((x) => x.action);
  })();
  for (const ev of ["empresa.vaga.criada", "empresa.vaga.alterada", "empresa.vaga.fechada", "empresa.candidatura.criada", "empresa.candidatura.aceita", "empresa.candidatura.recusada", "empresa.candidatura.desistida", "empresa.candidatura.encerrada"]) {
    t(`audit registra ${ev}`, audits.includes(ev), audits.join(","));
  }

  // ---------- empresa extinta não recebe vaga/candidatura ----------
  sec("Empresa extinta — vagas bloqueadas");
  await RC("PATCH", `/${empB}`, { cookie: cookieMestre, body: { status: "extinto" } });
  r = await RC("POST", `/${empB}/vagas`, { cookie: cookieMestre, body: { cargo: "tardia" } });
  t("criar vaga em extinta → 409", r.status === 409, String(r.status));

  // ---------- backup/restore round-trip ----------
  sec("Backup/restore — openings + applications preservados");
  encerrarServidor(proc); proc = null;
  process.env.MESTRE_BANCO = BANCO;
  process.env.MESTRE_STATE_DIR = join(DIR, "state");
  process.env.MESTRE_BACKUPS = join(DIR, "bks");
  process.env.MESTRE_ARQUIVOS = join(DIR, "arq");
  const { exportarCampanha } = await import("./servidor/dist/lib/estado.js");
  const { restaurarEstado } = await import("./servidor/dist/lib/restaurar.js");
  const estado = await exportarCampanha(campId);
  t("export inclui jobOpenings+jobApplications",
    (estado.jobOpenings ?? []).length >= 3 && (estado.jobApplications ?? []).length >= 4,
    `open=${estado.jobOpenings?.length} app=${estado.jobApplications?.length}`);
  const rr = await restaurarEstado(campId, estado, { gravarArquivos: {} });
  t("restaurarEstado conclui", !rr.erro, JSON.stringify(rr).slice(0, 160));
  const d2 = new Database(BANCO);
  const fk = d2.prepare("pragma foreign_key_check").all();
  t("foreign_key_check limpo pós-restore", fk.length === 0, JSON.stringify(fk).slice(0, 200));
  const vagaPos = d2.prepare("select status from job_openings where id=?").get(vagaFecha);
  const candPos = d2.prepare("select status from job_applications where id=?").get(candJ2b);
  const empPos = d2.prepare("select count(*) n from employments where id=?").get(empId).n;
  d2.close();
  t("vaga fechada + candidatura aceita + employment preservados",
    vagaPos?.status === "fechada" && candPos?.status === "aceita" && empPos === 1,
    `vaga=${vagaPos?.status} cand=${candPos?.status} emp=${empPos}`);

  console.log(`\n${pass} ok, ${fail} falhas`);
  process.exitCode = fail ? 1 : 0;
} finally {
  if (proc) encerrarServidor(proc);
  limparDir(DIR);
}
