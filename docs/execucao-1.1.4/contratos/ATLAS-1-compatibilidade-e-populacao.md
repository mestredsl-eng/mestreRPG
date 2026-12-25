# Contrato de integração — Atlas da campanha e população cartográfica

Estado: primeira fatia implementada nesta branch; CI aprovada no HEAD `a76b64c` em 24/12/2026. A medição sintética de escala foi concluída em 25/12/2026; o índice de produção permanece como follow-up após reconciliação da fila de migrations e validação com dados reais.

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

## Medição de escala — projeção de ocupantes (25/12/2026)

A consulta medida reproduz o padrão de `GET /lugares?projecao=mapa&incluirOcupantes=true`: filtro por campanha, `current_place_id IN (...)`, status aprovado/reaberto (valores vinculados pelo Drizzle), cursor `id > ?`, ordenação por `id` e limite de página.

**Metodologia:** SQLite local, tabela sintética compatível com as colunas consultadas, 500.000 personagens, campanha-alvo com 10% das linhas, 10.000 lugares possíveis, 75% dos personagens com lugar atual, 200 lugares por página (2% do universo), limite 201 e 45 repetições por posição de cursor (20%, 50% e 80%). Os tempos abaixo são medianas em milissegundos; a comparação também verificou igualdade dos registros retornados entre as variantes. Não são dados nem latências de produção.

| Índice | Cursor 20% | Cursor 50% | Cursor 80% | Plano observado |
|---|---:|---:|---:|---|
| Atual: `characters_campaign_idx(campaign_id)` | 204,311 | 229,148 | 168,697 | Varredura pela PK `id > ?`; filtros aplicados depois |
| `(campaign_id, id)` | 28,311 | 23,127 | 14,644 | Busca por campanha e cursor |
| `(campaign_id, current_place_id, id)` | 1,205 | 0,956 | 0,523 | Busca por campanha/lugar/cursor + ordenação temporária |
| Mesmo composto, parcial `WHERE current_place_id IS NOT NULL` | 1,188 | 0,954 | 0,542 | Mesmo plano; índice menor |

No conjunto medido, o índice composto parcial ocupou aproximadamente 24,4 MB, contra 31,0 MB do composto completo (redução de 21,3%), sem diferença material de latência. A condição parcial é segura para este predicado: `current_place_id IN (...)` não pode selecionar linhas nulas. A condição parcial por status **não** foi adotada: como o Drizzle gera `status IN (?, ?)`, o SQLite não prova que os parâmetros satisfazem o predicado literal do índice parcial e não o escolheu.

A seletividade da página importa. Em um cenário separado com 200 de 250 lugares (80% de cobertura), o otimizador preferiu a PK e não usou o composto, evitando ordenar um conjunto amplo. Não foi observada regressão nesse cenário. O ganho principal é para páginas esparsas, que hoje fazem o custo crescer com a população da campanha.

**Índice candidato para migration futura:**

```sql
CREATE INDEX characters_atlas_occupants_idx
  ON characters(campaign_id, current_place_id, id)
  WHERE current_place_id IS NOT NULL;
```

Este é um candidato, não uma migration aprovada. Antes de reservá-la, confirmar a numeração e os snapshots da fila global, reproduzir `EXPLAIN QUERY PLAN` com uma cópia representativa de banco real e medir após `ANALYZE`. Não adicionar um índice condicionado por status sem revalidar o SQL parametrizado.

A migration foi deliberadamente adiada: as PRs abertas #610/#611, #625–#629 e #635/#636 ainda disputam/reorganizam números e snapshots entre `0106` e `0113`. O `0117` citado anteriormente continua provisório. Esta pendência é otimização pós-PR, não falha funcional ou de autorização da fatia atual.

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
- Build TypeScript dos workspaces e CI completa foram aprovados no HEAD `a76b64c` (run 5536, todos os quatro jobs verdes). A revisão externa formal e a homologação com dados reais de escala ainda não estão concluídas.
