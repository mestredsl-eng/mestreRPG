# Campanhas Atlas Earth — São Paulo e Nova York

Este diretório versiona no GitHub os perfis de duas campanhas independentes. O nome de cada campanha é o nome da cidade, sem o prefixo “Atlas Earth”:

| Campanha | País | Pontos no catálogo |
|---|---|---:|
| São Paulo | Brasil | 6 |
| Nova York | Estados Unidos | 6 |

O Atlas Earth é uma aba/função da campanha, não parte do nome da campanha. O marcador técnico permanece na descrição para identificar a cidade e selecionar o centro inicial do mapa.

## Conteúdo vinculado

**São Paulo:** MASP, Edifício Copan, Catedral da Sé, Estação da Luz, Parque Ibirapuera e Theatro Municipal.

**Nova York:** Statue of Liberty, Empire State Building, Brooklyn Bridge, Central Park, Grand Central Terminal e One World Trade Center.

Os dados detalhados, consultas geográficas, referências Wikimedia Commons, autores e licenças ficam em `fixtures/geografia/atlas-earth-locais.json`. Os perfis de campanha ficam em `fixtures/geografia/atlas-earth-campanhas.json`.

## O que está pronto no GitHub

- Os dois perfis com os nomes finais corretos.
- Os doze pontos geográficos separados por cidade.
- Catálogo de imagens com autoria, fonte e licença.
- Importador idempotente por `catalogKey`, com proteção contra coordenadas ambíguas e contra sobrescrita de lugares manuais.
- GPS Earth que identifica o marcador da campanha e abre inicialmente na cidade correspondente.
- Testes automatizados que garantem os nomes, a separação das cidades, seis pontos por campanha e doze chaves únicas.

## Limite entre GitHub e campanhas em execução

O GitHub armazena código, perfis, catálogos e testes. Ele não possui, por si só, o banco de dados de campanhas do MestreRPG. Portanto, esta PR prepara as duas campanhas no código, mas não cria registros de campanha nem grava os doze lugares em um banco inexistente/inacessível.

A criação de registros reais e a carga dos pontos acontecerão quando a aplicação MestreRPG estiver implantada e conectada ao seu banco. Nenhum ID, proprietário ou registro foi inventado nesta alteração.

## Cartografia e navegação

- O mapa visual usa tiles OpenStreetMap com atribuição ODbL visível; não é imagem de satélite do Google Earth.
- Nominatim fornece geocodificação; não calcula rotas.
- NAV/`world_routes` permanece como autoridade única para deslocamentos e distâncias dentro do RPG.
- `posX/posY` continuam pertencendo ao Editor Cartográfico, separados de latitude/longitude GPS.
