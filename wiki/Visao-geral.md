# Visão geral

O Mestre RPG é uma plataforma para criar campanhas online, personalizar fichas e regras e conduzir uma mesa sincronizada em tempo real. O servidor é hospedado pelo responsável pela instalação; os participantes usam um navegador, sem instalar um cliente dedicado.

## Componentes

- **Frontend:** React + TypeScript + Vite.
- **Backend:** Node.js + TypeScript + Express.
- **Tempo real:** Socket.IO.
- **Persistência:** SQLite, acessado por Drizzle ORM e migrações.
- **Organização do código:** monorepo npm com `servidor/` e `site/`.

## Conceitos importantes

- **Conta:** identidade de acesso à instalação.
- **Guilda:** agrupamento administrativo de membros e campanhas.
- **Campanha:** espaço de jogo com participantes, personagens, regras e dados próprios.
- **Membership:** vínculo de uma conta a uma campanha e seu papel nela.
- **Personagem:** entidade de jogo vinculada à campanha e controlada conforme as permissões.
- **Mestre, jogador e espectador:** papéis do escopo da campanha; não são equivalentes a ADMIN ou GM de guilda.

## Como os dados ficam organizados

O banco SQLite guarda os dados estruturados. Arquivos de campanha ficam no diretório de arquivos. Backups e configurações operacionais ficam em diretórios separados do código. Consulte [[Configuração do servidor|Configuracao-do-servidor]] e [[Backup, restauração e atualização|Backup-restauracao-e-atualizacao]].

## Fontes

- [README do repositório](https://github.com/mestredsl-eng/mestreRPG/blob/main/README.md)
- [Manifest raiz](https://github.com/mestredsl-eng/mestreRPG/blob/main/package.json)