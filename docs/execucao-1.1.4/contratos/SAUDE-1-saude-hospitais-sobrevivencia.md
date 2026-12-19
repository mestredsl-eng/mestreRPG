# SAUDE-1 — Saúde, hospitais e sobrevivência

**Escopo:** contrato funcional para a linha Mestre RPG 1.1.4.  
**Origem:** Quiz 11 — Saúde, hospitais e sobrevivência (20 requisitos selecionados).  
**Tipo desta PR:** documentação de requisitos; não implementa rotas, tabelas, telas, NPCs ou simulação.

## Objetivo

Definir um sistema de saúde integrado ao mundo persistente, aos NPCs, aos jogadores, ao mapa, à economia, ao transporte e aos serviços de emergência. Hospitais e serviços de saúde devem funcionar como instituições com capacidade, equipes, recursos, filas e rotinas — não como pontos decorativos.

## Requisitos funcionais confirmados

1. Hospitais públicos e privados possuem instalações, equipes, especialidades e capacidade de atendimento.
2. Postos de saúde e clínicas atendem consultas, vacinação e cuidados básicos.
3. Ambulâncias recebem chamados, realizam resgates e transportam pacientes.
4. Atendimentos de emergência possuem triagem e prioridade conforme a gravidade.
5. NPCs podem adoecer, sofrer ferimentos, desenvolver condições e precisar de tratamento.
6. NPCs procuram hospitais, clínicas e farmácias conforme suas necessidades.
7. Médicos, enfermeiros, técnicos e demais profissionais possuem escalas e jornadas.
8. Hospitais controlam leitos, ocupação, equipamentos, medicamentos e materiais.
9. Pacientes podem aguardar atendimento, receber alta ou permanecer internados.
10. Tratamentos, cirurgias e recuperação levam tempo conforme a situação.
11. Farmácias possuem estoque, preços, fornecedores e controle de medicamentos.
12. NPCs podem comprar medicamentos prescritos e produtos de saúde permitidos.
13. Jogadores podem receber atendimento, realizar exames, cirurgias e tratamentos.
14. Ferimentos podem exigir curativos, imobilização, cirurgia e reabilitação.
15. Alimentação, higiene, repouso e condições ambientais afetam a saúde dos NPCs.
16. Doenças contagiosas podem se espalhar e gerar medidas de prevenção e atendimento.
17. Hospitais registram pacientes, prontuários, exames, diagnósticos e histórico médico.
18. Planos de saúde, seguros e sistemas públicos podem influenciar custos e acesso ao atendimento.
19. Falta de profissionais, leitos, energia ou insumos pode comprometer os serviços de saúde.
20. O Mestre pode criar hospitais, equipes, emergências, doenças, acidentes e atendimentos manualmente.

## Modelo de domínio

### Instituições e instalações
- Tipos: hospital público, hospital privado, posto de saúde, clínica, laboratório e farmácia.
- Cada unidade deve ter identidade persistente, endereço e território da campanha, instalações, especialidades, horários, capacidade operacional e situação (ativa, reduzida, fechada ou em contingência).
- Não criar unidades, profissionais, leitos, estoques, endereços ou coordenadas fictícias para preencher lacunas de dados reais.
- O Mestre pode cadastrar e posicionar unidades manualmente, respeitando a árvore territorial existente; alterações manuais devem sobreviver a atualizações de fontes externas.

### Equipes e escalas
- Profissionais são NPCs com função, especialidade, vínculo institucional, escala, turno, jornada, indisponibilidade e histórico de serviço.
- Uma escala não pode alocar a mesma pessoa em dois atendimentos incompatíveis no mesmo intervalo.
- A capacidade disponível depende da equipe efetivamente escalada, das instalações e dos recursos utilizáveis, não apenas de um número configurado.

### Atendimento e capacidade
- Fluxo geral: chamado/chegada → triagem → espera → avaliação → exames e procedimentos indicados → observação/internação → alta, transferência ou outro desfecho.
- Emergências são priorizadas por gravidade e risco; ordem de chegada não pode ser a única regra de triagem.
- Leitos, salas, equipamentos, equipe e insumos devem ser reservados/liberados de forma consistente.
- Indisponibilidade deve produzir espera, encaminhamento, transferência ou recusa justificada; não criar capacidade ilimitada.
- Cirurgias, tratamentos, reabilitação e recuperação consomem tempo de jogo e recursos compatíveis com o evento.

### Saúde dos NPCs e jogadores
- Estados de saúde, ferimentos, doenças e condições devem ser persistentes e evoluir por eventos e tempo de jogo.
- Necessidades de atendimento podem disparar decisões autônomas dos NPCs, levando em conta gravidade, distância, dinheiro, cobertura, disponibilidade e transporte.
- Alimentação, higiene, repouso e ambiente participam da simulação de bem-estar; não devem causar resultados arbitrários sem regra definida.
- O mesmo sistema deve atender NPCs e jogadores, respeitando permissões e visibilidade de informações.

### Ambulâncias e emergências
- Chamados são classificados, encaminhados e associados a uma equipe/unidade disponível.
- Ambulâncias possuem base/unidade de vínculo, tripulação, estado operacional, disponibilidade e posição conhecida no mapa.
- Despacho considera gravidade, cobertura territorial, disponibilidade e rota; a viagem integra o sistema de mobilidade e dá prioridade compatível ao veículo de emergência.
- Resgate, transporte, chegada e entrega do paciente devem manter vínculo auditável entre ocorrência, equipe, veículo e unidade de destino.
- Acidentes, incêndios e violência devem integrar o fluxo com bombeiros, polícia e demais serviços públicos, sem duplicar ocorrências.

### Farmácias, estoque e economia
- Farmácias mantêm catálogo permitido, lote/quantidade, validade quando aplicável, preço, fornecedor, entradas, saídas e indisponibilidade.
- Compras de medicamentos sujeitos a prescrição exigem validação da prescrição no contexto do jogo; produtos proibidos ou controlados não devem ser tratados como venda irrestrita.
- Fornecimento, compras, consumo hospitalar e cobrança devem refletir no estoque e no livro financeiro sem duplicidade.
- Custos e formas de cobertura podem variar entre sistema público, pagamento privado, plano e seguro, conforme regras configuradas.
- Falta de medicamentos, materiais, energia ou profissionais reduz a capacidade real e pode suspender procedimentos.

### Doenças contagiosas e prevenção
- A propagação deve ser simulada por regras explícitas de exposição, transmissão, período, suscetibilidade e medidas preventivas definidas no jogo.
- Vacinação, isolamento, higiene e ações de saúde pública podem alterar risco e capacidade de propagação.
- Não aplicar transmissão global instantânea nem atribuir doença automaticamente sem evento e regra rastreáveis.
- O sistema deve registrar medidas tomadas e seus efeitos para que o Mestre possa auditar e intervir.

### Prontuário, privacidade e auditoria
- Prontuários, diagnósticos, exames, procedimentos e histórico devem ter autoria, data de jogo, origem e vínculo ao paciente.
- Informações médicas são privadas por padrão. Jogadores não podem consultar dados de NPCs sem permissão ou fundamento definido pelas regras; o Mestre possui ferramentas administrativas com trilha de auditoria.
- A interface deve separar dados visíveis, dados percebidos e dados sigilosos; um NPC no mapa não expõe automaticamente seu prontuário.
- Correções e alterações manuais precisam manter histórico, autor e motivo, sem apagar registros clínicos anteriores.

## Integrações obrigatórias

- **NPCs e vida autônoma:** doença, ferimento, necessidade, deslocamento, emprego, escala, família e memória de eventos.
- **Mapa e territórios:** unidades, endereços confirmados, áreas de atendimento, ambulâncias e visibilidade por proximidade/percepção. Não inventar coordenadas.
- **Transporte:** ambulâncias, táxis e outros meios quando houver encaminhamento; considerar ruas, trânsito, bloqueios e rotas disponíveis.
- **Serviços públicos:** chamados compartilhados com bombeiros, polícia e defesa/serviços municipais, evitando ocorrências duplicadas.
- **Economia:** salários, compras, estoque, fornecedores, custos, seguros e cobertura pública/privada.
- **Relógio e simulação:** escalas, filas, duração de tratamento, repouso, evolução clínica e funcionamento fora da presença de jogadores.
- **Ferramentas do Mestre:** criar, editar, reposicionar, ativar/desativar e auditar unidades, equipes, ocorrências e tratamentos.

## Critérios de aceite

1. É possível cadastrar e consultar unidades de saúde com endereço/território e capacidade, sem gerar localizações falsas.
2. Unidades públicas e privadas, postos, clínicas, laboratórios e farmácias têm tipos e capacidades distinguíveis.
3. Escalas e disponibilidade dos profissionais afetam a capacidade real de atendimento.
4. Chamados de emergência podem ser recebidos, priorizados, despachados e concluídos com vínculo entre paciente, ambulância, equipe e unidade.
5. Triagem ordena atendimentos por gravidade e mantém estado de espera, atendimento, internação, transferência e alta.
6. Leitos, equipamentos, medicamentos e materiais têm disponibilidade finita e movimentação auditável.
7. NPCs podem procurar atendimento de forma autônoma e sua saúde evolui mesmo sem jogadores próximos.
8. Jogadores podem acessar atendimento e procedimentos permitidos pelo estado do mundo e pelos recursos disponíveis.
9. Tratamentos, cirurgias e recuperação consomem tempo e recursos; alta e transferência atualizam o estado do paciente.
10. Farmácias e hospitais refletem compras, consumo, reposição, fornecedores e indisponibilidade sem inconsistência financeira.
11. Regras de contágio e prevenção são explícitas, rastreáveis e testáveis.
12. Prontuários respeitam permissões, sigilo, histórico e auditoria.
13. Eventos de saúde integram mapa, transporte, NPCs e serviços públicos sem duplicar chamadas.
14. O Mestre consegue corrigir dados e controlar operações sem perder histórico.
15. A simulação continua de forma controlada quando não há jogadores na região, com limites de processamento definidos.

## Dados, segurança e validação

- Importações externas devem registrar fonte, identificador externo, data de atualização e confiança; sincronização não pode sobrescrever edições manuais do Mestre.
- Dados ausentes devem permanecer ausentes ou explicitamente desconhecidos, nunca preenchidos com coordenadas, capacidade ou profissionais inventados.
- Não usar banco SQLite real de campanha nos testes. Toda validação de integração deve usar banco temporário/descartável e fixtures sintéticas.
- Cobrir testes de concorrência de leitos/recursos, escalas, triagem, despacho de ambulância, transferência, estoque, contágio, permissões e trilha de auditoria.
- Testes devem verificar que a simulação não cria pacientes, unidades, equipes ou eventos duplicados em reinicializações.

## Fora do escopo desta PR

Esta PR não implementa funcionalidades. Também não autoriza alteração dos territórios existentes da campanha, criação de dados clínicos reais, uso de prontuários de pessoas reais, coordenadas inventadas, migração destrutiva ou alteração do banco de campanha. A implementação deverá ser dividida em entregas pequenas, testáveis e integradas, com CI e revisão próprios.

## Dependências e coordenação

Integrar com os contratos já abertos para cidade/NPCs, interação com NPCs, economia, transporte, segurança/justiça e serviços públicos. Antes de implementação, revisar os contratos e rotas existentes para evitar duplicar sistemas de ocorrências, mapa, NPCs, estoque e finanças.
