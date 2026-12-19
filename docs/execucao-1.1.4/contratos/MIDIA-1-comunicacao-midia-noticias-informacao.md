# MIDIA-1 — Comunicação, mídia, notícias e informação

**Escopo:** contrato funcional para Mestre RPG 1.1.4.  
**Origem:** Quiz 16 — versão ampliada, com 51 requisitos selecionados pelo usuário. Esta versão ampliada substitui o levantamento inicial resumido de 20 itens.  
**Tipo desta PR:** documentação de requisitos; não implementa código, rotas, banco, telas ou simulação.

## Objetivo

Definir um ecossistema persistente de comunicação e informação na cidade. Jornais, gráficas, agências, rádio, televisão, portais, podcasts, streaming, redes sociais, telefonia, SMS e correios possuem organizações, profissionais, infraestrutura, custos, cobertura, programação e público. Notícias e rumores surgem de acontecimentos do mundo, circulam por canais com velocidades e alcances diferentes e influenciam o conhecimento, reputação, relações, decisões e comportamento de NPCs e jogadores, respeitando privacidade, sigilo, proveniência e confiabilidade.

A simulação não pode dar onisciência aos NPCs. Uma informação só passa a fazer parte do conhecimento de uma entidade quando ela a presencia, recebe por um canal, conversa com uma fonte ou consulta um meio acessível. A circulação deve ser temporal e rastreável.

## Requisitos funcionais confirmados

1. Jornais impressos possuem redação, jornalistas, editores, fotógrafos, circulação e leitores.
2. Portais e jornais digitais publicam notícias, reportagens, colunas e conteúdos locais.
3. Agências de notícias produzem e distribuem informações para outros veículos.
4. Redações possuem hierarquia, equipes, pautas, reuniões e horários de trabalho.
5. Jornalistas, fotógrafos, cinegrafistas, editores e apresentadores são NPCs com profissões e rotinas.
6. Gráficas imprimem jornais, revistas, panfletos e materiais de divulgação.
7. Jornais e revistas possuem edições, assinaturas, distribuição, preços e arquivos históricos.
8. Veículos de comunicação possuem linha editorial, público, reputação e alcance.
9. Emissoras de rádio possuem estúdios, equipes, frequências, programação e cobertura territorial.
10. Rádios transmitem notícias, entrevistas, músicas, debates, previsões e avisos.
11. Programas de rádio possuem apresentadores, convidados, horários, audiência e patrocinadores.
12. NPCs podem ligar para programas, enviar mensagens e participar de transmissões.
13. Rádios podem transmitir alertas de emergência e informações de utilidade pública.
14. Emissoras de televisão possuem estúdios, redações, equipamentos, equipes e programação.
15. Telejornais possuem apresentadores, repórteres, editores, pautas e horários.
16. Reportagens podem ser gravadas em campo ou transmitidas ao vivo.
17. Televisões possuem alcance regional e podem sofrer interrupções de sinal.
18. Podcasts possuem apresentadores, convidados, episódios, audiência e patrocinadores.
19. Plataformas de streaming transmitem programas, entrevistas, notícias e eventos ao vivo.
20. NPCs possuem perfis próprios em redes sociais e plataformas de comunicação.
21. NPCs podem publicar textos, fotografias, vídeos, opiniões e acontecimentos do cotidiano.
22. Publicações recebem comentários, curtidas, reações, respostas e compartilhamentos.
23. NPCs podem conversar em mensagens privadas e criar conversas em grupo.
24. Existem grupos públicos e privados para bairros, profissões, interesses e organizações.
25. Perfis possuem seguidores, contatos, reputação, alcance e histórico de publicações.
26. Publicações podem ganhar popularidade e viralizar conforme interesse e compartilhamento.
27. Influenciadores e criadores de conteúdo possuem público, estilo, atividades e fontes de renda.
28. Algoritmos e preferências influenciam quais notícias e publicações chegam a cada NPC.
29. NPCs acompanham veículos e assuntos conforme profissão, interesses, relações e rotina.
30. NPCs podem ignorar, acreditar, questionar, compartilhar ou denunciar informações recebidas.
31. Jornalistas podem entrevistar NPCs, jogadores, testemunhas, especialistas e autoridades.
32. Fontes jornalísticas podem ser identificadas, anônimas, confidenciais ou protegidas.
33. Documentos, imagens, gravações e testemunhos podem servir como fontes de reportagens.
34. Investigações jornalísticas podem revelar irregularidades, corrupção, crimes e conflitos.
35. Rumores e informações não confirmadas podem circular sem serem tratados automaticamente como fatos.
36. Notícias falsas podem ser questionadas, investigadas, corrigidas ou desmentidas.
37. Veículos podem publicar atualizações, correções, retratações e esclarecimentos.
38. Notícias podem alterar reputações, relações, decisões de NPCs e comportamento da população.
39. Acontecimentos públicos podem gerar cobertura jornalística automaticamente conforme sua relevância.
40. Crimes, acidentes, incêndios, desastres, manifestações, festas e eventos podem virar notícias.
41. Instituições públicas podem emitir comunicados, avisos, campanhas e informações oficiais.
42. Empresas e organizações podem divulgar produtos, serviços, vagas, eventos e comunicados.
43. Publicidade possui orçamento, público-alvo, canais, duração, alcance e resultados.
44. Classificados permitem anunciar imóveis, veículos, serviços, empregos e objetos.
45. Telefone fixo e celular permitem chamadas entre NPCs e jogadores conforme cobertura.
46. Mensagens SMS e outros canais permitem comunicação mesmo quando aplicativos de internet não estão disponíveis.
47. Internet, telefonia e redes de comunicação possuem infraestrutura, cobertura, custos e possíveis interrupções.
48. Correios e serviços de entrega transportam cartas, documentos, jornais e encomendas.
49. NPCs podem receber convites, avisos, cobranças, notificações e correspondências.
50. Informações podem levar tempo para circular conforme distância, canal, acesso e disponibilidade.
51. O Mestre pode criar notícias, entrevistas, transmissões, campanhas, rumores, comunicados e acontecimentos midiáticos.

## Modelo de domínio

### Organizações, veículos e instalações de mídia
- Tipos incluem jornais, revistas, agências de notícias, gráficas, emissoras de rádio, emissoras de televisão, portais, sites, podcasts, plataformas de streaming, redes sociais e serviços de classificados.
- Cada organização possui identidade persistente, sede/instalações quando conhecidas, propriedade/gestão, linha editorial, público, cobertura, canais, horários, equipe, recursos, reputação, custos e estado operacional.
- Redações e emissoras possuem hierarquia e departamentos, com pautas, reuniões, escalas, reuniões editoriais, prazos e rotinas.
- Não inventar veículos, instalações, redações, gráficas, frequências, antenas, equipes, audiência ou cobertura para preencher dados ausentes. O Mestre pode cadastrar e corrigir dados manualmente.
- As instalações devem estar vinculadas aos endereços e territórios já cadastrados, sem modificar a árvore territorial da campanha nem criar coordenadas fictícias.

### Profissionais e produção de conteúdo
- Jornalistas, editores, fotógrafos, cinegrafistas, apresentadores, radialistas, técnicos, produtores, diagramadores, gráficos, distribuidores e criadores de conteúdo são NPCs com profissão, função, vínculo, remuneração, escala, rotina, habilidades, interesses, relações e memória.
- Uma pauta possui assunto, origem, relevância, editor responsável, equipe, prazo, região, orçamento, riscos, estado e histórico.
- A produção pode envolver apuração, deslocamento, entrevista, pesquisa, obtenção de documentos/imagens, checagem, edição, aprovação e publicação.
- Entrevistas e transmissões ao vivo exigem disponibilidade dos participantes, canal funcional, equipe e recursos. A ausência de sinal, energia ou conexão deve afetar a operação conforme a infraestrutura vinculada.
- Conteúdos mantêm autoria, veículo, horário de criação e publicação, assunto, região, público, canal, referências, estado editorial, alcance e histórico de alterações.
- O sistema diferencia fato observado, relato de testemunha, alegação, opinião, rumor, publicidade e informação confirmada.

### Jornais, revistas e gráficas
- Jornais e revistas possuem edições, seções, periodicidade, preço, assinatura, distribuição, estoque, arquivo histórico e circulação.
- A produção impressa depende de gráfica, papel e demais insumos, equipamentos, equipe, capacidade e tempo de produção.
- Gráficas podem atender diferentes clientes, possuir filas de produção, custos, contratos e prazos.
- Distribuição considera lotes impressos, entregadores/transportadoras, rotas, pontos de venda, assinantes e disponibilidade por região.
- Venda, assinatura, publicidade e distribuição integram o sistema financeiro e de estoque sem duplicidade.
- Edições anteriores permanecem no arquivo e podem servir como referência histórica no jogo.

### Agências de notícias e intercâmbio entre veículos
- Agências produzem, licenciam, verificam e distribuem notícias, fotografias, vídeos e reportagens para veículos parceiros.
- Cada conteúdo distribuído mantém fonte original, agência, licença/permissão de uso, data, versão e veículos destinatários.
- Veículos podem republicar conteúdo autorizado, adaptar chamadas ou produzir apuração própria, preservando atribuição e histórico.
- A mesma notícia pode alcançar veículos diferentes em momentos distintos, conforme contrato, prioridade, canal e disponibilidade.
- Retratações e correções precisam ser propagadas aos destinatários possíveis, mantendo registro do que cada veículo recebeu.

### Rádio e televisão
- Emissoras possuem estúdios, equipamentos, frequências/canais, potência ou alcance configurado, equipe, programação, custos e situação operacional.
- Programas possuem formato, apresentadores, convidados, pauta, horários, duração, patrocinadores, audiência e arquivo de episódios/edições.
- Rádio pode oferecer notícias, entrevistas, música, debates, previsões e avisos; programas podem receber ligações e mensagens de NPCs e jogadores.
- TV mantém telejornais, programas, reportagens de campo, gravações e transmissões ao vivo, com equipe e recursos correspondentes.
- Transmissões ao vivo dependem de sinal, infraestrutura, energia, equipamentos, equipe e conectividade necessária.
- Cobertura de rádio e TV é regional e definida por dados disponíveis/configuração; não presumir sinal universal.
- Falhas de energia, antenas, equipamentos ou infraestrutura podem interromper ou degradar transmissões.
- Alertas de emergência e utilidade pública podem receber prioridade editorial/institucional, de acordo com os protocolos configurados.

### Podcasts e streaming
- Podcasts possuem canal, apresentadores, convidados, episódios, pauta, gravação, edição, publicação, assinantes/ouvintes, audiência e patrocínio.
- Plataformas de streaming hospedam programação, vídeos, entrevistas, notícias e eventos ao vivo; a disponibilidade depende de infraestrutura, direitos e capacidade.
- Episódios e transmissões mantêm versões, datas, autores, participantes, origem e histórico.
- Criadores e produtores podem monetizar conteúdo por anúncios, patrocínios, assinaturas e outras regras econômicas configuradas.

### Redes sociais, perfis e grupos de comunicação
- NPCs e jogadores podem possuir perfis, páginas e contas com identidade, preferências de privacidade, contatos, seguidores, histórico, reputação e alcance.
- Publicações incluem textos, fotografias, vídeos, opiniões, relatos, denúncias e anúncios. Interações incluem comentários, curtidas, reações, respostas, compartilhamentos, denúncias e moderação.
- Mensagens privadas e conversas em grupo exigem participantes autorizados; grupos podem ser públicos ou privados e possuir regras, moderadores, finalidade, membros e histórico.
- Influenciadores e criadores de conteúdo são NPCs com público, estilo, agenda de produção, atividades, relações, patrocínios e fontes de renda.
- Popularidade e viralização dependem de conteúdo, público, atualidade, relações, compartilhamentos e algoritmos; não devem ser aleatórias nem garantidas.
- Algoritmos e preferências personalizam o que cada NPC recebe, considerando interesses, profissão, idade, rotina, relações e fontes seguidas.
- A simulação deve distinguir publicação original, republicação, comentário, mensagem privada, conteúdo patrocinado e conteúdo de serviço público.

### Consumo de informação e conhecimento dos NPCs
- Cada NPC possui hábitos de consumo de informação: canais conhecidos, veículos seguidos, assuntos de interesse, frequência, horários e acesso tecnológico.
- O conhecimento de cada NPC deve ser individual ou associado a grupos que efetivamente receberam a informação.
- NPCs podem ignorar, acreditar, questionar, compartilhar, pesquisar, responder ou denunciar conteúdos conforme fonte, evidências, experiências, interesses, relações, reputação e contexto.
- Uma notícia não atualiza automaticamente o conhecimento de toda a população. A informação percorre canais, contatos e relações, com atraso e alcance definidos.
- NPCs lembram de notícias importantes e podem alterar agenda, decisões, relações, trabalho, compras, deslocamentos e comportamento conforme aquilo que sabem e acreditam.
- Canais indisponíveis, falta de cobertura, custo, falta de energia ou ausência de acesso limitam o recebimento.

### Jornalismo, fontes e investigação
- Jornalistas NPCs escolhem pautas conforme veículo, linha editorial, interesses, disponibilidade, risco, acesso, relevância e recursos.
- Podem procurar locais e fontes, entrevistar jogadores e NPCs, consultar registros autorizados, obter imagens/documentos e acompanhar investigações.
- Testemunhas podem fornecer informações voluntariamente, recusar entrevistas, pedir anonimato ou apresentar relatos incompletos.
- Fontes podem ser públicas, identificadas, anônimas ou confidenciais; o nível de proteção deve ser registrado e respeitado.
- Documentos, imagens, gravações e testemunhos possuem origem, autoria, data, integridade, contexto e permissões de uso.
- Investigações jornalísticas podem abordar corrupção, crimes, empresas, instituições e autoridades, sem substituir investigação policial nem presumir culpa.
- Sigilo de fonte, segredo de investigação, informação pública e dado pessoal protegido são categorias distintas.
- Jornalistas mantêm memória, agenda, relações, reputação, histórico de apurações e publicações para garantir continuidade entre sessões.

### Rumores, desinformação, credibilidade e correções
- Rumores e alegações não confirmadas circulam como versões não verificadas e podem afetar reputações e relações, mas nunca são tratados automaticamente como fatos.
- Conteúdos mantêm estado de verificação, fontes consultadas, evidências, testemunhos, imagens, documentos, divergências, confiança e histórico de revisão.
- Informações falsas ou enganosas podem ser contestadas, investigadas, corrigidas, desmentidas ou permanecer sem resolução.
- Veículos podem publicar atualizações, correções, retratações e esclarecimentos referenciando a versão anterior e explicando o que mudou.
- Correções devem alcançar, quando possível, parte do público que recebeu a publicação inicial; o sistema registra quem recebeu original e correção.
- A repetição de um rumor não o transforma em verdade. A credibilidade das fontes e evidências é avaliada separadamente da popularidade.
- O Mestre pode definir a verdade oculta de um acontecimento e acompanhar como versões, relatos e provas chegam a cada personagem.

### Notícias geradas por acontecimentos do mundo
- Eventos do mundo podem sugerir pautas e notícias: crimes, acidentes, incêndios, desastres, manifestações, festas, eventos públicos, descobertas e outros acontecimentos relevantes.
- A geração automática considera observabilidade, testemunhas, registros, relevância, interesse público, linha editorial, risco e disponibilidade de jornalistas.
- Um evento privado ou desconhecido não se torna automaticamente notícia pública. Deve existir uma fonte ou caminho plausível de descoberta.
- A notícia pode surgir como rumor, relato inicial, cobertura em andamento, confirmação, correção ou desmentido, conforme evidências acumuladas.
- Diferentes veículos podem produzir versões diferentes do mesmo evento, respeitando suas fontes, linha editorial e momento de publicação.
- Crimes e investigações mantêm limites de sigilo e de divulgação, não expondo automaticamente provas restritas, testemunhas protegidas ou dados privados.

### Publicidade, classificados e economia da mídia
- Empresas e organizações podem contratar anúncios em jornais, revistas, rádio, TV, portais, sites, podcasts, streaming e redes sociais.
- Campanhas possuem anunciante, orçamento, custo, público-alvo, região, canal, duração, formato, alcance estimado, contrato e resultados observados.
- O custo depende do canal, veículo, período, formato, audiência e região, de acordo com tabela ou negociação configurada.
- A entrega do anúncio depende da disponibilidade do veículo e canal; falha de transmissão ou interrupção deve refletir entrega e resultado.
- Anúncios podem divulgar produtos, serviços, vagas, imóveis, veículos, objetos, eventos e comunicados.
- Classificados possuem anunciante, categoria, descrição, preço, localização/área, validade, canal, estado e contatos permitidos.
- Assinaturas, vendas de edições, anúncios, patrocínios, pagamentos a criadores, salários e custos operacionais integram o sistema financeiro sem lançamentos duplicados.
- Publicidade patrocinada deve ser identificável como tal, sem se confundir com notícia ou apuração independente.

### Telefonia, mensagens, internet e comunicação interpessoal
- Telefonia fixa e celular permitem chamadas entre NPCs e jogadores conforme número/identidade, cobertura, disponibilidade, crédito/plano e estado dos dispositivos.
- Chamadas podem ser atendidas, recusadas, perdidas, encaminhadas ou interrompidas; o histórico registra somente os metadados e conteúdo permitido pelas regras de privacidade.
- SMS e outros canais compatíveis podem funcionar sem aplicativos de internet, desde que haja cobertura e infraestrutura telefônica disponível.
- Internet, telefonia e redes de comunicação possuem infraestrutura, cobertura, custos, capacidade, dependências de energia e possíveis interrupções.
- A disponibilidade de comunicação é regional e depende de antenas, centrais, cabos e ativos cadastrados; não presumir cobertura universal.
- Correios e serviços de entrega transportam cartas, documentos, jornais, encomendas e correspondências com origem, destino, remetente, destinatário, rota, estado e prazo.
- NPCs recebem convites, avisos, cobranças, notificações e correspondências conforme endereços, canais e rotinas; entregas podem atrasar, falhar ou ser devolvidas.
- A comunicação presencial, por telefone, SMS, internet, rádio, TV e correio possui velocidade, alcance, custo, persistência e privacidade distintos.

### Reputação, notoriedade e consequências
- Publicações, entrevistas, transmissões e acontecimentos podem aumentar ou diminuir notoriedade e reputação de jogadores, NPCs, empresas, instituições e organizações.
- Reputação é contextualizada por público, região, grupo e assunto; uma pessoa pode ser conhecida de formas diferentes por comunidades distintas.
- Consequências sociais incluem confiança, rejeição, oportunidades, perda de clientes, protestos, investigação, convites e conflitos.
- Reações dependem do que cada NPC ou grupo efetivamente sabe, acredita e valoriza, e não de uma atualização global de opinião.
- O sistema permite resposta pública, contestação, correção e mudança posterior de reputação diante de novas informações.

### Privacidade, sigilo, segurança e permissões
- Conversas privadas, mensagens, dados pessoais, fontes confidenciais, registros investigativos e conteúdos restritos não são públicos por padrão.
- A consulta, publicação ou compartilhamento exige autorização ou regra explícita aplicável.
- Proximidade no mapa não concede acesso a conteúdo privado ou a conversas não ouvidas.
- Cada conteúdo possui audiência/permissões e trilha de autoria e acesso compatível com sua natureza.
- Jogadores só veem conteúdo compatível com sua identidade, localização, percepção, relações e acesso.
- O Mestre possui ferramentas para definir sigilo, revelar informações e consultar histórico, mantendo auditoria.
- Moderação e denúncias em redes sociais devem produzir histórico e consequência configurável, sem apagar a proveniência original.

### Controle do Mestre e mapa
- O Mestre pode criar, editar, publicar, retirar, agendar e vincular notícias, rumores, entrevistas, transmissões, campanhas, anúncios, classificados e eventos midiáticos.
- Pode controlar organizações, redações, equipes, profissionais, canais, frequências, coberturas, linhas editoriais, audiência e velocidade de circulação.
- Pode definir o que é verdade no mundo, o que é público, o que é privado e quais versões cada NPC/grupo conhece ou acredita.
- O mapa pode mostrar instalações de mídia, áreas de cobertura, ocorrências noticiadas, equipes em campo e distribuição de jornais quando esses dados existirem.
- Intervenções manuais registram autor, data de jogo, motivo e versão anterior; sincronizações externas não sobrescrevem decisões do Mestre.
- A visão administrativa distingue fatos do mundo, informações públicas, informações privadas, rumores, relatos e crenças individuais.

## Integrações obrigatórias

- **NPCs e vida autônoma:** profissões de mídia, hábitos de informação, rotinas, relações, memória, crenças, publicações, entrevistas e reputação.
- **Mapa e territórios:** instalações, endereços, coberturas de veículos, eventos locais e ocorrências observáveis; preservar a árvore territorial.
- **Segurança e justiça:** ocorrências, testemunhas, perícia, investigações, denúncias e informações protegidas, sem quebrar cadeia de custódia ou sigilo.
- **Serviços públicos e emergência:** alertas oficiais, acidentes, incêndios, desastres, evacuações e comunicados de interesse público.
- **Economia e estabelecimentos:** publicidade, assinaturas, vendas, impressão, distribuição, salários, patrocínios, classificados e campanhas.
- **Infraestrutura urbana:** energia, internet, telefonia, rádio, cobertura, gráficas, correios e interrupções.
- **Comunidade e eventos:** escolas, cultura, lazer, manifestações, eventos públicos, grupos, organizações e agenda local.
- **Clima e meio ambiente:** condições de transmissão externa, eventos ambientais, alertas e cobertura em campo.
- **Relógio e simulação:** pauta, apuração, impressão, distribuição, transmissão, circulação, atraso, reação, correção e memória persistente.

## Critérios de aceite

1. É possível cadastrar organizações, veículos e canais com equipe, programação, cobertura, recursos, custos e estado operacional.
2. Jornalistas, editores, técnicos, fotógrafos, apresentadores, produtores, gráficos e distribuidores são NPCs com profissão, escala, remuneração, rotina, memória e vínculos.
3. Redações mantêm hierarquia, pautas, reuniões, prazos e produção com estados rastreáveis.
4. Gráficas controlam produção, insumos, equipamentos, filas, custos e capacidade.
5. Jornais e revistas controlam edições, assinaturas, circulação, distribuição, preços e arquivo histórico.
6. Agências distribuem conteúdo com fonte, licença, versão e destinatários identificáveis.
7. Rádio e TV controlam programação, programas, equipes, sinal, cobertura e interrupções regionais.
8. Podcasts e streaming mantêm episódios, eventos ao vivo, participantes, audiência e monetização conforme regras disponíveis.
9. Redes sociais possuem perfis, publicações, comentários, reações, mensagens privadas, grupos, seguidores, moderação e histórico.
10. Algoritmos de conteúdo refletem preferências e acesso, sem revelar informações que o NPC não recebeu.
11. Notícias geradas por eventos exigem observabilidade, fonte ou caminho plausível de descoberta.
12. Jornalistas podem entrevistar, apurar, consultar fontes autorizadas, verificar e publicar conteúdos com etapas e duração.
13. Fontes podem ser identificadas, anônimas ou confidenciais, com proteção de acesso e auditoria.
14. Documentos, imagens, gravações e testemunhos preservam proveniência e contexto.
15. Rumores permanecem distintos de fatos confirmados e sua circulação pode afetar reputação sem alterar a verdade do mundo.
16. Notícias falsas podem ser contestadas, verificadas, corrigidas e desmentidas com referência ao original e alcance da correção.
17. A circulação depende do canal, cobertura, infraestrutura, horário, relações, audiência e disponibilidade, com atrasos reais de simulação.
18. NPCs só passam a conhecer conteúdos que receberam, observaram ou pesquisaram por meios acessíveis.
19. Notícias podem influenciar relações, notoriedade, reputação e decisões segundo o conhecimento efetivo de cada NPC/grupo.
20. Publicidade e classificados controlam orçamento, público, período, custo, entrega e resultados, com lançamentos financeiros consistentes.
21. Chamadas, SMS, internet e correios funcionam de acordo com cobertura, infraestrutura, custo e disponibilidade.
22. Acontecimentos privados não são publicados automaticamente sem fonte ou mecanismo plausível de descoberta.
23. Dados sigilosos e pessoais respeitam permissões; proximidade no mapa não revela mensagens ou conversas privadas.
24. O Mestre consegue controlar notícias, canais, equipes, rumores, campanhas, classificados e conhecimento de NPCs com histórico auditável.
25. A simulação continua sem jogadores próximos e sem duplicar publicações, cópias distribuídas, mensagens, cobranças, compartilhamentos ou reações em reinicializações.

## Dados, privacidade e validação

- Importações externas devem registrar fonte, identificador, data de atualização e confiança; nunca sobrescrever alterações manuais do Mestre.
- Não inventar veículos, instalações, gráficas, antenas, frequências, cobertura, audiência, profissionais ou coordenadas.
- Informação desconhecida deve permanecer desconhecida. A verdade do mundo deve ser separada das crenças e relatos de cada personagem.
- Mensagens privadas, fontes confidenciais e dados pessoais exigem permissões e testes de acesso.
- Testes devem usar SQLite temporário/descartável, nunca o banco real da campanha.
- Cobrir produção editorial, agenda de profissionais, impressão, estoque e distribuição, programação de rádio/TV, queda de sinal, publicação social, viralização controlada, entrega de mensagens, privacidade, cadeia de proveniência, rumores, correções, alcance regional, publicidade, classificados, correio e memória individual dos NPCs.
- Testar concorrência e reinicialização para evitar duplicar edições, impressões, entregas, transmissões, publicações, notificações, contratos, cobranças, comentários e efeitos de reputação.

## Fora do escopo desta PR

Esta PR é exclusivamente documental. Não implementa canais, organizações, redes sociais, telefonia, correios ou simulação; não altera o banco real da campanha; não cria instalações, coberturas, profissionais ou coordenadas fictícias e não modifica os territórios existentes. A implementação deve ser dividida em PRs funcionais pequenas, com testes isolados, integração e revisão técnica.

## Coordenação

Coordenar com contratos de cidade/NPCs, interação social, segurança/justiça, serviços públicos, economia, infraestrutura, comunidade, transporte e mapa. Reutilizar modelos existentes de NPC, organizações, estabelecimentos, ocorrências, mensagens, notificações, eventos, finanças e auditoria para evitar subsistemas duplicados.
