import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

const TMP = mkdtempSync(join(tmpdir(), "mestre-tmp-"));
export const CAMINHO_BANCO = join(TMP, "banco", "mestre-rpg.db");

let _db: Awaited<ReturnType<typeof import("../src/db/index.js")>>["getDb"] extends () => infer D ? D : never;

export async function criarBancoTemporario() {
  process.env.MESTRE_BANCO = CAMINHO_BANCO;
  process.env.MESTRE_ARQUIVOS = join(TMP, "arquivos", "campanhas");
  process.env.MESTRE_BACKUPS = join(TMP, "backups");
  process.env.MESTRE_STATE_DIR = join(TMP, "state");

  const { criarBanco } = await import("../src/db/index.js");
  const db = criarBanco(CAMINHO_BANCO);
  const migracoes = join(__dirname, "..", "migrations");
  migrate(db as never, { migrationsFolder: migracoes });
  _db = db as never;
  return { db };
}

export function getDb() {
  if (!_db) throw new Error("criarBancoTemporario não foi chamado");
  return _db;
}

export async function fecharBanco() {
  const { fecharBanco } = await import("../src/db/index.js");
  fecharBanco();
  _db = undefined as never;
}

function dirname(p: string): string {
  const partes = p.split(join("/", ""));
  return partes.slice(0, -1).join("/");
}
