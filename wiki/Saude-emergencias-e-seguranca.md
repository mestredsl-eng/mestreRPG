# Saúde, emergências e segurança

O mundo da campanha inclui atendimento de saúde, chamados de emergência, ocorrências de segurança e defesa civil. Os eventos e detalhes de cada domínio respeitam níveis de visibilidade próprios.

## Saúde, agendamento e prontuário

O atendimento usa reservas de recursos (`bookings`) em lugares apropriados, como estabelecimentos de saúde. A camada clínica associa o agendamento ao prontuário mínimo do personagem. O Mestre ou atendente autorizado conclui o atendimento; a cobrança é registrada no ledger e pode ter como recebedor a empresa prestadora ou o erário territorial, conforme a configuração.

O prontuário é sigiloso. O titular consulta os próprios dados e o Mestre pode ter acesso administrativo; diagnóstico e informações clínicas não são projetados a outros participantes. Chamadas médicas resolvidas podem gerar registro clínico na mesma transação, com recuperação lazy para registros anteriores.

## Chamados de emergência

Personagem presente no lugar ou Mestre pode abrir chamado. A operação busca um NPC empregado por uma empresa-operadora para despacho. A resolução ocorre após ticks do relógio de mundo; o padrão documentado é três ticks, com possibilidade de configuração pela campanha. O rateio de custo é fail-soft: falta de saldo pode deixar a cobrança pendente sem abortar o avanço do relógio.

Eventos públicos são sanitizados e não expõem descrição ou custos; detalhes ficam restritos aos envolvidos e ao Mestre.

## Segurança pública e defesa civil

O domínio de ocorrências (`incidents`) registra gravidade, despacho de guarda NPC, resolução e rateio de custos. Ocorrências graves podem gerar processo judicial. Desastres passam por monitoramento, ativo, contido e encerrado; os registros incluem fundos de emergência, doações, verbas contábeis e resposta em massa com chamados de emergência.

## Diagnóstico e privacidade

- Sem serviço no lugar: confira o cadastro e o tipo do estabelecimento.
- Sem atendente ou operador elegível: revise vínculo da empresa e emprego do NPC.
- Atendimento sem saldo ou conta recebedora: confira conta do paciente, empresa e erário.
- Prontuário não visível: confirme se a conta é titular do personagem ou Mestre.

Não copie prontuários, informações de vítimas, descrições restritas ou custos privados para comunicados públicos.

Páginas relacionadas: [Lugares, territórios e deslocamentos](https://github.com/mestredsl-eng/mestreRPG/wiki/Lugares-territorios-e-deslocamentos), [Empresas, trabalho e folha](https://github.com/mestredsl-eng/mestreRPG/wiki/Empresas-trabalho-e-folha) e [Finanças, tributos e bancos](https://github.com/mestredsl-eng/mestreRPG/wiki/Financas-tributos-e-bancos).

## Fonte

[Changelog — emergência, saúde, segurança e defesa civil](https://github.com/mestredsl-eng/mestreRPG/blob/main/CHANGELOG.md)
