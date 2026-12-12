// Gerador de ficha para NPCs de lote (#411) — Dono 7257398890 +
// prescrição TG 7257483934: cada item produz ficha REAL com conteúdo
// plausável e significativo, nunca placeholders ("—", 0, 1900-01-01,
// "primeira opção" são proibidos como valor de saída). Pipeline
// canônico de aprovação = o mesmo da #423:
//   gerar → validarFicha(estrito) → validarRegras(pontos/pools/regras)
//   → comSeloPontos — qualquer falha retorna null e o item vira 'erro'.
// Seleções são determinísticas via rng(seed,índice): mesma geração é
// idêntica, índices distintos divergem; atributos são distribuídos
// dentro do pool (nunca todos no mínimo).
import type { EstruturaFicha, CampoDef } from "./ficha.js";
import { todosCampos, validarFicha } from "./ficha.js";
import {
  type RegrasCampanha, type ElementoRegra, validarRegras, pontosEfetivos,
} from "./regras.js";
import { comSeloPontos } from "./pontos.js";
import { resolverNaturezaSangue } from "./sangue.js";
import { campoEhDefeito, campoEhPoder, naturezaHumana } from "./ficha-poder-natureza.js";
import type { PerfilNpc } from "./npc-perfis.js";
import crypto from "node:crypto";

type Rng = () => number;

/** Seleciona exatamente o pacote digital da regra dos 90%.
 *  Em lote de 40, 36 indices recebem celular canônico + competência
 *  Computador/Tecnologia. O arredondamento é `round(0.9 × N)` e a
 *  seleção é determinística pelo requestId/seed do lote. */

/** Metadados canônicos do smartphone do pacote digital de NPC.
 *  A chave em data.regra é consumida pelos gates de posse do telefone
 *  (Internet/911) e pelos leitores do inventário; itemKey isolado não basta. */
export function dadosCelularCanonicoNpc(loteId: string): Record<string, unknown> {
  return {
    regra: { kind: "item", key: "smartphone_basico_de_uso_diario" },
    origem: "npc_lote",
    loteId,
    acervo: "pacote-completo-cacadores-cacados.v4.json",
  };
}

export function pacoteDigitalNpcIndices(seed: string, total: number): Set<number> {
  if (!Number.isInteger(total) || total <= 0) return new Set();
  const quantidade = Math.min(total, Math.max(0, Math.round(total * 0.9)));
  if (quantidade === 0) return new Set();
  const ranked = Array.from({ length: total }, (_, indice) => ({
    indice,
    rank: crypto.createHash("sha256").update(`${seed}|${indice}`).digest("hex"),
  })).sort((a, b) => a.rank.localeCompare(b.rank));
  return new Set(ranked.slice(0, quantidade).map((r) => r.indice));
}

/** Aplica o pacote digital sem conceder Competência por posse de celular.
 *  Usa o campo real de conhecimento da ficha publicada e não cria chave
 *  paralela. Computador ou tecnologia já existentes não são duplicados. */
export function aplicarPacoteDigitalNpc(
  estrutura: EstruturaFicha,
  dados: Record<string, unknown>,
  recebePacote: boolean,
): boolean {
  if (!recebePacote) return false;

  const camposSelecaoNivel = todosCampos(estrutura).filter((campo) =>
    campo.tipo === "selecao_nivel" &&
    ["conhecimento", "talento", "habilidade", "pericia"].includes(
      campo.regraKind ?? campo.regra?.kind ?? "",
    )
  );

  const contemCompetenciaDigital = (valor: unknown): boolean => {
    if (Array.isArray(valor)) return valor.some(contemCompetenciaDigital);
    if (!valor || typeof valor !== "object") {
      return typeof valor === "string"
        ? valor === "computador" || valor === "tecnologia"
        : false;
    }
    const registro = valor as Record<string, unknown>;
    if (typeof registro.key === "string") {
      return registro.key === "computador" || registro.key === "tecnologia";
    }
    return Object.values(registro).some(contemCompetenciaDigital);
  };

  // Somente campos canônicos de Conhecimento/Talento/Habilidade/Perícia
  // podem satisfazer a competência; perfil e histórico não entram no gate.
  if (camposSelecaoNivel.some((campo) =>
    contemCompetenciaDigital(dados[campo.id])
  )) return true;

  const campoConhecimento = camposSelecaoNivel.find((campo) =>
    (campo.regraKind ?? campo.regra?.kind) === "conhecimento"
  );
  if (!campoConhecimento) return false;

  const atual = dados[campoConhecimento.id];
  if (Array.isArray(atual)) {
    dados[campoConhecimento.id] = [...atual, { key: "computador", nivel: 1 }];
  } else {
    dados[campoConhecimento.id] = [{ key: "computador", nivel: 1 }];
  }
  return true;
}

const rand = (rng: Rng, n: number) => Math.floor(rng() * n);
const escolha = <T,>(rng: Rng, lista: readonly T[]): T => lista[rand(rng, lista.length)]!;

// ---------- Elementos do ruleset (nunca a "primeira opção") ----------

function candidatosElemento(campo: CampoDef, regras: RegrasCampanha | null): ElementoRegra[] {
  const kind = campo.regraKind ?? campo.regra?.kind;
  if (!kind || !regras) return [];
  return regras.porKind.get(kind) ?? [];
}

/** Candidatos ordenados: preferências do perfil primeiro (só chaves
 *  existentes no ruleset), depois os demais elementos — sorteio via
 *  rng, nunca fixo. */
function ordenarCandidatos(campo: CampoDef, regras: RegrasCampanha | null, perfil: PerfilNpc | null): ElementoRegra[] {
  const lista = candidatosElemento(campo, regras).filter((e) => e.definition.disponivel !== false);
  if (!lista.length) return [];
  const kind = campo.regraKind ?? campo.regra?.kind;
  const prefs = perfil?.preferencias.find((p) => p.kind === kind)?.chaves ?? [];
  const prefSet = new Set(prefs);
  const preferidos = lista.filter((e) => prefSet.has(e.key));
  const demais = lista.filter((e) => !prefSet.has(e.key));
  return [...preferidos, ...demais];
}

function sortearElemento(campo: CampoDef, regras: RegrasCampanha | null, perfil: PerfilNpc | null, rng: Rng): ElementoRegra | null {
  const cands = ordenarCandidatos(campo, regras, perfil);
  if (!cands.length) return null;
  // peso maior para preferidos do perfil: se houver, 60% de chance de
  // vir do bloco preferido — diversidade real dentro da ênfase
  const kind = campo.regraKind ?? campo.regra?.kind;
  const nPref = perfil?.preferencias.find((p) => p.kind === kind)?.chaves.length ?? 0;
  const nPrefsPresentes = cands.filter((e) => perfil?.preferencias.find((p) => p.kind === kind)?.chaves.includes(e.key)).length;
  if (nPrefsPresentes > 0 && nPrefsPresentes < cands.length && rng() < 0.6) {
    return escolha(rng, cands.slice(0, nPrefsPresentes));
  }
  return escolha(rng, cands);
}

// ---------- Conteúdo plausível (nunca placeholder) ----------

const TRAÇOS = [
  "observador discreto", "comunicativo nato", "metódico e pontual", " desconfiado de estranhos",
  "generoso com vizinhos", "teimoso em discussões", "calmo sob pressão", "curioso por novidades",
  "reservado em multidões", "leal à família", "ambicioso sem pressa", "prático e econômico",
  "sonhador durante o dia", "precavido à noite", "gosta de histórias antigas", "fala pouco, observa muito",
  "riso fácil em companhia", "silêncio confortável", "mãos sempre ocupadas", "memória afiada para rostos",
  "cético com promessas", "crente em sinais", "rotina sagrada", "aventureiro de fim de semana",
];

const OCUPACOES: Record<string, string[]> = {
  cidadao: ["trabalhador comum", "dono de pequeno comércio", "funcionário de repartição", "autônomo", "estudante adulto", "aposentado ativo", "do lar", "biscateiro"],
  profissional: ["contador", "administrador", "programador", "engenheiro", "advogado", "consultor", "analista", "professor universitário"],
};

function textoCurto(perfil: PerfilNpc | null, rng: Rng, campo?: CampoDef): string {
  const ocup = escolha(rng, perfil?.ocupacoes ?? OCUPACOES.cidadao);
  const traco = escolha(rng, TRAÇOS);
  // usa o label do campo como âncora quando possível — conteúdo
  // plausível ligado ao que o campo pede, nunca genérico vazio
  const base = (campo?.label ?? "").toLowerCase();
  if (/apelido|alcunha|nome/.test(base)) return ocup;
  if (/tra[çc]o|personalidade|caracter/.test(base)) return traco.trim();
  if (/ocup|profiss|trabalho|emprego/.test(base)) return ocup;
  if (/hist[óo]ria|background|origem|descri/.test(base)) return `Criado na região; ${traco.trim()}. Ocupação habitual: ${ocup}.`;
  return `${ocup} — ${traco.trim()}`;
}

function textoLongo(perfil: PerfilNpc | null, rng: Rng, campo?: CampoDef, nome?: string): string {
  const quem = nome ?? "O personagem";
  const ocup = escolha(rng, perfil?.ocupacoes ?? OCUPACOES.cidadao);
  const t1 = escolha(rng, TRAÇOS).trim();
  const t2 = escolha(rng, TRAÇOS).trim();
  return `${quem} trabalha como ${ocup} e ${t1}. Costuma ser ${t2}; a rotina na região é previsível, mas os planos mudam quando a cidade cresce. Ficha gerada em lote — biografia mínima, a história real se constrói em jogo.`;
}

/** Data plausível: adulto entre 1955–1999 (faixa adulta genérica —
 *  sem referência temporal do cenário, usa a faixa canônica). */
function dataAdulto(rng: Rng): string {
  const ano = 1955 + rand(rng, 45);
  const mes = 1 + rand(rng, 12);
  const dia = 1 + rand(rng, 28);
  return `${ano}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}

// ---------- Geração por tipo de campo ----------

/** Nível de atributo distribuído: ~metade dos atributos recebe
 *  impulso dentro do pool (nunca todos no mínimo, nunca acima do
 *  máximo declarado). */
function nivelAtributo(el: ElementoRegra | null, rng: Rng): number {
  const min = typeof el?.definition.minimo === "number" ? el.definition.minimo : 1;
  const max = typeof el?.definition.maximo === "number" ? el.definition.maximo : min + 2;
  const teto = Math.min(max, min + 2);
  if (rng() < 0.55 && teto > min) return min + 1 + rand(rng, teto - min);
  return min;
}

function gerarValorCampo(
  campo: CampoDef,
  regras: RegrasCampanha | null,
  rng: Rng,
  perfil: PerfilNpc | null,
  nome?: string,
  permitirPoder = false,
): unknown {
  // O gate vem ANTES dos padrões para que um default de campo não
  // conceda Poder sobrenatural a uma natureza não autorizada.
  const kind = campo.regraKind ?? campo.regra?.kind;
  if (campoEhPoder(campo) && (!permitirPoder || kind !== "poder")) return undefined;
  if (campo.padrao !== undefined) return campo.padrao;
  const ehAtributo = campo.semantico === "atributo" || (campo.regraKind ?? campo.regra?.kind) === "atributo";
  switch (campo.tipo) {
    case "calculado": return undefined;
    case "texto": return textoCurto(perfil, rng, campo);
    case "texto_longo": return textoLongo(perfil, rng, campo, nome);
    case "inteiro": {
      const min = typeof campo.minimo === "number" ? campo.minimo : 0;
      const max = typeof campo.maximo === "number" ? campo.maximo : null;
      if (max !== null && max < min) return undefined;
      if (ehAtributo && max !== null && max > min) {
        // atributo inteiro: distribui dentro do pool — impulso
        // determinístico em ~metade dos casos, nunca todos no mínimo
        return rng() < 0.55 ? min + 1 + rand(rng, Math.min(max - min, 2)) : min;
      }
      return min;
    }
    case "decimal": case "moeda": {
      const min = typeof campo.minimo === "number" ? campo.minimo : 0;
      const max = typeof campo.maximo === "number" ? campo.maximo : null;
      if (max !== null && max < min) return undefined;
      return min;
    }
    case "data": return dataAdulto(rng);
    case "checkbox": return rng() < 0.5;
    case "selecao_unica": {
      // Poder vem exclusivamente da biblioteca da campanha, nunca de
      // opções livres que contornem pré-requisitos e validação do ruleset.
      if (kind === "poder") {
        const el = sortearElemento(campo, regras, perfil, rng);
        return el?.key ?? undefined;
      }
      if (campo.opcoes?.length) return escolha(rng, campo.opcoes);
      const el = sortearElemento(campo, regras, perfil, rng);
      return el?.key ?? undefined;
    }
    case "selecao_multipla": case "lista": {
      if (kind === "poder") {
        const el = sortearElemento(campo, regras, perfil, rng);
        return el ? [el.key] : undefined;
      }
      if (campo.opcoes?.length) {
        // 1–2 opções reais distintas, determinísticas via rng
        const n = 1 + rand(rng, Math.min(2, campo.opcoes.length));
        const pool = [...campo.opcoes];
        const out: string[] = [];
        while (out.length < n && pool.length) out.push(pool.splice(rand(rng, pool.length), 1)[0]!);
        return out;
      }
      const el = sortearElemento(campo, regras, perfil, rng);
      return el ? [el.key] : undefined;
    }
    case "selecao_nivel": {
      const el = sortearElemento(campo, regras, perfil, rng);
      if (!el) return undefined;
      const ehAtrib = (campo.regraKind ?? campo.regra?.kind) === "atributo" || campo.semantico === "atributo";
      const nivel = ehAtrib ? nivelAtributo(el, rng) : 1;
      return [{ key: el.key, nivel }];
    }
    case "tabela":
      // Tabelas de inventário, equipamentos, veículos e movimentos são
      // patrimônio real: sem fonte de dados válida, permanecem ausentes.
      // Nunca preencher marca/ano/item/descrição com traços de perfil.
      return undefined;
    case "referencia": return undefined; // resolvido pelo chamador
    default: return undefined;
  }
}

/** Gera `data` para um NPC: conteúdo plausível + pipeline canônico
 *  (validarFicha estrito → validarRegras com pool padrão da campanha,
 *  bonusPontos=0 → selo). Retorna null em qualquer falha — o chamador
 *  marca o item 'erro', nunca aprova ficha incompleta/inválida. */
export function gerarFichaNpc(
  estrutura: EstruturaFicha,
  regras: RegrasCampanha | null,
  rng: Rng,
  seloAutor: { id: string; nome: string | null },
  perfil: PerfilNpc | null = null,
  ctx?: { nome?: string; recebePacoteDigital?: boolean },
): Record<string, unknown> | null {
  const dados: Record<string, unknown> = {};
  const campos = todosCampos(estrutura);
  const idsValidos = new Set(campos.map((c) => c.id));
  const preencherCampo = (campo: CampoDef, permitirPoder: boolean) => {
    if (campo.tipo === "calculado") return;
    let v = gerarValorCampo(campo, regras, rng, perfil, ctx?.nome, permitirPoder);
    if (campo.tipo === "referencia") {
      const chave = campo.referencia ?? Object.keys(dados).find((k) => idsValidos.has(k)) ?? campos.find((c) => c.tipo !== "calculado")?.id;
      v = chave ?? undefined;
    }
    if (campo.carteira) dados[`${campo.id}::saldo`] = 0;
    if (v !== undefined) dados[campo.id] = v;
  };

  // A natureza é resolvida antes dos catálogos por espécie, sem depender
  // da ordem das seções escolhida pelo Mestre. Defeitos e Poderes de Vampiros
  // e Lobisomens ficam omitidos enquanto não houver catálogo autorizado.
  for (const campo of campos) {
    if (!campoEhPoder(campo) && !campoEhDefeito(campo)) preencherCampo(campo, false);
  }
  const natureza = resolverNaturezaSangue(estrutura, dados, regras?.config.sangue);
  const permitirPoder = natureza.metaHumanoComPoder && !naturezaHumana(estrutura, dados, regras?.config.sangue);
  for (const campo of campos) {
    if (campoEhPoder(campo)) preencherCampo(campo, permitirPoder);
  }
  const naturezaConfigurada = regras?.config.sangue?.habilitado === true;
  const categoriaNatureza = natureza.natureza?.categoriaContador;
  const permitirDefeito = !naturezaConfigurada || categoriaNatureza === "H" || categoriaNatureza === "MH";
  if (permitirDefeito) {
    for (const campo of campos) {
      if (campoEhDefeito(campo)) preencherCampo(campo, false);
    }
  }
  // TG 7507633422 (opção b): ficha que não comporta o pacote digital
  // (sem campo conhecimento onde registrar a competência) não derruba
  // o NPC — degrada com marcador consultável e SEM smartphone (sem
  // competência = sem uso = sem fachada). `aplicarPacoteDigitalNpc`
  // só retorna false nesse caso e não muta `dados` antes de falhar.
  let pacoteDigitalIndisponivel = false;
  if (ctx?.recebePacoteDigital) {
    if (!aplicarPacoteDigitalNpc(estrutura, dados, true)) pacoteDigitalIndisponivel = true;
  }
  const carteirasSaldo = new Set(campos.filter((c) => c.carteira).map((c) => c.id));
  const validacao = validarFicha(estrutura, dados, { estrito: true, aplicarPadroes: false, carteirasSaldo });
  if (!validacao.ok) return null;
  // gate de pontos/regras — mesmo caminho da aprovação (#423):
  // pools, pré-requisitos, exclusividades e custos validados antes do selo
  if (regras) {
    const pontosIniciais = pontosEfetivos(estrutura, regras, 0).pontosIniciais;
    const vr = validarRegras(estrutura, validacao.dados, regras, { pontosIniciais, bonusPontos: 0 });
    if (!vr.ok) return null;
  }
  if (pacoteDigitalIndisponivel) {
    validacao.dados.__pacoteDigital = {
      status: "indisponivel",
      motivo: "template_sem_campo_conhecimento",
    };
  }
  return comSeloPontos(validacao.dados, seloAutor);
}
