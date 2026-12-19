import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ZERO_ID = "00000000-0000-0000-0000-000000000000";
const SUPPORTED_SNAPSHOT_VERSIONS = new Set(["6", "7"]);

function listarArquivos(diretorio) {
  try {
    return fs.readdirSync(diretorio, { withFileTypes: true })
      .filter((item) => item.isFile())
      .map((item) => item.name);
  } catch (erro) {
    if (erro?.code === "ENOENT") return null;
    throw erro;
  }
}

/**
 * Verifica a cadeia Drizzle sem abrir banco algum.
 * Gaps numéricos históricos são permitidos; idx precisa ser crescente e
 * cada SQL/snapshot precisa estar registrado exatamente uma vez no journal.
 */
export function validarPastaMigracoes(diretorio) {
  const erros = [];
  const avisos = [];
  const meta = path.join(diretorio, "meta");
  const journalPath = path.join(meta, "_journal.json");
  const sqlNames = listarArquivos(diretorio);
  const metaNames = listarArquivos(meta);

  if (!sqlNames) {
    return { ok: false, erros: [`Diretório de migrations ausente: ${diretorio}`], avisos, total: 0 };
  }
  if (!metaNames) {
    return { ok: false, erros: [`Diretório meta ausente: ${meta}`], avisos, total: 0 };
  }
  if (!metaNames.includes("_journal.json")) {
    return { ok: false, erros: [`Journal ausente: ${journalPath}`], avisos, total: 0 };
  }

  let journal;
  try {
    journal = JSON.parse(fs.readFileSync(journalPath, "utf8"));
  } catch (erro) {
    return {
      ok: false,
      erros: [`Journal JSON inválido: ${erro.message}`],
      avisos,
      total: 0,
    };
  }

  if (journal?.dialect !== "sqlite") erros.push("Journal deve declarar dialect=sqlite.");
  if (String(journal?.version) !== "7") erros.push("Journal deve usar formato Drizzle v7.");
  if (!Array.isArray(journal?.entries)) erros.push("Journal.entries deve ser um array.");

  const entries = Array.isArray(journal?.entries) ? journal.entries : [];
  const vistosIdx = new Set();
  const vistosTag = new Set();
  const vistosIds = new Set();
  const sqlEsperados = new Set();
  const snapshotsEsperados = new Set();
  let idxAnterior = -1;
  let quandoAnterior = -Infinity;
  let idAnterior = ZERO_ID;
  let snapshotsV6 = 0;
  let snapshotsV7 = 0;

  for (const [posicao, entry] of entries.entries()) {
    const local = `journal.entries[${posicao}]`;
    const idx = entry?.idx;
    const tag = entry?.tag;

    if (!Number.isSafeInteger(idx) || idx < 0 || idx > 9999) {
      erros.push(`${local}.idx inválido: ${String(idx)}`);
      continue;
    }
    const prefixo = String(idx).padStart(4, "0");
    if (vistosIdx.has(idx)) erros.push(`idx duplicado no journal: ${idx}`);
    vistosIdx.add(idx);
    if (idx <= idxAnterior) erros.push(`idx fora de ordem no journal: ${idx} após ${idxAnterior}`);
    idxAnterior = Math.max(idxAnterior, idx);

    if (typeof tag !== "string" || !new RegExp(`^${prefixo}_[a-zA-Z0-9_-]+$`).test(tag)) {
      erros.push(`${local}.tag incompatível com idx ${idx}: ${String(tag)}`);
      continue;
    }
    if (vistosTag.has(tag)) erros.push(`tag duplicada no journal: ${tag}`);
    vistosTag.add(tag);

    if (!SUPPORTED_SNAPSHOT_VERSIONS.has(String(entry?.version))) {
      erros.push(`${local}.version não suportada: ${String(entry?.version)}`);
    }
    if (!Number.isSafeInteger(entry?.when) || entry.when < 0) {
      erros.push(`${local}.when deve ser timestamp inteiro seguro não negativo para ${tag}`);
    } else {
      if (entry.when < quandoAnterior) erros.push(`timestamp fora de ordem no journal em ${tag}`);
      quandoAnterior = entry.when;
    }
    if (typeof entry?.breakpoints !== "boolean") {
      erros.push(`${local}.breakpoints deve ser boolean para ${tag}`);
    }

    const sqlName = `${tag}.sql`;
    const snapshotName = `${prefixo}_snapshot.json`;
    sqlEsperados.add(sqlName);
    snapshotsEsperados.add(snapshotName);

    const sqlPath = path.join(diretorio, sqlName);
    if (!fs.existsSync(sqlPath)) {
      erros.push(`SQL ausente para ${tag}: ${sqlName}`);
    } else if (!fs.statSync(sqlPath).isFile() || fs.statSync(sqlPath).size === 0) {
      erros.push(`SQL vazio ou inválido: ${sqlName}`);
    }

    const snapshotPath = path.join(meta, snapshotName);
    if (!fs.existsSync(snapshotPath)) {
      erros.push(`Snapshot ausente para ${tag}: meta/${snapshotName}`);
      continue;
    }

    let snapshot;
    try {
      snapshot = JSON.parse(fs.readFileSync(snapshotPath, "utf8"));
    } catch (erro) {
      erros.push(`Snapshot JSON inválido em ${snapshotName}: ${erro.message}`);
      continue;
    }

    const versaoSnapshot = String(snapshot?.version);
    if (!SUPPORTED_SNAPSHOT_VERSIONS.has(versaoSnapshot)) {
      erros.push(`Versão de snapshot não suportada em ${snapshotName}: ${versaoSnapshot}`);
    }
    if (snapshot?.dialect !== "sqlite") erros.push(`Dialect inválido em ${snapshotName}`);
    if (String(entry?.version) !== versaoSnapshot) {
      erros.push(`Versão do journal diverge do snapshot em ${snapshotName}: journal=${String(entry?.version)}, snapshot=${versaoSnapshot}`);
    }
    if (typeof snapshot?.id !== "string" || !snapshot.id.trim()) {
      erros.push(`Snapshot sem id válido: ${snapshotName}`);
    } else {
      if (vistosIds.has(snapshot.id)) erros.push(`Snapshot id duplicado: ${snapshot.id}`);
      vistosIds.add(snapshot.id);
    }
    if (snapshot?.prevId !== idAnterior) {
      erros.push(`Cadeia prevId quebrada em ${snapshotName}: esperado ${idAnterior}, recebido ${String(snapshot?.prevId)}`);
    }
    if (!snapshot?.tables || typeof snapshot.tables !== "object" || Array.isArray(snapshot.tables)) {
      erros.push(`Snapshot sem objeto tables válido: ${snapshotName}`);
    }

    if (versaoSnapshot === "6") snapshotsV6 += 1;
    if (versaoSnapshot === "7") snapshotsV7 += 1;
    if (typeof snapshot?.id === "string" && snapshot.id.trim()) idAnterior = snapshot.id;
  }

  const sqlReais = new Set();
  for (const name of sqlNames) {
    if (name.endsWith(".sql")) {
      if (!/^\d{4}_[a-zA-Z0-9_-]+\.sql$/.test(name)) erros.push(`Nome de migration SQL inválido: ${name}`);
      else sqlReais.add(name);
    }
  }
  for (const name of sqlReais) {
    if (!sqlEsperados.has(name)) erros.push(`SQL órfão/não registrado no journal: ${name}`);
  }
  for (const name of sqlEsperados) {
    if (!sqlReais.has(name)) erros.push(`Journal aponta para SQL inexistente: ${name}`);
  }

  const snapshotsReais = new Set();
  for (const name of metaNames) {
    if (name.endsWith("_snapshot.json")) {
      if (!/^\d{4}_snapshot\.json$/.test(name)) erros.push(`Nome de snapshot inválido: meta/${name}`);
      else snapshotsReais.add(name);
    }
  }
  for (const name of snapshotsReais) {
    if (!snapshotsEsperados.has(name)) erros.push(`Snapshot órfão/não registrado no journal: meta/${name}`);
  }
  for (const name of snapshotsEsperados) {
    if (!snapshotsReais.has(name)) erros.push(`Journal aponta para snapshot inexistente: meta/${name}`);
  }

  return {
    ok: erros.length === 0,
    erros,
    avisos,
    total: entries.length,
    snapshotsV6,
    snapshotsV7,
    ultimoIdx: idxAnterior,
    ultimoId: idAnterior,
  };
}

const executadoDiretamente = process.argv[1]
  && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (executadoDiretamente) {
  const pastaPadrao = fileURLToPath(new URL("../migrations/", import.meta.url));
  const pasta = process.argv[2] ? path.resolve(process.argv[2]) : pastaPadrao;
  if (path.resolve(pasta) === path.resolve(pastaPadrao)) {
    // O CLI que valida a pasta autoritativa compartilha o lock com o
    // gerador. Sem isto, o primeiro comando de db:check poderia ler a pasta
    // enquanto outra geração publica um journal novo.
    const { adquirirBloqueioGeracao } = await import("./bloqueio-geracao.mjs");
    const liberarBloqueio = adquirirBloqueioGeracao(
      path.join(path.dirname(pastaPadrao), ".drizzle-generate.lock"),
      { operacao: "db:check" },
    );
    process.once("exit", liberarBloqueio);

    const manifestoPendente = path.join(pasta, "meta", ".generate-pending.json");
    try {
      fs.lstatSync(manifestoPendente);
      throw new Error(
        "Existe manifesto de publicação Drizzle pendente. Este comando é somente leitura; "
        + "execute `npm run db:generate --workspace servidor` para recuperar a cadeia antes de validar.",
      );
    } catch (erro) {
      if (erro?.code !== "ENOENT") throw erro;
    }
  }
  const resultado = validarPastaMigracoes(pasta);
  if (!resultado.ok) {
    console.error("Integridade da cadeia de migrations: FALHOU");
    for (const erro of resultado.erros) console.error(` - ${erro}`);
    process.exitCode = 1;
  } else {
    console.log(
      `Integridade da cadeia de migrations: OK — ${resultado.total} migrations; `
      + `snapshots v6=${resultado.snapshotsV6}, v7=${resultado.snapshotsV7}; `
      + `último idx=${resultado.ultimoIdx}.`,
    );
  }
}
