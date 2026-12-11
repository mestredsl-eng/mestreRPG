// Funções puras do relógio de mundo: podem ser usadas por regras e
// testes sem importar o módulo operacional que abre/trava o SQLite.
export const DIA_MUNDO_MS = 24 * 60 * 60 * 1000;
export const HORA_MUNDO_MS = 60 * 60 * 1000;

/** CONTRATO FASE-TEMPO (#522): hora 0–23 do ciclo de 24h do mundo.
 * Noite = 20:00–06:00; dia = 06:00–20:00.
 * Fonte única; não deriva de Date.now() nem de fuso local. */
export function horaMundo(mundoAgora: number): number {
  const ms = ((mundoAgora % DIA_MUNDO_MS) + DIA_MUNDO_MS) % DIA_MUNDO_MS;
  return Math.floor(ms / HORA_MUNDO_MS);
}

export type FaseTemporalMundo = "diurno" | "noturno";

export function faseTemporalMundo(mundoAgora: number): FaseTemporalMundo {
  const h = horaMundo(mundoAgora);
  return h >= 6 && h < 20 ? "diurno" : "noturno";
}
