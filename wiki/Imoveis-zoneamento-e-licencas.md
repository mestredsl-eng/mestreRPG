# Imóveis, zoneamento e licenças

O domínio civil inclui propriedades e regras territoriais. O changelog da versão 1.1.3 registra imóveis, transferências, locações e gates de zoneamento e licenciamento.

## Propriedades

O histórico descreve registros de imóveis cujo titular é personagem ou empresa, com transferência protegida contra dupla venda e operações de locação/desocupação. Referências a território e lugar são validadas pela aplicação.

## Dados restritos

Valores e endereços livres de imóveis são dados restritos a titular e Mestre conforme as regras descritas no changelog. Dados sensíveis não devem ser expostos em telas, eventos ou relatórios para destinatários sem autorização.

## Zoneamento

O zoneamento é estruturado por território e pode definir regras de uso, altura, lotes e recuos. O changelog registra gates de validação em operações de imóveis e produção.

## Licenças

O sistema registra pedidos, análise, aprovação e validade de licenças. Regras vigentes podem exigir licença aprovada para operações comerciais, produção ou cobrança.

## Cuidados

Não presuma que qualquer lugar possa receber qualquer atividade. A elegibilidade depende de zoneamento, licença, titularidade, competência e estado atual.

## Cadastro e titularidade

O registro de imóvel é criado pelo Mestre. A titularidade deve ser de exatamente um tipo: personagem ou empresa. O imóvel pode referenciar território e lugar do mundo; essas referências são validadas para a campanha. Consulte o diretório territorial antes de registrar um endereço ficcional.

## Operações disponíveis

O servidor oferece leitura/listagem, consulta da moradia de um personagem, transferência de titularidade, locação, desocupação, registro de morador e saída de morador. A transferência usa comparação do titular atual dentro da operação para impedir dupla venda concorrente. A moradia é vínculo de residência, não substitui o título de propriedade.

## Locação e pagamento

Nesta versão, a locação do imóvel é manual: o módulo registra o vínculo de ocupação, mas não agenda cobrança recorrente automática do aluguel. Quando existir pagamento, a movimentação financeira é registrada pelas rotas financeiras como lançamento de compra ou aluguel; o cadastro do imóvel não deve ser confundido com a transferência de dinheiro.

## Zoneamento e licenças

Regras territoriais de zoneamento restringem usos, altura, lotes e recuos conforme a configuração vigente. Atividades de comércio, produção ou cobrança podem exigir licença aprovada quando houver regra legal aplicável. A aplicação valida esses gates no servidor e registra bloqueios auditáveis.

Se uma operação for recusada, confira titularidade, campanha, referência territorial, regra de zoneamento e licença vigente. Consulte [[Lugares, territórios e deslocamentos|Lugares-territorios-e-deslocamentos]], [[Finanças, tributos e bancos|Financas-tributos-e-bancos]] e [[Empresas, trabalho e folha|Empresas-trabalho-e-folha]].

## Fonte

[Changelog — propriedades, zoneamento e licenças](https://github.com/mestredsl-eng/mestreRPG/blob/main/CHANGELOG.md)
