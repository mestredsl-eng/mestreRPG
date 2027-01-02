# Lugares, territórios e deslocamentos

A camada territorial representa locais do mundo da campanha e relações entre eles. O changelog da versão 1.1.3 registra `world_places` com tipos de lugar, arquivamento e rejeição de escrita em lugares arquivados.

## Lugares

Os lugares podem possuir um tipo e pertencer ao contexto territorial da campanha. O diretório pode ser consultado por telas e outros domínios, como deslocamentos, imóveis, serviços e atividades econômicas.

## Deslocamentos

O histórico registra solicitações de viagem (`travel_requests`) e eventos civis próprios. O deslocamento não deve ser tratado como simples alteração de coordenadas: solicitações e estados são registros de domínio.

## Cuidados

- Lugares arquivados não devem aceitar novas operações de escrita.
- Uma referência territorial precisa pertencer ao contexto correto da campanha.
- Não invente coordenadas, polígonos, endereços ou instalações ausentes nos dados reais.
- A disponibilidade de rotas e visualização cartográfica depende dos dados cadastrados e das funcionalidades da versão.

## Fonte

[Changelog — NAV e lugares tipados](https://github.com/mestredsl-eng/mestreRPG/blob/main/CHANGELOG.md)
