# Finanças, tributos e bancos

A economia da campanha utiliza registros financeiros e lançamentos contábeis. O changelog da versão 1.1.3 registra tesouraria pública, tributos, despesas, orçamento, bancos e empréstimos.

## Ledger financeiro

O histórico registra que movimentações fiscais são lançadas no ledger financeiro existente (`money_transactions`), evitando um ledger paralelo para o erário. As operações precisam preservar a coerência entre transação, contas e território.

## Tributos e erário

O módulo fiscal inclui arrecadação, cobranças, despesas e orçamento por território. Cargos e competências determinam quem pode arrecadar ou gastar. Há revalidações dentro da transação e regras de estorno.

## Bancos e empréstimos

O domínio bancário registra empréstimos com principal, juros por período e parcelas processadas pelo relógio de mundo. Inadimplência pode alterar o estado do empréstimo e gerar evento civil restrito. O histórico também registra bloqueio de autoempréstimo.

## Dinheiro fictício

Esses registros pertencem à economia do mundo da campanha. Não representam contas bancárias reais, crédito real, cobrança externa ou pagamentos a terceiros.

## Fonte

[Changelog — fiscal público e bancos](https://github.com/mestredsl-eng/mestreRPG/blob/main/CHANGELOG.md)
