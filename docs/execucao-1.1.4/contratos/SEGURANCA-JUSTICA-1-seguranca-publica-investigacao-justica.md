# SEGURANÇA-JUSTIÇA-1 — Segurança pública, investigação e justiça

## Estado
Contrato de produto para Mestre RPG 1.1.4. Documento de requisitos; não declara que os sistemas estejam implementados.

## Objetivo
Definir um ecossistema vivo de segurança pública e justiça integrado à população, NPCs, mapa, economia, serviços de emergência e ocorrências. O sistema deve funcionar sem jogadores conectados e permitir criação e intervenção do Mestre com histórico auditável.

## 1. Estrutura policial e resposta
- Polícia possui delegacias, distritos, equipes e áreas de jurisdição vinculadas aos territórios existentes.
- Policiais NPCs têm identidade funcional, cargo, atribuições, escala, turno, rotina, equipe e local de trabalho.
- Chamados são recebidos, classificados por natureza/gravidade, encaminhados a unidades e acompanhados por estados até resolução ou encerramento.
- Despacho considera jurisdição, disponibilidade, capacidade, distância e rotas existentes; não presume viaturas, agentes ou instalações inexistentes.
- Agentes de trânsito e fiscalização integram a estrutura pertinente sem duplicar cadastros ou autoridades.

## 2. Ocorrências e investigação
- Crimes e incidentes geram registros com data/hora do mundo, local confirmado, envolvidos, vítimas, testemunhas, suspeitos, descrição e estado.
- Polícia investiga por linhas de apuração, pistas, provas, testemunhos e diligências; uma denúncia ou suspeita não equivale automaticamente a prova.
- NPCs podem registrar boletins, denunciar e prestar depoimentos; denúncias anônimas preservam a identidade da fonte e podem orientar apuração.
- Cenas podem ser isoladas, protegidas e liberadas, com responsáveis, perímetro, motivo e trilha de auditoria.
- Perícia registra vestígios e cadeia de custódia: coleta, responsável, local, data, acondicionamento, transferências, análises e descarte.
- Impressões, DNA, imagens e demais vestígios só existem quando efetivamente coletados ou introduzidos pelo Mestre; não gerar provas automáticas para resolver casos.
- Câmeras públicas/privadas têm localização, cobertura, operador, disponibilidade e retenção conhecidos. Só podem fornecer registros do campo de visão e período em que estavam operacionais.

## 2.1. Integridade probatória e cadeia de custódia

- Cada evidência possui identidade imutável, caso/ocorrência de origem, tipo, descrição, método de obtenção, local confirmado, instante do mundo, responsável pela coleta, testemunhas quando houver e vínculo com o item/arquivo/vestígio preservado.
- Coleta, acondicionamento, lacre, armazenamento, acesso, transferência, análise, devolução e descarte são eventos separados e append-only. Registrar ator, instante, origem, destino, motivo, estado anterior/posterior e referência à evidência.
- Transferência de custódia exige entrega e recebimento identificados. Não aceitar responsável ausente, sequência impossível, transferência sobreposta ou mudança de local sem evento correspondente.
- Material digital mantém referência ao original preservado, tamanho/tipo, hash de integridade quando aplicável, origem e trilha de extração. Análises geram derivados vinculados ao original; nunca substituem silenciosamente o arquivo coletado.
- A evidência pode estar coletada, lacrada, armazenada, em trânsito, em análise, devolvida, descartada, contestada ou com cadeia comprometida. Estado incompatível bloqueia ações que dependam de custódia válida.
- Quebra, lacre violado, acesso não autorizado, contaminação ou divergência não apaga a evidência: registra incidente, marca a cadeia como comprometida/contestada e exige revisão fundamentada do Mestre/autoridade competente.
- Correção de descrição, classificação ou metadado é novo evento com valor anterior, valor corrigido, autor, motivo e data; não editar nem excluir o registro histórico.
- Acesso a evidência e prontuário investigativo é restrito por papel, jurisdição, atribuição e sigilo do caso. Consultas, exportações, cópias e alterações sensíveis também entram na auditoria.

## 3. Suspeitos, abordagens e mandados
- Suspeitos podem ser identificados, procurados, abordados, interrogados e reconhecidos conforme evidências e regras do cenário.
- Abordagens, buscas, apreensões e prisões registram fundamento, agentes, envolvidos, local, resultado e evidências.
- Mandados de busca e prisão exigem autorização válida conforme o sistema jurídico configurado; registrar autoridade emissora, escopo, alvo, validade e execução.
- O sistema não deve converter automaticamente denúncia, reconhecimento incerto ou suspeita em culpa ou autorização legal.

## 4. Prisão e sistema penitenciário
- Prisões mantêm registro de custódia, fundamento, responsável, integridade, pertences, transferências, visitas e histórico.
- Presídios e unidades de custódia têm instalações, capacidade, funcionários, turnos, segurança, recursos e população efetivamente cadastrados.
- Entrada, transferência, soltura, fuga e outros eventos alteram a ocupação e geram auditoria.
- Fiança, liberdade provisória, cumprimento de pena e progressão dependem de decisão/regra legal registrada.
- Não inventar presídios, vagas, agentes, presos ou recursos para completar dados ausentes.

## 5. Justiça e representação
- Advogados podem representar jogadores e NPCs, registrar procurações, petições e atos processuais.
- Promotores e juízes conduzem acusações, audiências, decisões e julgamentos, conforme competências e regras do cenário.
- Processos vinculam ocorrência, partes, representantes, provas, testemunhos, mandados, audiências, decisões e recursos.
- Resultados possíveis incluem arquivamento, absolvição, condenação, multas, indenizações, fiança e penas, com fundamento e histórico.
- A condenação não deve ser inferida apenas da existência de uma ocorrência ou acusação.

## 6. Corrupção, abuso e organizações criminosas
- Corrupção, suborno, abuso de autoridade e desvios podem existir como eventos investigáveis, com envolvidos, indícios, provas e apuração interna.
- Facções e organizações criminosas possuem membros, hierarquia, vínculos, recursos, atividades, áreas de influência e disputas quando estabelecidos no mundo.
- Território de influência não altera a árvore territorial oficial da campanha.
- Relações e atividades criminosas devem afetar rotinas, riscos, economia, ocorrências e comportamento dos NPCs sem expor informação oculta aos jogadores sem percepção ou evidência.

## 7. Mapa, visibilidade e Mestre
- Mapa pode apresentar delegacias, unidades prisionais, cenas isoladas, ocorrências, equipes e deslocamentos conforme permissões.
- Jogadores veem apenas informações que seus personagens percebem ou obtêm legitimamente; dados investigativos, identidades protegidas e operações sigilosas permanecem restritos.
- Mestre pode criar e editar ocorrências, investigações, pistas, provas, mandados, processos, unidades e equipes, com autoria e histórico.
- Locais e posições dependem de dados confirmados; não inventar coordenadas ou instalações.
- Toda ação administrativa deve registrar autor, instante, motivo, valores anteriores e posteriores quando aplicável.

## 8. Integrações
- SERV-1: chamados, despacho, bombeiros, saúde, atendimento e incidentes.
- TRANSPORTE-1: viaturas, deslocamentos, bloqueios, acidentes e fiscalização viária.
- CIDADE-1: população, residências, empregos, instalações e rotinas dos NPCs.
- NPC-INTERACAO-1: diálogo, denúncias, testemunhos, intimidação, reconhecimento e relações.
- ECONOMIA-1: multas, fianças, indenizações, salários, custos operacionais e registros financeiros.
- POL-2A/POL-2B: políticas, permissões, jurisdição, auditoria e controles existentes.
- Mapa/NAV/N-VIVO: posição, rotas, proximidade, visibilidade e movimentação.

## 9.1. Estados e autoridade processual

- Cada caso, investigação, mandado e custódia possui estado explícito, autor responsável e transições permitidas. Encerramento, arquivamento, reabertura, suspensão e transferência preservam o histórico e exigem fundamento.
- Competências, prazos, requisitos de mandado, fiança, audiência e recurso são parâmetros do sistema jurídico configurado para a campanha; não presumir legislação real nem conceder poderes a agente sem competência cadastrada.
- Suspeito, indiciado, acusado e condenado são situações distintas. A ocorrência, denúncia, reconhecimento ou prisão não altera automaticamente o estado de culpa.
- Mandado deve vincular autoridade emissora, fundamento, alvo, local/objeto autorizado, escopo, validade e estado de execução. Expiração, revogação ou cumprimento impede nova execução.
- Acesso do Mestre para intervenção administrativa não apaga sigilo ou cadeia de custódia: registrar autoria, motivo e valores anteriores/posteriores, preservando as evidências originais.

## 9. Integridade, privacidade e desempenho
- Garantir controle de acesso por papel, jurisdição e sigilo do caso; registrar consultas e alterações sensíveis.
- Preservar cadeia de custódia e histórico imutável de eventos probatórios relevantes.
- Reprocessamentos não podem duplicar ocorrências, provas, mandados, custódias, multas ou lançamentos financeiros.
- Simulação deve continuar sem jogadores conectados, com processamento seletivo por evento, área e relevância.
- Testes devem cobrir permissões, sigilo, cadeia de custódia, jurisdição, estados processuais, auditoria, idempotência e falhas.
- Testes de persistência devem usar SQLite temporário/descartável, nunca o banco real da campanha.

## 10. Critérios de aceite
1. Chamados são classificados e encaminhados a equipes realmente disponíveis e jurisdicionadas.
2. Ocorrências vinculam envolvidos, local, testemunhos, evidências e estado de investigação.
3. Denúncias anônimas não são convertidas automaticamente em prova ou culpa.
4. Isolamento de cena e cadeia de custódia mantêm responsáveis e histórico.
5. Câmeras respeitam cobertura, funcionamento e retenção.
6. Mandados exigem autorização e têm escopo/validade auditáveis.
7. Custódia e transferências atualizam ocupação e histórico sem duplicidade.
8. Processos suportam representação, acusação, audiência, decisão e resultado fundamentado.
9. Facções e corrupção podem ser simuladas sem revelar segredos indevidamente.
10. Mestre controla os elementos com auditoria; jogadores recebem apenas informação permitida.
11. Dados ausentes não geram instalações, pessoas, provas ou coordenadas fictícias.
12. Testes usam banco descartável e cobrem segurança, integridade e desempenho.
13. Toda transferência de evidência exige remetente/destinatário e evento de entrega/recebimento; sequência inválida é recusada.
14. Violação de lacre, acesso indevido ou quebra de cadeia marca a evidência como contestada/comprometida sem apagar histórico.
15. Correções e análises preservam o original e registram autoria, motivo e vínculo com a versão anterior.
16. Usuários sem papel, jurisdição, atribuição ou sigilo não consultam nem exportam evidência; a tentativa é negada e auditada.
17. Mandado expirado, revogado ou fora do escopo não pode ser executado; a execução válida registra resultado e responsável.
18. Denúncia, suspeita, prisão e acusação não produzem condenação automática; transições processuais exigem autoridade e fundamento.

## Fora do escopo
Este contrato não autoriza alterar a geografia/territórios existentes, criar fatos probatórios automaticamente, povoar instalações fictícias, modificar o banco real da campanha ou declarar funcionalidades implementadas.
