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

## Como os fluxos se relacionam

A API HTTP é responsável por ler e mutar os registros do domínio. As rotas são montadas sob o escopo da campanha e aplicam autenticação, membership, papel e validações específicas. Para operações concorrentes ou financeiras, a titularidade, a permissão e o estado do registro são revalidados dentro da transação.

## Eventos em tempo real

Socket.IO informa mudanças para participantes autorizados e deve ser tratado como canal de atualização, não como substituto da API para validar ou persistir dados. Eventos de invalidação podem apenas avisar que a tela precisa recarregar; a leitura seguinte volta à API e aplica as permissões atuais. Não publique dados privados em salas globais.

## Repetição e erros

Operações que podem ser repetidas usam identificadores de requisição e hash de payload em domínios que exigem idempotência. Repetir a mesma solicitação pode devolver o resultado anterior; reutilizar o identificador com dados divergentes deve resultar em conflito. Erros 400/422 indicam entrada ou regra inválida, 403 indica falta de autorização e 404 indica recurso ausente ou fora do escopo. A semântica exata varia por rota.

Para conferir a regra de cada domínio, consulte [Segurança e privacidade](https://github.com/mestredsl-eng/mestreRPG/wiki/Seguranca-e-privacidade), [Banco de dados e migrações](https://github.com/mestredsl-eng/mestreRPG/wiki/Banco-de-dados-e-migracoes) e os artigos do sistema correspondente.

## Fonte

[README](https://github.com/mestredsl-eng/mestreRPG/blob/main/README.md)