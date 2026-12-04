# Contrato funcional — contadores de mortes por personagem

**Versão-alvo: 1.1.4 — NPCs habitantes.**

**Status:** decisões de produto encerradas após a sequência de 36 quizzes. Este documento é a especificação de referência para auditoria, implementação e homologação. Não há novos quizzes pendentes.

## 1. Objetivo

Registrar automaticamente, na ficha existente de cada personagem e no escopo da campanha correspondente, quantas mortes de outras pessoas foram atribuídas a esse personagem, classificadas pela espécie da vítima:

- **H — Humano**
- **MH — Meta-humano**
- **V — Vampiro**
- **L — Lobisomem**

O sistema deve tratar personagens de jogadores e NPCs da mesma maneira. Não criar outra ficha, outro módulo de estatísticas independente ou um sistema paralelo de mortes.

## 2. Regras de produto aprovadas

### 2.1 Contabilização e exibição

1. Uma morte só pode entrar nos contadores depois que o sistema confirmar oficialmente a morte da vítima.
2. A morte do próprio personagem não aumenta o contador desse mesmo personagem.
3. Todas as vítimas da campanha entram no escopo, sejam personagens de jogadores ou NPCs.
4. Os quatro contadores H, MH, V e L aparecem sempre na ficha, inclusive quando o valor for zero.
5. A categoria é definida pela espécie da vítima, não pela espécie de quem causou a morte.
6. Uma ação que cause várias mortes gera uma contabilização por vítima. Exemplo: uma vítima H, uma V e uma L resultam em +1 H, +1 V e +1 L para cada personagem a quem essas mortes forem atribuídas.
7. Uma morte com efeito retardado só é contabilizada quando a morte for oficialmente confirmada; a atribuição considera a cadeia causal registrada, mesmo que o responsável não esteja presente no momento do falecimento.
8. O sistema é a única autoridade de atualização dos contadores. Mestre, Dono e jogadores não podem editar os números manualmente nem chamar uma operação de ajuste direto.

### 2.2 Atribuição de responsabilidade e suspeitos

1. O sistema avalia automaticamente a participação direta e indireta usando somente ações, decisões e intenções comprovadas nos registros da campanha.
2. A avaliação não pode se basear apenas em motivo presumido, proximidade física, benefício recebido ou suspeita sem vínculo registrado.
3. Para ser incluído como suspeito contabilizado, o personagem precisa ter pelo menos um vínculo comprovado nos registros com o acontecimento.
4. Quem prepara intencionalmente uma armadilha para matar alguém pode receber a atribuição mesmo que não esteja presente quando ela for acionada.
5. Quando os registros comprovarem vínculos de vários suspeitos, mas não permitirem individualizar qual deles foi o responsável, o sistema inclui todos os suspeitos elegíveis na mesma ocorrência.
6. Atribuição a cada suspeito é integral: cada suspeito elegível recebe uma morte completa no contador correspondente. Não dividir uma morte em frações nem criar eventos de morte duplicados para cada suspeito.
7. A inclusão do suspeito ocorre imediatamente nos contadores normais; não existe um segundo contador provisório separado.
8. A contagem expressa uma atribuição operacional baseada nos registros disponíveis, não uma declaração jurídica externa. A atribuição deve permanecer rastreável para permitir correção automática quando surgirem novas evidências.

### 2.3 Correções e novas evidências

1. Se novas evidências inocentarem um personagem, o sistema remove automaticamente somente a atribuição daquele personagem. As atribuições dos demais permanecem.
2. Se novas evidências identificarem outro responsável ou participante elegível, o sistema o inclui na mesma ocorrência, sem duplicar a morte nem contabilizar novamente os personagens já vinculados.
3. Se for comprovado que a morte nunca ocorreu — por exemplo, identificação equivocada ou morte forjada — o sistema retira aquela ocorrência dos contadores de todos os personagens vinculados.
4. Se a espécie da vítima for desconhecida, a ocorrência não entra em H, MH, V ou L até a espécie ser confirmada. Não criar uma quinta categoria permanente.
5. Quando a espécie for descoberta posteriormente, o sistema atualiza automaticamente a categoria da morte já registrada, sem criar uma nova morte.

### 2.4 Campanhas, identidade e ciclo de vida

1. Os contadores são separados por campanha. Não somar automaticamente mortes de campanhas diferentes, mesmo que se trate da mesma pessoa jogadora ou de uma identidade de personagem reaproveitada.
2. Os registros pertencem ao personagem, não à conta nem ao jogador que o controla. Trocar o jogador responsável não zera, transfere ou altera os contadores.
3. Quando o personagem morrer definitivamente, seus contadores permanecem na ficha histórica.
4. Uma nova ficha criada depois da morte definitiva representa um novo personagem e começa com H=0, MH=0, V=0 e L=0. Não herda os registros do personagem anterior.
5. NPCs também possuem os quatro contadores e podem ser responsabilizados por mortes da mesma maneira que personagens controlados por jogadores.

## 3. Modelo funcional do evento

A implementação deve representar cada morte confirmada como uma ocorrência canônica única, identificada de forma estável e vinculada à campanha e à vítima.

Cada ocorrência precisa permitir recuperar, no mínimo:

- campanha a que pertence;
- vítima/personagem falecido;
- confirmação oficial da morte e referência à fonte autoritativa já existente;
- espécie da vítima, inclusive estado ainda desconhecido;
- causa/ação ou cadeia causal comprovada;
- personagens atribuídos à ocorrência (responsáveis e suspeitos elegíveis);
- evidências ou referências aos registros que sustentam cada atribuição;
- estado atual da ocorrência e histórico de correções.

**Uma morte = uma ocorrência canônica.** Se houver vários personagens atribuídos, todos ficam relacionados à mesma ocorrência. Se uma ação matar três vítimas, existem três ocorrências de morte, uma por vítima, ainda que possam compartilhar a mesma ação causal.

O histórico de auditoria deve preservar o que foi posteriormente corrigido. A correção retira o efeito da atribuição dos contadores atuais, mas não apaga silenciosamente a trilha que explica por que o número mudou.

## 4. Requisitos técnicos obrigatórios

1. **Auditar antes de alterar:** PAI deve localizar o ciclo atual de vida/morte de personagem, o modelo de ficha, as espécies canônicas, os registros/eventos e a persistência existente. Informar quais serviços, tabelas e componentes serão reutilizados.
2. **Fonte de verdade:** usar o evento oficial de morte e os registros autoritativos existentes. Não criar um segundo fluxo de morte nem inferir mortes antigas a partir de texto livre sem evidência estruturada.
3. **Sem contagem duplicada:** processamento repetido, reconexão, retry, reinicialização ou reentrega do mesmo evento não pode aumentar o contador novamente.
4. **Atomicidade:** confirmar ocorrência, vínculos de atribuição e efeito nos contadores em transação consistente. Uma falha não pode deixar ocorrência sem contador, contador sem ocorrência ou atualizações parciais entre personagens.
5. **Correções idempotentes:** inocentação, inclusão de novo responsável, correção de espécie e anulação de falsa morte podem ser processadas mais de uma vez sem corromper os totais.
6. **Escopo de campanha:** todas as leituras, gravações, eventos e consultas precisam respeitar a campanha. Não vazar nem agregar contagens entre campanhas.
7. **Espécie canônica:** reutilizar a espécie da ficha já existente. Não inferir Meta-humano por ausência de classificação ou por espécie desconhecida.
8. **Persistência e recuperação:** sobreviver a reinício, snapshot, backup/restore e reprocessamento dos eventos, sem duplicação.
9. **Compatibilidade:** personagens e campanhas existentes devem continuar funcionando. Qualquer migration deve ser mínima, segura, documentada e testada com dados legados.
10. **Sem edição manual:** não criar endpoint, botão ou permissão para editar diretamente H/MH/V/L. Ajustes resultam somente do processamento de eventos e correções autorizadas pelo domínio.
11. **Interface:** exibir os valores do servidor na ficha atual, com os quatro campos sempre presentes e zeros explícitos; não criar tela paralela.
12. **Sem backfill especulativo:** não inventar contagens históricas. Só reconstruir mortes antigas quando existir fonte auditável suficiente e regra verificável para isso.

## 5. Critérios de aceite — FILHO

A homologação independente deve provar, no mínimo:

- [ ] Os quatro contadores aparecem na ficha e começam em zero, inclusive para ficha antiga sem mortes.
- [ ] Uma morte oficialmente confirmada incrementa uma única vez a categoria da espécie da vítima.
- [ ] Humano, Meta-humano, Vampiro e Lobisomem incrementam suas categorias corretas.
- [ ] Espécie desconhecida não entra nas quatro categorias; confirmação posterior atualiza a categoria correta retroativamente.
- [ ] Morte do próprio personagem não incrementa o contador dele.
- [ ] Jogador e NPC podem ser vítimas e responsáveis; ambos recebem o mesmo tratamento.
- [ ] Uma armadilha intencional é atribuída a quem a preparou mesmo sem presença no momento da morte.
- [ ] Morte retardada só incrementa após confirmação oficial, mantendo a atribuição causal registrada.
- [ ] Uma ação com várias vítimas cria uma ocorrência por vítima e incrementa as categorias correspondentes.
- [ ] Vários suspeitos com vínculo comprovado recebem cada um a contagem integral da mesma morte, sem duplicar a ocorrência.
- [ ] Reprocessar a mesma ocorrência, em paralelo ou após reinício, não duplica valores.
- [ ] Inocentar um suspeito remove somente a atribuição dele.
- [ ] Identificar novo responsável inclui-o na ocorrência existente, sem duplicar as contagens dos demais.
- [ ] Falsa morte retira o efeito da ocorrência de todos os personagens vinculados.
- [ ] Trocar o jogador controlador mantém os registros do personagem.
- [ ] Encerrar definitivamente um personagem preserva seus contadores na ficha histórica.
- [ ] Criar ficha substituta produz quatro contadores zerados e não herda o histórico anterior.
- [ ] Campanhas diferentes mantêm totais isolados.
- [ ] Mestre, Dono e jogador não conseguem alterar manualmente os números.
- [ ] Snapshot, backup/restore e recuperação preservam os valores sem duplicação.
- [ ] Testes de regressão provam que fichas, personagens, NPCs, morte/permadeath e campanhas existentes continuam funcionando.

Além dos testes unitários e de domínio, cobrir integração/API, autorização, persistência, concorrência/idempotência e E2E da ficha.

## 6. Encaminhamento de execução

### PAI — implementação

- Fazer primeiro a auditoria arquitetural do item 4.1 e registrar o mapa de integração.
- Implementar o contrato usando a ficha, o ciclo de morte, os eventos e a persistência existentes.
- Abrir PR de código própria, pequena e revisável, sem trabalhar diretamente em `main`.
- Incluir migrations, testes, evidências da campanha/fixture real e explicação explícita de reutilização versus extensão.
- Não considerar a documentação isolada como implementação concluída.

### FILHO — homologação independente

- Preparar a matriz de cenários do item 5 antes da conclusão da implementação.
- Executar testes próprios e regressões, sem depender somente dos testes escritos pelo PAI.
- Registrar SHA exato, comandos, resultados e evidências; apontar falhas com reprodução mínima.

### INTERMEDIÁRIO — revisão adversarial

- Conferir especialmente a coerência entre suspeita, evidência registrada, atribuição integral e correção posterior.
- Tentar reproduzir duplicação por retry, concorrência, reconexão e restauração.
- Verificar isolamento por campanha, troca de controlador, permadeath e impossibilidade de edição manual.

### TÉCNICO GERAL — governança

- **Versão-alvo definida: 1.1.4 — NPCs habitantes**, alinhada ao roadmap #286. A entrega trata a morte e os registros de personagens jogadores e NPCs pelo mesmo fluxo; por isso deve integrar a fatia que introduz/povoa os NPCs habitantes, sem separar a contagem dos personagens de jogadores.
- Implementar após auditar o ciclo atual de morte e suas dependências, sem interromper nem retargetear as PRs em andamento.
- Exigir branch, proprietário, SHA, CI e evidências de homologação.
- Considerar a entrega pronta somente quando os critérios de aceite estiverem comprovados no SHA exato.

## 7. Decisões ainda técnicas (não são novos quizzes)

A implementação não deve devolver ao Dono decisões de produto já encerradas. PAI e INTERMEDIÁRIO devem resolver tecnicamente, documentando evidências:

- qual evento/serviço atual representa a confirmação oficial da morte;
- como o sistema atual registra causa, ações, decisões e intenções comprováveis;
- como a espécie canônica é resolvida e como uma alteração de classificação é persistida;
- qual mecanismo existente suporta idempotência, transação, auditoria e reconstrução dos contadores;
- como compatibilizar ocorrências anteriores sem fonte histórica confiável.

Se alguma dessas fontes ainda não existir, apresentar a menor extensão compatível com a arquitetura atual, sem sistema paralelo e sem inventar dados históricos.

## 8. Governança e prioridade

Este contrato consolida decisões de produto do Dono e define **1.1.4 — NPCs habitantes** como versão-alvo. O Técnico Geral deve refletir esse enquadramento na matriz de releases, preservando os gates e as frentes em andamento. A definição da versão-alvo não autoriza alterar prioridades da 1.1.3 em execução, integrar código em `main` antes da homologação nem declarar a release pronta sem os critérios de aceite. Não abrir Issue nova apenas para duplicar este contrato; usar a trilha de execução e as PRs previstas pela governança atual.

Referência de contexto arquitetural: [#286 — roadmap do Mundo Vivo](https://github.com/mestredsl-eng/mestreRPG/issues/286), que reserva a 1.1.4 para NPCs habitantes.
