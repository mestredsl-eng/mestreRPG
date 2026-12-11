import { fileURLToPath } from "node:url";
import { createServer as createNetServer } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync, spawn } from "node:child_process";
import { writeFileSync, readFileSync, mkdirSync, existsSync, statSync } from "node:fs";

const RAIZ_REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const TMP = mkdtempSync(join(tmpdir(), "e2e-"));
const BANCO = join(TMP, "banco", "mestre-rpg.db");
const ARQUIVOS = join(TMP, "arquivos", "campanhas");
const BACKUPS = join(TMP, "backups");
const STATE = join(TMP, "state");
const ESTADO = join(TMP, "estado.json");
const PORTA_API = 3001;

process.env.MESTRE_BANCO = BANCO;
process.env.MESTRE_ARQUIVOS = ARQUIVOS;
process.env.MESTRE_BACKUPS = BACKUPS;
process.env.MESTRE_STATE_DIR = STATE;
process.env.MESTRE_PORTA = String(PORTA_API);
process.env.MESTRE_HOST = "127.0.0.1";

function log(msg) {
  console.log(`[global-setup] ${new Date().toISOString()} ${msg}`);
}

function resolvePath(p) {
  return p;
}

async function garantirPortaLivre(porta) {
  await new Promise((resolve, reject) => {
    const probe = createNetServer();
    probe.once("error", (err) => reject(new Error(`Porta ${porta} indisponível para a API E2E: ${err.message}`)));
    probe.listen(porta, "127.0.0.1", () => {
      probe.close((err) => err ? reject(err) : resolve());
    });
  });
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
  const { getDb, fecharBanco } = await import("../../servidor/dist/db/index.js");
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

  log("Criando campanha de teste para editor cartográfico...");
  const campanhaStart = Date.now();
  const CAMPAIGN_ID = "c-editor-cartografico-teste";
  await db.insert(schema.campaigns).values({
    id: CAMPAIGN_ID,
    name: "Campanha Teste Editor Cartografico",
    description: "E2E",
    system: "D&D",
    ownerId: MESTRE_ID,
    createdAt: agora,
    updatedAt: agora,
  });
  await db.insert(schema.memberships).values({
    id: "m-editor-cartografico-teste",
    campaignId: CAMPAIGN_ID,
    userId: MESTRE_ID,
    role: "mestre",
    joinedAt: agora,
    createdAt: agora,
    updatedAt: agora,
  });
  await db.insert(schema.memberships).values({
    id: "m-editor-cartografico-jogador-teste",
    campaignId: CAMPAIGN_ID,
    userId: JOGADOR_ID,
    role: "jogador",
    joinedAt: agora,
    createdAt: agora,
    updatedAt: agora,
  });
  log("Campanha de teste criada em " + (Date.now() - campanhaStart) + "ms");

  log("Fechando conexão SQLite e liberando trava de instância...");
  fecharBanco();
  log("Conexão SQLite fechada e trava liberada");

  const estado = { TMP, BANCO, PORTA_API, CAMPAIGN_ID: "c-editor-cartografico-teste" };
  writeFileSync(ESTADO, JSON.stringify(estado, null, 2), "utf8");
  log("Estado salvo em " + ESTADO);

  await garantirPortaLivre(PORTA_API);
  log("Porta " + PORTA_API + " reservada para a API E2E (loopback)");
  log("Iniciando API em " + PORTA_API + " com banco temporário...");
  processoApi = spawn("node", [join(RAIZ_REPO, "servidor", "dist", "index.js")], {
    cwd: RAIZ_REPO,
    env: { ...process.env, MESTRE_PORTA: String(PORTA_API), MESTRE_HOST: "127.0.0.1" },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  let apiSaida = "";
  processoApi.stdout.on("data", (d) => { apiSaida += d.toString(); });
  processoApi.stderr.on("data", (d) => { apiSaida += d.toString(); });

  // Aguarda /api/health responder.
  const urlHealth = `http://127.0.0.1:${PORTA_API}/api/health`;
  let saudavel = false;
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    if (processoApi.exitCode !== null || processoApi.signalCode !== null) {
      throw new Error(`A API E2E encerrou antes do health (exit=${processoApi.exitCode}, signal=${processoApi.signalCode})\\n${apiSaida}`);
    }
    try {
      const res = await fetch(urlHealth);
      if (res.ok) {
        // Dá oportunidade ao evento "exit" de denunciar falha de bind antes de aceitar health.
        await new Promise((r) => setImmediate(r));
        if (processoApi.exitCode === null && processoApi.signalCode === null) {
          saudavel = true;
          log("API E2E própria respondeu health na tentativa " + (i + 1));
          break;
        }
      }
    } catch (_) { /* ainda não está subindo */ }
  }
  if (!saudavel) {
    console.error("[global-setup] API não respondeu em " + urlHealth);
    console.error("--- saída do servidor ---");
    console.error(apiSaida || "(vazia)");
    console.error("-------------------------");
    processoApi.kill();
    throw new Error("API E2E não respondeu no prazo");
  }
  log("API disponível em " + urlHealth);

  log("globalSetup TOTAL: " + (Date.now() - startTotal) + "ms");

  // Retorna a função de limpeza para o Playwright encerrar a API ao final.
  return async () => {
    if (processoApi) {
      try { processoApi.kill("SIGTERM"); } catch (_) { /* best-effort */ }
      log("API encerrada pelo retorno do globalSetup");
    }
    log("Banco temporário mantido em " + TMP + " para inspeção");
  };
}

// Estado persistido para o teardown encerrar a API.
let processoApi = null;

export const teardown = async () => {
  try {
    const estado = JSON.parse(readFileSync(ESTADO, "utf8"));
    if (processoApi) {
      try { processoApi.kill("SIGTERM"); } catch (_) { /* best-effort */ }
      log("API encerrada");
    }
  } catch (_) {
    // se não houver estado salvo, nada a encerrar
  }
  log("Banco temporário mantido em " + TMP + " para inspeção");
};

if (process.argv[1] && process.argv[1].includes("global-setup.mjs")) {
  globalSetup().catch((err) => {
    console.error("[global-setup] ERRO FATAL: " + err.message);
    process.exit(1);
  });
}

export default globalSetup;
