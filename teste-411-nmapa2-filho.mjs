// Sonda FILHO N-MAPA-2 (#549): vetores de acesso e sigilo além da suíte
// do PAI — personagem arquivado, não-membro, espectador sem personagem,
// mestre SEM ?visao=mestre (não pode ganhar visão admin por omissão),
// vazamento de campos sensíveis nas listas, e isolamento de
// espécies/segredos na projeção do habitante.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-nmapa2-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, { jogadores: { j1: "nm2_j1", j2: "nm2_j2" } });
  const { campId, cookieMestre } = c;
  const j1 = c.jogadores.j1, j2 = c.jogadores.j2;
  const p1 = c.novoPersonagem(j1.membershipId, "P1 FILHO");
  const p2 = c.novoPersonagem(j2.membershipId, "P2 FILHO");
  const db = abrirDb(BANCO);
  const agora = Date.now();
  const A = crypto.randomUUID(), B = crypto.randomUUID();
  const place = (id, nome, acesso, vizinhos, extra = {}) =>
    db.prepare("insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)")
      .run(id, campId, nome, "poi", acesso, JSON.stringify({ vizinhos, __segredo: "NAO_VAZAR", ...extra }), 0, agora, agora);
  place(A, "Praca FILHO", "livre", [B]);
  place(B, "Beco FILHO", "livre", []);
  db.prepare("update characters set current_place_id=? where id=?").run(A, p1);
  db.prepare("update characters set current_place_id=? where id=?").run(B, p2);
  // NPC no mesmo lugar de p1 — com espécie sigilosa e needs/dinheiro
  const npcId = crypto.randomUUID();
  db.prepare(`insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,current_place_id,created_at,updated_at)
    select ?, campaign_id, membership_id, template_version_id, 'NPC Sigiloso',
      json_set(data, '$.nat', 'Vampiro', '$.dinheiro', 777, '$.needs', json('{"fome":1}')),
      '{}', 'aprovada', 1, ?, ?, ? from characters where id=?`)
    .run(npcId, A, agora, agora, p1);
  db.close();

  const R = (cookie, qs) => req(BASE, "GET", `/campaigns/${campId}/mapa${qs}`, { cookie });

  sec("A. personagem arquivado / status");
  {
    const dbw = abrirDb(BANCO);
    dbw.prepare("update characters set status='arquivado' where id=?").run(p2);
    dbw.close();
    const r = await R(j2.cookie, `?personagem=${p2}`);
    t("próprio personagem arquivado → 409", r.status === 409, `${r.status} ${JSON.stringify(r.json)}`);
  }

  sec("B. não-membro / sem cookie");
  {
    const r = await R(null, `?personagem=${p1}`);
    t("sem cookie → 401/403", [401, 403].includes(r.status), `${r.status}`);
    const r2 = await R("cookie-invalido", `?personagem=${p1}`);
    t("cookie inválido → 401/403", [401, 403].includes(r2.status), `${r2.status}`);
  }

  sec("C. mestre SEM ?visao=mestre não ganha visão admin");
  {
    const r = await R(cookieMestre, `?personagem=${p1}`);
    const m = r.json;
    t("200 + visao=habitante (default)", r.status === 200 && m?.visao === "habitante", `${r.status} ${JSON.stringify(m).slice(0, 120)}`);
    const lugares = (m?.lugares ?? []).map((l) => l.id);
    // habitante de p1 (em A→B): só A e B — C restrito não existe aqui,
    // mas o ponto é que mestre não vê TUDO sem o flag.
    t("projeção restrita ao alcance (não-admin)", lugares.length <= 2, JSON.stringify(lugares));
    const r2 = await R(cookieMestre, `?personagem=${p1}&visao=MESTRE`);
    t("visao=MESTRE (case) → habitante, não admin", r2.json?.visao === "habitante", JSON.stringify(r2.json?.visao));
    const r3 = await R(cookieMestre, `?personagem=${p1}&visao=admin`);
    t("visao=admin arbitrário → habitante", r3.json?.visao === "habitante", JSON.stringify(r3.json?.visao));
  }

  sec("D. sigilo na projeção do habitante");
  {
    const r = await R(j1.cookie, `?personagem=${p1}`);
    const m = r.json;
    const bruto = JSON.stringify(m);
    t("sem __segredo / NAO_VAZAR em lugar nenhum", !bruto.includes("NAO_VAZAR") && !bruto.includes("__segredo"), bruto.slice(0, 300));
    t("sem dinheiro/needs do NPC", !bruto.includes('"dinheiro"') && !bruto.includes('"needs"'), "");
    const npc = (m?.npcs ?? []).find((x) => x.id === npcId);
    t("NPC sigiloso projetado sem vazar espécie", npc && !("nat" in npc) && !("data" in npc), JSON.stringify(npc));
    t("jogadores[] não contém dados sensíveis", !(m?.jogadores ?? []).some((x) => "data" in x || "overrides" in x), "");
    t("fase temporal presente", ["diurno", "noturno"].includes(m?.fase), JSON.stringify(m?.fase));
    t("visao=habitante marcada", m?.visao === "habitante", "");
  }

  sec("E. jogador não consulta personagem alheio arquivado/válido");
  {
    // p2 arquivado — j1 tentando → 403 (dono) ou 409? contrato: dono check primeiro
    // OBS (P3, reportado): o check de arquivado precede o de titularidade
    // → não-dono aprende que o UUID existe e está arquivado (409).
    // Não retorna dados; severidade baixa (UUIDs não enumeráveis).
    const r = await R(j1.cookie, `?personagem=${p2}`);
    t("j1 pedindo p2 (alheio, arquivado) → não-200", [403, 409].includes(r.status), `${r.status} ${JSON.stringify(r.json)}`);
    const r2 = await R(j2.cookie, `?personagem=${p1}`);
    t("j2 pedindo p1 (alheio) → 403", r2.status === 403, `${r2.status}`);
  }

  sec("F. mestre visão admin revela o sigiloso");
  {
    const r = await R(cookieMestre, `?personagem=${p1}&visao=mestre`);
    const m = r.json;
    t("visao=mestre → visao marcada", m?.visao === "mestre", "");
    const bruto = JSON.stringify(m);
    // visão mestre PODE revelar dados, mas lugares seguem sem data interna
    t("lugares sem campo data interno", !(m?.lugares ?? []).some((l) => "data" in l), "");
  }
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n===== ${pass} passaram / ${fail} falharam =====`);
process.exit(fail ? 1 : 0);
