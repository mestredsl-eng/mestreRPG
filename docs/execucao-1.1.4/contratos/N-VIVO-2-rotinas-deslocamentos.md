# Contrato de execução — feat(npc): N-VIVO-2 — rotinas, ações e deslocamentos dos habitantes

Este arquivo abre a frente de trabalho e fixa os limites de domínio. **Não é implementação funcional nem autorização para inventar regras.** O agente implementador deve atualizar este contrato somente quando a auditoria de código confirmar necessidade, mantendo os critérios de aceite e acrescentando evidências de testes.

Transformar a infraestrutura orçamentada N-VIVO-1 em ciclos reais de atividade NPC: rotina, escolha de ações válidas e deslocamento entre lugares.

## Reuso obrigatório
- Estender `npc-simulacao.ts` e o avanço temporal canônico; retirar a ação `ocioso` apenas para ações que tenham serviço real disponível.
- Reutilizar personagens, `currentPlaceId`, `worldPlaces`, deslocamentos NAV, relógio, permissões e eventos existentes.
- A posição visual do mapa não é localização real; proximidade em pixels não cria rota nem conectividade.
- Resultados passam pelos mesmos serviços autoritativos usados por humanos; nunca alterar ficha por decisão livre da IA.

## Escopo desta PR
1. Definir conjunto pequeno e explícito de ações NPC implementáveis no estado atual.
2. Selecionar ações deterministicamente a partir de rotina, profissão, local e contexto conhecido pelo NPC.
3. Movimentar usando conectividade e regras NAV existentes; registrar motivo quando não houver rota/local elegível.
4. Preservar budget, cursor, idempotência por `mundoMs`, isolamento por campanha e pausa/freeze sem catch-up.
5. Gravar resultado auditável e erro por NPC sem abortar o avanço do relógio.

## Fora de escopo
Internet social (N-SOCIAL-1), economia bilateral nova, combate autônomo e IA irrestrita. Não criar scheduler paralelo ou segunda localização.

## Aceite
- Dois ticks idênticos não repetem a mesma ação.
- NPC sem local, morto, inativo ou fora da campanha não executa ação.
- Rota visual sem aresta lógica não permite deslocamento.
- Pausa, campanha congelada ou servidor desligado não avança NPC.
- Testes de orçamento/escala com lote de NPCs, falha isolada, retry, viagem e projeção de jogador.

**Responsáveis por função:** PAI implementa; FILHO homologa; INTER audita conhecimento/permissões/idempotência; TG valida contrato; GerExec integra somente com CI verde no SHA exato.
