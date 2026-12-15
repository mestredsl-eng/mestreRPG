#!/usr/bin/env node
// Backfill de campaign_timeline + npc_memoria — manutenção manual
// (1.1.3, #411; contrato TG tg-411-timeline-memoria §2; adjudicação
// Dono 7258444251 item 2).
//
// Reconstrói a projeção dos civil_registry_events já existentes para
// UMA campanha e deriva a memória 'participou' dos sujeitos NPC
// (civil.criar nunca gera memória — NPCs de lote nascem sem memória).
// Idempotente: UNIQUE(campaignId,fonteTipo,fonteId) na timeline e
// UNIQUE(campaignId,characterId,fonteTipo,fonteId) na memória —
// replay nunca duplica. Seguro reexecutar.
//
// NUNCA roda em boot nem em db:migrate; exige servidor PARADO (a
// trava de instância aborta se outra instância detém o banco) e
// confirmação explícita via --confirmar.
//
// Uso:
//   node scripts/backfill-timeline-411.mjs --campanha <campaignId> --confirmar
//   node scripts/backfill-timeline-411.mjs --campanha <campaignId> --banco <caminho.db> --confirmar
//
// Sem --confirmar: apenas diagnostica (exit 2, nada é escrito).
// Exit 0 = concluído; exit 1 = erro; exit 2 = uso incorreto.
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function arg(nome) {
  const i = process.argv.indexOf(`--${nome}`);
  return i >= 0 ? process.argv[i + 1] : null;
}
const tem = (nome) => process.argv.includes(`--${nome}`);

const campanhaId = arg("campanha");
const bancoArg = arg("banco");
const confirmar = tem("confirmar");

if (!campanhaId || campanhaId.startsWith("--")) {
  console.error("uso: node scripts/backfill-timeline-411.mjs --campanha <id> [--banco <path>] --confirmar");
  process.exit(2);
}
if (!confirmar) {
  console.error("confirmação ausente — reexecute com --confirmar para aplicar o backfill");
  process.exit(2);
}

// MESTRE_BANCO precisa estar definido ANTES de importar a lib (getDb
// resolve o caminho na carga do módulo).
if (bancoArg) process.env.MESTRE_BANCO = resolve(bancoArg);
else if (!process.env.MESTRE_BANCO) {
  process.env.MESTRE_BANCO = join(repoDir, "banco", "mestre-rpg.db");
}

const require2 = createRequire(join(repoDir, "servidor", "package.json"));
const Database = require2("better-sqlite3");

const contagens = () => {
  const db = new Database(process.env.MESTRE_BANCO, { readonly: true });
  try {
    return {
      campaign_timeline: db.prepare("select count(*) n from campaign_timeline where campaign_id=?").get(campanhaId).n,
      npc_memoria: db.prepare("select count(*) n from npc_memoria where campaign_id=?").get(campanhaId).n,
    };
  } finally { db.close(); }
};

const antes = contagens();

let resultado;
try {
  const { backfillTimelineCivil } = await import("../servidor/dist/lib/timeline.js");
  const { fecharBanco } = await import("../servidor/dist/db/index.js");
  try {
    resultado = backfillTimelineCivil(campanhaId);
  } finally {
    fecharBanco();
  }
} catch (e) {
  console.error(`backfill falhou: ${e?.message ?? e}`);
  process.exit(1);
}

const depois = contagens();
console.log(JSON.stringify({
  campanhaId,
  banco: process.env.MESTRE_BANCO,
  eventosProcessados: resultado.projetados,
  memoriasCriadas: resultado.memorias,
  antes,
  depois,
}, null, 2));
