# Contrato de execução — feat(vampiros): gerações, caixão pessoal e morte definitiva por linhagem

Este contrato abre a frente de trabalho da v1.1.4. **Ainda não é implementação funcional.** O agente deve auditar o código atual em `main`, reutilizar o domínio existente, acrescentar implementação e testes nesta branch e atualizar as evidências antes de retirar Draft.

Target release: v1.1.4
Refs #522, #286

## Objetivo
Implementar o ciclo de vida vampírico aprovado: gerações, caixão pessoal, morte definitiva e propagação pela linhagem.

## Reuso obrigatório
Fichas/espécie existentes, `__morte` e `avaliarMorte` em `morte.ts`, ocorrências `death_occurrences`, caminho canônico de HP/dano `combate-vida.ts`, inventário/Acervo e auditoria.

## Escopo desta PR
1. Auditar como espécie, criador/progenitor, geração e propriedade de objetos já são representados.
2. Registrar a relação progenitor→descendente e a geração: Cain é 1ª; cada descendente fica uma geração acima de seu criador.
3. Determinar a posse/vínculo do caixão pessoal usando inventário/itens canônicos; sem caixão paralelo.
4. Fazer a morte definitiva depender de HP 0 e destruição do caixão, em qualquer ordem. HP 0 com caixão intacto permite retorno na noite seguinte.
5. Na morte definitiva do progenitor, encerrar a linhagem descendente em cascata, com ocorrência idempotente por personagem.
6. Preservar história, atribuição de morte e trilha de auditoria.

## Limites
Não inventar modificadores numéricos para gerações superiores; a diferença de poder é qualitativa até decisão formal. Não matar linhagem só porque o HP chegou a zero. Não usar morte automática por violação da Máscara.

## Aceite
Testes em ordem HP→caixão e caixão→HP; caixão de terceiro não satisfaz requisito; retry não duplica morte; cascata encerra apenas descendentes da linhagem; backup/snapshot/restore mantém vínculos e histórico.

## Governança
PAI implementa; FILHO homologa independentemente; INTER audita efeitos colaterais, segurança e escopo; TG adjudica lacuna real de regra; GerExec controla CI, upgrade e integração. Merge somente após os gates obrigatórios no mesmo SHA.