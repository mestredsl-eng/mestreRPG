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
// A validação sintética lê a cadeia real para produzir cópias isoladas.
// Compartilha o lock com db:generate para impedir cópia no meio da publicação.
const liberarBloqueio = adquirirBloqueioGeracao(
  path.join(serverDir, ".drizzle-generate.lock"),
  { operacao: "db:verify-generate" },
);
process.once("exit", liberarBloqueio);
const schemaReal = path.join(serverDir, "src", "db", "schema.ts");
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

function executar(bin, configPath, schemaRelativo) {
  const r = spawnSync(process.execPath, [bin, "generate", `--config=${configPath}`], {
    cwd: serverDir, encoding: "utf8", env: process.env, timeout: 60_000,
  });
  if (r.stdout) process.stdout.write(r.stdout);
  if (r.stderr) process.stderr.write(r.stderr);
  if (r.error) throw r.error;
  const saida = `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
  if (r.status !== 0) throw new Error(`drizzle-kit generate terminou com código ${r.status ?? "desconhecido"}.`);
  if (/(?:unsupported version|Error:|Error\s+code:|ERR_[A-Z_]+|ENOENT:|TypeError:)/i.test(saida)) {
    throw new Error("drizzle-kit generate reportou erro no output, apesar do código de saída zero.");
  }
  if (!schemaRelativo) throw new Error("Schema de verificação não informado.");
}

function escreverConfig(configPath, outDir, schemaRelativo) {
  const outRelativo = `./${path.relative(serverDir, outDir).split(path.sep).join("/")}`;
  fs.writeFileSync(configPath, `import { defineConfig } from "drizzle-kit";
export default defineConfig({
  dialect: "sqlite",
  schema: ${JSON.stringify(schemaRelativo)},
  out: ${JSON.stringify(outRelativo)},
  dbCredentials: { url: ":memory:" },
});
`, "utf8");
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

function copiarMigrations(diretorio) {
  fs.mkdirSync(diretorio, { recursive: true });
  fs.cpSync(migrationsDir, diretorio, { recursive: true });
}

function validarGenuino(diretorio) {
  const r = validarPastaMigracoes(diretorio);
  if (!r.ok) throw new Error(`Geração temporária deixou cadeia inválida: ${r.erros.join("; ")}`);
  return r;
}

function verificarSemAlteracoes(antes, depois, contexto) {
  const alterados = [];
  const removidos = [];
  const adicionados = [];
  for (const [nome, bytes] of antes) {
    if (!depois.has(nome)) removidos.push(nome);
    else if (!bytes.equals(depois.get(nome))) alterados.push(nome);
  }
  for (const nome of depois.keys()) if (!antes.has(nome)) adicionados.push(nome);
  if (alterados.length || removidos.length || adicionados.length) {
    throw new Error(
      `${contexto}: o schema atual deveria estar sem drift; `
      + `removidos=[${removidos.join(", ")}], `
      + `alterados=[${alterados.join(", ")}], `
      + `novos=[${adicionados.join(", ")}].`,
    );
  }
}

function gerarNaCopia({ bin, stageDir, configPath, schemaRelativo }) {
  const ponte = prepararSnapshotsV7ParaKitLegado(stageDir);
  escreverConfig(configPath, stageDir, schemaRelativo);
  executar(bin, configPath, schemaRelativo);
  const resultadoPonte = restaurarSnapshotsV7AposKitLegado(stageDir, ponte);
  validarGenuino(stageDir);
  return resultadoPonte;
}

exigirSemPublicacaoPendente(migrationsDir);
const inicial = validarGenuino(migrationsDir);
const temporario = fs.mkdtempSync(path.join(serverDir, ".drizzle-verify-"));
// Configs e schema sentinela vivem no diretório privado criado por mkdtemp:
// nome e posse pertencem exclusivamente a esta execução, sem colisão por PID.
const configSemDrift = path.join(temporario, "config-clean.ts");
const configComDelta = path.join(temporario, "config-delta.ts");
const schemaTemporario = path.join(temporario, "schema-sentinel.ts");

try {
  const bin = localizarDrizzleBin();

  // 1. O schema real precisa gerar zero migrations e não modificar
  // nenhum SQL, snapshot ou journal original.
  const semDriftDir = path.join(temporario, "sem-drift", "migrations");
  copiarMigrations(semDriftDir);
  const antesSemDrift = manifestarArquivos(semDriftDir);
  const clean = gerarNaCopia({
    bin, stageDir: semDriftDir, configPath: configSemDrift, schemaRelativo: "./src/db/schema.ts",
  });
  if (clean.novas !== 0) {
    const journalGerado = JSON.parse(fs.readFileSync(path.join(semDriftDir, "meta", "_journal.json"), "utf8"));
    const novasEntradas = journalGerado.entries.slice(inicial.total);
    const diagnosticos = novasEntradas.map((entry) => {
      const arquivoSql = path.join(semDriftDir, `${entry.tag}.sql`);
      const sql = fs.existsSync(arquivoSql) ? fs.readFileSync(arquivoSql, "utf8") : "<SQL ausente>";
      return `tag=${entry.tag} idx=${entry.idx}\\n${sql.slice(0, 12000)}`;
    });
    const journalGerado = JSON.parse(fs.readFileSync(path.join(semDriftDir, "meta", "_journal.json"), "utf8"));
    const ultimaOriginal = journalGerado.entries[inicial.total - 2];
    const snapshotBasePath = path.join(semDriftDir, "meta", `${String(ultimaOriginal.idx).padStart(4, "0")}_snapshot.json`);
    const snapshotNovoPath = path.join(semDriftDir, "meta", `${novasEntradas[0].tag}_snapshot.json`);
    const snapshotBase = JSON.parse(fs.readFileSync(snapshotBasePath, "utf8"));
    const snapshotNovo = JSON.parse(fs.readFileSync(snapshotNovoPath, "utf8"));
    const diferencasSnapshot = [];
    for (const tabela of new Set([...Object.keys(snapshotBase.tables), ...Object.keys(snapshotNovo.tables)])) {
      const antes = snapshotBase.tables[tabela];
      const depois = snapshotNovo.tables[tabela];
      if (!antes || !depois) {
        diferencasSnapshot.push({ tabela, antes: Boolean(antes), depois: Boolean(depois) });
        continue;
      }
      for (const propriedade of new Set([...Object.keys(antes), ...Object.keys(depois)])) {
        if (JSON.stringify(antes[propriedade]) !== JSON.stringify(depois[propriedade])) {
          diferencasSnapshot.push({ tabela, propriedade, antes: antes[propriedade] ?? null, depois: depois[propriedade] ?? null });
        }
      }
    }
    throw new Error(
      "Schema real produziu migration inesperada na cópia sem drift.\\n"
      + diagnosticos.join("\\n--- migration adicional ---\\n")
      + `\\nDiferenças do snapshot por tabela/propriedade:\\n${JSON.stringify(diferencasSnapshot, null, 2)}`,
    );
  }
  verificarSemAlteracoes(antesSemDrift, manifestarArquivos(semDriftDir), "Validação sem drift");

  // 2. Adiciona uma tabela-sentinela APENAS numa cópia do schema, gera
  // uma migration real via CLI e prova que o novo snapshot volta a v7.
  const tabelaSentinela = `drizzle_verify_sentinel_${process.pid}`;
  const schemaOriginal = fs.readFileSync(schemaReal, "utf8");
  if (schemaOriginal.includes(`"${tabelaSentinela}"`)) throw new Error("Nome da tabela sentinela já existe.");
  fs.writeFileSync(
    schemaTemporario,
    `${schemaOriginal}\n\n// Tabela efêmera: valida o CLI; nunca entra no repositório.\n`
      + `export const __drizzleVerifySentinel = sqliteTable("${tabelaSentinela}", { id: text("id").primaryKey() });\n`,
    "utf8",
  );

  const comDeltaDir = path.join(temporario, "com-delta", "migrations");
  copiarMigrations(comDeltaDir);
  const antesComDelta = manifestarArquivos(comDeltaDir);
  const gerado = gerarNaCopia({
    bin,
    stageDir: comDeltaDir,
    configPath: configComDelta,
    schemaRelativo: `./${path.relative(serverDir, schemaTemporario).split(path.sep).join("/")}`,
  });
  const depoisComDelta = manifestarArquivos(comDeltaDir);
  const novos = [...depoisComDelta.keys()].filter((nome) => !antesComDelta.has(nome));
  const novosSql = novos.filter((nome) => nome.endsWith(".sql"));
  const novosSnapshots = novos.filter((nome) => /^meta\/\d{4}_snapshot\.json$/.test(nome));
  if (gerado.novas !== 1 || novosSql.length !== 1 || novosSnapshots.length !== 1) {
    throw new Error(
      `Teste sintético não gerou exatamente uma migration: novas=${gerado.novas}, `
      + `SQL=${novosSql.length}, snapshots=${novosSnapshots.length}.`,
    );
  }
  const snapshotGerado = JSON.parse(fs.readFileSync(path.join(comDeltaDir, novosSnapshots[0]), "utf8"));
  if (String(snapshotGerado.version) !== "7") {
    throw new Error("Snapshot gerado pelo Drizzle não foi restaurado para o formato v7.");
  }
  verificarSemAlteracoes(
    antesComDelta,
    new Map([...depoisComDelta].filter(([nome]) => !novos.includes(nome) && nome !== "meta/_journal.json")
      .concat([["meta/_journal.json", antesComDelta.get("meta/_journal.json")]])),
    "Teste sintético — histórico existente",
  );

  console.log(
    `Drizzle v7 validado: ${inicial.total} migrations históricas preservadas; `
    + "schema real sem drift; CLI também gerou 1 migration sintética em cópia isolada e restaurou snapshot v7.",
  );
} catch (erro) {
  console.error(erro?.message ?? erro);
  process.exitCode = 1;
} finally {
  fs.rmSync(temporario, { recursive: true, force: true });
}
