import { todosCampos, type CampoDef, type EstruturaFicha } from "./ficha.js";
import { resolverNaturezaSangue, type ConfigNaturezaSangue, type ConfigSangue } from "./sangue.js";

export function campoEhPoder(campo: CampoDef): boolean {
  return campo.semantico === "poder" || campo.regraKind === "poder" || campo.regra?.kind === "poder";
}

export function campoEhDefeito(campo: CampoDef): boolean {
  return campo.semantico === "defeito" || campo.regraKind === "defeito" || campo.regra?.kind === "defeito";
}

/** O catálogo compartilhado de Poder é exclusivo de Meta-humanos habilitados. */
export function naturezaPermitePoder(natureza: ConfigNaturezaSangue | null): boolean {
  return natureza?.categoriaContador === "MH" && natureza.metaHumanoComPoder === true;
}

function temEscolhaAtiva(valor: unknown, campo: CampoDef): boolean {
  if (campo.tipo === "checkbox") return valor === true || valor === 1;
  if (typeof valor === "number") return valor > 0;
  if (Array.isArray(valor)) return valor.length > 0;
  if (typeof valor === "string") return valor.trim().length > 0;
  return valor !== null && valor !== undefined && valor !== false;
}

function campoAnteriorEhMesmaEscolha(
  campo: CampoDef,
  estruturaAnterior: EstruturaFicha | undefined,
  tipo: "poder" | "defeito",
): CampoDef | undefined {
  if (!estruturaAnterior) return undefined;
  const anterior = todosCampos(estruturaAnterior).find((item) => item.id === campo.id);
  if (!anterior || anterior.tipo !== campo.tipo) return undefined;
  const ehCatalogo = tipo === "poder" ? campoEhPoder : campoEhDefeito;
  if (!ehCatalogo(anterior)) return undefined;

  // O mesmo ID pode ser reciclado entre versões. Só trate a escolha como
  // legado quando a identidade semântica/regra também for a mesma.
  const identidade = (item: CampoDef) => {
    if (item.regra?.kind) return `regra:${item.regra.kind}:${item.regra.key ?? ""}`;
    if (item.regraKind) return `regraKind:${item.regraKind}`;
    return `semantico:${item.semantico}`;
  };
  return identidade(campo) === identidade(anterior) ? anterior : undefined;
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

  // selecao_multipla legada pode estar gravada como escalar, enquanto o
  // formulário/validador atual a normaliza para array. Compare as escolhas,
  // não a forma de serialização.
  const selecaoMultipla = campo.tipo === "selecao_multipla";
  const tabelaLegadaEscalar = campo.tipo === "tabela" && !campo.carteira;
  const itensAtuais = Array.isArray(valor)
    ? valor
    : selecaoMultipla ? [valor] : tabelaLegadaEscalar ? [{ valor }] : null;
  const itensAnteriores = Array.isArray(anterior)
    ? [...anterior]
    : selecaoMultipla && anterior != null && anterior !== ""
      ? [anterior]
      : tabelaLegadaEscalar && anterior != null && anterior !== ""
        ? [{ valor: anterior }]
        : [];

  // Em campos inteiros repetíveis, cada ocorrência numérica é um nível
  // independente. Uma ocorrência atual pode consumir uma anterior igual ou
  // maior; só aumento ou ocorrência nova constitui concessão.
  if (campo.tipo === "inteiro" && campo.repetivel === true && itensAtuais) {
    const niveisAnteriores = itensAnteriores.filter((item): item is number =>
      typeof item === "number" && Number.isFinite(item)).sort((esquerda, direita) => esquerda - direita);
    const outrosAnteriores = itensAnteriores.filter((item) =>
      typeof item !== "number" || !Number.isFinite(item));
    for (const item of itensAtuais) {
      if (typeof item === "number" && Number.isFinite(item)) {
        const indice = niveisAnteriores.findIndex((nivel) => nivel >= item);
        if (indice < 0) return true;
        niveisAnteriores.splice(indice, 1);
        continue;
      }
      const indice = outrosAnteriores.findIndex((antes) => JSON.stringify(antes) === JSON.stringify(item));
      if (indice < 0) return true;
      outrosAnteriores.splice(indice, 1);
    }
    return false;
  }

  if (itensAtuais) {
    return itensAtuais.some((item: unknown) => {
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
  antesContexto?: { estrutura?: EstruturaFicha; config?: ConfigSangue | null },
): CampoDef[] {
  const camposPoder = todosCampos(estrutura).filter(campoEhPoder);
  // Fichas/campanhas sem o módulo de natureza continuam usando as regras
  // genéricas de Poder. O gate por espécie só vale quando o ruleset o ativa.
  if (camposPoder.length === 0 || config?.habilitado !== true) return [];

  // Com o módulo ativo, sem vínculo válido não há prova de que o catálogo
  // pertence a Meta humano. Bloqueia novas concessões, mas preserva escolhas
  // legadas sem aumento (e permite reduzi-las/removê-las).
  const campoNaturezaConfigurado = config?.habilitado === true
    && typeof config.campoNaturezaId === "string"
    && todosCampos(estrutura).some((campo) => campo.id === config.campoNaturezaId);
  if (!campoNaturezaConfigurado) {
    // Sem vínculo de natureza, ainda é necessário verificar se o campo
    // atual representa a mesma escolha de Poder da versão anterior. Um ID
    // reaproveitado (por exemplo, capacidade inteira → Poder) não pode
    // herdar uma exceção de legado só porque seu valor numérico não mudou.
    const estruturaAnterior = antesContexto ? antesContexto.estrutura : estrutura;
    return camposPoder.filter((campo) => {
      const campoAnterior = campoAnteriorEhMesmaEscolha(campo, estruturaAnterior, "poder");
      const valorAnterior = campoAnterior ? antes?.[campo.id] : undefined;
      return poderFoiAcrescentado(dados[campo.id], valorAnterior, campo);
    });
  }

  // Só a natureza explicitamente marcada como Meta humano com Poder mantém
  // o catálogo de Poder existente. Campo ausente, vazio ou natureza sem fonte
  // oficial (Humano, Vampiro, Lobisomem ou desconhecida) falha fechado.
  const resolucao = resolverNaturezaSangue(estrutura, dados, config);
  if (naturezaPermitePoder(resolucao.natureza)) return [];

  // Em edição/substituição, não permita reclassificar para natureza restrita
  // mantendo um Poder que antes estava legitimamente associado a Meta humano.
  const estruturaAnterior = antesContexto ? antesContexto.estrutura : estrutura;
  const naturezaAntes = antes && estruturaAnterior
    ? resolverNaturezaSangue(estruturaAnterior, antes, antesContexto ? antesContexto.config : config).natureza
    : null;
  const reclassificacaoRestrita = naturezaPermitePoder(naturezaAntes);
  return camposPoder.filter((campo) => {
    const campoAnterior = campoAnteriorEhMesmaEscolha(campo, estruturaAnterior, "poder");
    const valorAnterior = campoAnterior ? antes?.[campo.id] : undefined;
    return (reclassificacaoRestrita && temEscolhaAtiva(dados[campo.id], campo))
      || poderFoiAcrescentado(dados[campo.id], valorAnterior, campo);
  });
}

/** Enquanto não houver fonte oficial do catálogo de cada espécie, Vampiros
 * e Lobisomens não recebem novos Defeitos do catálogo compartilhado. Humanos
 * e Meta-humanos conservam o catálogo atual; escolhas legadas podem ser reduzidas/removidas. */
export function defeitosIncompativeisComNatureza(
  estrutura: EstruturaFicha,
  dados: Record<string, unknown>,
  config?: ConfigSangue | null,
  antes?: Record<string, unknown>,
  antesContexto?: { estrutura?: EstruturaFicha; config?: ConfigSangue | null },
): CampoDef[] {
  const camposDefeito = todosCampos(estrutura).filter(campoEhDefeito);
  if (camposDefeito.length === 0 || config?.habilitado !== true) return [];
  const resolucao = resolverNaturezaSangue(estrutura, dados, config);
  const categoria = resolucao.natureza?.categoriaContador;
  if (categoria === "H" || categoria === "MH") return [];
  const estruturaAnterior = antesContexto ? antesContexto.estrutura : estrutura;
  const naturezaAntes = antes && estruturaAnterior
    ? resolverNaturezaSangue(estruturaAnterior, antes, antesContexto ? antesContexto.config : config).natureza
    : null;
  const categoriaAntes = naturezaAntes?.categoriaContador;
  const reclassificacaoRestrita = categoriaAntes === "H" || categoriaAntes === "MH";
  return camposDefeito.filter((campo) => {
    const campoAnterior = campoAnteriorEhMesmaEscolha(campo, estruturaAnterior, "defeito");
    const valorAnterior = campoAnterior ? antes?.[campo.id] : undefined;
    return (reclassificacaoRestrita && temEscolhaAtiva(dados[campo.id], campo))
      || poderFoiAcrescentado(dados[campo.id], valorAnterior, campo);
  });
}
