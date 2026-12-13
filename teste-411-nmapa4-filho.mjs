// Sonda FILHO N-MAPA-4 (#555): marcadores de mapa (pistas/evidências) —
// visibilidade por alcance perceptível + descoberta por personagem,
// sigilo de campos administrativos, authz dos endpoints de gestão,
// arquivamento e concorrência otimista.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-nmapa4-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, { jogadores: { j1: "nm4_j1", j2: "nm4_j2" } });
  const { campId, cookieMestre } = c;
  const j1 = c.jogadores.j1, j2 = c.jogadores.j2;
  const p1 = c.novoPersonagem(j1.membershipId, "P1 NM4");
  const p2 = c.novoPersonagem(j2.membershipId, "P2 NM4");
  const db = abrirDb(BANCO);
  const agora = Date.now();
  const A = crypto.randomUUID(), B = crypto.randomUUID(), D = crypto.randomUUID();
  const place = (id, nome, vizinhos) =>
    db.prepare("insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)")
      .run(id, campId, nome, "poi", "livre", JSON.stringify({ vizinhos }), 0, agora, agora);
  place(A, "Praca NM4", [B]);
  place(B, "Beco NM4", []);
  place(D, "Ermo NM4", []); // isolado — fora do alcance de todos
  db.prepare("update characters set current_place_id=? where id=?").run(A, p1);
  db.prepare("update characters set current_place_id=? where id=?").run(B, p2);

  const mk = (id, over) => {
    const base = {
      tipo: "pista", titulo: id.slice(0, 8), descricao: "", placeId: null,
      deathOccurrenceId: null, posX: null, posY: null,
      visibilidade: "mestre", descobertoPor: "[]", arquivado: 0,
      createdAt: agora, updatedAt: agora,
    };
    const row = { ...base, ...over };
    db.prepare(`insert into map_markers (id,campaign_id,tipo,titulo,descricao,place_id,death_occurrence_id,pos_x,pos_y,visibilidade,descoberto_por,arquivado,created_at,updated_at)
      values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(id, campId, row.tipo, row.titulo, row.descricao, row.placeId, row.deathOccurrenceId,
        row.posX, row.posY, row.visibilidade, row.descobertoPor, row.arquivado, row.createdAt, row.updatedAt);
    return id;
  };
  const M_PUB_A  = mk(crypto.randomUUID(), { placeId: A, visibilidade: "publica", titulo: "pub-em-A" });
  const M_DESC_B = mk(crypto.randomUUID(), { placeId: B, visibilidade: "descoberta", descobertoPor: JSON.stringify([p2]), titulo: "desc-B-p2" });
  const M_DESC_L = mk(crypto.randomUUID(), { placeId: null, visibilidade: "descoberta", descobertoPor: JSON.stringify([p1]), titulo: "desc-livre-p1" });
  const M_MESTRE = mk(crypto.randomUUID(), { placeId: A, visibilidade: "mestre", titulo: "so-mestre" });
  const M_ARQ    = mk(crypto.randomUUID(), { placeId: B, visibilidade: "publica", arquivado: 1, titulo: "arquivada" });
  const M_ERMO   = mk(crypto.randomUUID(), { placeId: D, visibilidade: "publica", titulo: "pub-ermo" });
  db.close();

  const R = (cookie, qs) => req(BASE, "GET", `/campaigns/${campId}/mapa${qs}`, { cookie });
  const ids = (m) => (m?.marcadores ?? []).map((x) => x.titulo).sort();

  sec("A. projeção do jogador p1 (em A, alcance {A,B})");
  {
    const r = await R(j1.cookie, `?personagem=${p1}`);
    const m = r.json;
    t("200", r.status === 200, `${r.status}`);
    const titulos = ids(m);
    t("vê pub-em-A + desc-livre-p1", titulos.includes("pub-em-A") && titulos.includes("desc-livre-p1"), JSON.stringify(titulos));
    t("NÃO vê desc-B-p2 (B no alcance mas p1 não descobriu)", !titulos.includes("desc-B-p2"), "");
    t("NÃO vê so-mestre", !titulos.includes("so-mestre"), "");
    t("NÃO vê arquivada", !titulos.includes("arquivada"), "");
    t("NÃO vê pub-ermo (D fora do alcance)", !titulos.includes("pub-ermo"), "");
    const mk0 = (m?.marcadores ?? [])[0];
    t("projeção sem campos admin (visibilidade/descobertoPor/arquivado)",
      mk0 && !("visibilidade" in mk0) && !("descobertoPor" in mk0) && !("arquivado" in mk0), JSON.stringify(mk0));
  }

  sec("B. projeção do jogador p2 (em B, alcance {B})");
  {
    const r = await R(j2.cookie, `?personagem=${p2}`);
    const titulos = ids(r.json);
    t("vê desc-B-p2 (descobriu + B no alcance)", titulos.includes("desc-B-p2"), JSON.stringify(titulos));
    t("NÃO vê pub-em-A (A fora do alcance de B)", !titulos.includes("pub-em-A"), "");
    t("NÃO vê desc-livre-p1", !titulos.includes("desc-livre-p1"), "");
    t("NÃO vê pub-ermo", !titulos.includes("pub-ermo"), "");
  }

  sec("C. visão mestre");
  {
    const r = await R(cookieMestre, `?personagem=${p1}&visao=mestre`);
    const titulos = ids(r.json);
    t("mestre vê TODOS incl. arquivada (admin)",
      ["pub-em-A", "desc-B-p2", "desc-livre-p1", "so-mestre", "pub-ermo", "arquivada"].every((x) => titulos.includes(x)),
      JSON.stringify(titulos));
  }

  sec("D. endpoints de gestão — authz");
  {
    const g = await req(BASE, "GET", `/campaigns/${campId}/mapa/marcadores`, { cookie: j1.cookie });
    t("GET /mapa/marcadores jogador → 403", g.status === 403, `${g.status}`);
    const p = await req(BASE, "POST", `/campaigns/${campId}/mapa/marcadores`, { cookie: j1.cookie, body: { tipo: "pista", titulo: "x" } });
    t("POST jogador → 403", p.status === 403, `${p.status}`);
    const pa = await req(BASE, "PATCH", `/campaigns/${campId}/mapa/marcadores/${M_PUB_A}`, { cookie: j1.cookie, body: { titulo: "hack" } });
    t("PATCH jogador → 403", pa.status === 403, `${pa.status}`);
    const gM = await req(BASE, "GET", `/campaigns/${campId}/mapa/marcadores`, { cookie: cookieMestre });
    t("GET mestre → 200 lista admin", gM.status === 200 && Array.isArray(gM.json?.marcadores ?? gM.json), `${gM.status} ${JSON.stringify(gM.json).slice(0, 150)}`);
  }

  sec("E. criação/edição mestre + concorrência otimista");
  {
    const novo = await req(BASE, "POST", `/campaigns/${campId}/mapa/marcadores`, {
      cookie: cookieMestre,
      body: { tipo: "evidencia", titulo: "Peca NM4", placeId: A, posX: 0.1, posY: 0.2, visibilidade: "descoberta", descobertoPor: [p1] },
    });
    t("POST mestre → 201", novo.status === 201, `${novo.status} ${JSON.stringify(novo.json)}`);
    const idNovo = novo.json?.id;
    const r1 = await R(j1.cookie, `?personagem=${p1}`);
    t("marcador novo visível p/ p1 (descoberta+alcance)", ids(r1.json).includes("Peca NM4"), JSON.stringify(ids(r1.json)));
    const r2 = await R(j2.cookie, `?personagem=${p2}`);
    t("NÃO visível p/ p2", !ids(r2.json).includes("Peca NM4"), "");
    // expectedUpdatedAt stale
    const patch1 = await req(BASE, "PATCH", `/campaigns/${campId}/mapa/marcadores/${idNovo}`, {
      cookie: cookieMestre, body: { titulo: "Peca v2", expectedUpdatedAt: "2000-01-01T00:00:00.000Z" },
    });
    t("PATCH com expectedUpdatedAt velho → conflito/erro", [400, 409, 412].includes(patch1.status), `${patch1.status} ${JSON.stringify(patch1.json).slice(0, 120)}`);
    // arquivar → some da projeção
    const arq = await req(BASE, "PATCH", `/campaigns/${campId}/mapa/marcadores/${idNovo}`, {
      cookie: cookieMestre, body: { arquivado: true, expectedUpdatedAt: novo.json?.updatedAt },
    });
    const r3 = await R(j1.cookie, `?personagem=${p1}`);
    t("após arquivar some da projeção", !ids(r3.json).includes("Peca v2") && !ids(r3.json).includes("Peca NM4"), `${arq.status} ${JSON.stringify(ids(r3.json))}`);
  }

  sec("F. payload admin não vaza na projeção do jogador");
  {
    const r = await R(j1.cookie, `?personagem=${p1}`);
    const bruto = JSON.stringify(r.json);
    t("sem deathOccurrenceId/descobertoPor no payload", !bruto.includes("deathOccurrenceId") && !bruto.includes("descobertoPor"), bruto.slice(0, 200));
  }
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n===== ${pass} passaram / ${fail} falharam =====`);
process.exit(fail ? 1 : 0);
