import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { substituirArquivoAtomico } from "./arquivo-atomico.mjs";
import { adquirirBloqueioGeracao } from "./bloqueio-geracao.mjs";
import {
  limparPublicacaoPendente,
  marcarPublicacaoPendente,
  recuperarPublicacaoPendente,
} from "./recuperar-publicacao-migrations.mjs";
import { validarPastaMigracoes } from "./validar-migrations.mjs";
import { copiarArtefatoNovo } from "./copiar-artefato-novo.mjs";
import { fsyncDiretorio } from "./fsync-diretorio.mjs";
import { prepararSnapshotsV7ParaKitLegado, restaurarSnapshotsV7AposKitLegado } from "./drizzle-snapshot-bridge.mjs";

const serverDir = fileURLToPath(new URL("../", import.meta.url));
const migrationsDir = path.join(serverDir, "migrations");

// O lock fica fora de migrations/ para nunca entrar em staging nem no journal.
const liberarBloqueioGeracao = adquirirBloqueioGeracao(path.join(serverDir, ".drizzle-generate.lock"));
process.once("exit", liberarBloqueioGeracao);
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

function lerJournal(bytes) {
  const journal = JSON.parse(bytes.toString("utf8"));
  if (!Array.isArray(journal?.entries)) throw new Error("Journal sem entries.");
  return journal;
}

const recuperacaoInicial = recuperarPublicacaoPendente(migrationsDir);
if (recuperacaoInicial.encontrada) {
  console.warn(
    recuperacaoInicial.confirmada
      ? "Publicação Drizzle anterior já estava confirmada; manifesto pendente removido."
      : "Publicação Drizzle interrompida recuperada; SQL/snapshot órfãos da tentativa anterior removidos.",
  );
}
const antesResultado = validarPastaMigracoes(migrationsDir);
if (!antesResultado.ok) throw new Error(`Cadeia original inválida: ${antesResultado.erros.join("; ")}`);

const temporario = fs.mkdtempSync(path.join(serverDir, ".drizzle-generate-"));
const stageDir = path.join(temporario, "migrations");
// Config dentro do diretório privado criado por mkdtemp: nome e posse
// pertencem exclusivamente a esta execução, sem colisão por PID.
const configPath = path.join(temporario, "drizzle.config.ts");
const outRelativo = `./${path.relative(serverDir, stageDir).split(path.sep).join("/")}`;
const antesBytes = manifestarArquivos(migrationsDir);
const criadosNaOrigem = [];

function limparStage() {
  fs.rmSync(temporario, { recursive: true, force: true });
}

try {
  fs.cpSync(migrationsDir, stageDir, { recursive: true });
  const ponte = prepararSnapshotsV7ParaKitLegado(stageDir);
  fs.writeFileSync(configPath, `import { defineConfig } from "drizzle-kit";
export default defineConfig({
  dialect: "sqlite",
  schema: "./src/db/schema.ts",
  out: ${JSON.stringify(outRelativo)},
  dbCredentials: { url: ":memory:" },
});
`, "utf8");

  const bin = localizarDrizzleBin();
  executar(bin, ["check", `--config=${configPath}`]);
  executar(bin, ["generate", `--config=${configPath}`, ...process.argv.slice(2)]);
  const geracao = restaurarSnapshotsV7AposKitLegado(stageDir, ponte);

  const depoisResultado = validarPastaMigracoes(stageDir);
  if (!depoisResultado.ok) throw new Error(`Cadeia gerada inválida: ${depoisResultado.erros.join("; ")}`);

  const depoisBytes = manifestarArquivos(stageDir);
  const removidos = [];
  const alterados = [];
  const adicionados = [];
  for (const [nome, bytes] of antesBytes) {
    if (!depoisBytes.has(nome)) removidos.push(nome);
    else if (!bytes.equals(depoisBytes.get(nome)) && nome !== "meta/_journal.json") alterados.push(nome);
  }
  for (const nome of depoisBytes.keys()) if (!antesBytes.has(nome)) adicionados.push(nome);

  const journalAntes = lerJournal(antesBytes.get("meta/_journal.json"));
  const journalDepois = lerJournal(depoisBytes.get("meta/_journal.json"));
  const prefixoPreservado = journalAntes.entries.every(
    (entry, index) => JSON.stringify(entry) === JSON.stringify(journalDepois.entries[index]),
  );
  const deltaEntradas = journalDepois.entries.length - journalAntes.entries.length;
  const novosSql = adicionados.filter((nome) => nome.endsWith(".sql"));
  const novosSnapshots = adicionados.filter((nome) => /^meta\/\d{4}_snapshot\.json$/.test(nome));
  const novosDesconhecidos = adicionados.filter((nome) =>
    !nome.endsWith(".sql") && !/^meta\/\d{4}_snapshot\.json$/.test(nome),
  );

  const violacoes = [];
  if (removidos.length) violacoes.push(`arquivos removidos: ${removidos.join(", ")}`);
  if (alterados.length) violacoes.push(`artefatos históricos sobrescritos: ${alterados.join(", ")}`);
  if (!prefixoPreservado) violacoes.push("entradas históricas do journal foram alteradas ou reordenadas");
  if (deltaEntradas < 0 || deltaEntradas > 1) violacoes.push(`quantidade inesperada de entradas novas: ${deltaEntradas}`);
  if (novosSql.length !== deltaEntradas) violacoes.push(`SQLs novos (${novosSql.length}) divergem do journal (${deltaEntradas})`);
  if (novosSnapshots.length !== deltaEntradas) violacoes.push(`snapshots novos (${novosSnapshots.length}) divergem do journal (${deltaEntradas})`);
  if (novosDesconhecidos.length) violacoes.push(`arquivos inesperados: ${novosDesconhecidos.join(", ")}`);
  if (geracao.novas !== deltaEntradas) violacoes.push("resultado da ponte diverge do delta do journal");
  if (violacoes.length) throw new Error(`Pós-condição da geração violada: ${violacoes.join("; ")}.`);

  // Só publica artefatos após a geração e a validação em staging.
  // SQL/snapshot são escritos primeiro; journal é o commit lógico final.
  // O manifesto permite recuperar uma interrupção abrupta entre a cópia dos
  // SQL/snapshots e o rename atômico do journal. A tag no journal é o commit.
  if (deltaEntradas === 1) {
    const tagsNovas = journalDepois.entries.slice(journalAntes.entries.length).map((entry) => entry.tag);
    marcarPublicacaoPendente(migrationsDir, tagsNovas);
  }
  for (const nome of adicionados) {
    if (nome === "meta/_journal.json") continue;
    const destino = path.join(migrationsDir, nome);
    copiarArtefatoNovo(path.join(stageDir, nome), destino, criadosNaOrigem);
  }
  const journalStage = path.join(stageDir, "meta", "_journal.json");
  const journalDestino = path.join(migrationsDir, "meta", "_journal.json");
  substituirArquivoAtomico(journalDestino, fs.readFileSync(journalStage));
  const final = validarPastaMigracoes(migrationsDir);
  if (!final.ok) throw new Error(`Cadeia publicada inválida: ${final.erros.join("; ")}`);
  limparPublicacaoPendente(migrationsDir);

  console.log(
    deltaEntradas === 0
      ? `drizzle-kit generate: schema sem alterações; cadeia v7 preservada (${final.total} migrations).`
      : `drizzle-kit generate: ${novosSql[0]} gerada e validada; ${final.total} migrations; snapshot promovido a v7.`,
  );
} catch (erro) {
  const journalOriginal = antesBytes.get("meta/_journal.json");
  let journalRestaurado = false;
  if (journalOriginal) {
    try {
      // Primeiro torna o journal anterior durável. Só depois é seguro apagar
      // SQL/snapshots publicados: uma queda nunca deve deixar journal novo
      // confirmando artefatos que o rollback já removeu.
      substituirArquivoAtomico(path.join(migrationsDir, "meta", "_journal.json"), journalOriginal);
      journalRestaurado = true;
    } catch (erroRestauracao) {
      console.error("Falha ao restaurar o journal anterior após erro:", erroRestauracao?.message ?? erroRestauracao);
    }
  }

  let rollbackDuravel = journalRestaurado;
  if (journalRestaurado) {
    const diretoriosAlterados = new Set();
    for (const arquivo of criadosNaOrigem) {
      try {
        fs.rmSync(arquivo, { force: true });
        diretoriosAlterados.add(path.dirname(arquivo));
      } catch (erroRemocao) {
        rollbackDuravel = false;
        console.error("Falha ao remover artefato da publicação revertida:", arquivo, erroRemocao?.message ?? erroRemocao);
      }
    }
    // Persistir as remoções da raiz e de meta/ antes de descartar o marcador.
    for (const diretorio of diretoriosAlterados) {
      try {
        fsyncDiretorio(diretorio);
      } catch (erroSync) {
        rollbackDuravel = false;
        console.error("Falha ao sincronizar diretório após rollback:", diretorio, erroSync?.message ?? erroSync);
      }
    }
  }

  // Se o journal não foi restaurado ou alguma remoção/sincronização falhou,
  // preserve o manifesto para a recuperação idempotente na próxima execução.
  if (journalRestaurado && rollbackDuravel) {
    try {
      limparPublicacaoPendente(migrationsDir);
    } catch (erroManifesto) {
      console.error("Falha ao concluir a limpeza do manifesto; recuperação pendente preservada:", erroManifesto?.message ?? erroManifesto);
    }
  }
  console.error(erro?.message ?? erro);
  process.exitCode = 1;
} finally {
  try {
    limparStage();
  } finally {
    liberarBloqueioGeracao();
  }
}
