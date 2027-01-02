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

O banco SQLite guarda os dados estruturados. Arquivos de campanha ficam no diretório de arquivos. Backups e configurações operacionais ficam em diretórios separados do código. Consulte [Configuração do servidor](https://github.com/mestredsl-eng/mestreRPG/wiki/Configuracao-do-servidor) e [Backup, restauração e atualização](https://github.com/mestredsl-eng/mestreRPG/wiki/Backup-restauracao-e-atualizacao).

## Próximas leituras por tarefa

- **Instalar ou atualizar:** [Instalação e primeiro acesso](https://github.com/mestredsl-eng/mestreRPG/wiki/Instalacao-e-primeiro-acesso) e [Backup, restauração e atualização](https://github.com/mestredsl-eng/mestreRPG/wiki/Backup-restauracao-e-atualizacao).
- **Preparar a campanha:** [Primeira campanha e sessão](https://github.com/mestredsl-eng/mestreRPG/wiki/Primeira-campanha-e-sessao), [Campanhas, participantes e convites](https://github.com/mestredsl-eng/mestreRPG/wiki/Campanhas-participantes-e-convites) e [Personagens e fichas](https://github.com/mestredsl-eng/mestreRPG/wiki/Personagens-e-fichas).
- **Conduzir a mesa:** [Manual do Mestre](https://github.com/mestredsl-eng/mestreRPG/wiki/Manual-do-Mestre), [Mesa virtual e mapas](https://github.com/mestredsl-eng/mestreRPG/wiki/Mesa-virtual-e-mapas) e [Diário, arquivos e histórico](https://github.com/mestredsl-eng/mestreRPG/wiki/Diario-arquivos-e-historico).
- **Entender o mundo simulado:** [Mundo, territórios e NPCs](https://github.com/mestredsl-eng/mestreRPG/wiki/Mundo-territorios-e-NPCs), [Relógio de mundo e ciclos](https://github.com/mestredsl-eng/mestreRPG/wiki/Relogio-de-mundo-e-ciclos) e [Lugares, territórios e deslocamentos](https://github.com/mestredsl-eng/mestreRPG/wiki/Lugares-territorios-e-deslocamentos).
- **Consultar regras e economia:** [Regras, atributos e testes](https://github.com/mestredsl-eng/mestreRPG/wiki/Regras-atributos-e-testes), [Patrimônio, inventário e equipamentos](https://github.com/mestredsl-eng/mestreRPG/wiki/Patrimonio-inventario-e-equipamentos) e [Finanças, tributos e bancos](https://github.com/mestredsl-eng/mestreRPG/wiki/Financas-tributos-e-bancos).

A Wiki documenta o comportamento confirmado na versão consultada. O changelog e o código da release instalada prevalecem quando houver divergência.

## Fontes

- [README do repositório](https://github.com/mestredsl-eng/mestreRPG/blob/main/README.md)
- [Manifest raiz](https://github.com/mestredsl-eng/mestreRPG/blob/main/package.json)