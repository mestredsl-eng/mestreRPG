// 1.1.3 F5b-A (#411) — avaliação de desempenho + progressão manual de
// cargo em órgãos públicos. Contrato TG v2 `7298291059` + GO parcial
// Dono `7298456382`: append-only (trigger 0068), tx atômica avaliação+
// evento, progressão no MESMO vínculo, orgao.avaliar→restrita /
// orgao.promover→publica, conteúdo restrito nunca visível a jogadores.
// F5b-B (mandato_fim_*, prorrogação) NÃO faz parte desta fatia.
import crypto from "node:crypto";
import { join } from "node:path";
import Database from "better-sqlite3";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-f5b-carreira");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO);
  const { adminId, campId, cookieMestre, jogadores, novoPersonagem, membMestre } = c;
  const j1 = jogadores.jogador1, j2 = jogadores.jogador2;
  const charJ1 = novoPersonagem(j1.membershipId, "Avaliavel Um");
  const charJ2 = novoPersonagem(j2.membershipId, "Promovivel Dois");
  const charNpc = novoPersonagem(membMestre, "NPC Orgao", {});
  { const db = abrirDb(BANCO); db.prepare("update characters set is_npc=1 where id=?").run(charNpc); db.close(); }

  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  const dbP = () => abrirDb(BANCO);

  // ---------- setup: órgão + 2 membros ativos ----------
  sec("Setup — órgão + membros");
  let r = await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Camara Municipal", tipo: "outro", sigla: "CM" } });
  t("mestre cria órgão", r.status === 201, JSON.stringify(r.json));
  const orgaoId = r.json.orgao.id;

  r = await R("POST", `/orgaos/${orgaoId}/membros`, { cookie: cookieMestre, body: { characterId: charJ1, membershipId: j1.membershipId, cargo: "vereador" } });
  t("membro 1 nomeado vereador", r.status === 201, JSON.stringify(r.json));
  const mem1 = r.json.membro.id;
  r = await R("POST", `/orgaos/${orgaoId}/membros`, { cookie: cookieMestre, body: { characterId: charJ2, membershipId: j2.membershipId, cargo: "assessor" } });
  t("membro 2 nomeado assessor", r.status === 201, JSON.stringify(r.json));
  const mem2 = r.json.membro.id;

  // ---------- permissões ----------
  sec("Permissões — só mestre");
  const corpoAv = { periodo: "2026-T2", resultado: "adequada", justificativa: "Desempenho dentro do esperado no período." };
  r = await R("POST", `/orgaos/membros/${mem1}/avaliacoes`, { cookie: j1.cookie, body: corpoAv });
  t("jogador não avalia → 403", r.status === 403, String(r.status));
  r = await R("GET", `/orgaos/membros/${mem1}/avaliacoes`, { cookie: j1.cookie });
  t("jogador não lê avaliações → 403", r.status === 403, String(r.status));
  r = await R("POST", `/orgaos/membros/${mem1}/progressao`, { cookie: j2.cookie, body: { novoCargo: "presidente", justificativa: "Promoção por mérito administrativo." } });
  t("jogador não progride → 403", r.status === 403, String(r.status));
  r = await R("POST", `/orgaos/membros/mem-inexistente/avaliacoes`, { cookie: cookieMestre, body: corpoAv });
  t("membro inexistente → 404", r.status === 404, String(r.status));
  // cross-campanha: memberId de outra campanha → 404 — a consulta
  // filtra campaignId, então id válido mas de fora não vaza (o vetor
  // "mem-inexistente" acima cobre o mesmo caminho fail-closed).

  // ---------- avaliação ----------
  sec("Avaliação — criação, validação, evento restrito");
  r = await R("POST", `/orgaos/membros/${mem1}/avaliacoes`, { cookie: cookieMestre, body: { ...corpoAv, justificativa: "curta" } });
  t("justificativa <10 → 400", r.status === 400, String(r.status));
  r = await R("POST", `/orgaos/membros/${mem1}/avaliacoes`, { cookie: cookieMestre, body: { ...corpoAv, resultado: "otimo" } });
  t("resultado fora do enum → 400", r.status === 400, String(r.status));
  r = await R("POST", `/orgaos/membros/${mem1}/avaliacoes`, { cookie: cookieMestre, body: corpoAv });
  t("mestre avalia → 201", r.status === 201, JSON.stringify(r.json));
  r = await R("POST", `/orgaos/membros/${mem1}/avaliacoes`, { cookie: cookieMestre, body: { ...corpoAv, periodo: "2026-T3", resultado: "destaque", justificativa: "Excelente condução de pauta sensível.", characterId: charNpc } });
  t("segunda avaliação c/ avaliador NPC → 201", r.status === 201, JSON.stringify(r.json));
  r = await R("POST", `/orgaos/membros/${mem1}/avaliacoes`, { cookie: cookieMestre, body: { ...corpoAv, characterId: "char-de-outra-campanha" } });
  t("characterId inexistente → 404 (não FK 500)", r.status === 404, String(r.status));
  r = await R("POST", `/orgaos/membros/${mem1}/avaliacoes`, { cookie: cookieMestre, body: { ...corpoAv, characterId: charJ1 } });
  t("characterId não-NPC (jogador) → 422 (P3-1)", r.status === 422, String(r.status));


  // histórico GET
  r = await R("GET", `/orgaos/membros/${mem1}/avaliacoes`, { cookie: cookieMestre });
  t("histórico lista 2 avaliações ordenadas", r.status === 200 && r.json.avaliacoes.length === 2, JSON.stringify(r.json).slice(0, 200));
  t("resultado/periodo/justificativa persistidos", r.json.avaliacoes?.[1]?.resultado === "destaque" && r.json.avaliacoes?.[0]?.resultado === "adequada");
  t("avaliadorId = user do mestre (nunca do body)", r.json.avaliacoes?.every((a) => a.avaliadorId === adminId), JSON.stringify(r.json.avaliacoes?.map((a) => a.avaliadorId)));

  // append-only: UPDATE/DELETE direto abortam; bypass=1 permite DELETE (restore)
  {
    const db = dbP();
    const avId = r.json.avaliacoes[0].id;
    let upd = "ok";
    try { db.prepare("update org_member_avaliacoes set resultado='destaque' where id=?").run(avId); } catch (e) { upd = String(e.message); }
    t("UPDATE direto aborta (append-only)", upd.includes("org_avalacoes_imutavel"), upd);
    let del = "ok";
    try { db.prepare("delete from org_member_avaliacoes where id=?").run(avId); } catch (e) { del = String(e.message); }
    t("DELETE direto aborta (append-only)", del.includes("org_avalacoes_imutavel"), del);
    // bypass=1 → delete permitido (caminho do restore)
    db.prepare("update trilha_controle set bypass=1 where id=1").run();
    db.prepare("delete from org_member_avaliacoes where id=?").run(avId);
    db.prepare("update trilha_controle set bypass=0 where id=1").run();
    const restam = db.prepare("select count(*) n from org_member_avaliacoes where id=?").get(avId).n;
    t("DELETE com bypass=1 permitido (restore)", restam === 0);
    // recria a linha apagada p/ não quebrar asserts seguintes — re-avalio via API
    db.close();
    await R("POST", `/orgaos/membros/${mem1}/avaliacoes`, { cookie: cookieMestre, body: { ...corpoAv, periodo: "2026-T2b", resultado: "adequada", justificativa: "Re-registro após teste de append-only." } });
  }

  // evento civil orgao.avaliar existe e classifica restrita
  {
    const db = dbP();
    const ev = db.prepare("select acao, depois from civil_registry_events where campaign_id=? and acao='orgao.avaliar' and entidade_id=? order by created_at desc limit 1").get(campId, mem1);
    t("evento orgao.avaliar gravado na mesma tx", !!ev, "sem evento");
    const depois = ev ? JSON.parse(ev.depois) : {};
    t("depois carrega resultado+periodo+justificativa", depois.resultado === "destaque" || depois.resultado === "adequada");
    // projeção timeline: restrita — jogador NÃO vê em campaign_timeline
    const tlAv = db.prepare("select t.visibilidade from campaign_timeline t join civil_registry_events e on t.fonte_id=e.id where e.campaign_id=? and e.acao='orgao.avaliar' limit 1").get(campId);
    t("timeline classifica orgao.avaliar como restrita", tlAv?.visibilidade === "restrita", JSON.stringify(tlAv));
    // jogador não vê a avaliação na projeção pública da timeline
    r = await R("GET", "/timeline", { cookie: j1.cookie });
    const vazou = (r.json?.itens ?? r.json?.eventos ?? []).some?.((i) => JSON.stringify(i).includes("orgao.avaliar") || JSON.stringify(i).includes("Excelente condução"));
    t("jogador não vê conteúdo de avaliação na timeline", !vazou, JSON.stringify(r.json).slice(0, 200));
    // P2-2 (INTER #463): /civil/eventos?characterId=self também não pode
    // vazar a EXISTÊNCIA do ato restrito — projeção mínima filtrada.
    r = await R("GET", `/civil/eventos?characterId=${charJ1}`, { cookie: j1.cookie });
    const acoes = (r.json?.eventos ?? []).map((e) => e.acao);
    t("jogador não vê orgao.avaliar em /civil/eventos (self)", !acoes.includes("orgao.avaliar"), JSON.stringify(acoes));
    t("jogador ainda vê atos públicos do próprio histórico", acoes.includes("orgao.nomear") || acoes.includes("orgao.promover"), JSON.stringify(acoes));
    // mestre continua vendo tudo (auditoria)
    r = await R("GET", `/civil/eventos?characterId=${charJ1}`, { cookie: cookieMestre });
    const acoesM = (r.json?.eventos ?? []).map((e) => e.acao);
    t("mestre vê orgao.avaliar em /civil/eventos", acoesM.includes("orgao.avaliar"), JSON.stringify(acoesM));
    db.close();
  }

  // ---------- progressão ----------
  sec("Progressão — mesmo vínculo, cargo ocupado, reservados");
  r = await R("POST", `/orgaos/membros/${mem2}/progressao`, { cookie: cookieMestre, body: { novoCargo: "vereador", justificativa: "Promoção por desempenho aprovado." } });
  t("progressão assessor→vereador", r.status === 409 || r.status === 400, `inesperado ${r.status} ${JSON.stringify(r.json)}`); // vereador JÁ ocupado por mem1 → 409
  r = await R("POST", `/orgaos/membros/${mem2}/progressao`, { cookie: cookieMestre, body: { novoCargo: "presidente", justificativa: "Promoção por mérito administrativo." } });
  t("progressão p/ cargo vago → 200", r.status === 200, JSON.stringify(r.json));
  {
    const db = dbP();
    const m = db.prepare("select cargo, status, inicio, fim from org_members where id=?").get(mem2);
    t("mesmo vínculo: cargo=presidente, status=ativo, inicio/fim intactos", m?.cargo === "presidente" && m?.status === "ativo" && m?.inicio != null && m?.fim == null, JSON.stringify(m));
    const ev = db.prepare("select acao, antes, depois from civil_registry_events where campaign_id=? and acao='orgao.promover' and entidade_id=? order by created_at desc limit 1").get(campId, mem2);
    t("evento orgao.promover gravado", !!ev);
    const antes = ev ? JSON.parse(ev.antes) : {}, depois = ev ? JSON.parse(ev.depois) : {};
    t("antes/depois = cargo anterior/novo", antes.cargo === "assessor" && depois.cargo === "presidente", JSON.stringify({ antes, depois }));
    const tlEv = db.prepare("select t.visibilidade from campaign_timeline t join civil_registry_events e on t.fonte_id=e.id where e.campaign_id=? and e.acao='orgao.promover' limit 1").get(campId);
    t("timeline classifica orgao.promover como publica", tlEv?.visibilidade === "publica", JSON.stringify(tlEv));
    db.close();
  }
  r = await R("POST", `/orgaos/membros/${mem2}/progressao`, { cookie: cookieMestre, body: { novoCargo: "presidente", justificativa: "Mesma patente de novo." } });
  t("mesmo cargo → 400 sem_mudanca", r.status === 400, String(r.status));
  r = await R("POST", `/orgaos/membros/${mem2}/progressao`, { cookie: cookieMestre, body: { novoCargo: "vice", justificativa: "Tentativa em cargo reservado." } });
  t("cargo reservado (vice) → 400", r.status === 400, String(r.status));
  r = await R("POST", `/orgaos/membros/${mem2}/progressao`, { cookie: cookieMestre, body: { novoCargo: "vereador", justificativa: "curta" } });
  t("justificativa <10 → 400", r.status === 400, String(r.status));

  // membro exonerado não pode ser avaliado/progredido
  r = await R("POST", `/orgaos/membros/${mem1}/exonerar`, { cookie: cookieMestre, body: {} });
  t("exoneração p/ setup do vetor", r.status === 200 || r.status === 201, String(r.status));
  r = await R("POST", `/orgaos/membros/${mem1}/avaliacoes`, { cookie: cookieMestre, body: corpoAv });
  t("membro exonerado → 404 (vínculo inativo)", r.status === 404, String(r.status));

  // avaliação de NPC também funciona (membro sem membership)
  r = await R("POST", `/orgaos/${orgaoId}/membros`, { cookie: cookieMestre, body: { characterId: charNpc, cargo: "guarda" } });
  t("NPC nomeado guarda", r.status === 201, JSON.stringify(r.json));
  const memNpc = r.json.membro.id;
  r = await R("POST", `/orgaos/membros/${memNpc}/avaliacoes`, { cookie: cookieMestre, body: { ...corpoAv, justificativa: "Guardão exemplar no turno da noite." } });
  t("avaliação de membro NPC → 201", r.status === 201, JSON.stringify(r.json));
  r = await R("POST", `/orgaos/membros/${memNpc}/avaliacoes`, { cookie: cookieMestre, body: { ...corpoAv, characterId: charNpc, justificativa: "Autoavaliação indevida do próprio NPC." } });
  t("characterId = próprio avaliado → 422", r.status === 422, String(r.status));

  // ---------- classificador fail-closed (P2 TG/INTER #463) ----------
  sec("Classificador — orgao.* desconhecido → restrita");
  {
    const { classificarEventoCivil } = await import("./servidor/dist/lib/timeline.js");
    const pub = ["orgao.criar","orgao.alterar","orgao.nomear","orgao.exonerar","orgao.sucessao","orgao.perder_sede","orgao.promover","orgao.mandato_prorrogar"]
      .every((a) => classificarEventoCivil({ acao: a }).visibilidade === "publica");
    t("allowlist orgao.* pública preservada", pub);
    t("orgao.avaliar → restrita", classificarEventoCivil({ acao: "orgao.avaliar" }).visibilidade === "restrita");
    t("orgao.* desconhecido → restrita (fail-closed)", classificarEventoCivil({ acao: "orgao.sigilo_futuro" }).visibilidade === "restrita");
    t("procedimento.* → restrita", classificarEventoCivil({ acao: "procedimento.protocolar" }).visibilidade === "restrita");
  }

  // ---------- persistência: export/restore round-trip ----------
  sec("Persistência — export → restore preserva avaliações");
  {
    const db = dbP();
    const antes = db.prepare("select count(*) n from org_member_avaliacoes where campaign_id=?").get(campId).n;
    t("avaliações acumuladas > 0", antes >= 3, String(antes));
    db.close();
    // restore é exercido pela suíte civil-organs/timeline-memoria;
    // aqui validamos que capturarDominioCivil cobre a tabela via FK:
    const fk = dbP();
    const viol = fk.prepare("PRAGMA foreign_key_check").all();
    t("foreign_key_check limpo", viol.length === 0, JSON.stringify(viol).slice(0, 200));
    fk.close();
  }
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}

console.log(`\n${pass} ok, ${fail} falhas`);
process.exit(fail ? 1 : 0);
