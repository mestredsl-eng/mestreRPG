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

## Escopo
- Criar/editar/arquivar facção pela autoridade do Mestre e, quando explicitamente permitido, por liderança autônoma.
- Registrar propósito, liderança, hierarquia, membros, funções, recursos, locais seguros, aliados/inimigos, operações e histórico.
- Permitir facções Vampiras com agendas diferentes (influência institucional, famílias, negócios, alimentação, sigilo), alcateias Lobisomem (proteção ambiental/refúgios/território) e redes humanas de caçadores/infiltrados.
- Compartimentar conhecimento por membro/função; nem todo funcionário conhece a finalidade real.
- Integrar patrimônio e finanças ao ledger/contas existentes; movimentação sempre transacional e auditável.

## Limites
Não presumir que toda espécie pertença à mesma facção ou compartilhe agenda; não tornar conspiração pública; não criar cadastro de empresa, carteira, inventário ou membros paralelo; história principal continua sob controle do Mestre.

## Aceite
- Facção oculta não aparece em listas, busca, mapa, internet ou feed para quem não tem conhecimento/autorização.
- Membros/níveis de conhecimento variam por observador.
- Contas, propriedades e vínculos pertencem à campanha e obedecem titularidade.
- Testes de ACL, export/import/restore, segredo, idempotência e integridade financeira.
- Parecer FILHO/INTER/TG e CI verde no SHA exato.

Dependência: #558 para sigilo de espécie/projeções; #552/#561 para emprego, empresa e deslocamento. Estado inicial: contrato sem modelo funcional de facção.