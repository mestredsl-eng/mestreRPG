# Transportes, veículos, corridas e fretes

O mundo da campanha registra veículos, deslocamentos e serviços de transporte. O changelog da versão 1.1.3 descreve veículos de personagens e empresas, locação, corridas por aplicativo e fretes.

## Veículos

Veículos possuem proprietário e podem participar de fluxos de locação e condução. O domínio de condução relaciona veículo e personagem responsável, respeitando a campanha.

## Corridas por aplicativo

O fluxo de corridas registra solicitação, fila, aceite por NPC ou motorista-jogador, ciclo de status no relógio de mundo, cancelamento e vínculo a empresa.

## Fretes

O domínio de cargas registra origem, destino, rota, carga e recompensa, com ciclo de solicitação, aceite, trânsito e entrega processado no relógio.

## Regras de uso

Não presuma que todo veículo pode executar toda função, nem que uma rota ou destino existe sem cadastro. Titularidade, disponibilidade, lugar, autorização e estado da operação devem ser revalidados pelo sistema.

## Veículos e locação

O cadastro de veículos identifica titularidade do personagem ou da empresa. As operações documentadas incluem abastecer, vender, manutenção, estacionar, retirar, configurar locação, criar locação, devolver e cancelar. A posse e a autorização são revalidadas no servidor; um cliente não pode declarar outro proprietário para executar a operação. O uso do veículo durante um deslocamento pode atualizar distância e combustível no ciclo correspondente.

## Corridas por aplicativo

O fluxo de corrida mantém estados próprios. O passageiro solicita a corrida com origem e destino; o aceite pode vincular motorista NPC ou motorista-jogador conforme a fatia disponível. O ciclo inclui aceite, a caminho, início, conclusão, cancelamento, no-show e disputa/resolução quando aplicável. A tarifa é calculada e congelada no servidor; a cobrança é atômica na conclusão ou no no-show previsto. Eventos públicos são sanitizados e não mostram valores financeiros.

## Fretes

O frete registra origem, destino, rota, carga e recompensa. O ciclo de vida passa por solicitação, aceite, trânsito e entrega, processados pelo relógio de mundo. Rota, veículo, capacidade e disponibilidade dependem dos dados cadastrados; não presuma transporte automático para qualquer endereço.

## Se uma operação falhar

Confira se origem/destino existem e estão ativos, se o veículo pertence à campanha e está disponível e se o motorista ou transportador está elegível. Corridas e fretes não devem avançar apenas alterando o status pela interface. Consulte [[Lugares, territórios e deslocamentos|Lugares-territorios-e-deslocamentos]], [[Internet diegética|Internet-diegetica]] e [[Relógio de mundo e ciclos|Relogio-de-mundo-e-ciclos]].

## Fonte

[Changelog — veículos, corridas e fretes](https://github.com/mestredsl-eng/mestreRPG/blob/main/CHANGELOG.md)
