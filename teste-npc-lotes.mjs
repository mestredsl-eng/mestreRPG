// 1.1.3 (#411) — lote de NPCs em blocos transacionais com checkpoint.
// Contrato TG 7252404297 + paths canônicos + correções Dono
// 7257232956: ficha REAL validada+selada, perfil catálogo versionado,
// escopo rejeitado até vínculo adjudicado, CAS/concorrência,
// cancelamento por bloco, limites server-side e pausa/retomada.
import crypto from "node:crypto";
import { writeFileSync } from "node:fs";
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

  sec("Criação — validação, catálogo e idempotência");
  let r = await R("POST", "/npc/lotes", { cookie: j1.cookie, body: { quantidade: 2, perfil: "cidadao", requestId: "req-j1" } });
  t("jogador não cria lote → 403", r.status === 403, String(r.status));
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 0, perfil: "cidadao", requestId: "r0" } });
  t("quantidade<1 → 400", r.status === 400, String(r.status));
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 10001, perfil: "cidadao", requestId: "r-teto" } });
  t("quantidade acima do teto → 400", r.status === 400, String(r.status));
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 2, perfil: "cidadao", blocoTamanho: 501, requestId: "r-bloco" } });
  t("blocoTamanho acima do teto → 400", r.status === 400, String(r.status));
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 2, perfil: "nao-existe", requestId: "r-perfil" } });
  t("perfil fora do catálogo → 400 perfil_desconhecido", r.status === 400 && r.json?.erro === "perfil_desconhecido", JSON.stringify(r.json));
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 2, perfil: "cidadao", perfilVersion: 99, requestId: "r-pv" } });
  t("perfilVersion divergente do catálogo → 400", r.status === 400 && r.json?.erro === "perfil_version_incompativel", JSON.stringify(r.json));
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 2, perfil: "cidadao", requestId: "r-esc", escopo: { territorios: [crypto.randomUUID()] } } });
  t("escopo territorial não suportado → 400 (não validar-e-ignorar)", r.status === 400 && r.json?.erro === "escopo_nao_suportado", JSON.stringify(r.json));
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 2, perfil: "cidadao", requestId: "r3", campoExtra: 1 } });
  t("body com campo extra → 400 (strict)", r.status === 400, String(r.status));

  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 5, perfil: "cidadao", blocoTamanho: 2, requestId: "lote-5", seed: "seed-fixa" } });
  t("mestre cria lote → 201", r.status === 201, JSON.stringify(r.json).slice(0, 200));
  const lote5 = r.json?.lote;
  const previa5 = r.json?.previa;
  t("status confirmado + total=5 + bloco=2 + perfilVersion=1", lote5?.status === "confirmado" && lote5?.totalPlanejado === 5 && lote5?.blocoTamanho === 2 && lote5?.perfilVersion === 1, JSON.stringify(lote5));
  t("prévia determinística: 3 nomes", Array.isArray(previa5?.amostra) && previa5.amostra.length === 3, JSON.stringify(previa5));
  {
    const cols = comDb(BANCO, (db) => db.prepare("select request_id,total_planejado,bloco_tamanho,perfil_version,seed,template_version_id from npc_lotes where id=?").get(lote5.id));
    t("colunas snake_case + template_version_id gravado", cols?.request_id === "lote-5" && cols?.total_planejado === 5 && cols?.bloco_tamanho === 2 && cols?.seed === "seed-fixa" && !!cols?.template_version_id, JSON.stringify(cols));
    const n = comDb(BANCO, (db) => db.prepare("select count(*) n from npc_lote_itens where lote_id=?").get(lote5.id).n);
    t("5 itens pendente gravados", n === 5, String(n));
  }
  const replay = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 5, perfil: "cidadao", blocoTamanho: 2, requestId: "lote-5", seed: "seed-fixa" } });
  t("replay requestId → 200 mesmo lote", replay.status === 200 && replay.json?.lote?.id === lote5.id && replay.json?.replay === true, JSON.stringify(replay.json).slice(0, 160));

  sec("Commit — ficha real + blocos transacionais");
  r = await R("GET", `/npc/lotes/${lote5.id}`, { cookie: cookieMestre });
  t("GET lote: estado + contadores", r.status === 200 && r.json?.lote?.status === "confirmado" && r.json?.itens?.some((i) => i.status === "pendente" && i.total === 5), JSON.stringify(r.json).slice(0, 200));
  r = await R("POST", `/npc/lotes/${lote5.id}/commit`, { cookie: cookieMestre });
  t("commit → concluido", r.status === 200 && r.json?.concluido === true && r.json?.lote?.status === "concluido", JSON.stringify(r.json).slice(0, 200));
  {
    const db = comDb(BANCO, (d) => ({
      chars: d.prepare("select count(*) n from characters where campaign_id=? and is_npc=1").get(campId).n,
      civis: d.prepare("select count(*) n from civil_records where campaign_id=?").get(campId).n,
      eventos: d.prepare("select count(*) n from civil_registry_events where campaign_id=? and acao='civil.criar'").get(campId).n,
      mat: d.prepare("select count(*) n from npc_lote_itens i join npc_lotes l on l.id=i.lote_id where l.campaign_id=? and i.status_item='materializado' and i.character_id is not null and i.civil_record_id is not null").get(campId).n,
    }));
    t("5 characters + 5 civis + 5 eventos + itens com FK", db.chars === 5 && db.civis === 5 && db.eventos === 5 && db.mat === 5, JSON.stringify(db));
    const ficha = comDb(BANCO, (d) => d.prepare("select template_version_id, data, status from characters where campaign_id=? and is_npc=1 limit 1").get(campId));
    t("ficha REAL: template_version_id da versão publicada", !!ficha?.template_version_id, String(ficha?.template_version_id));
    const dados = JSON.parse(ficha?.data ?? "{}");
    t("ficha selada: __pontos.selo presente", !!dados.__pontos?.selo, JSON.stringify(dados.__pontos ?? null));
    const nomes = comDb(BANCO, (d) => d.prepare("select name from characters where campaign_id=? and is_npc=1 order by created_at").all(campId).map((x) => x.name));
    t("determinismo: 1º NPC = amostra[0]", nomes[0] === previa5?.amostra?.[0], `${nomes[0]} vs ${previa5?.amostra?.[0]}`);
  }
  r = await R("POST", `/npc/lotes/${lote5.id}/commit`, { cookie: cookieMestre });
  t("commit em concluido → 409", r.status === 409, String(r.status));
  r = await R("POST", `/npc/lotes/${lote5.id}/cancelar`, { cookie: cookieMestre });
  t("cancelar concluido → 409", r.status === 409, String(r.status));

  sec("Retomada — falha injetada ENTRE blocos");
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 6, perfil: "cidadao", blocoTamanho: 2, requestId: "lote-6" } });
  const lote6 = r.json?.lote;
  writeFileSync(FLAG, "npc-lote-bloco");
  await encerrarServidor(proc); proc = null;
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks"), env: { MESTRE_FALHA_FLAG: FLAG } });
  await esperarSaudavel(BASE, proc);
  r = await R("POST", `/npc/lotes/${lote6.id}/commit`, { cookie: cookieMestre });
  t("commit com falha injetada → 500 falha_bloco", r.status === 500 && r.json?.erro === "falha_bloco", `status=${r.status} ${JSON.stringify(r.json)}`);
  {
    const st = comDb(BANCO, (db) => ({
      status: db.prepare("select status from npc_lotes where id=?").get(lote6.id).status,
      proc: db.prepare("select processados from npc_lotes where id=?").get(lote6.id).processados,
      mat: db.prepare("select count(*) n from npc_lote_itens i join npc_lotes l on l.id=i.lote_id where l.request_id='lote-6' and i.status_item='materializado'").get().n,
      pend: db.prepare("select count(*) n from npc_lote_itens i join npc_lotes l on l.id=i.lote_id where l.request_id='lote-6' and i.status_item='pendente'").get().n,
    }));
    t("bloco 1 íntegro (2), lote 'falhou'", st.status === "falhou" && st.proc === 2 && st.mat === 2 && st.pend === 4, JSON.stringify(st));
  }
  r = await R("POST", `/npc/lotes/${lote6.id}/commit`, { cookie: cookieMestre });
  t("retomada → concluido sem duplicatas", r.status === 200 && r.json?.concluido === true && r.json?.lote?.processados === 6, JSON.stringify(r.json?.lote));
  {
    const dup = comDb(BANCO, (db) => db.prepare("select count(*) n from (select character_id from npc_lote_itens i join npc_lotes l on l.id=i.lote_id where l.request_id='lote-6' and i.character_id is not null group by character_id having count(*)>1)").get().n);
    t("zero character_id duplicado", dup === 0, String(dup));
  }

  sec("Concorrência — dois commits simultâneos");
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 8, perfil: "cidadao", blocoTamanho: 2, requestId: "lote-8" } });
  const lote8 = r.json?.lote;
  const [cA, cB] = await Promise.all([
    R("POST", `/npc/lotes/${lote8.id}/commit`, { cookie: cookieMestre }),
    R("POST", `/npc/lotes/${lote8.id}/commit`, { cookie: cookieMestre }),
  ]);
  const codigos = [cA.status, cB.status].sort();
  t("exatamente um commit vence (200×409)", codigos[0] === 200 && codigos[1] === 409, JSON.stringify([cA.status, cB.status]));
  {
    const n = comDb(BANCO, (db) => db.prepare("select count(*) n from characters c join npc_lote_itens i on i.character_id=c.id join npc_lotes l on l.id=i.lote_id where l.request_id='lote-8'").get().n);
    t("exatamente 8 characters — sem duplicata de corrida", n === 8, String(n));
    const civ = comDb(BANCO, (db) => db.prepare("select count(*) n from civil_records cr join npc_lote_itens i on i.civil_record_id=cr.id join npc_lotes l on l.id=i.lote_id where l.request_id='lote-8'").get().n);
    t("exatamente 8 civil_records — sem órfão/duplicata", civ === 8, String(civ));
  }

  sec("Pausa/retomada — commit limitado por blocos");
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 25, perfil: "cidadao", blocoTamanho: 1, requestId: "lote-25" } });
  const lote25 = r.json?.lote;
  r = await R("POST", `/npc/lotes/${lote25.id}/commit`, { cookie: cookieMestre });
  t("1º commit para no limite (20 blocos) → pausado", r.status === 200 && r.json?.pausado === true && r.json?.lote?.processados === 20, JSON.stringify(r.json?.lote));
  r = await R("POST", `/npc/lotes/${lote25.id}/commit`, { cookie: cookieMestre });
  t("2º commit retoma → concluido 25", r.status === 200 && r.json?.concluido === true && r.json?.lote?.processados === 25, JSON.stringify(r.json?.lote));

  sec("Cancelamento — preserva materializados");
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 4, perfil: "cidadao", blocoTamanho: 2, requestId: "lote-4" } });
  const lote4 = r.json?.lote;
  writeFileSync(FLAG, "npc-lote-bloco");
  r = await R("POST", `/npc/lotes/${lote4.id}/commit`, { cookie: cookieMestre });
  t("commit lote-4 com falha → 500", r.status === 500, String(r.status));
  const antes = comDb(BANCO, (db) => db.prepare("select count(*) n from npc_lote_itens i join npc_lotes l on l.id=i.lote_id where l.request_id='lote-4' and i.status_item='materializado'").get().n);
  r = await R("POST", `/npc/lotes/${lote4.id}/cancelar`, { cookie: cookieMestre });
  t("cancelar lote falho → cancelado", r.status === 200 && r.json?.lote?.status === "cancelado", JSON.stringify(r.json?.lote));
  const depois = comDb(BANCO, (db) => ({
    mat: db.prepare("select count(*) n from npc_lote_itens i join npc_lotes l on l.id=i.lote_id where l.request_id='lote-4' and i.status_item='materializado'").get().n,
    pend: db.prepare("select count(*) n from npc_lote_itens i join npc_lotes l on l.id=i.lote_id where l.request_id='lote-4' and i.status_item='pendente'").get().n,
    chars: db.prepare("select count(*) n from characters c join npc_lote_itens i on i.character_id=c.id join npc_lotes l on l.id=i.lote_id where l.request_id='lote-4'").get().n,
  }));
  t("materializados preservados, pendentes intactos, nada novo nasce", antes === 2 && depois.mat === 2 && depois.pend === 2 && depois.chars === 2, JSON.stringify({ antes, depois }));
  r = await R("POST", `/npc/lotes/${lote4.id}/commit`, { cookie: cookieMestre });
  t("commit em cancelado → 409", r.status === 409, String(r.status));

  sec("Cross-campaign + listagem");
  const camp2 = await req(BASE, "POST", "/campaigns", { cookie: cookieMestre, body: { name: "Campanha B" } });
  const campB = camp2.json?.campanha?.id;
  r = await req(BASE, "GET", `/campaigns/${campB}/npc/lotes/${lote5.id}`, { cookie: cookieMestre });
  t("lote de outra campanha → 404", r.status === 404, String(r.status));
  r = await R("GET", "/npc/lotes", { cookie: cookieMestre });
  t("lista lotes da campanha", r.status === 200 && r.json?.lotes?.length === 5, JSON.stringify(r.json).slice(0, 160));
  r = await R("GET", "/npc/lotes", { cookie: j1.cookie });
  t("jogador não lista lotes → 403", r.status === 403, String(r.status));

  console.log(`\n=== ${pass} ok / ${fail} falhas ===`);
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
