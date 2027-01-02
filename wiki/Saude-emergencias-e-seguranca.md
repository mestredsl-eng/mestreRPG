# Saúde, emergências e segurança

O mundo da campanha possui domínios de atendimento e resposta a ocorrências registrados no changelog.

## Chamados de emergência

O histórico registra `emergency_calls`, com chamados despachados por NPC, resolução após ticks de mundo e rateio de custos. A categoria do chamado influencia o fluxo de atendimento.

## Saúde

O módulo de saúde registra prontuários sigilosos e agendamentos, com cobrança pelo ledger. O changelog descreve uma ponte em que chamadas médicas resolvidas geram registro clínico na mesma transação.

## Segurança pública

O domínio de ocorrências (`incidents`) registra gravidade, despacho de guarda NPC, resolução e rateio de custos. Ocorrências graves podem gerar processo judicial.

## Defesa civil

O ciclo de desastres passa por monitoramento, ativo, contido e encerrado. O histórico registra fundos de emergência, doações e verbas contábeis, além de resposta em massa gerando chamados de emergência.

## Privacidade

Prontuários, detalhes sensíveis e informações de vítimas devem respeitar o nível de acesso definido pelo sistema. A Wiki não deve incluir dados reais de campanhas.

## Agendamento e prontuário

O atendimento de saúde usa reservas de recursos (bookings) em lugares apropriados, como estabelecimentos de saúde. A camada clínica associa o agendamento ao prontuário mínimo do personagem. O Mestre ou atendente autorizado conclui o atendimento; a cobrança é registrada no ledger e pode ter como recebedor a empresa prestadora ou o erário territorial, conforme a configuração.

O prontuário é sigiloso. O titular consulta os próprios dados e o Mestre pode ter acesso administrativo; diagnóstico e informações clínicas não são projetados a outros participantes. A tela ou o histórico civil não devem ser usados para divulgar conteúdo clínico restrito.

## Emergências

Personagem presente no lugar ou Mestre pode abrir chamado de emergência. A operação busca um NPC empregado por uma empresa-operadora para despacho. A resolução acontece após ticks do relógio de mundo; o padrão documentado é três ticks, com possibilidade de configuração pela campanha. O rateio de custo é fail-soft: falta de saldo pode deixar a cobrança pendente sem abortar o avanço do relógio.

Chamados médicos resolvidos podem gerar registro clínico na mesma transação, com recuperação lazy para registros anteriores. Eventos públicos são sanitizados e não expõem descrição ou custos; detalhes ficam restritos aos envolvidos e ao Mestre.

## Diagnóstico

- Sem serviço no lugar: confira o cadastro e o tipo do estabelecimento.
- Sem atendente ou operador elegível: revise vínculo da empresa e emprego do NPC.
- Atendimento sem saldo ou conta recebedora: confira conta do paciente, empresa e erário.
- Prontuário não visível: confirme se a conta é titular do personagem ou Mestre.

Consulte [[Lugares, territórios e deslocamentos|Lugares-territorios-e-deslocamentos]], [[Empresas, trabalho e folha|Empresas-trabalho-e-folha]] e [[Finanças, tributos e bancos|Financas-tributos-e-bancos]].

## Fonte

[Changelog — emergência, saúde, segurança e defesa civil](https://github.com/mestredsl-eng/mestreRPG/blob/main/CHANGELOG.md)
