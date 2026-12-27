# Atlas Earth — georreferenciamento de Nova York e São Paulo

Estado: implementação proposta na branch `feat/atlas-earth-georef-nyc-sao-paulo`, empilhada sobre a PR #634.

## O que é incorporado

- Reutiliza `world_places` como cadastro de locais visitáveis da campanha.
- Reutiliza o endpoint de geocodificação `GET /geocodificar`, que consulta Nominatim/OpenStreetMap e devolve coordenadas, tipo/ID OSM e atribuição ODbL.
- Armazena a coordenada do ponto real em `world_places.data.geografia`; `posX/posY` continuam reservados às posições relativas a uma imagem do Editor Cartográfico.
- Armazena a fotografia no repositório de arquivos da campanha, associada por `data.imagemCenaFileId`, com autor, licença e link de origem em `data.imagemReferencia`.
- Adiciona a visualização GPS Earth ao Atlas administrativo, com marcadores em latitude/longitude sobre tiles do OpenStreetMap.
- O NAV continua sendo a única fonte de verdade para rotas, conectividade, distâncias de viagem e deslocamentos. Coordenadas GPS não criam automaticamente arestas `world_routes`.

## Cidades e locais do catálogo

A lista reproduzível está em `fixtures/geografia/atlas-earth-locais.json` e inclui seis locais por cidade: Statue of Liberty, Empire State Building, Brooklyn Bridge, Central Park, Grand Central Terminal e One World Trade Center; MASP, Edifício Copan, Catedral da Sé, Estação da Luz, Parque Ibirapuera e Theatro Municipal.

As coordenadas não são copiadas de um ponto de referência aproximado. O importador geocodifica o endereço/monumento específico, valida a cidade e o país retornados e só grava a resposta do provedor. Se a resposta não corresponder à cidade/país esperados, o local falha com erro e não recebe coordenadas inventadas.

## Imagens e licenças

As fotos vêm de páginas individuais do Wikimedia Commons. O catálogo registra página de origem, autor, licença e URL da licença. O importador baixa o arquivo, envia para a biblioteca da campanha e grava a referência de crédito. A licença indicada em cada entrada aplica-se àquela fotografia, não aos dados OpenStreetMap.

## Uso do mapa base

O Atlas solicita apenas os tiles necessários à área visível do provedor configurado em `VITE_ATLAS_TILE_URL` (padrão `https://tile.openstreetmap.org`), sem baixar regiões inteiras ou pré-carregar uma cidade. A aplicação mantém a URL configurável para permitir troca de provedor sem alterar o componente. A atribuição `© OpenStreetMap contributors` fica visível no mapa e aponta para a página de copyright. O uso de tiles deve respeitar a política do provedor e o cache HTTP.

## Importação

Requisitos: servidor ativo, conta de Mestre, token de sessão autorizado, Node.js 20.19+.

```powershell
$env:MESTRE_API_BASE_URL = "http://localhost:3001/api"
$env:MESTRE_SESSION_TOKEN = "<token-da-sessao-de-mestre>"
node .\scripts\importar-atlas-earth.mjs --campaign-id="<ID-DA-CAMPANHA>" --city=all --dry
node .\scripts\importar-atlas-earth.mjs --campaign-id="<ID-DA-CAMPANHA>" --city=all
```

Para importar só uma cidade, use `--city="New York"` ou `--city="São Paulo"`. A operação é idempotente pela chave `catalogKey`: pontos completos são ignorados; registros existentes sem geografia/imagem completa são atualizados, não duplicados.

O script **não escolhe uma campanha automaticamente**, não modifica o banco de produção por conta própria e não cria posições em mapas locais, caminhos NAV ou rotas. O Mestre escolhe a campanha explicitamente na execução.

## Limites

- A camada usada é cartográfica OSM, não imagem de satélite do Google Earth.
- Nominatim é geocodificador, não roteador.
- A visualização geográfica é administrativa do Mestre nesta etapa.
- As coordenadas de cada POI localizam o próprio marco, não o centro de uma cidade nem um endereço aproximado quando há uma identificação mais precisa disponível.
- `imagemCenaFileId` guarda fotografia do POI; não é o arquivo de fundo `mapaFileId`.
