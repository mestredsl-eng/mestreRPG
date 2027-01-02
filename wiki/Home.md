# Mestre RPG — documentação oficial

Bem-vindo à documentação oficial do **Mestre RPG**, uma plataforma de RPG hospedada no computador do responsável pela campanha. Mestres, jogadores e espectadores acessam pelo navegador; o servidor mantém os dados e sincroniza as atividades autorizadas da campanha.

> **Princípio editorial:** esta Wiki descreve somente o que está confirmado no código, nos testes e na documentação vigente. Itens planejados, protótipos e funcionalidades em evolução devem ser identificados como tais. Em caso de divergência, prevalecem o código da versão publicada e seus testes.

## Comece por aqui

- [[Visao-geral|Visão geral]] — propósito, conceitos e componentes.
- [[Instalacao-e-primeiro-acesso|Instalação e primeiro acesso]] — requisitos e inicialização.
- [[Primeira-campanha-e-sessao|Primeira campanha e sessão]] — roteiro inicial.
- [[Manual-do-Mestre|Manual do Mestre]] — administração da campanha e condução da mesa.
- [[Manual-do-Jogador|Manual do Jogador]] — personagem, ficha e participação.
- [[Manual-do-Espectador|Manual do Espectador]] — acompanhamento e limites de acesso.

## Sistemas de jogo

- [[Campanhas-participantes-e-convites|Campanhas, participantes e convites]]
- [[Personagens-e-fichas|Personagens e fichas]]
- [[Regras-atributos-e-testes|Regras, atributos e testes]]
- [[Pontos-de-sangue-e-poderes|Pontos de Sangue e Poderes]]
- [[Combate-vida-e-condicoes|Combate, vida e condições]]
- [[Experiencia-e-progressao|Experiência e progressão]]
- [[Patrimonio-inventario-e-equipamentos|Patrimônio, inventário e equipamentos]]
- [[Mesa-virtual-e-mapas|Mesa virtual e mapas]]
- [[Diario-arquivos-e-historico|Diário, arquivos e histórico]]
- [[Acervo-e-conteudo|Acervo e conteúdo]]
- [[Internet-diegetica|Internet diegética]]
- [[Internet-privada-e-comunicacao|Internet privada e comunicação]]

## Mundo e simulação da campanha

- [[Mundo-territorios-e-NPCs|Mundo, territórios e NPCs]]
- [[Relogio-de-mundo-e-ciclos|Relógio de mundo e ciclos]]
- [[Lugares-territorios-e-deslocamentos|Lugares, territórios e deslocamentos]]
- [[Empresas-trabalho-e-folha|Empresas, trabalho e folha]]
- [[Utilidades-reservas-e-producao|Utilidades, reservas e produção]]
- [[Financas-tributos-e-bancos|Finanças, tributos e bancos]]
- [[Imoveis-zoneamento-e-licencas|Imóveis, zoneamento e licenças]]
- [[Saude-emergencias-e-seguranca|Saúde, emergências e segurança]]
- [[Justica-estado-eleicoes-e-educacao|Justiça, Estado, eleições e educação]]
- [[Prisao-e-custodia|Prisão e custódia]]
- [[Transportes-veiculos-corridas-e-fretes|Transportes, veículos, corridas e fretes]]

## Operação e administração

- [[Configuracao-do-servidor|Configuração do servidor]]
- [[Backup-restauracao-e-atualizacao|Backup, restauração e atualização]]
- [[Contas-papeis-e-permissoes|Contas, papéis e permissões]]
- [[Guildas-e-gestao-de-membros|Guildas e gestão de membros]]
- [[Seguranca-e-privacidade|Segurança e privacidade]]
- [[Solucao-de-problemas|Solução de problemas]]

## Desenvolvimento e manutenção

- [[Arquitetura-tecnica|Arquitetura técnica]]
- [[Banco-de-dados-e-migracoes|Banco de dados e migrações]]
- [[API-e-comunicacao-em-tempo-real|API e comunicação em tempo real]]
- [[Testes-e-validacao|Testes e validação]]
- [[Contribuicao-e-Pull-Requests|Contribuição e Pull Requests]]
- [[Historico-de-versoes|Histórico de versões]]

## Estados usados nesta documentação

| Estado | Interpretação |
|---|---|
| **Implementado** | Há comportamento no código e documentação/testes que o sustentam. |
| **Parcial ou experimental** | Existe implementação, mas o escopo é limitado, depende de configuração ou requer validação adicional. |
| **Em desenvolvimento** | Está sendo construído ou integrado; não deve ser anunciado como disponível. |
| **Planejado** | É uma intenção; não constitui promessa de entrega. |

## Observação de versão

O fluxo de trabalho do projeto está voltado à versão **1.1.4**, mas os manifests consultados na branch principal ainda declaram **1.1.3**. Portanto, esta Wiki não deve anunciar a 1.1.4 como lançamento publicado até que o versionamento e o processo oficial de release sejam atualizados.

## Como esta Wiki é mantida

As páginas-fonte ficam na pasta wiki do repositório principal. Alterações incorporadas em main são sincronizadas com a Wiki pelo workflow **Publish GitHub Wiki**. Para editar ou acrescentar artigos, faça a alteração na pasta-fonte e abra uma Pull Request; evite manter versões divergentes editando diretamente a Wiki.

## Fontes oficiais

- [Repositório](https://github.com/mestredsl-eng/mestreRPG)
- [README](https://github.com/mestredsl-eng/mestreRPG/blob/main/README.md)
- [Guia operacional](https://github.com/mestredsl-eng/mestreRPG/blob/main/docs/GUIA-OPERACAO.md)
- [Primeira partida](https://github.com/mestredsl-eng/mestreRPG/blob/main/docs/PRIMEIRA-PARTIDA.md)
- [Hierarquia de contas](https://github.com/mestredsl-eng/mestreRPG/blob/main/docs/hierarquia-contas.md)
- [Changelog](https://github.com/mestredsl-eng/mestreRPG/blob/main/CHANGELOG.md)
