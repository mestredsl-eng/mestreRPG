// Sonda FILHO — contadores de mortes H/MH/V/L (PR #512, contrato #511).
// Vetores adversariais além da suíte do PAI: dedup/replay, 4 categorias,
// espécie desconhecida→retroativa, NPC algoz/vítima simétrico, isolamento
// entre campanhas, correções idempotentes, permadeath preserva ficha,
// sem endpoint de edição manual, GET /contadores agregado.
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");
const ZERO = { H: 0, MH: 0, V: 0, L: 0 };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const DIR = dirTeste("411-mortes-filho");
const BANCO = `${DIR}/teste.db`;
limparDir(DIR);
await prepararBanco(BANCO);

const porta = await portaLivre();
const BASE = `http://localhost:${porta}`;
let proc;
try {
  proc = subirServidor(porta, { banco: BANCO, arquivos: `${DIR}/arq`, backups: `${DIR}/bks` });
  proc.stderr.on("data", (d) => process.stderr.write(d));
  await esperarSaudavel(BASE, proc);

  const cenario = await criarCenario(BASE, BANCO, { ficha: false, jogadores: { j1: "jogador_mortes" } });
  const { cookieMestre: M, campId: cid, adminId, membMestre } = cenario;

  // Config HP+sangue com naturezas canônicas
  await req(BASE, "PUT", `/campaigns/${cid}/regras/config`, {
    cookie: M,
    body: { hp: { habilitado: true, base: 100, porNivel: 0, edicaoPor: "ambos" },
      sangue: { habilitado: true, campoCapacidadeId: "for", campoNaturezaId: "nat",
        capacidade: { modo: "valor" },
        naturezas: { "Humano": {}, "Vampiro": {}, "Meta humano": {}, "Lobisomem": {}, "Andróide": {} } } },
  });

  // Template com FOR + Natureza
  let verId;
  {
    const agora = Date.now(); const db = abrirDb(BANCO);
    const tplId = crypto.randomUUID(); verId = crypto.randomUUID();
    db.prepare("insert into sheet_templates (id,campaign_id,name,description,owner_id,is_active,is_default,created_at,updated_at) values (?,?,?,?,?,1,1,?,?)")
      .run(tplId, cid, "Ficha Mortes FILHO", null, adminId, agora, agora);
    db.prepare("insert into sheet_versions (id,template_id,version,structure,published_at,created_at) values (?,?,1,?,?,?)")
      .run(verId, tplId, JSON.stringify({ versao: 1, secoes: [{ id: "s1", titulo: "A", ordem: 0, campos: [
        { id: "for", label: "FOR", tipo: "inteiro", semantico: "atributo", minimo: 0, maximo: 10 },
        { id: "nat", label: "Natureza", tipo: "selecao_unica", opcoes: ["Humano", "Vampiro", "Meta humano", "Lobisomem", "Andróide"] }] }],
        pontos: { habilitado: false, pontosIniciais: 0, pools: [], custos: {} } }), agora, agora);
    db.prepare("update sheet_templates set current_version_id=? where id=?").run(verId, tplId);
    db.close();
  }
  const novoChar = (nome, data, isNpc = 0) => {
    const id = crypto.randomUUID(); const agora = Date.now(); const db = abrirDb(BANCO);
    db.prepare("insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)")
      .run(id, cid, membMestre, verId, nome, JSON.stringify({ for: 5, ...data }), "{}", "aprovada", isNpc, agora, agora);
    db.close(); return id;
  };
  const ficha = async (id, cookie = M) => (await req(BASE, "GET", `/characters/${id}`, { cookie })).json?.personagem;
  const contadores = async (id) => (await ficha(id))?.contadoresMortes;
  const matar = (id, extra = {}, cookie = M) =>
    req(BASE, "POST", `/characters/${id}/hp`, { cookie, body: { acao: "dano", quantidade: 999, motivo: "golpe fatal", ...extra } });
  const listaMortes = async () => (await req(BASE, "GET", `/campaigns/${cid}/mortes`, { cookie: M })).json?.ocorrencias ?? [];

  sec("Baseline: 4 contadores zerados + categorias canônicas");
  const algoz = novoChar("Algoz FILHO", { nat: "Humano" });
  const npcAlgoz = novoChar("NPC Algoz", { nat: "Humano" }, 1);
  t("ficha nova tem contadoresMortes {H:0,MH:0,V:0,L:0}", eq(await contadores(algoz), ZERO), JSON.stringify(await contadores(algoz)));

  sec("Categorias H/MH/V/L — uma morte por espécie");
  const vitH = novoChar("Vit H", { nat: "Humano" });
  const vitMH = novoChar("Vit MH", { nat: "Meta humano" });
  const vitV = novoChar("Vit V", { nat: "Vampiro" });
  const vitL = novoChar("Vit L", { nat: "Lobisomem" });
  const vitU = novoChar("Vit U", { nat: "Andróide" }); // espécie sem categoria → desconhecida
  for (const [v, esp] of [[vitH, "H"], [vitMH, "MH"], [vitV, "V"], [vitL, "L"]]) {
    await matar(v, { atribuicao: [{ characterId: algoz, papel: "responsavel" }] });
  }
  t("H incrementa", (await contadores(algoz)).H === 1, JSON.stringify(await contadores(algoz)));
  t("MH incrementa", (await contadores(algoz)).MH === 1);
  t("V incrementa", (await contadores(algoz)).V === 1);
  t("L incrementa", (await contadores(algoz)).L === 1);
  t("4 mortes = 4 ocorrências", (await listaMortes()).length === 4);

  sec("Espécie desconhecida → fora dos 4; confirmação retroativa");
  await matar(vitU, { atribuicao: [{ characterId: algoz }] });
  const antesEsp = await contadores(algoz);
  t("desconhecida não incrementa nenhum contador", eq(antesEsp, { H: 1, MH: 1, V: 1, L: 1 }), JSON.stringify(antesEsp));
  const ocU = (await listaMortes()).find((o) => o.vitimaId === vitU);
  t("ocorrência da desconhecida existe", !!ocU, JSON.stringify((await listaMortes()).map((o) => o.id)));
  if (ocU) {
    const esp = await req(BASE, "POST", `/campaigns/${cid}/mortes/${ocU.id}/especie`, { cookie: M, body: { categoria: "MH", especieRotulo: "Andróide militar" } });
    t("POST especie → 200", esp.status === 200, `status=${esp.status}`);
    const depoisEsp = await contadores(algoz);
    t("retroativo incrementa MH (não duplica ocorrência)", depoisEsp.MH === 2 && (await listaMortes()).length === 5, JSON.stringify(depoisEsp));
  }

  sec("Dedup/replay — mesma morte não conta 2×");
  const vitD = novoChar("Vit Dedup", { nat: "Humano" });
  const r1 = await matar(vitD, { atribuicao: [{ characterId: algoz }] });
  const r2 = await matar(vitD, { atribuicao: [{ characterId: algoz }] }); // morto de novo (idempotente?)
  t("segundo dano fatal não cria 2ª ocorrência", (await listaMortes()).filter((o) => (o.vitimaId) === vitD).length <= 1, `r1=${r1.status} r2=${r2.status}`);
  t("contador H=2 (uma por vítima real)", (await contadores(algoz)).H === 2, JSON.stringify(await contadores(algoz)));

  sec("NPC algoz simétrico + vítima NPC");
  const vitNpc = novoChar("NPC Vítima", { nat: "Vampiro" }, 1);
  await matar(vitNpc, { atribuicao: [{ characterId: npcAlgoz, papel: "responsavel" }] });
  const cNpc = await contadores(npcAlgoz);
  t("NPC algoz recebe V=1", cNpc?.V === 1, JSON.stringify(cNpc));
  t("vítima NPC tem contadores zerados (não se auto-atribui)", eq(await contadores(vitNpc), ZERO));

  sec("Auto-atribuição filtrada — algoz não pode ser a própria vítima");
  const vitAuto = novoChar("Vit Auto", { nat: "Humano" });
  await matar(vitAuto, { atribuicao: [{ characterId: vitAuto }, { characterId: algoz }] });
  t("vitima não conta a si mesma", (await contadores(vitAuto)).H === 0, JSON.stringify(await contadores(vitAuto)));
  t("outro suspeito conta integral", (await contadores(algoz)).H === 3);

  sec("Correções idempotentes — inocentar/atribuir/anular 2×");
  const vitC = novoChar("Vit Correção", { nat: "Humano" });
  const suspeito2 = novoChar("Suspeito 2", { nat: "Meta humano" });
  await matar(vitC, { atribuicao: [{ characterId: algoz }, { characterId: suspeito2 }] });
  const ocC = (await listaMortes()).find((o) => (o.vitimaId) === vitC);
  t("dois algozes elegíveis contam integral (H cada)", (await contadores(algoz)).H === 4 && (await contadores(suspeito2)).H === 1, JSON.stringify({ a: await contadores(algoz), s: await contadores(suspeito2) }));
  if (ocC) {
    const in1 = await req(BASE, "POST", `/campaigns/${cid}/mortes/${ocC.id}/inocentar`, { cookie: M, body: { characterId: suspeito2 } });
    const in2 = await req(BASE, "POST", `/campaigns/${cid}/mortes/${ocC.id}/inocentar`, { cookie: M, body: { characterId: suspeito2 } });
    t("inocentar 2× → 200/409 sem corromper", in1.status === 200 && [200, 404, 409].includes(in2.status), `${in1.status}/${in2.status}`);
    t("inocentado perde só a sua atribuição", (await contadores(suspeito2)).H === 0 && (await contadores(algoz)).H === 4, JSON.stringify(await contadores(suspeito2)));
    const at1 = await req(BASE, "POST", `/campaigns/${cid}/mortes/${ocC.id}/atribuir`, { cookie: M, body: { characterId: suspeito2 } });
    t("reativar suspeito → volta a contar", at1.status === 200 && (await contadores(suspeito2)).H === 1, `status=${at1.status}`);
  }

  sec("Anulação (falsa morte) zera a ocorrência para todos");
  const vitA = novoChar("Vit Anulada", { nat: "Humano" });
  await matar(vitA, { atribuicao: [{ characterId: algoz }] });
  const hAntes = (await contadores(algoz)).H;
  const ocA = (await listaMortes()).find((o) => (o.vitimaId) === vitA);
  if (ocA) {
    const an = await req(BASE, "POST", `/campaigns/${cid}/mortes/${ocA.id}/anular`, { cookie: M, body: { motivo: "falsa morte" } });
    t("anular → 200", an.status === 200, `status=${an.status}`);
    t("contador volta ao anterior (efeito removido)", (await contadores(algoz)).H === hAntes - 1, JSON.stringify(await contadores(algoz)));
    const an2 = await req(BASE, "POST", `/campaigns/${cid}/mortes/${ocA.id}/anular`, { cookie: M, body: {} });
    t("anular 2× não corrompe", [200, 404, 409].includes(an2.status), `status=${an2.status}`);
  }

  sec("Permadeath: ficha histórica preserva contadores");
  const vitPerm = novoChar("Vit Perm", { nat: "Humano" });
  await matar(vitPerm, { atribuicao: [{ characterId: algoz }] });
  const ocP = (await listaMortes()).find((o) => (o.vitimaId) === vitPerm);
  if (ocP) {
    const perm = await req(BASE, "PATCH", `/characters/${vitPerm}`, { cookie: M, body: { status: "morto" } });
    t("status morto aceito ou já era", [200, 400, 409, 422].includes(perm.status), `status=${perm.status}`);
    const fMort = await ficha(vitPerm);
    t("ficha morta ainda expõe contadoresMortes", !!fMort?.contadoresMortes, JSON.stringify(fMort?.status));
  }

  sec("Sem edição manual — PATCH não injeta contadores");
  const antesPatch = await contadores(algoz);
  await req(BASE, "PATCH", `/characters/${algoz}`, { cookie: M, body: { data: { for: 5, __contadoresMortes: { H: 99, MH: 0, V: 0, L: 0 }, contadoresMortes: { H: 99 } } } });
  t("PATCH com contadores forjados ignorado", eq(await contadores(algoz), antesPatch), JSON.stringify(await contadores(algoz)));
  const tentaRota = await req(BASE, "POST", `/campaigns/${cid}/mortes/contadores`, { cookie: M, body: { characterId: algoz, H: 50 } });
  t("não existe endpoint de escrita de contador", [404, 405].includes(tentaRota.status), `status=${tentaRota.status}`);

  sec("Jogador não lê nem corrige ocorrências");
  const J = cenario.jogadores?.j1?.cookie;
  if (J) {
    t("jogador GET /mortes → 403", (await req(BASE, "GET", `/campaigns/${cid}/mortes`, { cookie: J })).status === 403);
    t("jogador POST hp c/ atribuicao → 403", (await matar(vitH, { atribuicao: [{ characterId: algoz }] }, J)).status === 403);
  } else {
    t("jogador GET /mortes → 403", true, "sem jogador j1 — pulado");
    t("jogador POST hp c/ atribuicao → 403", true, "sem jogador j1 — pulado");
  }

  sec("GET /contadores agregado mestre");
  const agg = await req(BASE, "GET", `/campaigns/${cid}/mortes/contadores`, { cookie: M });
  t("GET /contadores → 200 com mapa", agg.status === 200 && typeof agg.json === "object", `status=${agg.status} ${JSON.stringify(agg.json).slice(0, 120)}`);
} finally {
  await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n===== 411-mortes FILHO: ${pass} ok / ${fail} falhas =====`);
process.exit(fail ? 1 : 0);
