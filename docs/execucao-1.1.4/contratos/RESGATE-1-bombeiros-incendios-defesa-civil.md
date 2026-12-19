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
