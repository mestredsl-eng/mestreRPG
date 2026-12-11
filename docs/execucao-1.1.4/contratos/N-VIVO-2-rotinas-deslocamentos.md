# Contrato de execução — N-VIVO-2: necessidades, consumo, sono e deslocamento

Esta frente transforma o motor N-VIVO-1 em ações de sobrevivência limitadas, usando os serviços canônicos já existentes. Este contrato não autoriza inventar taxas, itens, pagamentos, identidades ou caminhos.

## Divisão de domínio
- **N-VIVO-2 (#551):** necessidades fisiológicas NEC-F1, consumo autônomo de item existente, uso de saneamento elegível, estado de sono na residência e deslocamento físico somente após existir conectividade e serviço NAV interno autorizado.
- **N-VIVO-3 (#552):** emprego, estabelecimento de trabalho, jornada, folha/pagamento, renda, moradia como operação econômica, locação e circulação financeira. A #551 não consulta empregadores nem classifica trabalho.

## Reuso obrigatório
- Estender `npc-simulacao.ts` e o tick canônico do relógio.
- Reutilizar `materializarNecessidadesPersonagemNaTx`, `primeiroItemCompativelComNecessidadeNaTx` e `satisfazerNecessidadeNaTx` do NEC-F1.
- Reutilizar inventário, classificação de itens, regras da campanha, gate de espécie, `characters.currentPlaceId`, `characters.residencePropertyId`, propriedades, lugares e eventos.
- Vampiros continuam fora dos medidores fisiológicos NEC-F1; espécies ausentes ou desconhecidas falham fechadas.
- `worldPlaces.parentId`, pixels e proximidade geométrica não constituem rotas.

## Comportamento da #551
1. Processar apenas NPCs ativos dentro do orçamento/keyset do avanço de mundo.
2. Materializar as necessidades no `mundoMs` exato do tick, sem varredura global da campanha.
3. Considerar primeiro o medidor em faixa crítica ou colapso. Desempate fixo: fome, hidratação e sanitário. Executar no máximo uma ação por NPC/tick.
4. Comer/beber deve consumir uma unidade real do inventário e aplicar os pontos de restauração já definidos pelo NEC-F1. Não criar item, moeda, estoque ou pagamento.
5. A ação sanitária só é permitida no lugar atual que já passe pelo gate de saneamento do NEC-F1. Sem item ou serviço elegível, registrar ausência de recurso; não inventar destino.
6. Registrar `dormir` apenas quando o NPC estiver no lugar residencial canônico durante 20:00–05:59; registrar `em_casa` durante o dia. Esta PR não concede bônus mecânico de sono porque esse efeito não está definido pelo NEC-F1.
7. Deslocamento até a residência continua bloqueado até #554 fornecer grafo explícito e existir um serviço interno NAV que valide caminho, campanha, alcance e destino sem forjar usuário ou aprovação do Mestre.

## Atomicidade e segurança
- Decaimento, consumo, atualização de `__simulacao` e trilha compartilham savepoint por NPC.
- `requestId` interno é determinístico por NPC, `mundoMs` e tipo de necessidade; retry não duplica consumo.
- Falha de auditoria/evento deve reverter estado, medidores e inventário do NPC, sem abortar o avanço de mundo.
- `__simulacao` e o histórico privado não são projetados a jogadores; eventos de atividade não podem revelar nem existência nem horário de NPC oculto.
- Pausa/desligamento congelam o mundo. O orçamento limita leituras e ações; não executar hooks globais dentro da fatia.

## Fora de escopo
Trabalho/emprego/folha (#552), Internet social (#553), combate autônomo, scheduler paralelo, inventário paralelo, restauração fisiológica inventada e rotas por hierarquia/geométrica.

## Aceite
- Testes de consumo real de comida e bebida, decremento/remoção de item, `requestId` replay, ausência de item e falha de auditoria.
- Testes de espécie humana/meta-humana/lobisomem elegível, Vampiro excluído e espécie desconhecida fail-closed.
- Testes de sanitário com lugar válido/inválido, sono noturno e permanência diurna, pause/freeze, orçamento e round-robin.
- Deslocamento só pode ser considerado entregue após integração com #554 e homologação do serviço NAV interno; rota visual sem aresta lógica nunca permite movimento.

**Responsáveis por função:** PAI implementa; FILHO homologa; INTER audita idempotência, privacidade e alcance; TG valida regras e limites; GerExec integra apenas com CI verde no SHA exato.
