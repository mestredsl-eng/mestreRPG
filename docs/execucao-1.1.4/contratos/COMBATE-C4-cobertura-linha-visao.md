# Contrato de execução — feat(combate): C4 — cobertura, linha de visão e resolução espacial

Este contrato abre a frente de trabalho da v1.1.4. **Ainda não é implementação funcional.** O agente deve auditar o código atual em `main`, reutilizar o domínio existente, acrescentar implementação e testes nesta branch e atualizar as evidências antes de retirar Draft.

Target release: v1.1.4
Refs #522, #286

## Objetivo
Fechar a camada espacial do combate C4 sem reimplementar C1/C2 nem duplicar o tabuleiro tático.

## Estado a preservar
C1: encontros/iniciativa; C2: cadeia de ataque e economia de ações; aplicação de dano usa `combate-vida.ts`; regras de imunidade à prata, armadura natural e regeneração já integradas devem ser reutilizadas e regressadas.

## Escopo desta PR
1. Auditar `combate.ts`, `combate-ataque.ts`, `combate-vida.ts` e os recursos existentes de mapa/neblina/tokens/medida.
2. Identificar o contrato exato ainda ausente de cobertura, linha de visão, obstáculos, alcance e posição válida.
3. Reutilizar a geometria e estado da mesa tática existentes quando aplicáveis; não usar mapa geográfico como substituto.
4. Integrar cobertura e linha de visão à resolução autoritativa no servidor, nunca apenas no frontend.
5. Registrar motivo da ação bloqueada/reduzida e manter HP, vitalidade, morte e auditoria no mesmo caminho transacional.
6. Homologar atacante/defensor jogador e NPC, multiplayer, turnos, replay e ações inválidas.

## Limites
Não criar segundo motor de combate, segundo mapa tático, nem cálculo de distância real a partir de mapa de campanha. Não reabrir partes de C2/C3 que já estejam completas; documentar evidência e implementar somente lacunas confirmadas.

## Aceite
Casos de cobertura parcial/total, linha livre/bloqueada, limite de alcance, terreno/obstáculo, permissões, concorrência e regressões de ataque/dano/morte; CI verde no SHA exato.

## Governança
PAI implementa; FILHO homologa independentemente; INTER audita efeitos colaterais, segurança e escopo; TG adjudica lacuna real de regra; GerExec controla CI, upgrade e integração. Merge somente após os gates obrigatórios no mesmo SHA.