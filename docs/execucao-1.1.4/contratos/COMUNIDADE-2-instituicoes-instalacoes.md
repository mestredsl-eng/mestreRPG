# Contrato — COMUNIDADE-2: instituições e instalações

Target release: v1.1.4  
Refs: contrato-mãe COMUNIDADE-1 (#623); fatia COMUNIDADE-2

## Objetivo
Entregar a fundação institucional da campanha: cadastro operacional de instituições e instalações pelo Mestre, com tipo, mantenedora, responsável, unidade, endereço/lugar existente, capacidade declarada, acessibilidade, horários, estado operacional, arquivamento e auditoria. A fatia não cria prédios, coordenadas, pessoas, acervos, turmas, eventos ou valores ausentes: campos não informados permanecem desconhecidos.

Esta PR implementa somente a fatia COMUNIDADE-2. Não declara COMUNIDADE-1 concluída nem antecipa EDU-2, EDU-3, EDU-4, BIB-1, CULT-2, CULT-3, ESPORTE-1, COMUNIDADE-3, COMUNIDADE-4 ou COMUNIDADE-5.

## Reuso obrigatório e fronteira
- `world_places`/`place_types`: apenas referência fraca opcional (`world_place_id`) para lugar já existente da mesma campanha e não arquivado. Nenhum lugar, prédio, tipo de lugar ou coordenada é criado; a árvore territorial e as edições manuais do Mestre não são alteradas.
- `territories`: referência fraca opcional (`territory_id`) para território já existente da mesma campanha.
- `companies` e `public_organs`: referências fracas opcionais para mantenedora, exclusivas entre si (empresa XOR órgão público); nomes públicos resolvidos na projeção sem vazar ids internos.
- `characters`: referência fraca opcional para responsável; personagem da mesma campanha e não arquivado.
- `audit_logs`: auditoria transacional na mesma tx da mutação, com autor, relógio de mundo (`mundoAgoraMs`), motivo, versão anterior/nova e snapshots. A união fechada de `registrarEventoCivil` não foi ampliada.
- Relógio do mundo (`mundoAgoraNaTx`), permissões (`requirePapel`/`requireAuth`), SQLite/Drizzle e o domínio civil preservado de restore/exportação.
- UI: barra de abas de `Campanha`, padrões de `Orgaos`/`Lugares`, componentes de estado existentes e tokens/ícones já disponíveis.

## Não reutilizado
- `guilds`/`guild_members`: representam grupos de contas da plataforma, não clubes, associações ou grêmios de NPCs.
- `rule_books`/`rule_book_items` (Acervo): biblioteca de regras da plataforma, não acervo físico/circulação diegética.
- `courses`/`enrollments`/`certificates`: fluxo C-ED1 não foi alterado; esta fatia não cria cursos, turmas, matrículas ou certificados.
- `civil_registry_events`: eventos civis append-only não substituem auditoria institucional nem viram agenda operacional.

## Implementado nesta fatia

### 1. Schema e migração
- `servidor/src/db/schema.ts`: tabelas `institutions`, `institution_installations` e `institution_requests`.
- `institutions` e `institution_installations` têm FK real para `campaigns` (e instalação → instituição, cascade), checks de enum de tipo/estado, capacidade positiva ou NULL e XOR de mantenedora; índices de listagem/filtro por campanha, arquivamento, tipo, território e lugar.
- `institution_requests` tem PK composta `(campaign_id, request_id)`, `op`, `payload_hash`, `institution_id`, `installation_id` e índice por campanha/instituição.
- `servidor/migrations/0106_comunidade_2_instituicoes.sql`, `meta/0106_snapshot.json` e `meta/_journal.json`: migração 0106 criada e validada executando o migrator oficial em SQLite temporário descartável (snapshot consistente com 0105 e 125 tabelas). `db:generate` não foi usado porque falha no snapshot legado `0098` ("unsupported version").

### 2. Domínio e validação server-side (`servidor/src/lib/instituicoes.ts`)
- Enums canônicos: tipos `escola`, `universidade`, `biblioteca`, `centro_cultural`, `museu`, `cinema`, `teatro`, `casa_espetaculo`, `estadio`, `academia`, `clube`, `associacao`, `praca`, `parque`, `outro`; estados `ativa`, `inativa`, `em_manutencao`, `suspensa`, `fechada`, `interditada`.
- Schemas Zod `.strict()` para criação, PATCH e arquivamento de instituições e instalações. PATCH exige `motivo`; campos desconhecidos são rejeitados.
- `acessibilidade` é objeto estrito com booleanos opcionais e `observacoes` opcional; ausência significa desconhecido (nenhum `false` é presumido). Objeto vazio é rejeitado.
- `horarios` é lista (1..50) de janelas `{ diaSemana, abre, fecha, observacao? }` em `HH:MM`; rejeita intervalo invertido/igual, sobreposição no mesmo dia e campos extras. NULL significa desconhecido.
- `capacidadeTotal`/`capacidade` são inteiros positivos ou NULL; nenhum valor é derivado de número de salas, turmas ou público.
- Mantenedora: empresa e órgão público nunca simultâneos (`400 mantenedora_ambigua` tanto no schema HTTP quanto no CHECK).
- Referências fracas validadas NaTx na mesma campanha: refs inexistentes/de outra campanha → 404 (`territorio_inexistente`, `lugar_inexistente`, `empresa_inexistente`, `orgao_inexistente`, `personagem_inexistente`); lugar/personagem arquivado → 422 (`lugar_arquivado`, `personagem_arquivado`).
- Projeção allowlist: Mestre recebe snapshot completo; jogador/espectador recebe apenas campos públicos, com `mantenedoraNome`/`responsavelNome` resolvidos sem expor ids internos de empresa/órgão/personagem e sem `notasMestre`, `campaignId`, `versao` ou snapshots de auditoria.

### 3. API (`servidor/src/routes/instituicoes.ts`), montada em `/api/campaigns/:campaignId/instituicoes`
- Leitura (mestre, jogador, espectador):
  - `GET /` lista paginada com filtros `q`, `tipo`, `estadoOperacional`, `territoryId`, `worldPlaceId`; `limite` 1..100 (padrão 50) e `offset >= 0`; paginação/filtro inválidos → 400. Instituições arquivadas só aparecem com `arquivados=1|true` e apenas para o Mestre; não-mestre recebe 403.
  - `GET /:id` devolve instituição + instalações não arquivadas; para não-mestre, instituição arquivada responde 404. `?arquivados=1|true` é exclusivo do Mestre (403 caso contrário).
  - `GET /:id/instalacoes` lista instalações paginadas; mesma regra de arquivamento e projeção.
- Escrita (exclusiva do Mestre; jogador/espectador recebem 403):
  - `POST /` cria (201); `PATCH /:id` altera com motivo e incrementa `versao`; `POST /:id/arquivar` e `POST /:id/desarquivar` exigem motivo.
  - `POST /:id/instalacoes` cria instalação; `PATCH /:id/instalacoes/:instalacaoId` altera com motivo e incrementa `versao`; `POST .../arquivar` e `POST .../desarquivar` exigem motivo.
- Instituição arquivada não aceita `PATCH` (`409 instituicao_arquivada`) nem qualquer mutação de instalações — criar, editar, arquivar ou desarquivar respondem `409 instituicao_arquivada`. O desarquivamento da própria instituição é permitido e reabre as mutações. Instalação arquivada não aceita `PATCH` (`409 instalacao_arquivada`); seu desarquivamento é permitido enquanto a instituição-pai estiver desarquivada. Transições no-op registram o pedido e devolvem replay.
- Concorrência otimista: updates usam `WHERE id = ? AND campaign_id = ? AND versao = ?`; se a linha mudou, 409 `instituicao_alterada`.
- Todas as mutações rodam em transação; respostas de Mestre usam o mesmo snapshot da auditoria. Leitura e escrita nunca cruzam campanhas (membership + `campaign_id` em todas as consultas).
- Auth: membro ativo da campanha; escrita exige papel `mestre`.

### 4. Idempotência
- `requestId` opcional (1..100) em criação, PATCH e transições de instituição e instalação.
- Chave `(campaign_id, request_id)` em `institution_requests`; hash SHA-256 inclui membership do ator, operação e payload/ids relevantes.
- Replay idêntico devolve o estado gravado com `replay: true`, inclusive para operação que já estava no estado desejado (no-op de arquivar/desarquivar grava o pedido e responde replay).
- `requestId` reutilizado com hash divergente (ou corrida de inserção na PK) → `409 requestid_divergente`.

### 5. Auditoria
- Cada criação/alteração/arquivamento/desarquivamento grava `audit_logs` na mesma transação com `action` (`instituicao.criada`, `instituicao.alterada`, `instituicao.arquivada`, `instituicao.desarquivada`, `instalacao.criada`, `instalacao.alterada`, `instalacao.arquivada`, `instalacao.desarquivada`), `actorId`, `campaignId`, `detail.mundoAgoraMs` (relógio de mundo da campanha), `motivo`, `versaoAnterior`, `versaoNova`, `registroAnterior`, `registroNovo`, `camposAlterados` (em PATCH) e `op`.
- Replays idempotentes e no-ops não duplicam a linha de auditoria original.
- A consulta de auditoria institucional permanece nos mecanismos/administração já existentes de `audit_logs`; esta fatia não adiciona tela dedicada de auditoria.

### 6. Restore/exportação (`servidor/src/lib/restaurar.ts`)
- Instituições, instalações e `institution_requests` são domínio civil preservado (fora de `EstadoCampanha`, como `public_organs`, `territories` e `properties`), capturados no export/restore e limpos na ordem correta (`institution_requests` → `institution_installations` → `institutions`).
- Validação fail-closed: `campaign_id` divergente, ref fraca apontando para fora do conjunto da campanha ou mantenedora dupla abortam o restore.
- Recriação após lugares/territórios/empresas/órgãos/personagens; refs cujo destino não existe no estado restaurado viram NULL com `console.warn`, sem descartar a instituição/instalação. A árvore territorial e edições manuais do lugar permanecem preservadas.
- Testes cobrem replay pós-restore com a mesma chave de idempotência e o caso fail-closed de ref civil inconsistente.

### 7. UI mínima no `site`
- `site/src/api.ts`: tipos/constantes (`TIPOS_INSTITUICAO`, `ESTADOS_OPERACIONAIS_INSTITUICAO`, `DIAS_SEMANA_INSTITUICAO`, `InstituicaoCampanha`, `InstalacaoCampanha`, inputs) e métodos de listar/detalhar/listar instalações/criar/editar/arquivar/desarquivar.
- `site/src/paginas/Instituicoes.tsx`: lista paginada com busca/filtros (tipo, estado, território), detalhe com projeção do servidor, formulários de instituição e instalação, acessibilidade em três estados (desconhecido/sim/não), horários, arquivamento/desarquivamento com motivo. Controles de escrita só aparecem para Mestre; campos ausentes exibem "Não informado"; nenhum JSON bruto é renderizado; jogador/espectador só recebem a projeção pública.
- `site/src/paginas/Campanha.tsx`: nova aba `instituicoes` ("Instituições") visível a todos os participantes ativos, com painel `role="tabpanel"` (`painel-instituicoes` / `aba-instituicoes`). Seletores de empresa/órgão/personagem só são carregados para o Mestre.

## Critérios de aceite verificados
1. Cadastro/edição/arquivamento de instituições e instalações pelo Mestre funciona com auditoria e motivo, sem inventar capacidade, acessibilidade, horários, prédios ou coordenadas.
2. Jogador/espectador leem somente a projeção pública; `notasMestre` e ids internos não vazam; não-mestre não inclui arquivados nem escreve.
3. Referências fracas são validadas na campanha; lugar/personagem arquivado e mantenedora ambígua são rejeitados.
4. Idempotência por `(campaign_id, request_id)` devolve replay e rejeita divergência com 409.
5. Restore preserva instituições, instalações, idempotência, árvore territorial e edições manuais; integridade inconsistente falha fechado.
6. Build e typecheck de servidor e site passam; UI mínima compila na aba da campanha.

## Homologação adicionada
`servidor/testes/instituicoes.test.ts` usa SQLite temporário/descartável e migrações oficiais (via `scripts/autorizar-bootstrap.mjs` + `servidor/dist/db/migrate.js`, portanto exige `npm run build -w servidor` antes). Cobre 17 testes:
- 5 testes de schema: mínimo sem defaults; capacidade/enum/campos extras; acessibilidade estrita; horários válidos/sobrepostos/invertidos; XOR de mantenedora;
- criação mínima com campos NULL e auditoria com relógio de mundo;
- projeção pública sem `notasMestre`/ids internos; resolução de nome de órgão;
- refs fracas da mesma campanha, lugar/personagem arquivado e entidade de outra campanha;
- autorização por campanha/papel;
- PATCH com motivo, versão e auditoria (autor, data de mundo, motivo, versão/snapshot anteriores);
- idempotência com replay e 409 divergente;
- arquivamento/desarquivamento com motivo, ocultação de não-mestre, replay e bloqueio de edição;
- instalações: CRUD, projeção, auditoria, arquivamento, idempotência, caminho cruzado e bloqueio de pai arquivado;
- filtros e paginação validados;
- restore com preservação de árvore territorial/edições manuais, replay pós-restore e falha fail-closed.

Comandos e resultados no HEAD de trabalho:
- `npx tsc --noEmit -p servidor/tsconfig.json` — passa.
- `npx tsc --noEmit -p site/tsconfig.json` — passa.
- `npm run build` — passa (servidor + site/Vite).
- `npx tsx --test servidor/testes/instituicoes.test.ts` — 17/17 passam.
- `npx tsx --test servidor/testes/backup-contrato.test.ts` — 57/57 passam.
- `npx tsx --test servidor/testes/autosave-concorrencia-restauracao.test.ts` — 2/2 passam.

## Limitações ainda abertas — não declarar COMUNIDADE-2 concluída
- A fatia entrega cadastro e gestão operacional, não os ciclos setoriais: sem turmas/matrículas/calendário letivo/frequência/notas (EDU-2/EDU-3/EDU-4), sem acervo/empréstimo de biblioteca física (BIB-1), sem coleção/exposição de museu (CULT-2), sem sessões/ingressos/bilheteria (CULT-3), sem competições/esportes (ESPORTE-1), sem clubes/associações de NPCs ou eventos comunitários (COMUNIDADE-3).
- Sem autonomia de NPC, agenda, deslocamento ou participação (COMUNIDADE-4) e sem painel/mapa unificado de gestão (COMUNIDADE-5, dona do painel e das camadas de mapa).
- Capacidade é um número declarado pelo Mestre por instituição/instalação; não é calculada a partir de salas, turmas, público ou regras de lotação.
- Acessibilidade e horários são apenas cadastro estruturado; não há validação contra infraestrutura física, clima, manutenção ou saúde.
- Não há endpoints de exclusão física de instituições/instalações (somente arquivamento); o hard delete fica restrito a cascata de campanha/restore.
- A UI mínima cobre gestão e leitura; não há tela dedicada para consultar `audit_logs` institucional nem histórico visual de versões.
- Sem alterações em bancos reais, sem criação de lugares/coordenadas e sem migração de dados legados (pacotes antigos continuam válidos; ausência de chaves = domínio vazio).
- O contrato-mãe COMUNIDADE-1 permanece **em execução**, não concluído; nenhuma outra fatia desta decomposição é declarada funcional por esta PR.

## Gates
A PR permanece **Draft** até CI integral no HEAD exato e revisão independente. Não integrar com base apenas em teste local ou neste contrato. Testes só usam SQLite temporário/descartável; nunca executar homologação contra o banco real da campanha.
