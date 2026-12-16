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

## Execução limitada e determinística

- **Relógio do mundo:** prazo, progresso e tentativa só avançam nos ticks/eventos canônicos da campanha. Não usar timer de parede, cron ou worker paralelo para executar ações durante pausa.
- **Planejamento não é execução:** uma decisão/agenda guarda intenção e justificativa; a ação só é confirmada após revalidar, no mesmo instante transacional, conhecimento, pré-condições, acesso, caminho, capacidade e recursos.
- **Orçamento atômico:** reservar/consumir recursos e registrar o resultado no mesmo limite transacional. Falha ou cancelamento não pode deixar débito parcial, recurso negativo ou ação sem evento correspondente.
- **Idempotência:** cada tentativa tem chave estável por campanha, agenda e sequência/versão. Reentrega de evento, retry, replay ou restauração não repete custo, dano, transferência ou consequência.
- **Pausa e restore:** pausa congela prazo e progresso; retomar continua do estado salvo sem executar ações atrasadas em lote. Restauração invalida trabalho pendente de gerações anteriores.
- **Limites de autonomia:** budget/keyset, horizonte de planejamento e tentativas por tick são finitos. Pré-condição ausente gera bloqueio explícito, não loop de retry nem criação automática de recurso.
- **Conhecimento e privacidade:** decisão usa somente memória e evidências acessíveis ao agente; justificativa, alvo, aliança ou traição não pode vazar por log, evento, mapa, feed ou projeção a personagem sem permissão.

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
- Dois grupos com objetivos diferentes reagem de modo distinto ao mesmo evento conforme conhecimento individual disponível.
- Agenda pausa com o mundo; retomada não executa catch-up retroativo e replaneja somente após evento/tick real.
- Ação revalida pré-condições e recursos imediatamente antes do commit; falta de requisito gera bloqueio sem efeito parcial.
- Budget/keyset, horizonte e tentativas por tick são finitos; retry/replay não duplica efeitos nem consumo.
- Restore invalida tarefas anteriores e mantém sequência/idempotência das agendas.
- Intenção, justificativa, aliança e traição não vazam para observadores sem conhecimento/permissão.
- Testes de alianças, dissidência, traição, orçamento, falta de recurso, tick/pausa, sigilo, replay, concorrência e restore.
- CI e homologações FILHO/INTER/TG.

Dependências: SOC-1 e N-VIVO-4 (#561). Estado inicial: contrato, sem agenda autônoma funcional.