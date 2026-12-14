# Contrato — N-TIER-1: tiers NPC comum, Boss, MVP e DEUS; Cain

Target release: v1.1.4  
Refs #522, #286

## Objetivo
Distinguir relevância/ameaça do NPC sem confundir tier com espécie, controlador ou nível de detalhamento. O NPC continua sendo um personagem canônico, usando a mesma ficha, vida, combate, XP, memória, permissões e campanha.

## Reuso obrigatório
- Personagens/NPCs, fábrica e lotes (#497), níveis de detalhe (#514), regras de espécie e atributos.
- HP/dano, progressão XP/ledger, relógio, eventos, sigilo e projeções.
- O nível de detalhe comum/relevante/atuante já existente não é o tier de ameaça; não reutilizar um campo para dois conceitos.

## Escopo
1. Auditar se existe classificação canônica de tier; criar a menor extensão possível somente se a lacuna for comprovada.
2. Definir categorias distintas e ordenadas: comum < Boss < MVP < DEUS. Não usar tier para alterar espécie/controlador.
3. Classificar NPC por regra explícita do Mestre ou mecanismo autorizado; NPC comum gerado em lote permanece no patamar inicial e mais fraco de sua espécie.
4. Impedir geração automática de NPC DEUS e garantir exclusividade de Cain por campanha, sem criar múltiplos Cain acidentais.
5. Configurar Cain como primeira geração Vampira, NPC DEUS, HP máximo estritamente superior a 500 e +2 em todos os testes conforme regra aprovada.
6. Manter identidade, existência e localização de Cain ocultas para todos, inclusive outros NPCs e jogadores, salvo Mestre ou descoberta/revelação autorizada por evidência válida.
7. Aplicar bônus de Cain no resolvedor central de testes, uma única vez, sem duplicar com modificadores de espécie ou de ficha.
8. Preservar histórico/auditoria de mudança de tier, criação, morte e autorização de revelação.

## Limites
Não inventar números para Boss/MVP nem modificadores de gerações Vampiras. Não conceder bônus de combate só por tier, exceto os valores expressos para Cain. Não expor Cain em lista, mapa, notícias, autocomplete, endpoints ou eventos não autorizados.

## Aceite
- Matriz de tiers e espécies, incluindo NPCs comuns, Boss, MVP e DEUS.
- Um Cain por campanha; geração 1; HP >500; +2 nos testes; não pode ser revelado por canal lateral.
- Testes de permissões, geração em lote, progresso, snapshot/export/import/restore e idempotência.
- CI verde, homologação FILHO e auditoria INTER/TG no SHA exato.

Dependências: #558 (sigilo) e #557 (regras de geração/linhagem) devem ser consideradas; pode avançar na auditoria sem duplicar essas frentes.

Estado inicial: contrato de execução, sem implementação funcional.