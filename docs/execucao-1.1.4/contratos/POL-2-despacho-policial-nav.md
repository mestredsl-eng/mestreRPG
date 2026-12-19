# Contrato — POL-2: triagem e despacho policial autônomo

Target release: v1.1.4  
Refs #522, #286, #554, #561, #562

## Objetivo
Classificar denúncias/ocorrências e acionar recursos policiais existentes quando houver capacidade, deslocamento e jurisdição válidos. A denúncia continua sendo relato, não prova de crime.

## Reuso obrigatório
`emergencias`/C-V2, ocorrências, órgãos civis, policiais NPC e seus vínculos de emprego/equipamento, grafo NAV, viagens validadas, relógio, disponibilidade e auditoria.

## Escopo
1. Auditar o ciclo atual de emergência/ocorrência e identificar pontos de extensão; não criar central/dispatch/viaturas duplicadas.
2. Classificar prioridade a partir da gravidade relatada, risco atual, vítimas, evidências disponíveis e confiabilidade da fonte — sem converter automaticamente denúncia em fato.
3. Selecionar equipe elegível por jurisdição, turno, disponibilidade, recursos/equipamento e distância/caminho válido.
4. Despachar pelo NAV; viagem aresta a aresta, sem teleporte; revalidar caminho e destino ao chegar.
5. Registrar aceite, indisponibilidade, atraso, cancelamento, chegada e motivo; falha de recurso não pode gerar resposta fictícia.
6. Respeitar limites de orçamento e reprocessamento idempotente.

## Auditoria de bloqueios de domínio — 2026-12-15

- `public_organs` já representa órgão público por campanha, tipo, território-sede, status e dados institucionais; `tipo="policia"` é a identidade do órgão.
- `org_members` vincula NPC/personagem ao órgão, com cargo, mandato de mundo e status. `membershipId=null` permite ocupante NPC. Não existe campo canônico de turno/escala ou estado "em serviço"; vínculo ativo/mandato vigente **não prova** que o policial está de plantão.
- O modelo atual não define requisitos canônicos de viatura, equipamento ou associação de veículo ao órgão/equipe. Não selecionar policial nem inventar capacidade com base em item, cargo ou veículo presumido.
- C-V2/`emergencias` representa chamado e resposta emergencial; não equivale a despacho policial. Segurança privada também não equivale a órgão público `policia`.
- O deslocamento deve reutilizar o motor NAV e a rotina cotidiana N-VIVO-5 (#563), sem criar um segundo motor de viagem.

**Regra de domínio definida para escala e recursos:**

- Cada órgão policial configura sua própria escala de serviço, vinculada ao relógio do mundo e ao calendário da campanha. A escala identifica explicitamente os integrantes/matrículas designados, os dias e intervalos de serviço, incluindo intervalos que atravessem a meia-noite e exceções/afastamentos.
- Um policial só está de serviço quando sua matrícula ativa está explicitamente coberta por uma escala vigente no instante do mundo. Pertencer ao órgão, ter mandato vigente ou possuir cargo não significa estar de plantão.
- Estar escalado é necessário, mas não suficiente: o agente também precisa estar vivo, capaz, disponível, dentro da jurisdição/alcance operacional e sem reserva ou impedimento incompatível. Incapacidade, afastamento, indisponibilidade e participação em outra ocorrência impedem novo despacho.
- Cada órgão configura os requisitos operacionais por categoria/tipo de ocorrência e missão. A regra indica quais funções, equipamentos e tipos de transporte são obrigatórios, opcionais ou dispensáveis; não existe exigência universal de viatura ou de um kit fixo para toda ocorrência.
- Recurso obrigatório precisa existir de verdade, estar registrado/associado ao órgão ou equipe conforme o modelo patrimonial canônico e estar disponível. Viatura/equipamento reservado, indisponível, sem operador habilitado quando necessário ou inexistente não satisfaz o requisito.
- A elegibilidade considera simultaneamente escala vigente, disponibilidade real, qualificação, requisitos da ocorrência, recursos existentes, jurisdição e rota NAV. A reserva dos agentes e recursos elegíveis continua atômica com a criação da viagem.
- Configuração de escala ou regra operacional ausente/inválida não autoriza presumir plantão nem dispensar requisitos: o incidente fica pendente com motivo auditável até haver configuração válida. Não criar turnos, policiais, veículos, equipamentos ou disponibilidade por padrão.

A representação persistente de escalas, atribuições e regras operacionais deve ser canônica, validada por campanha/órgão e consultada pelo serviço de despacho; não esconder dados com controle de acesso dentro de JSON institucional sem ACL.

## Concorrência e ciclo de despacho

- **Reserva atômica:** elegibilidade, reserva exclusiva da equipe/viatura/recursos e criação da viagem NAV devem ocorrer sob a mesma transação ou mecanismo de concorrência equivalente. Duas ocorrências simultâneas não podem reservar a mesma equipe.
- **Revalidação:** antes de confirmar o despacho, revalidar plantão, jurisdição, recursos, destino, rota e estado da ocorrência. Se qualquer requisito mudou, não despachar; manter pendente com motivo.
- **Idempotência:** cada tentativa usa chave estável da ocorrência e versão/evento de despacho. Retry, reentrega ou replay não cria outra viagem, reserva, débito ou evento de aceite.
- **Reserva e liberação:** cancelamento, falha de rota, indisponibilidade superveniente ou conclusão liberam a reserva uma única vez e registram responsável, causa e instante.
- **Reavaliação limitada:** incidente pendente só é reavaliado por tick/evento relevante ou janela de retry definida; não executar loop contínuo, nem rebaixar indefinidamente ocorrências antigas sem política explícita.
- **Pausa/restauração:** relógio pausado congela fila, prazo e viagem. Retomar não dispara todos os despachos atrasados em lote; restauração invalida tentativas/viagens de gerações anteriores.

## Não fazer
Não duplicar o sistema C-V2; não criar viatura sem patrimônio/estoque real; não garantir resposta; não prender/sentenciar nesta fatia; não expor relatos restritos a personagens sem autorização.

## Aceite
- Incidente elegível pode despachar equipe; ausência de equipe/caminho/escala/regra operacional válida retorna estado pendente com justificativa.
- A escala é resolvida pelo relógio do mundo e pelas atribuições explícitas; vínculo ativo/mandato/cargo, isoladamente, nunca equivale a estar de serviço.
- Regras por tipo de ocorrência definem requisitos obrigatórios/opcionais/dispensáveis de funções, equipamentos e transporte; só recursos existentes, associados e disponíveis podem satisfazê-los.
- Distância, jurisdição, rota bloqueada, prioridade, disponibilidade, escala vigente e requisitos configurados afetam despacho.
- Duas ocorrências concorrentes não reservam a mesma equipe/viatura; seleção, reserva e viagem são atômicas.
- Cancelamento/falha libera reserva e orçamento uma única vez; retry/replay não duplica viagem ou débito.
- Sem teleporte; chegada validada; campanha pausada congela fila/viagem e retomada não faz despacho retroativo em lote.
- Testes de concorrência com equipe disputada, retry, cancelamento, recurso esgotado, jurisdição, segredo, cross-campaign e restore.
- CI e pareceres FILHO/INTER/TG no SHA exato.

Dependências: #562, N-VIVO-4 (#561) e N-VIVO-5 (#563) integradas; integrar POL-1B conforme disponibilidade. Estado inicial: contrato, sem despacho policial autônomo.