# AMBIENTE-1 — Clima, natureza e meio ambiente

**Escopo:** contrato funcional para Mestre RPG 1.1.4.  
**Origem:** Quiz 14 — Clima, natureza e meio ambiente (20 requisitos selecionados).  
**Tipo desta PR:** documentação de requisitos; não implementa código, rotas, banco, telas ou simulação.

## Objetivo

Definir uma camada ambiental persistente, regional e temporal que conecte clima, visibilidade, mobilidade, NPCs, vegetação, animais, água, poluição, infraestrutura, saúde e ocorrências. Condições ambientais devem produzir efeitos localizados e explicáveis no mundo, inclusive quando não houver jogadores próximos.

## Requisitos funcionais confirmados

1. O clima varia conforme região, estação do ano e passagem do tempo.
2. O mundo possui chuva, garoa, tempestades, neve, vento, calor, frio, neblina e outras condições climáticas.
3. Temperatura, umidade e sensação térmica afetam NPCs e jogadores.
4. Chuva e neve podem alterar ruas, trânsito, transporte e deslocamento a pé.
5. Tempestades podem provocar quedas de árvores, danos e interrupções de serviços.
6. Neblina, chuva forte e escuridão podem reduzir a visibilidade no mapa e nas ruas.
7. O clima influencia roupas, rotinas, atividades e decisões dos NPCs.
8. Previsões meteorológicas e alertas podem ser consultados por NPCs e jogadores.
9. Alertas de tempestades, enchentes e condições perigosas podem ser emitidos automaticamente.
10. Rios, lagos, canais e áreas costeiras possuem características e condições próprias quando cadastrados.
11. Parques, praças, jardins, florestas e áreas verdes possuem vegetação e manutenção.
12. Árvores podem crescer, adoecer, cair e precisar de manutenção ou remoção.
13. Animais silvestres vivem em habitats adequados e podem circular, fugir e reagir à presença de pessoas.
14. Animais domésticos possuem donos, necessidades, rotinas e locais de circulação.
15. Poluição do ar, da água e do solo pode afetar a saúde e o ambiente.
16. Lixo, esgoto e resíduos industriais podem contaminar áreas conforme as condições locais.
17. Obras, desmatamento e atividades industriais podem alterar o ambiente e seus riscos.
18. Enchentes dependem de chuva, drenagem, relevo e condições das redes de água quando esses dados existirem.
19. Incêndios em áreas naturais podem se espalhar conforme vegetação e condições climáticas.
20. O Mestre pode alterar clima, criar eventos ambientais e administrar áreas naturais pelo mapa.

## Modelo de domínio

### Clima e tempo
- O clima é calculado por região e intervalo de simulação, com estação do ano, temperatura, umidade, precipitação, vento, nebulosidade, visibilidade e fenômenos ativos quando esses dados forem suportados.
- As condições mudam ao longo do tempo; uma região não precisa compartilhar exatamente o mesmo clima de outra.
- Eventos como garoa, chuva, tempestade, neve, calor, frio e neblina têm início, duração, intensidade, área e histórico próprios.
- A passagem do tempo, a sazonalidade e condições regionais devem usar regras explícitas e reproduzíveis.
- Previsões são estimativas com horizonte, validade e nível de confiança; não devem apresentar certeza absoluta quando o modelo não a fornece.
- NPCs e jogadores consultam previsões e alertas apenas por meios de comunicação e conhecimento disponíveis no mundo.

### Sensação térmica e comportamento
- Temperatura, umidade, vento, precipitação e abrigo influenciam sensação térmica e desconforto, conforme parâmetros de jogo definidos.
- NPCs podem adaptar roupas, abrigo, horários, deslocamentos, trabalho e lazer conforme clima, recursos, profissão e necessidades.
- Efeitos sobre saúde devem integrar o sistema de saúde já especificado, sem criar diagnósticos ou danos arbitrários.
- Jogadores recebem efeitos equivalentes pelas regras do jogo, com clareza sobre origem e duração.
- Rotinas e decisões devem ser persistentes e auditáveis, evitando reprocessar a mesma reação a cada ciclo.

### Visibilidade e mobilidade
- Neblina, precipitação intensa, escuridão e outros fenômenos reduzem a visibilidade conforme intensidade, iluminação, obstáculos e condições locais.
- A visibilidade no mapa representa o que cada entidade consegue perceber; não revela automaticamente NPCs, locais, perigos ou informações sigilosas.
- Chuva, neve, gelo ou outros fenômenos só alteram velocidade, aderência, frenagem e acessibilidade quando a condição existir e a regra do veículo/terreno suportar o efeito.
- Trânsito, ônibus, metrô, trens, táxis, aplicativos, motoboys, pedestres e veículos de emergência integram a mesma camada de mobilidade.
- Interrupções, quedas de árvores, alagamentos e danos ambientais podem bloquear trechos confirmados e gerar desvios localizados.

### Tempestades e ocorrências ambientais
- Tempestades podem causar queda de árvores, danos em estruturas, falhas de energia/comunicação e chamados, considerando intensidade, exposição, estado dos ativos e dados locais.
- Cada ocorrência registra área, origem, horário, intensidade, entidades afetadas, equipes acionadas, recursos, consequência e estado.
- Alertas automáticos devem usar limiares configurados e dados disponíveis, com região afetada, antecedência, validade e canal de divulgação.
- Alertas não devem ser disparados repetidamente pelo mesmo fenômeno e região sem mudança relevante.
- Eventos ambientais integram defesa civil, bombeiros, saúde, polícia, infraestrutura e transporte sem duplicar o sistema de ocorrências.

### Água, drenagem e enchentes
- Rios, lagos, canais, corpos d'água e áreas costeiras só existem na simulação quando cadastrados ou importados de fonte confirmada.
- Cada elemento hídrico pode possuir geometria/posição confirmada, características, nível/estado quando disponível, margens, conexão e histórico.
- Enchentes dependem de precipitação acumulada, drenagem, relevo, impermeabilização, cursos d'água e condição das redes; somente fatores efetivamente modelados devem influenciar o resultado.
- Não inventar rios, canais, altitude, topografia, drenagem ou áreas inundáveis para completar vazios de dados.
- Inundações devem ter extensão, profundidade/intensidade, duração, evolução e entidades afetadas localizadas.
- Áreas alagadas podem afetar residências, empresas, vias, infraestrutura, habitats e rotas de emergência conforme a interseção espacial existente.

### Vegetação e áreas verdes
- Parques, praças, jardins, florestas e demais áreas verdes possuem cadastro, limites/localização quando conhecidos, vegetação, manutenção, condições e histórico.
- Espécies, porte e habitat só devem ser definidos a partir de dados importados confiáveis ou cadastro do Mestre; não inventar composição ecológica local.
- Árvores e vegetação podem crescer, adoecer, sofrer danos, cair ou ser removidas conforme regras de tempo, clima, ambiente e manutenção.
- Queda de árvores pode gerar chamados, danos, bloqueios de vias e interrupções de serviços somente quando houver elementos e posições afetados.
- Equipes municipais podem executar poda, remoção e manutenção, usando escalas, equipamentos, veículos, rotas e recursos existentes.

### Animais silvestres e domésticos
- Animais silvestres têm espécie, habitat adequado, necessidades, área de circulação, comportamento e resposta a perturbações conforme dados configurados.
- A presença e movimentação de animais devem respeitar habitats e áreas cadastradas, disponibilidade de alimento/água e condições ambientais.
- Animais podem fugir, se esconder, aproximar-se, reagir ou migrar localmente conforme percepção, risco e comportamento definido.
- Animais domésticos possuem vínculo com tutor/residência ou condição de abandono explicitamente registrada, necessidades, estado de saúde, rotina e locais de circulação.
- NPCs tutores podem alimentar, cuidar, levar ao veterinário, perder ou procurar animais domésticos, de acordo com regras implementadas.
- Não gerar populações, espécies raras ou animais em áreas incompatíveis apenas para preencher o mapa.

### Poluição e contaminação
- Poluição do ar, da água e do solo é representada por eventos/fontes, tipo, intensidade, área, duração, dispersão/propagação e histórico.
- Fontes possíveis incluem atividades industriais, tráfego, lixo, esgoto, incêndios e resíduos, desde que existam instalações e eventos correspondentes.
- A dispersão depende de vento, água, drenagem, solo e outras relações ambientais quando modeladas; não presumir contaminação de áreas sem caminho ou evidência.
- Efeitos à saúde integram o sistema médico e devem ter intensidade, exposição, duração e regra claras.
- Limpeza, saneamento, fiscalização, controle de fonte e recuperação ambiental podem reduzir riscos com custos, equipes e tempo.
- Obras, desmatamento e atividades industriais podem modificar vegetação, impermeabilização, habitats, emissões, drenagem e riscos conforme ações e dados registrados.

### Incêndios em áreas naturais
- Focos em vegetação são eventos associados a área, combustível vegetal, intensidade, vento, clima, barreiras e histórico.
- A propagação deve respeitar vegetação cadastrada, condições ambientais e ações de combate, com limites espaciais e temporais determinísticos.
- Fumaça e calor podem afetar pessoas, animais, visibilidade, saúde e infraestrutura conforme alcance calculado.
- Bombeiros, defesa civil e demais equipes respondem por meio do sistema compartilhado de ocorrências, sem despachos duplicados.
- Áreas queimadas e danos ambientais permanecem registrados e podem demandar recuperação e manutenção.

### Controle do Mestre e mapa
- O Mestre pode definir clima, iniciar/encerrar eventos, ajustar intensidade e área, administrar vegetação, animais, fontes de poluição e ocorrências ambientais.
- Ferramentas devem permitir visualizar camadas ambientais, alertas, áreas afetadas, cobertura de dados, incertezas e histórico.
- Alterações manuais registram autor, horário de jogo, motivo e valor anterior; sincronizações externas não as sobrescrevem.
- Jogadores veem condições e fenômenos conforme percepção, localização e acesso; informação meteorológica ou ambiental remota exige canal/conhecimento compatível.
- O Mestre pode configurar parâmetros de simulação, mas deve conseguir distinguir dados reais/importados, dados cadastrados manualmente e fenômenos gerados pelo sistema.

## Integrações obrigatórias

- **Mapa e territórios:** camadas, áreas, visibilidade, posição e interseções; preservar a hierarquia territorial e não inventar geometria.
- **NPCs vivos:** roupas, abrigo, rotina, trabalho, transporte, comportamento, memória e necessidades.
- **Mobilidade:** velocidade/segurança, visibilidade, trânsito, bloqueios, rotas, transporte público e prioridade de emergência.
- **Infraestrutura urbana:** energia, água, esgoto, drenagem quando cadastrada, telecomunicações, iluminação e manutenção.
- **Saúde:** exposição térmica, poluição, contaminação, ferimentos, doenças e atendimento.
- **Bombeiros e defesa civil:** tempestades, quedas de árvores, enchentes, incêndios naturais, alertas, evacuações e resgates.
- **Economia e estabelecimentos:** consumo, danos, paralisações, manutenção, perdas e custos de reparo.
- **Animais e vida urbana:** tutores NPCs, veterinários/serviços quando cadastrados, habitats, bem-estar e ocorrências.
- **Relógio e simulação:** sazonalidade, mudanças graduais, evolução ambiental e processamento fora da presença de jogadores.

## Critérios de aceite

1. Clima pode variar por região e tempo, com estado atual, evolução e histórico.
2. Fenômenos meteorológicos possuem área, intensidade e duração; previsões e alertas apresentam validade e incerteza.
3. Temperatura, umidade, vento e precipitação afetam sensação térmica e comportamento conforme parâmetros configurados.
4. Visibilidade e percepção no mapa variam com clima, iluminação, obstáculos e localização sem revelar informação indevida.
5. Chuva/neve e demais condições suportadas podem alterar deslocamento, trânsito e operação de transporte.
6. Tempestades podem gerar danos, quedas de árvores e interrupções apenas em ativos/áreas plausivelmente expostos.
7. Alertas automáticos respeitam limiares e não duplicam notificações sem mudança relevante.
8. Elementos hídricos e áreas verdes respeitam dados cadastrados ou fontes confirmadas.
9. Árvores e vegetação evoluem com o tempo e recebem manutenção rastreável.
10. Animais silvestres permanecem em habitats compatíveis e reagem a estímulos; domésticos mantêm tutor/estado/rotina quando conhecidos.
11. Poluição/contaminação tem fonte, área, intensidade e duração rastreáveis, com impactos localizados e mecanismos de redução.
12. Obras e atividades industriais só alteram o ambiente pelos efeitos registrados e regras definidas.
13. Enchentes dependem exclusivamente dos fatores existentes no modelo e afetam áreas coerentes com os dados espaciais.
14. Incêndios naturais se propagam conforme vegetação e clima configurados, integrados ao despacho de bombeiros.
15. O Mestre consegue controlar e auditar clima e eventos ambientais pelo mapa, distinguindo dados conhecidos, desconhecidos e simulados.
16. A simulação ambiental continua sem jogadores próximos, com limites de processamento, persistência e idempotência.

## Dados, segurança e validação

- Fontes externas devem preservar origem, identificador, data de coleta/atualização, cobertura e nível de confiança.
- Dados ausentes permanecem desconhecidos. Não inventar estações meteorológicas, leituras, topografia, cursos d'água, vegetação, habitats, animais ou áreas de risco.
- Fontes meteorológicas reais, caso usadas, devem ser cacheadas e normalizadas sem substituir edições manuais do Mestre; indisponibilidade externa não pode congelar ou corromper a simulação.
- Testes devem usar SQLite temporário/descartável, nunca o banco real da campanha.
- Cobrir ciclos sazonais, variação regional, transições climáticas, visibilidade, comportamento NPC, mobilidade, alerta duplicado, queda de árvore, interrupção de infraestrutura, enchente, poluição, animais, incêndio natural, percepção e auditoria.
- Testar reinicialização e ciclos offline para evitar duplicação de eventos, alertas, danos, contaminação, movimentações de animais ou efeitos ambientais.

## Fora do escopo desta PR

Esta PR é exclusivamente documental. Não implementa clima, ecossistemas, poluição ou simulação ambiental; não altera o banco real da campanha; não cria coordenadas, habitats ou dados ambientais fictícios e não modifica os territórios existentes. A implementação deve ser dividida em entregas pequenas, com testes isolados, integração e revisão técnica.

## Coordenação

Coordenar com contratos de cidade/NPCs, transporte, infraestrutura, saúde, bombeiros/defesa civil, economia e mapa. Reutilizar modelos existentes de tempo, ocorrências, entidades espaciais, visibilidade, serviços e auditoria em vez de criar subsistemas duplicados.
