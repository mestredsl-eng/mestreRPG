# Mestre RPG — documentação oficial

Bem-vindo à documentação oficial do **Mestre RPG**, uma plataforma de RPG hospedada no computador do responsável pela campanha. Mestres, jogadores e espectadores acessam pelo navegador; o servidor mantém os dados e sincroniza as atividades autorizadas da campanha.

> **Princípio editorial:** esta Wiki descreve somente o que está confirmado no código, nos testes e na documentação vigente. Itens planejados, protótipos e funcionalidades em evolução devem ser identificados como tais. Em caso de divergência, prevalecem o código da versão publicada e seus testes.

## Comece por aqui

- [[Visão geral|Visao-geral]] — propósito, conceitos e componentes.
- [[Instalação e primeiro acesso|Instalacao-e-primeiro-acesso]] — requisitos e inicialização.
- [[Primeira campanha e sessão|Primeira-campanha-e-sessao]] — roteiro inicial.
- [[Manual do Mestre|Manual-do-Mestre]] — administração da campanha e condução da mesa.
- [[Manual do Jogador|Manual-do-Jogador]] — personagem, ficha e participação.
- [[Manual do Espectador|Manual-do-Espectador]] — acompanhamento e limites de acesso.

## Sistemas de jogo

- [[Campanhas, participantes e convites|Campanhas-participantes-e-convites]]
- [[Personagens e fichas|Personagens-e-fichas]]
- [[Regras, atributos e testes|Regras-atributos-e-testes]]
- [[Pontos de Sangue e Poderes|Pontos-de-sangue-e-poderes]]
- [[Combate, vida e condições|Combate-vida-e-condicoes]]
- [[Experiência e progressão|Experiencia-e-progressao]]
- [[Patrimônio, inventário e equipamentos|Patrimonio-inventario-e-equipamentos]]
- [[Mesa virtual e mapas|Mesa-virtual-e-mapas]]
- [[Diário, arquivos e histórico|Diario-arquivos-e-historico]]
- [[Acervo e conteúdo|Acervo-e-conteudo]]
- [[Internet diegética|Internet-diegetica]]
- [[Internet privada e comunicação|Internet-privada-e-comunicacao]]

## Mundo e simulação da campanha

- [[Mundo, territórios e NPCs|Mundo-territorios-e-NPCs]]
- [[Relógio de mundo e ciclos|Relogio-de-mundo-e-ciclos]]
- [[Lugares, territórios e deslocamentos|Lugares-territorios-e-deslocamentos]]
- [[Empresas, trabalho e folha|Empresas-trabalho-e-folha]]
- [[Utilidades, reservas e produção|Utilidades-reservas-e-producao]]
- [[Finanças, tributos e bancos|Financas-tributos-e-bancos]]
- [[Imóveis, zoneamento e licenças|Imoveis-zoneamento-e-licencas]]
- [[Saúde, emergências e segurança|Saude-emergencias-e-seguranca]]
- [[Justiça, Estado, eleições e educação|Justica-estado-eleicoes-e-educacao]]
- [[Prisão e custódia|Prisao-e-custodia]]
- [[Transportes, veículos, corridas e fretes|Transportes-veiculos-corridas-e-fretes]]

## Operação e administração

- [[Configuração do servidor|Configuracao-do-servidor]]
- [[Backup, restauração e atualização|Backup-restauracao-e-atualizacao]]
- [[Contas, papéis e permissões|Contas-papeis-e-permissoes]]
- [[Guildas e gestão de membros|Guildas-e-gestao-de-membros]]
- [[Segurança e privacidade|Seguranca-e-privacidade]]
- [[Solução de problemas|Solucao-de-problemas]]

## Desenvolvimento e manutenção

- [[Arquitetura técnica|Arquitetura-tecnica]]
- [[Banco de dados e migrações|Banco-de-dados-e-migracoes]]
- [[API e comunicação em tempo real|API-e-comunicacao-em-tempo-real]]
- [[Testes e validação|Testes-e-validacao]]
- [[Contribuição e Pull Requests|Contribuicao-e-Pull-Requests]]
- [[Histórico de versões|Historico-de-versoes]]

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
