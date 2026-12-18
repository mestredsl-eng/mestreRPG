import { Router } from "express";
import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/index.js";
import { itemTemplates, inventoryEntries, ruleDefinitions, ruleSets } from "../db/schema.js";
import { carregarRegras, dadosEconomicosDefinicao, type ElementoRegra } from "../lib/regras.js";
import { requirePapel } from "../lib/permissoes.js";
import { audit } from "../lib/audit.js";
import { emitirCampanha } from "../lib/io.js";
import { somenteEnviados } from "../lib/parcial.js";

const db = getDb();
export const catalogoRouter = Router({ mergeParams: true });

const regraRefSchema = z.object({
  kind: z.string().min(1).max(40),
  key: z.string().min(1).max(80),
});

const templateSchema = z.object({
  name: z.string().min(1).max(200),
  category: z.string().max(120).optional(),
  description: z.string().max(4000).optional(),
  // Vínculo opcional com elemento do Acervo (kind:key). Só o mestre
  // define — na compra, o servidor resolve os pré-requisitos a partir
  // das regras aplicadas à campanha.
  regra: regraRefSchema.nullable().optional(),
  data: z.record(z.string(), z.unknown()).default({}),
  isActive: z.boolean().default(true),
});

/** Campos econômicos copiados do Acervo para o template — `null`
 *  explícito neles significa "restaurar a referência do Acervo"
 *  (Issue #119): o override local é removido e, havendo vínculo,
 *  `mesclarEconomiaAcervo` repõe o valor do elemento — ou deixa o
 *  campo ausente quando o Acervo não tem referência. Diferente de
 *  omitir a chave no PATCH, que preserva o valor atual. */
const CAMPOS_ECON_TEMPLATE = ["weight", "valueCents", "economia", "fuel", "capacity", "veiculo"] as const;

/** `data.regra` nunca vem do cliente — só do campo `regra` validado.
 *  `null` explícito em campo econômico é pedido de restauração da
 *  referência do Acervo: a chave é descartada aqui para que a mescla
 *  com o elemento decida o valor final (referência ou ausência). */
function dataTemplateSemRegra(data: Record<string, unknown>) {
  const limpo = { ...data };
  delete limpo.regra;
  for (const k of CAMPOS_ECON_TEMPLATE) {
    if (limpo[k] === null) delete limpo[k];
  }
  return limpo;
}

/**
 * Mescla os campos econômicos do elemento do Acervo com o `data` do
 * template: o Acervo é a base de referência e valores explícitos do
 * mestre no `data` têm precedência (override local — o template é a
 * cópia de trabalho; rule_definitions nunca é mutado). Campos ausentes
 * no Acervo permanecem ausentes — nada é inventado.
 */
function mesclarEconomiaAcervo(
  data: Record<string, unknown>,
  elemento: ElementoRegra | null,
): Record<string, unknown> {
  if (!elemento) return data;
  return { ...dadosEconomicosDefinicao(elemento.definition), ...data };
}

async function acervoItensDaCampanha(campaignId: string) {
  const [ruleset] = await db.select({ id: ruleSets.id }).from(ruleSets)
    .where(and(eq(ruleSets.campaignId, campaignId), eq(ruleSets.isActive, true)))
    .limit(1);
  if (!ruleset) return [];

  // O inventário precisa apenas de elementos item/veiculo. Não use
  // carregarRegras() aqui: ele materializa todas as rule_definitions e
  // reintroduz exatamente o catálogo completo que esta rota evita.
  const elementos = await db.select({
    kind: ruleDefinitions.kind,
    key: ruleDefinitions.key,
    name: ruleDefinitions.name,
    category: ruleDefinitions.category,
    definition: ruleDefinitions.definition,
  }).from(ruleDefinitions)
    .where(and(
      eq(ruleDefinitions.ruleSetId, ruleset.id),
      inArray(ruleDefinitions.kind, ["item", "veiculo"]),
    ))
    .orderBy(asc(ruleDefinitions.kind), asc(ruleDefinitions.name), asc(ruleDefinitions.key))
    .all();

  // Resolve nomes somente para pré-requisitos efetivamente referenciados
  // pelos itens/veículos retornados, em lotes pequenos para não atingir o
  // limite de parâmetros do SQLite. O restante do catálogo nunca é lido.
  const normalizarPrerequisitos = (definition: unknown): { kind: string; key: string; minLevel?: number }[] => {
    const objeto = definition && typeof definition === "object" && !Array.isArray(definition)
      ? definition as Record<string, unknown>
      : {};
    if (!Array.isArray(objeto.prerequisitos)) return [];
    return objeto.prerequisitos.flatMap((valor) => {
      if (!valor || typeof valor !== "object" || Array.isArray(valor)) return [];
      const prerequisito = valor as Record<string, unknown>;
      if (typeof prerequisito.kind !== "string" || !prerequisito.kind
        || prerequisito.kind.length > 40
        || typeof prerequisito.key !== "string" || !prerequisito.key
        || prerequisito.key.length > 80) return [];
      const minLevel = typeof prerequisito.minLevel === "number" && Number.isFinite(prerequisito.minLevel)
        ? prerequisito.minLevel
        : undefined;
      return [{ kind: prerequisito.kind, key: prerequisito.key, minLevel }];
    });
  };

  const referencias = new Map<string, { kind: string; key: string }>();
  const prerequisitosPorElemento = new Map<string, ReturnType<typeof normalizarPrerequisitos>>();
  for (const elemento of elementos) {
    const chaveElemento = `${elemento.kind}:${elemento.key}`;
    const prerequisitos = normalizarPrerequisitos(elemento.definition);
    prerequisitosPorElemento.set(chaveElemento, prerequisitos);
    for (const prerequisito of prerequisitos) {
      referencias.set(`${prerequisito.kind}:${prerequisito.key}`, {
        kind: prerequisito.kind,
        key: prerequisito.key,
      });
    }
  }

  const nomes = new Map<string, string>();
  const refs = [...referencias.values()];
  for (let inicio = 0; inicio < refs.length; inicio += 200) {
    const lote = refs.slice(inicio, inicio + 200);
    const condicoes = lote.map((ref) => and(
      eq(ruleDefinitions.kind, ref.kind),
      eq(ruleDefinitions.key, ref.key),
    ));
    const filtro = condicoes.length === 1 ? condicoes[0] : or(...condicoes);
    if (!filtro) continue;
    const encontrados = await db.select({
      kind: ruleDefinitions.kind,
      key: ruleDefinitions.key,
      name: ruleDefinitions.name,
    }).from(ruleDefinitions)
      .where(and(eq(ruleDefinitions.ruleSetId, ruleset.id), filtro))
      .all();
    for (const encontrado of encontrados) {
      nomes.set(`${encontrado.kind}:${encontrado.key}`, encontrado.name);
    }
  }

  return elementos.flatMap((elemento) => {
    const definicao = elemento.definition && typeof elemento.definition === "object" && !Array.isArray(elemento.definition)
      ? elemento.definition as Record<string, unknown>
      : {};
    if (definicao.disponivel === false) return [];
    return [{
      regra: { kind: elemento.kind, key: elemento.key },
      nome: elemento.name,
      categoria: elemento.category,
      descricao: typeof definicao.descricao === "string" ? definicao.descricao : null,
      ...dadosEconomicosDefinicao(elemento.definition),
      prerequisitos: (prerequisitosPorElemento.get(`${elemento.kind}:${elemento.key}`) ?? []).map((p) => {
        const chave = `${p.kind}:${p.key}`;
        return {
          kind: p.kind,
          key: p.key,
          nome: nomes.get(chave) ?? chave,
          minLevel: p.minLevel ?? 1,
        };
      }),
    }];
  });
}

/** Acervo separado do catálogo: a UI pode obter regras sem baixar templates. */
catalogoRouter.get("/acervo", requirePapel("mestre", "jogador", "espectador"), async (req, res) => {
  res.json({ acervo: await acervoItensDaCampanha(req.params.campaignId) });
});

/** Busca em texto literal, mantendo equivalência Unicode sem depender de ICU no SQLite. */
function textoCatalogoParaBuscaSql(
  coluna: typeof itemTemplates.name | typeof itemTemplates.category,
) {
  let expressao = sql`lower(coalesce(${coluna}, ''))`;
  const acentos: readonly (readonly [string, string])[] = [
    ["Á", "á"], ["À", "à"], ["Â", "â"], ["Ã", "ã"], ["Ä", "ä"],
    ["É", "é"], ["È", "è"], ["Ê", "ê"], ["Ë", "ë"],
    ["Í", "í"], ["Ì", "ì"], ["Î", "î"], ["Ï", "ï"],
    ["Ó", "ó"], ["Ò", "ò"], ["Ô", "ô"], ["Õ", "õ"], ["Ö", "ö"],
    ["Ú", "ú"], ["Ù", "ù"], ["Û", "û"], ["Ü", "ü"], ["Ç", "ç"],
  ];
  for (const [maiuscula, minuscula] of acentos) {
    expressao = sql`replace(${expressao}, ${maiuscula}, ${minuscula})`;
  }
  return expressao;
}

/** Pesquisa paginada de itens existentes para seletores. Não carrega o Acervo inteiro. */
catalogoRouter.get("/buscar", requirePapel("mestre", "jogador", "espectador"), async (req, res) => {
  const buscaRaw = req.query.busca;
  const busca = typeof buscaRaw === "string" ? buscaRaw.trim() : "";
  const limiteRaw = req.query.limite;
  const offsetRaw = req.query.offset;
  const limite = limiteRaw === undefined ? 30 : Number(limiteRaw);
  const offset = offsetRaw === undefined ? 0 : Number(offsetRaw);
  if ((buscaRaw !== undefined && typeof buscaRaw !== "string")
    || (limiteRaw !== undefined && (typeof limiteRaw !== "string" || !/^\d+$/.test(limiteRaw)))
    || (offsetRaw !== undefined && (typeof offsetRaw !== "string" || !/^\d+$/.test(offsetRaw)))
    || !Number.isSafeInteger(limite) || limite < 1 || limite > 50
    || !Number.isSafeInteger(offset) || offset < 0 || offset > 100000
    || busca.length > 120) {
    res.status(400).json({ erro: "paginacao_ou_busca_invalida", limiteMaximo: 50 });
    return;
  }

  const filtros = [
    eq(itemTemplates.campaignId, req.params.campaignId),
    eq(itemTemplates.isActive, true),
  ];
  if (busca) {
    const termo = busca.toLowerCase();
    const nome = textoCatalogoParaBuscaSql(itemTemplates.name);
    const categoria = textoCatalogoParaBuscaSql(itemTemplates.category);
    // instr() trata %, _ e barra invertida como caracteres literais.
    filtros.push(or(
      sql`instr(${nome}, ${termo}) > 0`,
      sql`instr(${categoria}, ${termo}) > 0`,
    )!);
  }
  // A busca roda no SQLite e a projeção retorna somente os campos usados pelo
  // vínculo da oferta. O Acervo e o JSON completo dos templates não são enviados.
  const linhas = await db.select({
    id: itemTemplates.id,
    name: itemTemplates.name,
    category: itemTemplates.category,
    description: itemTemplates.description,
  }).from(itemTemplates).where(and(...filtros))
    .orderBy(asc(itemTemplates.name), asc(itemTemplates.id))
    .limit(limite + 1).offset(offset).all();
  const temMais = linhas.length > limite;
  res.json({
    itens: linhas.slice(0, limite),
    paginacao: { limite, offset, temMais },
  });
});

/** GET /api/campaigns/:campaignId/inventario — catálogo + categorias +
 *  elementos do Acervo (kind item/veiculo) com pré-requisitos. */
catalogoRouter.get("/", requirePapel("mestre", "jogador", "espectador"), async (req, res) => {
  const itens = await db.select().from(itemTemplates)
    .where(and(eq(itemTemplates.campaignId, req.params.campaignId), eq(itemTemplates.isActive, true)))
    .orderBy(itemTemplates.category, itemTemplates.name);
  const categorias = [...new Set(itens.map((i) => i.category).filter(Boolean) as string[])].sort();
  const acervo = await acervoItensDaCampanha(req.params.campaignId);
  res.json({ itens, categorias, acervo });
});

/** POST /api/campaigns/:campaignId/inventario — novo item do catálogo (mestre) */
catalogoRouter.post("/", requirePapel("mestre"), async (req, res) => {
  const body = templateSchema.safeParse(req.body);
  if (!body.success) { res.status(400).json({ erro: "Dados inválidos", detalhes: body.error.issues }); return; }
  const agora = new Date();
  const id = crypto.randomUUID();
  // Vínculo com o Acervo copia os campos econômicos de referência para
  // template.data (o template é a cópia de trabalho — rule_definitions
  // permanece imutável). Valores explícitos do mestre no data prevalecem.
  let elementoVinculo: ElementoRegra | null = null;
  if (body.data.regra) {
    const regras = await carregarRegras(req.params.campaignId);
    elementoVinculo = regras.elementos.get(`${body.data.regra.kind}:${body.data.regra.key}`) ?? null;
  }
  const dataTpl = mesclarEconomiaAcervo(dataTemplateSemRegra(body.data.data), elementoVinculo);
  if (body.data.regra) dataTpl.regra = body.data.regra;
  await db.insert(itemTemplates).values({
    id, campaignId: req.params.campaignId, name: body.data.name, category: body.data.category ?? null,
    description: body.data.description ?? null, data: dataTpl, isActive: body.data.isActive,
    createdAt: agora, updatedAt: agora,
  });
  await audit(req, "inventario.catalogo.criado", { templateId: id, name: body.data.name });
  emitirCampanha(req.params.campaignId, "inventario:atualizado", {});
  res.status(201).json({ id });
});

/** PATCH /api/campaigns/:campaignId/inventario/:templateId */
catalogoRouter.patch("/:templateId", requirePapel("mestre"), async (req, res) => {
  const body = templateSchema.partial().safeParse(req.body);
  if (!body.success) { res.status(400).json({ erro: "Dados inválidos" }); return; }
  const [tpl] = await db.select().from(itemTemplates).where(and(eq(itemTemplates.id, req.params.templateId), eq(itemTemplates.campaignId, req.params.campaignId))).limit(1);
  if (!tpl) { res.status(404).json({ erro: "Item não encontrado" }); return; }
  const d = somenteEnviados(body.data, req.body);
  const dataAtual = (tpl.data ?? {}) as Record<string, unknown>;
  const dataEnviada = d.data !== undefined ? dataTemplateSemRegra(d.data) : undefined;
  // Preserva a semântica tri-state do PATCH com base no body original:
  // ausente = manter; null = remover; objeto validado = substituir.
  const regraEnviada = Object.prototype.hasOwnProperty.call(req.body ?? {}, "regra");
  let regraFinal: { kind: string; key: string } | null = null;
  if (regraEnviada) {
    if (req.body.regra === null) {
      regraFinal = null;
    } else if (d.regra) {
      regraFinal = d.regra;
    }
  } else if (dataAtual.regra && typeof dataAtual.regra === "object") {
    regraFinal = dataAtual.regra as { kind: string; key: string };
  }
  let dataNova: Record<string, unknown>;
  if (dataEnviada !== undefined) {
    dataNova = { ...dataEnviada };
    // Campos econômicos não enviados explicitamente são preservados —
    // um PATCH de dados não pode removê-los inadvertidamente (Issue #103).
    // Isso inclui a desvinculação (regra:null): os dados já copiados do
    // Acervo permanecem como valores locais do template — o mestre pode
    // limpá-los explicitamente se quiser.
    const enviadasKeys = new Set(Object.keys(d.data ?? {}));
    for (const k of CAMPOS_ECON_TEMPLATE) {
      if (!enviadasKeys.has(k) && dataAtual[k] !== undefined) dataNova[k] = dataAtual[k];
    }
  } else {
    dataNova = { ...dataAtual };
  }
  delete dataNova.regra;
  if (regraFinal) {
    dataNova.regra = regraFinal;
    // Vínculo (novo ou mantido): completa campos econômicos ausentes a
    // partir do elemento do Acervo — override local do mestre prevalece.
    const regras = await carregarRegras(req.params.campaignId);
    const elemento = regras.elementos.get(`${regraFinal.kind}:${regraFinal.key}`) ?? null;
    dataNova = mesclarEconomiaAcervo(dataNova, elemento);
  }
  await db.update(itemTemplates).set({
    name: d.name ?? tpl.name,
    category: d.category ?? tpl.category,
    description: d.description ?? tpl.description,
    data: dataNova,
    isActive: d.isActive ?? tpl.isActive,
    updatedAt: new Date(),
  }).where(eq(itemTemplates.id, tpl.id));
  emitirCampanha(req.params.campaignId, "inventario:atualizado", {});
  res.json({ ok: true });
});

/** DELETE — desativa (preserva histórico de itens já criados) */
catalogoRouter.delete("/:templateId", requirePapel("mestre"), async (req, res) => {
  const [tpl] = await db.select().from(itemTemplates).where(and(eq(itemTemplates.id, req.params.templateId), eq(itemTemplates.campaignId, req.params.campaignId))).limit(1);
  if (!tpl) { res.status(404).json({ erro: "Item não encontrado" }); return; }
  await db.update(itemTemplates).set({ isActive: false, updatedAt: new Date() }).where(eq(itemTemplates.id, tpl.id));
  emitirCampanha(req.params.campaignId, "inventario:atualizado", {});
  res.json({ ok: true });
});

/** GET /api/campaigns/:campaignId/inventario/categorias — categorias em uso */
catalogoRouter.get("/categorias", requirePapel("mestre", "jogador", "espectador"), async (req, res) => {
  const linhas = await db.selectDistinct({ category: itemTemplates.category })
    .from(itemTemplates)
    .where(and(
      eq(itemTemplates.campaignId, req.params.campaignId),
      eq(itemTemplates.isActive, true),
    ))
    .orderBy(asc(itemTemplates.category));
  const categorias = [...new Set(linhas.map((linha) => linha.category?.trim()).filter((categoria): categoria is string => !!categoria))];
  res.json({ categorias });
});

// referência para o tipo InventoryEntry usada em outros lugares
export type { inventoryEntries };
