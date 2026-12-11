import { mapaCampos, todosCampos, type CampoDef, type EstruturaFicha } from "./ficha.js";
import { rotuloDeSelecao, type ConfigSangue } from "./sangue.js";

export function campoEhPoder(campo: CampoDef): boolean {
  return campo.semantico === "poder" || campo.regraKind === "poder" || campo.regra?.kind === "poder";
}

function lerNatureza(estrutura: EstruturaFicha, dados: Record<string, unknown>, config?: ConfigSangue | null) {
  const id = config?.campoNaturezaId;
  if (!id || !mapaCampos(estrutura).has(id)) return null;
  return rotuloDeSelecao(dados[id]);
}

function rotuloHumano(rotulo: string | null, config?: ConfigSangue | null): boolean {
  if (!rotulo) return false;
  return /^humano(?:\s|$)/i.test(rotulo) || config?.naturezas?.[rotulo]?.categoriaContador === "H";
}

export function naturezaHumana(
  estrutura: EstruturaFicha, dados: Record<string, unknown>, config?: ConfigSangue | null,
): boolean {
  return rotuloHumano(lerNatureza(estrutura, dados, config), config);
}

function poderFoiAcrescentado(valor: unknown, anterior: unknown): boolean {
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
  const campoNaturezaId = config?.campoNaturezaId;
  if (!campoNaturezaId || !mapaCampos(estrutura).has(campoNaturezaId)) return [];
  const rotulo = rotuloDeSelecao(dados[campoNaturezaId]);
  if (rotulo !== null && !rotuloHumano(rotulo, config)) return [];
  const rotuloAntes = antes ? rotuloDeSelecao(antes[campoNaturezaId]) : null;
  const manterLegado = rotuloAntes === null || rotuloHumano(rotuloAntes, config);
  return todosCampos(estrutura).filter((campo) =>
    campoEhPoder(campo) && poderFoiAcrescentado(dados[campo.id], manterLegado ? antes?.[campo.id] : undefined));
}
