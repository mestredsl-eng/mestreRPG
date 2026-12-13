# Contrato de execução — feat(ficha): poderes e defeitos específicos por natureza

Este arquivo abre a frente de trabalho e fixa os limites de domínio. **Não é implementação funcional nem autorização para inventar regras.** O agente implementador deve atualizar este contrato somente quando a auditoria de código confirmar necessidade, mantendo os critérios de aceite e acrescentando evidências de testes.

Completar o gerenciamento de poderes e defeitos na ficha existente conforme a natureza já escolhida pelo personagem.

## Decisão obrigatória do Dono (adendo de 09/12)
- Humano: não pode receber nem selecionar Poder.
- Meta-humano: preservar mecanismo e catálogo já existentes.
- Vampiro: catálogo próprio de poderes e defeitos.
- Lobisomem: catálogo próprio, distinto dos meta-humanos e vampiros.

## Reuso obrigatório
Seletor de natureza já existente, ficha/template versionado, ruleset, escolhas `selecao_nivel`, validação de servidor, PainelDefeitos e fábrica NPC #497. Não criar seletor, campo, tela, estrutura de ficha ou fluxo paralelo.

## Escopo desta PR
1. Auditar ficha/template, ruleset, Acervo/catálogos, endpoints e validações; identificar nomes/regras oficiais já disponíveis.
2. Só cadastrar poderes/defeitos sustentados por fonte oficial do projeto. Fonte ausente vira bloqueio explícito, não conteúdo inventado.
3. Filtrar escolhas por natureza e validar novamente no servidor em criação, edição, PATCH e importação.
4. Permitir adicionar, editar, remover e persistir escolhas na ficha existente.
5. Cobrir compatibilidade de fichas antigas e projeção/consulta do Mestre.

## Aceite
Testar Humano, Meta-humano, Vampiro e Lobisomem; rejeitar tentativa de atribuição cruzada pela API; round-trip e reload preservam escolhas; nenhuma mudança duplica o seletor existente.

**Responsáveis por função:** PAI implementa; FILHO valida as quatro naturezas; INTER procura bypass por API/import; TG decide apenas lacunas reais de fonte/regra.

## Auditoria e estado da implementação

- O modelo de referência já tem o seletor Raça e a lista de Poder com níveis. O vínculo `config.sangue.campoNaturezaId` identifica o mesmo seletor na campanha. A primeira alteração usa esse vínculo para impedir novas concessões a Humanos e a fichas sem natureza selecionada na API e na aquisição por XP. Fichas humanas antigas continuam editáveis e podem remover ou reduzir poderes já registrados.
- O Acervo versionado contém objetos como água benta, estaca e caixão, com efeitos delegados às regras vigentes. O adendo da issue #522 aprova catálogos separados, mas não enumera poderes, defeitos, níveis ou custos para cada espécie. A composição dos catálogos de Vampiros e Lobisomens requer uma fonte oficial dessas definições.
- `node teste-522-poder-natureza.mjs` exercita a API com SQLite isolado, incluindo a persistência de escolhas legadas, tentativas de concessão a Humanos e compra por XP. O filtro de escolhas na interface e a validação na importação de campanha permanecem pendentes.
