# Contrato — N-WOLF-1: bônus de testes e restrições de natureza dos Lobisomens

Target release: v1.1.4  
Refs #522, #286, #538, #556, #558

## Escopo já entregue — não duplicar
A armadura natural de Lobisomem 1D20 está no caminho C3 de combate; a regeneração natural 1D4 por hora está implementada em #538 e integrada. Esta PR não altera esses valores nem cria outro cálculo.

## Lacunas a resolver
- A regra de reprodução entre dois genitores Lobisomens permanece sem implementação porque a auditoria não encontrou um fluxo canônico de nascimento/parentesco.
- Não inventar gravidez, herança ou uma tabela genealógica paralela. A ausência de um fluxo de nascimento fica registrada como dependência de regra/domínio, para adjudicação antes de qualquer nova estrutura.

## Reuso obrigatório
Ficha/natureza existente, validação de criação e edição, geração de NPC, regras D10 e resolvedor de testes, vínculos familiares/parentesco já existentes, ciclo de vida e auditoria.

## Escopo
1. Aplicar +1 exatamente uma vez no resultado/etapa canônica de cada teste elegível de Lobisomem, para personagem e NPC, sem duplicar bônus quando o mesmo teste passa por mais de um serviço.
2. Restringir o bônus a testes; não somar automaticamente em dano, HP, regeneração, armadura natural, economia ou valores que não sejam testes do ruleset.
3. Aplicar a restrição de transformação: nenhum Humano, Meta-humano ou Vampiro pode ser convertido em Lobisomem por fluxo de transformação.
4. Quando houver fluxo de nascimento/reprodução, validar que ambos os genitores elegíveis sejam Lobisomens; recusar combinações incompatíveis no servidor.
5. Preservar registros históricos e falhar fechado quando parentesco/natureza não puderem ser comprovados; não criar sistema reprodutivo paralelo.

## Limites
Não duplicar armadura 1D20 ou regeneração 1D4/h. Não inventar regras de gravidez, duração, fertilidade, herança de atributos ou exceções não aprovadas. Se não existir fluxo canônico de nascimento, entregar a auditoria e os gates de espécie necessários, sem inventar uma mecânica de nascimento.

## Aceite
- Matriz de testes de todas as espécies: somente categoria L recebe +1, em teste simples, oposto, combate e testes de NPC aplicáveis.
- Prova de que o bônus entra uma vez e não modifica dano/HP/proteção.
- Testes negativos de transformação de outras espécies e de genitores incompatíveis nos fluxos existentes.
- Compatibilidade de fichas legadas, importação, snapshot/restore e isolamento entre campanhas.
- Build, regressões D10/combate/NPC e CI verdes; homologação FILHO/INTER/TG.

## Implementação publicada nesta branch
- `servidor/src/lib/mortes.ts`: `bonusTestesLobisomem` usa `categoriaEspecieMorte`, portanto só reconhece Lobisomem quando a natureza é resolvida pela configuração oficial da campanha.
- `servidor/src/sockets/mesa.ts`: aplica +1 uma única vez ao pool positivo no pedido de teste, tanto com campo da ficha quanto em desafio manual do Mestre. Estrutura/regras ausentes ou não resolvidas resultam em bônus 0; nenhum metadado de espécie é anexado ao evento.
- `servidor/src/lib/combate-ataque.ts`: aplica o mesmo bônus às etapas de ataque do Lobisomem e à Esquiva do defensor Lobisomem. Dano, HP, armadura natural e regeneração não recebem esse bônus.
- `servidor/src/routes/personagens.ts`: o validador comum compara a natureza persistida com a nova; edição de ficha não pode mudar Humano, Meta-humano, Vampiro ou natureza não comprovada para categoria L. Criação inicial como Lobisomem continua permitida; fichas já L continuam editáveis. A regra vale para jogador e NPC pelo mesmo PATCH.
- `servidor/testes/combate-ataque.test.ts`: testes de +1 no ataque e esquiva, ausência de bônus para Humano, falha fechada quando Sangue/natureza oficial não está habilitado e ausência de alteração da quantidade de dados de dano.
- `teste-522-poder-natureza.mjs`: cobre tentativas de transformação em Lobisomem a partir de Humano, Meta-humano, Vampiro e NPC; nascimento/criação como Lobisomem e edição posterior de Lobisomem existente.

## Auditoria de nascimento e parentesco
A busca na árvore atual encontrou cadastro civil com data de nascimento, mas não encontrou entidade, vínculo ou endpoint canônico que associe personagens a mãe/pai/genitores ou crie uma personagem por nascimento. Não existe base suficiente para validar reprodução sem inventar domínio. Essa parte permanece fora da implementação desta PR até uma decisão explícita de produto e fonte de regras.

## Preservação de importação/restauração
Importação/substituição de pacote e snapshot são mecanismos de restauração do estado histórico, não um endpoint de transformação. Eles permanecem preservados; a nova barreira atua no fluxo normal de edição da ficha. Não foi criado um mecanismo paralelo para editar espécie via importação.

Estado atual: +1 e bloqueio da transformação via edição implementados nesta branch; nascimento/reprodução não implementados por ausência de fluxo canônico. CI e homologação desta branch ainda precisam concluir no SHA final.