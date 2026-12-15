#!/usr/bin/env node
// Migração/verification one-shot dos acordos `data_alvo` pré-relógio
// (spec TG 7271559136 §5; contrato TG 7271009273; #411).
//
// A mesma rotina (migrarAcordosDataAlvo) já roda no boot do servidor
// antes de aceitar tráfego; este script existe para VERIFICAÇÃO
// operacional pós-deploy e reexecução manual (idempotente — linhas já
// migradas são skip). Sem --confirmar: apenas diagnostica pendentes.
//
// Regra conservadora (Dono 7270728377 §2): acordo aceito+data_alvo sem
// evidência histórica do instante do vencimento NUNCA vira dívida
// presumida — restante_wall>0 → em_mundo_ms; <=0/inválido →
// 'revisao_pendente' (auditado, nunca liquida sozinho).
//
// Uso:
//   node scripts/migrar-data-alvo-mundo.mjs                 # diagnóstico
//   node scripts/migrar-data-alvo-mundo.mjs --confirmar     # aplica
//   node scripts/migrar-data-alvo-mundo.mjs --banco <path> --confirmar
//
// Exit 0 = ok; exit 1 = erro; exit 2 = uso incorreto.
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function arg(nome) {
  const i = process.argv.indexOf(`--${nome}`);
  return i >= 0 ? process.argv[i + 1] : null;
}
const tem = (nome) => process.argv.includes(`--${nome}`);

const bancoArg = arg("banco");
const confirmar = tem("confirmar");

if (bancoArg) process.env.MESTRE_BANCO = resolve(bancoArg);
else if (!process.env.MESTRE_BANCO) {
  process.env.MESTRE_BANCO = join(repoDir, "banco", "mestre-rpg.db");
}

const require2 = createRequire(join(repoDir, "servidor", "package.json"));
const Database = require2("better-sqlite3");

const diagnostico = () => {
  const db = new Database(process.env.MESTRE_BANCO, { readonly: true });
  try {
    const temColuna = (t, c) => db.prepare(
      "select count(*) n from pragma_table_info(?) where name=?").get(t, c).n > 0;
    if (!temColuna("internet_patrocinios", "em_mundo_ms")) {
      return { schema: "pre-0062", pendentes: null, migrados: null, revisao: null };
    }
    return {
      schema: "0062+",
      pendentes: db.prepare(
        "select count(*) n from internet_patrocinios where condicao_tipo='data_alvo' and estado='aceito' and em_mundo_ms is null and migracao_estado is null").get().n,
      migrados: db.prepare(
        "select count(*) n from internet_patrocinios where condicao_tipo='data_alvo' and estado='aceito' and migracao_estado='ok'").get().n,
      revisao: db.prepare(
        "select count(*) n from internet_patrocinios where condicao_tipo='data_alvo' and estado='aceito' and migracao_estado='revisao_pendente'").get().n,
    };
  } finally { db.close(); }
};

const antes = diagnostico();
console.log("antes:", JSON.stringify(antes));

if (!confirmar) {
  if (antes.pendentes > 0) {
    console.log(`${antes.pendentes} acordo(s) data_alvo aceito(s) sem em_mundo_ms — rode com --confirmar para migrar`);
  } else {
    console.log("nada a migrar (ou schema pré-0062 — rode db:migrate primeiro)");
  }
  process.exit(0);
}

let resultado;
try {
  const { migrarAcordosDataAlvo } = await import("../servidor/dist/lib/relogio-mundo.js");
  const { fecharBanco } = await import("../servidor/dist/db/index.js");
  try {
    resultado = await migrarAcordosDataAlvo();
  } finally {
    fecharBanco();
  }
} catch (e) {
  console.error(`migração falhou: ${e?.message ?? e}`);
  process.exit(1);
}

const depois = diagnostico();
console.log("depois:", JSON.stringify(depois));
console.log(`sumário: ${JSON.stringify({ ...resultado, ...depois })}`);
