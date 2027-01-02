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

## Fonte

[README](https://github.com/mestredsl-eng/mestreRPG/blob/main/README.md)