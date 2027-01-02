# Personagens e fichas

O Mestre RPG oferece modelos de ficha por campanha, editor de seções e campos e fichas renderizadas dinamicamente.

## Modelos

O Mestre pode configurar modelos com seções e campos. O README documenta 13 tipos de campo, incluindo campos calculados por fórmulas. Modelos podem ter versões publicáveis.

## Visibilidade e edição

A visibilidade e a permissão de edição são definidas por campo e validadas no backend. A interface não deve ser considerada autoridade: uma operação não autorizada deve ser bloqueada pelo servidor.

## Criação e aprovação

O fluxo documentado permite que jogadores criem personagens e enviem para revisão quando a campanha exige aprovação. O Mestre pode aprovar ou devolver para ajustes.

## Cuidados

- Não presuma que todos os campos são editáveis pelo jogador.
- Respeite os limites e as fórmulas definidos nas regras da campanha.
- Não altere diretamente o banco para corrigir uma ficha; use os fluxos da aplicação.

## Ciclo de vida da ficha

1. O Mestre prepara um modelo em **Modelos de ficha**, salva a estrutura em rascunho e publica uma versão.
2. Em **Personagens**, o participante escolhe **Novo personagem**, informa nome e modelo e cria a ficha.
3. O personagem pode ser salvo como rascunho e enviado para aprovação.
4. O Mestre decide entre **Aprovar**, **Devolver** ou **Bloquear**. Uma ficha aprovada pode ser reaberta pelo Mestre quando for necessário revisar o fluxo.
5. Fichas podem ser arquivadas e restauradas pelo Mestre. O arquivamento preserva ficha, inventário e histórico, mas deixa o registro em somente leitura.

### Modelos e versões

Modelos podem ser ativados/desativados, definidos como padrão e duplicados. Uma versão publicada não é editada diretamente; crie uma nova versão para evoluir a estrutura sem reescrever fichas antigas. A criação de personagens fica indisponível quando não existe modelo publicado.

### NPCs e visibilidade

NPC é um tipo de personagem gerenciado pelo Mestre. Um NPC em rascunho permanece privado. Depois da aprovação, o Mestre pode exibir ou ocultar a ficha para jogadores; a exposição continua limitada a campos públicos. A visibilidade não deve ser confundida com a permissão para editar.

### Localização na ficha

O detalhe da ficha oferece navegação direta para **Ficha**, **Módulos**, **Patrimônio** e **Extrato XP**. A lista de personagens permite busca, filtro por status e, para o Mestre, filtro por tipo (jogador/NPC) e consulta dos arquivados. Consulte [Regras, atributos e testes](https://github.com/mestredsl-eng/mestreRPG/wiki/Regras-atributos-e-testes), [Patrimônio, inventário e equipamentos](https://github.com/mestredsl-eng/mestreRPG/wiki/Patrimonio-inventario-e-equipamentos) e [Experiência e progressão](https://github.com/mestredsl-eng/mestreRPG/wiki/Experiencia-e-progressao).

## Fonte

[README — editor de fichas e personagens](https://github.com/mestredsl-eng/mestreRPG/blob/main/README.md)