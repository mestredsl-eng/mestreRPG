import fs from "node:fs";
import path from "node:path";

const ARQUIVOS_SNAPSHOT = /^\d{4}_snapshot\.json$/;
const MAPAS_SCHEMA = new Set([
  "tables", "columns", "indexes", "foreignKeys", "compositePrimaryKeys",
  "uniqueConstraints", "checkConstraints", "views", "enums", "schemas",
]);

function caminhosDaForma(valor, caminho = "", saida = new Set()) {
  if (Array.isArray(valor)) {
    saida.add(`${caminho}[]`);
    if (valor.length) caminhosDaForma(valor[0], `${caminho}[]`, saida);
    return saida;
  }
  if (!valor || typeof valor !== "object") return saida;

  for (const [chave, filho] of Object.entries(valor)) {
    const normalizada = MAPAS_SCHEMA.has(chave) ? chave : chave;
    const proximo = caminho ? `${caminho}.${normalizada}` : normalizada;
    saida.add(proximo);
    if (MAPAS_SCHEMA.has(chave)) {
      const mapa = filho;
      if (mapa && typeof mapa === "object" && !Array.isArray(mapa)) {
        const valores = Object.values(mapa);
        saida.add(`${proximo}.*`);
        if (valores.length) caminhosDaForma(valores[0], `${proximo}.*`, saida);
      }
    } else {
      caminhosDaForma(filho, proximo, saida);
    }
  }
  return saida;
}

function lerJson(arquivo, rotulo) {
  try {
    return JSON.parse(fs.readFileSync(arquivo, "utf8"));
  } catch (erro) {
    throw new Error(`${rotulo} inválido em ${arquivo}: ${erro.message}`);
  }
}

function escreverJson(arquivo, valor) {
  fs.writeFileSync(arquivo, `${JSON.stringify(valor, null, 2)}\n`, "utf8");
}

/**
 * Drizzle Kit 0.31.x valida snapshots SQLite na versão 6. O histórico
 * Mestre RPG já usa a estrutura v7, que foi comparada estruturalmente
 * com a última snapshot v6. A ponte só opera em cópias descartáveis:
 * altera temporariamente os campos "version", nunca o payload do schema.
 */
export function prepararSnapshotsV7ParaKitLegado(migrationsDir) {
  const meta = path.join(migrationsDir, "meta");
  const journalPath = path.join(meta, "_journal.json");
  const journal = lerJson(journalPath, "Journal");
  if (!Array.isArray(journal?.entries)) throw new Error("Journal sem entries.");

  const v6Entry = journal.entries.find((entry) => String(entry.version) === "6");
  if (!v6Entry) throw new Error("Não há snapshot SQLite v6 de referência para validar a ponte.");
  const v6Path = path.join(meta, `${String(v6Entry.idx).padStart(4, "0")}_snapshot.json`);
  const v6 = lerJson(v6Path, "Snapshot de referência v6");
  if (String(v6.version) !== "6" || v6.dialect !== "sqlite") {
    throw new Error("Snapshot de referência não é SQLite v6.");
  }
  const formaV6 = caminhosDaForma(v6);
  const versõesOriginais = new Map();
  const snapshotsV7 = [];

  for (const entry of journal.entries) {
    const idx = Number(entry.idx);
    if (!Number.isSafeInteger(idx)) throw new Error("Journal contém idx inválido durante a ponte.");
    versõesOriginais.set(idx, String(entry.version));
    if (String(entry.version) !== "7") continue;

    const nome = `${String(idx).padStart(4, "0")}_snapshot.json`;
    const arquivo = path.join(meta, nome);
    const snapshot = lerJson(arquivo, "Snapshot v7");
    if (String(snapshot.version) !== "7" || snapshot.dialect !== "sqlite") {
      throw new Error(`Snapshot/journal v7 divergentes em ${nome}.`);
    }
    const formaV7 = caminhosDaForma(snapshot);
    const extras = [...formaV7].filter((item) => !formaV6.has(item));
    const ausentes = [...formaV6].filter((item) => !formaV7.has(item));
    if (extras.length || ausentes.length) {
      throw new Error(
        `Snapshot v7 ${nome} não é estruturalmente compatível com a ponte v6; `
        + `extras=[${extras.slice(0, 12).join(", ")}], `
        + `ausentes=[${ausentes.slice(0, 12).join(", ")}].`,
      );
    }
    snapshot.version = "6";
    escreverJson(arquivo, snapshot);
    entry.version = "6";
    snapshotsV7.push(idx);
  }

  escreverJson(journalPath, journal);
  return {
    journalEntriesAntes: journal.entries.length,
    versoesOriginais,
    snapshotsV7,
  };
}

/** Reconstitui v7 em snapshots/journal originais e na migration nova
 *  gerada pelo Kit legado. Entradas antigas v6 permanecem v6. */
export function restaurarSnapshotsV7AposKitLegado(migrationsDir, ponte) {
  const meta = path.join(migrationsDir, "meta");
  const journalPath = path.join(meta, "_journal.json");
  const journal = lerJson(journalPath, "Journal após geração");
  if (!Array.isArray(journal?.entries)) throw new Error("Journal gerado sem entries.");

  const novas = journal.entries.length - ponte.journalEntriesAntes;
  if (novas < 0 || novas > 1) {
    throw new Error(`O Kit legado alterou a quantidade de entradas inesperadamente: ${novas}.`);
  }

  for (const entry of journal.entries) {
    const idx = Number(entry.idx);
    const original = ponte.versoesOriginais.get(idx);
    const nome = `${String(idx).padStart(4, "0")}_snapshot.json`;
    const arquivo = path.join(meta, nome);
    const snapshot = lerJson(arquivo, "Snapshot após geração");

    if (original === "7" || original === undefined) {
      if (String(snapshot.version) !== "6" || String(entry.version) !== "6") {
        throw new Error(`O Kit não produziu snapshot/journal v6 compatível para ${nome}.`);
      }
      snapshot.version = "7";
      entry.version = "7";
      escreverJson(arquivo, snapshot);
    } else if (original === "6") {
      if (String(snapshot.version) !== "6" || String(entry.version) !== "6") {
        throw new Error(`Snapshot histórico v6 foi alterado inesperadamente: ${nome}.`);
      }
    } else {
      throw new Error(`Versão histórica inesperada em idx ${idx}: ${original}.`);
    }
  }
  escreverJson(journalPath, journal);
  return { novas, journal };
}

export function nomesSnapshots(migrationsDir) {
  return fs.readdirSync(path.join(migrationsDir, "meta"))
    .filter((nome) => ARQUIVOS_SNAPSHOT.test(nome));
}
