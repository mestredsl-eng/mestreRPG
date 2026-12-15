// Smoke #522 — N-MAPA-2 endpoint GET /campaigns/:cid/mapa (contrato
// TG 7518184928): projeção de alcance perceptível por personagem.
// Jogador vê só o recorte do PRÓPRIO personagem (sem espécie alheia,
// sem lugares restritos); mestre ?visao=mestre vê projeção admin;
// fase temporal inclusa; acesso fail-closed.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";
import { validarMarcadoresPacote } from "./servidor/dist/lib/map-markers.js";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("522-n-mapa-2");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, { jogadores: { j1: "mapa_j1", j2: "mapa_j2" } });
  const { campId, cookieMestre } = c;
  const j1 = c.jogadores.j1, j2 = c.jogadores.j2;
  // charOk = primeiro personagem aprovado do jogador (criado no cenário?)
  const p1 = c.novoPersonagem(j1.membershipId, "P1 Mapa");
  const p2 = c.novoPersonagem(j2.membershipId, "P2 Mapa");
  const db = abrirDb(BANCO);
  const agora = Date.now();
  const place = (id, nome, acesso, vizinhos) =>
    db.prepare("insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)")
      .run(id, campId, nome, "poi", acesso, JSON.stringify({ vizinhos }), 0, agora, agora);
  const A = crypto.randomUUID(), B = crypto.randomUUID(), C = crypto.randomUUID(), D = crypto.randomUUID();
  place(A, "Praca Central", "livre", [B, C]);
  place(B, "Beco Norte", "livre", []);
  place(C, "Casa do Segredo", "restrito", []);
  place(D, "Fim do Mundo", "livre", []);
  db.prepare("update characters set current_place_id=? where id=?").run(A, p1);
  db.prepare("update characters set current_place_id=? where id=?").run(D, p2);
  db.close();
  t("fixture: 2 jogadores em places não-adjacentes", !!p1 && !!p2);

  sec("A0. integridade de marcadores ao importar pacote");
  const instanteMarcador = new Date(agora).toISOString();
  const marcadorValido = {
    id: crypto.randomUUID(), campaignId: campId, tipo: "pista", titulo: "Pista teste",
    descricao: "", placeId: A, deathOccurrenceId: null, posX: null, posY: null,
    visibilidade: "descoberta", descobertoPor: [p1], arquivado: false,
    createdAt: instanteMarcador, updatedAt: instanteMarcador,
  };
  const refsValidas = { lugarIds: new Set([A, B, C, D]), personagemIds: new Set([p1, p2]) };
  t("marcador com lugar e destinatário do pacote é válido",
    validarMarcadoresPacote([marcadorValido], campId, refsValidas));
  t("importação rejeita pista com lugar ausente da coleção worldPlaces",
    !validarMarcadoresPacote([{ ...marcadorValido, placeId: "lugar-ausente" }], campId, refsValidas));
  t("importação aceita descobridor órfão para reconciliar sem perder a pista",
    validarMarcadoresPacote([{ ...marcadorValido, descobertoPor: ["personagem-ausente"] }], campId, refsValidas));

  const R = (cookie, qs) => req(BASE, "GET", `/campaigns/${campId}/mapa${qs}`, { cookie });
  sec("A. gates de acesso");
  let r = await R(j1.cookie, "");
  t("sem ?personagem → 400", r.status === 400, `${r.status}`);
  r = await R(j1.cookie, `?personagem=${p2}`);
  t("jogador pedindo personagem alheio → 403", r.status === 403, `${r.status}`);
  r = await R(j1.cookie, `?personagem=${p1}&visao=mestre`);
  t("jogador forçando visao=mestre → 403", r.status === 403, `${r.status}`);
  r = await R(cookieMestre, `?personagem=${crypto.randomUUID()}`);
  t("personagem inexistente → 404", r.status === 404, `${r.status}`);

  sec("B. projeção do jogador j1 (em A)");
  r = await R(j1.cookie, `?personagem=${p1}`);
  const m1 = r.json;
  t("200 + visao=habitante + fase presente", r.status === 200 && m1?.visao === "habitante" && ["diurno", "noturno"].includes(m1?.fase), JSON.stringify(m1).slice(0, 200));
  const lugares1 = (m1?.lugares ?? []).map((l) => l.id).sort();
  t("lugares = A + B (vizinho livre), SEM C restrito e SEM D", JSON.stringify(lugares1) === JSON.stringify([A, B].sort()), JSON.stringify(lugares1));
  const jogadores1 = (m1?.jogadores ?? []).map((x) => x.id);
  const npcs1 = (m1?.npcs ?? []).map((x) => x.id);
  t("j2 em D NÃO aparece; npcs vazios", !jogadores1.includes(p2) && npcs1.length === 0, JSON.stringify({ jogadores1, npcs1 }));
  t("proprio = p1 self com placeId=A", m1?.proprio?.id === p1 && m1?.proprio?.placeId === A, JSON.stringify(m1?.proprio));
  t("resposta não vaza data interna dos lugares", !("data" in (m1?.lugares?.[0] ?? {})), "");

  sec("C. projeção do jogador j2 (em D, isolado)");
  r = await R(j2.cookie, `?personagem=${p2}`);
  const m2 = r.json;
  const lugares2 = (m2?.lugares ?? []).map((l) => l.id);
  t("j2 vê só D (sem vizinhos)", lugares2.length === 1 && lugares2[0] === D, JSON.stringify(lugares2));
  t("j1 em A NÃO aparece para j2", !(m2?.jogadores ?? []).some((x) => x.id === p1), "");

  sec("D. visão mestre");
  r = await R(cookieMestre, `?personagem=${p1}&visao=mestre`);
  const mm = r.json;
  const lugaresM = (mm?.lugares ?? []).map((l) => l.id).sort();
  t("mestre vê A+B+C (restrito revelado na visão admin)", JSON.stringify(lugaresM) === JSON.stringify([A, B, C].sort()), JSON.stringify(lugaresM));
  t("visao=mestre marcada", mm?.visao === "mestre", "");
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n===== ${pass} passaram / ${fail} falharam =====`);
process.exit(fail ? 1 : 0);
