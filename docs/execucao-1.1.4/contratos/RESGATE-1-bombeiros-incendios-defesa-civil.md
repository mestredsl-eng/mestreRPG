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



## Auditoria do que já existe no produto — 2026-12-20

Esta seção distingue o que já foi implementado do que o contrato RESGATE-1 ainda exige. Chamado de emergência e registro de desastre são fundações; não equivalem a bombeiros operacionais, simulação de incêndio ou evacuação.

### Capacidades existentes que devem ser reutilizadas

- **Chamados gerais de emergência — C-V2 (#411):** `emergency_calls`, `routes/emergencia.ts` e `lib/emergencia.ts` oferecem abertura de chamado por personagem/Mestre, localização em `world_places`, tipos `medica`, `incendio`, `seguranca` e `desastre`, requestId/payloadHash, despacho determinístico de NPC empregado por empresa-operadora configurada em `companies.data.app_emergencia`, eventos civis sanitizados e resolução por ticks do relógio do mundo.
- **Limite real do C-V2:** o despachador seleciona NPC empregado disponível da operadora; não seleciona uma guarnição de bombeiros por especialidade/escala, não atribui viatura, não reserva equipe/equipamento, não calcula rota emergencial e não consome água, espuma ou EPI. O ciclo atual resolve o chamado após o número configurado de ticks (padrão 3), sem representar as etapas reais de chegada, combate, busca, rescaldo ou vistoria. O uso de `equipment_entries`/`inventory_entries` nesse módulo inclui detecção de telefone do chamador; não é controle de equipamento de combate.
- **Teste de regressão C-V2:** `teste-411-cv2-emergencia.mjs` comprova criação, validação de lugar/tipo, idempotência, despacho de NPC empregado, indisponibilidade enquanto NPC está ocupado, nova tentativa após liberação, resolução por ticks e rateio financeiro fail-soft. Esse teste valida o motor de chamado, não uma operação de incêndio.
- **Defesa Civil e fundo — C-DC1 (#411):** `disasters`, `routes/defesa.ts` e `lib/defesa.ts` suportam desastres territoriais com tipos `enchente`, `incendio_floresta`, `colapso` e `outro`; intensidade, estado (`monitoramento`, `ativo`, `contido`, `encerrado`), início/fim no relógio do mundo e lista manual de lugares afetados.
- **Limite real do C-DC1:** criação e transições são Mestre-only. O Mestre fornece território e `affected_places`; o servidor valida que os lugares pertencem à campanha. A resposta em massa cria chamados C-V2 do tipo `desastre` para os lugares afetados (ou lugares elegíveis do território), com deduplicação por chamado ativo e requestId. Não existe, nessa fatia, gatilho automático de clima/enchente/incêndio, propagação espacial de fogo/água ou seleção autônoma de área atingida.
- **Fundo de emergência:** C-DC1 mantém uma conta `fundo_emergencia` por território, recebe doações com origem autorizada e requestId, permite ao Mestre transferir verba para o erário e rateia o custo estimado ao encerrar desastre, com caminho fail-soft para custo pendente. Isso é infraestrutura financeira, não estoque físico de água, alimento, combustível, abrigo ou material de resgate.
- **Teste de regressão C-DC1:** `teste-411-cdc1-defesa.mjs` usa SQLite temporário e cobre autorização Mestre-only, estados/transições, validação de territórios/lugares, idempotência, doações, verba, resposta em massa com dedupe, rateio financeiro e encerramento por prazo do relógio. Não cobre abrigos, evacuação, recursos operacionais ou simulação de propagação.
- **Incidentes de segurança — C-S1:** `incidents`, `routes/seguranca.ts` e `lib/seguranca.ts` representam roubo, assalto, vandalismo e perturbação com despacho de guarda/policial, custo e eventual processo judicial. Não reutilizar esses tipos como incêndio/resgate nem misturar o papel de polícia com comando de bombeiros.
- **Saúde e atendimento:** C-V1/rotas de saúde já integram chamados médicos, prontuários de emergência, bookings e atendimento. O RESGATE deve encaminhar vítimas ao domínio de saúde existente, não criar ficha médica, ambulância hospitalar ou prontuário paralelo.
- **Veículos, transporte e mapa:** `vehicles`, `world_places`, grafo físico `world_routes`, NAV e transporte já fornecem veículos, lugares e conectividade/rotas. Não foi localizada, na auditoria, uma regra de prioridade de emergência com reserva de veículo/equipe, restrições operacionais e bloqueio de rota para viaturas. `transit_routes` é transporte público programado e não deve ser tratado como malha de resposta de emergência.
- **Empresas, funcionários NPC e folha:** `companies`, `employments`, folha e ledger suportam empresas e empregados NPC. Podem sustentar vínculo e remuneração de bombeiros quando uma organização operacional e seus cargos/qualificações forem definidos; emprego genérico não comprova treinamento ou disponibilidade para uma missão.
- **Relógio canônico:** `routes/campanhas.ts` integra `materializarEmergenciasNaTx`, `materializarDesastresNaTx` e prontuários de emergência no avanço do relógio. O mundo vivo e as transações existentes devem continuar sendo a fonte única de avanço; não criar cron/relógio paralelo.
- **Mapa e territórios:** `world_places`, `territories`, `world_routes` e camadas do mapa permitem representar os lugares, conexões e áreas afetadas quando os dados estiverem cadastrados. Não são evidência de que quartéis, hidrantes, alarmes, rotas de fuga, abrigos ou perímetros já existam.

### Lacunas confirmadas

- Não foi localizado domínio de quartéis/bases de bombeiros com jurisdição/cobertura, guarnições, comando de operação, escalas, plantões e estado de prontidão.
- Não foi localizado catálogo operacional de especialidades/qualificações de bombeiros e requisitos por missão, nem reserva concorrente de equipe e viatura.
- Não foi localizado vínculo de viaturas de emergência com equipe, disponibilidade, manutenção, combustível, capacidade, equipamento embarcado ou prioridade no trânsito.
- Não foi localizado estoque operacional por quartel/viatura de água, espuma, EPI, cilindros, ferramentas, combustível e material de salvamento, com consumo, reposição e indisponibilidade.
- Não foi localizado modelo persistente de foco de incêndio estrutural/veicular/florestal, combustível/material, intensidade, compartimento, ventilação, barreira, calor, fumaça e gás.
- Não foi localizada simulação espacial/temporal de propagação, ignição secundária, contenção, resfriamento ou colapso estrutural.
- Não foi localizado cadastro operacional de alarmes, sensores, sprinklers, hidrantes, extintores, portas corta-fogo, sinalização e saídas de emergência com validade, manutenção, energia e estado.
- Não foi localizado fluxo de despacho com aceite, deslocamento, chegada, ação tática, pedido de reforço, retirada, rescaldo, busca secundária, vistoria e retorno à prontidão.
- Não foi localizado domínio de pessoa/animal em perigo com última posição conhecida, percepção, rota de fuga, condição de preso/isolado e resgate vinculado à equipe e atendimento de saúde.
- Não foi localizado planejamento de evacuação com perímetro, população afetada, destino, rota, transporte, prioridade, check-in e reconciliação de pessoas ausentes.
- Não foi localizado cadastro de abrigos temporários com operador, capacidade física, ocupação, suprimentos, necessidades, entrada/saída, permanência e encaminhamento por excesso de lotação.
- Não foi localizado ciclo de inspeção pós-incêndio, isolamento, interdição parcial/total, avaliação estrutural, liberação e reconstrução integrado a propriedades/empresas/estoque.
- Não foi localizado sistema de perícia de incêndio com evidências, hipótese, cadeia de custódia, laudo versionado e integração com investigação policial.
- C-DC1 admite `incendio_floresta` como tipo de desastre, mas isso não significa que exista fogo florestal espacialmente simulado ou prevenção ambiental automática.
- O ciclo de desastre com prazo `fim_mundo_ms` encerra o registro/rateia custo; não é simulação de duração e evolução física do desastre.

## Decomposição obrigatória em entregas funcionais

RESGATE-1 permanece como contrato-mãe. As fatias abaixo são PRs funcionais separadas, pequenas, testáveis e coordenadas com C-V2, C-DC1, C-S1, C-V1, N-MAPA/NAV e infraestrutura. Não transformar o contrato documental em uma implementação monolítica.

| Fatia funcional proposta | Escopo fechado | Reuso e dependências |
|---|---|---|
| **RESGATE-2 — Serviço de bombeiros e bases** | Organizações/bases, cobertura declarada, guarnições, comando, funções, qualificação, escala, turno, prontidão, vínculo e histórico de serviço. | Reutilizar `companies`, `employments`, NPCs, folha, lugares e permissões. Não converter empresa-operadora C-V2 em quartel sem validar semântica e cobertura. |
| **RESGATE-3 — Frota, equipamento e suprimentos** | Viaturas de emergência, associação equipe-veículo, manutenção, combustível, EPI, ferramentas, água/espuma e estoque finito por base/viatura/operação. | Reutilizar `vehicles`, `inventory_entries`, `equipment_entries`, produção/estoque e ledger quando adequados. Reserva/consumo/reposição deve ser transacional e impedir uso duplo. |
| **RESGATE-4 — Despacho especializado e prioridade NAV** | Chamado → classificação → seleção de base/equipe/viatura → despacho → rota → chegada → atuação → retorno; prioridade e restrições de viaturas, concorrência e falta de recursos. | Estender C-V2 sem quebrar chamados médicos/segurança/desastre; integrar `world_routes`, NAV e transporte. C-S1 permanece polícia e C-V1 saúde. |
| **RESGATE-5 — Incêndio e proteção predial** | Focos persistentes, combustíveis/materiais, intensidade, propagação limitada, fumaça/calor/gases, compartimentos/barreiras e equipamentos de proteção predial cadastrados. | Nova camada de domínio sobre `world_places`/propriedades/instalações e relógio canônico. Exige modelo determinístico, orçamento de simulação e teste de limites espaciais; não inventar materiais/instalações ausentes. |
| **RESGATE-6 — Combate, busca e resgate** | Ações táticas, consumo de recursos, exposição de NPCs/jogadores/animais, pessoas presas, busca primária/secundária, retirada e encaminhamento para saúde. | Depende de RESGATE-2 a 5; reusar C-V1, NPC/percepção/memória e ocorrências. Cada efeito precisa apontar para evento, alvo, equipe, instante e origem verificável. |
| **DEFESA-2 — Alertas, evacuação e abrigos** | Alertas multicanal, perímetros, rotas seguras, ordens de evacuação, transporte, destinos, abrigo, capacidade, suprimentos, ocupação, check-in, saída e excedentes. | Estender C-DC1 sem substituir `disasters`, `emergency_calls` nem o fundo territorial. Integrar Internet/telefonia/avisos, NAV, saúde, lugares e logística; alertas só por canais existentes. |
| **RESGATE-7 — Prevenção, inspeções e recuperação** | Inspeção predial, plano de emergência, alarmes/extintores/hidrantes/sprinklers/saídas registrados, validade/manutenção, isolamento, rescaldo, vistoria, interdição e reabertura. | Reutilizar estabelecimentos, lugares, empresas, licenças, manutenção/produção, propriedades e ocorrências. Equipamentos só funcionam se cadastrados e dentro da validade/condição. |
| **RESGATE-8 — Perícia e cadeia de custódia** | Origem provável, coleta/registro de evidência, fotos/documentos, laudo, versões, hipóteses e encaminhamento para investigação policial. | Integrar segurança/justiça, arquivos, auditoria e cadeia de custódia existente; evidência não pode ser alterada ou ter autoria apagada. Não presumir crime ou culpa. |
| **RESGATE-9 — Operação do Mestre e mapa** | Painel para chamados, bases, equipes, frota, recursos, fogo/fumaça, áreas de risco, evacuação, abrigos, interdições e histórico operacional. | Reutilizar mapa, `world_places`, `world_routes`, territórios, visibilidade e auditoria. Projeção de jogador depende de percepção/conhecimento; Mestre possui visão administrativa. |

### Ordem de execução e gates de entrada

1. **RESGATE-2** estabelece quem pode responder e a partir de onde; cobertura e qualificação devem vir de cadastro/decisão do Mestre, não de inferência pela proximidade.
2. **RESGATE-3** estabelece meios materiais e reservas. **RESGATE-4** integra o despacho especial ao C-V2 e à malha física somente depois que equipe, veículo e recursos forem representáveis.
3. **RESGATE-5** estabelece o modelo físico limitado de incêndio; **RESGATE-6** consome esse estado e executa combate/resgate com equipe e recurso válidos.
4. **DEFESA-2** pode começar sobre C-DC1 para alerta/abrigo/evacuação, mas resposta física de bombeiros deve integrar RESGATE-4 a 6 quando disponível. O fluxo atual de resposta em massa continua sendo apenas criação de chamados C-V2.
5. **RESGATE-7** fecha prevenção e recuperação predial; **RESGATE-8** liga a perícia sem duplicar investigação policial.
6. **RESGATE-9** consolida o mapa/painel depois que posições, estado operacional e permissões existirem. Não representar áreas de risco com geometrias inventadas.

Cada PR funcional deve incluir contrato específico, migração/restore revisados quando houver schema, autorização por campanha e ator, idempotência, controle de concorrência, transações de estoque/financeiro, execução pelo relógio canônico, integração e projeções sem vazamento, limites de simulação, testes unitários/HTTP/UI e homologações com SQLite temporário/descartável. Nunca executar testes no banco real da campanha.

### Regra de conclusão do contrato

C-V2 e C-DC1 são capacidades reais e reaproveitáveis, mas não concluem RESGATE-1. A presença do tipo `incendio` no chamado ou `incendio_floresta` em desastre não prova combate, propagação, fumaça, salvamento ou evacuação. Cada fatia só pode ser marcada **concluída** após homologação ponta a ponta no SHA exato, incluindo concorrência, pausa/reinício, restore, privacidade, recursos finitos e efeitos localizados. Manter estados **não iniciada**, **em execução**, **homologação** ou **concluída**, com PR/commit/testes verificáveis.
