import { todosCampos, type CampoDef, type EstruturaFicha } from "./ficha.js";
import { resolverNaturezaSangue, type ConfigSangue } from "./sangue.js";

export function campoEhPoder(campo: CampoDef): boolean {
  return campo.semantico === "poder" || campo.regraKind === "poder" || campo.regra?.kind === "poder";
}

export function campoEhDefeito(campo: CampoDef): boolean {
  return campo.semantico === "defeito" || campo.regraKind === "defeito" || campo.regra?.kind === "defeito";
}

/** Compatibilidade com o gerador de NPC: natureza humana só existe quando
 * o ruleset a declara explicitamente como categoria H. */
export function naturezaHumana(
  estrutura: EstruturaFicha,
  dados: Record<string, unknown>,
  config?: ConfigSangue | null,
): boolean {
  const resolucao = resolverNaturezaSangue(estrutura, dados, config);
  return resolucao.natureza?.categoriaContador === "H";
}

function poderFoiAcrescentado(valor: unknown, anterior: unknown, campo: CampoDef): boolean {
  // Checkbox histórico pode estar persistido como 0/1, enquanto validarFicha
  // devolve boolean. Normalize ambos os lados antes de comparar.
  if (campo.tipo === "checkbox") {
    const atual = valor === true || valor === 1;
    const salvo = anterior === true || anterior === 1;
    return atual && !salvo;
  }
  if (valor == null || valor === "" || valor === false) return false;
  if (typeof valor === "number") {
    return valor > (typeof anterior === "number" ? Math.max(0, anterior) : 0);
  }
  if (Array.isArray(valor)) {
    const itensAnteriores = Array.isArray(anterior) ? anterior : [];
    return valor.some((item: unknown) => {
      if (item && typeof item === "object" && "key" in item && "nivel" in item && typeof item.nivel === "number") {
        const nivel = item.nivel;
        return !itensAnteriores.some((antes: unknown) =>
          antes && typeof antes === "object" && "key" in antes && "nivel" in antes
          && antes.key === item.key && typeof antes.nivel === "number" && antes.nivel >= nivel);
      }
      return !itensAnteriores.some((antes: unknown) => JSON.stringify(antes) === JSON.stringify(item));
    });
  }
  return JSON.stringify(valor) !== JSON.stringify(anterior);
}

/** Bloqueia novas concessões de Poder e permite manter ou reduzir escolhas de fichas humanas antigas. */
export function poderesIncompativeisComNatureza(
  estrutura: EstruturaFicha,
  dados: Record<string, unknown>,
  config?: ConfigSangue | null,
  antes?: Record<string, unknown>,
): CampoDef[] {
  const camposPoder = todosCampos(estrutura).filter(campoEhPoder);
  if (camposPoder.length === 0 || config?.habilitado !== true) return [];

  // Só a natureza explicitamente marcada como Meta humano com Poder mantém
  // o catálogo de Poder existente. Campo ausente, vazio ou natureza sem fonte
  // oficial (Humano, Vampiro, Lobisomem ou desconhecida) falha fechado.
  const resolucao = resolverNaturezaSangue(estrutura, dados, config);
  const podeReceberPoder = resolucao.natureza?.metaHumanoComPoder === true
    && resolucao.natureza.categoriaContador !== "H";
  if (podeReceberPoder) return [];

  // Escolhas antigas continuam editáveis: pode remover ou reduzir, nunca
  // acrescentar/conceder novas escolhas em uma natureza não habilitada.
  return camposPoder.filter((campo) =>
    poderFoiAcrescentado(dados[campo.id], antes?.[campo.id], campo));
}

/** Enquanto não houver fonte oficial do catálogo de cada espécie, Vampiros
 * e Lobisomens não recebem novos Defeitos do catálogo compartilhado. Humanos
 * e Meta-humanos conservam o catálogo atual; escolhas legadas podem ser reduzidas/removidas. */
export function defeitosIncompativeisComNatureza(
  estrutura: EstruturaFicha,
  dados: Record<string, unknown>,
  config?: ConfigSangue | null,
  antes?: Record<string, unknown>,
): CampoDef[] {
  const camposDefeito = todosCampos(estrutura).filter(campoEhDefeito);
  if (camposDefeito.length === 0 || config?.habilitado !== true) return [];
  const resolucao = resolverNaturezaSangue(estrutura, dados, config);
  const categoria = resolucao.natureza?.categoriaContador;
  if (categoria === "H" || categoria === "MH") return [];
  return camposDefeito.filter((campo) =>
    poderFoiAcrescentado(dados[campo.id], antes?.[campo.id], campo));
}
