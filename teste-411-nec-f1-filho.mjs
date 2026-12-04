// Sonda FILHO — NEC-F1 necessidades fisiológicas (PR #515).
// Vetores: teto 100, zero compensação offline (mundo pausado), elegibilidade
// por espécie, satisfazer auditado, permissão (jogador não satisfaz alheio),
// urgência persiste em characters.data.
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, x = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, x); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-nec-f1-filho");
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

  const cenario = await criarCenario(BASE, BANCO, { ficha: false, jogadores: { j1: "dono_a", j2: "vizinho" } });
  const M = cenario.cookieMestre, cid = cenario.campId;
  const j1 = cenario.jogadores.j1, j2 = cenario.jogadores.j2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${cid}${p}`, o);
  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };
  const agora = Date.now();

  const cfg = await R("PUT", "/regras/config", { cookie: M, body: {
    sangue: { habilitado: true, campoCapacidadeId: "for", campoNaturezaId: "nat",
      capacidade: { modo: "valor" },
      naturezas: { "Humano": {}, "Vampiro": {}, "Lobisomem": {}, "Meta humano": {}, "Criatura": {} } },
    necessidades: { habilitado: true,
      taxaPorHoraMundo: { fome: 5, hidratacao: 8, sanitario: 12 },
      pontosPorUnidade: { comer: 50, beber: 40 } },
  } });
  t("PUT config → 200", cfg.status === 200, `${cfg.status} ${JSON.stringify(cfg.json).slice(0,200)}`);

  let verId;
  {
    const db = abrirDb(BANCO);
    const tplId = crypto.randomUUID(); verId = crypto.randomUUID();
    db.prepare("insert into sheet_templates (id,campaign_id,name,description,owner_id,is_active,is_default,created_at,updated_at) values (?,?,?,?,?,1,1,?,?)")
      .run(tplId, cid, "Ficha NEC FILHO", null, cenario.adminId, agora, agora);
    db.prepare("insert into sheet_versions (id,template_id,version,structure,published_at,created_at) values (?,?,1,?,?,?)")
      .run(verId, tplId, JSON.stringify({ versao: 1, secoes: [{ id: "s1", titulo: "A", ordem: 0, campos: [
        { id: "for", label: "FOR", tipo: "inteiro", semantico: "atributo", minimo: 0, maximo: 10 },
        { id: "nat", label: "Natureza", tipo: "selecao_unica", opcoes: ["Humano", "Vampiro", "Lobisomem", "Meta humano", "Criatura"] }] }],
        pontos: { habilitado: false, pontosIniciais: 0, pools: [], custos: {} } }), agora, agora);
    db.prepare("update sheet_templates set current_version_id=? where id=?").run(verId, tplId);
    db.close();
  }
  const novoChar = (nome, data, isNpc = 0, membershipId = j1.membershipId) => {
    const id = crypto.randomUUID();
    exec(`insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)`,
      id, cid, membershipId, verId, nome, JSON.stringify({ for: 5, ...data }), "{}", "aprovada", isNpc, agora, agora);
    return id;
  };
  const pHum = novoChar("Humano F", { nat: "Humano" });
  const pHum2 = novoChar("Humano G", { nat: "Humano" }, 0, j2.membershipId);
  const pVamp = novoChar("Vampiro F", { nat: "Vampiro" });

  const itemComida = crypto.randomUUID(), itemComida2 = crypto.randomUUID();
  exec(`insert into inventory_entries (id,character_id,name,quantity,category,data,created_at,updated_at) values (?,?,?,?,?,?,?,?)`,
    itemComida, pHum, "Pão FILHO", 5, "Comida", "{}", agora, agora);
  exec(`insert into inventory_entries (id,character_id,name,quantity,category,data,created_at,updated_at) values (?,?,?,?,?,?,?,?)`,
    itemComida2, pHum2, "Pão FILHO 2", 5, "Comida", "{}", agora, agora);

  const nec = async (id, cookie = j1.cookie) =>
    (await req(BASE, "GET", `/characters/${id}/necessidades`, { cookie })).json;
  const sat = (id, body, cookie = j1.cookie) =>
    req(BASE, "POST", `/characters/${id}/necessidades/satisfazer`, { cookie, body });

  sec("Ativação do mundo + decaimento");
  await ativarMundoVivo(BASE, M, cid);
  // 1º avanço só ancora os medidores (sem retroativo) — decaimento vem do 2º
  let av = await R("POST", "/relogio/avancar", { cookie: M, body: { tipo: "periodo", periodo: { horas: 10 }, comandoId: "filho-nec-1" } });
  t("avançar relógio 10h → 200", av.status === 200, `status=${av.status} ${JSON.stringify(av.json).slice(0, 120)}`);
  await R("POST", "/relogio/avancar", { cookie: M, body: { tipo: "periodo", periodo: { horas: 10 }, comandoId: "filho-nec-0" } });
  let n = await nec(pHum);
  t("elegível após ativação", n?.elegivel === true, JSON.stringify(n).slice(0, 160));
  const proj = n?.medidores ?? {};
  t("fome decaiu no 2º avanço", (proj.fome ?? -1) > 0, JSON.stringify(proj).slice(0, 160));

  sec("Teto 100 — decaimento nunca excede");
  for (let i = 0; i < 8; i++) {
    await R("POST", "/relogio/avancar", { cookie: M, body: { tipo: "periodo", periodo: { horas: 10 }, comandoId: `filho-nec-cap-${i}` } });
  }
  n = await nec(pHum);
  const vals = [n?.medidores?.fome, n?.medidores?.hidratacao, n?.medidores?.sanitario];
  t("todas as urgências ≤ 100", vals.every((v) => typeof v === "number" && v <= 100), JSON.stringify(n).slice(0, 200));

  sec("Satisfazer reduz urgência + audit");
  const antesSat = await nec(pHum);
  const uAntes = antesSat?.medidores?.fome ?? 0;
  const s1 = await sat(pHum, { tipo: "comer", itemId: itemComida, requestId: "filho-sat-1" });
  t("satisfazer comer → 200", s1.status === 200, `status=${s1.status} ${JSON.stringify(s1.json).slice(0, 140)}`);
  const depoisSat = await nec(pHum);
  const uDepois = depoisSat?.medidores?.fome ?? 0;
  t("fome reduziu após comer", uDepois < uAntes, `${uAntes}→${uDepois}`);
  const aud = (() => { const db = abrirDb(BANCO); const r = db.prepare("select count(*) n from audit_logs where action='necessidade.satisfazer' and campaign_id=?").get(cid); db.close(); return r.n; })();
  t("audit necessidade.satisfazer registrado", aud >= 1, `n=${aud}`);

  sec("Permissão — jogador não satisfaz alheio");
  const neg = await sat(pHum, { tipo: "comer", itemId: itemComida, requestId: "filho-sat-neg" }, j2.cookie);
  t("jogador satisfaz necessidade de outro → 403", neg.status === 403, `status=${neg.status}`);
  const okProprio = await sat(pHum2, { tipo: "comer", itemId: itemComida2, requestId: "filho-sat-ok" }, j2.cookie);
  t("jogador satisfaz a própria → 200", okProprio.status === 200, `status=${okProprio.status}`);

  sec("Espécie inelegível — vampiro sem necessidades");
  const nv = await nec(pVamp);
  const inv = nv?.elegivel === false || nv?.erro === "personagem_sem_necessidades";
  t("vampiro → inelegível", nv?.elegivel === false, JSON.stringify(nv).slice(0, 160));
  const sv = await sat(pVamp, { tipo: "comer", requestId: "filho-sat-v" });
  t("satisfazer vampiro → 422/404", [404, 422].includes(sv.status), `status=${sv.status}`);

  sec("Persistência em characters.data");
  const row = (() => { const db = abrirDb(BANCO); const r = db.prepare("select data from characters where id=?").get(pHum); db.close(); return r; })();
  const dados = JSON.parse(row?.data ?? "{}");
  t("data.necessidades persistida", !!(dados.necessidades && typeof dados.necessidades === "object"), JSON.stringify(dados.necessidades).slice(0, 120));
} finally {
  await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n===== 411-nec-f1 FILHO: ${pass} ok / ${fail} falhas =====`);
process.exit(fail ? 1 : 0);
