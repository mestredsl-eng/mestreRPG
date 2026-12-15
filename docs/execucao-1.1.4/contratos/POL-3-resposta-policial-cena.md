# Contrato — POL-3: resposta policial e investigação de cena

Target release: v1.1.4  
Refs #522, #286, #554, #559, #562

## Objetivo
Após chegada válida de uma equipe, permitir resposta situacional: socorro, proteção do local, entrevistas, preservação/coleta de evidências e tentativas de perseguição/detenção, com possibilidade de falha.

## Reuso obrigatório
C-V2/emergencias, NAV, lugares e pistas #555, NPC/memória, evidências/ocorrências existentes, combate C1–C4, justiça/prisional e logs/auditoria.

## Escopo
1. Materializar chegada da equipe e criar estado de resposta ligado à ocorrência original.
2. Avaliar segurança da cena, vítimas, testemunhas, riscos e recursos disponíveis.
3. Permitir socorro e proteção/isolamento de área quando o serviço já existir; auditar cada transição.
4. Coletar evidências somente por ação e acesso válidos, preservando cadeia de custódia e fonte.
5. Entrevistar testemunhas respeitando vontade, memória, medo, conhecimento e privacidade.
6. Perseguir/tentar deter suspeito somente com identificação e evidência legítimas, jurisdição e capacidade. Resultado não é garantido.
7. Integrar confronto ao motor de combate/justiça atual quando necessário, sem criar prisão ou combate paralelo.

## Auditoria de evidências — 2026-12-15

- `map_markers` já representa pistas/evidências no mapa, com visibilidade Mestre/descoberta/pública e lista de personagens que descobriram. Os vínculos com lugar e ocorrência de morte são fracos; o marcador é uma anotação/projeção espacial, não um registro de custódia.
- O marcador não possui coletor, instante de coleta, posse atual, transferência, lacre, integridade ou histórico de cadeia de custódia. Não tratar a existência de um marcador `tipo="evidencia"` como prova de que a polícia coletou ou preservou um item.
- `civil_registry_events` é trilha institucional append-only; `campaign_timeline` é projeção de fontes; `npc_memoria` é conhecimento individual. Nenhum deles, isoladamente, implementa cadeia de custódia física.
- Ações de entrevista, observação e descoberta precisam continuar respeitando o conhecimento por personagem; memória NPC não autoriza divulgar a informação a toda a campanha.

**Gate antes de coleta física:** definir no contrato a origem, responsável, instante de coleta, local, estado e transferências de custódia. Reutilizar os marcadores para localização/descoberta e os eventos/auditoria para trilha quando couber; só propor novo registro de custódia se a auditoria demonstrar que esses domínios não conseguem representar o ciclo sem sobrescrever histórico.

## Limites
Não transformar denúncia em condenação; não garantir coleta, confissão, perseguição ou prisão; não revelar segredos sem descoberta; não criar protocolo médico, penal ou arma inexistente.

## Aceite
- Resposta só começa após chegada NAV validada.
- Evidência tem origem, responsável, horário e vínculo com ocorrência; retry não duplica.
- Testemunhas podem negar, errar, fugir ou ter conhecimento parcial.
- Tentativas podem falhar por rota, recursos, risco, evidência ou resistência.
- Testes de autorização, cadeia de custódia, campanha, sigilo, idempotência e integração com combate/justiça; CI e pareceres aprovados.

Dependência: POL-2. Estado inicial: contrato, sem rotina de resposta policial autônoma.