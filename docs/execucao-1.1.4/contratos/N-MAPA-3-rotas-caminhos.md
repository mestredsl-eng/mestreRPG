# Contrato de execução — N-MAPA-3: caminhos e conexões explícitas

Este contrato registra a auditoria do código existente e delimita a implementação. O texto sozinho não representa entrega funcional.

## Auditoria das estruturas existentes — não duplicar nem misturar semânticas

1. **worldPlaces.parentId** representa hierarquia administrativa/territorial (inclui validação de ciclo e profundidade máxima 8). Não representa adjacência física nem permite deslocamento.
2. **worldPlaces.data.vizinhos** já é consumido por servidor/src/lib/percepcao.ts na N-MAPA-1. É uma lista dirigida de lugares percebidos a partir do lugar atual; usa leitura limitada e gates de acesso para projeção da cena. Sua função é percepção, não conectividade física. Não reaproveitar como grafo de movimento.
3. **transit_routes / transitRoutes** é o domínio C-T2 de transporte público: origem/destino, ônibus/trem/barco/avião, partidas no relógio do mundo, tarifa, capacidade e reservas via bookings. Não transformar essa tabela em ruas, calçadas ou trilhas; isso quebraria horários, tarifa, lotação e reservas.
4. **travel_requests** mantém o deslocamento físico atual por solicitação de usuário e decisão explícita do Mestre. O campo solicitadoPor é obrigatório e aponta para users. A implementação não pode forjar identidade humana nem aprovação.

**Conclusão da auditoria:** o main não possui um grafo genérico de caminhos físicos. Arestas físicas explícitas são um domínio distinto e, portanto, justificam armazenamento próprio. Geometria desenhada e conectividade lógica devem continuar separadas.

## Modelo funcional desta frente

- Uma aresta conecta dois world_places explícitos da mesma campanha. Os endpoints são referências fracas validadas na camada de aplicação, como já ocorre em outros vínculos de NAV.
- Campos mínimos: campanha, origem, destino, tipo físico, sentido, regra de acesso, visibilidade, estado arquivado, mapa associado e geometria opcional. A geometria é apenas renderização.
- Sentido permitido: bidirecional, origem_para_destino ou destino_para_origem. O serviço de grafo respeita a direção.
- Desenhar uma polilinha sem aresta explícita nunca cria conectividade.
- Acesso livre pode integrar o grafo público. Acesso condicionado/restrito deve falhar fechado para personagem sem autorização comprovável. O validador atual de acesso de lugares verifica a consistência sintática da regra, não interpreta nem autoriza regras; não inventar um interpretador aqui.
- Visibilidade mestre-only não aparece a jogadores. Rotas públicas são projetadas somente quando ambos endpoints pertencem ao alcance perceptível real do personagem e qualquer mapa associado é visível para ele.
- Percepção continua usando percepcao.ts; caminho físico usa o novo serviço de arestas. Uma lista de vizinhos perceptivos não concede passagem.
- O NAV atual continua exigindo a solicitação e a decisão humana para o fluxo de viagem. O serviço interno de grafo poderá ser consumido por NPC depois, sem criar usuário, pedido ou aprovação falsa.

## Reuso obrigatório

- Editor Cartográfico #550, integrado ao main.
- worldPlaces, currentPlaceId, permissões, validações de campanha e auditoria civil existentes.
- percepcao.ts / entidadesVisiveisNaTx para projeção por personagem e alcance perceptível.
- transitRoutes e bookings para transporte público programado, sem alterar sua semântica.
- requestId + payloadHash e padrões de restore/export existentes.

## Não fazer

- Não inferir caminhos por parentId, territoryId, pixels, proximidade X/Y ou data.vizinhos.
- Não calcular distância física ou duração por coordenadas sem escala física declarada.
- Não expor rota oculta/restrita a personagem sem conhecimento/autorização legítima.
- Não substituir VTT nem a infraestrutura atual de transporte público.

## Aceite e testes obrigatórios

1. Linha desenhada perto de dois lugares não os conecta.
2. Endpoint inexistente, arquivado ou de outra campanha é rejeitado.
3. Aresta arquivada não participa do grafo.
4. Aresta unidirecional e bidirecional respeita sentido; caminho de múltiplas arestas é determinístico e limitado.
5. Rotas condicionadas/restritas e mestre-only não vazam nem são atravessadas sem autorização explícita.
6. Projeção para jogador só inclui arestas públicas cujos endpoints ele realmente percebe; Mestre mantém visão administrativa.
7. NAV consulta o grafo lógico antes de permitir deslocamento a pé/veículo; transporte público continua no fluxo transitRoutes/bookings.
8. Testes cobrem idempotência, campanha, volume, restore/export, isolamento e concorrência.

## Estado atual e próximos gates

- Branch sincronizada com o merge da #550; compare main informa behind=0, sem force-push.
- Esta branch ainda não tem implementação de código: apenas este contrato e o commit de sincronização.
- Primeiro commit funcional: modelo/migration para arestas físicas genéricas, serviço de busca dirigida com limites e testes unitários/SQLite isolado.
- Depois: endpoints de gestão, projeção de rotas no mapa usando percepcao.ts e integração NAV sem falsificar ator humano.
- Não retirar Draft até haver código funcional, CI integral verde no SHA exato, FILHO homologado e INTER/TG conforme risco.