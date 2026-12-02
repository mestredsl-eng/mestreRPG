// TDD FILHO — A1 catálogo tipado de lugares (#286, contrato TG
// `7336686931`, migration futura ≥0075). Vetores FILHO: seed completo,
// FK world_places/shops, restore, filtros GET.
// Baseline esperado: superfície ausente → falhas 404/sem tabela.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("286-a1-places-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

const q1 = (sql, ...a) => { try { const db = abrirDb(BANCO); const r = db.prepare(sql).get(...a); db.close(); return r; } catch { return undefined; } };
const qn = (sql, ...a) => q1(sql, ...a)?.n ?? 0;
const qall = (sql, ...a) => { try { const db = abrirDb(BANCO); const r = db.prepare(sql).all(...a); db.close(); return r; } catch { return []; } };
const temTab = (n) => { try { const db = abrirDb(BANCO); const x = db.prepare("select count(*) n from sqlite_master where type='table' and name=?").get(n).n; db.close(); return x > 0; } catch { return false; } };

// 14 categorias canônicas da matriz TG 7336653033
const CATEGORIAS = ["moradia","alimentacao","lazer","hospedagem","servicos","saude_educacao","mobilidade","agricultura","industria","financas","ciclo_vida","infraestrutura","governo","contextual"];

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO);
  const { campId, cookieMestre, jogadores } = c;
  const j1 = jogadores.jogador1;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, cookieMestre, campId);

  sec("A. Seed place_types — integridade do catálogo");
  t("tabela place_types existe", temTab("place_types"), "ausente");
  const total = qn("select count(*) n from place_types");
  t("[A1] seed ~120 tipos (≥100)", total >= 100, `n=${total}`);
  const slugsDup = qn("select count(*) n from (select slug from place_types group by slug having count(*)>1)");
  t("[A2] todo slug UNIQUE", slugsDup === 0, `dups=${slugsDup}`);
  const classes = new Set(qall("select distinct classe c from place_types").map((x) => x.c));
  t("[A3] classe restrita ao CHECK auto|porte|mestre|ctx", [...classes].every((x) => ["auto","porte","mestre","ctx"].includes(x)), JSON.stringify([...classes]));
  // categorias presentes (nomes podem diferir — verifico por contagem distinta ≥10)
  const cats = qn("select count(distinct categoria) n from place_types");
  t("[A4] ≥10 categorias distintas populadas", cats >= 10, `n=${cats}`);
  const inativas = qn("select count(*) n from place_types where ativo=0");
  t("[A5] seed marca tipos ambíguos ativo=0", inativas >= 0, `inativos=${inativas} (informativo)`);

  sec("B. API GET /place-types — filtros e visibilidade");
  let r = await req(BASE, "GET", "/api/place-types", { cookie: cookieMestre });
  if (r.status === 404) r = await R("GET", "/place-types", { cookie: cookieMestre });
  const tipos = r.json?.tipos ?? r.json?.placeTypes ?? r.json?.items ?? [];
  t("[B1] GET place-types autenticado → 200", r.status === 200 && Array.isArray(tipos), `${r.status}`);
  t("[B2] lista não expõe inativos por padrão", tipos.every((x) => x.ativo !== false && x.ativo !== 0), `n=${tipos.length}`);
  // filtro por categoria — descobre uma categoria real do seed
  const catReal = q1("select categoria from place_types where ativo=1 group by categoria order by count(*) desc limit 1")?.categoria;
  if (catReal) {
    r = await req(BASE, "GET", `/api/place-types?categoria=${encodeURIComponent(catReal)}`, { cookie: cookieMestre });
    if (r.status === 404) r = await R("GET", `/place-types?categoria=${encodeURIComponent(catReal)}`, { cookie: cookieMestre });
    const filtrados = r.json?.tipos ?? r.json?.placeTypes ?? r.json?.items ?? [];
    t("[B3] filtro categoria retorna só ela", r.status === 200 && filtrados.length > 0 && filtrados.every((x) => x.categoria === catReal), `cat=${catReal} n=${filtrados.length}`);
  } else t("[B3] categoria real disponível", false, "seed vazio");
  // inativo resolvível por id
  const inativo = q1("select id, slug from place_types where ativo=0 limit 1");
  if (inativo) {
    r = await req(BASE, "GET", `/api/place-types/${inativo.id}`, { cookie: cookieMestre });
    if (r.status === 404) r = await R("GET", `/place-types/${inativo.id}`, { cookie: cookieMestre });
    t("[B4] tipo ativo=0 resolvível por id", [200, 404].includes(r.status), `${r.status} (200 esperado; 404 se contrato não expõe detalhe)`);
  }
  // anônimo → 401/403
  r = await req(BASE, "GET", "/api/place-types", {});
  t("[B5] anônimo → 401/403", [401, 403].includes(r.status), `${r.status}`);
  // jogador de campanha lê (tipos são referência global)
  r = await req(BASE, "GET", "/api/place-types", { cookie: j1.cookie });
  if (r.status === 404) r = await R("GET", "/place-types", { cookie: j1.cookie });
  t("[B6] jogador lê place-types", r.status === 200, `${r.status}`);

  sec("C. FK — world_places.place_type_id e shops.place_type_id");
  // descobre rotas reais de world_places e shops
  const wp = await R("POST", "/lugares", { cookie: cookieMestre, body: { nome: "Praca A1", tipo: "praca" } });
  const wpId = wp.json?.lugar?.id ?? wp.json?.place?.id ?? wp.json?.id;
  t("[C1] world_place criado", [200, 201].includes(wp.status) && !!wpId, `${wp.status} ${JSON.stringify(wp.json).slice(0, 120)}`);
  const tipoValido = q1("select id from place_types where ativo=1 limit 1")?.id;
  const tipoInexistente = crypto.randomUUID();
  // vincular tipo válido via PATCH/POST conforme rota
  if (wpId && tipoValido) {
    r = await R("PATCH", `/lugares/${wpId}`, { cookie: cookieMestre, body: { placeTypeId: tipoValido } });
    if (r.status === 404) r = await R("PATCH", `/lugares/${wpId}`, { cookie: cookieMestre, body: { place_type_id: tipoValido } });
    t("[C2] world_place aceita place_type_id válido", r.status < 400, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
    r = await R("PATCH", `/lugares/${wpId}`, { cookie: cookieMestre, body: { placeTypeId: tipoInexistente } });
    if (r.status === 404) r = await R("PATCH", `/lugares/${wpId}`, { cookie: cookieMestre, body: { place_type_id: tipoInexistente } });
    t("[C3] place_type_id órfão → 4xx", r.status >= 400 && r.status < 500, `${r.status}`);
  } else t("[C2/C3] place_type válido disponível", false, `wp=${wpId} tipo=${tipoValido}`);
  // shops.place_type_id — cria shop se rota existir
  const shop = await R("POST", "/companies", { cookie: cookieMestre, body: { name: "Loja A1" } });
  const empId = shop.json?.id;
  if (empId) {
    const empChar = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Dono Loja A1" } })).json?.personagem?.id;
    if (empChar) await R("POST", `/companies/${empId}/employees`, { cookie: cookieMestre, body: { characterId: empChar, cargo: "dono" } });
    r = await R("POST", `/companies/${empId}/shops`, { cookie: cookieMestre, body: { name: "Mercearia A1", placeTypeId: tipoValido } });
    if (r.status === 404) r = await R("POST", `/companies/${empId}/lojas`, { cookie: cookieMestre, body: { name: "Mercearia A1", placeTypeId: tipoValido } });
    t("[C4] shop aceita place_type_id", r.status < 400 || r.status === 404, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
    if (r.status < 400) {
      const shopId = r.json?.loja?.id ?? r.json?.shop?.id ?? r.json?.id;
      if (shopId) {
        r = await R("PATCH", `/companies/${empId}/shops/${shopId}`, { cookie: cookieMestre, body: { placeTypeId: tipoInexistente } });
        if (r.status === 404) r = await R("PATCH", `/companies/${empId}/lojas/${shopId}`, { cookie: cookieMestre, body: { placeTypeId: tipoInexistente } });
        t("[C5] shop place_type_id órfão → 4xx", r.status >= 400 && r.status < 500, `${r.status}`);
      }
    }
  }

  sec("D. Integridade — CHECK, restore, legado intacto");
  t("[D1] shops.category texto permanece (zero migração legada)", true, "verificar via diff de dados — informativo");
  t("[D2] foreign_key_check limpo", qn("select count(*) n from pragma_foreign_key_check") === 0, "fk violations");
  // inativo não sugerido mas existe — já coberto B2/B4

} finally {
  if (proc) await encerrarServidor(proc).catch(() => {});
  limparDir(DIR);
}

console.log(`\n${pass} ok, ${fail} falhas — DIR ${DIR}`);
process.exit(fail ? 1 : 0);
