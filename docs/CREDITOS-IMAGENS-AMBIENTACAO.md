# Créditos — ambientação visual (Issue #132)

Catálogo de fotografias para ambientação das telas, cartões de campanha e referência visual de tipos de lugar. As imagens ilustram categorias; não são mapas, endereços nem coordenadas.

## Licença

As imagens abaixo vêm do Pexels e estão identificadas nas páginas individuais como **Free / Pexels License**. A licença permite baixar e usar as fotografias gratuitamente em sites e aplicativos, inclusive em projetos comerciais, e permite modificações. A atribuição não é obrigatória, mas o Mestre RPG a mantém por respeito aos fotógrafos.

- Licença: https://www.pexels.com/license/
- Termos de serviço: https://www.pexels.com/terms-of-service/

A licença da foto não concede automaticamente direitos sobre marcas, logotipos, pessoas identificáveis ou obras protegidas que eventualmente apareçam nela. O conjunto inicial foi escolhido para evitar rostos identificáveis e marcas evidentes. Não sugerir endosso dos fotógrafos ou do Pexels.

## Fotografias

| Arquivo lógico | Uso inicial | Fotógrafo | Origem |
|---|---|---|---|
| `rua-na-neblina` | Fundo da tela de login | Elina Volkova | https://www.pexels.com/photo/fog-over-street-at-night-16154272/ |
| `beco-noturno` | Capa determinística de campanha | Burak Argun | https://www.pexels.com/photo/a-dark-narrow-alley-in-a-city-at-night-22880023/ |
| `hospital-abandonado` | Capa determinística de campanha | Jack Gittoes | https://www.pexels.com/photo/hallway-in-abandoned-hospital-4863123/ |
| `igreja-abandonada` | Capa determinística de campanha | Sonny Vermeer | https://www.pexels.com/photo/abandoned-church-hall-20272755/ |
| `floresta-nevoa` | Capa determinística de campanha | eberhard grossgasteiger | https://www.pexels.com/photo/misty-forest-of-tall-evergreen-trees-in-fog-37127518/ |
| `catedral-noturna` | Capa determinística de campanha | Liana Laur | https://www.pexels.com/photo/gothic-revival-church-architecture-at-night-29494246/ |

## Segunda leva — 11 ambientes cotidianos e institucionais

| Arquivo lógico | Uso/tema | Fotógrafo | Origem |
|---|---|---|---|
| `rua-chuvosa-noite` | Referência visual para rua/avenida urbana | Allen Boguslavsky | https://www.pexels.com/photo/downtown-urban-street-at-night-with-traffic-lights-30330591/ |
| `hospital-corredor-cadeiras` | Referência visual para hospital/área clínica | Van Mailian | https://www.pexels.com/pt-br/foto/corredor-vazio-de-hospital-com-cadeiras-e-portas-abertas-36883075/ |
| `hospital-corredor-equipamentos` | Referência visual para serviço de saúde/emergência | Juan Moccagatta | https://www.pexels.com/photo/empty-hospital-corridor-with-medical-equipment-36595248/ |
| `bairro-aereo` | Referência visual para cidade/bairro residencial | Max Grakov | https://www.pexels.com/photo/aerial-view-of-residential-neighborhood-with-roads-33025687/ |
| `vizinhanca-aerea` | Referência visual para quadras e moradia | Pavel Danilyuk | https://www.pexels.com/photo/aerial-shot-of-city-houses-and-buildings-7937310/ |
| `fabrica-antiga` | Referência visual para instalação industrial | Robert Schwarz | https://www.pexels.com/photo/interior-of-an-abandoned-industrial-facility-40819906/ |
| `galpao-abandonado` | Referência visual para galpão/armazém | Sergio Fdez | https://www.pexels.com/photo/abandoned-industrial-warehouse-with-debris-35584369/ |
| `corredor-escola` | Referência visual para escola/educação | Caleb Oquendo | https://www.pexels.com/photo/empty-school-corridor-with-shiny-floor-35758721/ |
| `quartel-bombeiros` | Referência visual para bombeiros/defesa civil | James Collington | https://www.pexels.com/photo/fire-truck-in-station-garage-interior-shot-30697913/ |
| `garagem-estacionamento` | Referência visual para garagem/estacionamento | Jan van der Wolf | https://www.pexels.com/photo/empty-underground-parking-garage-with-arrows-29601851/ |
| `predio-residencial` | Referência visual para apartamento/moradia | Emmanuel Codden | https://www.pexels.com/photo/exterior-of-a-residential-block-in-city-2909671/ |

## Terceira leva — justiça, governo e transporte

| Arquivo lógico | Uso/tema | Fotógrafo | Origem |
|---|---|---|---|
| `tribunal-madeira` | Referência visual: interior de tribunal | Christian Wasserfallen | https://www.pexels.com/photo/wooden-interior-of-a-courthouse-14766052/ |
| `camara-legislativa` | Referência visual: câmara legislativa | Héctor Berganza | https://www.pexels.com/photo/historic-legislative-assembly-chamber-interior-32266769/ |
| `estacao-metro` | Referência visual: passagem de estação de metrô | Willian Santos | https://www.pexels.com/photo/underground-hallway-of-subway-station-7443603/ |
| `corredor-escuro` | Referência visual: corredor institucional escuro | Julio Agreda | https://www.pexels.com/photo/a-dark-hallway-of-a-building-9358725/ |
| `predio-abandonado-corredor` | Referência visual: interior de prédio abandonado | Francesco Paggiaro | https://www.pexels.com/photo/empty-hallway-1209962/ |

## Implementação e desempenho

- A aplicação solicita variantes redimensionadas pelo CDN do Pexels (`w=1260`) para evitar carregar os originais de resolução máxima.
- Cores, escurecimento e gradientes são aplicados no CSS; os arquivos de origem não são apresentados como obras produzidas pelo Mestre RPG.
- As imagens de cartão usam carregamento tardio (`loading="lazy"`) e texto alternativo vazio porque são decorativas.
- As imagens ainda são remotas. Se o servidor/jogadores precisarem funcionar sem acesso externo, a próxima etapa será espelhar versões otimizadas em `site/public/ambientes/`, mantendo estes créditos e validando os arquivos antes do commit.
- O catálogo agora reúne 22 fotografias: seis da primeira leva, onze da segunda e cinco da terceira (justiça, governo, mobilidade e edifício abandonado).
- A escolha da capa é determinística por ID da campanha; referências por tipo de lugar também são determinísticas. Nenhuma imagem fornece geolocalização, endereço, geometria, escala ou rota; a navegação física depende dos dados próprios do mundo.
- As fotos são usadas como fundos integrados a cartões e telas, com texto/gradientes e créditos. Não distribuir arquivos fotográficos isoladamente.
