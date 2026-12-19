import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { validarPastaMigracoes } from "./validar-migrations.mjs";
import { exigirSemPublicacaoPendente } from "./recuperar-publicacao-migrations.mjs";
import { adquirirBloqueioGeracao } from "./bloqueio-geracao.mjs";
import { prepararSnapshotsV7ParaKitLegado, restaurarSnapshotsV7AposKitLegado } from "./drizzle-snapshot-bridge.mjs";

const serverDir = fileURLToPath(new URL("../", import.meta.url));
const migrationsDir = path.join(serverDir, "migrations");
// Check usa o mesmo lock exclusivo do gerador: não pode copiar migrations
// enquanto db:generate está publicando SQL/snapshot/journal, nem deixar um
// gerador começar depois da checagem do manifesto.
const liberarBloqueio = adquirirBloqueioGeracao(
  path.join(serverDir, ".drizzle-generate.lock"),
  { operacao: "db:check" },
);
process.once("exit", liberarBloqueio);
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
    candidatos.push(path.join(path.dirname(entrada), "bin.cjs"), entrada);
  } catch {}
  const bin = candidatos.find((c) => fs.existsSync(c) && fs.statSync(c).isFile());
  if (!bin) throw new Error("Não foi possível localizar drizzle-kit/bin.cjs no node_modules do workspace.");
  return bin;
}

function executar(bin, args) {
  const r = spawnSync(process.execPath, [bin, ...args], {
    cwd: serverDir, encoding: "utf8", env: process.env, timeout: 60_000,
  });
  if (r.stdout) process.stdout.write(r.stdout);
  if (r.stderr) process.stderr.write(r.stderr);
  if (r.error) throw r.error;
  const saida = `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
  if (r.status !== 0) throw new Error(`drizzle-kit ${args[0]} terminou com código ${r.status ?? "desconhecido"}.`);
  if (/(?:unsupported version|Error:|Error\s+code:|ERR_[A-Z_]+|ENOENT:|TypeError:)/i.test(saida)) {
    throw new Error(`drizzle-kit ${args[0]} reportou erro no output, apesar do código de saída zero.`);
  }
}

function gravarConfig(configPath, outRelativo) {
  fs.writeFileSync(configPath, `import { defineConfig } from "drizzle-kit";
export default defineConfig({
  dialect: "sqlite",
  schema: "./src/db/schema.ts",
  out: ${JSON.stringify(outRelativo)},
  dbCredentials: { url: ":memory:" },
});
`, "utf8");
}

function validarOriginal() {
  const resultado = validarPastaMigracoes(migrationsDir);
  if (!resultado.ok) throw new Error(`Cadeia original inválida: ${resultado.erros.join("; ")}`);
  return resultado;
}

exigirSemPublicacaoPendente(migrationsDir);
const inicial = validarOriginal();
const temporario = fs.mkdtempSync(path.join(serverDir, ".drizzle-check-"));
const outDir = path.join(temporario, "migrations");
// Config dentro do diretório privado criado por mkdtemp: nome e posse
// pertencem exclusivamente a esta execução, sem colisão por PID.
const configPath = path.join(temporario, "drizzle.config.ts");
const outRelativo = `./${path.relative(serverDir, outDir).split(path.sep).join("/")}`;

try {
  fs.cpSync(migrationsDir, outDir, { recursive: true });
  const antes = prepararSnapshotsV7ParaKitLegado(outDir);
  gravarConfig(configPath, outRelativo);
  executar(localizarDrizzleBin(), ["check", `--config=${configPath}`]);
  restaurarSnapshotsV7AposKitLegado(outDir, antes);

  const depois = validarPastaMigracoes(outDir);
  if (!depois.ok) throw new Error(`A validação Drizzle deixou a cadeia temporária inválida: ${depois.erros.join("; ")}`);

  console.log(
    `drizzle-kit check aprovado com ponte temporária: ${inicial.total} migrations, `
    + `snapshots v6=${inicial.snapshotsV6}, v7=${inicial.snapshotsV7}; `
    + "nenhum snapshot original foi modificado.",
  );
} catch (erro) {
  console.error(erro?.message ?? erro);
  process.exitCode = 1;
} finally {
  fs.rmSync(temporario, { recursive: true, force: true });
}
