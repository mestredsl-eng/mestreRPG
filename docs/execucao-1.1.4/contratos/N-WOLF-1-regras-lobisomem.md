# Contrato — N-WOLF-1: bônus de testes e restrições de natureza dos Lobisomens

Target release: v1.1.4  
Refs #522, #286, #538, #556, #558

## Escopo já entregue — não duplicar
A armadura natural de Lobisomem 1D20 está no caminho C3 de combate; a regeneração natural 1D4 por hora está implementada em #538 e integrada. Esta PR não altera esses valores nem cria outro cálculo.

## Lacunas a resolver
- O +1 em todos os testes de Lobisomem aprovado pelo Dono não foi localizado no resolvedor canônico atual.
- As regras de espécie exigem que Lobisomens nasçam Lobisomens, sem transformação de outras espécies, e que a reprodução válida seja somente entre Lobisomens; a implementação deve auditar os fluxos atuais antes de definir o ponto de enforcement.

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

Estado inicial: contrato; não contém implementação da regra +1.