# Contrato — POL-4: consequências sociais e memória de segurança pública

Target release: v1.1.4  
Refs #522, #286, #553

## Objetivo
Propagar consequências de ocorrências e respostas policiais para personagens/NPCs que as perceberam legitimamente: notícias, medo, reputação, retaliação, confiança ou mudança de rotina.

## Reuso obrigatório
Eventos civis, timeline, publicações da Internet diegética, memória NPC, relações, percepção #543, sigilo #558 e simulação orçamentada.

## Auditoria de reuso — 2026-12-15

- `civil_registry_events.memoria_evidencia` é declarado pelo emissor no momento do evento (`participacao` ou `exposicao_publica`). Valor NULL em evento legado não autoriza fabricar memória retroativa.
- `campaign_timeline` é projeção de fonte, com `statusCanonico` e `visibilidade`; não deve virar fonte de verdade nem receber fatos inferidos de `audit_logs`.
- `npc_memoria` já registra campanha, NPC, fonte, canal (`presenciou|participou|informado|investigou`), confiança, aquisição e invalidação; a chave única impede duplicar memória do mesmo NPC sobre a mesma fonte.
- `internet_publicacoes` já distingue natureza editorial (`fato|reportagem|comunicado|opiniao|rumor|correcao`), status e visibilidade. Reusar esses valores para separar fato confirmado, relato, suspeita e versão contestada; não publicar denúncia recebida como crime confirmado.
- Na auditoria do schema não foi identificada tabela dedicada para reputação, medo ou relações sociais. Antes de alterar qualquer estado desse tipo, o implementador deve apontar o serviço/campo canônico e a regra aprovada; ausência de fonte significa bloqueio, não novo contador ou modificador.

**Consequência:** memória individual e notícia editorial podem avançar com as fontes existentes. Medo, reputação, confiança, retaliação e mudança de rotina permanecem fora da implementação até existir regra e serviço canônico identificados. Sem backfill de eventos legados com evidência ausente.

## Escopo
1. Derivar consequências de estados persistidos da ocorrência/resposta, não de rumores não confirmados.
2. Definir quem viu, ouviu, recebeu ou leu cada informação; registrar fonte e confiança no modelo de memória existente.
3. Permitir que notícia/publicação distingua fato confirmado, relato, suspeita e versão contestada.
4. Atualizar medo, confiança, reputação ou relações somente por mecanismos existentes e regras formalizadas; parâmetro sem regra aprovada fica bloqueado.
5. Permitir retaliação ou mudança de rotina apenas quando NPC/facção tiver motivo, recursos e conhecimento legítimo.
6. Manter projeção por personagem e canal; sem divulgação global automática.

## Limites
Não transformar todo registro policial em notícia pública; não revelar identidade protegida; não criar sistema paralelo de reputação ou memória; não inventar modificadores mecânicos.

## Aceite
- Dois NPCs com percepções diferentes recebem memórias diferentes.
- Denúncia recebida não é anunciada como crime confirmado.
- Segredos e dados protegidos não aparecem em busca, notícia ou mapa.
- Eventos e efeitos são idempotentes, auditáveis e persistem em export/import/restore.
- Testes de escopo, confiança, retaliação, segredo e reprocessamento; CI e homologações completas.

Dependências: POL-3 e N-SOCIAL-1/#553. Estado inicial: contrato, sem consequências sociais autônomas.