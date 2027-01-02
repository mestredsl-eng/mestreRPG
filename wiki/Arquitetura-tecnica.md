# Arquitetura técnica

O projeto é um monorepo npm com frontend e backend em TypeScript.

## Componentes

| Caminho | Responsabilidade |
|---|---|
| `servidor/` | API Node.js/Express, sockets, banco e migrações |
| `site/` | Interface React e Vite |
| `banco/` | Banco SQLite local, não versionado |
| `arquivos/` | Arquivos físicos das campanhas, não versionados |
| `backups/` | Cópias de segurança locais |
| `configuracao/` | Configurações locais do servidor |

## Tecnologias

- Node.js e TypeScript.
- Express para HTTP.
- Socket.IO para eventos em tempo real.
- SQLite e Drizzle ORM para persistência.
- React, Vite e TypeScript no frontend.

## Fluxo de produção

O frontend é compilado para `site/dist`. Em produção, o backend serve a SPA junto da API e do Socket.IO. No desenvolvimento, Vite serve o frontend separadamente e encaminha API e sockets ao backend.

## Princípios de arquitetura

- Backend é a autoridade para autenticação, permissões e mutações.
- Dados persistentes ficam separados do código.
- Alterações de schema são registradas por migrações.
- Eventos em tempo real devem respeitar o escopo de campanha e destinatários autorizados.

## Limites entre camadas

A interface React orienta o usuário e apresenta estados de carregamento, vazio e erro. Ela não é a autoridade de dados: mutações passam pelas rotas Express, que revalidam conta, campanha, membership, papel e regra de negócio antes de persistir.

O backend combina operações em transações quando mais de um registro precisa permanecer coerente, como ledger financeiro e estado de domínio. Socket.IO notifica participantes autorizados sobre alterações; a leitura detalhada continua sujeita à API e às permissões no momento da consulta.

## Pastas relevantes para manutenção

- `site/src/paginas/`: telas de campanha, personagens, patrimônio, Internet, território e mesa.
- `servidor/src/routes/`: endpoints organizados por domínio (campanhas, personagens, patrimônio, trabalho, imóveis, bancos, saúde, segurança e outros).
- `servidor/src/lib/`: regras compartilhadas, autorização, ledger, relógio e persistência.
- `servidor/migrations/`: alterações versionadas do schema SQLite.
- `wiki/`: fonte dos artigos destinados à Wiki do GitHub.

## Ao alterar um domínio

Localize a tela, a rota, as regras compartilhadas, a migração e os testes do fluxo. Verifique tanto o caminho permitido quanto recusas de autorização, repetição de requisição, concorrência, restauração e eventos em tempo real. Consulte [API e comunicação em tempo real](https://github.com/mestredsl-eng/mestreRPG/wiki/API-e-comunicacao-em-tempo-real), [Banco de dados e migrações](https://github.com/mestredsl-eng/mestreRPG/wiki/Banco-de-dados-e-migracoes) e [Testes e validação](https://github.com/mestredsl-eng/mestreRPG/wiki/Testes-e-validacao).

## Fonte

[README](https://github.com/mestredsl-eng/mestreRPG/blob/main/README.md)