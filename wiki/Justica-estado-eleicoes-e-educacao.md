# Justiça, Estado, eleições e educação

O changelog registra sistemas institucionais que podem operar no tempo de mundo da campanha.

## Justiça

O domínio de processos (`legal_cases`) registra partes, tipificação, audiência e decisão. O histórico descreve geração automática de caso para ocorrências de gravidade grave em determinados fluxos.

## Estado e transparência

O histórico registra proposições e votações legislativas, diário oficial com publicações e arquivamento e snapshots de contas públicas.

## Eleições

O módulo eleitoral registra candidaturas e votação secreta por personagem, com apuração no encerramento temporal definido e registro no diário oficial.

## Educação

O domínio educacional registra cursos, matrículas e certificados. Cursos podem ser pagos ou gratuitos; conclusão é processada por tempo de mundo. O histórico também contempla evasão e rematrícula.

## Limites

As regras concretas de elegibilidade, calendário, autoridade, quórum, efeitos de decisões e conteúdo curricular pertencem à configuração e à implementação da versão. Não devem ser inferidas apenas pelo nome do módulo.

## Justiça e processos

O sistema registra processos legais com partes, tipificação, audiências e decisões vinculadas ao relógio de mundo. Ocorrências graves de segurança podem abrir um caso automaticamente. O processo e seus eventos devem respeitar as classes de visibilidade do domínio; informações restritas não devem ser copiadas para comunicados públicos.

## Estado e eleições

Órgãos públicos podem ter mandatos com início e fim no tempo de mundo. A gestão temporal revalida a vigência do mandato dentro da transação antes de permitir mutações relacionadas à competência.

O Mestre convoca eleições para um território, define título, tipo, janela temporal e candidatos elegíveis. Durante a votação, o eleitor é um personagem vinculado à conta ativa. Cédulas individuais são secretas: a leitura pública expõe candidatos e status, não a escolha de cada eleitor. A apuração acontece após o fim da janela de votação; o Mestre pode encerrar manualmente quando necessário.

## Educação e certificados

O Mestre cadastra cursos com título, disciplina, nível, duração em horas de mundo, custo opcional e, quando aplicável, lugar. Jogador pode matricular o próprio personagem; a cobrança ocorre na mesma operação e uma matrícula ativa duplicada é bloqueada. A conclusão é processada pelo relógio de mundo e pode gerar certificado consultável por código. Evasão encerra a matrícula e não gera reembolso nesta versão.

## Cuidados

Antes de votar ou matricular, confira janela temporal, território, candidato, personagem, saldo e lugar. Se uma matrícula for recusada, verifique conta pagadora, recebedor do curso e se já existe matrícula ativa. Consulte [[Relógio de mundo e ciclos|Relogio-de-mundo-e-ciclos]], [[Finanças, tributos e bancos|Financas-tributos-e-bancos]] e [[Saúde, emergências e segurança|Saude-emergencias-e-seguranca]].

## Fonte

[Changelog — justiça, Estado, eleições e educação](https://github.com/mestredsl-eng/mestreRPG/blob/main/CHANGELOG.md)
