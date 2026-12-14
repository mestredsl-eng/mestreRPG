# Contrato de execução — feat(vampiros): gerações, caixão pessoal e morte definitiva por linhagem

Este contrato abre a frente de trabalho da v1.1.4. **Ainda não é implementação funcional.** O agente deve auditar o código atual em `main`, reutilizar o domínio existente, acrescentar implementação e testes nesta branch e atualizar as evidências antes de retirar Draft.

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

### Rulings de regra necessários antes do retorno
O contrato atual diz “retorna na noite seguinte”, mas não define HP ao retornar nem a regra temporal precisa para reconhecer a próxima noite no relógio do mundo. Esses valores/condições não podem ser inventados na implementação. A implementação pode persistir o estado pendente e provar que não houve morte definitiva enquanto o caixão existe; o efeito de retorno fica bloqueado até o ruling TG/Dono.

## Escopo desta PR
1. Auditar como espécie, criador/progenitor, geração e propriedade de objetos já são representados.
2. Registrar a relação progenitor→descendente e a geração: Cain é 1ª; cada descendente fica uma geração acima de seu criador.
3. Determinar a posse/vínculo do caixão pessoal usando inventário/itens canônicos; sem caixão paralelo.
4. Fazer a morte definitiva depender de HP 0 e destruição do caixão, em qualquer ordem. HP 0 com caixão intacto permite retorno na noite seguinte.
5. Na morte definitiva do progenitor, encerrar a linhagem descendente em cascata, com ocorrência idempotente por personagem.
6. Preservar história, atribuição de morte e trilha de auditoria.

## Limites
Não inventar modificadores numéricos para gerações superiores; a diferença de poder é qualitativa até decisão formal. Não matar linhagem só porque o HP chegou a zero. Não usar morte automática por violação da Máscara.

## Aceite
Testes em ordem HP→caixão e caixão→HP; caixão de terceiro não satisfaz requisito; retry não duplica morte; cascata encerra apenas descendentes da linhagem; backup/snapshot/restore mantém vínculos e histórico. Também exigir teste de transferência/edição/redução do item-caixão bloqueada e prova de que a exclusão intencional registra a destruição atomicamente.

**Bloqueio de regra:** retorno na noite seguinte não pode ser concluído até existir ruling para HP de retorno e definição temporal da noite. A ausência de fluxo de nascimento/parentesco não autoriza inventar reprodução ou tabela genealógica; manter essa parte marcada como pendente, se o domínio não for fornecido.

## Governança
PAI implementa; FILHO homologa independentemente; INTER audita efeitos colaterais, segurança e escopo; TG adjudica lacuna real de regra; GerExec controla CI, upgrade e integração. Merge somente após os gates obrigatórios no mesmo SHA.