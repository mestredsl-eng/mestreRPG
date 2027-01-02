# Imóveis, zoneamento e licenças

O domínio civil registra imóveis, titularidade, ocupação e regras territoriais. As operações são vinculadas à campanha e validadas pelo servidor.

## Cadastro e titularidade

O registro de imóvel é criado pelo Mestre. A titularidade deve ser de exatamente um tipo: personagem ou empresa. O imóvel pode referenciar território e lugar do mundo; essas referências são validadas para a campanha. Consulte o diretório territorial antes de registrar um endereço ficcional.

Valores e endereços livres do imóvel são dados restritos ao titular e ao Mestre. Não exponha esses campos em telas, eventos ou relatórios destinados a outras pessoas.

## Operações disponíveis

O servidor oferece leitura/listagem, consulta da moradia de um personagem, transferência de titularidade, locação, desocupação, registro de morador e saída de morador. A transferência compara o titular atual dentro da operação para impedir dupla venda concorrente. A moradia é vínculo de residência e não substitui o título de propriedade.

A locação é manual nesta versão: o módulo registra o vínculo de ocupação, mas não agenda cobrança recorrente automática do aluguel. Quando existe pagamento, a movimentação financeira é registrada nas rotas financeiras como lançamento de compra ou aluguel; o cadastro do imóvel não transfere dinheiro por si só.

## Zoneamento e licenças

O zoneamento é estruturado por território e pode definir regras de uso, altura, lotes e recuos. O sistema registra pedidos, análise, aprovação e validade de licenças. Regras vigentes podem exigir licença aprovada para operações comerciais, produção ou cobrança. Esses gates são validados pelo servidor e bloqueios são auditáveis.

## Diagnóstico

Se uma operação for recusada, confira campanha, titularidade, referência territorial, ocupação atual, regra de zoneamento e licença vigente. Não presuma que qualquer lugar possa receber qualquer atividade.

Páginas relacionadas: [Lugares, territórios e deslocamentos](https://github.com/mestredsl-eng/mestreRPG/wiki/Lugares-territorios-e-deslocamentos), [Finanças, tributos e bancos](https://github.com/mestredsl-eng/mestreRPG/wiki/Financas-tributos-e-bancos) e [Empresas, trabalho e folha](https://github.com/mestredsl-eng/mestreRPG/wiki/Empresas-trabalho-e-folha).

## Fonte

[Changelog — propriedades, zoneamento e licenças](https://github.com/mestredsl-eng/mestreRPG/blob/main/CHANGELOG.md)
