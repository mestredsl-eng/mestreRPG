# Contrato de execução — feat(especies): sigilo sobrenatural, Máscara e conhecimento legítimo

Este contrato abre a frente de trabalho da v1.1.4. **Ainda não é implementação funcional.** O agente deve auditar o código atual em `main`, reutilizar o domínio existente, acrescentar implementação e testes nesta branch e atualizar as evidências antes de retirar Draft.

Target release: v1.1.4
Refs #522, #286

## Objetivo
Consolidar regras de conhecimento e comportamento de Vampiros e Lobisomens sem onisciência e sem revelar a espécie por consultas ou projeções indevidas.

## Reuso obrigatório
Projeções de NPC/mapa (#543/#549), visibilidade de ficha/NPC, timeline/memória, Internet diegética, eventos existentes e regras de espécie já persistidas.

## Escopo desta PR
1. Definir e persistir evidência de que um personagem/NPC descobriu legitimamente a espécie sobrenatural de outro.
2. Garantir que natureza sobrenatural não apareça em listas, notícias, diretório, mapa ou memória de observador sem conhecimento autorizado.
3. Para Vampiros, registrar violação pública da Máscara e permitir comunicação a quem tomou conhecimento; a consequência depende de deliberação coletiva, nunca caça/eliminações automáticas.
4. Para Lobisomens, preservar sigilo da própria natureza; hostilidade/caça a Vampiros somente quando a espécie for legitimamente identificada.
5. Não atacar humanos sem motivo forte, autodefesa ou defesa de terceiros; não permitir transformação de outras espécies em Lobisomem nem reprodução fora da regra aprovada.
6. Reutilizar as regras já integradas de armadura natural 1D20, regeneração 1D4/h e +1 em testes; esta PR não duplica seus cálculos.

## Aceite
Testes com dois observadores em conhecimentos diferentes; nenhum vazamento em endpoint/evento; publicação pública não gera onisciência global; violação da Máscara notifica os conhecedores elegíveis e não executa sentença automática; comportamento de Lobisomem respeita identificação e justificativa.

## Governança
PAI implementa; FILHO homologa independentemente; INTER audita efeitos colaterais, segurança e escopo; TG adjudica lacuna real de regra; GerExec controla CI, upgrade e integração. Merge somente após os gates obrigatórios no mesmo SHA.