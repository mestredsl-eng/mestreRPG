# API e comunicação em tempo real

O backend expõe uma API HTTP por Express e usa Socket.IO para sincronização em tempo real.

## API

As rotas são organizadas por domínio no servidor. Operações autenticadas devem validar sessão, escopo da campanha, membership e permissões específicas. Não derive autorização apenas de valores enviados pelo cliente.

## Socket.IO

O Socket.IO é autenticado e a distribuição de eventos deve respeitar sala, campanha e destinatário autorizado. Revogação de acesso precisa impedir que a conta continue recebendo eventos protegidos.

## Boas práticas para manutenção

- Validar entradas no servidor.
- Revalidar titularidade e permissões dentro da transação quando houver risco de concorrência.
- Usar idempotência quando a operação puder ser repetida por retry.
- Evitar emitir eventos antes de confirmar a transação.
- Não expor dados privados em eventos globais.

## Fonte

[README](https://github.com/mestredsl-eng/mestreRPG/blob/main/README.md)