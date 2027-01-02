# Finanças, tributos e bancos

A economia da campanha utiliza registros financeiros e lançamentos contábeis. O domínio fiscal e bancário da versão 1.1.3 reutiliza o ledger `money_transactions`; não existe um ledger paralelo para o erário.

## Ledger financeiro e erário

O erário pertence ao território. O Mestre configura competências e pode criar orçamentos por território. Tributos geram cobranças vinculadas ao pagador e ao erário; despesas movimentam valores a partir da dotação disponível. As transições previstas incluem arrecadar, cancelar e estornar. O estorno de despesa libera a dotação correspondente.

A competência para arrecadar ou gastar é revalidada dentro da transação. A coerência entre território, conta e pernas da movimentação é verificada pelo servidor. Conta de erário inexistente, ambígua ou incoerente pode bloquear a operação; o preflight de migração também interrompe atualização quando encontra titularidade fiscal inválida.

## Empréstimos bancários

O banco é uma empresa marcada como banco ou uma entidade explicitamente configurada pelo Mestre. O mutuário é uma empresa ou personagem e precisa de conta do tipo banco na campanha. A concessão debita a instituição e credita o mutuário na mesma transação. Parcelas e juros são processados em ciclos mensais do relógio de mundo; o empréstimo pode ficar quitado ou vencido. O Mestre pode quitar, perdoar ou aplicar override nos casos permitidos. Autoempréstimo é bloqueado.

## Conferência antes de movimentar valores

1. Confirme campanha, território, competência e conta do erário.
2. Confira pagador, valor e finalidade da cobrança ou despesa.
3. Para empréstimos, valide banco, mutuário e conta bancária de destino.
4. Após a operação, confira o extrato e o status do registro.

Esses valores pertencem à economia fictícia da campanha; não representam conta real, crédito real ou pagamento a terceiros.

Páginas relacionadas: [Empresas, trabalho e folha](https://github.com/mestredsl-eng/mestreRPG/wiki/Empresas-trabalho-e-folha), [Imóveis, zoneamento e licenças](https://github.com/mestredsl-eng/mestreRPG/wiki/Imoveis-zoneamento-e-licencas) e [Relógio de mundo e ciclos](https://github.com/mestredsl-eng/mestreRPG/wiki/Relogio-de-mundo-e-ciclos).

## Fonte

[Changelog — fiscal público e bancos](https://github.com/mestredsl-eng/mestreRPG/blob/main/CHANGELOG.md)
