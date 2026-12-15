# Contrato — N-XP-1: sugestão de XP para desafios Boss/MVP

Target release: v1.1.4  
Refs #522, #286

## Objetivo
Calcular uma recompensa sugerida pelo sistema para desafios Boss/MVP, mas só conceder XP após confirmação explícita do Mestre, usando a progressão e o ledger atuais.

## Reuso obrigatório
Progressão XP, ledger/histórico, encontros e iniciativa C1, cadeia C2–C4, tier NPC, personagens, participação/ações persistidas e permissões do Mestre.

## Escopo
1. Auditar os eventos de encontro/combate e as ações persistidas para definir contribuição legítima, não mera presença.
2. Produzir uma proposta explicável por participante: motivo, contribuição reconhecida, faixa/valor sugerido, desafio e estado pendente.
3. Apresentar a proposta ao Mestre para aprovar, ajustar ou rejeitar; nenhuma concessão é automática.
4. Na aprovação, lançar XP pelo serviço canônico de progressão e ledger; operação transacional, auditável e idempotente.
5. Identificar a recompensa por encontro/desafio/participante para impedir replay e duplicação.
6. Aplicar controles anti-farm: reaparecimento repetido, alternância de personagens da mesma conta, dano combinado entre aliados, participação artificial, último golpe isolado e encontros sem risco real.
7. Não premiar personagem morto/inelegível quando regras existentes vedarem a progressão; preservar histórico e justificar rejeições.

## Limites
Não criar XP/moeda paralelos, nem conceder só por presença ou último golpe. Não inventar tabela numérica: derivar sugestão do sistema de XP atual e de contrato TG, deixando parâmetros sem fonte formal bloqueados para adjudicação. O Mestre conserva a decisão final.

## Aceite
- Propostas para Boss e MVP com trilha de cálculo.
- Sem alteração de XP antes da confirmação; rejeitar/editar não altera saldo.
- Aprovação repetida/replay não duplica lançamento.
- Testes de participação, múltiplos personagens/contas, farm, encontro repetido e isolamento de campanha.
- Builds e regressões de XP/combate verdes; FILHO/INTER/TG aprovam.

Dependência: N-TIER-1 define as categorias; pode adiantar a auditoria dos serviços de XP.

## Implementação parcial publicada nesta branch
- `servidor/src/lib/xp-contribuicao-combate.ts`: função pura `resumirContribuicaoCombate` lê os snapshots de participantes e as resoluções persistidas; agrupa por characterId e calcula contagens auditáveis de ataques, etapas D10, dano efetivamente aplicado a HP, dano recebido, defesas/esquivas, rodadas e janela temporal.
- Retry com requestId é contado uma vez. Resolução legada sem requestId é preservada como linha separada, mas marca a evidência `resolucoes_sem_request_id` como incompleta; não se usa heurística temporal que possa apagar um ataque legítimo.
- A retenção atual limita `combat_encounters.data.resolucoes` a 500; encontro que atinge esse teto fica `resolucoes_no_limite_retencao` e não pode gerar proposta automática como evidência completa.
- Não há cálculo de moeda/XP, peso, bônus por morte/último golpe nem concessão. O módulo é apenas sumarização explicável; nenhuma alteração de saldo ou ledger ocorre.
- `servidor/testes/xp-contribuicao-combate.test.ts` cobre dano aplicado vs. dano bruto, retry, participação por rodada, ausência de atribuição por último golpe, ausência de requestId e truncamento.
- A CI da branch inclui `npx tsx --test servidor/testes/xp-contribuicao-combate.test.ts`.

**Limite declarado:** o snapshot de participantes preserva membershipId para jogadores, não um userId histórico imutável por resolução. O serviço futuro deve resolver/registrar identidade anti-farm de forma consistente no momento da proposta; não fundir automaticamente personagens apenas por nome nem confiar em titularidade atual para reescrever fatos passados.

## Auditoria de reuso — 2026-12-14

### Evidência persistida que já existe
- `combat_encounters` guarda participantes como snapshot com `atorId`, tipo e refId, além de campanha, estado, rodada e ordem. Não premiar apenas essa presença.
- `combat_encounters.data.resolucoes` guarda até 500 resoluções de ataque: `atacante.characterId`, `alvo.characterId`, IDs de ator, rodada, timestamp, tipo/arma, cada etapa D10, sucesso, defesa/esquiva, imunidade, dano e `danoHp.antes/depois/morte`. A escrita da resolução, economia e HP ocorre na mesma transação de ataque.
- `combat_encounters.data.economia` mantém por ator flags de ação/reação e limita ações por rodada; é útil para anti-farm/replay, mas não é em si prova suficiente de contribuição.
- `audit_logs` contém declarações C4 e eventos de combate; usar somente quando a resolução não trouxer evidência direta, nunca somar eventos duplicados do mesmo ataque.
- Progressão já tem `characters.data.__xp`, `aplicarXp()` e `xp_lotes`; `POST /xp-lote` implementa tudo-ou-nada, Mestre-only, hash de payload, requestId, ledger e auditoria. A proposta aprovada deve chamar o mesmo serviço, não criar ledger novo.
- Os eventos de ledger já aceitam `loteRequestId` e `sessaoId`; isso permite vincular concessão ao desafio e à sessão sem nova tabela financeira.

### Contribuição que pode ser calculada sem inferir intenção
A proposta pode descrever, por personagem:
1. ataques efetivamente resolvidos e aprovados por rodada;
2. etapas D10 concluídas e resultados persistidos;
3. dano final efetivamente aplicado ao alvo (não o bruto antes de armadura);
4. defesa/esquiva efetiva e dano evitado quando a resolução gravada o comprovar;
5. participação distribuída ao longo de rodadas, evitando que um único último golpe determine a recompensa;
6. vínculo do personagem ao ator e campanha no snapshot original.

Regras de proteção:
- Duplicatas/replay são deduplicados por resolução/requestId; não contar retry.
- A mesma conta usando personagens alternados precisa ser agrupada para análise anti-farm sem fundir os saldos de personagem.
- NPC, jogador, Mestre que controla NPC e personagem arquivado/morto devem ser distinguidos pelo snapshot e status efetivo ao aprovar.
- Encontro encerrado, tier e campanha devem ser revalidados no momento da aprovação; o tier não pode ser alterado retroativamente para aumentar proposta.
- Nenhuma pontuação pode usar apenas presença, iniciativa ou último golpe como critério exclusivo.

### Lacunas e ruling
- Não existe hoje uma tabela oficial de valores/coeficientes XP por tier Boss/MVP nem regra adjudicada que converta dano, testes ou objetivos em XP. Portanto a implementação não deve criar pesos ou pisos/tetos arbitrários.
- A primeira entrega segura pode registrar contribuição explicável e devolver estado `aguardando_parametros` quando a campanha não tiver configuração oficial aprovada. A aprovação do Mestre não pode transformar uma sugestão sem cálculo válido em lançamento automático.
- A proposta deve congelar o snapshot da evidência e a versão do cálculo, com requestId idempotente, para que retry/reabertura do encontro não altere a base histórica.

### Dependências
- A taxonomia comum/Boss/MVP/DEUS e o endpoint Mestre-only estão sendo implementados em #566. A PR pode avançar na auditoria/prova de contribuição; a elegibilidade financeira Boss/MVP depende de #566 validada e parâmetros TG/Dono.
- Cain/DEUS e recompensas DEUS permanecem fora deste contrato: não criar XP para DEUS sem decisão explícita.

Estado atual: sumarização parcial de contribuição implementada; fórmula/valor XP, aprovação do Mestre, persistência de propostas e concessão via ledger ainda não implementados. Nenhuma fórmula numérica foi inventada.