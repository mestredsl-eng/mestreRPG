# Atlas — benchmark da paginação de ocupantes

Estado: benchmark sintético concluído; migration de índice adiada por conflito na fila global de migrations.

## Consulta avaliada

A projeção administrativa do Atlas consulta personagens por campanha, pelos lugares da página, pelos status elegíveis e por cursor, com ordenação global por ID e limite de página:

```sql
SELECT id, name, status, is_npc, current_place_id
FROM characters
WHERE campaign_id = ?
  AND current_place_id IN (...)
  AND status IN ('aprovada', 'reaberta')
  AND id > ?
ORDER BY id
LIMIT 201;
```

## Metodologia

- SQLite 3.46.1; Python 3.13.5 apenas como harness do benchmark.
- 500.000 personagens sintéticos distribuídos em 10 campanhas (50.000 por campanha).
- 88% dos personagens receberam `current_place_id`; a distribuição de status usou 70% `aprovada`, 15% `reaberta` e 15% de outros status.
- A consulta foi executada em uma campanha, com cursor, dois status elegíveis e páginas com 5, 50, 100 e 200 IDs de lugar.
- Cada cenário foi repetido 9 vezes com cache quente; a métrica reportada é a mediana em milissegundos.
- A comparação usou o índice atual `characters_campaign_idx(campaign_id)` e o candidato `characters_campaign_place_status_id_idx(campaign_id, current_place_id, status, id)`.

## Resultados

| IDs de lugar na página | Índice atual (ms) | Índice composto candidato (ms) | Ganho observado |
|---:|---:|---:|---:|
| 5 | 29,538 | 0,289 | 102,2× |
| 50 | 39,357 | 3,673 | 10,7× |
| 100 | 42,086 | 4,094 | 10,3× |
| 200 | 41,315 | 4,041 | 10,2× |

Os números são resultados de um banco sintético local, não uma medição de produção. A magnitude serve como evidência direcional para o padrão da consulta; deve ser revalidada com uma cópia representativa de banco antes da promoção final do índice.

## EXPLAIN QUERY PLAN

Com o índice composto, o SQLite reportou:

```text
SEARCH characters USING INDEX characters_campaign_place_status_id_idx
  (campaign_id=? AND current_place_id=? AND status=? AND id>?)
USE TEMP B-TREE FOR ORDER BY
```

O índice reduz o conjunto lido usando campanha, lugar, status e cursor. O SQLite ainda ordena os resultados combinados das faixas de `IN`; isso é esperado para a ordenação global por ID e não invalida a redução observada no conjunto de candidatos.

## Decisão de migration

A migration não foi criada nesta PR. A reconciliação feita em 27/12/2026 identificou colisões reais de sequência nas PRs abertas:

- A linha principal (#634 / `main`) termina em `0109_character_residences`.
- A PR #635 usa `0110_exp2_dossies_evidencias`.
- As PRs #610/#611 usam `0110_pol2_escalas_jurisdicao_recursos` e `0111_pol2b_despachos_equipes_reservas`.
- A cadeia #625–#629 mantém uma linha de migrations divergente em `0106`–`0109`; a continuação da cadeia policial/resgate também ocupa `0110`–`0112`.

Reservar `0110` nesta branch criaria uma colisão de journal e tornaria a ordem de aplicação ambígua. A fila global deve ser reconciliada antes de atribuir um novo número. Depois disso, a recomendação técnica é criar o índice composto `characters(campaign_id, current_place_id, status, id)`, mantendo a consulta e sua ordenação atuais, e validar com os dados representativos do ambiente.

## Escopo

Nenhum dado de campanha foi alterado. Este benchmark não executa migrations e não modifica a fonte de verdade de movimentação NAV.
