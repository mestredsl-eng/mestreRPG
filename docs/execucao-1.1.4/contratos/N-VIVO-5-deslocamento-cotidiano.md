# Contrato — N-VIVO-5: deslocamento cotidiano de NPCs

Target release: v1.1.4  
Refs #522, #286, #551, #554, #561

## Lacuna confirmada
A simulação já escolhe ações de necessidades e sono, e o grafo NAV já é usado para o deslocamento ao trabalho (#561). A implementação atual não completa o deslocamento geral até residência/serviços necessários para executar essas ações. O código deve ser auditado no HEAD atualizado antes de qualquer mudança para evitar duplicar viagem já existente.

## Objetivo
Permitir que NPCs cheguem fisicamente a uma residência ou serviço elegível para cumprir necessidades e compromissos cotidianos, usando o grafo canônico e o relógio do mundo.

## Reuso obrigatório
- `npc-simulacao.ts`, `npc-trabalho.ts`, `buscarCaminhoNaTx` e validação de caminho de #554/#561.
- `currentPlaceId`, `residencePropertyId`, lugares, saneamento, inventário e necessidades já existentes.
- orçamento/keyset de N-VIVO-1 e ações NEC-F1 de #551.
- relógio, pausa, auditoria, snapshot, export/import e restore atuais.

## Escopo
1. Mapear ações que já exigem deslocamento: residência/sono, alimentação, hidratação, sanitário e outros serviços existentes.
2. Resolver destino usando vínculos canônicos da campanha; nunca inferir rota por pixels, hierarquia territorial ou vizinhança perceptiva.
3. Planejar e persistir uma viagem idempotente, aresta a aresta, com revalidação de rota, origem/destino, NPC e acesso.
4. Executar a ação de destino somente após chegada física validada.
5. Cancelar/pausar viagens em rota arquivada, destino indisponível, personagem morto/arquivado, vínculo removido ou campanha pausada.
6. Respeitar orçamento de simulação e não bloquear o tick por falha isolada.

## Política de escolha automática de transporte — decisão do Dono (2026-12-19)

O NPC não usa um único meio fixo. A simulação deve avaliar os meios que realmente existem e estão utilizáveis naquele momento, incluindo:

- **A pé**, pelo caminho físico NAV válido.
- **Bicicleta**, quando o personagem possuir/acessar uma bicicleta ou houver serviço de aluguel/compartilhamento efetivamente configurado na campanha.
- **Veículo próprio, compartilhado ou alugado**, incluindo carro e moto, usando titularidade, locação, condição e disponibilidade canônicas.
- **Corrida por aplicativo**, reutilizando o domínio existente de `ride_requests` e uma plataforma ativa `companies.data.app_transporte=true`; considerar motorista e veículo disponíveis (por exemplo, carro ou moto), tarifa e prazo. Não acoplar a simulação à marca Uber: usar a plataforma cadastrada na campanha.
- **Transporte público agendado**, reutilizando `transit_routes`, horários, capacidade e tarifa (ônibus, trem, barco ou avião conforme a rota cadastrada).

A escolha é automática entre opções viáveis, considerando origem/destino, rota/acesso, disponibilidade real do serviço/veículo, horário de partida, tempo estimado, custo que o NPC consegue pagar, recursos necessários e urgência/necessidade da viagem. Entre opções igualmente viáveis, preferir menor tempo estimado; em empate, menor custo; persistindo empate, usar ordem determinística. Não presumir veículo, dinheiro, motorista, serviço, rota ou horário que não exista.

A duração não pode usar uma constante universal de 30 minutos por aresta. Deve vir do modo e dos dados canônicos da opção escolhida (distância/velocidade configuradas, duração da rota pública ou estimativa do serviço por aplicativo). Se faltarem dados indispensáveis para calcular ou validar a viagem, mantê-la pendente/sem deslocamento e registrar o motivo; não inventar velocidade nem teleportar.

A bicicleta ainda não tem serviço de aluguel/compartilhamento próprio identificado nesta auditoria e não aparece como categoria padronizada no comentário de `vehicles.kind`. O campo é textual, mas isso não prova que exista catálogo, disponibilidade, velocidade ou locação de bikes. Reutilizar bicicleta própria se estiver cadastrada; qualquer serviço compartilhado exige integração/configuração canônica, sem criar uma frota fictícia.

Persistir para auditoria o modo escolhido, a opção/veículo/driver/rota efetivamente usados, estimativa e duração real, custo e motivo da escolha. Revalidar disponibilidade, pagamento, acesso e caminho durante a viagem. Usar os fluxos financeiros e de transporte existentes quando houver cobrança; não criar ledger ou pagamento paralelo.

## Estado da implementação na PR #563 — implementação integrada, homologação pendente

### Conectado nesta revisão
- Caminhada apenas quando o Mestre configurar a velocidade média na aba Informações da campanha (0,1–30 km/h). A API persiste em `settings.transporte.velocidade_caminhada_kmh`, preserva as demais chaves e aceita limpar o campo para desativar a modalidade. Sem parâmetro, caminhada não é oferecida.
- Caminhada, veículos próprios/compartilhados/alugados e corrida por app só calculam ETA quando **todas** as arestas NAV do trajeto têm `world_routes.distancia_metros` cadastrada pelo Mestre; o valor é convertido de metros para quilômetros. Geometria e `posX/posY` nunca entram nessa conta.
- Bicicleta, carro e moto apenas quando o NPC tem acesso canônico ao veículo, a velocidade média está cadastrada, o veículo não está estacionado/ocupado/reservado e há combustível suficiente para veículos motorizados.
- Nesta fatia, somente bicicleta/carro/moto de propriedade direta do NPC, sem locatário e sem tarifa de uso positiva explicitamente configurada, são elegíveis. Frota empresarial/compartilhada, veículo alugado e veículo com `custo_por_km_cents > 0` ficam fail-closed e fora do aceite: a cobrança/locação desses usos ainda não está integrada ao ciclo NPC. Não são tratados como custo zero nem debitados por ledger paralelo.
- Corrida por aplicativo reutiliza a plataforma ativa `companies.data.app_transporte`, motoristas NPC empregados, presentes na origem e elegíveis (`status` `aprovada/reaberta`, sem morte vigente), veículos elegíveis, ETA/tarifa existentes e `ride_requests`. O `driverId` fica persistido em `__viagem`; o motorista é excluído da simulação autônoma enquanto a corrida está ativa e sua posição acompanha cada avanço do passageiro. A cada tick são revalidados identidade, emprego, vida/status, disponibilidade, origem atual, plataforma e veículo. Perda de elegibilidade cancela a corrida e libera a reserva sem cobrança. NPC morto ou arquivado nunca é escalado. A tarifa é liquidada na chegada pelo fluxo financeiro de corridas já existente.
- Transporte público reutiliza `transit_routes`: rota direta entre origem/destino, próxima partida cadastrada, duração positiva `dados.duracao_ms`, capacidade e tarifa. Reserva um lugar F1 por NPC, faz cobrança pela conta canônica do NPC e credita a conta de destino configurada/erário territorial; cancelamento estorna a reserva paga.
- A comparação usa tempo total até a chegada (incluindo espera de transporte público), depois menor custo e desempate determinístico. A duração por aresta soma exatamente o ETA calculado e não usa minutos arbitrários por aresta.
- Reserva de veículo impede dupla utilização; combustível/quilometragem só são lançados na conclusão. Falha de pagamento na chegada mantém o NPC no local anterior para retry, sem teleporte nem consumo duplicado.
- Rota, origem/destino, motorista, veículo, combustível, assentos, conta pagadora e conta destino são revalidados no momento de iniciar/concluir. Cancelamentos liberam reservas e estornam reserva de transporte público.
- Testes unitários cobrem distribuição exata do ETA, rejeição de velocidade/distância inválida, seleção da próxima partida pública e ordenação ETA→custo→desempate. O smoke SQLite/HTTP N-VIVO-5 acrescenta corrida por app com motorista/veículo sincronizados em múltiplos ticks, revalidação após emprego revogado/morte/arquivamento e cobrança somente na chegada; transporte público com dois NPCs disputando capacidade 1, reserva e estorno; veículo próprio com filtro de tarifa compartilhada/positiva, combustível, reserva, cancelamento por rota e retry. Locações/frota compartilhada continuam explicitamente fora do aceite. O smoke N-VIVO anterior cobre caminhada real de 1km e os cenários J-10a/J-10b mantêm origem/necessidade intactas quando não existe modalidade real.

### Limites explícitos que continuam fail-closed
- Transporte público agendado está disponível apenas quando existe linha direta cadastrada entre a origem e o destino do trajeto NAV. Não há integração fictícia de baldeações nem deslocamento inventado até uma estação intermediária.
- Caminhada exige configuração explícita da campanha; não foi introduzida velocidade padrão.
- Veículo sem velocidade cadastrada, bicicleta não cadastrada como veículo elegível, veículo estacionado/ocupado, falta de combustível, ausência de assentos, tarifa sem saldo ou conta de destino válida não vira opção. Frota empresarial/compartilhada, locação e veículos com custo positivo por km estão explicitamente fora desta fatia até integração financeira canônica.
- Teste unitário não substitui homologação SQLite/API do cenário completo (reserva, lotação, débito/crédito, estorno, combustível, cancelamento e retry). Manter Draft até essa homologação e CI no SHA exato.

## Não fazer
- Não duplicar o mecanismo de viagem ao trabalho da #561.
- Não teleportar nem creditar consumo/sono/serviço antes da chegada.
- Não criar mapa, agenda, inventário, necessidade ou transporte paralelo.
- Não criar fluxo de pagamento, folha/ledger ou transporte paralelo; quando a modalidade escolhida exigir cobrança, reutilizar integralmente os domínios canônicos existentes.

## Aceite
- Testes para rota válida, rota inexistente, bloqueio durante trajeto, destino arquivado, vínculo removido, pausa, morte, retry e chegada.
- Sono só é registrado na residência; consumo só ocorre no destino/condição elegível; sem serviço, registrar impossibilidade sem inventar recurso.
- Orçamento e round-robin permanecem limitados; nenhum NPC atravessa campanha.
- Export/import/snapshot/restore preservam ou limpam estado transitório conforme o padrão canônico.
- Build, suítes N-VIVO/NAV/NEC e CI verde no SHA exato; FILHO, INTER e TG homologam.

## Dependências
#551, #554 e #561 integradas. Se a auditoria mostrar que um caso já está coberto, documentar e excluir esse caso do diff.

Estado atual: a PR #563 integra seleção de transporte e materialização do trajeto. A medida física das arestas é cadastrada pelo Mestre em `world_routes.distancia_metros`; rotas legadas permanecem `NULL` até serem medidas. Coordenadas de mapa/geometria são exclusivamente visuais e nunca são usadas para estimar distância ou ETA. Transporte público usa a agenda/duração/capacidade reais de `transit_routes`. A homologação SQLite/API completa e CI no SHA final ainda são obrigatórias; manter Draft até concluí-las.