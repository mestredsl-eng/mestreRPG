# RESGATE-1 — Bombeiros, incêndios e defesa civil

**Escopo:** contrato funcional para Mestre RPG 1.1.4.  
**Origem:** Quiz 13 — Bombeiros, incêndios e defesa civil (20 requisitos selecionados).  
**Tipo desta PR:** documentação de requisitos; não implementa código, rotas, banco, telas ou simulação.

## Objetivo

Definir resposta persistente e autônoma a incêndios e desastres, com quartéis, equipes, veículos, recursos finitos, chamados, despacho, combate, resgate, evacuação, abrigos, perícia e controle do Mestre pelo mapa. As ocorrências devem afetar a cidade de forma localizada e coerente, integradas a NPCs, serviços públicos, saúde, polícia, infraestrutura, transporte, economia e território.

## Requisitos funcionais confirmados

1. A cidade possui quartéis de bombeiros com equipes, veículos e equipamentos próprios.
2. Bombeiros NPCs possuem escalas, turnos, funções e rotinas.
3. Chamados de incêndio são recebidos, classificados e encaminhados automaticamente.
4. Incêndios podem começar em residências, empresas, veículos, florestas e instalações públicas.
5. O fogo pode se espalhar conforme materiais, vento, clima e condições do ambiente.
6. Fumaça, calor e gases podem colocar NPCs e jogadores em perigo.
7. Alarmes e sistemas de detecção podem identificar incêndios em instalações equipadas.
8. Bombeiros realizam combate ao fogo, resgate, salvamento e evacuação.
9. Equipes possuem água, espuma, equipamentos de proteção e recursos limitados.
10. Viaturas de bombeiros utilizam rotas e prioridade no trânsito.
11. Edifícios possuem saídas de emergência, extintores e sistemas de proteção quando disponíveis.
12. NPCs podem perceber perigos, pedir ajuda, fugir, alertar outras pessoas ou ficar presos.
13. Incêndios podem causar ferimentos, mortes, danos estruturais e perda de patrimônio.
14. Após incêndios, equipes realizam rescaldo, isolamento e avaliação de riscos.
15. Defesa civil coordena alertas, evacuações, abrigos e resposta a desastres.
16. Enchentes, deslizamentos, tempestades e outros desastres podem afetar regiões da cidade.
17. Abrigos temporários recebem pessoas desalojadas e controlam capacidade e recursos.
18. Empresas e instalações podem sofrer interdições até que os riscos sejam eliminados.
19. Perícias identificam causas de incêndios e registram danos e responsabilidades.
20. O Mestre pode criar ocorrências, incêndios, desastres, evacuações e operações de resgate pelo mapa.

## Modelo de domínio

### Quartéis, equipes e escalas
- Quartéis são instalações com localização e território confirmados, áreas de cobertura configuradas, equipes, viaturas, equipamentos, recursos, capacidade e estado operacional.
- Bombeiros são NPCs com função, qualificação, escala, turno, jornada, base, disponibilidade, condição física e histórico de serviço.
- A capacidade de resposta depende de pessoal realmente escalado, viaturas aptas, equipamentos disponíveis, recursos e acesso à ocorrência.
- Equipes e recursos não podem ser despachados para duas ocorrências incompatíveis ao mesmo tempo.
- Não inventar quartéis, bombeiros, veículos, equipamentos, água, espuma, recursos ou coordenadas para preencher lacunas do mundo.

### Chamados e despacho
- Chamados podem vir de jogadores, NPCs, alarmes, sensores ou integração com outros serviços públicos.
- Cada chamado mantém origem, horário de jogo, localização conhecida, tipo, gravidade estimada, evidências, solicitante quando conhecido, status e histórico.
- O sistema classifica e prioriza ocorrências, seleciona recursos disponíveis e registra despacho, deslocamento, chegada, atuação e encerramento.
- O despacho considera cobertura, distância, acessibilidade, trânsito, bloqueios, risco, tipo de ocorrência e capacidade operacional.
- Chamados duplicados sobre o mesmo evento devem ser correlacionados, não gerar ocorrências concorrentes sem justificativa.
- Quando não houver recursos disponíveis, registrar indisponibilidade, atraso e encaminhamento alternativo; nunca criar equipes ou viaturas automaticamente.

### Incêndio e propagação
- Incêndios são eventos espaciais e temporais vinculados a uma origem identificada ou desconhecida, área afetada, intensidade, combustível/material envolvido, fase, riscos e histórico.
- A propagação considera materiais combustíveis, ventilação, barreiras, condições meteorológicas configuradas e recursos de combate, segundo regras determinísticas e testáveis.
- A simulação deve ser limitada a áreas e entidades plausivelmente afetadas; não propagar fogo globalmente ou atravessar barreiras sem regra.
- Fumaça, calor e gases geram áreas de risco próprias, com efeitos sobre pessoas, visibilidade, acesso e instalações.
- Alarmes e detectores só funcionam onde estiverem instalados e operacionais, e podem falhar quando sua energia ou comunicação depender de infraestrutura interrompida.
- Extintores, sprinklers, portas corta-fogo e saídas de emergência só existem quando cadastrados e em condição operacional.

### Combate, resgate e evacuação
- Equipes executam ações compatíveis com sua qualificação, equipamentos, proteção, água/espuma, acesso e risco.
- Recursos possuem quantidade, consumo, reposição, validade/condição quando aplicável e capacidade finita.
- Viaturas de emergência integram o mapa e o sistema de mobilidade, com rota, prioridade configurada, bloqueios, trânsito e estado da viatura.
- NPCs e jogadores podem perceber sinais de perigo conforme visibilidade, distância, barreiras, ruído, comunicação e estado.
- NPCs decidem alertar, pedir ajuda, fugir, auxiliar, esconder-se ou buscar abrigo conforme percepção, personalidade, vínculos, mobilidade e rotas seguras.
- Pessoas podem ficar presas quando saídas estiverem bloqueadas ou inacessíveis; a condição deve ser rastreável e oferecer possibilidade de resgate.
- Evacuações definem perímetro, rotas, pontos de encontro, população estimada/confirmada, prioridade de pessoas vulneráveis e destino seguro, sem teletransportar NPCs.

### Danos, rescaldo e interdição
- Incêndios e desastres podem causar ferimentos, mortes, danos estruturais, perdas de estoque, interrupções de serviços e prejuízos patrimoniais conforme exposição e regras explícitas.
- Danos devem ser localizados e persistentes, com entidade afetada, gravidade, origem, avaliação e histórico.
- Após o combate, equipes podem executar rescaldo, busca secundária, isolamento e avaliação de risco.
- Edifícios, empresas e instalações podem ficar interditados enquanto houver risco ou falta de condições para reabertura; a liberação exige vistoria/decisão registrada.
- Perícia registra origem provável, evidências, danos e responsáveis quando identificáveis, mantendo o vínculo com investigação policial sem presumir culpa.

### Defesa civil e desastres
- Defesa civil mantém plano de resposta, alertas, áreas de risco, equipes, recursos, abrigos e coordenação interinstitucional.
- Enchentes, deslizamentos, tempestades e outros desastres são ocorrências espaciais, com intensidade, área atingida, duração, alertas e consequências definidas por regras configuradas.
- A ocorrência deve considerar topografia, clima e infraestrutura apenas quando esses dados existirem; não inventar relevo, drenagem, rios, áreas de risco ou dados meteorológicos.
- Alertas podem ser emitidos por canais e sistemas disponíveis; falhas de energia/telefonia/internet podem limitar o alcance.
- Abrigos temporários possuem localização confirmada ou cadastrada pelo Mestre, capacidade, equipe, horários, recursos, ocupação, necessidades e registros de entrada/saída.
- A lotação dos abrigos é finita; excedentes precisam de encaminhamento e não podem ser acomodados por capacidade fictícia.

### Controle do Mestre e mapa
- O Mestre pode criar, editar, posicionar, ativar, suspender e encerrar ocorrências, quartéis, abrigos, equipes, perímetros, evacuações e operações.
- Ferramentas do mapa permitem acompanhar risco, fogo/fumaça, recursos despachados, bloqueios, evacuação e locais interditados conforme permissões.
- A visibilidade para jogadores depende de percepção, comunicação, conhecimento e permissões; o Mestre possui visão operacional completa.
- Toda intervenção manual registra autor, data de jogo, motivo, alterações e versão anterior.
- Atualizações externas não podem sobrescrever alterações manuais nem modificar a árvore territorial já definida.

## Integrações obrigatórias

- **Serviços públicos:** chamados compartilhados, coordenação e despacho com saúde, polícia e serviços municipais, sem duplicar o sistema de ocorrências.
- **Saúde:** triagem, ambulâncias, hospitais, queimaduras, intoxicação por fumaça, ferimentos, internação e abrigos.
- **NPCs vivos:** percepção, memória, rotinas, medo, vínculos, mobilidade, emprego, deslocamento e decisões durante risco.
- **Mapa e territórios:** posição confirmada, cobertura, rotas, perímetros, áreas atingidas e visibilidade próxima; preservar os territórios existentes.
- **Transporte:** prioridade de viaturas, bloqueios, desvios, evacuação, trânsito e logística de suprimentos.
- **Infraestrutura:** energia, água, saneamento, telecomunicações, alarmes, hidrantes quando cadastrados, geradores e interrupções.
- **Economia e empresas:** danos, perda de estoque, custos de reparo, paralisação, seguros e reabertura.
- **Segurança e justiça:** preservação do local, perícia, indícios de crime, cadeia de custódia e investigação.
- **Clima e relógio:** condições ambientais e passagem do tempo só influenciam a simulação quando houver dados/regras disponíveis e rastreáveis.

## Critérios de aceite

1. É possível cadastrar quartéis, equipes, viaturas e recursos sem criar dados geográficos ou operacionais fictícios.
2. Escalas, qualificações e disponibilidade limitam corretamente as equipes despacháveis.
3. Chamados são recebidos, classificados, correlacionados, priorizados e encaminhados com histórico.
4. Incêndios são eventos persistentes e espacialmente limitados; a propagação respeita materiais, barreiras e condições configuradas.
5. Fumaça, calor e gases produzem áreas de perigo distintas e consequências coerentes.
6. Alarmes, detectores, extintores e sistemas prediais só atuam quando cadastrados e operacionais.
7. Combate consome recursos finitos e registra ações, equipes, viaturas e evolução do evento.
8. Viaturas usam rotas e prioridade em integração com trânsito, obras e bloqueios.
9. NPCs e jogadores podem reagir conforme percepção e acesso, com evacuação e resgate rastreáveis.
10. Danos, ferimentos, mortes e prejuízos são registrados apenas nas entidades efetivamente afetadas.
11. Rescaldo, isolamento, vistoria, interdição e liberação são etapas auditáveis.
12. Defesa civil pode emitir alertas, coordenar evacuações e operar abrigos com capacidade finita.
13. Desastres afetam apenas áreas compatíveis com os dados e regras disponíveis.
14. Perícia preserva evidências e pode encaminhá-las à investigação sem atribuir culpa automaticamente.
15. O Mestre consegue criar e controlar operações pelo mapa, com registro de auditoria e permissões.
16. A simulação prossegue sem jogadores na área, respeitando limites de processamento e idempotência.

## Dados, segurança e validação

- Fontes importadas devem manter proveniência, identificador externo, data de atualização e confiança. Não sobrescrever dados manuais.
- Dados ausentes permanecem desconhecidos; não criar coordenadas, quartéis, veículos, equipes, abrigos, recursos ou áreas de risco fictícios.
- Não alterar a estrutura territorial existente da campanha.
- Testes usam SQLite temporário/descartável e fixtures sintéticas; nunca o banco real da campanha.
- Cobrir testes de despacho concorrente, capacidade de recursos, propagação e barreiras, áreas de fumaça/calor, percepção de NPCs, evacuação, rotas, interdição, abrigo lotado, energia/água indisponíveis, perícia e auditoria.
- Testar reinicialização e ciclos de simulação para impedir duplicação de chamados, incêndios, equipes, danos, alertas, evacuações e consumo de recursos.

## Fora do escopo desta PR

Esta PR é exclusivamente documental. Não implementa o sistema, não altera o banco de campanha, não cria instalações ou coordenadas fictícias e não modifica os territórios existentes. A implementação deve ser dividida em PRs funcionais pequenas, com testes isolados, validação de integração e revisão técnica.

## Coordenação

Coordenar com contratos de serviços públicos, saúde, infraestrutura, transporte, cidade/NPCs, economia, mapa e segurança/justiça. A implementação deve reutilizar o modelo existente de ocorrências, despacho, equipes, rotas e auditoria, evitando criar subsistemas duplicados.


## Ampliação integral — prevenção, resposta, resgate e recuperação

A resposta a incêndios e desastres deve utilizar o mesmo modelo canônico de ocorrências, despacho, equipe, veículo, NAV, saúde, infraestrutura e mapa. Uma ocorrência é persistente, tem perímetro e recursos finitos; não há criação automática de quartel, viatura, bombeiro ou abrigo.

### A. Serviço de bombeiros e prevenção

- Quartéis e bases possuem área coberta, endereço/território, equipe, escalas, viaturas, equipamento, materiais, água/espuma, oficina, estoque, manutenção e estado operacional.
- Funções podem incluir combate estrutural, salvamento, atendimento técnico, resgate veicular, altura, água, materiais perigosos e incêndio florestal, quando equipe/treinamento existir.
- Prevenção inclui inspeção de edifício, análise de risco, vistoria, plano de emergência, treinamento, alarme, extintor, hidrante, sprinkler, saída e sinalização quando cadastrados.
- Instalações mantêm validade/manutenção e condição operacional dos sistemas de proteção. Equipamento vencido ou inoperante não conta como disponível.
- O Mestre pode criar risco, exercício simulado, inspeção e plano de prevenção sem converter treinamento em ocorrência real.

### B. Tipos de ocorrência e detecção

- Tipos incluem incêndio residencial, comercial, industrial, veicular, elétrico, de vegetação, explosão fictícia do cenário, resgate técnico, colisão, desabamento, inundação e atendimento de risco.
- Origem pode ser chamada humana, alarme, sensor, observação de NPC, comunicação de órgão ou evento ambiental.
- Alarme só detecta a condição que foi configurado para detectar e apenas na instalação em que está ativo.
- Chamadas repetidas sobre o mesmo evento devem ser correlacionadas por local, janela temporal e evidência, sem apagar os solicitantes.
- Chamado pode ser falso, equivocado, duplicado, tardio ou incompleto; prioridade é reavaliada após chegada/evidência.

### C. Modelo de incêndio e riscos ambientais

- Foco possui localização confirmada/cadastrada, material envolvido, intensidade, estágio, combustível, ventilação, barreiras, duração e evolução.
- Propagação usa materiais/vegetação, proximidade física, vento e ambiente somente quando dados e regras existem; não atravessa parede/rua/água sem mecanismo válido.
- Fumaça, calor e gases são campos de risco diferentes, com área, concentração/intensidade e direção/alcance definidos pelo modelo.
- Ventilação, porta, janela, compartimento, sprinklers, extintores, hidrantes e compartimentação influenciam apenas se estiverem representados e funcionais.
- Estrutura pode perder integridade, interditar acesso ou colapsar conforme regras explícitas; não aplicar destruição instantânea arbitrária.
- Incêndios menores podem ser contidos por ocupantes/equipamentos se houver condição/treinamento; não substituir combate profissional quando impossível.

### D. Risco para pessoas e animais

- Personagens dentro da área de risco podem perceber fumaça/calor, ficar expostos, perder orientação, sofrer ferimento/condição de jogo ou ficar presos conforme posição, proteção e tempo.
- NPC pode alertar, fugir, tentar salvar terceiro, esconder-se, procurar saída, pedir ajuda ou não reagir a tempo, conforme conhecimento, personalidade, capacidade e rotas.
- Saídas e caminhos de evacuação exigem conexão física e estado aberto/acessível; rota bloqueada deve aparecer como indisponível.
- Priorizar resgate de pessoas em risco imediato conforme informação conhecida, sem revelar automaticamente quantas pessoas existem dentro de local oculto.
- Animais presentes só recebem consequência quando sua presença/posição for conhecida ou estabelecida no evento.
- Exposição, resgate, atendimento e recuperação são encaminhados ao sistema de saúde com vínculo ao mesmo evento.

### E. Combate a incêndio e logística de recursos

- Equipe precisa ter qualificação, escala, EPI, equipamento, veículo, água/espuma, ferramenta e acesso compatível com a ocorrência.
- Recurso é finito e consumido por uso; abastecimento exige fonte, hidrante/veículo/reservatório ou fornecedor cadastrados.
- Estratégia pode incluir ataque, contenção, resfriamento, ventilação, proteção de exposição, busca, evacuação, isolamento e pedido de reforço conforme regra.
- Equipe pode ficar sem recurso, sofrer avaria, perder acesso, atrasar ou recuar; consequências são registradas.
- Veículos pesados e equipes seguem rota NAV com restrições de altura, largura, peso, bloqueios e acesso quando disponíveis.
- Combate concorrente precisa impedir reserva dupla de mesma equipe, viatura, equipamento ou recurso.

### F. Resgate e salvamento especializados

- Operações podem incluir resgate veicular, busca em edifícios, salvamento em altura, água, espaços confinados, desabamento e retirada de pessoas isoladas, desde que existam equipe e equipamento apropriados.
- Cada operação define alvo/pessoa quando conhecido, local, risco, equipe, equipamento, rota, prioridade, estado e resultado.
- Resgate pode ser bem-sucedido, parcial, atrasado, impossível ou cancelado; o sistema não garante sucesso narrativo.
- Pessoa resgatada é vinculada à ocorrência, equipe e atendimento médico, se necessário.
- Operações com polícia preservam cena e evidências quando houver indício de crime, sem prejudicar atendimento emergencial.

### G. Defesa civil e desastres

- Tipos de evento incluem tempestade, vento extremo, enchente, deslizamento, onda de calor/frio, queda de árvore, interrupção de infraestrutura e outros riscos configurados.
- Área afetada depende de dados topográficos, hidrológicos, meteorológicos e de infraestrutura disponíveis; ausência de dados não autoriza criar área fictícia de risco.
- Defesa civil pode monitorar, alertar, recomendar abrigo, interditar, evacuar, coordenar equipes e fornecer informação pública.
- Alertas possuem nível, área, validade, canal, autoridade emissora, público, confirmação e histórico.
- Falha de energia/telefonia/internet pode limitar distribuição; rádio, sirene ou aviso presencial só funciona se o meio existir.
- Evacuação exige população estimada/confirmada, origem, destino, rotas, transporte, prioridade e status; NPCs percorrem caminho real e podem recusar, atrasar ou ficar isolados.
- Abrigo tem capacidade, equipe, suprimentos, água, alimentação, higiene, segurança, acessibilidade, ocupação e duração finitos.
- Pessoas desalojadas mantêm vínculo com residência, família, pertences, necessidade e plano de retorno.

### H. Recuperação, vistoria e reconstrução

- Depois da emergência: busca secundária, rescaldo, monitoramento, isolamento, perícia, avaliação estrutural e liberação são etapas separadas.
- Imóvel pode ficar interditado total/parcialmente, com acesso permitido apenas para equipes autorizadas.
- Reabertura exige reparos, materiais, equipe, vistoria e registro de autorização.
- Danos, perdas, custos, seguro, estoque destruído, interrupção de atividade e desalojamento são registrados para imóvel/empresa/pessoa afetada.
- Resíduos, água contaminada, árvores caídas, redes quebradas e bloqueios passam para os sistemas de infraestrutura/ambiente/obras.
- Ajuda humanitária, doações e reconstrução exigem origem, destino, estoque, transporte, recebimento e contabilidade rastreáveis.

### I. Investigação de causa e cadeia de custódia

- Perícia de incêndio registra local, equipe, acesso, evidências, origem provável, hipóteses, limitações, laudo e confiança.
- Indício de crime é encaminhado ao sistema policial com cadeia de custódia compartilhada, evitando cópia divergente.
- Causa desconhecida permanece desconhecida; não assumir acidente, crime ou culpado automaticamente.
- Relatório pode ser revisado quando novas evidências surgirem, preservando versão anterior.

### J. Controle do Mestre e critérios adicionais de aceite

1. Chamados, alarmes e relatos são correlacionados sem perder sua origem.
2. Despacho respeita escala, jurisdição, viatura, qualificação, equipamento, recurso e rota.
3. Incêndio e fumaça evoluem de forma espacial/temporal e limitada por barreiras e dados.
4. Pessoas/animais só são afetados quando expostos segundo localização e regra.
5. Recursos são consumidos e repostos por operação válida.
6. Evacuação percorre rotas físicas e abrigo respeita capacidade.
7. Interdição, rescaldo, perícia e reabertura têm registros independentes.
8. A mesma ocorrência integra bombeiros, saúde, polícia e infraestrutura sem duplicidade.
9. O Mestre acompanha e corrige a operação com trilha de auditoria.
10. Testes cobrem escalas, concorrência, falta de água, equipamento inoperante, rota bloqueada, abrigo lotado, alarme sem energia, pausa, crash e restore.

