# Contrato — SERV-1: serviços públicos, emergência e saúde

Target release: v1.1.4  
Refs: #522, #286, #604, #605, #606, #610, #611, #563, #600, #601

## Objetivo

Definir a camada de serviços públicos da cidade para que bombeiros, atendimento pré-hospitalar, hospitais e órgãos municipais existam como instituições operacionais da campanha — com instalações, equipes, escalas, jurisdição, recursos, demanda e atendimento rastreáveis — e não apenas como nomes ou pontos decorativos no mapa.

Este contrato não afirma que esses serviços já estejam implementados. A futura implementação deve reutilizar os órgãos públicos, membros, personagens NPC, instalações, imóveis, veículos, inventário, NAV, relógio do mundo, ocorrências, empresas e ledger já existentes.

## Domínios cobertos

1. **Bombeiros e defesa civil:** prevenção e resposta a incêndio, resgate e incidentes compatíveis com recursos e competências cadastrados.
2. **Atendimento pré-hospitalar:** despacho de ambulância/equipe, transporte de paciente e entrega em unidade de saúde elegível.
3. **Hospitais e unidades de saúde:** pronto atendimento, triagem, capacidade, equipe de plantão, recursos e registro de atendimento; internação e alta somente quando houver estado e regras canônicas.
4. **Serviços municipais:** órgãos e equipes de serviços urbanos configuráveis (por exemplo, manutenção, saneamento e limpeza), com solicitações, prioridade, território atendido, escala e conclusão auditável.

A campanha configura quais órgãos, instalações, equipes, serviços, horários, áreas, recursos e capacidades existem. Ausência de cadastro significa indisponibilidade; o sistema não cria automaticamente bombeiros, ambulâncias, leitos, profissionais, viaturas ou orçamento.

## Reuso e integração obrigatórios

- **POL-2A/POL-2B (#610/#611):** modelo de órgãos, escalas, jurisdição, regras, seleção de equipe, reserva de recursos e despacho; generalizar sem duplicar o domínio policial nem presumir que todo órgão é polícia.
- **NAV/N-VIVO (#554/#561/#563):** deslocamento físico de equipes e veículos por rotas válidas, relógio do mundo, ETA baseado em dados reais, pausa, revalidação, chegada somente após atualização do local canônico.
- **Mapa (#600/#601):** instalações e equipes aparecem apenas nas projeções autorizadas e com localização cartográfica cadastrada; mapa não cria posição, capacidade ou rota.
- **Ocorrências e pistas:** solicitações e incidentes usam identificadores de origem, trilha de eventos e estados idempotentes; preservar autoria, proveniência e histórico.
- **NPCs e trabalho:** profissionais são personagens existentes com vínculo, qualificação, escala e condição operacional válidos. Emprego ou cargo isolado não significa plantão nem habilitação.
- **Economia/ledger:** custos, tarifas, orçamento e pagamentos usam os lançamentos e contas canônicos. Não criar caixa, dívida, estoque ou moeda paralelos.

## Regras de operação

- Cada serviço deve declarar tipos de demanda aceitos, requisitos de equipe/qualificação, recursos necessários, território, escala, capacidade e condições de acesso.
- A elegibilidade é calculada no instante do mundo e revalidada dentro da transação que reserva equipe e recursos.
- Um profissional, veículo, equipamento, vaga ou leito não pode ser reservado simultaneamente por demandas incompatíveis.
- A seleção considera prioridade operacional configurada, distância/ETA NAV válido, capacidade, disponibilidade e recursos; empates devem ser determinísticos.
- Sem equipe, escala, jurisdição, rota, recurso, capacidade, acesso ou orçamento válidos, a demanda permanece pendente com motivo auditável. Não teleportar equipes nem declarar atendimento concluído.
- Ambulância só conclui transporte após chegada física a uma unidade elegível; o hospital confirma recebimento/capacidade antes de registrar admissão.
- Incêndio, resgate, triagem e tratamento não recebem probabilidades, tempos, custos, prognósticos ou resultados inventados. Regras sem fonte canônica permanecem explicitamente pendentes de adjudicação do Dono.
- O relógio pausado suspende deslocamento e prazos do serviço. Cancelamento, morte/arquivamento, perda de vínculo, indisponibilidade ou mudança de destino libera reservas de forma transacional e auditável.
- Visibilidade de jogadores segue percepção e ACL; dados de pacientes, investigações, instalações restritas e fichas não podem vazar por mapa, feed, socket, exportação ou restauração.

## Interface esperada

- Mestre configura órgãos, instalações, tipos de serviço, territórios, escalas, equipes, recursos, capacidades e regras.
- Mestre acompanha solicitações, fila, despacho, equipe/veículo em trânsito, chegada, atendimento e conclusão, com motivo de pendência.
- Jogadores recebem apenas informações públicas ou percebidas e podem acionar serviços disponíveis quando a regra da campanha permitir.
- O mapa distingue instalações cadastradas, equipes em local conhecido e deslocamentos efetivamente autorizados; não inventa ícones posicionados sem coordenadas.

## Testes e homologação obrigatórios

- Testes unitários e HTTP em SQLite temporário para isolamento por campanha, autorização, elegibilidade, escala noturna, jurisdição, capacidade, concorrência de reservas, idempotência, cancelamento, retry e auditoria.
- Cenários positivos e negativos para bombeiros, ambulância, hospital e cada serviço municipal configurado.
- Viagem real NAV com relógio: sem teleporte, sem ETA inventado, pausa/retomada e revalidação de rota/veículo/equipe.
- Falha de pagamento/orçamento, ausência de leito/recurso, equipe indisponível e destino restrito não podem produzir atendimento fictício.
- Export/import, snapshot/restore e projeções de mapa devem preservar estado ou limpar reservas transitórias conforme o padrão canônico.
- Build, typecheck, suites dedicadas, Playwright, Windows e editor cartográfico verdes no SHA exato; FILHO homologa, INTER audita e Técnico Geral integra. CI verde não substitui revisão funcional.

## Fora do escopo desta fatia

- Não cria ou popula órgãos, hospitais, estações, profissionais, ambulâncias, leitos, recursos, rotas ou coordenadas na campanha real.
- Não altera os territórios ou a geografia existente de Nova York.
- Não implementa prontuário médico detalhado, diagnóstico clínico, cirurgia, mortalidade probabilística, leis ou protocolos sem decisão explícita do Dono.
- Não substitui POL-3 (resposta policial/cadeia de custódia) nem POL-4 (consequências sociais/memória).
- Não cria sistemas paralelos de despacho, viagem, emprego, inventário, finanças ou mapa.

## Dependências e sequência

1. Integrar e homologar a base comum de escalas, jurisdição e reservas de POL-2A/POL-2B (#610/#611).
2. Implementar a camada genérica de serviços públicos sem duplicar o fluxo policial.
3. Conectar bombeiros, atendimento pré-hospitalar, hospitais e serviços municipais como configurações/domínios distintos sobre a mesma infraestrutura.
4. Homologar cada fluxo ponta a ponta antes de declarar SERV-1 concluído.

**Estado:** contrato de domínio e aceite. Implementação funcional ainda necessária; manter esta PR Draft.


## Ampliação transversal — operação dos serviços públicos e coordenação municipal

Além das especialidades descritas neste contrato, todo serviço público deverá funcionar como órgão/instalação com autoridade, território, equipe, recursos, orçamento, atendimento, fila, indicadores e histórico. O contrato não cria unidades fictícias nem substitui contratos especializados de saúde, bombeiros, polícia e infraestrutura.

### A. Catálogo de serviços públicos

- Administração municipal e distrital, atendimento ao cidadão, protocolo, licenças, registros e fiscalização.
- Limpeza urbana, coleta de resíduos, manutenção de vias, praças, iluminação e arborização.
- Água, esgoto, drenagem, energia, telecomunicações e gestão de interrupções.
- Saúde, vigilância sanitária, hospitais, clínicas, atendimento pré-hospitalar e campanhas de prevenção.
- Bombeiros, salvamento, defesa civil, abrigos e gestão de desastres.
- Polícia, fiscalização viária, segurança pública, investigação e custódia, respeitando o contrato de justiça.
- Assistência social, acolhimento, apoio a pessoas desabrigadas, famílias vulneráveis e pessoas sem recursos, quando configurado.
- Educação, bibliotecas, equipamentos culturais, esportivos e comunitários, conforme contrato de comunidade.
- Serviços funerários/cemiteriais e registros administrativos correlatos, quando existentes.
- Defesa do consumidor, fiscalização comercial, inspeção de estabelecimentos e licenciamento quando o sistema/campanha possuir regras.

### B. Órgãos, instalações, equipe e autoridade

- Cada órgão possui identificador, tipo, esfera/competência, sede, jurisdição, horário, responsável, hierarquia, instalações, quadro de pessoal, orçamento, recursos e estado.
- Sede e jurisdição são conceitos distintos; território atendido precisa ser explícito.
- Funcionários e agentes possuem função, qualificação, vínculo, escala, autoridade, equipamentos, remuneração, afastamento e histórico.
- A autoridade de cada função limita o que pode aprovar, executar, consultar ou inspecionar.
- Não duplicar NPC, veículo, local, equipamento ou estoque ao vinculá-lo a um órgão; usar referências ao patrimônio canônico.

### C. Atendimento público e protocolo

- Solicitações possuem cidadão/entidade, canal, assunto, local, documentos, prioridade, responsável, prazo, estado e histórico.
- Fluxo geral: recebido → validado → classificado → encaminhado → em atendimento → pendente de informação/recurso → concluído/indeferido/arquivado.
- Atendimento pode exigir pagamento/taxa, documentação, inspeção ou autorização, conforme regra configurada.
- O solicitante pode acompanhar somente sua solicitação e informação pública; dados de terceiros e registros internos permanecem restritos.
- Prazos, filas e capacidade dependem da equipe e do órgão; falta de recursos gera atraso explícito.
- O Mestre pode protocolar solicitação manual ou acompanhar eventos originados por NPCs.

### D. Orçamento e continuidade

- Órgãos possuem orçamento, fundos, despesas, folha, contratos, manutenção, estoque e aquisições vinculados ao ledger.
- Falta de verba, material, energia, equipe ou infraestrutura afeta serviço e prazo.
- Despesas públicas não são ilimitadas; aquisições exigem disponibilidade, contrato e registro.
- Emergência pode permitir prioridade ou remanejamento somente segundo regra configurada e auditada.
- Indicadores incluem atendimentos, tempo de resposta, capacidade, pendências, falhas, incidentes e satisfação quando implementados.

### E. Coordenação de ocorrências e centros de comando

- Uma ocorrência pode envolver bombeiros, saúde, polícia, infraestrutura, trânsito e defesa civil, mas deve possuir um registro canônico e eventos correlacionados.
- Centro de comando define responsável/coordenador, serviços acionados, objetivo, perímetro, recursos, canais, status e histórico.
- Cada órgão recebe apenas os dados necessários à função; não distribuir prontuário, identidade secreta, fonte protegida ou investigação restrita a todos os participantes.
- Despachos precisam reservar recursos sem dupla alocação; chegada e conclusão são confirmadas pelos serviços NAV/estado canônico.
- Falta de comunicação pode atrasar coordenação e deve ser refletida no fluxo.

### F. Transparência, privacidade e controle do Mestre

- Registros administrativos possuem autor, data de mundo, motivo, antes/depois e órgão responsável.
- Dados públicos, dados pessoais, sigilo operacional e evidência judicial são classificações separadas.
- Jogador pode consultar serviços e registros públicos compatíveis; NPC só conhece o que recebeu ou observou.
- Mestre possui visão administrativa, pode criar órgão/serviço/ocorrência, ajustar capacidade e executar correções auditadas.
- Não inferir instituições, orçamento, equipes ou localização ausentes; cadastrar como desconhecidos até fonte ou ação do Mestre.

### G. Critérios adicionais de aceite

1. Órgão possui jurisdição, equipe, escala, orçamento e capacidade explícitos.
2. Solicitação pública atravessa estados e respeita prazo, documento, custo e fila.
3. Ocorrências multiagência usam registro canônico, correlação e ACL mínima.
4. Recursos/equipes não são duplicados em diferentes serviços.
5. Falta de orçamento, equipe e infraestrutura afeta operação de forma rastreável.
6. Dados pessoais e operacionais seguem permissões por órgão e função.
7. O Mestre pode auditar cada atendimento, despacho, gasto e alteração.
8. Testes cobrem solicitações concorrentes, encaminhamento, autorização, falta de recurso, interrupção, recuperação e restore.

