// 1.1.3 (#411) — FILHO: memória NPC P2, evidência declarada
// (contrato TG 7271524221, PR #450). Vetores independentes:
//  A) emissor declara memoria.evidencia → persiste em
//     civil_registry_events.memoria_evidencia na mesma tx e o mapa
//     A decide canal/confiança (participacao→participou/certainty,
//     exposicao_publica→informado/provavel);
//  B) backfill fail-closed: legado NULL / evidência desconhecida /
//     ato fora da whitelist / PJ / NPC não-aprovado / fonte restrita
//     NUNCA geram memória; replay não duplica (UNIQUE).
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, comDb, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const REPO = dirname(fileURLToPath(import.meta.url));
const DIR = dirTeste("memoria-npc-p2-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

const memoriaDe = (campId, charId) => comDb(BANCO, (db) => db.prepare(
  "select canal, confianca, fonte_tipo, fonte_id, adquirido_em from npc_memoria where campaign_id=? and character_id=? order by created_at, rowid",
).all(campId, charId));

const eventoMemoria = (campId, charId, acao) => comDb(BANCO, (db) => db.prepare(
  "select id, memoria_evidencia, created_at from civil_registry_events where campaign_id=? and character_id=? and acao=? order by created_at desc, rowid desc limit 1",
).get(campId, charId, acao));

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO);
  const { campId, cookieMestre, jogadores, novoPersonagem } = c;
  const j1 = jogadores.jogador1;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, cookieMestre, campId);

  sec("A. Declaração do emissor — evidência persiste e mapeia canal/confiança");
  // 4 NPCs: 3 para ciclo de pessoal + 1 que será 'rascunho' no backfill
  let r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 4, perfil: "cidadao", requestId: "mem-p2-lote-1" } });
  t("lote NPC → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  const loteId = r.json?.lote?.id;
  r = await R("POST", `/npc/lotes/${loteId}/commit`, { cookie: cookieMestre });
  t("commit → concluido", r.status === 200 && r.json?.concluido === true, `${r.status}`);
  const nps = comDb(BANCO, (db) => db.prepare(
    "select character_id from npc_lote_itens where lote_id=? and status_item='materializado' order by rowid",
  ).all(loteId)).map((x) => x.character_id);
  t("4 NPCs materializados", nps.length === 4, String(nps.length));
  const [npc1, npc2, npc3, npc4] = nps;
  const pj1 = novoPersonagem(j1.membershipId, "Civil Memoria P2");

  r = await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Arquivo Memoria P2", tipo: "outro" } });
  const orgaoId = r.json?.orgao?.id;
  t("órgão criado", r.status === 201 && !!orgaoId, `${r.status}`);

  r = await R("POST", `/orgaos/${orgaoId}/membros`, {
    cookie: cookieMestre, body: { characterId: npc1, cargo: "guarda" },
  });
  t("nomear NPC1 → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  const evN1 = eventoMemoria(campId, npc1, "orgao.nomear");
  t("evento orgao.nomear persiste memoria_evidencia='participacao'",
    !!evN1 && evN1.memoria_evidencia === "participacao", JSON.stringify(evN1));
  const memN1 = memoriaDe(campId, npc1);
  t("npc_memoria: canal='participou' + confianca='certeza' + fonte=civil_registry_event",
    memN1.length === 1 && memN1[0].canal === "participou" && memN1[0].confianca === "certeza" && memN1[0].fonte_tipo === "civil_registry_event",
    JSON.stringify(memN1));
  t("adquiridoEm = createdAt do evento-fonte (sem catch-up)",
    !!evN1 && !!memN1[0] && new Date(memN1[0].adquirido_em).getTime() === new Date(evN1.created_at).getTime(),
    `mem=${memN1[0]?.adquirido_em} ev=${evN1?.created_at}`);

  // Exoneração avulsa: memberId via org_members
  const membroN1 = comDb(BANCO, (db) => db.prepare(
    "select id from org_members where campaign_id=? and organ_id=? and character_id=? and status='ativo'",
  ).get(campId, orgaoId, npc1));
  r = await R("POST", `/orgaos/membros/${membroN1.id}/exonerar`, { cookie: cookieMestre });
  t("exonerar NPC1 → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  const evX1 = eventoMemoria(campId, npc1, "orgao.exonerar");
  t("orgao.exonerar persiste memoria_evidencia='participacao'",
    !!evX1 && evX1.memoria_evidencia === "participacao", JSON.stringify(evX1));
  const memN1b = memoriaDe(campId, npc1);
  t("memória dedup por fonteId: 2 linhas (nomear+exonerar), ambas participou/certainty",
    memN1b.length === 2 && memN1b.every((m) => m.canal === "participou" && m.confianca === "certeza"),
    JSON.stringify(memN1b));

  // Sucessão: nomear NPC2 'vice' → sucessao para NPC3
  r = await R("POST", `/orgaos/${orgaoId}/membros`, {
    cookie: cookieMestre, body: { characterId: npc2, cargo: "vice" },
  });
  t("nomear NPC2 vice → 201", r.status === 201, `${r.status}`);
  const membroN2 = comDb(BANCO, (db) => db.prepare(
    "select id from org_members where campaign_id=? and organ_id=? and character_id=? and status='ativo'",
  ).get(campId, orgaoId, npc2));
  r = await R("POST", `/orgaos/${orgaoId}/sucessao`, {
    cookie: cookieMestre,
    body: { cargo: "vice", characterId: npc3, substituiMembroId: membroN2.id, motivo: "fim de mandato" },
  });
  t("sucessão NPC2→NPC3 → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  const evSucN3 = eventoMemoria(campId, npc3, "orgao.sucessao");
  t("orgao.sucessao persiste memoria_evidencia='participacao'",
    !!evSucN3 && evSucN3.memoria_evidencia === "participacao", JSON.stringify(evSucN3));
  const memN3 = memoriaDe(campId, npc3);
  t("sucessão gera memória do NOVO ocupante (participou/certainty)",
    memN3.length === 1 && memN3[0].canal === "participou" && memN3[0].confianca === "certeza",
    JSON.stringify(memN3));

  sec("B. Backfill fail-closed — servidor parado, eventos legados via SQL");
  // NPC4 vira 'rascunho' (não aprovado) para o vetor de status
  { const w = abrirDb(BANCO); try { w.prepare("update characters set status='rascunho' where id=?").run(npc4); } finally { w.close(); } }
  const pj2 = novoPersonagem(j1.membershipId, "PJ Sem Memoria");

  const agoraMs = Date.now();
  const insEvento = (id, charId, acao, evidencia, antes, depois) => {
    const w = abrirDb(BANCO);
    try {
      w.prepare("insert into civil_registry_events (id,campaign_id,organ_id,ator_id,character_id,acao,entidade,entidade_id,antes,depois,memoria_evidencia,created_at) values (?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(id, campId, orgaoId, c.adminId, charId, acao, "org_member", crypto.randomUUID(),
          antes ?? null, depois ?? null, evidencia, agoraMs);
    } finally { w.close(); }
  };

  // evA: legado NULL — nunca memória
  insEvento(crypto.randomUUID(), npc1, "orgao.nomear", null);
  // evB: evidência fora do domínio — fail-closed
  insEvento(crypto.randomUUID(), npc2, "orgao.nomear", "bogus_evidencia");
  // evC: exposicao_publica → informado/provavel (mapa A)
  insEvento(crypto.randomUUID(), npc2, "orgao.nomear", "exposicao_publica");
  // evD: whitelist de atos — civil.criar com evidencia não memoriza
  insEvento(crypto.randomUUID(), npc1, "civil.criar", "participacao");
  // evE: PJ (is_npc=0) — nunca memória
  insEvento(crypto.randomUUID(), pj2, "orgao.nomear", "participacao");
  // evF: NPC não aprovado (rascunho) — nunca memória
  insEvento(crypto.randomUUID(), npc4, "orgao.nomear", "participacao");
  // evG: fonte restrita (camposRestritosAlterados) — gate anti-vazamento
  insEvento(crypto.randomUUID(), npc1, "orgao.nomear", "participacao",
    JSON.stringify({ dadosRestritos: { sigilo: "a" } }),
    JSON.stringify({ dadosRestritos: { sigilo: "b" } }));

  const idsAntes = {
    npc1: memoriaDe(campId, npc1).length,
    npc2: memoriaDe(campId, npc2).length,
    npc4: memoriaDe(campId, npc4).length,
    pj2: memoriaDe(campId, pj2).length,
  };

  await encerrarServidor(proc);
  const backfill = (extra = []) => spawnSync("node",
    [join(REPO, "scripts", "backfill-timeline-411.mjs"), "--campanha", campId, "--banco", BANCO, "--confirmar", ...extra],
    { encoding: "utf8", timeout: 120000 });
  const bf1 = backfill();
  t("backfill #1 exit 0", bf1.status === 0, `${bf1.status} ${bf1.stderr?.slice(0, 200)}`);
  const bf2 = backfill();
  t("backfill #2 (replay) exit 0", bf2.status === 0, `${bf2.status} ${bf2.stderr?.slice(0, 200)}`);

  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);

  const memN1c = memoriaDe(campId, npc1);
  t("legado NULL + fora-da-whitelist + fonte restrita → zero memória nova em npc1",
    memN1c.length === idsAntes.npc1, `antes=${idsAntes.npc1} depois=${memN1c.length}`);
  const memN2c = memoriaDe(campId, npc2);
  const informada = memN2c.filter((m) => m.canal === "informado" && m.confianca === "provavel");
  t("exposicao_publica → exatamente 1 memória informado/provavel (evidência bogus rejeitada)",
    informada.length === 1 && memN2c.length === idsAntes.npc2 + 1,
    JSON.stringify(memN2c));
  t("NPC rascunho (não aprovado) → zero memória", memoriaDe(campId, npc4).length === 0);
  t("PJ is_npc=0 → zero memória", memoriaDe(campId, pj2).length === 0);
  t("replay do backfill não duplicou (contagens estáveis)",
    memoriaDe(campId, npc1).length === memN1c.length && memoriaDe(campId, npc2).length === memN2c.length);

  // eventos legados projetaram timeline normalmente (só memória é gated)
  const tlCount = comDb(BANCO, (db) => db.prepare(
    "select count(*) n from campaign_timeline where campaign_id=? and fonte_tipo='civil_registry_event'",
  ).get(campId).n);
  t("backfill projetou timeline dos eventos legados", tlCount > 0, String(tlCount));

} finally {
  if (proc) await encerrarServidor(proc).catch(() => {});
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas — DIR ${DIR}`);
process.exit(fail ? 1 : 0);
