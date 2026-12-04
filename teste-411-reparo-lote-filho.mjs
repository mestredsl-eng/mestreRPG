// Sonda FILHO — reparar-lote-npc.mjs (PR #506, Fase 1 determinística).
// Cobre o que a validação do PAI não cobriu de forma independente:
//   - dry-run é realmente somente-leitura (dados intactos);
//   - --apply grava só as células flagradas, em transação única;
//   - valores legítimos, campos fora de tabela e NPCs de outro lote/PC intactos;
//   - idempotência (2ª execução = 0 células);
//   - re-auditoria zera os achados da Fase 1.
import { execFileSync } from "node:child_process";
import { copyFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { dirTeste, prepararBanco, abrirDb } from "./teste-base.mjs";

let ok = 0, falhas = 0;
const t = (nome, cond, extra = "") => {
  if (cond) { ok++; console.log(`  ok ${nome}`); }
  else { falhas++; console.log(`  FALHOU ${nome} ${extra}`); }
};

const dir = dirTeste("reparo-lote");
const banco = join(dir, "reparo.db");
await prepararBanco(banco);

const CAMP = "camp-reparo-411";
const LOTE = "lote-reparo-411";
const OUTRO = "lote-outro-999";
const TS = Date.now();

const estrutura = JSON.stringify({
  secoes: [{
    campos: [
      { id: "inventario", tipo: "tabela", label: "Inventário", semantico: "item",
        colunas: [{ key: "item", label: "Item" }, { key: "quantidade", label: "Quantidade" }] },
      { id: "veiculos", tipo: "tabela", label: "Veículos",
        colunas: [{ key: "modelo", label: "Modelo" }, { key: "ano", label: "Ano" }] },
      { id: "poderes", tipo: "tabela", label: "Poderes",
        colunas: [{ key: "nome", label: "Nome" }] },
    ],
  }],
});

const dadosVazados = JSON.stringify({
  inventario: [
    { item: "autonomo", quantidade: 1 },                    // coluna declarada c/ vazamento → null
    { item: "Poção", quantidade: 2, obs: "trabalhador comum" }, // chave não declarada c/ vazamento → remover
    { item: "Espada", quantidade: 1 },                      // legítimo → preserva
  ],
  veiculos: [
    { modelo: "Fusca", ano: "mil e novecentos" },            // ano impossível → null
    { modelo: "Uno", ano: 1800 },                            // ano fora da faixa → null
    { modelo: "Gol", ano: 2019 },                            // legítimo → preserva
  ],
  poderes: [{ nome: "do lar residente" }],                   // fora do escopo → intacto
  campo_livre: "observador discreto",                        // fora de tabela → intacto
});

const dadosLimpos = JSON.stringify({
  inventario: [{ item: "Ração", quantidade: 3 }],
  veiculos: [{ modelo: "Bicicleta", ano: 2020 }],
});

const db = abrirDb(banco);
db.prepare("INSERT INTO users (id, username, password_hash, created_at, updated_at) VALUES (?,?,?,?,?)")
  .run("u-reparo", "reparo", "x", TS, TS);
db.prepare("INSERT INTO campaigns (id, name, owner_id, status, created_at, updated_at) VALUES (?,?,?,?,?,?)")
  .run(CAMP, "Campanha Reparo", "u-reparo", "andamento", TS, TS);
db.prepare("INSERT INTO memberships (id, campaign_id, user_id, role, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?)")
  .run("m-reparo", CAMP, "u-reparo", "mestre", "ativo", TS, TS);
db.prepare("INSERT INTO sheet_templates (id, campaign_id, name, owner_id, created_at, updated_at) VALUES (?,?,?,?,?,?)")
  .run("tpl-reparo", CAMP, "Tpl", "u-reparo", TS, TS);
db.prepare("INSERT INTO sheet_versions (id, template_id, version, structure, created_at) VALUES (?,?,?,?,?)")
  .run("sv-reparo", "tpl-reparo", 1, estrutura, TS);

const insChar = db.prepare(`INSERT INTO characters
  (id, campaign_id, membership_id, template_version_id, name, data, status, is_npc, created_at, updated_at)
  VALUES (?,?,?,?,?,?,?,?,?,?)`);
insChar.run("npc-alvo", CAMP, "m-reparo", "sv-reparo", "NPC Alvo", dadosVazados, "aprovada", 1, TS, TS);
insChar.run("npc-limpo", CAMP, "m-reparo", "sv-reparo", "NPC Limpo", dadosLimpos, "aprovada", 1, TS, TS);
insChar.run("npc-outro", CAMP, "m-reparo", "sv-reparo", "NPC Outro Lote", dadosVazados, "aprovada", 1, TS, TS);
insChar.run("pc-jogador", CAMP, "m-reparo", "sv-reparo", "PC Jogador", dadosVazados, "aprovada", 0, TS, TS);

const insLote = db.prepare(`INSERT INTO npc_lotes
  (id, campaign_id, request_id, status, perfil, seed, total_planejado, bloco_tamanho, created_at, updated_at)
  VALUES (?,?,?,?,?,?,?,?,?,?)`);
insLote.run("lote-1", CAMP, LOTE, "concluido", "padrao", "seed1", 3, 10, TS, TS);
insLote.run("lote-2", CAMP, OUTRO, "concluido", "padrao", "seed2", 1, 10, TS, TS);
const insItem = db.prepare(`INSERT INTO npc_lote_itens
  (id, lote_id, indice, chave_item, character_id, status_item, created_at)
  VALUES (?,?,?,?,?,?,?)`);
insItem.run("i1", "lote-1", 0, "k1", "npc-alvo", "materializado", TS);
insItem.run("i2", "lote-1", 1, "k2", "npc-limpo", "materializado", TS);
insItem.run("i3", "lote-2", 0, "k3", "npc-outro", "materializado", TS);
db.close();

const snapshot = () => {
  const d = abrirDb(banco);
  const rows = d.prepare("SELECT id, data FROM characters ORDER BY id").all();
  d.close();
  return Object.fromEntries(rows.map((r) => [r.id, r.data]));
};
const rodar = (script, extra = []) => {
  const out = execFileSync("node", [script, `--db=${banco}`, `--campaign=${CAMP}`, `--lote-prefix=${LOTE}`, ...extra],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  return JSON.parse(out);
};

console.log("== dry-run: somente leitura ==");
const antes = snapshot();
const dry = rodar("reparar-lote-npc.mjs");
t("dry-run reporta modo dry-run", dry.modo === "dry-run");
t("dry-run acha as 2 fichas do lote", dry.totais.fichas === 2, JSON.stringify(dry.totais));
t("dry-run conta as 4 células esperadas", dry.totais.celulasReparadas === 4, JSON.stringify(dry.totais));
t("dry-run não grava (fichasGravadas=0)", dry.fichasGravadas === 0);
t("dry-run não altera o banco", JSON.stringify(snapshot()) === JSON.stringify(antes));

console.log("== apply: grava só o que foi flagged ==");
const aplic = rodar("reparar-lote-npc.mjs", ["--apply"]);
t("apply grava fichas alteradas", aplic.fichasGravadas >= 1 && aplic.fichasGravadas <= 2, JSON.stringify(aplic.totais));

const depois = snapshot();
const alvo = JSON.parse(depois["npc-alvo"]);
t("coluna declarada c/ vazamento → null", alvo.inventario[0].item === null, JSON.stringify(alvo.inventario[0]));
t("chave não declarada c/ vazamento removida", !("obs" in alvo.inventario[1]), JSON.stringify(alvo.inventario[1]));
t("linha legítima preservada", alvo.inventario[1].item === "Poção" && alvo.inventario[1].quantidade === 2);
t("ano impossível (texto) → null", alvo.veiculos[0].ano === null, JSON.stringify(alvo.veiculos[0]));
t("ano fora da faixa → null", alvo.veiculos[1].ano === null);
t("ano legítimo preservado", alvo.veiculos[2].ano === 2019);
t("poderes intocados", JSON.stringify(alvo.poderes) === JSON.stringify([{ nome: "do lar residente" }]));
t("campo fora de tabela intocado", alvo.campo_livre === "observador discreto");
t("NPC de outro lote intacto", depois["npc-outro"] === antes["npc-outro"]);
t("PC intocado", depois["pc-jogador"] === antes["pc-jogador"]);
t("NPC limpo não alterado", depois["npc-limpo"] === antes["npc-limpo"]);

console.log("== idempotência ==");
const reaplica = rodar("reparar-lote-npc.mjs", ["--apply"]);
t("2ª execução encontra 0 células", reaplica.totais.celulasReparadas === 0, JSON.stringify(reaplica.totais));
t("2ª execução não grava nada", reaplica.fichasGravadas === 0);

console.log("== re-auditoria ==");
const aud = rodar("auditar-lote-npc.mjs");
t("auditor zera achadosInventario", aud.resumo?.achadosInventario === 0, JSON.stringify(aud.resumo));
t("auditor zera achadosVeiculos", aud.resumo?.achadosVeiculos === 0, JSON.stringify(aud.resumo));
const catsFase1 = (aud.categorias ?? []).filter((c) => /texto_de_perfil|ano_impossivel/.test(c.categoria));
t("nenhuma categoria da Fase 1 restante", catsFase1.length === 0, JSON.stringify(catsFase1));

console.log(`\n===== reparo-lote FILHO: ${ok} ok / ${falhas} falhas =====`);
process.exit(falhas ? 1 : 0);
