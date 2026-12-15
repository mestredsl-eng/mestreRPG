#!/usr/bin/env node
// Regressao Issue #525: indices antecipados declarados por migrations pendentes.
// Todas as fixtures usam SQLite descartavel; banco real nunca e aberto.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import Database from "better-sqlite3";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)));
const MODULO = join(ROOT, "servidor", "src", "lib", "schema-reconhecedor.ts");
const MIGRATIONS = join(ROOT, "servidor", "migrations");
const BASE = mkdtempSync(join(tmpdir(), "mestre-525-"));
const PREFIX_TAG = "0000_world_places_probe";
const PREFIX_WHEN = 1700000000000;
const PREFIX_SQL = [
  "CREATE TABLE world_places (",
  "  id text PRIMARY KEY NOT NULL,",
  "  campaign_id text NOT NULL,",
  "  territory_id text,",
  "  tipo text,",
  "  place_type_id integer,",
  "  parent_id text",
  ");",
].join("\n");

const realJournal = JSON.parse(readFileSync(join(MIGRATIONS, "meta", "_journal.json"), "utf8"));
const entry95 = realJournal.entries.find((e) => e.tag === "0095_mixed_krista_starr");
const entry96 = realJournal.entries.find((e) => e.tag === "0096_contadores_mortes");
const entry97 = realJournal.entries.find((e) => e.tag === "0097_combate_encontros");
if (!entry95 || !entry96 || !entry97) throw new Error("Migrations 0095-0097 ausentes");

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
const hashLf = (text) => createHash("sha256")
  .update(text.replace(/\r\n?/g, "\n"))
  .digest("hex");
const aplicarSql = (db, sql, breakpoints) => {
  const partes = breakpoints === false ? [sql] : sql.split("--> statement-breakpoint");
  for (const p of partes) {
    const stmt = p.trim();
    if (stmt) db.exec(stmt);
  }
};

const fixtureMigDir = join(BASE, "migrations");
mkdirSync(join(fixtureMigDir, "meta"), { recursive: true });
writeFileSync(join(fixtureMigDir, `${PREFIX_TAG}.sql`), PREFIX_SQL, "utf8");
writeFileSync(join(fixtureMigDir, "0095_mixed_krista_starr.sql"), readFileSync(join(MIGRATIONS, "0095_mixed_krista_starr.sql"), "utf8"), "utf8");
writeFileSync(join(fixtureMigDir, "0096_contadores_mortes.sql"), readFileSync(join(MIGRATIONS, "0096_contadores_mortes.sql"), "utf8"), "utf8");
writeFileSync(join(fixtureMigDir, "0097_combate_encontros.sql"), readFileSync(join(MIGRATIONS, "0097_combate_encontros.sql"), "utf8"), "utf8");
writeFileSync(
  join(fixtureMigDir, "0098_index_structure_probe.sql"),
  "CREATE UNIQUE INDEX `probe_expr_idx` ON `world_places` (lower(tipo));--> statement-breakpoint\n" +
  "CREATE INDEX `probe_partial_idx` ON `world_places` (tipo) WHERE tipo = 'Admin';",
  "utf8",
);

const entries = [
  { idx: 0, version: "6", when: PREFIX_WHEN, tag: PREFIX_TAG, breakpoints: true },
  { ...entry95, idx: 1 },
  { ...entry96, idx: 2 },
  { ...entry97, idx: 3 },
  { idx: 4, version: "6", when: entry97.when + 1, tag: "0098_index_structure_probe", breakpoints: true },
];
writeFileSync(
  join(fixtureMigDir, "meta", "_journal.json"),
  JSON.stringify({ version: "7", dialect: "sqlite", entries }),
  "utf8",
);

const criarFixture = (nome, alteracao) => {
  const dir = join(BASE, nome);
  const state = join(dir, "state");
  mkdirSync(state, { recursive: true });
  const dbPath = join(dir, "mestre-rpg.db");
  const db = new Database(dbPath);
  try {
    db.exec(PREFIX_SQL);
    db.exec(
      'CREATE TABLE "__drizzle_migrations" (' +
      '"id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, ' +
      '"hash" text NOT NULL, "created_at" numeric)',
    );
    db.prepare("INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)")
      .run(hashLf(PREFIX_SQL), PREFIX_WHEN);
    alteracao?.(db);
  } finally {
    db.close();
  }
  return { dbPath, state };
};

const PROBE = join(BASE, "probe-525.mts");
writeFileSync(
  PROBE,
  "const mod = await import(" + JSON.stringify(pathToFileURL(MODULO).href) + ");\n" +
  "const r = await mod.reconhecerSchema(process.argv[2], process.argv[3], process.env);\n" +
  "console.log('RESULT:' + JSON.stringify(r ?? null));\n",
  "utf8",
);

const reconhecer = (fixture) => {
  const r = spawnSync(process.execPath, [PROBE, fixture.dbPath, fixtureMigDir], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 60000,
    env: { ...process.env, MESTRE_STATE_DIR: fixture.state },
  });
  const match = String(r.stdout ?? "").match(/RESULT:(.*)/);
  if (r.status !== 0 || !match) {
    return {
      ok: null,
      erro: "probe exit=" + r.status +
        " stdout=" + String(r.stdout ?? "").slice(-300) +
        " stderr=" + String(r.stderr ?? "").slice(-500),
    };
  }
  try {
    return JSON.parse(match[1]);
  } catch {
    return { ok: null, erro: "JSON invalido: " + match[1] };
  }
};

try {
  sec("Prefixo aplicado antes da migration 0095");
  const antes = criarFixture("antes-0095");
  t("prefixo sem indices antecipados reconhecido", reconhecer(antes).ok === true, JSON.stringify(reconhecer(antes)));

  sec("Indices antecipados declarados pela 0095");
  const todos = criarFixture("todos-0095", (db) => aplicarSql(
    db,
    readFileSync(join(MIGRATIONS, "0095_mixed_krista_starr.sql"), "utf8"),
    entry95.breakpoints,
  ));
  t("tres indices exatos reconhecidos", reconhecer(todos).ok === true, JSON.stringify(reconhecer(todos)));

  const um = criarFixture("um-0095", (db) => {
    db.exec("CREATE INDEX IF NOT EXISTS `world_places_tipo_idx` ON `world_places` (`tipo`)");
  });
  t("subconjunto valido reconhecido", reconhecer(um).ok === true, JSON.stringify(reconhecer(um)));

  const equivalenteFormatado = criarFixture("equivalente-formatado-0095", (db) => {
    // Mesma estrutura da migration 0095, com aspas e espaçamento diferentes.
    // O reconhecedor deve comparar os metadados reais do SQLite, não o SQL bruto.
    db.exec('CREATE INDEX "world_places_tipo_idx" ON "world_places"("tipo")');
  });
  const rEquivalenteFormatado = reconhecer(equivalenteFormatado);
  t(
    "indice semanticamente equivalente aceita aspas e espacos diferentes",
    rEquivalenteFormatado.ok === true,
    JSON.stringify(rEquivalenteFormatado),
  );

  sec("Execucao idempotente da migration 0095");
  const repetida = criarFixture("repetida-0095", (db) => {
    const sql = readFileSync(join(MIGRATIONS, "0095_mixed_krista_starr.sql"), "utf8");
    aplicarSql(db, sql, entry95.breakpoints);
    aplicarSql(db, sql, entry95.breakpoints);
  });
  t("CREATE INDEX IF NOT EXISTS repetido nao altera reconhecimento", reconhecer(repetida).ok === true, JSON.stringify(reconhecer(repetida)));

  sec("Cenarios negativos");
  const nomeDiferente = criarFixture("nome-diferente", (db) => {
    db.exec("CREATE INDEX `world_places_tipo_idx` ON `world_places` (`territory_id`)");
  });
  const rNomeDiferente = reconhecer(nomeDiferente);
  t("mesmo nome com coluna diferente rejeitado", rNomeDiferente.ok === false && rNomeDiferente.motivo === "estrutura-divergente", JSON.stringify(rNomeDiferente));

  const unicoDiferente = criarFixture("unico-diferente", (db) => {
    db.exec("CREATE UNIQUE INDEX `world_places_tipo_idx` ON `world_places` (`tipo`)");
  });
  const rUnicoDiferente = reconhecer(unicoDiferente);
  t("mesmo nome com unicidade diferente rejeitado", rUnicoDiferente.ok === false && rUnicoDiferente.motivo === "estrutura-divergente", JSON.stringify(rUnicoDiferente));

  const parcialDiferente = criarFixture("parcial-diferente", (db) => {
    db.exec("CREATE INDEX `world_places_tipo_idx` ON `world_places` (`tipo`) WHERE territory_id IS NOT NULL");
  });
  const rParcialDiferente = reconhecer(parcialDiferente);
  t("mesmo nome com parcialidade diferente rejeitada", rParcialDiferente.ok === false && rParcialDiferente.motivo === "estrutura-divergente", JSON.stringify(rParcialDiferente));

  const expressaoDiferente = criarFixture("expressao-diferente", (db) => {
    db.exec("CREATE INDEX `world_places_tipo_idx` ON `world_places` (lower(tipo))");
  });
  const rExpressaoDiferente = reconhecer(expressaoDiferente);
  t("mesmo nome com expressao diferente rejeitada", rExpressaoDiferente.ok === false && rExpressaoDiferente.motivo === "estrutura-divergente", JSON.stringify(rExpressaoDiferente));

  const expressaoPendenteDiferente = criarFixture("expressao-pendente-diferente", (db) => {
    db.exec("CREATE UNIQUE INDEX `probe_expr_idx` ON `world_places` (upper(tipo))");
  });
  const rExpressaoPendenteDiferente = reconhecer(expressaoPendenteDiferente);
  t("expressao de indice pendente diferente rejeitada", rExpressaoPendenteDiferente.ok === false && rExpressaoPendenteDiferente.motivo === "estrutura-divergente", JSON.stringify(rExpressaoPendenteDiferente));

  const literalParcialDiferente = criarFixture("literal-parcial-diferente", (db) => {
    db.exec("CREATE INDEX `probe_partial_idx` ON `world_places` (tipo) WHERE tipo = 'admin'");
  });
  const rLiteralParcialDiferente = reconhecer(literalParcialDiferente);
  t("literal case-sensitive de indice parcial pendente rejeitado", rLiteralParcialDiferente.ok === false && rLiteralParcialDiferente.motivo === "estrutura-divergente", JSON.stringify(rLiteralParcialDiferente));

  const extra = criarFixture("extra-nao-declarado", (db) => {
    db.exec("CREATE INDEX `world_places_extra_idx` ON `world_places` (`campaign_id`)");
  });
  const rExtra = reconhecer(extra);
  t("indice extra nao declarado rejeitado", rExtra.ok === false && rExtra.motivo === "estrutura-divergente", JSON.stringify(rExtra));

  const trigger = criarFixture("trigger-extra", (db) => {
    db.exec("CREATE TRIGGER world_places_extra_trigger AFTER INSERT ON world_places BEGIN SELECT 1; END");
  });
  const rTrigger = reconhecer(trigger);
  t("trigger extra rejeitado", rTrigger.ok === false && rTrigger.motivo === "estrutura-divergente", JSON.stringify(rTrigger));

  const coluna = criarFixture("coluna-extra", (db) => {
    db.exec("ALTER TABLE world_places ADD COLUMN divergencia_extra TEXT");
  });
  const rColuna = reconhecer(coluna);
  t("coluna extra rejeitada", rColuna.ok === false && rColuna.motivo === "estrutura-divergente", JSON.stringify(rColuna));
} catch (e) {
  fail++;
  console.error("FALHA FATAL:", e);
} finally {
  try { rmSync(BASE, { recursive: true, force: true }); } catch { /* best effort */ }
}

console.log("\n==== reconhecedor indices 525: " + pass + " ok, " + fail + " falhas ====");
process.exit(fail ? 1 : 0);
