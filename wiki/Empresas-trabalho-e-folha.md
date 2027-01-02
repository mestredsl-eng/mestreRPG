# Empresas, trabalho e folha

O domínio econômico e civil inclui empresas, vínculos de emprego, lojas, estoque, receitas e obrigações de pagamento. A versão 1.1.3 registra compra de insumos e estoque por empresa, vagas, empregos, fluxo de atendente, produção e folha privada.

## Empresas e gestores

A empresa é uma entidade econômica da campanha. Gestores autorizados podem administrar operações da empresa sem receber, por isso, papel de Mestre da campanha. As permissões são vinculadas à campanha e à empresa e são revalidadas pelo servidor.

Empresas podem aparecer como titulares de veículos, imóveis, estoque, lojas e contas financeiras conforme os vínculos cadastrados. A existência de uma empresa não cria automaticamente endereço, loja, licença, funcionários ou saldo.

## Lojas, ofertas e caixas

As lojas são separadas por campanha e possuem gestores, ofertas e contas de caixa próprias. O personagem pode comprar uma oferta disponível ou vender itens elegíveis de seu inventário para a loja.

Antes de confirmar, confira se a loja está aberta, se a oferta continua ativa, a quantidade disponível, o preço, a conta selecionada e o saldo. O servidor revalida preço, estoque, quantidade, titularidade do item e permissões; se a oferta mudou, a interface pode pedir confirmação novamente. Um item equipado ou sem valor cadastrado pode não estar disponível para venda.

As operações produzem recibos e mantêm a relação com inventário e histórico financeiro. São transações fictícias da campanha: não há integração com pagamentos reais.

## Estoque e compra de insumos

A empresa pode comprar insumos e manter estoque conforme os modelos de item e operações disponíveis. A movimentação precisa preservar procedência, quantidade e vínculo com a empresa. Não altere o banco diretamente para acrescentar estoque: use as operações autorizadas de patrimônio/comércio.

O estoque pode servir de insumo para receitas de produção. A validação da disponibilidade e o consumo acontecem no servidor; uma ordem não deve consumir parcialmente os insumos quando a operação falha.

## Receitas e produção

O catálogo de receitas pode representar operações rurais, industriais e artesanais. O Mestre cria e mantém receitas com itens de entrada, itens de saída, tempo de mundo e, quando aplicável, perícia, GD e faixa de rendimento.

Uma ordem pode ser executada por personagem ou empresa elegível. O vínculo da receita a uma empresa restringe quem pode executá-la. A ordem registra o executor, local, insumos consumidos e destino previsto do produto. O relógio de mundo controla o término.

O executor NPC está fora do escopo da fatia de produção documentada e é recusado pela rota atual. Não presuma que todo trabalhador NPC opere receitas automaticamente. Veja [Utilidades, reservas e produção](https://github.com/mestredsl-eng/mestreRPG/wiki/Utilidades-reservas-e-producao) para regras de insumo, cancelamento, resultado e estados da ordem.

## Vagas e candidaturas

Na área **Trabalho**, a lista **Vagas abertas** pode ser filtrada por categoria profissional e é paginada. O jogador candidata um personagem aprovado a uma vaga aberta; candidaturas próprias aparecem em **Minhas candidaturas** com status, data e eventual motivo. Uma candidatura pendente pode ser retirada enquanto a vaga continuar aberta.

Gestores de empresa e Mestre veem **Vagas das empresas que gestiono**. Em **Nova vaga**, informe cargo, categoria, descrição, salário opcional e periodicidade. Quando houver salário, a periodicidade é obrigatória. A empresa pode editar, fechar ou cancelar a vaga e aceitar ou recusar candidaturas pendentes; o motivo da recusa é opcional. A decisão é processada no servidor, não apenas na interface.

## Folha de pagamento

A consulta de folha é self-scope: o empregado consulta sua própria folha. Obrigações são geradas de forma lazy e também no avanço do relógio de mundo, em ciclos de 7, 15 ou 30 dias de mundo completos. O pagamento é atômico e prefere a conta do empregado quando há uma única conta PIX elegível.

Se houver ambiguidade de conta, a liquidação pode ser bloqueada; contas internas do tipo banco não entram na contagem de contas PIX. Desligamento pode gerar cálculo proporcional do período. A folha de outra pessoa não fica aberta ao empregado sem autorização.

## Utilidades e licenças

Uma empresa pode ser responsável por utilidades territoriais quando o registro indica essa gestão, e pode ser consumidora de cobrança de utilidade quando possui loja ou imóvel elegível no território. A cobrança recorrente depende de tributo ativo associado à utilidade e conta pagadora válida. Consulte [Utilidades, reservas e produção](https://github.com/mestredsl-eng/mestreRPG/wiki/Utilidades-reservas-e-producao) e [Finanças, tributos e bancos](https://github.com/mestredsl-eng/mestreRPG/wiki/Financas-tributos-e-bancos).

Operações comerciais e de produção podem ser bloqueadas por exigência de licença vigente e pelas regras de zoneamento territorial. Consulte [Imóveis, zoneamento e licenças](https://github.com/mestredsl-eng/mestreRPG/wiki/Imoveis-zoneamento-e-licencas) antes de abrir ou operar um estabelecimento.

## Limites e erros comuns

- **Sem personagem aprovado:** não há personagem elegível para candidatura.
- **Vaga fechada/cancelada:** não recebe novas candidaturas.
- **Salário preenchido sem periodicidade:** o formulário exige corrigir antes de publicar.
- **Loja fechada ou oferta esgotada:** a operação comercial permanece bloqueada.
- **Saldo/conta incompatível:** revise a conta selecionada e os lançamentos da empresa ou personagem.
- **Produção não inicia:** confira receita ativa, estoque, executor, local, licença e zoneamento.
- **Folha ambígua:** configure uma conta pagadora inequívoca em vez de depender de uma seleção arbitrária.

## Páginas relacionadas

- [Patrimônio, inventário e equipamentos](https://github.com/mestredsl-eng/mestreRPG/wiki/Patrimonio-inventario-e-equipamentos)
- [Finanças, tributos e bancos](https://github.com/mestredsl-eng/mestreRPG/wiki/Financas-tributos-e-bancos)
- [Relógio de mundo e ciclos](https://github.com/mestredsl-eng/mestreRPG/wiki/Relogio-de-mundo-e-ciclos)
- [Imóveis, zoneamento e licenças](https://github.com/mestredsl-eng/mestreRPG/wiki/Imoveis-zoneamento-e-licencas)
- [Utilidades, reservas e produção](https://github.com/mestredsl-eng/mestreRPG/wiki/Utilidades-reservas-e-producao)

## Fonte

[Changelog — comércio, F6, F6d e produção](https://github.com/mestredsl-eng/mestreRPG/blob/main/CHANGELOG.md)
