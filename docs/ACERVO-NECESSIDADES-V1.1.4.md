# Suplemento XIII — integração para a v1.1.4

**Roadmap:** Issue #286  
**Pacote:** `acervo/pacote-completo-cacadores-cacados.v4.json`  
**Resultado:** 13 livros / 654 itens

## Auditoria
O pacote v3 tinha 640 itens. Não havia registro específico de água benta, crucifixo, estaca de madeira, munição de prata, caixão pessoal nem consumíveis individuais práticos. Papel higiênico, sabonete, creme dental, escova de dentes, absorventes, fraldas, shampoo e outros itens de higiene já existiam e foram preservados, sem duplicação.

## Correções funcionais
O servidor classifica alimentos e bebidas pela categoria do item:
- `kit_alimentacao` (Ração de campo): `Sobrevivência` → `Alimentos`.
- `agua_galao_20l` (galão de água): `Alimentos e abastecimento` → `Bebidas`.
- `leite_uht_1l` (leite UHT): `Alimentos e abastecimento` → `Bebidas`.

As categorias e subcategorias foram mantidas sincronizadas nos livros individuais e no pacote v4. O Suplemento X passa a ter 11 categorias: `Bebidas` é separada de `Alimentos e abastecimento`. O pacote v3 e os pacotes anteriores não foram sobrescritos.

## Suplemento XIII — 14 itens
- Alimentos: sanduíche individual, fruta fresca, barra de cereal e biscoito individual.
- Bebidas: água mineral 500 ml e 1,5 l, suco 200 ml, refrigerante 350 ml e isotônico 500 ml.
- Objetos religiosos: água benta e crucifixo.
- Outros objetos: estaca de madeira, munição de prata e caixão pessoal.

## Limites
- Os itens de higiene já constavam dos Suplementos X e XII e não foram duplicados.
- As categorias `Alimentos` e `Bebidas` permitem que NEC-F1/F2 reconheça itens de comer/beber. Os pontos por unidade permanecem na configuração do servidor.
- Não são criados efeitos mecânicos, dano, imunidade, morte ou ressurreição. Os efeitos desses objetos seguem as regras oficiais da campanha.
- Alho não recebe efeito sobrenatural contra Vampiros.
- O caixão é objeto físico; titularidade, vínculo com Vampiro, localização, integridade e consequência de destruição são responsabilidades do sistema de personagem/propriedade e das regras já decididas.
- Animais, espécies, porte e HP máximo não são itens de inventário.
- Sem preços, pesos ou quantidades por embalagem inventados nos novos registros.

## Importação
Importar `pacote-completo-cacadores-cacados.v4.json` pela tela **Acervo → Importar JSON**, conferir prévia/conflitos e preservar ajustes particulares de campanhas.
