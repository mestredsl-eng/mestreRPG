#!/usr/bin/env node
// Auditoria SOMENTE-LEITURA de lote NPC — inventário, veículos, Poder e vínculos.
// Uso:
//   node auditar-lote-npc.mjs --db=banco/mestre-rpg.db --campaign=<uuid> --lote-prefix=03a62394 [--vinculos] [--out=relatorios/npcs.json]
// O banco é aberto read-only e query_only=ON. Este script NUNCA corrige fichas.

import Database from "better-sqlite3";
import { resolverVinculosDoLote } from "./auditar-lote-npc-vinculos.mjs";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";

const args = process.argv.slice(2);
const arg = (name, fallback) => args.find((item) => item.startsWith(`${name}=`))?.slice(name.length + 1) ?? fallback;
const help = args.includes("--help") || args.includes("-h");
const auditarVinculos = args.includes("--vinculos");

const DB_PATH = resolve(arg("--db", process.env.NPC_AUDIT_DB_PATH ?? "banco/mestre-rpg.db"));
const CAMPAIGN_ID = arg("--campaign", process.env.NPC_AUDIT_CAMPAIGN_ID ?? "7a1c9c2e-3c7a-4805-9145-d8622d755a36");
const LOTE_PREFIX = arg("--lote-prefix", process.env.NPC_AUDIT_LOTE_PREFIX ?? "03a62394");
const OUT_PATH = arg("--out", process.env.NPC_AUDIT_OUT ?? "");

if (help) {
  console.log("Auditoria read-only de NPCs.");
  console.log("Parâmetros: --db=ARQUIVO --campaign=UUID --lote-prefix=PREFIXO [--vinculos] [--out=JSON]");
  process.exit(0);
}
if (!CAMPAIGN_ID || !LOTE_PREFIX) {
  console.error("Informe --campaign e --lote-prefix.");
  process.exit(2);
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

function rotuloNatureza(valor) {
  if (typeof valor === "string" && valor.trim()) return valor.trim();
  if (Array.isArray(valor)) {
    for (const item of valor) {
      if (typeof item === "string" && item.trim()) return item.trim();
      if (item && typeof item === "object" && typeof item.key === "string" && item.key.trim()) return item.key.trim();
    }
  }
  return null;
}

function selecoesDePoder(campo, valor) {
  if (valor === undefined || valor === null || valor === "") return [];
  if (campo.regra) {
    if (typeof valor === "number" && valor > 0) return [campo.regra.key];
    if (typeof valor === "string" && valor.trim()) return [campo.regra.key];
    return [];
  }
  if (campo.tipo === "selecao_nivel" && Array.isArray(valor)) {
    return valor.filter((item) => item && typeof item === "object"
      && typeof item.key === "string" && Number(item.nivel) > 0).map((item) => item.key);
  }
  if (Array.isArray(valor)) return valor.filter((item) => typeof item === "string" && item.trim());
  if (typeof valor === "string") return [valor];
  return [];
}

function validarTipoColuna(coluna, valor) {
  if (valor === undefined || valor === null || valor === "") return null;
  switch (coluna.tipo) {
    case "texto":
      return typeof valor === "string" ? null : `esperado texto, recebido ${typeof valor}`;
    case "inteiro":
      return typeof valor === "number" && Number.isInteger(valor) ? null : `esperado inteiro, recebido ${JSON.stringify(valor)}`;
    case "decimal":
    case "moeda":
      return typeof valor === "number" && Number.isFinite(valor) ? null : `esperado número finito, recebido ${JSON.stringify(valor)}`;
    case "data":
      return typeof valor === "string" && !Number.isNaN(Date.parse(valor)) ? null : `data inválida: ${JSON.stringify(valor)}`;
    case "selecao":
      return typeof valor === "string" && (!coluna.opcoes?.length || coluna.opcoes.includes(valor))
        ? null : `opção inválida: ${JSON.stringify(valor)}`;
    default:
      return null;
  }
}

const db = new Database(DB_PATH, { readonly: true, fileMustExist: true });
db.pragma("query_only = ON");

function pausaTesteAposMoradias() {
  if (process.env.NODE_ENV !== "test") return;
  const flag = process.env.NPC_AUDITOR_TEST_PAUSA_APOS_MORADIAS;
  if (!flag || !existsSync(flag)) return;
  writeFileSync(`${flag}.pausado`, String(Date.now()), "utf8");
  const espera = new Int32Array(new SharedArrayBuffer(4));
  const limite = Date.now() + 10000;
  while (existsSync(flag) && Date.now() < limite) Atomics.wait(espera, 0, 0, 25);
}

function vinculosDoLote(ids) {
  const chaves = JSON.stringify(ids);
  const moradias = db.prepare(`
    SELECT c.id, c.residence_property_id AS imovel,
      p.campaign_id AS campanha_imovel, p.world_place_id AS lugar_imovel,
      l.campaign_id AS campanha_lugar, l.arquivado AS lugar_arquivado,
      COALESCE(pc.campaign_id, pe.campaign_id) AS campanha_titular
    FROM characters c
    LEFT JOIN properties p ON p.id = c.residence_property_id
    LEFT JOIN world_places l ON l.id = p.world_place_id AND p.campaign_id = c.campaign_id
    LEFT JOIN characters pc ON pc.id = p.character_id AND p.campaign_id = c.campaign_id
    LEFT JOIN companies pe ON pe.id = p.company_id AND p.campaign_id = c.campaign_id
    WHERE c.id IN (SELECT value FROM json_each(?))
  `).all(chaves);
  // Janela de regressão controlada apenas em NODE_ENV=test: a exclusão
  // concorrente precisa ficar fora do snapshot de leitura do relatório.
  pausaTesteAposMoradias();
  const empregos = db.prepare(`
    SELECT e.id, e.character_id, e.campaign_id,
      co.campaign_id AS campanha_empresa, co.status AS status_empresa,
      (
        SELECT COUNT(*) FROM world_places l
        JOIN shops s ON s.id = l.shop_id AND s.campaign_id = l.campaign_id
        WHERE l.campaign_id = c.campaign_id AND l.arquivado = 0 AND s.company_id = co.id
      ) AS locais_ativos,
      EXISTS(
        SELECT 1 FROM world_places l
        JOIN shops s ON s.id = l.shop_id AND s.campaign_id = l.campaign_id
        WHERE l.id = c.current_place_id AND l.campaign_id = c.campaign_id
          AND l.arquivado = 0 AND s.company_id = co.id
      ) AS presente_em_local
    FROM employments e
    JOIN characters c ON c.id = e.character_id
    LEFT JOIN companies co ON co.id = e.company_id AND e.campaign_id = c.campaign_id
      AND co.campaign_id = c.campaign_id
    WHERE e.character_id IN (SELECT value FROM json_each(?)) AND e.status = 'ativo'
    ORDER BY e.id
  `).all(chaves);
  const porPersonagem = new Map(moradias.map((moradia) => [moradia.id, { moradia, empregos: [] }]));
  for (const emprego of empregos) porPersonagem.get(emprego.character_id).empregos.push(emprego);
  return porPersonagem;
}

function examinarVinculos(vinculos, achados) {
  const { moradia, empregos } = vinculos;
  function registrar(categoria, id) {
    achados.push({ categoria, severidade: "alta", evidencia: id });
  }

  if (moradia.imovel) {
    if (moradia.campanha_imovel !== CAMPAIGN_ID) {
      registrar("moradia_imovel_fora_da_campanha_ou_inexistente", moradia.imovel);
    } else {
      if (moradia.campanha_titular !== CAMPAIGN_ID) {
        registrar("moradia_titular_fora_da_campanha_ou_inexistente", moradia.imovel);
      }
      if (moradia.lugar_imovel && (moradia.campanha_lugar !== CAMPAIGN_ID || moradia.lugar_arquivado === 1)) {
        registrar("moradia_lugar_invalido", moradia.imovel);
      }
    }
  }
  for (const emprego of empregos) {
    if (emprego.campaign_id !== CAMPAIGN_ID || emprego.campanha_empresa !== CAMPAIGN_ID) {
      registrar("emprego_empresa_fora_da_campanha_ou_inexistente", emprego.id);
    } else if (emprego.status_empresa !== "ativo") {
      registrar("emprego_empresa_inativa", emprego.id);
    }
  }
  return {
    imovelId: moradia.imovel,
    empregosAtivos: empregos.map((emprego) => ({
      id: emprego.id,
      locaisAtivosDaEmpresa: emprego.locais_ativos,
      presenteEmLocalDaEmpresa: emprego.presente_em_local === 1,
    })),
  };
}

let transacaoAtiva = false;
try {
  db.exec("BEGIN"); // todas as leituras do relatório compartilham o mesmo snapshot SQLite
  transacaoAtiva = true;
  const prefixo = `${LOTE_PREFIX}%`;
  const rows = db.prepare(`
    SELECT
      c.id, c.name, c.data, c.template_version_id, c.status,
      sv.structure,
      l.id AS lote_id,
      l.request_id
    FROM characters c
    INNER JOIN npc_lote_itens i ON i.character_id = c.id
    INNER JOIN npc_lotes l ON l.id = i.lote_id
    LEFT JOIN sheet_versions sv ON sv.id = c.template_version_id
    WHERE c.campaign_id = ? AND l.campaign_id = c.campaign_id
      AND c.is_npc = 1
      AND (COALESCE(l.id, '') LIKE ? OR COALESCE(l.request_id, '') LIKE ?)
    ORDER BY c.name COLLATE NOCASE, c.id
  `).all(CAMPAIGN_ID, prefixo, prefixo);

  if (rows.length === 0) {
    console.error(`Nenhum NPC encontrado para campanha ${CAMPAIGN_ID} e lote/prefixo ${LOTE_PREFIX}.`);
    console.error("A auditoria foi interrompida: confira o banco, o campaignId e se o prefixo identifica loteId ou requestId.");
    process.exitCode = 2;
  } else {
    const vinculos = auditarVinculos ? vinculosDoLote(rows.map((row) => row.id)) : null;
    const [rulesRow] = db.prepare("select config from rule_sets where campaign_id=? and is_active=1 order by version desc limit 1").all(CAMPAIGN_ID);
    let config = {};
    try { config = rulesRow?.config ? JSON.parse(rulesRow.config) : {}; } catch {}
    const cfgSangue = config?.sangue ?? {};
    const naturezasCfg = cfgSangue?.naturezas ?? {};
    const campoNaturezaId = cfgSangue?.campoNaturezaId ?? null;
    const regrasRow = db.prepare("select id from rule_sets where campaign_id=? and is_active=1 order by version desc limit 1").get(CAMPAIGN_ID);
    const poderesValidos = new Map();
    if (regrasRow?.id) {
      for (const item of db.prepare("select key,name from rule_definitions where rule_set_id=? and kind='poder'").all(regrasRow.id)) {
        poderesValidos.set(item.key, item.name);
      }
    }

    const registros = [];
    const contagem = {
      total: rows.length,
      comAchados: 0,
      totalAchados: 0,
      linhasInventario: 0,
      linhasVeiculos: 0,
      achadosInventario: 0,
      achadosVeiculos: 0,
      achadosPoder: 0,
      estruturaAusente: 0,
      naturezaAusenteOuDesconhecida: 0,
      ...(vinculos ? {
        achadosMoradia: 0,
        achadosEmprego: 0,
        npcsExcluidosDuranteAuditoria: 0,
      } : {}),
    };

    for (const row of rows) {
      const achados = [];
      const leituraVinculos = vinculos ? resolverVinculosDoLote(vinculos, row.id) : null;
      const dadosVinculos = !leituraVinculos
        ? null
        : leituraVinculos.estado === "encontrado"
          ? examinarVinculos(leituraVinculos.vinculos, achados)
          : {
              estado: "npc_excluido_durante_auditoria",
              imovelId: null,
              empregosAtivos: [],
            };
      if (leituraVinculos?.estado === "excluido_durante_auditoria") {
        contagem.npcsExcluidosDuranteAuditoria++;
      }
      let dados = {};
      let estrutura = null;
      try { dados = row.data ? JSON.parse(row.data) : {}; }
      catch (erro) { achados.push({ categoria: "json_ficha_invalido", severidade: "critica", evidencia: String(erro) }); }
      try {
        const bruto = row.structure;
        estrutura = bruto ? (typeof bruto === "string" ? JSON.parse(bruto) : bruto) : null;
      } catch (erro) {
        achados.push({ categoria: "estrutura_ficha_invalida", severidade: "critica", evidencia: String(erro) });
      }
      if (!estrutura || !Array.isArray(estrutura.secoes)) {
        contagem.estruturaAusente++;
        achados.push({ categoria: "estrutura_ausente", severidade: "critica", evidencia: row.template_version_id ?? "sem templateVersionId" });
      }

      const campos = (estrutura?.secoes ?? []).flatMap((secao) => Array.isArray(secao.campos) ? secao.campos : []);
      for (const campo of campos) {
        if (campo.tipo !== "tabela") continue;
        const categoria = classificarTabela(campo);
        if (!categoria) continue;
        const valorTabela = dados[campo.id];
        if (valorTabela === undefined || valorTabela === null) continue;
        if (!Array.isArray(valorTabela)) {
          achados.push({ categoria: `${categoria}_nao_e_lista`, severidade: "critica", campo: campo.id, evidencia: JSON.stringify(valorTabela) });
          continue;
        }
        for (let indice = 0; indice < valorTabela.length; indice++) {
          const linha = valorTabela[indice];
          if (!linha || typeof linha !== "object" || Array.isArray(linha)) {
            achados.push({ categoria: `${categoria}_linha_invalida`, severidade: "critica", campo: campo.id, linha: indice, evidencia: JSON.stringify(linha) });
            continue;
          }
          for (const coluna of campo.colunas ?? []) {
            const valor = linha[coluna.key];
            const erroTipo = validarTipoColuna(coluna, valor);
            if (erroTipo) {
              achados.push({ categoria: `${categoria}_tipo_invalido`, severidade: "critica", campo: campo.id, linha: indice, coluna: coluna.key, evidencia: erroTipo });
              continue;
            }
            if (typeof valor === "string" && contemVazamentoDePerfil(valor)) {
              achados.push({ categoria: `${categoria}_texto_de_perfil`, severidade: "critica", campo: campo.id, linha: indice, coluna: coluna.key, evidencia: valor });
            }
            const chaveNumero = normalizar(`${coluna.key} ${coluna.label}`);
            if (/quantidade/.test(chaveNumero) && valor !== undefined && valor !== null && (!Number.isInteger(valor) || valor <= 0)) {
              achados.push({ categoria: `${categoria}_quantidade_invalida`, severidade: "alta", campo: campo.id, linha: indice, coluna: coluna.key, evidencia: valor });
            }
            if (/(peso|valor)/.test(chaveNumero) && valor !== undefined && valor !== null && (typeof valor !== "number" || !Number.isFinite(valor) || valor < 0)) {
              achados.push({ categoria: `${categoria}_medida_ou_valor_invalido`, severidade: "alta", campo: campo.id, linha: indice, coluna: coluna.key, evidencia: valor });
            }
            if (categoria === "veiculos" && /(ano|year)/.test(chaveNumero) && valor !== undefined && valor !== null) {
              const ano = Number(valor);
              const tetoAno = new Date().getFullYear() + 1;
              if (!Number.isInteger(ano) || ano < 1900 || ano > tetoAno) {
                achados.push({ categoria: "veiculo_ano_impossivel", severidade: "alta", campo: campo.id, linha: indice, coluna: coluna.key, evidencia: valor });
              }
            }
          }
          // Também detecta vazamento quando o schema da tabela mudou e
          // a coluna não está mais declarada na versão que acompanhou a ficha.
          for (const [chave, valor] of Object.entries(linha)) {
            if (typeof valor === "string" && contemVazamentoDePerfil(valor)
              && !(campo.colunas ?? []).some((coluna) => coluna.key === chave)) {
              achados.push({ categoria: `${categoria}_texto_de_perfil_coluna_desconhecida`, severidade: "critica", campo: campo.id, linha: indice, coluna: chave, evidencia: valor });
            }
          }
          contagem[categoria === "inventario" ? "linhasInventario" : "linhasVeiculos"]++;
        }
      }

      // Poder é auditado junto da natureza e do ruleset da campanha.
      // Espécies que usem regras próprias (ex.: Vampiro/Lobisomem) ficam
      // como revisão manual, nunca são classificadas automaticamente como Meta-humano.
      let naturezaRotulo = null;
      if (campoNaturezaId) naturezaRotulo = rotuloNatureza(dados[campoNaturezaId]);
      const regraNatureza = naturezaRotulo ? naturezasCfg[naturezaRotulo] ?? null : null;
      const poderes = [];
      for (const campo of campos) {
        const ehPoder = campo.semantico === "poder" || (campo.regraKind ?? campo.regra?.kind) === "poder";
        if (!ehPoder) continue;
        const encontrados = selecoesDePoder(campo, dados[campo.id]);
        for (const key of encontrados) {
          poderes.push({ campo: campo.id, key, nomeRegra: poderesValidos.get(key) ?? null, regraExiste: poderesValidos.has(key) });
          if (!poderesValidos.has(key)) {
            achados.push({ categoria: "poder_sem_elemento_no_ruleset", severidade: "critica", campo: campo.id, evidencia: key });
          }
        }
      }
      if (poderes.length) {
        if (naturezaRotulo && /^human[oa](?:\b|\s|$)/.test(normalizar(naturezaRotulo)) && regraNatureza?.metaHumanoComPoder !== true) {
          achados.push({ categoria: "poder_em_humano_sem_justificativa", severidade: "critica", campo: campoNaturezaId, evidencia: { natureza: naturezaRotulo, poderes } });
        } else if (!regraNatureza || regraNatureza.metaHumanoComPoder !== true) {
          contagem.naturezaAusenteOuDesconhecida++;
          achados.push({ categoria: "poder_exige_revisao_da_regra_da_especie", severidade: "revisar", campo: campoNaturezaId, evidencia: { natureza: naturezaRotulo, naturezaMapeada: !!regraNatureza, poderes } });
        }
      }
      if (achados.length) contagem.comAchados++;

      for (const achado of achados) {
        contagem.totalAchados++;
        if (achado.categoria.startsWith("inventario_")) contagem.achadosInventario++;
        if (achado.categoria.startsWith("veiculos_") || achado.categoria.startsWith("veiculo_")) contagem.achadosVeiculos++;
        if (achado.categoria.startsWith("poder_")) contagem.achadosPoder++;
        if (achado.categoria.startsWith("moradia_")) contagem.achadosMoradia++;
        if (achado.categoria.startsWith("emprego_")) contagem.achadosEmprego++;
      }
      registros.push({
        id: row.id,
        nome: row.name,
        status: row.status,
        templateVersionId: row.template_version_id,
        loteId: row.lote_id,
        requestId: row.request_id,
        natureza: naturezaRotulo,
        poderes,
        ...(dadosVinculos ? { vinculos: dadosVinculos } : {}),
        achados,
      });
    }

    const relatorio = {
      geradoEm: new Date().toISOString(),
      modo: "somente-leitura",
      banco: basename(DB_PATH),
      campaignId: CAMPAIGN_ID,
      lotePrefix: LOTE_PREFIX,
      resumo: contagem,
      categorias: Object.entries(registros.flatMap((registro) => registro.achados).reduce((acc, achado) => {
        acc[achado.categoria] = (acc[achado.categoria] ?? 0) + 1;
        return acc;
      }, {})).sort(([a], [b]) => a.localeCompare(b)).map(([categoria, quantidade]) => ({ categoria, quantidade })),
      registros,
      observacao: "Nenhuma ficha foi alterada. Naturezas/poderes de espécies com regras próprias exigem validação humana antes de qualquer reparo.",
    };

    // Materializa todas as leituras no objeto antes de liberar o snapshot.
    // A escrita do relatório pode ser lenta; não mantenha o WAL preso durante I/O.
    db.exec("COMMIT");
    transacaoAtiva = false;
    console.log(JSON.stringify(relatorio, null, 2));
    if (OUT_PATH) {
      const destino = resolve(OUT_PATH);
      mkdirSync(dirname(destino), { recursive: true });
      writeFileSync(destino, JSON.stringify(relatorio, null, 2) + "\n", "utf8");
      console.error(`Relatório gravado em: ${destino}`);
    }
  }
  if (transacaoAtiva) {
    db.exec("COMMIT");
    transacaoAtiva = false;
  }
} catch (erro) {
  if (transacaoAtiva) {
    try { db.exec("ROLLBACK"); } catch { /* transação pode não estar mais ativa */ }
  }
  throw erro;
} finally {
  db.close();
}
