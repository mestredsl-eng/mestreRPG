# Histórico de versões

Use o [CHANGELOG.md](https://github.com/mestredsl-eng/mestreRPG/blob/main/CHANGELOG.md) como fonte primária para novidades, correções, migrações, limitações conhecidas e validações por release.

## Versão declarada no código

Na auditoria desta Wiki, `package.json` da raiz, `servidor/package.json` e `site/package.json` da branch `main` declaravam **1.1.3**. O changelog registra a versão 1.1.3 como release de 2 de dezembro de 2026.

A versão de uma branch de desenvolvimento, o número de uma PR e a presença de contratos de implementação não equivalem a uma release publicada.

## Trabalho relacionado à 1.1.4

O repositório contém documentos de execução e contratos para frentes da 1.1.4, inclusive Acervo, NPCs, economia, mobilidade, segurança e sistemas sociais. Esses materiais orientam implementação, validação e integração; não devem ser apresentados como funcionalidades publicadas sem conferir o merge, os manifests, o changelog e o processo de release.

## Como conferir uma versão instalada

1. Confira a versão declarada nos manifests raiz, servidor e site.
2. Consulte o cabeçalho da versão no changelog.
3. Verifique se a migração necessária existe e foi aplicada.
4. Confira os testes de homologação e as limitações conhecidas.
5. Leia os requisitos de atualização e restore antes de atualizar uma instalação existente.

## Como documentar uma release

Para cada versão, registrar data e identificador, novidades para Mestre/Jogador/Espectador, mudanças técnicas e migrações, requisitos de atualização, limitações conhecidas, validações executadas, compatibilidade e recuperação.

Páginas relacionadas: [[Backup, restauração e atualização|Backup-restauracao-e-atualizacao]], [[Testes e validação|Testes-e-validacao]] e [[Mundo, territórios e NPCs|Mundo-territorios-e-NPCs]].
