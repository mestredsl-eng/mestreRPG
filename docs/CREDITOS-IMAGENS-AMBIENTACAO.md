# Créditos — ambientação visual (Issue #132)

Primeiro conjunto de fotografias usado como ambientação no login e nos cartões de campanha.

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

## Implementação e desempenho

- A aplicação solicita variantes redimensionadas pelo CDN do Pexels (`w=1260`) para evitar carregar os originais de resolução máxima.
- Cores, escurecimento e gradientes são aplicados no CSS; os arquivos de origem não são apresentados como obras produzidas pelo Mestre RPG.
- As imagens de cartão usam carregamento tardio (`loading="lazy"`) e texto alternativo vazio porque são decorativas.
- As imagens ainda são remotas. Se o servidor/jogadores precisarem funcionar sem acesso externo, a próxima etapa será espelhar versões otimizadas em `site/public/ambientes/`, mantendo estes créditos e validando os arquivos antes do commit.
- A escolha da capa é determinística por ID da campanha; não altera estado de campanha, banco ou regras do jogo.
