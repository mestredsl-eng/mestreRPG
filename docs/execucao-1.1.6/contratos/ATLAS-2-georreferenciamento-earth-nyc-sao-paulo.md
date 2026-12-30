# GPS Earth — campanhas São Paulo e Nova York

## Nomes oficiais

As campanhas são nomeadas apenas pela cidade:

- **São Paulo** — Brasil.
- **Nova York** — Estados Unidos.

“GPS Earth” é a funcionalidade de georreferenciamento dentro do Atlas de cada campanha, não parte do nome da campanha.

## Catálogos no GitHub

- Perfis das campanhas: `fixtures/geografia/atlas-earth-campanhas.json`.
- Doze pontos geográficos, seis por cidade: `fixtures/geografia/atlas-earth-locais.json`.
- Cada ponto possui consulta geográfica, categoria e referência fotográfica com autor, licença e fonte.
- O importador idempotente permanece em `scripts/importar-atlas-earth.mjs` para uso por uma instância da aplicação autenticada.

**São Paulo:** MASP, Edifício Copan, Catedral da Sé, Estação da Luz, Parque Ibirapuera e Theatro Municipal.

**Nova York:** Statue of Liberty, Empire State Building, Brooklyn Bridge, Central Park, Grand Central Terminal e One World Trade Center.

## Implementação técnica

- Reutiliza `world_places` como cadastro canônico de lugares.
- Reutiliza o geocodificador Nominatim/OpenStreetMap.
- Armazena latitude/longitude em `world_places.data.geografia`.
- Armazena fotografia do POI em `imagemCenaFileId` e os créditos em `data.imagemReferencia`.
- O Atlas renderiza marcadores georreferenciados sobre tiles OpenStreetMap, com atribuição ODbL visível.
- Ao abrir a aba, o marcador técnico da campanha seleciona a cidade inicial correta.
- NAV/`world_routes` continua sendo a autoridade para rotas, conectividade e deslocamentos. GPS não cria rotas artificiais.
- `posX/posY` continuam exclusivos do Editor Cartográfico.


## Proveniência e qualidade das coordenadas

Cada projeção geográfica do Atlas expõe, além de latitude/longitude, os metadados `provider`, `precision`, `retrievedAt` e `accuracyMeters`. Campos ausentes permanecem nulos; o sistema não inventa precisão.

- `provider=nominatim` identifica uma coordenada resolvida por geocodificação.
- `precision=feature_geocoded` indica que a coordenada representa o elemento/lugar encontrado, não uma leitura atual do dispositivo.
- `retrievedAt` registra quando a consulta foi obtida, quando disponível.
- `accuracyMeters=null` significa que a fonte não forneceu um raio de precisão utilizável; não deve ser estimado pelo cliente.
- A interface apresenta explicitamente “Local geocodificado (não é GPS ao vivo)” para evitar confundir POI com posição GNSS.

**Fora do escopo já implementado:** captura contínua da localização do jogador/dispositivo. Isso requer fluxo próprio de consentimento e permissões, adaptação por plataforma, ciclo de vida do watcher, timestamp, precisão, política de retenção e testes em dispositivos reais. Não se deve simular essa capacidade com Nominatim ou IP geolocation.

## Importante: GitHub não é o banco de campanhas

Esta entrega prepara e versiona no GitHub os perfis, catálogos, código e testes. O repositório sozinho não cria registros em `campaigns` nem em `world_places`: isso exige uma instância do MestreRPG conectada ao banco e uma sessão autorizada de Mestre.

Como o escopo disponível nesta execução é somente o GitHub, nenhum ID de campanha foi inventado e nenhum registro foi declarado como criado. A criação e a carga efetivas ficam para quando a aplicação estiver disponível; o código do importador já está versionado para essa etapa.

## Cartografia e licenças

- A base visual usa tiles OpenStreetMap; não é imagem de satélite do Google Earth.
- Nominatim é geocodificador, não roteador.
- Fotos do Wikimedia Commons mantêm autor, página de origem e licença por ponto.
- O importador rejeita candidatos geográficos ambíguos ou sem correspondência nominal e não sobrescreve cadastro manual que só coincida no nome.
