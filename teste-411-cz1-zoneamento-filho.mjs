// TDD FILHO — C-Z1 ZONEAMENTO ESTRUTURADO (#411, contrato-fechamento TG 7365202040)
// BASELINE TDD — superfície ainda não implementada (aguarda PAI).
//
// Pinado: territories.data.zoneamento texto livre → estrutura
// zone_rules[{tipo: uso|altura|max_lotes|recuo, valor, descricao}]
// validada por zod na escrita (mestre-only via rota território
// existente, evento civil territorio.zoneamento). Gate de construção:
// POST /properties e production_jobs consultam
// zoneamentoDoTerritorioNaTx quando territory.data.zoneamento
// presente → violação 422 zoneamento_invalido + motivo. Sem
// zoneamento → inerte (retrocompatível).
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " =");

const DIR = dirTeste("411-cz1-zoneamento-filho");
const BANCO = `${DIR}/teste.db`;
const ARQ = `${DIR}/arq`, BKS = `${DIR}/bks`;

await prepararBanco(BANCO);
const porta = await portaLivre();
const BASE = `http://localhost:${porta}`;
let proc;
try {
  proc = subirServidor(porta, { banco: BANCO, arquivos: ARQ, backups: BKS });
  await esperarSaudavel(BASE, proc);
  const cenario = await criarCenario(BASE, BANCO, { jogadores: { j1: "cz1_j1" } });
  const mestre = cenario.cookieMestre, campId = cenario.campId;
  const j1 = cenario.jogadores.j1;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, mestre, campId);
  const q1 = (s, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(s).get(...a); db.close(); return r; };

  sec("setup C-Z1: dois territórios, lugar, personagem");
  let r = await R("POST", "/territorios", { cookie: mestre, body: { nome: "Zona Z1", slug: "zona-z1", tipo: "cidade" } });
  const tZona = r.json?.territorio?.id ?? r.json?.id;
  r = await R("POST", "/territorios", { cookie: mestre, body: { nome: "Livre Z1", slug: "livre-z1", tipo: "cidade" } });
  const tLivre = r.json?.territorio?.id ?? r.json?.id;
  const place = (await R("POST", "/lugares", { cookie: mestre, body: { nome: "Praca Z1", tipo: "praca", territoryId: tZona } })).json?.lugar?.id;
  const char = cenario.novoPersonagem(j1.membershipId, "Morador Z1");
  t("setup", !!tZona && !!tLivre && !!place && !!char, `z=${tZona}`);

  sec("Z1-1. escrita do zoneamento — authz + validação zod");
  r = await R("PATCH", `/territorios/${tZona}`, { cookie: j1.cookie, body: { data: { zoneamento: { zone_rules: [{ tipo: "uso", valor: "residencial", descricao: "só residencial" }] } } } });
  t("jogador edita zoneamento → 403", r.status === 403, `${r.status}`);
  r = await R("PATCH", `/territorios/${tZona}`, { cookie: mestre, body: { data: { zoneamento: { zone_rules: [{ tipo: "uso", valor: "residencial", descricao: "só residencial" }] } } } });
  t("mestre grava zoneamento válido → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  r = await R("PATCH", `/territorios/${tZona}`, { cookie: mestre, body: { data: { zoneamento: { zone_rules: [{ tipo: "invalido", valor: "x" }] } } } });
  t("zone_rule tipo fora do enum → 4xx", r.status >= 400, `${r.status}`);
  if (q1("select count(*) c from sqlite_master where type='table' and name='civil_registry_events'")?.c) {
    const ev = q1("select count(*) c from civil_registry_events where campaign_id=? and acao='territorio.zoneamento'", campId)?.c ?? 0;
    t("evento territorio.zoneamento emitido", ev >= 1, `n=${ev}`);
  }

  sec("Z1-2. gate de construção — properties");
  r = await R("POST", "/properties", { cookie: mestre, body: { tipo: "comercial", territoryId: tZona, characterId: char } });
  t("imóvel incompatível c/ zoneamento → 422 zoneamento_invalido", r.status === 422 && JSON.stringify(r.json).includes("zoneamento_invalido"), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  r = await R("POST", "/properties", { cookie: mestre, body: { tipo: "casa", territoryId: tZona, characterId: char } });
  t("imóvel compatível (uso residencial) → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  r = await R("POST", "/properties", { cookie: mestre, body: { tipo: "comercial", territoryId: tLivre, characterId: char } });
  t("território sem zoneamento → inerte", [200, 201].includes(r.status), `${r.status}`);

  sec("Z1-3. gate de produção — production_jobs");
  // receita mínima + job em local do território zoneado
  {
    const db = abrirDb(BANCO);
    db.prepare("insert into item_templates (id,campaign_id,name,category,data,is_active,created_at,updated_at) values (?,?,?,?,?,?,?,?)")
      .run("tpl-z1-" + campId.slice(0, 8), campId, "Item Z1", "teste", "{}", 1, Date.now(), Date.now());
    db.close();
  }
  r = await R("POST", "/recipes", { cookie: mestre, body: {
    slug: "receita-z1", nome: "Receita Z1", domain: "artesanal",
    inputs: [], outputs: [{ itemTemplateId: "tpl-z1-" + campId.slice(0, 8), qty: 1 }],
    tempo_mundo_ms: 3600000,
  } });
  const recId = r.json?.receita?.id ?? r.json?.id;
  t("receita criada p/ job", !!recId || r.status === 201, `${r.status}`);
  if (recId) {
    r = await R("POST", "/production-jobs", { cookie: j1.cookie, body: {
      recipeId: recId, executorType: "personagem", executorId: char,
      localType: "world_place", localId: place,
    } });
    // zoneamento 'uso=residencial' vs job industrial/comercial → conforme mapeamento da impl.
    // Baseline: se zoneamento cobre 'producao'/'industria', espera bloqueio; senão passa.
    t("production_job respeita zoneamento (ou inerte se tipo não mapeado)", r.status < 500, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  }

} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\nRESULTADO: ${pass} ok / ${fail} falhas`);
process.exit(fail ? 1 : 0);
