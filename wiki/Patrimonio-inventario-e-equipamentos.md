# Patrimônio, inventário e equipamentos

O patrimônio reúne recursos e itens do personagem, conforme as regras da campanha. O sistema documenta inventário, equipamentos, veículos, contas, finanças fictícias, compra/venda e transferências.

## Permissões granulares

O Mestre pode controlar separadamente ações como adicionar/remover itens, editar equipamentos, editar veículos, criar contas, realizar compra/venda e transferir valores por PIX fictício. As permissões são verificadas no backend.

## Finanças fictícias

O sistema financeiro do personagem utiliza registros de saldo inicial, entradas e saídas, com saldo calculado. Não há integração com pagamentos reais. O sistema de compras das lojas é uma operação interna de jogo.

## Inventário e cálculos

Campos semânticos de item podem calcular peso, espaço e valor por linha e apresentar resumo geral. Há validações para valores não negativos e munição atual não superior à máxima, conforme o README.

## Lojas

O projeto documenta lojas por campanha, ofertas, estoque, caixas e gestores. Compra e venda verificam saldo, preço, quantidade, estoque, item equipado e permissões no servidor.

## Cuidados

- Confirme as permissões da campanha antes de editar.
- Não confunda dinheiro fictício com transação financeira real.
- Não invente peso, preço ou efeito mecânico quando o item não tiver esses dados cadastrados.

## Fontes

- [README](https://github.com/mestredsl-eng/mestreRPG/blob/main/README.md)
- [Matriz profissão/equipamento](https://github.com/mestredsl-eng/mestreRPG/blob/main/docs/MATRIZ-PROFISSAO-EQUIPAMENTO.md)