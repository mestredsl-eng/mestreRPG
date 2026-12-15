# Tooling de migrations — compatibilidade com snapshots Drizzle v7

Target release: v1.1.4 (infraestrutura de engenharia)  
Refs #522, #286, #555, #562

## Diagnóstico confirmado

- Runtime: `drizzle-orm 0.45.4`.
- Gerador: `drizzle-kit 0.31.11` (agora fixado sem faixa semver).
- Dialeto: SQLite.
- A cadeia histórica contém snapshots v6 e v7; a migração `0098` inicia o formato v7.
- O journal usa formato v7. Os índices históricos 52 e 53 não existem na árvore atual; lacunas numéricas são permitidas, mas a ordem e a cadeia `prevId` precisam permanecer íntegras.
- SQLite mantém snapshots v7 no Drizzle Kit 0.31.x. Não executar `drizzle-kit up` nem migrar toda a cadeia para o formato experimental 1.0 RC sem necessidade comprovada.

O risco operacional que motivou a proteção é a divergência entre os arquivos SQL/snapshots existentes e o journal. A série 0.31 pode derivar o próximo `idx` do journal; se o journal estiver atrasado em relação a um SQL já presente, a geração pode colidir com o prefixo existente. O wrapper agora bloqueia esse estado antes de chamar o gerador.

## Implementação nesta PR

1. `servidor/scripts/validar-migrations.mjs`: valida journal SQLite v7, `idx` crescente e único, `tag` única/alinhada ao prefixo, correspondência 1:1 entre SQL/journal/snapshot, formatos de snapshot v6/v7, IDs únicos e cadeia `prevId`. Não exige índices numéricos contíguos: a sequência histórica possui lacunas legítimas.
2. `servidor/scripts/db-generate.mjs`: substitui a chamada direta ao `drizzle-kit generate`. Faz pré-validação e `drizzle-kit check`; após gerar, confirma que nenhuma migration/SQL/snapshot antiga foi alterada ou removida e que no máximo uma nova entrada foi anexada. Se a geração falhar ou violar as pós-condições, restaura a pasta de migrations ao estado imediatamente anterior.
3. `servidor/scripts/validar-geracao-migrations.mjs`: copia a pasta para um diretório temporário, executa o gerador com o schema real e configuração temporária e exige que nenhum artefato seja criado/alterado (prova de ausência de drift). Não conecta ao banco configurado.
4. `servidor/testes/migrations-integrity.test.mjs`: regressões para cadeia v6→v7, lacuna histórica, idx/tag duplicados, SQL órfão, snapshot ausente, `prevId` quebrado, JSON inválido e versão desconhecida.
5. `servidor/package.json` e lockfile: fixam `drizzle-kit 0.31.11` e expõem `db:check`, `db:verify-generate` e `test:db-migrations`. A raiz também expõe os comandos de verificação.
6. `.github/workflows/ci.yml`: executa testes estruturais, `drizzle-kit check` e geração em cópia temporária no job do servidor.

## Comandos

Na raiz do repositório:

- `npm run db:generate` — geração protegida de uma migration, quando houver mudança de schema.
- `npm run db:check` — validação estrutural e detecção de conflitos pelo Drizzle.
- `npm run db:verify-generate` — reproduz o `generate` em diretório temporário e falha se houver drift.
- `npm run test:db-migrations` — suíte unitária da validação estrutural (executar dentro do workspace servidor: `npm run test:db-migrations --workspace servidor`).

## Limites preservados

- Nenhum SQL, snapshot ou journal histórico foi reescrito nesta implementação.
- Nenhuma migration funcional nova foi criada.
- Nenhum banco de campanha/produção foi aberto ou alterado pelos verificadores.
- A validação de aplicação da cadeia em banco temporário continua coberta pelo harness já existente de pré-migration/upgrade da CI, que usa `MESTRE_MIGRATIONS_FOLDER` apontando para cópias temporárias.

## Estado dos gates

A implementação está publicada na branch desta PR. A PR permanece Draft até CI verde no HEAD exato e revisões independentes da cadeia/journal e da execução em SQLite temporário. Não fazer merge antes desses gates.
