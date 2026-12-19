# Contrato CIDADE-1 — povoamento, infraestrutura e vida autônoma dos NPCs

**Release:** v1.1.4  
**Tipo:** contrato funcional/documental; não declara funcionalidades implementadas.

## Objetivo

Definir a cidade como um ambiente persistente, povoado e operacional, no qual instalações, vias, transporte, serviços, economia e NPCs se relacionam no mapa e continuam funcionando sem jogadores próximos.

## 1. Povoamento e dados geográficos

O sistema deve permitir importar, quando houver fonte confiável e cobertura disponível:

- empresas, lojas, mercados e demais estabelecimentos;
- escolas, universidades e prédios públicos;
- ruas, avenidas, cruzamentos e sentidos de circulação;
- linhas, estações e pontos de transporte público;
- redes de água, energia e saneamento, somente quando os dados existirem;
- cemitérios, necrotérios e serviços funerários;
- postos de combustível e oficinas;
- bancos, caixas eletrônicos e instituições financeiras;
- hotéis, restaurantes, bares e casas noturnas;
- residências e edifícios habitacionais.

### Regras obrigatórias de integridade

1. O Mestre pode cadastrar instalações manualmente e posicioná-las no mapa.
2. O Mestre pode corrigir endereço, posição e território de qualquer instalação.
3. Não inventar coordenadas para locais sem localização confirmada. Local sem coordenada permanece sem posição geográfica confirmada e deve ser identificável como tal.
4. Toda instalação deve estar vinculada a um dos territórios já existentes na campanha, sem criar, renomear ou reorganizar territórios automaticamente.
5. Importações externas devem preservar alterações manuais do Mestre. Conflitos devem ser apresentados para revisão, nunca resolvidos sobrescrevendo silenciosamente o dado manual.
6. Registrar origem, identificador externo quando houver, data de coleta/atualização, confiança e histórico de alterações.
7. Detectar duplicidades e inconsistências sem apagar registros automaticamente.
8. Importações devem ser idempotentes, auditáveis e executadas sem modificar a base real da campanha durante testes.
9. Ausência de dados externos não autoriza preencher o mapa com estabelecimentos, endereços ou coordenadas fictícias. Instalações fictícias só podem ser criadas explicitamente pelo Mestre.

## 2. Identidade e vida dos NPCs

Cada NPC deve possuir identidade persistente e, quando conhecido, residência/endereço próprio. NPC sem moradia deve poder procurar uma residência adequada; não atribuir endereço inventado como se fosse real.

Os NPCs devem poder:

- constituir famílias, relacionamentos e amizades;
- nascer, envelhecer e morrer;
- possuir profissão, emprego, salário, jornada e local de trabalho;
- procurar emprego, trocar de emprego e ficar desempregados;
- sair de casa, deslocar-se ao trabalho e retornar conforme rotinas;
- estudar em escolas e universidades;
- comprar bens e serviços em estabelecimentos;
- pagar aluguel, contas, impostos e dívidas;
- frequentar bares, restaurantes, igrejas e espaços de lazer;
- adoecer e procurar hospitais e postos de saúde;
- cometer crimes, denunciar crimes e testemunhar ocorrências;
- ser investigados, presos e submetidos ao fluxo de justiça;
- reagir a incêndios, acidentes, violência e desastres;
- fugir, abrigar-se, esconder-se, ajudar e socorrer outras pessoas;
- guardar memória de acontecimentos relevantes e adaptar comportamento a experiências.

Rotinas devem variar conforme profissão, jornada, necessidades, relações, recursos, saúde, segurança e acontecimentos. Não tratar NPCs como marcadores estáticos sem estado ou comportamento.

## 2.1. Identidade canônica, residência e ciclo de vida

- NPC é uma identidade canônica persistente, reutilizada por ficha, relações, família, emprego, inventário, finanças, saúde, ocorrências, transporte e mapa. Importar uma pessoa/registro externo não cria automaticamente outro NPC quando já existir vínculo confirmado; correspondências incertas ficam pendentes para o Mestre.
- Não duplicar um NPC para representar simultaneamente morador, funcionário, paciente, passageiro ou agente público. Esses papéis são vínculos/estados da mesma identidade.
- Cada NPC pode ter no máximo uma residência principal ativa por instante do mundo, com histórico de entrada/saída, moradores, titularidade/ocupação e origem do endereço. Mudança de endereço encerra o vínculo anterior e abre o novo sem apagar histórico; coabitação é permitida quando registrada.
- NPC sem residência confirmada não recebe endereço fictício. Quando a simulação precisar posicioná-lo, usar primeiro residência confirmada; na ausência dela, somente instalação/local residencial já cadastrado e elegível. Sem local válido, permanecer sem posição confirmada e não surgir em coordenada aleatória.
- Emprego possui vínculo, empregador, local de trabalho, função, remuneração, jornada, início/fim e situação. Jornadas incompatíveis, contratação duplicada e vínculo encerrado não podem continuar gerando salários, viagens ao trabalho ou acesso a instalações.
- Estados de vida e disponibilidade são distintos: ativo, ausente/desaparecido, hospitalizado, sob custódia, incapacitado e falecido, conforme eventos válidos. Um NPC falecido não executa rotinas, recebe salário, compra, dirige, aceita trabalho ou gera novos deslocamentos; eventos posteriores precisam ser explicitamente permitidos pelo cenário.
- Nascimento, morte, hospitalização, prisão, mudança, contratação e desligamento são transições datadas e auditáveis. Correções do Mestre registram motivo e estado anterior/posterior; não reescrevem silenciosamente eventos passados.
- Família e relações apontam para IDs canônicos e mantêm estado/validade; término, falecimento ou mudança altera a relação sem apagar o histórico compartilhado.

## 3. Mobilidade e mapa

NPCs devem deslocar-se usando os meios disponíveis e compatíveis com a cidade: caminhada, ônibus, metrô, trem, táxi, Uber/transporte por aplicativo, motocicleta e automóvel.

Deslocamentos devem respeitar vias e sentidos, rede de transporte, distância, território, tempo, disponibilidade e condições de circulação. Acidentes, obras, bloqueios e ocorrências podem alterar trajetos. O estado e a posição dos NPCs/veículos devem ser representados no mapa conforme as regras de visibilidade e proximidade da mesa; não revelar automaticamente entidades distantes que os personagens não poderiam perceber.

## 4. Simulação persistente

A cidade deve continuar evoluindo mesmo quando nenhum jogador estiver próximo ou conectado. Emprego, deslocamentos, consumo, pagamentos, saúde, relações, incidentes e serviços devem produzir mudanças coerentes e persistentes.

A implementação pode usar processamento por eventos, agendas e atualização por relevância para suportar escala, mas não pode transformar a ausência de jogadores em pausa geral da simulação. Deve evitar duplicar pagamentos, viagens, nascimentos, mortes ou atendimentos após reinícios e reprocessamentos.

## 4.1. Execução contínua, checkpoint e retomada

- Cada rotina/agenda registra o último instante do relógio do mundo efetivamente processado, versão da regra, próximo vencimento e chave de idempotência. O avanço é calculado pelo tempo do mundo, não pelo número de frames ou conexões de jogadores.
- Processar um período atualiza estado e checkpoint atomicamente. Reinício, execução concorrente ou repetição recupera o último checkpoint sem duplicar salário, compra, consumo, viagem, atendimento, nascimento ou morte.
- Retomada após período sem jogadores deve processar eventos vencidos em ordem determinística e respeitar limites/cotas de trabalho. Se houver atraso acumulado, dividir em lotes reentrantes sem pular consequências nem simular teletransporte.
- Relógio pausado, campanha pausada ou rotina suspensa deve preservar o checkpoint e não avançar atividades. Mudança de fuso/calendário ou velocidade do relógio não recalcula eventos já liquidados.
- A simulação deve ser seletiva por agenda, evento, território e relevância, mas o estado abstrato dos NPCs continua coerente fora da área visível; visibilidade não define existência nem pausa a vida do NPC.

## 5. Integração sistêmica

- Residências, empregos, escolas, comércios e serviços devem referenciar instalações e territórios válidos.
- Finanças dos NPCs devem integrar-se ao sistema econômico/ledger existente, com lançamentos rastreáveis e sem criar dinheiro silenciosamente.
- Saúde, polícia, bombeiros, transporte e serviços públicos devem integrar-se ao sistema de ocorrências e despacho, sem duplicar entidades ou fluxos já existentes.
- Ações de jogadores e do Mestre devem poder consultar e intervir nos sistemas conforme permissões; toda intervenção administrativa deve ser auditável.
- A simulação deve respeitar regras de visibilidade do mapa, proximidade e conhecimento dos personagens.

## 6. Critérios de aceite

1. Importar dados de exemplo com fonte e proveniência; reimportar não duplica instalações.
2. Corrigir manualmente posição/endereço/território e comprovar que uma atualização externa não sobrescreve a correção.
3. Instalação sem coordenada confirmada permanece sem coordenada inventada.
4. Validar vínculo de instalações aos territórios existentes da campanha sem alterar sua árvore territorial.
5. NPC sem residência procura moradia; NPC empregado tem local de trabalho, salário e jornada.
6. NPC executa rotina casa-trabalho-casa com rota compatível e estado persistente.
7. NPC pode consumir, pagar contas e ter saldo/dívidas coerentes e auditáveis.
8. NPC pode estudar, adoecer, procurar atendimento e interagir com ocorrências policiais/justiça.
9. Família e relações persistem e afetam comportamentos/rotinas.
10. NPCs e cidade continuam progredindo durante período sem jogadores conectados.
11. Reiniciar/reprocessar não duplica efeitos econômicos ou eventos já concluídos.
12. O mapa aplica regras de proximidade/visibilidade e não expõe NPCs distantes indevidamente.
13. Testes usam banco SQLite temporário/descartável; nenhuma homologação altera o banco real da campanha.
14. Cobrir testes de integração, API, persistência e navegador para os fluxos principais; CI verde não substitui revisão do diff e dos critérios.
15. Importação/reimportação e vínculos entre família, moradia, emprego, saúde e ocorrências reutilizam o mesmo ID canônico, sem duplicar NPC.
16. NPC possui no máximo uma residência principal ativa; mudança mantém histórico, e endereço desconhecido não produz posição fictícia.
17. NPC falecido ou em estado incompatível não executa rotina, recebe salário, compra, dirige ou inicia atividade vedada.
18. Reinício e execução simultânea da mesma agenda não duplicam eventos; checkpoint só avança junto com a aplicação atômica dos efeitos.
19. Período sem jogadores é recuperado por lotes determinísticos, sem pular eventos vencidos ou revelar posições ocultas.

## 7. Limites e dependências

Este contrato não afirma que os recursos já existem. A implementação deve primeiro auditar e reutilizar os sistemas existentes de mapa/NAV, territórios, locais, NPCs/N-VIVO, empregos, economia/ledger, transporte, ocorrências, polícia e serviços públicos. Não duplicar subsistemas nem alterar a geografia definida da campanha.

Separar a implementação em entregas pequenas e testáveis. Manter esta PR em Draft até que os fluxos cobertos pelos critérios de aceite estejam implementados, revisados e homologados.


## Ampliação integral — catálogo urbano, simulação da população e ciclo de vida

Esta ampliação torna explícitos os domínios que não podem ficar implícitos no termo genérico “NPC vivo”. O sistema deverá tratar a cidade como um conjunto de entidades conectadas por localização, tempo, capacidade, serviços e relações. Cada fluxo precisa alterar estado persistido e ser verificável pelo Mestre.

### A. Cadastro urbano e inventário de instalações

O cadastro urbano deve abranger, quando os dados existirem ou forem cadastrados pelo Mestre:
- Residências individuais, apartamentos, casas, prédios, conjuntos habitacionais, dormitórios, hotéis, motéis, pensões, albergues, abrigos e alojamentos.
- Comércio de varejo e atacado, mercados, mercearias, shoppings, lojas de conveniência, feiras, galerias, depósitos, armazéns e centros logísticos.
- Restaurantes, bares, cafés, padarias, lanchonetes, casas noturnas, clubes, espaços de entretenimento e serviços de alimentação.
- Empresas, escritórios, fábricas, indústrias, oficinas, concessionárias, postos, fazendas, centros de distribuição e canteiros de obra.
- Escolas, universidades, creches, bibliotecas, museus, centros culturais, cinemas, teatros, estádios, academias e clubes esportivos.
- Hospitais, clínicas, postos de saúde, laboratórios, farmácias, ambulatórios, unidades veterinárias e serviços de acolhimento.
- Delegacias, postos policiais, fóruns, tribunais, unidades de custódia, presídios, repartições e demais órgãos públicos.
- Quartéis de bombeiros, bases de resgate, abrigos de defesa civil, instalações municipais, depósitos e centros operacionais.
- Cemitérios, necrotérios, funerárias, crematórios, locais de culto e centros comunitários.
- Estações, terminais, paradas, pontos de táxi, garagens, estacionamentos, oficinas, pontos de abastecimento, portos, aeroportos e infraestrutura de transporte.
- Redes, subestações, antenas, centrais, reservatórios, estações de tratamento, galerias, hidrantes, bocas de lobo e demais ativos de infraestrutura disponíveis.
- Parques, praças, jardins, áreas verdes, florestas, corpos d’água e áreas naturais efetivamente confirmadas.

Cada instalação deve declarar tipo primário e funções secundárias, situação operacional, endereço, território, horários, capacidade conhecida, responsável, fonte, confiança, identificador externo e histórico. O mesmo estabelecimento não pode ser duplicado apenas por aparecer em mais de uma fonte. Um ponto sem endereço/posição confirmados permanece em estado desconhecido ou pendente, sem coordenada fabricada.

### B. Estrutura espacial de edifícios e interiores

- Distinguir endereço, terreno, edifício, bloco, andar, unidade, cômodo, entrada, acesso de serviço, garagem e espaço comum.
- Registrar a relação entre imóvel e território da campanha sem criar uma hierarquia territorial alternativa.
- Um edifício pode conter múltiplos usos, estabelecimentos e residências, mas cada unidade ocupável precisa de identificação e capacidade próprias.
- Entradas, portas, escadas, elevadores, corredores, passagens, portões e acessos restritos definem caminhos válidos. Não permitir deslocamento entre interiores sem conexão ou autorização.
- Locais subterrâneos, secretos ou restritos podem existir sem projeção pública; conhecimento de endereço, entrada e finalidade deve seguir ACL e percepção.
- Acessibilidade, escadas, elevadores, rampas e bloqueios devem afetar rotas de NPCs com necessidades específicas.
- O Mestre pode registrar a posição de um local sem mapa de fundo, mas deve ficar explícito que a posição é manual e não uma coordenada importada.

### C. População e geração de NPCs

- A campanha configura população inicial por espécie/natureza, tier, faixa etária, relevância, território e outros parâmetros autorizados pelo Mestre. Quantidades não são inventadas pelo sistema após a configuração.
- Geração de NPC deve ser idempotente: reiniciar o gerador, importar dados ou restaurar backup não cria cópias da mesma pessoa.
- NPC possui identidade persistente, origem, nome, aparência descritiva não sensível, espécie/natureza, tier, idade, estado de vida, residência, profissão, recursos, equipamentos, relações, família, objetivos, conhecimentos e histórico, respeitando o nível de detalhe necessário.
- A fábrica deve utilizar catálogos e Acervo existentes. Nunca preencher inventário, veículo, dinheiro, poder, defeito ou equipamento com dados aleatórios só para completar ficha.
- Regras de espécie, poderes, defeitos, morte, linhagem, habilidades e recursos especiais permanecem no ruleset e serviços canônicos; CIDADE-1 não cria uma segunda ficha nem um segundo motor de regras.
- Dados incompletos ficam explicitamente pendentes; a geração não pode converter ausência de informação em atributo factual.
- NPC comum, relevante, atuante, Boss, MVP e DEUS devem usar os níveis/tier já aprovados, sem confundir tier, natureza e papel social.
- O sistema deve suportar NPCs sem posição, sem endereço conhecido, desempregados, desabrigados, hospitalizados, custodiados, desaparecidos ou arquivados sem quebrar a simulação.

### D. Ciclo de vida e relações de família

- Estados de vida incluem nascimento/criação inicial, infância, juventude, idade adulta, envelhecimento, doença, incapacidade temporária, morte, morte definitiva e arquivamento, conforme regras da campanha.
- Nascimento, parentesco, filiação, adoção, tutoria, casamento, separação, dependência e guarda devem ser relações explícitas e auditáveis.
- NPCs podem formar família e domicílios, dividir orçamento, habitação, tarefas, compromissos e cuidados de dependentes.
- Mudanças de residência e relações precisam atualizar vínculos sem apagar eventos anteriores.
- Morte de NPC não apaga histórico, relações, bens, contratos, denúncias, fatos presenciados ou pendências; cada domínio aplica suas regras para sucessão, transferência e encerramento.
- A simulação não pode envelhecer, adoecer, mover ou matar NPC durante pausa/desligamento nem aplicar catch-up retroativo ao retornar.

### E. Necessidades, saúde e bem-estar cotidiano

- Considerar fome, hidratação, sanitário, sono, higiene, descanso, saúde, segurança, abrigo, sociabilidade e outras necessidades que o ruleset/campanha habilitar.
- Necessidades são atualizadas por tempo de mundo ativo e ações reais; a taxa e prioridade devem vir da regra canônica, não de valores duplicados no módulo da cidade.
- Vampiros e outras naturezas especiais usam necessidades próprias quando definidas; não forçar necessidades fisiológicas incompatíveis nem criar equivalências não aprovadas.
- O NPC identifica opções realmente existentes e alcançáveis: casa, banheiro, mercado, restaurante, posto de saúde, hospital, abrigo ou serviço. A existência de um tipo genérico na cidade não prova que exista uma unidade disponível.
- A decisão considera distância, rota, horário, capacidade, dinheiro, estoque, estado de saúde, risco, transporte, vínculo e urgência.
- Se não houver opção válida, o NPC pode esperar, improvisar apenas quando houver ação/regra válida, pedir ajuda, procurar alternativa ou sofrer consequência definida; nunca teletransportar ou consumir recurso sem aquisição/posse.
- A chegada é pré-condição para consumir serviço de destino. Viagens interrompidas, canceladas ou com rota inválida não podem consumir o serviço como se a chegada tivesse ocorrido.

### F. Rotinas, agenda e compromissos

- Cada NPC pode ter agenda semanal e exceções pontuais, incluindo sono, higiene, refeições, trabalho, estudo, deslocamentos, compras, lazer, consultas, compromissos familiares e tarefas.
- Agenda é contextual: turno de trabalho, idade, profissão, distância, clima, saúde, feriados, eventos, relações e recursos alteram prioridade e execução.
- Compromissos possuem janela, duração, local, prioridade, participantes, pré-condições, estado e resultado.
- Conflitos de agenda devem ser resolvidos por prioridade e decisão do NPC, podendo atrasar, cancelar, reagendar ou faltar com motivo persistido.
- NPCs não devem estar simultaneamente em dois locais ou executando ações incompatíveis.
- Rotinas recorrentes não podem gerar trabalho, pagamento, consumo, relacionamento ou evento duplicado em cada tick.

### G. Trabalho e vida profissional

- Profissão exige função, qualificação, local, vínculo empregatício, jornada, salário, instrumentos/equipamentos necessários, autorização, escala e supervisor quando aplicável.
- O NPC só executa atividade para a qual possui qualificação e os equipamentos/autorizações exigidos pela matriz profissão × equipamento.
- Ponto, presença, atraso, ausência, licença, folga, afastamento, demissão, promoção, mudança de função e pagamento devem ser rastreáveis.
- Salário decorre de vínculo e período trabalhado segundo contrato; não criar dinheiro por presença fictícia nem pagar duplicado em reexecução.
- Desemprego pode disparar procura de vagas, entrevistas, treinamento, bicos e ajuste de despesas, mas contratação depende de vaga, requisitos e aceite.
- Local fechado, sem energia, sem estoque, sem equipe ou interditado não pode continuar operando normalmente.

### H. Mobilidade e deslocamento cotidiano

- Caminhada, transporte público, táxi, aplicativo, moto, carro, bicicleta, carona e veículos de serviço devem ser escolhidos somente quando modalidade, ativo, motorista, rota e condição estiverem disponíveis.
- Viagem guarda origem canônica, destino, caminho/trecho, modalidade, duração/ETA, estado, motivo, recursos reservados e histórico.
- O NPC permanece em trânsito até chegada válida; atualiza a localização canônica apenas conforme progresso confirmado pelo motor NAV.
- Mudança de destino, interrupção, acidente, bloqueio, veículo indisponível, falta de combustível ou perda de autorização gera replanejamento/cancelamento auditado.
- Não presumir velocidade ou conectividade de rota onde grafo físico não existe; sem rota válida, informar bloqueio ou falta de dados.

### I. Comportamento, objetivos e autonomia limitada

- NPCs possuem objetivos de curto, médio e longo prazo, prioridades, preferências, receios, vínculos, personalidade, memória e limites de conhecimento.
- O planejador escolhe somente ações permitidas por regras, contexto, alcance, horário, capacidade, recursos, autorização e risco.
- Cada ação tem proposta, validação, execução, resultado e evento persistido. Narrativa não substitui alteração real do estado.
- NPC pode falhar, desistir, mudar de ideia, mentir, negociar, adiar, procurar ajuda e escolher alternativas sem garantir sucesso.
- A autonomia cria histórias secundárias e consequências, mas nunca altera a história central nem decisões exclusivas do Mestre.
- Segredos e objetivos de organizações permanecem compartimentados por personagem/facção; ser membro ou trabalhar em um local não concede conhecimento automático.

### J. Processamento, escalabilidade e consistência

- O processamento deve usar ciclos orçamentados por campanha, relevância, proximidade, atividade e prioridade; não executar um agente de IA por NPC a cada segundo.
- População numerosa deve usar paginação/keyset, projeção mínima, filas duráveis e atualizações incrementais. Nunca carregar todas as fichas, locais ou memórias numa única consulta de tela.
- A simulação de NPC fora de foco pode ser agregada, desde que preserve resultados determinísticos e reconciliação quando voltar à cena; não pode inventar eventos detalhados impossíveis de justificar.
- Jobs e eventos precisam de chave idempotente, estado retomável, retry controlado, dead-letter/erro auditável e cancelamento seguro.
- Escritas de localização, recursos, agenda, pagamentos e relacionamentos devem ser atômicas quando compõem uma ação.
- Congelamento salva checkpoint consistente e impede progresso de relógio, necessidades, viagens, folha, estoque e eventos. Descongelamento é explícito e retoma do mesmo instante lógico.
- Exportação, importação, snapshot e restore devem preservar identidade, estado, vínculos, agendas, rotinas, conhecimento e histórico, sem duplicações.

### K. Visão e operações do Mestre

- O Mestre pode localizar NPC por nome, ID, endereço, território, profissão, atividade, espécie conhecida, situação, vínculo, organização e estado de vida.
- O Mestre pode inspecionar rotina atual/próxima, necessidades, residência, trabalho, agenda, viagem, relações, recursos, histórico e motivos de decisões.
- O Mestre pode corrigir dados, criar/arquivar NPC, alterar endereço/posição, mover, interromper viagem, atribuir tarefa, ajustar agenda e intervir em evento, sempre com autor, motivo e antes/depois.
- Jogadores não podem usar endpoints ou filtros administrativos para descobrir população global, destino privado, ficha, segredo ou posição de NPC não perceptível.
- A tela deve distinguir Jogador e NPC, NPC sem localização, NPC em viagem, NPC indisponível, NPC oculto e NPC visível ao observador.

### L. Critérios adicionais de aceite

1. Um NPC percorre um dia de rotina com estados persistidos e sem ações incompatíveis simultâneas.
2. Necessidades consomem tempo e recursos segundo o motor canônico; a pausa congela todos os efeitos.
3. NPC procura e usa apenas moradia, emprego, transporte, comércio e serviços realmente disponíveis.
4. Vínculos de residência, emprego, família, propriedade e organização são consistentes e auditáveis.
5. Viagens usam NAV real, avançam por trechos e não teleportam nem concluem antes da chegada.
6. Falhas de rota, estabelecimento fechado, falta de dinheiro, estoque, profissional ou veículo produzem alternativa/espera/falha rastreável.
7. NPCs possuem conhecimento individual; informação não se propaga globalmente sem canal/evento.
8. Geração, ciclos, pagamentos, consumo, eventos e restauração são idempotentes.
9. O Mestre consegue consultar e corrigir o estado completo sem expor essa projeção ao jogador.
10. Testes de carga cobrem população grande, paginação, orçamento por ciclo, atrasos, retentativas, pausa, crash e restore.

