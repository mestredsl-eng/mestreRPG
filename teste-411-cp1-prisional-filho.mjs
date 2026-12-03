// TDD FILHO — C-P1 PRISIONAL (#411, contratos-I TG 7361594371)
// Realinhada à superfície real da PR #490: /prisional/custodias
// (+/:id, /:id/progredir|soltar|fugir), snake_case.
//
// Pinado: custódia mestre-only (V1 flag manual); unidade validada
// (data.unidade_prisional ou nome/tipo 'pris') senão 422
// unidade_prisional_invalida; status inicial preventiva|condenado
// (progredido só via verbo); personagem_ja_detido 409; legal_case
// inexistente 422; characters.data.custodia ponte leve sincronizada;
// relógio: dia de mundo → faltam_dias-- (dias_contados âncora
// idempotente), faltam=0 ou fim_previsto → soltura automática +
// evento prisao.liberacao fail-soft; fuga só flag mestre; eventos
// prisao.* públicos sanitizados; requestId+payloadHash.
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " =");

const DIR = dirTeste("411-cp1-prisional-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;

let proc;
try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, { jogadores: { jogador1: "cp1_j1", jogador2: "cp1_j2", jogador3: "cp1_j3" } });
  const { campId, cookieMestre } = c;
  const j1 = c.jogadores.jogador1, j2 = c.jogadores.jogador2, j3 = c.jogadores.jogador3;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, cookieMestre, campId);

  const q1 = (sql, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(sql).get(...a); db.close(); return r; };
  const dbW = () => abrirDb(BANCO);
  const temTabela = (tb) => q1("select count(*) c from sqlite_master where type='table' and name=?", tb)?.c > 0;
  const custDb = (id) => temTabela("prison_records") ? q1("select * from prison_records where id=?", id) : null;

  sec("setup C-P1: unidade prisional + lugar comum + detidos");
  let r = await R("POST", "/lugares", { cookie: cookieMestre, body: { nome: "Penitenciaria CP1", tipo: "predio" } });
  const unid = r.json?.lugar?.id ?? r.json?.place?.id ?? r.json?.id;
  {
    const db = dbW();
    db.prepare("update world_places set data=json_set(coalesce(data,'{}'),'$.unidade_prisional',json('true')) where id=?").run(unid);
    db.close();
  }
  r = await R("POST", "/lugares", { cookie: cookieMestre, body: { nome: "Casa CP1", tipo: "predio" } });
  const casa = r.json?.lugar?.id ?? r.json?.place?.id ?? r.json?.id;
  const charDetido = c.novoPersonagem(j1.membershipId, "Detido CP1");
  const charPreventiva = c.novoPersonagem(j2.membershipId, "Preventiva CP1");
  const charFuga = c.novoPersonagem(j3.membershipId, "Fuga CP1");
  const relogio = await R("GET", "/relogio", { cookie: cookieMestre });
  const mundo0 = relogio.json?.mundoAgora ?? 0;
  const DIA = 24 * 3600 * 1000;
  t("setup completo", !!unid && !!casa && !!charDetido, `unid=${unid}`);

  const novaCustodia = (body, cookie = cookieMestre) => R("POST", "/prisional/custodias", { cookie, body });
  const verbo = (id, v, cookie = cookieMestre, body = {}) => R("POST", `/prisional/custodias/${id}/${v}`, { cookie, body });

  sec("CP1-1. criação — authz, validações, idempotência");
  r = await novaCustodia({ character_id: charDetido, unidade_place_id: unid, requestId: "cp1-cus-001" }, j1.cookie);
  t("jogador cria custódia → 403", r.status === 403, `${r.status}`);
  r = await novaCustodia({ character_id: charDetido, unidade_place_id: unid, requestId: "cp1-cus-001" });
  t("mestre cria → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const cus1 = r.json?.custodia;
  t("status default preventiva", cus1?.status === "preventiva", String(cus1?.status));
  r = await novaCustodia({ character_id: charDetido, unidade_place_id: unid, requestId: "cp1-cus-001" });
  t("replay requestId → mesmo id", r.status === 200 && r.json?.custodia?.id === cus1?.id, `${r.status}`);
  r = await novaCustodia({ character_id: charDetido, unidade_place_id: casa, requestId: "cp1-cus-001" });
  t("requestId divergente → 409", r.status === 409, `${r.status}`);
  r = await novaCustodia({ character_id: charDetido, unidade_place_id: casa, requestId: "cp1-cus-002" });
  t("unidade comum → 422 unidade_prisional_invalida", r.status === 422 && JSON.stringify(r.json).includes("unidade_prisional_invalida"), `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  r = await novaCustodia({ character_id: charDetido, unidade_place_id: "place-fake", requestId: "cp1-cus-003" });
  t("unidade inexistente → 4xx", r.status >= 400, `${r.status}`);
  r = await novaCustodia({ character_id: charDetido, unidade_place_id: unid, legal_case_id: "lc-fake", requestId: "cp1-cus-004" });
  t("legal_case inexistente → 422", r.status === 422, `${r.status}`);
  r = await novaCustodia({ character_id: charDetido, unidade_place_id: unid, status: "progredido", requestId: "cp1-cus-005" });
  t("status progredido no create → 400", r.status === 400, `${r.status}`);
  r = await novaCustodia({ character_id: charDetido, unidade_place_id: unid, requestId: "cp1-cus-006" });
  t("personagem já detido → 409", r.status === 409, `${r.status}`);
  // GET lista pública (jogador vê, sem data interna)
  r = await R("GET", "/prisional/custodias", { cookie: j2.cookie });
  t("jogador lista custodias → 200", r.status === 200 && JSON.stringify(r.json).includes(cus1?.id ?? ""), `${r.status}`);

  sec("CP1-2. verbos — transições, ponte custodia, fuga");
  r = await verbo(cus1.id, "progredir", j1.cookie, { faltam_dias: 30 });
  t("jogador progride → 403", r.status === 403, `${r.status}`);
  r = await verbo(cus1.id, "verbo_x");
  t("verbo inexistente → 404", r.status === 404, `${r.status}`);
  r = await verbo(cus1.id, "progredir", cookieMestre, { faltam_dias: 30 });
  t("progredir → progredido + faltam_dias", r.status === 200 && r.json?.custodia?.status === "progredido" && r.json?.custodia?.faltamDias === 30, `${r.status} ${JSON.stringify(r.json?.custodia).slice(0, 200)}`);
  const dCus = JSON.parse(custDb(cus1.id)?.data ?? "{}");
  t("data registra contagem de progressao", typeof dCus.contagem_inicio_mundo_ms === "number", JSON.stringify(dCus).slice(0, 160));
  // ponte characters.data.custodia
  const chDb = q1("select data from characters where id=?", charDetido);
  const chData = JSON.parse(chDb?.data ?? "{}");
  t("characters.data.custodia sincronizada", chData.custodia?.status === "progredido" || chData.custodia === "progredido" || JSON.stringify(chData.custodia ?? "").includes("progredido"), JSON.stringify(chData.custodia).slice(0, 120));
  // soltar manual
  r = await verbo(cus1.id, "soltar", cookieMestre, { motivo: "progressão" });
  t("soltar → solto", r.status === 200 && r.json?.custodia?.status === "solto", `${r.status} ${r.json?.custodia?.status}`);
  const chDb2 = JSON.parse(q1("select data from characters where id=?", charDetido)?.data ?? "{}");
  t("custodia ponte liberada após soltar", !JSON.stringify(chDb2.custodia ?? "").includes("progredido"), JSON.stringify(chDb2.custodia ?? null).slice(0, 120));
  // nova custódia p/ fuga
  r = await novaCustodia({ character_id: charFuga, unidade_place_id: unid, requestId: "cp1-cus-007" });
  const cusFuga = r.json?.custodia;
  r = await verbo(cusFuga.id, "fugir", cookieMestre, { motivo: "evasão" });
  t("fugir → status fuga", r.status === 200 && r.json?.custodia?.status === "fuga", `${r.status} ${r.json?.custodia?.status}`);
  // transição inválida: solto não aceita verbo
  r = await verbo(cus1.id, "progredir", cookieMestre, {});
  t("verbo em solto → 409", r.status === 409, `${r.status}`);

  sec("CP1-3. relógio — faltam_dias, soltura automática, eventos");
  // custódia condenado com faltam_dias=1 → 1 dia mundo → solto
  r = await novaCustodia({ character_id: charPreventiva, unidade_place_id: unid, status: "condenado", faltam_dias: 1, inicio_mundo_ms: mundo0, requestId: "cp1-cus-008" });
  const cusRel = r.json?.custodia;
  t("condenado c/ faltam_dias=1 → 201", r.status === 201, `${r.status}`);
  const avancar = (horas, cmd) => R("POST", "/relogio/avancar", { cookie: cookieMestre, body: { tipo: "periodo", periodo: { horas }, comandoId: cmd } });
  await avancar(25, "cp1-av-25h");
  const rel1 = custDb(cusRel.id);
  const dadosRel = JSON.parse(rel1?.data ?? "{}");
  t("relógio decresce faltam_dias (âncora idempotente)", rel1?.status === "solto" || (typeof dadosRel.dias_contados === "number" && dadosRel.dias_contados >= 1), `st=${rel1?.status} dias=${dadosRel.dias_contados} faltam=${rel1?.faltam_dias}`);
  // custódia com fim_previsto próximo → soltura automática
  r = await novaCustodia({ character_id: c.novoPersonagem(j2.membershipId, "Prev CP1"), unidade_place_id: unid, inicio_mundo_ms: mundo0, fim_previsto_mundo_ms: mundo0 + 3600000, requestId: "cp1-cus-009" });
  const cusFim = r.json?.custodia;
  if (cusFim?.id) {
    await avancar(2, "cp1-av-2h");
    const stFim = custDb(cusFim.id)?.status;
    t("fim_previsto atingido → soltura automática", stFim === "solto", `st=${stFim}`);
  } else {
    t("custódia fim_previsto criada", false, JSON.stringify(r.json).slice(0, 140));
  }
  if (temTabela("civil_registry_events")) {
    const ev = q1("select count(*) c from civil_registry_events where campaign_id=? and acao like 'prisao.%'", campId)?.c ?? 0;
    t("eventos prisao.* emitidos", ev >= 3, `n=${ev}`);
  }

} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\nRESULTADO: ${pass} ok / ${fail} falhas`);
process.exit(fail ? 1 : 0);
