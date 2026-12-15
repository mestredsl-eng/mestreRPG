# Contrato — SOC-2: agendas e objetivos autônomos de NPCs/facções

Target release: v1.1.4  
Refs #522, #286, #542, #553, #561

## Objetivo
Fazer NPCs e facções perseguirem objetivos de curto/longo prazo, disputarem influência, formarem alianças, divergirem e eventualmente traírem, mantendo coerência com recursos e conhecimento.

## Reuso obrigatório
SOC-1, motor N-VIVO orçamentado, NPC memória, relações, empresas/empregos, lugares/caminhos NAV, Internet diegética e eventos existentes.

## Auditoria de reuso — 2026-12-15

- `npc_simulacao`/N-VIVO mantém atividade cotidiana orçamentada (necessidades, repouso, trabalho e deslocamento). O estado `__simulacao` não contém objetivo, prioridade, prazo, progresso ou bloqueio de agenda; não transformar o motivo da rotina em objetivo estratégico.
- `npc_pautas` é fluxo editorial: pauta ligada a evento civil e personagem, com estados de apuração/publicação. Todas as rotas são Mestre-only e o próprio contrato do serviço diz que NPC não se autoatribui pauta. Não reutilizar pauta jornalística como agenda autônoma.
- `npc_memoria` guarda conhecimento individual por fonte/canal/confiança; não representa relação, aliança, rivalidade ou mandato de facção.
- `companies`, `company_managers`, `employments` e `org_members` fornecem organização, emprego e cargos existentes, mas não uma agenda secreta nem ACL de conhecimento por função.
- Na auditoria do schema não foi identificada tabela relacional dedicada para alianças/rivalidades/reputação. Antes de criar efeitos, identificar serviço/campo canônico; ausência de regra significa bloqueio.

**Conclusão:** o motor N-VIVO pode fornecer orçamento e execução de ações já autorizadas; memória pode fornecer o que cada NPC sabe; SOC-1 precisa definir facções e conhecimento. Nenhum desses componentes, nem `npc_pautas`, já implementa objetivos estratégicos autônomos. Esta PR permanece contrato/auditoria até existir ruling para agenda, alianças e consequências.

## Escopo
1. Definir estrutura mínima de agenda no estado canônico do NPC/facção, com objetivo, prioridade, prazo de mundo, pré-condições, progresso, bloqueios e origem da decisão.
2. Selecionar somente ações possíveis dentro do orçamento e dos recursos; sem executar agenda retroativa após pausa.
3. Replanejar após mudanças relevantes: perda de recurso, morte, descoberta, denúncia, mudança política ou bloqueio de rota.
4. Permitir objetivos conflitantes entre facções, dissidência, traição e alianças conforme personalidade/mandatos.
5. Usar somente informações que o NPC/facção conhece; decisões não consultam a visão global do Mestre.
6. Registrar resultado, falha, custo e consequências em eventos/memória apropriados.

## Limites
Não deixar a autonomia reescrever ou encerrar o eixo central da campanha; o Mestre pode definir limites/vetos. Não permitir recursos, membros, dinheiro ou conhecimento inventados; não executar ações sem custo/capacidade/precondição.

## Aceite
- Dois grupos com objetivos diferentes reagem de modo distinto ao mesmo evento conforme conhecimento.
- Agenda pausa com o mundo e replaneja em evento real.
- Budget/keyset limita NPCs e operações; retry não duplica efeitos.
- Testes de alianças, dissidência, traição, falta de recurso, sigilo e restore.
- CI e homologações FILHO/INTER/TG.

Dependências: SOC-1 e N-VIVO-4 (#561). Estado inicial: contrato, sem agenda autônoma funcional.