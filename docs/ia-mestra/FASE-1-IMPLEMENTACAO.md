# IA Mestra Narrativa — implementação da Fase 1

**Pull Request real:** #636  
**Identificador da iniciativa nos documentos:** PR 667  
**Branch:** `feat/pr-667-ia-mestra-narrativa`

## Entrega implementada

- Contratos TypeScript/Zod estritos para pedidos e respostas narrativas.
- Adaptador a APIs compatíveis com OpenAI Chat Completions usando o `fetch` nativo do Node, sem SDK adicional.
- Orquestrador com versão de prompt, timeout, limite de saída, validação Zod e proteção contra resposta JSON inválida.
- Montador de contexto que verifica campanha, sessão pertencente à campanha e NPC pertencente à campanha.
- Consulta apenas ao conjunto de regras ativo, mensagens públicas/do Mestre/sistema e memórias narrativas aprovadas do próprio Mestre.
- Exclusão de mensagens privadas de jogadores e de logs de auditoria antes da chamada ao modelo.
- Reuso da proveniência de `npc_memoria`; referências não são tratadas como conteúdo conhecido pelo NPC.
- Persistência em `ia_narrative_items`, separada de diário, timeline e memória individual de NPC.
- API autenticada e Mestre-only, com revalidação transacional da membership antes de salvar a geração.
- Aba da IA Mestra na campanha, somente para Mestre.
- Edição, aprovação, rejeição, exclusão e salvamento explícito de memória.
- Migration SQLite `0111_ia_narrativa` (empilhada após a 0110 da PR #635), snapshot Drizzle v7 e testes de contrato.
- Auditoria limitada a metadados operacionais; prompt e resposta não são escritos nos logs de auditoria.

## Privacidade e consentimento

A chamada externa exige **dois controles independentes**:

1. Operador do servidor define `IA_MESTRA_HABILITADA=true` e `IA_MESTRA_PERMITIR_ENVIO_EXTERNO=true`.
2. O Mestre confirma, em cada geração, o envio do pedido e do contexto permitido ao provedor configurado.

O contexto pode conter resumo da campanha, regras ativas, mensagens visíveis ao Mestre e memórias narrativas aprovadas. Mensagens privadas de jogadores, logs de auditoria e dados de outras campanhas são excluídos. A interface informa o envio antes da geração. Não inclua dados pessoais desnecessários.

## Configuração

As variáveis devem existir somente no ambiente do processo servidor, por exemplo em `servidor/.env` fora do Git, ou nas configurações seguras do host:

```dotenv
IA_MESTRA_HABILITADA=false
IA_MESTRA_PERMITIR_ENVIO_EXTERNO=false
IA_MESTRA_API_KEY=
IA_MESTRA_BASE_URL=https://api.openai.com/v1
IA_MESTRA_MODEL=
IA_MESTRA_TIMEOUT_MS=45000
IA_MESTRA_MAX_TOKENS=1800
IA_MESTRA_LIMITE_HORA=6
IA_MESTRA_PRECO_ENTRADA_USD_1M=
IA_MESTRA_PRECO_SAIDA_USD_1M=
```

Para ativar em ambiente controlado, configurar credencial e modelo Chat Completions compatível, habilitar os dois toggles do servidor e então usar o checkbox de consentimento em cada solicitação. A chave nunca deve ser versionada. O exemplo fica desligado por padrão.

Preços por milhão de tokens são opcionais. Quando definidos, e quando o provedor informa uso de tokens, a aplicação calcula uma estimativa por geração. A estimativa não é uma cobrança nem um teto financeiro: preços e eventuais taxas dependem do provedor/modelo. Sem preços configurados, nenhum custo estimado é exibido.

## API

Base: `/api/campaigns/:campaignId/ia-mestra`

| Método | Caminho | Ação |
|---|---|---|
| GET | `/` | Listar materiais privados do Mestre autenticado |
| POST | `/gerar` | Gerar e persistir rascunho pendente |
| PATCH | `/:itemId` | Editar rascunho pendente com validação integral |
| POST | `/:itemId/aprovar` | Aprovar sem publicar no jogo |
| POST | `/:itemId/rejeitar` | Rejeitar |
| POST | `/:itemId/memoria` | Copiar proposta aprovada para memória narrativa privada |
| DELETE | `/:itemId` | Excluir item próprio |

## Regras de domínio

- A IA não recebe ferramentas e não executa código ou ações de domínio.
- Nenhuma consequência gerada altera o jogo. Cada consequência exige aprovação explícita do Mestre e permanece uma proposta narrativa.
- Rolagens, testes, combate, regras, economia, HP, turnos, posições, mapas, NAV, N-VIVO e NPCs continuam sob autoridade dos motores existentes.
- O modo NPC valida o NPC dentro da campanha e consulta a proveniência existente; não cria um motor paralelo nem grava memória de NPC.
- Edições de Vampiro e Lobisomem são validadas por universo; referências a sistemas conhecidos na campanha bloqueiam mistura entre os dois.
- O contexto tem limite rígido de 18.000 caracteres. Se excedido, a geração falha sem truncar JSON/contexto silenciosamente.
- Limites atuais: seis gerações por usuário por hora (configurável), duas simultâneas por usuário, 45 segundos de timeout padrão e 1.800 tokens de saída padrão (ambos configuráveis).
- O limitador de frequência é por processo. Antes de escalar para múltiplas réplicas, deve usar armazenamento compartilhado.
- Rascunhos e memórias ficam persistidos até exclusão pelo Mestre ou remoção em cascata da campanha/usuário. Não existe expurgo automático.
- Materiais de IA são privados e **não entram no pacote JSON de exportação de campanha** nesta fase, para evitar transportar segredos pessoais do Mestre inadvertidamente. O banco local continua incluindo a tabela nos backups integrais do SQLite. A portabilidade explícita entre campanhas/instalações precisa de política própria de titularidade/consentimento.
- Não há indexação integral de PDFs/livros. O código consulta o conjunto de regras estruturado existente; RAG de obras exige origem/licença, metadados e política de armazenamento.
- Não há publicação automática para jogadores, interpretação autônoma em tempo real nem aplicação automática de consequências. Esses recursos dependem de contratos específicos de ACL de destinatários, aprovação, idempotência, auditoria e testes por motor.

## Validação e estado

A CI agora inclui o teste `test:ia-mestra`, além do build/TypeScript e das verificações oficiais de migrations. O resultado do pipeline desta atualização precisa ser consultado antes de declarar a PR pronta.

Este documento descreve somente o modo Ajudante de Mestre (Fase 1). A PR #636 implementou separadamente parte do modo Mestre IA autônomo: fila/consumidor duráveis, publicação pelo chat existente, continuidade pública, contexto reservado consentido, testes D10 públicos pendentes, reingestão de resultados públicos e eventos públicos de ciclo de combate (início, iniciativa, turno, ataques e encerramento). Isso não transforma a Fase 1 em modo autônomo nem significa que todo o escopo esteja concluído. Movimento/cena e outras ações adicionais, resultados privados/secretos, smoke test do provedor real, homologação com jogadores e revisão independente continuam pendentes.


## Isolamento de conhecimento no modo NPC

A criação/atuação de NPC usa contexto epistêmico separado: não carrega mensagens, resumos, memórias narrativas do Mestre nem definições personalizadas da campanha. A IA só recebe fatos declarados explicitamente pelo Mestre no campo de fatos conhecidos. A tabela `npc_memoria` é reaproveitada apenas para a proveniência (canal/confiança/data); seu identificador de fonte e conteúdo não recuperado nunca são tratados como conhecimento do NPC.


## Endurecimento complementar após CI verde

A revisão pós-CI adicionou mais três proteções: (1) o modo NPC não transmite nome/sistema da campanha, título/número/resumo da sessão nem identificadores internos do personagem/fontes; recebe identidade mínima, canais de proveniência e fatos explicitamente conhecidos; (2) a resposta HTTP do provedor é lida em streaming com limite rígido de 128 KiB e redirects desabilitados; (3) a chamada externa não mantém lease durante a espera, mas a persistência adquire lease curto da campanha, impedindo escrita durante restauração e permitindo que a restauração aguarde uma escrita já iniciada.

Essas alterações exigem nova execução de CI no novo HEAD; a execução integral anterior aprovada corresponde ao SHA anterior e não deve ser usada como evidência da nova revisão.

## Homologação do provedor real

O adaptador usa Chat Completions com `max_completion_tokens` e instruções no papel `developer`, sem fixar `temperature`; isso evita enviar o parâmetro depreciado `max_tokens` e parâmetros de amostragem incompatíveis com modelos de raciocínio atuais.

Depois de configurar as duas flags, a chave e o ID do modelo no `servidor/.env` privado (ou no ambiente do processo), execute na raiz do monorepo:

```powershell
npm run test:ia-mestra-provedor-real --workspace servidor
```

O diagnóstico faz uma chamada pequena ao provedor, valida a resposta pelo mesmo schema Zod da aplicação e informa modelo/uso de tokens. Ele não consulta campanha, não grava no SQLite e não cria rascunho. A chamada pode gerar cobrança de tokens. A chave nunca deve ser informada no chat, commitada ou exibida em logs.

A homologação completa da funcionalidade ainda exige uma geração real na aba IA Mestra, com consentimento por solicitação, após o diagnóstico passar.

## Contrato de resposta do provedor

A integração OpenAI Chat Completions usa `max_completion_tokens`, o papel `developer` para instruções e Structured Outputs em modo `json_schema` estrito. A resposta continua sendo validada localmente pelo Zod antes de qualquer persistência. Respostas interrompidas por limite de tokens, bloqueadas por filtro ou marcadas como recusa são descartadas; nunca viram rascunho.

Referências oficiais consultadas:
- [GPT-6.3 Astra — endpoints e recursos](https://developers.openai.com/api/docs/models/gpt-6.3-astra)
- [Chat Completions — criação e max_completion_tokens](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create)
- [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs)

A homologação automatizada da CI continua usando provedor simulado. A chamada real exige execução manual no ambiente privado configurado e não é executada no CI público para evitar dependência de chave/cobrança.
