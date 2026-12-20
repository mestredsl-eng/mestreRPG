// Combate C2 (#522, contrato TG 7403336502 + adendos 7403496842/
// 7403657718/7404048653): cadeia de testes sequenciais da ficha +
// economia ação/movimento/reação por rodada. Módulo PURO — dados,
// regras e sortear injetáveis; a persistência/HP fica na rota.
//
// Cadeias canônicas:
//  - arma de fogo: Armas de Fogo → Destreza → campo-por-espécie → dano
//  - arma branca:  Armas Brancas → Luta → campo-por-espécie → dano
//  - desarmado:    Força → campo-por-espécie → dano (regra Força)
// Defesa (defensor): Esquiva (campo; ausente → dado genérico 1D10) —
// falha ⇒ dados de proteção da armadura subtraem do dano.
// Matriz espécie→campo (adendo 2, FECHADA): H→Humanidade,
// MH→Coragem, V→Coragem, L→auto_controlhe, outro→sem etapa.
// Imunidade V/L (adendo 3): arma comum ou desarmado ⇒ dano ZERO.
// Prata (material explícito ou item canônico municao_prata do ruleset) fere V/L — estrutura C3.
import { randomInt } from "node:crypto";
import { resolverAcaoD10, type FaixaResultadoD10, type SortearPoolD10 } from "./d10.js";
import { todosCampos, type EstruturaFicha } from "./ficha.js";
import type { RegrasCampanha } from "./regras.js";
import type { CategoriaMorte } from "./mortes.js";
import type { NaturezaDanoEspecial } from "./vampiros.js";
import { bonusTestesLobisomem } from "./mortes.js";

// ---------- Campos da ficha ----------

export interface NivelCampoFicha {
  nivel: number;
  campoId: string;
  /** 'regra' = campo.regra.key direto; 'item' = item selecao_nivel;
   *  'rotulo' = casamento por rótulo normalizado (campos fora do
   *  ruleset, ex.: Humanidade/Auto Controlhe em templates próprios). */
  origem: "regra" | "item" | "rotulo";
}

const normRotulo = (s: string) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");

/** Resolve o nível de um elemento da ficha por chave canônica.
 *  Ordem: campo.regra.key (qualquer kind) → item selecao_nivel com a
 *  key → rótulo normalizado do campo. null = campo inexistente. */
export function nivelCampoFicha(
  estrutura: EstruturaFicha,
  dados: Record<string, unknown>,
  chave: string,
  rotulo?: string,
): NivelCampoFicha | null {
  const alvoRotulo = rotulo ? normRotulo(rotulo) : null;
  for (const campo of todosCampos(estrutura)) {
    const valor = dados[campo.id];
    const n = typeof valor === "number" && Number.isFinite(valor) ? Math.max(0, Math.floor(valor)) : null;
    // 1) vínculo direto a elemento do ruleset
    if (campo.regra && campo.regra.key === chave && n !== null && n > 0) {
      return { nivel: n, campoId: campo.id, origem: "regra" };
    }
    // 2) item de biblioteca selecao_nivel {key, nivel}
    if (campo.tipo === "selecao_nivel" && Array.isArray(valor)) {
      for (const item of valor) {
        if (typeof item !== "object" || item === null) continue;
        const it = item as Record<string, unknown>;
        if (it.key === chave && typeof it.nivel === "number" && it.nivel > 0) {
          return { nivel: Math.floor(it.nivel), campoId: campo.id, origem: "item" };
        }
      }
    }
    // 3) rótulo normalizado (só quando o chamador forneceu rótulo)
    if (alvoRotulo && campo.label && normRotulo(campo.label) === alvoRotulo && n !== null && n > 0) {
      return { nivel: n, campoId: campo.id, origem: "rotulo" };
    }
  }
  return null;
}

/** Campo de espécie do atacante por categoria da VÍTIMA (matriz
 *  fechada adendo 2). "outro"/desconhecido ⇒ null (sem etapa). */
export function chaveCampoEspecie(categoria: CategoriaMorte | null): { chave: string; rotulo: string } | null {
  switch (categoria) {
    case "H": return { chave: "humanidade", rotulo: "Humanidade" };
    case "MH": case "V": return { chave: "coragem", rotulo: "Coragem" };
    case "L": return { chave: "auto_controlhe", rotulo: "Auto Controlhe" };
    default: return null;
  }
}

// ---------- Arma ----------

export type TipoArmaCombate = "desarmado" | "arma_branca" | "arma_fogo";
export type TipoArmaItem = Exclude<TipoArmaCombate, "desarmado">;

export interface ArmaCombate {
  tipo: TipoArmaCombate;
  /** dados de dano: quantidade = ceil(danoMaximo/lados) */
  lados?: number;
  danoMaximo?: number;
  /** material 'prata' fere V/L (estrutura C3 —classificação aqui) */
  material?: string | null;
  /** Origem especial declarada na definição canônica do Acervo. */
  naturezaDanoEspecial?: NaturezaDanoEspecial | null;
  rotulo?: string | null;
}

/** Para armas de fogo, o material efetivo do disparo vem da munição
 *  realmente selecionada/consumida, não do corpo da arma. */
export function armaComMaterialDaMunicao(
  arma: ArmaCombate,
  dadosMunicao: unknown,
  regras?: RegrasCampanha | null,
): ArmaCombate {
  const dados = (typeof dadosMunicao === "object" && dadosMunicao !== null ? dadosMunicao : {}) as Record<string, unknown>;
  const regra = (typeof dados.regra === "object" && dados.regra !== null ? dados.regra : null) as Record<string, unknown> | null;
  const itemPrataCanonico = regra?.kind === "item"
    && regra.key === "municao_prata"
    && regras?.elementos.has("item:municao_prata") === true;
  return {
    ...arma,
    // A munição só é prata pela referência ao item oficial do Acervo
    // presente no ruleset ativo. Metadado livre não concede exceção.
    material: itemPrataCanonico ? "prata" : null,
  };
}

const LADOS_VALIDOS = new Set([4, 6, 8, 10, 12, 20]);

/** Deriva o tipo canônico da arma a partir do cadastro do item
 *  (nunca confia no cliente): `data.combate.tipo` ∈ {arma_branca,
 *  arma_fogo}, ou `data.regra` (key direta / definição no ruleset),
 *  ou `equipmentEntries.kind` específico. null = sem tipo válido. */
export function tipoArmaDoCadastro(
  data: unknown,
  kind?: string | null,
  regras?: RegrasCampanha | null,
): TipoArmaItem | null {
  const d = (typeof data === "object" && data !== null ? data : {}) as Record<string, unknown>;
  const combate = (typeof d.combate === "object" && d.combate !== null ? d.combate : null) as Record<string, unknown> | null;
  const tipoExplicito = combate?.tipo ?? d.tipo;
  if (tipoExplicito !== undefined && tipoExplicito !== null) {
    return tipoExplicito === "arma_branca" || tipoExplicito === "arma_fogo" ? tipoExplicito : null;
  }
  const regra = (typeof d.regra === "object" && d.regra !== null ? d.regra : null) as { kind?: unknown; key?: unknown } | null;
  if (regra?.kind === "item" && typeof regra.key === "string") {
    if (regra.key === "arma_branca" || regra.key === "arma_fogo") return regra.key;
    const def = regras?.elementos.get(`item:${regra.key}`)?.definition as Record<string, unknown> | undefined;
    const defCombate = (typeof def?.combate === "object" && def.combate !== null ? def.combate : null) as Record<string, unknown> | null;
    const tipoRegra = defCombate?.tipo ?? def?.tipo;
    if (tipoRegra === "arma_branca" || tipoRegra === "arma_fogo") return tipoRegra;
  }
  if (kind === "arma_branca" || kind === "arma_fogo") return kind;
  return null;
}

/** Interpreta o cadastro do item (data JSON do equipment/inventory
 *  entry). Chaves canônicas: `danoMaximo` (obrigatório p/ arma),
 *  `danoDado` (lados, default 20), `material` ('prata' etc.). */
export function armaDeCadastro(
  data: unknown,
  tipo: TipoArmaCombate,
  rotulo?: string | null,
  regras?: RegrasCampanha | null,
): ArmaCombate {
  const d = (typeof data === "object" && data !== null ? data : {}) as Record<string, unknown>;
  const combate = (typeof d.combate === "object" && d.combate !== null ? d.combate : d) as Record<string, unknown>;
  const ladosBruto = combate.danoDado ?? combate.dadoLados;
  const lados = typeof ladosBruto === "number" && LADOS_VALIDOS.has(ladosBruto) ? ladosBruto : 20;
  const danoMaximo = typeof combate.danoMaximo === "number" && combate.danoMaximo > 0 ? combate.danoMaximo : undefined;

  // Propriedade especial vem da definição canônica referenciada no ruleset,
  // nunca de JSON livre do inventário nem de campo enviado pelo cliente.
  const referencia = (typeof d.regra === "object" && d.regra !== null ? d.regra : null) as Record<string, unknown> | null;
  const definicao = referencia?.kind === "item" && typeof referencia.key === "string"
    ? regras?.elementos.get(`item:${referencia.key}`)?.definition as Record<string, unknown> | undefined
    : undefined;
  const definicaoCombate = (typeof definicao?.combate === "object" && definicao.combate !== null
    ? definicao.combate : definicao) as Record<string, unknown> | undefined;
  const especial = definicaoCombate?.naturezaDanoEspecial;
  const naturezaDanoEspecial: NaturezaDanoEspecial | null =
    especial === "fogo" || especial === "luz_solar" || especial === "consagrado" || especial === "sobrenatural"
      ? especial : null;

  // Nesta fatia C3, material livre no cadastro da arma não concede
  // exceção à imunidade V/L. A exceção vem apenas da munição canônica.
  return { tipo, lados, danoMaximo, material: null, naturezaDanoEspecial, rotulo: rotulo ?? null };
}

/** Desarmado: dano derivado de Força — `fator` pontos de dano
 *  máximo por ponto de Força (config `combate.danoDesarmadoFator`,
 *  default 4 → Força 5 = danoMáx 20 = 1D20). Regra documentada para
 *  revisão TG — "dano pela regra geral de Força" (adendo 3 §2). */
export function armaDesarmado(forca: number, fator = 4): ArmaCombate {
  return { tipo: "desarmado", lados: 20, danoMaximo: Math.max(1, forca) * fator, material: null, rotulo: "Desarmado" };
}

// ---------- Resolução ----------

export interface FichaCombatente {
  estrutura: EstruturaFicha;
  dados: Record<string, unknown>;
  regras: RegrasCampanha;
}

export interface TesteCadeia {
  etapa: string;
  rotulo: string;
  chave: string;
  pool: number;
  faixa: FaixaResultadoD10 | "pool_vazio" | "indisponivel";
  passou: boolean;
  tentativas?: number;
}

export interface ResultadoAtaque {
  sucesso: boolean;
  abortouEm: string | null;
  motivo: string | null;
  testes: TesteCadeia[];
  defesa: { teste: TesteCadeia | null; esquivou: boolean; motivo: string | null };
  imunidade: boolean;
  dano: {
    quantidade: number; lados: number; resultados: number[];
    bruto: number; protecao: number; final: number;
  } | null;
}

export type SortearDados = (lados: number, quantidade: number) => number[];

const sortearD20Padrao: SortearDados = (lados, quantidade) =>
  Array.from({ length: quantidade }, () => randomInt(1, lados + 1));

function minimoD10(regras: RegrasCampanha): number {
  return regras.config?.dados?.d10SucessoMinimo ?? 6;
}

function testeEtapa(
  etapa: string, rotulo: string, chave: string, pool: number,
  minimo: number, sortearPool: SortearPoolD10,
): TesteCadeia {
  if (pool <= 0) {
    return { etapa, rotulo, chave, pool: 0, faixa: "pool_vazio", passou: false };
  }
  const r = resolverAcaoD10(pool, minimo, sortearPool);
  if (r.tipo !== "resolvido") {
    return { etapa, rotulo, chave, pool, faixa: "indisponivel", passou: false };
  }
  return {
    etapa, rotulo, chave, pool,
    faixa: r.faixa, passou: r.faixa === "acerto" || r.faixa === "acerto_critico",
    tentativas: r.tentativas.length,
  };
}

function nivelOuZero(f: FichaCombatente, chave: string, rotulo?: string): number {
  return nivelCampoFicha(f.estrutura, f.dados, chave, rotulo)?.nivel ?? 0;
}

/** Pool de defesa do alvo: campo "esquiva" (qualquer vínculo/rótulo);
 *  ausente → dado genérico de 1 dado (lacuna de cadastro explícita,
 *  contrato C-ATK — não presume perícia). */
export function poolDefesa(f: FichaCombatente): { pool: number; generico: boolean } {
  const n = nivelCampoFicha(f.estrutura, f.dados, "esquiva", "Esquiva");
  if (n && n.nivel > 0) return { pool: n.nivel, generico: false };
  return { pool: 1, generico: true };
}

/** Dados de proteção da armadura equipada: soma dos itens
 *  `equipment_entries` kind 'protecao' equipados cujo data declara
 *  `dadosProtecao = {quantidade, lados}` (chave canônica C2 —
 *  armadura sem cadastro ⇒ proteção zero, lacuna explícita). */
export function dadosProtecaoArmadura(equipados: readonly { data?: unknown }[]): { quantidade: number; lados: number }[] {
  const out: { quantidade: number; lados: number }[] = [];
  for (const e of equipados) {
    const d = (typeof e.data === "object" && e.data !== null ? e.data : {}) as Record<string, unknown>;
    const p = (typeof d.dadosProtecao === "object" && d.dadosProtecao !== null ? d.dadosProtecao : null) as Record<string, unknown> | null;
    if (!p) continue;
    const quantidade = typeof p.quantidade === "number" && p.quantidade > 0 ? Math.floor(p.quantidade) : 0;
    const lados = typeof p.lados === "number" && LADOS_VALIDOS.has(p.lados) ? p.lados : 0;
    if (quantidade > 0 && lados > 0) out.push({ quantidade, lados });
  }
  return out;
}

/** Proteção natural aprovada para Lobisomens (ESP-C1/C3): exatamente
 *  um D20, somado à proteção de armaduras equipadas. Não cria item,
 *  equipamento ou entrada de inventário; outras espécies não recebem. */
export function dadosProtecaoNaturalEspecie(
  categoria: CategoriaMorte | null,
): { quantidade: number; lados: number }[] {
  return categoria === "L" ? [{ quantidade: 1, lados: 20 }] : [];
}

export interface DeclaracaoCenaCombate {
  linhaDeVisao: boolean;
  cobertura: "nenhuma" | "parcial" | "total";
  ajusteDados?: number;
  /** Exposição/efeito especial declarado pelo Mestre e assinado na cena. */
  naturezaDanoEspecial?: NaturezaDanoEspecial;
  motivo: string;
}

export interface OpcoesAtaque {
  atacante: FichaCombatente;
  defensor: FichaCombatente;
  /** categoria de espécie do ALVO já resolvida (mortes.ts) — null =
   *  desconhecida/outro ⇒ sem etapa de espécie. */
  especieAlvo: CategoriaMorte | null;
  arma: ArmaCombate;
  /** proteção da armadura do defensor (dados a rolar se defesa falhar) */
  protecaoAlvo?: readonly { quantidade: number; lados: number }[];
  /** Q3=B: defesa gratuita 1× por rodada por alvo; false pula Esquiva. */
  defesaPermitida?: boolean;
  /** Alvo está em torpor validado: imune a esquiva, mas vulnerável aos quatro danos especiais. */
  alvoEmTorpor?: boolean;
  cena?: DeclaracaoCenaCombate;
  sortearPool?: SortearPoolD10;
  sortearDados?: SortearDados;
  /** fator do dano desarmado (config combate.danoDesarmadoFator) */
  fatorDesarmado?: number;
}

/** Resolve a cadeia completa de UM ataque. `sortearPool` injeta o
 *  D10 dos testes; `sortearDados` injeta os dados de dano/proteção. */
export function resolverAtaque(o: OpcoesAtaque): ResultadoAtaque {
  const sortearPool = o.sortearPool ?? ((n: number) => Array.from({ length: n }, () => randomInt(1, 11)));
  const sortearDados = o.sortearDados ?? sortearD20Padrao;
  const minimo = minimoD10(o.atacante.regras);
  const bonusAtacante = bonusTestesLobisomem(o.atacante.estrutura, o.atacante.dados, o.atacante.regras.config.sangue);
  const bonusDefensor = bonusTestesLobisomem(o.defensor.estrutura, o.defensor.dados, o.defensor.regras.config.sangue);
  const testes: TesteCadeia[] = [];

  if (o.cena && (!o.cena.linhaDeVisao || o.cena.cobertura === "total")) {
    return {
      sucesso: false, abortouEm: "cena",
      motivo: o.cena.linhaDeVisao ? "cobertura_total" : "sem_linha_de_visao",
      testes, defesa: { teste: null, esquivou: false, motivo: null },
      imunidade: false, dano: null,
    };
  }

  // O ajuste do Mestre recai sobre a execução do golpe. O uso da arma,
  // os testes por espécie, a esquiva e a armadura mantêm seus pools.
  const etapaAjustada = o.arma.tipo === "arma_fogo" ? "destreza"
    : o.arma.tipo === "arma_branca" ? "luta" : "forca";
  const etapa = (rotulo: string, chave: string, ficha: FichaCombatente, rotuloCampo?: string) => {
    const poolBase = nivelOuZero(ficha, chave, rotuloCampo);
    const ajuste = chave === etapaAjustada && poolBase > 0 ? o.cena?.ajusteDados ?? 0 : 0;
    const t = testeEtapa(rotulo, rotulo, chave, poolBase + ajuste + bonusAtacante, minimo, sortearPool);
    testes.push(t);
    return t.passou;
  };

  // ---- Cadeia de ataque (falha aborta sem dano) ----
  let armaEfetiva = o.arma;
  if (armaEfetiva.tipo === "desarmado") {
    const forca = nivelOuZero(o.atacante, "forca", "Força");
    armaEfetiva = armaDesarmado(forca, o.fatorDesarmado ?? 4);
    if (!etapa("Força", "forca", o.atacante, "Força")) {
      return { sucesso: false, abortouEm: "forca", motivo: "falha_no_teste", testes, defesa: { teste: null, esquivou: false, motivo: null }, imunidade: false, dano: null };
    }
  } else if (armaEfetiva.tipo === "arma_fogo") {
    if (!etapa("Armas de Fogo", "armas_de_fogo", o.atacante, "Armas de Fogo")) {
      return { sucesso: false, abortouEm: "armas_de_fogo", motivo: "falha_no_teste", testes, defesa: { teste: null, esquivou: false, motivo: null }, imunidade: false, dano: null };
    }
    if (!etapa("Destreza", "destreza", o.atacante, "Destreza")) {
      return { sucesso: false, abortouEm: "destreza", motivo: "falha_no_teste", testes, defesa: { teste: null, esquivou: false, motivo: null }, imunidade: false, dano: null };
    }
  } else {
    if (!etapa("Armas Brancas", "armas_brancas", o.atacante, "Armas Brancas")) {
      return { sucesso: false, abortouEm: "armas_brancas", motivo: "falha_no_teste", testes, defesa: { teste: null, esquivou: false, motivo: null }, imunidade: false, dano: null };
    }
    if (!etapa("Luta", "luta", o.atacante, "Luta")) {
      return { sucesso: false, abortouEm: "luta", motivo: "falha_no_teste", testes, defesa: { teste: null, esquivou: false, motivo: null }, imunidade: false, dano: null };
    }
  }

  // ---- Etapa por espécie do alvo (matriz fechada) ----
  const esp = chaveCampoEspecie(o.especieAlvo);
  if (esp) {
    if (!etapa(esp.rotulo, esp.chave, o.atacante, esp.rotulo)) {
      return { sucesso: false, abortouEm: esp.chave, motivo: "falha_no_teste", testes, defesa: { teste: null, esquivou: false, motivo: null }, imunidade: false, dano: null };
    }
  }

  // ---- Imunidade V/L + exceção canônica da prata (C3) ----
  // Ataques comuns/desarmados causam dano zero. Prata declarada no
  // cadastro da arma branca ou da munição efetivamente escolhida
  // atravessa a imunidade; nenhuma outra exceção é presumida.
  const alvoVouL = o.especieAlvo === "V" || o.especieAlvo === "L";
  const materialPrata = typeof armaEfetiva.material === "string"
    && armaEfetiva.material.trim().toLowerCase() === "prata";
  const origemEspecial = armaEfetiva.naturezaDanoEspecial ?? o.cena?.naturezaDanoEspecial ?? null;
  const danoEspecialContraTorpor = o.alvoEmTorpor === true
    && (origemEspecial === "fogo" || origemEspecial === "luz_solar"
      || origemEspecial === "consagrado" || origemEspecial === "sobrenatural");
  // A imunidade geral V/L continua valendo fora do torpor. Durante torpor,
  // as quatro fontes expressamente aprovadas atravessam essa imunidade.
  const imunidade = alvoVouL && !materialPrata && !danoEspecialContraTorpor;

  // ---- Defesa do alvo (Q3=B: reação gratuita 1×/rodada) ----
  let defesa: ResultadoAtaque["defesa"];
  if (o.defesaPermitida === false) {
    defesa = {
      teste: null,
      esquivou: false,
      motivo: o.alvoEmTorpor ? "alvo_em_torpor_imovel" : "reacao_ja_usada",
    };
  } else {
    const { pool: poolDef, generico } = poolDefesa(o.defensor);
    const tDef = testeEtapa("Esquiva", "Esquiva", "esquiva", poolDef + bonusDefensor, minimo, sortearPool);
    tDef.etapa = "defesa";
    defesa = {
      teste: { ...tDef, etapa: "defesa", rotulo: generico ? "Esquiva (dado genérico)" : "Esquiva" },
      esquivou: tDef.passou,
      motivo: generico ? "sem_campo_esquiva" : null,
    };
    if (tDef.passou) {
      return { sucesso: true, abortouEm: null, motivo: "defesa_bem_sucedida", testes, defesa, imunidade: imunidade, dano: null };
    }
  }

  // ---- Dano ----
  const lados = armaEfetiva.lados && LADOS_VALIDOS.has(armaEfetiva.lados) ? armaEfetiva.lados : 20;
  const danoMaximo = armaEfetiva.danoMaximo ?? 0;
  if (danoMaximo <= 0) {
    return { sucesso: false, abortouEm: "dano", motivo: "arma_sem_dano_cadastrado", testes, defesa, imunidade: imunidade, dano: null };
  }
  const quantidade = Math.max(1, Math.ceil(danoMaximo / lados));
  const brutos = sortearDados(lados, quantidade);
  const bruto = brutos.reduce((a, b) => a + b, 0);

  if (imunidade) {
    return { sucesso: true, abortouEm: null, motivo: "imunidade_especie", testes, defesa, imunidade: true, dano: { quantidade, lados, resultados: brutos, bruto, protecao: 0, final: 0 } };
  }

  // Proteção da armadura subtrai do dano (rolagem própria por grupo)
  let protecao = 0;
  for (const p of o.protecaoAlvo ?? []) {
    const rs = sortearDados(p.lados, p.quantidade);
    protecao += rs.reduce((a, b) => a + b, 0);
  }
  const final = Math.max(0, bruto - protecao);
  return {
    sucesso: true, abortouEm: null, motivo: null, testes, defesa, imunidade: false,
    dano: { quantidade, lados, resultados: brutos, bruto, protecao, final },
  };
}
