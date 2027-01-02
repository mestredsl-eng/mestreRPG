# Internet privada e comunicação

Além da Internet pública da campanha, o Mestre RPG possui uma camada privada de comunicação entre personagens elegíveis. Ela inclui contas diegéticas, contatos, conversas diretas e em grupo, convites e bloqueios. Não é um mensageiro externo e não substitui o chat OOC da Mesa.

## Quem pode acessar

A elegibilidade é vinculada ao personagem, campanha e dispositivo. O requisito documentado é possuir pelo menos 1 ponto em **Computador** ou **Tecnologia** e um dispositivo físico reconhecido pelo Acervo, como notebook ou celular. O servidor revalida o acesso nas operações e na entrega em tempo real.

Cada personagem elegível tem sua própria conta diegética. As contas e conversas são isoladas por campanha e não são compartilhadas automaticamente com outros personagens do mesmo jogador.

## Abrir a área de comunicação

Na área Internet do personagem, a interface apresenta as abas **Mensagens**, **Explorar** e **Conta**. Em **Mensagens**, use:

- **Caixa de entrada** para listar as conversas disponíveis.
- **Contatos** para consultar contatos e iniciar uma conversa direta.
- Selecione uma conversa para abrir o histórico e enviar novas mensagens.

A camada pública de sites, publicações e perfis fica em **Explorar**. As opções da conta e do perfil ficam em **Conta**. A disponibilidade depende do personagem e do contexto autorizado.

## Contatos e conversas diretas

O fluxo de contato usa pedido e aceite. Após estabelecer o contato, o personagem pode iniciar uma conversa direta. A conversa fica associada às contas dos personagens e seu histórico é persistido.

Mensagens novas são entregues em tempo real aos destinatários autorizados. O sistema mantém um cursor estável de leitura, para que a consulta do histórico não dependa apenas de mensagens temporariamente exibidas na tela.

## Conversas em grupo

Uma conversa em grupo possui participantes próprios. O fluxo documentado permite convidar uma conta, aceitar o convite e sair do grupo. As alterações de participação são atômicas: um convite ou uma saída repetidos não devem criar estados duplicados.

A lista de participantes e o estado do convite devem ser consultados pela interface. Não presuma que um convite foi aceito apenas porque foi enviado.

## Bloqueios e privacidade

O bloqueio é bilateral entre o par de contas: filtra o envio e a entrega de mensagens entre as duas contas bloqueadas. Ele não deve impedir a comunicação de um participante com outras pessoas do mesmo grupo.

Contatos e dados privados não aparecem na busca pública, em timelines ou em agregações. A leitura privada exige conta autorizada e passa por validações de destinatário. Espectadores e contas revogadas não recebem acesso por apenas estarem na campanha.

## Transferência de personagem

A transferência de titularidade de personagem entre contas possui fluxo próprio de confirmação e auditoria. Ela não deve ser tratada como simples troca de login: a operação altera a titularidade do personagem e exige a confirmação prevista pela interface.

## Limites conhecidos da interface

A implementação atual tem algumas limitações que devem ser consideradas:

- A caixa de entrada não apresenta prévia da última mensagem nem contador de mensagens não lidas.
- A interface ainda não oferece renomear grupo, remover outro participante ou desbloquear contato.
- O histórico é carregado em páginas. O adaptador percorre até 4.000 mensagens por conversa; acima desse limite, a consulta falha de forma explícita em vez de apresentar um histórico truncado como se estivesse completo.

Essas limitações não autorizam procurar ou alterar diretamente registros no banco. Use as operações disponibilizadas pelo produto.

## Diferença entre os canais

- **Internet privada:** comunicação diegética entre personagens com conta elegível.
- **Internet pública:** sites, publicações, anúncios, classificados, perfis e lives simuladas.
- **Chat da Mesa:** canal da sessão, com mensagens públicas, privadas e secretas de acordo com as regras da Mesa.

Não misture conteúdo secreto de campanha com publicações públicas ou com a conta privada de um personagem.

## Páginas relacionadas

- [Internet diegética](https://github.com/mestredsl-eng/mestreRPG/wiki/Internet-diegetica)
- [Mesa virtual e mapas](https://github.com/mestredsl-eng/mestreRPG/wiki/Mesa-virtual-e-mapas)
- [Personagens e fichas](https://github.com/mestredsl-eng/mestreRPG/wiki/Personagens-e-fichas)
- [Contas, papéis e permissões](https://github.com/mestredsl-eng/mestreRPG/wiki/Contas-papeis-e-permissoes)
- [Segurança e privacidade](https://github.com/mestredsl-eng/mestreRPG/wiki/Seguranca-e-privacidade)

## Fontes

- [Changelog 1.1.1 e 1.1.2](https://github.com/mestredsl-eng/mestreRPG/blob/main/CHANGELOG.md)
- [Adaptador da Internet privada](https://github.com/mestredsl-eng/mestreRPG/blob/main/site/src/paginas/internet/adaptador-api.ts)
- [Interface da Internet diegética](https://github.com/mestredsl-eng/mestreRPG/blob/main/site/src/paginas/internet/InternetDiegetica.tsx)
