# Contrato NPC-INTERACAO-1 — interação social, econômica e narrativa

**Release:** v1.1.4  
**Tipo:** contrato funcional/documental; não declara implementação concluída.

## Objetivo

Definir interações consistentes entre jogadores, Mestre e NPCs persistentes, aproveitando identidade, personalidade, memória, relações, estado de vida, emprego, economia, ocorrências e mapa existentes.

## 1. Conversação e influência

- Conversa livre com respostas coerentes com personalidade, conhecimento, contexto e memória do NPC.
- Persuasão, intimidação, negociação, engano e interrogatório, com resultados condicionados por contexto e consequências.
- NPCs podem mentir, omitir, guardar segredos e revelar informações gradualmente.
- NPCs reconhecem jogadores e lembram encontros e acontecimentos relevantes.
- Reações e respostas não podem conceder ao NPC conhecimento que ele não possui.

## 1.1. Autoridade do servidor, conhecimento e resolução de ações

- Cada interação estruturada identifica ator, NPC-alvo, intenção, canal, local/instante do mundo, contexto percebido, visibilidade, solicitação idempotente e resultado.
- O servidor constrói o contexto permitido a partir de dados persistidos e verifica identidade, distância/percepção, estado do NPC, permissões, recursos, condições e regras antes de resolver a ação. O cliente/IA não escolhe IDs ocultos nem amplia o contexto recebido.
- Conversação narrativa, geração de texto ou resumo de memória não altera por si só dinheiro, inventário, atributos, saúde, emprego, propriedade, relações, segredos, ocorrências ou estado de missão. Mudanças persistentes exigem comando de domínio explícito, validação de regra e gravação transacional no subsistema responsável.
- A IA pode propor resposta, intenção ou próximo passo; somente o servidor confirma se a ação é possível, aceita, recusada, custa recursos ou produz consequência. Texto narrativo não é prova de que uma transação ou mudança de estado ocorreu.
- Fatos conhecidos por um NPC mantêm origem (observação, conversa, documento, rumor ou inferência), instante, contexto, confiança e escopo de compartilhamento. Rumor/inferência não se converte em fato confirmado sem validação.
- NPC não conhece automaticamente conteúdo privado do jogador, segredo de outro NPC, mapa oculto, evento distante ou dado administrativo. Só pode afirmar o que percebeu, recebeu, inferiu plausivelmente ou tem acesso legítimo; incerteza deve permanecer explícita.
- Memória distingue fato observado, afirmação de terceiros, hipótese e conclusão. Correções preservam a lembrança anterior e registram nova informação, origem e motivo da revisão.
- Resposta destinada ao jogador contém somente informação permitida ao personagem naquele contexto. Não serializar prompt interno, memória sigilosa, cadeia de raciocínio, ficha oculta, credenciais ou dados privados de terceiros.

## 2. Relações e vínculos

- Amizade, romance, rivalidade e inimizade, com evolução persistente.
- NPCs podem reconhecer, aceitar, recusar ou encerrar vínculos.
- Convites para grupos, equipes e organizações devem respeitar vontade, confiança, interesses e contexto.
- Vínculos familiares, sociais, profissionais e criminais devem integrar o histórico do NPC sem duplicar cadastros.

## 3. Serviços, trabalho e economia

- Jogadores podem contratar NPCs para serviços, trabalhos e missões.
- Jogadores/Mestre podem oferecer emprego, demitir e pagar salários conforme permissões.
- Compra, venda, negociação e troca de objetos e propriedades.
- Solicitação de transporte, entregas, comida e outros serviços.
- Pedidos de ajuda, informação, abrigo e atendimento.
- Toda transação deve registrar contraparte, valor, objeto/serviço, estado e resultado no sistema econômico/ledger existente. Não duplicar pagamentos ou criar saldo sem lançamento rastreável.

## 4. Crime, segurança e testemunho

- NPCs podem denunciar, chamar polícia ou pedir socorro em resposta a situações percebidas.
- NPCs podem testemunhar crimes e reconhecer suspeitos quando houver condições plausíveis de observação e memória.
- NPCs reagem a ameaças, agressões e tentativas de manipulação de acordo com personalidade, capacidades, medo, relações e contexto.
- Denúncias, testemunhos e reconhecimentos devem preservar origem, confiabilidade e incerteza; não transformar suspeita em prova automática.
- Consequências integram ocorrências, investigação, polícia e justiça existentes.

## 5. Mapa e acompanhamento

- Jogadores só podem acompanhar ou localizar NPCs quando tiverem meios legítimos de percebê-los ou obter sua localização.
- Respeitar proximidade, linha de visão, conhecimento dos personagens e regras de visibilidade da mesa.
- Não expor automaticamente posição, residência, rotas ou informações privadas de NPCs distantes.
- Serviços e encontros devem se relacionar a locais e deslocamentos existentes, sem inventar coordenadas.

## 6. Ferramentas do Mestre

O Mestre deve poder, conforme permissões:
- controlar, mover, reposicionar e editar NPCs manualmente;
- criar diálogos, objetivos, rotinas e eventos;
- consultar ficha, residência, emprego, finanças, relações e histórico;
- inspecionar memória, conhecimentos, segredos, tarefas e estado atual;
- visualizar a origem e o histórico de intervenções administrativas.

Intervenções do Mestre devem ser auditáveis e não apagar silenciosamente o histórico narrativo ou econômico.

## 6.1. Consentimento, custos e idempotência

- Romance, intimidade, entrada em grupo, contratação, missão e compartilhamento de abrigo/informação exigem aceite explícito do NPC quando aplicável. Medo, persuasão ou intimidação não devem ser convertidos automaticamente em consentimento irrestrito.
- Uma recusa, limite ou encerramento de vínculo é um resultado válido e persistente; repetição da mesma solicitação não força mudança de decisão nem cria duplicidade.
- Ações com custo/reserva (compra, contratação, corrida, entrega, missão paga, empréstimo ou troca) verificam disponibilidade e contraparte antes de confirmar. Débito, crédito, objeto e estado do serviço são persistidos atomicamente.
- Toda ação que possa gerar efeito persistente possui chave de idempotência. Repetir a requisição retorna o mesmo resultado, sem duplicar diálogo-ação, relação, pagamento, item, missão ou ocorrência.
- Mudanças de relação são eventos com participantes, causa, intensidade, contexto e instante do mundo. Não gravar diretamente uma pontuação arbitrária enviada pelo cliente ou pela geração textual.
- Eventos narrativos e resultados mecânicos ficam distinguíveis: um NPC dizer “aceito” não contrata, paga ou transfere objeto até a confirmação do comando correspondente.

## 7. Critérios de aceite

1. Diálogo livre usa personalidade, conhecimento e memória do NPC e não revela informações desconhecidas.
2. Persuasão, intimidação, negociação, engano e interrogatório produzem resultados contextuais e persistentes.
3. Relações sociais mudam com eventos e permanecem após reinício.
4. NPC pode aceitar/recusar contratação, emprego, serviço, missão e convite para grupo.
5. Pagamentos e comércio geram lançamentos únicos e auditáveis no ledger existente.
6. NPC pode solicitar ajuda, transporte, comida, entrega ou atendimento e o pedido tem ciclo de vida verificável.
7. Mentiras e segredos são possíveis sem o sistema apresentar conteúdo oculto como fato conhecido pelo jogador.
8. Denúncia, socorro, testemunho e reconhecimento dependem do que o NPC percebeu e lembrará.
9. Reação a ameaça considera contexto e não é idêntica para todos os NPCs.
10. Localização de NPC respeita visibilidade, proximidade e permissões; não vaza posição privada.
11. Mestre consegue editar e inspecionar os campos definidos, com trilha de auditoria.
12. Testes cobrem persistência, permissões, API e navegador; usam SQLite temporário e não alteram o banco real da campanha.
13. Narrativa/IA sem comando confirmado não altera saldo, inventário, saúde, atributos, emprego, propriedade, missão ou relação persistida.
14. NPC não recebe fatos fora de sua percepção/conhecimento; rumor, inferência e observação permanecem diferenciados.
15. Resposta a jogador não contém informação sigilosa de outros NPCs, contexto oculto ou dados administrativos.
16. Recusa do NPC permanece válida e ações repetidas com o mesmo requestId não duplicam efeitos.
17. Relações e ações econômicas registram causa, contraparte, custos, estado e resultado no subsistema autoritativo.
18. Romance, grupo, emprego, missão e compartilhamento respeitam aceite, recusa e limites definidos pelo NPC/contexto.

## 8. Dependências e limites

Auditar e reutilizar NPCs/N-VIVO, diálogos/IA existentes, relações, empregos, ledger, inventário/comércio, transporte, mapa/NAV, ocorrências, polícia e permissões. Não criar sistemas paralelos nem afirmar que funcionalidades estão implementadas sem testes.

Manter a PR em Draft até implementação, revisão independente e homologação integral dos critérios de aceite.


## Ampliação integral — conversação, agência, contratos sociais e ações

A interação não pode ser somente uma caixa de texto que responde narrativamente. Cada interação deve reconhecer participantes, contexto, alcance, intenção, pré-condições, resultado, custo, memória e consequências persistentes. O servidor permanece autoritativo.

### A. Contexto e início da interação

- Interação pode ocorrer presencialmente, por telefone, SMS, aplicativo, rede social, rádio/TV ou intermediário, conforme os canais existentes.
- Uma conversa presencial exige que os participantes estejam no mesmo local acessível ou tenham meio válido de comunicação; distância, barreiras, ruído, idioma, privacidade e urgência afetam a conversa.
- O NPC deve estar disponível: não conversar normalmente se estiver dormindo, em cirurgia, preso, em combate, inconsciente, dirigindo, trabalhando em tarefa crítica ou sem acesso ao canal. Pode recusar, responder brevemente ou reagendar conforme contexto.
- Participantes e assunto são identificados por personagem/entidade canônica; nenhum jogador pode agir como outro personagem sem autorização.
- A conversa recebe contexto mínimo autorizado: personalidade, relações, fatos presenciados, memória pertinente, objetivo atual, estado emocional/regra de comportamento e dados públicos acessíveis.
- Segredos, prontuários, fichas privadas, natureza sobrenatural e operações clandestinas nunca são incluídos no contexto por mera associação, proximidade ou cargo.

### B. Diálogo e memória conversacional

- O NPC mantém coerência de voz, vocabulário, conhecimento, profissão, idade ficcional, personalidade, estado e relação.
- Diálogo distingue pergunta, afirmação, pedido, ordem, ameaça, proposta, confissão, informação, mentira, piada, negociação e encerramento.
- O NPC pode pedir esclarecimento, responder parcialmente, mudar de assunto, não entender, recusar, mentir ou encerrar a conversa.
- A memória registra apenas fatos relevantes e efetivamente vividos/recebidos, com origem, data de mundo, participantes, confiança e escopo de compartilhamento.
- Conversas não são transcritas para memória infinita; sumarização preserva fatos, promessas, acordos e pendências sem transformar opinião em fato.
- NPC pode esquecer detalhes irrelevantes, mas não deve perder sem regra uma promessa, ofensa, dívida, ameaça ou segredo crítico.
- A mudança de personalidade/relação deve decorrer de eventos identificáveis e ser inspecionável pelo Mestre.

### C. Persuasão, intimidação, mentira e negociação

- Ações sociais estruturadas incluem persuadir, convencer, intimidar, ameaçar, negociar, barganhar, enganar, blefar, seduzir dentro dos limites do jogo, interrogar, pedir desculpa, reconciliar e solicitar segredo/ajuda.
- Cada ação declara objetivo, abordagem, alvo, contexto, stakes, custo e consequência possível antes da resolução.
- A resolução utiliza atributos, habilidades, poderes, defeitos e regras do ruleset canônico; não inventar perícia, bônus ou dificuldade paralela.
- Considerar relação, reputação, evidências, vulnerabilidades, interesses, medo, confiança, autoridade, testemunhas, risco, urgência e conhecimento.
- Sucesso não significa controle mental automático: o NPC pode aceitar parcialmente, impor condições, pedir garantia, adiar ou cobrar contrapartida.
- Falha pode gerar suspeita, ressentimento, denúncia, ruptura, resistência, fuga ou perda de confiança, conforme intensidade/contexto.
- Intimidação não substitui consentimento nem torna o NPC um fantoche; coerção pode produzir obediência aparente, resistência futura e consequências.
- Mentira tem conteúdo, objetivo, risco de descoberta, testemunhas e evidências contraditórias. O NPC pode acreditar numa informação falsa sem que a verdade do mundo seja alterada.

### D. Relações e vínculos

- Relações são direcionais e podem diferir entre A→B e B→A. Não presumir que amizade, confiança ou romance sejam sempre recíprocos.
- Dimensões possíveis: familiaridade, confiança, respeito, afeição, atração, medo, ressentimento, dívida, lealdade, rivalidade, suspeita e reputação.
- Cada dimensão tem origem em acontecimentos observáveis, ações, promessas, favores, traições, violência, ajuda, comércio ou experiências compartilhadas.
- Relacionamentos podem começar, evoluir, esfriar, romper, ser reatados e produzir limites/compromissos.
- Romance e intimidade ficam restritos a personagens inequivocamente adultos e às regras de consentimento/limites da campanha; não aplicar relações automáticas com base em uma rolagem.
- Relações familiares, profissionais, contratuais, comunitárias e de facção são vínculos distintos, com regras específicas e histórico.
- NPC pode rejeitar aproximação, terminar relacionamento, impor limites, evitar alguém ou buscar proteção.

### E. Serviços, pedidos e contratação

- Pedidos de transporte, entrega, comida, hospedagem, abrigo, informação, atendimento, reparo, proteção, trabalho ou favor geram tarefa/ordem com solicitante, executor, escopo, prazo, custo, condições, local e estado.
- Contratação exige que o NPC tenha função/qualificação, disponibilidade, autorização, recursos e interesse/aceite. Não criar profissional ou veículo para atender pedido.
- Serviços possuem estados: proposto, negociado, aceito, agendado, em execução, concluído, recusado, cancelado, expirado ou contestado.
- Execução atualiza posição, tempo, agenda, inventário, estoque, dinheiro, reputação e histórico conforme a ação real.
- Cancelamento/atraso/falha gera consequência contratual ou social definida; não cobrar serviço não realizado sem cláusula autorizada.
- Jogador pode oferecer emprego e pagar salário; demissão encerra vínculo e liquida obrigações conforme regras, sem apagar o histórico.
- NPC pode abandonar tarefa por risco, atraso, pagamento, conflito, saúde ou prioridade pessoal, registrando motivo.

### F. Comércio, troca e negociação de bens

- Compra, venda, troca, aluguel e empréstimo de itens/propriedades devem validar titularidade, posse, disponibilidade, restrições, condição, estoque, preço, saldo e autorização.
- Transferência de dinheiro e patrimônio é atômica entre as partes, com ledger e inventário canônicos; falha em uma perna reverte todas as alterações.
- Negociação pode oferecer preço, parcelamento, garantia, prazo e contraproposta; aceitação cria transação/contrato real, não apenas texto.
- Itens não podem ser duplicados, vendidos duas vezes, transferidos se roubados/indisponíveis sem regra ou entregues antes da conclusão logística.
- NPC pode recusar negócio, pedir verificação, desconfiar de item, solicitar documento ou denunciar fraude.

### G. Interação com grupos, organizações e facções

- Jogador pode convidar NPC para grupo, equipe, associação, emprego, organização ou facção existente, se permitido.
- Convite contém papel, autoridade, obrigações, acesso, recursos, duração e condições. Aceite não concede automaticamente segredos ou ACL não incluídos.
- NPC pode recusar, negociar função, exigir confiança, pedir prova, sair, ser removido ou trair, com consequências e auditoria.
- Grupos têm regras, hierarquia, objetivos, reuniões, canais, relações externas e memória coletiva limitada ao que os membros compartilham legitimamente.
- Compartilhar uma informação com grupo registra destinatários efetivos; não atualiza NPCs ausentes ou membros sem acesso.

### H. Investigação, entrevista e conhecimento

- Jogadores podem perguntar sobre eventos, pessoas, lugares, rumores, pistas, empregos, rotinas e instituições, mas NPC só responde pelo que viu, ouviu, leu ou concluiu.
- NPC pode ser testemunha, suspeito, vítima, informante, especialista, funcionário ou fonte confidencial.
- Depoimento guarda contexto, data, origem, confiança, contradições e condições; alteração posterior não apaga o relato original.
- Segredo pode ser revelado por confiança, negociação, prova, pagamento, pressão ou descoberta independente, conforme regra e personalidade.
- Informações podem ser fragmentadas, incorretas ou deliberadamente falsas; o Mestre precisa distinguir verdade do mundo, conhecimento individual e alegação.
- Interrogatório não confere acesso irrestrito a segredos nem força confissão automática.

### I. Ameaça, agressão, denúncia e proteção

- NPC pode reconhecer ameaça, agressão, extorsão, invasão, roubo ou tentativa de manipulação e reagir conforme percepção, capacidade, medo, vínculo e disponibilidade de ajuda.
- Pode fugir, esconder-se, resistir, chamar ajuda, alertar terceiros, buscar abrigo, proteger dependentes ou denunciar.
- Denúncia usa canal disponível, registra o relato como alegação e aciona fluxo de ocorrência canônico; não declara crime comprovado.
- Reações de polícia, segurança privada, facções e testemunhas dependem do que cada entidade conhece e dos recursos existentes.
- NPC pode guardar rancor, romper relações, bloquear contato, buscar indenização ou retaliação apenas conforme regras e limites do mundo.

### J. Seguir, acompanhar e observar NPCs

- Acompanhar NPC exige que jogador consiga percebê-lo e mantenha alcance/linha de visão ou outro meio válido.
- O mapa não revela rota final, destino privado, identidade secreta, localização oculta ou estado administrativo além da projeção autorizada.
- Perda de contato, multidão, interior, veículo, obstáculo, clima e ocultação podem interromper acompanhamento.
- Jogador pode solicitar acompanhamento de serviço/guarda-costas quando existir contrato, vínculo, autorização e recursos.
- NPC pode perceber que está sendo seguido e reagir conforme comportamento, experiência e evidências.

### K. Ferramentas e limites do Mestre

- O Mestre pode assumir controle narrativo de conversa, editar diálogo, definir objetivo, inserir falas, ajustar relação, encerrar interação e criar evento/contrato.
- Toda intervenção deve registrar autoria, motivo, antes/depois e horário de mundo. A alteração manual não pode ser apagada por IA ou ciclo autônomo.
- O Mestre visualiza histórico completo e projeções por personagem; jogador só acessa o que pertence a ele ou foi legitimamente compartilhado.
- Deve existir modo de pausar resposta, cancelar ação pendente, aprovar ação de alto impacto e desfazer somente por operação administrativa explícita e auditada.

### L. Critérios adicionais de aceite

1. Diálogo contextual usa apenas dados autorizados e memórias com proveniência.
2. Conversa não altera patrimônio, vínculo, localização ou estado sem transição validada.
3. Persuasão/intimidação/engano usa o ruleset canônico e admite sucesso parcial, falha e recusa.
4. Relações são direcionais, históricas e verificáveis; não surgem automaticamente sem evento.
5. Contratos/serviços percorrem estados e só cobram/entregam após execução válida.
6. Transações comerciais são atômicas e não duplicam dinheiro, item ou propriedade.
7. Convites/grupos respeitam aceite, autoridade e ACL granular.
8. Testemunhos e denúncias são alegações com autoria, contexto e privacidade.
9. Acompanhamento só funciona dentro da percepção e não revela destino oculto.
10. O Mestre pode intervir e auditar; jogadores não consultam fichas ou memórias privadas alheias.

