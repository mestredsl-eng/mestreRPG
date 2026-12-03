/**
 * Referência versionada do item de estoque associado a um anúncio de venda.
 *
 * O item e a quantidade continuam tendo como fonte de verdade shop_offers.
 * A referência guarda apenas a oferta escolhida e o preço pedido no anúncio;
 * nunca recebe nome, descrição ou estoque definidos pelo publicador.
 *
 * Armazenada em internet_publicacoes.fonte_ref para preservar compatibilidade
 * com campanhas existentes, sem uma carteira/estoque paralelo.
 */
export interface AnuncioEstoqueRef {
  shopOfferId: string;
  precoVendaCents: number;
  quantidadeAnunciada: number;
}

const PREFIXO = "anuncio-estoque-v1:";

export function criarRefAnuncioEstoque(ref: AnuncioEstoqueRef): string {
  if (!ref.shopOfferId || !Number.isSafeInteger(ref.precoVendaCents) || ref.precoVendaCents < 1
    || !Number.isSafeInteger(ref.quantidadeAnunciada) || ref.quantidadeAnunciada < 1) {
    throw new Error("referencia_anuncio_estoque_invalida");
  }
  return `${PREFIXO}${ref.shopOfferId}:${ref.precoVendaCents}:${ref.quantidadeAnunciada}`;
}

export function lerRefAnuncioEstoque(valor: string | null | undefined): AnuncioEstoqueRef | null {
  if (!valor?.startsWith(PREFIXO)) return null;
  const conteudo = valor.slice(PREFIXO.length);
  const partes = conteudo.split(":");
  if (partes.length !== 3) return null;
  const [shopOfferId, precoRaw, quantidadeRaw] = partes;
  const precoVendaCents = Number(precoRaw);
  const quantidadeAnunciada = Number(quantidadeRaw);
  if (!shopOfferId || !Number.isSafeInteger(precoVendaCents) || precoVendaCents < 1
    || !Number.isSafeInteger(quantidadeAnunciada) || quantidadeAnunciada < 1) return null;
  return { shopOfferId, precoVendaCents, quantidadeAnunciada };
}
