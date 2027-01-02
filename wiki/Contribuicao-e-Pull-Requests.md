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

## Links entre páginas da Wiki

As páginas-fonte são arquivos Markdown. Para apontar para outra página da Wiki, use um link Markdown com o endereço completo e o slug do arquivo, sem a extensão `.md`, por exemplo: `[Manual do Mestre](https://github.com/mestredsl-eng/mestreRPG/wiki/Manual-do-Mestre)`.

O validador reconhece links internos somente neste formato exato: `https://github.com/mestredsl-eng/mestreRPG/wiki/<slug>`. Use o host `github.com` (sem `www`), o caminho e a capitalização do repositório como mostrados e um slug composto por letras ASCII, números, ponto, sublinhado, til ou hífen. Uma âncora `#secao` ao final é aceita. Não acrescente barra final, query string nem codifique o slug com percent-encoding; use o slug efetivo da página na Wiki. Não use `[[Nome-da-página|Texto]]`: essa é a sintaxe MediaWiki, não a sintaxe Markdown adotada pelas páginas deste projeto. O validador verifica os destinos dos links internos reconhecidos e a presença de todos os artigos na Home e na barra lateral.

## Publicação da Wiki

As páginas versionadas em `wiki/` são sincronizadas para a Wiki do GitHub somente após a incorporação em `main` ou por execução manual do workflow **Publish GitHub Wiki** na branch `main`. O próprio job de publicação executa o validador antes de acessar a Wiki; uma fonte inválida interrompe a execução sem alterar páginas.

Na primeira publicação, confirme:

1. O recurso **Wikis** está habilitado em **Settings → Features**.
2. Se a Wiki ainda não tiver páginas, crie uma primeira página pela aba **Wiki** do repositório. Isso inicializa o repositório Git especial usado pela Wiki.
3. Em **Settings → Actions → General**, permita as permissões de escrita do `GITHUB_TOKEN` quando a política do repositório permitir. O workflow solicita `contents: write` apenas no job de publicação.
4. Se a credencial padrão do Actions não conseguir clonar ou enviar alterações para `<repositorio>.wiki.git`, crie nas configurações do repositório o secret `WIKI_PUSH_TOKEN` com uma credencial autorizada a editar a Wiki. O workflow dá preferência a esse secret e usa `GITHUB_TOKEN` como fallback.
5. Execute novamente **Publish GitHub Wiki** e confira o resultado do job.

Se a Wiki ainda não estiver inicializada ou o token não tiver permissão, o job falhará com uma mensagem de diagnóstico; ele não deve apagar páginas existentes para contornar a falha. Não é necessário manter uma segunda cópia manual das páginas: edite os arquivos em `wiki/` e envie uma Pull Request.

## Fonte

[Repositório](https://github.com/mestredsl-eng/mestreRPG)
