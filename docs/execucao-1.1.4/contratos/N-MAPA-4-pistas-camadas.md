# Contrato de execução — feat(mapa): N-MAPA-4 — pistas, evidências e camadas com visibilidade individual

Este arquivo abre a frente de trabalho e fixa os limites de domínio. **Não é implementação funcional nem autorização para inventar regras.** O agente implementador deve atualizar este contrato somente quando a auditoria de código confirmar necessidade, mantendo os critérios de aceite e acrescentando evidências de testes.

Permitir ao Mestre colocar pistas/evidências e controlar sua descoberta sem revelar conteúdo secreto automaticamente.

## Reuso obrigatório
Mapa por personagem N-MAPA-2 (#549), lugares/arquivos/ocorrências/notas/timeline já existentes, permissões e campanha. Antes de nova tabela, provar que nenhum registro atual atende ao domínio.

## Escopo desta PR
1. Auditar modelos existentes para pistas, evidências, objetos, cadáveres, testemunhas e ocorrências; definir o registro canônico e evitar duplicação.
2. Permitir ao Mestre criar, posicionar, editar, ocultar, arquivar e associar pista a lugar/ocorrência.
3. Definir visibilidade por campanha (Mestre), personagem descobridor ou publicação pública; descoberta é explícita e auditável.
4. Criar camadas alternáveis para lugares, personagens, pistas/evidências, rotas e ocorrências.
5. Projetar cada camada de forma individual pelo endpoint/permissões atuais, sem enviar payload secreto ao navegador.

## Fora de escopo
Não revelar pista por proximidade de pixels; não transformar notas OOC em evidência automaticamente; não criar mapas/fichas paralelos.

## Aceite
- Mestre administra tudo; cada personagem vê somente camadas e pistas autorizadas.
- Descoberta por personagem A não revela para B automaticamente.
- Pistas ocultas não aparecem em payload, DOM ou eventos do jogador.
- Arquivo/ocultação preserva histórico e não apaga lugar/personagem canônico.
- Export/import/snapshot/restore e testes de vazamento entre campanhas/personagens.

**Dependência:** projeção N-MAPA-2 (#549) e editor MVP #550. Pode avançar na auditoria/serviços sem bloquear na UI de #550.


## Implementação no servidor
- O mapa mantém referências para lugares e ocorrências de morte canônicos. `world_places` tem listagem universal, `notes` guarda anotações fora da ficção, `files` guarda arquivos e `death_occurrences` registra a morte confirmada. Nenhum desses registros modela um marcador independente com posição, arquivo e descoberta por personagem.
- As rotas `GET/POST /api/campaigns/:campaignId/mapa/marcadores` e `PATCH /api/campaigns/:campaignId/mapa/marcadores/:marcadorId` atendem ao Mestre. A visibilidade padrão é privada e alterações de descoberta ficam na auditoria administrativa.
- A projeção N-MAPA-2 devolve marcadores publicados e os descobertos pelo observador autorizado. Se a pista estiver associada a um lugar, ele precisa fazer parte do alcance projetado. Arquivo, vínculos internos e listas de destinatários não aparecem na projeção do jogador.
- O pacote de campanha inclui marcadores e destinatários para importação e restauração. Suítes de build do servidor e de HTTP do editor cobrem os fluxos de permissão, projeção, escopo, paginação, arquivo e importação.
- A interface de gestão e as camadas alternáveis no cliente continuam pendentes, incluindo a camada de rotas dependente de #554.
