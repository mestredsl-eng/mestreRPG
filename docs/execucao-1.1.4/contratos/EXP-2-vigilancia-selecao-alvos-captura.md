# Contrato — EXP-2: vigilância, seleção de alvos e captura

Target release: v1.1.4  
Refs: #522, #576, #603

## Objetivo

Definir como uma célula humana ou organização clandestina observa pistas, seleciona possíveis alvos sobrenaturais e tenta capturá-los sem conhecimento global automático, sem captura garantida e sem retirar a agência de personagens/NPCs. Este contrato depende da compartimentação de EXP-1, da filiação e conhecimento de SOC-1, de rotas reais do NAV e das consequências/descoberta de EXP-3.

**Esta PR é contrato de domínio. Não implementa captura nem afirma que a funcionalidade já existe.**

## Reuso obrigatório

- EXP-1 para instalações, equipe, equipamentos, recursos, permissões e sujeitos já cadastrados.
- SOC-1 para facção, filiação, hierarquia e conhecimento por observador.
- NAV/N-MAPA para posição confirmada, caminho, rota, distância, acesso e deslocamento real.
- Sistema de fichas, ações, testes, condições, combate, inventário, saúde e efeitos já existentes.
- POL para ocorrência, investigação, evidência, cadeia de custódia e resposta institucional, sem converter automaticamente denúncia em fato.
- EXP-3 para resgate, fuga, sequelas, vazamento e descoberta.
- Auditoria, relógio do mundo, eventos idempotentes e permissões por campanha.

Não criar outra ficha de criatura, inventário, saúde, combate, sistema de rotas ou livro financeiro para esta funcionalidade.

## Regra vinculante de confirmação sobrenatural

A classificação de um alvo como sobrenatural exige:

1. **Duas evidências independentes**, com proveniência distinta e verificável; pelo menos uma deve ser evidência direta; ou
2. **Uma única evidência direta inequívoca**, quando a regra do jogo/Mestre reconhecer expressamente que ela, por si só, elimina explicações alternativas razoáveis.

Regras de independência:

- Duas cópias, recortes, repostagens ou testemunhos que repetem a mesma fonte contam como uma origem, não como duas evidências independentes.
- A evidência deve registrar origem, autor/observador, instante do mundo, local/contexto, método de obtenção, vínculo com caso/alvo e classificação (direta, indireta, testemunhal, documental ou derivada).
- Uma evidência derivada herda a dependência da fonte original; resumir, republicar ou analisar um mesmo registro não cria independência.
- Suspeita, rumor, denúncia, boato, comportamento incomum, ausência de explicação ou proximidade de uma instalação não confirmam natureza sobrenatural.
- A exceção de evidência única inequívoca precisa de justificativa e autoria do Mestre ou regra formal do sistema. Não pode ser inferida automaticamente pelo modelo de linguagem.
- Se as evidências forem contestadas, tiverem origem desconhecida ou cadeia comprometida, a confirmação fica pendente/rebaixada conforme regra explícita; nunca elevar confiança para compensar falta de dados.

A confirmação é um estado de conhecimento da organização/personagem que avaliou as evidências, não uma revelação global para toda a campanha.

## Conhecimento, vigilância e sigilo

- Cada célula, integrante ou observador só pode receber pistas às quais tenha acesso por função, presença, testemunho, investigação ou concessão explícita. Ser membro de uma facção, empregado, gestor ou proprietário não concede acesso automático a todos os dados.
- A vigilância registra alvo observado, observador/equipe, local confirmado, intervalo do relógio do mundo, método, alcance, linha de visão/percepção quando aplicável, resultado e evidências produzidas.
- A equipe não observa uma posição oculta apenas por consultar o banco ou por conhecer um endereço histórico. A posição atual precisa ser percebida por regra válida, informada por fonte autorizada ou obtida por investigação legítima.
- Alvo fora de alcance, atrás de bloqueio, sem visibilidade/percepção ou em local inacessível não gera observação confirmada. O resultado deve ser “sem contato”, “perdido” ou “desconhecido”, sem coordenada inventada.
- Uma pista pode justificar investigação ou suspeita sem revelar identidade, espécie, residência, rota ou instalação secreta. Cada campo é projetado separadamente por ACL.
- A interface, REST, mapa, feed/Internet, notificações, Socket.IO, logs, exportação e backup não podem vazar localização, identidade, evidência ou intenção secreta a observadores não autorizados.
- Memória narrativa diferencia observação direta, afirmação de terceiro, rumor, hipótese e conclusão. Texto gerado não constitui nova evidência nem confirmação.

## Seleção de alvos e estado de investigação

A seleção deve partir de pistas e fatos já disponíveis à organização, nunca de uma listagem global de personagens ou de uma consulta privilegiada não autorizada.

Estados mínimos do alvo no dossiê da célula:

- **pista:** informação não verificada recebida de fonte identificada ou desconhecida;
- **suspeito:** hipótese de investigação sustentada por indícios, ainda sem confirmação sobrenatural;
- **sob vigilância:** observação ativa autorizada e com janela/recursos registrados;
- **identificado:** identidade vinculada a personagem/NPC canônico com fonte e confiança registradas;
- **sobrenatural confirmado:** regra de evidências acima satisfeita e autorização persistida;
- **captura planejada:** equipe, local, rota, recursos e condições foram verificados, sem ainda abordar o alvo;
- **captura em tentativa:** abordagem iniciada e oposição/resposta em resolução;
- **capturado:** somente após resultado válido da resolução e confirmação física da custódia;
- **perdido, abortado, escapou, resgatado, libertado ou transferido:** desfechos separados, com autor, instante e motivo.

Mudanças de estado exigem evento persistido, ator autorizado, estado anterior esperado e chave de idempotência. Repetir a mesma solicitação não cria outra equipe, abordagem, captura ou transferência.

## Planejamento de captura e recursos

Antes de iniciar abordagem, o servidor deve verificar dentro da mesma transação:

- alvo canônico, campanha correta e conhecimento/autorização da equipe;
- natureza/estado de confirmação exigido pelo plano;
- posição/última observação e validade temporal dessa informação;
- local, acesso e rota disponíveis no mapa/NAV, sem inventar coordenadas ou caminhos;
- integrantes ativos, função e disponibilidade, sem duplicar pessoas ou escalar NPC indisponível;
- equipamentos, veículos, instalações, contenção e demais recursos já existentes e efetivamente disponíveis em EXP-1;
- permissões por membro, escopo da tarefa, recursos reservados e limites da campanha;
- possibilidade de desistência, falha, resistência, fuga e intervenção de terceiros.

Reserva de equipe, veículo, equipamento e instalação é atômica e exclusiva para ações incompatíveis. Reassociação, transferência de titularidade, extinção da empresa, indisponibilidade ou perda do recurso devem ser revalidadas antes e durante o deslocamento. A associação administrativa não cria propriedade, disponibilidade nem autorização de uso.

A rota e o deslocamento são resolvidos pelo NAV com dados existentes. A equipe não chega instantaneamente ao alvo, e uma ETA não equivale a presença. Alteração de caminho, perda de contato, bloqueio ou ausência de destino válido pode causar espera, replanejamento ou aborto documentado.

## Agência do alvo e resolução

- Captura é uma tentativa sujeita a oposição e falha, não um resultado automático por decisão da IA, do Mestre ou do endpoint.
- O alvo pode perceber a vigilância quando as regras permitirem, evitar contato, fugir, negociar, resistir, pedir ajuda ou ser resgatado. Ações do alvo são resolvidas pelas regras existentes de ação/teste/combate e pelo contexto físico.
- Personagem de jogador não pode ser convertido em capturado sem oportunidade de resposta e resolução explícita conforme as regras da campanha. A automação não pode retirar controle do jogador nem resolver sucesso por texto narrativo.
- NPC também conserva agência e estado: pode não cooperar, resistir, fugir ou buscar auxílio segundo seus atributos, conhecimento e objetivos válidos. A decisão não pode depender de informação que o NPC não conhece.
- Qualquer contenção, dano, condição, restrição, transporte ou alteração de ficha usa os domínios já existentes, com autoria e evento de origem. Não criar efeitos mecânicos sem regra aprovada.
- Captura só é confirmada quando a resolução mecânica foi concluída e a custódia/localização do alvo está efetivamente confirmada. Iniciar abordagem, vencer um teste isolado ou registrar texto de sucesso não prova transporte ou custódia.
- Falha pode consumir tempo, recurso ou gerar evidência/ocorrência apenas quando regra explícita determinar. Nunca punir automaticamente alvo ou equipe por uma tentativa que não ocorreu.

## Custódia, transferência, fuga e resgate

- A captura mantém vínculo ao personagem/NPC original; não cria cópia da vítima, nova ficha ou inventário paralelo.
- O registro de custódia contém responsável, local/instalação real, início, fundamento, estado, recursos envolvidos, visibilidade e histórico de transferências.
- Entrega e recebimento da vítima exigem partes identificadas e confirmação de ambas. Transferência sem aceite, rota ou local válido fica pendente e não muda o custodiante.
- A vítima pode escapar, ser libertada ou resgatada. O resultado encerra ou altera a custódia de maneira idempotente e preserva o histórico; não apaga o evento de captura nem duplica o personagem.
- Condição de saúde, ferimentos, tratamento e recuperação usam o sistema de saúde/ficha existente. Não criar prontuário, HP ou procedimento paralelo.
- Evidências coletadas durante vigilância/abordagem/captura seguem a cadeia de custódia de POL/EXP-3. Contaminação, perda ou quebra de cadeia é registrada e não apaga o original.
- Vazamento e descoberta dependem de observador elegível, evidência ou investigação legítima; a prisão/captura não torna automaticamente pública a existência da célula ou a natureza do alvo.

## Auditoria, concorrência e recuperação

- Operação grava solicitante, organização, membros, alvo, intenção, local/rota, recursos, instante do mundo, regra/teste aplicado, resultado, motivo e correlação com evidências.
- Ações confirmadas são append-only. Correção, revogação ou estorno gera evento compensatório referenciando o original.
- Estado, reservas e efeitos mecânicos obrigatórios são gravados atomicamente. Falha parcial reverte a operação inteira.
- Toda tentativa persistente usa requestId/chave de idempotência estável. Replay, retry, reconexão e retomada pós-reinício não duplicam equipe, recurso, captura, dano, evidência ou transferência.
- Pausa da campanha congela o relógio e não avança vigilância, deslocamento, janela de observação ou custódia. Retomada usa checkpoint do relógio do mundo e não reproduz efeitos já liquidados.
- Testes usam banco SQLite temporário/descartável; nunca modificar base real de campanha.

## Limites

- Não criar alvos, NPCs, organizações, equipamentos, veículos, prisões, instalações, coordenadas, evidências ou rotas que não existam nos registros da campanha.
- Não expor a identidade sobrenatural do alvo, a instalação ou a equipe a quem não tenha conhecimento legítimo.
- Não transformar rumor, notícia, coincidência ou texto gerado por IA em confirmação.
- Não garantir captura, não retirar agência do alvo e não criar procedimentos reais executáveis de contenção, tortura ou experimentação.
- Não criar economia, estoque, saúde, combate ou inventário paralelos.

## Critérios de aceite

1. Alvo permanece como pista/suspeito quando há somente rumores ou fontes duplicadas.
2. Duas evidências independentes com pelo menos uma direta permitem confirmação; duas cópias/derivados da mesma origem contam uma única fonte.
3. Uma evidência única só permite confirmação quando inequívoca e com justificativa/autoria explícita; o modelo de linguagem não decide a exceção.
4. Confirmação e dossiê são visíveis somente aos observadores autorizados; jogador/NPC sem permissão não descobre identidade, local, evidência ou célula.
5. Vigilância respeita presença, alcance, visibilidade, bloqueios e validade temporal; sem observação válida, não inventa posição.
6. Uma captura não inicia sem alvo conhecido/confirmado conforme regra, equipe ativa, rota real, local válido e recursos disponíveis.
7. Equipes e recursos não podem ser reservados por operações incompatíveis concorrentes; disputa resulta em uma única reserva vencedora.
8. Extinção de empresa, transferência de titularidade, perda de veículo/equipamento ou revogação de acesso invalida/replaneja operação antes de continuar.
9. NAV confirma chegada por evento real; ETA ou solicitação não equivale a presença no local.
10. Resistência, fuga, negociação, pedido de ajuda e resgate podem alterar o resultado; personagem de jogador recebe oportunidade de resposta e não é capturado automaticamente.
11. Falha e cancelamento preservam histórico e liberam cada reserva exatamente uma vez; retry não duplica efeitos.
12. Captura, custódia, transferência, fuga, libertação e resgate mantêm o mesmo ID canônico e histórico append-only.
13. Evidência derivada mantém vínculo com fonte original; quebra de cadeia é registrada e restringe conclusão.
14. Saúde, combate, condições, transporte, inventário e finanças usam os sistemas existentes, com efeitos transacionais e auditáveis.
15. Pausa/reinício não avança relógio nem duplica observações, deslocamentos, capturas ou transferências.
16. Testes negativos cobrem campanha cruzada, permissões, canais indiretos, falta de evidência independente, recurso indisponível, rota inexistente, concorrência, falha, replay e restore.
17. Homologação inclui testes unitários, API/HTTP, integração com EXP-1/SOC-1/NAV/POL/EXP-3 e navegador. CI verde no SHA exato não substitui revisão do diff e dos critérios.

## Dependências e ordem

- EXP-1: fonte de verdade de instalações, equipe, permissões, recursos e sujeitos.
- SOC-1: filiação, função e conhecimento compartimentado.
- NAV/N-MAPA: posições confirmadas, rotas e deslocamento real.
- POL: ocorrência, evidência, cadeia de custódia e resposta.
- EXP-3: consequências, resgate, fuga, vazamento e descoberta.

Sem essas dependências válidas, a operação deve permanecer pendente ou ser recusada; não fabricar dados para completar o fluxo.

**Estado desta PR:** contrato documental. Implementação funcional, migrations, API, UI, mapa, sockets e homologação são entregas posteriores e separadas.
