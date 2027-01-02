# Testes e validação

O repositório contém testes automatizados, scripts de homologação e testes de interface. Cada alteração deve ser validada no escopo adequado.

## Princípios

- Testes devem usar banco temporário ou descartável; nunca a base real de uma campanha.
- Cubra casos positivos, negativos, permissões, concorrência, replay/idempotência e regressões relevantes.
- Para mudanças de interface, verifique estados de carregamento, vazio, erro e responsividade.
- Para migrações, valide integridade do schema, upgrade e restore.
- Não considere uma suíte isolada como prova de que todo o produto está correto.

## Scripts

Consulte os scripts de `package.json` raiz e dos workspaces `servidor/` e `site/`. Existem testes focados em D10, VTT, XP, NPCs, comércio, backup, migrações, autorização e diversos fluxos de interface.

## Revisão de Pull Request

A revisão funcional deve conferir requisitos, implementação, tratamento de erros, autorização, impacto em dados existentes e cobertura de testes. CI verde não substitui revisão do comportamento.

## Fonte

[Repositório — testes e homologações](https://github.com/mestredsl-eng/mestreRPG)