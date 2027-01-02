# Contribuição e Pull Requests

Contribuições devem preservar dados existentes, respeitar os limites de autorização e incluir testes compatíveis com o risco da mudança.

## Antes de alterar

1. Leia a issue e os documentos de requisitos relacionados.
2. Confirme a versão-base e a branch correta.
3. Identifique contratos, migrações e funcionalidades dependentes.
4. Não modifique banco real de campanha durante testes.

## Durante a implementação

- Corrija a causa raiz, não apenas o sintoma.
- Preserve compatibilidade e dados existentes.
- Adicione regressões para o comportamento corrigido.
- Atualize documentação quando o comportamento visível ou operacional mudar.
- Nunca inclua segredos, bancos reais ou arquivos privados de campanha.

## Revisão

Verifique o diff completo, as permissões no backend, cenários negativos, concorrência, acessibilidade e efeitos colaterais. Não faça merge apenas porque a CI passou; a revisão do código e dos requisitos é etapa própria.

## Fonte

[Repositório](https://github.com/mestredsl-eng/mestreRPG)