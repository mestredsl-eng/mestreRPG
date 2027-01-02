# Banco de dados e migrações

O banco local é SQLite, por padrão em `banco/mestre-rpg.db`. A camada de persistência utiliza Drizzle ORM e migrações mantidas em `servidor/migrations/`.

## Comandos principais

```bash
npm run db:migrate
npm run db:check
npm run db:verify-generate
npm run test:db-migrations
```

A disponibilidade de cada script depende do `package.json` da versão consultada.

## Regras operacionais

- Faça backup antes de atualizar ou migrar.
- Não altere o banco real manualmente para contornar regras de negócio.
- Não execute testes destrutivos contra o banco de uma instalação real.
- Não apague a pasta de migrações.
- Restaure um backup pelo fluxo suportado, com servidor parado quando indicado.

## Integridade

O changelog registra verificações de identidade de schema, replay de migrações, validação de export/restore e mecanismos fail-closed. A documentação de cada migração deve explicar pré-condições, efeito, compatibilidade e cobertura de restore.

## Como evoluir o schema

Uma mudança persistente deve ter migração versionada em `servidor/migrations/`. Antes de criar uma migração, confirme o schema atual, os índices, as constraints e a compatibilidade com dados antigos. A aplicação executa migrações na inicialização; não presuma que alterar apenas o TypeScript atualize uma instalação existente.

## Verificações recomendadas

1. Execute `npm run db:check` para conferir o estado reconhecido do schema.
2. Execute `npm run db:verify-generate` para verificar a geração esperada.
3. Execute `npm run test:db-migrations` em banco temporário.
4. Valide upgrade a partir de uma cópia representativa e confira constraints, índices e integridade.
5. Teste backup/restore do estado com a nova estrutura.

Nunca execute testes destrutivos contra o banco de uma campanha real. O banco local não é fonte para inventar estado de domínio: utilize as rotas da aplicação e os fluxos suportados. Consulte [Backup, restauração e atualização](https://github.com/mestredsl-eng/mestreRPG/wiki/Backup-restauracao-e-atualizacao), [Arquitetura técnica](https://github.com/mestredsl-eng/mestreRPG/wiki/Arquitetura-tecnica) e [Testes e validação](https://github.com/mestredsl-eng/mestreRPG/wiki/Testes-e-validacao).

## Fontes

- [Manifest do servidor](https://github.com/mestredsl-eng/mestreRPG/blob/main/servidor/package.json)
- [Migrações](https://github.com/mestredsl-eng/mestreRPG/tree/main/servidor/migrations)
- [Guia operacional](https://github.com/mestredsl-eng/mestreRPG/blob/main/docs/GUIA-OPERACAO.md)