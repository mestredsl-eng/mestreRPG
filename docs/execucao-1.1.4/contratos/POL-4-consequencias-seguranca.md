# Contrato — POL-4: consequências sociais e memória de segurança pública

Target release: v1.1.4  
Refs #522, #286, #553

## Objetivo
Propagar consequências de ocorrências e respostas policiais para personagens/NPCs que as perceberam legitimamente: notícias, medo, reputação, retaliação, confiança ou mudança de rotina.

## Reuso obrigatório
Eventos civis, timeline, publicações da Internet diegética, memória NPC, relações, percepção #543, sigilo #558 e simulação orçamentada.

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