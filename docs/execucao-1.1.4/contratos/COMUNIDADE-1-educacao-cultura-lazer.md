# COMUNIDADE-1 — Educação, cultura, lazer e vida comunitária

**Escopo:** contrato funcional para Mestre RPG 1.1.4.  
**Origem:** Quiz 15 — Educação, cultura, lazer e vida comunitária (20 requisitos selecionados).  
**Tipo desta PR:** documentação de requisitos; não implementa código, rotas, banco, telas ou simulação.

## Objetivo

Definir instituições educacionais, culturais, esportivas e comunitárias como partes vivas e persistentes da cidade. Essas instituições possuem instalações, funcionários, horários, capacidade, serviços, calendários, custos e usuários. NPCs frequentam atividades de acordo com idade, matrícula, interesses, recursos, localização, horários, relações e acontecimentos, mesmo quando os jogadores não estão próximos.

## Requisitos funcionais confirmados

1. Escolas possuem prédios, salas, direção, professores, funcionários e capacidade de alunos.
2. Escolas funcionam com calendários, turnos, horários, aulas e períodos letivos.
3. NPCs crianças e jovens frequentam escolas conforme idade, residência e matrícula.
4. NPCs adultos podem estudar, fazer cursos e buscar formação profissional.
5. Professores e funcionários possuem salários, jornadas, escalas e rotinas.
6. Alunos possuem frequência, desempenho, avaliações, histórico e progressão escolar.
7. Faltas, abandono escolar e dificuldades de aprendizagem podem afetar a vida dos NPCs.
8. Universidades possuem cursos, departamentos, professores, turmas e calendários acadêmicos.
9. Bibliotecas possuem acervo, funcionários, horários, empréstimos e usuários.
10. Centros culturais oferecem cursos, oficinas, exposições e atividades comunitárias.
11. Museus possuem acervos, exposições, funcionários, visitantes e horários de funcionamento.
12. Cinemas, teatros e casas de espetáculo possuem programação, sessões, ingressos e equipes.
13. Estádios, academias e centros esportivos oferecem atividades, competições e treinamento.
14. Clubes e associações possuem membros, regras, instalações, mensalidades e eventos.
15. Praças e parques recebem atividades, encontros, apresentações e eventos públicos.
16. Festas, shows, feiras e eventos possuem organização, participantes, estrutura, custos e programação.
17. NPCs frequentam atividades de lazer conforme interesses, dinheiro, idade, horários e localização.
18. NPCs formam grupos, clubes, coletivos e associações com objetivos e relações próprias.
19. Eventos comunitários podem gerar encontros, conflitos, oportunidades de trabalho e mudanças na rotina da cidade.
20. O Mestre pode criar instituições, cursos, eventos, atividades, calendários e programações pelo mapa.

## Modelo de domínio

### Instituições e instalações
- Tipos incluem escolas, universidades, bibliotecas, centros culturais, museus, cinemas, teatros, casas de espetáculo, estádios, academias, clubes, associações, praças e parques.
- Cada instituição possui identificação persistente, tipo, endereço/território, instalações, capacidade, horários, calendário, serviços/atividades, situação operacional, responsáveis e histórico.
- Escolas e universidades podem conter unidades, departamentos, cursos, salas, turmas e períodos letivos.
- Não criar instituições, prédios, salas, cursos, acervos, funcionários ou coordenadas fictícias para preencher lacunas de dados.
- O Mestre pode cadastrar, corrigir e posicionar instituições manualmente, respeitando a estrutura territorial existente; atualizações externas não podem sobrescrever suas alterações.

### Educação básica e superior
- Matrícula associa aluno, instituição, turma/curso, período, situação, calendário e responsável quando aplicável.
- Crianças e jovens NPCs são encaminhados a instituições compatíveis com idade, residência, vagas e regras de matrícula configuradas.
- Adultos NPCs podem buscar educação formal, cursos livres e formação profissional conforme objetivos, disponibilidade, custo, pré-requisitos e deslocamento.
- Turmas possuem capacidade, horários, disciplinas/atividades, docentes e local de realização.
- Professores e funcionários são NPCs com função, qualificação, vínculo, remuneração, jornada, escala, disponibilidade e histórico.
- Aulas, frequência, avaliações, desempenho, histórico, progressão e conclusão são registros persistentes.
- Faltas e dificuldades podem gerar consequências graduais, apoio, recuperação, mudança de turma ou abandono, segundo regras explícitas; não aplicar punições arbitrárias.
- A frequência deve considerar calendário, ausências justificadas, indisponibilidade institucional, transporte, saúde e eventos pertinentes.

### Bibliotecas e acervos
- Bibliotecas possuem catálogo/acervo, exemplares ou recursos, classificação, disponibilidade, conservação, equipe, horários e regras de acesso.
- Usuários podem consultar, reservar e emprestar itens de acordo com disponibilidade, cadastro e regras da instituição.
- Empréstimos registram usuário, item, retirada, prazo, devolução, renovação e pendências, sem permitir que o mesmo exemplar esteja emprestado a vários usuários simultaneamente.
- Museus mantêm acervos, exposições, conservação, curadoria, equipe, visitantes, capacidade e calendário.
- Não presumir acervo real sem dados confirmados ou cadastro manual do Mestre.

### Cultura, esporte e lazer
- Centros culturais oferecem cursos, oficinas, exposições e atividades com instrutores, vagas, horários, custos e inscrições.
- Cinemas, teatros e casas de espetáculo mantêm programação, sessões, espaços, capacidade, ingressos, equipes, custos e público.
- Estádios e academias oferecem atividades, treinamentos e competições com instalações, horários, participantes, instrutores e capacidade.
- Clubes e associações possuem finalidade, regras, membros, responsáveis, instalações, contribuições/mensalidades, atividades e eventos.
- Praças e parques podem receber eventos e atividades públicas conforme capacidade, disponibilidade, regras de uso e condições ambientais.
- Atividades de lazer precisam respeitar horário, distância, preço, idade/restrição, interesse, acessibilidade, vagas e condições do NPC.
- Participação e comparecimento atualizam agenda, finanças, deslocamento, relações e memória do NPC de forma consistente.

### NPCs, grupos e vida comunitária
- NPCs possuem interesses e preferências de lazer, histórico educacional, habilidades, vínculos comunitários e agenda compatível com os demais compromissos.
- Escolhas de atividades consideram idade, dinheiro, tempo livre, localização, transporte, saúde, interesse, relações e disponibilidade.
- NPCs podem formar, integrar, deixar e administrar grupos, clubes, coletivos e associações.
- Grupos possuem identidade, objetivos, regras, membros, liderança, atividades, relações, recursos e histórico.
- Relações e participação em atividades podem produzir amizades, rivalidades, contatos, oportunidades, conflitos e mudanças de rotina, respeitando personalidade, memória e contexto.
- O mundo continua atualizando calendários e rotinas sem exigir presença de jogadores, dentro de limites de processamento e com persistência idempotente.

### Eventos comunitários
- Eventos possuem organizador, local, data/horário de jogo, duração, programação, público-alvo, capacidade, estrutura, equipe, custos, ingressos/inscrições e situação.
- Eventos podem ser recorrentes ou pontuais e devem reservar espaços e recursos para evitar conflitos de agenda.
- A organização exige recursos e permissões compatíveis; eventos não devem surgir sem responsável, local ou estrutura mínima.
- NPCs decidem participar conforme interesse, orçamento, idade, disponibilidade, proximidade, relações e informação conhecida.
- Eventos podem criar oportunidades de trabalho e comércio temporário, encontros, mudanças de fluxo de pessoas, conflitos ou chamados públicos.
- Comparecimento, receita, gastos, incidentes e resultados devem ser registrados sem duplicidade.

### Controle do Mestre e mapa
- O Mestre pode criar, editar, posicionar, ativar/desativar e administrar instituições, turmas, cursos, grupos, eventos, horários, capacidades, calendários e atividades.
- As ferramentas do mapa devem mostrar instalações e eventos segundo camadas, permissões e conhecimento do jogador; o Mestre pode consultar a visão operacional completa.
- Alterações manuais registram autor, data de jogo, motivo e versão anterior.
- O sistema deve identificar conflitos de agenda, ocupação, salas, espaços, equipe, capacidade e recursos antes de confirmar uma atividade ou evento.
- Não alterar a árvore territorial existente da campanha.

## Integrações obrigatórias

- **NPCs e vida autônoma:** residência, idade, emprego, renda, calendário, interesses, relações, memória, deslocamento e rotina.
- **Mapa e cidade:** instituições, endereços, territórios, espaços públicos, rotas e visibilidade; não inventar coordenadas.
- **Economia:** salários, mensalidades, taxas, ingressos, bolsas/auxílios quando configurados, orçamento, fornecedores e lançamentos financeiros.
- **Transporte:** deslocamento de alunos, estudantes, funcionários, artistas, atletas, visitantes e participantes de eventos.
- **Saúde e segurança:** acessibilidade e necessidades dos participantes, primeiros socorros/atendimento e incidentes, sem duplicar sistemas de saúde e ocorrências.
- **Infraestrutura:** energia, água, saneamento, conectividade e manutenção das instalações.
- **Clima e meio ambiente:** condições de parques e eventos ao ar livre, cancelamentos e mudanças de programação.
- **Trabalho e profissões:** formação, qualificação, contratação, remuneração e progressão de NPCs.
- **Relógio e simulação:** calendários letivos, escalas, sessões, empréstimos, inscrições, eventos recorrentes e atividades fora da presença dos jogadores.

## Critérios de aceite

1. É possível cadastrar e administrar instituições educacionais, culturais, esportivas e comunitárias sem inventar locais ou coordenadas.
2. Instalações possuem capacidade, horários, calendário, recursos, equipe e estado operacional.
3. Escolas e universidades mantêm turmas, cursos, calendários, matrículas, frequência e histórico.
4. NPCs em idade escolar frequentam instituições conforme matrícula, residência, vaga e calendário.
5. NPCs adultos podem procurar formação e cursos com base em objetivos, custo e disponibilidade.
6. Funcionários e docentes têm jornadas e salários integrados ao sistema de trabalho/economia.
7. Frequência, avaliações, desempenho, progressão e abandono são persistentes e seguem regras explícitas.
8. Bibliotecas controlam acervo e empréstimos, impedindo reserva ou retirada incompatível de exemplar indisponível.
9. Museus e centros culturais controlam exposições, atividades, equipes, horários e visitantes.
10. Cinemas, teatros, casas de espetáculo, estádios e academias controlam programação, capacidade e participantes.
11. Clubes e associações mantêm membros, regras, contribuições, atividades e eventos.
12. NPCs escolhem atividades conforme idade, interesse, dinheiro, agenda, distância e disponibilidade.
13. Grupos comunitários mantêm membros, objetivos, relações e histórico persistentes.
14. Eventos reservam local, período, equipe e capacidade, e registram custos, participantes e resultados.
15. Eventos e atividades alteram rotinas e podem gerar oportunidades e ocorrências sem duplicidade.
16. O Mestre administra instituições e programação pelo mapa com auditoria e preservação das alterações manuais.
17. Calendários e rotinas persistem e avançam sem jogadores próximos, respeitando limites de processamento.

## Dados, privacidade e validação

- Importações externas devem registrar fonte, identificador externo, data de atualização e confiança; nunca sobrescrever mudanças manuais.
- Dados desconhecidos permanecem desconhecidos. Não inventar matrículas, nomes de docentes, notas, cursos, acervos, eventos, público ou coordenadas.
- Dados educacionais individuais de NPCs devem respeitar permissões de acesso; jogadores não consultam histórico escolar privado de terceiros sem regra/autorização.
- Testes devem utilizar SQLite temporário/descartável, nunca o banco real da campanha.
- Cobrir matrícula/vagas, conflito de horário, escala docente, frequência, calendário, avaliações, empréstimo concorrente, capacidade de evento, cobrança/ingresso, grupos, NPC sem renda/tempo, cancelamento e edição manual.
- Testar reinicializações para evitar duplicar aulas, faltas, avaliações, empréstimos, cobranças, eventos, participantes e efeitos nas relações.

## Fora do escopo desta PR

Esta PR é exclusivamente documental. Não implementa instituições, matrículas, calendários, eventos ou simulação; não altera o banco real da campanha; não cria instituições, acervos, pessoas, eventos ou coordenadas fictícias e não modifica territórios existentes. A implementação deve ser dividida em PRs funcionais pequenas, com testes isolados, integração e revisão técnica.

## Coordenação

Coordenar com contratos de cidade/NPCs, interação social, economia, transporte, saúde, infraestrutura, clima/meio ambiente e mapa. Reutilizar modelos existentes de instituições, estabelecimentos, pessoas, agenda, eventos, grupos, finanças e auditoria para evitar subsistemas duplicados.


## Ampliação integral — instituições, formação e participação comunitária

Educação, cultura e lazer devem integrar o calendário diário dos NPCs, a economia, o transporte, as relações e a vida dos bairros. Cada atividade depende de espaço, equipe, horário, capacidade, recurso e inscrição reais.

### A. Educação infantil, básica e especial

- Creches e educação infantil, escolas de ensino básico, médio e técnico podem existir como instituições distintas quando cadastradas.
- Escolas possuem direção, secretaria, professores, auxiliares, profissionais de apoio, salas, laboratórios, biblioteca, pátio, alimentação, instalações sanitárias e capacidade conforme cadastro.
- Calendário define ano letivo, períodos, aulas, feriados, férias, provas, reuniões, atividades e reposições.
- Matrícula vincula aluno, responsável, instituição, turma, série/etapa, turno, data, situação, documentos necessários e histórico.
- Crianças e jovens NPCs frequentam escola considerando idade, responsável, residência, vaga, deslocamento, custo/gratuidade e regras da campanha.
- Faltas, atrasos, transferências, abandono, mudança de residência, doença e indisponibilidade da escola atualizam situação escolar.
- Alunos podem ter necessidade de apoio, acessibilidade ou adaptação escolar somente quando a condição estiver definida e autorizada no jogo.
- Professores e funcionários possuem qualificação, vínculo, escala, salário, disciplinas/tarefas e carga de trabalho.
- Aulas e avaliações registram matéria/atividade, responsável, data, frequência, resultado, nota/conceito e observações, sem inventar desempenho por ciclo.
- Reuniões com responsáveis, orientação, recuperação, transferência e conclusão têm eventos e participantes.

### B. Universidades, formação profissional e cursos livres

- Universidades possuem campus, faculdades/departamentos, cursos, programas, turmas, disciplinas, docentes, calendário, pré-requisitos, matrícula, vagas e capacidade.
- Cursos técnicos e profissionalizantes conectam aprendizagem a ocupações e qualificação profissional do catálogo de empregos.
- Cursos livres, oficinas, aulas particulares e treinamentos possuem instrutor, duração, material, custo, horário, inscrição, presença e certificado quando aplicável.
- NPC escolhe curso conforme objetivo, interesse, idade, orçamento, pré-requisito, distância, horário e oportunidade de trabalho.
- Progresso educacional pode habilitar qualificação/competência somente conforme regra explícita e validação do sistema canônico de ficha.
- Bolsas, auxílios, financiamento estudantil e mensalidades precisam de regra/contrato/ledger; não conceder benefício automático sem cadastro.
- Abandono, reprovação, trancamento, transferência, conclusão e graduação possuem histórico e efeitos sobre agenda/emprego.

### C. Administração escolar e vida estudantil

- Instituição pode gerenciar matrícula, turma, lista de presença, notas, calendário, comunicação com responsáveis, documentos e eventos.
- Aluno possui agenda e compromissos; conflitos com trabalho, saúde, transporte e família geram faltas/atrasos reais.
- NPC pode estudar, fazer tarefa, participar de grupos, atividades extracurriculares, eventos, esportes e clubes.
- Escolas/universidades podem ter grêmios, associações, equipes esportivas, clubes e projetos comunitários com membros e atividades.
- Regras de privacidade impedem que jogador consulte notas, faltas, dados familiares ou histórico de aluno alheio sem autorização.

### D. Bibliotecas, arquivos e centros de conhecimento

- Bibliotecas possuem acervo por exemplar, mídia/formato, categoria, localização em estante, estado, disponibilidade, funcionário e regras de acesso.
- Usuários podem pesquisar catálogo, consultar, reservar, retirar, renovar e devolver quando elegíveis.
- Empréstimos possuem prazo, limite, multa se configurada, histórico e estado; um exemplar não pode estar simultaneamente em dois empréstimos ativos.
- Biblioteca pode oferecer sala de estudo, computador, internet, arquivo histórico, pesquisa e eventos com capacidade e horários.
- Arquivos e documentos raros podem ter acesso restrito, preservação, digitalização e cadeia de consulta.
- Acervo desconhecido não deve ser fabricado. Importação de catálogo precisa de fonte e identificador.

### E. Museus, galerias e patrimônio cultural

- Museus possuem coleção, peças/exemplares, procedência, curadoria, conservação, exposições, empréstimos, equipe, horários, capacidade e visitantes.
- Exposição tem curador, itens, espaço, montagem, período, custo, patrocínio, acessibilidade e segurança.
- Galerias e espaços de arte podem receber artistas, obras, vendas, vernissages e visitas.
- Patrimônio cultural/histórico possui cadastro, proteção, estado de conservação, restrição de acesso e histórico; não atribuir valor histórico arbitrariamente.
- Visitas escolares e excursões possuem organização, transporte, agenda, participantes e responsável.

### F. Cinema, teatro, música e entretenimento

- Cinema possui salas, assentos, capacidade, filmes/programação licenciada, sessões, horários, ingresso, bilheteria, equipe, manutenção e classificação de acesso configurada.
- Teatro/casa de espetáculo possui palco, assentos, produção, artistas, equipe técnica, ensaio, sessões, ingresso, custos e agenda.
- Shows e apresentações possuem artistas/bandas, contratos, palco, equipamentos, equipe, segurança, divulgação, público e encerramento.
- Programação pode ser alterada, cancelada ou esgotada por demanda, falha de equipamento, falta de equipe, clima ou ocorrência.
- Receita, taxa, patrocínio, pagamento de artista, reembolso e custo de produção integram ledger.
- NPC escolhe sessão/evento por interesse, horário, preço, companhia, distância, disponibilidade e conhecimento da programação.

### G. Esporte e atividade física

- Instalações podem incluir estádio, ginásio, quadra, piscina, academia, pista, campo, clube e centro de treinamento.
- Cada espaço possui modalidade permitida, capacidade, equipamentos, condição, horário, equipe, instrutor, reserva, custo e regras.
- Atividade de treino possui programa, instrutor, participantes, frequência, duração, material e progresso conforme regras de competência.
- Competições possuem equipes/participantes, formato, calendário, árbitros, local, inscrição, premiação, público e resultado.
- Clubes esportivos possuem membros, categorias, mensalidades, treinadores, contratos, uniforme/equipamento e agenda.
- Acidente/lesão esportiva gera ocorrência/atendimento integrado à saúde e indisponibilidade coerente.

### H. Clubes, associações e organizações comunitárias

- Grupos possuem objetivo, membros, liderança, regras, estatuto, contribuições, sede/local, recursos, calendário, canais, relações e histórico.
- Associações de bairro, grupos de moradores, clubes sociais, coletivos, grupos de voluntariado e organizações culturais podem realizar reuniões, campanhas e projetos.
- Adesão exige convite/inscrição/aceite e, quando necessário, requisito ou contribuição; NPC pode recusar, sair ou ser removido com motivo.
- Grupos podem ter conflitos internos, eleições, mudança de liderança, dívida, parceria e dissolução conforme regra.
- A participação altera agenda, relações e conhecimento coletivo somente para membros/destinatários que receberam informação.

### I. Praças, parques e atividades públicas

- Espaços públicos possuem disponibilidade, capacidade, regras de uso, acessibilidade, manutenção, iluminação, mobiliário, limpeza e condição ambiental.
- Atividades incluem encontros, apresentações, feiras, aulas, esporte, manifestação cultural, recreação e ações comunitárias.
- Uso pode exigir autorização, reserva, estrutura, equipe, limpeza, segurança e pagamento/caução quando configurado.
- Clima, interdição, obra, manutenção e risco ambiental podem impedir ou alterar atividade.
- NPC pode usar espaço público conforme interesse, distância, segurança, horário, clima e companhia.

### J. Festas, feiras e eventos comunitários

- Evento possui organizador, local, data, duração, programação, público, capacidade, orçamento, fornecedor, equipe, infraestrutura, segurança, licença/autorização, divulgação e estado.
- Eventos recorrentes usam agenda e chave idempotente; reprocessamento não duplica ocorrências ou cobranças.
- Ingresso/inscrição reserva vaga; cancelamento e reembolso são transações rastreáveis.
- Barracas/feirantes possuem estoque, licença, preço, equipe, energia/água quando necessárias e transações financeiras.
- Evento gera fluxo de pessoas, transporte, comércio, ruído, limpeza, resíduos, segurança e serviços temporários conforme escala.
- Incidentes em evento conectam ao sistema de ocorrência/saúde/polícia/bombeiros sem duplicar chamadas.
- Participantes NPC consideram agenda, dinheiro, idade, interesse, companhia, transporte, clima, informação e segurança.

### K. Vida comunitária e redes locais

- NPC pode ter vizinhos, colegas, professores, colegas de turma, membros de clube, líderes comunitários, amigos e contatos de atividade.
- Atividades recorrentes podem formar amizade, rivalidade, confiança, reputação, redes de indicação, apoio comunitário e conflitos.
- Serviços comunitários podem incluir doação, voluntariado, campanha de arrecadação, mutirão, apoio a desalojados, tutoria e assistência, com recursos/beneficiários rastreáveis.
- Notícias e eventos locais são conhecidos apenas por quem viu, recebeu ou consultou canal acessível.
- Grupos e instituições podem alterar agenda, fechar, abrir, reduzir capacidade ou suspender atividade por falta de equipe, recurso ou infraestrutura.

### L. Controle do Mestre e critérios adicionais de aceite

1. Matrícula, turma, calendário, frequência e histórico são persistentes e privados.
2. NPC escolar/adulto escolhe estudo e cursos conforme idade, pré-requisitos, dinheiro, agenda e deslocamento.
3. Professores e funcionários têm escalas e salários conectados ao sistema de trabalho.
4. Biblioteca controla cada exemplar e empréstimo de forma concorrente/idempotente.
5. Museus e galerias preservam procedência, acesso e calendário de exposições.
6. Cinema, teatro e esporte controlam sessões, lugares, inscrição e pagamento.
7. Grupos comunitários mantêm membros, regras, recursos e relações.
8. Eventos reservam local/equipe/capacidade e geram efeitos econômicos/logísticos reais.
9. Clima, saúde, transporte e infraestrutura afetam atividades sem gerar resultados arbitrários.
10. Testes cobrem lotação, calendário, falta, conflito de agenda, cancelamento, reembolso, empréstimo concorrente, privacidade e restore.



## Auditoria do que já existe no produto — 2026-12-20

Esta seção separa a infraestrutura reaproveitável das funcionalidades comunitárias que ainda não existem como domínio completo. Uma tabela ou rota genérica não deve ser apresentada como implementação de toda a instituição descrita no contrato.

### Capacidades existentes que devem ser reutilizadas

- **Cursos, matrículas e certificados (C-ED1 / #411):** `courses` registra curso por campanha, com local opcional (`world_place_id`, NULL para curso global/EAD), título, disciplina, nível, duração em horas de mundo e custo. `enrollments` guarda personagem, estado (`matriculado`, `cursando`, `concluido`, `evadido`), início/fim no relógio do mundo e referência ao certificado. `certificates` emite código único ao concluir.
- **Fluxo educacional já implementado:** `servidor/src/routes/educacao.ts` oferece criação/leitura de cursos, matrícula, consulta, evasão e certificado. `lib/educacao.ts` valida elegibilidade, cobra matrícula no ledger, materializa início/conclusão no avanço canônico do relógio e registra evento civil. O smoke `teste-411-ced1-educacao.mjs` é a regressão de base.
- **Limite do C-ED1:** curso e matrícula não são, por si, uma escola/universidade. Não foi localizado modelo estruturado para instituição educacional, unidade/campus, ano letivo, série, turma, disciplina por período, grade semanal, professor responsável, chamada/frequência, notas/avaliações, responsável legal ou histórico escolar completo. A duração de curso no relógio não substitui calendário letivo nem presença em aula.
- **Lugares e mapa:** `world_places` e `place_types` fornecem lugares da campanha, tipo, território, parent, acesso, capacidade pelo tipo e posição quando cadastrada. São a base física para escolas, bibliotecas, quadras e espaços culturais, mas não criam essas instituições nem comprovam que determinado prédio/serviço exista. As alterações manuais do Mestre e a árvore territorial devem ser preservadas.
- **Reservas temporais (F1 / #286):** `bookings` suporta recurso temporal polimórfico (`world_place`, `property`, `shop`, `transit_route` e recurso genérico restrito ao Mestre), intervalo no relógio de mundo, capacidade/overlap, cliente, política de cancelamento, pagamento e idempotência. `routes/bookings.ts` valida o recurso e o pagamento dentro da transação. É um primitivo útil para reservar sala, quadra ou espaço; não é, sozinho, sistema de evento, sessão, assento numerado, bilheteria, ingresso, presença ou competição.
- **Trabalho e remuneração:** empresas, vínculos de emprego, cargos, folha e ledger já suportam trabalhadores NPC e remuneração em outros domínios. Podem ser reutilizados para professores, bibliotecários, técnicos, artistas e funcionários quando seus vínculos profissionais forem modelados. Não fornecem automaticamente qualificação docente, escala escolar ou disponibilidade para uma sessão.
- **Instituições públicas:** `public_organs` e `org_members` são órgãos e ocupantes institucionais do Estado; não devem ser reutilizados como catálogo genérico de escolas particulares, cinemas, museus, clubes ou associações comunitárias.
- **Biblioteca da plataforma:** a tela `Acervo.tsx` e `routes/biblioteca.ts` administram livros e itens de regras do Mestre RPG (`rule_books`, `rule_book_items` e backups), globalmente. Não é uma biblioteca pública diegética: não há, nessa estrutura, exemplares físicos por unidade, usuários/leitores, empréstimo, reserva, renovação ou devolução.
- **Guildas da plataforma:** `guilds`/`guild_members` representam grupos de usuários/contas da plataforma. Não representam automaticamente clubes, associações, grêmios, times ou coletivos compostos por NPCs dentro da campanha. Reutilizar apenas após separar escopo de conta e escopo diegético.
- **Eventos e histórico:** `civil_registry_events`/timeline registram fatos e atos civis append-only, inclusive eventos relacionados a educação e reservas. Não constituem calendário operacional de festas, jogos, sessões, aulas, exposições e festivais com programação, capacidade, equipe e inscrições.
- **Interface localizada:** a lista atual de páginas da aplicação inclui lugares, órgãos, civil, trabalho, guildas, Internet e Acervo, mas não uma página dedicada a gestão de escolas, matrículas, bibliotecas públicas, programação cultural ou vida esportiva. Não anunciar uma UX comunitária completa somente porque endpoints de curso/reserva existem.

### Lacunas confirmadas

- Não foi localizado cadastro de instituições de ensino com mantenedora, unidade, campus, direção, secretaria, instalações e situação operacional.
- Não foi localizado ciclo completo de educação básica: responsáveis, matrícula por série/ano letivo, turma, calendário, chamada, frequência, boletim, avaliação, transferência e conclusão escolar.
- O fluxo C-ED1 não aloca professores a turmas/aulas, não agenda grade semanal nem processa presença/ausência por encontro.
- Não foi localizado catálogo diegético de biblioteca/arquivo com exemplares, conservação, circulação, usuários, reservas e empréstimos concorrentes.
- Não foi localizado domínio próprio de museu, patrimônio, curadoria, peça/acervo, exposição, montagem, visita guiada e empréstimo entre instituições.
- Não foi localizado ciclo de cinema/teatro/casa de espetáculo com obras/programação, sessões, salas/assentos, artistas/equipe, bilheteria, ingresso, lotação e cancelamento/reembolso.
- Não foi localizado domínio de esporte com modalidade, instalações, treinador, turma de treino, inscrição de atleta, equipe, competição, arbitragem, calendário e resultados.
- Não foi localizado modelo comunitário de clubes/associações/grêmios/voluntariado com membros NPC, regras, liderança, recursos e eventos recorrentes.
- O F1 não cobre sozinho reservas recorrentes, eventos com várias sessões, bilhetes individuais, participantes efetivos, check-in, espera ou resultados esportivos.
- O relógio do mundo já materializa a conclusão de cursos, mas não opera calendário escolar, aulas, expediente de instituição, visitas, sessões ou eventos recorrentes.
- Não há evidência de escolha autônoma abrangente de atividades comunitárias por NPCs baseada em agenda, renda, transporte, saúde, interesse, relações, capacidade e informação recebida.

## Decomposição obrigatória em entregas funcionais

COMUNIDADE-1 permanece como contrato-mãe. As fatias abaixo devem ser PRs funcionais independentes, pequenas e testáveis; não converter este contrato documental em implementação monolítica.

| Fatia funcional proposta | Escopo fechado | Reuso e dependências |
|---|---|---|
| **COMUNIDADE-2 — Instituições e instalações** | Cadastro de instituições, mantenedora/responsável, tipo, unidade, endereço/lugar, instalações, capacidade, acessibilidade, horários, estado operacional e auditoria Mestre. | Reutilizar `world_places`, `place_types`, empresas e órgãos somente na semântica correta. Não inventar prédio, unidade, capacidade ou coordenada. Base para as demais fatias. |
| **EDU-2 — Escolas e vida escolar** | Creche/escola, ano letivo, séries/etapas, turmas, responsáveis, matrícula, transferência, calendário e situação escolar. | Estender `courses`/`enrollments` apenas quando compatível; preservar C-ED1 e suas regras. Isolamento de histórico e dados de menores é gate obrigatório. |
| **EDU-3 — Aulas, equipe, frequência e avaliação** | Grade, aulas/encontros, alocação de professor, escalas, presença/falta, avaliações, boletim, recuperação, conclusão e histórico. | Reutilizar trabalho/emprego, folha, relógio e eventos civis. Presença deve vir de encontro/calendário materializado, não de duração estimada de curso. |
| **EDU-4 — Universidades e formação profissional** | Campus/departamento, programa, disciplina, pré-requisito, turma, créditos, matrícula por período, trancamento, conclusão e qualificação quando autorizada. | Reusar C-ED1, EDU-2/3 e catálogo canônico de profissão/competência; não conceder habilidade sem validação do ruleset. |
| **BIB-1 — Bibliotecas e arquivos comunitários** | Catálogo, exemplar por unidade, estado/conservação, localização, usuário elegível, consulta, reserva, empréstimo, prazo, renovação, devolução e histórico. | Nova camada diegética, separada do Acervo de livros de regras da plataforma. Transações/constraints impedem empréstimo duplo do mesmo exemplar. |
| **CULT-2 — Museus, galerias e patrimônio** | Instituição, coleção/peças com procedência, curadoria, conservação, exposição, empréstimo, visita, equipe, capacidade e calendário. | Reusar instituições/lugares, arquivos e permissões; identidade/procedência de peça e restrição de acesso devem ser auditáveis. |
| **CULT-3 — Cinema, teatro e espetáculos** | Obras/programação, salas/espaços, sessões, equipe/artistas, assentos/capacidade, ingresso, bilheteria, lotação, cancelamento e reembolso. | Reusar `bookings`, ledger, empresas, emprego e lugares; criar semântica de sessão/ingresso apenas onde F1 não for suficiente. |
| **ESPORTE-1 — Instalações, clubes e competições** | Modalidades, academia/quadra/estádio, turmas de treino, treinador, inscrições, equipes, competição, arbitragem, calendário, resultados e incidentes. | Reusar lugares, bookings, NPCs, trabalho, saúde, transporte e finanças; não misturar associação NPC com guilda de usuário da plataforma. |
| **COMUNIDADE-3 — Associações e eventos locais** | Clubes, grêmios, coletivos, associações de bairro, voluntariado, membros NPC, liderança, regras, recursos, reuniões, festas, feiras e eventos recorrentes. | Reusar organizações, vínculos, contas/ledger, timeline e reservas sem duplicar guildas de jogadores ou eventos civis como agenda operacional. |
| **COMUNIDADE-4 — Agenda e participação autônoma de NPCs** | Seleção/comparecimento/cancelamento de estudo, lazer, cultura e esporte por interesse, idade, renda, agenda, distância, transporte, saúde, relações, informação e disponibilidade. | Depende dos calendários/capacidades das fatias anteriores e de N-VIVO/N-MAPA. Aquisição de conhecimento e memória são individuais; não presumir que todo NPC conhece o evento. |
| **COMUNIDADE-5 — Painel do Mestre e mapa** | Gestão unificada de instituições, horários, capacidade, inscrições, eventos, camadas de mapa e conflitos; visão completa do Mestre e projeção autorizada para jogadores. | Reutilizar mapa, territórios, lugares, permissões e auditoria. Preservar árvore territorial e alterações manuais; coordenadas só quando fornecidas/cadastradas. |

### Ordem de execução e gates de entrada

1. **COMUNIDADE-2** estabelece instituições e lugares conhecidos; não criar locais a partir de nomes de tipos ou dados ausentes.
2. **EDU-2** e **BIB-1** podem iniciar após a fundação institucional; EDU-2 preserva o fluxo C-ED1 e não migra matrículas silenciosamente.
3. **EDU-3** depende do calendário/turmas de EDU-2; **EDU-4** amplia o ciclo formativo após a semântica acadêmica estabelecida.
4. **CULT-2**, **CULT-3** e **ESPORTE-1** podem avançar em paralelo sobre instituições/lugares e infraestrutura de reserva, com regras próprias de capacidade, sessão e participante.
5. **COMUNIDADE-3** define associações NPC e eventos recorrentes sem se apropriar das guildas de usuários.
6. **COMUNIDADE-4** só pode automatizar comparecimento quando horários, informação, transporte, recursos, capacidade e regras de participação existirem.
7. **COMUNIDADE-5** consolida a UX de Mestre e as camadas de mapa depois que as fontes de dados estiverem persistidas.

Cada PR funcional precisa apresentar: contrato específico e fronteira explícita; migração revisada e restore quando houver schema; autorização por campanha/ator; proteção reforçada de dados escolares individuais; validação server-side e fail-closed; transações e idempotência em cobrança, ingresso, empréstimo, reserva e presença; tratamento de concorrência/capacidade; ciclo pelo relógio do mundo; integração sem duplicar trabalho, finanças, transporte, saúde ou timeline; testes unitários, HTTP e UI; SQLite temporário/descartável. Nunca executar homologação contra o banco real da campanha.

### Regra de conclusão do contrato

A existência de C-ED1 e F1 representa infraestrutura parcial, não conclusão de COMUNIDADE-1. Uma fatia só pode ser marcada **concluída** quando seus fluxos de ponta a ponta, privacidade, integração, restore e testes estiverem aprovados no SHA exato. Manter cada entrega como **não iniciada**, **em execução**, **homologação** ou **concluída**, com PR/commit/testes verificáveis. Não declarar escolas, bibliotecas físicas, museus, espetáculos, esportes ou grupos de NPC como funcionais antes dessas respectivas homologações.
