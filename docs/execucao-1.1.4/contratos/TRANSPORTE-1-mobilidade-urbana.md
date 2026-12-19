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

## Fora do escopo deste contrato
Este documento não autoriza inventar dados geográficos, povoar automaticamente locais sem fonte, alterar a estrutura territorial da campanha, modificar o banco real, nem declarar implementação concluída. A implementação deve ser dividida em mudanças pequenas, revisadas e testadas.
