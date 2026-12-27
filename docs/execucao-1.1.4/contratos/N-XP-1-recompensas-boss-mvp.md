# Contrato — N-XP-1: sugestão de XP para desafios Boss/MVP/DEUS

Target release: v1.1.4  
Refs #522, #286

> **Escopo atual da PR (#567): cálculo integral dos sete critérios observáveis e fatores de rodada automatizados.** Configuração por campanha, proposta, ajuste/rejeição/aprovação e concessão idempotente pelo ledger canônico continuam Mestre-only. O servidor deriva quantidade, HP, objetivos, momentos críticos, alvos de Controle/Suporte, resultado coletivo, dificuldade e risco a partir de ações append-only, snapshots íntegros e derrota definitiva do desafio. O navegador envia apenas IDs estáveis de objetivo/marco e justificativa contextual; as métricas permanecem server-owned. Efeitos sem modelo canônico continuam sem intensidade ou duração presumidas.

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
- Retry com requestId é contado uma vez. Resolução legada sem requestId é preservada como linha separada, mas marca a evidência `resolucoes_sem_request_id` como incompleta; não se usa heurística temporal que possa apagar um ataque legítimo. Para novos ataques, a rota gera um requestId interno único quando o cliente legado não envia um, preservando hash e integridade da evidência sem exigir mudança imediata nos consumidores existentes. Movimentos são persistidos também em `combat_encounters.data.acoes`, com requestId/hash determinístico, ator, characterId efetivamente resolvido, rodada e instante; repetição idêntica é replay e conflito de payload não gera segunda ação.
- Decisões finais D10 também são persistidas em `combat_encounter_actions` (migration `0111`), append-only por encontro/sequência. `requestId` e `payloadHash` são obrigatórios; a mesma validação compartilhada é usada nos snapshots da rodada, evidência, proposta e aprovação. Exportação/restauração e leitura Mestre de detalhe/lista preservam o histórico normalizado sem voltar a crescer o JSON mutável.
- As resoluções antigas permanecem compatíveis em `combat_encounters.data.resolucoes`; novas resoluções são gravadas em `combat_encounter_resolutions`, append-only, ordenadas por `(encounter_id, sequence)`. Cada linha nova armazena `payload_hash = SHA-256(payload completo)`. O campo `payload.hash` permanece separado para validar o hash da requisição original e o replay. Leitura de combate/replay e avaliação XP verificam o hash do payload completo antes de aceitar a resolução. Leitura de combate, replay, snapshots XP, validação de morte do desafio, hash da proposta e aprovação mesclam o histórico legado com as linhas novas em ordem. Economia/HP e inserção da resolução são atômicos na mesma transação. Exportação/restauração inclui a tabela filha; o FK elimina as linhas quando o encontro é removido. Encontros antigos que já perderam registros pelo corte de 500 não podem recuperar dados que nunca foram persistidos.
- O módulo de evidência expõe `contribuicaoMinima` por ficha com contagem por tipo de ação, oportunidades consumidas, recursos gastos (Sangue, munição e Poderes) e unidades positivas. Ataques/D10/ações legítimas comprovam ação principal; defesas comprovam reação; movimentos comprovam oportunidade de movimento; ações gratuitas só contam após confirmação de impacto. A rota de proposta usa somente `unidades > 0` para elegibilidade, de modo que absorção passiva isolada não bloqueia nem recebe piso. O motor verifica coerência entre unidades, tipos, oportunidades e débitos antes de normalizar `quantidade`. O módulo de evidência não concede XP nem aplica bônus por morte/último golpe. A concessão permanece separada no fluxo de aprovação Mestre.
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
- Não existe tabela global oficial de XP por tier nem escala universal de magnitude/complexidade dos efeitos. Bases e sete pesos são configuráveis/versionados por campanha. O motor normaliza fatos observáveis por dimensão; resultado coletivo é factual após a derrota definitiva. Não cria coeficientes de complexidade para objetivos nem intensidade/duração de Controle/Suporte.
- A implementação exige configuração versionada válida por campanha. Dificuldade/risco deixam de ser digitados: são derivados por rodada dos snapshots e congelados na proposta. O rateio garante 1 XP a cada participante selecionado com ação legítima; se o total inteiro for menor que o número de participantes elegíveis, a proposta bloqueia com `total_insuficiente_contribuicao_minima`, sem criar XP.
- A proposta deve congelar o snapshot da evidência e a versão do cálculo, com requestId idempotente, para que retry/reabertura do encontro não altere a base histórica.

### Dependências
- **Concluído:** N-TIER-1 (#566) foi mesclada em `main` e fornece a classificação canônica `comum|boss|mvp|deus`, com projeções e permissões próprias. Esta PR reutiliza `characters.data.__npcTier`; não cria catálogo paralelo. O PATCH genérico de tier permite `comum|boss|mvp`, mas reserva `deus` para o fluxo especial de Cain. O motor XP calcula a base configurada de DEUS quando o desafio já possui esse tier; isso não significa que Cain/singleton e sua atribuição especial estejam implementados.
- Pelo ruling do Dono, Boss, MVP e DEUS são tiers elegíveis e seguem os mesmos critérios de contribuição, dificuldade e risco; a ordem das bases é **Boss < MVP < DEUS**. O cálculo suporta os três tiers e possui teste específico para a base DEUS configurada. A criação/identidade/singleton de Cain ainda não está entregue: #557 implementa linhagem/caixão e #558 privacidade de natureza, mas os respectivos contratos não declaram Cain completo. Como #566 reserva a promoção genérica a DEUS, não anunciar Cain nem a atribuição de DEUS por fluxo comum como concluídos. Valores absolutos e diferenças/multiplicadores numéricos continuam configuráveis por campanha e sem tabela global adjudicada.

## Implementação funcional adicionada nesta PR

- Configuração Mestre-only em `campaigns.settings.xpRecompensas`, versionada por revisão. Exige sete pesos não negativos e soma positiva, bases inteiras positivas com Boss < MVP < DEUS, multiplicadores globais positivos de dificuldade/risco e regra de arredondamento. A calibração inicial editável só vale depois de o Mestre salvar; campanhas antigas recebem peso zero nos campos novos de Controle/Suporte sem mutação automática.
- Motor puro `servidor/src/lib/xp-recompensas.ts`: normaliza sete pesos; usa médias aritméticas dos fatores automáticos por rodada; escolhe uma ficha por membership pela maior pontuação e, no empate, primeira participação; garante o piso de 1 XP por pessoa e distribui o excedente pelo método dos maiores restos sem criar XP.
- Rotas Mestre-only em `servidor/src/routes/xp-recompensas.ts`: configurar, listar encontros fechados, consultar evidência, criar proposta pendente, ajustar distribuição com motivo, rejeitar e aprovar.
- A proposta congela desafio/tier, versão da configuração, fatores e justificativas; fica em `combat_encounters.data.xpRecompensa`. Mudança de configuração invalida a aprovação da proposta antiga.
- A aprovação revalida campanha, encerramento, tier e derrota definitiva, elegibilidade das fichas, selo de pontos e associação histórica personagem/membership. Para propostas automáticas, também recalcula a fórmula versionada pelos snapshots atuais e compara fatores por rodada, indicadores canônicos e cálculo original persistido antes de tocar no ledger; qualquer divergência bloqueia a concessão. Ajustes explícitos de parcelas do Mestre permanecem válidos, pois a revalidação protege a base original e não sobrescreve o ajuste. A concessão usa `aplicarXp()`, `xp_lotes`, auditoria e transação única; requestId determinístico do encontro impede duplicação/replay.
- Para cada ficha premiada, a aprovação exige que ela continue com `status = aprovada` no momento do pagamento, além de pertencer à campanha/membership, não ser NPC/arquivada/morta e manter o selo de pontos. Ficha bloqueada, devolvida, reaberta ou em aprovação pendente não recebe XP por um encontro antigo. A homologação HTTP muda a ficha para `bloqueada`, confirma HTTP 409 e ausência de XP, restaura `aprovada` e segue com a concessão concorrente normal.
- A homologação também muda o tier canônico do desafio de Boss para MVP após a proposta e confirma HTTP 409 sem crédito; restaura o tier original antes de continuar o fluxo. A aprovação só prossegue se o tier atual for exatamente o congelado na proposta.
- Para Vampiros, HP zero/torpor não qualificam: exige caixão destruído e morte vigente. NPC precisa pertencer ao snapshot NPC do encontro e estar classificado Boss/MVP/DEUS pelo marcador canônico.
- A tela Mestre está na aba **Recompensas XP** da campanha; permite editar parâmetros, examinar evidência, criar proposta, ajustar, rejeitar e aprovar.
- A Mesa Virtual permite vincular explicitamente testes D10 TEST-1 a encontro ativo. O servidor valida ator/personagem no snapshot, turno e economia; registra tentativa pendente e só a contabiliza após rolagem real. A decisão final do Mestre substitui a faixa sugerida no cálculo de êxito.
- Ações vinculadas preservam categoria (cura, controle, suporte, objetivo, interação etc.), rodada, requestId/hash, sucesso/resultado e recursos realmente debitados. Sem vínculo a um encontro, o teste segue como teste comum de sessão e não entra no XP.
- A ação tática livre registrada pelo Mestre também aceita tentativa legítima sem efeito: a confirmação explícita impactoTaticoConfirmado=false entra somente no critério Quantidade e aparece separada nas métricas; não gera impacto de HP, cura, Controle, Suporte ou momento crítico. O registro antigo sem decisão explícita continua histórico e não é promovido retroativamente a contribuição.
- O uso de Poder em TEST-1 é identificado separadamente do débito de Sangue: a rolagem relê a ficha e o ruleset e grava a chave canônica do Poder no evento do encontro. Assim, um Poder utilizado sem cobrança de Sangue também aparece na evidência; custos e identidades não são inferidos um do outro.
- Cura/recuperação é conectada ao endpoint canônico de HP: somente após decisão final de sucesso do Mestre em Cura/Suporte, e aplicada a alvo participante do mesmo encontro, o sistema registra o delta inteiro de HP realmente recuperado (respeitando máximo e histórico). A mesma ação não pode ser aplicada duas vezes.
- A projeção das métricas apresenta por rodada ataques, defesas, testes D10/êxitos, movimentos, dano, absorção, cura aplicada, Poderes/Sangue e personagens atuantes. Metadados de hash/requestId do vínculo permanecem no servidor; a Mesa recebe apenas encontro e resultado público da cura.
- Os sete valores (`quantidade`, `impactoTatico`, `objetivos`, `momentoCritico`, `controle`, `suporte`, `resultadoColetivo`) são server-owned. Os seis primeiros vêm de eventos e métricas canônicas; resultado coletivo vale 10 após derrota definitiva do desafio. Objetivos soma avanços/conclusões D10 bem-sucedidos; momento crítico conta marcações justificadas; Controle/Suporte contam alvos confirmados em ações bem-sucedidas. O schema estrito rejeita valores de critério enviados pelo navegador.
- Testes unitários cobrem configuração obrigatória, ordem dos tiers, ausência de defaults, seleção por membership, desempate cronológico, arredondamento e maiores restos; testes de evidência cobrem ações D10, decisão divergente do Mestre, uso de Poder/Sangue e cura; homologação HTTP/SQLite cobre indicadores automáticos e evidência por rodada.

### Limites reais que ainda impedem automação integral

- A evidência automática validada cobre ataques tentados, defesas/esquivas, movimentos efetivamente gastos, testes D10 TEST-1 vinculados e ações livres explicitamente adjudicadas pelo Mestre. A quantidade é calculada no servidor por ataque + defesa + movimento + ação D10 válida + ação livre legítima; tentativa livre sem impacto entra somente em Quantidade e continua com zero impacto tático. Esquiva faz parte da defesa e não duplica a contagem.
- O impacto de HP observável é calculado como dano realmente aplicado + absorção efetiva por proteção + HP realmente recuperado em ação de Cura/Suporte aprovada pelo Mestre. O cliente não envia esses valores. Cura sem decisão final de sucesso, sem alvo participante ou repetida é recusada; o HP real, o evento de encontro e a metadata do teste são gravados na mesma transação.
- Controle/Suporte contam automaticamente alvos confirmados em ações bem-sucedidas e justificadas; cada dimensão é normalizada relativamente ao maior total do encontro. A magnitude, intensidade e duração ainda não têm evento canônico de aplicação/expiração por alvo; nenhuma duração ou força fictícia é inferida. Objetivos e momentos críticos são contagens de eventos justificados; resultado coletivo decorre da derrota definitiva.
- Dificuldade e risco são calculados no servidor por rodada a partir dos snapshots: quantidade de combatentes, tier/progressão/geração, HP atual/máximo, esquiva/proteção, pools/armas/poderes, imunidades/fraquezas e reserva de Sangue. Razões NPC/jogador são combinadas por média geométrica e quantizadas na escala discreta 0,50–2,00; os fatores ficam congelados na proposta. A recompensa usa a média aritmética de dificuldade e a média aritmética de risco, aplicadas separadamente à base do tier.
- A proposta identifica a origem como `automatica_parcial` e congela indicadores objetivos, avaliação contextual do Mestre, fatores por rodada e revisão da configuração. O saldo permanece inalterado até aprovação explícita.
- Portanto, os sete critérios, dificuldade e risco por rodada são calculados pelo servidor; **intensidade/duração mecânica de Controle/Suporte continua pendente por falta de eventos canônicos de aplicação e expiração de efeitos**.
- A seleção por membership respeita o snapshot e não soma fichas diferentes; a regra de seleção posterior permanece maior contribuição e, em empate exato, primeira participação cronológica.

## Decisões do Dono — quiz de XP (2026-12-19)

### Elegibilidade e morte
- **Condição para gerar recompensa:** só existe proposta de XP quando o Boss/MVP/DEUS é definitivamente derrotado. Encerrar, interromper, abandonar ou perder o encontro sem a derrota definitiva do desafio não habilita recompensa de XP por este contrato. Para Vampiros, a derrota só é definitiva com a destruição do caixão; HP zero/torpor isoladamente não habilitam a recompensa.
- **Ruling do Dono:** NPCs das categorias **Boss, MVP e DEUS**, incluindo **Cain**, são elegíveis e seguem os mesmos critérios de contribuição, dificuldade e risco. A exclusão anterior de DEUS/Cain está revogada. Esse é o critério de produto; a disponibilidade técnica de criação/atribuição de Cain é registrada separadamente nas dependências abaixo.
- **DEUS possui recompensa-base superior à de Boss e MVP.** Na configuração inicial executável da PR #567, as bases são Boss = 100, MVP = 150 e DEUS = 250 XP; o Mestre pode alterá-las antes de salvar a revisão da campanha. Esses valores são uma calibração inicial editável, não uma afirmação de equilíbrio empírico.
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
- Contam ações ofensivas e não ofensivas, incluindo movimentação, esquiva, defesa, interação e ações táticas. Tentativa principal legítima sem efeito conta quando consome a oportunidade de ação da rodada e é adjudicada pelo Mestre; ação gratuita sem efeito não conta.
- Toda tentativa legítima conta mesmo sem efeito, com contribuição mínima maior que zero. Uma tentativa legítima é permitida pelas regras, consome uma ação/oportunidade real, usa o recurso exigido quando aplicável e tem alvo/objetivo válido. Tentativas repetidas também contam quando cada execução é permitida.
- Cada participante selecionado com ao menos uma ação/oportunidade legítima recebe o piso de 1 XP, mesmo quando a pontuação ponderada resulta em zero. O restante do total é distribuído proporcionalmente aos sete critérios; se o total for menor que o número de participantes elegíveis, a proposta bloqueia sem exceder a recompensa nem criar XP.
- O comprovante auditável do mínimo separa tipo de ação, oportunidade consumida e recursos efetivamente gastos: ação principal (ataque, D10 ou ação legítima), reação defensiva, movimento e ação gratuita com impacto confirmado. Cada oportunidade consumida gera uma unidade de contribuição mínima; ação gratuita gera unidade somente com impacto tático real confirmado. Sangue, munição e Poderes ficam registrados a partir dos débitos/eventos canônicos e são conferidos contra as métricas, mas não multiplicam o mínimo por coeficientes não adjudicados. O piso em XP continua sendo 1 por membership selecionada.
- Proteção/absorção passiva continua compondo o indicador de impacto tático, mas não constitui sozinha ação/oportunidade elegível nem recebe o piso mínimo. Se o personagem também consumir oportunidade ou executar ação gratuita com impacto confirmado, a absorção compõe seu impacto e a contribuição mínima decorre da ação elegível.
- Ações gratuitas contam quando produzem impacto tático real, mesmo sem consumir ação/oportunidade ou recurso. Ações gratuitas sem impacto tático real não pontuam. Para tentativas sem efeito que consomem a ação principal, o Mestre usa o evento separado de ação legítima; o servidor valida a vez, impede segunda ação principal na mesma rodada e grava consumo econômico junto ao evento append-only.

### Resoluções técnicas complementares — sem nova decisão de regra

- O saldo e o histórico continuam no domínio canônico `__xp`; a concessão deve reutilizar o serviço/lote/ledger existente, Mestre-only, com transação, auditoria e idempotência. Não criar XP, moeda ou ledger paralelo.
- A concessão canônica existente valida quantidade inteira positiva. Portanto o montante total e cada parcela lançada devem ser inteiros.
- Para distribuir um total inteiro proporcionalmente às contribuições, usar o método dos maiores restos: calcular quotas exatas; atribuir primeiro a parte inteira de cada quota; distribuir os XP restantes pelas maiores partes fracionárias. Empate de resto: ordem cronológica da primeira participação; persistindo empate, identificador imutável do participante. Assim, a soma das parcelas é exatamente o total do encontro.
- Para agrupar múltiplos personagens do mesmo jogador, usar o `membershipId` preservado no snapshot do encontro. Não inferir titularidade histórica pelo proprietário atual da ficha. Se faltar identidade/ordem histórica, a proposta fica incompleta em vez de escolher arbitrariamente.
- A seleção do personagem elegível já está definida pelo Dono: maior contribuição no encontro; empate exato, primeiro personagem a participar. Nenhuma soma entre personagens e no máximo uma ficha premiada por membership.
- A elegibilidade de morte deve ser revalidada no estado canônico no momento da aprovação; para Vampiros, não tratar HP zero/derrota como morte, pois só a destruição do caixão encerra a existência.


### Parâmetros ainda não adjudicados
- Para tentativas principais legítimas sem efeito, o motor garante 1 XP por participante elegível. O piso é aplicado depois de selecionar uma ficha por membership e antes de distribuir o restante pelo método dos maiores restos. Ações gratuitas sem impacto tático confirmado continuam sem pontuação; não há criação de XP. Se o total for insuficiente para cobrir todos os pisos, a proposta retorna `total_insuficiente_contribuicao_minima`.
- Os sete critérios — quantidade, impacto de HP, objetivos, momento crítico, Controle, Suporte e resultado coletivo — têm **pesos configuráveis pelo Mestre em cada campanha**. Os pesos são não negativos, a soma precisa ser positiva e a comparação é proporcional. Configurações antigas recebem peso zero em Controle/Suporte até o Mestre salvar nova revisão.
- **[SUPERSEDIDO pela calibração de 2026-12-22 e pela implementação atual da PR #567]** O texto histórico desta seção dizia que valores/faixas e arredondamento ainda não estavam definidos. A configuração executável atual usa bases iniciais editáveis Boss/MVP/DEUS = 100/150/250 XP, multiplicadores globais de dificuldade/risco = 1, regra de arredondamento round e pesos iniciais versionados para os sete critérios. Esses valores só entram em vigor depois de o Mestre salvar a configuração da campanha; não são defaults aplicados silenciosamente. O histórico foi preservado para rastreabilidade, mas não representa o estado atual.
- Permanecem configuráveis por campanha os valores absolutos das bases e os multiplicadores globais por tier, dificuldade e risco. Continua pendente o modelo canônico que registre intensidade, duração, alvo, origem e expiração de cada efeito temporário de Controle/Suporte; sem esse evento, o XP usa somente a contagem de alvos confirmados, sem presumir magnitude.
- Não inventar parâmetros. Preservar a aprovação explícita do Mestre e o lançamento transacional/idempotente pelo serviço canônico e ledger.

## Atualização de implementação — snapshots factuais por rodada (#567)

- Ao iniciar um encontro, o servidor congela a ficha aprovada vinculada a cada ator/membership em `combat_encounters.data.__xpPersonagens`. Ataques, movimentos e demais ações posteriores resolvem a mesma identidade histórica; alterações posteriores em `updatedAt` não trocam a ficha no meio do combate.
- No início da rodada 1 e em cada avanço de rodada, é persistido um snapshot versionado em `combat_encounters.data.__xpRodadas`. Cada retrato guarda os seis grupos de fatos definidos pelo Dono: progressão/geração/tier, composição/quantidade, HP/vitalidade/defesa/armadura/proteção, atributos/perícias/armas/poderes/defeitos, sangue/capacidade/munição/ações e capacidades especiais/imunidades/fraquezas/torpor/caixão.
- Os retratos são ordenados e protegidos por SHA-256 calculado no servidor. O endpoint Mestre-only expõe os dados por rodada; o cliente não fornece nem substitui os fatos. Encontros legados sem identidade/snapshot completo ficam explicitamente incompletos e não geram proposta.
- A criação da proposta congela os hashes de todas as rodadas. A aprovação revalida integridade, sequência, cobertura de participantes e identidade congelada; mudança/remoção de snapshot depois da revisão bloqueia a concessão.
- TEST-1 conserva contagens de tentativas e resultados finais por categoria (incluindo cura, controle, suporte, objetivo e interação), tanto por personagem quanto por rodada. Cura continua usando apenas o HP efetivamente aplicado na transação canônica.
- A capacidade de Sangue vem de `resolverCapacidadeSangue()`; saldo/validade, munição e estoque vêm dos ledgers/inventários canônicos. Não se somam snapshots de fichas diferentes.

### Limite técnico que permanece bloqueado

A fórmula de fatores é versionada em `VERSAO_FORMULA_FATORES_XP = 1` e os fatores calculados são congelados na proposta. Para dificuldade, calcula a média dos NPCs e dos jogadores em cinco dimensões: quantidade; progressão (soma de estatísticas numéricas não defeito + (1/geração), quando aplicável, + ordem de tier comum=1/Boss=2/MVP=3/DEUS=4); sobrevivência máxima (HP máximo + pool de esquiva × 5,5 + valor esperado da proteção); ofensiva (soma dos pools × 5,5 + dano máximo das armas equipadas × quantidade + valores de Poder); e capacidades especiais (máx. 0,5; 1 + imunidades + valores de Poder ativo − fraquezas). A dificuldade bruta é a média geométrica das cinco razões NPC/jogador. Para risco, calcula a média geométrica de quatro razões: ofensiva total NPC/sobrevivência atual total dos jogadores; quantidade NPC/jogador; desgaste médio de HP (HP máximo/máx. 1 HP atual); e pressão média de Sangue (capacidade/máx. 1 saldo, entre perfis com ledger válido; 1 quando não aplicável). 5,5 é o valor esperado de um d10 justo; proteção usa quantidade × (lados+1)/2. Cada razão composta é quantizada para o valor permitido mais próximo entre 0,50 e 2,00. Dados ausentes, grupos ausentes ou HP não verificável bloqueiam a proposta. Controle/Suporte ainda só têm contagem de alvos confirmados, pois falta evento canônico de efeito ativo/expiração.

### Seleção explícita de várias fichas do mesmo jogador — #567

- A entrada de participante jogador aceita `membershipId` e, opcionalmente, `characterId`. Quando o mesmo jogador participa com mais de uma ficha, cada personagem precisa ser indicado explicitamente; fichas repetidas, de outra membership, de outra campanha, NPC ou não aprovadas são recusadas.
- Cada ficha explícita recebe um `atorId` próprio (`jogador:<membershipId>:<characterId>), iniciativa e economia independentes. O `refId` continua sendo a membership, permitindo agrupar as fichas para a regra de uma única recompensa por jogador.
- O servidor congela `atorId → characterId` em `combat_encounters.data.__xpPersonagens`; movimento, ataque, testes D10 e snapshots resolvem a mesma ficha histórica. Alterar `updatedAt` ou aprovar outra ficha durante o encontro não muda o vínculo.
- A proposta conserva métricas separadas por ficha e a função de cálculo seleciona a maior contribuição dentro da membership; empate exato usa a primeira participação cronológica. Nunca soma fichas e nunca paga mais de uma parcela para a mesma membership.
- Encontros legados sem `characterId` explícito seguem o ator antigo baseado na membership; o mapa de identidade ausente é tratado como legado, e não como prova de seleção múltipla. Novos encontros com seleção múltipla usam o identificador por ficha.
- Homologação HTTP/SQLite em `servidor/testes/combate-participantes-http.test.ts` cobre duas fichas da mesma membership, identidade congelada, ficha pertencente a outra membership e duplicação da mesma ficha. Testes do sumarizador validam a separação das duas identidades explícitas e rejeitam ficha divergente.

### Proteção de contribuição mínima e anti-farm por desafio definitivo

- A configuração segue o ruling original: cada um dos sete pesos é não negativo e a soma precisa ser positiva; nenhum peso individual é forçado a ser maior que zero.
- O cálculo normaliza os pesos e reserva 1 XP para cada ficha selecionada com ação legítima, mesmo quando sua pontuação ponderada é zero. O excedente é distribuído proporcionalmente.
- Depois de reservar o piso, o método dos maiores restos distribui o total restante e fecha exatamente o total disponível. Se o XP total for menor que o número de fichas elegíveis, bloqueia com `total_insuficiente_contribuicao_minima`; não cria XP nem remove participante silenciosamente.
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
| Quantidade de ações/tentativas legítimas | 0,16 | 16% |
| Impacto tático observável | 0,28 | 28% |
| Objetivos | 0,16 | 16% |
| Momento crítico | 0,08 | 8% |
| Controle — alvos confirmados | 0,10 | 10% |
| Suporte — alvos beneficiados confirmados | 0,10 | 10% |
| Resultado coletivo | 0,12 | 12% |
| **Total** | **1,00** | **100%** |

O impacto tático recebe a maior participação porque é o sinal mecânico de HP observável mais forte; quantidade reconhece participação legítima sem transformar repetição em dano; objetivos, momento crítico, Controle e Suporte reconhecem fatos registrados sem presumir complexidade, gravidade, intensidade ou duração; resultado coletivo registra a vitória definitiva.

Todos os sete critérios entram em escala comparável de 0 a 10. Quantidade, impacto tático, objetivos, momento crítico, Controle e Suporte são indicadores brutos normalizados proporcionalmente ao maior valor daquela dimensão entre os participantes (maior valor = 10; ausência = 0). Objetivos soma eventos confirmados de avanço/conclusão; momento crítico soma ações marcadas e justificadas; Controle/Suporte somam alvos confirmados em ações bem-sucedidas. Resultado coletivo vale 10 quando o desafio é definitivamente derrotado. Os pesos configurados são aplicados depois da normalização.

### Bases iniciais por tier

- Boss: **100 XP**
- MVP: **150 XP**
- DEUS: **250 XP**

A ordem é estritamente crescente. Os valores são pontos de partida configuráveis por campanha, não um direito automático por derrotar o NPC.

### Dificuldade e risco por rodada

A escala inicial permitida permanece discreta: **0,50; 0,75; 1,00; 1,25; 1,50; 1,75; 2,00**. O servidor deriva automaticamente um fator de dificuldade e um de risco por rodada a partir dos snapshots íntegros; o Mestre não os digita. 1,00 é neutro; 0,50/0,75 reduzem e 1,25–2,00 aumentam progressivamente. Multiplicadores globais independentes continuam configuráveis na campanha e começam em 1,00.

### Fórmula inicial

`XP total = base do tier × média(dificuldade por rodada) × média(risco por rodada) × multiplicador global de dificuldade × multiplicador global de risco`

O total é arredondado segundo a regra configurada. O rateio entre personagens usa os sete critérios normalizados, método dos maiores restos e desempate cronológico. O motor reserva primeiro 1 XP para cada personagem selecionado com ação legítima e distribui o restante pelos pesos. Se o total for menor que a quantidade de participantes elegíveis, a proposta bloqueia sem criar XP.

### Salvaguardas

- O formulário recebe a sugestão apenas para revisão; não grava configuração ao abrir a tela.
- O Mestre pode alterar pesos, bases e multiplicadores antes de salvar.
- O servidor valida a escala de dificuldade/risco, não apenas o navegador.
- A configuração salva é versionada e auditada; a proposta congela a revisão e os fatores usados.
- A calibração não automatiza intensidade/duração dos efeitos; conta automaticamente alvos confirmados de Controle/Suporte, avanços/conclusões de objetivos, momentos críticos e vitória coletiva. Dificuldade e risco são calculados por rodada a partir dos snapshots imutáveis.
- Os números deverão ser observados em campanhas reais e poderão ser revistos por nova revisão; não alterar retroativamente propostas já criadas.

## Evidência confirmada de alvos de Controle e Suporte — PR #567

- Na decisão Mestre-only de um teste D10 vinculado ao encontro, o Mestre pode selecionar até 20 personagens afetados/beneficiados por uma ação da categoria Controle ou Suporte.
- O servidor exige justificativa, resultado bem-sucedido, personagens da mesma campanha e presença de cada alvo no snapshot de participantes do encontro. A lista é incluída no evento append-only `combat_encounter_actions`; o hash do payload protege a declaração.
- A lista é validada novamente pelo sumarizador de XP. Lista duplicada, alvo fora de campanha, categoria incompatível, resultado sem sucesso ou alvo fora do encontro não compõem evidência válida.
- A tela de evidências apresenta contagens separadas de alvos confirmados para Controle e Suporte, que alimentam automaticamente os dois critérios com pesos próprios configuráveis.
- As contagens de alvos confirmados entram automaticamente nos critérios ponderados de Controle e Suporte segundo os pesos salvos na campanha. Elas não são convertidas em HP nem presumem magnitude, duração ou intensidade. A implementação depende de evento canônico futuro para medir aplicação/expiração de efeito.

## Ações táticas livres confirmadas pelo Mestre — PR #567

- O Mestre pode registrar uma ação tática legítima que não exigiu teste D10, vinculando-a a uma ficha congelada e participante do encontro ativo, categoria, rodada e descrição.
- O registro usa a tabela append-only `combat_encounter_actions`, com `requestId` idempotente, hash do payload e auditoria. Não aceita ficha de outra campanha, ficha que não esteja no snapshot do encontro ou encontro encerrado.
- O sumarizador só conta a ação livre com `impactoTaticoConfirmado = true`; preserva categoria/rodada e inclui participação no critério automático de quantidade. Ações históricas sem esse campo continuam auditáveis, mas são ignoradas no rateio sem presumir impacto nem bloquear outras contribuições.
- A ação livre só é aceita para XP quando o Mestre confirma explicitamente `impactoTaticoConfirmado = true`; sem essa confirmação, a rota rejeita o registro e a ação não pontua. O evento não cria dano, cura, absorção, alvo afetado ou sucesso de objetivo. A descrição é a justificativa auditável do impacto tático reconhecido; qualquer consequência mecânica precisa ser registrada pelo sistema próprio correspondente.


## Tentativas principais legítimas sem efeito — PR #567

- O Mestre pode registrar uma tentativa não-D10 permitida pelas regras quando ela consome a ação principal do ator da vez, mesmo que a resolução não produza efeito.
- A rota Mestre-only valida o encontro ativo, o ator corrente, a ficha congelada, o estado de torpor e a economia da rodada. Uma ação principal já consumida bloqueia novo registro naquela rodada; o próprio evento marca o consumo na mesma transação.
- O evento usa tipo próprio `acao_legitima`, categoria, descrição/justificativa, rodada, ator e ficha, requestId idempotente e hash append-only. O Mestre não pode escolher outro personagem fora da vez nem indicar impacto, dano, cura, alvos, Controle, Suporte, objetivo ou momento crítico neste tipo de evento.
- O sumarizador inclui a tentativa somente no critério Quantidade e na contribuição mínima; impacto tático e os demais critérios permanecem zero. A tela exibe separadamente as tentativas principais sem efeito.
- A rota de ação tática gratuita permanece separada: só pontua quando o Mestre confirma impacto tático real. Ações gratuitas sem impacto não são convertidas em XP.

## Avanço e conclusão de objetivos confirmados pelo Mestre — PR #567

- Na decisão de um teste D10 vinculado ao encontro e classificado como `objetivo`, o Mestre pode registrar `avanco` ou `conclusao`, sempre acompanhado de justificativa, ID estável do objetivo e ID único do marco (minúsculas, números, ponto, hífen, dois-pontos ou sublinhado; até 80 caracteres).
- O servidor aceita essa declaração apenas com resultado D10 `acerto` ou `acerto_critico`, preserva os IDs no evento append-only e rejeita categoria divergente, falha, justificativa ausente ou identificadores parciais/malformados.
- O mesmo par objetivo/marco só pode ser registrado uma vez por encontro, mesmo depois que a ação sai do JSON pendente e passa ao ledger normalizado. Após a conclusão de um objetivo, novos avanços ou conclusões desse objetivo são recusados. A validação ocorre dentro da transação que efetiva a decisão D10.
- A avaliação XP apresenta contagens separadas de avanços e objetivos concluídos por personagem e rodada. Eventos com IDs estáveis alimentam o critério `objetivos` sem duplicar marcos; eventos históricos sem IDs continuam legíveis para compatibilidade. Da mesma forma, eventos com `momentoCriticoConfirmado` e justificativa alimentam o critério `momentoCritico`; cada marcação válida conta como uma unidade. Nenhuma das contagens presume magnitude, complexidade ou gravidade, nem multiplica eventos por coeficientes arbitrários.


## Plano de conclusão — atualização 2026-12-22

A implementação atual da N-XP-1 está funcional no escopo de evidências disponíveis e concessão Mestre-only. As lacunas abaixo foram separadas em entregas próprias para não simular identidade, magnitude de efeito ou identidade narrativa de Cain:

- **Anti-farm entre contas independentes:** permanece explicitamente fora da cobertura atual. Só memberships da mesma conta/membership são agrupadas hoje; não há inferência por nome, username ou e-mail. Continuação rastreada em [N-XP-2 (#637)](https://github.com/mestredsl-eng/mestreRPG/issues/637), que exige vínculo opt-in, consentimento das duas contas, convite de uso único, revogação auditável e aplicação apenas às propostas futuras.
- **Ciclo canônico de efeitos:** Controle/Suporte contam alvos confirmados, mas não medem intensidade, magnitude, duração, acúmulo ou expiração. Continuação em [N-EFEITOS-1 (#638)](https://github.com/mestredsl-eng/mestreRPG/issues/638), dependente de eventos append-only de aplicação/renovação/remoção/expiração/resistência.
- **Cain e tier DEUS:** o cálculo XP aceita um desafio que já tenha tier deus, mas não cria nem garante a identidade singleton de Cain nem a promoção especial. Continuação em [N-CAIN-1 (#639)](https://github.com/mestredsl-eng/mestreRPG/issues/639), integrada às dependências #557, #558 e #566.
- **Calibração empírica:** bases e pesos são uma calibração inicial editável, não um balanceamento comprovado em mesa. Simulações determinísticas, matriz de cenários e relatório de sensibilidade ficam em [N-XP-3 (#640)](https://github.com/mestredsl-eng/mestreRPG/issues/640). Nenhuma simulação pode lançar XP real ou alterar silenciosamente a configuração.

Essas quatro entregas são complementares e não devem ser consideradas concluídas apenas pela existência dos issues. Cada uma precisa de implementação, testes e revisão próprios. A PR #567 permanece Draft até que suas próprias suítes obrigatórias terminem verdes e o delta seja revisado; as entregas de efeitos, identidade cross-account e Cain não devem ser incluídas artificialmente como se já estivessem implementadas nesta PR.


### Ordem canônica de morte vampírica na recompensa XP

- A morte definitiva exige HP zero e destruição do caixão pessoal, em qualquer ordem. Se o caixão for destruído primeiro, a epoch canônica de morte é registrada quando o HP chega a zero; se o HP chegar a zero primeiro, a morte só é registrada quando o caixão é destruído.
- A proposta exige que a destruição do caixão e a morte vigente ocorram dentro da janela do encontro e bloqueia epoch anterior à destruição. Igualdade de timestamps não é obrigatória.
- A homologação HTTP/SQLite cobre os dois caminhos válidos, inclusive caixão→HP.
