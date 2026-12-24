# IA Mestra — Fila durável e controlador de turnos Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Processar mensagens públicas dos jogadores em uma fila persistente, serial por sessão, retomável após reinício e sem respostas duplicadas.

**Architecture:** Uma configuração explícita por sessão controla o modo Mestre IA e seu consentimento externo. O registro existente de chat cria o evento de fila atomicamente; um consumidor sequencial reivindica jobs com lease renovável, grava a saída estruturada antes da publicação e usa IDs determinísticos no chat existente para retomar após falhas. Toda gravação/publicação revalida sessão, membership, origem pública e barreira de restauração; nenhum lease de campanha permanece aberto durante a chamada externa ao modelo.

**Tech Stack:** TypeScript, Express, Socket.IO, SQLite, Drizzle ORM, Zod, Node.js test runner.

**Spec:** `docs/ia-mestra/ARQUITETURA-DOIS-MODOS-E-MESTRE-AUTONOMO.md` (§§2.1–2.4, 6–8).

## Global Constraints

- Não criar chat paralelo; usar `registrarChat` e `mesa:mensagem`.
- Modo autônomo desligado por padrão e ativado explicitamente por Mestre para uma sessão.
- O envio externo depende de `IA_MESTRA_HABILITADA=true`, `IA_MESTRA_PERMITIR_ENVIO_EXTERNO=true`, credencial/modelo e consentimento explícito da sessão.
- Texto/ação pública de jogador ativo gera job; resultado público de rolagem de jogador ou Mestre também gera job. Mensagens privadas/secretas, texto comum do Mestre, espectadores e mensagens da própria IA não geram jobs.
- O LLM não grava estado mecânico nem rola dados. Pode solicitar testes D10 públicos em capacidades numéricas allowlisted da ficha; o servidor cria desafio pendente e a resolução permanece no fluxo oficial da Mesa.
- O provedor é chamado fora do lease de restauração; gravações e publicação usam lease curto.
- PR #635 permanece inalterada; a migration seguinte da PR #636 é `0112`.
- A PR permanece Draft; não fazer merge.

## Review Focus

1. Restauração começa durante geração externa: nenhum job publica enquanto a barreira estiver ativa; o lease é liberado e o job é retomável.
2. A mesma mensagem é reenviada/reconhecida: a chave única por sessão/origem impede um segundo job.
3. Jogador perde membership, sessão é encerrada ou mensagem deixa de ser pública antes da publicação: o resultado é cancelado sem publicar.
4. Processo reinicia após gravar saída ou após publicar parte das mensagens: o mesmo resultado e IDs determinísticos são reutilizados, sem duplicar conteúdo.
5. Dois eventos da mesma sessão chegam próximos: jobs são processados em ordem e apenas um lease ativo por sessão é permitido.

---

### Task 1: Persistência da configuração e fila idempotente

**Files:**
- Modify: `servidor/src/db/schema.ts`
- Create: `servidor/migrations/0112_ia_mestra_fila_turnos.sql`
- Create: `servidor/migrations/meta/0112_snapshot.json`
- Modify: `servidor/migrations/meta/_journal.json`
- Create: `servidor/src/ia-mestra/fila-turnos.ts`
- Test: `servidor/testes/ia-mestra-fila.test.ts`
- Modify: `servidor/package.json`

**Interfaces:**
- Produces `ativarConfiguracaoMestreIA`, `alterarEstadoConfiguracaoMestreIA`, `reivindicarProximoTurnoMestreIA`, `renovarLeaseTurnoMestreIA`, `persistirSaidaTurnoMestreIA`, `concluirTurnoMestreIA`, `adiarTurnoMestreIA` e `falharTurnoMestreIA`.
- Job states: `pendente | processando | concluido | falhou | cancelado`.
- Config states: `ativa | pausada | encerrada`; ausência de configuração equivale a inativa.

- [ ] Escrever testes de unicidade por `(sessionId, sourceMessageId)`, reivindicação exclusiva, serialização por sessão, renovação de lease, reaquisição após expiração, retomada quando `resultJson` já existe e backoff limitado.
- [ ] Rodar `npm run test:ia-mestra-fila --workspace servidor` e confirmar falha esperada antes da implementação.
- [ ] Adicionar tabelas `ia_mestre_session_configs` e `ia_mestre_turn_jobs` à Drizzle schema; SQL 0112, snapshot 0112 v7 encadeado ao snapshot 0111 e journal idx 112.
- [ ] Implementar transições CAS e leases com transações SQLite; nunca manter transação aberta durante I/O externo.
- [ ] Rodar testes de fila e `npm run test:db-migrations --workspace servidor`, `npm run db:check --workspace servidor` e `npm run db:verify-generate --workspace servidor`.
- [ ] Commit: `feat(ia): persistir fila idempotente de turnos`.

### Task 2: Controle Mestre-only e intake atômico do chat

**Files:**
- Modify: `servidor/src/routes/ia-mestra.ts`
- Modify: `servidor/src/sockets/mesa.ts`
- Test: `servidor/testes/ia-mestra-http.test.ts`
- Test: `servidor/testes/ia-mestra-fila.test.ts`

**Interfaces:**
- `GET /api/campaigns/:campaignId/ia-mestra/autonomia/:sessionId`
- `POST /api/campaigns/:campaignId/ia-mestra/autonomia/:sessionId` com ações `ativar | pausar | retomar | encerrar | revogar_contexto_reservado`.
- A inserção de `chat_messages` e do job elegível deve ocorrer na mesma transação.

- [ ] Escrever testes HTTP para Mestre autorizado, jogador/anônimo bloqueado, opt-ins ausentes, universo/edição incompatíveis, transições inválidas e pause/resume/end.
- [ ] Escrever teste Socket/SQLite provando que texto/ação pública de jogador e rolagem pública de jogador/Mestre criam job; rolagem privada, texto comum do Mestre, espectador e mensagem sem sessão não criam.
- [ ] Rodar as suítes para observar as falhas esperadas.
- [ ] Implementar configuração com consentimento externo persistido; encerrar cancela jobs pendentes.
- [ ] Integrar a criação do job na transação de `registrarChat`, antes do ACK/emissão, sem re-enfileirar duplicatas.
- [ ] Rodar `npm run test:ia-mestra --workspace servidor`.
- [ ] Commit: `feat(ia): ativar modo autônomo por sessão e enfileirar chat público`.

### Task 3: Consumidor serial, retomada e publicação idempotente

**Files:**
- Create: `servidor/src/ia-mestra/consumidor-turnos.ts`
- Modify: `servidor/src/index.ts`
- Test: `servidor/testes/ia-mestra-fila.test.ts`
- Modify: `servidor/testes/ia-mestra-http.test.ts` (somente helpers/fixture se necessário)

**Interfaces:**
- `iniciarConsumidorTurnosMestreIA(io): () => Promise<void>` inicia polling sequencial e retorna parada graciosa aguardando o job em execução.
- Consome o contrato já existente em `runtime.ts` e `contexto-publico.ts`.
- Publica exclusivamente `mensagensPublicas` e `perguntaAosJogadores` por `registrarChat`; guarda `notaPrivadaMestre` em `resultJson`; passa solicitações D10 públicas pela ponte allowlisted da Mesa; mantém o resumo de continuidade como memória derivada e pública.

- [ ] Escrever testes de retomada com resultado persistido, IDs determinísticos para mensagens, revalidação de sessão/membership/origem, falha do provedor com backoff, e bloqueio da publicação durante restauração.
- [ ] Rodar testes e confirmar falhas esperadas.
- [ ] Implementar consumidor com lease renovável, geração fora do lease de restauração, saída persistida antes da publicação e mensagens com IDs determinísticos.
- [ ] Ligar consumidor ao startup e pará-lo no encerramento gracioso do servidor.
- [ ] Rodar `npm run test:ia-mestra --workspace servidor`, build/typecheck do servidor e CI completa da PR.
- [ ] Commit: `feat(ia): consumir e publicar turnos com retomada segura`.

## Decisions / rulings

- Ruling: usar tabelas próprias de configuração e jobs em vez de reutilizar `ia_narrative_items` — a fila possui transições, lease e unicidade próprios, e não deve contaminar a lista de rascunhos/memórias.
- Ruling: a mensagem de origem e o job serão inseridos na mesma transação de chat — assim o ACK não confirma uma mensagem autônoma sem evento durável.
- Ruling atualizado: a ponte aceita apenas capacidades numéricas visíveis ao dono, cria D10 público pendente e deixa a rolagem ao motor oficial. Resultados públicos reentram como eventos narrativos; testes privados/secretos e ataques de combate aguardam consentimento/integração próprios.

## Execution note

O ambiente disponível nesta execução não oferece checkout local nem worktree nativo; a implementação fica confinada à branch já isolada da PR #636 por commits fast-forward com `expected_sha`. A CI do GitHub será a verificação executável; não declarar testes locais executados.


## Estado de execução — 23/12/2026

A implementação desta fila foi expandida além do plano original. Situação no código da branch:

- **Concluído:** migration 0112, snapshot/journal, configuração por sessão, fila durável, claim serial, lease renovável, backoff, persistência da saída antes da publicação e IDs determinísticos.
- **Concluído:** intake transacional do chat e consumidor inicializado no startup, drenado no shutdown.
- **Concluído:** contexto público isolado por campanha/sessão/edição, aliases internos, validação de membership e exposição pública de NPC.
- **Concluído:** contexto reservado do Mestre com opt-in separado, limitado às próprias notas do Mestre consentidor, endpoint de leitura Mestre-only, auditoria e revogação.
- **Concluído:** resumo público do turno anterior como continuidade derivada, sem promover o resumo a estado canônico.
- **Concluído:** ponte D10 pública; deriva o pool do campo atual da ficha visível ao dono, cria teste pendente e não rola dados.
- **Concluído:** resultado D10 público de jogador ou Mestre retorna à fila; rolagens privadas não são enviadas ao provedor.
- **Concluído em testes automatizados adicionados:** consumidor real com SQLite temporário e provedor mockado, continuidade, revogação, idempotência/retomada de lease e teste D10 pendente sem auto-rolagem.
- **Concluído parcialmente:** ataques de encontros com `sessionId` opcional validado criam resumo público mínimo e o enfileiram quando a autonomia da sessão está ativa. A migration 0113 adiciona o vínculo opcional, preservando encontros antigos independentes. O resolvedor canônico de combate continua autoridade; a IA não recalcula ataque/dano.
- **Pendente:** reingestão de iniciativa/avanço de turno/outros eventos de combate; teste de reinício real do processo após persistência/publicação parcial; opt-in próprio para resultados mecânicos privados/secretos; smoke test real do provedor; CI verde no HEAD final; revisão independente formal.

A CI deve ser avaliada no SHA atual da PR. Execuções canceladas por novos pushes e resultados de SHAs anteriores não comprovam o HEAD final. Não fazer merge sem autorização explícita do usuário.


### Cota de chamadas externas

A cota por campanha é configurável por `IA_MESTRA_AUTONOMIA_LIMITE_TURNOS_HORA` (padrão 30, limitado de 1 a 120). Cada nova chamada ao modelo recebe reserva atômica no SQLite nos campos `provider_call_count` e `last_provider_call_at`; reentregas que reutilizam `resultJson` não fazem nova reserva. Quando a janela móvel está cheia, o job permanece pendente com `availableAt` na liberação prevista, em vez de ser descartado. A API/UI exibem chamadas consumidas e jobs pendentes.

### Integração opcional com combate

A migration 0113 acrescenta `combat_encounters.session_id` nullable. Sem sessionId, o encontro continua independente da Mesa. Com sessionId válido, ataques resolvidos alimentam a fila como eventos públicos sanitizados. Não são enviados pools, dificuldade, declaração de cena reservada ou detalhes internos da resolução. Iniciativa e avanço de turno ainda não são eventos narrativos automáticos.
