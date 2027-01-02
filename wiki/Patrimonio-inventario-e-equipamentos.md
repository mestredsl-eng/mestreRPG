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

## Operações do inventário

Na área **Patrimônio**, as listas podem ser pesquisadas e filtradas por categoria. O cadastro de item permite escolher uma referência do Acervo ou usar **Cadastro livre** quando não houver uma referência canônica disponível. Antes de adicionar um item vinculado ao Acervo, a tela verifica disponibilidade e requisitos.

A lista mostra quantidade, categoria, peso e local quando esses dados existem. As ações disponíveis dependem das permissões da campanha: adicionar, editar quantidade, equipar, transferir, vender, estornar uma compra ou remover. O backend revalida cada operação; não confunda botão oculto com segurança suficiente.

## Transferir, comprar e vender

Para transferir um item, abra **Transferir**, busque o personagem de destino e confirme. Para compra/venda em loja, a operação financeira é interna à campanha e depende de saldo, preço, quantidade, estoque, estado do item e permissões. Um item equipado pode ser bloqueado para venda; item sem valor cadastrado não pode receber cotação automática pela loja. Os recibos pertencem ao histórico da operação.

## Contas e valores

O financeiro do personagem registra saldo inicial, entradas e saídas; o saldo atual é calculado a partir desses lançamentos. Transferências e PIX são fictícios e não movimentam dinheiro real. Se uma ação não aparecer, confira as permissões granulares configuradas em **Regras**. Consulte [Internet diegética](https://github.com/mestredsl-eng/mestreRPG/wiki/Internet-diegetica), [Finanças, tributos e bancos](https://github.com/mestredsl-eng/mestreRPG/wiki/Financas-tributos-e-bancos) e [Regras, atributos e testes](https://github.com/mestredsl-eng/mestreRPG/wiki/Regras-atributos-e-testes).

## Fontes

- [README](https://github.com/mestredsl-eng/mestreRPG/blob/main/README.md)
- [Matriz profissão/equipamento](https://github.com/mestredsl-eng/mestreRPG/blob/main/docs/MATRIZ-PROFISSAO-EQUIPAMENTO.md)