# INFRA-1 — Infraestrutura urbana e serviços essenciais

**Escopo:** contrato funcional para Mestre RPG 1.1.4.  
**Origem:** Quiz 12 — Infraestrutura urbana e serviços essenciais (20 requisitos selecionados).  
**Tipo desta PR:** documentação de requisitos; não implementa código, rotas, banco, telas ou simulação.

## Objetivo

Definir infraestrutura urbana persistente, espacialmente coerente e operacional, que abasteça residências, empresas, hospitais e instituições, com redes, cobertura, capacidade, consumo, falhas, equipes, manutenção e controle pelo Mestre. A cidade deve continuar funcionando e sofrendo consequências mesmo sem jogadores por perto.

## Requisitos funcionais confirmados

1. A rede de energia abastece residências, comércios, hospitais e instalações públicas.
2. Quedas de energia afetam equipamentos, iluminação, semáforos e serviços.
3. NPCs e empresas pagam contas de energia conforme o consumo.
4. Geradores e sistemas de emergência podem manter instalações críticas funcionando.
5. A rede de água abastece residências, empresas e instituições públicas.
6. Falta de água afeta higiene, saúde, alimentação e funcionamento dos estabelecimentos.
7. A rede de esgoto coleta e trata resíduos conforme a cobertura disponível.
8. Vazamentos e rompimentos podem causar alagamentos e interrupções.
9. A coleta de lixo possui rotas, horários, veículos e equipes.
10. Acúmulo de lixo pode afetar a limpeza, a saúde e o funcionamento dos bairros.
11. Serviços de limpeza urbana realizam manutenção de ruas, praças e espaços públicos.
12. A iluminação pública funciona por ruas e regiões, com falhas e manutenção.
13. Internet e telefonia conectam residências, empresas, serviços e instituições.
14. Falhas de comunicação podem prejudicar chamados, transações e operações.
15. Antenas, centrais e infraestrutura de comunicação possuem localização e cobertura.
16. Obras públicas podem bloquear ruas, alterar rotas e interromper redes de serviços.
17. Equipes técnicas recebem chamados, trabalham em turnos e atendem ocorrências.
18. Manutenções preventivas e reparos emergenciais afetam a disponibilidade dos serviços.
19. A infraestrutura possui capacidade limitada e pode ficar sobrecarregada conforme a demanda.
20. O Mestre pode criar, editar, interromper e reparar redes e serviços pelo mapa.

## Modelo de domínio

### Redes e ativos físicos
- Domínios mínimos: energia elétrica, abastecimento de água, esgoto/saneamento, coleta e limpeza urbana, iluminação pública e telecomunicações.
- Representar ativos, trechos, nós/conexões, áreas de cobertura, capacidade, estado operacional, dependências, responsável, manutenção e histórico.
- Localização e topologia devem corresponder a dados confirmados ou cadastrados pelo Mestre; não inventar traçados, coordenadas, conexões, centrais, antenas ou capacidades.
- Redes podem atravessar territórios existentes, mas não alteram a hierarquia territorial da campanha.
- Uma instalação só é considerada conectada quando existir ligação explícita e operacional à rede pertinente; proximidade geográfica não implica abastecimento.

### Topologia, dependências e propagação de falhas

- Cada serviço/ativo declara tipo de conexão, nó de origem, caminho de distribuição, direção, capacidade, compatibilidade, área atendida e dependências necessárias. Instalação não é atendida apenas por estar próxima de uma rede.
- O fornecimento é calculado sobre um caminho operacional explícito desde a fonte até a instalação. Trecho desconectado, fechado, incompatível, sem capacidade ou em manutenção interrompe ou limita somente os consumidores dependentes daquele caminho.
- Falhas propagam pelos vínculos cadastrados: desligar uma subestação afeta os nós/instalações dependentes; não desligar automaticamente toda a cidade nem afetar consumidores sem ligação confirmada.
- Redundância, alimentação alternativa, gerador, rota de contingência e comutação só existem quando cadastrados e operacionais. A comutação registra causa, caminho anterior/novo, limite, tempo de transição e consumidores afetados; não presumir redundância.
- Topologia alterada pelo Mestre ou por importação externa gera nova versão com autoria, fonte, instante e comparação anterior/posterior. Reprocessar uma falha usa a versão e os ativos atingidos no momento do evento, preservando o impacto histórico.
- Estado do serviço deve distinguir conectado, disponível, limitado, interrompido, sem ligação conhecida e desconhecido. Ausência de leitura não significa consumo zero, falha confirmada ou abastecimento normal.

### Capacidade, consumo e cobrança
- Residências, empresas, hospitais e instituições possuem demanda/consumo por serviço, medido por períodos da simulação.
- Cada trecho, nó ou unidade operacional tem capacidade finita. Sobrecarga deve produzir efeitos segundo regras determinísticas (redução, interrupção ou degradação), nunca capacidade infinita ou falha arbitrária.
- Contas devem derivar de consumo registrado, tarifa vigente, período e entidade responsável. Pagamentos, débitos e inadimplência integram o sistema financeiro/economia e não podem ser cobrados em duplicidade.
- O sistema precisa distinguir serviço disponível, limitado, interrompido, sem ligação conhecida e com estado desconhecido.

### Energia e contingência
- Falhas elétricas podem afetar iluminação, semáforos, bombas, equipamentos hospitalares, comércios, residências e comunicações conforme dependências físicas cadastradas.
- Geradores e sistemas de emergência possuem combustível/energia, capacidade, autonomia, manutenção, estado e instalações atendidas.
- Geradores não suprem automaticamente toda a instalação: a cobertura e as cargas prioritárias precisam estar configuradas.
- Retorno da rede deve restaurar os serviços de forma consistente, sem duplicar eventos ou perder o histórico da interrupção.

### Água, esgoto e saneamento
- Abastecimento considera fonte, tratamento, distribuição, ligações e capacidade quando esses dados estiverem disponíveis.
- Falta de água pode prejudicar higiene, saúde, preparo de alimentos e operação de estabelecimentos de acordo com a duração e as reservas existentes.
- Esgoto deve distinguir coleta, transporte e tratamento. Ausência de cobertura não pode ser apresentada como tratamento efetivo.
- Vazamentos, rompimentos e obstruções podem gerar ocorrência, perda de serviço, alagamento ou contaminação conforme a posição e o tipo do ativo afetado.
- Reparos e isolamento de trechos devem atualizar a disponibilidade dos serviços impactados.

### Resíduos e limpeza urbana
- Coleta é executada por equipes, veículos, depósitos/instalações e rotas/horários configurados.
- A simulação registra volume coletado, capacidade do veículo, serviço executado e áreas não atendidas.
- Acúmulo de resíduos evolui conforme geração, coleta e condições locais; efeitos sobre limpeza, saúde e atividade econômica devem seguir regras explícitas.
- Limpeza de ruas, praças e espaços públicos deve ter equipes, equipamentos, frequência e histórico de execução.

### Iluminação pública e telecomunicações
- Iluminação deve ser associada a trechos/áreas e ativos cadastrados, com estado, consumo, falhas e manutenção.
- Internet e telefonia dependem de infraestrutura, cobertura, energia e capacidade; uma antena ou central só atende as áreas e serviços ligados à sua cobertura configurada.
- Interrupções de comunicação podem afetar chamadas, transações e coordenação de serviços conforme dependências reais do sistema.
- Não presumir cobertura universal nem conectividade só porque há uma instalação no mapa.

### Obras, equipes e manutenção
- Obras possuem área/trecho afetado, responsável, cronograma, equipe, recursos, status e impacto sobre vias e redes.
- Bloqueios e desvios integram o sistema de ruas, trânsito, transporte público, entregas, ambulâncias e demais veículos de emergência.
- Equipes técnicas são NPCs ou grupos de trabalho com função, escala, turno, base, equipamentos, veículos, capacidade e disponibilidade.
- Chamados de manutenção são registrados, classificados, priorizados, atribuídos e concluídos com materiais, tempo e responsáveis.
- Manutenção preventiva segue agenda; falhas imprevistas geram atendimento emergencial. Reparo deve atualizar ativos e disponibilidade sem apagar o histórico.
- Não permitir que a mesma equipe ou recurso seja escalado para atendimentos simultâneos incompatíveis.

### Chamados técnicos, reserva e execução de reparos

- Chamado vincula ativo/trecho afetado, serviço, sintomas/evidência, prioridade, solicitante, responsável, território e estado, com histórico de triagem, atribuição, deslocamento, execução, validação e encerramento.
- Atribuir um reparo reserva equipe, veículo, ferramenta, material e janela de trabalho necessários. Uma equipe ou recurso não pode executar chamados incompatíveis simultaneamente.
- Iniciar reparo exige equipe presente/atribuída, ativo identificável e material disponível; consumo de material, custo, indisponibilidade e tempo são registrados no mesmo evento operacional.
- Reparo não restaura automaticamente todo o domínio: cada ativo reparado passa por teste/validação e só então retorna ao estado operacional; consumidores downstream são restaurados conforme caminho e capacidade reais.
- Cancelar, interromper ou reatribuir chamado libera reservas uma única vez e mantém as tentativas anteriores no histórico. Repetir encerramento não duplica serviço, pagamento ou restauração.
- Obras ou reparos podem exigir isolamento de trecho e bloqueio viário sincronizados com mapa/transportes; término remove apenas os bloqueios vinculados ao chamado/obra que foi concluído.

### Controle do Mestre e mapa
- O Mestre pode cadastrar, posicionar, editar, ativar/desativar, interromper e reparar redes, trechos, ativos, instalações, equipes e ocorrências.
- Edições manuais devem registrar autoria, data, motivo e versão anterior, e não podem ser sobrescritas por sincronização externa.
- O mapa deve mostrar redes e ativos conforme permissões e camadas selecionadas; jogadores veem apenas o que suas regras de percepção e acesso permitem.
- O Mestre pode consultar dependências e visualizar quais residências, estabelecimentos e serviços serão afetados por uma falha ou obra.
- Mudanças de rede e interrupções precisam ser refletidas no mapa, no estado dos serviços e nas rotas dependentes.

## Integrações obrigatórias

- **Cidade e povoamento:** associar instalações e endereços confirmados a redes e serviços sem inventar coordenadas ou alterar os territórios existentes.
- **NPCs e vida autônoma:** rotinas de consumo, pagamentos, trabalho de equipes, manutenção e reações a interrupções.
- **Economia e empresas:** consumo, tarifas, contas, dívidas, compras de insumos, fornecedores e custo operacional.
- **Saúde e hospitais:** água, energia, saneamento, comunicações, geradores, refrigeração e continuidade de serviços críticos.
- **Serviços públicos e emergência:** chamados técnicos, bombeiros, saúde, polícia e coordenação municipal.
- **Transporte e mapa:** obras, bloqueios, desvios, coleta, veículos técnicos e rotas de emergência.
- **Relógio e simulação:** consumo, faturamento, ciclos de coleta, escalas, falhas, manutenção e recuperação ao longo do tempo.

## Critérios de aceite

1. É possível representar os domínios de infraestrutura e seus ativos sem inventar cobertura ou localização.
2. Endereços e instalações só recebem ligação a redes quando houver conexão cadastrada e operacional.
3. A capacidade é finita e a demanda acumulada pode produzir sobrecarga segundo regras explícitas.
4. Consumo e faturamento são rastreáveis por entidade, serviço, período e tarifa, sem lançamentos duplicados.
5. Interrupções de energia atualizam os sistemas dependentes cadastrados, incluindo semáforos, iluminação e instalações críticas.
6. Geradores possuem autonomia e cargas atendidas limitadas, com consumo e manutenção próprios.
7. Falta de água e falhas de saneamento produzem consequências localizadas e coerentes com as ligações afetadas.
8. Vazamentos e rompimentos criam ocorrências e afetam os trechos e serviços conectados, sem efeitos globais arbitrários.
9. Coleta e limpeza urbana executam rotas, escalas e capacidades limitadas, registrando áreas atendidas e pendências.
10. Iluminação e telecomunicações refletem cobertura, dependências e interrupções cadastradas.
11. Obras alteram vias e rotas de forma integrada a trânsito, transporte e emergência.
12. Chamados técnicos podem ser priorizados, atribuídos a equipes disponíveis e encerrados com histórico.
13. Manutenções preventivas e corretivas alteram o estado operacional e o histórico do ativo.
14. O Mestre consegue administrar redes e serviços pelo mapa, com permissões, auditoria e preservação de dados manuais.
15. A simulação continua fora da presença de jogadores, respeitando limites de processamento e evitando duplicidade em reinicializações.
16. Uma instalação só recebe serviço quando existe caminho explícito, compatível e operacional desde a fonte; proximidade não cria conexão.
17. Falha em ativo afeta apenas dependências registradas e restauração segue os caminhos alternativos realmente cadastrados.
18. Redundância/gerador não configurado não é presumido; falha de leitura permanece desconhecida, não vira disponibilidade ou consumo inventado.
19. Equipes e materiais são reservados atomicamente para reparos; concorrência não atribui o mesmo recurso a chamados incompatíveis.
20. Reparar ativo exige validação antes de restaurar consumidores e preserva bloqueios, custos e histórico sem duplicidade.

## Dados, segurança e validação

- Importações externas devem registrar fonte, identificador externo, data de atualização e confiança; nunca sobrescrever alterações manuais do Mestre.
- Dados desconhecidos devem permanecer explicitamente desconhecidos. Não criar cobertura, coordenadas, capacidade, consumo ou conectividade fictícios.
- Usar SQLite temporário/descartável em testes; nunca alterar o banco real da campanha.
- Testar topologia/conectividade, capacidade e sobrecarga, faturas, interrupções e restauração, autonomia de geradores, vazamentos, coleta, cobertura de telecom, obras, despacho de equipes, concorrência e auditoria.
- Testar reinicialização e ciclos de simulação para assegurar idempotência: não duplicar contas, falhas, chamados, coletas, manutenções ou equipes.
- Simular impactos apenas nas instalações e trechos efetivamente dependentes do ativo afetado.

## Fora do escopo desta PR

Esta PR é exclusivamente documental. Não implementa a infraestrutura, não altera o banco de campanha, não cria dados fictícios e não modifica os territórios da campanha. A implementação deve ser dividida em entregas pequenas, com migrações não destrutivas, testes de banco descartável, validação e revisão por PR.

## Coordenação

Integrar com os contratos de cidade/NPCs, serviços públicos, saúde, economia, transporte e mapa. Antes da implementação, auditar modelos existentes de endereços, instalações, vias, ocorrências, equipes, consumo e lançamentos financeiros para reutilizar sistemas existentes e evitar duplicação.
