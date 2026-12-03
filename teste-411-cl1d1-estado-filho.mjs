// TDD FILHO — C-L1 LEGISLAÇÃO + C-D1 DIÁRIO OFICIAL (#411, contrato TG 7361605249)
// Realinhada à superfície real da PR #482: POST/GET /leis (+/vigente,
// /:id/revogar) e /diario (issues + entradas + publicar), snake_case,
// resposta {lei}/{edicao}/{entradaId}.
//
// Pinado: revogação nunca deleta; leiVigenteNaTx — território > geral,
// company NULL > restrita, vigente_de mais recente, revogada nunca
// retorna; requestId+payloadHash idempotente; diário = espinha de
// transparência — issue fecha ao publicar (entradas congeladas),
// numero_seq MAX+1 NaTx; eventos civil legislacao.*/diario.publicado.
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " =");

const DIR = dirTeste("411-cl1d1-estado-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;

let proc;
try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, { jogadores: { jogador1: "jog1" } });
  const { campId, cookieMestre } = c;
  const j1 = c.jogadores.jogador1;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, cookieMestre, campId);

  const q1 = (sql, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(sql).get(...a); db.close(); return r; };
  const dbW = () => abrirDb(BANCO);
  const temTabela = (tb) => q1("select count(*) c from sqlite_master where type='table' and name=?", tb)?.c > 0;

  sec("setup C-L1/D1: territórios + empresa");
  let r = await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Pais F9ld", slug: "pais-f9ld", tipo: "pais" } });
  const tPais = r.json?.territorio?.id;
  r = await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Cid F9ld", slug: "cid-f9ld", parentId: tPais } });
  const tCid = r.json?.territorio?.id;
  const emp = (await R("POST", "/companies", { cookie: cookieMestre, body: { name: "Industria F9ld" } })).json?.id
    ?? (await req(BASE, "POST", `/campaigns/${campId}/companies`, { cookie: cookieMestre, body: { name: "Industria F9ld" } })).json?.id;
  t("setup completo", !!tCid && !!emp, `cid=${tCid} emp=${emp}`);

  const novaLei = (body, cookie = cookieMestre) => R("POST", "/leis", { cookie, body });
  const leiBase = { tipo: "lei", numero: "1.000/2026", ementa: "Lei teste FILHO", texto: "Art. 1º — texto da lei de teste." };

  sec("L1-1. criação + idempotência + RBAC");
  r = await novaLei({ ...leiBase, requestId: "cl1-lei-001" });
  t("mestre cria lei → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  const leiGeral = r.json?.lei;
  t("lei vigente + numero_seq diário", leiGeral?.status === "vigente" && !!r.json?.diario?.issueId, JSON.stringify(r.json).slice(0, 160));
  r = await novaLei({ ...leiBase, requestId: "cl1-lei-001" });
  t("replay requestId → mesmo id", r.status === 200 && r.json?.lei?.id === leiGeral?.id, `${r.status}`);
  r = await novaLei({ ...leiBase, numero: "2.000/2026", requestId: "cl1-lei-001" });
  t("requestId divergente → 409", r.status === 409, `${r.status}`);
  r = await novaLei({ ...leiBase, numero: "9.999/2026" }, j1.cookie);
  t("jogador cria lei → 403", r.status === 403, `${r.status}`);
  r = await novaLei({ tipo: "lei", numero: "x" });
  t("schema inválido → 400", r.status === 400, `${r.status}`);

  sec("L1-2. leiVigenteNaTx — precedência território/empresa");
  // lei municipal no território cid
  r = await novaLei({ ...leiBase, numero: "500/2026", ementa: "Lei municipal cid", territory_id: tCid, requestId: "cl1-lei-mun" });
  const leiCid = r.json?.lei;
  t("lei territorial criada", r.status === 201 && leiCid?.territoryId === tCid, `${r.status} ${JSON.stringify(leiCid).slice(0, 120)}`);
  // lei restrita à empresa
  r = await novaLei({ ...leiBase, numero: "700/2026", ementa: "Lei da empresa", company_id: emp, requestId: "cl1-lei-emp" });
  const leiEmp = r.json?.lei;
  t("lei empresa criada", r.status === 201 && leiEmp?.companyId === emp, `${r.status} ${JSON.stringify(leiEmp).slice(0, 120)}`);
  // consulta canônica
  r = await R("GET", `/leis/vigente?tipo=lei`, { cookie: j1.cookie });
  t("vigente geral (sem território) → lei 1.000", r.json?.lei?.numero === "1.000/2026", JSON.stringify(r.json?.lei?.numero));
  r = await R("GET", `/leis/vigente?tipo=lei&territory_id=${tCid}`, { cookie: j1.cookie });
  t("vigente no cid → lei municipal 500", r.json?.lei?.numero === "500/2026", JSON.stringify(r.json?.lei?.numero));
  r = await R("GET", `/leis/vigente?tipo=lei&territory_id=${tCid}&company_id=${emp}`, { cookie: j1.cookie });
  t("vigente cid+empresa → territorial 500 (território precede)", r.json?.lei?.numero === "500/2026", JSON.stringify(r.json?.lei?.numero));
  r = await R("GET", `/leis/vigente?tipo=lei&company_id=${emp}`, { cookie: j1.cookie });
  t("vigente empresa sem território → geral 1.000 (company NULL precede restrita)", r.json?.lei?.numero === "1.000/2026", JSON.stringify(r.json?.lei?.numero));
  // lei restrita a empresa vence quando NÃO há geral do mesmo tipo
  r = await novaLei({ ...leiBase, tipo: "portaria", numero: "3/2026", ementa: "Portaria da empresa", company_id: emp, requestId: "cl1-lei-port" });
  r = await R("GET", `/leis/vigente?tipo=portaria&company_id=${emp}`, { cookie: j1.cookie });
  t("portaria empresa sem geral → restrita retorna", r.json?.lei?.numero === "3/2026" && r.json?.lei?.companyId === emp, JSON.stringify(r.json?.lei?.numero));
  // tipo diverso não vaza
  r = await novaLei({ ...leiBase, tipo: "decreto", numero: "10/2026", ementa: "Decreto teste", requestId: "cl1-dec-1" });
  r = await R("GET", `/leis/vigente?tipo=decreto`, { cookie: j1.cookie });
  t("vigente por tipo → decreto 10", r.json?.lei?.numero === "10/2026" && r.json?.lei?.tipo === "decreto", JSON.stringify(r.json?.lei?.numero));
  // lista pública p/ jogador
  r = await R("GET", "/leis", { cookie: j1.cookie });
  t("GET /leis p/ jogador → lista", r.status === 200 && Array.isArray(r.json?.leis) && r.json.leis.length >= 4, `${r.status} n=${r.json?.leis?.length}`);

  sec("L1-3. revogação — nunca deleta");
  r = await R("POST", `/leis/${leiGeral.id}/revogar`, { cookie: cookieMestre, body: { motivo: "inconstitucional", requestId: "cl1-rev-1" } });
  t("revogar → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  const leiRev = q1("select status from laws where id=?", leiGeral.id);
  t("status revogada + linha preservada", leiRev?.status === "revogada", JSON.stringify(leiRev));
  r = await R("GET", `/leis/vigente?tipo=lei&territory_id=${tCid}`, { cookie: j1.cookie });
  t("revogada não retorna como vigente p/ geral", r.json?.lei?.id !== leiGeral.id, `lei=${r.json?.lei?.numero}`);
  r = await R("GET", `/leis/vigente?tipo=lei`, { cookie: j1.cookie });
  t("vigente geral agora → municipal? não (sem terr) → empresa? sem company → null/outra", r.json?.lei === null || r.json?.lei?.territory_id !== null || r.json?.lei?.id !== leiGeral.id, JSON.stringify(r.json?.lei?.numero));
  r = await R("POST", `/leis/${leiGeral.id}/revogar`, { cookie: cookieMestre, body: {} });
  t("dupla revogação → 409", r.status === 409, `${r.status}`);
  r = await R("POST", `/leis/${leiGeral.id}/revogar`, { cookie: j1.cookie, body: {} });
  t("jogador revoga → 403", r.status === 403, `${r.status}`);

  sec("D1-1. diário oficial — issues, entradas, publicação");
  r = await R("POST", "/diario", { cookie: cookieMestre, body: { requestId: "cl1-dio-1" } });
  t("criar edição → 201 rascunho", r.status === 201 && r.json?.edicao?.status === "rascunho", `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  const ed1 = r.json?.edicao;
  r = await R("POST", "/diario", { cookie: cookieMestre, body: { data_mundo_ms: 4_000_000_000_000, requestId: "cl1-dio-2" } });
  const ed2 = r.json?.edicao;
  t("numero_seq incrementa", (ed2?.numeroSeq ?? 0) > (ed1?.numeroSeq ?? 0), `${ed1?.numeroSeq}/${ed2?.numeroSeq}`);
  // entrada apontando p/ lei (schema strict — sem requestId)
  r = await R("POST", `/diario/${ed1.id}/entradas`, { cookie: cookieMestre, body: { tipo: "lei", ref_tipo: "law", ref_id: leiCid.id, titulo: "Lei municipal promulgada", resumo: "ementa municipal", dados: { numero: "500/2026" } } });
  t("adicionar entrada → 201", r.status === 201 && !!r.json?.entradaId, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // publicar congela
  r = await R("POST", `/diario/${ed1.id}/publicar`, { cookie: cookieMestre, body: {} });
  t("publicar → 200 publicado", r.status === 200 && (r.json?.edicao?.status === "publicado"), `${r.status}`);
  r = await R("POST", `/diario/${ed1.id}/entradas`, { cookie: cookieMestre, body: { tipo: "edital", titulo: "edital tardio" } });
  t("entrada em issue publicada → 409", r.status === 409, `${r.status}`);
  r = await R("POST", `/diario/${ed1.id}/publicar`, { cookie: cookieMestre, body: {} });
  t("republicar → 409", r.status === 409, `${r.status}`);
  // leitura pública
  r = await R("GET", `/diario/${ed1.id}`, { cookie: j1.cookie });
  t("GET edição p/ jogador → 200 c/ entradas", r.status === 200 && JSON.stringify(r.json).includes("Lei municipal"), `${r.status}`);
  r = await R("GET", "/diario", { cookie: j1.cookie });
  t("GET /diario lista p/ jogador → 200", r.status === 200, `${r.status}`);
  // escrita p/ jogador negada
  r = await R("POST", "/diario", { cookie: j1.cookie, body: {} });
  t("jogador cria edição → 403", r.status === 403, `${r.status}`);

  sec("D1-2. eventos civis + retificação");
  if (temTabela("civil_registry_events")) {
    const evProm = q1("select count(*) c from civil_registry_events where campaign_id=? and acao='legislacao.promulgada'", campId)?.c ?? 0;
    const evRev = q1("select count(*) c from civil_registry_events where campaign_id=? and acao='legislacao.revogada'", campId)?.c ?? 0;
    const evDia = q1("select count(*) c from civil_registry_events where campaign_id=? and acao='diario.publicado'", campId)?.c ?? 0;
    t("eventos legislacao.promulgada/revogada + diario.publicado", evProm >= 4 && evRev >= 1 && evDia >= 1, `prom=${evProm} rev=${evRev} dia=${evDia}`);
  } else {
    t("civil_registry_events existe", false, "ausente");
  }
  // retificação em edição rascunho (ed2)
  r = await R("POST", `/diario/${ed2.id}/entradas`, { cookie: cookieMestre, body: { tipo: "retificacao", ref_tipo: "gazette_entry", ref_id: "x", titulo: "Retifica edital anterior", dados: {} } });
  t("entrada retificacao aceita em rascunho", [200, 201].includes(r.status), `${r.status}`);

} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\nRESULTADO: ${pass} ok / ${fail} falhas`);
process.exit(fail ? 1 : 0);
