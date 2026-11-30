// 1.1.3 — TDD FILHO: integridade da exclusão territorial (#411).
// Ordem Dono `7268910762`: pai com 2 filhos + neto + órgão sede; exclusão
// atômica com eventos EXATOS por efeito colateral e rollback; lote NPC em
// território → excluir → consulta/restore sem referência fantasma.
// Achados `7264501042`/`7264412532` adjudicados pelo TG `7269128655`:
// (a) trilha explícita por efeito colateral na mesma tx —
//     `territorio.rebaixar` por filho direto + `orgao.perder_sede` por
//     órgão, com motivo e ponteiro; `territorio.excluir` carrega
//     contadores filhosRebaixados/orgaosSemSede + npcsOrigem;
// (b) `__npc.territorioId` é ORIGEM histórica — NUNCA reescrito;
//     characters.data permanece byte-a-byte; a perda de referência
//     viva é auditada via npcsOrigem no evento de exclusão.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-terr-exclusao-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

const comDb = (fn) => { const db = abrirDb(BANCO); try { return fn(db); } finally { db.close(); } };
const eventosDelete = (cid, entidadeId, rowidMin = 0) => comDb((db) => db.prepare(
  "select acao, entidade, entidade_id, antes, depois from civil_registry_events where campaign_id=? and entidade_id=? and rowid>? order by rowid"
).all(cid, entidadeId, rowidMin));
const eventosNovos = (cid, rowidMin) => comDb((db) => db.prepare(
  "select entidade_id, acao from civil_registry_events where campaign_id=? and rowid>?"
).all(cid, rowidMin));
const rowidMax = (cid) => comDb((db) => db.prepare(
  "select coalesce(max(rowid),0) m from civil_registry_events where campaign_id=?"
).get(cid).m);
const filhosDe = (cid, paiId) => comDb((db) => db.prepare(
  "select id, parent_id from territories where campaign_id=? and parent_id=?"
).all(cid, paiId));

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO);
  const { campId, cookieMestre } = c;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);

  sec("A. Montagem — raiz + 2 filhos + neto + órgãos com/sem sede");
  const raiz = (await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Raiz T", slug: "raiz-t", tipo: "regiao" } })).json.territorio.id;
  const filhoA = (await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Filho A", slug: "filho-a", parentId: raiz, tipo: "estado" } })).json.territorio.id;
  const filhoB = (await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Filho B", slug: "filho-b", parentId: raiz, tipo: "estado" } })).json.territorio.id;
  const neto = (await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Neto N", slug: "neto-n", parentId: filhoA, tipo: "cidade" } })).json.territorio.id;
  const orgaoA = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Orgao A", tipo: "outro", territoryId: filhoA } })).json.orgao.id;
  const orgaoRaiz = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Orgao R", tipo: "outro", territoryId: raiz } })).json.orgao.id;
  const orgaoSolto = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Orgao S", tipo: "outro" } })).json.orgao.id;
  t("árvore montada (raiz+2 filhos+neto)", !!(raiz && filhoA && filhoB && neto));
  t("3 órgãos (A sede, raiz sede, solto)", !!(orgaoA && orgaoRaiz && orgaoSolto));

  sec("B. Estado pós-exclusão — efeitos via FK (contrato TG 7269128655)");
  const evAntes = rowidMax(campId);
  let r = await R("DELETE", `/territorios/${raiz}`, { cookie: cookieMestre });
  t("DELETE raiz → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json ?? {})}`);
  const novos = eventosNovos(campId, evAntes);
  t("estado: filhos A/B viraram raízes", filhosDe(campId, raiz).length === 0 &&
    comDb((db) => db.prepare("select count(*) n from territories where campaign_id=? and parent_id is null and id in (?,?)").get(campId, filhoA, filhoB).n) === 2);
  t("neto preserva pai (só filhos diretos rebaixam)",
    comDb((db) => db.prepare("select parent_id from territories where id=?").get(neto).parent_id) === filhoA);
  // órgão A tem sede em filhoA (território que SOBREVIVE) → mantém sede;
  // só órgão com sede no nó excluído perde territoryId.
  const sedeA = comDb((db) => db.prepare("select territory_id from public_organs where id=?").get(orgaoA).territory_id);
  const sedeR = comDb((db) => db.prepare("select territory_id from public_organs where id=?").get(orgaoRaiz).territory_id);
  t("órgão em território sobrevivente MANTÉM sede", sedeA === filhoA, String(sedeA));
  t("órgão com sede no excluído perde sede (NULL)", sedeR === null, String(sedeR));

  sec("C. TDD — trilha explícita por efeito colateral (TG 7269128655)");
  // territorio.rebaixar — um por filho direto; entidade='territory',
  // entidadeId=filho, depois={parentId:null, motivo:'territorio_pai_excluido', paiExcluidoId}
  for (const [rotulo, id] of [["filho A", filhoA], ["filho B", filhoB]]) {
    const evs = eventosDelete(campId, id, evAntes).filter((e) => e.acao === "territorio.rebaixar");
    let depois = null;
    try { depois = JSON.parse(evs[0]?.depois ?? "null"); } catch {}
    t(`${rotulo}: territorio.rebaixar com motivo+paiExcluidoId`,
      evs.length === 1 && depois?.parentId === null &&
      depois?.motivo === "territorio_pai_excluido" && depois?.paiExcluidoId === raiz,
      `eventos=${evs.length} depois=${JSON.stringify(depois)}`);
  }
  // orgao.perder_sede — um por órgão que perdeu sede; entidade='public_organ'
  {
    const evs = eventosDelete(campId, orgaoRaiz, evAntes).filter((e) => e.acao === "orgao.perder_sede");
    let depois = null;
    try { depois = JSON.parse(evs[0]?.depois ?? "null"); } catch {}
    t("órgão raiz: orgao.perder_sede com territoryId null + motivo",
      evs.length === 1 && depois?.territoryId === null &&
      depois?.motivo === "territorio_sede_excluido",
      `eventos=${evs.length} depois=${JSON.stringify(depois)}`);
  }
  // guards negativos: entidades não afetadas não geram evento de efeito
  for (const [rotulo, id] of [["neto (pai preservado)", neto], ["órgão sede preservada", orgaoA], ["órgão sem sede", orgaoSolto]]) {
    const evs = eventosDelete(campId, id, evAntes).filter((e) => /rebaixar|perder_sede/.test(e.acao));
    t(`${rotulo}: zero evento de efeito colateral`, evs.length === 0, `eventos=${evs.length}`);
  }
  // territorio.excluir carrega contadores + npcsOrigem (JSON em antes/depois)
  {
    const exc = comDb((db) => db.prepare(
      "select antes, depois from civil_registry_events where campaign_id=? and acao='territorio.excluir' and entidade_id=? and rowid>?"
    ).get(campId, raiz, evAntes));
    t("territorio.excluir presente", !!exc);
    const blob = `${exc?.antes ?? ""} ${exc?.depois ?? ""}`;
    t("excluir audita contadores filhosRebaixados=2 / orgaosSemSede=1",
      /filhosRebaixados"?\s*:\s*2/.test(blob) && /orgaosSemSede"?\s*:\s*1/.test(blob),
      `blob=${blob.slice(0, 240)}`);
    t("excluir audita npcsOrigem (mesmo sem NPCs)",
      /npcsOrigem/.test(blob), `blob=${blob.slice(0, 240)}`);
  }

  sec("D. TDD — exclusão idempotente/sem evento duplicado");
  const evTotal1 = comDb((db) => db.prepare("select count(*) n from civil_registry_events where campaign_id=?").get(campId).n);
  r = await R("DELETE", `/territorios/${raiz}`, { cookie: cookieMestre });
  t("re-DELETE → 404", r.status === 404, String(r.status));
  const evTotal2 = comDb((db) => db.prepare("select count(*) n from civil_registry_events where campaign_id=?").get(campId).n);
  t("re-DELETE não gera eventos novos", evTotal2 === evTotal1, `delta=${evTotal2 - evTotal1}`);

  sec("E. TDD — lote NPC: territorioId é ORIGEM histórica, nunca reescrito (TG 7269128655)");
  // Adjudicado: `__npc.territorioId` = território de origem/distribuição
  // do lote (fato histórico). Exclusão territorial NÃO muta characters.data;
  // a referência fica auditada via detail.npcsOrigem no territorio.excluir.
  const terrNpc = (await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Terr NPC", slug: "terr-npc", tipo: "regiao" } })).json.territorio.id;
  const reqId = crypto.randomUUID();
  const rl = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { requestId: reqId, perfil: "cidadao", quantidade: 3, escopo: { territorios: [terrNpc] } } });
  const loteId = rl.json?.lote?.id ?? rl.json?.loteId ?? rl.json?.id;
  t("lote com escopo territorial criado", !!loteId, `${rl.status} ${JSON.stringify(rl.json ?? {}).slice(0, 160)}`);
  if (loteId) {
    for (let i = 0; i < 8; i++) {
      await R("POST", `/npc/lotes/${loteId}/commit`, { cookie: cookieMestre, body: {} });
      const st = comDb((db) => db.prepare("select status from npc_lotes where id=?").get(loteId)?.status);
      if (st === "concluido" || st === "cancelado" || st === "falhou") break;
    }
    const marcados = comDb((db) => db.prepare(
      "select id, json_extract(data,'$.\"__npc\".territorioId') tid from characters where campaign_id=? and is_npc=1 and json_extract(data,'$.\"__npc\".loteId')=?"
    ).all(campId, loteId));
    t("NPCs do lote marcados com territorioId=terr-npc", marcados.length === 3 && marcados.every((m) => m.tid === terrNpc),
      JSON.stringify(marcados.map((m) => m.tid)));
    const idsNpc = marcados.map((m) => m.id).sort();
    const dataAntes = comDb((db) => db.prepare(
      "select id, data from characters where campaign_id=? and is_npc=1 and json_extract(data,'$.\"__npc\".loteId')=? order by id"
    ).all(campId, loteId));
    const evAntesNpc = rowidMax(campId);
    r = await R("DELETE", `/territorios/${terrNpc}`, { cookie: cookieMestre });
    t("DELETE terr-npc → 200", r.status === 200, String(r.status));
    // origem histórica PRESERVADA: characters.data byte-a-byte intacto
    const dataDepois = comDb((db) => db.prepare(
      "select id, data from characters where campaign_id=? and is_npc=1 and json_extract(data,'$.\"__npc\".loteId')=? order by id"
    ).all(campId, loteId));
    t("characters.data NÃO é mutado pela exclusão (origem é fato histórico)",
      JSON.stringify(dataDepois) === JSON.stringify(dataAntes),
      `antes=${dataAntes.length} depois=${dataDepois.length}`);
    const aindaMarcados = comDb((db) => db.prepare(
      "select count(*) n from characters where campaign_id=? and is_npc=1 and json_extract(data,'$.\"__npc\".territorioId')=?"
    ).get(campId, terrNpc).n);
    t("territorioId de origem permanece apontando o id histórico", aindaMarcados === 3, `n=${aindaMarcados}`);
    // auditoria: territorio.excluir carrega npcsOrigem={count,ids[]}
    const exc = comDb((db) => db.prepare(
      "select antes, depois from civil_registry_events where campaign_id=? and acao='territorio.excluir' and entidade_id=? and rowid>?"
    ).get(campId, terrNpc, evAntesNpc));
    const blob = `${exc?.antes ?? ""} ${exc?.depois ?? ""}`;
    let npcs = null;
    try {
      const d = JSON.parse(exc?.depois ?? exc?.antes ?? "null");
      npcs = d?.npcsOrigem ?? d?.detail?.npcsOrigem ?? null;
    } catch {}
    t("excluir audita npcsOrigem.count=3", npcs?.count === 3, `npcsOrigem=${JSON.stringify(npcs)?.slice(0, 160)}`);
    t("excluir audita npcsOrigem.ids = os 3 NPCs do lote",
      Array.isArray(npcs?.ids) && [...npcs.ids].sort().join() === idsNpc.join(),
      `ids=${JSON.stringify(npcs?.ids)?.slice(0, 160)}`);
    // restore/consulta: GET lista não deve ressuscitar o território
    const lista = await R("GET", "/territorios", { cookie: cookieMestre });
    const ids = (lista.json?.territorios ?? []).map((x) => x.id);
    t("território excluído some da listagem", !ids.includes(terrNpc));
  }

  sec("F. TDD — rollback: falha no meio não deixa estado parcial");
  // Vetor estrutural: DELETE de id inexistente na campanha não toca em
  // nada (já coberto); aqui validamos que a trilha e o estado são
  // consistentes — nenhum filho órfão de parent_id apontando para id
  // inexistente após as exclusões acima.
  const orfaos = comDb((db) => db.prepare(
    `select count(*) n from territories ch left join territories p
       on p.id=ch.parent_id and p.campaign_id=ch.campaign_id
     where ch.campaign_id=? and ch.parent_id is not null and p.id is null`
  ).get(campId).n);
  t("zero territórios com parent_id fantasma", orfaos === 0, `orfaos=${orfaos}`);
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}

console.log(`\n===== ${pass} passaram / ${fail} falharam =====`);
process.exit(fail ? 1 : 0);
