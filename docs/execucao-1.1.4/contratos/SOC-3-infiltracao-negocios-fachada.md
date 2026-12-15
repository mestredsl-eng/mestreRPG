# Contrato — SOC-3: infiltração institucional e negócios de fachada

Target release: v1.1.4  
Refs #522, #286, #552

## Objetivo
Representar influência institucional, infiltração e negócios de fachada de facções sem duplicar empresas, propriedades, contas ou transações.

## Reuso obrigatório
SOC-1, companies, company_managers, employments, financial_accounts, money_transactions/ledger, propriedades, lugares, órgãos públicos, profissões e permissões.

## Auditoria de reuso — 2026-12-15

- `companies` guarda identidade operacional (nome, categoria, descrição, status e JSON `data`), mas não possui identificador legal tipado, relação explícita de fachada nem beneficiário final.
- `company_managers` registra membership e papel `gestor|proprietario`; não registra participação societária, percentual, cadeia de controle ou beneficiário real. O rótulo `proprietario` não deve ser interpretado como prova de controle oculto.
- `employments` registra vínculo de trabalho e cargo, não propriedade, influência institucional ou conhecimento da finalidade clandestina.
- `financial_accounts.companyId` e `money_transactions` permitem operar o ledger da empresa existente, mas não provam quem controla ou beneficia a entidade.
- `companies.data` é JSON sem ACL por campo; não usar para armazenar beneficiário oculto enquanto rotas/projeções puderem serializar o objeto inteiro.

**Bloqueio:** a distinção entre proprietário formal, controlador e beneficiário real precisa de definição de domínio e autorização por observador em SOC-1/SOC-2. Até essa decisão, não inferir beneficiário por gestor, empregado, titular de conta ou proprietário formal; não publicar dados secretos nem criar percentual/cadeia de controle fictícios.

## Escopo
1. Distinguir organização real, entidade legal/empresa de fachada, proprietário formal, beneficiário real e grau de conhecimento de cada personagem, usando relações canônicas.
2. Permitir que uma facção influencie instituições ou mantenha negócios apenas por cargos, recursos, vínculos e processos representados na campanha.
3. Modelar cobertura/segredo com acesso por função: funcionário comum pode conhecer só sua tarefa; dirigente pode conhecer finalidade real.
4. Integrar compra, aluguel, doações, salários e financiamento ao ledger e contas existentes; sem saldo paralelo.
5. Registrar risco de exposição, auditoria e consequências quando evidência for descoberta.

## Limites
Não presumir que todo membro de facção controla empresa/instituição; não gerar eleições, cargos ou propriedade sem operação válida; não modificar política real ou chamar serviços externos; não revelar beneficiário real por busca pública.

## Aceite
- Propriedade formal e controle oculto são distinguíveis para observadores autorizados.
- Movimentações respeitam titularidade, autorização, saldo e idempotência.
- Funcionários possuem conhecimento compartimentado.
- Descoberta exige evidência legítima; vazamentos respeitam #558 e SOC-1.
- Testes financeiros, ACL, consulta pública, restore e auditoria.

Dependências: SOC-1 e SOC-2; estado inicial somente contrato.