# Direção de arte — clãs vampíricos

**Projeto:** MestreRPG  
**Identidade-mãe:** Castelo de Sangue  
**Escopo:** avatar de corpo inteiro, ficha, retratos, ornamentos e apresentação visual dos clãs.

## Princípio de direção

A identidade Castelo de Sangue é a linguagem comum do produto: Preto Obsidiana (`#080709`), Carvão Gótico (`#151116`), Vinho Profundo (`#390B18`), Vermelho Sangue (`#A3132B`), Ouro Envelhecido (`#B08A50`) e Marfim Antigo (`#E5D6BD`).

Cada clã recebe uma assinatura própria de cor, textura, silhueta, materiais e ornamentos. A assinatura é uma camada de apresentação, não um uniforme obrigatório. O jogador mantém liberdade para definir rosto, corpo, roupas e acessórios.

## Referencial editorial

A pesquisa toma os Clanbooks clássicos como referência primária de arquétipos, atmosfera, símbolos e representação dos clãs. A leitura visual deve considerar texto, ilustração, composição, margens, textura, iconografia e tom narrativo, não somente a capa. Materiais de edições diferentes podem divergir; não misturar nomenclaturas históricas sem registrar a edição.

Os treze títulos clássicos de referência são: **Brujah, Gangrel, Malkavian, Nosferatu, Toreador, Tremere, Ventrue, Assamite, Followers of Set, Ravnos, Giovanni, Lasombra e Tzimisce**. Para nomenclaturas contemporâneas, registrar aliases: Assamite/Banu Haqim, Followers of Set/Ministry/Ministério e Giovanni/Hecata. Salubri, Caitiff e Thin-blood/Sangue-fraco são identidades complementares, não títulos adicionais dessa coleção clássica.

## Assinaturas visuais originais

| Clã | Direção visual | Paleta de acento | Materiais e motivos |
|---|---|---|---|
| Brujah | Rebeldia, contestação, intensidade e energia urbana | ferrugem, vermelho queimado, carvão | couro gasto, metal, correntes, grafismos ásperos |
| Gangrel | Sobrevivência, instinto predatório e vínculo com o selvagem | musgo, terra, osso | couro, peles, fibras naturais, marcas animais abstratas |
| Malkavian | Percepção fragmentada, presságios e verdades desconfortáveis | violeta, marfim, prata oxidada | espelhos, reflexos deslocados, relógios, composição assimétrica |
| Nosferatu | Ocultação, deformidade individual e conhecimento subterrâneo | verde mineral, cinza, preto | tecidos sobrepostos, capuzes, superfícies gastas, metal frio |
| Toreador | Beleza, arte, fascínio, decadência e obsessão estética | vinho rosado, pérola, ouro | veludo, seda, joalheria, flores e molduras elegantes |
| Tremere | Disciplina hermética, ritual e conhecimento arcano | vermelho escuro, cobre, púrpura | diagramas abstratos, livros, anéis e geometria ritual |
| Ventrue | Autoridade, linhagem, controle e aristocracia | azul noturno, marfim, ouro | alfaiataria, brasões originais, tecidos estruturados |
| Assamite / Banu Haqim | Julgamento, disciplina, juramento e precisão | bronze, areia, preto | vestes funcionais, geometria, adornos cerimoniais |
| Followers of Set / Ministério | Tentação, segredo, culto e transformação | esmeralda, obsidiana, âmbar | motivos serpentinos abstratos, tecidos fluidos, peças rituais |
| Ravnos | Errância, ilusão, engano e liberdade | índigo, âmbar, cobre | camadas de viagem, padrões variáveis, objetos de jornada |
| Giovanni / Hecata | Dinastia, herança, necromancia, morte e luto | violeta fúnebre, osso, bronze | alfaiataria funerária, véus, joias antigas |
| Lasombra | Domínio, sombra, ambição e ausência | preto, azul frio, prata | silhuetas austeras, reflexos reduzidos, superfícies foscas |
| Tzimisce | Vicissitude, transformação, posse e horror corporal | vinho, marfim ósseo, púrpura | ornamentos orgânicos, formas escultóricas e anatomia surreal |

## Identidades complementares

- **Salubri:** serenidade, cura, perseguição e simbolismo do terceiro olho; marfim, azul pálido e prata. Não classificar como um dos treze Clanbooks clássicos.
- **Caitiff:** não impor paleta, brasão, uniforme ou motivos de clã; identidade livre.
- **Thin-blood / Sangue-fraco:** linguagem contemporânea e híbrida, sem transformar a condição em caricatura.

## Regras específicas para Malkavian

A referência visual deve explorar desconforto e ambiguidade editorial: assimetria, fragmentos, reflexos inconsistentes, elementos deslocados e símbolos enigmáticos. Não reduzir o clã a “loucura” caricatural, maquiagem de palhaço, olhos exagerados ou deformidade obrigatória. A condição individual do personagem não deve ser presumida pela aparência.

## Integração com o avatar e ferimentos

A renderização do personagem deve manter camadas independentes:

1. anatomia e corpo-base;
2. aparência individual (rosto, cabelo, pele e proporções);
3. identidade do clã (roupas, ornamentos, paleta e efeitos);
4. transformações sobrenaturais;
5. ferimentos persistidos por região anatômica;
6. recuperação e cicatrização.

Trocar roupa, clã ou tema nunca pode apagar, mover ou recriar ferimentos. O dano é determinado pelos eventos reais do sistema e pela região atingida, não pela estética.

## Implementação técnica nesta PR

- `site/src/identidade-clas.css` define tokens de apresentação por `data-clan-theme`.
- Os aliases históricos apontam para a mesma assinatura visual.
- O CSS não inventa dados de personagem nem altera regras de domínio, APIs, banco ou navegação.
- A ligação do atributo `data-clan-theme` ao avatar/ficha deverá usar o identificador de clã já persistido no modelo de personagem. Não inferir clã a partir do nome, imagem ou texto livre.
- A implementação do avatar de corpo inteiro e do sistema de ferimentos permanece uma evolução funcional separada, baseada na fundação de retratos da PR #131.

## Propriedade intelectual

Usar os livros como referência de estudo e pesquisa. Produzir ilustrações, brasões, padrões, tipografia e composições originais. Não copiar capas, artes internas, logotipos, símbolos proprietários, textos, layouts ou personagens. A direção é uma homenagem ao gênero, não uma reprodução de material licenciado.

## Acessibilidade e qualidade

- Contraste e legibilidade prevalecem sobre atmosfera.
- Efeitos não podem comunicar informação essencial sozinhos.
- Respeitar `prefers-reduced-motion`.
- Manter aparência individual e diversidade de personagens.
- Não usar imagens estáticas para substituir controles ou dados funcionais.
