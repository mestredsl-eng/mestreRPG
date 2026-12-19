# Contrato CIDADE-1 — povoamento, infraestrutura e vida autônoma dos NPCs

**Release:** v1.1.4  
**Tipo:** contrato funcional/documental; não declara funcionalidades implementadas.

## Objetivo

Definir a cidade como um ambiente persistente, povoado e operacional, no qual instalações, vias, transporte, serviços, economia e NPCs se relacionam no mapa e continuam funcionando sem jogadores próximos.

## 1. Povoamento e dados geográficos

O sistema deve permitir importar, quando houver fonte confiável e cobertura disponível:

- empresas, lojas, mercados e demais estabelecimentos;
- escolas, universidades e prédios públicos;
- ruas, avenidas, cruzamentos e sentidos de circulação;
- linhas, estações e pontos de transporte público;
- redes de água, energia e saneamento, somente quando os dados existirem;
- cemitérios, necrotérios e serviços funerários;
- postos de combustível e oficinas;
- bancos, caixas eletrônicos e instituições financeiras;
- hotéis, restaurantes, bares e casas noturnas;
- residências e edifícios habitacionais.

### Regras obrigatórias de integridade

1. O Mestre pode cadastrar instalações manualmente e posicioná-las no mapa.
2. O Mestre pode corrigir endereço, posição e território de qualquer instalação.
3. Não inventar coordenadas para locais sem localização confirmada. Local sem coordenada permanece sem posição geográfica confirmada e deve ser identificável como tal.
4. Toda instalação deve estar vinculada a um dos territórios já existentes na campanha, sem criar, renomear ou reorganizar territórios automaticamente.
5. Importações externas devem preservar alterações manuais do Mestre. Conflitos devem ser apresentados para revisão, nunca resolvidos sobrescrevendo silenciosamente o dado manual.
6. Registrar origem, identificador externo quando houver, data de coleta/atualização, confiança e histórico de alterações.
7. Detectar duplicidades e inconsistências sem apagar registros automaticamente.
8. Importações devem ser idempotentes, auditáveis e executadas sem modificar a base real da campanha durante testes.
9. Ausência de dados externos não autoriza preencher o mapa com estabelecimentos, endereços ou coordenadas fictícias. Instalações fictícias só podem ser criadas explicitamente pelo Mestre.

## 2. Identidade e vida dos NPCs

Cada NPC deve possuir identidade persistente e, quando conhecido, residência/endereço próprio. NPC sem moradia deve poder procurar uma residência adequada; não atribuir endereço inventado como se fosse real.

Os NPCs devem poder:

- constituir famílias, relacionamentos e amizades;
- nascer, envelhecer e morrer;
- possuir profissão, emprego, salário, jornada e local de trabalho;
- procurar emprego, trocar de emprego e ficar desempregados;
- sair de casa, deslocar-se ao trabalho e retornar conforme rotinas;
- estudar em escolas e universidades;
- comprar bens e serviços em estabelecimentos;
- pagar aluguel, contas, impostos e dívidas;
- frequentar bares, restaurantes, igrejas e espaços de lazer;
- adoecer e procurar hospitais e postos de saúde;
- cometer crimes, denunciar crimes e testemunhar ocorrências;
- ser investigados, presos e submetidos ao fluxo de justiça;
- reagir a incêndios, acidentes, violência e desastres;
- fugir, abrigar-se, esconder-se, ajudar e socorrer outras pessoas;
- guardar memória de acontecimentos relevantes e adaptar comportamento a experiências.

Rotinas devem variar conforme profissão, jornada, necessidades, relações, recursos, saúde, segurança e acontecimentos. Não tratar NPCs como marcadores estáticos sem estado ou comportamento.

## 2.1. Identidade canônica, residência e ciclo de vida

- NPC é uma identidade canônica persistente, reutilizada por ficha, relações, família, emprego, inventário, finanças, saúde, ocorrências, transporte e mapa. Importar uma pessoa/registro externo não cria automaticamente outro NPC quando já existir vínculo confirmado; correspondências incertas ficam pendentes para o Mestre.
- Não duplicar um NPC para representar simultaneamente morador, funcionário, paciente, passageiro ou agente público. Esses papéis são vínculos/estados da mesma identidade.
- Cada NPC pode ter no máximo uma residência principal ativa por instante do mundo, com histórico de entrada/saída, moradores, titularidade/ocupação e origem do endereço. Mudança de endereço encerra o vínculo anterior e abre o novo sem apagar histórico; coabitação é permitida quando registrada.
- NPC sem residência confirmada não recebe endereço fictício. Quando a simulação precisar posicioná-lo, usar primeiro residência confirmada; na ausência dela, somente instalação/local residencial já cadastrado e elegível. Sem local válido, permanecer sem posição confirmada e não surgir em coordenada aleatória.
- Emprego possui vínculo, empregador, local de trabalho, função, remuneração, jornada, início/fim e situação. Jornadas incompatíveis, contratação duplicada e vínculo encerrado não podem continuar gerando salários, viagens ao trabalho ou acesso a instalações.
- Estados de vida e disponibilidade são distintos: ativo, ausente/desaparecido, hospitalizado, sob custódia, incapacitado e falecido, conforme eventos válidos. Um NPC falecido não executa rotinas, recebe salário, compra, dirige, aceita trabalho ou gera novos deslocamentos; eventos posteriores precisam ser explicitamente permitidos pelo cenário.
- Nascimento, morte, hospitalização, prisão, mudança, contratação e desligamento são transições datadas e auditáveis. Correções do Mestre registram motivo e estado anterior/posterior; não reescrevem silenciosamente eventos passados.
- Família e relações apontam para IDs canônicos e mantêm estado/validade; término, falecimento ou mudança altera a relação sem apagar o histórico compartilhado.

## 3. Mobilidade e mapa

NPCs devem deslocar-se usando os meios disponíveis e compatíveis com a cidade: caminhada, ônibus, metrô, trem, táxi, Uber/transporte por aplicativo, motocicleta e automóvel.

Deslocamentos devem respeitar vias e sentidos, rede de transporte, distância, território, tempo, disponibilidade e condições de circulação. Acidentes, obras, bloqueios e ocorrências podem alterar trajetos. O estado e a posição dos NPCs/veículos devem ser representados no mapa conforme as regras de visibilidade e proximidade da mesa; não revelar automaticamente entidades distantes que os personagens não poderiam perceber.

## 4. Simulação persistente

A cidade deve continuar evoluindo mesmo quando nenhum jogador estiver próximo ou conectado. Emprego, deslocamentos, consumo, pagamentos, saúde, relações, incidentes e serviços devem produzir mudanças coerentes e persistentes.

A implementação pode usar processamento por eventos, agendas e atualização por relevância para suportar escala, mas não pode transformar a ausência de jogadores em pausa geral da simulação. Deve evitar duplicar pagamentos, viagens, nascimentos, mortes ou atendimentos após reinícios e reprocessamentos.

## 4.1. Execução contínua, checkpoint e retomada

- Cada rotina/agenda registra o último instante do relógio do mundo efetivamente processado, versão da regra, próximo vencimento e chave de idempotência. O avanço é calculado pelo tempo do mundo, não pelo número de frames ou conexões de jogadores.
- Processar um período atualiza estado e checkpoint atomicamente. Reinício, execução concorrente ou repetição recupera o último checkpoint sem duplicar salário, compra, consumo, viagem, atendimento, nascimento ou morte.
- Retomada após período sem jogadores deve processar eventos vencidos em ordem determinística e respeitar limites/cotas de trabalho. Se houver atraso acumulado, dividir em lotes reentrantes sem pular consequências nem simular teletransporte.
- Relógio pausado, campanha pausada ou rotina suspensa deve preservar o checkpoint e não avançar atividades. Mudança de fuso/calendário ou velocidade do relógio não recalcula eventos já liquidados.
- A simulação deve ser seletiva por agenda, evento, território e relevância, mas o estado abstrato dos NPCs continua coerente fora da área visível; visibilidade não define existência nem pausa a vida do NPC.

## 5. Integração sistêmica

- Residências, empregos, escolas, comércios e serviços devem referenciar instalações e territórios válidos.
- Finanças dos NPCs devem integrar-se ao sistema econômico/ledger existente, com lançamentos rastreáveis e sem criar dinheiro silenciosamente.
- Saúde, polícia, bombeiros, transporte e serviços públicos devem integrar-se ao sistema de ocorrências e despacho, sem duplicar entidades ou fluxos já existentes.
- Ações de jogadores e do Mestre devem poder consultar e intervir nos sistemas conforme permissões; toda intervenção administrativa deve ser auditável.
- A simulação deve respeitar regras de visibilidade do mapa, proximidade e conhecimento dos personagens.

## 6. Critérios de aceite

1. Importar dados de exemplo com fonte e proveniência; reimportar não duplica instalações.
2. Corrigir manualmente posição/endereço/território e comprovar que uma atualização externa não sobrescreve a correção.
3. Instalação sem coordenada confirmada permanece sem coordenada inventada.
4. Validar vínculo de instalações aos territórios existentes da campanha sem alterar sua árvore territorial.
5. NPC sem residência procura moradia; NPC empregado tem local de trabalho, salário e jornada.
6. NPC executa rotina casa-trabalho-casa com rota compatível e estado persistente.
7. NPC pode consumir, pagar contas e ter saldo/dívidas coerentes e auditáveis.
8. NPC pode estudar, adoecer, procurar atendimento e interagir com ocorrências policiais/justiça.
9. Família e relações persistem e afetam comportamentos/rotinas.
10. NPCs e cidade continuam progredindo durante período sem jogadores conectados.
11. Reiniciar/reprocessar não duplica efeitos econômicos ou eventos já concluídos.
12. O mapa aplica regras de proximidade/visibilidade e não expõe NPCs distantes indevidamente.
13. Testes usam banco SQLite temporário/descartável; nenhuma homologação altera o banco real da campanha.
14. Cobrir testes de integração, API, persistência e navegador para os fluxos principais; CI verde não substitui revisão do diff e dos critérios.
15. Importação/reimportação e vínculos entre família, moradia, emprego, saúde e ocorrências reutilizam o mesmo ID canônico, sem duplicar NPC.
16. NPC possui no máximo uma residência principal ativa; mudança mantém histórico, e endereço desconhecido não produz posição fictícia.
17. NPC falecido ou em estado incompatível não executa rotina, recebe salário, compra, dirige ou inicia atividade vedada.
18. Reinício e execução simultânea da mesma agenda não duplicam eventos; checkpoint só avança junto com a aplicação atômica dos efeitos.
19. Período sem jogadores é recuperado por lotes determinísticos, sem pular eventos vencidos ou revelar posições ocultas.

## 7. Limites e dependências

Este contrato não afirma que os recursos já existem. A implementação deve primeiro auditar e reutilizar os sistemas existentes de mapa/NAV, territórios, locais, NPCs/N-VIVO, empregos, economia/ledger, transporte, ocorrências, polícia e serviços públicos. Não duplicar subsistemas nem alterar a geografia definida da campanha.

Separar a implementação em entregas pequenas e testáveis. Manter esta PR em Draft até que os fluxos cobertos pelos critérios de aceite estejam implementados, revisados e homologados.
