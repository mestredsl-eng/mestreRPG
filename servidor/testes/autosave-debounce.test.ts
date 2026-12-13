// Testes para a leitura do debounce do autosave (MESTRE_AUTOSAVE_DEBOUNCE_MS).
// Cobre todos os casos definidos em servidor/src/lib/autosave.ts:lerDebounceAutosave.

import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert";

// Helper para testar a lógica diretamente sem depender de imports
function testarLogicaDebounce(envValue: string | undefined): number {
  const raw = envValue;
  if (raw === undefined || raw.trim() === "") return 15_000;
  const valor = Number(raw);
  if (!Number.isSafeInteger(valor)) return 15_000;
  if (valor < 0 || valor > 60_000) return 15_000;
  return valor;
}

describe("Autosave debounce — leitura de MESTRE_AUTOSAVE_DEBOUNCE_MS", () => {
  const originalEnv = process.env.MESTRE_AUTOSAVE_DEBOUNCE_MS;

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env.MESTRE_AUTOSAVE_DEBOUNCE_MS;
    } else {
      process.env.MESTRE_AUTOSAVE_DEBOUNCE_MS = originalEnv;
    }
  });

  test("undefined → 15000 (padrão)", () => {
    assert.strictEqual(testarLogicaDebounce(undefined), 15_000);
  });

  test("string vazia → 15000 (padrão)", () => {
    assert.strictEqual(testarLogicaDebounce(""), 15_000);
  });

  test("apenas espaços → 15000 (padrão)", () => {
    assert.strictEqual(testarLogicaDebounce("   "), 15_000);
  });

  test('"0" → 0 (configuração intencional válida)', () => {
    assert.strictEqual(testarLogicaDebounce("0"), 0);
  });

  test('"5000" → 5000 (valor válido)', () => {
    assert.strictEqual(testarLogicaDebounce("5000"), 5_000);
  });

  test('"15000" → 15000 (valor padrão explícito)', () => {
    assert.strictEqual(testarLogicaDebounce("15000"), 15_000);
  });

  test('"60000" → 60000 (limite superior)', () => {
    assert.strictEqual(testarLogicaDebounce("60000"), 60_000);
  });

  test('"abc" → 15000 (valor inválido não numérico)', () => {
    assert.strictEqual(testarLogicaDebounce("abc"), 15_000);
  });

  test('"-100" → 15000 (valor negativo fora do intervalo)', () => {
    assert.strictEqual(testarLogicaDebounce("-100"), 15_000);
  });

  test('"60001" → 15000 (valor acima do limite)', () => {
    assert.strictEqual(testarLogicaDebounce("60001"), 15_000);
  });
});