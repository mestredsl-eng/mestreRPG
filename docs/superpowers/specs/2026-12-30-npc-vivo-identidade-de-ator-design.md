# Design — identidade de ator para autonomia NPC

**PR:** #657 — feat(npc-vivo): autonomia integral da população  
**Estado:** decisão técnica para implementação incremental; não declara código ou testes concluídos.

## Intenção

Permitir que NPCs executem compras e outras operações de domínio sem representar um NPC como usuário humano. Toda ação deve ter ator real, campanha, contraparte, chave idempotente e trilha de auditoria. A implementação deve reutilizar ledger, inventário, ofertas, pedidos, contratos e transações existentes.

## Estado atual observado

- O checkout de comércio está em `servidor/src/routes/comercio.ts` e combina autorização HTTP, leitura de personagem, validação de loja/ofertas, saldo, ledger, estoque, inventário e pedido na mesma transação.
- `shop_orders` possui comprador por personagem ou empresa e registra `created_by` como referência de usuário; a idempotência existente usa campanha, criador, direção e requestId.
- `financial_accounts` distingue titularidade de personagem, empresa e loja. O dinheiro de NPC deve ser debitado de uma conta canônica do personagem.
- O simulador NPC já roda no heartbeat, com orçamento, cursor e savepoints. O domínio de comércio não deve criar timer paralelo nem chamar rotas HTTP internas.

## Abordagens consideradas

1. **Usuário técnico/sentinela para NPC:** rejeitada. Cria identidade humana fictícia, confunde autorização e auditoria e pode colidir com o escopo de idempotência existente.
2. **Tabela paralela de pedidos NPC:** rejeitada. Duplica pedidos, reconciliação, estoque, inventário e ledger, criando dois caminhos de compra incompatíveis.
3. **Ator explícito no pedido e serviço de domínio compartilhado:** escolhida. Adiciona identidade de ator tipada (usuário, personagem ou empresa) à operação, preserva `created_by` somente como autor humano quando existir e extrai a transação de compra para um serviço reutilizável por rota e simulador.

## Decisão

- Introduzir no pedido um par canônico `actor_kind` + `actor_id`, com valores restritos e validação de titularidade dentro da transação.
- Manter `created_by` como atribuição humana opcional; não preencher com ID de NPC, conta sintética ou usuário administrador.
- Criar unicidade de idempotência por campanha + ator + direção + requestId. Preservar a compatibilidade de pedidos legados e sua leitura.
- Extrair a compra para serviço interno transacional. A rota HTTP continua responsável por autenticação e autorização humana; o simulador chama o serviço com ator NPC validado.
- Dentro da transação, revalidar campanha, status do NPC, loja aberta, oferta ativa/válida, estoque, moeda, saldo, titularidade da conta e limites de compra.
- Débito da conta do NPC, crédito do caixa da loja, baixa de oferta, criação de inventário e pedido devem ser atômicos. Falha em qualquer etapa reverte tudo.
- Gerar requestId determinístico por campanha, NPC, necessidade e ciclo de mundo. Retry devolve o pedido original sem duplicar saldo, estoque ou inventário.
- Compra autônoma só ocorre em lojas existentes e habilitadas, com ofertas existentes e acessíveis; sem saldo ou estoque, registrar bloqueio e tentar alternativa elegível.
- O atendente NPC permanece separado do comprador NPC. A opção de atendimento da loja não concede autorização para gastar dinheiro nem altera titularidade.

## Não objetivos

- Não criar dinheiro, crédito, conta, estoque, loja, oferta, produto ou fornecedor fictício.
- Não permitir que NPC contorne moeda, limites, horário, capacidade, disponibilidade, ACL ou regras da campanha.
- Não implementar aluguel, agenda civil ou abastecimento dentro do módulo de checkout.
- Não fazer merge ou retirar a PR de Draft antes de testes e revisão.

## Testes de aceite

1. NPC com conta válida compra oferta existente: pedido, duas pernas balanceadas de ledger, saldo, estoque e inventário são atualizados na mesma transação.
2. Repetir o mesmo requestId retorna replay sem duplicação.
3. Mesmo requestId com fingerprint divergente retorna conflito.
4. Dois NPCs podem usar requestIds iguais sem colisão entre atores.
5. Saldo insuficiente, moeda divergente, oferta vencida/inativa, loja fechada ou estoque insuficiente não deixam efeitos parciais.
6. Falha injetada após cada etapa transacional reverte integralmente pedido, ledger, saldo, estoque e inventário.
7. NPC morto, arquivado, fora da campanha ou sem conta própria não compra.
8. Rota humana existente preserva autorização, resposta, auditoria e comportamento de replay.
9. Testes usam SQLite descartável e incluem concorrência de duas compras sobre o mesmo estoque.

## Sequência de implementação

1. Escrever testes de regressão e novos testes de ator/idempotência.
2. Adicionar migration e schema para ator explícito, preservando dados legados.
3. Extrair serviço transacional compartilhado do checkout.
4. Adaptar rota humana sem alterar suas regras de autorização.
5. Integrar compra NPC ao simulador, com orçamento e cursor existentes.
6. Rodar typecheck, migrations, testes de comércio e suíte completa; revisar diff e logs.
