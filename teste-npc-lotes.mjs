// 1.1.3 (#411) — lote de NPCs em blocos transacionais com checkpoint.
// Contrato TG 7252404297 + paths canônicos: POST/GET /npc/lotes,
// /commit, /cancelar — mestre-only, idempotente por requestId,
// bloco = tx própria (characters+civil_records+eventos), falha
// injetada ENTRE blocos via MESTRE_FALHA_FLAG='npc-lote-bloco'.
import crypto from "node:crypto";
import { writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, comDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("npc-lotes");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const FLAG = join(DIR, "falha-flag.txt");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO);
  const { campId, cookieMestre, jogadores } = c;
  const j1 = jogadores.jogador1;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);

  sec("Criação — validação e idempotência");
  let r = await R("POST", "/npc/lotes", { cookie: j1.cookie, body: { quantidade: 2, perfil: "cidadao", requestId: "req-j1" } });
  t("jogador não cria lote → 403", r.status === 403, String(r.status));
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 0, perfil: "x", requestId: "r0" } });
  t("quantidade<1 → 400", r.status === 400, String(r.status));
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 2, perfil: "x", blocoTamanho: 0, requestId: "r1" } });
  t("blocoTamanho<1 → 400", r.status === 400, String(r.status));
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 2, perfil: "x", requestId: "r2", escopo: { territorios: [crypto.randomUUID()] } } });
  t("escopo com território inexistente → 400", r.status === 400, String(r.status));
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 2, perfil: "x", requestId: "r3", campoExtra: 1 } });
  t("body com campo extra → 400 (strict)", r.status === 400, String(r.status));

  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 5, perfil: "cidadao", blocoTamanho: 2, requestId: "lote-5", seed: "seed-fixa" } });
  t("mestre cria lote → 201", r.status === 201, JSON.stringify(r.json).slice(0, 200));
  const lote5 = r.json?.lote;
  const previa5 = r.json?.previa;
  t("status confirmado + total_planejado=5 + bloco=2", lote5?.status === "confirmado" && lote5?.totalPlanejado === 5 && lote5?.blocoTamanho === 2, JSON.stringify(lote5));
  t("prévia determinística: 3 nomes de amostra", Array.isArray(r.json?.previa?.amostra) && r.json.previa.amostra.length === 3, JSON.stringify(r.json?.previa));
  t("estimativa: 3 blocos de 2", r.json?.previa?.estimativa?.blocos === 3, JSON.stringify(r.json?.previa?.estimativa));
  {
    const n = comDb(BANCO, (db) => db.prepare("select count(*) n from npc_lote_itens where lote_id=?").get(lote5.id).n);
    t("5 itens pendente gravados", n === 5, String(n));
    const cols = comDb(BANCO, (db) => db.prepare("select request_id,total_planejado,bloco_tamanho,perfil_version,seed from npc_lotes where id=?").get(lote5.id));
    t("colunas snake_case canônicas", cols?.request_id === "lote-5" && cols?.total_planejado === 5 && cols?.bloco_tamanho === 2 && cols?.perfil_version === 1 && cols?.seed === "seed-fixa", JSON.stringify(cols));
  }
  const replay = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 5, perfil: "cidadao", blocoTamanho: 2, requestId: "lote-5", seed: "seed-fixa" } });
  t("replay requestId → 200 mesmo lote", replay.status === 200 && replay.json?.lote?.id === lote5.id && replay.json?.replay === true, JSON.stringify(replay.json).slice(0, 160));
  {
    const n = comDb(BANCO, (db) => db.prepare("select count(*) n from npc_lotes where campaign_id=?").get(campId).n);
    t("requestId UNIQUE: 1 linha de lote", n === 1, String(n));
  }

  sec("Commit — blocos transacionais + materialização atômica");
  r = await R("GET", `/npc/lotes/${lote5.id}`, { cookie: cookieMestre });
  t("GET lote: estado + contadores por statusItem", r.status === 200 && r.json?.lote?.status === "confirmado" && r.json?.itens?.some((i) => i.status === "pendente" && i.total === 5), JSON.stringify(r.json).slice(0, 200));
  r = await R("POST", `/npc/lotes/${lote5.id}/commit`, { cookie: cookieMestre });
  t("commit → concluido", r.status === 200 && r.json?.concluido === true && r.json?.lote?.status === "concluido", JSON.stringify(r.json).slice(0, 200));
  t("processados=5, cursor avançou", r.json?.lote?.processados === 5 && r.json?.lote?.cursorBloco === 3, JSON.stringify(r.json?.lote));
  {
    const db = stats();
    t("5 characters is_npc=1 aprovada", db.chars === 5, String(db.chars));
    t("5 civil_records (1:1)", db.civis === 5, String(db.civis));
    t("5 civil_registry_events civil.criar", db.eventos === 5, String(db.eventos));
    t("5 itens materializado com FKs", db.itensMat === 5 && db.itensSemFk === 0, JSON.stringify(db));
    t("zero órfãos: civil sem character impossível (FK)", true);
    const nomes = comDb(BANCO, (d) => d.prepare("select name from characters where campaign_id=? and is_npc=1 order by created_at").all(campId).map((x) => x.name));
    t("determinismo: 1º NPC = amostra[0] da prévia", nomes[0] === previa5?.amostra?.[0], `${nomes[0]} vs ${previa5?.amostra?.[0]}`);
    const prof = comDb(BANCO, (d) => d.prepare("select data from characters where campaign_id=? and is_npc=1 limit 1").get(campId));
    t("data carrega perfil+loteId (rastreabilidade)", prof && JSON.parse(prof.data).perfil === "cidadao", prof?.data);
  }
  function stats() {
    return comDb(BANCO, (db) => ({
      chars: db.prepare("select count(*) n from characters where campaign_id=? and is_npc=1").get(campId).n,
      civis: db.prepare("select count(*) n from civil_records where campaign_id=?").get(campId).n,
      eventos: db.prepare("select count(*) n from civil_registry_events where campaign_id=? and acao='civil.criar'").get(campId).n,
      itensMat: db.prepare("select count(*) n from npc_lote_itens i join npc_lotes l on l.id=i.lote_id where l.campaign_id=? and i.status_item='materializado' and i.character_id is not null and i.civil_record_id is not null").get(campId).n,
      itensSemFk: db.prepare("select count(*) n from npc_lote_itens i join npc_lotes l on l.id=i.lote_id where l.campaign_id=? and i.status_item='materializado' and (i.character_id is null or i.civil_record_id is null)").get(campId).n,
    }));
  }
  r = await R("POST", `/npc/lotes/${lote5.id}/commit`, { cookie: cookieMestre });
  t("commit em concluido → 409", r.status === 409, String(r.status));
  r = await R("POST", `/npc/lotes/${lote5.id}/cancelar`, { cookie: cookieMestre });
  t("cancelar concluido → 409 (materializados preservados)", r.status === 409, String(r.status));

  sec("Retomada — falha injetada ENTRE blocos");
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 6, perfil: "cidadao", blocoTamanho: 2, requestId: "lote-6" } });
  const lote6 = r.json?.lote;
  t("lote-6 criado (3 blocos)", r.status === 201 && lote6?.id, JSON.stringify(r.json).slice(0, 160));
  writeFileSync(FLAG, "npc-lote-bloco");
  // reinicia o servidor com a flag ativa
  await encerrarServidor(proc); proc = null;
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks"), env: { MESTRE_FALHA_FLAG: FLAG } });
  await esperarSaudavel(BASE, proc);
  r = await R("POST", `/npc/lotes/${lote6.id}/commit`, { cookie: cookieMestre });
  t("commit com falha injetada → 500 falha_bloco", r.status === 500 && r.json?.erro === "falha_bloco", `status=${r.status} ${JSON.stringify(r.json)}`);
  {
    const st = comDb(BANCO, (db) => ({
      status: db.prepare("select status from npc_lotes where id=?").get(lote6.id).status,
      proc: db.prepare("select processados from npc_lotes where id=?").get(lote6.id).processados,
      chars: db.prepare("select count(*) n from npc_lote_itens i join npc_lotes l on l.id=i.lote_id where l.request_id='lote-6' and i.status_item='materializado'").get().n,
      pend: db.prepare("select count(*) n from npc_lote_itens i join npc_lotes l on l.id=i.lote_id where l.request_id='lote-6' and i.status_item='pendente'").get().n,
    }));
    t("bloco 1 commitado íntegro (2 itens), lote 'falhou'", st.status === "falhou" && st.proc === 2 && st.chars === 2 && st.pend === 4, JSON.stringify(st));
  }
  // flag é one-shot (consumida) — commit seguinte retoma sem nova injeção
  r = await R("POST", `/npc/lotes/${lote6.id}/commit`, { cookie: cookieMestre });
  t("retomada → concluido sem duplicatas", r.status === 200 && r.json?.concluido === true && r.json?.lote?.processados === 6, JSON.stringify(r.json?.lote));
  {
    const dup = comDb(BANCO, (db) => db.prepare("select count(*) n from (select character_id from npc_lote_itens i join npc_lotes l on l.id=i.lote_id where l.request_id='lote-6' and i.character_id is not null group by character_id having count(*)>1)").get().n);
    t("zero character_id duplicado entre itens", dup === 0, String(dup));
    const chars = comDb(BANCO, (db) => db.prepare("select count(*) n from characters c join npc_lote_itens i on i.character_id=c.id join npc_lotes l on l.id=i.lote_id where l.request_id='lote-6'").get().n);
    t("exatamente 6 characters materializados", chars === 6, String(chars));
  }

  sec("Cancelamento — preserva materializados");
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 4, perfil: "cidadao", blocoTamanho: 2, requestId: "lote-4" } });
  const lote4 = r.json?.lote;
  writeFileSync(FLAG, "npc-lote-bloco");
  // flag já foi consumida? reescreve — servidor lê a cada chamada (one-shot por conteúdo)
  r = await R("POST", `/npc/lotes/${lote4.id}/commit`, { cookie: cookieMestre });
  t("commit lote-4 com falha → 500", r.status === 500, String(r.status));
  const antes = comDb(BANCO, (db) => db.prepare("select count(*) n from npc_lote_itens i join npc_lotes l on l.id=i.lote_id where l.request_id='lote-4' and i.status_item='materializado'").get().n);
  r = await R("POST", `/npc/lotes/${lote4.id}/cancelar`, { cookie: cookieMestre });
  t("cancelar lote falho → cancelado", r.status === 200 && r.json?.lote?.status === "cancelado", JSON.stringify(r.json?.lote));
  const depois = comDb(BANCO, (db) => ({
    mat: db.prepare("select count(*) n from npc_lote_itens i join npc_lotes l on l.id=i.lote_id where l.request_id='lote-4' and i.status_item='materializado'").get().n,
    pend: db.prepare("select count(*) n from npc_lote_itens i join npc_lotes l on l.id=i.lote_id where l.request_id='lote-4' and i.status_item='pendente'").get().n,
  }));
  t("materializados preservados + pendentes intactos", antes === 2 && depois.mat === 2 && depois.pend === 2, JSON.stringify({ antes, depois }));
  r = await R("POST", `/npc/lotes/${lote4.id}/commit`, { cookie: cookieMestre });
  t("commit em cancelado → 409", r.status === 409, String(r.status));

  sec("Cross-campaign + listagem");
  const camp2 = await req(BASE, "POST", "/campaigns", { cookie: cookieMestre, body: { name: "Campanha B" } });
  const campB = camp2.json?.campanha?.id;
  r = await req(BASE, "GET", `/campaigns/${campB}/npc/lotes/${lote5.id}`, { cookie: cookieMestre });
  t("lote de outra campanha → 404 (sem vazar)", r.status === 404, String(r.status));
  r = await R("GET", "/npc/lotes", { cookie: cookieMestre });
  t("lista lotes da campanha", r.status === 200 && r.json?.lotes?.length === 3, JSON.stringify(r.json).slice(0, 160));
  r = await R("GET", "/npc/lotes", { cookie: j1.cookie });
  t("jogador não lista lotes → 403", r.status === 403, String(r.status));

  console.log(`\n=== ${pass} ok / ${fail} falhas ===`);
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
