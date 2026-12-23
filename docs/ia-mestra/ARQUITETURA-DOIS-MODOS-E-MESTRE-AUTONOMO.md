# IA Mestra — contrato dos dois modos e arquitetura de autonomia

**PR:** #636 — `feat/pr-667-ia-mestra-narrativa`  
**Estado:** runtime autônomo integrado na PR #636; homologação final, integração de combate, provedor real e revisão independente ainda pendentes.

## 1. Separar modo de operação de tipo de geração

O contrato deve distinguir duas dimensões que não podem compartilhar o mesmo campo:

- **Modo de operação:** `ajudante_mestre` ou `mestre_ia`.
- **Intenção/conteúdo:** campanha, enredo, cena, NPC, rumor, pista, consequência, resumo ou desfecho.

A primeira define quem conduz a mesa. A segunda define o que a IA está fazendo naquele momento. Não introduzir um terceiro enum misturando essas responsabilidades.

### Ajudante de Mestre

- Mantém o Mestre humano como autoridade e operador da sessão.
- Gera materiais privados e propostas narrativas.
- Mantém edição, aprovação, rejeição e memória explicitamente acionadas pelo Mestre.
- Não publica cenas nem aplica decisões de jogo automaticamente.
- Preserva o fluxo atual da Fase 1 como modo padrão e compatível.

### Mestre Mestre IA

- É um modo explícito, ativado pelo Mestre para uma sessão específica.
- Assume a condução narrativa contínua da sessão: descrição de cenas, ritmo, diálogos, NPCs, antagonistas, pistas, acontecimentos, consequências narrativas e perguntas aos jogadores.
- Recebe ações e falas públicas dos jogadores pelo fluxo de mesa que já existe.
- Decide autonomamente as respostas narrativas normais sem pedir aprovação humana a cada fala ou cena.
- Solicita e interpreta resultados mecânicos por meio dos serviços determinísticos já existentes.
- Não escolhe intenções, falas ou decisões dos personagens dos jogadores.
- Permite pausar, retomar, encerrar e transferir a condução para um Mestre humano.
- Mantém continuidade depois de reinício do servidor.

A autonomia narrativa é integral; a autoridade mecânica continua pertencendo aos motores do MestreRPG.

## 2. Arquitetura do runtime

### 2.1 Controlador da sessão

Deve existir uma execução de IA vinculada a `campaignId` e `sessionId`, com ciclo de vida explícito:

`inativa → iniciando → ativa ↔ pausada → encerrada`

Falhas recuperáveis devem possuir estado próprio e permitir retomada segura. A ativação, pausa, retomada e encerramento são operações autenticadas, Mestre-only, revalidadas contra a membership atual.

### 2.2 Entrada de eventos

Reutilizar o chat existente e seu evento Socket.IO `mesa:mensagem`. Não criar chat paralelo.

O intake deve:
- observar texto/ação pública de jogadores ativos;
- observar resultados públicos de rolagem publicados pelo motor oficial, tanto por jogador quanto por Mestre;
- não enfileirar resultados privados/secretos, mensagens privadas entre jogadores, falas comuns do Mestre, espectadores, mensagens da própria IA ou mensagens de outras sessões;
- validar a origem novamente antes de gerar e antes de publicar;
- preservar a ordenação de eventos e deduplicar pelo ID da mensagem de origem;
- armazenar um evento pendente antes de confirmar que será processado.

A integração não pode depender somente de um callback em memória: eventos pendentes precisam sobreviver a reinícios.

### 2.3 Fila e processamento

Persistir a fila de eventos com identificador de origem, status, tentativas, lease/claim, timestamps e chave única por sessão + mensagem. O consumidor deve garantir processamento serial por sessão e impedir duas respostas concorrentes para a mesma ação.

Estados mínimos do evento: `pendente`, `processando`, `concluido`, `falhou`. Falhas transitórias podem ser repetidas com limite e backoff; eventos definitivamente inválidos são encerrados sem ação de jogo.

Não manter lease de restauração/campanha durante a chamada externa ao LLM. O processamento externo ocorre fora do lease; cada gravação de estado ou publicação revalida a sessão, a membership e a barreira de restauração sob operação curta.

### 2.4 Orquestrador de turno

Cada evento executa um ciclo tipado:

1. carregar estado autoritativo da sessão, cena e campanha;
2. recuperar fatos e regras aplicáveis;
3. recuperar mensagens públicas recentes e memória narrativa aprovada;
4. construir contexto de conhecimento e restrições;
5. pedir ao modelo uma decisão narrativa estruturada;
6. validar esquema, limites, referências e permissões;
7. executar somente comandos permitidos pela ponte de domínio;
8. publicar narração/resposta pelo registro de chat existente;
9. persistir estado, memória e cursor do evento na mesma operação lógica;
10. emitir atualização da mesa e finalizar o evento idempotentemente.

A primeira fundação desse contrato já existe em `servidor/src/ia-mestra/runtime.ts`:
- modo operacional `mestre_ia`, separado do tipo de geração;
- entrada tipada com campanha, sessão, mensagem pública do jogador, PCs, NPCs e referências de regras;
- saída estruturada com narração/diálogo de NPC, pergunta aos jogadores, solicitação declarativa de teste, nota privada do Mestre e resumo de continuidade;
- validação de IDs de NPCs e personagens contra o contexto da sessão;
- geração por Structured Outputs, usando um schema separado do Ajudante de Mestre;
- mapeamento das referências recuperadas do Acervo, incluindo universo, edição solicitada e versão aplicada do snapshot.

O consumidor `consumidor-turnos.ts` já reivindica jobs da fila, mantém lease renovável, monta e revalida o contexto, gera a decisão estruturada, persiste a saída antes da publicação e usa `registrarChat`/`mesa:mensagem` com IDs determinísticos. A fila é inicializada e drenada no ciclo de vida do servidor. A retomada reusa a saída persistida em vez de chamar o modelo novamente.

A ponte existente cria apenas um teste D10 **pendente**. Ela não executa a rolagem: a resolução continua sendo feita pelo fluxo oficial da Mesa. O resultado público de rolagem retorna como novo evento narrativo; resultados privados não são encaminhados ao provedor nesta versão.

O contrato de saída distingue:
- narração/fala destinada aos jogadores;
- texto privado reservado ao Mestre;
- pergunta ou escolha solicitada aos jogadores;
- solicitação de teste/rolagem com referências mecânicas declarativas;
- resumo de continuidade.

Texto privado do Mestre nunca é misturado à mensagem pública. O consumidor deve publicar exclusivamente os campos públicos pelo registro de chat existente e guardar a nota privada em armazenamento com ACL de Mestre. O modelo não escolhe o destinatário por texto livre: o servidor determina a projeção conforme a classe de saída.

## 3. Ponte de domínio — sem motores duplicados

O LLM não recebe SQL, acesso livre ao banco, shell, fetch arbitrário nem ferramentas genéricas. A ponte expõe ações tipadas, allowlisted e idempotentes.

- **Rolagens e testes:** o contexto fornece aliases opacos para capacidades numéricas elegíveis e visíveis ao dono da ficha. A IA só pode solicitar um teste público usando `personagemId`/`campoId` da allowlist. O servidor remapeia os aliases, revalida ficha, ownership, ACL, valor atual e regras, e cria um desafio D10 pendente na tabela `tests`. O pool é derivado no servidor; o modelo não informa dados, dificuldade, bônus ou resultado. A rolagem e sua resolução permanecem no fluxo oficial da Mesa. Resultados públicos retornam à fila da IA; testes privados e seus resultados não são suportados pelo loop autônomo nesta versão.
- **Combate:** iniciativa, turnos, ações, testes, defesa e dano continuam no motor existente. Encontros podem ser vinculados opcionalmente a uma sessão da Mesa. Para encontros vinculados, ataques resolvidos geram um resumo público mínimo que retorna à fila narrativa somente quando a sessão está ativa e a autonomia está ativada. A projeção exclui a declaração espacial privada do Mestre, pools, dificuldades e detalhes internos do resolvedor. A integração atual cobre ataques; iniciativa, avanço de turno e outros eventos de combate ainda não são reingeridos.
- **Vampiro:** reutilizar os serviços de Sangue, estado vampírico, geração, caixão/torpor e demais regras implementadas. Nenhum valor mecânico é inferido ou escrito diretamente pela IA.
- **Fichas, HP, inventário, XP e economia:** somente por serviços de domínio com validação e trilha de auditoria.
- **NPCs:** reutilizar perfis, simulação e `npc_memoria`. O conhecimento de cada NPC é limitado às fontes/canais que ele poderia conhecer.

A ponte deve retornar ao orquestrador o resultado autoritativo produzido pelo motor. A IA narra esse resultado; nunca inventa sucessos, danos, gastos, posições ou efeitos.

Quando não existir um serviço de domínio capaz de realizar uma ação, a IA não simula a alteração. Ela explica a limitação e registra a necessidade de decisão/implementação, sem corromper o estado da campanha.

## 4. Conhecimento de Vampiro

A fonte prioritária é o acervo já cadastrado e efetivamente aplicado à campanha:

- `campaign_rule_books.snapshot` é a versão aplicada e deve prevalecer sobre o conteúdo global atualizado posteriormente;
- `rule_books` fornece metadados de sistema e edição para impedir mistura entre livros incompatíveis;
- `rule_book_items` representa o conteúdo estruturado do Acervo;
- `rule_sets` e `rule_definitions` continuam sendo as regras/configurações efetivas da campanha.

O primeiro recuperador lexical foi implementado em `servidor/src/ia-mestra/conhecimento.ts`: lê snapshots legados e formato 2, filtra universo/edição, prioriza termos do pedido e limita quantidade/caracteres. O contexto do Ajudante e o mapeador `mapearReferenciasAcervo` do runtime usam a edição solicitada e preservam a versão efetivamente aplicada. O contrato do turno rejeita referências de outro universo ou edição.

Limites conhecidos:
- A recuperação é lexical e estruturada; não é busca semântica vetorial.
- O runtime ainda recebe referências já recuperadas e não constrói sozinho o contexto de campanha.
- O runtime separa `contextoPublico` de `contextoReservado`. O uso de notas privadas do Mestre exige um segundo opt-in independente do consentimento de envio externo. O contexto reservado contém somente notas `kind=mestre` pertencentes ao próprio Mestre que consentiu; notas privadas de outros Mestres, diários de jogadores, mensagens privadas e audit logs ficam fora. A autorização pode ser revogada sem encerrar a autonomia.
- As saídas públicas, perguntas, resumos de continuidade e texto de solicitações mecânicas passam por uma guarda lexical que rejeita sequências literais de quatro termos relevantes extraídas das notas. Isso não detecta todas as paráfrases semânticas; a instrução de sistema e a revisão pelo Mestre continuam necessárias. A UI informa essa limitação.
- Isso não indexa texto integral de PDFs nem transforma o Acervo estruturado em cópia completa dos livros. Qualquer RAG documental futuro exige procedência/licença, metadados por seção/página, escopo de acesso e política de retenção.

Nunca afirmar que a IA conhece conteúdo que não esteja efetivamente armazenado e recuperado.

## 5. Memória e continuidade

O runtime recupera o `resumoContinuidade` do último turno concluído da mesma sessão como memória derivada não canônica. O resumo é instruído e validado como conteúdo público; a nota privada do Mestre não entra nesse campo. A origem e os eventos do chat continuam sendo a fonte autoritativa. Não tratar o resumo como substituto da timeline, do diário ou do estado mecânico.

Manter separadas:
1. fatos canônicos confirmados, derivados de fontes autoritativas;
2. estado atual da sessão/cena;
3. memória narrativa aprovada do Mestre;
4. segredos e planos ainda reservados;
5. conhecimento individual de cada NPC;
6. mensagens e decisões públicas dos jogadores;
7. propostas ainda não canônicas.

A memória do narrador pode resumir e referenciar fatos, mas não substitui timeline, diário, sessões, chat ou memória individual de NPC. Correção de um fato de origem deve invalidar/recalcular as memórias derivadas que dependem dele.

## 6. Segurança, privacidade e custos

- O modo autônomo é ativado explicitamente pelo Mestre e permanece desligado por padrão.
- A chamada externa exige configuração segura do servidor e consentimento explícito conforme política da campanha/sessão.
- Mensagens privadas entre jogadores não entram no contexto do narrador.
- O contexto reservado só é montado após opt-in separado, pertence exclusivamente ao Mestre consentidor e pode ser revogado.
- Notas privadas geradas pela IA são consultadas por endpoint autenticado Mestre-only e nunca entram em eventos públicos.
- A guarda lexical cobre narração, pergunta, continuidade e os campos de ação/motivo/perícia de solicitações de teste, mas não garante bloqueio de paráfrases semânticas.
- Testes mecânicos automatizados pelo runtime são públicos nesta versão; eventos de rolagem privados/secretos permanecem fora do prompt.
- Toda saída do modelo é dado não confiável; validar Zod, limites, IDs, campanha, sessão e estado antes de publicar ou executar.
- Proteger contra prompt injection em mensagens e material recuperado.
- Limitar tokens, custo, frequência, concorrência, tempo de execução e tamanho de contexto; tornar o orçamento visível ao Mestre. A autonomia possui cota configurável por campanha/janela móvel de 60 minutos, reservada atomicamente antes da chamada externa; retries que reaproveitam a saída persistida não consomem nova chamada.
- Chaves do provedor ficam apenas no ambiente privado do servidor.
- Falha de modelo/provedor não altera o estado do jogo nem consome/repete comandos mecânicos.

## 7. Testes de aceite do Mestre Mestre IA

- Ativação/pausa/retomada/transferência de controle com ACL Mestre-only.
- Evento público de jogador recebido uma única vez e processado em ordem.
- Mensagens privadas/secretas e falas da própria IA não disparam novos turnos.
- Dois jogadores falando próximos no tempo não provocam respostas fora de ordem.
- Reinício do servidor retoma eventos pendentes sem duplicar narração ou efeitos.
- Prompt injection em mensagens e livros não substitui política de sistema.
- Saída inválida não gera chat nem alteração de domínio.
- Testes/rolagens usam os serviços oficiais e preservam suas regras.
- Segredos não chegam a jogadores, nem por mensagens, logs ou memória.
- Campanhas e edições diferentes ficam isoladas.
- Restauração de campanha não perde nem duplica eventos.
- Provedor indisponível permite retry sem repetir ações de jogo.
- Homologação real com jogadores em campanha de teste, incluindo uma cena, NPC, investigação, teste e combate.

## 8. Sequência de implementação e dependências

1. **Concluído:** recuperação lexical de snapshots aplicados por campanha/universo/edição.
2. **Concluído:** contratos do runtime autônomo e Structured Outputs específicos.
3. **Concluído:** base empilhada na PR #635 sem alterar sua branch; migrations 0111/0112 encadeadas.
4. **Concluído com limites:** contexto público + contexto reservado com opt-in individual, isolamento de notas e revogação.
5. **Concluído:** fila durável, leases, backoff, controlador de sessão, intake idempotente e consumidor persistente.
6. **Concluído:** publicação narrativa no chat existente, continuidade pública e reingestão de resultados de rolagens públicas.
7. **Parcial:** ponte allowlisted cria testes D10 públicos pendentes e reingere seus resultados públicos. Encontros possuem vínculo opcional com sessão; ataques resolvidos em encontros vinculados alimentam a fila por um resumo público mínimo. Iniciativa, avanço de turno, outras ações de combate e resultados privados ainda não retornam ao narrador.
8. **Concluído em testes automatizados adicionados:** SQLite/HTTP, consumidor real com provedor mockado, retomada por lease, idempotência, notas reservadas, revogação, teste D10 pendente, resultados públicos de rolagem, limite de chamadas do provedor e isolamento do resumo de combate. A CI do HEAD final ainda precisa terminar.
9. **Pendente externo:** smoke test do provedor real com credencial privada, homologação de campanha completa com jogadores e revisão independente formal do mantenedor.

**Decisão atual:** não fazer merge até CI verde no HEAD final, revisão independente formal e smoke test em ambiente privado. O loop narrativo público e os testes D10 públicos estão integrados; ataques em encontros vinculados também geram eventos narrativos públicos. Iniciativa/turnos e resultados privados/secretos ainda são limites conhecidos.
