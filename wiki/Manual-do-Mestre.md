# Manual do Mestre

O papel **MESTRE** administra uma campanha e conduz suas sessões. Ele é atribuído no escopo da campanha; não se confunde com **ADMIN** global nem com **GM** de guilda. O acesso aos dados privados exige membership ativo na campanha correta.

## Antes da primeira sessão

1. Confirme que o servidor está instalado, iniciado e acessível pelo navegador.
2. Entre com sua conta e crie uma campanha em **Nova campanha**.
3. Abra **Regras** para revisar HP, vitalidade, moedas e pontos. É possível carregar conteúdo do **Acervo** e ajustar os parâmetros da campanha.
4. Em **Convites**, use **Gerar convite**, copie o link/código e envie ao grupo.
5. Em **Participantes**, confira os vínculos e as permissões de jogadores e espectadores.

Para a primeira partida, consulte também [Primeira campanha e primeira sessão](https://github.com/mestredsl-eng/mestreRPG/wiki/Primeira-campanha-e-sessao).

## Participantes e convites

Convites podem ser gerados por código ou link. O cadastro feito a partir do convite cria o vínculo com o papel permitido pelo fluxo de convite; não use convites como mecanismo para conceder ADMIN ou GM de guilda.

Revise:
- quem está vinculado à campanha;
- quem aguarda aprovação ou precisa de bloqueio;
- quais espectadores podem enviar mensagens;
- quais espectadores podem consultar biblioteca e histórico;
- quais permissões de ficha e patrimônio foram liberadas aos jogadores.

## Fichas e personagens

Na aba **Fichas**, revise os personagens enviados pelos jogadores. Quando a campanha exigir aprovação, use **Aprovar** ou devolva o envio com observação. Em **Modelos de ficha**, configure as seções e os campos utilizados pela campanha.

As permissões de leitura e edição são configuradas por campo e aplicadas pelo servidor. Não presuma que todos os campos são editáveis pelo jogador.

## Patrimônio

Em **Patrimônio**, acompanhe itens, moedas, equipamentos e veículos. As permissões podem controlar separadamente ações como adicionar/remover itens, editar equipamentos/veículos, criar contas, comprar/vender e transferir valores fictícios.

## Conduzir uma sessão

1. Abra **Mesa** e clique em **Iniciar sessão**.
2. Verifique a presença dos participantes.
3. Use o chat público para mensagens visíveis ao grupo. O Mestre também pode enviar mensagens privadas a um destinatário e mensagens secretas visíveis apenas aos mestres.
4. Use as rolagens disponíveis na mesa (D4, D6, D8, D10 e D20).
5. Para testes de habilidade D10, solicite o teste para o personagem; o jogador realiza a rolagem e o servidor calcula sucessos/falhas.
6. Organize os turnos e avance a ordem. O projeto também documenta turnos por iniciativa d20 e temporizador.
7. No VTT, gerencie mapas, tokens, visibilidade de NPCs e névoa de guerra conforme a necessidade da cena.

## Diário, arquivos e histórico

Use o diário e as anotações para registrar informações da campanha. A biblioteca organiza arquivos; anexos e histórico respeitam as permissões de cada conteúdo. Snapshots e pontos de recuperação ajudam a recuperar o estado da campanha.

## Backup e operação

Antes da primeira sessão real, atualizações ou mudanças operacionais importantes, faça um backup completo. O backup e a restauração do servidor são responsabilidades administrativas e não devem ser confundidos com o papel MESTRE da campanha.

## Boas práticas

- Revise participantes e permissões antes de cada sessão.
- Não compartilhe a conta de administrador global.
- Use controles de visibilidade para proteger mensagens e NPCs secretos.
- Não conceda permissões sem necessidade.
- Faça backup antes de atualizar ou restaurar dados.

## Páginas relacionadas

- [Campanhas, participantes e convites](https://github.com/mestredsl-eng/mestreRPG/wiki/Campanhas-participantes-e-convites)
- [Contas, papéis e permissões](https://github.com/mestredsl-eng/mestreRPG/wiki/Contas-papeis-e-permissoes)
- [Personagens e fichas](https://github.com/mestredsl-eng/mestreRPG/wiki/Personagens-e-fichas)
- [Patrimônio, inventário e equipamentos](https://github.com/mestredsl-eng/mestreRPG/wiki/Patrimonio-inventario-e-equipamentos)
- [Mesa virtual e mapas](https://github.com/mestredsl-eng/mestreRPG/wiki/Mesa-virtual-e-mapas)
- [Diário, arquivos e histórico](https://github.com/mestredsl-eng/mestreRPG/wiki/Diario-arquivos-e-historico)
- [Backup, restauração e atualização](https://github.com/mestredsl-eng/mestreRPG/wiki/Backup-restauracao-e-atualizacao)


## Procedimento completo para preparar uma campanha

### 1. Publicar um modelo antes de criar fichas

Em **Modelos de ficha**, crie um modelo, abra-o e edite a estrutura em uma versão de rascunho. Salve o rascunho e publique quando estiver pronto para uso. Uma versão publicada fica bloqueada para edição; para mudar os campos depois, crie uma nova versão. A criação de personagens depende de existir pelo menos um modelo publicado. Consulte [Personagens e fichas](https://github.com/mestredsl-eng/mestreRPG/wiki/Personagens-e-fichas).

### 2. Receber jogadores e revisar personagens

Gere um convite para o papel desejado e envie o link ou código. O convidado consegue conferir campanha e papel antes de aceitar. Na aba **Participantes**, confira os vínculos e as aprovações. Em **Personagens**, filtre por status e tipo, abra a ficha enviada e use **Aprovar** ou **Devolver**; também há bloqueio, desbloqueio e arquivamento. Arquivar preserva ficha, inventário e histórico em modo somente leitura.

### 3. Conduzir a sessão

Na **Mesa**, use **Iniciar sessão** para abrir a sessão. Durante o jogo, a sessão pode ser pausada e retomada; use **Encerrar** apenas quando a sessão realmente terminar. O chat distingue mensagens públicas, privadas para destinatários escolhidos e mensagens secretas restritas aos mestres. A área de turno permite iniciar, avançar, voltar, pular e encerrar a sequência; a iniciativa d20 pode preencher a ordem. O temporizador aceita períodos de 1 minuto a 24 horas. Consulte [Mesa virtual e mapas](https://github.com/mestredsl-eng/mestreRPG/wiki/Mesa-virtual-e-mapas).

### 4. Registrar e recuperar decisões

Use **Diário** para notas da campanha e **Anotações do mestre** para material restrito ou compartilhado seletivamente. Em **Histórico**, crie pontos de recuperação antes de mudanças importantes e confira o resumo do estado da campanha e o histórico de restaurações. Backup operacional do servidor é diferente de snapshot de uma campanha: consulte [Backup, restauração e atualização](https://github.com/mestredsl-eng/mestreRPG/wiki/Backup-restauracao-e-atualizacao) e [Diário, arquivos e histórico](https://github.com/mestredsl-eng/mestreRPG/wiki/Diario-arquivos-e-historico).

### 5. Avançar o tempo do mundo com critério

O relógio tem estado próprio e controles exclusivos do Mestre. Ao avançar um dia ou um período, o servidor processa ciclos vinculados ao tempo do mundo, como obrigações de folha, produção, reservas, corridas e emergências, dentro das transações previstas por cada domínio. Antes de grandes saltos, revise os efeitos esperados em [Relógio de mundo e ciclos](https://github.com/mestredsl-eng/mestreRPG/wiki/Relogio-de-mundo-e-ciclos).

### Quando uma ação não aparece

A ausência de um botão pode ser consequência do papel, do status do personagem, da configuração da campanha ou da versão do recurso. Confira primeiro o papel e a permissão no escopo da campanha; a interface não concede acesso que o backend não autorizou.
