# Testes e validação

O repositório contém testes automatizados, scripts de homologação e testes de interface. Cada alteração deve ser validada no escopo adequado; CI verde não substitui a revisão do comportamento.

## Princípios

- Testes devem usar banco temporário ou descartável; nunca a base real de uma campanha.
- Cubra caminhos positivos e negativos, permissões, concorrência, replay/idempotência e regressões relevantes.
- Para mudanças de interface, verifique estados de carregamento, vazio, erro e responsividade.
- Para migrações, valide integridade do schema, upgrade e restore.
- Para eventos em tempo real, valide autenticação, escopo de sala e revogação de acesso.
- Não considere uma suíte isolada como prova de que todo o produto está correto.

## Comandos de referência

No repositório:

```bash
npm run build
npm run db:check
npm run db:verify-generate
npm run test:db-migrations
```

A disponibilidade de cada script depende do `package.json` da versão consultada. O projeto também mantém testes focados em D10, VTT, XP, NPCs, comércio, backup, migrações, autorização, sockets e fluxos HTTP/SQLite. Execute a suíte específica do domínio alterado em conjunto com o build e as verificações relevantes.

## Revisão de Pull Request

1. Compare requisitos e implementação, não apenas o título da PR.
2. Inspecione os caminhos de escrita no backend e a autoridade do usuário.
3. Confira concorrência, estado inválido, entradas duplicadas e replay.
4. Verifique impacto em dados antigos e compatibilidade de migração.
5. Revise logs, eventos em tempo real, visibilidade e estados vazios/erro.
6. Faça uma leitura independente do diff depois de corrigir a CI.

## Páginas relacionadas

[Contribuição e Pull Requests](https://github.com/mestredsl-eng/mestreRPG/wiki/Contribuicao-e-Pull-Requests), [Arquitetura técnica](https://github.com/mestredsl-eng/mestreRPG/wiki/Arquitetura-tecnica), [Banco de dados e migrações](https://github.com/mestredsl-eng/mestreRPG/wiki/Banco-de-dados-e-migracoes) e [Segurança e privacidade](https://github.com/mestredsl-eng/mestreRPG/wiki/Seguranca-e-privacidade).
