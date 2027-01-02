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

## Vagas e candidaturas

Na área **Trabalho**, a lista **Vagas abertas** pode ser filtrada por categoria profissional e é paginada. O jogador candidata um personagem aprovado a uma vaga aberta; candidaturas próprias aparecem em **Minhas candidaturas** com status, data e eventual motivo. Uma candidatura pendente pode ser retirada enquanto a vaga continuar aberta.

Gestores de empresa e Mestre veem **Vagas das empresas que gestiono**. Em **Nova vaga**, informe cargo, categoria, descrição, salário opcional e periodicidade. Quando houver salário, a periodicidade é obrigatória. A empresa pode editar, fechar ou cancelar a vaga e aceitar ou recusar candidaturas pendentes; o motivo da recusa é opcional. A decisão é processada no servidor, não apenas na interface.

## Folha de pagamento

A consulta de folha é self-scope: o empregado consulta sua própria folha. Obrigações são geradas de forma lazy e também no avanço do relógio de mundo, em ciclos de 7, 15 ou 30 dias de mundo completos. O pagamento é atômico e prefere a conta do empregado quando há uma única conta PIX elegível. Se houver ambiguidade de conta, a liquidação pode ser bloqueada; contas internas do tipo banco não entram na contagem de contas PIX. Desligamento pode gerar cálculo proporcional do período.

## Limites e erros comuns

- Sem personagem aprovado: não há personagem elegível para candidatura.
- Vaga fechada/cancelada: não recebe novas candidaturas.
- Salário preenchido sem periodicidade: o formulário exige corrigir antes de publicar.
- Contas ambíguas ou inconsistentes: revise as contas financeiras do personagem com o Mestre.

A privacidade de folha impede consultar remuneração de terceiros sem autorização. Consulte [[Relógio de mundo e ciclos|Relogio-de-mundo-e-ciclos]], [[Finanças, tributos e bancos|Financas-tributos-e-bancos]] e [[Personagens e fichas|Personagens-e-fichas]].

## Fonte

[Changelog — F6 e F6d](https://github.com/mestredsl-eng/mestreRPG/blob/main/CHANGELOG.md)
