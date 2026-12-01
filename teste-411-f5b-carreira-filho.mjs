// TDD FILHO — F5b-A avaliação + progressão de cargo (#411, contrato TG
// v2 7298291059 + GO parcial Dono 7298456382). Vetores independentes:
// cross-campaign 404, membro afastado/exonerado, sigilo timeline
// (avaliar restrita / promover publica sem justificativa), spoof de
// avaliadorId, avaliador NPC, append-only via API, regressão civil.
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-f5b-carreira-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;

try {
  await prepararBanco(BANCO);
  const proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO);
  const { adminId, campId, cookieMestre, jogadores, novoPersonagem, membMestre } = c;
  const j1 = jogadores.jogador1, j2 = jogadores.jogador2;
  const charJ1 = novoPersonagem(j1.membershipId, "Avaliavel FILHO");
  const charJ2 = novoPersonagem(j2.membershipId, "Promovivel FILHO");
  const charNpc = novoPersonagem(membMestre, "NPC Avaliador FILHO", {});
  { const db = abrirDb(BANCO); db.prepare("update characters set is_npc=1 where id=?").run(charNpc); db.close(); }

  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  const camp2 = await req(BASE, "POST", "/campaigns", { cookie: cookieMestre, body: { name: "Camp F5b B" } });
  const camp2Id = camp2.json?.campanha?.id;

  let r;
  const orgaoId = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Orgao FILHO", tipo: "outro", sigla: "OF" } })).json?.orgao?.id;
  const mem1 = (await R("POST", `/orgaos/${orgaoId}/membros`, { cookie: cookieMestre, body: { characterId: charJ1, membershipId: j1.membershipId, cargo: "vereador" } })).json?.membro?.id;
  const mem2 = (await R("POST", `/orgaos/${orgaoId}/membros`, { cookie: cookieMestre, body: { characterId: charJ2, membershipId: j2.membershipId, cargo: "assessor" } })).json?.membro?.id;
  t("setup órgão+2 membros", !!orgaoId && !!mem1 && !!mem2, `org=${orgaoId}`);

  const corpoAv = { periodo: "2026-T1", resultado: "destaque", justificativa: "Desempenho excelente na FILHO." };

  sec("A. Cross-campaign — membro de A invisível em B");
  if (camp2Id) {
    for (const [m, p] of [
      ["GET", `/orgaos/membros/${mem1}/avaliacoes`],
      ["POST", `/orgaos/membros/${mem1}/avaliacoes`],
      ["POST", `/orgaos/membros/${mem1}/progressao`],
    ]) {
      r = await req(BASE, m, `/campaigns/${camp2Id}${p}`, { cookie: cookieMestre, body: m === "POST" ? { ...corpoAv, novoCargo: "presidente" } : undefined });
      t(`cross-campaign ${m} ${p.split("/").pop()} → 404`, r.status === 404, String(r.status));
    }
    // órgão de A via campanha B → 404
    r = await req(BASE, "GET", `/campaigns/${camp2Id}/orgaos/${orgaoId}`, { cookie: cookieMestre });
    t("detalhe órgão A via campanha B → 404", r.status === 404, String(r.status));
  }

  sec("B. Avaliação — criação + sigilo timeline");
  r = await R("POST", `/orgaos/membros/${mem1}/avaliacoes`, { cookie: cookieMestre, body: { ...corpoAv, characterId: charNpc, avaliadorId: "user-spoof-invalido" } });
  t("avaliação c/ avaliador NPC + spoof avaliadorId → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  {
    const db = abrirDb(BANCO);
    const av = db.prepare("select avaliador_id, character_id, resultado from org_member_avaliacoes where member_id=? order by created_at desc limit 1").get(mem1);
    const ev = db.prepare("select acao, depois from civil_registry_events where acao='orgao.avaliar' and entidade_id=? order by created_at desc limit 1").get(mem1);
    db.close();
    t("avaliadorId persistido = user do ator (spoof ignorado)", av?.avaliador_id === adminId, JSON.stringify(av));
    t("characterId avaliador NPC persistido", av?.character_id === charNpc, JSON.stringify(av));
    t("evento orgao.avaliar carrega justificativa no depois", !!ev && String(ev.depois).includes("Desempenho excelente"), JSON.stringify(ev?.depois).slice(0, 120));
  }
  // timeline: jogador NÃO vê orgao.avaliar; mestre vê
  r = await R("GET", "/timeline?limite=100", { cookie: j1.cookie });
  const tlJ = JSON.stringify(r.json ?? {});
  t("timeline jogador sem orgao.avaliar", !tlJ.includes("orgao.avaliar"), `status=${r.status}`);
  t("timeline jogador sem vazamento de justificativa", !tlJ.includes("Desempenho excelente"), "");
  r = await R("GET", "/timeline?limite=100", { cookie: cookieMestre });
  const tlM = JSON.stringify(r.json ?? {});
  t("timeline mestre vê orgao.avaliar", tlM.includes("orgao.avaliar"), `status=${r.status}`);

  sec("C. Progressão — promover publica sem justificativa no feed");
  r = await R("POST", `/orgaos/membros/${mem2}/progressao`, { cookie: cookieMestre, body: { novoCargo: "presidente", justificativa: "SIGILOSA: mérito reservado à banca." } });
  t("progressão assessor→presidente → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  {
    const db = abrirDb(BANCO);
    const m = db.prepare("select cargo, status, inicio, fim from org_members where id=?").get(mem2);
    db.close();
    t("mesmo vínculo: cargo novo, status ativo", m?.cargo === "presidente" && m?.status === "ativo", JSON.stringify(m));
  }
  r = await R("GET", "/timeline?limite=100", { cookie: j1.cookie });
  const tlJ2 = JSON.stringify(r.json ?? {});
  t("timeline jogador vê orgao.promover (publica)", tlJ2.includes("orgao.promover"), `status=${r.status}`);
  t("timeline jogador SEM justificativa da promoção", !tlJ2.includes("SIGILOSA"), "");
  t("timeline jogador sem avaliacoes payload", !tlJ2.includes("avaliacoes"), "");

  sec("D. Membro inativo — afastado/exonerado → 404");
  // exonerar mem1 e tentar avaliar/progredir
  r = await R("POST", `/orgaos/membros/${mem1}/exonerar`, { cookie: cookieMestre, body: {} });
  t("exoneração → 2xx", r.status >= 200 && r.status < 300, String(r.status));
  r = await R("POST", `/orgaos/membros/${mem1}/avaliacoes`, { cookie: cookieMestre, body: corpoAv });
  t("avaliar membro exonerado → 404", r.status === 404, String(r.status));
  r = await R("POST", `/orgaos/membros/${mem1}/progressao`, { cookie: cookieMestre, body: { novoCargo: "presidente", justificativa: "Tentativa em exonerado." } });
  t("progredir membro exonerado → 404", r.status === 404, String(r.status));
  // afastado via SQL direto (setup)
  const mem3 = (await R("POST", `/orgaos/${orgaoId}/membros`, { cookie: cookieMestre, body: { characterId: charNpc, cargo: "guarda" } })).json?.membro?.id;
  if (mem3) {
    { const db = abrirDb(BANCO); db.prepare("update org_members set status='afastado' where id=?").run(mem3); db.close(); }
    r = await R("POST", `/orgaos/membros/${mem3}/avaliacoes`, { cookie: cookieMestre, body: corpoAv });
    t("avaliar membro afastado → 404", r.status === 404, String(r.status));
    r = await R("POST", `/orgaos/membros/${mem3}/progressao`, { cookie: cookieMestre, body: { novoCargo: "tenente", justificativa: "Tentativa em afastado." } });
    t("progredir membro afastado → 404", r.status === 404, String(r.status));
  }

  sec("E. Append-only — sem endpoints de mutação");
  r = await R("DELETE", `/orgaos/membros/${mem2}/avaliacoes`, { cookie: cookieMestre });
  t("DELETE avaliações → 404 (rota inexistente)", r.status === 404, String(r.status));
  r = await R("PATCH", `/orgaos/membros/${mem2}/avaliacoes/qualquer`, { cookie: cookieMestre, body: {} });
  t("PATCH avaliações → 404 (rota inexistente)", r.status === 404, String(r.status));
  {
    const db = abrirDb(BANCO);
    const n = db.prepare("select count(*) n from org_member_avaliacoes where campaign_id=?").get(campId).n;
    db.close();
    t("avaliações preservadas após tentativas", n >= 1, `n=${n}`);
  }

  sec("F. Regressão — trilha civil íntegra");
  {
    const db = abrirDb(BANCO);
    const civil = db.prepare("select acao, count(*) n from civil_registry_events where campaign_id=? and acao like 'orgao.%' group by acao").all(campId);
    const fk = db.prepare("pragma foreign_key_check").all();
    db.close();
    const acoes = civil.map((x) => x.acao);
    t("eventos orgao.avaliar+promover na trilha", acoes.includes("orgao.avaliar") && acoes.includes("orgao.promover"), JSON.stringify(civil));
    t("foreign_key_check limpo", fk.length === 0, JSON.stringify(fk.slice(0, 3)));
  }

  await encerrarServidor(proc);
} finally {
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas — DIR ${DIR}`);
process.exit(fail ? 1 : 0);
