# Prisão e custódia

O domínio prisional da versão 1.1.3 registra unidades, ocupação, custódia de personagens, entradas, saídas e progressão de pena pelo relógio de mundo. Ele se relaciona com lugares, segurança pública e processos judiciais.

## Unidade prisional

Uma unidade prisional é vinculada a um lugar do mundo da campanha. O registro do detido aponta para a campanha, o personagem e a unidade; a unidade mantém a referência necessária para controlar a lotação. Não crie endereços ou coordenadas fictícias para completar um cadastro. Se a instalação ainda não estiver cadastrada, o Mestre deve primeiro registrar um lugar válido no território correspondente.

A existência de uma unidade não significa que exista capacidade disponível. A ocupação precisa ser conferida no estado atual da campanha.

## Registro de custódia

A entrada em custódia cria um registro persistente com o personagem, a unidade, o instante do relógio de mundo e, quando aplicável, o processo judicial relacionado. A fatia documentada admite registro preventivo manual pelo Mestre e vínculo a processo sentenciado com pena.

O registro de custódia mantém o estado e as datas relevantes. A progressão temporal é calculada com o relógio do mundo, não com o horário do computador que hospeda o servidor.

## Estados do registro

Os estados de domínio registrados são:

| Estado | Significado |
|---|---|
| **preventiva** | Custódia preventiva registrada, sem afirmar que já exista condenação. |
| **condenado** | Custódia associada a uma condenação e à pena correspondente. |
| **progredido** | Registro que passou por progressão de pena. |
| **solto** | Saída da custódia registrada como soltura. |
| **fuga** | Saída registrada como fuga. |

O histórico não deve ser apagado para simular uma saída. A alteração de estado preserva o registro e sua relação com o processo quando houver.

## Pena e relógio de mundo

A progressão do tempo de pena depende do avanço válido do relógio da campanha. Pausar a campanha ou o relógio não equivale a cumprir dias de pena. Saltos ou reinícios devem seguir as regras de avanço temporal e a persistência do sistema, sem criar dias duplicados.

O artigo não define duração padrão, regime, redução automática ou consequência jurídica genérica: esses valores dependem do registro e das regras efetivamente aplicadas. Não invente uma data de soltura quando ela não estiver definida.

## Relação com Justiça e Segurança

Ocorrências graves podem abrir processos judiciais. Um caso sentenciado pode servir de referência para o registro prisional. A existência de uma ocorrência, porém, não é por si só uma condenação: mantenha separados o fato policial, o processo e a decisão judicial.

Ao consultar o estado de uma pessoa, diferencie custódia preventiva, condenação, progressão, soltura e fuga. Dados restritos de saúde, endereço ou documentos não devem ser expostos em eventos públicos.

## Orientação operacional

1. Confira se a campanha possui uma unidade cadastrada no território correto.
2. Verifique a ocupação e a capacidade da unidade antes de registrar nova entrada.
3. Selecione o personagem correto e registre a custódia com o instante do relógio de mundo.
4. Associe o processo judicial somente quando existir um caso correspondente; não invente número de processo ou sentença.
5. Acompanhe as transições pelo relógio de mundo e pelo estado persistido.
6. Registre a saída com o motivo/estado correto, sem apagar o histórico.

As operações devem ser feitas pela interface autorizada do domínio. Se a tela ou a ação não estiver disponível na versão instalada, não edite as tabelas diretamente.

## Limites de escopo

A versão 1.1.3 registra unidades prisionais, ocupação, entrada/saída de detidos e progressão temporal da pena. Isso não equivale a simulação autônoma completa do sistema penitenciário, nem a uma decisão judicial automática. A Wiki não promete rotinas de guardas, audiências, benefícios, visitas ou reintegração quando não houver implementação específica confirmada.

## Páginas relacionadas

- [Justiça, Estado, eleições e educação](https://github.com/mestredsl-eng/mestreRPG/wiki/Justica-estado-eleicoes-e-educacao)
- [Saúde, emergências e segurança](https://github.com/mestredsl-eng/mestreRPG/wiki/Saude-emergencias-e-seguranca)
- [Relógio de mundo e ciclos](https://github.com/mestredsl-eng/mestreRPG/wiki/Relogio-de-mundo-e-ciclos)
- [Lugares, territórios e deslocamentos](https://github.com/mestredsl-eng/mestreRPG/wiki/Lugares-territorios-e-deslocamentos)
- [Mundo, territórios e NPCs](https://github.com/mestredsl-eng/mestreRPG/wiki/Mundo-territorios-e-NPCs)

## Fontes

- [Changelog 1.1.3 — sistema prisional (migração 0092)](https://github.com/mestredsl-eng/mestreRPG/blob/main/CHANGELOG.md)
- [Schema de registros de custódia](https://github.com/mestredsl-eng/mestreRPG/blob/main/servidor/src/db/schema.ts)
