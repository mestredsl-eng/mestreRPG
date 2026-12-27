# Campanha-base: São Paulo Capital

## Cadastro

O arquivo `fixtures/campanhas/sao-paulo-capital.json` contém o corpo aceito por `POST /api/campaigns`. Envie-o autenticado para criar a campanha; o servidor cria o registro e a membership do criador como Mestre.

- **Nome:** São Paulo Capital
- **Sistema:** Vampiro: A Máscara
- **Edição:** selecionar na ativação do Mestre IA (por exemplo, V20 ou V5).
- **Referência municipal:** centro aproximado de São Paulo, latitude `-23.5505`, longitude `-46.6333`.
- **Fonte da coordenada:** referência manual aproximada, não um endereço geocodificado nem a localização GPS de um jogador.

A API armazena `geografia` dentro de `campaigns.settings.geografia`. O endpoint de edição da campanha (`PATCH /api/campaigns/:campaignId`) aceita o mesmo objeto para atualizar ou limpar a referência (`null`).

## Abertura sugerida

**O último trem da Sé**

Pouco depois da meia-noite, uma composição chega à estação com os vagões vazios e as portas abertas. Em uma das plataformas, uma testemunha procura alguém que possa explicar por que todos os relógios pararam no mesmo minuto.

Pergunta inicial aos jogadores: *O que seus personagens estavam fazendo naquela noite e por que decidiram investigar a ocorrência?*

## Regiões que podem ser desenvolvidas

Centro/Sé, República, Liberdade, Bela Vista, Consolação, Pinheiros, Vila Mariana, Mooca, Santana e Lapa.

Esses nomes são sugestões de ambientação, não registros de mapa. Antes de servirem como destinos navegáveis, o Mestre deve geocodificá-los/selecioná-los e cadastrá-los como `world_places`, com as conexões reais de jogo em `world_routes`.

## Contrato de geografia e privacidade

1. O centro municipal é uma âncora de ambientação. Não é posição de personagem, residência, edifício ou ponto de interesse.
2. O contexto público do Mestre IA recebe a descrição pública da campanha e a geografia municipal validada.
3. `campaigns.summary` continua fora do contexto público autônomo para não expor planejamento ou spoilers do Mestre.
4. Coordenadas de residências individuais não são encaminhadas ao provedor como localização pública da mesa.
5. GPS/geocodificação não substitui o grafo NAV. A IA não deve calcular rotas, distâncias ou deslocamentos a partir da âncora municipal.
6. A ativação do Mestre IA continua exigindo consentimento para envio externo. O contexto reservado exige consentimento separado.

## Limite desta entrega

Este modelo de cadastro está pronto para ser enviado à API e o backend passa a aceitar/persistir a geografia. A criação efetiva do registro depende de uma chamada autenticada à instalação do MestreRPG; alterar o repositório não grava automaticamente uma campanha no banco da instalação.
