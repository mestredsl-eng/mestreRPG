// Sonda FILHO #634 — GET /campaigns/:id/lugares?projecao=mapa&incluirOcupantes
// Vetores: validação de params, paginação keyset de ocupantes, filtro de
// status, isolamento por campanha, authz mestre-only.
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

const DIR = dirTeste("411-atlas-ocupantes");
const BANCO = `${DIR}/mestre-rpg.db`;
let proc;
let pass = 0, fail = 0;
const t = (nome, ok, detalhe = "") => {
  if (ok) { pass++; console.log("  ok", nome); }
  else { fail++; console.log("  FALHOU", nome, detalhe); }
};

try {
  await prepararBanco(BANCO);
  const porta = await portaLivre();
  const base = `http://127.0.0.1:${porta}`;
  proc = subirServidor(porta, { banco: BANCO, arquivos: `${DIR}/arquivos`, backups: `${DIR}/backups` });
  await esperarSaudavel(base, proc);

  const c = await criarCenario(base, BANCO, { jogadores: { j1: "atlas_j1" } });
  const { campId, cookieMestre: mestre } = c;
  const j1 = c.jogadores.j1;
  const pJogador = c.novoPersonagem(j1.membershipId, "Explorador Atlas");
  const pMestre = c.personagemMestre ?? c.novoPersonagem(c.membMestre, "Mestre Atlas");

  // lugares + ocupantes
  const db = abrirDb(BANCO);
  const agora = Date.now();
  const lugarA = crypto.randomUUID(), lugarB = crypto.randomUUID(), lugarVazio = crypto.randomUUID();
  const insLugar = db.prepare(`insert into world_places
    (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at)
    values (?,?,?,?,?,?,?,?,?)`);
  insLugar.run(lugarA, campId, "Praca Atlas", "poi", "livre", "{}", 0, agora, agora);
  insLugar.run(lugarB, campId, "Beco Atlas", "poi", "livre", "{}", 0, agora + 1, agora + 1);
  insLugar.run(lugarVazio, campId, "Ermo Atlas", "poi", "livre", "{}", 0, agora + 2, agora + 2);
  db.prepare("update characters set current_place_id=? where id=?").run(lugarA, pJogador);
  db.prepare("update characters set current_place_id=? where id=?").run(lugarB, pMestre);
  // NPC arquivado no lugar A — não pode aparecer
  const npcArq = crypto.randomUUID();
  db.prepare(`insert into characters
    (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,
     current_place_id,created_at,updated_at)
    values (?,?,?,NULL,?,?,'{}','arquivado',1,?,?,?)`)
    .run(npcArq, campId, c.membMestre, "NPC Arquivado Atlas", "{}", lugarA, agora, agora);
  db.close();

  const L = (qs, opcoes = {}) => req(base, "GET", `/campaigns/${campId}/lugares?${qs}`, { cookie: opcoes.cookie ?? mestre });

  console.log("\n== A — validação de parâmetros ==");
  let r = await L("projecao=mapa&incluirOcupantes=talvez");
  t("A-1 incluirOcupantes inválido → 400", r.status === 400, `status=${r.status}`);
  r = await L("incluirOcupantes=true");
  t("A-2 incluirOcupantes sem projecao=mapa → 400", r.status === 400, `status=${r.status}`);
  r = await L("projecao=mapa&incluirOcupantes=true&limitePersonagens=0");
  t("A-3 limitePersonagens=0 → 400", r.status === 400, `status=${r.status}`);
  r = await L("projecao=mapa&incluirOcupantes=true&limitePersonagens=201");
  t("A-4 limitePersonagens=201 → 400", r.status === 400, `status=${r.status}`);
  r = await L("projecao=mapa&incluirOcupantes=true&limitePersonagens=abc");
  t("A-5 limitePersonagens não numérico → 400", r.status === 400, `status=${r.status}`);
  r = await L(`projecao=mapa&incluirOcupantes=true&cursorPersonagens=${"x".repeat(129)}`);
  t("A-6 cursorPersonagens >128 → 400", r.status === 400, `status=${r.status}`);
  r = await L("projecao=mapa&incluirOcupantes=true", { cookie: j1.cookie });
  t("A-7 jogador em projecao=mapa → 403", r.status === 403, `status=${r.status}`);

  console.log("\n== B — ocupantes por lugar e filtro de status ==");
  r = await L("projecao=mapa&incluirOcupantes=true&limite=50");
  const body = r.json ?? {};
  const ocupantes = body.personagens ?? [];
  t("B-1 mestre recebe ocupantes", r.status === 200 && Array.isArray(ocupantes), `status=${r.status}`);
  const noLugarA = ocupantes.filter((p) => p.currentPlaceId === lugarA);
  const noLugarB = ocupantes.filter((p) => p.currentPlaceId === lugarB);
  t("B-2 lugar A tem só o jogador aprovado", noLugarA.length === 1 && noLugarA[0].id === pJogador,
    JSON.stringify(noLugarA));
  t("B-3 lugar B tem o personagem do mestre", noLugarB.length === 1 && noLugarB[0].id === pMestre,
    JSON.stringify(noLugarB));
  t("B-4 NPC arquivado não aparece", !ocupantes.some((p) => p.id === npcArq),
    `ids=${ocupantes.map((p) => p.id).join(",")}`);
  t("B-5 lugar vazio não tem ocupante", !ocupantes.some((p) => p.currentPlaceId === lugarVazio), "");

  console.log("\n== C — paginação keyset de ocupantes ==");
  const p1 = await L("projecao=mapa&incluirOcupantes=true&limite=50&limitePersonagens=1");
  const pg1 = p1.json ?? {};
  t("C-1 limite=1 retorna 1 ocupante + cursor", (pg1.personagens ?? []).length === 1 && !!pg1.nextCursorPersonagens,
    `n=${(pg1.personagens ?? []).length} cursor=${pg1.nextCursorPersonagens}`);
  const p2 = await L(`projecao=mapa&incluirOcupantes=true&limite=50&limitePersonagens=1&cursorPersonagens=${encodeURIComponent(pg1.nextCursorPersonagens)}`);
  const pg2 = p2.json ?? {};
  const ids1 = new Set((pg1.personagens ?? []).map((p) => p.id));
  const dup = (pg2.personagens ?? []).filter((p) => ids1.has(p.id));
  t("C-2 página 2 sem duplicar ocupante", (pg2.personagens ?? []).length === 1 && dup.length === 0,
    JSON.stringify(pg2.personagens));
  t("C-3 fim da paginação → nextCursorPersonagens null", pg2.nextCursorPersonagens === null,
    `cursor=${pg2.nextCursorPersonagens}`);

  console.log("\n== D — sem flag, resposta não inclui ocupantes ==");
  r = await L("projecao=mapa&limite=50");
  t("D-1 sem incluirOcupantes não emite personagens", !("personagens" in (r.json ?? {})), JSON.stringify(Object.keys(r.json ?? {})));

  console.log(`\n=== RESULTADO: ${pass} ok / ${fail} falhas ===`);
} finally {
  try { proc && encerrarServidor(proc); } catch {}
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
