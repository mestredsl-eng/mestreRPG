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

## Fontes

- [Manifest do servidor](https://github.com/mestredsl-eng/mestreRPG/blob/main/servidor/package.json)
- [Migrações](https://github.com/mestredsl-eng/mestreRPG/tree/main/servidor/migrations)
- [Guia operacional](https://github.com/mestredsl-eng/mestreRPG/blob/main/docs/GUIA-OPERACAO.md)