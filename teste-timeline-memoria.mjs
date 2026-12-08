// 1.1.3 (#411) — campaign_timeline + npc_memoria, menor fatia
// integrada (contrato TG tg-411-timeline-memoria, Dono 7258124564).
// Vetores: projeção na mesma tx do evento civil, UNIQUE idempotente,
// memória 'participou' só do sujeito NPC aprovado, zero memória para
// PJ, 403 não-mestre na rota de memória, IDOR cross-campaign 404,
// freeze offline (restart não gera nada) e backfill idempotente.
import crypto from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, comDb, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const REPO = dirname(fileURLToPath(import.meta.url));
const DIR = dirTeste("timeline-memoria");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

const contagens = () => comDb(BANCO, (db) => ({
  timeline: db.prepare("select count(*) n from campaign_timeline").get().n,
  memoria: db.prepare("select count(*) n from npc_memoria").get().n,
}));

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO);
  const { campId, cookieMestre, jogadores, novoPersonagem } = c;
  const j1 = jogadores.jogador1;
  // Ficha mínima do cenário não expressa o pacote digital de NPC
  // (#527/#528): sem campo conhecimento + regra 'computador', ~90%
  // dos itens do lote falham deterministicamente. Mesma ampliação
  // de fixture de teste-npc-lotes.mjs.
  {
    const dbw = abrirDb(BANCO);
    try {
      const tpl = dbw.prepare("select current_version_id from sheet_templates where campaign_id=? and is_active=1 and is_default=1").get(campId);
      const ver = dbw.prepare("select structure from sheet_versions where id=?").get(tpl.current_version_id);
      const estrutura = JSON.parse(ver.structure);
      estrutura.secoes[0].campos.push({
        id: "conhecimento", label: "Conhecimentos", tipo: "selecao_nivel",
        semantico: "conhecimento", regraKind: "conhecimento",
      });
      dbw.prepare("update sheet_versions set structure=? where id=?").run(JSON.stringify(estrutura), tpl.current_version_id);
      const regras = dbw.prepare("select id from rule_sets where campaign_id=? and is_active=1").get(campId);
      const agora = Date.now();
      dbw.prepare("insert into rule_definitions (id,rule_set_id,kind,key,name,category,parent_key,definition,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)")
        .run(crypto.randomUUID(), regras.id, "conhecimento", "computador", "Computador", "Tecnologia e computação", null, JSON.stringify({ disponivel: true }), agora, agora);
    } finally { dbw.close(); }
  }
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);

  sec("Evento civil → projeção campaign_timeline");
  const pj1 = novoPersonagem(j1.membershipId, "Civil Timeline");
  let r = await R("POST", "/civil", {
    cookie: j1.cookie,
    body: { characterId: pj1, nomeCivil: "Pessoa Timeline", dataNascimento: "1990-05-10" },
  });
  t("jogador auto-declara registro civil → 201 pendente", r.status === 201 && r.json?.registro?.situacao === "registro_pendente", `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  const civilId = r.json?.registro?.id;

  r = await R("GET", `/timeline?entidadeId=${civilId}`, { cookie: cookieMestre });
  t("GET /timeline mestre → projeção com fonte resolvida", r.status === 200 && Array.isArray(r.json?.itens), `${r.status}`);
  const item = r.json?.itens?.find((i) => i.entidadeId === civilId);
  t("linha projetada: fonte civil_registry_event + acao civil.criar", !!item && item.fonteTipo === "civil_registry_event" && item.fonte?.acao === "civil.criar", JSON.stringify(item).slice(0, 200));
  // Adjudicação TG 7259500815 §1: auto-declaração pendente = 'proposto'
  // + 'restrita' (não é fato validado — não vai ao feed público).
  t("auto-declaração pendente → statusCanonico=proposto, visibilidade=restrita",
    !!item && item.statusCanonico === "proposto" && item.visibilidade === "restrita" && item.tempoMundo === null, JSON.stringify(item).slice(0, 200));
  t("ocorridoEm = createdAt do evento-fonte (não o instante da projeção)",
    !!item && !!item.ocorridoEm && !!item.fonte?.createdAt
      && new Date(item.ocorridoEm).getTime() === new Date(item.fonte.createdAt).getTime(),
    JSON.stringify({ ocorridoEm: item?.ocorridoEm, fonte: item?.fonte?.createdAt }));

  const tlDb = comDb(BANCO, (db) => db.prepare(
    "select fonte_tipo, fonte_id, status_canonico, visibilidade, personagem_id from campaign_timeline where campaign_id=? and entidade_id=?",
  ).all(campId, civilId));
  t("DB: exatamente 1 projeção para o evento civil", tlDb.length === 1 && tlDb[0].fonte_tipo === "civil_registry_event", JSON.stringify(tlDb));
  t("personagemId projetado = titular do ato (TG P2)", tlDb[0]?.personagem_id === pj1, JSON.stringify(tlDb[0]));
  r = await R("GET", `/timeline?personagemId=${pj1}`, { cookie: cookieMestre });
  t("GET /timeline?personagemId → 'história do personagem'", r.status === 200 && r.json?.itens?.length === 1 && r.json.itens[0].personagemId === pj1, `${r.status} ${JSON.stringify(r.json?.itens).slice(0, 160)}`);

  r = await R("GET", "/timeline", { cookie: j1.cookie });
  t("jogador GET /timeline: evento 'restrita' (auto-declaração) NÃO vaza",
    r.status === 200 && !r.json?.itens?.some((i) => i.entidadeId === civilId), `${r.status} ${JSON.stringify(r.json?.itens).slice(0, 200)}`);
  r = await R("GET", "/timeline?cursor=@@@invalido", { cookie: cookieMestre });
  t("cursor malformado → 400 cursor_invalido", r.status === 400 && r.json?.erro === "cursor_invalido", `${r.status}`);

  // UNIQUE(campaignId,fonteTipo,fonteId) — constraint real no banco
  const w = abrirDb(BANCO);
  let dup;
  try {
    w.prepare("insert into campaign_timeline (id,campaign_id,fonte_tipo,fonte_id,status_canonico,visibilidade,created_at) values (?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), campId, "civil_registry_event", tlDb[0].fonte_id, "confirmado", "publica", Date.now());
    dup = "inseriu";
  } catch (e) { dup = String(e.message); } finally { w.close(); }
  t("UNIQUE fonte → duplicata rejeitada pelo banco", dup !== "inseriu" && dup.includes("UNIQUE"), dup);

  sec("Memória NPC — nasce SEM memória; civil.criar não memoriza (Dono 7258444251)");
  // Lote de 2 NPCs → commit materializa personagem + civil.criar
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 2, perfil: "cidadao", requestId: "tl-lote-1" } });
  t("lote NPC criado → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  const loteId = r.json?.lote?.id;
  r = await R("POST", `/npc/lotes/${loteId}/commit`, { cookie: cookieMestre });
  t("commit → concluido", r.status === 200 && r.json?.concluido === true, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);

  const nps = comDb(BANCO, (db) => db.prepare(
    "select character_id, civil_record_id from npc_lote_itens where lote_id=? and status_item='materializado'",
  ).all(loteId));
  t("2 NPCs materializados com character_id + civil_record_id", nps.length === 2 && nps.every((x) => x.character_id && x.civil_record_id), JSON.stringify(nps));

  // civil.criar dos NPCs ESTÁ na timeline (ato público confirmado)…
  const tlNpcs = comDb(BANCO, (db) => db.prepare(
    "select count(*) n from campaign_timeline where campaign_id=? and entidade_id in (select civil_record_id from npc_lote_itens where lote_id=?)",
  ).get(campId, loteId).n);
  t("civil.criar dos NPCs projetado na timeline (2 linhas)", tlNpcs === 2, String(tlNpcs));
  r = await R("GET", `/timeline?personagemId=${nps[0].character_id}`, { cookie: cookieMestre });
  t("história do NPC 1: civil.criar visível via personagemId",
    r.status === 200 && r.json?.itens?.length === 1 && r.json.itens[0].fonte?.acao === "civil.criar",
    `${r.status} ${JSON.stringify(r.json?.itens).slice(0, 200)}`);
  t("civil.criar do NPC → confirmado/publica (nasceu ativo, validado)",
    r.json?.itens?.[0]?.statusCanonico === "confirmado" && r.json?.itens?.[0]?.visibilidade === "publica",
    JSON.stringify(r.json?.itens?.[0]).slice(0, 200));
  // jogador vê o civil.criar público do NPC, mas NÃO a auto-declaração restrita do PJ
  r = await R("GET", "/timeline", { cookie: j1.cookie });
  const tlJog = r.json?.itens ?? [];
  t("jogador vê civil.criar público do NPC na timeline",
    tlJog.filter((i) => i.fonte?.acao === "civil.criar" && i.visibilidade === "publica").length >= 2,
    JSON.stringify(tlJog.map((i) => [i.fonte?.acao, i.visibilidade])).slice(0, 200));
  // minimização (Dono 7264512987): não-mestre não recebe UUIDs internos
  t("projeção não-mestre sem fonteId/entidadeId/personagemId nem ids da fonte",
    tlJog.every((i) => !("fonteId" in i) && !("entidadeId" in i) && !("personagemId" in i)
      && !(i.fonte && ("id" in i.fonte || "entidadeId" in i.fonte))),
    JSON.stringify(tlJog[0]).slice(0, 200));
  t("jogador NÃO vê nenhum item restrita/proposto",
    tlJog.every((i) => i.visibilidade === "publica" && i.statusCanonico !== "proposto"), JSON.stringify(tlJog.map((i) => [i.statusCanonico, i.visibilidade])).slice(0, 240));

  // …mas NENHUM gera npc_memoria — NPCs de lote nascem sem memória
  for (const [i, npc] of nps.entries()) {
    r = await R("GET", `/npcs/${npc.character_id}/memoria`, { cookie: cookieMestre });
    t(`NPC ${i + 1}: zero memórias iniciais (nascimento não é lembrado)`,
      r.status === 200 && Array.isArray(r.json?.memoria) && r.json.memoria.length === 0,
      JSON.stringify(r.json).slice(0, 200));
  }
  const memNascDb = comDb(BANCO, (db) => db.prepare(
    "select count(*) n from npc_memoria where campaign_id=? and character_id in (select character_id from npc_lote_itens where lote_id=?)",
  ).get(campId, loteId).n);
  t("DB confirma: zero npc_memoria para os 2 NPCs recém-nascidos", memNascDb === 0, String(memNascDb));

  // Edição administrativa de cadastro NÃO gera memória — characterId
  // prova sujeito afetado, não conhecimento (Dono 7259707450 P1-2)
  r = await R("PATCH", `/civil/${nps[0].civil_record_id}`, {
    cookie: cookieMestre, body: { nacionalidade: "Território Teste" },
  });
  t("mestre altera campo público do civil do NPC → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  r = await R("GET", `/npcs/${nps[0].character_id}/memoria`, { cookie: cookieMestre });
  t("PATCH administrativo NÃO cria memória (sujeito ≠ participante)",
    r.status === 200 && r.json?.memoria?.length === 0, JSON.stringify(r.json).slice(0, 200));
  // a alteração pública ESTÁ na timeline como confirmado/publica
  r = await R("GET", `/timeline?personagemId=${nps[0].character_id}`, { cookie: cookieMestre });
  const itensNpc1Alt = r.json?.itens ?? [];
  t("civil.alterar de campo público → timeline confirmado/publica",
    itensNpc1Alt.some((i) => i.fonte?.acao === "civil.alterar" && i.statusCanonico === "confirmado" && i.visibilidade === "publica"),
    JSON.stringify(itensNpc1Alt.map((i) => [i.fonte?.acao, i.statusCanonico, i.visibilidade])).slice(0, 240));

  // Diff que toca dadosRestritos → 'restrita' → também sem memória
  r = await R("PATCH", `/civil/${nps[0].civil_record_id}`, {
    cookie: cookieMestre, body: { dadosRestritos: { documento: "DOC-RESTRITO-1" } },
  });
  t("mestre altera dadosRestritos do civil do NPC → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  r = await R("GET", `/timeline?personagemId=${nps[0].character_id}`, { cookie: cookieMestre });
  const itensNpc1 = r.json?.itens ?? [];
  t("alterar dadosRestritos → timeline 'restrita' (não vai ao feed público)",
    itensNpc1.some((i) => i.fonte?.acao === "civil.alterar" && i.visibilidade === "restrita"), JSON.stringify(itensNpc1.map((i) => [i.fonte?.acao, i.visibilidade])).slice(0, 240));
  r = await R("GET", `/npcs/${nps[0].character_id}/memoria`, { cookie: cookieMestre });
  t("fonte restrita + administrativa → NPC 1 segue com ZERO memórias",
    r.status === 200 && r.json?.memoria?.length === 0, JSON.stringify(r.json).slice(0, 200));

  // Participação comprovada: nomeação formal em órgão → memória
  r = await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Guarda Civil Timeline", tipo: "policia" } });
  const orgaoId = r.json?.orgao?.id;
  t("órgão criado para vetor de participação", r.status === 201 && !!orgaoId, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  r = await R("POST", `/orgaos/${orgaoId}/membros`, {
    cookie: cookieMestre, body: { characterId: nps[0].character_id, cargo: "guarda" },
  });
  t("nomeação do NPC 1 → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  r = await R("GET", `/npcs/${nps[0].character_id}/memoria`, { cookie: cookieMestre });
  const memNomear = r.json?.memoria ?? [];
  t("orgao.nomear → memória 'participou'/certeza (participação comprovada)",
    memNomear.length === 1 && memNomear[0].canal === "participou" && memNomear[0].confianca === "certeza" && memNomear[0].fonteTipo === "civil_registry_event",
    JSON.stringify(r.json).slice(0, 240));
  const evNomear = comDb(BANCO, (db) => db.prepare(
    "select id, created_at from civil_registry_events where campaign_id=? and character_id=? and acao='orgao.nomear' order by created_at desc limit 1",
  ).get(campId, nps[0].character_id));
  t("adquiridoEm = createdAt do evento-fonte (sem catch-up)",
    !!evNomear && !!memNomear[0] && new Date(memNomear[0].adquiridoEm).getTime() === new Date(evNomear.created_at).getTime(),
    `mem=${memNomear[0]?.adquiridoEm} ev=${evNomear?.created_at}`);

  r = await R("GET", `/npcs/${nps[1].character_id}/memoria`, { cookie: cookieMestre });
  t("NPC 2 (não nomeado, sem atos) segue sem memória", r.status === 200 && r.json?.memoria?.length === 0, JSON.stringify(r.json).slice(0, 160));

  // Ato orgânico sobre OUTRA pessoa não cria memória em NPC nenhum
  r = await R("POST", `/orgaos/${orgaoId}/membros`, {
    cookie: cookieMestre, body: { characterId: pj1, membershipId: j1.membershipId, cargo: "escrivão" },
  });
  t("nomeação do PJ (não-NPC) no mesmo órgão → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  for (const [i, npc] of nps.entries()) {
    r = await R("GET", `/npcs/${npc.character_id}/memoria`, { cookie: cookieMestre });
    const esperado = i === 0 ? 1 : 0;
    t(`nomeação de terceiro não altera memória do NPC ${i + 1} (segue ${esperado})`,
      r.status === 200 && r.json?.memoria?.length === esperado, JSON.stringify(r.json).slice(0, 160));
  }

  // PJ comum NÃO tem memória — rota é NPC-only (404 uniforme, TG §4)
  r = await R("GET", `/npcs/${pj1}/memoria`, { cookie: cookieMestre });
  t("PJ titular de civil.criar → 404 (memória é só de NPC)", r.status === 404, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  const memPjDb = comDb(BANCO, (db) => db.prepare("select count(*) n from npc_memoria where campaign_id=? and character_id=?").get(campId, pj1).n);
  t("DB confirma: zero linhas npc_memoria para o PJ", memPjDb === 0, String(memPjDb));

  r = await R("GET", `/npcs/${nps[0].character_id}/memoria`, { cookie: j1.cookie });
  t("jogador GET memória NPC → 403 (ferramenta do mestre)", r.status === 403, String(r.status));

  sec("Pendência não promove — edição de registro_pendente segue proposto/restrita (Dono 7259707450 P1-1)");
  // pj1 segue 'registro_pendente' — toda edição sem validação formal
  // continua proposto/restrita; só a transição formal a promove.
  const ultimoEventoCivil = () => comDb(BANCO, (db) => db.prepare(
    "select id, acao from civil_registry_events where campaign_id=? and entidade_id=? and acao in ('civil.alterar','civil.validar') order by created_at desc, rowid desc limit 1",
  ).get(campId, civilId));
  const linhaTimeline = async (evId) => {
    const resp = await R("GET", `/timeline?entidadeId=${civilId}`, { cookie: cookieMestre });
    return resp.json?.itens?.find((i) => i.fonteId === evId) ?? null;
  };
  // titular muda SÓ nomeSocial (depois nem carrega situacao)
  r = await R("PATCH", `/civil/${civilId}`, { cookie: j1.cookie, body: { nomeSocial: "Nome Social X" } });
  t("titular PATCH nomeSocial em registro pendente → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  let lin = await linhaTimeline(ultimoEventoCivil()?.id);
  t("titular edita pendente → civil.alterar proposto/restrita",
    !!lin && lin.statusCanonico === "proposto" && lin.visibilidade === "restrita",
    JSON.stringify(lin).slice(0, 200));
  // mestre muda campo público SEM validar (situacao herdada = pendente)
  r = await R("PATCH", `/civil/${civilId}`, { cookie: cookieMestre, body: { nacionalidade: "Nação Qualquer" } });
  t("mestre PATCH campo público sem validar → 200", r.status === 200, `${r.status}`);
  lin = await linhaTimeline(ultimoEventoCivil()?.id);
  t("mestre edita pendente sem validar → proposto/restrita",
    !!lin && lin.statusCanonico === "proposto" && lin.visibilidade === "restrita",
    JSON.stringify(lin).slice(0, 200));
  // validação formal: pendente → ativo é o ÚNICO caminho de promoção
  r = await R("PATCH", `/civil/${civilId}`, { cookie: cookieMestre, body: { situacao: "ativo" } });
  t("mestre valida formalmente (situacao=ativo) → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  lin = await linhaTimeline(ultimoEventoCivil()?.id);
  t("promoção pendente→ativo → civil.validar confirmado/publica (TG 7259841438)",
    !!lin && lin.statusCanonico === "confirmado" && lin.visibilidade === "publica" && ultimoEventoCivil()?.acao === "civil.validar",
    JSON.stringify({ lin, acao: ultimoEventoCivil()?.acao }));
  // após validação, edição comum volta a ser pública
  r = await R("PATCH", `/civil/${civilId}`, { cookie: cookieMestre, body: { nomeSocial: "Nome Social Y" } });
  lin = await linhaTimeline(ultimoEventoCivil()?.id);
  t("pós-validação, edição comum → confirmado/publica",
    !!lin && lin.statusCanonico === "confirmado" && lin.visibilidade === "publica",
    JSON.stringify(lin).slice(0, 200));
  // jogador passa a ver o histórico público do registro validado
  r = await R("GET", "/timeline", { cookie: j1.cookie });
  t("jogador vê eventos públicos do registro JÁ VALIDADO (promoção + edições)",
    r.status === 200 && r.json?.itens?.some((i) => i.fonte?.acao === "civil.validar" && i.statusCanonico === "confirmado"),
    `${r.status} ${JSON.stringify(r.json?.itens?.map((i) => [i.fonte?.acao, i.statusCanonico])).slice(0, 200)}`);
  t("jogador: minimização — nenhum UUID interno em itens/fonte",
    r.status === 200 && (r.json?.itens ?? []).every((i) =>
      !("fonteId" in i) && !("entidadeId" in i) && !("personagemId" in i)
      && !(i.fonte && ("id" in i.fonte || "entidadeId" in i.fonte))),
    JSON.stringify(r.json?.itens?.[0]).slice(0, 200));

  sec("Paginação por cursor — ordem ocorrido_em DESC, id DESC (TG 7259500815 §3)");
  const coletar = async (cookie, limite, entidadeId = null) => {
    const itens = [];
    let cursor = null, paginas = 0;
    do {
      const q = `/timeline?limite=${limite}${entidadeId ? `&entidadeId=${entidadeId}` : ""}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
      const resp = await R("GET", q, { cookie });
      if (resp.status !== 200) return { erro: resp.status, itens };
      itens.push(...(resp.json?.itens ?? []));
      cursor = resp.json?.nextCursor ?? null;
      paginas++;
      if (paginas > 20) return { erro: "loop", itens };
    } while (cursor);
    return { itens, paginas };
  };
  const totalDb = comDb(BANCO, (db) => db.prepare("select count(*) n from campaign_timeline where campaign_id=?").get(campId).n);
  const p1 = await coletar(cookieMestre, 2);
  const idsUnicos = new Set(p1.itens.map((i) => i.id));
  t("cursor percorre TODAS as linhas sem duplicata nem perda", p1.erro === undefined && p1.itens.length === totalDb && idsUnicos.size === totalDb, JSON.stringify({ n: p1.itens.length, totalDb, erro: p1.erro }));
  t("paginação real: mais de 1 página para limite=2", p1.paginas > 1, String(p1.paginas));
  // ordem: chave (ocorrido_em ?? created_at) DESC, id DESC
  const chaves = p1.itens.map((i) => ({ k: new Date(i.ocorridoEm ?? i.createdAt).getTime(), id: i.id }));
  const ordenado = chaves.every((c, i) => i === 0 || c.k < chaves[i - 1].k || (c.k === chaves[i - 1].k && c.id < chaves[i - 1].id));
  t("ordem canônica DESC estável (chave, id)", ordenado, JSON.stringify(chaves.slice(0, 3)));
  // cursor da visão do jogador também funciona e só retorna públicas
  const pj = await coletar(j1.cookie, 2);
  t("cursor do jogador: só visibilidade='publica' em todas as páginas",
    pj.erro === undefined && pj.itens.every((i) => i.visibilidade === "publica") && pj.itens.length < totalDb,
    JSON.stringify({ n: pj.itens.length, totalDb, erro: pj.erro }));

  sec("Isolamento cross-campaign (IDOR 404/empty)");
  const camp2 = await req(BASE, "POST", "/campaigns", { cookie: cookieMestre, body: { name: "Campanha B" } });
  const camp2Id = camp2.json?.campanha?.id;
  t("segunda campanha criada", !!camp2Id, JSON.stringify(camp2.json).slice(0, 120));
  let r2 = await req(BASE, "GET", `/campaigns/${camp2Id}/timeline`, { cookie: cookieMestre });
  t("timeline da campanha B vazia (sem vazar A)", r2.status === 200 && r2.json?.itens?.length === 0, `${r2.status} ${JSON.stringify(r2.json).slice(0, 120)}`);
  r2 = await req(BASE, "GET", `/campaigns/${camp2Id}/npcs/${nps[0].character_id}/memoria`, { cookie: cookieMestre });
  t("memória do NPC de A consultada em B → 404 uniforme", r2.status === 404, String(r2.status));
  r2 = await req(BASE, "GET", `/campaigns/${campId}/npcs/${crypto.randomUUID()}/memoria`, { cookie: cookieMestre });
  t("characterId inexistente → 404", r2.status === 404, String(r2.status));

  sec("Freeze offline — restart não gera timeline/memória");
  const antesRestart = contagens();
  await encerrarServidor(proc);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const depoisRestart = contagens();
  t("restart: contagens idênticas (mundo congelado, sem catch-up)",
    antesRestart.timeline === depoisRestart.timeline && antesRestart.memoria === depoisRestart.memoria,
    JSON.stringify({ antesRestart, depoisRestart }));
  await encerrarServidor(proc);

  sec("Backfill CLI idempotente (scripts/backfill-timeline-411.mjs)");
  // apaga 1 projeção para provar que o backfill a reconstrói
  const vitima = comDb(BANCO, (db) => db.prepare(
    "select id from campaign_timeline where campaign_id=? limit 1",
  ).get(campId).id);
  const w2 = abrirDb(BANCO);
  try { w2.prepare("delete from campaign_timeline where id=?").run(vitima); } finally { w2.close(); }

  const { spawnSync } = await import("node:child_process");
  const SCRIPT = join(REPO, "scripts", "backfill-timeline-411.mjs");
  // sem --confirmar → recusa (exit 2), nada escrito
  const semConf = spawnSync("node", [SCRIPT, "--campanha", campId, "--banco", BANCO], { encoding: "utf8" });
  t("CLI sem --confirmar → exit 2 e nada escrito", semConf.status === 2 && contagens().timeline === antesRestart.timeline - 1, `exit=${semConf.status}`);
  // com --confirmar escopado na campanha → reconstrói a projeção apagada
  const b1 = spawnSync("node", [SCRIPT, "--campanha", campId, "--banco", BANCO, "--confirmar"], { encoding: "utf8" });
  t("CLI backfill → exit 0", b1.status === 0, `${b1.status} ${b1.stderr?.slice(0, 200)}`);
  const pos1 = contagens();
  t("backfill reconstrói projeção apagada", pos1.timeline === antesRestart.timeline, JSON.stringify({ pos1, antesRestart }));
  // backfill repara ocorrido_em = createdAt do evento-fonte (TG §2)
  const semOcorrido = comDb(BANCO, (db) => db.prepare(
    "select count(*) n from campaign_timeline t join civil_registry_events e on e.id=t.fonte_id and e.campaign_id=t.campaign_id where t.campaign_id=? and t.ocorrido_em is null",
  ).get(campId).n);
  t("backfill: nenhuma projeção civil sem ocorrido_em", semOcorrido === 0, String(semOcorrido));
  // P2 Dono 7259707450: replay repara classificação completa — corrompe
  // status/visibilidade de uma projeção existente e prova a convergência
  const linhaPendente = comDb(BANCO, (db) => db.prepare(
    "select t.id, t.status_canonico, t.visibilidade from campaign_timeline t join civil_registry_events e on e.id=t.fonte_id where t.campaign_id=? and e.acao='civil.criar' and t.status_canonico='proposto' limit 1",
  ).get(campId));
  t("existe projeção 'proposto' p/ corromper", !!linhaPendente, JSON.stringify(linhaPendente));
  if (linhaPendente) {
    const w3 = abrirDb(BANCO);
    try {
      w3.prepare("update campaign_timeline set status_canonico='confirmado', visibilidade='publica' where id=?").run(linhaPendente.id);
    } finally { w3.close(); }
    const b3 = spawnSync("node", [SCRIPT, "--campanha", campId, "--banco", BANCO, "--confirmar"], { encoding: "utf8" });
    const reparada = comDb(BANCO, (db) => db.prepare(
      "select status_canonico, visibilidade from campaign_timeline where id=?",
    ).get(linhaPendente.id));
    t("backfill repara status/visibilidade corrompidos sem duplicar",
      b3.status === 0 && reparada.status_canonico === "proposto" && reparada.visibilidade === "restrita"
        && contagens().timeline === pos1.timeline,
      JSON.stringify({ reparada, pos1, agora: contagens() }));
  }
  const out1 = JSON.parse(b1.stdout);
  const tlCamp = comDb(BANCO, (db) => db.prepare("select count(*) n from campaign_timeline where campaign_id=?").get(campId).n);
  t("CLI reporta escopo da campanha + contagens antes/depois", out1.campanhaId === campId && out1.depois.campaign_timeline === tlCamp, `depois=${JSON.stringify(out1.depois)} tlCamp=${tlCamp}`);
  // civil.validar sobrevive ao backfill com tipo e classificação (TG §3)
  const tlValidar = comDb(BANCO, (db) => db.prepare(
    "select t.status_canonico, t.visibilidade from campaign_timeline t join civil_registry_events e on e.id=t.fonte_id where t.campaign_id=? and e.acao='civil.validar' limit 1",
  ).get(campId));
  t("backfill: projeção de civil.validar = confirmado/publica",
    !!tlValidar && tlValidar.status_canonico === "confirmado" && tlValidar.visibilidade === "publica",
    JSON.stringify(tlValidar));
  // Dono 7260059292: evento LEGADO sem situacao no payload não pode ser
  // reclassificado pelo estado ATUAL do registro — o backfill reconstrói
  // a situação em ordem cronológica do stream. P1-2 tornou a trilha
  // append-only (UPDATE direto aborta) — o "legado" agora é um evento
  // SINTÉTICO inserido (INSERT segue livre) na posição do 1º civil.alterar,
  // com antes/depois SEM situacao — mesmo payload que o UPDATE simulava.
  const evLegado = comDb(BANCO, (db) => db.prepare(
    "select id, created_at from civil_registry_events where campaign_id=? and entidade_id=? and acao='civil.alterar' order by created_at asc, rowid asc limit 1",
  ).get(campId, civilId)?.id);
  t("evento legado (1º civil.alterar do titular) localizado", !!evLegado, String(evLegado));
  if (evLegado) {
    const legadoId = "legado-sem-situacao-411";
    const w4 = abrirDb(BANCO);
    try {
      const ref = w4.prepare("select created_at from civil_registry_events where id=?").get(evLegado);
      w4.prepare(
        "insert into civil_registry_events (id,campaign_id,ator_id,character_id,acao,entidade,entidade_id,antes,depois,created_at) values (?,?,?,?,?,?,?,?,?,?)",
      ).run(legadoId, campId, null, null, "civil.alterar", "civil_record", civilId,
        JSON.stringify({ nomeSocial: "Legado Simulado" }), JSON.stringify({ nomeSocial: "Legado Simulado 2" }),
        ref.created_at - 1); // imediatamente antes do 1º alterar real
    } finally { w4.close(); }
    const b4 = spawnSync("node", [SCRIPT, "--campanha", campId, "--banco", BANCO, "--confirmar"], { encoding: "utf8" });
    const linLegado = comDb(BANCO, (db) => db.prepare(
      "select status_canonico, visibilidade from campaign_timeline where campaign_id=? and fonte_id=?",
    ).get(campId, legadoId));
    t("backfill temporal: edição pendente legada segue proposto/restrita (não promovida pelo estado atual)",
      b4.status === 0 && linLegado?.status_canonico === "proposto" && linLegado?.visibilidade === "restrita",
      JSON.stringify({ linLegado, stdout: b4.stdout?.slice(0, 160) }));
    const linValidar = comDb(BANCO, (db) => db.prepare(
      "select t.status_canonico, t.visibilidade from campaign_timeline t join civil_registry_events e on e.id=t.fonte_id where t.campaign_id=? and e.acao='civil.validar' limit 1",
    ).get(campId));
    t("backfill temporal: civil.validar segue confirmado/publica",
      linValidar?.status_canonico === "confirmado" && linValidar?.visibilidade === "publica", JSON.stringify(linValidar));
  }
  // Empate temporal (Dono 7260124908 / TG 7259841438): edição titular
  // legada SEM situacao + civil.validar no MESMO milissegundo, UUIDs em
  // ordem lexical INVERSA à real — o sort ingênuo processaria o validar
  // primeiro e promoveria o legado. Detecção conservadora → restrita.
  const T_EMPATE = Date.now() + 60_000;
  const evTitularEmpate = "zzzz-titular-legado"; // ordena DEPOIS no sort
  const evValidarEmpate = "0000-validar-empate"; // ordena ANTES — ordem perigosa
  const w5 = abrirDb(BANCO);
  try {
    const insEv = w5.prepare(
      "insert into civil_registry_events (id,campaign_id,ator_id,character_id,acao,entidade,entidade_id,antes,depois,created_at) values (?,?,?,?,?,?,?,?,?,?)",
    );
    insEv.run(evValidarEmpate, campId, null, null, "civil.validar", "civil_record", civilId,
      JSON.stringify({ situacao: "registro_pendente" }), JSON.stringify({ situacao: "ativo" }), T_EMPATE);
    insEv.run(evTitularEmpate, campId, null, null, "civil.alterar", "civil_record", civilId,
      JSON.stringify({ nomeSocial: "Legado Empate" }), JSON.stringify({ nomeSocial: "Legado Empate 2" }), T_EMPATE);
  } finally { w5.close(); }
  const b5 = spawnSync("node", [SCRIPT, "--campanha", campId, "--banco", BANCO, "--confirmar"], { encoding: "utf8" });
  const linEmpate = comDb(BANCO, (db) => ({
    titular: db.prepare("select status_canonico, visibilidade from campaign_timeline where campaign_id=? and fonte_id=?").get(campId, evTitularEmpate),
    validar: db.prepare("select status_canonico, visibilidade from campaign_timeline where campaign_id=? and fonte_id=?").get(campId, evValidarEmpate),
  }));
  t("empate temporal: legado sem situacao segue proposto/restrita mesmo com UUID hostil",
    b5.status === 0 && linEmpate.titular?.status_canonico === "proposto" && linEmpate.titular?.visibilidade === "restrita",
    JSON.stringify({ b5: b5.status, titular: linEmpate.titular }));
  t("empate temporal: civil.validar do mesmo ms segue confirmado/publica",
    linEmpate.validar?.status_canonico === "confirmado" && linEmpate.validar?.visibilidade === "publica",
    JSON.stringify(linEmpate.validar));

  // Não-colisão da chave de empate (Dono 7260300134 §1): "fake-ent-A"
  // + 9999999999999 e "fake-ent-A9" + 999999999999 produzem a MESMA
  // string sob concatenação crua — falso empate que restringiria o
  // legado injustamente. Com tupla JSON não há contaminação.
  const w6 = abrirDb(BANCO);
  try {
    const insEv2 = w6.prepare(
      "insert into civil_registry_events (id,campaign_id,ator_id,character_id,acao,entidade,entidade_id,antes,depois,created_at) values (?,?,?,?,?,?,?,?,?,?)",
    );
    insEv2.run("cmp-a-criar", campId, null, null, "civil.criar", "civil_record", "fake-ent-A",
      null, JSON.stringify({ situacao: "ativo" }), 9999999999997);
    insEv2.run("cmp-a-alterar", campId, null, null, "civil.alterar", "civil_record", "fake-ent-A",
      JSON.stringify({ nomeSocial: "x" }), JSON.stringify({ nomeSocial: "y" }), 9999999999999);
    insEv2.run("cmp-b-criar", campId, null, null, "civil.criar", "civil_record", "fake-ent-A9",
      null, JSON.stringify({ situacao: "ativo" }), 999999999999);
  } finally { w6.close(); }
  const b6 = spawnSync("node", [SCRIPT, "--campanha", campId, "--banco", BANCO, "--confirmar"], { encoding: "utf8" });
  const linColisao = comDb(BANCO, (db) => ({
    a: db.prepare("select status_canonico, visibilidade from campaign_timeline where campaign_id=? and fonte_id=?").get(campId, "cmp-a-alterar"),
    b: db.prepare("select status_canonico, visibilidade from campaign_timeline where campaign_id=? and fonte_id=?").get(campId, "cmp-b-criar"),
  }));
  t("chave tupla: entidades distintas NÃO contaminam — legado herda 'ativo' → confirmado/publica",
    b6.status === 0 && linColisao.a?.status_canonico === "confirmado" && linColisao.a?.visibilidade === "publica",
    JSON.stringify({ b6: b6.status, a: linColisao.a }));
  t("chave tupla: evento da outra entidade segue confirmado/publica",
    linColisao.b?.status_canonico === "confirmado" && linColisao.b?.visibilidade === "publica",
    JSON.stringify(linColisao.b));
  // replay → zero duplicatas (UNIQUE no banco). Baseline medido DEPOIS
  // dos eventos sintéticos do empate (b5 já os projetou legitimamente).
  const posReplay = contagens();
  const b2 = spawnSync("node", [SCRIPT, "--campanha", campId, "--banco", BANCO, "--confirmar"], { encoding: "utf8" });
  const pos2 = contagens();
  t("replay do backfill não duplica nada", b2.status === 0 && pos2.timeline === posReplay.timeline && pos2.memoria === posReplay.memoria, JSON.stringify({ posReplay, pos2 }));
} catch (e) {
  fail++;
  console.log("  FALHOU exceção", e);
} finally {
  if (proc) await encerrarServidor(proc).catch(() => {});
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas`);
process.exit(fail ? 1 : 0);
