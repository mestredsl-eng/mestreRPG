import assert from "node:assert/strict";
import { test } from "node:test";
import { aplicarVariaveisEnv } from "../src/config.js";

test("lê pares KEY=valor e ignora comentários e linhas inválidas", () => {
  const env: NodeJS.ProcessEnv = {};
  aplicarVariaveisEnv([
    "# comentário",
    "",
    "MESTRE_BANCO=/tmp/mestre.db",
    "MESTRE_ARQUIVOS = /tmp/arquivos # caminho local",
    "linha inválida",
  ].join("\n"), env);
  assert.equal(env.MESTRE_BANCO, "/tmp/mestre.db");
  assert.equal(env.MESTRE_ARQUIVOS, "/tmp/arquivos");
});

test("suporta export, aspas e valores com igual ou hash quoted", () => {
  const env: NodeJS.ProcessEnv = {};
  aplicarVariaveisEnv([
    "export MESTRE_TOKEN='abc=def#ghi'",
    'MESTRE_NOME="Campanha #1"',
  ].join("\n"), env);
  assert.equal(env.MESTRE_TOKEN, "abc=def#ghi");
  assert.equal(env.MESTRE_NOME, "Campanha #1");
});

test("variáveis já definidas pelo processo prevalecem sobre o .env", () => {
  const env: NodeJS.ProcessEnv = { MESTRE_BANCO: "C:/dados/real.db" };
  aplicarVariaveisEnv("MESTRE_BANCO=/tmp/teste.db\nMESTRE_PORTA=3123", env);
  assert.equal(env.MESTRE_BANCO, "C:/dados/real.db");
  assert.equal(env.MESTRE_PORTA, "3123");
});

test("remove comentário após aspas e decodifica escapes sem corromper caminhos Windows", () => {
  const env: NodeJS.ProcessEnv = {};
  aplicarVariaveisEnv([
    'MESTRE_BANCO="/tmp/mesa.db" # local',
    'MESTRE_CAMINHO="C:\\\\novo\\\\rpg.db"',
    'MESTRE_HASH="valor # mantido" # comentário externo',
  ].join("\n"), env);
  assert.equal(env.MESTRE_BANCO, "/tmp/mesa.db");
  assert.equal(env.MESTRE_CAMINHO, "C:\\novo\\rpg.db");
  assert.equal(env.MESTRE_HASH, "valor # mantido");
});

test("comentário após igual representa valor vazio, exceto dentro de aspas", () => {
  const env = {};
  aplicarVariaveisEnv('MESTRE_PORTA= # padrão\nMESTRE_NOME="# mapa"\nMESTRE_HOST=# padrão', env);
  assert.deepEqual(env, { MESTRE_PORTA: "", MESTRE_NOME: "# mapa", MESTRE_HOST: "" });
});
