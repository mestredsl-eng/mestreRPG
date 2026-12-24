# Contrato — N-XP-2: vínculo consentido entre contas para anti-farm

Target release: v1.1.4  
Issue: #637 · Implementação: PR #641 · Complementa N-XP-1 (#567)

## Objetivo e limite

Impedir que duas ou mais contas independentes contornem o limite de uma ficha premiada por pessoa no rateio de XP, sem tentar descobrir identidade civil por nome, username, e-mail, IP, dispositivo ou titularidade presumida.

A associação é **global entre contas**, não pertence a uma campanha. Ela só existe depois de convite e aceite autenticados; não há associação automática nem heurística. Duas contas não vinculadas continuam independentes, mesmo que possam pertencer à mesma pessoa.

## Fluxo e estados

- **Pendente:** uma conta ativa cria convite direcionado a um username existente. O código tem 256 bits aleatórios, é mostrado uma única vez, possui validade de 1 a 72 horas e só é persistido como SHA-256.
- **Ativo:** somente uma sessão autenticada da conta destinatária pode aceitar o código correspondente. O remetente não pode aceitar em nome do destinatário. O par ordenado é único enquanto houver convite pendente ou vínculo ativo.
- **Revogado:** qualquer participante pode revogar um vínculo ativo. A conta destinatária pode recusar um convite pendente; a conta remetente pode cancelar o convite. Revogação, recusa e cancelamento preservam a linha histórica e geram eventos de auditoria distintos.
- Convite expirado, adulterado, consumido, destinado a outra conta ou sem autenticação não cria vínculo. Replays não duplicam transição nem auditoria.

Os vínculos ativos formam componentes transitivos: A–B e B–C pertencem ao mesmo grupo anti-farm, mesmo quando B não participa da campanha/encontro avaliado. Só se comparam as fichas que possuem evidência elegível no encontro em avaliação.

## Regra para propostas XP

1. Ao criar a proposta, o servidor resolve as memberships dos participantes elegíveis e consulta todas as arestas globais ativas.
2. O grupo por ficha e o hash dos titulares históricos de membership são congelados na avaliação da proposta. O retrato não armazena IDs de conta em claro.
3. A seleção de ficha usa o contrato N-XP-1; entre fichas do mesmo grupo consentido apenas a maior contribuição é elegível, com desempate cronológico já definido pelo N-XP-1.
4. Na aprovação, o servidor valida a integridade e a completude do retrato congelado. Proposta sem retrato, com mapa/hash divergente ou titularidade de membership alterada é bloqueada com HTTP 409 e precisa ser recriada.
5. Criar, aceitar ou revogar um vínculo depois da proposta não modifica o retrato histórico. Só propostas criadas depois da mudança usam a nova topologia.
6. Aprovação ajustada pelo Mestre também respeita o limite de uma ficha por grupo congelado. O navegador nunca escolhe IDs de identidade nem fornece o mapa de grupos.

## Privacidade e minimização de dados

- Finalidade exclusiva nesta entrega: aplicar o limite de recompensa anti-farm de XP. O vínculo não concede acesso a campanhas, personagens, mensagens, e-mails, sessões ou dados privados da outra conta.
- O convite localiza a conta pelo username informado. A listagem autenticada retorna somente registros em que a conta atual é participante e os campos de resumo permitidos da outra conta (id interno, username e nome de exibição); não retorna e-mail, segredo do convite ou hash do token.
- O código de convite só aparece na resposta de criação e na interface da conta remetente até ser ocultado. O servidor guarda apenas o hash SHA-256 do código.
- A tabela mantém IDs internos das duas contas, autoria do convite, destinatário, estado, validade e timestamps de aceite/revogação. A auditoria guarda o autor, a ação e referências internas necessárias à trilha; não guarda o código em claro.
- Nas propostas XP são persistidos hashes estáveis do grupo e do titular de membership, vinculados às fichas avaliadas; os IDs de usuário não são gravados em claro nesse retrato.
- A consulta é autenticada e restrita às duas pontas. Terceiros recebem lista vazia e não conseguem revogar o registro. Não há endpoint público para enumerar relações.
- O alcance global deve ser informado antes da criação: aceitar o vínculo compartilha o limite de uma ficha nas propostas novas de XP em todas as campanhas em que ambas as contas participem. A associação não compartilha conteúdo entre campanhas.
- A revogação encerra o efeito para propostas novas, mas não apaga auditoria nem altera propostas já congeladas/aprovadas. Isso é necessário para preservar a explicabilidade do rateio histórico.
- Exclusão de uma conta remove vínculos pela FK ON DELETE CASCADE, mas audit_logs.actor_id possui FK própria com comportamento NO ACTION. Portanto, não presumir que os eventos de auditoria sejam apagados ou anonimizados junto com o vínculo; a exclusão de conta continua sujeita às regras e restrições gerais de retenção da aplicação. Uma exportação/backup deve preceder qualquer operação administrativa.

## Esquema e compatibilidade

Migration 0112_account_identity_links.sql é aditiva: cria somente account_identity_links, suas FKs/checks e índices; não reescreve memberships, usuários nem histórico de XP. O token possui índice único; o par aberto possui índice único parcial para os estados pendente|ativo.

**Não basta fazer downgrade do código e manter a migration 0112 aplicada.** O reconhecedor de schema compara os objetos SQLite de forma exata e valida o journal posicionalmente. Uma versão anterior cujo journal termina em 0111 rejeita um banco com a linha 0112 (motivo `journal-extra`) e a tabela adicional também diverge da assinatura estrutural esperada. Portanto, não iniciar uma versão antiga sem um caminho de compatibilidade comprovado.

### Reversão e recuperação operacional

As migrations Drizzle do projeto são aplicadas para frente; não existe rollback automático por arquivo `down`. Há dois caminhos seguros:

1. **Downgrade integral:** interromper o servidor, confirmar backup pré-migration íntegro e restaurar o banco completo criado antes da 0112. Isso devolve o journal e a estrutura ao prefixo 0111, mas elimina todos os vínculos e demais alterações de dados posteriores àquele backup. Fazer exportação/backup do estado atual antes da restauração para preservar evidências e dados que precisem de recuperação seletiva.
2. **Manter os dados posteriores à 0112:** não usar o binário antigo diretamente. Preparar uma versão de compatibilidade cujo journal/reconhecedor conheça a 0112 e que desative o fluxo N-XP-2 sem apagar a tabela, ou manter a versão atual até uma migração reversa planejada e testada. Essa versão de compatibilidade precisa passar pelo mesmo gate de identidade e estrutura; não editar journal manualmente.

Não executar `DROP TABLE account_identity_links` nem remover a linha do journal como rotina de rollback. Isso elimina vínculos ativos/históricos e cria divergência estrutural/journal. Uma remoção explícita só pode ser planejada com exportação verificável, backup íntegro e migration reversa formal cuja execução e restauração tenham sido validadas em banco descartável. Os eventos em `audit_logs` não substituem uma exportação dos registros completos da tabela.

A validação operacional deve incluir banco descartável no prefixo 0111, aplicação da 0112, reconhecimento no prefixo 0112, restauração integral do backup 0111 e comprovação de que a versão antiga só inicia após essa restauração. Nenhum teste desta PR deve abrir ou alterar o SQLite real da campanha.

## Matriz mínima de aceite

- [x] Consentimento bilateral, auto-vínculo unilateral bloqueado, código hash/expiração/uso único.
- [x] Listagem isolada, sem e-mail/segredo, e revogação autenticada por qualquer participante.
- [x] Grupos transitivos calculados somente por arestas ativas consentidas.
- [ ] Recusa/cancelamento de convite com auditoria distinta e UI explícita.
- [ ] Retrato ausente/inválido bloqueia aprovação; vínculo posterior não altera rateio congelado.
- [ ] Concorrência de criação/aceite/expiração sem duplicar estado ou auditoria.
- [ ] Testes de integração transitiva/cross-campaign e isolamento.
- [ ] CI completa e revisão independente no HEAD final.
