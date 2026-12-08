// TDD FILHO — diretório público de habitantes NPC (#411, contrato TG
// `7272581748`, base main@3c5f72fb). Duas superfícies SEPARADAS:
// ficha (`__npcVisivel`) × diretório (`__npcDiretorio`) — nunca um
// vira o outro. Baseline esperado: FALHAS (endpoint inexistente).
// Vetores: elegibilidade (flag×status), projeção allowlist sem
// ficha/atributos/membershipId/__npc*, nomePublico precedência
// civil>social>handle, retrato só se ficha exposta, paginação cursor
// opaco + limite≤100, toggle mestre auditado, independência das
// flags, opt-out de lote por perfil/diretorioPadrao, cross-campaign,
// espectador lê.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, sessao, encerrarServidor, limparDir,
} from "./teste-base.mjs";
import { hashSenha } from "./servidor/dist/lib/password.js";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-diretorio-npc-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

const comDb = (fn) => { const db = abrirDb(BANCO); try { return fn(db); } finally { db.close(); } };
// flags via SQL — o predicado é o contrato; o endpoint de toggle é
// vetor separado. json_set preserva o resto de data.
const setFlag = (cid, flag, obj) => comDb((db) =>
  db.prepare(`update characters set data = json_set(data, '$.${flag}', json(?)) where id=?`).run(JSON.stringify(obj), cid));
const delFlag = (cid, flag) => comDb((db) =>
  db.prepare(`update characters set data = json_remove(data, '$.${flag}') where id=?`).run(cid));
const getChar = (cid) => comDb((db) => db.prepare("select id,name,status,data from characters where id=?").get(cid));
const npcIdsDoLote = (lid) => comDb((db) =>
  db.prepare("select character_id id from npc_lote_itens where lote_id=? and character_id is not null").all(lid).map((x) => x.id));

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO);
  const { campId, cookieMestre } = c;
  const j1 = c.jogadores.jogador1;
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

  sec("Setup — lote NPC materializa habitantes aprovados");
  const rl = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { requestId: crypto.randomUUID(), perfil: "cidadao", quantidade: 4, blocoTamanho: 10 } });
  const lid = rl.json?.lote?.id ?? rl.json?.loteId ?? rl.json?.id;
  t("lote criado", !!lid, `${rl.status}`);
  await R("POST", `/npc/lotes/${lid}/commit`, { cookie: cookieMestre, body: {} });
  const ids = npcIdsDoLote(lid);
  t("4 NPCs materializados", ids.length === 4, `n=${ids.length}`);
  const [npcDir, npcSemFlag, npcFlagOff, npcRascunho] = ids;
  // npcRascunho: forço status rascunho p/ vetor de elegibilidade
  if (npcRascunho) comDb((db) => db.prepare("update characters set status='rascunho' where id=?").run(npcRascunho));
  // flags determinísticas (contrato §2): visivel true/false/ausente
  if (npcDir) setFlag(npcDir, "__npcDiretorio", { visivel: true, em: Date.now(), por: "teste", origem: "manual" });
  if (npcFlagOff) setFlag(npcFlagOff, "__npcDiretorio", { visivel: false, em: Date.now(), por: "teste", origem: "manual" });
  // npcSemFlag: sem a chave — NPC privado por ausência (§2 invariante).
  // §3 do contrato: a geração JÁ grava __npcDiretorio por perfil×override
  // (cidadao+catalogo→true) — remover a chave p/ simular ausência real.
  if (npcSemFlag) {
    delFlag(npcSemFlag, "__npcDiretorio");
    setFlag(npcSemFlag, "__npcVisivel", { visivel: true, em: Date.now(), por: "teste" });
  }
  // território de origem p/ vetor de projeção (nome público)
  const terr = (await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Cidade Teste Dir", slug: "cid-teste-dir", tipo: "cidade" } })).json?.territorio?.id;
  if (npcDir && terr) {
    comDb((db) => db.prepare("update characters set data = json_set(data, '$.__npc.territorioId', ?) where id=?").run(terr, npcDir));
    // nome civil canônico DIFERENTE do characters.name p/ provar
    // precedência civil > ficha (§1 nomePublico)
    const civilId = comDb((db) => db.prepare("select id from civil_records where character_id=?").get(npcDir)?.id);
    if (civilId) comDb((db) => db.prepare("update civil_records set nome_civil=? where id=?").run("Nome Civil Canonico", civilId));
  }

  sec("A. Endpoint e elegibilidade (§1-§2)");
  let r = await R("GET", "/diretorio", { cookie: j1.cookie });
  t("GET /diretorio existe → 200", r.status === 200, String(r.status));
  const dirList = r.json?.diretorio ?? r.json?.itens ?? r.json?.items ?? r.json?.npcs ?? [];
  const idsDir = new Set(dirList.map((x) => x.characterId ?? x.id));
  t("NPC com __npcDiretorio.visivel=true APARECE", idsDir.has(npcDir), `ids=${[...idsDir].join(",")}`);
  t("NPC sem flag NÃO aparece (privado por ausência)", !idsDir.has(npcSemFlag), "");
  t("NPC com visivel=false NÃO aparece", !idsDir.has(npcFlagOff), "");
  t("NPC status rascunho NÃO aparece (status∉{aprovada,reaberta})", !idsDir.has(npcRascunho), "");
  // flag de ficha NÃO lista no diretório (§2 independência)
  t("__npcVisivel=true NÃO implica diretório", !idsDir.has(npcSemFlag), "");
  // e o inverso: NPC no diretório continua com ficha privada p/ jogador
  // (npcDir tem __npcVisivel ausente → GET ficha deve 403/404)
  const detFicha = await R("GET", `/characters/${npcDir}`, { cookie: j1.cookie });
  t("diretório NÃO libera ficha (npcVisivel ausente → 403/404)", [403, 404].includes(detFicha.status), String(detFicha.status));

  sec("B. Projeção allowlist (§1) — nunca ficha/atributos internos");
  const item = dirList.find((x) => (x.characterId ?? x.id) === npcDir);
  t("item do diretório existe", !!item, JSON.stringify(dirList[0] ?? {}).slice(0, 160));
  if (item) {
    const blob = JSON.stringify(item);
    t("sem ficha/atributos (data, atributos, poderes)", !/"data"|"atributos"|"poderes"|"inventario"|"dadosRestritos"/i.test(blob), blob.slice(0, 200));
    t("sem membershipId nem chaves __npc*", !/membershipId|__npc|__xp|__hp/i.test(blob), blob.slice(0, 200));
    t("nomePublico = nome CANÔNICO civil (precedência §1)",
      item.nomePublico === "Nome Civil Canonico" || item.nome === "Nome Civil Canonico",
      `nomePublico=${item.nomePublico ?? item.nome}`);
    t("retrato null quando ficha NÃO exposta", item.retrato == null, `retrato=${JSON.stringify(item.retrato)}`);
    t("perfil presente (rótulo do catálogo)", typeof (item.perfil ?? item.perfilPublico) === "string", JSON.stringify(item).slice(0, 160));
    t("territorio = nome público do território", /Cidade Teste Dir/.test(JSON.stringify(item)), JSON.stringify(item).slice(0, 200));
  }

  sec("C. Paginação cursor opaco + limite (§1)");
  r = await R("GET", "/diretorio?limite=2", { cookie: j1.cookie });
  t("limite=2 respeitado", r.status === 200 && (r.json?.diretorio ?? r.json?.itens ?? []).length <= 2, `${r.status} n=${(r.json?.diretorio ?? []).length}`);
  const cursor = r.json?.nextCursor ?? r.json?.cursor;
  r = await R("GET", `/diretorio?limite=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, { cookie: j1.cookie });
  t("cursor opaco pagina sem erro", r.status === 200, String(r.status));
  r = await R("GET", "/diretorio?limite=500", { cookie: j1.cookie });
  const n500 = (r.json?.diretorio ?? r.json?.itens ?? []).length;
  t("limite>100 rejeitado ou clampado a ≤100", r.status === 400 || n500 <= 100, `${r.status} n=${n500}`);

  sec("D. Toggle mestre — espelho npc-visibilidade (§2)");
  r = await R("POST", `/characters/${npcFlagOff}/npc-diretorio`, { cookie: j1.cookie, body: { visivel: true } });
  t("jogador toggle → 403", r.status === 403, String(r.status));
  r = await R("POST", `/characters/${npcFlagOff}/npc-diretorio`, { cookie: cookieMestre, body: { visivel: true } });
  t("mestre liga diretório → 2xx", r.status >= 200 && r.status < 300, String(r.status));
  const flagAgora = getChar(npcFlagOff)?.data;
  const flagLida = flagAgora ? JSON.parse(flagAgora)?.__npcDiretorio?.visivel : null;
  t("flag __npcDiretorio gravada", flagLida === true, `visivel=${flagLida}`);
  r = await R("GET", "/diretorio", { cookie: j1.cookie });
  const idsDepois = new Set((r.json?.diretorio ?? r.json?.itens ?? []).map((x) => x.characterId ?? x.id));
  t("NPC toggleado passa a aparecer", idsDepois.has(npcFlagOff), "");
  // auditado: evento de trilha registra o toggle
  const audit = comDb((db) =>
    db.prepare("select count(*) n from civil_registry_events where campaign_id=? and (acao like '%diretorio%' or acao like '%npc%')").get(campId).n
    + db.prepare("select count(*) n from audit_logs where campaign_id=? and (action like '%diretorio%' or action like '%npc%')").get(campId).n);
  t("toggle auditado na trilha", audit > 0, `audit=${audit}`);

  sec("E. Lote opt-out (§3) — diretorioPadrao/perfil");
  // lote 'todos_privados' → NPCs nascem sem flag → ausentes
  const rlP = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { requestId: crypto.randomUUID(), perfil: "cidadao", quantidade: 2, blocoTamanho: 10, diretorioPadrao: "todos_privados" } });
  const lidP = rlP.json?.lote?.id ?? rlP.json?.loteId ?? rlP.json?.id;
  t("lote diretorioPadrao=todos_privados aceito", !!lidP, `${rlP.status} ${JSON.stringify(rlP.json).slice(0, 120)}`);
  if (lidP) {
    await R("POST", `/npc/lotes/${lidP}/commit`, { cookie: cookieMestre, body: {} });
    const idsP = npcIdsDoLote(lidP);
    const flagsP = idsP.map((id) => { const d = getChar(id)?.data; return d ? JSON.parse(d)?.__npcDiretorio?.visivel : null; });
    r = await R("GET", "/diretorio", { cookie: j1.cookie });
    const idsDir2 = new Set((r.json?.diretorio ?? r.json?.itens ?? []).map((x) => x.characterId ?? x.id));
    t("lote todos_privados → NPCs ausentes do diretório", idsP.every((id) => !idsDir2.has(id)), `flags=${flagsP}`);
  }
  // lote default 'catalogo' → perfil cidadao diretorioPublico=true → presentes
  const rlC = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { requestId: crypto.randomUUID(), perfil: "cidadao", quantidade: 2, blocoTamanho: 10 } });
  const lidC = rlC.json?.lote?.id ?? rlC.json?.loteId ?? rlC.json?.id;
  if (lidC) {
    await R("POST", `/npc/lotes/${lidC}/commit`, { cookie: cookieMestre, body: {} });
    const idsC = npcIdsDoLote(lidC);
    r = await R("GET", "/diretorio", { cookie: j1.cookie });
    const idsDir3 = new Set((r.json?.diretorio ?? r.json?.itens ?? []).map((x) => x.characterId ?? x.id));
    t("lote catálogo → NPCs cidadao listados (opt-out, não opt-in)", idsC.length > 0 && idsC.every((id) => idsDir3.has(id)), `idsC=${idsC.length} listados=${idsC.filter((id) => idsDir3.has(id)).length}`);
    // __npcVisivel NUNCA é marcado na geração (§3)
    const fichaFlags = idsC.map((id) => { const d = getChar(id)?.data; return d ? JSON.parse(d)?.__npcVisivel?.visivel : null; });
    t("geração NUNCA marca __npcVisivel (ficha 100% manual)", fichaFlags.every((v) => v !== true), `flags=${fichaFlags}`);
  }

  sec("F. Cross-campaign + papéis");
  const camp2 = await req(BASE, "POST", "/campaigns", { cookie: cookieMestre, body: { name: "Camp Dir B" } });
  const camp2Id = camp2.json?.campanha?.id;
  if (camp2Id) {
    r = await req(BASE, "GET", `/campaigns/${camp2Id}/diretorio`, { cookie: cookieMestre });
    t("diretório da campanha B vazio/inexistente → sem vazar A", r.status === 200 && !(r.json?.diretorio ?? r.json?.itens ?? []).some((x) => (x.characterId ?? x.id) === npcDir), String(r.status));
  }
  // espectador lê (público por natureza §1)
  const uidEsp = crypto.randomUUID();
  const agora = Date.now();
  const hashEsp = await hashSenha("senha-jogador-123");
  comDb((db) => {
    db.prepare("insert into users (id,username,display_name,password_hash,is_admin,status,created_at,updated_at) values (?,?,?,?,0,'ativo',?,?)")
      .run(uidEsp, "dir_esp", "Esp Dir", hashEsp, agora, agora);
    db.prepare("insert into memberships (id,campaign_id,user_id,role,status,joined_at,created_at,updated_at) values (?,?,?,'espectador','ativo',?,?,?)")
      .run(crypto.randomUUID(), campId, uidEsp, agora, agora, agora);
  });
  const cookieEsp = sessao(BANCO, uidEsp);
  r = await R("GET", "/diretorio", { cookie: cookieEsp });
  t("espectador lê diretório → 200", r.status === 200, String(r.status));
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n===== ${pass} passaram / ${fail} falharam =====`);
process.exit(fail ? 1 : 0);
