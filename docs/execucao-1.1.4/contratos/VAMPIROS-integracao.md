<!-- coderabbit-ai-generated:v1 -->

# Integração do ciclo vampírico — #522 / PR #557

O ciclo usa a natureza da configuração de Sangue, pela mesma resolução de espécie do combate, e grava apenas metadados reservados em `characters.data.__vampiro`. O caixão intacto é uma entrada do inventário canônico com referência de Acervo `item:caixao_pessoal`, quantidade 1 e titularidade do vampiro. As ocorrências, notícias e auditoria continuam nas estruturas existentes; a mudança não exige migração.

## Operação pelo mestre

Use `POST /api/characters/:characterId/vampiro` com um dos corpos abaixo. A projeção da ficha para o mestre e a resposta da ação mostram o estado vampírico. Os IDs referenciam personagens da mesma campanha e entradas de inventário, respectivamente.

| Corpo | Operação |
| --- | --- |
| `{"acao":"linhagem","progenitorId":null}` | Declara a ficha de Cain, única raiz da campanha, geração 1. |
| `{"acao":"linhagem","progenitorId":"id-do-progenitor"}` | Registra o progenitor já identificado e deriva sua geração + 1. |
| `{"acao":"vincular-caixao","itemId":"id-do-item"}` | Vincula o caixão canônico pertencente ao personagem. |
| `{"acao":"destruir-caixao","itemId":"id-do-item"}` | Registra a destruição, retira o item e deixa na ficha a referência histórica. |
| `{"acao":"retorno-noturno","quedaEm":"instante-ISO-da-queda","hp":4}` | Registra o retorno dentro da próxima noite do relógio de mundo, com HP informado pelo mestre e limitado pelo máximo da ficha. |

HP zero sem destruição registrada não cria morte, notícia ou ocorrência. A destruição pode acontecer antes ou depois do dano. Se o mestre informou atribuição na queda, ela é preservada para a futura ocorrência da vítima. A cascata segue somente vínculos de descendência da campanha e registra a causa e a raiz; ela não presume quem deve receber crédito pelos descendentes. A recuperação comum de HP não substitui o retorno noturno e a ressurreição comum não desfaz morte definitiva.

A exclusão ou transferência genérica de um item não constitui destruição; sem posse atual de um caixão intacto vinculado, o retorno também não é aceito. O arquivamento mantém os vínculos históricos da ficha.

## Exportação e restauro

Snapshots internos preservam a ficha, o inventário e a ocorrência. A exportação inclui a notícia e as entradas de auditoria do ciclo e usa a chave existente da instalação para autenticar os metadados reservados e a atribuição. Isso permite preservar o histórico em reimportações autenticadas na mesma instalação; um pacote com histórico vampírico sem prova válida é rejeitado. A reimportação deduplica por ID e a restauração sobre uma campanha mantém o relógio canônico em andamento.

O contrato anterior de importação rederivava `__morte` de HP. A exceção desta integração se restringe ao histórico vampírico assinado. Para fichas antigas identificadas como vampiros e sem histórico assinado, a importação deixa de converter HP zero, sozinho, em morte.

## Lacunas para decisão de regra

- O contrato não define HP de retorno: o mestre informa o valor, sem bônus ou quantidade automática.
- O contrato só autoriza a noite seguinte; retorno após essa janela ou se a campanha saltar a noite inteira fica pendente de decisão.
- Troca de caixão vinculado, recuperação de um caixão perdido, revisão de progenitor e tratamento retroativo de épocas de morte legadas exigem decisão. A implementação não reescreve esses vínculos nem converte épocas existentes em quedas.
- O contrato não define outros efeitos durante a queda, como restrições de ação na mesa, nem atribuição automática de mortes indiretas.
- A exportação JSON entre instalações com chaves diferentes exige uma política de confiança para preservar histórico autoritativo. O backup integral mantém os dados e a chave da instalação.
