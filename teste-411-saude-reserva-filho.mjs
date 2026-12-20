// Sonda FILHO — #619 (fix saude: impedir conclusão de reservas encerradas).
// Vetores não cobertos pela suíte do PAI (teste-411-cv1-saude):
//  A) reserva 'em_curso' e 'confirmada' ainda concluem (caminho feliz
//     dos status intermediários aceitos pelo novo gate);
//  B) duplo concluir no MESMO atendimento → replay idempotente 200,
//     nunca 409 nem segundo prontuário/cobrança;
//  C) status do booking vira 'realizada' após concluir.
import crypto from "node:crypto";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-saude-reserva-filho");
const BANCO = `${DIR}/teste.db`;
const ARQ = `${DIR}/arq`, BKS = `${DIR}/bks`;

await prepararBanco(BANCO);
const porta = await portaLivre();
const BASE = `http://localhost:${porta}`;
let proc;
try {
  proc = subirServidor(porta, { banco: BANCO, arquivos: ARQ, backups: BKS });
  proc.stderr.on("data", () => {});
  await esperarSaudavel(BASE, proc);

  const cenario = await criarCenario(BASE, BANCO, { jogadores: { j1: "paciente_sf" } });
  const mestre = cenario.cookieMestre;
  const campId = cenario.campId;
  const j1 = cenario.jogadores.j1;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, mestre, campId);

  const sql1 = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).get(...a); db.close(); return r; };
  const qa = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).all(...a); db.close(); return r; };
  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };
  const agora = Date.now();

  sec("setup: hospital público + paciente");
  const terr = await R("POST", "/territorios", { cookie: mestre, body: { nome: "Cidade SF", slug: "cidade-sf" } });
  const terrId = terr.json?.territorio?.id ?? terr.json?.id;
  const hosp = await R("POST", "/lugares", { cookie: mestre, body: { nome: "Hospital SF", tipo: "hospital", territoryId: terrId } });
  const hospId = hosp.json?.lugar?.id ?? hosp.json?.id;
  const char1 = cenario.novoPersonagem(j1.membershipId, "Paciente SF");
  exec(`insert into financial_accounts (id,campaign_id,character_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    crypto.randomUUID(), campId, char1, "banco", "Conta SF", 100000, "BRL", "{}", agora, agora);
  const erarioId = crypto.randomUUID();
  exec(`insert into financial_accounts (id,campaign_id,territory_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    erarioId, campId, terrId, "tesouraria", "Erário SF", 0, "BRL", "{}", agora, agora);

  const relogio = await R("GET", "/relogio", { cookie: mestre });
  const mundo0 = relogio.json?.mundoAgora ?? 0;
  const booking = async (tag) => {
    const r = await R("POST", "/bookings", { cookie: j1.cookie, body: {
      resourceType: "world_place", resourceId: hospId, customerType: "personagem", customerId: char1,
      startMundoMs: mundo0 + 60000 + tag * 100000, endMundoMs: mundo0 + 3660000 + tag * 100000,
    } });
    return r.json?.booking?.id;
  };
  const concluir = (id, requestId) => R("POST", `/saude/atendimentos/${id}/concluir`, { cookie: mestre, body: { diagnostico: `dx-${id.slice(0, 6)}`, tratamento: "repouso", requestId } });

  sec("A — status intermediários aceitos");
  const bkCurso = await booking(1);
  exec("update bookings set status='em_curso' where id=?", bkCurso);
  let r = await concluir(bkCurso);
  t("em_curso → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  t("booking virou 'realizada'", sql1("select status from bookings where id=?", bkCurso)?.status === "realizada");

  const bkConf = await booking(2);
  exec("update bookings set status='confirmada' where id=?", bkConf);
  r = await concluir(bkConf);
  t("confirmada → 201", r.status === 201, `${r.status}`);
  t("booking2 'realizada'", sql1("select status from bookings where id=?", bkConf)?.status === "realizada");

  sec("B — duplo concluir: mesmo requestId → replay; divergente → 409");
  const bkReplay = await booking(3);
  r = await concluir(bkReplay, "sf-req-1");
  t("1º concluir → 201", r.status === 201, `${r.status}`);
  const r2 = await concluir(bkReplay, "sf-req-1");
  t("mesmo requestId → 200 replay", r2.status === 200 && r2.json?.replay === true, `${r2.status} ${JSON.stringify(r2.json).slice(0, 160)}`);
  const r3 = await concluir(bkReplay, "sf-req-2");
  t("requestId divergente → 409 atendimento_ja_concluido", r3.status === 409 && r3.json?.erro === "atendimento_ja_concluido",
    `${r3.status} ${JSON.stringify(r3.json).slice(0, 160)}`);
  const dadosFim = JSON.parse(sql1("select dados from bookings where id=?", bkReplay)?.dados ?? "{}");
  t("prontuário único gravado", !!dadosFim?.saude?.concluido_em_mundo_ms && dadosFim?.saude?.request_id === "sf-req-1",
    JSON.stringify(dadosFim?.saude).slice(0, 160));
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n${pass} ok / ${fail} falhas`);
process.exit(fail ? 1 : 0);
