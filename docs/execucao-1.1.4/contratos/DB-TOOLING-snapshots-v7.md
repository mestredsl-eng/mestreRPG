# Contrato — tooling de migrations: compatibilidade com snapshots Drizzle v7

Target release: v1.1.4 (infraestrutura de engenharia)  
Refs #522, #286, #555, #562

## Problema registrado
A cadeia atual de migrations usa snapshots v7, mas o `drizzle-kit` instalado no repositório foi reportado como incompatível com o formato, falhando em `npm run db:generate`. Algumas migrations recentes tiveram snapshot/journal montados manualmente. Isso aumenta o risco de divergência e erro nas próximas integrações.

## Objetivo
Restabelecer geração/revisão reproduzível de migrations no formato efetivamente adotado pelo repositório.

## Escopo de auditoria
1. Confirmar versões exatas de drizzle-orm, drizzle-kit, driver, schema e formato de snapshot/journal.
2. Reproduzir `db:generate` em ambiente limpo e registrar a falha.
3. Comparar opções: fixar versão do drizzle-kit que suporte snapshots v7, atualizar a cadeia de ferramentas, ou migrar o formato do repositório. Escolher a alteração de menor risco e compatível.
4. Não misturar mudança de tooling com migration funcional de denúncia, marcadores ou outra feature.
5. Atualizar documentação/runbook e CI para detectar snapshot incompatível, journal inválido, idx/tag duplicado ou lacuna.
6. Provar que geração de migration, snapshot e journal produzem artefatos coerentes e que o migrador aplicado em banco temporário continua funcionando.

## Limites
- Não reescrever migrations já integradas sem prova de necessidade.
- Não alterar banco de produção nem executar upgrade real.
- Não inventar formato de snapshot nem editar JSON em massa sem teste.
- Não mudar schema/runtime do produto além do estritamente necessário.

## Aceite
- `npm run db:generate` funcional em ambiente limpo e reproduzível.
- Geração de migration nova e snapshot compatíveis com o formato existente.
- CI detecta divergência de journal/snapshot e duplicação de idx/tag.
- Testes de migração em banco temporário e regressão do migrador.
- Versões fixadas de forma determinística no lockfile.

## Estado
PR Draft de contrato; sem correção de tooling ainda. Responsáveis: PAI implementa; FILHO valida geração e aplicação em banco temporário; INTER revisa cadeia/schema; TG adjudica mudança de formato se necessária; GerExec acompanha CI.
