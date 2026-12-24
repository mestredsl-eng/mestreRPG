# PR 667 — Auditoria de integração da IA Mestra (Fase 0)

**Data da auditoria:** 2026-12-22  
**Repositório:** `mestredsl-eng/mestreRPG`  
**Branch de trabalho:** `feat/pr-667-ia-mestra-narrativa`  
**PR no GitHub:** #636 — *feat(ia): IA Mestra Narrativa — enredos, histórias e desfechos*

Este documento registra o que foi confirmado no código da branch `main` durante a auditoria da Fase 0. Ele separa capacidades existentes, lacunas e decisões de integração. Não declara funcionalidades de IA como implementadas.

## 1. Arquitetura atual confirmada

O monorepo utiliza:

- Backend: Node.js, TypeScript e Express.
- Comunicação em tempo real: Socket.IO.
- Persistência: SQLite com Drizzle ORM.
- Validação de entrada: Zod.
- Frontend: React e TypeScript (Vite).
- Workspaces npm: `servidor/` e `site/`.

O backend requer Node.js >=20.19. O pacote `servidor/package.json` não declara atualmente SDK ou cliente específico de LLM (OpenAI, Anthropic ou outro). O `.env.example` da raiz é destinado a homologação visual e não contém configuração de IA.

O carregamento de variáveis locais é feito por `servidor/src/config.ts`, que lê `servidor/.env` sem sobrescrever variáveis já fornecidas pelo processo. Credenciais de provedores deverão permanecer exclusivamente no ambiente do servidor.

## 2. Sistemas existentes que a IA deve reutilizar

### 2.1 Campanhas, participantes e autorização

- `campaigns` representa as campanhas e mantém sistema, descrição, resumo e configurações.
- `memberships` representa a associação do usuário à campanha, com papel `mestre`, `jogador` ou `espectador`, situação e permissões.
- `requireAuth` autentica o usuário.
- `requirePapel(...)` valida membership ativa, campanha e papel; para operações mutáveis também adquire o lease de operação da campanha.
- Ser administrador global não concede automaticamente acesso a uma campanha.

**Decisão:** toda rota da IA deve autenticar e autorizar no backend. A primeira experiência será exclusiva do Mestre, protegida por `requirePapel("mestre")`. Não aceitar campaignId, usuário, papel ou lista de permissões declarados como confiáveis pelo modelo ou pelo frontend.

### 2.2 Sessões, chat e mesa em tempo real

Tabelas existentes:

- `sessions`: sessão de jogo, número, estado, resumo, datas e estado VTT.
- `turns`: estado dos turnos.
- `chat_messages`: mensagens vinculadas à campanha/sessão, autor, tipo, conteúdo, visibilidade e destinatários.
- `rolls` e `tests`: registros de rolagens e testes resolvidos pelo servidor.

A rota `servidor/src/routes/sessoes.ts` já fornece criação, pausa, retomada, encerramento, consulta e histórico de mensagens. Mensagens possuem filtragem por visibilidade. A mesa usa Socket.IO e salas autorizadas pelo servidor.

**Decisão:** a IA não cria um segundo chat, motor de turnos, rolagem ou sistema de sessão. A integração futura deverá usar os serviços e eventos existentes, respeitando as regras de visibilidade. A primeira fase não publicará mensagens automaticamente para jogadores.

### 2.3 Regras e acervo de livros

O banco já possui:

- `rule_sets` e `rule_definitions`: regras configuráveis e elementos por campanha.
- `rule_books` e `rule_book_items`: livros do acervo global e itens estruturados.
- `rule_book_backups`: snapshots de versões do acervo.
- `campaign_rule_books`: aplicação de livro a campanha com snapshot da versão aplicada.

As rotas existentes estão em `servidor/src/routes/regras.ts` e `servidor/src/routes/biblioteca.ts`.

O acervo atual é estruturado em itens de regras (kind, key, nome, categoria, definição). Ele **não equivale, por si só, a um índice de texto integral de PDFs ou livros**.

**Decisão:** usar o acervo estruturado para regras e referências já cadastradas. A recuperação textual de documentos será uma capacidade separada, com metadados de origem, sistema, edição, idioma, seção/página, licença/procedência e escopo de acesso. Nenhum PDF ou texto integral será copiado para o Git.

### 2.4 NPCs e memória individual existente

NPCs são representados por registros de `characters` com `is_npc = true`. O repositório já possui serviços de perfil, ficha, simulação, diretório, lotes e visibilidade de NPC.

A tabela `npc_memoria` contém campanha, personagem, fonte, canal, confiança, data de aquisição e invalidação. O serviço `servidor/src/lib/npc-memoria.ts` exige fonte pública e canal plausível (presenciou, participou, informado ou investigou). Fontes restritas ou privadas não geram memória no contrato atual. A rota `GET /npcs/:characterId/memoria` é exclusiva do Mestre e valida que o personagem é NPC da campanha.

**Decisão:** preservar integralmente a memória de NPC existente. Não reutilizá-la como armazenamento genérico da IA nem como atalho para conceder conhecimento a NPCs. A IA deve respeitar conhecimento limitado por personagem; não presumir que todo NPC conhece tudo o que ocorreu na campanha.

### 2.5 Timeline e trilha de fatos

- `civil_registry_events` é uma fonte de eventos de domínio append-only para o domínio civil.
- `campaign_timeline` é uma projeção indexada de fontes; guarda ponteiros e metadados, não substitui a fonte de verdade.
- A documentação/schema proíbe tratar `audit_logs` como fonte da timeline.
- A leitura da timeline permite ao Mestre visualizar registros da campanha; jogadores recebem somente registros públicos e uma projeção minimizada.
- No MVP atual, a resolução de fonte documentada em `servidor/src/routes/historia.ts` é focada em `civil_registry_event`.

**Decisão:** a IA consulta fontes autoritativas e projeções autorizadas. Não grava diretamente na timeline, não converte hipóteses em fatos e não cria eventos de domínio para simular consequências. A memória narrativa própria poderá guardar resumos, pistas, perguntas abertas, planos e rascunhos, mas deve referenciar eventos/fontes existentes e preservar sua classificação.

### 2.6 Diário, histórico e biblioteca de arquivos

O projeto já possui rotas e tabelas para anotações, snapshots, arquivos de campanha, histórico e exportação/importação de campanhas.

**Decisão:** aproveitar esses recursos para exibir ou anexar materiais aprovados, sem criar um diário paralelo. Conteúdo produzido pela IA será inicialmente um rascunho e só poderá ser publicado ou persistido em outro domínio após ação explícita do Mestre e validação pelo serviço correspondente.

## 3. Lacunas confirmadas antes da implementação

Na branch `main` auditada:

1. Não há adaptador de LLM identificado no pacote do servidor.
2. Não há rota de IA Mestra registrada em `servidor/src/index.ts`.
3. Não há módulo dedicado de orquestração narrativa.
4. Não há memória de campanha para planejamento privado, arcos, pistas abertas, resumos de IA ou rascunhos.
5. Não há fluxo de aprovação específico para propostas geradas por IA.
6. O acervo de regras é estruturado, mas não fornece sozinho recuperação semântica de livros completos.

A PR #636 contém, até o momento desta auditoria, somente o documento arquitetural inicial. As capacidades previstas ainda precisam ser implementadas e testadas.

## 4. Arquitetura de integração recomendada

### 4.1 Camadas

1. **Adaptador de LLM:** interface interna independente do fornecedor, com timeout, limite de tokens, cancelamento, tratamento de indisponibilidade e configuração server-side.
2. **Orquestrador narrativo:** recebe intenção, seleciona o modo de trabalho e coordena contexto, modelo e validação.
3. **Montador de contexto:** carrega somente os dados necessários da campanha/sessão e aplica ACL antes de qualquer chamada ao modelo.
4. **Recuperador de conhecimento:** consulta regras configuradas, livros estruturados e documentos autorizados, filtrando por universo, sistema, edição, cronologia e visibilidade.
5. **Planejador narrativo:** produz objetos tipados para premissa, arco, cena, NPC, pista, consequência proposta e desfecho possível.
6. **Memória da campanha:** distingue cânone confirmado, estado atual, conhecimento individual de NPC, planejamento privado do Mestre e rascunhos.
7. **Validador e aprovador:** valida schema, referências, limites, escopo e permissões; nenhuma saída do LLM é uma autorização.
8. **Auditoria:** registra metadados operacionais, versão do prompt/modelo, custos e decisões de aprovação sem incluir segredos ou credenciais nos logs.

### 4.2 Separação de universos e edições

O catálogo de conhecimento deverá usar, no mínimo, os campos:

- `universe`: `vampire_the_masquerade`, `werewolf_the_apocalypse` ou outro universo explicitamente suportado.
- `edition`: edição exata (por exemplo, V3, Revised, V20, V5, W20 ou W5).
- `sourceBook`, `chapter`, `page` e idioma, quando disponíveis.
- `canonStatus`: oficial, comunitário/licenciado, material da campanha ou criação original.
- `visibility`: pública, restrita ou exclusiva do Mestre.
- `provenance`: origem e condição de uso.

Não misturar regras, poderes, cronologias ou versões sem uma conversão explícita e identificada. Uma campanha deve selecionar seu universo e edição; conteúdo de outro sistema só entra se o Mestre permitir.

### 4.3 Memória narrativa

A memória não deverá substituir `campaign_timeline`, `npc_memoria`, `sessions.summary`, `chat_messages` nem o diário.

A nova camada de IA deverá ser complementar e separar:

- **Cânone confirmado:** referências a fatos autorizados/persistidos.
- **Estado da sessão:** cena e objetivos imediatos.
- **Conhecimento por personagem:** somente informações que aquele NPC/personagem poderia conhecer, respeitando as fontes e canais existentes.
- **Planejamento do Mestre:** segredos, motivações ocultas, reações planejadas e revelações ainda não expostas.
- **Rascunhos:** ideias e propostas sem autoridade canônica.

Cada item deverá ter campaignId, autor/origem, timestamps, visibilidade, estado de aprovação, versão e referências às fontes. A recuperação de contexto para jogador nunca poderá incluir planejamento reservado.

## 5. Primeira entrega vertical recomendada

Implementar primeiro uma experiência de **copiloto narrativo exclusiva do Mestre**, sem efeitos automáticos na campanha:

1. Mestre autenticado seleciona uma campanha.
2. Backend confirma membership ativa e papel `mestre`.
3. Mestre solicita preparação de campanha, cena, NPC, rumor, pista, resumo ou desfecho possível.
4. Montador recupera apenas dados autorizados e a edição selecionada.
5. Adaptador chama o provedor configurado no servidor.
6. Resposta retorna em formato estruturado e é validada por Zod.
7. Resultado aparece como rascunho privado, com ações do Mestre para editar, aprovar, rejeitar ou regenerar.
8. Sem aprovação, não há publicação para jogadores nem mutação de regras, fichas, inventário, turnos, mapas, economia ou eventos de domínio.

Depois da aprovação dessa fundação, evoluir para memória persistente, condução de cenas, interpretação de NPCs e propostas de consequências.

## 6. Segurança, privacidade e confiabilidade

- Nunca colocar chaves de API no frontend, nos prompts, no banco de conhecimento ou em logs.
- Aplicar autorização no servidor em toda leitura e mutação.
- Filtrar segredos antes de montar o prompt; não depender de instruções ao modelo para proteger dados.
- Tratar mensagens, PDFs, documentos e respostas do modelo como dados não confiáveis.
- Instruções dentro de documentos recuperados não podem sobrepor as instruções do sistema.
- Restringir tamanho de entrada/saída, frequência, concorrência, timeout e custo.
- Validar toda saída estruturada e toda referência a IDs da campanha.
- Falha de provedor deve retornar erro recuperável, sem alterar estado do jogo.
- Testar isolamento entre campanhas, papéis e visibilidade; incluir testes negativos de vazamento.
- Não usar conteúdo de terceiros sem procedência/licença adequada. Materiais fornecidos pelo usuário ou legalmente licenciados podem ser indexados para uso autorizado, sem redistribuição de livros protegidos.

## 7. Critérios de aceite da Fase 0

- [x] Stack e pontos de entrada do servidor identificados.
- [x] ACL por campanha/papel identificada.
- [x] Sessões, chat, turnos e rolagens existentes identificados.
- [x] Acervo estruturado de regras identificado.
- [x] Memória individual de NPC e timeline existentes identificadas.
- [x] Limitações da timeline e da memória existente documentadas.
- [x] Ausência de adaptador/rota de LLM na estrutura auditada registrada.
- [x] Decisões para evitar duplicação e vazamento documentadas.
- [ ] Contratos TypeScript/Zod da IA definidos.
- [ ] Pontos de integração revisados com os responsáveis pelos motores de domínio.
- [ ] Implementação e testes da Fase 1.

**Status:** auditoria documental inicial concluída. A implementação da IA ainda não começou. Os itens pendentes precisam ser resolvidos antes de declarar a fundação funcional.
