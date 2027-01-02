# Transportes, veículos, corridas e fretes

O domínio de transporte reúne veículos de personagens/empresas, deslocamentos físicos, corridas por aplicativo e fretes. Os fluxos usam lugares cadastrados e estados persistidos; não basta alterar o status no navegador para concluir uma viagem.

## Veículos e locação

O registro identifica o proprietário como personagem ou empresa. As operações disponíveis incluem abastecer, vender, manutenção, estacionar, retirar, configurar locação, criar locação, devolver e cancelar. A titularidade e a autorização são revalidadas no servidor; o cliente não pode declarar outro proprietário para executar uma operação. A conclusão de deslocamentos pode atualizar distância e combustível no ciclo correspondente.

## Corridas por aplicativo

O passageiro solicita uma corrida com origem e destino cadastrados. O fluxo mantém estados próprios: solicitação, aceite, a caminho, início, conclusão, cancelamento, no-show e disputa/resolução quando aplicável. O aceite pode vincular motorista NPC ou motorista-jogador conforme a fatia disponível. A tarifa é calculada e congelada no servidor; a cobrança é atômica na conclusão ou no no-show previsto. Eventos públicos são sanitizados e não mostram valores financeiros.

## Fretes

O frete registra origem, destino, rota, carga e recompensa. Seu ciclo passa por solicitação, aceite, trânsito e entrega, processados pelo relógio de mundo. Rota, veículo, capacidade e disponibilidade dependem dos registros existentes; não presuma transporte automático para qualquer endereço.

## Diagnóstico de operações

Antes de solicitar ou aceitar uma viagem, confira se origem/destino existem e estão ativos, se o veículo pertence à campanha e está disponível e se o motorista/transportador está elegível. Para falhas de deslocamento, consulte os registros da viagem e o estado do relógio antes de repetir a operação.

Páginas relacionadas: [Lugares, territórios e deslocamentos](https://github.com/mestredsl-eng/mestreRPG/wiki/Lugares-territorios-e-deslocamentos), [Internet diegética](https://github.com/mestredsl-eng/mestreRPG/wiki/Internet-diegetica) e [Relógio de mundo e ciclos](https://github.com/mestredsl-eng/mestreRPG/wiki/Relogio-de-mundo-e-ciclos).

## Fonte

[Changelog — veículos, corridas e fretes](https://github.com/mestredsl-eng/mestreRPG/blob/main/CHANGELOG.md)
