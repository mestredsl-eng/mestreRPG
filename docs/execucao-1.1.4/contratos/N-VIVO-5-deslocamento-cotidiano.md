# Contrato — N-VIVO-5: deslocamento cotidiano de NPCs

Target release: v1.1.4  
Refs #522, #286, #551, #554, #561

## Lacuna confirmada
A simulação já escolhe ações de necessidades e sono, e o grafo NAV já é usado para o deslocamento ao trabalho (#561). A implementação atual não completa o deslocamento geral até residência/serviços necessários para executar essas ações. O código deve ser auditado no HEAD atualizado antes de qualquer mudança para evitar duplicar viagem já existente.

## Objetivo
Permitir que NPCs cheguem fisicamente a uma residência ou serviço elegível para cumprir necessidades e compromissos cotidianos, usando o grafo canônico e o relógio do mundo.

## Reuso obrigatório
- `npc-simulacao.ts`, `npc-trabalho.ts`, `buscarCaminhoNaTx` e validação de caminho de #554/#561.
- `currentPlaceId`, `residencePropertyId`, lugares, saneamento, inventário e necessidades já existentes.
- orçamento/keyset de N-VIVO-1 e ações NEC-F1 de #551.
- relógio, pausa, auditoria, snapshot, export/import e restore atuais.

## Escopo
1. Mapear ações que já exigem deslocamento: residência/sono, alimentação, hidratação, sanitário e outros serviços existentes.
2. Resolver destino usando vínculos canônicos da campanha; nunca inferir rota por pixels, hierarquia territorial ou vizinhança perceptiva.
3. Planejar e persistir uma viagem idempotente, aresta a aresta, com revalidação de rota, origem/destino, NPC e acesso.
4. Executar a ação de destino somente após chegada física validada.
5. Cancelar/pausar viagens em rota arquivada, destino indisponível, personagem morto/arquivado, vínculo removido ou campanha pausada.
6. Respeitar orçamento de simulação e não bloquear o tick por falha isolada.

## Não fazer
- Não duplicar o mecanismo de viagem ao trabalho da #561.
- Não teleportar nem creditar consumo/sono/serviço antes da chegada.
- Não criar mapa, agenda, inventário, necessidade ou transporte paralelo.
- Não criar pagamento nem alterar folha/ledger nesta frente.

## Aceite
- Testes para rota válida, rota inexistente, bloqueio durante trajeto, destino arquivado, vínculo removido, pausa, morte, retry e chegada.
- Sono só é registrado na residência; consumo só ocorre no destino/condição elegível; sem serviço, registrar impossibilidade sem inventar recurso.
- Orçamento e round-robin permanecem limitados; nenhum NPC atravessa campanha.
- Export/import/snapshot/restore preservam ou limpam estado transitório conforme o padrão canônico.
- Build, suítes N-VIVO/NAV/NEC e CI verde no SHA exato; FILHO, INTER e TG homologam.

## Dependências
#551, #554 e #561 integradas. Se a auditoria mostrar que um caso já está coberto, documentar e excluir esse caso do diff.

Estado inicial: contrato de execução; ainda sem implementação funcional.