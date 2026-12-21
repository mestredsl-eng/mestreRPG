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


## Ampliação integral — contabilidade, cadeia produtiva e economia de agentes

A economia precisa fechar matematicamente: todo dinheiro recebido tem origem, todo pagamento tem destino, todo item movimentado tem origem/destino e toda obrigação possui estado. Não basta apresentar preços e saldos em telas.

### A. Moeda, carteira, contas e ledger

- Reutilizar a moeda, carteira, contas, inventário e ledger canônicos existentes. Não criar saldo paralelo em JSON, NPC wallet alternativo ou transação fora do ledger.
- Distinguir dinheiro físico, conta bancária, crédito, dívida, valor reservado, valor pendente e valor bloqueado quando a regra/campanha suportar.
- Toda transação registra identificador idempotente, campanha, origem, destino, valor, moeda, tipo, motivo, data de mundo, executor, contraparte e referências patrimoniais.
- Transferências bilaterais precisam ser atômicas; ou todas as pernas são confirmadas ou nenhuma é aplicada.
- Estorno é lançamento compensatório rastreável, nunca remoção silenciosa do histórico original.
- Impedir saldo negativo exceto quando houver crédito/cheque especial autorizado e limite configurado.
- Registrar tarifas, comissões, juros, multas e descontos como lançamentos explícitos.
- Relatórios devem reconciliar saldo inicial + entradas − saídas = saldo final; qualquer diferença é erro bloqueante.

### B. Orçamento pessoal e comportamento financeiro de NPC

- NPC possui renda prevista/realizada, saldo disponível, reservas, despesas fixas/variáveis, dependentes, dívidas, metas e histórico financeiro.
- Despesas podem incluir moradia, condomínio, água, energia, telefone, internet, alimentação, transporte, saúde, educação, impostos, lazer e manutenção.
- Gasto respeita dinheiro disponível, obrigação, prioridade, prazo, crédito permitido e consequência configurada. Não comprar sem saldo ou crédito válido.
- NPC pode economizar, planejar compras, adiar despesas, trocar fornecedor, buscar emprego, pedir empréstimo ou renegociar dívidas.
- Prioridades variam por personalidade, saúde, família, urgência, renda e contexto. Uma necessidade essencial não deve gerar consumo ilimitado ou teletransporte a serviço.
- Inadimplência produz aviso, multa/juros contratados, negociação, restrição ou consequência legal somente após prazos e regras válidos.
- Transferência salarial, benefício, comissão ou pagamento por tarefa ocorre uma vez por competência/serviço, mesmo com retry e reinicialização.

### C. Estabelecimentos e operação cotidiana

- Cada estabelecimento possui proprietário/operador, tipo, licença/estado, endereço, horário, capacidade, instalações, equipe escalada, estoque, fornecedores, contas, preços, contratos e resultado operacional.
- Estados possíveis: planejado, em implantação, aberto, funcionamento reduzido, temporariamente fechado, interditado, falido, vendido, abandonado ou arquivado.
- Atendimento ao público depende de horário, funcionários presentes, equipamento, energia, água, internet quando necessária, estoque e segurança.
- Estabelecimento pode aceitar pedido, produzir/preparar, entregar, receber pagamento, devolver, cancelar e registrar reclamação.
- Estoque mantém produto/material, unidade, quantidade disponível, reservado, comprometido, em trânsito, danificado, vencido e ponto de reposição.
- Venda reserva quantidade; confirmação baixa o estoque; cancelamento libera reserva; entrega transfere posse. Tudo em transação idempotente.
- Produtos podem ter lote, validade, origem, custo, preço, condição, restrição, localização de armazenagem e histórico.
- Perda, roubo, quebra, vencimento, contaminação e devolução são eventos distintos de venda.

### D. Compras, fornecedores e cadeia de abastecimento

- Fornecedores possuem cadastro, catálogo, preços, capacidade, localização, horário, contratos, confiabilidade, prazo e histórico.
- Estabelecimento calcula necessidade de reposição por demanda, estoque mínimo, capacidade, prazo de entrega e orçamento.
- Ordem de compra tem fornecedor, itens, quantidades, preço, impostos/taxas, prazo, pagamento, endereço de entrega e estado.
- Estados: rascunho, solicitada, aceita, separada, expedida, em trânsito, parcialmente entregue, concluída, atrasada, cancelada ou contestada.
- Transportador/entregador deve existir e possuir veículo, capacidade, escala, autorização, rota NAV e custo disponíveis.
- Mercadoria em trânsito não pode estar simultaneamente disponível no estoque de origem e no destino.
- Falha de fornecedor, bloqueio viário, acidente, ausência de motorista, falta de combustível ou evento climático pode atrasar/impedir entrega, com motivo persistido.
- Entrega parcial atualiza apenas quantidades recebidas; divergência abre ocorrência de conferência, não completa a ordem automaticamente.
- Escassez pode gerar substituição, reajuste, fila, fechamento temporário ou fornecedor alternativo, sem criar mercadoria fictícia.

### E. Preços, procura e mercado

- Preço pode considerar custo de compra/produção, impostos, margem, oferta, procura, estoque, região, concorrência, qualidade, prazo e sazonalidade.
- Fórmula e parâmetros são configuráveis e versionados; o sistema não muda preços arbitrariamente sem registro da causa.
- Preço histórico permite auditar alterações, promoções, inflação de campanha e diferenças regionais.
- NPC compara preço, distância, reputação, qualidade, disponibilidade, horário e meios de pagamento conforme informação acessível.
- Demanda vem de consumo/compra real, necessidades, população, eventos e contexto; não de multiplicador aleatório sem origem.
- Mercados podem sofrer escassez e excesso de oferta. Estoque esgotado impede venda até reposição ou regra alternativa.
- Preços não podem ser alterados retroativamente em transações já concluídas.

### F. Folha de pagamento, contratos e emprego

- Empresa possui folha por competência, contratos, função, salário, benefícios, comissões, horas, faltas, férias/licenças quando aplicáveis, encargos e comprovante.
- Funcionário precisa de vínculo ativo, escala/jornada, presença e elegibilidade. Não pagar duas vezes por ciclo ou por reexecução.
- Empregador precisa ter saldo/limite autorizado para pagar. Falta de fundos registra obrigação pendente, não cria dinheiro.
- Demissão, pedido de desligamento, afastamento, promoção, mudança de cargo e rescisão registram causa, data, valores pendentes e efeitos.
- NPC pode negociar salário, procurar outra vaga, faltar, pedir licença, fazer hora extra se autorizada e abandonar emprego.
- Ferramentas do Mestre podem corrigir folha, vínculo e pagamento com ajuste compensatório auditável.

### G. Bancos, crédito e financiamento

- Bancos e cooperativas possuem agências/unidades, contas, serviços, horários, tarifas, equipe, liquidez e regras de acesso.
- Operações incluem depósito, saque, transferência, pagamento, débito automático, empréstimo, financiamento e renegociação quando implementadas.
- Crédito avalia renda, histórico, dívidas, garantias, risco e limite definido por regra, sem aprovação automática universal.
- Empréstimos registram principal, juros, prazo, parcelas, vencimentos, garantias, amortização, atrasos e quitação.
- Financiamentos de imóveis/veículos vinculam contrato ao ativo e à titularidade; inadimplência segue processo contratual/legal, não remove bem por script arbitrário.
- Caixa eletrônico exige terminal existente, conexão/energia, disponibilidade de dinheiro e autenticação permitida; falhas podem impedir a operação.
- Não expor saldos e transações privadas a outros jogadores ou NPCs sem permissão.

### H. Empresas e propriedade comercial de jogadores

- Jogador pode constituir, adquirir, vender, administrar ou encerrar negócio utilizando personagem e patrimônio canônicos.
- Constituição exige titularidade, capital, imóvel/locação, licenças, atividade permitida e responsáveis quando aplicável.
- Administração permite contratar/demitir, comprar estoque, definir preços, abrir/fechar, gerir fornecedores, pagar contas, investir, contratar empréstimo e consultar demonstrativos.
- Empresa possui separação contábil de seu proprietário; retirada/distribuição de lucro é transação explícita.
- Venda/transferência da empresa preserva contratos, funcionários, estoque, dívidas, ativos e histórico conforme acordo.
- Fraude, roubo, desvio, lavagem fictícia, corrupção e insolvência só ocorrem como ações/registros do mundo com rastreabilidade e integração à justiça; não são ajustes invisíveis.

### I. Setores econômicos específicos

- Restaurantes: compra de ingredientes, estoque por lote, preparo, capacidade de cozinha, equipe, mesas, pedidos, fila, entrega, desperdício, pagamento e higiene.
- Mercados: fornecedores, validade, reposição, caixas, filas, perdas, preço, promoções e capacidade de armazenagem.
- Postos: combustível por tipo, tanque/capacidade, entrega, preço, bomba, pagamento, manutenção e indisponibilidade.
- Oficinas: agendamento, diagnóstico, peças, mão de obra, orçamento, autorização do dono, reparo, teste, pagamento e devolução do veículo.
- Hotéis: quartos, reservas, check-in/out, limpeza, manutenção, hóspedes, tarifas, ocupação e pagamentos.
- Farmácias: estoque de produtos de saúde, exigência de prescrição quando aplicável, validade e controle de venda permitido.
- Lojas/serviços: catálogo, variações, disponibilidade, atendimento, pedido, entrega e política de devolução.

### J. Impostos, contas públicas e serviços

- Tributos e taxas possuem base de cálculo, sujeito passivo, alíquota/valor, período, vencimento, isenção e órgão recebedor configurados.
- O sistema não inventa alíquotas, legislação ou sanções. Parâmetros pertencem à campanha e devem ser auditáveis.
- Receitas públicas podem financiar serviços, equipes e manutenção conforme orçamento e lançamentos do ledger.
- Inadimplência e fiscalização geram notificações e processos conforme regras, sem cobrança duplicada.
- NPCs e empresas podem consultar débitos, comprovantes, vencimentos e histórico autorizado.

### K. Falhas, crise e dinâmica econômica

- Falta de energia, água, internet, combustível, matéria-prima, estoque, funcionários ou transporte reduz capacidade real do negócio.
- Evento de incêndio, enchente, interdição, greve, acidente, roubo ou manutenção altera operação e prejuízo segundo ativos afetados.
- Empresa pode operar em capacidade reduzida, fechar temporariamente, contrair dívida, renegociar, vender ativos ou falir.
- Falência possui estados, credores, ativos, passivos, contratos e resolução; não apaga dívidas nem transfere bens sem processo.
- Recuperação econômica pode envolver novo investimento, fornecedor, contrato, mudança de preço e reabertura.
- A economia evolui quando mundo ativo; pausa/desligamento congela tempo e não aplica rendimento, cobrança ou produção retroativa.

### L. Auditoria, relatórios e critérios adicionais de aceite

1. Cada unidade monetária movimentada pode ser rastreada até origem, destino, tipo e transação.
2. Nenhum saldo pode ser alterado diretamente sem lançamento e trilha de auditoria.
3. Venda, compra, entrega, folha e transferência são idempotentes e atomicamente consistentes.
4. Estoque disponível, reservado, em trânsito e entregue nunca se duplica.
5. Preço e tarifa usados na transação ficam congelados no registro histórico.
6. A falta de saldo, estoque, fornecedor, funcionário ou transporte impede a operação e produz motivo claro.
7. NPC tem orçamento e decisão financeira coerente com renda, necessidades e obrigações.
8. Empresa com prejuízo ou dívida não recebe dinheiro fictício para continuar operando.
9. Bancos/financiamentos aplicam limites e prazos, com privacidade de conta.
10. Setores especializados seguem fluxos próprios, mas reutilizam estoque, ledger, contratos e entrega canônicos.
11. Relatórios fecham matematicamente e podem ser reconciliados com eventos e extratos.
12. Testes cobrem concorrência, retry, crash, estorno, devolução, pagamento parcial, inadimplência, insolvência, restore e ausência de duplicidade.

