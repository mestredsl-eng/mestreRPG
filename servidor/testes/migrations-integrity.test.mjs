import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import Database from "better-sqlite3";
import { validarPastaMigracoes } from "../scripts/validar-migrations.mjs";
import { substituirArquivoAtomico } from "../scripts/arquivo-atomico.mjs";
import { copiarArtefatoNovo } from "../scripts/copiar-artefato-novo.mjs";
import { fsyncDiretorio } from "../scripts/fsync-diretorio.mjs";
import { adquirirBloqueioGeracao } from "../scripts/bloqueio-geracao.mjs";
import {
  marcarPublicacaoPendente,
  recuperarPublicacaoPendente,
  exigirSemPublicacaoPendente,
} from "../scripts/recuperar-publicacao-migrations.mjs";



test("migration 0113 aplica em SQLite descartável, preserva FKs/checks/índices e histórico", (t) => {
  const db = new Database(":memory:");
  t.after(() => db.close());
  db.pragma("foreign_keys = ON");
  db.exec("CREATE TABLE users (id TEXT PRIMARY KEY NOT NULL);");
  db.prepare("INSERT INTO users (id) VALUES (?)").run("user-a");
  db.prepare("INSERT INTO users (id) VALUES (?)").run("user-b");
  db.prepare("INSERT INTO users (id) VALUES (?)").run("user-c");

  const sql = fs.readFileSync(
    new URL("../migrations/0113_account_identity_links.sql", import.meta.url), "utf8",
  );
  db.exec(sql);

  const colunas = db.prepare("PRAGMA table_info(account_identity_links)").all();
  assert.ok(colunas.some((coluna) => coluna.name === "token_hash" && coluna.notnull === 1));
  const fks = db.prepare("PRAGMA foreign_key_list(account_identity_links)").all();
  assert.equal(fks.length, 4);
  assert.ok(fks.every((fk) => fk.table === "users" && fk.on_delete === "CASCADE"));

  const indices = db.prepare("PRAGMA index_list(account_identity_links)").all();
  const token = indices.find((indice) => indice.name === "account_identity_links_token_idx");
  const parAberto = indices.find((indice) => indice.name === "account_identity_links_open_pair_idx");
  assert.equal(token?.unique, 1);
  assert.equal(parAberto?.unique, 1);
  assert.equal(parAberto?.partial, 1);
  assert.ok(indices.some((indice) => indice.name === "account_identity_links_user_a_idx"));
  assert.ok(indices.some((indice) => indice.name === "account_identity_links_user_b_idx"));

  const inserir = db.prepare(`
    INSERT INTO account_identity_links (
      id, user_a_id, user_b_id, invited_by_user_id, recipient_user_id,
      token_hash, status, expires_at, accepted_at, revoked_at, created_at, updated_at
    ) VALUES (
      @id, @userA, @userB, @invitedBy, @recipient,
      @tokenHash, @status, @expiresAt, NULL, NULL, @createdAt, @updatedAt
    )
  `);
  const linkBase = {
    userA: "user-a", userB: "user-b", invitedBy: "user-a", recipient: "user-b",
    status: "pendente", expiresAt: 10_000, createdAt: 1_000, updatedAt: 1_000,
  };
  inserir.run({ ...linkBase, id: "link-a-b", tokenHash: "token-hash-a-b" });
  assert.throws(
    () => inserir.run({ ...linkBase, id: "link-a-b-dup", tokenHash: "token-hash-dup" }),
    /UNIQUE constraint failed/,
    "somente um convite/vínculo aberto por par",
  );
  assert.throws(
    () => inserir.run({
      ...linkBase, id: "link-par-invertido", userA: "user-b", userB: "user-a",
      invitedBy: "user-a", recipient: "user-b", tokenHash: "token-invertido",
    }),
    /CHECK constraint failed/,
    "o par precisa ser ordenado e os participantes precisam corresponder",
  );
  assert.throws(
    () => inserir.run({ ...linkBase, id: "link-status-invalido", status: "aceito", tokenHash: "token-status" }),
    /CHECK constraint failed/,
    "somente os estados documentados são aceitos",
  );
  assert.throws(
    () => inserir.run({
      ...linkBase, id: "link-fk-invalida", userB: "user-unknown",
      recipient: "user-unknown", tokenHash: "token-fk",
    }),
    /FOREIGN KEY constraint failed/,
    "ambas as contas precisam existir",
  );

  db.prepare("UPDATE account_identity_links SET status='ativo', accepted_at=2000 WHERE id='link-a-b'").run();
  assert.throws(
    () => inserir.run({ ...linkBase, id: "link-par-ativo", tokenHash: "token-par-ativo", status: "pendente" }),
    /UNIQUE constraint failed/,
    "par ativo continua único",
  );
  db.prepare("UPDATE account_identity_links SET status='revogado', revoked_at=3000 WHERE id='link-a-b'").run();
  inserir.run({ ...linkBase, id: "link-a-b-novo", tokenHash: "token-hash-a-b-novo" });
  const historico = db.prepare(
    "SELECT id, status FROM account_identity_links WHERE user_a_id='user-a' AND user_b_id='user-b' ORDER BY created_at, id",
  ).all();
  assert.deepEqual(historico, [
    { id: "link-a-b", status: "revogado" },
    { id: "link-a-b-novo", status: "pendente" },
  ], "revogar preserva a linha histórica e permite um novo convite");
  assert.equal(db.pragma("foreign_key_check").length, 0);
});

test("snapshots v7 persistem defaults inteiros como números para o Drizzle 0.31.11", () => {
  for (const nome of ["0107_snapshot.json", "0108_snapshot.json"]) {
    const snapshot = JSON.parse(fs.readFileSync(
      new URL(`../migrations/meta/${nome}`, import.meta.url), "utf8",
    ));
    const valor = snapshot.tables.experimental_installation_tasks.columns.priority.default;
    assert.equal(typeof valor, "number", `${nome}: priority.default deve ser numérico`);
    assert.equal(valor, 0, `${nome}: priority.default`);
  }
});

test("snapshot 0105 preserva a FK de resposta criada pela migration 0104", () => {
  const fkName = "internet_publicacoes_responde_publicacao_id_internet_publicacoes_id_fk";
  const anterior = JSON.parse(fs.readFileSync(
    new URL("../migrations/meta/0104_snapshot.json", import.meta.url), "utf8",
  ));
  const atual = JSON.parse(fs.readFileSync(
    new URL("../migrations/meta/0105_snapshot.json", import.meta.url), "utf8",
  ));
  assert.deepEqual(
    atual.tables.internet_publicacoes.foreignKeys[fkName],
    anterior.tables.internet_publicacoes.foreignKeys[fkName],
    "a migration 0105 só adiciona índices e não pode apagar a FK autorreferente da 0104",
  );
});

test("serializa db:generate e libera o lock apenas pelo proprietário", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mestre-generate-lock-"));
  const lock = path.join(root, ".drizzle-generate.lock");
  let liberar;
  try {
    liberar = adquirirBloqueioGeracao(lock);
    const dono = JSON.parse(fs.readFileSync(path.join(lock, "owner.json"), "utf8"));
    assert.equal(dono.pid, process.pid);
    assert.throws(() => adquirirBloqueioGeracao(lock), /já está em execução/);
    assert.equal(fs.existsSync(path.join(lock, "owner.json")), true);

    liberar();
    liberar(); // liberação idempotente
    assert.equal(fs.existsSync(lock), false);

    const liberarNovamente = adquirirBloqueioGeracao(lock);
    liberarNovamente();
  } finally {
    liberar?.();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("lock identifica a operação exclusiva que está lendo ou publicando migrations", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mestre-generate-lock-operacao-"));
  const lock = path.join(root, ".drizzle-generate.lock");
  let liberar;
  try {
    liberar = adquirirBloqueioGeracao(lock, { operacao: "db:verify-generate" });
    const dono = JSON.parse(fs.readFileSync(path.join(lock, "owner.json"), "utf8"));
    assert.equal(dono.operacao, "db:verify-generate");
    assert.throws(
      () => adquirirBloqueioGeracao(lock, { operacao: "db:generate" }),
      /db:generate bloqueado: db:verify-generate já está em execução/,
    );
    assert.throws(
      () => adquirirBloqueioGeracao(lock, { operacao: "db:verify-generate" }),
      /db:verify-generate já está em execução/,
    );
  } finally {
    liberar?.();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("falha o processo se não consegue liberar o lock que possui", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mestre-generate-lock-release-fail-"));
  const lock = path.join(root, ".drizzle-generate.lock");
  const rmOriginal = fs.rmSync;
  const erroOriginal = console.error;
  const exitCodeOriginal = process.exitCode;
  let liberar;
  try {
    liberar = adquirirBloqueioGeracao(lock);
    process.exitCode = 0;
    fs.rmSync = function (alvo, ...args) {
      if (path.resolve(alvo) === path.resolve(lock)) {
        const erro = new Error("permissão negada ao remover lock");
        erro.code = "EACCES";
        throw erro;
      }
      return rmOriginal.call(fs, alvo, ...args);
    };
    console.error = () => {};
    liberar();
    assert.equal(process.exitCode, 1,
      "a falha de limpeza não pode deixar db:generate com status de sucesso");
    assert.equal(fs.existsSync(lock), true,
      "o lock continua presente para impedir outra geração concorrente");
  } finally {
    fs.rmSync = rmOriginal;
    console.error = erroOriginal;
    process.exitCode = exitCodeOriginal;
    rmOriginal.call(fs, root, { recursive: true, force: true });
  }
});

test("lock recém-criado sem owner ainda disponível não sugere remoção manual", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mestre-generate-lock-inicializando-"));
  const lock = path.join(root, ".drizzle-generate.lock");
  try {
    // Simula a janela entre mkdir(lock) e a publicação síncrona de owner.json.
    fs.mkdirSync(lock);
    let erroSemOwner;
    try {
      adquirirBloqueioGeracao(lock);
      assert.fail("adquirir bloqueio sem owner deveria falhar");
    } catch (erro) {
      erroSemOwner = erro;
    }
    assert.match(erroSemOwner.message,
      /registro do proprietário ainda não foi publicado.*não remova enquanto houver geração ativa/s);
    assert.match(erroSemOwner.message,
      /Se persistir.*confirme que não há processo db:generate ativo.*somente então remova manualmente o diretório de lock/s);
    assert.equal(fs.existsSync(lock), true,
      "a execução concorrente não pode limpar um lock que pode estar sendo inicializado");

    // Também cobre uma leitura concorrente durante a gravação do JSON do dono.
    const ownerPath = path.join(lock, "owner.json");
    fs.writeFileSync(ownerPath, '{"version":1,"pid":');
    let erroOwnerParcial;
    try {
      adquirirBloqueioGeracao(lock);
      assert.fail("adquirir bloqueio com owner parcial deveria falhar");
    } catch (erro) {
      erroOwnerParcial = erro;
    }
    assert.match(erroOwnerParcial.message,
      /proprietário.*incompleto ou inválido.*inicializando ou ter sido interrompida/s);
    assert.match(erroOwnerParcial.message,
      /não remova o lock sem confirmar que não há processo db:generate ativo.*remova manualmente o diretório de lock/s);
    assert.equal(fs.readFileSync(ownerPath, "utf8"), '{"version":1,"pid":',
      "um owner parcial nunca pode ser apagado por outra execução");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("bloqueio órfão falha fechado sem remover o manifesto do proprietário anterior", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mestre-generate-lock-stale-"));
  const lock = path.join(root, ".drizzle-generate.lock");
  const ownerPath = path.join(lock, "owner.json");
  const owner = { version: 1, pid: 2_000_000_000, token: "token-anterior" };
  try {
    fs.mkdirSync(lock, { recursive: true });
    fs.writeFileSync(ownerPath, JSON.stringify(owner));
    assert.throws(() => adquirirBloqueioGeracao(lock, { processoAtivo: () => false }), /Bloqueio órfão de db:generate/);
    assert.deepEqual(JSON.parse(fs.readFileSync(ownerPath, "utf8")), owner,
      "não remover um lock antigo automaticamente evita corrida com PID/processo ainda ativo");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mestre-migrations-"));
  fs.mkdirSync(path.join(root, "meta"), { recursive: true });
  const entries = [];
  const snapshots = [];
  function add(idx, tag, id, prevId, version = "7") {
    entries.push({ idx, version, when: 1000 + idx, tag, breakpoints: true });
    snapshots.push({ idx, value: { version, dialect: "sqlite", id, prevId, tables: {} } });
    fs.writeFileSync(path.join(root, `${tag}.sql`), `-- migration ${tag}\nSELECT 1;\n`);
    fs.writeFileSync(
      path.join(root, "meta", `${String(idx).padStart(4, "0")}_snapshot.json`),
      JSON.stringify(snapshots.at(-1).value, null, 2),
    );
  }
  function saveJournal() {
    fs.writeFileSync(
      path.join(root, "meta", "_journal.json"),
      JSON.stringify({ version: "7", dialect: "sqlite", entries }, null, 2),
    );
  }
  add(0, "0000_initial", "id-0", "00000000-0000-0000-0000-000000000000", "6");
  add(54, "0054_gap-historico", "id-54", "id-0", "7");
  saveJournal();
  return { root, entries, saveJournal, close: () => fs.rmSync(root, { recursive: true, force: true }) };
}

test("comandos somente leitura falham fechado quando existe manifesto de publicação pendente", () => {
  const f = fixture();
  try {
    assert.doesNotThrow(() => exigirSemPublicacaoPendente(f.root));
    marcarPublicacaoPendente(f.root, ["0055_publicacao_interrompida"]);
    assert.throws(
      () => exigirSemPublicacaoPendente(f.root),
      /Existe manifesto de publicação Drizzle pendente.*somente leitura.*db:generate/s,
    );
    assert.equal(
      fs.existsSync(path.join(f.root, "meta", ".generate-pending.json")),
      true,
      "o check não modifica nem remove a instrução que o db:generate precisa recuperar",
    );
  } finally {
    f.close();
  }
});

test("aceita cadeia linear com snapshots v6/v7 e lacunas históricas de idx", () => {
  const f = fixture();
  try {
    const r = validarPastaMigracoes(f.root);
    assert.equal(r.ok, true, r.erros.join("\n"));
    assert.equal(r.total, 2);
    assert.equal(r.ultimoIdx, 54);
    assert.equal(r.snapshotsV6, 1);
    assert.equal(r.snapshotsV7, 1);
  } finally {
    f.close();
  }
});

test("rejeita timestamp fracionário e breakpoints fora de boolean no journal", () => {
  const f = fixture();
  try {
    f.entries[1].when = 1054.5;
    f.entries[1].breakpoints = "true";
    f.saveJournal();
    const r = validarPastaMigracoes(f.root);
    assert.equal(r.ok, false);
    assert.ok(r.erros.some((x) => x.includes(".when deve ser timestamp inteiro seguro não negativo")),
      r.erros.join("\n"));
    assert.ok(r.erros.some((x) => x.includes(".breakpoints deve ser boolean")),
      r.erros.join("\n"));
  } finally {
    f.close();
  }
});

test("rejeita idx e tag duplicados no journal", () => {
  const f = fixture();
  try {
    f.entries.push({ ...f.entries[1] });
    f.saveJournal();
    const r = validarPastaMigracoes(f.root);
    assert.equal(r.ok, false);
    assert.ok(r.erros.some((x) => x.includes("idx duplicado")));
    assert.ok(r.erros.some((x) => x.includes("tag duplicada")));
  } finally {
    f.close();
  }
});

test("rejeita SQL órfão que colidiria com o próximo idx do journal", () => {
  const f = fixture();
  try {
    fs.writeFileSync(path.join(f.root, "0055_nao_registrada.sql"), "SELECT 2;");
    fs.writeFileSync(
      path.join(f.root, "meta", "0055_snapshot.json"),
      JSON.stringify({ version: "7", dialect: "sqlite", id: "id-55", prevId: "id-54", tables: {} }),
    );
    const r = validarPastaMigracoes(f.root);
    assert.equal(r.ok, false);
    assert.ok(r.erros.some((x) => x.includes("SQL órfão/não registrado")));
    assert.ok(r.erros.some((x) => x.includes("Snapshot órfão/não registrado")));
  } finally {
    f.close();
  }
});

test("rejeita snapshot ausente e cadeia prevId quebrada", () => {
  const f = fixture();
  try {
    fs.rmSync(path.join(f.root, "meta", "0054_snapshot.json"));
    const r = validarPastaMigracoes(f.root);
    assert.equal(r.ok, false);
    assert.ok(r.erros.some((x) => x.includes("Snapshot ausente")));
  } finally {
    f.close();
  }

  const g = fixture();
  try {
    fs.writeFileSync(
      path.join(g.root, "meta", "0054_snapshot.json"),
      JSON.stringify({ version: "7", dialect: "sqlite", id: "id-54", prevId: "wrong-parent", tables: {} }),
    );
    const r = validarPastaMigracoes(g.root);
    assert.equal(r.ok, false);
    assert.ok(r.erros.some((x) => x.includes("Cadeia prevId quebrada")));
  } finally {
    g.close();
  }
});

test("rejeita divergência entre versão declarada no journal e no snapshot", () => {
  const f = fixture();
  try {
    const snapshotPath = path.join(f.root, "meta", "0054_snapshot.json");
    const snapshot = JSON.parse(fs.readFileSync(snapshotPath, "utf8"));
    snapshot.version = "6";
    fs.writeFileSync(snapshotPath, JSON.stringify(snapshot, null, 2));
    const r = validarPastaMigracoes(f.root);
    assert.equal(r.ok, false);
    assert.ok(r.erros.some((x) => x.includes("Versão do journal diverge do snapshot")));
  } finally {
    f.close();
  }
});

test("rejeita JSON malformado e formato de snapshot desconhecido", () => {
  const f = fixture();
  try {
    fs.writeFileSync(path.join(f.root, "meta", "_journal.json"), "{");
    assert.equal(validarPastaMigracoes(f.root).ok, false);
  } finally {
    f.close();
  }

  const g = fixture();
  try {
    fs.writeFileSync(
      path.join(g.root, "meta", "0054_snapshot.json"),
      JSON.stringify({ version: "9", dialect: "sqlite", id: "id-54", prevId: "id-0", tables: {} }),
    );
    const r = validarPastaMigracoes(g.root);
    assert.equal(r.ok, false);
    assert.ok(r.erros.some((x) => x.includes("Versão de snapshot não suportada")));
  } finally {
    g.close();
  }
});


test("publica o journal completo por substituição atômica", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mestre-journal-atomic-"));
  const destino = path.join(root, "_journal.json");
  const anterior = Buffer.from('{"version":"7","entries":[{"idx":1}]}\\n');
  const novo = Buffer.from('{"version":"7","entries":[{"idx":1},{"idx":2}]}\\n');
  try {
    fs.writeFileSync(destino, anterior);
    substituirArquivoAtomico(destino, novo);
    assert.deepEqual(fs.readFileSync(destino), novo);
    assert.deepEqual(fs.readdirSync(root), ["_journal.json"]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("falha antes do rename preserva o journal anterior e remove o temporário", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mestre-journal-atomic-fail-"));
  const destino = path.join(root, "_journal.json");
  const anterior = Buffer.from('{"version":"7","entries":[{"idx":1}]}\\n');
  try {
    fs.writeFileSync(destino, anterior);
    assert.throws(() => substituirArquivoAtomico(destino, { nao: "bytes" }));
    assert.deepEqual(fs.readFileSync(destino), anterior);
    assert.deepEqual(fs.readdirSync(root), ["_journal.json"]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});



test("falha após gravar parte do temporário mantém journal anterior intacto", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mestre-journal-atomic-partial-"));
  const destino = path.join(root, "_journal.json");
  const anterior = Buffer.from('{"version":"7","entries":[{"idx":1}]}\\n');
  const novo = Buffer.from('{"version":"7","entries":[{"idx":1},{"idx":2}]}\\n');
  const writeFileOriginal = fs.writeFileSync;
  try {
    fs.writeFileSync(destino, anterior);
    fs.writeFileSync = (alvo, conteudo, ...args) => {
      if (typeof alvo === "number") {
        const bytes = Buffer.isBuffer(conteudo) ? conteudo : Buffer.from(conteudo);
        fs.writeSync(alvo, bytes.subarray(0, Math.max(1, Math.floor(bytes.length / 2))));
        throw new Error("falha simulada após escrita parcial do temporário");
      }
      return writeFileOriginal(alvo, conteudo, ...args);
    };

    assert.throws(
      () => substituirArquivoAtomico(destino, novo),
      /falha simulada após escrita parcial do temporário/,
    );
    assert.deepEqual(fs.readFileSync(destino), anterior,
      "o journal anterior não pode receber bytes parciais do temporário");
    assert.deepEqual(fs.readdirSync(root), ["_journal.json"],
      "o temporário parcial deve ser removido");
  } finally {
    fs.writeFileSync = writeFileOriginal;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("rollback conhece e remove destino criado parcialmente durante cópia", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mestre-migration-copy-partial-"));
  const origem = path.join(root, "origem.sql");
  const destino = path.join(root, "migrations", "0055_tentativa.sql");
  const registrados = [];
  try {
    fs.writeFileSync(origem, "SELECT 1;\\n");
    assert.throws(() => copiarArtefatoNovo(origem, destino, registrados, (fd, conteudo) => {
      assert.equal(typeof fd, "number");
      assert.equal(conteudo.toString("utf8"), "SELECT 1;\\n");
      fs.writeSync(fd, "conteúdo parcial");
      throw new Error("falha simulada durante a cópia");
    }), /falha simulada durante a cópia/);

    assert.deepEqual(registrados, [destino]);
    for (const arquivo of registrados) fs.rmSync(arquivo, { force: true });
    assert.equal(fs.existsSync(destino), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("fsync de diretório ignora só suporte ausente, nunca erro real de permissão", () => {
  const erro = (code) => Object.assign(new Error(code), { code });
  const win32OpenNaoSuportado = {
    openSync() { throw erro("EPERM"); },
    fsyncSync() { assert.fail("não deve tentar fsync sem fd"); },
    closeSync() { assert.fail("não há fd a fechar"); },
  };
  assert.equal(fsyncDiretorio("C:\\migrations", win32OpenNaoSuportado, "win32"), false);
  assert.throws(() => fsyncDiretorio("/migrations", win32OpenNaoSuportado, "linux"), /EPERM/);
  const semPermissaoNaAbertura = {
    openSync() { throw erro("EACCES"); },
    fsyncSync() { assert.fail("não deve tentar fsync sem fd"); },
    closeSync() { assert.fail("não há fd a fechar"); },
  };
  assert.throws(() => fsyncDiretorio("/migrations", semPermissaoNaAbertura, "win32"), /EACCES/);

  let fechado = false;
  const permissaoNegadaNoFsync = {
    openSync() { return 17; },
    fsyncSync() { throw erro("EACCES"); },
    closeSync(fd) { assert.equal(fd, 17); fechado = true; },
  };
  assert.throws(() => fsyncDiretorio("/migrations", permissaoNegadaNoFsync, "linux"), /EACCES/);
  assert.equal(fechado, true, "fd precisa ser fechado mesmo quando fsync falha");
  assert.throws(
    () => fsyncDiretorio("C:\\migrations", permissaoNegadaNoFsync, "win32"),
    /EACCES/,
    "EPERM pode representar limitação de fsync de diretório no Windows, mas EACCES continua sendo erro real",
  );

  const semSuporteNoFsync = {
    openSync() { return 18; },
    fsyncSync() { throw erro("EINVAL"); },
    closeSync(fd) { assert.equal(fd, 18); },
  };
  assert.equal(fsyncDiretorio("/migrations", semSuporteNoFsync, "linux"), false);

  const epermNoFsyncWindows = {
    openSync() { return 19; },
    fsyncSync() { throw erro("EPERM"); },
    closeSync(fd) { assert.equal(fd, 19); },
  };
  assert.equal(fsyncDiretorio("C:\\migrations", epermNoFsyncWindows, "win32"), false);
});

test("cópia sincroniza o diretório após gravar integralmente o artefato", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mestre-migration-copy-fsync-"));
  const origem = path.join(root, "origem.sql");
  const destino = path.join(root, "migrations", "0055_duravel.sql");
  const registrados = [];
  const diretoriosSincronizados = [];
  try {
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.writeFileSync(origem, "SELECT 1;\\n");
    copiarArtefatoNovo(origem, destino, registrados, undefined, (diretorio) => {
      diretoriosSincronizados.push(diretorio);
      assert.equal(fs.readFileSync(destino, "utf8"), "SELECT 1;\\n",
        "o arquivo precisa estar completo antes do fsync do diretório");
    });
    assert.deepEqual(registrados, [destino]);
    assert.deepEqual(diretoriosSincronizados, [path.dirname(destino)]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("criação exclusiva preserva arquivo concorrente surgido após o preflight", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mestre-migration-copy-race-"));
  const origem = path.join(root, "origem.sql");
  const destino = path.join(root, "concorrente.sql");
  const registrados = [];
  const openOriginal = fs.openSync;
  try {
    fs.writeFileSync(origem, "SELECT 1;\\n");
    fs.openSync = function (alvo, flags, ...args) {
      if (alvo === destino && flags === "wx") {
        // Simula outro processo criando o destino depois do existsSync
        // inicial e antes do open exclusivo desta execução.
        fs.writeFileSync(destino, "arquivo do outro processo");
      }
      return openOriginal.call(fs, alvo, flags, ...args);
    };
    assert.throws(
      () => copiarArtefatoNovo(origem, destino, registrados),
      /Recusando sobrescrever artefato existente/,
    );
    assert.deepEqual(registrados, []);
    assert.equal(fs.readFileSync(destino, "utf8"), "arquivo do outro processo");
  } finally {
    fs.openSync = openOriginal;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("cópia protegida recusa sobrescrever artefato histórico", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mestre-migration-copy-existing-"));
  const origem = path.join(root, "origem.sql");
  const destino = path.join(root, "existente.sql");
  const registrados = [];
  try {
    fs.writeFileSync(origem, "SELECT 1;\\n");
    fs.writeFileSync(destino, "histórico íntegro");
    assert.throws(() => copiarArtefatoNovo(origem, destino, registrados), /Recusando sobrescrever/);
    assert.deepEqual(registrados, []);
    assert.equal(fs.readFileSync(destino, "utf8"), "histórico íntegro");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("recupera SQL/snapshot órfãos quando a queda ocorreu antes do commit do journal", () => {
  const f = fixture();
  try {
    const journalAntes = fs.readFileSync(path.join(f.root, "meta", "_journal.json"));
    const sql = path.join(f.root, "0055_tentativa_interrompida.sql");
    const snapshot = path.join(f.root, "meta", "0055_snapshot.json");
    fs.writeFileSync(sql, "SELECT 1;\\n");
    fs.writeFileSync(snapshot, JSON.stringify({
      version: "7", dialect: "sqlite", id: "id-pendente", prevId: "id-54", tables: {},
    }));
    marcarPublicacaoPendente(f.root, ["0055_tentativa_interrompida"]);

    const diretoriosSincronizados = [];
    const recuperacao = recuperarPublicacaoPendente(f.root, (diretorio) => {
      diretoriosSincronizados.push(diretorio);
    });
    assert.deepEqual(recuperacao, { encontrada: true, recuperada: true, confirmada: false });
    assert.deepEqual(diretoriosSincronizados, [
      f.root,
      path.join(f.root, "meta"),
      path.join(f.root, "meta"),
    ], "sincroniza raiz e meta antes de remover o manifesto, depois sincroniza meta novamente");
    assert.equal(fs.existsSync(sql), false);
    assert.equal(fs.existsSync(snapshot), false);
    assert.deepEqual(fs.readFileSync(path.join(f.root, "meta", "_journal.json")), journalAntes);
    assert.equal(fs.existsSync(path.join(f.root, "meta", ".generate-pending.json")), false);
    assert.equal(validarPastaMigracoes(f.root).ok, true);
  } finally {
    f.close();
  }
});


test("falha ao sincronizar remoções de SQL/snapshot preserva o manifesto pendente", () => {
  const f = fixture();
  try {
    const sql = path.join(f.root, "0055_falha_fsync.sql");
    const snapshot = path.join(f.root, "meta", "0055_snapshot.json");
    fs.writeFileSync(sql, "SELECT 1;\\n");
    fs.writeFileSync(snapshot, JSON.stringify({
      version: "7", dialect: "sqlite", id: "id-pendente", prevId: "id-54", tables: {},
    }));
    marcarPublicacaoPendente(f.root, ["0055_falha_fsync"]);

    assert.throws(
      () => recuperarPublicacaoPendente(f.root, (diretorio) => {
        if (diretorio === path.join(f.root, "meta")) throw new Error("fsync meta negado");
      }),
      /fsync meta negado/,
    );
    assert.equal(fs.existsSync(sql), false);
    assert.equal(fs.existsSync(snapshot), false);
    assert.equal(fs.existsSync(path.join(f.root, "meta", ".generate-pending.json")), true,
      "sem fsync das remoções, o manifesto continua sendo a instrução para repetir a recuperação");
  } finally {
    f.close();
  }
});

test("falha ao sincronizar remoção do manifesto restaura seus bytes originais", () => {
  const f = fixture();
  try {
    const sql = path.join(f.root, "0055_falha_manifesto.sql");
    const snapshot = path.join(f.root, "meta", "0055_snapshot.json");
    fs.writeFileSync(sql, "SELECT 1;\\n");
    fs.writeFileSync(snapshot, JSON.stringify({
      version: "7", dialect: "sqlite", id: "id-pendente", prevId: "id-54", tables: {},
    }));
    marcarPublicacaoPendente(f.root, ["0055_falha_manifesto"]);
    const manifestoPath = path.join(f.root, "meta", ".generate-pending.json");
    const manifestoOriginal = fs.readFileSync(manifestoPath);
    let chamadasMeta = 0;

    assert.throws(
      () => recuperarPublicacaoPendente(f.root, (diretorio) => {
        if (diretorio === path.join(f.root, "meta") && ++chamadasMeta === 2) {
          throw new Error("fsync final meta negado");
        }
      }),
      /Falha ao sincronizar a remoção do manifesto; manifesto preservado/,
    );
    assert.deepEqual(fs.readFileSync(manifestoPath), manifestoOriginal);
  } finally {
    f.close();
  }
});

test("rollback do db:generate restaura journal e sincroniza exclusões antes de limpar manifesto", () => {
  const fonte = fs.readFileSync(new URL("../scripts/db-generate.mjs", import.meta.url), "utf8");
  const inicioCatch = fonte.lastIndexOf("} catch (erro) {");
  const fimCatch = fonte.indexOf("} finally {", inicioCatch);
  assert.ok(inicioCatch >= 0 && fimCatch > inicioCatch, "catch/finally do gerador precisam existir");
  const bloco = fonte.slice(inicioCatch, fimCatch);
  const restaurarJournal = bloco.indexOf("substituirArquivoAtomico(path.join(migrationsDir, \"meta\", \"_journal.json\"), journalOriginal)");
  const removerArtefatos = bloco.indexOf("fs.rmSync(arquivo, { force: true })");
  const sincronizarDiretorios = bloco.indexOf("fsyncDiretorio(diretorio)");
  const limparManifesto = bloco.indexOf("limparPublicacaoPendente(migrationsDir)");
  assert.ok(restaurarJournal >= 0, "o journal anterior é restaurado");
  assert.ok(removerArtefatos > restaurarJournal, "não remove artefatos antes do journal antigo estar durável");
  assert.ok(sincronizarDiretorios > removerArtefatos, "sincroniza diretórios após remover artefatos");
  assert.ok(limparManifesto > sincronizarDiretorios, "só limpa manifesto após sincronizar as remoções");
  assert.match(bloco, /if \(journalRestaurado && rollbackDuravel\)/,
    "qualquer falha de rollback/sync mantém o manifesto para próxima execução");
});

test("preserva artefatos quando o journal já confirmou a nova migration", () => {
  const f = fixture();
  try {
    const sql = path.join(f.root, "0055_confirmada.sql");
    const snapshot = path.join(f.root, "meta", "0055_snapshot.json");
    fs.writeFileSync(sql, "SELECT 1;\\n");
    fs.writeFileSync(snapshot, JSON.stringify({
      version: "7", dialect: "sqlite", id: "id-55", prevId: "id-54", tables: {},
    }));
    f.entries.push({
      idx: 55, version: "7", when: 1055, tag: "0055_confirmada", breakpoints: true,
    });
    f.saveJournal();
    marcarPublicacaoPendente(f.root, ["0055_confirmada"]);

    const recuperacao = recuperarPublicacaoPendente(f.root);
    assert.deepEqual(recuperacao, { encontrada: true, recuperada: false, confirmada: true });
    assert.equal(fs.existsSync(sql), true);
    assert.equal(fs.existsSync(snapshot), true);
    assert.equal(fs.existsSync(path.join(f.root, "meta", ".generate-pending.json")), false);
  } finally {
    f.close();
  }
});

test("não remove snapshot histórico quando manifesto ausente reutiliza o idx já ocupado", () => {
  const f = fixture();
  try {
    marcarPublicacaoPendente(f.root, ["0054_tag_diferente"]);
    const sql = path.join(f.root, "0054_gap-historico.sql");
    const snapshot = path.join(f.root, "meta", "0054_snapshot.json");
    const sqlAntes = fs.readFileSync(sql);
    const snapshotAntes = fs.readFileSync(snapshot);

    assert.throws(
      () => recuperarPublicacaoPendente(f.root),
      /idx 54 já pertence à tag 0054_gap-historico.*nenhum artefato foi removido/s,
    );
    assert.deepEqual(fs.readFileSync(sql), sqlAntes,
      "SQL histórico permanece byte a byte");
    assert.deepEqual(fs.readFileSync(snapshot), snapshotAntes,
      "snapshot histórico permanece byte a byte");
    assert.equal(fs.existsSync(path.join(f.root, "meta", ".generate-pending.json")), true,
      "manifesto fica preservado para intervenção manual");
  } finally {
    f.close();
  }
});

test("recovery não remove snapshot quando idx do journal está corrompido", () => {
  const f = fixture();
  try {
    // A tag histórica ainda aponta para 0054_snapshot.json, mas seu idx
    // foi corrompido. O recovery não pode inferir que o snapshot é órfão
    // e apagá-lo apenas porque o idx numérico não está mais disponível.
    f.entries[1].idx = -1;
    f.saveJournal();
    marcarPublicacaoPendente(f.root, ["0054_tag_diferente"]);
    const sqlHistorico = path.join(f.root, "0054_gap-historico.sql");
    const snapshotHistorico = path.join(f.root, "meta", "0054_snapshot.json");
    const sqlAntes = fs.readFileSync(sqlHistorico);
    const snapshotAntes = fs.readFileSync(snapshotHistorico);

    assert.throws(
      () => recuperarPublicacaoPendente(f.root),
      /Journal contém idx inválido.*nenhum artefato foi removido/s,
    );
    assert.deepEqual(fs.readFileSync(sqlHistorico), sqlAntes);
    assert.deepEqual(fs.readFileSync(snapshotHistorico), snapshotAntes);
    assert.equal(fs.existsSync(path.join(f.root, "meta", ".generate-pending.json")), true);
  } finally {
    f.close();
  }
});

test("não trata tag histórica não-final como publicação pendente confirmada", () => {
  const f = fixture();
  try {
    fs.writeFileSync(path.join(f.root, "0056_posterior.sql"), "-- migration posterior\nSELECT 1;\n");
    fs.writeFileSync(path.join(f.root, "meta", "0056_snapshot.json"), JSON.stringify({
      version: "7", dialect: "sqlite", id: "id-56", prevId: "id-54", tables: {},
    }));
    f.entries.push({
      idx: 56, version: "7", when: 1056, tag: "0056_posterior", breakpoints: true,
    });
    f.saveJournal();

    marcarPublicacaoPendente(f.root, ["0054_gap-historico"]);
    assert.throws(
      () => recuperarPublicacaoPendente(f.root),
      /tag não é única e última no journal.*manifesto preservado/s,
    );
    assert.equal(fs.existsSync(path.join(f.root, "0054_gap-historico.sql")), true,
      "não remover migration histórica referenciada por manifesto inválido");
    assert.equal(fs.existsSync(path.join(f.root, "meta", "0054_snapshot.json")), true);
    assert.equal(fs.existsSync(path.join(f.root, "meta", ".generate-pending.json")), true);
  } finally {
    f.close();
  }
});

test("não limpa manifesto quando a tag consta no journal mas a cadeia prevId está corrompida", () => {
  const f = fixture();
  try {
    const sql = path.join(f.root, "0055_prev_id_invalido.sql");
    const snapshot = path.join(f.root, "meta", "0055_snapshot.json");
    fs.writeFileSync(sql, "-- migration confirmada\nSELECT 1;\n");
    fs.writeFileSync(snapshot, JSON.stringify({
      version: "7", dialect: "sqlite", id: "id-55", prevId: "id-que-nao-e-o-anterior", tables: {},
    }));
    f.entries.push({
      idx: 55, version: "7", when: 1055, tag: "0055_prev_id_invalido", breakpoints: true,
    });
    f.saveJournal();
    marcarPublicacaoPendente(f.root, ["0055_prev_id_invalido"]);

    assert.throws(
      () => recuperarPublicacaoPendente(f.root),
      /cadeia de migrations continua inválida.*prevId quebrada/s,
    );
    assert.equal(fs.existsSync(sql), true,
      "não apagar artefatos quando o journal os confirma e a recuperação exige intervenção");
    assert.equal(fs.existsSync(snapshot), true);
    assert.equal(fs.existsSync(path.join(f.root, "meta", ".generate-pending.json")), true,
      "o manifesto permanece até a cadeia inteira ser validada");
  } finally {
    f.close();
  }
});

test("não limpa manifesto quando journal confirma migration mas SQL/snapshot sumiram", () => {
  const f = fixture();
  try {
    const sql = path.join(f.root, "0055_confirmada.sql");
    const snapshot = path.join(f.root, "meta", "0055_snapshot.json");
    fs.writeFileSync(sql, "SELECT 1;\\n");
    fs.writeFileSync(snapshot, JSON.stringify({
      version: "7", dialect: "sqlite", id: "id-55", prevId: "id-54", tables: {},
    }));
    f.entries.push({ idx: 55, version: "7", when: 1055, tag: "0055_confirmada", breakpoints: true });
    f.saveJournal();
    marcarPublicacaoPendente(f.root, ["0055_confirmada"]);
    fs.rmSync(sql);

    assert.throws(
      () => recuperarPublicacaoPendente(f.root),
      /Journal confirma 0055_confirmada, mas o artefato 0055_confirmada\.sql está ausente/,
    );
    assert.equal(fs.existsSync(path.join(f.root, "meta", ".generate-pending.json")), true,
      "não apagar o manifesto: ele é a pista de recuperação para o operador");
    assert.equal(fs.existsSync(snapshot), true);
  } finally {
    f.close();
  }
});

test("não limpa manifesto quando journal confirma migration mas snapshot sumiu", () => {
  const f = fixture();
  try {
    const sql = path.join(f.root, "0055_confirmada.sql");
    const snapshot = path.join(f.root, "meta", "0055_snapshot.json");
    fs.writeFileSync(sql, "SELECT 1;\\n");
    fs.writeFileSync(snapshot, JSON.stringify({
      version: "7", dialect: "sqlite", id: "id-55", prevId: "id-54", tables: {},
    }));
    f.entries.push({ idx: 55, version: "7", when: 1055, tag: "0055_confirmada", breakpoints: true });
    f.saveJournal();
    marcarPublicacaoPendente(f.root, ["0055_confirmada"]);
    fs.rmSync(snapshot);

    assert.throws(
      () => recuperarPublicacaoPendente(f.root),
      /Journal confirma 0055_confirmada, mas o artefato meta\/0055_snapshot\.json está ausente/,
    );
    assert.equal(fs.existsSync(path.join(f.root, "meta", ".generate-pending.json")), true,
      "não apagar o manifesto: ele é a pista de recuperação para o operador");
    assert.equal(fs.existsSync(sql), true);
  } finally {
    f.close();
  }
});

test("falha fechado diante de manifesto pendente com tag inválida", () => {
  const f = fixture();
  try {
    fs.writeFileSync(
      path.join(f.root, "meta", ".generate-pending.json"),
      JSON.stringify({ version: 1, tags: ["../../journal"] }),
    );
    assert.throws(
      () => recuperarPublicacaoPendente(f.root),
      /tag Drizzle fora do formato permitido/,
    );
    assert.equal(fs.existsSync(path.join(f.root, "meta", ".generate-pending.json")), true);
  } finally {
    f.close();
  }
});

test("scripts de migrations mantêm temporários em diretório privado, sem nome previsível por PID", () => {
  const casos = [
    { arquivo: "db-generate.mjs", caminhos: ["configPath"] },
    { arquivo: "db-check.mjs", caminhos: ["configPath"] },
    { arquivo: "validar-geracao-migrations.mjs", caminhos: ["configSemDrift", "configComDelta", "schemaTemporario"] },
  ];
  for (const { arquivo, caminhos } of casos) {
    const fonte = fs.readFileSync(new URL(`../scripts/${arquivo}`, import.meta.url), "utf8");
    assert.match(fonte, /fs\.mkdtempSync\(path\.join\(serverDir, "\.drizzle-/, `${arquivo} deve usar mkdtemp`);
    assert.doesNotMatch(
      fonte,
      /`[^`]*\.drizzle-[^`]*\$\{process\.pid\}/,
      `${arquivo} não pode derivar nome de temporário do PID`,
    );
    for (const caminho of caminhos) {
      assert.match(
        fonte,
        new RegExp(`const ${caminho} = path\\.join\\(temporario, `),
        `${caminho} deve ficar dentro do diretório privado da execução`,
      );
    }
  }
});

test("checks somente leitura compartilham o lock exclusivo de db:generate", () => {
  const ler = (nome) => fs.readFileSync(new URL(`../scripts/${nome}`, import.meta.url), "utf8");
  for (const [nome, operacao] of [
    ["db-check.mjs", "db:check"],
    ["validar-geracao-migrations.mjs", "db:verify-generate"],
  ]) {
    const fonte = ler(nome);
    const importarLock = fonte.indexOf('import { adquirirBloqueioGeracao } from "./bloqueio-geracao.mjs";');
    const adquirirLock = fonte.indexOf(`{ operacao: "${operacao}" }`);
    const registrarRelease = fonte.indexOf("process.once(\"exit\", liberarBloqueio)");
    const verificarManifesto = fonte.indexOf("exigirSemPublicacaoPendente(migrationsDir)");
    assert.ok(importarLock >= 0, `${nome} importa o lock comum`);
    assert.ok(adquirirLock > importarLock, `${nome} adquire o lock com nome de operação próprio`);
    assert.ok(registrarRelease > adquirirLock, `${nome} mantém release no exit`);
    assert.ok(verificarManifesto > registrarRelease, `${nome} verifica manifesto somente depois de adquirir o lock`);
  }

  const validador = ler("validar-migrations.mjs");
  const cli = validador.slice(validador.indexOf("if (executadoDiretamente)"));
  assert.match(cli, /await import\("\.\/bloqueio-geracao\.mjs"\)/,
    "CLI direto do validador adquire o lock sem afetar quem importa validarPastaMigracoes");
  assert.match(cli, /process\.once\("exit", liberarBloqueio\)/);
  assert.match(cli, /\.generate-pending\.json/);
});

test("comando de integridade de migrations está disponível na raiz", () => {
  const raiz = JSON.parse(fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
  const servidor = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(raiz.scripts["test:db-migrations"], "npm run test:db-migrations -w servidor");
  assert.equal(typeof servidor.scripts["test:db-migrations"], "string");
});


test("migration 0116 vincula um órgão a uma única empresa financeira sem cruzar titulares", (t) => {
  const db = new Database(":memory:");
  t.after(() => db.close());
  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE campaigns (id TEXT PRIMARY KEY NOT NULL);
    CREATE TABLE users (id TEXT PRIMARY KEY NOT NULL);
    CREATE TABLE public_organs (id TEXT PRIMARY KEY NOT NULL, campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE);
    CREATE TABLE companies (id TEXT PRIMARY KEY NOT NULL, campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE);
    INSERT INTO campaigns (id) VALUES ('campaign-a'), ('campaign-b');
    INSERT INTO users (id) VALUES ('master-a');
    INSERT INTO public_organs (id, campaign_id) VALUES ('organ-a', 'campaign-a'), ('organ-b', 'campaign-a');
    INSERT INTO companies (id, campaign_id) VALUES ('company-a', 'campaign-a'), ('company-b', 'campaign-a'), ('company-c', 'campaign-b');
  `);
  const sql = fs.readFileSync(
    new URL("../migrations/0116_banco_central_vinculo_orgao_empresa.sql", import.meta.url), "utf8",
  );
  db.exec(sql);
  const inserir = db.prepare(`
    INSERT INTO public_organ_companies (id, campaign_id, organ_id, company_id, created_by, created_at)
    VALUES (@id, @campaign, @organ, @company, @actor, @createdAt)
  `);
  inserir.run({ id: "link-a", campaign: "campaign-a", organ: "organ-a", company: "company-a", actor: "master-a", createdAt: 100 });
  assert.throws(
    () => inserir.run({ id: "link-a-2", campaign: "campaign-a", organ: "organ-a", company: "company-b", actor: "master-a", createdAt: 200 }),
    /UNIQUE constraint failed/,
    "um órgão não pode possuir duas empresas financeiras",
  );
  assert.throws(
    () => inserir.run({ id: "link-a-3", campaign: "campaign-a", organ: "organ-b", company: "company-a", actor: "master-a", createdAt: 200 }),
    /UNIQUE constraint failed/,
    "uma empresa não pode representar dois órgãos",
  );
  assert.throws(
    () => inserir.run({ id: "link-cross-campaign", campaign: "campaign-a", organ: "organ-b", company: "company-c", actor: "master-a", createdAt: 200 }),
    /public_organ_companies_campaign_mismatch/,
    "empresa e órgão precisam pertencer à campanha declarada",
  );
  assert.throws(
    () => inserir.run({ id: "link-no-organ", campaign: "campaign-a", organ: "organ-missing", company: "company-b", actor: "master-a", createdAt: 200 }),
    /FOREIGN KEY constraint failed/,
    "órgão precisa existir",
  );
  assert.throws(
    () => inserir.run({ id: "link-no-company", campaign: "campaign-a", organ: "organ-b", company: "company-missing", actor: "master-a", createdAt: 200 }),
    /FOREIGN KEY constraint failed/,
    "empresa precisa existir",
  );
  assert.throws(
    () => inserir.run({ id: "link-no-campaign", campaign: "campaign-missing", organ: "organ-b", company: "company-b", actor: "master-a", createdAt: 200 }),
    /FOREIGN KEY constraint failed/,
    "campanha precisa existir",
  );
  const atualizarEmpresa = db.prepare(
    "UPDATE public_organ_companies SET company_id = @company WHERE id = 'link-a'",
  );
  atualizarEmpresa.run({ company: "company-b" });
  assert.equal(
    db.prepare("SELECT company_id FROM public_organ_companies WHERE id = 'link-a'").get().company_id,
    "company-b",
    "um vínculo pode ser atualizado para outra empresa da mesma campanha",
  );
  assert.throws(
    () => atualizarEmpresa.run({ company: "company-c" }),
    /public_organ_companies_campaign_mismatch/,
    "UPDATE também bloqueia empresa pertencente a outra campanha",
  );
  assert.throws(
    () => db.prepare("UPDATE public_organ_companies SET organ_id = 'organ-missing' WHERE id = 'link-a'").run(),
    /FOREIGN KEY constraint failed/,
    "UPDATE preserva a validação de FK para órgão inexistente",
  );
  assert.throws(
    () => atualizarEmpresa.run({ company: "company-missing" }),
    /FOREIGN KEY constraint failed/,
    "UPDATE preserva a validação de FK para empresa inexistente",
  );
  assert.throws(
    () => db.prepare("UPDATE public_organ_companies SET campaign_id = 'campaign-missing' WHERE id = 'link-a'").run(),
    /FOREIGN KEY constraint failed/,
    "UPDATE preserva a validação de FK para campanha inexistente",
  );
  assert.equal(
    db.prepare("SELECT company_id FROM public_organ_companies WHERE id = 'link-a'").get().company_id,
    "company-b",
    "tentativas inválidas de UPDATE não alteram o vínculo existente",
  );
  const fks = db.pragma("foreign_key_list(public_organ_companies)");
  assert.equal(fks.length, 4);
  assert.equal(db.pragma("foreign_key_check").length, 0);
});
