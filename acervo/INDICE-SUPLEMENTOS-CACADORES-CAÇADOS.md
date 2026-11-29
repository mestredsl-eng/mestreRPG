# Acervo de suplementos — Caçadores Caçados

Pacote organizado para o **Mestre RPG**, construído tomando como referência o dump da campanha e o formato de importação oficial `mestre-rpg-biblioteca`, versão 1.

## Pacote completo

- [pacote-completo-cacadores-cacados.v3.json](./pacote-completo-cacadores-cacados.v3.json) — **um único arquivo com os doze livros e 640 itens**, pronto para importar no Acervo.
- [pacote-completo-cacadores-cacados.v2.json](./pacote-completo-cacadores-cacados.v2.json) — versão anterior preservada (11 livros / 490 itens).
- [Pasta de suplementos](./suplementos/) — JSONs individuais para baixar, revisar e evoluir separadamente.
- [Suplemento XII — Vida Cotidiana, Tecnologia Pessoal e Objetos de Uso Diário](./suplementos/12-vida-cotidiana-tecnologia-objetos-pessoais.v1.json) — 150 itens em 10 categorias.
- [Suplemento X — Vida Cotidiana, Moradia e Infraestrutura](./suplementos/10-vida-civil-moradia-infraestrutura.v1.json) — 100 objetos civis do cotidiano, pronto para importar isoladamente.
- [Referências de preços, pesos e critérios](./REFERENCIAS-PRECOS-PESOS-2026.md) — metodologia e fontes consultadas.

## Conteúdo

| Livro | Conteúdo | Itens |
|---|---|---:|
| I | Arsenal, Veículos e Equipamentos | 35 |
| II | Medicina, Investigação e Sobrevivência | 41 |
| III | Equipamentos Profissionais e Tecnologia Atual | 40 |
| IV | Armas, Combate e Proteção | 30 |
| V | Transporte, Aviação e Veículos Especiais | 25 |
| VI | Ciências, Geologia e Laboratório | 29 |
| VII | Medicina, Investigação e Resgate Avançado | 30 |
| VIII | Profissões, Artes, Esportes e Animais | 31 |
| IX | Tecnologia Profissional e Segurança Eletrônica | 29 |
| X | Vida Cotidiana, Moradia e Infraestrutura | 100 |
| | XI | Documentos, Registros e Processos Públicos | 100 |
| XII | Vida Cotidiana, Tecnologia Pessoal e Objetos de Uso Diário | 150 |
| **Total** | **12 livros** | **640** |

- [Suplemento XI — Documentos, Registros e Processos Públicos](./suplementos/11-documentos-registros-processos-publicos.v1.json) — 100 documentos e registros de referência, em 10 categorias.
- [Fontes de referência para documentos e serviços públicos](./REFERENCIAS-DOCUMENTOS-REGISTROS-PUBLICOS-2026.md) — páginas oficiais consultadas para nomear e contextualizar os tipos documentais.

## Dados econômicos e físicos — revisão de novembro de 2026

Os 290 itens dos suplementos I–IX mantêm os dados físicos e econômicos já documentados. Os suplementos X e XII acrescentam objetos civis descritivos; peso e preço ficam em aberto até haver referência específica e unidade de compra definida. O suplemento XI acrescenta 100 documentos e registros descritivos, sem valor, peso, dados pessoais ou efeito jurídico automatizado. O suplemento XII também não cria regras, pré-requisitos ou efeitos mecânicos. Os dados ficam dentro de `definition`:

- `weight`: massa em kg da unidade indicada.
- `valueCents`: preço de referência em centavos de BRL; omitido quando não existe preço civil/institucional comparável e confiável.
- `economia.precoReferenciaBRL`: preço de referência legível em reais ou `null` quando não se aplica.
- `economia.faixaPrecoBRL`: faixa mínima/máxima estimada ou `null`.
- `economia.unidadeCompra`: unidade, par, kit, caixa, pacote, rolo ou veículo a que preço e peso se referem.
- `economia.dataReferencia`: `2026-11`.

Os veículos também registram combustível, capacidade/lotação, consumo ou autonomia aproximados e a base usada para o peso. Veículos terrestres usam referência de usados/seminovos em bom estado; bens e equipamentos geralmente usam configurações novas econômicas/intermediárias. Consumíveis foram padronizados por caixa, pacote, conjunto ou rolo quando necessário.

**São estimativas para referência de jogo, não cotações, avaliação pericial ou garantia de preço.** Modelo, ano, condição, região, certificação, acessórios, instalação, documentação e disponibilidade podem alterar bastante o custo. Para classes restritas ou institucionais sem preço civil regular, o valor fica em aberto em vez de criar falsa precisão.

## Pré-requisitos

Os requisitos usam as chaves realmente existentes no dump da ficha. Exemplos:

- Armas brancas: `pericia:armas_brancas`, nível 1.
- Armas de fogo: `pericia:armas_de_fogo`, nível 1.
- Veículos comuns: `pericia:conducao`, nível 1.
- Caça F-16 Fighting Falcon: `pericia:conducao`, nível 5.
- Ferramentas científicas e profissionais: Conhecimentos ou Talentos existentes, conforme a atividade.

## Importação

No Mestre RPG, abra **Acervo → Importar JSON**, selecione `pacote-completo-cacadores-cacados.v3.json`, confira a prévia dos doze livros e confirme. O pacote é um envelope de importação, não é o dump de campanha. Ao importar, preserve os dados existentes quando a prévia indicar conflitos; não substitua livros sem revisar.

## Origem do conteúdo

Base de regras: dump `dump-cacadores-e-cacas.json` fornecido pelo usuário. Dados de personagens, membros e informações particulares da campanha não foram copiados para os livros. Os Suplementos X, XI e XII são descritivos e não atribuem preço, peso, pré-requisito ou efeito mecânico. O Suplemento XI não é fonte de orientação jurídica nem replica modelos oficiais de documentos.
