# Contrato de execução — feat(mapa): N-MAPA-3 — desenhar caminhos e conectar rotas explicitamente

Este arquivo abre a frente de trabalho e fixa os limites de domínio. **Não é implementação funcional nem autorização para inventar regras.** O agente implementador deve atualizar este contrato somente quando a auditoria de código confirmar necessidade, mantendo os critérios de aceite e acrescentando evidências de testes.

Completar a camada geográfica do mundo permitindo ao Mestre desenhar caminhos e criar conexões de deslocamento explícitas.

## Reuso obrigatório
Editor cartográfico #550 (após sua integração), `worldPlaces`, NAV `travelRequests`, validações de acesso, territórios, veículos e projeção N-MAPA-2 (#549).

## Escopo desta PR
1. Auditar se já existe estrutura canônica que represente arestas/rotas; reutilizar antes de propor tabela nova.
2. Separar geometria visual (polilinha, ruas, túneis, trilhas, passagem secreta) da conectividade lógica.
3. Criar/editar/arquivar rotas com origem/destino explícitos, tipo, sentido e regra de acesso quando aplicável.
4. Fazer deslocamento consultar somente arestas lógicas e permissões válidas.
5. Expor a geometria à visão do Mestre e projetar aos jogadores apenas rotas que possam perceber/conhecer.

## Fora de escopo
Não calcular distância real por pixels; não inferir vizinhança ou acesso por proximidade; não substituir o tabuleiro tático VTT.

## Aceite
- Desenhar uma linha perto de dois lugares não os conecta.
- Rota sem endpoints válidos não é salva.
- Rota restrita/oculta não vaza para jogador sem conhecimento.
- Deslocamento usa a conectividade explícita, não apenas X/Y.
- Testes de campanha, sentido, acesso, projeção, volume e restore/export.

**Dependência:** #549 integrada; #550 deve estar integrada antes de acoplar UI ao editor existente. Desenvolver backend/contratos independentes sem editar em paralelo a tela de lugares.
