# Empresas, trabalho e folha

O domínio econômico e civil inclui empresas, vínculos de emprego e obrigações de pagamento. O changelog da versão 1.1.3 registra compra de insumos e estoque por empresa, vagas, empregos, fluxo de atendente e folha privada.

## Empresas

Empresas participam da economia da campanha e podem possuir veículos e estoque e contratar ou operar atividades conforme os módulos disponíveis. Operações comerciais podem depender de licenças vigentes.

## Empregos e vínculos

O histórico registra vínculos de emprego e vagas, além de campos de início e fim relacionados ao relógio de mundo. Os fluxos de contratação e desligamento precisam respeitar autorização e coerência temporal.

## Folha privada

O changelog registra obrigações e liquidações de folha (`payroll_obligations` e `payroll_settlements`). A geração é lazy e também associada ao avanço do relógio, com ciclos de 7, 15 ou 30 dias de mundo. O pagamento é atômico e pode preferir uma conta do empregado; ambiguidades de conta podem bloquear o pagamento.

## Privacidade

A consulta de folha é descrita como self-scope: o empregado consulta sua própria folha, enquanto informações de terceiros permanecem restritas conforme o papel e a autorização.

## Fonte

[Changelog — F6 e F6d](https://github.com/mestredsl-eng/mestreRPG/blob/main/CHANGELOG.md)
