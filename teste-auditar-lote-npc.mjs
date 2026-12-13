import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";

test("auditoria sinaliza NPC removido entre seleção e leitura de vínculos", async () => {
  const { resolverVinculosDoLote } = await import("./auditar-lote-npc-vinculos.mjs");
  const vinculos = new Map([["npc-presente", { moradia: { id: "casa-1" }, empregos: [] }]]);

  assert.deepEqual(resolverVinculosDoLote(vinculos, "npc-presente"), {
    estado: "encontrado",
    vinculos: { moradia: { id: "casa-1" }, empregos: [] },
  });
  assert.deepEqual(resolverVinculosDoLote(vinculos, "npc-removido"), {
    estado: "excluido_durante_auditoria",
    vinculos: null,
  });
});

test("auditoria de vínculos do lote distingue dados válidos de referências entre campanhas", async () => {
  const pasta = mkdtempSync(join(tmpdir(), "mestre-auditoria-vinculos-"));
  const caminhoBanco = join(pasta, "teste.db");
  try {
    const db = new Database(caminhoBanco);
    try {
      migrate(drizzle(db), { migrationsFolder: fileURLToPath(new URL("./servidor/migrations", import.meta.url)) });
      db.pragma("foreign_keys = ON");
      db.exec(`
        INSERT INTO users (id, username, password_hash, email, display_name, created_at, updated_at)
          VALUES ('mestre', 'mestre', 'teste', 'mestre@example.test', 'Mestre', 1, 1);
        INSERT INTO campaigns (id, name, owner_id, created_at, updated_at)
          VALUES ('campanha', 'Campanha', 'mestre', 1, 1), ('outra', 'Outra', 'mestre', 1, 1);
        INSERT INTO memberships (id, campaign_id, user_id, role, created_at, updated_at)
          VALUES ('membro', 'campanha', 'mestre', 'mestre', 1, 1);
        INSERT INTO companies (id, campaign_id, name, status, created_at, updated_at)
          VALUES ('empresa', 'campanha', 'Empresa', 'ativo', 1, 1),
            ('extinta', 'campanha', 'Extinta', 'extinto', 1, 1),
            ('empresa-externa', 'outra', 'Externa', 'ativo', 1, 1);
        INSERT INTO shops (id, campaign_id, name, company_id, created_at, updated_at)
          VALUES ('loja', 'campanha', 'Loja', 'empresa', 1, 1),
            ('loja-externa', 'outra', 'Externa', 'empresa', 1, 1);
        INSERT INTO world_places (id, campaign_id, nome, tipo, shop_id, arquivado, created_at, updated_at)
          VALUES ('local', 'campanha', 'Loja ativa', 'comercio', 'loja', 0, 1, 1),
            ('arquivado', 'campanha', 'Loja antiga', 'comercio', 'loja', 1, 1, 1),
            ('local-invalido', 'campanha', 'Referência externa', 'comercio', 'loja-externa', 0, 1, 1);
        INSERT INTO properties (id, campaign_id, tipo, company_id, world_place_id, created_at, updated_at)
          VALUES ('moradia', 'campanha', 'casa', 'empresa', NULL, 1, 1),
            ('moradia-externa', 'outra', 'casa', 'empresa-externa', NULL, 1, 1),
            ('moradia-invalida', 'campanha', 'casa', 'empresa-externa', 'arquivado', 1, 1);
        INSERT INTO characters (id, campaign_id, membership_id, name, status, is_npc,
          current_place_id, residence_property_id, created_at, updated_at)
          VALUES ('npc-valido', 'campanha', 'membro', 'Válido', 'aprovada', 1, 'local', 'moradia', 1, 1),
            ('npc-fora', 'campanha', 'membro', 'Fora', 'aprovada', 1, 'local-invalido', 'moradia-externa', 1, 1),
            ('npc-invalido', 'campanha', 'membro', 'Inválido', 'aprovada', 1, NULL, 'moradia-invalida', 1, 1);
        INSERT INTO employments (id, campaign_id, company_id, character_id, cargo, inicio, created_at, updated_at)
          VALUES ('emprego', 'campanha', 'empresa', 'npc-valido', 'Atendente', 1, 1, 1),
            ('emprego-fora', 'campanha', 'empresa-externa', 'npc-fora', 'Atendente', 1, 1, 1),
            ('emprego-invalido', 'campanha', 'extinta', 'npc-invalido', 'Atendente', 1, 1, 1);
        INSERT INTO npc_lotes (id, campaign_id, request_id, perfil, seed, total_planejado, bloco_tamanho, created_at, updated_at)
          VALUES ('lote', 'campanha', 'solicitacao', 'teste', 'semente', 3, 3, 1, 1);
        INSERT INTO npc_lote_itens (id, lote_id, indice, chave_item, character_id, created_at)
          VALUES ('item-1', 'lote', 1, 'chave-1', 'npc-valido', 1),
            ('item-2', 'lote', 2, 'chave-2', 'npc-fora', 1),
            ('item-3', 'lote', 3, 'chave-3', 'npc-invalido', 1);
      `);
      db.pragma("journal_mode = WAL"); // permite testar escrita concorrente com leitor em snapshot
    } finally {
      db.close();
    }

    const bancoAntes = readFileSync(caminhoBanco);
    const script = fileURLToPath(new URL("./auditar-lote-npc.mjs", import.meta.url));
    const executarAuditoria = (...opcoes) => JSON.parse(execFileSync(process.execPath, [
      script, `--db=${caminhoBanco}`, "--campaign=campanha", "--lote-prefix=lote", ...opcoes,
    ], { encoding: "utf8" }));
    assert.equal(executarAuditoria().resumo.achadosMoradia, undefined);
    const relatorio = executarAuditoria("--vinculos");
    assert.equal(relatorio.resumo.achadosMoradia, 3);
    assert.equal(relatorio.resumo.achadosEmprego, 2);
    assert.deepEqual(relatorio.registros.find((r) => r.id === "npc-valido").vinculos, {
      imovelId: "moradia",
      empregosAtivos: [{ id: "emprego", locaisAtivosDaEmpresa: 1, presenteEmLocalDaEmpresa: true }],
    });
    assert.deepEqual(
      relatorio.registros.find((r) => r.id === "npc-fora").achados.slice(0, 2).map((a) => a.categoria),
      ["moradia_imovel_fora_da_campanha_ou_inexistente", "emprego_empresa_fora_da_campanha_ou_inexistente"],
    );
    assert.deepEqual(readFileSync(caminhoBanco), bancoAntes);

    // O auditor lê moradia e emprego em consultas separadas. A exclusão
    // concorrente entre elas precisa ficar fora do snapshot e não produzir
    // um relatório híbrido com moradia antiga e lista de empregos vazia.
    const pausa = join(pasta, "pausa-auditoria");
    const marcadorPausa = `${pausa}.pausado`;
    writeFileSync(pausa, "pausar após moradias");
    const processo = spawn(process.execPath, [
      script, `--db=${caminhoBanco}`, "--campaign=campanha", "--lote-prefix=lote", "--vinculos",
    ], {
      env: {
        ...process.env,
        NODE_ENV: "test",
        NPC_AUDITOR_TEST_PAUSA_APOS_MORADIAS: pausa,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    processo.stdout.on("data", (d) => { stdout += d; });
    processo.stderr.on("data", (d) => { stderr += d; });
    const encerramento = new Promise((resolve) => {
      processo.once("close", (code, signal) => resolve({ code, signal }));
    });
    const limite = Date.now() + 8000;
    while (!existsSync(marcadorPausa) && Date.now() < limite) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    const pausouEntreConsultas = existsSync(marcadorPausa);
    if (pausouEntreConsultas) {
      const concorrente = new Database(caminhoBanco);
      try { concorrente.prepare("DELETE FROM employments WHERE id=?").run("emprego"); }
      finally { concorrente.close(); }
    }
    if (existsSync(pausa)) unlinkSync(pausa);
    const statusAuditoria = await encerramento;
    if (existsSync(marcadorPausa)) unlinkSync(marcadorPausa);
    assert.ok(pausouEntreConsultas, "auditor deve alcançar a pausa entre a leitura de moradias e empregos");
    assert.equal(statusAuditoria.code, 0, stderr);
    const relatorioConcorrente = JSON.parse(stdout);
    assert.deepEqual(
      relatorioConcorrente.registros.find((r) => r.id === "npc-valido").vinculos.empregosAtivos,
      [{ id: "emprego", locaisAtivosDaEmpresa: 1, presenteEmLocalDaEmpresa: true }],
      "o relatório precisa refletir o mesmo snapshot anterior à exclusão concorrente",
    );
    const dbDepoisDaConcorrencia = new Database(caminhoBanco, { readonly: true });
    try {
      assert.equal(dbDepoisDaConcorrencia.prepare("SELECT id FROM employments WHERE id=?").get("emprego"), undefined,
        "a exclusão concorrente deve ter sido confirmada no banco depois da leitura");
    } finally { dbDepoisDaConcorrencia.close(); }
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
});
