// Infra compartilhada das suítes de teste da Etapa 2.
// Cria um banco SQLite NOVO em diretório temporário, aplica as
// migrations do servidor e semeia fixtures 100% sintéticas via API
// e INSERTs diretos — nunca copia banco/mestre-rpg.db nem usa
// contas/campanhas reais.
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { hashSenha, hashToken } from "./servidor/dist/lib/password.js";
import {
  autorizarPrimeiroBootstrap, gravarProvisionamento, lerProvisionamento,
} from "./scripts/estado-externo.mjs";

const REPO = dirname(fileURLToPath(import.meta.url));

export function dirTeste(nome) {
  return mkdtempSync(join(tmpdir(), `mrpg-${nome}-`));
}

/** Cria banco vazio e aplica todas as migrations do servidor. */
export async function prepararBanco(banco) {
  for (const suf of ["", "-wal", "-shm"]) rmSync(banco + suf, { force: true });
  // P10-B: migrate.ts só segue com banco vazio quando o estado de
  // instalação é reconhecido (bootstrap autorizado). Provisiona o
  // state dir isolado por banco — mesmo env que o filho recebe.
  const stateDir = join(dirname(banco), "state-externo");
  const envEstado = {
    ...process.env,
    MESTRE_STATE_DIR: stateDir,
    MESTRE_BANCO: banco,
    MESTRE_BACKUPS: join(dirname(banco), "backups"),
  };
  if (lerProvisionamento(REPO, envEstado).status === "ausente") {
    gravarProvisionamento(REPO, envEstado);
  }
  const auth = autorizarPrimeiroBootstrap(REPO, envEstado);
  if (!auth.autorizado) {
    throw new Error(`prepararBanco: bootstrap não autorizado (${auth.motivo})`);
  }
  await new Promise((res, rej) => {
    const p = spawn("node", ["servidor/dist/db/migrate.js"], {
      env: { ...process.env, MESTRE_BANCO: banco, MESTRE_STATE_DIR: stateDir, MESTRE_BACKUPS: join(dirname(banco), "backups") },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let err = "";
    p.stderr.on("data", (d) => { err += d; });
    p.on("exit", (code) => code === 0 ? res() : rej(new Error(`migrate falhou (${code}): ${err}`)));
  });
}

export function portaLivre() {
  return new Promise((res, rej) => {
    const s = createServer();
    s.once("error", rej);
    s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); });
  });
}

const TAMANHO_BUF_SAIDA = 32 * 1024;

export function subirServidor(porta, { banco, arquivos, backups, env }) {
  const proc = spawn("node", ["servidor/dist/index.js"], {
    env: {
      ...process.env,
      NODE_ENV: "test", // barreiras/hooks de teste só existem neste ambiente
      MESTRE_PORTA: String(porta),
      MESTRE_BANCO: banco,
      MESTRE_ARQUIVOS: arquivos,
      MESTRE_BACKUPS: backups,
      ...(env ?? {}),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  // Diagnóstico: acumula stdout/stderr do filho (cauda limitada) para que
  // uma morte precoce seja investigável — sem isso o erro "servidor morreu"
  // não carrega nenhuma evidência do motivo real.
  const buf = { out: "", err: "" };
  const acumular = (canal) => (d) => {
    buf[canal] += d;
    if (buf[canal].length > TAMANHO_BUF_SAIDA) buf[canal] = buf[canal].slice(-TAMANHO_BUF_SAIDA);
  };
  proc.stdout?.on("data", acumular("out"));
  proc.stderr?.on("data", acumular("err"));
  proc.mestreSaida = buf;
  return proc;
}

function caudaSaida(proc) {
  const b = proc?.mestreSaida;
  if (!b) return "";
  const partes = [];
  if (b.out.trim()) partes.push("stdout:\n" + b.out.trimEnd().slice(-4000));
  if (b.err.trim()) partes.push("stderr:\n" + b.err.trimEnd().slice(-4000));
  return partes.length ? "\n--- saída do servidor ---\n" + partes.join("\n") : "";
}

export async function esperarSaudavel(base, proc, timeoutMs = 90000) {
  const limite = Date.now() + timeoutMs;
  while (Date.now() < limite) {
    try { const r = await fetch(base + "/api/health", { signal: AbortSignal.timeout(2000) }); if (r.ok) return; } catch { }
    if (proc.exitCode !== null) throw new Error("servidor morreu: " + proc.exitCode + caudaSaida(proc));
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error("timeout aguardando /api/health" + caudaSaida(proc));
}

export function comDb(banco, fn) {
  const db = new Database(banco, { readonly: true });
  try { return fn(db); } finally { db.close(); }
}

/**
 * Encerra o processo do servidor e AGUARDA a saída (com timeout de
 * segurança). Garante que handles do SQLite/WAL são liberados antes da
 * limpeza do diretório — essencial no Windows.
 */
export async function encerrarServidor(proc, timeoutMs = 10000) {
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) {
    return { exitCode: proc?.exitCode ?? null, signalCode: proc?.signalCode ?? null, fallback: false, jaEncerrado: true };
  }
  const esperarExit = () => new Promise((resolve, reject) => {
    if (proc.exitCode !== null || proc.signalCode !== null) return resolve();
    const timer = setTimeout(() => {
      proc.removeListener("exit", onExit);
      reject(new Error("timeout aguardando encerramento real do servidor"));
    }, timeoutMs);
    const onExit = () => { clearTimeout(timer); resolve(); };
    proc.once("exit", onExit);
  });

  let fallback = false;
  proc.kill("SIGTERM");
  try {
    await esperarExit();
  } catch {
    fallback = true;
    try { proc.kill("SIGKILL"); } catch (erro) {
      if (proc.exitCode === null && proc.signalCode === null) throw erro;
    }
    await esperarExit();
  }
  return { exitCode: proc.exitCode, signalCode: proc.signalCode, fallback };
}
/**
 * Remove o diretório temporário da suíte com retentativas (Windows/AV).
 * Retorna true se removido; em falha, emite aviso explícito no stderr —
 * nunca oculta o erro de limpeza.
 */
export function limparDir(dir) {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 500 });
    return true;
  } catch (e) {
    console.error(`[limpeza] FALHA ao remover ${dir}: ${e?.message ?? e}`);
    process.exitCode = 1;
    return false;
  }
}

export function abrirDb(banco) {
  return new Database(banco);
}

export async function req(base, metodo, path, { cookie, body, headers } = {}) {
  const r = await fetch(base + "/api" + path, {
    method: metodo,
    headers: { "content-type": "application/json", cookie: cookie ?? "", ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}

/** Sessão autenticada direta no banco (sem passar por login HTTP). */
export function sessao(banco, userId) {
  const db = abrirDb(banco);
  const token = "t-" + crypto.randomUUID();
  db.prepare("insert into auth_sessions (id,user_id,token_hash,user_agent,ip,expires_at,created_at) values (?,?,?,?,?,?,?)")
    .run(crypto.randomUUID(), userId, hashToken(token), "teste", "127.0.0.1", Date.now() + 86400000, Date.now());
  db.close();
  return `mestre_rpg_session=${encodeURIComponent(token)}`;
}

/**
 * Cria o cenário mínimo via API real:
 * - admin pelo POST /api/auth/setup (único caminho que cria admin
 *   respeitando admin_principal/triggers);
 * - campanha via POST /api/campaigns (cria membership mestre);
 * - jogadores via INSERT direto (is_admin=0) + membership.
 * Retorna ids e cookies. `opts.financeiro`/`opts.hp`/`opts.vitalidade`
 * ajustam o config do rule_set ativo da campanha.
 */
export async function criarCenario(base, banco, opts = {}) {
  const setup = await req(base, "POST", "/auth/setup", {
    body: { username: "mestre_teste", password: "senha-forte-123", displayName: "Mestre Teste" },
  });
  if (setup.status !== 201) throw new Error("setup admin falhou: " + JSON.stringify(setup.json));
  const adminId = comDb(banco, (db) => db.prepare("select id from users where username='mestre_teste'").get().id);
  const cookieMestre = sessao(banco, adminId);

  const camp = await req(base, "POST", "/campaigns", {
    cookie: cookieMestre,
    body: { name: opts.campanha ?? "Campanha Teste" },
  });
  if (camp.status !== 201 && camp.status !== 200) throw new Error("criar campanha falhou: " + JSON.stringify(camp.json));
  const campId = camp.json?.campanha?.id;

  // Ajusta config do rule_set ativo (criado sob demanda por carregarRegras;
  // garantimos a linha aqui para os testes não dependerem de lazy-init).
  const db = abrirDb(banco);
  const agora = Date.now();
  let rs = db.prepare("select id, config from rule_sets where campaign_id=? and is_active=1").get(campId);
  if (!rs) {
    const id = crypto.randomUUID();
    db.prepare("insert into rule_sets (id,campaign_id,name,version,is_active,config,created_at,updated_at) values (?,?,?,?,1,?,?,?)")
      .run(id, campId, "Regras da campanha", 1, "{}", agora, agora);
    rs = { id, config: "{}" };
  }
  const cfg = JSON.parse(rs.config || "{}");
  if (opts.config) {
    for (const [k, v] of Object.entries(opts.config)) cfg[k] = v;
  }
  db.prepare("update rule_sets set config=? where id=?").run(JSON.stringify(cfg), rs.id);

  // Jogadores sintéticos
  const jogadores = {};
  for (const [apelido, username] of Object.entries(opts.jogadores ?? { jogador1: "jogador_um", jogador2: "jogador_dois" })) {
    const uid = crypto.randomUUID();
    db.prepare("insert into users (id,username,display_name,password_hash,is_admin,status,created_at,updated_at) values (?,?,?,?,0,'ativo',?,?)")
      .run(uid, username, `Jogador ${apelido}`, await hashSenha("senha-jogador-123"), agora, agora);
    const mid = crypto.randomUUID();
    db.prepare("insert into memberships (id,campaign_id,user_id,role,status,joined_at,created_at,updated_at) values (?,?,?,'jogador','ativo',?,?,?)")
      .run(mid, campId, uid, agora, agora, agora);
    jogadores[apelido] = { id: uid, membershipId: mid, cookie: sessao(banco, uid), username };
  }
  // membership do mestre (owner já tem como mestre via criação da campanha)
  const membMestre = db.prepare("select id from memberships where campaign_id=? and user_id=?").get(campId, adminId).id;

  // Template de ficha publicado (opcional, com campo "for" para HP)
  let templateVersionId = null;
  if (opts.ficha !== false) {
    const estrutura = {
      versao: 1,
      secoes: [{ id: "s1", titulo: "Atributos", ordem: 0, campos: [{ id: "for", label: "FOR", tipo: "inteiro", semantico: "atributo" }] }],
      pontos: { habilitado: false, pontosIniciais: 0, pools: [], custos: {} },
    };
    // opts.fichaDigital: estende a ficha mínima com campo
    // conhecimento/selecao_nivel + rule_definition 'computador' —
    // pré-requisito do pacote digital de NPC (#527/#528), que falha
    // deterministicamente sem eles. Opt-in: quem não cria lotes NPC
    // segue com a ficha mínima.
    if (opts.fichaDigital) {
      estrutura.secoes[0].campos.push({
        id: "conhecimento", label: "Conhecimentos", tipo: "selecao_nivel",
        semantico: "conhecimento", regraKind: "conhecimento",
      });
    }
    const tplId = crypto.randomUUID(), verId = crypto.randomUUID();
    db.prepare("insert into sheet_templates (id,campaign_id,name,description,owner_id,is_active,is_default,created_at,updated_at) values (?,?,?,?,?,1,1,?,?)")
      .run(tplId, campId, "Ficha Teste", null, adminId, agora, agora);
    db.prepare("insert into sheet_versions (id,template_id,version,structure,published_at,created_at) values (?,?,1,?,?,?)")
      .run(verId, tplId, JSON.stringify(estrutura), agora, agora);
    db.prepare("update sheet_templates set current_version_id=? where id=?").run(verId, tplId);
    templateVersionId = verId;
    if (opts.fichaDigital) {
      db.prepare("insert into rule_definitions (id,rule_set_id,kind,key,name,category,parent_key,definition,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)")
        .run(crypto.randomUUID(), rs.id, "conhecimento", "computador", "Computador", "Tecnologia e computação", null, JSON.stringify({ disponivel: true }), agora, agora);
    }
  }

  const novoPersonagem = (membershipId, nome, dataExtra = {}) => {
    const w = abrirDb(banco);
    try {
      const id = crypto.randomUUID();
      w.prepare("insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)")
        .run(id, campId, membershipId, templateVersionId, nome,
          JSON.stringify({ for: 5, ...dataExtra }), "{}", "aprovada", 0, agora, agora);
      return id;
    } finally { w.close(); }
  };

  const personagemMestre = opts.personagemMestre === false ? null : novoPersonagem(membMestre, "Mestre Herói");
  db.close();
  return {
    adminId, cookieMestre, campId, jogadores, membMestre, novoPersonagem,
    personagemMestre,
  };
}

/** Ativa o Mundo Vivo da campanha (Dono 7269631131 / contrato TG
 *  7269851733): status 'andamento' + sessão de mesa 'ativa'. Sem
 *  isso as superfícies temporais/autônomas ficam congeladas —
 *  commit de lote NPC → 409 mundo_inativo; liquidação de
 *  patrocínio (sweep e lazy) não avança. Uso: chamar após
 *  criarCenario quando a suíte exercita simulação do mundo. */
export async function ativarMundoVivo(base, cookieMestre, campId) {
  const p = await req(base, "PATCH", `/campaigns/${campId}`, {
    cookie: cookieMestre, body: { status: "andamento" },
  });
  if (p.status !== 200) throw new Error("ativar campanha falhou: " + JSON.stringify(p.json));
  const s = await req(base, "POST", `/campaigns/${campId}/sessoes`, {
    cookie: cookieMestre, body: { nome: "Mesa" },
  });
  if (s.status !== 201) throw new Error("criar sessão falhou: " + JSON.stringify(s.json));
  return s.json?.sessao?.id ?? null;
}


/**
 * Seleciona uma seção da navegação categorizada da campanha.
 * Os grupos são apresentação; o conteúdo e a autorização continuam sendo
 * publicados por Campanha.tsx. O helper evita que os E2E dependam da ordem
 * visual dos botões ou da categoria estar previamente aberta.
 */
const CATEGORIA_POR_SECAO = Object.freeze({
  "Mesa": "jogo",
  "Diário": "jogo",
  "Histórico": "jogo",
  "Informações": "campanha",
  "Arquivos": "campanha",
  "Personagens": "personagens",
  "Fichas": "personagens",
  "Recompensas XP": "personagens",
  "Órgãos": "mundo",
  "Território": "mundo",
  "Lugares": "mundo",
  "Mapa": "mundo",
  "Trabalho": "atividades",
  "Regras": "gestao",
  "Participantes": "gestao",
  "Convites": "gestao",
  "Instalações": "gestao",
});

export async function selecionarAbaCampanha(page, rotulo) {
  const categoriaId = CATEGORIA_POR_SECAO[rotulo];
  if (!categoriaId) throw new Error(`Seção de campanha sem categoria: ${rotulo}`);

  const gatilho = page.locator(`#categoria-${categoriaId}`);
  await gatilho.waitFor({ state: "visible", timeout: 15000 });

  const submenu = page.locator(`#topo-nav-submenu-${categoriaId}`);
  if (!(await submenu.isVisible())) await gatilho.click();

  const item = submenu.getByRole("button", { name: rotulo, exact: true });
  await item.waitFor({ state: "visible", timeout: 15000 });
  await item.click();
  return item;
}


/** Conta a seção dentro do grupo autorizado, abrindo a categoria se preciso. */
export async function contarAbaCampanha(page, rotulo) {
  const categoriaId = CATEGORIA_POR_SECAO[rotulo];
  if (!categoriaId) throw new Error(`Seção de campanha sem categoria: ${rotulo}`);
  const gatilho = page.locator(`#categoria-${categoriaId}`);
  if (!(await gatilho.count())) return 0;
  const submenu = page.locator(`#topo-nav-submenu-${categoriaId}`);
  if (!(await submenu.isVisible())) await gatilho.click();
  return submenu.getByRole("button", { name: rotulo, exact: true }).count();
}
