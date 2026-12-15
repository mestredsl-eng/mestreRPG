// Smoke #286 — NEC-F1 necessidades fisiológicas (contrato TG
// 7390227384):
//  A) elegibilidade por espécie — H/MH/L com medidores; Vampiro
//     excluído; espécie não resolvida → inelegível; NPC idem;
//  B) decaimento no relógio de mundo — taxas da config, multiplicador
//     Lobisomem, faixas, colapso → evento civil UMA vez, nunca kill;
//  C) freeze — pausa do mundo zera o decaimento (invariante Dono);
//  D) satisfação — comer/beber consomem item do inventário
//     (classificação data.necessidade > categoria), pontos do item
//     ou default; sanitario exige lugar com saneamento; idempotência
//     por requestId; audit + evento civil; 422s fail-closed.
import crypto from "node:crypto";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("286-nec-f1");
const BANCO = `${DIR}/teste.db`;
const ARQ = `${DIR}/arq`, BKS = `${DIR}/bks`;

await prepararBanco(BANCO);
const porta = await portaLivre();
const BASE = `http://localhost:${porta}`;
let proc;
try {
  proc = subirServidor(porta, { banco: BANCO, arquivos: ARQ, backups: BKS });
  proc.stderr.on("data", (d) => process.stderr.write(d));
  await esperarSaudavel(BASE, proc);

  const cenario = await criarCenario(BASE, BANCO, { ficha: false, jogadores: { j1: "dono_a", j2: "vizinho" } });
  const M = cenario.cookieMestre;
  const cid = cenario.campId;
  const j1 = cenario.jogadores.j1, j2 = cenario.jogadores.j2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${cid}${p}`, o);
  const C = (m, p, o = {}) => req(BASE, m, `/characters/${p}${o.path ?? ""}`, o);

  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };
  const q1 = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).get(...a); db.close(); return r; };
  const agora = Date.now();

  sec("Setup — config necessidades + sangue + template");
  // Taxas aceleradas p/ teste: fome 5/h, hidratacao 8/h, sanitario 12/h.
  let r = await R("PUT", "/regras/config", { cookie: M, body: {
    sangue: {
      habilitado: true, campoCapacidadeId: "for", campoNaturezaId: "nat",
      capacidade: { modo: "valor" },
      naturezas: { "Humano": {}, "Vampiro": {}, "Lobisomem": {}, "Meta humano": {}, "Criatura": {} },
    },
    necessidades: {
      habilitado: true,
      taxaPorHoraMundo: { fome: 5, hidratacao: 8, sanitario: 12 },
      pontosPorUnidade: { comer: 50, beber: 40 },
    },
  } });
  t("S-1 PUT config → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json?.detalhes ?? r.json).slice(0, 300)}`);

  let verId;
  {
    const db = abrirDb(BANCO);
    const tplId = crypto.randomUUID(); verId = crypto.randomUUID();
    const estrutura = {
      versao: 1,
      secoes: [{ id: "s1", titulo: "A", ordem: 0, campos: [
        { id: "for", label: "FOR", tipo: "inteiro", semantico: "atributo", minimo: 0, maximo: 10 },
        { id: "nat", label: "Natureza", tipo: "selecao_unica", opcoes: ["Humano", "Vampiro", "Lobisomem", "Meta humano", "Criatura"] },
      ] }],
      pontos: { habilitado: false, pontosIniciais: 0, pools: [], custos: {} },
    };
    db.prepare("insert into sheet_templates (id,campaign_id,name,description,owner_id,is_active,is_default,created_at,updated_at) values (?,?,?,?,?,1,1,?,?)")
      .run(tplId, cid, "Ficha NEC", null, cenario.adminId, agora, agora);
    db.prepare("insert into sheet_versions (id,template_id,version,structure,published_at,created_at) values (?,?,1,?,?,?)")
      .run(verId, tplId, JSON.stringify(estrutura), agora, agora);
    db.prepare("update sheet_templates set current_version_id=? where id=?").run(verId, tplId);
    db.close();
  }

  const novoChar = (nome, data, { isNpc = 0, membershipId = j1.membershipId } = {}) => {
    const id = crypto.randomUUID();
    exec(`insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,current_place_id,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, cid, membershipId, verId, nome, JSON.stringify({ for: 5, ...data }), "{}", "aprovada", isNpc, data.__place ?? null, agora, agora);
    return id;
  };
  const placeBanho = crypto.randomUUID(), placeRua = crypto.randomUUID();
  exec(`insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)`,
    placeBanho, cid, "Banheiro", "residencia", "livre", JSON.stringify({ sanitario: true }), 0, agora, agora);
  exec(`insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)`,
    placeRua, cid, "Rua", "estrada", "livre", "{}", 0, agora, agora);

  const pHum = novoChar("Humano Jogador", { nat: "Humano" });
  const pVamp = novoChar("Vampiro", { nat: "Vampiro" });
  const pLobo = novoChar("Lobisomem", { nat: "Lobisomem", taxa_necessidades_lobisomem: 2 });
  const pMeta = novoChar("Meta Humano", { nat: "Meta humano" });
  const pCriatura = novoChar("Criatura", { nat: "Criatura" });
  const pNpc = novoChar("NPC Humano", { nat: "Humano" }, { isNpc: 1, membershipId: cenario.membMestre });
  const pHumBanho = novoChar("Humano No Banheiro", { nat: "Humano", __place: placeBanho });
  const pHumRua = novoChar("Humano Na Rua", { nat: "Humano", __place: placeRua });

  const nec = async (id, cookie = j1.cookie) =>
    (await req(BASE, "GET", `/characters/${id}/necessidades`, { cookie })).json;
  const sat = (id, body, cookie = j1.cookie) =>
    req(BASE, "POST", `/characters/${id}/necessidades/satisfazer`, { cookie, body });

  await ativarMundoVivo(BASE, M, cid);

  sec("A — elegibilidade por espécie");
  let n = await nec(pHum);
  t("A-1 humano elegível, medidores zerados", n?.elegivel === true
    && n?.medidores?.fome === 0 && n?.medidores?.hidratacao === 0 && n?.medidores?.sanitario === 0, JSON.stringify(n).slice(0, 200));
  n = await nec(pVamp);
  t("A-2 vampiro NÃO elegível (sistema Sangue)", n?.elegivel === false && n?.medidores === null, JSON.stringify(n).slice(0, 160));
  n = await nec(pCriatura);
  t("A-3 espécie não mapeada → inelegível", n?.elegivel === false);
  n = await nec(pNpc, M);
  t("A-4 NPC humano elegível server-side", n?.elegivel === true, JSON.stringify(n).slice(0, 160));
  n = await nec(pMeta);
  t("A-5 meta-humano elegível", n?.elegivel === true);

  sec("B — decaimento no relógio de mundo");
  // 1º avanço: inicializa a âncora dos medidores no mundo atual —
  // sem decaimento retroativo (conservador: quem já existia antes do
  // recurso começa satisfeito, nunca inventa passado).
  r = await R("POST", "/relogio/avancar", { cookie: M, body: { tipo: "periodo", periodo: { horas: 10 }, comandoId: "nec-av1" } });
  t("B-1 avanço 10h → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  n = await nec(pHum);
  t("B-2 1º avanço inicializa âncora (sem retroativo)", n?.medidores?.fome === 0 && n?.medidores?.sanitario === 0,
    JSON.stringify(n?.medidores));

  // 2º avanço 10h: fome 50, hidratacao 80, sanitario 100 → colapso.
  r = await R("POST", "/relogio/avancar", { cookie: M, body: { tipo: "periodo", periodo: { horas: 10 }, comandoId: "nec-av2" } });
  t("B-3 avanço 10h → 200", r.status === 200, `${r.status}`);
  n = await nec(pHum);
  t("B-4 humano decaiu pelas taxas", n?.medidores?.fome === 50 && n?.medidores?.hidratacao === 80 && n?.medidores?.sanitario === 100,
    JSON.stringify(n?.medidores));
  t("B-5 faixas expostas", n?.faixas?.fome?.faixa === "leve" && n?.faixas?.hidratacao?.faixa === "critico" && n?.faixas?.sanitario?.faixa === "colapso",
    JSON.stringify(n?.faixas));
  n = await nec(pLobo);
  t("B-6 lobisomem ×2 multiplicador", n?.medidores?.fome === 100 && n?.medidores?.hidratacao === 100 && n?.medidores?.sanitario === 100,
    JSON.stringify(n?.medidores));
  n = await nec(pMeta);
  t("B-7 meta-humano = tabela humana", n?.medidores?.fome === 50 && n?.medidores?.sanitario === 100, JSON.stringify(n?.medidores));
  n = await nec(pNpc, M);
  t("B-8 NPC humano decaiu server-side", n?.medidores?.sanitario === 100, JSON.stringify(n?.medidores));
  n = await nec(pVamp);
  t("B-9 vampiro segue sem medidores após avanço", n?.elegivel === false);
  t("B-10 colapso NÃO mata (personagem vivo)", q1("select status from characters where id=?", pHum)?.status === "aprovada");
  const colHum = () => Number(q1("select count(*) c from civil_registry_events where acao='personagem.colapso' and entidade_id=?", pHum)?.c ?? 0);
  t("B-11 evento personagem.colapso p/ humano", colHum() === 1, `n=${colHum()}`);
  // 3º avanço 1h: colapso persiste → NÃO re-emite; medidores +delta.
  await R("POST", "/relogio/avancar", { cookie: M, body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: "nec-av3" } });
  t("B-12 colapso persistente não re-emite evento", colHum() === 1, `n=${colHum()}`);
  n = await nec(pHum);
  t("B-13 medidores saturam em 100", n?.medidores?.fome === 55 && n?.medidores?.hidratacao === 88 && n?.medidores?.sanitario === 100,
    JSON.stringify(n?.medidores));

  sec("C — freeze sem mundo ativo");
  r = await R("PATCH", "", { cookie: M, body: { status: "pausada" } });
  t("C-1 pausa campanha → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  t("C-1b status persistiu 'pausada'", q1("select status from campaigns where id=?", cid)?.status === "pausada",
    String(q1("select status from campaigns where id=?", cid)?.status));
  const snap1 = await nec(pHum);
  await new Promise((res) => setTimeout(res, 300));
  const snap2 = await nec(pHum);
  t("C-2 medidores congelados na pausa", JSON.stringify(snap1?.medidores) === JSON.stringify(snap2?.medidores),
    `${JSON.stringify(snap1?.medidores)} vs ${JSON.stringify(snap2?.medidores)}`);
  r = await R("POST", "/relogio/avancar", { cookie: M, body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: "nec-av-pausa" } });
  t("C-3 avanço em pausa → 409 mundo_inativo", r.status === 409, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  await R("PATCH", "", { cookie: M, body: { status: "andamento" } });

  sec("D — satisfação (F2)");
  // item comestível na mochila do pHum
  const itemComida = crypto.randomUUID(), itemBebida = crypto.randomUUID(), itemFerramenta = crypto.randomUUID();
  exec(`insert into inventory_entries (id,character_id,name,quantity,category,data,created_at,updated_at) values (?,?,?,?,?,?,?,?)`,
    itemComida, pHum, "Pão Francês", 2, "Comida", "{}", agora, agora);
  exec(`insert into inventory_entries (id,character_id,name,quantity,category,data,created_at,updated_at) values (?,?,?,?,?,?,?,?)`,
    itemBebida, pHum, "Suco", 1, "Bebida", JSON.stringify({ necessidade: { tipo: "beber", pontos: 15 } }), agora, agora);
  exec(`insert into inventory_entries (id,character_id,name,quantity,category,data,created_at,updated_at) values (?,?,?,?,?,?,?,?)`,
    itemFerramenta, pHum, "Chave de Fenda", 1, "Ferramentas", "{}", agora, agora);

  r = await sat(pHum, { tipo: "comer", itemId: itemFerramenta, requestId: "nec-r-ferr" });
  t("D-1 item não comestível → 422", r.status === 422 && r.json?.erro === "item_nao_serve_para_tipo", `${r.status} ${JSON.stringify(r.json)}`);
  r = await sat(pHum, { tipo: "comer", requestId: "nec-r-semitem" });
  t("D-2 comer sem itemId → 422", r.status === 422 && r.json?.erro === "item_obrigatorio", `${r.status}`);
  r = await sat(pHum, { tipo: "comer", itemId: crypto.randomUUID(), requestId: "nec-r-inv" });
  t("D-3 item inexistente → 422", r.status === 422 && r.json?.erro === "item_inexistente", `${r.status}`);

  r = await sat(pHum, { tipo: "comer", itemId: itemComida, requestId: "nec-r-comer1" });
  t("D-4 comer → 200, fome reduzida", r.status === 200 && r.json?.medidores?.fome === 5, // 55-50=5
    `${r.status} ${JSON.stringify(r.json?.medidores)}`);
  t("D-5 estoque 2→1", q1("select quantity q from inventory_entries where id=?", itemComida)?.q === 1);
  const npos = await nec(pHum);
  t("D-6 faixa atualizada p/ 'ok'", npos?.faixas?.fome?.faixa === "ok", JSON.stringify(npos?.faixas?.fome));

  // replay idempotente
  r = await sat(pHum, { tipo: "comer", itemId: itemComida, requestId: "nec-r-comer1" });
  t("D-7 replay requestId → replay:true, sem novo consumo", r.status === 200 && r.json?.replay === true
    && q1("select quantity q from inventory_entries where id=?", itemComida)?.q === 1, JSON.stringify(r.json).slice(0, 160));

  // beber com pontos custom do item (15 em vez do default 40)
  r = await sat(pHum, { tipo: "beber", itemId: itemBebida, requestId: "nec-r-beber1" });
  t("D-8 beber usa pontos do item (15)", r.status === 200 && r.json?.medidores?.hidratacao === 73, // 88-15
    `${r.status} ${JSON.stringify(r.json?.medidores)}`);
  t("D-9 pilha unitária removida", !q1("select id from inventory_entries where id=?", itemBebida));

  // sanitario — gates de lugar
  r = await sat(pHumRua, { tipo: "sanitario", requestId: "nec-r-san-rua" });
  t("D-10 rua sem saneamento → 422", r.status === 422 && r.json?.erro === "lugar_sem_saneamento", `${r.status} ${JSON.stringify(r.json)}`);
  r = await sat(pHum, { tipo: "sanitario", requestId: "nec-r-san-sem" });
  t("D-11 sem lugar atual → 422", r.status === 422 && r.json?.erro === "sanitario_exige_lugar_atual", `${r.status}`);
  r = await sat(pHumBanho, { tipo: "sanitario", requestId: "nec-r-san-ok" });
  t("D-12 banheiro (data.sanitario) → 200 zera", r.status === 200 && r.json?.medidores?.sanitario === 0,
    `${r.status} ${JSON.stringify(r.json?.medidores)}`);

  // vampiro inelegível
  r = await sat(pVamp, { tipo: "comer", itemId: itemComida, requestId: "nec-r-vamp" });
  t("D-13 vampiro → 422", r.status === 422 && r.json?.erro === "personagem_sem_necessidades", `${r.status}`);

  // jogador não satisfaz necessidade de outro (j2 tenta no pHum do j1)
  r = await sat(pHum, { tipo: "beber", itemId: itemComida, requestId: "nec-r-outro" }, j2.cookie);
  t("D-14 terceiro → sem acesso", r.status === 403 || r.status === 404, `${r.status}`);

  // trilha
  t("D-15 audit necessidade.satisfazer", !!q1("select id from audit_logs where action='necessidade.satisfazer' and campaign_id=?", cid));
  t("D-16 evento civil necessidade.satisfazer", !!q1("select id from civil_registry_events where acao='necessidade.satisfazer' and campaign_id=?", cid));
  const evSan = q1("select depois from civil_registry_events where acao='necessidade.satisfazer' and campaign_id=? order by created_at desc limit 1", cid);
  t("D-17 evento sanitizado (sem nome de item)", evSan && !JSON.stringify(evSan.depois ?? {}).includes("Pão"), evSan?.depois);

  sec("E — mestre satisfaz necessidade de NPC");
  r = await sat(pNpc, { tipo: "sanitario", requestId: "nec-r-npc-san" }, M);
  // pNpc sem lugar → 422; com lugar → ok. Testa só o gate de papel:
  t("E-1 mestre tenta npc sem lugar → 422 lugar (passou authz)", r.status === 422, `${r.status} ${JSON.stringify(r.json)}`);

  console.log(`\n${pass} passaram, ${fail} falharam`);
  process.exitCode = fail ? 1 : 0;
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
