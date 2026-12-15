// Trilha civil imutável — P1-2 (#411, desenho corrigido TG+GerExec
// 7260932015, correção obrigatória do Dono 7260900025).
//
// civil_registry_events é append-only por trigger persistente:
//   - UPDATE sempre aborta ('trilha_imutavel') — correção é evento novo;
//   - DELETE aborta quando trilha_controle.bypass = 0.
// O bypass existe SOMENTE dentro de UMA transação autorizada, via
// comBypassTrilha: set bypass=1 → deletes → reset bypass=0 → commit.
// Uncommitted durante a tx ⇒ invisível a outras conexões; crash/rollback
// ⇒ a flag nunca fica ligada. Nenhuma rota HTTP expõe escrita na tabela
// — este helper é o único caminho (restaurar.ts hoje; delete de campanha
// e tabelas de procedimento F5a quando existirem).
import { sql } from "drizzle-orm";
import type { getDb } from "../db/index.js";

type Tx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

/** Executa `fn` com bypass de DELETE ligado, dentro da tx chamadora.
 *  O reset em `finally` garante bypass=0 mesmo se fn lançar — e se a tx
 *  abortar, o rollback desfaz tudo junto. */
export function comBypassTrilha<T>(tx: Tx, fn: () => T): T {
  tx.run(sql`UPDATE trilha_controle SET bypass = 1 WHERE id = 1`);
  try {
    return fn();
  } finally {
    tx.run(sql`UPDATE trilha_controle SET bypass = 0 WHERE id = 1`);
  }
}

/** Assert de boot (contrato): bypass residual commitado é estado
 *  corrompido — o servidor aborta o startup em vez de servir com a
 *  proteção da trilha potencialmente desligada. Fail-closed TOTAL
 *  (re-revisão TG): tabela trilha_controle ausente também aborta —
 *  só é legítimo pré-migration, e todo entrypoint que sobe o servidor
 *  executa db:migrate ANTES (teste-base prepararBanco→subirServidor;
 *  fluxo de produção auto-update→builds→migrate→start). Um boot sem a
 *  tabela significaria migrate não rodado ou schema divergente —
 *  servir assim deixaria UPDATE/DELETE na trilha SEM guarda alguma. */
export function assertTrilhaBypassLimpo(sqlite: {
  prepare: (s: string) => { get: () => unknown };
}): void {
  const temTabela = sqlite.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='trilha_controle'",
  ).get();
  if (!temTabela) {
    throw new Error(
      "trilha_controle ausente no boot — migration 0061 não aplicada; " +
      "execute db:migrate antes de subir o servidor",
    );
  }
  const row = sqlite.prepare("SELECT bypass FROM trilha_controle WHERE id = 1").get() as
    | { bypass?: number | boolean }
    | undefined;
  // P2 (TG 7261441300 / Dono 7261496678): linha ausente também é
  // corrompido — sem ela o WHEN do trigger de DELETE avaliaria NULL e
  // a proteção fail-open voltaria. Exige exatamente id=1 E bypass=0.
  if (!row || Number(row.bypass) !== 0) {
    throw new Error(
      "trilha_controle ausente ou bypass != 0 no boot — estado corrompido " +
      "da trilha append-only; restaurar a linha singleton bypass=0 antes de subir o servidor",
    );
  }
}
