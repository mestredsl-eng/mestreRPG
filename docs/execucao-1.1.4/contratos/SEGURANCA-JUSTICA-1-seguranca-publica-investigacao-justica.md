# SEGURANÇA-JUSTIÇA-1 — Segurança pública, investigação e justiça

## Estado
Contrato de produto para Mestre RPG 1.1.4. Documento de requisitos; não declara que os sistemas estejam implementados.

## Objetivo
Definir um ecossistema vivo de segurança pública e justiça integrado à população, NPCs, mapa, economia, serviços de emergência e ocorrências. O sistema deve funcionar sem jogadores conectados e permitir criação e intervenção do Mestre com histórico auditável.

## 1. Estrutura policial e resposta
- Polícia possui delegacias, distritos, equipes e áreas de jurisdição vinculadas aos territórios existentes.
- Policiais NPCs têm identidade funcional, cargo, atribuições, escala, turno, rotina, equipe e local de trabalho.
- Chamados são recebidos, classificados por natureza/gravidade, encaminhados a unidades e acompanhados por estados até resolução ou encerramento.
- Despacho considera jurisdição, disponibilidade, capacidade, distância e rotas existentes; não presume viaturas, agentes ou instalações inexistentes.
- Agentes de trânsito e fiscalização integram a estrutura pertinente sem duplicar cadastros ou autoridades.

## 2. Ocorrências e investigação
- Crimes e incidentes geram registros com data/hora do mundo, local confirmado, envolvidos, vítimas, testemunhas, suspeitos, descrição e estado.
- Polícia investiga por linhas de apuração, pistas, provas, testemunhos e diligências; uma denúncia ou suspeita não equivale automaticamente a prova.
- NPCs podem registrar boletins, denunciar e prestar depoimentos; denúncias anônimas preservam a identidade da fonte e podem orientar apuração.
- Cenas podem ser isoladas, protegidas e liberadas, com responsáveis, perímetro, motivo e trilha de auditoria.
- Perícia registra vestígios e cadeia de custódia: coleta, responsável, local, data, acondicionamento, transferências, análises e descarte.
- Impressões, DNA, imagens e demais vestígios só existem quando efetivamente coletados ou introduzidos pelo Mestre; não gerar provas automáticas para resolver casos.
- Câmeras públicas/privadas têm localização, cobertura, operador, disponibilidade e retenção conhecidos. Só podem fornecer registros do campo de visão e período em que estavam operacionais.

## 2.1. Integridade probatória e cadeia de custódia

- Cada evidência possui identidade imutável, caso/ocorrência de origem, tipo, descrição, método de obtenção, local confirmado, instante do mundo, responsável pela coleta, testemunhas quando houver e vínculo com o item/arquivo/vestígio preservado.
- Coleta, acondicionamento, lacre, armazenamento, acesso, transferência, análise, devolução e descarte são eventos separados e append-only. Registrar ator, instante, origem, destino, motivo, estado anterior/posterior e referência à evidência.
- Transferência de custódia exige entrega e recebimento identificados. Não aceitar responsável ausente, sequência impossível, transferência sobreposta ou mudança de local sem evento correspondente.
- Material digital mantém referência ao original preservado, tamanho/tipo, hash de integridade quando aplicável, origem e trilha de extração. Análises geram derivados vinculados ao original; nunca substituem silenciosamente o arquivo coletado.
- A evidência pode estar coletada, lacrada, armazenada, em trânsito, em análise, devolvida, descartada, contestada ou com cadeia comprometida. Estado incompatível bloqueia ações que dependam de custódia válida.
- Quebra, lacre violado, acesso não autorizado, contaminação ou divergência não apaga a evidência: registra incidente, marca a cadeia como comprometida/contestada e exige revisão fundamentada do Mestre/autoridade competente.
- Correção de descrição, classificação ou metadado é novo evento com valor anterior, valor corrigido, autor, motivo e data; não editar nem excluir o registro histórico.
- Acesso a evidência e prontuário investigativo é restrito por papel, jurisdição, atribuição e sigilo do caso. Consultas, exportações, cópias e alterações sensíveis também entram na auditoria.

## 3. Suspeitos, abordagens e mandados
- Suspeitos podem ser identificados, procurados, abordados, interrogados e reconhecidos conforme evidências e regras do cenário.
- Abordagens, buscas, apreensões e prisões registram fundamento, agentes, envolvidos, local, resultado e evidências.
- Mandados de busca e prisão exigem autorização válida conforme o sistema jurídico configurado; registrar autoridade emissora, escopo, alvo, validade e execução.
- O sistema não deve converter automaticamente denúncia, reconhecimento incerto ou suspeita em culpa ou autorização legal.

## 4. Prisão e sistema penitenciário
- Prisões mantêm registro de custódia, fundamento, responsável, integridade, pertences, transferências, visitas e histórico.
- Presídios e unidades de custódia têm instalações, capacidade, funcionários, turnos, segurança, recursos e população efetivamente cadastrados.
- Entrada, transferência, soltura, fuga e outros eventos alteram a ocupação e geram auditoria.
- Fiança, liberdade provisória, cumprimento de pena e progressão dependem de decisão/regra legal registrada.
- Não inventar presídios, vagas, agentes, presos ou recursos para completar dados ausentes.

## 5. Justiça e representação
- Advogados podem representar jogadores e NPCs, registrar procurações, petições e atos processuais.
- Promotores e juízes conduzem acusações, audiências, decisões e julgamentos, conforme competências e regras do cenário.
- Processos vinculam ocorrência, partes, representantes, provas, testemunhos, mandados, audiências, decisões e recursos.
- Resultados possíveis incluem arquivamento, absolvição, condenação, multas, indenizações, fiança e penas, com fundamento e histórico.
- A condenação não deve ser inferida apenas da existência de uma ocorrência ou acusação.

## 6. Corrupção, abuso e organizações criminosas
- Corrupção, suborno, abuso de autoridade e desvios podem existir como eventos investigáveis, com envolvidos, indícios, provas e apuração interna.
- Facções e organizações criminosas possuem membros, hierarquia, vínculos, recursos, atividades, áreas de influência e disputas quando estabelecidos no mundo.
- Território de influência não altera a árvore territorial oficial da campanha.
- Relações e atividades criminosas devem afetar rotinas, riscos, economia, ocorrências e comportamento dos NPCs sem expor informação oculta aos jogadores sem percepção ou evidência.

## 7. Mapa, visibilidade e Mestre
- Mapa pode apresentar delegacias, unidades prisionais, cenas isoladas, ocorrências, equipes e deslocamentos conforme permissões.
- Jogadores veem apenas informações que seus personagens percebem ou obtêm legitimamente; dados investigativos, identidades protegidas e operações sigilosas permanecem restritos.
- Mestre pode criar e editar ocorrências, investigações, pistas, provas, mandados, processos, unidades e equipes, com autoria e histórico.
- Locais e posições dependem de dados confirmados; não inventar coordenadas ou instalações.
- Toda ação administrativa deve registrar autor, instante, motivo, valores anteriores e posteriores quando aplicável.

## 8. Integrações
- SERV-1: chamados, despacho, bombeiros, saúde, atendimento e incidentes.
- TRANSPORTE-1: viaturas, deslocamentos, bloqueios, acidentes e fiscalização viária.
- CIDADE-1: população, residências, empregos, instalações e rotinas dos NPCs.
- NPC-INTERACAO-1: diálogo, denúncias, testemunhos, intimidação, reconhecimento e relações.
- ECONOMIA-1: multas, fianças, indenizações, salários, custos operacionais e registros financeiros.
- POL-2A/POL-2B: políticas, permissões, jurisdição, auditoria e controles existentes.
- Mapa/NAV/N-VIVO: posição, rotas, proximidade, visibilidade e movimentação.

## 9.1. Estados e autoridade processual

- Cada caso, investigação, mandado e custódia possui estado explícito, autor responsável e transições permitidas. Encerramento, arquivamento, reabertura, suspensão e transferência preservam o histórico e exigem fundamento.
- Competências, prazos, requisitos de mandado, fiança, audiência e recurso são parâmetros do sistema jurídico configurado para a campanha; não presumir legislação real nem conceder poderes a agente sem competência cadastrada.
- Suspeito, indiciado, acusado e condenado são situações distintas. A ocorrência, denúncia, reconhecimento ou prisão não altera automaticamente o estado de culpa.
- Mandado deve vincular autoridade emissora, fundamento, alvo, local/objeto autorizado, escopo, validade e estado de execução. Expiração, revogação ou cumprimento impede nova execução.
- Acesso do Mestre para intervenção administrativa não apaga sigilo ou cadeia de custódia: registrar autoria, motivo e valores anteriores/posteriores, preservando as evidências originais.

## 9. Integridade, privacidade e desempenho
- Garantir controle de acesso por papel, jurisdição e sigilo do caso; registrar consultas e alterações sensíveis.
- Preservar cadeia de custódia e histórico imutável de eventos probatórios relevantes.
- Reprocessamentos não podem duplicar ocorrências, provas, mandados, custódias, multas ou lançamentos financeiros.
- Simulação deve continuar sem jogadores conectados, com processamento seletivo por evento, área e relevância.
- Testes devem cobrir permissões, sigilo, cadeia de custódia, jurisdição, estados processuais, auditoria, idempotência e falhas.
- Testes de persistência devem usar SQLite temporário/descartável, nunca o banco real da campanha.

## 10. Critérios de aceite
1. Chamados são classificados e encaminhados a equipes realmente disponíveis e jurisdicionadas.
2. Ocorrências vinculam envolvidos, local, testemunhos, evidências e estado de investigação.
3. Denúncias anônimas não são convertidas automaticamente em prova ou culpa.
4. Isolamento de cena e cadeia de custódia mantêm responsáveis e histórico.
5. Câmeras respeitam cobertura, funcionamento e retenção.
6. Mandados exigem autorização e têm escopo/validade auditáveis.
7. Custódia e transferências atualizam ocupação e histórico sem duplicidade.
8. Processos suportam representação, acusação, audiência, decisão e resultado fundamentado.
9. Facções e corrupção podem ser simuladas sem revelar segredos indevidamente.
10. Mestre controla os elementos com auditoria; jogadores recebem apenas informação permitida.
11. Dados ausentes não geram instalações, pessoas, provas ou coordenadas fictícias.
12. Testes usam banco descartável e cobrem segurança, integridade e desempenho.
13. Toda transferência de evidência exige remetente/destinatário e evento de entrega/recebimento; sequência inválida é recusada.
14. Violação de lacre, acesso indevido ou quebra de cadeia marca a evidência como contestada/comprometida sem apagar histórico.
15. Correções e análises preservam o original e registram autoria, motivo e vínculo com a versão anterior.
16. Usuários sem papel, jurisdição, atribuição ou sigilo não consultam nem exportam evidência; a tentativa é negada e auditada.
17. Mandado expirado, revogado ou fora do escopo não pode ser executado; a execução válida registra resultado e responsável.
18. Denúncia, suspeita, prisão e acusação não produzem condenação automática; transições processuais exigem autoridade e fundamento.

## Fora do escopo
Este contrato não autoriza alterar a geografia/territórios existentes, criar fatos probatórios automaticamente, povoar instalações fictícias, modificar o banco real da campanha ou declarar funcionalidades implementadas.


## Ampliação integral — ciclo policial, investigação, custódia e justiça

A segurança pública deve funcionar como uma cadeia completa de ocorrências e decisões, não como um gatilho que teleporta policiais ou declara suspeitos culpados. Cada etapa depende do que foi percebido, denunciado, registrado, investigado e autorizado.

### A. Instituições, órgãos e jurisdição

- Modelar delegacias, distritos, centrais de atendimento, unidades especializadas, perícia, corregedoria, centros de comando, tribunais, fóruns, promotorias, defensorias, escritórios de advocacia, unidades de custódia e presídios quando existirem/cadastrados.
- Cada órgão possui identidade, endereço confirmado, território/jurisdição explícita, hierarquia, responsável, quadro de pessoal, horários, instalações, recursos, especialidades, situação e histórico.
- Uma sede não implica jurisdição automática sobre toda a cidade. Regras territoriais e tipos de ocorrência devem ser configurados e auditáveis.
- Unidades podem atender mais de uma área ou especialidade somente por configuração explícita; conflitos de jurisdição devem ser resolvidos por regra e registrados.
- Agentes e funcionários são NPCs com cargo, função, escala, turno, qualificação, vínculo, mandato, equipamento autorizado, superior, disponibilidade, histórico e relações.
- Não inventar delegacias, agentes, viaturas, equipamentos, armas, laboratórios ou instalações para preencher ausências de dados.

### B. Chamados, denúncias e central de atendimento

- Canais de entrada incluem 911/aplicativo diegético, telefone, denúncia presencial, comunicação de NPC, alarme, testemunha, vítima, estabelecimento e serviços parceiros, conforme infraestrutura e meios existentes.
- Chamado registra local conhecido, natureza, risco, horário do mundo, solicitante, canal, relato original, estado, anexos, testemunhas e histórico.
- Diferenciar observação direta, relato de terceiros, suspeita, boato, denúncia anônima, chamado falso e evento confirmado.
- Central pode pedir esclarecimentos, classificar prioridade, correlacionar chamadas duplicadas, encaminhar a órgão e manter pendência quando informação for insuficiente.
- Denúncia anônima protege identidade na projeção pública, mas o Mestre mantém trilha de autoridade conforme regra de privacidade.
- Ausência de telefone, bateria, sinal, internet, cobertura ou possibilidade física de falar afeta o canal. NPC pode procurar outro meio se houver alternativa real.
- Trote, chamada falsa, relato equivocado, chamada abandonada, emergência simultânea e solicitante incapacitado são casos válidos.

### C. Escalas, recursos e despacho

- Elegibilidade exige órgão ativo, agente vivo/aprovado, vínculo e mandato válidos, turno/escala cobrindo o horário, qualificação para ocorrência, ausência de afastamento e recurso compatível.
- Turnos que atravessam meia-noite, folgas, férias, licenças, afastamentos, troca de plantão, atraso e sobreaviso precisam ser tratados.
- Recurso inclui viatura, equipamento, kit, comunicação e equipe; referência ao ativo não transfere posse nem cria disponibilidade.
- Despacho reserva agentes e ativos atomicamente para impedir dupla alocação.
- Seleção considera gravidade, jurisdição, distância, rota NAV, trânsito, risco, especialidade, recursos e chamadas concorrentes.
- Sem agente, recurso, jurisdição, rota ou configuração válida, despacho permanece pendente/sem capacidade com motivo; não inventa solução.
- Deslocamento progride pelo NAV/relógio; chegada exige confirmação de destino e atualização canônica do local.

### D. Atendimento no local e proteção

- Ao chegar, equipe avalia risco, vítimas, suspeitos, testemunhas, ambiente, necessidade de saúde/bombeiro e possibilidade de reforço.
- Pode proteger vítimas, separar envolvidos, chamar ambulância, controlar acesso, preservar cena, evacuar ou solicitar unidade especializada.
- A decisão é limitada a treinamento, recursos, autoridade, informação e contexto; agente pode errar, desistir, pedir apoio ou recuar.
- A cena tem perímetro, áreas de acesso, responsável pela preservação, registro de entrada/saída, evidências e alterações.
- Não transformar toda denúncia em prisão nem presumir que policial sabe quem cometeu o fato.
- Jogadores e NPCs seguem as mesmas regras básicas, respeitando assimetrias justificadas de informação e autoridade.

### E. Investigação e gestão do caso

- Caso investigativo reúne ocorrências, vítimas, suspeitos, testemunhas, locais, linhas de investigação, evidências, diligências, investigadores e prazos.
- Evidência possui tipo, origem, coletor, data/local, método de obtenção, cadeia de custódia, integridade, vínculo ao caso e acesso.
- Tipos podem incluir relato, impressão, amostra biológica, gravação, fotografia, documento, registro telefônico, item apreendido e dado de câmera, somente quando realmente obtidos.
- Evidências devem permitir contestação, invalidação, perda, contaminação, contradição e interpretação equivocada; não são automaticamente conclusivas.
- Perícia registra solicitação, especialidade, fila, equipe, material, laudo, limitações e conclusão com grau de confiança.
- Investigadores podem realizar entrevista, diligência, busca autorizada, consulta a registro permitido, vigilância configurada e confronto de versões.
- Suspeito pode ser desconhecido, identificado, procurado, localizado, interrogado, liberado, detido ou descartado, com histórico das razões.
- Linha investigativa pode ser aberta, suspensa, encerrada por falta de evidência ou reaberta com nova informação.

### F. Testemunhas, vítimas e depoimentos

- Testemunhas só relatam o que perceberam ou souberam por fonte identificável, com local, momento, condições de visibilidade/audição e limitações.
- Memória pode ser incompleta, distorcida, influenciada por medo, estresse, relação ou passagem do tempo; isso não transforma automaticamente testemunho em mentira.
- NPC pode recusar, pedir proteção, solicitar anonimato, mentir, omitir, cooperar ou mudar versão, registrando a evolução e motivo conhecido.
- Vítimas possuem estado, necessidade médica, dano, vínculo com a ocorrência, proteção, notificação e possibilidade de atendimento/indenização conforme regra.
- Reconhecimento de suspeito exige condições de observação, informação e procedimento definido; não inferir identidade pela simples proximidade.
- Depoimentos preservam versão original e complementos, sem edição destrutiva.

### G. Câmeras, vigilância e fontes técnicas

- Câmeras públicas/privadas só existem em locais cadastrados, com campo de visão, orientação, qualidade, gravação, retenção, energia, conectividade e proprietário definidos.
- Uma câmera não registra tudo ao redor; paredes, ângulos, distância, iluminação, clima, falhas e capacidade de armazenamento limitam evidência.
- Consulta exige autorização, motivo, responsável, caso e registro de acesso; imagens podem ser indisponíveis, sobrescritas ou incompletas.
- Dispositivos de alarme, sensores, registros digitais e telecomunicações seguem permissões e cobertura própria; não permitir vigilância universal sem infraestrutura.
- Extração e análise de dados preservam fonte, método, integridade e cadeia de custódia.

### H. Busca, apreensão, prisão e direitos processuais

- Abordagem, revista, busca, apreensão, condução e prisão possuem pré-condições, autoridade, fundamento, local, alvo e registro.
- Mandado de busca/prisão exige autoridade competente, escopo, validade temporal, finalidade e execução registrada, conforme regras jurídicas da campanha.
- Prisão não significa condenação. Registrar motivo, agente responsável, horário, local, pessoa, direitos, itens apreendidos, testemunhas e destino de custódia.
- Pessoa detida mantém estado, saúde, pertences, acesso/limites de comunicação, visitas e movimentações conforme regra.
- Transferência exige unidade destinatária com vaga, equipe, veículo e rota; chegada é confirmada no NAV.
- Fuga, erro de identificação, prisão indevida, resistência, ferimento, corrupção ou abuso de autoridade podem ocorrer como eventos rastreáveis, não como resultado automático.

### I. Custódia e sistema prisional

- Delegacias e presídios possuem capacidade finita, celas, áreas, equipe, turnos, segurança, serviços de saúde, alimentação, visitas e transferências.
- Registro de custódia acompanha entrada, triagem, pertences, alojamento, movimentações, incidentes, atendimentos, visitas e saída.
- Lotação, falta de pessoal, falha de infraestrutura, emergência ou risco afetam operação; não criar vagas ou guardas fictícios.
- Detentos podem ter relações, conflitos, aliados, riscos, necessidades e histórico, respeitando nível de detalhe e segurança da campanha.
- Fiança, soltura, transferência, cumprimento de pena e liberdade dependem de decisão/condição válida, não de timer genérico sem fundamento.

### J. Advogados, promotoria, defesa e tribunais

- Advogados representam jogadores/NPCs mediante vínculo e autorização, com agenda, honorários, procuração/mandato, casos e conflitos de interesse.
- Promotores/acusação analisam evidências e formalizam acusações dentro de competência e prazo.
- Defensoria e defesa podem contestar prova, requerer diligências, apresentar versões e acompanhar audiência.
- Juízes conduzem audiências, analisam pedidos e decidem conforme evidência, procedimento e regras configuradas.
- Processos possuem número, partes, objeto, acusações, provas, petições, agenda, audiências, decisões, recursos e estado.
- Audiências dependem de participantes, intimação, local, horário e disponibilidade; ausência gera consequência definida.
- Julgamento deve distinguir alegação, prova, decisão, condenação, absolvição, multa, indenização, restrição e pena.
- Recursos e revisões podem alterar decisões por nova evidência ou procedimento previsto, preservando histórico.

### K. Consequências e execução de decisões

- Multas, indenizações, fiança, custas, honorários, penas, restrições e obrigações são vinculadas a decisão/ato válido e lançamentos/estados correspondentes.
- Pagamentos usam ledger, parcelas, vencimentos, comprovantes e inadimplência; não criar nem apagar saldo.
- Cumprimento de pena é temporal e integrado ao relógio ativo, custódia, trabalho/atividades, saúde e visitas conforme regras.
- Morte, fuga, absolvição, prescrição, soltura, indulto ou revisão exigem eventos explícitos e auditoria.
- Consequência reputacional e social depende do conhecimento de NPCs, facções e imprensa; não divulgar automaticamente processo sigiloso.

### L. Corrupção, abuso e integridade institucional

- Policiais, funcionários, peritos, promotores, advogados e autoridades podem ter interesses, relações, pressões e vulnerabilidades, mas não presumir corrupção universal.
- Suborno, vazamento, abuso de autoridade, negligência, falsificação e obstrução são ações/eventos rastreáveis, com autor, beneficiário, evidência, risco e consequência.
- Corregedoria/investigação interna pode receber denúncia, abrir caso, afastar agente, auditar registros e encaminhar processo.
- Facções e organizações podem infiltrar instituições quando isso for estabelecido no mundo, mantendo compartimentação e conhecimento limitado.

### M. Segredo sobrenatural e acesso

- Polícia comum não identifica automaticamente Vampiro, Lobisomem ou Meta-humano. Descoberta exige observação/evidência/experiência legítima e regras aprovadas.
- Casos sobrenaturais podem ser classificados, desviados, encobertos ou encaminhados a célula especializada somente se essa estrutura existir na campanha.
- Agentes e instituições não compartilham identidade secreta globalmente; concessão de conhecimento é granular e auditável.
- Notícias, mapas, buscas, painéis e exportações não devem vazar natureza, identidade, localização ou evidência restrita.

### N. Controle do Mestre e critérios adicionais de aceite

1. Todo chamado e caso possui ciclo de vida com estados, responsáveis e histórico.
2. Denúncia continua sendo relato, não prova automática.
3. Despacho respeita escala, jurisdição, recursos, distância, rota e reserva concorrente.
4. Investigação mantém evidência com origem, integridade, cadeia de custódia e permissões.
5. Câmeras só entregam imagens do campo de visão/tempo de retenção real.
6. Prisão, busca, custódia, audiência e condenação têm fundamento e etapa explícita.
7. Advogados, promotores e juízes têm papel e autoridade diferenciados.
8. Processos e sanções atualizam dinheiro/estado/agenda sem duplicidade.
9. Corrupção e erro são possíveis, mas sempre rastreáveis e sem pressuposto universal.
10. Jogadores e NPCs sofrem consequências com regras equivalentes.
11. O Mestre pode revisar cada etapa e corrigir com trilha de auditoria.
12. Testes cobrem falsos relatos, testemunha contraditória, evidência contaminada, mandado expirado, agente indisponível, jurisdição conflitante, custódia lotada, fuga, absolvição, recurso, segredo sobrenatural e restore.

