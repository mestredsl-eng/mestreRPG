# Justiça, Estado, eleições e educação

O changelog da versão 1.1.3 registra os domínios institucionais abaixo. A disponibilidade e a autoridade para cada operação dependem do papel da campanha, da janela temporal e das regras do domínio.

## Justiça

O domínio de processos (`legal_cases`) registra partes, tipificação, audiência e decisão. Ocorrências graves de segurança podem abrir um caso automaticamente. A tramitação usa o relógio de mundo; não presuma prazos ou consequências que não estejam definidos no registro e nas regras da campanha.

## Estado e mandatos

Órgãos públicos podem ter mandatos com início e fim em tempo de mundo. A vigência do mandato é revalidada dentro da transação antes de permitir mutações dependentes da competência. O histórico também registra proposições e votações legislativas, diário oficial com publicações/arquivamento e snapshots de contas públicas.

## Eleições

O Mestre convoca eleições para um território, define título, tipo, janela temporal e candidatos elegíveis. Durante a votação, o eleitor é um personagem ligado a uma conta ativa. Cédulas individuais são secretas: a leitura pública expõe candidatos e status, não a escolha de cada eleitor. A apuração acontece após o fim da janela; o Mestre pode encerrar manualmente quando necessário.

## Educação e certificados

O Mestre cadastra cursos com título, disciplina, nível, duração em horas de mundo, custo opcional e, quando aplicável, lugar. Jogador pode matricular o próprio personagem; a cobrança ocorre na mesma operação e uma matrícula ativa duplicada é bloqueada. A conclusão é processada pelo relógio de mundo e pode gerar certificado consultável por código. Evasão encerra a matrícula e não gera reembolso nesta versão.

## Cuidados antes de operar

Confira janela temporal, território, candidato, personagem, saldo e lugar. Se uma matrícula for recusada, verifique conta pagadora, recebedor do curso e se já existe matrícula ativa. Dados de votos, processos e eventos restritos não devem ser divulgados em páginas ou mensagens públicas.

Consulte [Relógio de mundo e ciclos](https://github.com/mestredsl-eng/mestreRPG/wiki/Relogio-de-mundo-e-ciclos), [Finanças, tributos e bancos](https://github.com/mestredsl-eng/mestreRPG/wiki/Financas-tributos-e-bancos) e [Saúde, emergências e segurança](https://github.com/mestredsl-eng/mestreRPG/wiki/Saude-emergencias-e-seguranca).

## Fonte

[Changelog — justiça, Estado, eleições e educação](https://github.com/mestredsl-eng/mestreRPG/blob/main/CHANGELOG.md)
