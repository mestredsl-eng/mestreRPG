# Contas, papéis e permissões

O Mestre RPG separa três escopos independentes. Um papel em um escopo não concede automaticamente autoridade em outro.

## Escopos

| Escopo | Papéis documentados |
|---|---|
| Conta/plataforma | usuário comum, ADMIN, ADMIN principal |
| Guilda | membro, GM |
| Campanha | ESPECTADOR, JOGADOR, MESTRE |

A mesma conta pode ter papéis diferentes em campanhas diferentes, além de vínculo a guilda e papel de plataforma.

## Regras essenciais

- ADMIN global não se torna Mestre de campanha automaticamente.
- GM de guilda não se torna Mestre de campanha automaticamente.
- Ser Mestre de uma campanha não concede gestão da guilda.
- Convites e cadastros não podem gravar privilégios de ADMIN ou GM.
- Operações de acesso a dados privados exigem membership ativo no escopo da campanha.

## Administração da plataforma

O ADMIN pode gerir usuários e a configuração global. Conceder ou revogar ADMIN é reservado ao ADMIN principal. A conta principal é protegida contra bloqueio, exclusão e rebaixamento.

## Guildas

GM pode administrar sua guilda e seus membros. Não pode administrar uma guilda alheia. A remoção/rebaixamento do último GM ativo é recusada até haver sucessão. Algumas operações de transferência de campanha são exclusivas de ADMIN.

## Campanhas

- **ESPECTADOR:** conteúdo compartilhado e permissões individuais.
- **JOGADOR:** participação no jogo e edição própria conforme permissões.
- **MESTRE:** administra a campanha, sessão, mesa, fichas e permissões.

## Proteções técnicas

A documentação registra proteções no banco por triggers, validação na API, invalidação de sessões/sockets em revogação de ADMIN e trilha de auditoria para operações administrativas.

## Fonte normativa

[Hierarquia de contas — matriz de permissões](https://github.com/mestredsl-eng/mestreRPG/blob/main/docs/hierarquia-contas.md)