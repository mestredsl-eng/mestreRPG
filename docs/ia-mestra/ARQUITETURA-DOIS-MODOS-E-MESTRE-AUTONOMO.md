# IA Mestra — contrato dos dois modos e arquitetura de autonomia

**PR:** #636 — `feat/pr-667-ia-mestra-narrativa`  
**Estado:** especificação de implementação; não declarar o modo autônomo como entregue até a homologação ponta a ponta.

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
- observar somente mensagens de jogadores da campanha/sessão cuja visibilidade seja pública;
- considerar texto e declaração de ação, respeitando o contrato atual;
- ignorar mensagens privadas, secretas, do Mestre, de espectadores sem permissão, do próprio narrador IA e mensagens de outras sessões;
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

Essa fundação **ainda não publica mensagens nem executa testes**. A resposta é apenas uma decisão validada que deverá ser consumida por uma fila e por uma ponte de domínio.

O contrato de saída distingue:
- narração/fala destinada aos jogadores;
- texto privado reservado ao Mestre;
- pergunta ou escolha solicitada aos jogadores;
- solicitação de teste/rolagem com referências mecânicas declarativas;
- resumo de continuidade.

Texto privado do Mestre nunca é misturado à mensagem pública. O consumidor deve publicar exclusivamente os campos públicos pelo registro de chat existente e guardar a nota privada em armazenamento com ACL de Mestre. O modelo não escolhe o destinatário por texto livre: o servidor determina a projeção conforme a classe de saída.

## 3. Ponte de domínio — sem motores duplicados

O LLM não recebe SQL, acesso livre ao banco, shell, fetch arbitrário nem ferramentas genéricas. A ponte expõe ações tipadas, allowlisted e idempotentes.

- **Rolagens e testes:** reutilizar resolvedores D10 e serviços oficiais. O modelo pode solicitar teste com ator/ação/referência; o servidor valida ficha, capacidade, dificuldade, visibilidade, sessão e regras antes de resolver.
- **Combate:** usar o motor de combate existente para iniciativa, turnos, ações e dano.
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
- O runtime atual aceita somente contexto público. Antes de conduzir uma campanha completa, precisa de um contexto reservado do Mestre, alimentado exclusivamente por fontes autorizadas (memórias aprovadas, segredos e planos do Mestre), separado de mensagens privadas entre jogadores e audit logs. A publicação pública deve ser feita em uma etapa/projeção que só receba fatos autorizados para revelação.
- Isso não indexa texto integral de PDFs nem transforma o Acervo estruturado em cópia completa dos livros. Qualquer RAG documental futuro exige procedência/licença, metadados por seção/página, escopo de acesso e política de retenção.

Nunca afirmar que a IA conhece conteúdo que não esteja efetivamente armazenado e recuperado.

## 5. Memória e continuidade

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
- Segredos do Mestre podem orientar a narração, mas nunca podem vazar por uma resposta pública ou memória de jogador.
- Toda saída do modelo é dado não confiável; validar Zod, limites, IDs, campanha, sessão e estado antes de publicar ou executar.
- Proteger contra prompt injection em mensagens e material recuperado.
- Limitar tokens, custo, frequência, concorrência, tempo de execução e tamanho de contexto; tornar o orçamento visível ao Mestre.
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

1. **Concluído nesta evolução:** recuperar snapshots aplicados do Acervo por campanha/universo/edição e mapear as referências para o turno, preservando versão aplicada.
2. **Concluído como fundação:** contratos de entrada/saída do Mestre IA, validação de NPC/PC e Structured Outputs específicos. Ainda não é um runtime operacional.
3. **Resolvido por empilhamento:** a PR #636 usa como base a branch `feat/exp2-evidencias-independencia` da PR #635. A #635 preserva `0110_exp2_dossies_evidencias`; a IA Mestra usa `0111_ia_narrativa`, com `prevId` apontando para o snapshot 0110 da #635. Novas tabelas do runtime devem seguir como 0112. Não alterar nem mesclar a PR #635 nesta PR.
4. Construir contexto completo do Mestre com fontes públicas e reservadas compartimentadas, política de revelação e isolamento de mensagens privadas entre jogadores.
5. Criar persistência própria de execução autônoma e fila durável idempotente.
6. Implementar controlador de sessão e intake Socket.IO serial, usando o evento e o registro de chat existentes.
7. Construir a ponte de domínio allowlisted para testes, rolagens, combate e mecânicas vampíricas, sempre revalidando estado e ACL.
8. Integrar publicação pública/privada, memória de continuidade, recuperação após reinício e testes HTTP/SQLite/Socket.IO/restore/privacidade.
9. Homologar provedor real e experiência ponta a ponta com jogadores.

Até concluir as etapas 2–8, o modo Ajudante de Mestre é o único modo operacional. O modo Mestre Mestre IA está especificado, mas não deve ser apresentado como funcional antes da homologação dos critérios acima.
