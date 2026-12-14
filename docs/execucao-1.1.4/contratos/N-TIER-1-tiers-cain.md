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

## Implementação publicada nesta branch — classificação geral
- `servidor/src/lib/npc-tier.ts`: `__npcTier` com enum comum/Boss/MVP/DEUS; ausência/valor inválido resolve como comum. É metadata reservada independente de `nivel_detalhe`, natureza ou controlador; não há migration.
- `servidor/src/lib/npc-tier-service.ts`: transição Mestre-only em transação; valida NPC não arquivado, exige motivo, no-op idempotente, persiste no data e grava audit_logs + evento civil restrito `npc.tier`.
- `PATCH /npc/:npcId/tier` em `servidor/src/routes/npc-lotes.ts`: único endpoint de alteração, somente Mestre.
- `npc-lotes.ts`: todo NPC gerado automaticamente nasce `comum`; nenhum lote gera Boss/MVP/DEUS.
- `npc-detalhe.ts`: tier aparece no DTO em propriedade top-level e marcador `__npcTier` é removido do data público inclusive nível atuante.
- `diretorio.ts`: tier só aparece em NPCs que já atendem o gate independente `__npcDiretorio.visivel`.
- Não foram criados modificadores de HP, dano, atributos ou espécies para Boss/MVP/DEUS. O tier é classificação, não regra automática de combate.
- `servidor/testes/npc-tier.test.ts` e `teste-npc-lotes.mjs` cobrem enum, default, independência de natureza/detalhe/HP, autorização, auditoria, idempotência e projeção pública.

## Dependências ainda não entregues
- Cain não foi criado. A existência/posição de Cain e o singleton por campanha dependem da linhagem/geração/caixão da #557 e do sigilo/conhecimento individual da #558.
- Bônus +2 de Cain e HP máximo estritamente superior a 500 não foram aplicados; pertencem ao fluxo especial de Cain depois de #557/#558. Nenhum NPC DEUS é gerado automaticamente.
- A ocultação global de Cain em mapas, diretório, listas, Internet, autocomplete e sockets ainda depende do fluxo de identidade/descoberta autorizado; não basta ocultar no detalhe. A implementação futura precisa setar ambos os marcadores `__npcVisivel=false` e `__npcDiretorio.visivel=false` e provar todos os canais laterais, além dos gates de #558.
- A PR permanece Draft até CI e revisão adversarial no mesmo SHA.

