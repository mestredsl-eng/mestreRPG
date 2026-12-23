# Contrato — N-XP-1: sugestão de XP para desafios Boss/MVP/DEUS

Target release: v1.1.4  
Refs #522, #286

> **Escopo atual da PR (#567): fluxo N-XP-1 com evidência de combate parcialmente automatizada.** Além da configuração de XP por campanha, cálculo/rateio, proposta, ajuste/rejeição/aprovação e concessão idempotente pelo ledger canônico, a PR liga ações D10 TEST-1 ao encontro com ator/ficha/rodada/requestId/hash, registra resultado final do Mestre e consumo real de Poder/Sangue, e captura HP efetivamente recuperado quando o Mestre aprova uma ação de Cura/Suporte e aplica recuperação a participante. A evidência também apresenta fatos por rodada. Quantidade, impacto de HP, avanço/conclusão de objetivos e momentos críticos marcados com justificativa são calculados automaticamente; resultado coletivo e escala numérica de dificuldade/risco continuam sob avaliação do Mestre. Controle/suporte sem efeito mecânico canônico têm tentativa/resultado registrados, mas nenhuma magnitude fictícia é atribuída.

## Objetivo
Calcular uma recompensa sugerida pelo sistema para desafios Boss/MVP/DEUS, mas só conceder XP após confirmação explícita do Mestre, usando a progressão e o ledger atuais.

## Reuso obrigatório
Progressão XP, ledger/histórico, encontros e iniciativa C1, cadeia C2–C4, tier NPC, personagens, participação/ações persistidas e permissões do Mestre.

## Escopo
1. Auditar os eventos de encontro/combate e as ações persistidas para definir contribuição legítima, não mera presença.
2. Produzir uma proposta explicável por participante: motivo, contribuição reconhecida, faixa/valor sugerido, desafio e estado pendente.
3. Apresentar a proposta ao Mestre para aprovar, ajustar ou rejeitar; nenhuma concessão é automática.
4. Na aprovação, lançar XP pelo serviço canônico de progressão e ledger; operação transacional, auditável e idempotente.
5. Identificar a recompensa por encontro/desafio/participante para impedir replay e duplicação.
6. Aplicar controles anti-farm contra alternância artificial de personagens, dano combinado entre aliados, participação artificial, repetição de ações sem oportunidade/impacto válido e encontros sem risco real. Não presumir reaparecimento do mesmo NPC: a morte é definitiva conforme as regras de cada natureza; em vampiros, só ocorre com a destruição do caixão.
7. Não premiar personagem morto/inelegível quando regras existentes vedarem a progressão; preservar histórico e justificar rejeições.

## Limites
Não criar XP/moeda paralelos, nem conceder só por presença ou último golpe. Não inventar tabela numérica: derivar sugestão do sistema de XP atual e de contrato TG, deixando parâmetros sem fonte formal bloqueados para adjudicação. O Mestre conserva a decisão final.

## Aceite
- Propostas para Boss, MVP e DEUS com trilha de cálculo.
- Sem alteração de XP antes da confirmação; rejeitar/editar não altera saldo.
- Aprovação repetida/replay não duplica lançamento.
- Duas aprovações HTTP simultâneas com o mesmo `requestId` retornam uma concessão efetiva e uma resposta de replay; saldo, histórico e `xp_lotes` permanecem com uma única entrada.
- Testes de participação, múltiplos personagens/contas, farm, encontro repetido e isolamento de campanha.
- Builds e regressões de XP/combate verdes; FILHO/INTER/TG aprovam.

Dependência concluída: N-TIER-1 (#566) já define e expõe as categorias canônicas; o motor de XP reutiliza essa taxonomia e não mantém classificação paralela. A restrição de atribuição genérica do tier DEUS e o fluxo especial de Cain permanecem descritos em “Dependências”.

## Evidência observável de combate já disponível
- `servidor/src/lib/xp-contribuicao-combate.ts`: função pura `resumirContribuicaoCombate` lê os snapshots de participantes e as resoluções persistidas; agrupa por characterId e calcula contagens auditáveis de ataques, etapas D10, dano efetivamente aplicado a HP, dano recebido, dano absorvido por proteção/armadura, defesas/esquivas, movimentos por rodada, rodadas e janela temporal. O dano absorvido é validado por `bruto - proteção = final` (limitado ao bruto); imunidade de espécie não é convertida em proteção.
- Retry com requestId é contado uma vez. Resolução legada sem requestId é preservada como linha separada, mas marca a evidência `resolucoes_sem_request_id` como incompleta; não se usa heurística temporal que possa apagar um ataque legítimo. Movimentos agora são persistidos também em `combat_encounters.data.acoes`, com requestId/hash determinístico, ator, characterId efetivamente resolvido, rodada e instante; repetição idêntica é replay e conflito de payload não gera segunda ação.
- Decisões finais D10 também são persistidas em `combat_encounter_actions` (migration `0111`), append-only por encontro/sequência. `requestId` e `payloadHash` são obrigatórios; a mesma validação compartilhada é usada nos snapshots da rodada, evidência, proposta e aprovação. Exportação/restauração e leitura Mestre de detalhe/lista preservam o histórico normalizado sem voltar a crescer o JSON mutável.
- As resoluções antigas permanecem compatíveis em `combat_encounters.data.resolucoes`; novas resoluções são gravadas em `combat_encounter_resolutions`, append-only, ordenadas por `(encounter_id, sequence)`. Leitura de combate, replay, snapshots XP, validação de morte do desafio, hash da proposta e aprovação mesclam o histórico legado com as linhas novas em ordem. Economia/HP e inserção da resolução são atômicos na mesma transação. Exportação/restauração inclui a tabela filha; o FK elimina as linhas quando o encontro é removido. Encontros antigos que já perderam registros pelo corte de 500 não podem recuperar dados que nunca foram persistidos.
- O módulo de evidência não concede XP nem aplica bônus por morte/último golpe. A concessão permanece separada no fluxo de aprovação Mestre.
- `servidor/testes/xp-contribuicao-combate.test.ts` cobre dano aplicado vs. dano bruto, retry, participação por rodada, ausência de atribuição por último golpe, ausência de requestId e histórico completo acima de 500 resoluções.
- Uma membership pode aparecer em resoluções com personagens distintos: cada ficha mantém métrica separada e conserva o `atorId` próprio, vinculado à membership. O motor já ranqueia as fichas e escolhe somente a de maior contribuição; empate exato usa a primeira participação cronológica. Não soma fichas nem marca essa situação como identidade ambígua.
- A CI da branch inclui `npx tsx --test servidor/testes/xp-contribuicao-combate.test.ts`.

**Limite declarado:** o encontro congela `membershipId`, `atorId` e a relação ator→`characterId` em `__xpPersonagens`; isso mantém estável a ficha usada por cada ator durante o combate e permite escolher uma única ficha por membership. O snapshot não é uma prova imutável da identidade civil de uma pessoa nem relaciona memberships/contas independentes que pertençam ao mesmo humano. Portanto, o anti-farm entre contas distintas continua sem solução confiável: não fundir participantes por nome, username ou titularidade atual.

## Auditoria de reuso — 2026-12-14

### Evidência persistida que já existe
- `combat_encounters` guarda participantes como snapshot com `atorId`, tipo e refId, além de campanha, estado, rodada e ordem. Não premiar apenas essa presença.
- `combat_encounters.data.resolucoes` continua sendo a fonte legada; novos ataques geram linha completa em `combat_encounter_resolutions` com sequência, requestId, hash, payload e timestamp. O payload conserva `atacante.characterId`, `alvo.characterId`, IDs de ator, rodada, timestamp, tipo/arma, etapas D10, sucesso, defesa/esquiva, imunidade, dano e `danoHp.antes/depois/morte`. O servidor concatena legado + tabela em ordem de sequência para leitura, replay, evidência e hash da proposta. A escrita da resolução append-only, economia e HP ocorre na mesma transação de ataque.
- `combat_encounters.data.economia` mantém por ator flags de ação/reação e limita ações por rodada; é útil para anti-farm/replay, mas não é em si prova suficiente de contribuição.
- `audit_logs` contém declarações C4 e eventos de combate; usar somente quando a resolução não trouxer evidência direta, nunca somar eventos duplicados do mesmo ataque.
- Progressão já tem `characters.data.__xp`, `aplicarXp()` e `xp_lotes`; `POST /xp-lote` implementa tudo-ou-nada, Mestre-only, hash de payload, requestId, ledger e auditoria. A proposta aprovada deve chamar o mesmo serviço, não criar ledger novo.
- Os eventos de ledger já aceitam `loteRequestId` e `sessaoId`; isso permite vincular concessão ao desafio e à sessão sem nova tabela financeira.

### Contribuição que pode ser calculada sem inferir intenção
A proposta pode descrever, por personagem:
1. ataques efetivamente resolvidos e aprovados por rodada;
2. etapas D10 concluídas e resultados persistidos;
3. dano final efetivamente aplicado ao alvo (não o bruto antes de armadura);
4. dano bruto efetivamente absorvido pela proteção/armadura do defensor, sem contar proteção excedente ao bruto nem imunidade passiva de espécie;
5. defesa/esquiva efetiva e dano evitado quando a resolução gravada o comprovar;
6. participação distribuída ao longo de rodadas, evitando que um único último golpe determine a recompensa;
6. vínculo do personagem ao ator e campanha no snapshot original.

Regras de proteção:
- Duplicatas/replay são deduplicados por resolução/requestId; não contar retry.
- Personagens de uma mesma membership são agrupados para aplicar a regra já implementada de uma única ficha premiada. Memberships independentes não são fundidas por nome ou username; detectar a mesma pessoa por trás de contas diferentes permanece pendente até existir identidade confiável.
- O snapshot distingue explicitamente `tipo = npc` e `tipo = jogador`: o NPC Boss/MVP/DEUS precisa ser exatamente o desafio `npc:<characterId>` do encontro e apresentar morte definitiva registrada durante esse encontro; o Mestre que controla NPC não é recebedor. Para cada recebedor jogador, a ficha precisa continuar não-NPC, vinculada à membership do snapshot e com `status = aprovada` no momento da concessão; ficha bloqueada/arquivada ou em outro estado não recebe XP. Status arquivado, por si só, não substitui a evidência de morte definitiva do desafio.
- Encontro encerrado, tier e campanha devem ser revalidados no momento da aprovação; o tier não pode ser alterado retroativamente para aumentar proposta.
- Nenhuma pontuação pode usar apenas presença, iniciativa ou último golpe como critério exclusivo.

### Lacunas e ruling
- Não existe uma tabela global oficial de XP por tier nem escala adjudicada para medir complexidade/magnitude de dano, efeitos ou objetivos. A implementação usa configuração versionada por campanha e normaliza fatos observáveis (ações, HP e eventos de avanço/conclusão) relativamente ao maior valor do encontro; não cria coeficientes de complexidade nem pisos/tetos arbitrários.
- A implementação atual exige configuração versionada válida por campanha e fatores de rodada explicitamente informados pelo Mestre; sem esses parâmetros a proposta é bloqueada. A contribuição mínima sem escala adjudicada também bloqueia com `contribuicao_minima_pendente_parametros`. Aprovação do Mestre não transforma evidência incompleta nem cálculo inválido em lançamento automático.
- A proposta deve congelar o snapshot da evidência e a versão do cálculo, com requestId idempotente, para que retry/reabertura do encontro não altere a base histórica.

### Dependências
- **Concluído:** N-TIER-1 (#566) foi mesclada em `main` e fornece a classificação canônica `comum|boss|mvp|deus`, com projeções e permissões próprias. Esta PR reutiliza `characters.data.__npcTier`; não cria catálogo paralelo. O PATCH genérico de tier permite `comum|boss|mvp`, mas reserva `deus` para o fluxo especial de Cain. O motor XP calcula a base configurada de DEUS quando o desafio já possui esse tier; isso não significa que Cain/singleton e sua atribuição especial estejam implementados.
- Pelo ruling do Dono, Boss, MVP e DEUS são tiers elegíveis e seguem os mesmos critérios de contribuição, dificuldade e risco; a ordem das bases é **Boss < MVP < DEUS**. O cálculo suporta os três tiers e possui teste específico para a base DEUS configurada. A criação/identidade/singleton de Cain ainda não está entregue: #557 implementa linhagem/caixão e #558 privacidade de natureza, mas os respectivos contratos não declaram Cain completo. Como #566 reserva a promoção genérica a DEUS, não anunciar Cain nem a atribuição de DEUS por fluxo comum como concluídos. Valores absolutos e diferenças/multiplicadores numéricos continuam configuráveis por campanha e sem tabela global adjudicada.

## Implementação funcional adicionada nesta PR

- Configuração Mestre-only em `campaigns.settings.xpRecompensas`, versionada por revisão. Exige os cinco pesos não negativos e soma positiva, bases inteiras positivas com Boss < MVP < DEUS, multiplicadores positivos de dificuldade/risco e regra de arredondamento explicitamente selecionada. Não existe preset nem valor padrão.
- Motor puro `servidor/src/lib/xp-recompensas.ts`: normaliza os pesos; usa médias dos fatores informados por rodada; escolhe somente uma ficha por membership, pela maior pontuação e, no empate, primeira participação; distribui XP inteiro pelo método dos maiores restos com desempate cronológico e ID imutável.
- Rotas Mestre-only em `servidor/src/routes/xp-recompensas.ts`: configurar, listar encontros fechados, consultar evidência, criar proposta pendente, ajustar distribuição com motivo, rejeitar e aprovar.
- A proposta congela desafio/tier, versão da configuração, fatores e justificativas; fica em `combat_encounters.data.xpRecompensa`. Mudança de configuração invalida a aprovação da proposta antiga.
- A aprovação revalida campanha, encerramento, tier e derrota definitiva, elegibilidade das fichas, selo de pontos e associação histórica personagem/membership. A concessão usa `aplicarXp()`, `xp_lotes`, auditoria e transação única; requestId determinístico do encontro impede duplicação/replay.
- Para cada ficha premiada, a aprovação exige que ela continue com `status = aprovada` no momento do pagamento, além de pertencer à campanha/membership, não ser NPC/arquivada/morta e manter o selo de pontos. Ficha bloqueada, devolvida, reaberta ou em aprovação pendente não recebe XP por um encontro antigo. A homologação HTTP muda a ficha para `bloqueada`, confirma HTTP 409 e ausência de XP, restaura `aprovada` e segue com a concessão concorrente normal.
- A homologação também muda o tier canônico do desafio de Boss para MVP após a proposta e confirma HTTP 409 sem crédito; restaura o tier original antes de continuar o fluxo. A aprovação só prossegue se o tier atual for exatamente o congelado na proposta.
- Para Vampiros, HP zero/torpor não qualificam: exige caixão destruído e morte vigente. NPC precisa pertencer ao snapshot NPC do encontro e estar classificado Boss/MVP/DEUS pelo marcador canônico.
- A tela Mestre está na aba **Recompensas XP** da campanha; permite editar parâmetros, examinar evidência, criar proposta, ajustar, rejeitar e aprovar.
- A Mesa Virtual permite vincular explicitamente testes D10 TEST-1 a encontro ativo. O servidor valida ator/personagem no snapshot, turno e economia; registra tentativa pendente e só a contabiliza após rolagem real. A decisão final do Mestre substitui a faixa sugerida no cálculo de êxito.
- Ações vinculadas preservam categoria (cura, controle, suporte, objetivo, interação etc.), rodada, requestId/hash, sucesso/resultado e recursos realmente debitados. Sem vínculo a um encontro, o teste segue como teste comum de sessão e não entra no XP.
- O uso de Poder em TEST-1 é identificado separadamente do débito de Sangue: a rolagem relê a ficha e o ruleset e grava a chave canônica do Poder no evento do encontro. Assim, um Poder utilizado sem cobrança de Sangue também aparece na evidência; custos e identidades não são inferidos um do outro.
- Cura/recuperação é conectada ao endpoint canônico de HP: somente após decisão final de sucesso do Mestre em Cura/Suporte, e aplicada a alvo participante do mesmo encontro, o sistema registra o delta inteiro de HP realmente recuperado (respeitando máximo e histórico). A mesma ação não pode ser aplicada duas vezes.
- A projeção das métricas apresenta por rodada ataques, defesas, testes D10/êxitos, movimentos, dano, absorção, cura aplicada, Poderes/Sangue e personagens atuantes. Metadados de hash/requestId do vínculo permanecem no servidor; a Mesa recebe apenas encontro e resultado público da cura.
- Os campos `quantidade`, `impactoTatico`, `objetivos`, `momentoCritico`, `controle` e `suporte` são derivados exclusivamente das evidências canônicas do servidor e sempre sobrescrevem qualquer dado do cliente. Objetivos conta avanços e conclusões confirmados pelo Mestre em testes D10 bem-sucedidos; momento crítico conta ações D10 ou ações livres marcadas explicitamente pelo Mestre com justificativa. As duas contagens são normalizadas pela maior contagem do encontro. O schema estrito rejeita tentativa do cliente de enviar esses indicadores; somente `resultadoColetivo` fica sob avaliação justificada do Mestre.
- Testes unitários cobrem configuração obrigatória, ordem dos tiers, ausência de defaults, seleção por membership, desempate cronológico, arredondamento e maiores restos; testes de evidência cobrem ações D10, decisão divergente do Mestre, uso de Poder/Sangue e cura; homologação HTTP/SQLite cobre indicadores automáticos e evidência por rodada.

### Limites reais que ainda impedem automação integral

- A evidência automática validada cobre ataques tentados, defesas/esquivas, movimentos efetivamente gastos e testes D10 TEST-1 vinculados explicitamente ao encontro. A quantidade é calculada no servidor por ataque + defesa + movimento + ação D10 válida; esquiva faz parte da defesa e não duplica a contagem.
- O impacto de HP observável é calculado como dano realmente aplicado + absorção efetiva por proteção + HP realmente recuperado em ação de Cura/Suporte aprovada pelo Mestre. O cliente não envia esses valores. Cura sem decisão final de sucesso, sem alvo participante ou repetida é recusada; o HP real, o evento de encontro e a metadata do teste são gravados na mesma transação.
- Controle, suporte e interação podem ser registrados como tentativas D10 autorizadas com resultado final, rodada e recursos utilizados. A contagem dos alvos confirmados em Controle e Suporte agora entra automaticamente como dois critérios separados, normalizados contra o maior total do encontro. A magnitude/duração de buff, debuff, controle e suporte continua sem modelo canônico de efeito/atribuição; não atribuir intensidade nem duração fictícias. Para objetivos, a contagem automática agora reconhece cada evento válido de avanço ou conclusão confirmado pelo Mestre em D10 bem-sucedido; essa contagem não mede complexidade, importância ou magnitude do objetivo. Momento crítico é calculado pela contagem de marcações explícitas e justificadas do Mestre; essa contagem não atribui gravidade adicional a cada evento. Resultado coletivo continua exigindo avaliação justificada do Mestre.
- Dificuldade e risco continuam com fatores numéricos por rodada informados pelo Mestre. A API e a tela mostram os fatos observados por rodada (participantes atuantes, ataques, defesas, testes, êxitos, movimentos, dano, absorção, cura e recursos). A fórmula, normalização, escalas e coeficientes numéricos não foram adjudicados; não se convertem esses fatos em multiplicadores inventados.
- A proposta identifica a origem como `automatica_parcial` e congela indicadores objetivos, avaliação contextual do Mestre, fatores por rodada e revisão da configuração. O saldo permanece inalterado até aprovação explícita.
- Portanto, quantidade, impacto de HP e contagem de avanços/conclusões de objetivos agora são calculados pelo servidor; **a magnitude dos efeitos de controle/suporte, a avaliação automática de resultado coletivo e a derivação automática de dificuldade/risco ainda não estão concluídas**.
- A seleção por membership respeita o snapshot e não soma fichas diferentes; a regra de seleção posterior permanece maior contribuição e, em empate exato, primeira participação cronológica.

## Decisões do Dono — quiz de XP (2026-12-19)

### Elegibilidade e morte
- **Condição para gerar recompensa:** só existe proposta de XP quando o Boss/MVP/DEUS é definitivamente derrotado. Encerrar, interromper, abandonar ou perder o encontro sem a derrota definitiva do desafio não habilita recompensa de XP por este contrato. Para Vampiros, a derrota só é definitiva com a destruição do caixão; HP zero/torpor isoladamente não habilitam a recompensa.
- **Ruling do Dono:** NPCs das categorias **Boss, MVP e DEUS**, incluindo **Cain**, são elegíveis e seguem os mesmos critérios de contribuição, dificuldade e risco. A exclusão anterior de DEUS/Cain está revogada. Esse é o critério de produto; a disponibilidade técnica de criação/atribuição de Cain é registrada separadamente nas dependências abaixo.
- **DEUS possui recompensa-base superior à de Boss e MVP.** Ainda não há valor, percentual ou multiplicador definido para essa superioridade.
- A morte do mesmo indivíduo é definitiva: não aplicar cooldown ou redução progressiva por reaparecimento/derrota repetida do mesmo Boss/MVP.
- Para vampiros, HP zero ou derrota não significam morte definitiva; o vampiro só morre quando seu caixão é destruído. A elegibilidade deve respeitar o estado canônico de torpor/morte.

### Contribuição individual e distribuição
- A recompensa é calculada individualmente conforme a contribuição de cada jogador.
- Entram na avaliação: dano causado; cura/recuperação; proteção/dano absorvido; controle/enfraquecimento; suporte/benefícios; cumprimento dos objetivos do encontro.
- Os pesos variam conforme o impacto real da contribuição naquele encontro. Avaliar quantidade mensurável, efeito tático, avanço/conclusão dos objetivos, momento crítico e impacto no resultado coletivo.
- A recompensa total do encontro combina categoria (Boss/MVP/DEUS), dificuldade e risco; depois é distribuída proporcionalmente à contribuição dos participantes.
- Dificuldade e risco são calculados automaticamente a partir dos personagens e inimigos, considerando nível/geração/categoria, quantidades, HP/armadura/defesas/resistências, ataques/dano/atributos/poderes, recursos e condições atuais, capacidades especiais/imunidades/fraquezas.
- Recalcular dificuldade e risco a cada rodada. Para consolidar o encontro, usar a média da dificuldade e a média do risco de todas as rodadas, preservando o histórico por rodada.

### Limite por jogador
- Cada jogador pode receber XP por apenas um personagem em cada encontro.
- Se controlar mais de um personagem, recebe o personagem com maior contribuição.
- Em empate exato, recebe o personagem que participou primeiro do encontro, pela ordem cronológica registrada.
- Não somar contribuições de vários personagens para formar uma recompensa única, nem conceder XP a mais de um personagem do mesmo jogador.

### Ações contabilizadas
- Só contam ações realizadas durante o combate; preparação pré-combate não entra na contribuição.
- Contam ações ofensivas e não ofensivas, incluindo movimentação, esquiva, defesa, interação e ações táticas.
- Toda tentativa legítima conta mesmo sem efeito, com contribuição mínima maior que zero. Uma tentativa legítima é permitida pelas regras, consome uma ação/oportunidade real, usa o recurso exigido quando aplicável e tem alvo/objetivo válido. Tentativas repetidas também contam quando cada execução é permitida.
- A contribuição mínima de uma tentativa sem efeito varia conforme o tipo de ação, a oportunidade consumida e os recursos exigidos; não há valor numérico adjudicado.
- Ações gratuitas contam quando produzem impacto tático real, mesmo sem consumir ação/oportunidade ou recurso. Ações gratuitas sem impacto tático real não pontuam.

### Resoluções técnicas complementares — sem nova decisão de regra

- O saldo e o histórico continuam no domínio canônico `__xp`; a concessão deve reutilizar o serviço/lote/ledger existente, Mestre-only, com transação, auditoria e idempotência. Não criar XP, moeda ou ledger paralelo.
- A concessão canônica existente valida quantidade inteira positiva. Portanto o montante total e cada parcela lançada devem ser inteiros.
- Para distribuir um total inteiro proporcionalmente às contribuições, usar o método dos maiores restos: calcular quotas exatas; atribuir primeiro a parte inteira de cada quota; distribuir os XP restantes pelas maiores partes fracionárias. Empate de resto: ordem cronológica da primeira participação; persistindo empate, identificador imutável do participante. Assim, a soma das parcelas é exatamente o total do encontro.
- Para agrupar múltiplos personagens do mesmo jogador, usar o `membershipId` preservado no snapshot do encontro. Não inferir titularidade histórica pelo proprietário atual da ficha. Se faltar identidade/ordem histórica, a proposta fica incompleta em vez de escolher arbitrariamente.
- A seleção do personagem elegível já está definida pelo Dono: maior contribuição no encontro; empate exato, primeiro personagem a participar. Nenhuma soma entre personagens e no máximo uma ficha premiada por membership.
- A elegibilidade de morte deve ser revalidada no estado canônico no momento da aprovação; para Vampiros, não tratar HP zero/derrota como morte, pois só a destruição do caixão encerra a existência.


### Parâmetros ainda não adjudicados
- Para tentativas legítimas sem efeito, a **contribuição mínima será calculada automaticamente pelo sistema**, usando o tipo de ação, a oportunidade efetivamente consumida e os recursos realmente gastos quando exigidos. O resultado deve ser sempre maior que zero para uma tentativa legítima sem efeito; ações gratuitas sem impacto tático real continuam sem pontuação. Usar apenas dados canônicos da resolução, sem inventar custos ou oportunidades. A escala numérica/normalização e os coeficientes ainda não têm valores adjudicados; até serem definidos, não apresentar pontuação numérica como final.
- Os cinco critérios usados para avaliar o impacto real — quantidade mensurável, efeito tático, avanço/conclusão dos objetivos, momento crítico e resultado coletivo — terão **pesos configuráveis pelo Mestre em cada campanha**. A configuração deve identificar os cinco critérios, validar pesos numéricos não negativos, exigir soma positiva e normalizar os pesos configurados para comparação proporcional. Não aplicar pesos iguais ou defaults silenciosos quando faltar configuração.
- A recompensa-base da categoria será ajustada por **dois multiplicadores independentes**: um de dificuldade e outro de risco. Ambos são configuráveis pelo Mestre em cada campanha e aplicados separadamente à base do tier. Os valores/faixas numéricos e a regra de arredondamento intermediário/final ainda não estão definidos; não usar defaults silenciosos.
- A tabela de recompensa-base é **configurável pelo Mestre em cada campanha**, sem valor global obrigatório. Cada campanha deve manter sua própria configuração, validada e versionada; a configuração deve respeitar a ordem **Boss < MVP < DEUS**. A ausência de configuração válida deve bloquear a proposta automática, sem inventar ou usar silenciosamente um valor padrão.
- Permanecem em aberto a fórmula numérica, os valores absolutos das bases e as diferenças/multiplicadores numéricos entre categorias (incluindo quanto MVP supera Boss e quanto DEUS supera MVP), os pesos/coeficientes para dificuldade, risco e impacto, a escala da contribuição mínima e critérios de jogo para comparar impacto sem dupla contagem.
- Não inventar parâmetros. Preservar a aprovação explícita do Mestre e o lançamento transacional/idempotente pelo serviço canônico e ledger.

## Atualização de implementação — snapshots factuais por rodada (#567)

- Ao iniciar um encontro, o servidor congela a ficha aprovada vinculada a cada ator/membership em `combat_encounters.data.__xpPersonagens`. Ataques, movimentos e demais ações posteriores resolvem a mesma identidade histórica; alterações posteriores em `updatedAt` não trocam a ficha no meio do combate.
- No início da rodada 1 e em cada avanço de rodada, é persistido um snapshot versionado em `combat_encounters.data.__xpRodadas`. Cada retrato guarda os seis grupos de fatos definidos pelo Dono: progressão/geração/tier, composição/quantidade, HP/vitalidade/defesa/armadura/proteção, atributos/perícias/armas/poderes/defeitos, sangue/capacidade/munição/ações e capacidades especiais/imunidades/fraquezas/torpor/caixão.
- Os retratos são ordenados e protegidos por SHA-256 calculado no servidor. O endpoint Mestre-only expõe os dados por rodada; o cliente não fornece nem substitui os fatos. Encontros legados sem identidade/snapshot completo ficam explicitamente incompletos e não geram proposta.
- A criação da proposta congela os hashes de todas as rodadas. A aprovação revalida integridade, sequência, cobertura de participantes e identidade congelada; mudança/remoção de snapshot depois da revisão bloqueia a concessão.
- TEST-1 conserva contagens de tentativas e resultados finais por categoria (incluindo cura, controle, suporte, objetivo e interação), tanto por personagem quanto por rodada. Cura continua usando apenas o HP efetivamente aplicado na transação canônica.
- A capacidade de Sangue vem de `resolverCapacidadeSangue()`; saldo/validade, munição e estoque vêm dos ledgers/inventários canônicos. Não se somam snapshots de fichas diferentes.

### Limite técnico que permanece bloqueado

Os snapshots agora fornecem os dados brutos exigidos para recalcular dificuldade e risco por rodada. Ainda não há decisão formal de escala, normalização, função de combinação ou coeficientes numéricos que converta esses fatos em multiplicadores. Assim, a tela mantém os fatores numéricos como complemento explícito do Mestre e não os rotula como automáticos. Para objetivos, eventos tipados de avanço/conclusão já alimentam uma contagem automática relativa aos participantes; a magnitude/complexidade desses objetivos não é inferida. Para Controle e Suporte, os alvos confirmados ainda não medem duração, intensidade ou resultado mecânico do efeito. Não usar heurística ou coeficiente improvisado.

### Seleção explícita de várias fichas do mesmo jogador — #567

- A entrada de participante jogador aceita `membershipId` e, opcionalmente, `characterId`. Quando o mesmo jogador participa com mais de uma ficha, cada personagem precisa ser indicado explicitamente; fichas repetidas, de outra membership, de outra campanha, NPC ou não aprovadas são recusadas.
- Cada ficha explícita recebe um `atorId` próprio (`jogador:<membershipId>:<characterId>), iniciativa e economia independentes. O `refId` continua sendo a membership, permitindo agrupar as fichas para a regra de uma única recompensa por jogador.
- O servidor congela `atorId → characterId` em `combat_encounters.data.__xpPersonagens`; movimento, ataque, testes D10 e snapshots resolvem a mesma ficha histórica. Alterar `updatedAt` ou aprovar outra ficha durante o encontro não muda o vínculo.
- A proposta conserva métricas separadas por ficha e a função de cálculo seleciona a maior contribuição dentro da membership; empate exato usa a primeira participação cronológica. Nunca soma fichas e nunca paga mais de uma parcela para a mesma membership.
- Encontros legados sem `characterId` explícito seguem o ator antigo baseado na membership; o mapa de identidade ausente é tratado como legado, e não como prova de seleção múltipla. Novos encontros com seleção múltipla usam o identificador por ficha.
- Homologação HTTP/SQLite em `servidor/testes/combate-participantes-http.test.ts` cobre duas fichas da mesma membership, identidade congelada, ficha pertencente a outra membership e duplicação da mesma ficha. Testes do sumarizador validam a separação das duas identidades explícitas e rejeitam ficha divergente.

### Proteção de contribuição mínima e anti-farm por desafio definitivo

- A configuração segue o ruling original: cada um dos cinco pesos é não negativo e a soma precisa ser positiva; nenhum peso individual é forçado a ser maior que zero.
- O cálculo normaliza os pesos, mas não descarta silenciosamente uma ficha com evidência legítima: se sua pontuação resultar em zero, bloqueia a proposta com `contribuicao_minima_pendente_parametros`.
- Depois do método dos maiores restos, se alguma parcela inteira ficar em zero apesar de contribuição positiva, o motor também bloqueia com `contribuicao_minima_pendente_parametros`. O sistema não inventa um piso de XP nem altera o total para acomodar participantes; é preciso adjudicar a escala mínima antes de distribuir.
- Na aprovação, o NPC derrotado recebe o marcador `__xpRecompensaDefinitiva` na mesma transação do lote e dos saldos dos jogadores. Proposta e aprovação verificam o marcador, bloqueando recompensa de novo encontro para o mesmo Boss/MVP/DEUS na mesma campanha. O selo, a concessão de XP e o lote são atômicos.
- Resoluções entre dois personagens jogadores permanecem no histórico factual e no resumo da rodada. Tentativas legítimas de ataque/defesa e recursos realmente consumidos continuam compondo a quantidade; dano causado, recebido e absorvido em PvP não entra no impacto individual de XP, evitando farm por ataques combinados entre aliados.
- A homologação HTTP cria outro encontro com ID diferente para o mesmo Boss já premiado e comprova que a proposta é recusada; o fluxo de rejeição usa outro NPC, preservando o teste de rejeição.
### Janela temporal e rodadas válidas da evidência (#567)

- A leitura de evidência e a criação de proposta passam ao sumarizador o início (`createdAt`), o limite final observado (`updatedAt`) e a quantidade final de rodadas do encontro encerrado.
- Cada resolução de combate e ação vinculada precisa ter timestamp ISO canônico dentro da janela inclusiva do encontro e número de rodada entre 1 e a última rodada registrada. Evento anterior ao início, posterior ao limite final ou de rodada inexistente invalida a evidência; a proposta fica bloqueada, sem contar parcialmente o registro suspeito.
- Essa validação implementa o ruling de que somente ações realizadas durante o combate contam. Não usa heurística para ajustar timestamps nem tenta mover ações preparatórias para a primeira rodada.
- `servidor/testes/xp-contribuicao-combate.test.ts` cobre janela válida, ataque anterior/posterior, rodada além do encerramento, movimento pré-combate e ação após o fim/fora das rodadas.
### Congelamento da evidência que alimenta a proposta (#567)

- Além dos hashes dos snapshots por rodada, a proposta persiste a janela original completa (início, fim e rodadas) e um SHA-256 do conjunto exato de resoluções, ações, participantes e mapa de identidade congelado que produziram as métricas automáticas.
- Na aprovação, o servidor recalcula o hash usando o encontro atual. Qualquer inserção, remoção ou alteração de ataque, defesa, movimento, teste, participante ou vínculo de ficha após a proposta bloqueia a concessão, ainda que os snapshots dos personagens continuem íntegros.
- A coluna `updatedAt` atual não integra o hash porque a gravação da própria proposta altera essa coluna; o valor de `updatedAt` anterior à proposta é persistido como fim da janela e integra o hash. Na aprovação, o servidor verifica que início/rodadas ainda correspondem ao encontro, recalcula o hash e reexecuta a validação das evidências dentro da janela original.
- `servidor/testes/xp-recompensas-http.test.ts` altera o hash de uma resolução após a proposta, confirma HTTP 409 e ausência de XP, restaura o fixture temporário e comprova que o fluxo normal segue aprovável.
- Na criação do encontro, campos internos controlados pelo servidor (`xpRecompensa`, `acoes`, `resolucoes`, economia, snapshots e mapa de identidade) são removidos de `data` antes da persistência. O cliente não pode semear proposta, ação ou evidência; somente as rotas autorizadas criam esses registros. `servidor/testes/combate-participantes-http.test.ts` tenta injetar todos esses campos e verifica que a proposta, ações e resoluções não são aceitas e que identidade/snapshot são gerados pelo servidor.
- Ao restaurar um pacote externo, o conteúdo dos encontros é preservado para consulta, mas o servidor adiciona `__xpEvidenciaImportadaNaoVerificada`. O destino não pode provar a autoria dos eventos nem do SHA-256 que veio no pacote; por isso, leitura de evidência para nova avaliação, criação de proposta e aprovação retornam `evidencia_importada_nao_verificada`. Restaurações internas de recuperação não recebem o marcador. O campo também é removido de payloads de criação enviados por clientes.
- A auditoria dos pontos de escrita confirmou que as rotas de combate usam schemas `strict` (sem aceitar `data` arbitrário) e mesclam somente campos calculados pelo servidor; os três pontos de atualização TEST-1 fazem a mesma mesclagem. O teste HTTP marca um encontro como não verificável, tenta limpar o marcador por payload genérico (400), e confirma que os avanços legítimos de turno preservam a proveniência.
- Os endpoints de listagem de encontros e propostas expõem `evidenciaVerificavel`. O painel remove encontros não verificáveis do seletor de novas propostas e mantém propostas históricas importadas em modo somente leitura, com opção de rejeição; não oferece ajuste nem botão de concessão que retornaria conflito.
- A lista de encontros encerrados usa paginação por cursor (50 por página, limite máximo 100), com ordenação estável por `createdAt` imutável e `id`; mudanças de `updatedAt` decorrentes de proposta/ajuste não deslocam encontros entre páginas. Os cursores são tipados por lista (`createdAt` para encontros, `updatedAt` para propostas) e um cursor de uma lista é recusado na outra. O painel oferece `Carregar mais encontros`, evitando o corte silencioso anterior em 100 registros.
- `homologacao-progressao.mjs` abre a aba Recompensas XP no navegador como Mestre, confirma que o seletor vazio e a ausência de botão de paginação são estados válidos, e verifica que a aba não é exposta ao jogador.
- Para proposta importada, o painel exibe `HISTÓRICO NÃO VERIFICÁVEL` independentemente do status armazenado no pacote; não mostra a mensagem `Concedidos` nem afirma que houve lançamento no ledger desta campanha. Somente propostas com evidência verificável podem ser apresentadas como aprovadas/concedidas localmente. O contador de encontros sem evidência considera apenas encontros que ainda não têm proposta.
- A rota de ajuste aplica a mesma restrição do painel: não altera proposta de backup externo e não ajusta cálculo cuja revisão de configuração da campanha mudou; ambos retornam HTTP 409 com código específico. A aprovação também revalida a revisão e recusa campanha cuja configuração mudou depois da proposta, sem conceder saldo. Propostas obsoletas precisam ser substituídas por nova proposta com a configuração atual; os testes HTTP cobrem ajuste e aprovação obsoletos.


## Calibração inicial autorizada pelo Dono — 2026-12-22

O Dono autorizou definir uma calibração inicial editável por campanha. Esta calibração é uma **referência inicial de produto**, não uma tabela global imutável nem um ruling de equilíbrio definitivo. O servidor a expõe para o painel; ela só passa a valer quando o Mestre revisa e salva. Nenhuma campanha existente é alterada automaticamente. Cada salvamento incrementa a revisão e propostas anteriores continuam presas à revisão original.

### Pesos iniciais dos critérios

| Critério | Peso | Participação |
|---|---:|---:|
| Quantidade de ações/tentativas legítimas | 0,20 | 20% |
| Impacto tático observável | 0,35 | 35% |
| Objetivos | 0,20 | 20% |
| Momento crítico | 0,10 | 10% |
| Resultado coletivo | 0,15 | 15% |
| **Total** | **1,00** | **100%** |

O impacto tático recebe a maior participação porque é o sinal mecânico observável mais forte; quantidade reconhece participação legítima sem transformar repetição em dano; objetivos e resultado coletivo preservam contribuição além do combate direto; momento crítico tem peso menor para não premiar apenas um instante isolado. Objetivos e momentos críticos passam a ser contados automaticamente por eventos confirmados pelo Mestre; a contagem não presume complexidade do objetivo nem gravidade do momento. Resultado coletivo continua sendo avaliado e justificado pelo Mestre.

Todos os sete critérios entram na pontuação em uma escala comparável de 0 a 10. Quantidade, impacto tático, objetivos, momentos críticos, alvos de Controle e alvos de Suporte são indicadores brutos: o motor normaliza cada dimensão proporcionalmente ao maior valor observado entre os participantes do encontro (maior valor = 10; os demais recebem proporção equivalente; ausência = 0). Objetivos conta cada evento validado de avanço ou conclusão; momento crítico conta cada ação marcada e justificada; Controle e Suporte contam cada alvo confirmado em ação bem-sucedida como uma unidade. Resultado coletivo permanece nota contextual de 0 a 10 informada e justificada pelo Mestre. Os pesos são então aplicados às notas normalizadas, evitando somar diretamente contagens de ações e pontos de HP em unidades incompatíveis.

### Bases iniciais por tier

- Boss: **100 XP**
- MVP: **150 XP**
- DEUS: **250 XP**

A ordem é estritamente crescente. Os valores são pontos de partida configuráveis por campanha, não um direito automático por derrotar o NPC.

### Dificuldade e risco por rodada

A escala inicial permitida é discreta: **0,50; 0,75; 1,00; 1,25; 1,50; 1,75; 2,00**. O valor 1,00 é neutro; 0,50/0,75 reduzem o fator; 1,25 a 2,00 aumentam progressivamente. O Mestre escolhe um valor por dimensão e rodada com base nos retratos e eventos observados. A API rejeita valores fora da escala, inclusive números intermediários, para que o mesmo critério seja aplicado em todas as campanhas. Os multiplicadores globais de dificuldade e risco da configuração começam em 1,00.

### Fórmula inicial

`XP total = base do tier × média(dificuldade por rodada) × média(risco por rodada) × multiplicador global de dificuldade × multiplicador global de risco`

O total é arredondado para o inteiro mais próximo. O rateio entre personagens continua proporcional à pontuação normalizada dos cinco critérios, usando maiores restos e desempate cronológico. Se uma contribuição legítima receber pontuação zero ou uma parcela inteira zero, a proposta permanece bloqueada; não se cria piso artificial nem se remove participante silenciosamente.

### Salvaguardas

- O formulário recebe a sugestão apenas para revisão; não grava configuração ao abrir a tela.
- O Mestre pode alterar pesos, bases e multiplicadores antes de salvar.
- O servidor valida a escala de dificuldade/risco, não apenas o navegador.
- A configuração salva é versionada e auditada; a proposta congela a revisão e os fatores usados.
- A calibração não automatiza magnitude/duração dos efeitos nem a complexidade dos objetivos; a contagem de alvos confirmados em Controle/Suporte, avanços/conclusões de objetivos e momentos críticos marcados vem dos eventos canônicos e é calculada pelo servidor.
- Os números deverão ser observados em campanhas reais e poderão ser revistos por nova revisão; não alterar retroativamente propostas já criadas.

## Evidência confirmada de alvos de Controle e Suporte — PR #567

- Na decisão Mestre-only de um teste D10 vinculado ao encontro, o Mestre pode selecionar até 20 personagens afetados/beneficiados por uma ação da categoria Controle ou Suporte.
- O servidor exige justificativa, resultado bem-sucedido, personagens da mesma campanha e presença de cada alvo no snapshot de participantes do encontro. A lista é incluída no evento append-only `combat_encounter_actions`; o hash do payload protege a declaração.
- A lista é validada novamente pelo sumarizador de XP. Lista duplicada, alvo fora de campanha, categoria incompatível, resultado sem sucesso ou alvo fora do encontro não compõem evidência válida.
- A tela de evidências apresenta contagens separadas de alvos confirmados para Controle e Suporte, por personagem que executou a ação e por rodada. Isso é uma declaração factual auditável do Mestre; **não mede intensidade, duração, magnitude nem alteração mecânica do efeito**.
- Essas contagens não são convertidas automaticamente em HP, impacto tático ou XP. Os pesos atuais permanecem inalterados. Até existir um motor canônico de efeitos/condições que registre magnitude e vigência, a avaliação numérica correspondente continua sob justificativa do Mestre.

## Ações táticas livres confirmadas pelo Mestre — PR #567

- O Mestre pode registrar uma ação tática legítima que não exigiu teste D10, vinculando-a a uma ficha congelada e participante do encontro ativo, categoria, rodada e descrição.
- O registro usa a tabela append-only `combat_encounter_actions`, com `requestId` idempotente, hash do payload e auditoria. Não aceita ficha de outra campanha, ficha que não esteja no snapshot do encontro ou encontro encerrado.
- O sumarizador só conta a ação livre com `impactoTaticoConfirmado = true`; preserva categoria/rodada e inclui participação no critério automático de quantidade. Ações históricas sem esse campo continuam auditáveis, mas são ignoradas no rateio sem presumir impacto nem bloquear outras contribuições.
- A ação livre só é aceita para XP quando o Mestre confirma explicitamente `impactoTaticoConfirmado = true`; sem essa confirmação, a rota rejeita o registro e a ação não pontua. O evento não cria dano, cura, absorção, alvo afetado ou sucesso de objetivo. A descrição é a justificativa auditável do impacto tático reconhecido; qualquer consequência mecânica precisa ser registrada pelo sistema próprio correspondente.


## Avanço e conclusão de objetivos confirmados pelo Mestre — PR #567

- Na decisão de um teste D10 vinculado ao encontro e classificado como `objetivo`, o Mestre pode registrar `avanco` ou `conclusao`, sempre acompanhado de justificativa.
- O servidor aceita essa declaração apenas com resultado D10 `acerto` ou `acerto_critico`, preserva-a no evento append-only do encontro e rejeita categoria divergente, falha ou justificativa ausente.
- A avaliação XP apresenta contagens separadas de avanços e objetivos concluídos por personagem e rodada. Esses eventos alimentam o critério `objetivos` automaticamente, com normalização relativa ao maior total do encontro. Cada evento de avanço ou conclusão validado conta como uma unidade. Da mesma forma, eventos com `momentoCriticoConfirmado` e justificativa alimentam o critério `momentoCritico`; cada marcação válida conta como uma unidade. Nenhuma das contagens presume magnitude, complexidade ou gravidade, nem multiplica eventos por coeficientes arbitrários.
