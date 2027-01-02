# Utilidades, reservas e produção

Esta página reúne três domínios relacionados ao funcionamento dos lugares e da economia da campanha. Os recursos foram registrados na versão 1.1.3: utilidades territoriais (migração 0077), reservas de recursos (0078) e ordens de produção (0079).

## Utilidades de território

O registro de utilidade pertence a um território e a um tipo de serviço. Os tipos previstos no domínio são:

- energia;
- água;
- esgoto;
- resíduos;
- telecomunicações;
- iluminação.

O estado pode ser **operante**, **em manutenção** ou **interrompido**. O registro também pode indicar o responsável pela operação: órgão público, empresa ou nenhum gestor declarado. Quando não há gestor, a escrita fica reservada ao Mestre.

### Herança territorial

A leitura da situação de um território considera a hierarquia: quando o território não possui registro próprio para um serviço, a composição pode herdar o registro do ancestral mais próximo que tenha essa utilidade cadastrada. A escrita continua vinculada ao território dono do registro; a herança não autoriza alterar o cadastro do território pai.

Mudanças de situação geram evento civil público com o motivo público. Motivos classificados como restritos permanecem nos dados restritos e não devem ser publicados.

### Cobrança recorrente

Ativar a cobrança de utilidade não cria um preço arbitrário. A geração depende de um tributo ativo já cadastrado para o mesmo território e associado ao tipo da utilidade. O valor segue a regra fiscal existente — valor fixo ou percentual, conforme o tributo.

Os consumidores considerados são imóveis do território e empresas vinculadas a lojas instaladas em lugares daquele território. A conta pagadora deve ser explicitamente configurada ou ser a única conta elegível. Sem conta ou com várias contas sem escolha inequívoca, o ciclo não seleciona uma conta aleatória e a cobrança não é gerada.

A geração é associada ao relógio de mundo e protegida contra duplicação quando o mesmo ciclo é reprocessado. A cobrança gerada fica pendente; isso não significa que foi paga automaticamente. Consulte [Finanças, tributos e bancos](https://github.com/mestredsl-eng/mestreRPG/wiki/Financas-tributos-e-bancos) para o ciclo fiscal e a liquidação.

## Reservas de recursos

O sistema de reservas usa um recurso temporal que pode representar um lugar, imóvel, recurso genérico ou loja. O solicitante pode ser personagem, empresa ou NPC. A reserva armazena início e fim no relógio de mundo, quantidade de vagas, preço, sinal, contas envolvidas e política de cancelamento quando configurados.

Os estados registrados são:

| Estado | Interpretação |
|---|---|
| **aberta** | Solicitação criada e ainda não confirmada. |
| **confirmada** | Reserva confirmada. |
| **em_curso** | Período da reserva em andamento. |
| **realizada** | Reserva concluída. |
| **cancelada** | Reserva cancelada. |
| **expirada** | Reserva não permaneceu válida até o período previsto. |
| **no_show** | Ausência registrada manualmente; o ciclo temporal atual não materializa esse estado automaticamente. |

A capacidade efetiva é derivada na transação a partir do recurso cadastrado; o sistema não deve confiar em uma capacidade enviada livremente pelo cliente. O relógio de mundo determina a evolução temporal e a realização automática. O horário do computador não substitui o calendário da campanha.

O cadastro pode incluir preço, sinal e conta de destino/pagamento. A política de cancelamento precisa ser considerada antes de confirmar; não presuma que o sinal será sempre reembolsado ou sempre perdido. Reservas ligadas a saúde e jazigos podem conter dados restritos, que não devem aparecer em listagens ou eventos públicos.

## Receitas e ordens de produção

A produção utiliza **receitas** (catálogo de insumos e produtos) e **ordens de produção**. Os domínios de receita registrados são rural, industrial e artesanal.

Uma receita pode definir nome, descrição, insumos, produtos de saída, tempo de mundo, perícia, dificuldade (GD), faixa de rendimento e vínculo opcional a uma empresa. A criação e manutenção do catálogo de receitas é do Mestre. Os itens de entrada e saída precisam apontar para modelos ativos da campanha.

### Criar e executar uma ordem

1. O Mestre prepara uma receita com insumos e produtos de saída válidos.
2. Um Mestre ou Jogador autorizado cria uma ordem usando uma receita ativa.
3. O executor precisa ser um personagem elegível ou uma empresa da campanha; o jogador só opera o próprio personagem ou uma empresa que gerencia, conforme a autorização validada.
4. O sistema verifica e consome os insumos na transação de criação. A ordem conserva um snapshot dos insumos e do destino do produto.
5. Se a receita exige perícia, o teste ocorre no início: **d20 + perícia contra GD**. O resultado e a faixa de rendimento ficam registrados.
6. O relógio de mundo conduz a ordem até a conclusão. A conclusão é executada pelo hook do relógio, não por um botão que antecipe o tempo.

Os estados da ordem são **fila**, **produção**, **concluído** e **cancelado**. A duração é calculada a partir da receita no início da ordem e não deve mudar retroativamente se a receita for editada.

Quando o teste não alcança a GD, a receita usa o piso da faixa de rendimento; se a opção de perda total estiver marcada, a ordem pode nascer cancelada, mantendo o consumo de insumos definido pela regra. O cancelamento enquanto a ordem ainda está na fila reembolsa os insumos. Depois de iniciada a produção, o cancelamento não é um reembolso comum; eventual intervenção do Mestre exige o override auditado previsto pelo domínio.

**Limite atual:** NPC como executor de produção ainda é recusado nesta fatia. A existência de NPCs no mundo não significa que eles possam executar qualquer receita.

## Diagnóstico

- **Serviço sem cobrança:** confira se a cobrança está ativa e se existe tributo correspondente, ativo e do mesmo território.
- **Cobrança não gerada:** verifique se há consumidor e conta pagadora inequívoca; contas ambíguas são tratadas de forma conservadora.
- **Reserva recusada:** confira recurso, período, capacidade efetiva, campanha, status e política aplicável.
- **Produção não inicia:** confira receita ativa, insumos, executor, autorização, lugar e licença/zoneamento quando exigidos.
- **Ordem não conclui:** confira se o relógio da campanha avançou até o instante de conclusão.

## Páginas relacionadas

- [Empresas, trabalho e folha](https://github.com/mestredsl-eng/mestreRPG/wiki/Empresas-trabalho-e-folha)
- [Finanças, tributos e bancos](https://github.com/mestredsl-eng/mestreRPG/wiki/Financas-tributos-e-bancos)
- [Imóveis, zoneamento e licenças](https://github.com/mestredsl-eng/mestreRPG/wiki/Imoveis-zoneamento-e-licencas)
- [Lugares, territórios e deslocamentos](https://github.com/mestredsl-eng/mestreRPG/wiki/Lugares-territorios-e-deslocamentos)
- [Relógio de mundo e ciclos](https://github.com/mestredsl-eng/mestreRPG/wiki/Relogio-de-mundo-e-ciclos)
- [Saúde, emergências e segurança](https://github.com/mestredsl-eng/mestreRPG/wiki/Saude-emergencias-e-seguranca)

## Fontes

- [Changelog 1.1.3 — migrações 0077–0079](https://github.com/mestredsl-eng/mestreRPG/blob/main/CHANGELOG.md)
- [Schema de utilidades, reservas e produção](https://github.com/mestredsl-eng/mestreRPG/blob/main/servidor/src/db/schema.ts)
- [Rotas de receitas e ordens de produção](https://github.com/mestredsl-eng/mestreRPG/blob/main/servidor/src/routes/production.ts)
- [Geração de cobranças de utilidades](https://github.com/mestredsl-eng/mestreRPG/blob/main/servidor/src/lib/utilidades.ts)
