# Contrato de execução — sigilo sobrenatural, conhecimento legítimo e Máscara

**Estado da auditoria em 14/12/2026 — PR #558.** Este documento separa a entrega comprovada nesta PR das capacidades que continuam pendentes. A ocultação de um campo de ficha não equivale a um sistema completo de conhecimento individual.

Target release: v1.1.4  
Refs: #522, #286

## Entrega comprovada nesta PR

1. O campo configurado em `config.sangue.campoNaturezaId` é removido das projeções para terceiros, inclusive quando o campo Poder/Defeito está configurado como público.
2. Mestre recebe os diagnósticos de incompatibilidade de Poder/Defeito por natureza.
3. O titular só recebe esses diagnósticos quando também tem permissão de leitura do campo de natureza. O valor da natureza continua respeitando a visibilidade efetiva do campo.
4. Terceiros não recebem códigos nem mensagens de diagnóstico que revelem a natureza, mesmo quando os campos de Poder e Defeito têm visibilidade `todos`.
5. Diagnósticos agregados são recalculados sobre o recorte de campos visíveis quando necessário; IDs de campos privados não são expostos.
6. A validação do vínculo configurado de natureza também considera templates de NPC e só valida estruturas publicadas da campanha que realmente contenham o campo configurado.
7. A rota alternativa `GET /regras/validacao/:characterId` também aplica a visibilidade efetiva dos campos: mensagens agregadas que dependam de qualquer campo oculto não são devolvidas ao titular, e `ok`/`totalErros` refletem o recorte que ele pode consultar.
8. A mesma rota de validação completa inclui os diagnósticos de incompatibilidade de Poder/Defeito por natureza para o Mestre e para o titular somente quando ele tem acesso ao campo de natureza. Assim, o painel "Validação de fichas" não contradiz a validação apresentada na própria ficha.

Os testes de GET na branch cobrem Mestre, titular e terceiro, incluindo natureza oculta ao titular, natureza visível ao titular e coerência de `validacao.ok`. Há também cenário com exclusividade entre um Poder público e outro oculto para provar que `GET /regras/validacao/:characterId` não revela o campo reservado nem conta esse erro como visível ao titular.

### Continuidade do sigilo ao trocar o campo configurado

O PUT de configuração também protege o vínculo anterior: mudar/remover `campoNaturezaId` é recusado com HTTP 409 enquanto houver valor persistido no campo antigo em qualquer ficha da campanha (incluindo NPCs e arquivados) ou valor padrão em template publicado da campanha/global ou versão histórica ainda referenciada. A leitura do vínculo atual, a varredura e a gravação da configuração ocorrem na mesma transação. Depois de transferir/limpar valores e padrões antigos, a troca pode ser feita; a nova chave passa a ser a protegida pela projeção.

O teste HTTP dedicado verifica: troca bloqueada por valores persistidos; troca ainda bloqueada depois da limpeza dos dados quando resta um padrão de template; troca aceita após remover também o padrão antigo; e a nova chave permanece oculta para terceiros.

## Auditoria de reuso no código existente

### Memória individual de NPC

A tabela `npc_memoria` e o serviço `registrarMemoriaNpc()` já guardam, por personagem observador NPC, a fonte do fato, o canal (`presenciou`, `participou`, `informado` ou `investigou`), a confiança e o instante de aquisição. A gravação atual exige fonte pública e a documentação do módulo delimita a memória a NPCs. O fluxo de pautas registra a memória `investigou` do NPC autor após a apuração/publicação.

### Timeline da campanha

`campaign_timeline` é uma projeção compartilhada da campanha, com classificação global `publica`, `restrita` ou `privada`. Ela aponta para fontes verdadeiras e não representa, por si só, quais personagens observaram ou descobriram cada fato.

### Evidência da fonte

`civil_registry_events.memoria_evidencia` é metadado declarado pelo emissor para derivação segura de memória NPC. Não identifica uma lista de observadores nem comprova que um personagem específico descobriu a espécie de outro.

### Internet diegética

Os serviços `internet-npc.ts` e `npc-pautas.ts` já fornecem autoria diegética, fonte tipada e memória de investigação para o NPC que apurou uma notícia. Esse fluxo não equivale a leitura/ciência individual de todos os personagens nem a um mecanismo de notificação seletiva por conhecimento sobrenatural.

**Conclusão da auditoria:** há componentes reutilizáveis para memória individual de NPC, timeline e proveniência de eventos, mas não foi localizado, no contrato e nos módulos auditados, um domínio completo e comum de conhecimento de espécie por observador que cubra personagens jogadores e NPCs, projeções e notificações. A timeline global e a memória NPC existente não devem ser tratadas como se já fornecessem essa garantia. Esta PR não cria uma segunda estrutura nem simula conhecimento que ainda não foi registrado.

## Lacunas que permanecem fora da entrega #558

1. Persistir descoberta legítima da espécie por observador individual (jogador ou NPC), com alvo, evidência/fonte, canal, instante e confiança adequados.
2. Condicionar ficha/detalhe, diretório, mapa, timeline, memória, notícias/Internet e eventos/socket ao conhecimento do observador, sem inferência por canais laterais.
3. Registrar violação pública da Máscara e notificar somente os observadores elegíveis que efetivamente tomaram conhecimento.
4. Não executar caça, sentença ou eliminação automática: qualquer consequência depende de deliberação definida e autorizada pelo Mestre.
5. Condicionar identificação e comportamento de Lobisomens ao conhecimento legítimo. Regras de hostilidade, transformação, reprodução e defesa de humanos precisam seguir decisões canônicas já aprovadas; não inventar custos ou consequências.

Essas lacunas exigem uma frente própria, com auditoria dos emissores de eventos e projeções antes de alterar schema ou criar novos fluxos.

## Critérios de aceite desta PR

- A natureza não aparece para terceiros em ficha/detalhe por campo, diagnóstico ou mensagem agregada.
- Mestre e titular recebem os diagnósticos apenas nos limites de autorização definidos acima.
- Os gates de Poder/Defeito da #556 permanecem ativos; esta PR não relaxa o fail-closed para naturezas sem catálogo oficial.
- A validação de vínculo da natureza em NPC não produz falso positivo para templates sem o campo configurado.
- Testes e CI são conferidos no mesmo SHA publicado.

## Governança

Manter a PR em Draft até a revisão independente do SHA atualizada. Não fazer merge por causa de CI verde isolado. As lacunas da seção anterior não podem ser descritas como implementadas por esta PR.
