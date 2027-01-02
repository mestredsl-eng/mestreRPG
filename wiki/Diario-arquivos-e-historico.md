# Diário, arquivos e histórico

A campanha dispõe de diário, anotações, snapshots, histórico de sessões e biblioteca de arquivos.

## Anotações e anexos

O README documenta anexos em anotações por meio de arquivos da biblioteca vinculados à nota. O acesso ao anexo herda a permissão do arquivo. Também existe compartilhamento seletivo por anotação.

## Histórico de sessões

O histórico pode registrar alterações relevantes da campanha. Detalhes internos de auditoria são destinados ao Mestre e não devem ser tratados como informação pública para todos os participantes.

## Recuperação de campanha

O projeto documenta salvamento automático com retenção por campanha, pontos de recuperação manuais, restauração com confirmação e snapshot prévio, além de exportação/importação de campanha em JSON.

## Biblioteca

Arquivos físicos de campanhas ficam em diretórios próprios e possuem permissões. Não mova ou apague arquivos diretamente enquanto o servidor está ativo.

## Diário e anotações

A tela separa as abas **Diário** e **Anotações do mestre**. Ao criar uma anotação, informe título e conteúdo, escolha a categoria e, no Diário, pode vinculá-la a um personagem. A visibilidade determina quem recebe acesso; para anotações do Mestre, o compartilhamento pode ser seletivo. Use a busca por título/conteúdo e filtros de visibilidade, categoria, data e itens importantes para localizar registros.

Marcar uma anotação como importante não altera sua permissão. Anexos vinculados a uma anotação herdam a permissão do arquivo; remover o vínculo não significa necessariamente apagar o arquivo da biblioteca. Não copie informações secretas para uma anotação pública.

## Biblioteca de arquivos

A biblioteca organiza arquivos por pastas, busca, categoria e status. O upload é permitido a Mestre e Jogador, mas a aprovação/moderação é do Mestre. Arquivos pendentes ou rejeitados permanecem restritos ao remetente e ao Mestre; espectadores dependem da configuração geral e da permissão individual de biblioteca. A listagem é paginada, então use **Carregar mais** quando disponível.

## Histórico e pontos de recuperação

O Mestre pode consultar o resumo da campanha, criar snapshots manuais com descrição, listar pontos anteriores, restaurar um ponto e consultar o histórico de restaurações. A restauração passa por uma barreira que evita mutações concorrentes durante a troca do estado. Antes de restaurar, confira o ponto escolhido e o estado atual; uma restauração altera dados da campanha e deve ser tratada como operação administrativa.

Snapshots da campanha não substituem o backup operacional do servidor. Para backup de banco, arquivos e configuração, consulte [Backup, restauração e atualização](https://github.com/mestredsl-eng/mestreRPG/wiki/Backup-restauracao-e-atualizacao).

## Fonte

[README](https://github.com/mestredsl-eng/mestreRPG/blob/main/README.md)