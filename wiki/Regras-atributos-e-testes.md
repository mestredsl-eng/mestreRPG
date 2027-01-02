# Regras, atributos e testes

As regras pertencem à campanha e podem ser personalizadas pelo Mestre. O sistema oferece um motor de regras configurável e biblioteca inicial de elementos, mas o conjunto de regras efetivo depende da configuração carregada na campanha.

## Configuração

Revise a aba **Regras** antes de iniciar uma campanha. Ela pode controlar parâmetros como HP, vitalidade, moedas, custos e elementos de progressão, de acordo com os recursos configurados.

## Testes

A Mesa oferece rolagens de dados e testes de habilidade. O projeto documenta testes D10 com cálculo de sucessos/falhas no servidor, além de outros dados e rolagens.

## Autoridade do servidor

Resultados que alteram estado do jogo devem ser validados no backend. Não trate cálculos exibidos apenas pela interface como prova de que uma mutação foi aceita.

## Limite desta página

Esta página explica a estrutura geral. Fórmulas, dificuldade, cancelamentos e convenções específicas devem ser descritos em páginas próprias somente após conferir a implementação e as regras ativas da campanha. A Wiki não inventará regras de RPG genéricas como se fossem padrão do Mestre RPG.

## Onde configurar

Na área **Regras**, as abas disponíveis incluem **Biblioteca**, **Pontuação**, **Sangue**, **Validação de fichas** e **Acervo**. Na configuração da campanha, os blocos incluem reservas de pontos, custos progressivos, poderes e defeitos, HP, vitalidade, conversão de ferimentos, dados D10, VTT, transferências entre reservas e permissões de patrimônio.

### Preparação recomendada

1. Revise a biblioteca inicial ou carregue seus elementos.
2. Confira categorias, chaves, disponibilidade e custos antes de usar elementos em fichas.
3. Ajuste parâmetros de pontuação e reservas conforme as regras da campanha.
4. Defina HP, vitalidade e limiares de conversão antes da sessão.
5. Confira permissões de patrimônio e visibilidade.
6. Use **Validação de fichas** para verificar personagens com a configuração atual antes de iniciar a campanha.

### Teste e resultado

A Mesa permite rolagens de dados e testes de habilidade. O projeto documenta testes D10 calculados no servidor; não trate o valor mostrado apenas pelo navegador como autoridade para mutar o estado. As fórmulas, dificuldades, cancelamentos e efeitos exatos dependem da regra configurada pela campanha. Não use uma fórmula genérica como substituta da configuração oficial.

Para as consequências em ficha, consulte [Combate, vida e condições](https://github.com/mestredsl-eng/mestreRPG/wiki/Combate-vida-e-condicoes). Para elementos reutilizáveis, consulte [Acervo e conteúdo](https://github.com/mestredsl-eng/mestreRPG/wiki/Acervo-e-conteudo).

## Fontes

- [README](https://github.com/mestredsl-eng/mestreRPG/blob/main/README.md)
- [Convenção D10 no frontend](https://github.com/mestredsl-eng/mestreRPG/blob/main/site/src/convencaoD10.ts)