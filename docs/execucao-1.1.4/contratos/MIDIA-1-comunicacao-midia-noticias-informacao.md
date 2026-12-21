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


## Ampliação integral — infraestrutura informacional, circulação e ecossistema de mídia

O sistema de mídia precisa simular produção, distribuição, recepção e impacto da informação. A cidade não deve receber uma notícia inteira ao mesmo tempo: cada conteúdo percorre canais, organizações, redes de contato e aparelhos disponíveis. Verdade do mundo, evidência, relato, interpretação e crença de NPC são estados distintos.

### A. Organização editorial e funcionamento empresarial

- Cada veículo possui proprietário/controlador, direção, linha editorial, público, região, canais, reputação, fontes de receita, despesas, equipe, instalações e situação operacional.
- Departamentos podem incluir pauta, reportagem, investigação, fotografia, vídeo, edição, revisão, jurídico, publicidade, tecnologia, impressão, distribuição e atendimento.
- Redação mantém calendário, reuniões, pautas propostas/aprovadas/recusadas, prioridades, prazos, orçamento e equipe designada.
- Profissionais têm escala, jornada, salário, especialidade, disponibilidade, equipamento, vínculo e relações.
- Veículo pode ter conflito editorial, pressão comercial, conflito de interesse, retratação, crise de reputação, falta de verba ou fechamento temporário conforme eventos.
- Uma pessoa não pode estar simultaneamente em duas transmissões, entrevistas ou reportagens incompatíveis.

### B. Fluxo completo de conteúdo

- Conteúdo percorre estados: ideia/pauta → apuração → coleta de fontes → checagem → edição → revisão/aprovação → agendamento → publicação/transmissão → distribuição → repercussão → atualização/correção/arquivamento.
- Cada estado possui responsável, data de mundo, pendências, recursos, fontes, versões e motivo de transição.
- O conteúdo pode ser cancelado, adiado, bloqueado por risco, revisado ou publicado parcialmente.
- Texto, foto, vídeo, áudio, transmissão e comunicado têm formatos e limitações próprias.
- Publicação mantém versão imutável; alteração cria nova versão ou correção associada.
- A origem de notícia automática deve apontar para ocorrência/evento conhecido por fonte, jornalista, testemunha ou registro acessível.

### C. Jornais impressos, revistas e distribuição

- Edição possui fechamento editorial, seções, páginas, tiragem, preço, assinatura, anunciantes, gráfica, prazo e arquivo.
- Gráfica possui maquinário, capacidade, papel/insumos, funcionários, fila, consumo, custo, manutenção e interrupção.
- Exemplares impressos são lotes; distribuição registra quantidade enviada, ponto de venda, assinante, entregador, rota, venda, devolução e sobra.
- Venda reduz estoque e gera receita; assinatura possui cliente, período, pagamento, endereço e renovação/cancelamento.
- Entrega domiciliar e venda em banca dependem de rota e disponibilidade; não considerar que toda casa recebeu exemplar.
- Arquivo histórico permite consultar edição/data e relacionar reportagens com acontecimentos, preservando fonte e correção.

### D. Rádio, TV, streaming e podcasts em operação

- Grade de programação inclui blocos, episódios, horários, equipe, convidados, duração, publicidade, audiência, repetição e arquivo.
- Transmissão ao vivo exige estúdio/equipamento ou equipe externa, energia, canal, sinal e profissionais livres.
- Reportagem de campo registra equipe, posição, meio de comunicação, acesso, duração, material coletado e riscos.
- Rádio pode operar com canais distintos de internet; TV/streaming dependem da infraestrutura que estiver configurada.
- Falha de energia, cabo, antena, backhaul, equipamento, estúdio ou profissional pode interromper uma programação específica.
- Podcast pode ser gravado, editado, agendado, publicado e patrocinado; streaming ao vivo possui espectadores concorrentes e limite de capacidade quando configurado.
- Arquivo de transmissão pode estar incompleto, com baixa qualidade ou sem gravação se não havia equipamento/capacidade.

### E. Redes sociais e mensagens

- Perfil possui conta, identidade pública, identificador, bio, imagem, seguidores, contatos, privacidade, bloqueios, preferências, reputação e histórico.
- Conteúdo tem autor, data, formato, público, mídia, local/contexto, origem, canal, visibilidade e estado de moderação.
- Comentários, reações, compartilhamentos, respostas, marcações, denúncias e bloqueios são eventos separados com autoria e horário.
- Mensagens privadas exigem participação/autorização e não podem aparecer em feed público, mapa ou busca global.
- Grupos têm regras, administradores, aprovação de membros, visibilidade, tópicos, arquivos e histórico; grupo privado não é descoberto por qualquer NPC.
- NPCs podem escrever, revisar, apagar/arquivar conforme política, publicar, responder, bloquear e denunciar, respeitando personalidade, contexto e canal.
- Moderação pode limitar alcance, ocultar, remover, suspender e restaurar publicação com justificativa e registro.
- Contas falsas, impersonação, bots ou spam podem existir como eventos ficcionais, mas precisam de autoria/mecanismo e não podem ser gerados de forma indiscriminada.

### F. Algoritmo de distribuição e viralização

- Distribuição considera seguidores, contatos, assunto, interesse, idioma, horário, região, popularidade, reputação do emissor, histórico de engajamento e configurações de privacidade.
- Alcance é calculado/estimado, não equivale a visualização comprovada; recepção de conteúdo precisa de evento de entrega/consulta quando a simulação depende do conhecimento individual.
- Viralização depende de compartilhamento sucessivo, audiência, relevância e tempo; não acontece automaticamente só porque o conteúdo foi publicado.
- Algoritmo pode produzir bolhas de informação e exposição desigual, mas não pode conceder onisciência ou revelar fonte restrita.
- NPC pode ver, ignorar, reagir, acreditar, duvidar, pesquisar ou encaminhar conteúdo de acordo com preferências e tempo disponível.
- Recomendação não altera a verdade factual nem torna rumor verdadeiro.

### G. Jornalismo investigativo e proteção de fontes

- Pauta investigativa guarda hipótese, interesse público, fontes, evidências, risco, equipe, orçamento, plano e estado.
- Entrevista registra entrevistador, participante, consentimento/condições, perguntas/relatos permitidos, gravação e restrição de publicação.
- Fonte anônima/confidencial tem identidade protegida por ACL separada do conteúdo publicável; o jornalista pode saber algo que editor ou público não sabe.
- Documentos/imagens/gravações possuem origem, autenticidade, contexto, integridade, autorização e possível contestação.
- Veículo avalia risco de publicar, direito de resposta, interesse público, sigilo judicial, segurança de fonte e privacidade.
- Jornalista pode investigar corrupção, crime, instituição, empresa, facção ou segredo sobrenatural, mas precisa obter pistas/evidências legitimamente.
- Publicação não substitui investigação policial, prova judicial ou autorização do Mestre; versões podem divergir.

### H. Fatos, rumores, desinformação e correções

- O sistema guarda quatro camadas separadas: estado verdadeiro do mundo; evidências disponíveis; conteúdo publicado/relatado; crenças/conhecimento de cada receptor.
- Rumor tem origem, texto/alegação, região, fonte conhecida/desconhecida, confiança, alcance e histórico de transformação.
- Rumor pode mudar ao ser repassado, perder contexto, receber exagero ou contestação; cada derivação mantém ligação à origem quando conhecida.
- Conteúdo deliberadamente falso exige autor/causa/objetivo ou evento que o produziu; não gerar desinformação sem origem.
- Verificação registra fontes, documentos, contradições, grau de confiança e responsável.
- Correção/retratação referencia publicação anterior, informa alteração e tenta alcançar receptores originais conforme canal/alcance.
- Repetição e viralidade não aumentam, por si só, veracidade.

### I. Relação com acontecimentos públicos e segredos

- Crime, acidente, incêndio, emergência, evento, protesto, desastre, descoberta, falência, premiação, desaparecimento e outro acontecimento pode originar cobertura se alguém ou algum sistema o tornar observável.
- Ocorrência sigilosa, conversa privada, instalação secreta ou identidade sobrenatural não vira notícia automaticamente.
- Jornalista precisa localizar fonte, acessar local, obter documento, entrevistar testemunha ou receber comunicado para conhecer o evento.
- Autoridades podem emitir comunicado oficial com conteúdo, horário, região, porta-voz, canal e restrições.
- Vazamentos são eventos com fonte, autorização, risco e conhecimento limitado; não revelar a origem ao público sem investigação.
- Repercussão afeta cada NPC conforme exposição real e interpretação, não opinião mundial uniforme.

### J. Publicidade, patrocínio e classificados

- Anúncio tem anunciante, agência, canal, formato, público, região, frequência, duração, orçamento, preço, contrato, material e resultado.
- Patrocínio identifica relação comercial com programa, evento, influenciador ou veículo.
- Entrega de campanha é limitada à audiência/cobertura e disponibilidade do meio; interrupção pode reduzir exposição.
- Classificados podem anunciar imóveis, veículos, trabalho, serviços, itens e eventos, com preço, validade, contato, condição, localização e estado.
- Fraude de anúncio, oferta falsa, produto indisponível e disputa comercial geram reclamação/ocorrência quando descobertos.
- Receita, comissão, assinatura, patrocínio, mídia paga e pagamento a criadores usam ledger e contrato.

### K. Telefonia, SMS, internet, correio e notificações

- Chamada telefônica possui origem/destino, número/identidade, estado, duração, custo/plano, cobertura, privacidade e histórico permitido.
- SMS/mensagem não depende necessariamente de aplicativo de internet, mas exige serviço e rede compatíveis.
- Internet/app requer terminal, conta, cobertura, energia e autorização; indisponibilidade afeta entrega e publicação.
- Correio registra remetente/destinatário, endereço, conteúdo/categoria, postagem, rota, triagem, transporte, tentativa, entrega, recusa e devolução.
- Convites, cobranças e notificações têm canal, prioridade, validade, destinatário e estado; não garantir leitura pelo receptor.
- Notificações automáticas não devem vazar conteúdo privado em tela bloqueada ou feed sem regra de privacidade.

### L. Audiência, confiança e efeitos sociais

- Métricas distinguem impressão, alcance potencial, entrega, visualização, leitura, audiência ao vivo, comentário, compartilhamento, assinatura e conversão.
- Reputação do veículo, jornalista, empresa, fonte e figura pública é contextual por assunto/região/grupo.
- Notícia pode gerar apoio, crítica, protesto, boicote, contratação, perda de cliente, investigação, alerta e mudança de rotina conforme o que cada grupo recebeu.
- Influenciador pode ter contratos, patrocínios, rotina de publicação, crescimento/perda de público, denúncia e conflito com marcas.
- O NPC não recebe evento social de repercussão se não estiver no alcance, seguir o canal, receber compartilhamento ou consultar informação.

### M. Controle do Mestre e critérios adicionais de aceite

1. Conteúdo passa por fluxo editorial e guarda autoria, versões, fonte e horário.
2. Mídia impressa controla tiragem, estoque, venda, assinatura e distribuição por rota.
3. Rádio/TV/streaming dependem de equipe, equipamento, energia e cobertura.
4. Redes sociais separam público, privado, grupos, mensagens e moderação.
5. Algoritmos personalizam distribuição sem conhecimento global automático.
6. Jornalismo investigativo protege fontes e preserva proveniência.
7. Rumor, fato, evidência e crença individual permanecem separados.
8. Correção/retratação é versionada e distribuída aos receptores possíveis.
9. Anúncios e classificados usam orçamento, contrato, audiência e ledger.
10. Telefonia, SMS, internet e correios possuem falhas, atrasos e cobertura diferentes.
11. O Mestre consegue editar a verdade do mundo e controlar revelações sem vazar segredo.
12. Testes cobrem fluxo de pauta, concorrência de profissional, queda de sinal, entrega parcial, viralização, privacidade, source protection, correção, publicidade, correio e restore.



## Auditoria do que já existe no produto — 2026-12-20

Esta seção separa capacidades existentes de lacunas reais. A existência de uma tabela ou rota não significa que todo o requisito MIDIA-1 esteja concluído.

### Capacidades existentes que devem ser reutilizadas

- **Contas e comunicação privada:** `internet_accounts` mantém contas vinculadas a personagens; `internet_contacts` controla contatos/bloqueios; `internet_conversations`, `internet_participantes` e `internet_messages` sustentam conversas e mensagens privadas. As rotas ficam em `servidor/src/routes/internet.ts`, com checagem de titularidade/participação, paginação e fronteira de campanha. Não criar outro sistema de DM.
- **Perfis e publicações:** `internet_publicacoes` já distingue notícia, post de perfil, anúncio e classificado, com autoria, visibilidade, estado e horário. As rotas de escrita/leitura ficam em `internet-escrita.ts` e `internet-publica.ts`; perfis, patrocínios e transmissões ao vivo possuem módulos/rotas próprios. Ampliar esses domínios sem duplicar feed, identidade, moderação ou ledger.
- **Sites e páginas:** `internet_sites` e `internet_pages` representam sites e páginas por campanha, com estado e versão. Não tratar página como uma nova rede social ou como edição impressa.
- **Pauta e publicação jornalística por NPC:** `npc_pautas`, `npc-pautas.ts` e `routes/npc-pautas.ts` já implementam estados `aberta → em_apuracao → pronta → publicada` (ou `descartada`), transição com CAS, auditoria, deduplicação e teto de três coberturas por evento-fonte. A atribuição atual é iniciada explicitamente pelo Mestre; NPC não se autoatribui pauta nesta fatia.
- **Gate profissional:** `jornalista.ts` resolve a profissão `jornalista` pelo ruleset/estrutura publicada da ficha; não aceitar profissão declarada pelo cliente nem texto livre como autorização.
- **Fonte e proveniência editorial:** `internet-fontes.ts` resolve fontes dentro da transação e limita a composição aos campos públicos permitidos. No pipeline editorial atual, a fonte factual suportada é `civil_registry_event` confirmado e público. Uma publicação não pode servir como prova factual de outra publicação.
- **Publicação NPC:** `internet-npc.ts` valida personagem NPC aprovado/reaberto, profissão ou vínculo institucional aplicável, fonte tipada, correção sem ciclo, idempotência e auditoria na mesma transação. O NPC não recebe conta/sessão humana.
- **Memória individual:** `npc_memoria` e `npc-memoria.ts` guardam fonte, canal, confiança e instante de aquisição, com deduplicação. A implementação atual recusa fontes restritas/privadas; não é autorização para tornar qualquer notícia conhecida por toda a população.
- **Órgãos públicos:** `public_organs` e `org_members` representam órgãos públicos e seus ocupantes/cargos. O campo `tipo` é voltado a prefeitura, polícia, justiça, saúde, educação, banco e outros órgãos institucionais. Não usar essas tabelas como se já fossem cadastro genérico de jornais privados, emissoras, gráficas ou agências.
- **Patrocínio:** existe fluxo próprio em `internet-patrocinios.ts` com contrato, conta financeira, estado e liquidação. A evolução de anúncios deve integrar esse fluxo/ledger, não movimentar saldo diretamente nem presumir entrega de campanha.
- **Evidência de homologação:** `teste-editorial-pautas.mjs` cobre o pipeline editorial público de evento civil → pauta NPC → publicação com fonte tipada → memória; os testes de Internet cobrem contas, contatos, mensagens, publicações e visibilidade. Esses testes são base de regressão, não prova de que rádio, TV, impressão ou correios já existam.

### Lacunas confirmadas que não devem ser anunciadas como prontas

- Não foi localizado um domínio genérico de organizações de mídia com proprietário, departamentos editoriais, veículos, canais, contratos, equipe e instalações.
- A pauta NPC existente não possui agenda editorial autônoma, reunião de redação, atribuição por disponibilidade/escala ou concorrência entre equipes; sua criação atual é controlada pelo Mestre.
- O resolver editorial de fontes está limitado a eventos civis públicos. Entrevistas, fontes humanas, documentos, imagens, gravações e registros autorizados ainda precisam de um modelo verificável de proveniência e permissões.
- A memória atual não representa entrega individual de uma publicação a cada NPC. Uma notícia pública não pode ser usada como atalho para atualizar o conhecimento de todos.
- Não foi localizado o ciclo operacional de edição impressa, tiragem, gráfica, insumos, estoque de exemplares, banca, assinatura física e entrega por rota.
- Não foi localizado o ciclo operacional de emissoras de rádio/TV com grade, frequência/canal, equipe, equipamento, cobertura territorial e interrupção de sinal. A rota de transmissão ao vivo existente não equivale a esse domínio completo.
- Telefonia, SMS e correios com filas, rotas, cobertura, tentativas e comprovante de entrega ainda não formam um sistema integrado descrito neste contrato.
- Métricas existentes de publicação, visualização ou patrocínio não devem ser confundidas com alcance potencial, entrega comprovada, leitura, audiência ao vivo ou conhecimento efetivo do receptor.

## Decomposição obrigatória em entregas funcionais

MIDIA-1 continua sendo o contrato-mãe. Cada entrega abaixo deve ser uma PR funcional pequena, com seu próprio contrato de execução, testes temporários e gates de privacidade. Não transformar esta PR documental em um pacote de código de grande porte e não criar uma tabela paralela quando houver domínio existente adequado.

| Fatia funcional proposta | Escopo fechado | Reuso e dependências |
|---|---|---|
| **MIDIA-2 — Organizações e veículos** | Cadastro/gestão de empresa de mídia, veículo, proprietário, linha editorial, canais, instalações conhecidas, operação e vínculo de profissionais; permissões Mestre e auditoria. | Reutilizar NPCs/personagens, empresas, finanças, estabelecimentos e lugares. Definir entidade de mídia própria ou extensão genérica após auditoria; não reutilizar `public_organs` como empresa privada. |
| **MIDIA-3 — Redação e produção editorial** | Departamentos, profissionais, cargos, escalas, pauta, reunião, responsável, prazo, fila e estados editoriais; impedir dupla alocação incompatível de profissional/equipe. | Estender `npc_pautas` e `jornalista.ts`; preservar CAS, dedupe, gates e autoria. A atribuição automática só considera disponibilidade e conhecimento plausível do NPC. |
| **MIDIA-4 — Fontes, entrevistas e investigação** | Entrevistas, testemunhas, documentos, imagens, gravações, autorização de uso, fonte identificada/anônima/confidencial, evidência, contestação e cadeia de custódia editorial. | Estender `internet_publicacao_fontes` e `internet-fontes.ts` com tipos tipados e resolvers NaTx; ACL separada para identidade confidencial. Não expor segredo policial, dado privado nem fonte por projeção pública. |
| **MIDIA-5 — Distribuição e conhecimento individual** | Entrega por veículo/canal/território/tempo, destinatários ou grupos elegíveis, confirmação de recebimento/leitura quando aplicável, correção aos receptores do original e memória/belief individual. | Reutilizar `internet_publicacoes`, `npc_memoria`, timeline, eventos e notificações. Outbox/entrega idempotente; não atualizar toda a população nem inferir leitura a partir de publicação. |
| **MIDIA-6 — Rádio, TV, podcasts e streaming** | Grade, programas, episódios, convidados, estúdio/equipe/equipamento, transmissões ao vivo, sinal, cobertura regional, gravação e interrupções. | Integrar `internet-live`, patrocínio, energia, infraestrutura e relógio do mundo. Cobertura usa dado cadastrado/configurado; não criar frequência, antena ou alcance fictício. |
| **MIDIA-7 — Imprensa, gráficas e distribuição física** | Edições, fechamento, tiragem, insumos, máquinas, capacidade, fila, estoque, bancas, assinantes, entregadores, rotas, devoluções e arquivo histórico. | Integrar estabelecimentos, trabalho, estoque, finanças, transporte, lugares e rotas. Débito/receita/estoque atômicos e lotes idempotentes; não presumir entrega em toda residência. |
| **MIDIA-8 — Redes, grupos e moderação** | Completar interações, grupos, comentários, reações, denúncia, bloqueio, moderação, feed e preferências/algoritmo individual. | Estender contas, contatos, conversas, publicações e denúncia existentes. Mensagem privada permanece fora do feed público; recomendação não altera verdade nem permissões. |
| **MIDIA-9 — Telefonia, SMS e correios** | Chamadas, SMS, caixas de entrada, postagem, triagem, transporte, tentativa, entrega, recusa e devolução, com custo, cobertura e atraso. | Reutilizar personagens, terminais/contas, transporte, endereços, finanças e notificações; distinguir canal independente de Internet quando aplicável. |
| **MIDIA-10 — Publicidade e classificados** | Campanhas, orçamento, contratos, veiculação, entrega estimada/comprovada, público-alvo, validade, resultado, anúncio fraudulento e reclamações. | Reutilizar `internet_publicacoes`, `internet-patrocinios.ts`, `internet-live`, ledger financeiro, lojas/estoque e moderação. Não duplicar contratos nem pagar por alcance não comprovado. |
| **MIDIA-11 — Mestre, mapa e auditoria integrada** | Painel para controlar veículos, programação, notícias, rumores, fontes protegidas, cobertura, distribuição e conhecimento; visualizações territoriais apenas quando houver localização e cobertura persistidas. | Reutilizar mapa, territórios, timeline, permissões e auditoria. Toda intervenção manual registra autor, instante do mundo, motivo e estado anterior; não altera a árvore territorial da campanha. |

### Ordem de execução e critérios de entrada

1. MIDIA-2 e MIDIA-3 estabelecem quem produz informação e em qual organização. MIDIA-4 depende desses vínculos editoriais, mas sua proteção de dados deve ser especificada antes de aceitar documentos ou fontes confidenciais.
2. MIDIA-5 depende de publicação/fonte tipada e define entrega, recepção e conhecimento individual; nenhuma integração de NPC pode pular essa etapa.
3. MIDIA-6 e MIDIA-7 são canais distintos e podem avançar em paralelo após a definição de organizações, equipe, custos e cobertura.
4. MIDIA-8 amplia os domínios sociais já existentes; não recriar contas, contatos, conversas, mensagens ou publicações.
5. MIDIA-9 implementa canais de telecomunicação/correio que não podem depender indevidamente de Internet.
6. MIDIA-10 integra monetização somente depois de existir entrega/veiculação mensurável. MIDIA-11 fecha a operação do Mestre e a projeção cartográfica depois que os dados territoriais estiverem persistidos.

Cada PR funcional deve incluir: migração reversível quando necessária; autorização por campanha e ator; isolamento cross-campaign; validação server-side e fail-closed; transações para mudanças financeiras/estoque; idempotência e concorrência; projeções sem vazamento; testes unitários, HTTP e UI quando aplicável; restore/import; SQLite temporário/descartável. Não usar o banco real da campanha nos testes.

### Regra de conclusão do contrato

A documentação MIDIA-1 pode ser revisada independentemente, mas a funcionalidade só pode ser anunciada como concluída depois que cada fatia aplicável estiver implementada, homologada no SHA exato e integrada sem duplicar os domínios existentes. Um check verde de documentação não é evidência de implementação. Manter o estado de cada fatia como **não iniciada**, **em execução**, **homologação** ou **concluída**, sempre com PR/commit/teste verificável.
