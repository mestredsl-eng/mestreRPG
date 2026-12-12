# Contrato de execução — feat(npc): N-VIVO-3 — trabalho, residência e economia cotidiana

Este arquivo abre a frente de trabalho e fixa os limites de domínio. **Não é implementação funcional nem autorização para inventar regras.** O agente implementador deve atualizar este contrato somente quando a auditoria de código confirmar necessidade, mantendo os critérios de aceite e acrescentando evidências de testes.

Conectar habitantes NPC à cidade existente: residência, ocupação, expediente e recursos cotidianos, sem criar população, patrimônio ou economia paralelos.

## Reuso obrigatório
Personagens, inventário/Acervo, equipamentos canônicos por profissão (#528), pacote digital de 90% (#527), propriedades, empresas, employments, financial_accounts, money_transactions, lojas, necessidades NEC-F1 e relógio.

## Escopo desta PR
1. Auditar os vínculos existentes de NPC com residência, imóvel, empresa, profissão, equipamento e conta.
2. Implementar validações de coerência de ocupação e titularidade (incluindo frota/veículo compartilhado autorizado).
3. Conectar rotina de trabalho aos vínculos reais de emprego e aos instrumentos/veículos existentes.
4. Integrar necessidades de NPC à vida ativa, respeitando pausa e as necessidades próprias de cada espécie.
5. Garantir que remuneração/consumo usem os serviços financeiros e inventário já existentes, em transações idempotentes e auditáveis.

## Fora de escopo
Não executar `--apply` nos 336 registros antigos; essa operação exige plano operacional, backup e aprovação próprios. Não inventar profissão/item/veículo nem criar carteira ou imóvel paralelo.

## Aceite
- Nenhuma posse presumida por profissão; titularidade/autorização são verificadas.
- NPC não recebe salário duplicado em retry ou reprocessamento.
- Residência/emprego não atravessam campanha.
- Lotes novos e NPCs legados são avaliados com relatório, sem UPDATE oculto.
- Snapshot, export/import, restore e pausa preservam vínculos.

**Responsáveis por função:** PAI implementa; FILHO testa transações e persistência; INTER audita propriedade e abuso; GerExec coordena qualquer operação de dados separada desta PR.

## Auditoria de vínculos

Executar `node auditar-lote-npc.mjs --db=ARQUIVO --campaign=CAMPANHA --lote-prefix=PREFIXO --vinculos` em um banco com as migrações atuais. O relatório identifica referências inválidas de moradia e emprego e indica a presença do NPC em um lugar ativo ligado à empresa pelo cadastro da loja. Moradia sem local e emprego sem loja vinculada não são tratados como erros.

O relatório usa vínculos existentes. A presença não confirma expediente, e a titularidade do imóvel não precisa pertencer ao morador. O teste `node --test teste-auditar-lote-npc.mjs` usa um banco temporário, cobre campanhas distintas e verifica que a auditoria mantém o arquivo do banco intacto.
