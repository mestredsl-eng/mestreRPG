# Contrato NPC-INTERACAO-1 — interação social, econômica e narrativa

**Release:** v1.1.4  
**Tipo:** contrato funcional/documental; não declara implementação concluída.

## Objetivo

Definir interações consistentes entre jogadores, Mestre e NPCs persistentes, aproveitando identidade, personalidade, memória, relações, estado de vida, emprego, economia, ocorrências e mapa existentes.

## 1. Conversação e influência

- Conversa livre com respostas coerentes com personalidade, conhecimento, contexto e memória do NPC.
- Persuasão, intimidação, negociação, engano e interrogatório, com resultados condicionados por contexto e consequências.
- NPCs podem mentir, omitir, guardar segredos e revelar informações gradualmente.
- NPCs reconhecem jogadores e lembram encontros e acontecimentos relevantes.
- Reações e respostas não podem conceder ao NPC conhecimento que ele não possui.

## 2. Relações e vínculos

- Amizade, romance, rivalidade e inimizade, com evolução persistente.
- NPCs podem reconhecer, aceitar, recusar ou encerrar vínculos.
- Convites para grupos, equipes e organizações devem respeitar vontade, confiança, interesses e contexto.
- Vínculos familiares, sociais, profissionais e criminais devem integrar o histórico do NPC sem duplicar cadastros.

## 3. Serviços, trabalho e economia

- Jogadores podem contratar NPCs para serviços, trabalhos e missões.
- Jogadores/Mestre podem oferecer emprego, demitir e pagar salários conforme permissões.
- Compra, venda, negociação e troca de objetos e propriedades.
- Solicitação de transporte, entregas, comida e outros serviços.
- Pedidos de ajuda, informação, abrigo e atendimento.
- Toda transação deve registrar contraparte, valor, objeto/serviço, estado e resultado no sistema econômico/ledger existente. Não duplicar pagamentos ou criar saldo sem lançamento rastreável.

## 4. Crime, segurança e testemunho

- NPCs podem denunciar, chamar polícia ou pedir socorro em resposta a situações percebidas.
- NPCs podem testemunhar crimes e reconhecer suspeitos quando houver condições plausíveis de observação e memória.
- NPCs reagem a ameaças, agressões e tentativas de manipulação de acordo com personalidade, capacidades, medo, relações e contexto.
- Denúncias, testemunhos e reconhecimentos devem preservar origem, confiabilidade e incerteza; não transformar suspeita em prova automática.
- Consequências integram ocorrências, investigação, polícia e justiça existentes.

## 5. Mapa e acompanhamento

- Jogadores só podem acompanhar ou localizar NPCs quando tiverem meios legítimos de percebê-los ou obter sua localização.
- Respeitar proximidade, linha de visão, conhecimento dos personagens e regras de visibilidade da mesa.
- Não expor automaticamente posição, residência, rotas ou informações privadas de NPCs distantes.
- Serviços e encontros devem se relacionar a locais e deslocamentos existentes, sem inventar coordenadas.

## 6. Ferramentas do Mestre

O Mestre deve poder, conforme permissões:
- controlar, mover, reposicionar e editar NPCs manualmente;
- criar diálogos, objetivos, rotinas e eventos;
- consultar ficha, residência, emprego, finanças, relações e histórico;
- inspecionar memória, conhecimentos, segredos, tarefas e estado atual;
- visualizar a origem e o histórico de intervenções administrativas.

Intervenções do Mestre devem ser auditáveis e não apagar silenciosamente o histórico narrativo ou econômico.

## 7. Critérios de aceite

1. Diálogo livre usa personalidade, conhecimento e memória do NPC e não revela informações desconhecidas.
2. Persuasão, intimidação, negociação, engano e interrogatório produzem resultados contextuais e persistentes.
3. Relações sociais mudam com eventos e permanecem após reinício.
4. NPC pode aceitar/recusar contratação, emprego, serviço, missão e convite para grupo.
5. Pagamentos e comércio geram lançamentos únicos e auditáveis no ledger existente.
6. NPC pode solicitar ajuda, transporte, comida, entrega ou atendimento e o pedido tem ciclo de vida verificável.
7. Mentiras e segredos são possíveis sem o sistema apresentar conteúdo oculto como fato conhecido pelo jogador.
8. Denúncia, socorro, testemunho e reconhecimento dependem do que o NPC percebeu e lembrará.
9. Reação a ameaça considera contexto e não é idêntica para todos os NPCs.
10. Localização de NPC respeita visibilidade, proximidade e permissões; não vaza posição privada.
11. Mestre consegue editar e inspecionar os campos definidos, com trilha de auditoria.
12. Testes cobrem persistência, permissões, API e navegador; usam SQLite temporário e não alteram o banco real da campanha.

## 8. Dependências e limites

Auditar e reutilizar NPCs/N-VIVO, diálogos/IA existentes, relações, empregos, ledger, inventário/comércio, transporte, mapa/NAV, ocorrências, polícia e permissões. Não criar sistemas paralelos nem afirmar que funcionalidades estão implementadas sem testes.

Manter a PR em Draft até implementação, revisão independente e homologação integral dos critérios de aceite.
