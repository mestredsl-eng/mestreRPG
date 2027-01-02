# Relógio de mundo e ciclos automáticos

O relógio de mundo fornece a referência temporal para processos da simulação que não devem depender de alguém abrir uma tela específica. O changelog registra diversas operações vinculadas a `fim_mundo_ms`, ticks ou ciclos de tempo de mundo.

## Exemplos de processos registrados

- Mandatos de órgãos públicos com início e fim no tempo de mundo.
- Geração e liquidação de obrigações de folha.
- Cobranças recorrentes de utilidades.
- Reservas e agendamentos de recursos.
- Ordens de produção.
- Ciclo de vida de corridas e fretes.
- Processamento de empréstimos e parcelas.
- Encerramento de lives e expiração de conteúdo por TTL.
- Audiências, decisões, eleições, cursos e progressão de pena.

## Tempo real versus tempo do mundo

O horário real do computador e o relógio ficcional da campanha são conceitos diferentes. A documentação de cada domínio deve informar qual relógio governa a operação. Não converta durações de mundo em horas reais sem consultar a configuração e a implementação correspondente.

## Integridade

Operações acionadas pelo relógio devem ser idempotentes ou protegidas contra processamento duplicado. Atrasos ou reinícios do servidor precisam ser tratados conforme o contrato de cada domínio.

## Fonte

[Changelog](https://github.com/mestredsl-eng/mestreRPG/blob/main/CHANGELOG.md)
