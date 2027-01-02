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

O banco SQLite guarda os dados estruturados. Arquivos de campanha ficam no diretório de arquivos. Backups e configurações operacionais ficam em diretórios separados do código. Consulte [[Configuracao-do-servidor|Configuração do servidor]] e [[Backup-restauracao-e-atualizacao|Backup, restauração e atualização]].

## Próximas leituras por tarefa

- **Instalar ou atualizar:** [[Instalacao-e-primeiro-acesso|Instalação e primeiro acesso]] e [[Backup-restauracao-e-atualizacao|Backup, restauração e atualização]].
- **Preparar a campanha:** [[Primeira-campanha-e-sessao|Primeira campanha e sessão]], [[Campanhas-participantes-e-convites|Campanhas, participantes e convites]] e [[Personagens-e-fichas|Personagens e fichas]].
- **Conduzir a mesa:** [[Manual-do-Mestre|Manual do Mestre]], [[Mesa-virtual-e-mapas|Mesa virtual e mapas]] e [[Diario-arquivos-e-historico|Diário, arquivos e histórico]].
- **Entender o mundo simulado:** [[Mundo-territorios-e-NPCs|Mundo, territórios e NPCs]], [[Relogio-de-mundo-e-ciclos|Relógio de mundo e ciclos]] e [[Lugares-territorios-e-deslocamentos|Lugares, territórios e deslocamentos]].
- **Consultar regras e economia:** [[Regras-atributos-e-testes|Regras, atributos e testes]], [[Patrimonio-inventario-e-equipamentos|Patrimônio, inventário e equipamentos]] e [[Financas-tributos-e-bancos|Finanças, tributos e bancos]].

A Wiki documenta o comportamento confirmado na versão consultada. O changelog e o código da release instalada prevalecem quando houver divergência.

## Fontes

- [README do repositório](https://github.com/mestredsl-eng/mestreRPG/blob/main/README.md)
- [Manifest raiz](https://github.com/mestredsl-eng/mestreRPG/blob/main/package.json)