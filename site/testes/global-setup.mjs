import { fileURLToPath } from "node:url";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { writeFileSync, mkdirSync, existsSync, statSync } from "node:fs";

const RAIZ_REPO = resolve(fileURLToPath(import.meta.url), "..", "..", "..");
const TMP = mkdtempSync(join(tmpdir(), "e2e-"));
const BANCO = join(TMP, "banco", "mestre-rpg.db");
const ARQUIVOS = join(TMP, "arquivos", "campanhas");
const BACKUPS = join(TMP, "backups");
const STATE = join(TMP, "state");

process.env.MESTRE_BANCO = BANCO;
process.env.MESTRE_ARQUIVOS = ARQUIVOS;
process.env.MESTRE_BACKUPS = BACKUPS;
process.env.MESTRE_STATE_DIR = STATE;

function log(msg) {
  console.log(`[global-setup] ${new Date().toISOString()} ${msg}`);
}

function resolvePath(p) {
  return p;
}

async function globalSetup() {
  const startTotal = Date.now();
  log("Iniciando globalSetup");
  log("Banco: " + BANCO);

  log("Criando diretórios...");
  mkdirSync(join(TMP, "banco"), { recursive: true });
  mkdirSync(ARQUIVOS, { recursive: true });
  mkdirSync(BACKUPS, { recursive: true });
  mkdirSync(STATE, { recursive: true });
  log("Diretórios criados");

  log("Verificando WAL/SHM...");
  log("  -wal: " + (existsSync(BANCO + "-wal") ? "existe" : "não existe"));
  log("  -shm: " + (existsSync(BANCO + "-shm") ? "existe" : "não existe"));

  log("Iniciando bootstrap...");
  const bootstrapStart = Date.now();
  const bootstrap = spawnSync("node", [join(RAIZ_REPO, "scripts", "autorizar-bootstrap.mjs"), "--confirmar-provisionamento"], {
    env: { ...process.env }, encoding: "utf8", timeout: 60000,
  });
  log("Bootstrap concluído em " + (Date.now() - bootstrapStart) + "ms, status: " + bootstrap.status);
  if (bootstrap.status !== 0) {
    throw new Error("bootstrap falhou: status=" + bootstrap.status + "\nstdout=" + bootstrap.stdout + "\nstderr=" + bootstrap.stderr);
  }
  log("  -wal após bootstrap: " + (existsSync(BANCO + "-wal") ? "existe" : "não existe"));
  log("  -shm após bootstrap: " + (existsSync(BANCO + "-shm") ? "existe" : "não existe"));

  log("Iniciando migrações...");
  const migStart = Date.now();
  const mig = spawnSync("node", [join(RAIZ_REPO, "servidor", "dist", "db", "migrate.js")], {
    env: { ...process.env }, encoding: "utf8", timeout: 120000,
  });
  log("Migrações concluídas em " + (Date.now() - migStart) + "ms, status: " + mig.status);
  if (mig.status !== 0) {
    throw new Error("migrate falhou: status=" + mig.status + "\nstdout=" + mig.stdout + "\nstderr=" + mig.stderr);
  }
  log("  -wal após migrações: " + (existsSync(BANCO + "-wal") ? "existe" : "não existe"));
  log("  -shm após migrações: " + (existsSync(BANCO + "-shm") ? "existe" : "não existe"));
  log("  Tamanho do banco: " + (existsSync(BANCO) ? statSync(BANCO).size + " bytes" : "não existe"));

  log("Importando módulos do servidor...");
  const importStart = Date.now();
  const { getDb } = await import("../../servidor/dist/db/index.js");
  const schema = await import("../../servidor/dist/db/schema.js");
  const { hashSenha } = await import("../../servidor/dist/lib/password.js");
  log("Módulos importados em " + (Date.now() - importStart) + "ms");

  log("Criando conexão com banco...");
  const dbStart = Date.now();
  const db = getDb();
  log("Conexão criada em " + (Date.now() - dbStart) + "ms");
  const agora = new Date();

  log("Criando usuário mestre...");
  const mestreStart = Date.now();
  const MESTRE_ID = "u-mestre-e2e";
  await db.insert(schema.users).values({
    id: MESTRE_ID,
    username: "mestre_e2e",
    passwordHash: await hashSenha("SenhaForte123!"),
    isAdmin: true,
    status: "ativo",
    createdAt: agora,
    updatedAt: agora,
  });
  log("Usuário mestre criado em " + (Date.now() - mestreStart) + "ms");

  log("Criando usuário jogador...");
  const jogadorStart = Date.now();
  const JOGADOR_ID = "u-jogador-e2e";
  await db.insert(schema.users).values({
    id: JOGADOR_ID,
    username: "jogador_e2e",
    passwordHash: await hashSenha("SenhaForte123!"),
    isAdmin: false,
    status: "ativo",
    createdAt: agora,
    updatedAt: agora,
  });
  log("Usuário jogador criado em " + (Date.now() - jogadorStart) + "ms");

  log("Usuários de teste criados: mestre_e2e / jogador_e2e");
  log("globalSetup TOTAL: " + (Date.now() - startTotal) + "ms");
}

if (process.argv[1] && process.argv[1].includes("global-setup.mjs")) {
  globalSetup().catch((err) => {
    console.error("[global-setup] ERRO FATAL: " + err.message);
    process.exit(1);
  });
}

export default globalSetup;
