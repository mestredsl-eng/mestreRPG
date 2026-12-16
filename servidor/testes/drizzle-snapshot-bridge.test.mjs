import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  prepararSnapshotsV7ParaKitLegado,
  restaurarSnapshotsV7AposKitLegado,
} from "../scripts/drizzle-snapshot-bridge.mjs";
import { validarPastaMigracoes } from "../scripts/validar-migrations.mjs";

const ZERO = "00000000-0000-0000-0000-000000000000";

function snapshot(version, id, prevId, tabelas = ["users"]) {
  const tables = {};
  for (const nome of tabelas) {
    tables[nome] = {
      name: nome,
      columns: {
        id: { name: "id", type: "text", primaryKey: true, notNull: true, autoincrement: false },
      },
      indexes: {},
      foreignKeys: {},
      compositePrimaryKeys: {},
      uniqueConstraints: {},
      checkConstraints: {},
    };
  }
  return {
    version,
    dialect: "sqlite",
    id,
    prevId,
    tables,
    views: {},
    enums: {},
    _meta: { schemas: {}, tables: {}, columns: {} },
    internal: { indexes: {} },
  };
}

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mestre-drizzle-bridge-"));
  const meta = path.join(root, "meta");
  fs.mkdirSync(meta, { recursive: true });
  const entries = [
    { idx: 0, version: "6", when: 1000, tag: "0000_base", breakpoints: true },
    { idx: 1, version: "7", when: 1001, tag: "0001_v7", breakpoints: true },
  ];
  const s0 = snapshot("6", "id-0", ZERO);
  const s1 = snapshot("7", "id-1", "id-0");
  fs.writeFileSync(path.join(root, "0000_base.sql"), "-- base\nSELECT 1;\n");
  fs.writeFileSync(path.join(root, "0001_v7.sql"), "-- v7\nSELECT 1;\n");
  fs.writeFileSync(path.join(meta, "0000_snapshot.json"), `${JSON.stringify(s0, null, 2)}\n`);
  fs.writeFileSync(path.join(meta, "0001_snapshot.json"), `${JSON.stringify(s1, null, 2)}\n`);
  const journalPath = path.join(meta, "_journal.json");
  fs.writeFileSync(journalPath, `${JSON.stringify({ version: "7", dialect: "sqlite", entries }, null, 2)}\n`);
  return {
    root,
    journalPath,
    s1Path: path.join(meta, "0001_snapshot.json"),
    fechar: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}

test("ponte baixa v7 temporariamente e restaura snapshots históricos byte a byte", () => {
  const f = fixture();
  try {
    const journalOriginal = fs.readFileSync(f.journalPath);
    const snapshotOriginal = fs.readFileSync(f.s1Path);
    const ponte = prepararSnapshotsV7ParaKitLegado(f.root);
    const journalCompat = JSON.parse(fs.readFileSync(f.journalPath, "utf8"));
    const snapshotCompat = JSON.parse(fs.readFileSync(f.s1Path, "utf8"));
    assert.deepEqual(journalCompat.entries.map((e) => e.version), ["6", "6"]);
    assert.equal(snapshotCompat.version, "6");

    const retorno = restaurarSnapshotsV7AposKitLegado(f.root, ponte);
    assert.equal(retorno.novas, 0);
    assert.deepEqual(fs.readFileSync(f.journalPath), journalOriginal);
    assert.deepEqual(fs.readFileSync(f.s1Path), snapshotOriginal);
    const validacao = validarPastaMigracoes(f.root);
    assert.equal(validacao.ok, true, validacao.erros.join("\n"));
  } finally {
    f.fechar();
  }
});

test("nova migration do Kit legado volta a v7 sem reescrever histórico", () => {
  const f = fixture();
  try {
    const snapshotOriginal = fs.readFileSync(f.s1Path);
    const ponte = prepararSnapshotsV7ParaKitLegado(f.root);
    const meta = path.join(f.root, "meta");
    const journalPath = f.journalPath;
    const journal = JSON.parse(fs.readFileSync(journalPath, "utf8"));
    const novo = snapshot("6", "id-2", "id-1", ["users", "sentinel"]);
    fs.writeFileSync(path.join(f.root, "0002_sentinel.sql"), "-- sentinel\nCREATE TABLE sentinel(id TEXT);\n");
    fs.writeFileSync(path.join(meta, "0002_snapshot.json"), `${JSON.stringify(novo, null, 2)}\n`);
    journal.entries.push({ idx: 2, version: "6", when: 1002, tag: "0002_sentinel", breakpoints: true });
    fs.writeFileSync(journalPath, `${JSON.stringify(journal, null, 2)}\n`);

    const retorno = restaurarSnapshotsV7AposKitLegado(f.root, ponte);
    const finalJournal = JSON.parse(fs.readFileSync(journalPath, "utf8"));
    const finalSnapshot = JSON.parse(fs.readFileSync(path.join(meta, "0002_snapshot.json"), "utf8"));
    assert.equal(retorno.novas, 1);
    assert.deepEqual(finalJournal.entries.map((e) => e.version), ["6", "7", "7"]);
    assert.equal(finalSnapshot.version, "7");
    assert.deepEqual(fs.readFileSync(f.s1Path), snapshotOriginal);
    const validacao = validarPastaMigracoes(f.root);
    assert.equal(validacao.ok, true, validacao.erros.join("\n"));
    assert.equal(validacao.total, 3);
  } finally {
    f.fechar();
  }
});

test("ponte falha fechada quando snapshot v7 contém campo de formato desconhecido", () => {
  const f = fixture();
  try {
    const snap = JSON.parse(fs.readFileSync(f.s1Path, "utf8"));
    snap.tables.users.columns.id.generated = true;
    fs.writeFileSync(f.s1Path, JSON.stringify(snap, null, 2));
    assert.throws(
      () => prepararSnapshotsV7ParaKitLegado(f.root),
      /Snapshot SQLite v7 incompatível/,
    );
  } finally {
    f.fechar();
  }
});

test("ponte preserva recursos SQLite v6 válidos ausentes do snapshot de referência", () => {
  const f = fixture();
  try {
    const original = JSON.parse(fs.readFileSync(f.s1Path, "utf8"));
    original.tables.users.indexes.partial_users_idx = {
      name: "partial_users_idx",
      columns: ["id"],
      where: "id IS NOT NULL",
      isUnique: false,
    };
    original.tables.users.compositePrimaryKeys.pk_users = {
      name: "pk_users",
      columns: ["id"],
    };
    original.tables.users.checkConstraints.chk_users = {
      name: "chk_users",
      value: "length(id) > 0",
    };
    original.internal.indexes.expr_idx = {
      columns: { "lower(id)": { isExpression: true } },
    };
    fs.writeFileSync(f.s1Path, JSON.stringify(original, null, 2));
    const bytesOriginais = fs.readFileSync(f.s1Path);
    const ponte = prepararSnapshotsV7ParaKitLegado(f.root);
    restaurarSnapshotsV7AposKitLegado(f.root, ponte);
    assert.deepEqual(fs.readFileSync(f.s1Path), bytesOriginais);
    assert.equal(validarPastaMigracoes(f.root).ok, true);
  } finally {
    f.fechar();
  }
});

test("ponte rejeita alteração de metadados em entrada histórica do journal", () => {
  const f = fixture();
  try {
    const ponte = prepararSnapshotsV7ParaKitLegado(f.root);
    const journal = JSON.parse(fs.readFileSync(f.journalPath, "utf8"));
    // Simula mudança silenciosa feita pelo CLI na cópia: não é uma nova
    // migration, mas altera metadado de uma entrada já publicada.
    journal.entries[0].when += 1;
    fs.writeFileSync(f.journalPath, `${JSON.stringify(journal, null, 2)}\\n`);

    assert.throws(
      () => restaurarSnapshotsV7AposKitLegado(f.root, ponte),
      /alterou entradas históricas do journal/,
    );
  } finally {
    f.fechar();
  }
});

test("ponte injeta mapa vazio de PK composta apenas na cópia v6 e restaura v7 byte a byte", () => {
  const f = fixture();
  try {
    const snapshot = JSON.parse(fs.readFileSync(f.s1Path, "utf8"));
    delete snapshot.tables.users.compositePrimaryKeys;
    fs.writeFileSync(f.s1Path, JSON.stringify(snapshot, null, 2));
    const originalBytes = fs.readFileSync(f.s1Path);

    const ponte = prepararSnapshotsV7ParaKitLegado(f.root);
    const convertido = JSON.parse(fs.readFileSync(f.s1Path, "utf8"));
    assert.deepEqual(convertido.tables.users.compositePrimaryKeys, {});

    restaurarSnapshotsV7AposKitLegado(f.root, ponte);
    assert.deepEqual(fs.readFileSync(f.s1Path), originalBytes);
    assert.equal(validarPastaMigracoes(f.root).ok, true);
  } finally {
    f.fechar();
  }
});

test("ponte rejeita versão de journal fora da matriz suportada", () => {
  const f = fixture();
  try {
    const journal = JSON.parse(fs.readFileSync(f.journalPath, "utf8"));
    journal.entries[1].version = "9";
    fs.writeFileSync(f.journalPath, JSON.stringify(journal, null, 2));
    assert.throws(() => prepararSnapshotsV7ParaKitLegado(f.root), /não suportada pela ponte/);
  } finally {
    f.fechar();
  }
});
