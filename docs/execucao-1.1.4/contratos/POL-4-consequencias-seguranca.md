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
- `npc_memoria` já registra campanha, NPC, fonte, canal (`presenciou|participou|informado|investigou`), confiança, aquisição e invalidação. A chave única é `(campaign_id, character_id, fonte_tipo, fonte_id)`: uma memória por NPC e fonte, sem dimensão de canal.
- `internet_publicacoes` já distingue natureza editorial (`fato|reportagem|comunicado|opiniao|rumor|correcao`), status e visibilidade. Reusar esses valores para separar fato confirmado, relato, suspeita e versão contestada; não publicar denúncia recebida como crime confirmado.
- Na auditoria do schema não foi identificada tabela dedicada para reputação, medo ou relações sociais. Antes de alterar qualquer estado desse tipo, o implementador deve apontar o serviço/campo canônico e a regra aprovada; ausência de fonte significa bloqueio, não novo contador ou modificador.

**Consequência:** memória individual e notícia editorial podem avançar com as fontes existentes. Medo, reputação, confiança, retaliação e mudança de rotina permanecem fora da implementação até existir regra e serviço canônico identificados. Sem backfill de eventos legados com evidência ausente.

## Aquisição de conhecimento e proveniência

- **Presenciou:** exige presença plausível do NPC no local e intervalo do evento, com percepção compatível; estar na mesma campanha ou no mapa não basta.
- **Participou:** exige vínculo explícito com o evento/ocorrência. Não inferir participação a partir de cargo, emprego, facção ou parentesco.
- **Informado:** exige uma fonte identificável que conheça o fato e um canal de comunicação possível; o destinatário recebe o nível de certeza que a fonte pode transmitir, não uma confirmação superior.
- **Investigou:** nesta fatia, somente fontes públicas ou já acessíveis ao NPC por mecanismo canônico existente podem gerar memória. O helper atual recusa fontes `restrita`/`privada`; investigação de fonte protegida permanece bloqueada até existir autorização individual auditável. Nunca equivale a consultar o estado global do Mestre ou tabelas internas.
- **Leu:** exige publicação visível ao personagem no canal e momento corretos. O modelo atual não tem canal `leu`: a leitura é persistida como `informado`, com a fonte editorial e seus metadados preservando que a aquisição ocorreu por leitura. Não criar um novo canal sem migration e atualização do modelo.
- **Confiança e contradição:** confiança deve refletir origem, canal, qualidade e confirmação independente. Repetição da mesma fonte/cópia não é confirmação independente e não eleva rumor a fato.
- **Correções:** correção/desmentido deve vincular `corrige_publicacao_id` e processar a relação apenas para NPCs que adquiriram a publicação corrigida. A memória original permanece na trilha e recebe invalidação (`desatualizadoEm`) explícita e idempotente; a correção é uma nova fonte/memória quando efetivamente lida. NPC que nunca adquiriu a publicação original não recebe invalidação retroativa. Se o serviço atual não suportar essa transição, ela permanece bloqueada até implementação própria, sem atualização ad hoc.
- **Privacidade:** toda aquisição e projeção são por personagem e observador; identidade protegida, fonte sigilosa e dados policiais não podem vazar por timeline, feed, notificação, Socket.IO, exportação ou auditoria comum.
- **Replay/restore:** fonte e destinatário formam a chave idempotente, em conformidade com o índice existente. A primeira aquisição comprovada fixa o canal da memória; aquisição posterior da mesma fonte por outro canal não cria segunda linha nem eleva confiança por repetição. Fonte realmente distinta (por exemplo, publicação de correção com ID próprio) gera registro próprio. Restore não duplica nem preenche lacunas históricas.

## Escopo
1. Derivar consequências de estados persistidos da ocorrência/resposta, não de rumores não confirmados.
2. Definir quem viu, ouviu, recebeu ou leu cada informação; registrar fonte e confiança no modelo existente. Uma única linha por NPC/fonte; leitura usa canal `informado` com proveniência editorial.
3. Permitir que notícia/publicação distingua fato confirmado, relato, suspeita e versão contestada.
4. Atualizar medo, confiança, reputação ou relações somente por mecanismos existentes e regras formalizadas; parâmetro sem regra aprovada fica bloqueado. Fontes privadas/restritas não geram memória nesta fatia sem ACL individual explícita.
5. Permitir retaliação ou mudança de rotina apenas quando NPC/facção tiver motivo, recursos e conhecimento legítimo.
6. Manter projeção por personagem e canal; sem divulgação global automática.

## Limites
Não transformar todo registro policial em notícia pública; não revelar identidade protegida; não criar sistema paralelo de reputação ou memória; não inventar modificadores mecânicos.

## Aceite
- NPC presente, participante, informado e investigador só recebem memória quando a aquisição correspondente está comprovada; leitor é persistido como `informado` com fonte editorial. Investigador não supera o bloqueio atual de fontes privadas/restritas.
- Dois NPCs com percepções, fontes ou permissões diferentes recebem memórias e níveis de confiança distintos.
- Denúncia recebida, rumor ou relato não é anunciado como crime confirmado; cópias da mesma fonte não elevam confiança como confirmação independente.
- Correção/desmentido referencia a fonte anterior, invalida somente a memória de quem adquiriu a publicação corrigida e preserva a trilha; quem nunca a adquiriu não recebe efeito retroativo.
- Segredos e dados protegidos não aparecem em REST, busca, notícia, mapa, feed, notificação, Socket.IO ou exportação para observador sem acesso.
- Eventos e efeitos são idempotentes, auditáveis e persistem em export/import/restore sem backfill inventado.
- Testes de canal, tempo/local, proveniência, confiança, contradição, retaliação, segredo, replay e restauração; CI e homologações completas.

Dependências: POL-3 e N-SOCIAL-1/#553. Estado inicial: contrato, sem consequências sociais autônomas.