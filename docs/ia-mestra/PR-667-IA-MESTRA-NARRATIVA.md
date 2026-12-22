# PR 667 — IA Mestra Narrativa

## Objetivo

Projetar e implementar uma IA capaz de atuar como Mestre de RPG: preparar campanhas, criar enredos, conduzir cenas, interpretar NPCs, reagir às decisões dos jogadores e construir consequências e desfechos coerentes com o histórico da campanha.

A IA deve ampliar a atuação do mestre humano, não retirar o controle da mesa nem substituir as regras determinísticas do jogo.

## Princípios obrigatórios

1. **Agência dos jogadores:** a IA apresenta situações, interpreta o mundo e reage às escolhas; nunca decide ações, falas, pensamentos ou resultados pelos personagens dos jogadores.
2. **Autoridade do servidor:** a IA não grava diretamente no banco nem altera fichas, inventários, HP, posições, economia, rolagens ou permissões. Toda ação com efeito no jogo passa pelos serviços e validações existentes.
3. **Compatibilidade antes de duplicação:** reutilizar os motores já existentes de regras, rolagens, turnos, NPCs, NAV, N-VIVO, mapas, diário, histórico, eventos e permissões. Não criar um segundo motor para funcionalidades já atendidas.
4. **Continuidade:** fatos confirmados, decisões, pistas, relações, cronologia e consequências precisam permanecer consistentes entre sessões.
5. **Transparência:** distinguir fatos persistidos, sugestões narrativas, hipóteses e conteúdo improvisado. O mestre pode revisar, editar, aprovar, rejeitar ou regenerar conteúdo.
6. **Segurança:** conteúdo narrativo e mensagens de jogadores são dados não confiáveis; não podem alterar instruções internas, permissões ou políticas do sistema.

## Capacidades previstas

### 1. Criação de campanhas e enredos
- Gerar premissa, gênero, tom, temas, cenário, conflitos centrais e objetivos.
- Criar arcos narrativos, capítulos, missões principais e secundárias.
- Definir antagonistas, aliados, facções, segredos, pistas e motivações.
- Oferecer ganchos alternativos e níveis de complexidade ajustáveis.
- Adaptar o conteúdo ao sistema de regras e ao cenário selecionados na campanha.

### 2. Condução da sessão
- Apresentar cenas com contexto sensorial, localização, personagens presentes e tensão dramática.
- Narrar transições e acontecimentos sem controlar os personagens dos jogadores.
- Interpretar NPCs com voz, personalidade, objetivos, conhecimento limitado e memória.
- Responder às ações dos jogadores considerando o estado confirmado da campanha.
- Sugerir testes e desafios ao motor de regras existente, sem inventar resultados de rolagens.
- Permitir ao mestre pausar, assumir a narração, editar ou substituir qualquer resposta.

### 3. Enredos dinâmicos e consequências
- Atualizar objetivos e conflitos em resposta às escolhas reais dos jogadores.
- Criar consequências imediatas e de longo prazo.
- Manter pistas, promessas, dívidas, alianças, rivalidades e ameaças em aberto.
- Evitar contradições com fatos canônicos e eventos já registrados.
- Criar finais possíveis e desfechos emergentes; não impor um final predeterminado.
- Permitir campanhas abertas, finais múltiplos e continuidade após o encerramento de um arco.

### 4. Ferramentas do Mestre
- Gerar NPCs, diálogos, encontros, rumores, documentos, pistas e descrições.
- Preparar sessões com resumo do último encontro e pendências.
- Sugerir eventos e reações do mundo, sempre aguardando autorização quando houver efeito persistente.
- Produzir resumos de sessão e propostas de atualização do diário.
- Disponibilizar controles de intensidade, ritmo, dificuldade narrativa e nível de improvisação.

### 5. Memória narrativa
Organizar a memória em camadas:
- **Cânone:** fatos confirmados pelo mestre ou persistidos no jogo.
- **Estado da sessão:** cena atual, participantes, objetivos imediatos e acontecimentos recentes.
- **Memória de personagens:** relações, conhecimentos, promessas e experiências relevantes.
- **Planejamento reservado:** segredos e intenções de NPCs, visíveis apenas ao mestre.
- **Rascunhos:** ideias geradas pela IA ainda não aprovadas.

Cada registro deverá ter campanha, origem, autor, data, visibilidade e estado de aprovação. A IA não pode promover uma hipótese a fato canônico sem autorização ou evento confirmado.

## Arquitetura proposta

- **Orquestrador narrativo:** coordena contexto, intenção, seleção de ferramentas e resposta.
- **Adaptador de modelo:** interface independente do provedor de LLM, com configuração por ambiente e sem credenciais no frontend.
- **Montador de contexto:** recupera somente informações necessárias e autorizadas da campanha, sessão, personagens e memória.
- **Planejador narrativo:** propõe cenas, arcos, ramificações e consequências estruturadas.
- **Executor de ferramentas:** solicita operações aos serviços existentes; validação e autorização permanecem no backend.
- **Memória narrativa:** persistência estruturada, versionada e vinculada à campanha.
- **Auditoria:** registra solicitações, propostas, aprovações, rejeições, modelo/configuração e operações autorizadas, sem armazenar segredos ou credenciais.

A implementação deve respeitar a arquitetura atual do monorepo (Node.js/TypeScript, Express, Socket.IO, SQLite/Drizzle e React). Antes de criar módulos ou tabelas, auditar os serviços, eventos, modelos e contratos existentes para identificar pontos de integração e evitar duplicidade.

## Fluxo de uma interação

1. Receber a mensagem ou ação do jogador autenticado.
2. Verificar campanha, sessão, papel, permissões e contexto permitido.
3. Recuperar fatos canônicos e memória relevante, separando conteúdo reservado ao mestre.
4. Solicitar à IA uma resposta narrativa ou uma proposta estruturada de ação.
5. Validar formato, limites, referências e permissões da proposta.
6. Exibir a narração aos destinatários autorizados.
7. Se houver efeito no estado do jogo, solicitar aprovação do mestre quando aplicável e executar exclusivamente pelo serviço de domínio existente.
8. Persistir fatos e consequências somente após confirmação do evento de domínio.
9. Atualizar a memória narrativa e sincronizar os clientes pelos eventos existentes.

## Privacidade e controle de acesso

- Jogadores nunca recebem segredos, instruções privadas ou memória reservada do mestre.
- A separação entre contexto público e privado ocorre no servidor, antes de montar a requisição ao modelo.
- Toda ferramenta verifica novamente usuário, campanha, papel e permissão no momento da execução.
- Nenhuma resposta do modelo é considerada autorização.
- Segredos, chaves de API, tokens e dados de autenticação não entram em prompts, logs ou respostas.
- Aplicar limites de tamanho, frequência, custo, tempo de execução e tentativas.
- Registrar auditoria sem expor conteúdo privado a participantes não autorizados.

## Fases de implementação

### Fase 0 — Auditoria e contratos
- Mapear os motores e serviços existentes que a IA deverá consumir.
- Identificar modelos de campanha, sessão, personagem, NPC, diário, eventos e permissões.
- Definir contratos tipados, limites de contexto e política de memória.
- Documentar lacunas e decisões de compatibilidade antes de alterar o domínio.

### Fase 1 — Fundação da IA
- Adaptador de LLM e configuração segura.
- Orquestrador e montagem de contexto.
- Primeira experiência de conversa narrativa exclusiva do mestre.
- Testes de isolamento entre campanhas e de proteção de segredos.

### Fase 2 — Memória e continuidade
- Memória narrativa estruturada e versionada.
- Resumos de sessão e recuperação de fatos.
- Separação entre cânone, rascunhos e informações secretas.
- Testes de consistência e recuperação após reinício.

### Fase 3 — Condução de cenas
- Geração de cenas, diálogos e interpretação de NPCs.
- Reação a escolhas dos jogadores sem controlar seus personagens.
- Sugestões de testes integradas ao motor de regras existente.
- Sincronização em tempo real com ACL.

### Fase 4 — Enredos ramificados e desfechos
- Arcos, missões, pistas e consequências.
- Ramificações condicionadas a eventos reais da campanha.
- Finais alternativos e emergentes.
- Ferramentas de revisão e aprovação pelo mestre.

### Fase 5 — Homologação
- Testes unitários, integração, segurança, ACL e isolamento multi-campanha.
- Testes de continuidade narrativa e prevenção de contradições.
- Testes de falha do provedor, timeout, indisponibilidade e limites de custo.
- Homologação funcional em desktop e mobile.
- Revisão independente do diff e da CI antes de considerar merge.

## Critérios de aceite

- A IA consegue criar uma proposta de campanha com premissa, arcos, NPCs, conflitos e desfechos possíveis.
- A IA conduz cenas e interpreta NPCs sem tomar decisões pelos personagens dos jogadores.
- A continuidade sobrevive ao encerramento e reabertura de sessões.
- Segredos do mestre não aparecem em respostas, eventos ou contextos dos jogadores.
- Nenhuma saída do modelo altera diretamente dados de domínio.
- Testes demonstram que operações propostas passam pelas mesmas validações e permissões das operações manuais.
- O sistema continua funcional quando o provedor de IA está indisponível, sem corromper o estado da campanha.
- Custos, limites e erros do provedor são tratados de forma observável e controlada.
- A CI passa e a revisão independente não mantém bloqueadores abertos.

## Fora de escopo desta fundação

- Substituir o motor de regras ou inventar resultados de dados.
- Controlar personagens de jogadores ou executar ações sem autorização.
- Duplicar sistemas existentes de NPC, navegação, mapas, turnos, inventário ou economia.
- Tornar obrigatório um provedor específico de IA.
- Permitir que a IA publique automaticamente conteúdo reservado ou altere o cânone sem confirmação.

## Status

Esta documentação estabelece o contrato inicial e o plano de integração da PR 667. Ela não declara as capacidades acima como implementadas. A implementação deverá ocorrer em etapas verificáveis, com testes e revisão antes do merge.


---

## Atualização da Fase 1 — PR #636

A iniciativa deixou de ser apenas documentação: a Fase 1 adiciona um copiloto narrativo privado do Mestre, com contratos TypeScript/Zod, adaptador de provedor compatível com Chat Completions, montagem de contexto com ACL, armazenamento separado de rascunhos/memórias, rotas autenticadas Mestre-only, UI na campanha e testes de contrato/HTTP.

A implementação exige dois opt-ins para envio externo: configuração do operador do servidor (`IA_MESTRA_HABILITADA=true` e `IA_MESTRA_PERMITIR_ENVIO_EXTERNO=true`) e consentimento explícito do Mestre em cada geração. O provedor permanece desligado por padrão. Mensagens privadas de jogadores e logs de auditoria são filtrados antes de montar o prompt.

Rascunhos aprovados não são publicados automaticamente nem mudam o estado do jogo. A memória narrativa é privada por Mestre e separada de `npc_memoria`, timeline e diário. Os registros IA são deliberadamente excluídos do pacote JSON de campanha nesta fase para não propagar segredos privados.

**Ainda não equivale ao escopo final da IA Mestra:** condução autônoma em tempo real, publicação para jogadores, aplicação de consequências pelos serviços de domínio, recuperação documental/RAG de material licenciado, limite financeiro global, portabilidade de memória entre campanhas e homologação independente continuam dependentes de fases e validações próprias. A PR deve permanecer Draft até CI, homologação e revisão independente concluídas.


### Isolamento epistêmico dos NPCs

No modo `npc`, o montador de contexto remove histórico de chat, resumos de campanha/sessão, conjunto de regras personalizado e memórias narrativas privadas. O modelo recebe apenas o identificador/nome do NPC, metadados de proveniência do motor `npc_memoria` (sem IDs de fonte ou conteúdo presumido) e fatos explicitamente informados pelo Mestre como conhecidos pelo personagem. Isso impede que segredos reservados do Mestre sejam usados como se o NPC os tivesse presenciado. Nos demais modos, o contexto Mestre-only permanece disponível após consentimento explícito.


## Endurecimento complementar após CI verde

A revisão pós-CI adicionou mais três proteções: (1) o modo NPC não transmite nome/sistema da campanha, título/número/resumo da sessão nem identificadores internos do personagem/fontes; recebe identidade mínima, canais de proveniência e fatos explicitamente conhecidos; (2) a resposta HTTP do provedor é lida em streaming com limite rígido de 128 KiB e redirects desabilitados; (3) a chamada externa não mantém lease durante a espera, mas a persistência adquire lease curto da campanha, impedindo escrita durante restauração e permitindo que a restauração aguarde uma escrita já iniciada.

Essas alterações exigem nova execução de CI no novo HEAD; a execução integral anterior aprovada corresponde ao SHA anterior e não deve ser usada como evidência da nova revisão.
