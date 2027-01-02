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

## Tributos, orçamento e despesas

O erário pertence ao território e utiliza o ledger financeiro existente; não há um ledger paralelo para dinheiro público. O Mestre configura competências e pode criar orçamentos por território. Tributos geram cobranças vinculadas ao pagador e ao erário. As transições disponíveis incluem arrecadar, cancelar e estornar; o estorno de uma despesa libera a dotação correspondente. A competência de arrecadar ou gastar é revalidada dentro da transação para impedir que uma autorização revogada continue válida por uma leitura antiga.

A coerência entre território, conta e pernas da movimentação é validada pelo servidor. Operações com conta de erário inexistente, ambígua ou incoerente podem ser recusadas; o preflight de migração também interrompe a atualização quando encontra titularidade fiscal inválida.

## Empréstimos bancários

O banco é uma empresa marcada como banco ou uma entidade explicitamente configurada pelo Mestre. O mutuário é uma empresa ou personagem e precisa de conta do tipo banco na campanha. A concessão debita a instituição e credita o mutuário na mesma transação. Parcelas e juros são processados em ciclos mensais do relógio de mundo; o empréstimo pode ficar quitado ou vencido. O Mestre pode quitar, perdoar ou aplicar override nos casos permitidos. Autoempréstimo é bloqueado.

## Conferência antes da operação

1. Confirme território, competência e conta do erário.
2. Confira pagador, valor e finalidade da cobrança ou despesa.
3. Para empréstimos, valide banco, mutuário e conta bancária do destino.
4. Após a operação, confira o extrato e o status do registro.

Valores pertencem à economia fictícia da campanha. Consulte [[Empresas, trabalho e folha|Empresas-trabalho-e-folha]], [[Imóveis, zoneamento e licenças|Imoveis-zoneamento-e-licencas]] e [[Relógio de mundo e ciclos|Relogio-de-mundo-e-ciclos]].

## Fonte

[Changelog — fiscal público e bancos](https://github.com/mestredsl-eng/mestreRPG/blob/main/CHANGELOG.md)
