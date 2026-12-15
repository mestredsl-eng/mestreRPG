// #522 — degrade registrado do pacote digital (ruling TG 7507633422,
// opção b): campanha com ficha que não comporta competência digital
// (sem campo conhecimento/selecao_nivel) NÃO derruba o lote — NPC
// materializa com data.__pacoteDigital={status:"indisponivel"} e
// SEM smartphone. Ficha compatível segue com pacote completo.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("pacote-degrade");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

// publica ficha mínima (só FOR) OU ficha digital completa numa
// campanha qualquer — espelha o que criarCenario/fichaDigital faz
const publicarFicha = (campId, comDigital) => {
  const db = abrirDb(BANCO);
  try {
    const campos = [{ id: "for", label: "FOR", tipo: "inteiro", semantico: "atributo" }];
    if (comDigital) campos.push({ id: "conhecimento", label: "Conhecimentos", tipo: "selecao_nivel", semantico: "conhecimento", regraKind: "conhecimento" });
    const tplId = crypto.randomUUID(), verId = crypto.randomUUID(), agora = Date.now();
    const admin = db.prepare("select user_id from memberships where campaign_id=? limit 1").get(campId);
    db.prepare("insert into sheet_templates (id,campaign_id,name,description,owner_id,is_active,is_default,created_at,updated_at) values (?,?,?,?,?,1,1,?,?)")
      .run(tplId, campId, "Ficha Teste", null, admin?.user_id ?? null, agora, agora);
    db.prepare("insert into sheet_versions (id,template_id,version,structure,published_at,created_at) values (?,?,1,?,?,?)")
      .run(verId, tplId, JSON.stringify({ versao: 1, secoes: [{ id: "s1", titulo: "Atributos", ordem: 0, campos }], pontos: { habilitado: false, pontosIniciais: 0, pools: [], custos: {} } }), agora, agora);
    db.prepare("update sheet_templates set current_version_id=? where id=?").run(verId, tplId);
    if (comDigital) {
      let rs = db.prepare("select id from rule_sets where campaign_id=? and is_active=1").get(campId);
      if (!rs) {
        const rid = crypto.randomUUID();
        db.prepare("insert into rule_sets (id,campaign_id,name,version,is_active,config,created_at,updated_at) values (?,?,?,?,1,?,?,?)")
          .run(rid, campId, "Regras", 1, "{}", agora, agora);
        rs = { id: rid };
      }
      db.prepare("insert into rule_definitions (id,rule_set_id,kind,key,name,category,parent_key,definition,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)")
        .run(crypto.randomUUID(), rs.id, "conhecimento", "computador", "Computador", "Tecnologia e computação", null, JSON.stringify({ disponivel: true }), agora, agora);
    }
  } finally { db.close(); }
};

const pacoteIndices = (seed, total) => {
  const qtd = Math.min(total, Math.max(0, Math.round(total * 0.9)));
  const ranked = Array.from({ length: total }, (_, i) => ({ i, rank: crypto.createHash("sha256").update(`${seed}|${i}`).digest("hex") })).sort((a, b) => a.rank.localeCompare(b.rank));
  return new Set(ranked.slice(0, qtd).map((r) => r.i));
};

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, { jogadores: { j1: "pd_j1" } }); // ficha mínima default
  const M = c.cookieMestre;

  sec("A. ficha mínima — degrade registrado, lote não morre");
  const R = (cid) => (m, p, o = {}) => req(BASE, m, `/campaigns/${cid}${p}`, o);
  let r = await R(c.campId)("POST", "/npc/lotes", { cookie: M, body: { quantidade: 10, perfil: "cidadao", requestId: "pd-l1", seed: "pd-seed", blocoTamanho: 10 } });
  t("criarLote NÃO retorna mais 400 perfil_incompativel", r.status === 201 || r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  const loteId = r.json?.lote?.id;
  r = await R(c.campId)("POST", `/npc/lotes/${loteId}/commit`, { cookie: M, body: {} });
  t("commit concluído", r.status === 200 && r.json?.concluido === true, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  {
    const db = abrirDb(BANCO);
    const chars = db.prepare("select id, data from characters where campaign_id=? and is_npc=1").all(c.campId);
    const marcados = chars.filter((ch) => { const d = JSON.parse(ch.data); return d.__pacoteDigital?.status === "indisponivel" && d.__pacoteDigital?.motivo === "template_sem_campo_conhecimento"; });
    const comCelular = db.prepare("select count(distinct character_id) n from inventory_entries where data like '%smartphone_basico%'").get().n;
    const esperados = pacoteIndices("pd-seed", 10).size;
    db.close();
    t("10 NPCs materializados", chars.length === 10, `n=${chars.length}`);
    t(`${esperados} marcados __pacoteDigital.indisponivel (pacote digital)`, marcados.length === esperados, `marcados=${marcados.length} esperados=${esperados}`);
    t("motivo consultável = template_sem_campo_conhecimento", marcados.every((ch) => JSON.parse(ch.data).__pacoteDigital.motivo === "template_sem_campo_conhecimento"));
    t("ZERO smartphones concedidos no degrade", comCelular === 0, `celular=${comCelular}`);
  }

  sec("B. ficha digital — pacote completo preservado");
  const campB = (await req(BASE, "POST", "/campaigns", { cookie: M, body: { name: "Campanha PD Digital" } })).json?.campanha?.id;
  publicarFicha(campB, true);
  r = await R(campB)("POST", "/npc/lotes", { cookie: M, body: { quantidade: 10, perfil: "cidadao", requestId: "pd-l2", seed: "pd-seed2", blocoTamanho: 10 } });
  t("criarLote ficha digital → 201", r.status === 201 || r.status === 200, `${r.status}`);
  const loteB = r.json?.lote?.id;
  r = await R(campB)("POST", `/npc/lotes/${loteB}/commit`, { cookie: M, body: {} });
  t("commit ficha digital concluído", r.status === 200 && r.json?.concluido === true);
  {
    const db = abrirDb(BANCO);
    const chars = db.prepare("select data from characters where campaign_id=? and is_npc=1").all(campB);
    const marcados = chars.filter((ch) => JSON.parse(ch.data).__pacoteDigital?.status === "indisponivel");
    const celulares = db.prepare("select count(distinct character_id) n from inventory_entries ie join characters ch on ch.id=ie.character_id where ch.campaign_id=? and ie.data like '%smartphone_basico%'").get(campB).n;
    const esperados = pacoteIndices("pd-seed2", 10).size;
    db.close();
    t("10 NPCs materializados (ficha digital)", chars.length === 10, `n=${chars.length}`);
    t("zero marcadores indisponivel quando template comporta", marcados.length === 0, `marcados=${marcados.length}`);
    t(`${esperados} smartphones concedidos`, celulares === esperados, `celular=${celulares} esperados=${esperados}`);
  }
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n===== ${pass} passaram / ${fail} falharam =====`);
process.exit(fail ? 1 : 0);
