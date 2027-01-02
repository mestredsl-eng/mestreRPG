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

## Leitura e avanço do relógio

O relógio de mundo tem um estado próprio: informa o tempo acumulado, se está vivo e a fase temporal calculada no servidor. Esse tempo ficcional não deve ser confundido com a hora do computador ou com a duração real da sessão.

O Mestre pode avançar para o próximo dia ou informar um período em horas/dias. O comando exige um identificador e a duração deve ser maior que zero e não ultrapassar o teto de 30 dias por avanço. Períodos vazios ou acima do teto são rejeitados. Repetir um comando idempotente não deve processar o mesmo avanço duas vezes.

## O que pode ocorrer em um avanço

No avanço do mundo, o backend materializa ciclos temporais de vários domínios, incluindo obrigações da folha, ordens de produção, reservas, corridas e chamados de emergência. Outros módulos usam o mesmo relógio para vencimentos, mandatos, audiências, eleições, cursos, empréstimos e progressão de pena. A transição é feita no servidor; abrir uma tela não deve ser interpretado como avançar o tempo.

## Antes de saltos longos

1. Confira a data/tempo atual do mundo.
2. Revise compromissos e obrigações que vencem no período.
3. Faça um snapshot da campanha antes de um salto importante.
4. Avance em períodos menores quando quiser observar efeitos intermediários.
5. Após o avanço, confira os módulos que receberam transições.

Nem todos os tempos de cada domínio são iguais: períodos de folha podem ser de 7, 15 ou 30 dias de mundo; a duração de cursos, reservas, corridas e empréstimos vem da configuração ou do registro específico. Consulte [Empresas, trabalho e folha](https://github.com/mestredsl-eng/mestreRPG/wiki/Empresas-trabalho-e-folha), [Finanças, tributos e bancos](https://github.com/mestredsl-eng/mestreRPG/wiki/Financas-tributos-e-bancos) e [Diário, arquivos e histórico](https://github.com/mestredsl-eng/mestreRPG/wiki/Diario-arquivos-e-historico).

## Fonte

[Changelog](https://github.com/mestredsl-eng/mestreRPG/blob/main/CHANGELOG.md)
