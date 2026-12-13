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

## Limites
Não transformar denúncia em condenação; não garantir coleta, confissão, perseguição ou prisão; não revelar segredos sem descoberta; não criar protocolo médico, penal ou arma inexistente.

## Aceite
- Resposta só começa após chegada NAV validada.
- Evidência tem origem, responsável, horário e vínculo com ocorrência; retry não duplica.
- Testemunhas podem negar, errar, fugir ou ter conhecimento parcial.
- Tentativas podem falhar por rota, recursos, risco, evidência ou resistência.
- Testes de autorização, cadeia de custódia, campanha, sigilo, idempotência e integração com combate/justiça; CI e pareceres aprovados.

Dependência: POL-2. Estado inicial: contrato, sem rotina de resposta policial autônoma.