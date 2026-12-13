# Contrato — EXP-2: seleção de alvos, vigilância e tentativa de captura

Target release: v1.1.4  
Refs #522, #286, #554, #561

## Objetivo
Permitir que uma célula clandestina identifique possíveis alvos, planeje vigilância e tente capturar um personagem somente com conhecimento, recursos, acesso e deslocamento plausíveis. A vítima mantém agência e pode perceber, resistir, fugir, pedir ajuda ou investigar.

## Reuso obrigatório
EXP-1, SOC-1, NPC simulation, percepção #543, memória, pistas #555, rotas NAV, veículos/propriedade, combate/vida e POL existente.

## Escopo
1. Selecionar alvo por pistas/evidências que a célula realmente possui; espécie não conhecida não pode ser inferida por API ou onisciência.
2. Registrar hipótese, fonte, confiança e incerteza, diferenciando suspeita de identificação confirmada.
3. Executar vigilância e aproximação com recursos, local, tempo e caminhos válidos; sem teleporte nem posicionamento mágico.
4. Qualquer tentativa de abordagem/captura passa pelos sistemas canônicos de ação, testes e combate, com possibilidade de falha.
5. Preservar respostas da vítima: perceber, resistir, fugir, esconder-se, chamar ajuda, registrar pista ou escapar.
6. Registrar tentativa, testemunhas, evidências, custos, ferimentos e consequências de modo auditável.
7. Evitar repetição/farm de tentativas sem custo; pausar se recursos, acesso ou conhecimento deixarem de existir.

## Limites
Não tornar sequestro inevitável nem remover controle do jogador; não inventar resultados de perícia, dano ou contenção; não agir contra pessoa sem pista/justificativa; sem manual de procedimento real.

## Aceite
- Tentativa só ocorre com alvo/fonte/recursos/rota válidos.
- Vítima pode frustrar, escapar ou pedir socorro.
- Sigilo e alcance respeitados; tentativa deixa evidência auditável.
- Testes de rota bloqueada, conhecimento falso, defesa, interrupção, replay e restore.

Dependências: EXP-1, NAV (#554/#561) e fluxos de combate/vida atuais. Estado inicial: contrato, sem captura autônoma.