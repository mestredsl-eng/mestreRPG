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
- Mensagens privadas/secretas, do Mestre, espectadores e mensagens da própria IA não geram jobs.
- O LLM não grava estado mecânico nem executa solicitações de teste; testes ficam declarativos/privados nesta fase.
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
- `POST /api/campaigns/:campaignId/ia-mestra/autonomia/:sessionId` com ações `ativar | pausar | retomar | encerrar`.
- A inserção de `chat_messages` e do job elegível deve ocorrer na mesma transação.

- [ ] Escrever testes HTTP para Mestre autorizado, jogador/anônimo bloqueado, opt-ins ausentes, universo/edição incompatíveis, transições inválidas e pause/resume/end.
- [ ] Escrever teste Socket/SQLite provando que só texto/ação pública de jogador ativo cria job; privado, mestre, espectador, sistema e mensagem sem sessão não criam.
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
- `iniciarConsumidorTurnosMestreIA(io): () => void` inicia polling sequencial e retorna parada graciosa.
- Consome o contrato já existente em `runtime.ts` e `contexto-publico.ts).
- Publica exclusivamente `mensagensPublicas` e `perguntaAosJogadores` por `registrarChat`; `notaPrivadaMestre`, solicitações de teste e resumo ficam persistidos como resultado privado do job nesta fase.

- [ ] Escrever testes de retomada com resultado persistido, IDs determinísticos para mensagens, revalidação de sessão/membership/origem, falha do provedor com backoff, e bloqueio da publicação durante restauração.
- [ ] Rodar testes e confirmar falhas esperadas.
- [ ] Implementar consumidor com lease renovável, geração fora do lease de restauração, saída persistida antes da publicação e mensagens com IDs determinísticos.
- [ ] Ligar consumidor ao startup e pará-lo no encerramento gracioso do servidor.
- [ ] Rodar `npm run test:ia-mestra --workspace servidor`, build/typecheck do servidor e CI completa da PR.
- [ ] Commit: `feat(ia): consumir e publicar turnos com retomada segura`.

## Decisions / rulings

- Ruling: usar tabelas próprias de configuração e jobs em vez de reutilizar `ia_narrative_items` — a fila possui transições, lease e unicidade próprios, e não deve contaminar a lista de rascunhos/memórias.
- Ruling: a mensagem de origem e o job serão inseridos na mesma transação de chat — assim o ACK não confirma uma mensagem autônoma sem evento durável.
- Ruling: resultados mecânicos permanecem fora desta fase — solicitações estruturadas são armazenadas para etapa posterior da ponte allowlisted.

## Execution note

O ambiente disponível nesta execução não oferece checkout local nem worktree nativo; a implementação fica confinada à branch já isolada da PR #636 por commits fast-forward com `expected_sha`. A CI do GitHub será a verificação executável; não declarar testes locais executados.
