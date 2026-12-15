import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { validarPastaMigracoes } from "./validar-migrations.mjs";

const serverDir = fileURLToPath(new URL("../", import.meta.url));
const migrationsDir = path.join(serverDir, "migrations");
const require = createRequire(import.meta.url);

function localizarDrizzleBin() {
  const candidatos = [
    path.resolve(serverDir, "../node_modules/drizzle-kit/bin.cjs"),
    path.resolve(serverDir, "node_modules/drizzle-kit/bin.cjs"),
  ];
  try {
    const pacote = require.resolve("drizzle-kit/package.json");
    candidatos.push(path.join(path.dirname(pacote), "bin.cjs"));
  } catch {}
  try {
    const entrada = require.resolve("drizzle-kit");
    candidatos.push(path.join(path.dirname(entrada), "bin.cjs"));
    candidatos.push(entrada);
  } catch {}
  const bin = candidatos.find((candidato) => fs.existsSync(candidato) && fs.statSync(candidato).isFile());
  if (!bin) throw new Error("Não foi possível localizar drizzle-kit/bin.cjs no node_modules do workspace.");
  return bin;
}

function manifestarArquivos(diretorio) {
  const resultado = new Map();
  function percorrer(atual, prefixo = "") {
    for (const item of fs.readdirSync(atual, { withFileTypes: true })) {
      const relativo = path.posix.join(prefixo, item.name);
      const absoluto = path.join(atual, item.name);
      if (item.isDirectory()) percorrer(absoluto, relativo);
      else if (item.isFile()) resultado.set(relativo, fs.readFileSync(absoluto));
    }
  }
  percorrer(diretorio);
  return resultado;
}

const inicial = validarPastaMigracoes(migrationsDir);
if (!inicial.ok) {
  console.error("Cadeia de migrations inválida:");
  for (const erro of inicial.erros) console.error(` - ${erro}`);
  process.exit(1);
}

const temporario = fs.mkdtempSync(path.join(serverDir, ".drizzle-verify-"));
const outDir = path.join(temporario, "migrations");
const outRelativo = `./${path.relative(serverDir, outDir).split(path.sep).join("/")}`;
const configPath = path.join(serverDir, `.drizzle-verify-${process.pid}.config.ts`);
try {
  fs.cpSync(migrationsDir, outDir, { recursive: true });
  const antes = manifestarArquivos(outDir);
  const config = `import { defineConfig } from "drizzle-kit";
export default defineConfig({
  dialect: "sqlite",
  schema: "./src/db/schema.ts",
  out: ${JSON.stringify(outRelativo)},
  dbCredentials: { url: ":memory:" },
});
`;
  fs.writeFileSync(configPath, config, "utf8");

  const bin = localizarDrizzleBin();
  const resultado = spawnSync(process.execPath, [bin, "generate", `--config=${configPath}`], {
    cwd: serverDir,
    encoding: "utf8",
    env: process.env,
    timeout: 60_000,
  });
  if (resultado.stdout) process.stdout.write(resultado.stdout);
  if (resultado.stderr) process.stderr.write(resultado.stderr);
  if (resultado.error) throw resultado.error;
  const saida = `${resultado.stdout ?? ""}\\n${resultado.stderr ?? ""}`;
  if (resultado.status !== 0) throw new Error(`drizzle-kit generate em cópia temporária terminou com código ${resultado.status ?? "desconhecido"}.`);
  if (/(?:^|\\n)(?:Error:|Error\\s+code:|ERR_[A-Z_]+|ENOENT:)/m.test(saida)) {
    throw new Error("drizzle-kit generate reportou erro mesmo sem código de saída diferente de zero.");
  }

  const depois = validarPastaMigracoes(outDir);
  if (!depois.ok) throw new Error(`A geração temporária deixou uma cadeia inválida: ${depois.erros.join("; ")}`);
  const apos = manifestarArquivos(outDir);
  const alterados = [];
  const removidos = [];
  const adicionados = [];
  for (const [nome, bytes] of antes) {
    if (!apos.has(nome)) removidos.push(nome);
    else if (!bytes.equals(apos.get(nome))) alterados.push(nome);
  }
  for (const nome of apos.keys()) if (!antes.has(nome)) adicionados.push(nome);
  if (removidos.length || alterados.length || adicionados.length) {
    throw new Error(
      "A schema atual não corresponde exatamente ao último snapshot; "
      + `removidos=[${removidos.join(", ")}], alterados=[${alterados.join(", ")}], novos=[${adicionados.join(", ")}]. `
      + "Nenhum arquivo da pasta original foi alterado.",
    );
  }

  console.log(
    `Geração Drizzle validada em cópia temporária: ${inicial.total} migrations, `
    + `snapshots v6=${inicial.snapshotsV6}, v7=${inicial.snapshotsV7}; schema sem drift.`,
  );
} catch (erro) {
  console.error(erro?.message ?? erro);
  process.exitCode = 1;
} finally {
  fs.rmSync(configPath, { force: true });
  fs.rmSync(temporario, { recursive: true, force: true });
}
