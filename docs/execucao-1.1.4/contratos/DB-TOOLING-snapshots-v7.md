# Tooling de migrations — compatibilidade com snapshots Drizzle v7

Target release: v1.1.4 (infraestrutura de engenharia)  
Refs #522, #286, #555, #562

## Diagnóstico confirmado

- Runtime: `drizzle-orm 0.45.4`.
- Gerador: `drizzle-kit 0.31.11`.
- Dialeto: SQLite.
- A cadeia histórica contém snapshots v6 e v7; a migração `0098` inicia o formato v7.
- O journal usa formato v7. Os índices históricos 52 e 53 não existem na árvore atual; lacunas numéricas são permitidas, mas a ordem e a cadeia `prevId` precisam permanecer íntegras.
- O Drizzle Kit 0.31.11 reporta v7 como versão de snapshot não suportada, mas pode retornar código zero. Não executar `drizzle-kit up` nem migrar toda a cadeia para o formato experimental 1.0 RC sem necessidade comprovada.

## Estratégia aplicada

O kit 0.31.x permanece fixado. A compatibilidade é feita exclusivamente em cópias descartáveis:

1. Validar cada snapshot v7 contra o schema SQLite v6 estrito declarado pelo próprio Drizzle Kit 0.31.11. A validação aceita recursos v6 válidos como índices parciais, check constraints, chaves compostas e metadados internos, mesmo que não apareçam no snapshot v6 mais antigo; falha fechada diante de campos desconhecidos.
2. Normalizar na cópia somente o default sem perda do mapa `compositePrimaryKeys` quando o v7 o omite por estar vazio; rebaixar temporariamente apenas o campo `version` do journal/snapshots v7 para v6 na cópia usada pelo CLI.
3. Executar `check` ou `generate`, capturando stdout/stderr e tratando texto de erro como falha mesmo quando o CLI devolve código zero.
4. Restaurar byte a byte os snapshots v7 históricos e o journal original quando não há migration nova.
5. Quando o CLI gera uma migration nova, manter os artefatos históricos intactos e promover apenas a nova entrada/snapshot de volta a v7; validar novamente SQL, journal, snapshot, IDs e cadeia `prevId`.

A pasta original só recebe novos artefatos depois da geração em staging e da validação completa. Os verificadores não conectam ao banco configurado.

## Implementação nesta PR

1. `servidor/scripts/validar-migrations.mjs`: valida journal SQLite v7, `idx` crescente e único, `tag` única/alinhada ao prefixo, correspondência 1:1 entre SQL/journal/snapshot, formatos de snapshot v6/v7, IDs únicos e cadeia `prevId`. Não exige índices numéricos contíguos: a sequência histórica possui lacunas legítimas.
2. `servidor/scripts/drizzle-snapshot-bridge.mjs`: cria a ponte reversível v7↔v6 para cópias temporárias. Preserva os bytes dos snapshots v7 originais e só promove snapshots realmente gerados após compatibilidade estrutural.
3. `servidor/scripts/db-check.mjs`: executa `drizzle-kit check` sobre uma cópia compatibilizada, sem alterar o histórico.
4. `servidor/scripts/db-generate.mjs`: gera em staging; valida pós-condições; publica SQL/snapshot novos e journal apenas depois do sucesso. Nunca sobrescreve ou remove artefatos históricos.
5. `servidor/scripts/validar-geracao-migrations.mjs`: prova que o schema real não gera drift e, em outra cópia, adiciona uma tabela-sentinela efêmera ao schema para exigir que o CLI produza exatamente uma migration nova. Confirma que o snapshot gerado foi restaurado para v7.
6. `servidor/testes/migrations-integrity.test.mjs` e `servidor/testes/drizzle-snapshot-bridge.test.mjs`: regressões para integridade histórica, conversão temporária, restauração byte a byte, migration nova, incompatibilidade estrutural e versões inválidas.
7. `servidor/package.json`: roteia `db:check` pelo wrapper e inclui a ponte na suíte `test:db-migrations`.
8. `.github/workflows/ci.yml`: executa testes estruturais, check, prova de ausência de drift/geração sintética e `db:generate` no-op com o schema corrente.
9. `servidor/scripts/recuperar-publicacao-migrations.mjs`: journal só confirma uma tag única e final; recovery valida a cadeia completa antes de retirar o manifesto e não apaga snapshot se o índice estiver ocupado por tag histórica.
10. `db:check` e `db:verify-generate` recusam executar quando `meta/.generate-pending.json` existe. São verificações somente leitura: não alteram nem tentam recuperar a pasta real. A recuperação é feita exclusivamente pelo `db:generate`, sob lock exclusivo.
11. O validador exige `when` como timestamp inteiro seguro não negativo e `breakpoints` boolean em cada entrada do journal.

## Comandos

Na raiz do repositório:

- `npm run db:generate` — geração protegida de uma migration, quando houver mudança de schema.
- `npm run db:check` — validação estrutural e `drizzle-kit check` em staging.
- `npm run db:verify-generate` — verifica schema sem drift e prova que o CLI gera migration nova numa cópia sintética.
- `npm run test:db-migrations` — suíte unitária da validação estrutural/ponte (workspace servidor).

## Limites preservados

- Nenhum SQL, snapshot ou journal histórico é reescrito pela geração sem alterações.
- Nenhuma migration funcional é criada pelo teste sintético; a tabela sentinela existe apenas no schema e banco de verificação temporários.
- Nenhum banco de campanha/produção é aberto ou alterado pelos verificadores.
- A aplicação da cadeia em banco temporário continua coberta pelo harness existente de upgrade da CI, com pasta de migrations isolada.

## Estado dos gates

A implementação está publicada na branch desta PR. A PR permanece Draft até CI verde no HEAD exato e revisão independente da cadeia/journal e da execução em SQLite temporário. Não fazer merge antes desses gates.

## Exclusão mútua da geração

A execução completa de `db:generate` agora adquire `servidor/.drizzle-generate.lock` antes de consultar ou recuperar o manifesto pendente. O lock é criado por `mkdir` atômico e registra PID/token do proprietário; outra execução falha antes de tocar em staging, journal, SQL ou snapshots. O lock fica fora de `migrations/` para nunca ser copiado para a cadeia nem aparecer no manifesto de artefatos.

Um lock órfão não é removido automaticamente. Depois de confirmar que o PID terminou, o operador remove manualmente `servidor/.drizzle-generate.lock`; a execução seguinte processa o manifesto pendente e recupera os artefatos interrompidos. Comandos de check/verify detectam o manifesto pendente e falham sem mutar a pasta; o operador deve executar `db:generate` para a recuperação transacional. O manifesto e os diretórios/temporários de staging são ignorados pelo Git, mas SQL/snapshots que possam ser órfãos permanecem visíveis até a recuperação reconciliá-los. Isso prefere intervenção explícita a arriscar apagar arquivos enquanto outra geração ainda está ativa. A suíte de integridade cobre concorrência no mesmo processo, liberação idempotente e bloqueio órfão fail-closed.

### Janela de inicialização e recuperação manual

A criação do diretório e a gravação de `owner.json` são duas operações de filesystem. Se outra execução observar o diretório antes de o arquivo do proprietário existir, ou enquanto o JSON está sendo escrito, ela deve falhar fechada sem remover o lock nem assumir que o processo morreu.

- Ausência temporária de `owner.json`: aguardar e tentar novamente.
- Ausência persistente: confirmar, fora do script, que não existe processo `db:generate` ativo; somente depois remover manualmente `servidor/.drizzle-generate.lock`.
- JSON parcial/ilegível: não limpar automaticamente. Confirmar que não existe processo ativo e, se persistir, remover manualmente o diretório de lock; em seguida a próxima execução recupera `meta/.generate-pending.json` conforme o journal.

Nunca apagar SQL/snapshot/journal para “resolver” um lock. O manifesto é a fonte de recuperação e decide se a publicação foi confirmada pelo journal.

### Runner Windows

O job de auto-update da CI usa `windows-2022` para manter o toolchain Visual Studio 2022 suportado pelo `node-gyp` usado por `better-sqlite3`. Se o download do pré-build nativo falhar e ocorrer fallback de compilação, o runner deve conseguir localizar o toolchain C++; não mascarar falhas de compilação nem pular os testes Windows.

