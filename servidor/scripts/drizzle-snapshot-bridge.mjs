import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";

function falhar(pathname, esperado) {
  throw new Error(`Snapshot SQLite v7 incompatível com o formato aceito pelo Drizzle Kit 0.31.11 em ${pathname}: esperado ${esperado}.`);
}

function objeto(value, pathname) {
  if (!value || typeof value !== "object" || Array.isArray(value)) falhar(pathname, "objeto JSON");
  return value;
}

function chaves(value, pathname, obrigatorias, opcionais = []) {
  objeto(value, pathname);
  const permitidas = new Set([...obrigatorias, ...opcionais]);
  const extra = Object.keys(value).find((key) => !permitidas.has(key));
  if (extra) falhar(`${pathname}.${extra}`, "propriedade reconhecida pelo schema SQLite v6");
  const ausente = obrigatorias.find((key) => !Object.hasOwn(value, key));
  if (ausente) falhar(`${pathname}.${ausente}`, "propriedade obrigatória");
  return value;
}

function string(value, pathname) {
  if (typeof value !== "string") falhar(pathname, "string");
}

function boolean(value, pathname) {
  if (typeof value !== "boolean") falhar(pathname, "boolean");
}

function record(value, pathname, validarItem) {
  objeto(value, pathname);
  for (const [key, item] of Object.entries(value)) validarItem(item, `${pathname}.${key}`);
}

function strings(value, pathname) {
  if (!Array.isArray(value)) falhar(pathname, "array de strings");
  value.forEach((item, index) => string(item, `${pathname}[${index}]`));
}

function validarColuna(c, p) {
  chaves(c, p, ["name", "type", "primaryKey", "notNull"], ["autoincrement", "default", "generated"]);
  string(c.name, `${p}.name`);
  string(c.type, `${p}.type`);
  boolean(c.primaryKey, `${p}.primaryKey`);
  boolean(c.notNull, `${p}.notNull`);
  if (Object.hasOwn(c, "autoincrement")) boolean(c.autoincrement, `${p}.autoincrement`);
  if (Object.hasOwn(c, "generated")) {
    chaves(c.generated, `${p}.generated`, ["type", "as"]);
    if (!["stored", "virtual"].includes(c.generated.type)) falhar(`${p}.generated.type`, '"stored" ou "virtual"');
    string(c.generated.as, `${p}.generated.as`);
  }
}

function validarIndex(index, p) {
  chaves(index, p, ["name", "columns", "isUnique"], ["where"]);
  string(index.name, `${p}.name`);
  strings(index.columns, `${p}.columns`);
  boolean(index.isUnique, `${p}.isUnique`);
  if (Object.hasOwn(index, "where")) string(index.where, `${p}.where`);
}

function validarForeignKey(fk, p) {
  chaves(fk, p, ["name", "tableFrom", "columnsFrom", "tableTo", "columnsTo"], ["onUpdate", "onDelete"]);
  for (const key of ["name", "tableFrom", "tableTo"]) string(fk[key], `${p}.${key}`);
  strings(fk.columnsFrom, `${p}.columnsFrom`);
  strings(fk.columnsTo, `${p}.columnsTo`);
  if (Object.hasOwn(fk, "onUpdate")) string(fk.onUpdate, `${p}.onUpdate`);
  if (Object.hasOwn(fk, "onDelete")) string(fk.onDelete, `${p}.onDelete`);
}

function validarPrimaryKey(pk, p) {
  chaves(pk, p, ["columns"], ["name"]);
  strings(pk.columns, `${p}.columns`);
  if (Object.hasOwn(pk, "name")) string(pk.name, `${p}.name`);
}

function validarUniqueConstraint(constraint, p) {
  chaves(constraint, p, ["name", "columns"]);
  string(constraint.name, `${p}.name`);
  strings(constraint.columns, `${p}.columns`);
}

function validarCheckConstraint(constraint, p) {
  chaves(constraint, p, ["name", "value"]);
  string(constraint.name, `${p}.name`);
  string(constraint.value, `${p}.value`);
}

function validarTabela(table, p) {
  chaves(table, p, ["name", "columns", "indexes", "foreignKeys", "compositePrimaryKeys"], [
    "uniqueConstraints", "checkConstraints",
  ]);
  string(table.name, `${p}.name`);
  record(table.columns, `${p}.columns`, validarColuna);
  record(table.indexes, `${p}.indexes`, validarIndex);
  record(table.foreignKeys, `${p}.foreignKeys`, validarForeignKey);
  record(table.compositePrimaryKeys, `${p}.compositePrimaryKeys`, validarPrimaryKey);
  if (Object.hasOwn(table, "uniqueConstraints")) {
    record(table.uniqueConstraints, `${p}.uniqueConstraints`, validarUniqueConstraint);
  }
  if (Object.hasOwn(table, "checkConstraints")) {
    record(table.checkConstraints, `${p}.checkConstraints`, validarCheckConstraint);
  }
}

function validarView(view, p) {
  chaves(view, p, ["name", "columns", "isExisting"], ["definition"]);
  string(view.name, `${p}.name`);
  record(view.columns, `${p}.columns`, validarColuna);
  boolean(view.isExisting, `${p}.isExisting`);
  if (Object.hasOwn(view, "definition")) string(view.definition, `${p}.definition`);
}

function validarInternal(internal, p) {
  chaves(internal, p, [], ["indexes"]);
  if (!Object.hasOwn(internal, "indexes")) return;
  record(internal.indexes, `${p}.indexes`, (index, indexPath) => {
    chaves(index, indexPath, ["columns"]);
    record(index.columns, `${indexPath}.columns`, (column, columnPath) => {
      chaves(column, columnPath, [], ["isExpression"]);
      if (Object.hasOwn(column, "isExpression")) boolean(column.isExpression, `${columnPath}.isExpression`);
    });
  });
}

function validarSnapshotSQLiteV6(snapshot, pathname, versionEsperada) {
  chaves(snapshot, pathname, [
    "version", "dialect", "id", "prevId", "tables", "views", "enums", "_meta",
  ], ["internal"]);
  if (String(snapshot.version) !== versionEsperada) falhar(`${pathname}.version`, versionEsperada);
  if (snapshot.dialect !== "sqlite") falhar(`${pathname}.dialect`, '"sqlite"');
  string(snapshot.id, `${pathname}.id`);
  string(snapshot.prevId, `${pathname}.prevId`);
  record(snapshot.tables, `${pathname}.tables`, validarTabela);
  record(snapshot.views, `${pathname}.views`, validarView);
  if (Object.keys(objeto(snapshot.enums, `${pathname}.enums`)).length !== 0) {
    falhar(`${pathname}.enums`, "objeto vazio para SQLite");
  }
  chaves(snapshot._meta, `${pathname}._meta`, ["tables", "columns"], ["schemas"]);
  for (const key of ["tables", "columns", "schemas"]) {
    if (Object.hasOwn(snapshot._meta, key)) {
      record(snapshot._meta[key], `${pathname}._meta.${key}`, string);
    }
  }
  if (Object.hasOwn(snapshot, "internal")) validarInternal(snapshot.internal, `${pathname}.internal`);
}

/** O snapshot v7 pode omitir o mapa de PK composta quando vazio.
 *  No formato v6 esse mapa é obrigatório; injetar {} na cópia é sem
 *  perda, pois ausência no JSON significa que não há chave composta. */
function normalizarDefaultsV7ParaV6(snapshot, pathname) {
  objeto(snapshot.tables, `${pathname}.tables`);
  for (const [tableName, table] of Object.entries(snapshot.tables)) {
    objeto(table, `${pathname}.tables.${tableName}`);
    if (!Object.hasOwn(table, "compositePrimaryKeys")) {
      table.compositePrimaryKeys = {};
    }
  }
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
 * Drizzle Kit 0.31.11 entende SQLite snapshot v6. A ponte valida cada
 * snapshot v7 contra o schema Zod SQLite v6 do próprio kit e altera
 * temporariamente apenas a versão, numa cópia descartável.
 */
export function prepararSnapshotsV7ParaKitLegado(migrationsDir) {
  const meta = path.join(migrationsDir, "meta");
  const journalPath = path.join(meta, "_journal.json");
  const journalBytes = fs.readFileSync(journalPath);
  const journal = lerJson(journalPath, "Journal");
  if (!Array.isArray(journal?.entries)) throw new Error("Journal sem entries.");

  const versoesOriginais = new Map();
  // Preserva todo o prefixo autoritativo, não apenas as versões v6/v7.
  // O Drizzle Kit pode operar somente na cópia, mas qualquer alteração
  // de tag/idx/when/breakpoints em entrada histórica deve falhar fechada.
  const journalEntriesOriginais = JSON.parse(JSON.stringify(journal.entries));
  const bytesSnapshotsV7 = new Map();
  const snapshotsV7 = [];

  for (const entry of journal.entries) {
    const idx = Number(entry.idx);
    if (!Number.isSafeInteger(idx) || idx < 0) throw new Error("Journal contém idx inválido durante a ponte.");
    const versao = String(entry.version);
    versoesOriginais.set(idx, versao);
    if (versao === "6") continue;
    if (versao !== "7") throw new Error(`Versão de journal não suportada pela ponte: ${versao} (idx ${idx}).`);

    const nome = `${String(idx).padStart(4, "0")}_snapshot.json`;
    const arquivo = path.join(meta, nome);
    const bytesOriginais = fs.readFileSync(arquivo);
    const snapshot = lerJson(arquivo, "Snapshot v7");
    normalizarDefaultsV7ParaV6(snapshot, nome);
    validarSnapshotSQLiteV6(snapshot, nome, "7");
    bytesSnapshotsV7.set(idx, bytesOriginais);
    snapshot.version = "6";
    escreverJson(arquivo, snapshot);
    entry.version = "6";
    snapshotsV7.push(idx);
  }

  escreverJson(journalPath, journal);
  return {
    journalEntriesAntes: journal.entries.length,
    journalBytes,
    journalEntriesOriginais,
    versoesOriginais,
    bytesSnapshotsV7,
    snapshotsV7,
  };
}

/** Restaura byte a byte todos os snapshots históricos v7. Snapshots
 *  recém-gerados pelo Kit 0.31.11 são validados pelo schema SQLite v6
 *  e promovidos a v7; snapshots históricos v6 permanecem intocados. */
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

    if (original === "7") {
      const originalBytes = ponte.bytesSnapshotsV7.get(idx);
      if (!originalBytes) throw new Error(`Snapshot v7 original não preservado: ${nome}.`);
      fs.writeFileSync(arquivo, originalBytes);
      entry.version = "7";
      continue;
    }

    const snapshot = lerJson(arquivo, "Snapshot após geração");
    if (original === "6") {
      if (String(snapshot.version) !== "6" || String(entry.version) !== "6") {
        throw new Error(`Snapshot histórico v6 foi alterado inesperadamente: ${nome}.`);
      }
      continue;
    }

    if (original === undefined) {
      if (String(snapshot.version) !== "6" || String(entry.version) !== "6") {
        throw new Error(`O Kit não produziu snapshot/journal v6 compatível para ${nome}.`);
      }
      validarSnapshotSQLiteV6(snapshot, nome, "6");
      snapshot.version = "7";
      entry.version = "7";
      escreverJson(arquivo, snapshot);
      continue;
    }

    throw new Error(`Versão histórica inesperada em idx ${idx}: ${original}.`);
  }

  const prefixoJournal = journal.entries.slice(0, ponte.journalEntriesAntes);
  if (!isDeepStrictEqual(prefixoJournal, ponte.journalEntriesOriginais)) {
    throw new Error("O Kit legado alterou entradas históricas do journal durante a ponte.");
  }

  if (novas === 0) {
    fs.writeFileSync(journalPath, ponte.journalBytes);
  } else {
    escreverJson(journalPath, journal);
  }
  return { novas, journal };
}
