# Contrato — SOC-1: facções e organizações ocultas

Target release: v1.1.4  
Refs #522, #286, #558, #552, #561

## Objetivo
Permitir que organizações/facções humanas e sobrenaturais existam, mantenham estrutura e objetivos secretos e atuem no mundo sem conhecimento global automático.

## Reuso obrigatório
Empresas, responsáveis/gestores, vínculos de emprego, contas financeiras, patrimônio, lugares, membros, relações, NPCs, memória, eventos e projeções por personagem.

## Auditoria obrigatória antes do modelo
1. Verificar se `companies`, `company_managers`, `employments` e `financial_accounts` comportam facção, natureza formal/oculta, liderança, membros, hierarquia, recursos, locais seguros, aliados/inimigos e operações.
2. Preferir estender campos/dados existentes (por exemplo, metadados de organização oculta) se o contrato atual suportar ACL e ciclo de vida.
3. Propor novo domínio somente com prova de incompatibilidade; não criar tabela paralela por conveniência.
4. Definir vínculo entre identidade legal de fachada, organização real e conhecimento dos observadores sem expor segredos.

## Auditoria de reuso — 2026-12-15

- `companies` é campaign-scoped e já tem nome, categoria, descrição, status e `data` JSON. Serve como entidade legal/empresa de fachada e como titular de lojas/contas; não possui campo de sigilo, ACL por observador ou projeção de conhecimento.
- `company_managers` vincula somente `membershipId` e os papéis `gestor|proprietario`. Não representa liderança NPC, hierarquia de facção, funções clandestinas nem o que cada membro sabe.
- `employments` vincula personagem a empresa, com cargo, remuneração, período e membership opcional. É vínculo de trabalho, não filiação a facção; cargo não prova conhecimento da finalidade secreta.
- `financial_accounts.companyId` e `money_transactions` já permitem titularidade e ledger empresarial. A rota de empresas mantém CRUD/contas/transferências sob autoridade do Mestre e grava operações auditáveis. Reutilizar esse ledger; não criar carteira ou saldo de facção.
- `shops.companyId` representa a relação 1:N entre empresa e pontos de venda. Uma loja não equivale a uma célula, instalação secreta ou membro.
- O campo JSON `companies.data` não impõe esquema nem autorização por campo. Não colocar segredo nele enquanto qualquer rota/projeção puder serializar o objeto inteiro.

**Conclusão de domínio:** os registros existentes cobrem fachada legal, emprego e patrimônio, mas não filiação independente nem conhecimento compartimentado. `companies`, `employments` e `company_managers` continuam sendo usados para fachada, trabalho e gestão; não são a fonte da verdade da facção ou da ACL. A ausência de filiação autônoma e de concessões por observador justifica este domínio mínimo, sem duplicar contas, empregos ou patrimônio.

## Projeção de conhecimento e integridade

- **Dimensões separadas:** existência da facção, filiação, função, autoridade, conhecimento e evidência são fatos distintos. Ser membro, empregado, gestor, proprietário, NPC da mesma espécie ou titular de conta não concede conhecimento automaticamente.
- **Negação por padrão:** o observador só recebe fatos explicitamente conhecidos ou autorizados. Papel ausente, desconhecido, expirado ou sem vínculo válido não pode ampliar visibilidade.
- **Fonte de verdade:** cada relação de filiação, hierarquia, recurso, local e conhecimento tem uma fonte canônica, escopo de campanha, vigência e trilha de auditoria. Não duplicar os mesmos fatos em JSON de empresa, memória de NPC e eventos sem vínculo de origem.
- **Projeção no servidor:** REST, busca, listagens, mapa, feed/Internet, notificações, eventos Socket.IO e serialização precisam filtrar por observador e campanha antes de montar a resposta. Ocultar no cliente é insuficiente.
- **Canais indiretos:** exportação, backup, download, importação e restauração preservam ACL e escopo; logs e auditoria integral são restritos à autoridade do Mestre. Metadados, contagens e mensagens de erro não podem confirmar a existência de uma facção ou instalação secreta para quem não tem acesso.
- **Isolamento e replay:** toda referência a membro, empresa, propriedade, conta, operação ou conhecimento pertence à mesma campanha. Escrita e import/restore rejeitam vínculos cruzados; reprocessar o mesmo evento não duplica filiação, recurso ou movimento financeiro.

## Escopo
- Criar/editar/arquivar facção pela autoridade do Mestre e, quando explicitamente permitido, por liderança autônoma.
- Registrar propósito, liderança, hierarquia, membros, funções, recursos, locais seguros, aliados/inimigos, operações e histórico.
- Permitir facções Vampiras com agendas diferentes (influência institucional, famílias, negócios, alimentação, sigilo), alcateias Lobisomem (proteção ambiental/refúgios/território) e redes humanas de caçadores/infiltrados.
- Compartimentar conhecimento por membro/função; nem todo funcionário conhece a finalidade real.
- Integrar patrimônio e finanças ao ledger/contas existentes; movimentação sempre transacional e auditável.

## Limites
Não presumir que toda espécie pertença à mesma facção ou compartilhe agenda; não tornar conspiração pública; não criar cadastro de empresa, carteira, inventário ou membros paralelo; história principal continua sob controle do Mestre.

## Aceite
- Facção oculta não aparece em REST, listas, busca, mapa, Internet/feed, notificações ou Socket.IO para quem não tem conhecimento/autorização.
- Filiação, emprego, cargo, espécie, propriedade ou titularidade financeira não concedem conhecimento implícito; papel ausente/desconhecido nega acesso.
- Membros e níveis de conhecimento variam por observador e são projetados no servidor.
- Contas, propriedades, operações e vínculos pertencem à campanha e obedecem titularidade; referências cruzadas são rejeitadas.
- Exportação, backup, importação e restore preservam sigilo e trilha; replay não duplica estado nem finanças.
- Testes negativos por papel/canal, ACL, export/import/restore, segredo, idempotência e integridade financeira.
- Parecer FILHO/INTER/TG e CI verde no SHA exato.

Dependência: #558 para sigilo de espécie/projeções; #552/#561 para emprego, empresa e deslocamento. Estado inicial: contrato sem modelo funcional de facção.

## Implementação funcional inicial na PR #607

- Migration 0106 cria facções, filiações, fatos de conhecimento, concessões explícitas e evidências em tabelas distintas.
- A empresa vinculada é apenas fachada legal opcional; empresa, gestor, emprego, cargo, função e autoridade não concedem acesso.
- discovery_scope e access_scope usam concedida por padrão. Saber que a facção existe e conhecer cada fato são permissões separadas e revogáveis.
- A API em /api/campaigns/:campaignId/faccoes aplica ACL no servidor e usa allowlist na visão de jogador.
- Evidências só aparecem na projeção do Mestre. Conceder um fato nunca revela sua fonte.
- Teste em banco temporário cobre negação por padrão, grants independentes, isolamento de campanha, personagem próprio e separação de evidência.

**Limite desta fatia:** ainda não integra facções automaticamente a mapa, feed/Internet, memória de NPC, exportação seletiva ou painel visual. Esses canais continuam sem fonte de dados de facção e não devem receber segredos por companies.data, eventos gerais ou projeções não filtradas. A PR permanece Draft até revisar esses canais e homologar restore.
