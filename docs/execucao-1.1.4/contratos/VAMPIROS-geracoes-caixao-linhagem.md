# Contrato de execução — feat(vampiros): gerações, caixão pessoal e morte definitiva por linhagem

Este contrato governa a implementação da v1.1.4. A branch contém uma primeira fatia funcional descrita abaixo, mas a entrega permanece **parcial e em homologação**. Não retirar Draft enquanto todos os critérios restantes e os gates no mesmo SHA não estiverem aprovados.

Target release: v1.1.4
Refs #522, #286

## Objetivo
Implementar o ciclo de vida vampírico aprovado: gerações, caixão pessoal, morte definitiva e propagação pela linhagem.

## Reuso obrigatório
Fichas/espécie existentes, `__morte` e `avaliarMorte` em `morte.ts`, ocorrências `death_occurrences`, caminho canônico de HP/dano `combate-vida.ts`, inventário/Acervo e auditoria.

## Auditoria do código atual (2026-12-14)
- Morte: `avaliarMorte` em `servidor/src/lib/morte.ts` declara epoch para HP <= 0 em qualquer espécie; os escritores canônicos são `routes/personagens.ts` e `lib/combate-vida.ts`. A extensão vampírica deve entrar antes desse único avaliador, sem segundo sistema de morte, contador ou timeline.
- Histórico: `death_occurrences` em `servidor/src/lib/mortes.ts` já tem deduplicação física por campanha/vítima/morteEm, atribuições e estados ativo/anulado; a morte definitiva deve chamar esse fluxo apenas uma vez.
- Caixão: `inventory_entries` já fornece item por personagem, quantidade, condição e JSON `data`; `patrimonio.ts` oferece POST/PATCH/DELETE/transferência em transações. Não há tabela de caixão nem item especial/template de caixão no Acervo atual.
- Propriedade física: `properties` representa casa/apartamento/terreno, mas não possui semântica de caixão.
- Linhagem: `characters.data` é parte do estado exportado/restaurado e pode guardar metadata reservada sem nova tabela, mas não existe hoje relação canônica de progenitor/descendente, geração ou vínculo genealógico no schema/rotas.
- Registro civil: `civil_records.dataNascimento` existe, mas não há mãe/pai/genitor nem fluxo de nascimento/reprodução. Não inferir parentesco do texto livre, nome ou registro civil incompleto.

### Desenho de persistência sem sistemas paralelos
- Caixão deve ser item especial do inventário padrão, com metadata server-managed `__caixaoVampirico` e vínculo a exatamente um proprietário Vampiro. O Mestre não deve conseguir mover esse item para satisfazer a condição de outro Vampiro.
- `characters.data.__vampiro` mantém progenitor, geração, ID do item-caixão e fato persistente de destruição. A exclusão intencional do item marca a destruição no personagem na mesma transação antes de remover a linha; transferir, reduzir quantidade ou alterar a identidade do item é proibido.
- As duas ordens (HP 0 antes do caixão; caixão destruído antes do HP 0) convergem para um helper transacional que consulta o mesmo vínculo. Só a convergência dos dois fatos cria a epoch canônica `__morte` e ocorrência única.
- Export/import/restore devem conservar os dados reservados e reconciliar a referência fraca ao item; se o item faltar sem evento de destruição, falhar fechado (não presumir caixão destruído).

### Rulings do Dono — torpor, caixão e despertar (2026-12-19)

As decisões abaixo foram fornecidas explicitamente pelo Dono e substituem as lacunas de regra anteriores. São vinculantes para a implementação; não são evidência de que o código já esteja pronto.

### Duração por geração

| Geração | Duração do torpor |
|---:|---:|
| 1ª | 1 noite |
| 2ª | 2 noites |
| 3ª | 3 noites |
| 4ª | 4 noites |
| 5ª | 5 noites |
| 6ª | 6 noites |
| 7ª | 7 noites |
| 8ª | 8 noites |
| 9ª | 9 noites |
| 10ª | 12 noites |
| 11ª | 13 noites |
| 12ª | 14 noites |
| 13ª | 15 noites |

Regra geral: para gerações de 1 a 9, a duração é igual ao número da geração. A partir da 10ª, a duração é geração + 2 noites (10ª = 12; 11ª = 13; 12ª = 14; e assim sucessivamente).

A contagem começa quando o vampiro é colocado dentro do próprio caixão. O tempo deve ser contado pelo relógio canônico do mundo/N-VIVO, sem criar um relógio paralelo.

### Consciência e dano durante o torpor

- O vampiro permanece consciente, mas não consegue se movimentar.
- Durante o torpor, somente danos especiais podem afetá-lo: fogo, luz solar, armas ou objetos consagrados e poderes/ataques sobrenaturais.
- Esses danos são aplicados normalmente, mas não despertam o vampiro; ele continua em torpor.
- Se chegar a 0 pontos de vida durante o torpor, permanece em torpor até o fim do prazo.

### Despertar e sangue

- Contam-se somente noites completas transcorridas depois de o vampiro ser colocado dentro do próprio caixão.
- Ao terminar o prazo, o vampiro desperta automaticamente. No despertar normal, retorna com **25% do HP máximo**, conforme ruling anterior do Dono.
- Exceção: se chegar ao fim do prazo com 0 pontos de vida, não desperta automaticamente. Precisa receber 1 ponto de sangue para despertar.
- Esse sangue pode vir de qualquer criatura, exceto outro vampiro. Sangue armazenado também é válido, e qualquer método de fornecimento funciona.
- Ao despertar por essa exceção de 0 HP, retorna com **1 ponto de vida**. A recuperação dos demais pontos segue as regras normais de cura. Esta condição especial não substitui os 25% do despertar normal.

### Transporte e interrupção

- O vampiro pode ser transportado dentro do próprio caixão.
- Abrir o caixão sem retirar o vampiro de dentro não interrompe o torpor.
- Transportar o vampiro sem o caixão interrompe o torpor e descarta todo o progresso já acumulado.
- A nova contagem integral só começa quando o vampiro é colocado novamente dentro do próprio caixão.

### Consequência para a implementação

O domínio deve persistir o início efetivo da contagem na colocação do vampiro no caixão, consumir o prazo por geração usando o relógio canônico e processar despertar/sangue/HP de forma transacional e idempotente. A interrupção por retirada do caixão deve zerar o progresso; o retorno ao caixão inicia um prazo integral novo. Não tratar apenas o timestamp atual de HP 0 como se provasse quando o vampiro foi colocado no caixão.

## Estado da implementação nesta branch

HEAD funcional em desenvolvimento: geração do vínculo progenitor/caixão e gate de morte estão implementados em código, ainda sujeitos à CI/homologação.

- Novo domínio `servidor/src/lib/vampiros.ts`: lê metadata reservada estrita, identifica espécie pela ficha/ruleset canônicos, exige destruição explícita para converter HP 0 em morte definitiva e centraliza a criação da epoch/notícia/auditoria/ocorrência. **HP 0 não inicia o torpor automaticamente**; o avaliador deixa a morte pendente sem fabricar um horário de entrada no caixão. A colocação física no próprio caixão inicia o prazo com qualquer HP, permitindo o despertar normal a 25%.
- O estado server-managed `__vampiro.torporDentroCaixao` + `torporInicioMundoMs` registra explicitamente a presença no caixão e o instante do relógio de MUNDO. Snapshots antigos com `torporIniciadoEm` não são tratados como prova de entrada física; o campo fica somente para leitura compatível.
- `POST /api/characters/:id/vampiro/torpor` permite ao Mestre registrar `acao: "colocar"` (exige caixão pessoal íntegro e item vinculado; não exige HP 0) ou `acao: "retirar"`. A entrada repetida é idempotente e preserva o primeiro instante; retirar limpa o timestamp e todo o progresso, de modo que a próxima entrada inicia do zero. Ambas as transições têm auditoria transacional.
- O painel `Vida.tsx` expõe ao Mestre os controles para colocar/retirar o Vampiro do próprio caixão e, enquanto está em torpor, classificar manualmente a origem do dano. Os campos de estado/controle são ocultados dos demais observadores; a API continua validando propriedade e permissão.
- `materializarTorporVampiricoNaTx` roda no avanço canônico do relógio, sem timer paralelo ou catch-up offline. Conta somente noites inteiras de 20h a 6h que começaram depois da entrada no caixão; duração por geração é 1–9 = geração e 10+ = geração + 2.
- Ao vencer o prazo, o vampiro desperta com 25% do HP máximo. Se estiver em 0 HP, permanece em torpor aguardando 1 ponto de sangue com origem comprovada de criatura não vampírica; o sistema debita exatamente 1 ponto do lote elegível e desperta com 1 HP. Saldo legado, ajuste manual, crédito sem doador ou ledger inválido não comprovam origem e não podem satisfazer a exceção.
- Durante torpor, o endpoint Mestre-only de HP bloqueia cura, ajuste e dano comum. Só aceita dano classificado como fogo, luz solar, consagrado ou sobrenatural. A classificação vem de declaração de cena assinada pelo Mestre ou da definição canônica do item no Acervo; JSON livre de inventário não concede a exceção. No combate, o vampiro em torpor não pode atacar nem esquivar; as quatro fontes especiais atravessam a imunidade geral V/L somente enquanto o alvo está em torpor. Fora do torpor, a imunidade de espécie permanece inalterada.
- A simulação autônoma de NPC suspende necessidades, rotina e viagem durante torpor; o combate bloqueia ataque, movimento e esquiva do vampiro imobilizado.
- `POST /api/characters/:id/vampiro/caixao` (via router de patrimônio): Mestre vincula um item existente do próprio inventário; raiz recebe geração 1, descendente recebe geração do progenitor + 1. Vínculo rejeita personagem não Vampiro, item compartilhado/reutilizado/equipado, progenitor morto ou linhagem órfã/cíclica.
- `PATCH`, transferência e equipagem bloqueiam o item-caixão; `DELETE` exige Mestre e grava a destruição no personagem na mesma transação antes de excluir o item. Se HP já for 0, a mesma transação gera a morte definitiva; se HP ainda for maior que 0, a destruição persiste e a morte só será criada quando HP chegar a 0.
- Escritores de HP em `routes/personagens.ts` e `lib/combate-vida.ts` usam o gate canônico. A cascata percorre apenas relações progenitor→descendente persistidas, cria epochs/ocorrências canônicas para descendentes vivos e não altera HP nem divulga a causa sobrenatural na notícia pública.
- Restore externo remove as chaves reservadas do pacote recebido e rederiva apenas o que pode ser provado; restore interno conserva o estado server-managed. A projeção pública de NPC remove `__vampiro`; GET de inventário omite o marcador do caixão.

### Pendências antes de Ready

- Homologar os dois caminhos (HP→caixão e caixão→HP), exclusão atômica, retry, restore interno/externo, campanha cruzada, pai/filho, cadeia de linhagem, NPC e regressões gerais.
- Confirmar o comportamento de cascata quando um descendente já está morto/revertido e provar que ancestrais/irmãos não são afetados.
- Cain único por campanha, HP >500, +2 e sigilo completo permanecem no escopo da #566; não duplicar a implementação aqui nem anunciar esse requisito como entregue.
- **Integração NAV acrescentada nesta revisão:** ao autorizar `POST /deslocamentos/:id/decidir`, o Mestre pode declarar `transportaCaixaoPessoal: true`. O servidor valida que o personagem está dentro do próprio caixão e que o item vinculado permanece no inventário do personagem com o marcador server-managed íntegro. No início efetivo da viagem, o progresso é preservado somente quando essa declaração validada acompanha a viagem; sem ela, a transição de retirada zera `torporInicioMundoMs`. O reposicionamento administrativo usa a mesma regra: por padrão interrompe; só preserva com `transportaCaixaoPessoal: true` e validação do caixão. O dado da decisão fica em campo interno de `travel_requests.data`, sem ser incluído na projeção pública do pedido, e a auditoria registra se houve interrupção ou transporte do caixão.
- Cain ainda não possui identidade canônica/singleton implementado: a #566 declara explicitamente que ele não foi criado. A imunidade à luz solar é exclusiva de Cain; portanto, não inferir imunidade para qualquer personagem da geração 1. Até a identidade canônica de Cain existir, todos os Vampiros atualmente cadastrados permanecem vulneráveis à luz solar. Integrar a exceção individual quando o singleton/ID de Cain for implementado, sem expor sua identidade por canais laterais.
- **Proveniência de sangue implementada nesta branch:** `__sangue.fontes` mantém lotes e quantidade restante por origem; o fluxo `sangue:recuperar` exige `doadorCharacterId` quando a natureza deriva `alimentar`, resolve esse personagem dentro da mesma campanha e transação, verifica ficha/ruleset e rejeita Vampiro pelo resolver canônico (inclusive metadata `__vampiro`). A espécie/categoria é gravada no lote e no uso idempotente; reusar `requestId` com doador/categoria diferentes gera conflito. Débitos comuns consomem lotes em FIFO; despertar em 0 HP consome somente lote de origem comprovadamente não vampírica. Créditos antigos, ajustes manuais e entradas sem doador viram origem desconhecida e não servem para despertar. **Limite restante:** este primeiro fluxo registra alimentação declarada com doador validado; ainda é necessário ligar qualquer outro mecanismo de entrega/estoque de sangue ao mesmo contrato de proveniência, sem aceitar IDs/categorias arbitrários do cliente nem creditar estoque inexistente.
- Inconsistências em metadata reservada, presença no caixão, item vinculado ou marcador server-managed geram um único registro administrativo `vampiro_estado_inconsistente` por personagem/motivo. O gate continua fail-closed: não presume destruição, não cria morte e mantém `reconciliacao_mestre_pendente` até tratamento explícito. A homologação cobre metadata ausente e marcador corrompido, incluindo deduplicação entre ticks.
- Homologar os fluxos físicos NAV com/sem o próprio caixão, inclusive autorização inválida, item ausente/adulterado, reposicionamento, cancelamento após início, restore e auditoria; validar também permissões Mestre-only, relógio pausado, saltos que cruzem o prazo, retry, dano especial, campanha cruzada, fluxo HP→caixão/caixão→HP e regressões gerais.
- Não há regra numérica por geração; não introduzir bônus por geração sem adjudicação.

## Escopo desta PR
1. Auditar como espécie, criador/progenitor, geração e propriedade de objetos já são representados.
2. Registrar a relação progenitor→descendente e a geração: Cain é 1ª; cada descendente fica uma geração acima de seu criador.
3. Determinar a posse/vínculo do caixão pessoal usando inventário/itens canônicos; sem caixão paralelo.
4. Fazer a morte definitiva depender de HP 0 e destruição do caixão, em qualquer ordem. HP 0 com caixão intacto não cria morte definitiva nem inicia a contagem do torpor; a contagem só começa quando o vampiro é efetivamente colocado dentro do próprio caixão, independentemente do HP, e retirada sem o caixão zera o progresso.
5. Na morte definitiva do progenitor, encerrar a linhagem descendente em cascata, com ocorrência idempotente por personagem.
6. Preservar história, atribuição de morte e trilha de auditoria.

## Limites
Não inventar modificadores numéricos para gerações superiores; a diferença de poder é qualitativa até decisão formal. Não matar linhagem só porque o HP chegou a zero. Não usar morte automática por violação da Máscara.

## Aceite
Testes em ordem HP→caixão e caixão→HP; caixão de terceiro não satisfaz requisito; retry não duplica morte; cascata encerra apenas descendentes da linhagem; backup/snapshot/restore mantém vínculos e histórico. Também exigir teste de transferência/edição/redução do item-caixão bloqueada e prova de que a exclusão intencional registra a destruição atomicamente.

**Ruling de torpor resolvido em 2026-12-19:** duração por geração, início/pausa/reset no caixão, danos especiais, condição de despertar, sangue e HP de retorno estão definidos na seção acima. O bloqueio restante é de implementação e homologação, não de decisão de regra. A ausência de fluxo de nascimento/parentesco não autoriza inventar reprodução ou tabela genealógica; manter essa parte marcada como pendente, se o domínio não for fornecido.

## Governança
PAI implementa; FILHO homologa independentemente; INTER audita efeitos colaterais, segurança e escopo; TG adjudica lacuna real de regra; GerExec controla CI, upgrade e integração. Merge somente após os gates obrigatórios no mesmo SHA.