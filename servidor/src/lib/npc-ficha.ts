// Gerador de ficha para NPCs de lote (#411) — Dono: cada item precisa
// de ficha REAL compatível com a versão publicada e as regras da
// campanha, validada em modo estrito e com selo de pontos. Fail-closed:
// se a estrutura não puder ser satisfeita, retorna null — o chamador
// rejeita o lote, nunca materializa ficha vazia/metadados.
import type { EstruturaFicha, CampoDef } from "./ficha.js";
import { todosCampos, validarFicha } from "./ficha.js";
import type { RegrasCampanha, ElementoRegra } from "./regras.js";
import { comSeloPontos } from "./pontos.js";
import type { PerfilNpc } from "./npc-perfis.js";

type Rng = () => number;

function valorColuna(col: { tipo: string; opcoes?: string[] }, rng: Rng): unknown {
  switch (col.tipo) {
    case "inteiro": return 0;
    case "decimal": case "moeda": return 0;
    case "data": return "1900-01-01";
    case "selecao": return col.opcoes?.[0] ?? "—";
    default: return rng() < 0.5 ? "—" : "—";
  }
}

/** Elemento do ruleset para um campo: prefere as chaves candidatas do
 *  perfil (na ordem) que EXISTIREM no ruleset; fallback = 1º elemento
 *  da biblioteca. Fail-closed — nunca inventa chave. */
function escolherElemento(campo: CampoDef, regras: RegrasCampanha | null, perfil: PerfilNpc | null): ElementoRegra | null {
  const kind = campo.regraKind ?? campo.regra?.kind;
  if (!kind || !regras) return null;
  const lista = regras.porKind.get(kind);
  if (!lista?.length) return null;
  const prefs = perfil?.preferencias.find((p) => p.kind === kind)?.chaves;
  if (prefs) {
    for (const chave of prefs) {
      const el = lista.find((e) => e.key === chave);
      if (el) return el;
    }
  }
  return lista[0];
}

/** Primeira opção válida para campos de seleção: `opcoes` fixas do
 *  campo; senão elemento do ruleset (perfil > fallback). */
function primeiraOpcao(campo: CampoDef, regras: RegrasCampanha | null, perfil: PerfilNpc | null): string | null {
  if (campo.opcoes?.length) return campo.opcoes[0];
  return escolherElemento(campo, regras, perfil)?.key ?? null;
}

function gerarValorCampo(campo: CampoDef, regras: RegrasCampanha | null, rng: Rng, perfil: PerfilNpc | null): unknown {
  // padrão explícito do modelo tem precedência (materializado — o modo
  // estrito não aplica padrões sozinho)
  if (campo.padrao !== undefined) return campo.padrao;
  switch (campo.tipo) {
    case "calculado": return undefined; // nunca vem do cliente
    case "texto": case "texto_longo": return "—";
    case "inteiro": {
      const min = typeof campo.minimo === "number" ? campo.minimo : 0;
      const max = typeof campo.maximo === "number" ? campo.maximo : null;
      if (max !== null && max < min) return undefined;
      return Math.min(max ?? min, min);
    }
    case "decimal": case "moeda": {
      const min = typeof campo.minimo === "number" ? campo.minimo : 0;
      const max = typeof campo.maximo === "number" ? campo.maximo : null;
      if (max !== null && max < min) return undefined;
      return Math.min(max ?? min, min);
    }
    case "data": return "1900-01-01";
    case "checkbox": return false;
    case "selecao_unica": return primeiraOpcao(campo, regras, perfil) ?? undefined;
    case "selecao_multipla": case "lista": {
      const op = primeiraOpcao(campo, regras, perfil);
      return op ? [op] : undefined;
    }
    case "selecao_nivel": {
      const el = escolherElemento(campo, regras, perfil);
      return el ? [{ key: el.key, nivel: 1 }] : undefined;
    }
    case "tabela": {
      const linha: Record<string, unknown> = {};
      for (const col of campo.colunas ?? []) linha[col.key] = valorColuna(col, rng);
      if (campo.carteira) linha.__saldo = 0;
      return [linha];
    }
    case "referencia": return undefined; // resolvido pelo chamador (precisa de chave existente)
    default: return undefined;
  }
}

/** Gera `data` para um NPC a partir da estrutura publicada + regras.
 *  Retorna null quando a ficha resultante NÃO passa na validação
 *  estrita — o chamador falha fechado (nunca aprova ficha incompleta).
 *  `seloAutor` recebe o selo de pontos (quem "assinou" a geração). */
export function gerarFichaNpc(
  estrutura: EstruturaFicha,
  regras: RegrasCampanha | null,
  rng: Rng,
  seloAutor: { id: string; nome: string | null },
  perfil: PerfilNpc | null = null,
): Record<string, unknown> | null {
  const dados: Record<string, unknown> = {};
  const campos = todosCampos(estrutura);
  const idsValidos = new Set(campos.map((c) => c.id));
  for (const campo of campos) {
    if (campo.tipo === "calculado") continue;
    let v = gerarValorCampo(campo, regras, rng, perfil);
    if (campo.tipo === "referencia") {
      // aponta para a chave de um campo já preenchido (ou o primeiro da ficha)
      const chave = Object.keys(dados).find((k) => idsValidos.has(k)) ?? campos.find((c) => c.tipo !== "calculado")?.id;
      v = chave ?? undefined;
    }
    if (campo.carteira) dados[`${campo.id}::saldo`] = 0;
    if (v !== undefined) dados[campo.id] = v;
  }
  const carteirasSaldo = new Set(campos.filter((c) => c.carteira).map((c) => c.id));
  const validacao = validarFicha(estrutura, dados, { estrito: true, aplicarPadroes: false, carteirasSaldo });
  if (!validacao.ok) return null;
  return comSeloPontos(validacao.dados, seloAutor);
}
