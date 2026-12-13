# Contrato — N-XP-1: sugestão de XP para desafios Boss/MVP

Target release: v1.1.4  
Refs #522, #286

## Objetivo
Calcular uma recompensa sugerida pelo sistema para desafios Boss/MVP, mas só conceder XP após confirmação explícita do Mestre, usando a progressão e o ledger atuais.

## Reuso obrigatório
Progressão XP, ledger/histórico, encontros e iniciativa C1, cadeia C2–C4, tier NPC, personagens, participação/ações persistidas e permissões do Mestre.

## Escopo
1. Auditar os eventos de encontro/combate e as ações persistidas para definir contribuição legítima, não mera presença.
2. Produzir uma proposta explicável por participante: motivo, contribuição reconhecida, faixa/valor sugerido, desafio e estado pendente.
3. Apresentar a proposta ao Mestre para aprovar, ajustar ou rejeitar; nenhuma concessão é automática.
4. Na aprovação, lançar XP pelo serviço canônico de progressão e ledger; operação transacional, auditável e idempotente.
5. Identificar a recompensa por encontro/desafio/participante para impedir replay e duplicação.
6. Aplicar controles anti-farm: reaparecimento repetido, alternância de personagens da mesma conta, dano combinado entre aliados, participação artificial, último golpe isolado e encontros sem risco real.
7. Não premiar personagem morto/inelegível quando regras existentes vedarem a progressão; preservar histórico e justificar rejeições.

## Limites
Não criar XP/moeda paralelos, nem conceder só por presença ou último golpe. Não inventar tabela numérica: derivar sugestão do sistema de XP atual e de contrato TG, deixando parâmetros sem fonte formal bloqueados para adjudicação. O Mestre conserva a decisão final.

## Aceite
- Propostas para Boss e MVP com trilha de cálculo.
- Sem alteração de XP antes da confirmação; rejeitar/editar não altera saldo.
- Aprovação repetida/replay não duplica lançamento.
- Testes de participação, múltiplos personagens/contas, farm, encontro repetido e isolamento de campanha.
- Builds e regressões de XP/combate verdes; FILHO/INTER/TG aprovam.

Dependência: N-TIER-1 define as categorias; pode adiantar a auditoria dos serviços de XP.

Estado inicial: contrato, sem implementação funcional.