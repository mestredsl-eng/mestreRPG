# Contrato — EXP-1: células e instalações de experimentos secretos

Target release: v1.1.4  
Refs #522, #286, #558

## Objetivo
Representar grupos, instituições, laboratórios ou células humanas clandestinas que estudam/capturam espécies sobrenaturais, mantendo sigilo e conhecimento compartimentado.

## Reuso obrigatório
SOC-1 e organizações/empresas existentes, lugares, propriedades, gestores, empregos, contas/ledger, NPCs, profissões, permissões, memória e auditoria.

## Auditoria de reuso — 2026-12-15

- `companies` e `public_organs` representam entidades legais/institucionais existentes; `company_managers`, `employments` e `org_members` representam gestão, trabalho e ocupação de cargos. Nenhum desses vínculos, isoladamente, concede conhecimento da finalidade secreta.
- `properties` vincula titular (personagem ou empresa), território, lugar, tipo e ocupante. É patrimônio/localização; não possui ACL de entrada, zonas restritas, controle de acesso ou compartimentação por sala.
- `world_places` e o mapa representam locais e projeções espaciais. Um marcador/descrição pode localizar uma instalação, mas não substitui autorização de acesso nem pode expor o local a observadores não autorizados.
- O ledger empresarial existente pode registrar custos/ativos de uma fachada; não prova por si só quem autorizou uma operação secreta nem quem conhece seu objetivo.
- `companies.data` e `public_organs.data` são JSON sem ACL por campo. Não guardar finalidade sobrenatural, identidade de prisioneiros ou localização secreta nesses campos enquanto qualquer rota puder projetá-los integralmente.

**Conclusão:** reusar empresas/órgãos para fachada e propriedade para local físico; SOC-1/#558 precisa definir filiação e conhecimento por função antes de qualquer implementação. Não presumir que cargo, emprego, propriedade ou participação financeira concedam acesso. Sem regra e autorização explícitas, nenhuma operação, instalação ou equipamento é criado automaticamente.

## Escopo
1. Auditar se uma facção/empresa oculta existente pode representar financiadores, dirigentes, pesquisadores, médicos, seguranças, informantes e instalações.
2. Registrar objetivo da célula, cadeia de comando, membros, instalações, recursos e cobertura legal, sem publicar a finalidade secreta.
3. Compartimentar conhecimento por papel; um funcionário pode conhecer somente sua tarefa e não a finalidade sobrenatural.
4. Ligar instalações, equipamentos, recursos e pessoal a registros reais da campanha.
5. Permitir que o Mestre configure se/onde existe uma operação; não presumir uma conspiração universal.
6. Auditar atividade, custos e alterações de estado; operações exigem recurso e autorização.

## Limites
Não ensinar procedimentos biomédicos reais nem criar conteúdo técnico executável fora do jogo. Não inventar laboratório, moeda, equipamento, pessoa ou instalação. Não revelar grupos ou prisioneiros sem descoberta legítima.

## Aceite
- Célula pode existir oculta com membros de conhecimento parcial.
- Busca/lista/mapa/notícia não revela finalidade nem instalação secreta.
- Custos e ativos usam domínios existentes; mudança é auditada.
- Testes de permissão, compartimentação, export/import/restore e cross-campaign.
- CI e homologação FILHO/INTER/TG.

Dependências: SOC-1 e sigilo #558. Estado inicial: contrato, sem organização experimental funcional.