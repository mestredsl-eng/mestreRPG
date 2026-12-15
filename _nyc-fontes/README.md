# Cadastro NYC — fontes, scripts e restauração

Cadastro territorial de New York City para a campanha
"Caçadores & Caçadas" (`7a1c9c2e-3c7a-4805-9145-d8622d755a36`),
importado 100% via NYC Open Data (Socrata / data.cityofnewyork.us).

## Fontes (datasets Socrata)

| Arquivo local | Dataset | ID | Conteúdo |
|---|---|---|---|
| `facilities.csv` | NYC Facilities Database (DCP) | `ji82-xba5` | 34.446 instalações (públicas e privadas) |
| `dcwp_licenses.csv` | DCWP Issued Licenses | `w7w3-xahh` | 74.929 licenças comerciais |
| `pluto.csv` | PLUTO | `64uk-42ks` | 858.312 lotes fiscais |
| `boroughs.json` | derivado | — | mapa borough→territory_id |
| `manifest-*.json` | — | — | contadores de cada importação |

CSVs **não são versionados** (575 MB+). Re-baixar:
`https://data.cityofnewyork.us/resource/<id>.csv?$limit=900000`

## Ordem de importação (idempotente via `data.fonte.ref`)

1. `_nyc-bairros.mjs` — boroughs como territórios filhos de NYC.
2. `_nyc-preparar-organs.mjs` — `public_organs` a partir dos operadores.
3. `_nyc-import-facilities.mjs` — facilities → `world_places`.
4. `_nyc-import-complementar.mjs` — NYCHA, community boards, correios, banheiros.
5. `_nyc-import-empresas.mjs` — DCWP → `companies` + `shops` + `world_places`.
6. `_nyc-import-pluto.mjs` — PLUTO → `world_places` (lotes).
7. Auditoria: `_nyc-auditoria-pluto.mjs`, `_nyc-auditoria-dcwp.mjs`,
   `_nyc-auditoria-dedupe.mjs`.

Pré-requisito: servidor no ar (`localhost:3001`) ou acesso direto ao
SQLite `banco/mestre-rpg.db` (better-sqlite3 na raiz do repo).

## Backup e restauração

Backup consistente (com WAL) — **nunca copiar o `.db` com `cp` enquanto
houver `-wal`**:

```bash
node -e "require('better-sqlite3')('banco/mestre-rpg.db').exec(\"VACUUM INTO 'banco/mestre-rpg.db.bak'\")"
```

Restaurar (servidor parado):

```bash
cp banco/mestre-rpg.db.bak-pre-auditoria-nyc banco/mestre-rpg.db
# remover -wal/-shm órfãos
rm -f banco/mestre-rpg.db-wal banco/mestre-rpg.db-shm
```

Backup pré-auditoria: `banco/mestre-rpg.db.bak-pre-auditoria-nyc`
(784 MB, consistente via VACUUM INTO, 2026-12-04).

## Convenções de classificação (pós-auditoria)

- `data.esfera`: `publico` | `privado` | `mista` | `desconhecido`.
- `data.natureza`: `instalacao` | `estabelecimento` | `local_atendimento`.
- `data.origem.proprietarioTipo` (PLUTO): `privado` (ownertype P),
  `publico` (C/M/S/O), `misto` (M), `isento` (X), `desconhecido` (vazio).
- `data.possivelDuplicata` + `data.duplicataCom`: matches de endereço
  entre DCWP e Facilities — **não excluídos**, aguardam confirmação.
- Lotes PLUTO são **parcelas fiscais**, não unidades habitacionais.
- `tipo=propriedade_publica` / `propriedade_isenta` para lotes sem
  tipologia funcional.

## Limitações conhecidas

- ~7.308 lugares sem borough determinável ficaram em NYC (pendente).
- ~9 facilities com operador `NYC-Unknown` sem órgão mapeado.
- 891 matches de endereço ambíguos DCWP×Facilities não marcados.
- `busca` usa LIKE %...% (varredura); filtros `territorio`, `tipo`,
  `placeTypeId`, `fonte` usam índices (migration 0095).
