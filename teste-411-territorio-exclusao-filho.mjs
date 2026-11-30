// 1.1.3 — TDD FILHO: integridade da exclusão territorial (#411).
// Ordem Dono `7268910762`: pai com 2 filhos + neto + órgão sede; exclusão
// atômica com eventos EXATOS por efeito colateral e rollback; lote NPC em
// território → excluir → consulta/restore sem referência fantasma.
// Achados abertos: `7264501042` (efeitos silenciosos violam trilha
// append-only) e `7264412532` (`__npc.territorioId` órfão).
// Contrato de `acao` exata pendente de adjudicação TG — vetores assertam
// COBERTURA por entidade (cada filho/órgão afetado tem evento próprio na
// civil_registry_events na mesma exclusão), não o literal do nome.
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

  sec("B. Baseline atual — efeitos silenciosos (documenta o achado 7264501042)");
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
  t("evento territorio.excluir presente", novos.some((e) => e.acao === "territorio.excluir" && e.entidade_id === raiz));
  t("[ACHADO] hoje: só 1 evento novo — efeitos laterais invisíveis", novos.length === 1, `novos=${JSON.stringify(novos)}`);

  sec("C. TDD — cada efeito colateral exige evento próprio na trilha");
  // Contrato esperado (pendente TG): além de territorio.excluir, UM evento
  // por filho rebaixado e por órgão que perdeu sede, na mesma exclusão.
  for (const [rotulo, id] of [["filho A", filhoA], ["filho B", filhoB], ["órgão raiz", orgaoRaiz]]) {
    const evs = eventosDelete(campId, id, evAntes);
    t(`${rotulo}: evento próprio na trilha (não só territorio.excluir)`,
      evs.length > 0, `entidade_id=${id} eventos=${evs.length}`);
  }
  const orgaoSoltoEv = eventosDelete(campId, orgaoSolto, evAntes);
  const orgaoAEv = eventosDelete(campId, orgaoA, evAntes);
  t("órgão sem sede NÃO gera evento de efeito colateral", orgaoSoltoEv.length === 0, `eventos=${orgaoSoltoEv.length}`);
  t("órgão com sede preservada NÃO gera evento de efeito colateral", orgaoAEv.length === 0, `eventos=${orgaoAEv.length}`);

  sec("D. TDD — exclusão idempotente/sem evento duplicado");
  const evTotal1 = comDb((db) => db.prepare("select count(*) n from civil_registry_events where campaign_id=?").get(campId).n);
  r = await R("DELETE", `/territorios/${raiz}`, { cookie: cookieMestre });
  t("re-DELETE → 404", r.status === 404, String(r.status));
  const evTotal2 = comDb((db) => db.prepare("select count(*) n from civil_registry_events where campaign_id=?").get(campId).n);
  t("re-DELETE não gera eventos novos", evTotal2 === evTotal1, `delta=${evTotal2 - evTotal1}`);

  sec("E. TDD — lote NPC em território: sem referência fantasma após exclusão");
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
    r = await R("DELETE", `/territorios/${terrNpc}`, { cookie: cookieMestre });
    t("DELETE terr-npc → 200", r.status === 200, String(r.status));
    // Contrato esperado (pendente TG 7264412532): após exclusão, nenhum
    // NPC pode reter referencia a territorio inexistente — campo limpo,
    // migrado ou explicitamente histórico documentado. Vetor estrito:
    // territorioId deve ser NULL/ausente OU apontar para territorio vivo.
    const fantasmas = comDb((db) => db.prepare(
      `select ch.id, json_extract(ch.data,'$.\"__npc\".territorioId') tid
       from characters ch
       where ch.campaign_id=? and ch.is_npc=1
         and json_extract(ch.data,'$.\"__npc\".territorioId') is not null
         and json_extract(ch.data,'$.\"__npc\".territorioId') not in (select id from territories where campaign_id=?)`
    ).all(campId, campId));
    t("[ACHADO] zero NPC com territorioId fantasma", fantasmas.length === 0,
      `fantasmas=${fantasmas.length} ${JSON.stringify(fantasmas.slice(0, 3))}`);
    // restore/consulta: GET lista não deve ressuscitar o território
    const lista = await R("GET", "/territorios", { cookie: cookieMestre });
    const ids = (lista.json?.territorios ?? []).map((x) => x.id);
    t("território excluído some da listagem (sem restore fantasma)", !ids.includes(terrNpc));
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
