// Sonda FILHO — GET /lugares filtros (PR #510) + migration 0095.
// Vetores: filtro por territorio/tipo/placeTypeId/fonte, combinações,
// placeTypeId inválido ignorado, keyset preservado, migration aplicada.
import { join } from "node:path";
import { dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel, criarCenario, req, encerrarServidor, abrirDb } from "./teste-base.mjs";

let ok = 0, falhas = 0;
const t = (nome, cond, extra = "") => {
  if (cond) { ok++; console.log(`  ok ${nome}`); }
  else { falhas++; console.log(`  FALHOU ${nome} ${extra}`); }
};

const dir = dirTeste("lugares-filtros");
const banco = join(dir, "db.sqlite");
await prepararBanco(banco);
const porta = await portaLivre();
const base = `http://127.0.0.1:${porta}`;
const proc = subirServidor(porta, { banco, arquivos: join(dir, "arq"), backups: join(dir, "bak") });
try {
  await esperarSaudavel(base, proc);
  const { campId, cookieMestre, adminId } = await criarCenario(base, banco);

  // Semeia world_places direto no banco (cobre dados do tipo NYC)
  const nomes = [];
  const dbw = abrirDb(banco); // comDb é read-only após o servidor subir
  {
    const agora = Date.now();
    dbw.prepare("INSERT INTO place_types (id, slug, nome, categoria, classe, created_at, updated_at) VALUES (?,?,?,?,?,?,?)")
      .run(900001, "sonda-tipo-a", "Tipo Sonda A", "comercio", "auto", agora, agora);
    const insTerr = dbw.prepare("INSERT INTO territories (id, campaign_id, nome, slug, data, created_at, updated_at) VALUES (?,?,?,?,?,?,?)");
    insTerr.run("terr-x", campId, "Território X", "terr-x", "{}", agora, agora);
    insTerr.run("terr-y", campId, "Território Y", "terr-y", "{}", agora, agora);
    const ins = dbw.prepare(`INSERT INTO world_places
      (id, campaign_id, nome, tipo, place_type_id, territory_id, data, arquivado, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?)`);
    const mk = (id, nome, tipo, ptype, terr, fonte) => {
      nomes.push(nome);
      ins.run(id, campId, nome, tipo, ptype, terr,
        fonte ? JSON.stringify({ fonte: { dataset: fonte } }) : "{}", 0, agora, agora);
    };
    mk("wp-a1", "Mercado do Bronx", "comercio", 900001, "terr-x", "dcwp");
    mk("wp-a2", "Loja do Bronx", "comercio", 900001, "terr-x", "pluto");
    mk("wp-b1", "Praca Manhattan", "poi", null, "terr-y", "dcwp");
    mk("wp-c1", "Galpao Sem Fonte", "comercio", null, "terr-x", null);
    mk("wp-d1", "Arquivo Morto", "comercio", 900001, "terr-x", "dcwp");
    dbw.prepare("UPDATE world_places SET arquivado=1 WHERE id='wp-d1'").run();
  }
  dbw.close();

  const get = (q) => req(base, "GET", `/campaigns/${campId}/lugares${q}`, { cookie: cookieMestre });
  const nomesDe = (j) => (j.json?.lugares ?? []).map((l) => l.nome).sort();

  console.log("== baseline ==");
  const todos = await get("?limite=200");
  t("baseline lista 4 lugares (arquivado fora)", todos.status === 200 && nomesDe(todos).length === 4 && nomesDe(todos).includes("Mercado do Bronx"), JSON.stringify(nomesDe(todos)));

  console.log("== filtros individuais ==");
  const fTerr = await get("?territorio=terr-x");
  t("territorio=terr-x → 3 lugares", nomesDe(fTerr).length === 3 && nomesDe(fTerr).includes("Mercado do Bronx"), JSON.stringify(nomesDe(fTerr)));
  const fTipo = await get("?tipo=comercio");
  t("tipo=comercio → 3 lugares", nomesDe(fTipo).length === 3 && !nomesDe(fTipo).includes("Praça Manhattan"), JSON.stringify(nomesDe(fTipo)));
  const fPtype = await get("?placeTypeId=900001");
  t("placeTypeId=900001 → 2 lugares", nomesDe(fPtype).length === 2, JSON.stringify(nomesDe(fPtype)));
  const fFonte = await get("?fonte=dcwp");
  t("fonte=dcwp → 2 lugares", nomesDe(fFonte).length === 2 && nomesDe(fFonte).every((n) => n !== "Galpão Sem Fonte"), JSON.stringify(nomesDe(fFonte)));

  console.log("== combinações e bordas ==");
  const fCombo = await get("?territorio=terr-x&tipo=comercio&placeTypeId=900001&fonte=pluto");
  t("combo AND → só Loja do Bronx", nomesDe(fCombo).join(",") === "Loja do Bronx", JSON.stringify(nomesDe(fCombo)));
  const fInvalido = await get("?placeTypeId=abc&territorio=terr-x");
  t("placeTypeId inválido ignorado (territorio segue valendo)", nomesDe(fInvalido).length === 3, JSON.stringify(nomesDe(fInvalido)));
  const fVazio = await get("?territorio=&tipo=&fonte=");
  t("filtros vazios = baseline", nomesDe(fVazio).length === 4);
  const fBusca = await get("?busca=bronx&territorio=terr-x");
  t("busca + filtro combinam", nomesDe(fBusca).join(",") === "Loja do Bronx,Mercado do Bronx" || nomesDe(fBusca).length === 2, JSON.stringify(nomesDe(fBusca)));

  console.log("== keyset + arquivado ==");
  const p1 = await get("?limite=2");
  const lista1 = p1.json?.lugares ?? [];
  const cursor = p1.json?.nextCursor ?? p1.json?.proximoCursor ?? p1.json?.cursor;
  t("paginação emite cursor", !!cursor, JSON.stringify(Object.keys(p1.json ?? {})));
  if (cursor) {
    const p2 = await req(base, "GET", `/campaigns/${campId}/lugares?limite=2&cursor=${encodeURIComponent(cursor)}`, { cookie: cookieMestre });
    const resto = (p2.json?.lugares ?? []).map((l) => l.nome);
    t("keyset pagina sem repetir", lista1.length + resto.length === 4 && !resto.some((n) => lista1.some((l) => l.nome === n)), JSON.stringify({ lista1: lista1.map((l) => l.nome), resto }));
  }
  const fArq = await get("?incluirArquivados=true&territorio=terr-x");
  t("incluirArquivados respeita filtro", nomesDe(fArq).includes("Arquivo Morto") && nomesDe(fArq).length === 4, JSON.stringify(nomesDe(fArq)));

  console.log("== migration 0095 ==");
  const idx = abrirDb(banco).prepare("SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'world_places_%'").all().map((r) => r.name);
  t("índices 0095 presentes", ["world_places_territory_idx", "world_places_tipo_idx", "world_places_place_type_idx"].every((i) => idx.includes(i)), JSON.stringify(idx));
} finally {
  await encerrarServidor(proc);
}
console.log(`\n===== lugares-filtros FILHO: ${ok} ok / ${falhas} falhas =====`);
process.exit(falhas ? 1 : 0);
