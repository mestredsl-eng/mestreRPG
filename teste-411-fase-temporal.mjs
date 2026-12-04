#!/usr/bin/env node
// FASE-TEMPO (contrato TG #522, comentário 7422172095):
//  - horaMundo/faseTemporalMundo: bordas 19:59→20:00 noturno,
//    05:59→06:00 diurno, mundoAgora negativo/zero.
//  - GET /campaigns/:id/relogio expõe `fase` canônica do servidor.
//  - Avanço manual pode virar a fase (prova de fonte única).
// Servidor+SQLite 100% descartáveis.
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, encerrarServidor, limparDir, req,
} from "./teste-base.mjs";
import {
  horaMundo, faseTemporalMundo, DIA_MUNDO_MS, HORA_MUNDO_MS,
} from "./servidor/dist/lib/relogio-mundo.js";

const DIR = dirTeste("fase-temporal");
const BANCO = join(DIR, "mestre-rpg.db");
const ARQ = join(DIR, "arquivos");
const BKS = join(DIR, "backups");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;
let pass = 0, fail = 0;
const t = (n, c, x = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, x); } };
const sec = (n) => console.log("\n== " + n + " ==");
const H = HORA_MUNDO_MS;

try {
  sec("A. Borda da fase — funções puras");
  // hora 19:59 do ciclo → diurno; 20:00 → noturno
  t("19:59 diurno", faseTemporalMundo(19 * H + 59 * 60_000) === "diurno");
  t("20:00 noturno", faseTemporalMundo(20 * H) === "noturno");
  t("23:59 noturno", faseTemporalMundo(23 * H + 59 * 60_000) === "noturno");
  t("00:00 noturno", faseTemporalMundo(0) === "noturno");
  t("05:59 noturno", faseTemporalMundo(5 * H + 59 * 60_000) === "noturno");
  t("06:00 diurno", faseTemporalMundo(6 * H) === "diurno");
  t("12:00 diurno", faseTemporalMundo(12 * H) === "diurno");
  // mundoAgora negativo — módulo euclidiano, nunca hora negativa
  t("negativo -1h → hora 23 noturno", horaMundo(-H) === 23 && faseTemporalMundo(-H) === "noturno");
  t("negativo -19h → hora 5 noturno", horaMundo(-19 * H) === 5 && faseTemporalMundo(-19 * H) === "noturno");
  t("ciclo seguinte preserva fase", faseTemporalMundo(DIA_MUNDO_MS + 12 * H) === "diurno");

  sec("B. GET /relogio expõe fase canônica");
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: ARQ, backups: BKS });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, { jogadores: { j1: "ft_j1" } });
  const M = c.cookieMestre, CID = c.campId;
  await ativarMundoVivo(BASE, M, CID);

  let rv = await req(BASE, "GET", `/campaigns/${CID}/relogio`, { cookie: M });
  t("GET 200 com fase", rv.status === 200 && (rv.json?.fase === "diurno" || rv.json?.fase === "noturno"),
    `${rv.status} ${JSON.stringify(rv.json).slice(0, 160)}`);
  const fase0 = rv.json?.fase;
  // consistência: fase retornada == faseTemporalMundo(mundoAgora) do mesmo payload
  t("fase coerente com mundoAgora", fase0 === faseTemporalMundo(rv.json.mundoAgora),
    `fase=${fase0} mundoAgora=${rv.json?.mundoAgora}`);

  sec("C. Avanço pode virar a fase (fonte única)");
  // Descobre quantas horas faltam para a próxima virada a partir de mundoAgora
  const horaAtual = horaMundo(rv.json.mundoAgora);
  const proximaVirada = horaAtual < 20 ? 20 - horaAtual : 24 - horaAtual + 20; // até 20:00
  const horasAvanco = Math.min(proximaVirada + 1, 24 * 30); // +1h de margem
  rv = await req(BASE, "POST", `/campaigns/${CID}/relogio/avancar`, {
    cookie: M,
    body: { tipo: "periodo", periodo: { horas: horasAvanco }, comandoId: "ft-av1" },
  });
  t("avanço aceito", rv.status === 200, `${rv.status} ${JSON.stringify(rv.json).slice(0, 160)}`);
  rv = await req(BASE, "GET", `/campaigns/${CID}/relogio`, { cookie: M });
  const fase1 = rv.json?.fase;
  t("fase após avanço = faseTemporalMundo(mundoDepois)", fase1 === faseTemporalMundo(rv.json.mundoAgora),
    `fase=${fase1} hora=${horaMundo(rv.json.mundoAgora)}`);
  t("virada observável ou preservada coerente", fase1 === "noturno" || fase0 === fase1,
    `antes=${fase0} depois=${fase1} hora=${horaMundo(rv.json.mundoAgora)}`);
} catch (e) {
  fail++;
  console.log("FALHOU exceção:", e?.message ?? e);
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
  console.log(`\n${pass} ok, ${fail} falhas`);
  process.exit(fail ? 1 : 0);
}
