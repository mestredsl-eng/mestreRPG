# Contrato — N-SOCIAL-2: interações de NPCs na Internet diegética

Target release: v1.1.4  
Refs #522, #286, #553

## Lacuna confirmada
A implementação de #553 lê notícias públicas com orçamento e persiste memória da fonte. O serviço atual não implementa o ciclo completo de resposta/comentário/publicação de NPC como ação social.

## Objetivo
Permitir que NPCs reajam, comentem e publiquem na Internet diegética a partir do que efetivamente conhecem, usando a identidade e os serviços de publicação já existentes.

## Reuso obrigatório
- `npc-internet.ts`, `npc-memoria`, `internetPublicacoes`, publicação, perfis públicos, mensagens e contatos existentes.
- gate de acesso à Internet, competência e posse real do dispositivo.
- ciclo N-VIVO orçamentado, permissões, auditoria, eventos e projeções por personagem.

## Escopo
1. Auditar os fluxos de publicação/comentário existentes e a autoria permitida para NPC; reutilizar serviço tipado, sem simular sessão/credencial humana.
2. Selecionar conteúdo elegível apenas quando o NPC tiver acesso e memória válida da publicação/fonte.
3. Permitir reação, comentário ou nova publicação coerente com a informação conhecida e com o perfil/objetivos do NPC.
4. Persistir fonte, momento de leitura/conhecimento e relação com a resposta; manter idempotência por NPC e evento.
5. Aplicar limites de frequência/orçamento, moderação e visibilidade já configurados na campanha.
6. Não permitir que NPC publique segredo de terceiros, conteúdo privado, informação sobrenatural que não descobriu ou dado fora de sua percepção.
7. Expor ao jogador somente publicações que ele tem autorização para ver; memória interna permanece privada.

## Limites
Não chamar a Internet real; não criar conta/login paralelo; não tratar leitura de notícia como conhecimento de todos os fatos citados; não publicar sem fonte ou como se fosse jogador humano; não permitir que a IA altere saldo, ficha ou resultados diretamente.

## Aceite
- NPC só comenta conteúdo efetivamente lido/recebido e permitido.
- Resposta referencia a fonte e identifica autoria diegética correta.
- Replay não duplica comentário; pausa/congelamento não gera publicação.
- Testes positivos e negativos de sigilo, gate de Internet, autoria, moderação, campanha, orçamento, replay e restore.
- CI verde no SHA exato e pareceres FILHO/INTER/TG.

Estado inicial: contrato de execução; nenhuma publicação autônoma nova foi implementada por esta PR.

## Auditoria de reuso — 2026-12-14

### O que já existe e deve ser reutilizado
- npc-internet.ts consulta somente notícias publicadas com visibilidade de campanha, respeita o gate de competência/dispositivo, guarda cursor e grava npcMemoria por personagem/fonte e momento real da leitura.
- npc-memoria.ts garante dedupe por (campanha, personagem, tipo de fonte, fonteId) e recusa fonte não pública.
- internet-npc.ts fornece publicarComoNpcNaTx: gates de personagem/profissão, exige fonte tipada, registra vínculo de origem, audita, suporta replay por fonteRef e correção editorial acíclica.
- npc-pautas.ts é fluxo editorial com ação explícita do Mestre; não é scheduler de comentários automáticos.
- Gate de Internet para NPC em gate-internet.ts verifica competência, regras e posse real de dispositivo dentro do tick.

### Limitações do schema que impedem reaproveitamento incorreto
- internet_publicacoes tem tipo, autor, origem, natureza, fonteRef, personagemId e corrige_publicacao_id; não há relação reply/comment.
- corrigePublicacaoId é retificação editorial, com validação de aciclicidade. Não deve ser reaproveitado para “responde a”.
- internet_publicacao_fontes proíbe publicação como fonte de outra publicação, explicitamente para impedir rumor → fato. Não relaxar esse contrato para modelar comentário.
- npcMemoria registra fonteTipo='internet_publicacao' para o que aquele NPC efetivamente leu. Uma resposta só pode ser composta quando existir a memória desse NPC sobre o post de origem; leitura do NPC A não autoriza NPC B.

### Modelagem e dependência de migration
- Uma resposta pública deve continuar sendo uma publicação origem='npc' com personagemId do NPC, natureza de opinião/comentário e autoria coerente. A ligação ao post comentado precisa de campo próprio, como responde_publicacao_id, com mesma campanha e validação de visibilidade/estado na transação.
- Não adicionar essa coluna como 0104 antes de #562 disponibilizar 0103 na main. A chain 0103 da #562 é a base da próxima migration; branch #564 está somente em contrato até essa dependência ser integrada. Depois, a migration de resposta será 0104 e terá prevId do snapshot 0103 realmente publicado.
- A fonte que sustenta a resposta deve ser uma memória pública já adquirida pelo mesmo NPC. A referência responde_publicacao_id é contexto/conversa, nunca uma fonte factual nova.
- O executor deve usar chave idempotente estável por (NPC, publicação respondida, tipo de interação/evento) e limites do orçamento do tick. Pausa/congelamento, retirada/expiração do post e perda de acesso do NPC impedem nova publicação.
- Nunca publicar conteúdo privado/restrito, segredos sobrenaturais sem conhecimento legítimo, credenciais ou alegações como fato verificável.

## Estado
Nenhum ciclo automático de comentário foi implementado ainda. A branch foi sincronizada com a main; a execução funcional do vínculo de resposta depende de 0103/0104 e do gate de memória individual.
