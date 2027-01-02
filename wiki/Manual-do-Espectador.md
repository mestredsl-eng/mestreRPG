# Manual do Espectador

O papel **ESPECTADOR** permite acompanhar uma campanha sem assumir o papel de jogador e sem exigir a criação de personagem. O acesso se limita ao conteúdo compartilhado e às permissões individuais concedidas pelo Mestre.

## Entrar como espectador

1. Abra o convite destinado ao acompanhamento da campanha.
2. Conclua o cadastro ou entre com sua conta, conforme o fluxo apresentado.
3. Acesse a campanha e abra a Mesa quando a sessão estiver disponível.

A participação como espectador não cria automaticamente um personagem nem concede as permissões de um jogador.

## O que pode estar disponível

Conforme a configuração da campanha, o espectador pode:
- acompanhar a Mesa em tempo real;
- ver o chat e as rolagens públicas;
- acompanhar os turnos;
- consultar documentos e histórico que tenham sido compartilhados;
- enviar mensagens, quando o Mestre liberar essa permissão;
- consultar a biblioteca e o histórico, quando essas permissões forem concedidas.

As permissões de enviar mensagens, consultar biblioteca e consultar histórico podem ser controladas individualmente para cada espectador.

## O que permanece restrito

- Ser espectador não concede permissão para editar ficha, regras ou patrimônio.
- Mensagens privadas destinadas a outros participantes e mensagens secretas dos mestres não se tornam públicas.
- NPCs, tokens, documentos e dados não compartilhados permanecem ocultos.
- O acesso a conteúdo restrito é validado pelo backend, não apenas pela interface.

## Orientações para o Mestre

Revise as permissões de cada espectador em **Participantes**. Libere apenas as ações necessárias para a experiência desejada. A presença de uma pessoa na campanha não deve ser interpretada como autorização irrestrita para consultar todos os dados.

## Páginas relacionadas

- [Campanhas, participantes e convites](https://github.com/mestredsl-eng/mestreRPG/wiki/Campanhas-participantes-e-convites)
- [Mesa virtual e mapas](https://github.com/mestredsl-eng/mestreRPG/wiki/Mesa-virtual-e-mapas)
- [Contas, papéis e permissões](https://github.com/mestredsl-eng/mestreRPG/wiki/Contas-papeis-e-permissoes)

## Como interpretar os limites de acesso

O papel de espectador é uma participação de leitura controlada por campanha. A presença na campanha não equivale a acesso total: a configuração geral de arquivos e as permissões individuais do espectador são verificadas pelo servidor.

### Biblioteca e histórico

A consulta à biblioteca pode depender tanto da regra da campanha que permite espectadores quanto da permissão individual **ver biblioteca**. O histórico também pode ser liberado individualmente. Se qualquer condição negar o acesso, a API responde com bloqueio e o conteúdo não deve ser tratado como disponível.

### Ficha e NPCs

A ficha de um NPC pode permanecer oculta até o Mestre aprová-la e usar a ação de exibição. Mesmo quando a ficha está visível, a projeção para jogadores e espectadores limita-se aos campos públicos. Campos privados e dados de outros participantes não se tornam públicos por estarem na mesma campanha.

### Chat e mesa

O chat público e as rolagens públicas podem ser acompanhados. A permissão para enviar mensagens é independente da permissão de leitura; mensagens privadas e secretas continuam limitadas aos destinatários autorizados. O espectador não recebe ações de edição de ficha, patrimônio ou regras.

### Se algo não aparecer

Peça ao Mestre que confira a permissão individual de mensagem, biblioteca ou histórico e a configuração geral da campanha. Consulte também [Contas, papéis e permissões](https://github.com/mestredsl-eng/mestreRPG/wiki/Contas-papeis-e-permissoes), [Mesa virtual e mapas](https://github.com/mestredsl-eng/mestreRPG/wiki/Mesa-virtual-e-mapas) e [Segurança e privacidade](https://github.com/mestredsl-eng/mestreRPG/wiki/Seguranca-e-privacidade).

## Fonte

[README — etapa 13, modo espectador](https://github.com/mestredsl-eng/mestreRPG/blob/main/README.md)
