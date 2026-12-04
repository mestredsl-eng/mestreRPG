#!/usr/bin/env node
// Regressao Issue #525 — indices antecipados de migrations pendentes.
// Todas as fixtures sao SQLite descartaveis; nenhum banco real e aberto.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import Database from "better-sqlite3";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)));
const MIG = join(ROOT, "servidor", "migrations");
const TSX = join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
const MODULO = join(ROOT, "servidor", "src", "lib", "schema-reconhecedor.ts");
const BASE = mkdtempSync(join(tmpdir(), "mestre-525-indices-"));

let pass = 0;
let fail = 0;
const t = (nome, ok, detalhe = "") => {
  if (ok) {
    pass++;
    console.log("  ok", nome);
  } else {
    fail++;
    console.log("  FALHOU", nome, detalhe);
  }
};
const sec = (nome) => console.log("\n==" + " " + nome + " " + "==");

const journal = JSON.parse(
  readFileSync(join(MIG, "meta", "_journal.json"), "utf8"),
);
const entries = journal.entries;
const entryPendente = entries.findIndex((entry) => entry.tag === "0095_mixed_krista_starr");
if (entryPendente < 0) throw new Error("migration 0095 não encontrada no journal");
const k = entryPendente;

const PROBE = join(BASE, "probe-indices.mts");
writeFileSync(
  PROBE,
  "const mod = await import(" + JSON.stringify(pathToFileURL(MODULO).href) + ");\n" +
  "const r = await mod.reconhecerSchema(process.argv[2], process.argv[3], process.env);\n" +
  "console.log('RESULT:' + JSON.stringify(r ?? null));\n",
  "utf8",
);

function aplicarSql(db, sql, breakpoints) {
  const partes = breakpoints === false ? [sql] : sql.split("--> statement-breakpoint");
  for (const parte of partes) {
    const stmt = parte.trim();
    if (stmt) db.exec(stmt);
  }
}

function criarFixture(nome, indicesPresentes = [], extraSql = []) {
  const dir = join(BASE, nome);
  const state = join(dir, "state");
  const dbPath = join(dir, "mestre-rpg.db");
  mkdirSync(state, { recursive: true });

  const db = new Database(dbPath);
  try {
    for (let i = 0; i < k; i++) {
      const entry = entries[i];
      const sql = readFileSync(join(MIG, `${entry.tag}.sql`), "utf8");
      aplicarSql(db, sql, entry.breakpoints);
    }

    db.exec(
      'CREATE TABLE "__drizzle_migrations" (' +
      '"id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, ' +
      '"hash" text NOT NULL, "created_at" numeric)',
    );
    const ins = db.prepare(
      "INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)",
    );
    for (let i = 0; i < k; i++) {
      const entry = entries[i];
      const lf = readFileSync(join(MIG, `${entry.tag}.sql`), "utf8").replace(/\r\n?/g, "\n");
      ins.run(createHash("sha256").update(lf).digest("hex"), entry.when);
    }

    const pendingSql = readFileSync(join(MIG, "0095_mixed_krista_starr.sql"), "utf8");
    const statements = pendingSql.split("--> statement-breakpoint").map((s) => s.trim()).filter(Boolean);
    for (let i = 0; i < statements.length; i++) {
      if (indicesPresentes.includes(i)) db.exec(statements[i]);
    }
    for (const sql of extraSql) db.exec(sql);
  } finally {
    db.close();
  }

  return { dir, state, dbPath };
}

function reconhecer(fixture) {
  const r = spawnSync(process.execPath, [TSX, PROBE, fixture.dbPath, MIG], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 120000,
    env: { ...process.env, MESTRE_STATE_DIR: fixture.state },
  });
  const match = String(r.stdout ?? "").match(/RESULT:(.*)/);
  if (r.status !== 0 || !match) {
    return { ok: null, erro: "probe exit=" + r.status + " stderr=" + String(r.stderr ?? "").slice(-500) };
  }
  try {
    return JSON.parse(match[1]);
  } catch {
    return { ok: null, erro: "JSON inválido: " + match[1] };
  }
}

try {
  sec("Prefixo registrado com indices pendentes exatos");
  const todos = criarFixture("todos", [0, 1, 2]);
  t("tres indices antecipados aceitos", reconhecer(todos).ok === true, JSON.stringify(reconhecer(todos)));

  const dois = criarFixture("dois", [0, 2]);
  t("subconjunto valido aceito", reconhecer(dois).ok === true, JSON.stringify(reconhecer(dois)));

  const um = criarFixture("um", [1]);
  t("um indice antecipado aceito", reconhecer(um).ok === true, JSON.stringify(reconhecer(um)));

  sec("Idempotencia da migration 0095");
  const idempotente = criarFixture("idempotente", [0, 1, 2]);
  const db = new Database(idempotente.dbPath);
  try {
    db.exec(
      "CREATE INDEX IF NOT EXISTS `world_places_territory_idx` ON `world_places` (`territory_id`);" +
      "CREATE INDEX IF NOT EXISTS `world_places_tipo_idx` ON `world_places` (`tipo`);" +
      "CREATE INDEX IF NOT EXISTS `world_places_place_type_idx` ON `world_places` (`place_type_id`);",
    );
  } finally {
    db.close();
  }
  t("CREATE INDEX IF NOT EXISTS permanece reconhecido", reconhecer(idempotente).ok === true, JSON.stringify(reconhecer(idempotente)));

  sec("Divergencias continuam rejeitadas");
  const nomeDiferente = criarFixture("nome-diferente", [0, 2], [
    "CREATE INDEX `world_places_tipo_idx` ON `world_places` (`territory_id`)",
  ]);
  const rNome = reconhecer(nomeDiferente);
  t("mesmo nome com coluna diferente rejeitado", rNome.ok === false && rNome.motivo === "estrutura-divergente", JSON.stringify(rNome));

  const unicoDiferente = criarFixture("unico-diferente", [0, 1], [
    "CREATE UNIQUE INDEX `world_places_place_type_idx` ON `world_places` (`place_type_id`)",
  ]);
  const rUnico = reconhecer(unicoDiferente);
  t("unicidade diferente rejeitada", rUnico.ok === false && rUnico.motivo === "estrutura-divergente", JSON.stringify(rUnico));

  const parcialDiferente = criarFixture("parcial-diferente", [1, 2], [
    "CREATE INDEX `world_places_territory_idx` ON `world_places` (`territory_id`) WHERE `territory_id` IS NOT NULL",
  ]);
  const rParcial = reconhecer(parcialDiferente);
  t("indice parcial diferente rejeitado", rParcial.ok === false && rParcial.motivo === "estrutura-divergente", JSON.stringify(rParcial));

  const expressaoDiferente = criarFixture("expressao-diferente", [0, 1], [
    "CREATE INDEX `world_places_place_type_idx` ON `world_places` (`place_type_id`, lower(`tipo`))",
  ]);
  const rExpressao = reconhecer(expressaoDiferente);
  t("expressao ou ordem diferente rejeitada", rExpressao.ok === false && rExpressao.motivo === "estrutura-divergente", JSON.stringify(rExpressao));

  const extra = criarFixture("extra-nao-declarado", [0, 1, 2], [
    "CREATE INDEX `world_places_extra_idx` ON `world_places` (`campaign_id`)",
  ]);
  const rExtra = reconhecer(extra);
  t("indice extra nao declarado rejeitado", rExtra.ok === false && rExtra.motivo === "estrutura-divergente", JSON.stringify(rExtra));

  const tabelaExtra = criarFixture("tabela-extra", [0, 1, 2], [
    "CREATE TABLE `indice_extra_invalida` (`id` integer PRIMARY KEY)",
  ]);
  const rTabela = reconhecer(tabelaExtra);
  t("tabela extra rejeitada", rTabela.ok === false && rTabela.motivo === "estrutura-divergente", JSON.stringify(rTabela));
} catch (e) {
  fail++;
  console.error("FALHA FATAL:", String(e?.stack ?? e));
} finally {
  try {
    rmSync(BASE, { recursive: true, force: true });
  } catch {
    // limpeza best-effort
  }
}

console.log("\n==== indices pendentes 525: " + pass + " ok, " + fail + " falhas ====");
process.exit(fail ? 1 : 0);
