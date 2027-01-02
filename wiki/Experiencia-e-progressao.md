# Experiência e progressão

O Mestre RPG possui sistema de progressão por XP e histórico de experiência. O changelog registra contabilização de XP por sessão e operações de progressão com validações e estorno auditado em versões anteriores.

## O que a documentação confirma

- Há recursos de progressão e consulta de histórico/extrato de XP.
- Existem operações de compra de nível e validação de pré-requisitos, conforme a versão documentada.
- Dados de XP fazem parte de mecanismos de integridade de exportação/importação.

## O que não deve ser presumido

A fórmula exata de XP, pesos de contribuição, critérios de Boss/MVP, cálculo de dificuldade e regras especiais por categoria precisam ser conferidos no código e na configuração da campanha antes de serem publicados como comportamento atual. Esta página não transforma propostas de design em regras implementadas.

## Procedimento recomendado

Consulte o histórico da campanha, verifique os requisitos apresentados pelo sistema e peça ao Mestre que confirme a regra de progressão vigente. Em caso de inconsistência, preserve o registro da operação e reporte o problema.

## Onde consultar e operar

Na ficha do personagem, use **Extrato XP** para consultar os registros de experiência. O Mestre também encontra **XP em lote** na área de Personagens, separado da edição individual. As operações em lote devem respeitar o escopo e os personagens selecionados; confira os alvos antes de aplicar uma concessão.

O backend disponibiliza operações de concessão de XP, compra de ponto e estorno de nível. A autorização é vinculada ao personagem e às permissões do participante; o cliente não pode declarar a titularidade de outro personagem para contornar a verificação.

## Antes de conceder ou gastar

1. Confirme o personagem e a campanha.
2. Confira saldo e histórico no Extrato XP.
3. Verifique os custos e limites de pontuação definidos em **Regras**.
4. Registre um motivo quando o fluxo solicitar justificativa.
5. Após a operação, recarregue o extrato e confira o lançamento resultante.

Os custos, limites e opções de compra dependem da configuração de pontuação da campanha. Não presuma preço fixo por nível ou atributo. Para configurar reservas e custos, consulte [Regras, atributos e testes](https://github.com/mestredsl-eng/mestreRPG/wiki/Regras-atributos-e-testes); para criar e aprovar fichas, consulte [Personagens e fichas](https://github.com/mestredsl-eng/mestreRPG/wiki/Personagens-e-fichas).

## Fontes

- [Changelog](https://github.com/mestredsl-eng/mestreRPG/blob/main/CHANGELOG.md)
- [Componentes de XP](https://github.com/mestredsl-eng/mestreRPG/tree/main/site/src)