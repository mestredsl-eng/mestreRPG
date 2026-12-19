# Contrato ECONOMIA-1 — estabelecimentos, comércio e economia autônoma

**Release:** v1.1.4  
**Tipo:** contrato funcional/documental; não declara implementação concluída.

## Objetivo

Definir uma economia persistente que conecte NPCs, estabelecimentos, fornecedores, estoques, empregos, propriedades, serviços públicos, transporte e sistema financeiro, com movimentações rastreáveis.

## 1. Estabelecimentos e estoque

- Cada estabelecimento possui estoque próprio de produtos, insumos e materiais, conforme sua atividade.
- Lojas compram mercadorias de fornecedores e repõem estoque por entregas rastreáveis.
- Preços podem variar conforme oferta, procura, região, disponibilidade e custos.
- Restaurantes compram ingredientes, preparam refeições e atendem clientes; consumo reduz estoque e gera receita.
- Postos controlam estoque de combustíveis e abastecem veículos.
- Oficinas controlam peças, materiais, serviços, pagamentos e manutenção de veículos.
- Mercados e lojas podem reduzir operações ou fechar temporariamente por falta de estoque, funcionários, energia ou outros recursos.
- Falta de combustível, energia, água ou mercadorias deve produzir consequências coerentes nos negócios afetados.

## 2. Empresas, trabalho e propriedades

- Estabelecimentos pagam aluguel, impostos, energia, água, salários e fornecedores.
- Empresas podem ter lucro ou prejuízo, acumular dívidas, buscar crédito, reduzir atividade ou falir.
- Empresas contratam e demitem NPCs conforme demanda, recursos e regras de trabalho.
- Jogadores podem abrir empresas, lojas, restaurantes e outros negócios.
- Jogadores podem comprar, vender e administrar propriedades comerciais, respeitando titularidade, permissões, contratos e registros.
- NPCs recebem salários e gastam conforme necessidades, renda, preferências e situação pessoal.

## 3. Finanças pessoais e instituições

- NPCs podem economizar, investir, pedir empréstimos e ficar endividados.
- Bancos oferecem contas, transferências, empréstimos e financiamentos.
- Caixas eletrônicos permitem saques e operações compatíveis com o serviço bancário.
- Operações devem validar saldo, limites, taxas, juros, vencimentos, garantias e estado da conta.
- Dívidas e contratos devem manter credor, devedor, principal, encargos, vencimentos, pagamentos e inadimplência.
- Não criar dinheiro, crédito ou patrimônio sem lançamento contábil correspondente e auditável.

## 4. Fornecimento e logística

- Fornecedores mantêm catálogo, capacidade, preços, estoque e condições comerciais.
- Pedidos de reposição geram entregas com origem, destino, carga, veículo, responsável e estado.
- Entregas usam veículos e rotas existentes no mapa, respeitando vias, sentidos, distância, trânsito, bloqueios e disponibilidade.
- Atrasos, perdas, falta de combustível e interrupções podem afetar estoques e operações.
- Reprocessamento de pedidos/entregas não pode duplicar mercadorias ou pagamentos.

## 5.1. Invariantes do livro financeiro

- Toda movimentação de valor deve ser lançada no ledger existente como operação contábil vinculada à campanha, moeda, origem, contraparte e evento de domínio que a motivou.
- Lançamentos devem ser balanceados por moeda e por operação: débitos e créditos correspondentes fecham; transferência entre contas não cria nem destrói valor. Receita, despesa, imposto, salário, compra, saque, juros e estorno usam categorias explícitas.
- A gravação do lançamento e a alteração do saldo/projeção, estoque, pedido ou contrato relacionado devem ocorrer atomicamente. Falha em qualquer parte reverte a operação inteira.
- Cada evento de origem possui chave de idempotência estável e única no escopo da campanha. Repetir ou recuperar o mesmo evento devolve o resultado original sem duplicar lançamento, saldo, estoque ou pagamento.
- Lançamentos confirmados são imutáveis. Correções, cancelamentos e devoluções geram lançamentos compensatórios referenciando a operação original; não editar nem apagar histórico financeiro.
- Saldo bancário, dinheiro físico em posse de NPC/jogador e numerário disponível em caixa/ATM são ativos distintos. Saque e depósito transferem valor entre contas/caixa e dinheiro físico, com disponibilidade e conciliação explícitas.
- Contas e ativos financeiros têm titular canônico (jogador, NPC, empresa, órgão ou instituição), campanha e permissões. Acesso administrativo do Mestre deve registrar autor, motivo e valores anteriores/posteriores; jogador não movimenta conta de NPC/empresa sem autorização válida.
- Débito concorrente deve validar saldo, limite e reserva dentro da mesma transação. Saldo negativo só existe por crédito/limite contratado e registrado; nunca por corrida entre operações.
- Juros, taxas, tarifas e tributos guardam base de cálculo, percentual/valor configurado, período, arredondamento, vigência e regra aplicada no momento do lançamento. Mudança de parâmetro não recalcula silenciosamente operações passadas.

## 6. Tributos e serviços públicos

- Empresas e NPCs pagam tributos e taxas conforme regras configuradas.
- Receitas tributárias devem financiar órgãos e serviços públicos por meio de lançamentos rastreáveis.
- Orçamentos públicos, arrecadação, despesas e déficits devem ser consultáveis pelo Mestre.
- Não presumir alíquotas, valores legais ou regras fiscais reais sem configuração e fonte definida para a campanha.

## 7. Simulação persistente e equilíbrio

- A economia continua evoluindo sem jogadores conectados.
- Salários, compras, consumo, reposição, contas, impostos, juros e entregas devem ocorrer por eventos/agendas persistentes.
- Processamento deve ser idempotente: reiniciar, repetir ou recuperar tarefas não duplica lançamentos.
- A simulação deve escalar sem exigir atualização individual de cada entidade a cada frame; usar eventos, agendas e processamento por relevância sem interromper a continuidade econômica.
- O Mestre deve poder auditar e ajustar parâmetros econômicos, com histórico de intervenções.

## 8. Critérios de aceite

1. Estabelecimentos diferentes mantêm estoques independentes e persistentes.
2. Pedido a fornecedor reduz estoque do fornecedor, cria entrega e repõe estoque do destinatário uma única vez.
3. Alterações de oferta, procura, região e disponibilidade influenciam preços segundo regras configuráveis e reproduzíveis.
4. Estabelecimento registra receitas e despesas de aluguel, tributos, utilidades, salários e fornecedores.
5. Demonstrativos permitem verificar lucro, prejuízo, dívidas e falência.
6. NPC recebe salário e realiza despesas sem duplicação de pagamento ou consumo.
7. Poupança, investimento, empréstimo, transferência, saque e financiamento atualizam saldos e contratos de forma consistente.
8. Saldo insuficiente, limites e inadimplência são tratados sem criar saldo negativo indevido ou dinheiro fictício.
9. Jogador autorizado consegue abrir e administrar negócio e propriedade comercial com titularidade registrada.
10. Contratação e demissão atualizam vínculo, jornada, folha e custos empresariais.
11. Entrega utiliza veículo/rota válida e reflete bloqueios, atrasos e combustível.
12. Falta de insumo, energia, água ou combustível afeta operações dependentes.
13. Restaurante, posto e oficina executam seus ciclos específicos de estoque, atendimento e cobrança.
14. Tributos arrecadados são conciliáveis com orçamento e despesas de serviços públicos.
15. Cada operação financeira é balanceada por moeda, campanha e titularidade; transferências e estornos preservam o valor total.
16. Repetir um evento financeiro não duplica lançamentos, saldos, estoque ou contratos; falha parcial reverte a operação inteira.
17. Saldo bancário, numerário físico e caixa de ATM são conciliáveis, e saques/depósitos transferem valor sem criação ou perda.
18. Débitos concorrentes respeitam saldo/limites contratados; histórico confirmado só recebe correção compensatória.
19. Economia avança em período sem jogadores e preserva estado após reinício.
20. Reprocessamento de eventos, salários, tributos, pedidos e entregas não duplica efeitos.
21. Testes de integração usam SQLite temporário/descartável e nunca alteram a base real da campanha.
22. Cobertura inclui API, persistência, concorrência, recuperação e navegador; CI verde não substitui revisão do diff e dos critérios.

## 9. Dependências e limites

Auditar e reutilizar ledger/economia, inventário, comércio, empresas, empregos, propriedades, bancos, transporte, veículos, mapa/NAV, serviços públicos e NPCs/N-VIVO. Não criar sistemas paralelos nem duplicar lançamentos. Parâmetros econômicos e fiscais devem ser configuráveis e auditáveis; não presumir regras fora do escopo definido para a campanha.

Esta PR é um contrato de requisitos, não uma declaração de implementação. Manter Draft até implementação, revisão independente e homologação integral.
