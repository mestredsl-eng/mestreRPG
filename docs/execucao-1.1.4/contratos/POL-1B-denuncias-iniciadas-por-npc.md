# Contrato — POL-1B: denúncia iniciada por NPC

Target release: v1.1.4  
Refs #522, #286, #551, #553, #562

## Objetivo
Permitir que NPCs que presenciem, sofram ou descubram legitimamente uma ocorrência acionem os canais civis existentes. Denúncia é relato/conhecimento do NPC, não fato comprovado.

## Reuso obrigatório
- Serviço `registrarDenunciaNaTx` e domínio de denúncias da #562, após integração em main.
- `entidadesVisiveisNaTx`, memória do NPC, NPC simulado/orçamentado e lugares.
- Dispositivo, gate de comunicação, 911 diegético e serviço de emergência já existentes.
- `requestId`, auditoria, timeline e visibilidade por personagem.

## Escopo
1. Identificar ocorrências observadas por NPC por percepção ou testemunho válido, sem varrer eventos secretos globais.
2. Decidir se o NPC consegue e deseja denunciar, considerando gravidade percebida, medo, confiança, ferimento, risco de retaliação, disponibilidade de telefone/canal e acesso presencial já representado.
3. Chamar `registrarDenunciaNaTx` com origem NPC e payload derivado apenas do conhecimento efetivo do denunciante.
4. Preservar anonimato/proteção de identidade e registrar fonte/conhecimento sem transformar suspeita em fato.
5. Aplicar intervalo/anti-flood e orçamento da simulação; replay não duplica denúncia.
6. Não criar denúncia quando o NPC não presenciou nem descobriu legitimamente a ocorrência.

## Limites
Não despachar policiais nesta fatia (POL-2). Não criar canal de denúncia paralelo. Não usar conhecimento do Mestre ou feed não percebido como conhecimento do NPC.

## Aceite
- NPC testemunha e denuncia; NPC sem percepção/conhecimento não denuncia.
- Sem telefone/canal ou sob impedimento, comportamento coerente e estado explicável.
- Idempotência, anti-flood, anonimato, privacidade e campaign-scope preservados.
- Testes com dois NPCs em alcances distintos, segredo sobrenatural, medo/retaliação e replay.
- Regressões #562/N-VIVO/N-MAPA verdes; pareceres FILHO/INTER/TG.

Dependência: integrar #562 antes de implementar. Estado inicial: contrato, sem automação de denúncia por NPC.