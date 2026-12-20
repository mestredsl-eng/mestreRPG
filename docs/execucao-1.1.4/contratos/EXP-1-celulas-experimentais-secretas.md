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

## Segurança e persistência obrigatórias

- **Negação por padrão:** acesso a finalidade, localização, pessoas, equipamentos e recursos secretos exige vínculo explícito de campanha e permissão/escopo de conhecimento. Ausência de regra, papel desconhecido ou falha ao resolver a permissão não pode virar acesso público.
- **Projeção no servidor:** a compartimentação deve ser aplicada em cada endpoint REST, busca, lista, mapa, feed/Internet, notificação e evento Socket.IO. Ocultar campos apenas na interface não é controle de acesso.
- **Canais indiretos:** exportação, backup, download, importação, restauração e serialização também precisam preservar a projeção autorizada. Dados secretos não podem aparecer em payloads gerais, logs ou metadados visíveis a quem não tem permissão; auditoria integral permanece restrita ao Mestre.
- **Persistência:** não colocar segredo em companies.data ou public_organs.data enquanto existir leitura sem projeção por campo. SOC-1/#558 deve indicar a fonte de verdade para vínculos, função e conhecimento, evitando cópias divergentes entre empresa, emprego, propriedade e célula.
- **Isolamento:** toda referência a organização, pessoa, instalação, propriedade, recurso ou conhecimento deve pertencer à mesma campanha; IDs cruzados devem ser rejeitados tanto na escrita quanto na importação/restauração.
- **Auditoria e replay:** criação, alteração, concessão/revogação de acesso, movimentação de recurso e arquivamento precisam ser auditáveis e idempotentes. Eventos públicos devem conter apenas a informação que cada destinatário pode conhecer.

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
- Célula pode existir oculta com membros de conhecimento parcial; desconhecido ou sem permissão resulta em negação por padrão.
- Funcionário conhece somente a tarefa autorizada; emprego, cargo, propriedade e pagamento não ampliam conhecimento implicitamente.
- Busca, lista, mapa, feed/Internet, notificação, REST e Socket.IO não revelam finalidade, instalação, pessoas ou recursos a destinatários não autorizados.
- Exportação, backup, download, importação e restauração mantêm a compartimentação; Mestre continua com visão administrativa completa.
- IDs e vínculos de outra campanha são rejeitados; tentativa repetida não duplica operações nem lançamentos.
- Custos e ativos usam domínios existentes; mudanças e concessões/revogações são auditadas sem vazar detalhes em projeções comuns.
- Testes negativos por função, canal, campanha, replay, export/import e restore.
- CI e homologação FILHO/INTER/TG.

Dependências: SOC-1 e sigilo #558. Implementação inicial: migration 0107 e API REST para instalações, equipe, concessões por funcionário, tarefas, recursos e sujeitos ligados a registros reais. A projeção separa existência, localização, finalidade, equipe, tarefas, recursos e sujeitos. Mapa, Socket.IO, feed/Internet, exportação seletiva e UI ainda não consomem esta ACL e permanecem fora desta entrega.

## Implementação funcional inicial — migration 0107

- Cada instalação exige facção SOC-1 ativa e propriedade já registrada na mesma campanha.
- A empresa é uma fachada opcional; empresa da facção, titular do imóvel e empresa informada precisam ser compatíveis.
- A equipe referencia personagens existentes e pode apontar para emprego ativo e filiação já cadastrados. Função e autoridade não concedem permissão.
- Existência, localização, tarefa, equipe, recursos, finalidade e sujeitos têm concessões independentes e revogáveis.
- Uma tarefa atribuída concede acesso somente àquela tarefa específica; não libera finalidade, endereço, equipe ou recursos.
- Veículos, inventário, equipamentos e movimentações financeiras são apenas vinculados quando já existem e pertencem à fachada ou a alguém da equipe. O vínculo não transfere propriedade, reserva disponibilidade nem cria lançamento financeiro.
- Sujeitos são referências a personagens existentes; não são criados NPCs ou prisioneiros automaticamente.
- REST aplica projeções no servidor e grava auditoria sem transmitir segredos por eventos gerais.

**Fora desta fatia:** projeções no mapa, feed/Internet, Socket.IO, backup/exportação seletiva, import/restore e painel visual. Esses canais não devem exibir dados EXP-1 até consumirem a ACL. A PR fica Draft até homologação desses caminhos.
