# N-SOCIAL-2 — interações de NPCs na Internet diegética

Target release: v1.1.4
Refs #522, #286, #553

## Entrega funcional inicial

- O tick N-VIVO executa no máximo uma resposta por NPC a cada 24 horas de mundo.
- A resposta só usa notícia da campanha que aquele NPC leu e cuja memória individual continua vigente.
- O gate de Internet (competência, regras e dispositivo real) é revalidado dentro da transação.
- A notícia precisa continuar publicada, pública, vigente e na mesma campanha no momento da resposta.
- A resposta é uma publicação post_perfil, origem npc, com personagemId do autor e natureza opiniao.
- A relação usa responde_publicacao_id; não reutiliza corrige_publicacao_id nem transforma a publicação respondida em fonte factual.
- Idempotência por campanha, NPC e publicação respondida; autoria não cria conta, sessão ou credencial humana.
- O texto inicial usa modelos cautelosos que não afirmam fatos novos nem reproduzem o conteúdo da notícia.

## Limites desta fatia

- A geração é determinística e genérica; ainda não personaliza linguagem por personalidade, profissão ou agenda do NPC.
- Só responde a notícias de visibilidade campanha, não a conteúdo de contatos ou publicações privadas.
- Não chama Internet real nem serviço externo de geração.
- Não publica segredo sobrenatural ou conteúdo que o NPC não leu.
- Pausa, conclusão ou arquivamento não publicam: o executor exige campanha em andamento.

## Reuso e arquitetura

- Leitura e memória individuais de npc-internet.ts e npc-memoria.ts.
- Gate existente gateInternetDoNpcNaTx.
- Motor N-VIVO orçamentado e savepoint por NPC.
- Publicações e auditoria existentes.
- Migration 0104 depende da 0103 de POL-1 (#562), já integrada em main.
