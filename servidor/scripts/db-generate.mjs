import fs from "node:fs";
import os from "node:os";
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

function executarDrizzle(bin, args) {
  const resultado = spawnSync(process.execPath, [bin, ...args], {
    cwd: serverDir,
    stdio: "inherit",
    env: process.env,
  });
  if (resultado.error) throw resultado.error;
  return resultado.status ?? 1;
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

function validarOuFalhar(diretorio, fase) {
  const resultado = validarPastaMigracoes(diretorio);
  if (resultado.ok) return resultado;
  console.error(`Integridade das migrations falhou ${fase}:`);
  for (const erro of resultado.erros) console.error(` - ${erro}`);
  throw new Error("Cadeia SQL/snapshot/journal inconsistente.");
}

function restaurarBackup(backupDir) {
  fs.rmSync(migrationsDir, { recursive: true, force: true });
  fs.cpSync(backupDir, migrationsDir, { recursive: true });
}

const temporario = fs.mkdtempSync(path.join(os.tmpdir(), "mestre-db-generate-"));
const backupDir = path.join(temporario, "migrations-backup");
fs.cpSync(migrationsDir, backupDir, { recursive: true });
const antes = manifestarArquivos(migrationsDir);
let rollbackNecessario = false;

try {
  const antesValidado = validarOuFalhar(migrationsDir, "antes da geração");
  console.log(`Pré-verificação: ${antesValidado.total} migrations coerentes.`);

  const bin = localizarDrizzleBin();
  const check = executarDrizzle(bin, ["check"]);
  if (check !== 0) throw new Error("drizzle-kit check encontrou conflito ou erro na cadeia; geração cancelada.");

  rollbackNecessario = true;
  const codigo = executarDrizzle(bin, ["generate", ...process.argv.slice(2)]);
  if (codigo !== 0) throw new Error(`drizzle-kit generate terminou com código ${codigo}.`);

  const depoisValidado = validarOuFalhar(migrationsDir, "depois da geração");
  const depois = manifestarArquivos(migrationsDir);
  const alterados = [];
  const removidos = [];
  const adicionados = [];
  for (const [nome, bytes] of antes) {
    if (!depois.has(nome)) removidos.push(nome);
    else if (!bytes.equals(depois.get(nome)) && nome !== "meta/_journal.json") alterados.push(nome);
  }
  for (const nome of depois.keys()) if (!antes.has(nome)) adicionados.push(nome);

  let journalAntes;
  let journalDepois;
  try {
    journalAntes = JSON.parse(antes.get("meta/_journal.json").toString("utf8"));
    journalDepois = JSON.parse(depois.get("meta/_journal.json").toString("utf8"));
  } catch {
    throw new Error("Não foi possível comparar o journal antes/depois da geração.");
  }

  const prefixoPreservado = journalAntes.entries.every(
    (entry, index) => JSON.stringify(entry) === JSON.stringify(journalDepois.entries[index]),
  );
  const deltaEntradas = journalDepois.entries.length - journalAntes.entries.length;
  const novosSql = adicionados.filter((nome) => nome.endsWith(".sql"));
  const novosSnapshots = adicionados.filter((nome) => /^meta\/\d{4}_snapshot\.json$/.test(nome));

  const violacoes = [];
  if (removidos.length) violacoes.push(`arquivos removidos: ${removidos.join(", ")}`);
  if (alterados.length) violacoes.push(`artefatos preexistentes sobrescritos: ${alterados.join(", ")}`);
  if (!prefixoPreservado) violacoes.push("entradas antigas do journal foram alteradas ou reordenadas");
  if (deltaEntradas < 0 || deltaEntradas > 1) violacoes.push(`quantidade inesperada de entradas novas no journal: ${deltaEntradas}`);
  if (novosSql.length !== deltaEntradas) violacoes.push(`SQLs novos (${novosSql.length}) divergem do journal (${deltaEntradas})`);
  if (novosSnapshots.length !== deltaEntradas) violacoes.push(`snapshots novos (${novosSnapshots.length}) divergem do journal (${deltaEntradas})`);
  if (violacoes.length) {
    rollbackNecessario = true;
    throw new Error(`Pós-condição da geração violada: ${violacoes.join("; ")}.`);
  }

  rollbackNecessario = false;
  console.log(
    deltaEntradas === 0
      ? "drizzle-kit generate: schema sem alterações; nenhum artefato foi criado."
      : `drizzle-kit generate: migration ${novosSql[0]} criada e cadeia validada (${depoisValidado.total} entradas).`,
  );
} catch (erro) {
  if (rollbackNecessario) {
    try {
      restaurarBackup(backupDir);
      console.error("Artefatos de migrations restaurados ao estado anterior à execução.");
    } catch (restauracao) {
      console.error("ATENÇÃO: falha ao restaurar backup de migrations:", restauracao);
    }
  }
  console.error(erro?.message ?? erro);
  process.exitCode = 1;
} finally {
  fs.rmSync(temporario, { recursive: true, force: true });
}
