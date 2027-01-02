# Campanhas, participantes e convites

Uma campanha reúne suas regras, participantes, personagens, sessões e dados. Cada conta acessa uma campanha por um vínculo de participação (*membership*) com papel definido.

## Papéis da campanha

- **MESTRE:** administra a campanha e conduz suas atividades.
- **JOGADOR:** participa do jogo e opera seus recursos autorizados.
- **ESPECTADOR:** acompanha somente o conteúdo compartilhado e as ações liberadas individualmente.

## Convites

O sistema possui convites por código/link, com hash, limite de usos e expiração, segundo o README do projeto. Convites e cadastro não podem conceder privilégios de ADMIN, GM de guilda ou vínculos privilegiados.

## Aprovação e bloqueio

A gestão de participantes contempla aprovação e bloqueio. O status da conta é diferente do status do vínculo à campanha. A autorização deve ser revalidada pelo servidor para cada operação.

## Isolamento

Um participante de uma campanha não recebe automaticamente acesso a outra. Ser administrador global ou GM de guilda também não elimina a necessidade de membership ativo para acessar dados privados da campanha.

## Procedimento de convite

1. O Mestre abre a gestão da campanha e cria um convite com o papel permitido pelo fluxo.
2. Compartilha o link ou código com o participante.
3. Antes de aceitar, a tela de prévia informa campanha, papel oferecido e se existe exigência de aprovação; essa prévia pública não revela membros nem dados internos.
4. O convidado entra com uma conta ou conclui o cadastro e confirma a aceitação.
5. A aplicação verifica novamente o convite no momento da gravação e incrementa o uso de forma atômica. Um convite que perdeu a validade entre a prévia e a confirmação não é aceito.

O convite não é mecanismo para conceder papel de administrador global nem papel administrativo de guilda. Os papéis Mestre, Jogador e Espectador pertencem ao vínculo da campanha.

## Estados e diagnóstico

Se um convite não for encontrado, confira se o código foi copiado integralmente e se o link pertence ao servidor correto. Se estiver encerrado, expirado ou sem disponibilidade, o Mestre deverá gerar outro convite. Se o vínculo ficar pendente de aprovação, o participante deve aguardar a decisão do Mestre em vez de aceitar novamente.

## Conferência de participantes

Na área **Participantes**, revise status dos vínculos, aprovação, bloqueios e permissões individuais de espectadores. Remover ou bloquear alguém não deve ser substituído por simplesmente compartilhar outro link: o estado do membership é a referência de autorização. Consulte [Contas, papéis e permissões](https://github.com/mestredsl-eng/mestreRPG/wiki/Contas-papeis-e-permissoes), [Manual do Mestre](https://github.com/mestredsl-eng/mestreRPG/wiki/Manual-do-Mestre) e [Segurança e privacidade](https://github.com/mestredsl-eng/mestreRPG/wiki/Seguranca-e-privacidade).

## Fonte

[Hierarquia de contas](https://github.com/mestredsl-eng/mestreRPG/blob/main/docs/hierarquia-contas.md)