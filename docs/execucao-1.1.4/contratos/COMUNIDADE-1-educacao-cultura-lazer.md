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
