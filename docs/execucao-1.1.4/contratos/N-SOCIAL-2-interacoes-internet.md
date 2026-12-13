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