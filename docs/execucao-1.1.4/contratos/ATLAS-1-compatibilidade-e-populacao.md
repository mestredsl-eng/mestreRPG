# Contrato de integração — Atlas da campanha e população cartográfica

Estado: primeira fatia implementada nesta branch; validação de CI pendente.

## Auditoria de compatibilidade

### NAV é a fonte autoritativa de localização e caminhos

- `characters.currentPlaceId` é a localização física persistida do personagem.
- `world_places` define os lugares físicos da campanha.
- `world_routes` define conectividade física explícita, direção, acesso, visibilidade e distância medida.
- `buscarCaminhoNaTx` e `caminhoAprovadoValidoNaTx` são os serviços canônicos para planejar/revalidar caminhos.
- `world_routes.geometria`, `world_places.posX/posY` e `mapaFileId` são dados de apresentação no espaço de uma imagem; não comprovam conectividade nem distância.

Nenhum serviço paralelo de posição, caminho ou roteamento será criado pelo Atlas.

### N-VIVO permanece responsável pela simulação e transporte de NPCs

A implementação existente em `npc-simulacao.ts` e `npc-transporte.ts` já reutiliza NAV e materializa viagens no avanço do relógio do mundo. A seleção automática já considera as opções realmente configuradas, ETA, custo, disponibilidade, motorista, veículo, reservas, pagamento e revalidação. A rotina usa estado privado `data.__viagem` e avança `currentPlaceId` por etapas validadas.

O Atlas não calcula ETA, não anima nem movimenta NPCs, não cria viagens e não lê `data.__viagem`. O avanço do relógio e os eventos existentes apenas invalidam a consulta da tela; o servidor continua sendo a fonte da verdade.

### Editor cartográfico permanece responsável pelo desenho local

O componente existente `Lugares.tsx` permite associar uma imagem a lugares e caminhos e posicionar elementos com coordenadas normalizadas entre 0 e 1. Cada conjunto de coordenadas pertence à imagem selecionada. Não existe atualmente uma transformação cartográfica global que relacione todos os mapas, nem metadados suficientes para converter esses pixels em latitude/longitude.

O Atlas consome imagens e posições já aprovadas no Editor Cartográfico. Não substitui, modifica ou duplica as ferramentas de edição.

### Geocodificação não é roteamento

`geocodificacao.ts` usa Nominatim/OpenStreetMap para encontrar candidatos de endereço e associá-los a registros de residência por decisão do Mestre. O módulo declara expressamente que não é um serviço de roteamento. As coordenadas de residência não serão usadas para inferir posição de outros lugares ou criar arestas NAV.

## Primeira fatia: projeção administrativa da população

- Nova aba **Atlas**, visível exclusivamente ao Mestre.
- Seleção de uma imagem já cadastrada na biblioteca de mapas.
- Renderização dos lugares já posicionados nessa imagem.
- Projeção paginada dos personagens aprovados/reabertos cujo `currentPlaceId` corresponde aos lugares da página consultada.
- Cursor de população independente do cursor de lugares, com limite defensivo.
- Resposta por allowlist: `id`, `name`, `status`, `isNpc`, `currentPlaceId`. Nenhum dado da ficha, membership, notas ou estado privado de viagem é retornado.
- Atualização por eventos existentes `mundo:avancado`, `mapa:atualizado` e `personagens:atualizados`.

A projeção continua protegida por `requirePapel` e pelo gate Mestre-only já existente em `GET /lugares?projecao=mapa`. Não é uma API pública e não altera a projeção do jogador da cena.

## Limites explícitos desta fatia

- Não é ainda um mapa geográfico mundial contínuo. É um atlas administrativo de mapas locais, cada um em seu próprio espaço de coordenadas.
- Personagens sem `currentPlaceId`, sem lugar posicionado ou cujo lugar não esteja associado à imagem selecionada não aparecem como marcadores.
- A população é paginada separadamente por página de lugares; não se carrega toda a campanha em uma única consulta.
- Não há descoberta automática em massa de coordenadas, geração de rotas, escolha de transporte, ETA visual ou evolução geográfica nesta fatia.
- Nenhum dado de localização será inferido a partir de parentesco territorial, pixels, geometria visual ou proximidade.
- Não foi adicionada migration; o contrato consome o schema existente.

## Próximos contratos necessários antes de um mapa global georreferenciado

1. Definir sistema de referência espacial, datum/projeção, escala e transformação por mapa; exigir pontos de controle antes de converter coordenadas de imagem em coordenadas globais.
2. Definir como lugares fictícios são georreferenciados sem depender de resultados OSM.
3. Indexar a projeção da população por campanha/lugar e avaliar paginação/cursor e custos de consulta em campanhas densas.
4. Definir territórios/biomas e mudanças geográficas como eventos versionados, com auditoria, revalidação NAV e política de conflito com viagens em curso.
5. Integrar qualquer visualização de viagem a snapshots/ETAs fornecidos por NAV/N-VIVO, sem simular progresso no cliente.
6. Evoluir o Editor Cartográfico por adição de metadados georreferenciados e ferramentas de transformação, preservando mapas legados sem coordenadas globais.

## Testes e aceite desta fatia

- Teste HTTP real confirma que a consulta é somente Mestre.
- Teste confirma paginação independente de ocupantes, sem duplicação entre páginas.
- Teste confirma allowlist e ausência de dados internos de viagem.
- Build TypeScript dos workspaces e CI completa no SHA da branch ainda precisam concluir antes de considerar esta fatia homologada.
