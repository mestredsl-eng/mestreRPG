// FILHO — probe dedicado do cenário C7: corrida de DUAS inicializações
// concorrentes no mesmo banco (trava .trava BEGIN EXCLUSIVE). Caracteriza
// se a falha "database is locked" em CI é flake, isolamento ou defeito.
// N iterações com banco fresco por iteração; isola por tmpdir próprio.
import { join } from "node:path";
import { mkdirSync } from "node:fs";
import { dirTeste, portaLivre, subirServidor, prepararBanco } from "./teste-base.mjs";

const N = Number(process.env.PROBE_N ?? 12);
const stats = { umaVenceu: 0, ambosMorreram: 0, ambosVivos: 0, timeout: 0 };
const falhas = [];

async function iterar(i) {
  const tmp = dirTeste("c7probe");
  const banco = join(tmp, "banco", "mestre-rpg.db");
  const arquivos = join(tmp, "arquivos");
  const backups = join(tmp, "backups");
  mkdirSync(join(tmp, "banco"), { recursive: true });
  // prepara migrations fora da corrida (bootstrap + migrate, como teste-base)
  try {
    await prepararBanco(banco);
  } catch (e) {
    console.log(`  [iter ${i}] prepararBanco falhou: ${String(e?.message ?? e).slice(0, 120)}`);
    return;
  }

  const [pa, pb] = await Promise.all([portaLivre(), portaLivre()]);
  const procs = [
    subirServidor(pa, { banco, arquivos, backups }),
    subirServidor(pb, { banco, arquivos, backups }),
  ];
  const limite = Date.now() + 30000;
  let vencedor = null;
  while (Date.now() < limite) {
    for (const [base, p] of [[`http://127.0.0.1:${pa}`, procs[0]], [`http://127.0.0.1:${pb}`, procs[1]]]) {
      try {
        const r = await fetch(base + "/api/health", { signal: AbortSignal.timeout(1200) });
        if (r.ok) { vencedor = { base, p }; break; }
      } catch {}
    }
    if (procs.every((p) => p.exitCode !== null)) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  let classificacao;
  if (vencedor) {
    stats.umaVenceu++;
    const perdedor = vencedor.p === procs[0] ? procs[1] : procs[0];
    // 'close' pode já ter disparado antes do listener — re-checa exitCode
    let fim;
    if (perdedor.exitCode !== null || perdedor.signalCode !== null) fim = "close";
    else {
      fim = await Promise.race([
        new Promise((r) => perdedor.once("close", () => r("close"))),
        new Promise((r) => setTimeout(() => r("timeout"), 15000)),
      ]);
      if (fim === "timeout" && (perdedor.exitCode !== null || perdedor.signalCode !== null)) fim = "close";
    }
    if (fim === "timeout") { stats.ambosVivos++; falhas.push({ i, tipo: "perdedor-nao-morreu", log: perdedor.mestreSaida }); }
    else {
      const causa = /instância|trava|locked/i.test(perdedor.mestreSaida?.err + perdedor.mestreSaida?.out ?? "") ? "trava-ok" : "causa-desconhecida";
      if (causa === "causa-desconhecida") falhas.push({ i, tipo: causa, exit: perdedor.exitCode, log: perdedor.mestreSaida });
    }
  } else if (procs.every((p) => p.exitCode !== null)) {
    stats.ambosMorreram++;
    falhas.push({ i, tipo: "ambos-morreram", logs: procs.map((p) => ({ exit: p.exitCode, sig: p.signalCode, out: (p.mestreSaida?.out ?? "").slice(-500), err: (p.mestreSaida?.err ?? "").slice(-500) })) });
  } else {
    stats.timeout++;
    falhas.push({ i, tipo: "timeout-sem-vencedor", exits: procs.map((p) => p.exitCode) });
  }
  for (const p of procs) { try { p.kill("SIGKILL"); } catch {} }
  await new Promise((r) => setTimeout(r, 150));
}

console.log(`C7 probe — ${N} iterações, banco fresco por iteração`);
for (let i = 0; i < N; i++) {
  await iterar(i);
  process.stdout.write(`  iter ${i + 1}/${N} ... ${JSON.stringify(stats)}\r`);
}
console.log(`\nRESULTADO C7: ${JSON.stringify(stats)}`);
for (const f of falhas.slice(0, 3)) {
  console.log(`--- falha iter ${f.i} (${f.tipo}) ---`);
  console.log(JSON.stringify(f, null, 1).slice(0, 3000));
}
process.exit(stats.ambosMorreram > 0 || stats.ambosVivos > 0 ? 1 : 0);
