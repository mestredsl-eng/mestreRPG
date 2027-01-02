# Plano NPC-VIVO-4 — autonomia integral da população

**Release-alvo:** v1.1.4+  
**Tipo:** plano técnico incremental para implementação; não declara os fluxos abaixo como concluídos.  
**PR:** feat(npc-vivo): autonomia integral da população  
**Estado da branch:** Draft — fase 1, fatias das fases 2–3 e fatias da fase 5 integradas ao heartbeat canônico; build/testes desta revisão ainda não executados; demais critérios ainda não concluídos.

## Objetivo aprovado

Fazer a população NPC sustentar a própria vida dentro das regras e dos sistemas já existentes da campanha, sem depender de comandos rotineiros do Mestre. O Mestre continua podendo observar, configurar, pausar, corrigir e intervir; sua intervenção deixa de ser pré-requisito para cada contratação, compra, jornada, pagamento ou atividade cotidiana.

### Decisões de produto confirmadas

1. **Tempo:** avanço automático enquanto a campanha estiver ativa; o Mestre pode pausar e controlar quando quiser.
2. **Emprego:** autonomia completa. NPC procura vagas e se candidata; empresas operadas por NPCs avaliam e contratam conforme critérios, caixa, vagas e capacidade.
3. **Comércio:** NPC compra alimentos, bebidas, roupas, equipamentos, transporte, produtos e serviços; estabelecimentos compram mercadorias de fornecedores e repõem estoques; empresas NPC administram preços, funcionários, despesas e funcionamento.
4. **Finanças:** folha automática no vencimento se houver caixa disponível. Sem saldo, a obrigação permanece pendente, sem apagar dívida ou criar dinheiro. O NPC prioriza despesas conforme recursos e necessidades.
5. **Moradia, patrimônio e negócios:** nenhum NPC ativo pode permanecer sem solução habitacional: deve procurar, comprar, vender ou alugar casa/apartamento conforme patrimônio, orçamento e regras do mercado; se não puder adquirir ou alugar uma unidade privada, deve receber encaminhamento automático para abrigo/alojamento válido já existente, com acompanhamento até conseguir moradia estável. NPC também pode comprar, vender ou alugar imóveis e negócios quando tiver recursos e houver oferta/contraparte válida. Toda operação usa contratos, estoque de imóveis, registros de propriedade e ledger existentes; não criar dinheiro, imóvel, endereço ou contraparte fictícia. Nenhum NPC ativo apto pode permanecer sem ocupação/renda: deve procurar emprego, candidatar-se e ser contratado; se não houver vaga convencional, recebe uma atividade remunerada alternativa/serviço comunitário ou programa de trabalho garantido configurado no mundo, com remuneração e orçamento reais. Incapacidade temporária (doença, prisão, idade, incapacidade ou emergência) deve gerar estado de afastamento/benefício/apoio válido, sem classificar o NPC como desempregado por falha da simulação.
6. **Vida civil:** relacionamentos, amizades, casamento, famílias, educação, cursos, evolução profissional, lazer, eventos, restaurantes, saúde, doenças, hospitais, tratamentos, bancos, empréstimos, contas, impostos, planejamento financeiro, crimes, investigações, polícia, justiça, acidentes e emergências.

## Auditoria do código-base (branch main em 2026-12-29)

A implementação deve reutilizar os módulos existentes; não criar uma segunda ficha, relógio, ledger, inventário, NAV ou cadastro de estabelecimentos.

| Domínio | Código existente observado | Lacuna que esta entrega precisa fechar |
|---|---|---|
| Tempo de mundo | `servidor/src/lib/relogio-mundo.ts`, `relogio-mundo-tx.ts`, `mundo-vivo.ts`; heartbeat global de 60s em `servidor/src/index.ts` | **Fase 1 implementada na branch:** o heartbeat agora executa o simulador na mesma tx, usando o predicado e o tempo lógico canônicos. CI e cenários de restart/concorrência ainda precisam validar o caminho. |
| Simulação NPC | `servidor/src/lib/npc-simulacao.ts`; cursor keyset, orçamento por campanha, savepoints e telemetria | Ampliar a máquina de decisão e seu acionamento para execução contínua, persistente, reentrante e limitada por orçamento. |
| Necessidades | `servidor/src/lib/necessidades.ts` | Expandir o ciclo cotidiano apenas reutilizando os medidores, itens e regras canônicas existentes. |
| Empregos | `servidor/src/lib/npc-trabalho.ts`, `routes/empresas.ts`, `routes/trabalho.ts`; empresas, vagas, candidaturas e vínculos | **Implementação parcial:** contratação automática opt-in por profissão/cargo, candidatura aceita e vínculo atômicos, reserva conservadora de caixa. Busca persistente inicial e tentativa em outra vaga após candidatura terminal foram implementadas; avaliação mais rica, desligamento e ocupação alternativa continuam pendentes. |
| Jornada e transporte | `servidor/src/lib/npc-transporte.ts`, NAV/caminhos e simulador | Agendar ida, chegada, jornada, saída e retorno; não marcar trabalho antes da chegada nem viajar para estabelecimento fechado. |
| Folha | `servidor/src/lib/folha.ts` e migration 0072 | **Implementação parcial:** heartbeat gera obrigações vencidas e liquida folha de NPCs somente em empresas com opt-in, com ledger/settlement e limite por campanha; sem caixa, conta ambígua ou moeda incompatível, a obrigação fica pendente. |
| Comércio e estoque | `servidor/src/routes/comercio.ts`, `servidor/src/lib/estoque-lojas.ts`, `servidor/src/lib/npc-comercio.ts`, `anuncio-estoque.ts` | **Implementação parcial:** compra atômica de item para necessidade crítica, com ator NPC explícito, saldo próprio, loja/oferta/conta opt-in e localização exata. Fornecedores, reposição, precificação e operação empresarial continuam pendentes. |
| Moradia | `routes/properties.ts`, migration 0094 e vínculos de residência | Busca e seleção autônoma de imóvel, contrato de aluguel, mudança e fallback para abrigo já cadastrado. |
| Serviços civis | Rotas existentes de educação, saúde, bancos, fiscal, segurança, emergência e justiça | Orquestrar decisões e transações por eventos; não duplicar regras específicas desses domínios. |

### Invariantes já encontrados e que devem ser preservados

- `mundoVivoAtivoNaTx` é a única regra para determinar se a campanha está viva: campanha em andamento e sessão ativa. Falha fechada.
- O relógio usa tempo lógico de mundo e heartbeat conservador. Tempo de downtime não deve ser inventado nem creditado.
- O simulador atual é keyset, paginado e limitado por orçamento; mantém cursor e telemetria na campanha.
- O simulador grava efeitos por NPC em savepoint e contém falha individual sem abortar a campanha.
- Idempotência atual inclui `__simulacao.mundoMs`; novos efeitos precisam de chaves de idempotência próprias e persistidas.
- Emprego, residência, local, inventário e finanças devem apontar para IDs canônicos existentes.
- NPC morto, arquivado, hospitalizado, custodiado ou em outro estado incompatível não pode executar atividades vedadas.
- Visibilidade do mapa não determina existência ou atividade do NPC; não revelar posições distantes.
- Nenhum dado geográfico, estabelecimento, estoque, dinheiro, endereço ou coordenada pode ser inventado para completar uma rotina.

## Arquitetura e sequência de implementação

A implementação será dividida em fatias revisáveis dentro desta PR. Cada fatia precisa de testes próprios; não declarar o épico concluído enquanto os critérios abaixo não estiverem cobertos.

### Fase 1 — orquestrador autônomo do mundo

**Implementação atual:** o heartbeat existente já invoca o simulador dentro da mesma transação por campanha; o caminho não depende do endpoint HTTP manual e não cria timer paralelo. O teste de integração foi ampliado para observar a execução autônoma. CI ainda pendente.

- Reutilizar o sweep de relógio existente como gatilho operacional; não criar um segundo timer concorrente.
- Criar um orquestrador por campanha que consulta o predicado canônico Mundo Vivo e lê o tempo por `mundoAgoraNaTx`.
- Desacoplar o processamento NPC do endpoint HTTP manual, mantendo o endpoint como ferramenta administrativa/compatibilidade.
- Persistir checkpoint de tempo de mundo processado, versão do ciclo e cursor/estado de execução; checkpoint e efeitos devem confirmar atomicamente.
- Usar lotes determinísticos, limite de tempo/operações e retomada reentrante. Não pular eventos vencidos silenciosamente.
- Garantir exclusão/concorrência por campanha e idempotência após restart, retry ou duas execuções simultâneas.
- Pausa, sessão inativa, campanha concluída/arquivada ou processo desligado não executam ações. Não fazer catch-up de wall-clock durante downtime.

**Critério de saída:** campanha ativa evolui sem chamada manual; campanha pausada/inativa não muda; restart/retry não duplica ação; atraso é processado em lotes com checkpoint.

### Fase 2 — ciclo de trabalho completo

**Implementação parcial atual:** NPCs com a profissão explícita em `profissao-npc` (ou `profissao`) podem ser contratados automaticamente em vaga cujo cargo/categoria corresponda exatamente. A empresa precisa habilitar explicitamente `companies.data.autonomiaNpc=true`; a vaga deve ser remunerada, ter periodicidade válida e a conta única da empresa deve cobrir ao menos um ciclo salarial. Candidatura aceita, vínculo, âncora do relógio e auditoria são gravados na mesma transação. Não há débito na contratação. Sem opt-in, caixa suficiente ou vaga compatível, nenhum vínculo é criado. O teste de integração cobre o caminho de heartbeat.

**Implementado nesta revisão:** o candidato NPC pode enviar candidatura remota sem `currentPlaceId` quando passa pelo gate canônico de Internet (habilidade/regra + dispositivo real, como notebook ou celular); alternativamente, pode candidatar-se presencialmente somente quando `currentPlaceId` corresponde a um `world_place` não arquivado da empresa. Presença em outro local não é aceita como presencial. A candidatura e contratação continuam transacionais e respeitam opt-in, vaga, conta e caixa. O teste `teste-mundo-vivo.mjs` agora cria um NPC remoto sem localização com notebook e vaga/empresa/conta próprios; a CI foi configurada para executar essa homologação. A execução CI ainda precisa ser confirmada.

**Busca persistente — fatia inicial implementada nesta revisão:** o estado interno `__trabalhoBusca` registra última tentativa, próximo vencimento no relógio lógico, resultado e cursor keyset de vagas. A primeira página é consultada imediatamente; cada página contém até 256 vagas ativas ordenadas por ID. Enquanto houver próxima página, o NPC avança o cursor após uma hora de mundo; ao alcançar o fim, o cursor é zerado e o novo ciclo começa após seis horas de mundo. Assim, a população não varre todas as vagas em cada heartbeat e vagas posteriores ao limite de 256 não ficam permanentemente invisíveis. Vagas criadas antes do cursor durante um ciclo são alcançadas no ciclo seguinte. Candidatura terminal em uma vaga não impede tentativa nas demais; candidaturas pendentes são reavaliadas quando o cursor completa a volta. O gate de Internet, dependente da ficha/inventário do NPC, é avaliado uma vez por página. Vínculo ativo continua reconhecido mesmo sem `currentPlaceId`; sem origem física o NPC não viaja e não inicia uma segunda contratação. O smoke `teste-mundo-vivo.mjs` semeia 1 vaga terminal + 255 vagas incompatíveis antes da vaga válida e confirma a contratação na página seguinte; acelera apenas o campo de vencimento do cursor no SQLite descartável, sem alterar o relógio real.

**Revalidação de viagem — fatia inicial implementada nesta revisão:** a cada avanço de uma viagem de trabalho, o simulador revalida o vínculo ativo, confirma que o `world_place` ainda aponta para uma loja da mesma empresa, verifica `shops.isOpen` e aplica `lojaAbertaEmMundo` no relógio lógico. Se a loja encerrou operação, mudou de empresa ou o expediente acabou, o transporte é cancelado com trilha; a posição do NPC não avança para o destino fechado. Testes unitários cobrem empresa incompatível, loja fechada e expediente encerrado.

**Ainda pendente nesta fase:** avaliação por habilidades/agenda mais rica, rejeição/expiração automatizada, troca de emprego, ocupação alternativa financiada e testes de conflitos de jornada/concorrência.

#### Candidatura remota e integração GPS/NAV (critério obrigatório)

- A localização física **não é pré-requisito para descobrir vagas nem enviar candidatura**. Um NPC pode candidatar-se estando em casa, em outro estabelecimento, bairro ou cidade.
- Candidatura remota exige acesso digital real: o NPC deve passar pelo gate canônico de Internet (`gateInternetDoNpcNaTx`), que valida competência, regras e dispositivo/itens de acesso. Computador e celular são meios válidos quando cadastrados como dispositivos elegíveis; não criar conectividade, aparelho, conta ou competência fictícios.
- Se o NPC não tiver acesso digital, poderá candidatar-se presencialmente quando estiver fisicamente no local de candidatura/empresa, validado por `characters.currentPlaceId` e `world_places`. A ausência de localização não deve bloquear a candidatura remota; apenas impede a modalidade presencial.
- O NPC pode manter candidatura pendente enquanto aguarda avaliação, orçamento ou configuração financeira. A candidatura não deve ser apagada por estar longe da empresa.
- A PR #646 (GPS Earth) integra a visualização geográfica dos lugares reais e a posição do NPC por seu `currentPlaceId`; esta PR deve consumir os mesmos IDs canônicos de lugar. O GPS/Atlas **não** inventa posição nem calcula rotas.
- NAV (`world_places`, `world_routes`, `buscarCaminhoNaTx`) continua sendo a autoridade para conectividade, caminho e deslocamento. Depois da contratação, a viagem até o trabalho só começa se houver origem física conhecida, destino cadastrado e caminho NAV válido. Um endereço GPS sem rota NAV não autoriza teleporte nem deslocamento.
- Quando não houver posição física, o NPC ainda pode candidatar-se pela Internet, mas não pode iniciar uma viagem até que uma origem física válida seja conhecida.

**Critério de aceite adicional:** testar candidatura remota com NPC elegível ao gate Internet e sem `currentPlaceId`; candidatura presencial sem dispositivo quando o NPC estiver no local; bloqueio de candidatura remota sem dispositivo/competência; e contratação seguida de deslocamento apenas por caminho NAV válido.

- Todo NPC ativo e apto consulta vagas compatíveis com profissão, habilidades, deslocamento, jornada e remuneração; a busca é contínua e não termina em estado sem ocupação. Se não houver vaga convencional após os critérios e tentativas configurados, o orquestrador encaminha para atividade remunerada alternativa/serviço comunitário ou programa de trabalho garantido existente e financiado. Não criar empregador, orçamento ou dinheiro fictício.
- NPC temporariamente inapto (por doença, hospitalização, custódia, idade ou emergência) recebe estado explícito de afastamento e, quando houver regra/serviço configurado, benefício ou apoio; não deve ser forçado a trabalhar nem contabilizado como desempregado por falha técnica.
- Candidatura é registrada com chave idempotente e estado auditável.
- Empresa NPC avalia candidatos por critérios explícitos e determinísticos (vaga aberta, caixa, orçamento de folha, capacidade, compatibilidade e conflitos de jornada).
- Contratação cria um único vínculo canônico; rejeição, expiração, desligamento e troca de emprego preservam histórico.
- NPC empregado cumpre deslocamento, expediente, pausa, saída e retorno para residência/atividade elegível.
- Empresas NPC podem abrir/fechar operação de acordo com horário, caixa, estoque, funcionários e situação operacional.

**Critério de saída:** simular busca → candidatura → contratação → deslocamento → jornada → retorno; repetir o ciclo não duplica candidaturas, contratos ou jornadas. Demonstrar também que ausência de vagas convencionais encaminha NPC apto para ocupação remunerada alternativa configurada e que nenhum NPC ativo apto fica sem ocupação.

### Fase 3 — folha, orçamento e finanças pessoais
- Conta corrente criada ou selecionada pela folha para funcionário NPC recebe `data.npcAutonomia=true` quando a chave ainda não existe, inclusive em contas legadas; conta de jogador não é alterada e bloqueio explícito (`false`) do Mestre é preservado. Testes SQLite descartáveis cobrem criação, atualização legada, isolamento de jogador e bloqueio explícito.

**Implementação parcial atual:** o heartbeat chama a liquidação autônoma após gerar obrigações vencidas no tempo lógico. A liquidação é limitada por campanha, usa savepoint por empresa, settlement/requestId determinístico e as pernas de ledger existentes. Só empregados NPC em empresas com companies.data.autonomiaNpc=true são pagos automaticamente; folha de empregados jogadores não é movimentada. Empresa sem caixa, sem conta ou com conta ambígua mantém as obrigações pendentes. Empresas sem opt-in continuam no fluxo manual. O teste de integração cobre pagamento, reconciliação do ledger, preservação da folha de jogador e insuficiência de caixa.

- Integrar o vencimento da folha ao relógio do mundo e ao ledger/obrigações existentes.
- Pagar automaticamente somente quando a empresa possuir saldo disponível suficiente conforme regra contábil existente.
- Se não houver saldo, manter obrigação pendente e registrar motivo; não gerar saldo negativo implícito nem dinheiro.
- A camada de compras aplica reserva mínima, teto por compra e liberação emergencial configurável; a priorização ampla de aluguel, contas, transporte, saúde, educação, lazer, impostos, dívidas e poupança ainda depende de obrigações/serviços canônicos.
- Contas, empréstimos, tributos, juros e inadimplência continuam sendo calculados pelos serviços canônicos de cada domínio.

**Critério de saída:** pagamento pontual uma única vez; caixa insuficiente mantém dívida; saldo do NPC e caixa da empresa reconciliam; reprocessamento não duplica lançamento.

### Fase 4 — comércio e cadeia de abastecimento

**Implementação parcial atual:** migration 0114 adiciona `shop_orders.actor_kind` e `actor_id`, torna `created_by` opcional e mantém a chave legada para pedidos humanos. A compra NPC usa `actor_kind=npc`, `actor_id=characters.id`, sem usuário fictício. O serviço `npc-comercio.ts` é chamado no ciclo de necessidades críticas e só compra se a loja declarar `data.npcAutonomia=true` e `data.worldPlaceId` igual ao local atual do NPC, a conta do personagem declarar `data.npcAutonomia=true` e a oferta declarar `data.necessidadeNpc` (`comer`/`beber`). Débito, crédito, estoque, ledger, inventário e recibo são gravados na mesma transação/savepoint. Sem saldo, conta única, caixa, oferta, estoque, moeda ou opt-in, não há compra. Testes SQLite foram adicionados para compra, replay, saldo insuficiente e isolamento de idempotência por ator; ainda aguardam CI.

**Orçamento pessoal — fatia inicial implementada:** `npc-orcamento.ts` avalia compras com base no saldo real de `financial_accounts`, preserva `data.reservaMinimaCents`, respeita `data.limiteCompraCents` e só permite consumir a reserva se `data.permitirUsoReservaEmergencial=true` e a urgência da necessidade estiver em colapso (>90). A decisão e os saldos anterior/posterior ficam registrados no recibo do pedido. Não há carteira ou saldo paralelo. Testes cobrem reserva protegida, compra dentro do orçamento, emergência opt-in, teto e valores inválidos. Ainda não há orçamento de despesas fixas, dívida, metas, dependentes ou planejamento por competência.

**Ainda pendente nesta fase:** orçamento recorrente completo, roupa/equipamentos/transporte/serviços, fornecedores, pedidos de reposição, recebimento, precificação e operação empresarial NPC.

- NPC encontra estabelecimentos existentes, elegíveis, abertos e alcançáveis; compara preço, necessidade, qualidade/disponibilidade e orçamento.
- Compra registra baixa de estoque, pagamento e entrada no inventário na mesma transação.
- Lojista NPC acompanha demanda, margem, caixa e estoque e decide preços dentro das regras permitidas.
- Reposição cria pedido de compra a fornecedor existente; recebimento só ocorre após transação/entrega válida.
- Sem produto, fornecedor, saldo ou rota, registrar decisão/falha e escolher alternativa válida; nunca criar estoque ou fornecedor fictício.

**Critério de saída:** compra reduz estoque e saldo, adiciona item ao inventário; reposição reduz caixa do comprador e aumenta estoque só no recebimento; retry não duplica operação.

### Fase 5 — moradia e domicílio

**Implementação parcial atual:** `npc-moradia.ts` vincula o NPC a uma casa/apartamento existente que ele já possui ou já aluga. Quando há origem física, exige rota NAV válida e escolhe deterministicamente a menor rota; sem `currentPlaceId`, ainda pode registrar o vínculo residencial de um imóvel próprio/locado cujo lugar exista e não esteja arquivado, mas não altera a posição do NPC nem inicia viagem. A busca filtra lugares arquivados no SQL antes do limite de 16 candidatos. A operação atualiza `characters.residencePropertyId` e o status do imóvel quando necessário, grava `property_requests`, evento civil e auditoria na mesma transação. Os estados internos de busca de vaga, bloqueio residencial e pagamento de aluguel são removidos das projeções públicas de NPC, inclusive no nível de detalhe `atuante`. Um vínculo residencial antigo é revalidado contra propriedade, titularidade/locação, campanha e lugar; imóvel vendido, contrato encerrado, referência órfã ou local arquivado não continua sendo tratado como moradia. Quando não há solução própria/locada, o estado interno `__moradiaStatus` registra o motivo e um alerta crítico auditável ao Mestre; o alerta é removido e a recuperação é auditada quando uma moradia válida volta a existir. Testes SQLite descartáveis cobrem invalidação, ausência de imóvel, associação sem origem física (sem teletransporte), evento civil, auditoria, alerta e recuperação. Não cria imóveis, contratos, dinheiro, abrigos ou coordenadas. O simulador preserva o alerta no mesmo tick e a viagem à residência continua usando NAV.

**Pagamento de locação implementado nesta revisão:** `npc-aluguel.ts` acompanha o contrato vigente em `data.__moradiaPagamento` e executa a cobrança dentro do savepoint do NPC, usando o relógio de mundo (semanal=7 dias, mensal=30 dias, anual=365 dias ou cobrança única). Para aluguel maior que zero, exige exatamente uma conta financeira do NPC marcada `data.npcAutonomia=true`, uma única conta do proprietário e mesma moeda; débito e crédito são lançados no ledger existente (`kind=imovel_aluguel`) na mesma transação, com requestIds determinísticos por período. Valor zero representa locação gratuita válida, sem exigir contas nem criar lançamentos. O primeiro tick ancora o contrato sem cobrar períodos anteriores desconhecidos; saldo insuficiente registra inadimplência e parcelas em atraso; ao recuperar saldo, liquida até três parcelas por tick e registra a regularização. Termos alterados, conta ausente/ambígua, moeda incompatível ou divergência nas pernas do ledger bloqueiam a cobrança, sem criar crédito, conta ou dinheiro. Quando uma parcela já venceu e falta conta do locatário/locador, moeda ou proprietário elegível, o total e o número de períodos pendentes ficam persistidos para não perder a obrigação. Ao encerrar ou trocar uma locação com inadimplência, regularização pendente ou inconsistência, o estado anterior é preservado em `data.__moradiaPendenciasAluguel` e auditado, em vez de ser apagado; a quitação dessas pendências depois do encerramento e um fluxo administrativo dedicado ainda estão pendentes. A chave também é removida das projeções públicas. Testes SQLite descartáveis cobrem pagamento, retry, inadimplência, recuperação, limite de parcelas, encerramento com dívida preservada e projeção pública; ainda não foram executados nesta sessão.\n\n**Ainda pendente nesta fase:** NPC procurar e escolher moradia privada para compra/aluguel, negociação e caução, criação de contrato de aluguel por iniciativa do NPC, mudança com encerramento do contrato anterior, fallback para abrigo/alojamento configurado e painel/notificação visual dedicada ao Mestre. O pagamento automático só opera contratos de locação válidos já registrados; não celebra sozinho uma locação nova.

- Nenhum NPC ativo pode permanecer sem solução habitacional. NPC sem residência consulta unidades/imóveis cadastrados e disponíveis; a busca considera compra, venda, aluguel e mudança de casa/apartamento, respeitando patrimônio, orçamento, contratos e disponibilidade.
- Avalia aluguel, caução, preço, capacidade, localização, deslocamento, acessibilidade, segurança e orçamento.
- Aluga ou compra usando os fluxos existentes; mantém no máximo uma residência principal ativa.
- Sem opção privada acessível, o sistema encaminha o NPC para abrigo/alojamento válido já existente ou mecanismo de habitação social configurado. Se o mundo não tiver nenhuma opção válida cadastrada, registrar bloqueio crítico de configuração e alertar o Mestre; não inventar imóvel, endereço ou coordenada. A meta funcional continua sendo zero NPC ativo desabrigado.
- Mudança encerra vínculo anterior e inicia o novo preservando histórico e coabitação válida.

**Critério de saída:** compra/venda/aluguel de casa, apartamento ou negócio atualiza propriedade, contratos e finanças uma única vez; ausência de oferta privada encaminha para abrigo/alojamento existente; teste de população comprova zero NPC ativo desabrigado, ou alerta crítico explícito quando a campanha não configurou qualquer solução habitacional.

### Fase 6 — agenda civil, relações e ocorrências

Integrar por adaptadores finos os serviços existentes para educação, saúde, lazer, restaurantes, família/relacionamentos, bancos, fiscal, segurança, polícia, justiça, acidentes e emergências.

- Decisões consideram personalidade, relações, idade, saúde, profissão, recursos, agenda, disponibilidade e conhecimento do NPC.
- Ações exigem instalação/serviço real, capacidade, horário, custo, rota e permissão.
- Saúde e emergência têm prioridade sobre lazer/trabalho quando a regra determinar.
- Crimes, denúncias, investigações e justiça usam os fluxos canônicos, trilhas e regras de sigilo/visibilidade.
- Relações e famílias referenciam IDs canônicos e preservam histórico; não criar cópias de NPC.

**Critério de saída:** eventos civis alteram os domínios existentes com rastreabilidade, sem duplicar atendimento, relação, matrícula, empréstimo ou ocorrência.

### Fase 7 — escala, observabilidade e painel do Mestre

- Simulação detalhada para NPCs relevantes/próximos e processamento abstrato/event-driven para população distante, sem pausar a existência do NPC.
- Orçamento por campanha e domínio, paginação keyset, métricas de atraso, duração, candidatos, ações, falhas e último checkpoint.
- Painel de leitura para explicar o que o NPC está fazendo, por que escolheu a ação, custo, destino, agenda e bloqueio.
- Ferramentas do Mestre para pausar, retomar, ajustar orçamento e corrigir dados com auditoria.
- Não expor NPC/posição/evento que os personagens não poderiam conhecer.

**Critério de saída:** teste de carga com população grande sem consulta O(N) por tick; painel distingue ação, intenção, bloqueio e erro; pausar/retomar é previsível.

## Plano de testes obrigatório

- Testes unitários para decisões e prioridades determinísticas.
- Testes de integração SQLite temporário para transações, checkpoints, idempotência e concorrência.
- Testes de contrato para cada domínio integrado (emprego, comércio, folha, moradia, saúde, educação, banco, fiscal, segurança e justiça).
- Testes de pausa, sessão encerrada, campanha concluída, processo reiniciado, execução concorrente e atraso acumulado.
- Testes de escala com orçamento pequeno, cursor em wrap, muitos NPCs inativos e falha isolada de um NPC.
- Testes negativos: sem saldo, sem vaga convencional, sem produto, sem fornecedor, sem imóvel privado acessível, sem abrigo cadastrado, sem rota, estabelecimento fechado, NPC morto/inativo e dados geográficos desconhecidos. Verificar encaminhamento para trabalho garantido/atividade alternativa e apoio habitacional; ausência de configuração deve gerar alerta explícito, nunca abandono silencioso.
- Build TypeScript, validação de migrations, testes relevantes do servidor e CI completa.
- Homologação somente em banco descartável; nunca executar smoke test contra o banco real do usuário.

## Fora do escopo desta PR

- Criar uma segunda engine de tempo, ficha, economia, inventário, NAV, saúde, polícia ou justiça.
- Gerar dinheiro, estoque, fornecedor, endereço, coordenada, imóvel ou estabelecimento sem fonte/registro válido.
- Fazer merge automático, habilitar auto-merge ou marcar como pronta para merge sem aprovação do usuário.
- Declarar toda a vida civil implementada com base apenas em documentação ou CI verde.

## Definição de concluído

Esta PR só pode sair de Draft quando as fases implementadas estiverem testadas e revisadas. Só pode ser recomendada para merge quando todos os critérios de aceite correspondentes às fases entregues estiverem verdes, a revisão independente não encontrar bloqueadores e o Mestre aprovar explicitamente. O épico completo exige todas as fases 1–7; uma fase parcial deve ser descrita honestamente na PR e não pode ser apresentada como NPC plenamente autônomo.


## Integração GPS/GIS — PR 700 (GitHub #660)

- O NAV expõe, na projeção cartográfica exclusiva do Mestre, os metadados geográficos allowlisted de cada `world_place`: WGS84 (lat/lon), provedor, tipo de precisão, data de obtenção, precisão informada quando existir, cidade e referência OSM.
- A projeção nunca devolve o objeto `data` integral e rejeita coordenadas não finitas ou fora dos limites WGS84.
- A consulta de lugares pode filtrar por georreferenciados/cidade e incluir os personagens presentes em cada lugar. A lista de ocupantes tem cursor independente e respeita campanha/status.
- NPC aparece no Atlas no lugar associado a `characters.currentPlaceId`; o servidor continua sendo a autoridade do estado. O GPS Earth não atribui coordenadas GNSS a NPC fictício nem interpola trajetórias.
- NAV/rotas aprovadas seguem como única autoridade de deslocamento. O Atlas só visualiza a posição persistida depois do avanço do mundo.
- A API do site agora tipa a geografia projetada e os ocupantes (NPC/jogador), pronta para a camada Atlas.
- As 9 skills especializadas GPS/GNSS, GIS/CRS, geocodificação, trajetórias, plataformas, NAV, privacidade e QA foram incorporadas em `.agents/skills/`.
- Testes da projeção cobrem limites WGS84, proveniência, precisão ausente, allowlist e links de atribuição.
- Limite mantido: captura GNSS ao vivo de dispositivos reais não é usada para mover NPCs; permanece recurso distinto para localização consentida de jogadores/dispositivos.
