# Contrato — EXP-3: efeitos, resgate, vazamento e descoberta de experimentos

Target release: v1.1.4  
Refs #522, #286

## Objetivo
Persistir consequências narrativas e mecânicas autorizadas de experimentos secretos, permitindo resgate, sequelas, descoberta e investigação sem criar um segundo sistema de saúde.

## Reuso obrigatório
EXP-1/EXP-2, bookings.dados.saude/C-V1, fichas e efeitos já existentes, NPC memory, pistas/ocorrências, Internet diegética, POL, sigilo #558 e auditoria.

## Auditoria de saúde — 2026-12-15

- Não existe tabela `health_records` no schema atual. C-V1 guarda o prontuário em `bookings.dados.saude`, com diagnóstico, tratamento, status, custo e instante diegético de conclusão.
- A rota `/prontuario/:characterId` lê os bookings do personagem; o acesso é Mestre ou titular, e dados clínicos não são projetados a terceiros. Atendimentos de emergência podem ser materializados de forma idempotente no mesmo domínio.
- `GET /health` é somente healthcheck operacional do servidor (banco, arquivos, disco e backup), não prontuário médico.
- O C-V1 existente cobre atendimento de saúde e prontuário básico; não define experimento clandestino, captura, sequelas específicas ou efeitos mecânicos novos.

**Conclusão:** corrigido o nome do reuso para `bookings.dados.saude/C-V1`. Não criar tabela/prontuário paralelo. Resultados clínicos devem usar esse fluxo e só alterar ficha/vida quando existir regra oficial e autorização explícita do Mestre.

## Escopo
1. Auditar os registros e efeitos de saúde atuais; somente estender o modelo quando a lacuna for demonstrada.
2. Registrar procedimentos fictícios como eventos de campanha e resultados autorizados pelo Mestre, com autoria, alvo, horário, local e fonte.
3. Aplicar somente efeitos/sequelas que tenham regra oficial do projeto; qualquer capacidade, dano ou alteração sem regra fica pendente de decisão, não inventada.
4. Permitir resgate, fuga e recuperação pelos sistemas de ação/vida existentes; não tornar a vítima passiva.
5. Vazamento/descoberta depende de testemunha, evidência ou investigação legítima; compartilhar informação somente com observadores elegíveis.
6. Integrar suspeita/denúncia/resposta policial aos fluxos POL sem classificar automaticamente o relato como fato.

## Limites
Não criar prontuário, HP, condição, inventário ou medicina paralelos; não descrever procedimentos reais executáveis; não aplicar sequelas sem regra e autorização; não revelar a instalação automaticamente.

## Aceite
- Histórico permanece íntegro e isolado por campanha.
- Efeitos usam `bookings.dados.saude`/C-V1 e os fluxos existentes de ficha/vida; são auditáveis.
- Vítima pode resistir, fugir ou ser resgatada.
- Descoberta ocorre por evidência; notícia e memória respeitam o conhecimento de cada personagem.
- Testes de privacidade, efeitos oficiais, replay, restore e integração POL.

Dependências: EXP-1, EXP-2 e POL; estado inicial somente contrato.