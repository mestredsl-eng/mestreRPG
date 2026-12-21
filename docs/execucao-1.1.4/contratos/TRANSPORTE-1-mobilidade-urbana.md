# TRANSPORTE-1 — Transporte e mobilidade urbana

## Estado
Contrato funcional de produto para a versão 1.1.4. Este documento especifica o comportamento esperado; não declara que os sistemas já estejam implementados.

## Objetivo
Representar a mobilidade urbana como parte viva e integrada da cidade, conectando vias, territórios, NPCs, estabelecimentos, economia, ocorrências, serviços públicos e mapa. O sistema deve funcionar sem jogadores conectados e permitir intervenção administrativa do Mestre.

## 1. Rede viária e tráfego
- Usar ruas, avenidas, cruzamentos, sentidos, semáforos e demais dados viários disponíveis e verificáveis.
- Calcular deslocamentos considerando distância, sentido permitido, condições da via, horário, região, obras, bloqueios, acidentes e congestionamentos.
- Estacionamentos e vagas influenciam parada, embarque, desembarque e permanência dos veículos.
- Não inventar vias, coordenadas, estações, linhas, paradas ou tempos reais. Dados ausentes devem permanecer identificados como desconhecidos/pendentes.
- Bloqueios e alterações devem ter autoria, motivo, escopo territorial, duração quando aplicável e histórico auditável.

## 2. Transporte coletivo
- Ônibus operam em linhas, paradas, itinerários e horários definidos.
- Metrô e trens operam em linhas, estações, conexões e horários.
- A operação admite atrasos, interrupções, lotação e desvios quando sustentados por estado simulado ou dados válidos.
- O Mestre pode criar, editar, bloquear e ajustar linhas, paradas, horários e operações, respeitando os territórios existentes.
- Passageiros NPC escolhem serviços conforme origem/destino, custo, tempo, acessibilidade, urgência e disponibilidade.

## 3. Transporte individual e sob demanda
- Táxis recebem chamadas e realizam viagens; aplicativos como Uber conectam passageiros a motoristas NPC disponíveis.
- Motoboys fazem entregas e, quando permitido pelas regras/configuração do mundo, transporte de passageiros.
- NPCs podem possuir, dirigir, comprar, vender, alugar e financiar veículos.
- Jogadores podem dirigir veículos autorizados, chamar transporte e contratar entregas.
- Corridas e entregas geram cobranças, pagamentos, ganhos e registros financeiros coerentes; não criar dinheiro sem lançamento correspondente.

## 3.1. Ciclo de vida, reserva e liquidação de viagens

- Corridas, viagens coletivas, entregas e serviços de motoboy são entidades distintas, com tipo, solicitante, prestador/condutor, origem, destino, rota, preço/regra tarifária e chave de origem próprios.
- Cada serviço mantém estados explícitos e transições válidas. Para transporte sob demanda, no mínimo: solicitada → aceita → aguardando embarque → em percurso → concluída; cancelada e interrompida são desfechos alternativos com motivo, autor e instante do mundo.
- Aceite reserva atomicamente o condutor e o veículo pelo intervalo/serviço. Um mesmo condutor ou veículo não pode aceitar viagens incompatíveis sobrepostas; concorrência deve resultar em uma única reserva vencedora, sem duplicar corrida.
- O condutor deve estar ativo, habilitado para a modalidade e disponível. O veículo deve pertencer ao personagem, ser alugado/cedido por contrato válido ou integrar frota organizacional ativa; associação administrativa a uma frota não concede automaticamente acesso ao veículo.
- Reserva empresarial exige titularidade da empresa, campanha correta, estado ativo e autorização operacional do condutor para aquela viagem. Transferir, desativar ou indisponibilizar o ativo invalida novas partidas e deve interromper/replanejar viagens em curso conforme regra explícita.
- Embarque, partida, progresso, chegada e cancelamento atualizam o mesmo registro da viagem e a posição derivada da rota; não criar cópias de veículo/NPC nem teletransportar o passageiro.
- Tarifa deve indicar regra aplicada e componentes (base, distância, tempo, adicionais, desconto e cancelamento). Cobrança e recebimento são liquidados atomicamente no ledger; cancelamento/devolução usa lançamento compensatório e política definida, sem cobrar duas vezes.
- Se rota, veículo, motorista, combustível/carga ou destino se tornar indisponível, o serviço passa para estado de espera, replanejamento, interrupção ou cancelamento justificado. Não inventar percurso ou ETA para ocultar ausência de dados.
- Prioridade emergencial só substitui a fila normal quando o tipo do veículo e a ocorrência justificarem; registrar quem autorizou, rota, preempções e efeitos sobre serviços deslocados.

## 4. Veículos e manutenção
- Veículos possuem identidade, proprietário/responsável, categoria, estado, localização conhecida, consumo e condição operacional.
- Veículos a combustão precisam de combustível; elétricos precisam de energia/carga.
- Desgaste, avarias, acidentes e manutenção afetam disponibilidade e segurança.
- Postos e oficinas integram estoque, serviços, preços, pagamentos e economia já especificados em ECONOMIA-1.
- Compra, venda, aluguel e financiamento devem respeitar propriedade, contratos, saldo, dívidas e histórico.

## 5. NPCs e rotinas
- NPCs escolhem caminhar, usar transporte coletivo, táxi/aplicativo, motocicleta ou veículo próprio conforme recursos, distância, urgência, horário e disponibilidade.
- Deslocamentos conectam residência, trabalho, estudo, compras, lazer, serviços de saúde e demais atividades da rotina.
- Viagens devem ter estados rastreáveis (planejada, aguardando, em percurso, concluída, cancelada ou interrompida) e evitar teletransporte silencioso.
- A simulação deve ser econômica e escalável: priorizar atualização por eventos/necessidade e proximidade, sem exigir cálculo contínuo detalhado para toda a cidade.
- NPCs fora da área percebida podem continuar simulados de forma abstrata; revelar posição e detalhes aos jogadores somente quando houver percepção/meio válido, respeitando regras de visibilidade do mapa.

## 6. Trânsito, fiscalização e ocorrências
- Trânsito varia por horário, região, acidentes, obras, bloqueios e condições operacionais.
- Polícia e agentes de trânsito fiscalizam veículos e condutores segundo jurisdição e regras do mundo.
- Acidentes podem gerar congestionamento, chamados, investigação e atendimento de emergência, integrando SERV-1 e o sistema de ocorrências.
- Veículos de emergência recebem prioridade e rotas adequadas quando a ocorrência e os recursos disponíveis justificarem; não presumir ambulâncias, equipes ou viaturas inexistentes.
- Infrações, abordagens, multas, apreensões e acidentes devem registrar participantes, evidências, decisões e efeitos financeiros/jurídicos quando aplicáveis.

## 7. Mapa e controle do Mestre
- Exibir vias, linhas, estações, paradas, veículos e deslocamentos conforme dados existentes e permissões de visibilidade.
- Mestre pode inspecionar e administrar a simulação, reposicionar entidades quando necessário, criar/bloquear operações e corrigir dados; toda intervenção deve ser auditável.
- Jogadores veem somente o que seus personagens podem perceber ou consultar legitimamente.
- A posição de veículo/NPC deve derivar de localização confirmada ou simulação de rota válida; nunca gerar coordenadas falsas para preencher o mapa.
- Respeitar a árvore territorial já existente na campanha; não criar nem reorganizar territórios automaticamente.

## 8. Integrações obrigatórias
- CIDADE-1: ruas, instalações, população, residências, empregos e rotinas de NPCs.
- ECONOMIA-1: tarifas, salários, combustível, energia, oficinas, veículos, compras, dívidas e lançamentos.
- NPC-INTERACAO-1: chamadas, contratação, entregas, negociação e reconhecimento.
- SERV-1: acidentes, despacho, atendimento e prioridade de emergência.
- POL-2A/POL-2B e sistema de ocorrências: fiscalização, jurisdição, evidências e consequências.
- Mapa/NAV/N-VIVO: rotas, posição, visibilidade, proximidade e movimentação.

## 9.1. Concorrência e transições

- Toda mudança de estado deve validar estado anterior, ator autorizado e reservas na mesma transação; chamadas repetidas usam idempotência e retornam o serviço já criado/atualizado.
- Uma corrida concluída não pode ser concluída novamente nem gerar segunda cobrança/recebimento. Uma corrida cancelada não pode avançar para embarque ou percurso.
- Reservas possuem expiração ou política de liberação explícita quando o condutor não comparece; liberar recursos não apaga histórico.
- Replanejamento preserva origem, destino e trajeto anterior no histórico e cria nova versão da rota; não reescrever silenciosamente a trajetória.
- Eventos de viagem devem manter sincronizados o serviço, a disponibilidade de condutor/veículo, o mapa/NAV e os lançamentos financeiros, com rollback se uma parte obrigatória falhar.

## 9. Persistência, integridade e desempenho
- Operações devem ser idempotentes quando repetidas e preservar histórico/auditoria.
- Não duplicar viagens, cobranças, pagamentos, veículos ou eventos por reprocessamento.
- Estados financeiros devem fechar: tarifa cobrada corresponde a recebimento; combustível/serviço corresponde a débito e estoque quando aplicável.
- Rotas e deslocamentos precisam tolerar vias inexistentes, dados incompletos, bloqueios e destinos indisponíveis sem travar a simulação.
- Usar paginação, consultas por território/área e atualização sob demanda; evitar carregar toda a cidade ou todos os veículos de uma vez.
- Testes devem usar banco SQLite temporário/descartável, nunca o banco real da campanha.

## 10. Critérios de aceite
1. Linhas de ônibus, metrô e trem possuem itinerário/horário configurável e estado operacional.
2. Táxis, aplicativos e motoboys aceitam chamadas/serviços e registram conclusão/cancelamento.
3. NPC seleciona modalidade de transporte considerando custo, distância, urgência e disponibilidade.
4. Veículo sem combustível/carga ou em condição inadequada não realiza viagem normal.
5. Trânsito e bloqueios alteram rotas/ETAs sem produzir posições inventadas.
6. Acidente pode afetar tráfego e acionar serviços de emergência de forma integrada.
7. Fiscalização registra abordagem e consequência sem criar fatos sem evidência/regra.
8. Mestre administra linhas, veículos, bloqueios e operações com trilha de auditoria.
9. Mapa respeita proximidade, percepção e permissões; não revela NPCs ocultos.
10. Simulação continua sem jogadores conectados e mantém desempenho por atualização seletiva.
11. Testes cobrem rotas, estados, pagamentos, idempotência, permissões, falhas e persistência em banco descartável.
12. Um condutor e veículo não conseguem aceitar simultaneamente viagens incompatíveis; concorrência reserva apenas uma delas.
13. Transições inválidas (por exemplo, cancelada → em percurso ou concluída → cobrada novamente) são recusadas.
14. Frota empresarial exige empresa ativa, campanha correta e autorização operacional do condutor; desativação/transferência é revalidada.
15. Cancelamento, interrupção e conclusão conciliam tarifa, recebimento e devolução no ledger sem duplicidade.
16. Perda de veículo, combustível, rota ou destino produz espera, replanejamento ou interrupção registrada, sem posição inventada.

## Fora do escopo deste contrato
Este documento não autoriza inventar dados geográficos, povoar automaticamente locais sem fonte, alterar a estrutura territorial da campanha, modificar o banco real, nem declarar implementação concluída. A implementação deve ser dividida em mudanças pequenas, revisadas e testadas.


## Ampliação integral — operação de transporte, tráfego e logística

O transporte deve representar serviço e deslocamento reais no mundo, usando a posição canônica, o grafo físico NAV, relógio, veículos, inventário, trabalho, economia e permissões já existentes. Não basta desenhar linhas no mapa: passageiros, motoristas, veículos, tarifas, capacidade, horários e chegada precisam alterar estado persistido.

### A. Rede viária e mobilidade a pé

- Vias possuem identificador, geometria/topologia confirmada, nome, tipo, sentido, faixas, velocidade configurada, acessos, restrições, superfície e estado.
- Conexões viárias incluem cruzamentos, alças, pontes, túneis, passagens, travessias, calçadas e caminhos pedonais, respeitando ligações físicas.
- Caminhada considera distância, velocidade permitida, condição do NPC, acessibilidade, escadas, clima, visibilidade, segurança, horário e obstáculos.
- Pedestres usam calçadas e travessias quando disponíveis; não atravessam barreiras, rios, edifícios ou vias sem conexão válida.
- Rotas podem ser bloqueadas por obra, acidente, incêndio, enchente, manifestação, evento ou interdição; desvio exige caminho alternativo conectado.
- Caso a topologia seja incompleta, o sistema declara rota indisponível ou pede posicionamento/correção do Mestre; não inventa ruas ou atalhos.

### B. Veículos e propriedade

- Veículos existentes mantêm tipo, modelo, identificador, proprietário, coproprietário, possuidor autorizado, empresa/frota, estado, documentação, capacidade, combustível/energia, condição, manutenção e histórico.
- Posse, propriedade, empréstimo, locação e acesso de trabalho são relações diferentes; dirigir veículo alheio exige autorização adequada.
- Aquisição, venda, aluguel e financiamento atualizam titularidade, contratos e ledger; nenhum veículo é criado por mera necessidade de uma profissão.
- Motorista precisa possuir habilitação/qualificação compatível, autorização, disponibilidade e condição válida para dirigir.
- Veículos possuem passageiros/carga limitados por capacidade. Não transportar mais pessoas/mercadorias do que o ativo comporta.
- Garagem, estacionamento, vaga e local de guarda precisam estar cadastrados; veículo não pode surgir em garagem ou endereço sem deslocamento válido.

### C. Combustível, energia e manutenção

- Veículos a combustão consomem o combustível compatível; veículos elétricos consomem carga. Tipo, quantidade, autonomia e eficiência vêm do catálogo/regra do veículo.
- Abastecimento/recarga exige posto ou ponto de recarga existente, estoque/capacidade, conexão funcional, pagamento e tempo de serviço.
- Veículo sem combustível/carga suficiente não inicia nem conclui viagem além do limite configurado; pode parar, pedir socorro ou ser rebocado.
- Desgaste decorre de distância, uso, condição, acidente e manutenção, segundo regra explícita.
- Falhas mecânicas podem impedir partida, reduzir desempenho ou interromper viagem. Não aplicar avaria arbitrária sem causa registrada.
- Oficina valida veículo, proprietário/autorização, diagnóstico, orçamento, peças, equipe, prazo e pagamento antes de reparar.
- Manutenção preventiva possui agenda, peças, mão de obra, custo e comprovante; restauração não pode executar manutenção duas vezes.

### D. Motoristas NPC e serviço de transporte

- Motorista é NPC com profissão, habilitação, escala, jornada, base, empregador, veículo autorizado, disponibilidade, remuneração, descanso e histórico.
- Não pode aceitar corridas ou entregas incompatíveis com turno, localização, viagem atual, capacidade, cansaço ou estado do veículo.
- Motorista pode aceitar, recusar, cancelar, atrasar, solicitar destino, concluir e receber pagamento conforme contrato.
- Serviço de corrida possui passageiro, motorista, veículo, origem, destino, rota, tarifa estimada/final, forma de pagamento, estados, avaliações e histórico.
- Cobrança acontece na conclusão ou nos marcos previstos; cancelamento aplica somente taxas autorizadas e registradas.
- Motoristas e passageiros podem alterar destino, solicitar parada ou cancelar conforme regras e segurança.

### E. Táxi, aplicativos e Uber

- Táxis possuem licença/identificação, motorista escalado, ponto/base, estado disponível/ocupado/fora de serviço, tarifa e área de atendimento.
- Chamadas podem ser solicitadas por NPCs ou jogadores por canal disponível; escolha de motorista considera distância, disponibilidade, preferência e regras do serviço.
- Aplicativos conectam solicitação, passageiro, motorista, veículo, estimativa, aceite, aproximação, embarque, trajeto, conclusão e avaliação.
- Um motorista não pode aceitar simultaneamente duas corridas conflitantes; a reserva é atômica.
- O sistema precisa tratar ausência de motorista, corrida recusada, cliente ausente, endereço errado, rota sem acesso, veículo quebrado, sinal de internet indisponível e pagamento recusado.
- O serviço apresentado como Uber deve respeitar o aplicativo/catálogo diegético existente; não chamar serviço real ou API externa sem contrato explícito.

### F. Moto, motoboy e entregas

- Motoboys possuem habilitação, moto, equipamento, capacidade de carga, escala, base, pedidos, prazo e remuneração.
- Entrega possui remetente, destinatário, itens, quantidade, origem, destino, prazo, taxa, transportador, rota, comprovante e estados.
- Coleta reserva o pedido; transporte mantém item em trânsito; confirmação transfere posse/estoque ao destinatário.
- Entrega pode falhar por endereço incorreto, ausência do destinatário, bloqueio, acidente, chuva, falha mecânica ou indisponibilidade do entregador.
- Entregador não pode transportar itens proibidos/incompatíveis nem exceder capacidade sem regra válida.
- Passageiro em moto só é permitido quando a categoria/regra e o serviço autorizarem; não presumir que qualquer motoboy transporta passageiros.

### G. Ônibus e transporte coletivo por ônibus

- Linha possui identificador, nome, itinerário ordenado, paradas, sentido, horários, frequência, tarifa, operador, frota e calendário.
- Paradas possuem posição confirmada, acessibilidade, abrigo, informação de linhas e estado de operação.
- Veículos possuem capacidade, motorista, manutenção, combustível, ocupação, horário e posição/trecho atual.
- Serviço respeita partida, parada, tempo de embarque/desembarque, lotação e duração de viagem; passageiros pagam tarifa conforme regra.
- NPC escolhe ponto e linha alcançáveis, embarca quando veículo está na parada e existe capacidade e desembarca no ponto de destino válido.
- Atrasos, falha, falta de motorista, trânsito, acidente, obra, clima e interrupção podem alterar horários e itinerário.
- Passageiro sem dinheiro, linha indisponível ou rota interrompida recebe alternativa, espera ou desistência; não embarca gratuitamente sem regra.

### H. Metrô, trem e transporte ferroviário

- Rede possui linhas, estações, plataformas, conexões, sentidos, horários, intervalos, operador, frota, capacidade e tarifas.
- Estações precisam de acesso físico por ruas/passagens cadastradas; não permitir embarque em estação não alcançável.
- Transferências entre linhas possuem tempo, percurso interno e regras de acessibilidade.
- Veículos ferroviários percorrem sequência de estações e horários; atraso, manutenção, falha técnica, interrupção e superlotação afetam serviço.
- Passageiro compra/usa bilhete ou passe válido, entra pela estação e sai em destino servido.
- Integrações com ônibus, caminhada, táxi e outros meios consideram tempo e custo da transferência.

### I. Transporte por água e ar, quando houver infraestrutura

- Portos, terminais, aeroportos e pistas só podem operar se estiverem cadastrados, conectados e ativos.
- Barcos, balsas, ferries e transporte aquático podem conectar ilhas/áreas costeiras quando a campanha possuir rota, embarcação, equipe e capacidade confirmadas.
- Transporte aéreo depende de aeroporto, aeronave, tripulação, autorização, rota e regras do cenário; não criar rota ou voo fictício.
- Serviços especiais têm agenda, bilhete, carga, segurança, clima, custo e registros próprios, integrados a NAV/logística.

### J. Trânsito e controle viário

- Trânsito deriva de viagens ativas, capacidade da via, cruzamentos, semáforos, horários, obras, incidentes e condições ambientais configuradas.
- Congestionamento altera ETA e pode induzir rota alternativa; não deve teleportar veículos ou ignorar bloqueios.
- Semáforos, conversões proibidas, mão única, pedágio, faixa exclusiva e restrições de veículo são regras aplicadas no planejamento e execução.
- Estacionamento tem vagas, capacidade, tarifa, horário, tipo de veículo, restrição e ocupação. Vaga ocupada não pode ser reservada duas vezes.
- Fiscalização pode verificar documentação, infrações, condições e autorização, conectando-se ao sistema policial/judicial.
- Acidente cria ocorrência única com veículos, pessoas, local, bloqueios, danos, chamados e atendimento; vítimas e testemunhas só são registradas quando efetivamente envolvidas/percebidas.

### K. Veículos de emergência e serviço

- Ambulâncias, bombeiros, polícia e equipes técnicas recebem prioridade apenas conforme política configurada e tipo de ocorrência.
- Despacho reserva equipe, veículo e recursos de modo atômico e seleciona rota compatível, considerando bloqueios e acesso.
- Veículo de emergência não ignora combustível, dano, tripulação, capacidade, escala ou indisponibilidade.
- Chegada só ocorre quando NAV confirma percurso; interrupção exige replanejamento ou registro de impossibilidade.
- O estado da viagem e a posição canônica alimentam mapa e telas operacionais, com projeções diferentes para Mestre e jogadores.

### L. Escolha de modalidade pelos NPCs

- NPC compara caminhada, ônibus, trem/metrô, táxi, aplicativo, moto, carro próprio, carona e bicicleta quando opções existirem.
- Decisão considera distância, tempo, preço, saldo, urgência, risco, clima, mobilidade, acessibilidade, destino, agenda, carga, companhia, privacidade e disponibilidade.
- Preferências pessoais e rotina influenciam a escolha, mas não ignoram inviabilidade financeira, física ou de rota.
- NPC pode trocar de modalidade durante a viagem diante de atraso, falha ou nova informação, registrando a transição e os custos.
- NPC não conhece automaticamente horários, bloqueios ou preços que não tenha consultado/recebido legitimamente.

### M. Painel do Mestre e operação do sistema

- Mestre pode criar/editar linhas, paradas, horários, tarifas, frota, pontos de táxi, serviços de aplicativo, áreas de cobertura, bloqueios, acidentes e regras de prioridade.
- Visualiza veículos em operação, viagens, ocupação, atrasos, recursos, disponibilidade, motoristas, entregas e causas de interrupção.
- Pode pausar, cancelar, redirecionar e corrigir viagens com motivo e trilha de auditoria.
- Jogadores veem apenas viagens, veículos, serviços e estados perceptíveis/autorizados; não recebem destino privado ou escala administrativa irrestrita de NPC.

### N. Critérios adicionais de aceite

1. Um passageiro realiza viagem completa com pedido, seleção, tarifa, embarque, rota, desembarque e pagamento persistidos.
2. Ônibus e trens cumprem sequência e horário com capacidade finita e atraso registrado.
3. Motoristas e veículos não assumem viagens simultâneas incompatíveis.
4. Falta de combustível, falha mecânica e ausência de motorista impedem operações inviáveis.
5. Entrega mantém cadeia de custódia do item e estado de posse consistente.
6. Trânsito reage a obras, clima, acidentes e bloqueios sem rota inventada.
7. Fiscalização e acidentes geram ocorrências integradas, não duplicadas.
8. Viaturas de emergência usam prioridade e NAV, sem teleporte ou recurso fictício.
9. Escolha de transporte por NPC respeita dinheiro, distância, horário, urgência e conhecimento.
10. O Mestre administra redes e operações; testes cobrem concorrência, lotação, cancelamento, pausa, crash e restore.

