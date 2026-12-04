#!/usr/bin/env node
// Reparo Fase 1 do lote NPC — SOMENTE as células flagradas pelo auditor.
// Escopo (adjudicação TG): texto de perfil em tabelas inventario/veiculos
// e ano de veiculo impossível. NUNCA toca poderes, valores legítimos ou
// células que não casam com os padrões de detecção.
//
// Uso:
//   node reparar-lote-npc.mjs --db=banco/mestre-rpg.db --campaign=<uuid> --lote-prefix=03a62394 [--out=relatorios/reparo.json]
//   node reparar-lote-npc.mjs ... --apply
//
// Sem --apply o script é dry-run (banco read-only, query_only=ON) e apenas
// relata o que seria alterado. Com --apply grava em transação única.
// Idempotente: re-executar não encontra células a reparar.
// GerExec controla backup completo do banco e a janela de execução.

import Database from "better-sqlite3";
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";

const args = process.argv.slice(2);
const arg = (name, fallback) => args.find((item) => item.startsWith(`${name}=`))?.slice(name.length + 1) ?? fallback;
const help = args.includes("--help") || args.includes("-h");
const APPLY = args.includes("--apply");

const DB_PATH = resolve(arg("--db", process.env.NPC_REPAIR_DB_PATH ?? "banco/mestre-rpg.db"));
const CAMPAIGN_ID = arg("--campaign", process.env.NPC_REPAIR_CAMPAIGN_ID ?? "7a1c9c2e-3c7a-4805-9145-d8622d755a36");
const LOTE_PREFIX = arg("--lote-prefix", process.env.NPC_REPAIR_LOTE_PREFIX ?? "03a62394");
const OUT_PATH = arg("--out", process.env.NPC_REPAIR_OUT ?? "");

if (help) {
  console.log("Reparo Fase 1 (determinístico) do lote NPC.");
  console.log("Parâmetros: --db=ARQUIVO --campaign=UUID --lote-prefix=PREFIXO [--out=JSON] [--apply]");
  console.log("Sem --apply: dry-run somente-leitura. Com --apply: grava em transação.");
  process.exit(0);
}
if (!CAMPAIGN_ID || !LOTE_PREFIX) {
  console.error("Informe --campaign e --lote-prefix.");
  process.exit(2);
}
if (APPLY) {
  console.error("AVISO: --apply grava no banco. Confirme que existe backup completo recente (GerExec).");
}

const OCUPACOES = [
  "trabalhador comum", "dono de pequeno comercio", "funcionario de reparticao",
  "autonomo", "estudante adulto", "aposentado ativo", "do lar", "biscateiro",
  "contador", "administrador", "programador", "engenheiro", "advogado",
  "consultor", "analista", "professor universitario",
];
const TRACOS = [
  "observador discreto", "comunicativo nato", "metodico e pontual",
  "desconfiado de estranhos", "generoso com vizinhos", "teimoso em discussoes",
  "calmo sob pressao", "curioso por novidades", "reservado em multidoes",
  "leal a familia", "ambicioso sem pressa", "pratico e economico",
  "sonhador durante o dia", "precavido a noite", "gosta de historias antigas",
  "fala pouco, observa muito", "riso facil em companhia", "silencio confortavel",
  "maos sempre ocupadas", "memoria afiada para rostos", "cetico com promessas",
  "crente em sinais", "rotina sagrada", "aventureiro de fim de semana",
];

const normalizar = (valor) => String(valor ?? "")
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();


function contemVazamentoDePerfil(valor) {
  const texto = normalizar(valor);
  const ocupacao = OCUPACOES.some((termo) => texto.includes(termo));
  const traco = TRACOS.some((termo) => texto.includes(termo));
  return ocupacao || traco || /ocupacao habitual|ficha gerada em lote|a historia real se constroi/.test(texto);
}

function classificarTabela(campo) {
  const texto = normalizar([
    campo.id, campo.label, campo.semantico,
    campo.regraKind, campo.regra?.kind,
  ].filter(Boolean).join(" "));
  if (/veiculo|carro|automovel|vehicle|placa/.test(texto)) return "veiculos";
  if (campo.semantico === "item" || /inventario|equipamento|patrimonio|itens/.test(texto)) return "inventario";
  return null;
}

// Coleta as células que o reparo vai tocar. Não altera `dados`.
// Regras idênticas às do auditor: só string com padrão de perfil em coluna
// declarada vira null; chave não declarada com padrão é removida; ano/ano
// inválido em tabela de veículos vira null. Todo o resto é preservado.
function coletarReparos(dados, estrutura) {
  const reparos = [];
  const campos = (estrutura?.secoes ?? []).flatMap((secao) => Array.isArray(secao.campos) ? secao.campos : []);
  for (const campo of campos) {
    if (campo.tipo !== "tabela") continue;
    const categoria = classificarTabela(campo);
    if (!categoria) continue;
    const valorTabela = dados[campo.id];
    if (!Array.isArray(valorTabela)) continue;
    const colunasDeclaradas = new Set((campo.colunas ?? []).map((coluna) => coluna.key));
    for (let indice = 0; indice < valorTabela.length; indice++) {
      const linha = valorTabela[indice];
      if (!linha || typeof linha !== "object" || Array.isArray(linha)) continue;
      for (const coluna of campo.colunas ?? []) {
        const valor = linha[coluna.key];
        if (typeof valor === "string" && contemVazamentoDePerfil(valor)) {
          reparos.push({ categoria, motivo: "texto_perfil", campo: campo.id, linha: indice, coluna: coluna.key, acao: "nulo", de: valor });
        }
        if (categoria === "veiculos" && /(ano|year)/.test(normalizar(`${coluna.key} ${coluna.label}`))
          && valor !== undefined && valor !== null) {
          const ano = Number(valor);
          const tetoAno = new Date().getFullYear() + 1;
          if (!Number.isInteger(ano) || ano < 1900 || ano > tetoAno) {
            reparos.push({ categoria, motivo: "ano_impossivel", campo: campo.id, linha: indice, coluna: coluna.key, acao: "nulo", de: valor });
          }
        }
      }
      for (const [chave, valor] of Object.entries(linha)) {
        if (!colunasDeclaradas.has(chave) && typeof valor === "string" && contemVazamentoDePerfil(valor)) {
          reparos.push({ categoria, motivo: "texto_perfil", campo: campo.id, linha: indice, coluna: chave, acao: "remover_chave", de: valor });
        }
      }
    }
  }
  return reparos;
}

function aplicarReparos(dados, estrutura) {
  const reparos = coletarReparos(dados, estrutura);
  for (const reparo of reparos) {
    const linha = dados[reparo.campo]?.[reparo.linha];
    if (!linha || typeof linha !== "object") continue;
    if (reparo.acao === "remover_chave") delete linha[reparo.coluna];
    else linha[reparo.coluna] = null;
  }
  return reparos;
}

const db = new Database(DB_PATH, APPLY ? {} : { readonly: true, fileMustExist: true });
if (!APPLY) db.pragma("query_only = ON");

try {
  const prefixo = `${LOTE_PREFIX}%`;
  const rows = db.prepare(`
    SELECT
      c.id, c.name, c.data, c.template_version_id,
      sv.structure,
      l.id AS lote_id,
      l.request_id
    FROM characters c
    INNER JOIN npc_lote_itens i ON i.character_id = c.id
    INNER JOIN npc_lotes l ON l.id = i.lote_id
    LEFT JOIN sheet_versions sv ON sv.id = c.template_version_id
    WHERE c.campaign_id = ?
      AND c.is_npc = 1
      AND (COALESCE(l.id, '') LIKE ? OR COALESCE(l.request_id, '') LIKE ?)
    ORDER BY c.name COLLATE NOCASE, c.id
  `).all(CAMPAIGN_ID, prefixo, prefixo);

  if (rows.length === 0) {
    console.error(`Nenhum NPC encontrado para campanha ${CAMPAIGN_ID} e lote/prefixo ${LOTE_PREFIX}.`);
    console.error("Reparo interrompido: confira o banco, o campaignId e se o prefixo identifica loteId ou requestId.");
    process.exitCode = 2;
  } else {
    const fichaUpdate = db.prepare("UPDATE characters SET data = ? WHERE id = ?");
    const registros = [];
    const totais = { fichas: rows.length, fichasAlteradas: 0, celulasReparadas: 0, celulasInventario: 0, celulasVeiculos: 0 };
    const porAcao = {};
    const pendentesApos = {};

    const gravar = db.transaction((alteracoes) => {
      for (const { row, dados } of alteracoes) {
        fichaUpdate.run(JSON.stringify(dados), row.id);
      }
    });

    const alteracoes = [];
    for (const row of rows) {
      let dados = {};
      let estrutura = null;
      try { dados = row.data ? JSON.parse(row.data) : {}; }
      catch { continue; }
      try {
        const bruto = row.structure;
        estrutura = bruto ? (typeof bruto === "string" ? JSON.parse(bruto) : bruto) : null;
      } catch { continue; }
      if (!estrutura || !Array.isArray(estrutura.secoes)) continue;

      const antes = coletarReparos(dados, estrutura);
      if (antes.length === 0) continue;

      const dadosNovo = JSON.parse(JSON.stringify(dados));
      aplicarReparos(dadosNovo, estrutura);
      // Verificação pós-reparo em memória: nenhuma célula da Fase 1 pode restar.
      const resto = coletarReparos(dadosNovo, estrutura);
      for (const reparo of resto) {
        const chave = reparo.motivo === "ano_impossivel" ? "veiculo_ano_impossivel" : `${reparo.categoria}_texto_de_perfil`;
        pendentesApos[chave] = (pendentesApos[chave] ?? 0) + 1;
      }
      if (resto.length > 0) {
        console.error(`ALERTA: ficha ${row.id} (${row.name}) ainda tem ${resto.length} célula(s) pendentes após reparo — verifique manualmente.`);
      }

      totais.fichasAlteradas++;
      totais.celulasReparadas += antes.length;
      for (const reparo of antes) {
        totais[reparo.categoria === "veiculos" ? "celulasVeiculos" : "celulasInventario"]++;
        porAcao[reparo.acao] = (porAcao[reparo.acao] ?? 0) + 1;
      }
      registros.push({
        id: row.id,
        nome: row.name,
        loteId: row.lote_id,
        requestId: row.request_id,
        celulas: antes.length,
        amostra: antes.slice(0, 3).map((r) => ({ motivo: r.motivo, campo: r.campo, linha: r.linha, coluna: r.coluna, acao: r.acao, de: String(r.de).slice(0, 120) })),
      });
      alteracoes.push({ row, dados: dadosNovo });
    }

    let gravadas = 0;
    if (APPLY && alteracoes.length > 0) {
      gravar(alteracoes);
      gravadas = alteracoes.length;
    }

    const relatorio = {
      geradoEm: new Date().toISOString(),
      modo: APPLY ? "apply" : "dry-run",
      banco: basename(DB_PATH),
      campaignId: CAMPAIGN_ID,
      lotePrefix: LOTE_PREFIX,
      totais,
      porAcao,
      fichasGravadas: gravadas,
      pendentesAposReparoEmMemoria: pendentesApos,
      observacao: APPLY
        ? "Reparo Fase 1 aplicado em transação. Poderes (Fase 2) não foram tocados — exigem lista nominal aprovada pelo Mestre."
        : "Dry-run: nenhum dado foi alterado. Rode com --apply em janela controlada após backup completo.",
      registros,
    };

    console.log(JSON.stringify(relatorio, null, 2));
    if (OUT_PATH) {
      const destino = resolve(OUT_PATH);
      mkdirSync(dirname(destino), { recursive: true });
      writeFileSync(destino, JSON.stringify(relatorio, null, 2) + "\n", "utf8");
      console.error(`Relatório gravado em: ${destino}`);
    }
    console.error(`${APPLY ? "Aplicado" : "Dry-run"}: ${totais.fichasAlteradas} ficha(s), ${totais.celulasReparadas} célula(s) — inventário ${totais.celulasInventario}, veículos ${totais.celulasVeiculos}.`);
  }
} finally {
  db.close();
}
