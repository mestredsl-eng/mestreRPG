#!/usr/bin/env node
// Regressão Issue #380 — hash das migrations deve tolerar apenas diferenças
// de finais de linha (LF, CRLF e mistos), sem ignorar BOM ou alteração SQL.
// Todas as fixtures são descartáveis; o banco real nunca é aberto.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import Database from "better-sqlite3";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)));
const TSX = join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
const MODULO = join(ROOT, "servidor", "src", "lib", "schema-reconhecedor.ts");
const BASE = mkdtempSync(join(tmpdir(), "mestre-380-eol-"));
const TAG = "0000_eol_probe";
const WHEN = 1700000000000;
const SQL_LF = [
  "CREATE TABLE eol_probe (",
  "  id INTEGER PRIMARY KEY,",
  "  nome TEXT NOT NULL",
  ");",
  "",
].join("\n");
const hash = (s) => createHash("sha256").update(s).digest("hex");
const HASH_LF = hash(SQL_LF);

let pass = 0;
let fail = 0;
const t = (name, ok, detail = "") => {
  if (ok) {
    pass++;
    console.log("  ok", name);
  } else {
    fail++;
    console.log("  FALHOU", name, detail);
  }
};
const sec = (name) => console.log("\n== " + name + " ==");

const PROBE = join(BASE, "probe-eol.mts");
const probeSource =
  "const mod = await import(" + JSON.stringify(pathToFileURL(MODULO).href) + ");\n" +
  "const r = await mod.reconhecerSchema(process.argv[2], process.argv[3], process.env);\n" +
  "console.log('RESULT:' + JSON.stringify(r ?? null));\n";
writeFileSync(PROBE, probeSource, "utf8");

function criarFixture(nome, sqlNoDisco, hashPersistido = HASH_LF) {
  const dir = join(BASE, nome);
  const mig = join(dir, "migrations");
  const meta = join(mig, "meta");
  const state = join(dir, "state");
  const dbPath = join(dir, "mestre-rpg.db");
  mkdirSync(meta, { recursive: true });
  mkdirSync(state, { recursive: true });

  writeFileSync(join(mig, TAG + ".sql"), sqlNoDisco, "utf8");
  writeFileSync(join(meta, "_journal.json"), JSON.stringify({
    version: "7",
    dialect: "sqlite",
    entries: [{ idx: 0, version: "6", when: WHEN, tag: TAG, breakpoints: true }],
  }), "utf8");

  // O banco representa a migration original aplicada com SQL em LF.
  const db = new Database(dbPath);
  try {
    db.exec(SQL_LF);
    db.exec('CREATE TABLE "__drizzle_migrations" (' +
      '"id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, ' +
      '"hash" text NOT NULL, "created_at" numeric)');
    db.prepare("INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)")
      .run(hashPersistido, WHEN);
  } finally {
    db.close();
  }
  return { dir, mig, state, dbPath, hashPersistido };
}

function reconhecer(fixture) {
  const r = spawnSync(process.execPath, [TSX, PROBE, fixture.dbPath, fixture.mig], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 60000,
    env: { ...process.env, MESTRE_STATE_DIR: fixture.state },
  });
  const match = String(r.stdout ?? "").match(/RESULT:(.*)/);
  if (r.status !== 0 || !match) {
    return {
      ok: null,
      erro: "probe exit=" + r.status + " stdout=" +
        String(r.stdout ?? "").slice(-300) + " stderr=" +
        String(r.stderr ?? "").slice(-500),
    };
  }
  try {
    return JSON.parse(match[1]);
  } catch {
    return { ok: null, erro: "JSON inválido: " + match[1] };
  }
}

try {
  sec("Aceita conteúdo idêntico com finais de linha equivalentes");
  const lf = criarFixture("lf", SQL_LF);
  const rLf = reconhecer(lf);
  t("LF reconhecido", rLf.ok === true, JSON.stringify(rLf));

  const crlfText = SQL_LF.replace(/\n/g, "\r\n");
  const crlf = criarFixture("crlf", crlfText);
  const rCrlf = reconhecer(crlf);
  t("CRLF reconhecido contra hash LF persistido", rCrlf.ok === true, JSON.stringify(rCrlf));

  const mixedText = [
    "CREATE TABLE eol_probe (\r\n",
    "  id INTEGER PRIMARY KEY,\n",
    "  nome TEXT NOT NULL\r",
    ");\n",
  ].join("");
  const mixed = criarFixture("mixed", mixedText);
  const rMixed = reconhecer(mixed);
  t("finais mistos (CRLF + LF + CR isolado) reconhecidos", rMixed.ok === true, JSON.stringify(rMixed));

  sec("Continua fail-closed para divergências reais");
  const alteredText = SQL_LF.replace("nome TEXT", "nome VARCHAR");
  const altered = criarFixture("altered", alteredText);
  const rAltered = reconhecer(altered);
  t("conteúdo SQL alterado é rejeitado", rAltered.ok === false && rAltered.motivo === "hash-divergente", JSON.stringify(rAltered));

  const bom = criarFixture("bom", "\uFEFF" + SQL_LF);
  const rBom = reconhecer(bom);
  t("BOM inesperado não é removido/aceito", rBom.ok === false && rBom.motivo === "hash-divergente", JSON.stringify(rBom));

  const arbitrary = criarFixture("arbitrary", SQL_LF, "0".repeat(64));
  const rArbitrary = reconhecer(arbitrary);
  t("hash arbitrário continua rejeitado", rArbitrary.ok === false && rArbitrary.motivo === "hash-divergente", JSON.stringify(rArbitrary));

  sec("Banco das fixtures permanece sem alteração");
  for (const fixture of [lf, crlf, mixed, altered, bom, arbitrary]) {
    const db = new Database(fixture.dbPath, { readonly: true, fileMustExist: true });
    try {
      const row = db.prepare("SELECT hash, created_at FROM __drizzle_migrations").get();
      t(fixture.dir.split(/[\\/]/).pop() + ": registro persistido intacto",
        row?.created_at === WHEN && row?.hash === fixture.hashPersistido,
        JSON.stringify(row));
    } finally {
      db.close();
    }
  }
} catch (e) {
  fail++;
  console.error("FALHA FATAL:", e);
} finally {
  try { rmSync(BASE, { recursive: true, force: true }); } catch { /* best effort */ }
}

console.log("\n==== reconhecedor EOL: " + pass + " ok, " + fail + " falhas ====");
process.exit(fail ? 1 : 0);
