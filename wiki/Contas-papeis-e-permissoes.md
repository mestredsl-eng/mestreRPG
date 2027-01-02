# Contas, papéis e permissões

O Mestre RPG separa três escopos independentes. Um papel em um escopo não concede automaticamente autoridade em outro. A autorização efetiva depende também do estado do vínculo e da permissão específica do recurso.

## Escopos

| Escopo | Papéis documentados |
|---|---|
| Conta/plataforma | usuário comum, ADMIN, ADMIN principal |
| Guilda | membro, GM |
| Campanha | ESPECTADOR, JOGADOR, MESTRE |

A mesma conta pode ter papéis diferentes em campanhas diferentes, além de vínculo a guilda e papel de plataforma.

## O que cada escopo permite

- **ADMIN global:** administra usuários e configuração da instalação. Conceder ou revogar ADMIN é reservado ao ADMIN principal.
- **ADMIN principal:** mantém a autoridade de topo da instalação; é protegido contra bloqueio, exclusão e rebaixamento.
- **GM de guilda:** administra a própria guilda e seus membros, não guildas alheias. A remoção/rebaixamento do último GM ativo é recusada até haver sucessão.
- **MESTRE:** administra a campanha, convites, participantes, regras, fichas, sessão e visibilidade.
- **JOGADOR:** participa com personagem e executa ações próprias conforme regras e permissões liberadas.
- **ESPECTADOR:** acompanha conteúdo compartilhado; permissões individuais podem liberar mensagem, biblioteca e histórico.

Algumas operações de transferência de campanha são exclusivas de ADMIN; ser Mestre da campanha não equivale a administrar a instalação ou a guilda.

## Guildas: limites de autoridade

A gestão de guilda pertence ao escopo da guilda. GM administra somente as guildas em que tem vínculo GM ativo; não ganha papel de Mestre nas campanhas associadas. Ser Mestre de campanha também não concede gestão automática da guilda.

Convites internos de guilda concedem somente o papel de membro, nunca GM ou ADMIN. A remoção ou o rebaixamento do último GM ativo é bloqueada até que haja sucessão. A transferência do responsável administrativo é uma operação distinta e não rebaixa o responsável anterior.

Para procedimentos de criação, membros, convites, responsabilidade e vínculo de campanhas, consulte [Guildas e gestão de membros](https://github.com/mestredsl-eng/mestreRPG/wiki/Guildas-e-gestao-de-membros).

## Como verificar um bloqueio

1. Confirme que a pessoa está autenticada na conta correta.
2. Confira se o membership da campanha está ativo e não removido/bloqueado.
3. Confira o papel naquele membership, não apenas o papel de guilda ou plataforma.
4. Confira a regra global e a permissão individual do recurso.
5. Verifique o estado do registro: por exemplo, personagem aprovado, vaga aberta, arquivo aprovado ou NPC revelado.

Convites de campanha e de guilda não podem conceder ADMIN. Convites internos de guilda também não concedem GM. A revogação de acesso deve invalidar permissões e canais em tempo real; ocultar botões não é substituto para a validação feita pelo backend.

## Proteções técnicas

A documentação registra proteções no banco por triggers, validação na API, invalidação de sessões/sockets em revogação de ADMIN e trilha de auditoria para operações administrativas. Operações sensíveis devem ser revalidadas dentro da transação para evitar uso de permissões já revogadas.

## Páginas relacionadas

- [Guildas e gestão de membros](https://github.com/mestredsl-eng/mestreRPG/wiki/Guildas-e-gestao-de-membros)
- [Campanhas, participantes e convites](https://github.com/mestredsl-eng/mestreRPG/wiki/Campanhas-participantes-e-convites)
- [Manual do Mestre](https://github.com/mestredsl-eng/mestreRPG/wiki/Manual-do-Mestre)
- [Manual do Jogador](https://github.com/mestredsl-eng/mestreRPG/wiki/Manual-do-Jogador)
- [Manual do Espectador](https://github.com/mestredsl-eng/mestreRPG/wiki/Manual-do-Espectador)
- [Segurança e privacidade](https://github.com/mestredsl-eng/mestreRPG/wiki/Seguranca-e-privacidade)

## Fonte normativa

[Hierarquia de contas — matriz de permissões](https://github.com/mestredsl-eng/mestreRPG/blob/main/docs/hierarquia-contas.md)
