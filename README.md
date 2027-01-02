# Mestre RPG

Plataforma de RPG hospedada no PC do mestre para criar campanhas online, personalizar fichas e regras e conduzir uma mesa sincronizada em tempo real. Mestres, jogadores e espectadores acessam pelo navegador, sem precisar instalar um cliente.


## Documentação oficial

Consulte a **[Wiki do Mestre RPG](https://github.com/mestredsl-eng/mestreRPG/wiki)** para encontrar os manuais do Mestre, Jogador e Espectador, guias dos sistemas de campanha, instruções de instalação e operação e documentação técnica.

- [Começar pela visão geral](https://github.com/mestredsl-eng/mestreRPG/wiki/Visao-geral)
- [Instalação e primeiro acesso](https://github.com/mestredsl-eng/mestreRPG/wiki/Instalacao-e-primeiro-acesso)
- [Manual do Mestre](https://github.com/mestredsl-eng/mestreRPG/wiki/Manual-do-Mestre)

As páginas-fonte ficam em `wiki/` neste repositório. Para corrigir ou ampliar a documentação, altere esses arquivos e envie uma Pull Request. A Wiki publicada é sincronizada a partir da branch `main`; não mantenha uma cópia divergente editando páginas diretamente no GitHub Wiki.

## Stack

- **Backend:** Node.js + TypeScript (Express + Socket.IO + SQLite/Drizzle)
- **Frontend:** React + TypeScript (Vite)
- **Banco:** SQLite local (`banco/mestre-rpg.db`), migrações via Drizzle
- **Monorepo:** npm workspaces (`servidor/`, `site/`)

## Primeiros passos

```bash
npm install          # instala dependências dos workspaces
npm run db:migrate   # cria/atualiza o banco SQLite
npm run dev          # sobe API (3001) e front (5173) em paralelo
```

Ou, no Windows, dê dois cliques em `iniciar-mestre-rpg.bat`.

## Estrutura

```
servidor/   API Node/TS — rotas, sockets, banco, migrações
site/       Interface React — telas do mestre, jogador e espectador
banco/      SQLite local (não versionado)
arquivos/   Arquivos das campanhas (não versionado)
backups/    Backups locais (não versionado)
configuracao/  Configurações do servidor (servidor.json)
```

## Estado atual

- **Etapa 1 — Fundação:** estrutura, servidor, banco com schema completo e interface base.
- **Etapa 2 — Contas e autenticação:** login, sessões persistentes (cookie httpOnly), papéis de administrador, gerenciamento de usuários e Socket.IO autenticado.

- **Etapa 3 — Campanhas, participantes e convites:** criação/edição de campanhas com sistema de RPG livre, papéis por campanha (mestre/jogador/espectador), gestão de participantes com aprovação e bloqueio, convites por código/link com hash, limite de usos e expiração, sincronização via Socket.IO por sala de campanha.

- **Etapa 4 — Editor de fichas e personagens:** modelos de ficha por campanha com versões publicáveis, editor visual de seções/campos (13 tipos, incluindo calculados com fórmulas), visibilidade e permissão de edição por campo validadas no servidor, personagens com aprovação e fichas renderizadas dinamicamente.
- **Etapas 5–9:** motor de regras personalizável, inventário/equipamentos/veículos/finanças fictícias, mesa em tempo real (chat, testes, turnos manuais ou por iniciativa d20, timer, espectador e rolagem física 3D), diário/anotações/snapshots/histórico e biblioteca de arquivos das campanhas.
- **Etapa 10 — Backup e administração do servidor:** backups completos automáticos (banco + arquivos + configuração + versão), restauração com confirmação e rollback, painel "Servidor" no admin, logs operacionais com rotação, health detalhado, encerramento controlado e suporte a proxy HTTPS.
- **Etapa 11 — Diário, anotações e histórico de sessões:** anexos em anotações (arquivos da biblioteca vinculados à nota, com a mesma permissão do arquivo), compartilhamento seletivo por anotação e histórico de sessão enriquecido com alterações relevantes da campanha (auditoria) — detalhe interno visível só ao mestre.
- **Etapa 12 — Salvamento e recuperação de campanhas:** salvamento automático com debounce (qualquer mutação agenda um ponto "Automático", retenção de 20 por campanha), pontos de recuperação manuais com nome/data/descrição, restauração com confirmação `RESTAURAR` + snapshot prévio + auditoria, exportação/importação de campanha em JSON (binários embutidos; conflito de identificador exige substituição explícita pelo mestre), histórico de restaurações e resumo do estado atual na aba Histórico.
- **Etapa 13 — Modo espectador:** pessoas acompanham a campanha sem criar personagem, com acesso em tempo real à mesa, chat e rolagens públicas, acompanhamento de turnos, documentos/histórico autorizados, mensagens opcionais e permissões individuais por espectador (enviar mensagens, ver biblioteca, ver histórico) — validadas no backend.
- **Etapa 14 — Acabamento e mobile:** fundação responsiva global, tabelas densas convertidas em cartões no mobile, fileiras específicas da mesa/regras/arquivos adaptadas e homologação visual com screenshots, verificação de overflow horizontal e erros de console em desktop e celular.
- **Etapa 15 — Segurança e publicação:** correções de autorização de membros, robustez e tratamento de erros, atualização de dependências vulneráveis (drizzle-orm, zod), headers de segurança HTTP, restrição de origem do Socket.IO, rate limiting, SPA servida pelo próprio backend, suporte a proxy/HTTPS e acesso externo via NetBird/Tunnel.
- **Sistema financeiro do personagem:** carteira derivada de tabela `moeda` com saldo inicial, entradas, saídas e saldo atual calculado (`saldo inicial + entradas − saídas`), coluna de seleção Entrada/Saída, formatação BRL com tolerância a valores legados (`"1.111,11"`), permissões por campo e saldo inicial configurável — sem integração automática com compras do inventário.
- **Inventário com cálculos:** campos `tabela` semânticos `item` calculam peso/espaço/valor por linha (`quantidade × unidade`) e resumo geral, com validação de munição (`atual ≤ máxima`), valores não-negativos e tolerância a registros antigos.
- **Poderes × Defeitos:** elementos de regra com níveis graduados (`selecao_nivel`), custos por nível (inclusive negativos que concedem pontos), limites configuráveis de poderes/defeitos, exigência de defeito e validação no backend.
- **Pontos de Vida (HP) e Vitalidade:** HP máximo configurável por campanha (`base + atributo × por nível`, ex.: 100 + Vigor×20), HP atual persistido com dano/recuperação/ajuste, limites (0–máximo) e histórico com motivo e autor. Vitalidade: escala de níveis configurável que reduz dados nas rolagens — penalidade aplicada no backend, Incapacitado bloqueia ações do jogador (mestre pode autorizar exceção). Conversão automática de ferimentos (dano de HP → subida de vitalidade) configurável por limiares de percentual na aba Regras.
- **Patrimônio — permissões granulares:** o mestre controla separadamente sete permissões dos jogadores: adicionar itens, remover itens, editar equipamentos, editar veículos, criar contas, realizar compra/venda e transferir valores por PIX fictício. As mudanças feitas em Regras são refletidas na tela de Patrimônio em tempo real, sem exigir recarregamento. O backend continua sendo a autoridade e bloqueia operações não autorizadas.
- **VTT (mesa virtual):** mapas táticos com tokens de personagem, movimento em tempo real, névoa de guerra sincronizada, tokens de NPC ocultos até exibição explícita do mestre e ficha de NPC com visibilidade decidida pelo mestre. A régua mede de ponto livre a ponto livre, de token a ponto ou entre tokens, com encaixe (snap), suporte a mouse e toque e calibração exclusiva do mestre. O tabuleiro respeita as dimensões e a proporção real do mapa, sem distorcer a arte. A medição é local e temporária: não é transmitida nem gravada como traço. Jogadores só conseguem encaixar a régua em tokens que já podem visualizar; régua e pincel da névoa são ferramentas mutuamente exclusivas.
- **Biblioteca de regras inicial:** sementes de talentos, habilidades, conhecimentos, profissões, vantagens, defeitos, poderes, disciplinas, perícias, itens, veículos e dinheiro — semeadas por campanha sem duplicar.


## Destaques da versão 1.1.0

A versão 1.1.0 acrescenta a Internet diegética e conecta lojas ao patrimônio do personagem:

- **Gate de Internet por personagem:** exige pelo menos 1 ponto em **Computador ou Tecnologia** e a posse de um dispositivo físico reconhecido, como **notebook ou celular**. A validação é feita no servidor, usa referências canônicas do Acervo, considera itens equipados e é reavaliada em cada operação; perder o requisito revoga o acesso e interrompe a entrega de eventos em tempo real.
- **Lojas por campanha:** criação e gerenciamento de lojas, gestores, ofertas e caixas separados por loja, respeitando campanha, membership e papel do participante.
- **Compra e venda integradas:** o personagem compra ofertas da loja ou vende itens do próprio inventário para uma loja. Saldo, preço, quantidade, estoque, item equipado e permissões são conferidos no servidor; recibos, inventário e histórico financeiro permanecem vinculados à operação. Não há integração com pagamentos reais.
- **Equipamento/Armazém:** consulta separada de inventário, equipamentos e veículos, com vínculos reais entre item e equipamento, localização/estado, peso e capacidade quando disponíveis. A edição continua no painel Patrimônio; a venda encaminha o item para a operação financeira na Internet.

## Destaques da versão 1.0.8

A versão 1.0.8 reúne as melhorias de Pontos de Sangue e os avanços de vida/condição no VTT:

- **Pontos de Sangue por campanha:** o mestre configura capacidade, natureza, custos de Poderes e recuperação. O saldo e o histórico ficam disponíveis na ficha e na Mesa conforme as permissões efetivas dos campos.
- **Ativação de Poderes e D10 integrados:** ações elegíveis debitam o custo no mesmo fluxo transacional do resultado; custo zero também é registrado para garantir idempotência.
- **Evolução por XP:** a capacidade de Sangue pode ser financiada pela progressão de experiência, respeitando o vínculo da característica configurada pela campanha.
- **Vida e condição no VTT:** tokens exibem indicadores de HP, vitalidade e condição de acordo com a visibilidade autorizada para cada participante.
- **Integridade de exportações:** os ledgers de XP e Sangue são protegidos em conjunto por assinatura HMAC v2; a importação valida as evidências de progressão antes de preservar financiamentos.

A versão também inclui uma pré-validação fail-closed para futuras operações de revinculação de fichas. A revinculação efetiva não faz parte da 1.0.8.

## Destaques da versão 1.0.7

A versão 1.0.7 reuniu duas melhorias anteriores:

- **Patrimônio mais configurável:** o mestre decide quais ações cada jogador pode executar, com controles separados para itens, equipamentos, veículos, contas, compra/venda e PIX fictício. As permissões são atualizadas ao vivo quando as regras da campanha mudam.
- **Medição na Mesa Virtual:** a régua permite medir distâncias no mapa com mouse ou toque, usar tokens como pontos de referência e calibrar a escala para as unidades da campanha. A geometria acompanha a proporção original do mapa, e a medição não é compartilhada como dado persistente.

## Operação no Windows

### Iniciar

```bat
iniciar-mestre-rpg.bat
```

O script instala dependências se preciso, verifica se a porta 3001 já está em uso (evita instância duplicada), tenta atualizar o código via Git de forma segura (somente clones do repositório oficial, sem alterações locais — ver "Atualização automática" no `docs/GUIA-OPERACAO.md`), compila o backend e o frontend (`site/dist`, servido pelo próprio backend na porta 3001), roda as migrações e sobe o servidor. A aplicação completa — API, frontend e Socket.IO — fica disponível em `http://localhost:3001`. Em desenvolvimento, `npm run dev` sobe o frontend com hot-reload em `http://localhost:5173` (proxy para a API).

### Encerrar

```bat
parar-mestre-rpg.bat
```

Ou feche a janela do servidor / envie `Ctrl+C` / use o botão **Encerrar servidor** no painel Admin → Servidor.

O encerramento é controlado e não depende só de sinais de console: o script chama `POST /api/local/desligar` (somente conexões do próprio computador + segredo em `configuracao/local.json`, que não é versionado), o servidor para de aceitar novas conexões, fecha o Socket.IO, limpa o agendador de backups, drena operações em andamento e fecha o banco SQLite. O `.bat` aguarda a confirmação via `/api/health` por ~20 s e, só se o servidor não cair, exibe aviso claro antes de recorrer ao encerramento forçado. Também é possível encerrar pelo painel admin (`POST /api/admin/servidor/desligar`, requer admin global).

### Onde ficam os dados

| Conteúdo | Local |
|---|---|
| Banco SQLite | `banco/mestre-rpg.db` |
| Arquivos das campanhas | `arquivos/campanhas/<campanhaId>/` (excluídos vão para `.lixeira/`) |
| Backups | `backups/<data>_<tipo>/` |
| Logs operacionais | `logs/servidor.log` (rotação a cada 5 MB, 3 gerações) |
| Configuração | `configuracao/servidor.json` |

### Backups

O backup completo inclui: banco SQLite (via API de backup do SQLite — consistente mesmo com o servidor gravando), todos os arquivos físicos das campanhas, `configuracao/servidor.json`, versão do sistema e um manifesto com a lista de arquivos. Backups antigos só são removidos **depois** que o novo backup é concluído e validado.

Configuração pelo painel **Administração → Servidor → Backups** (salva no banco):

- `backup.agenda`: `manual`, `diario`, `semanal` ou `ambos`
- `backup.hora`: horário do disparo (ex.: `"03:30"`)
- `backup.retencaoDiarios` / `backup.retencaoSemanais`: quantas cópias manter (padrão 7 e 4)
- `backup.pasta`: pasta de destino (padrão `backups/`)

Também é possível criar backup manual imediato pelo painel **Administração → Servidor → Backups**.

**Recuperação de agendamentos perdidos:** se o PC ficar desligado no horário programado, na próxima inicialização o servidor verifica a ocorrência mais recente de cada agenda (diária/semanal). Se ela ainda não foi coberta por um backup automático, executa **um único** backup de recuperação (não uma sequência por dia parado), registra nos logs como "backup recuperado de agendamento perdido" e marca a cobertura para não duplicar. Em caso de falha, tenta novamente em ~30 minutos sem bloquear a inicialização nem o funcionamento do servidor.

### Restaurar uma instalação

1. Abra **Administração → Servidor → Backups**, escolha o backup e clique em **Restaurar**.
2. Digite `RESTAURAR` para confirmar. O sistema valida a integridade, cria um **backup de segurança do estado atual** e marca a restauração como pendente.
3. **Encerre o servidor** (`parar-mestre-rpg.bat`). Na próxima inicialização, `iniciar-mestre-rpg.bat` aplica a restauração automaticamente antes de abrir o banco — o banco antigo é preservado em `backups/pre_restore_*/` para rollback.
4. Se a restauração falhar, o estado anterior é restaurado automaticamente; nenhum dado é perdido.

Apenas o **administrador global** pode restaurar. Backups nunca são servidos publicamente.

### Atualizar para uma nova versão

1. Faça um **backup manual** em Administração → Servidor → Backups (ou confirme que o backup automático mais recente está íntegro).
2. Atualize o código: `git pull` no mesmo diretório, ou baixe a nova versão para outra pasta.
3. `npm install` (necessário se as dependências mudaram).
4. `npm run db:migrate` — as migrações são aditivas e **não apagam dados**; o banco existente é preservado.
5. Suba normalmente com `iniciar-mestre-rpg.bat` — ele recompila backend e frontend, roda as migrações e só então abre a porta.
6. Se algo der errado, restaure o backup do passo 1 pelo procedimento acima; o banco anterior fica preservado em `backups/pre_restore_*/` para rollback.

Os dados (`banco/`, `arquivos/`, `backups/`, `configuracao/`) ficam fora do código — atualizar o programa nunca exige recriar campanhas.

**Auto-update no boot:** em instalações via Git, o `iniciar-mestre-rpg.bat` verifica e aplica atualizações do repositório oficial automaticamente, com proteções e rollback (ver `docs/GUIA-OPERACAO.md` §10.1). Para desativar nesta instalação, defina `MESTRE_AUTO_UPDATE=0` como variável de ambiente (`set MESTRE_AUTO_UPDATE=0` no terminal antes de rodar o `.bat`, ou `setx MESTRE_AUTO_UPDATE 0` para valer em novos terminais); sem a variável ou com outro valor, o auto-update permanece habilitado e o boot continua normal em ambos os casos.

### Acesso externo via HTTPS (amigos pelo navegador)

O backend serve a aplicação completa (frontend + API + Socket.IO) na porta **3001**. Para acesso externo, use um proxy reverso/túnel HTTPS de sua escolha (Cloudflare Tunnel, NetBird ingress, Caddy, nginx etc.) apontando para `http://localhost:3001` — o HTTPS **termina no proxy**; o backend continua HTTP interno.

1. Aponte o túnel/proxy para `http://localhost:3001`.
2. Configure o domínio público no túnel (certificado TLS gerenciado pelo serviço).
3. Em **Administração → Servidor → Acesso externo** (ou `configuracao/servidor.json` → `acesso`), ajuste:
   - `proxyHops`: número de proxies confiáveis à frente. O padrão é `0` — acesso direto (local/LAN) **não confia** em `X-Forwarded-For`/`X-Forwarded-Proto` enviados por clientes, o que protege o rate limit de login por IP. Só configure um valor maior quando houver proxy reverso ou túnel confiável, e use a quantidade **real** de proxies no caminho (ex.: `1` para um único túnel/proxy). Ativa `trust proxy` para que cookies `Secure`, IPs reais e rate limit funcionem corretamente. A mudança vale na próxima inicialização do servidor.
   - `dominioPublico`: hostname puro do domínio público (ex.: `rpg.seudominio.com`, sem `https://`). É usado no controle de origens do Socket.IO — somente esse domínio, localhost e IPs privados/LAN são aceitos no handshake. A mudança vale na próxima inicialização.
   - `https`: marca que o acesso externo usa HTTPS (informativo).
4. Cookies de sessão são `HttpOnly` + `SameSite=Lax` e ganham flag `Secure` quando a conexão chega via HTTPS (detectado por `req.secure` → `X-Forwarded-Proto` respeitando `trust proxy`). Socket.IO funciona sobre WebSocket/polling através do túnel; o handshake valida a origem (Fase 5).
5. O proxy deve repassar `X-Forwarded-Proto`, `X-Forwarded-For` e os headers `Upgrade`/`Connection` do WebSocket. O redirecionamento HTTP→HTTPS, quando desejado, é responsabilidade do proxy (o backend não redireciona para não quebrar o acesso HTTP local/LAN).

**Acesso pela rede NetBird (mesh):** com o NetBird ativo, o servidor responde em `http://<ip-da-malha>:3001` para os peers da malha (descubra o IP com `netbird status`) — sem HTTPS (tráfego já criptografado pelo WireGuard). Para publicar na internet via NetBird, crie um ingress/domínio no painel NetBird apontando para a porta 3001 e cadastre o hostname resultante em `dominioPublico`.

**Exposição pública automática (NetBird Services):** o projeto inclui `expor-mestre-rpg.bat`, que roda `netbird expose --with-name-prefix mestre-rpg 3001` em loop (reinicia se cair) e registra a URL gerada em `logs/netbird-expose.log`. Uma tarefa agendada do Windows (`MestreRPG-NetBirdExpose`) o inicia no logon. **Atenção:** cada execução do `expose` gera um sufixo aleatório no domínio (`mestre-rpg-XXXX.eu1.netbird.services`) e a propagação leva alguns minutos — para descobrir a URL atual, veja a última linha `URL:` do log. O acesso também funciona de forma estável dentro da malha por `http://<ip-da-malha>:3001`.

### Recuperação em outro computador Windows

1. Instale Node.js 20.19 ou superior e clone/baixe o projeto.
2. `npm install` e `npm run db:migrate` (cria a estrutura vazia).
3. Pare o servidor e copie para o novo PC: `banco/mestre-rpg.db`, a pasta `arquivos/campanhas/` e, se quiser manter os backups, `backups/`.
4. Alternativa mais simples: copie a pasta `backups/<data>_manual/` inteira, substitua o banco pela cópia do backup e restaure `arquivos/` — o manifesto do backup indica exatamente o que foi incluído.
5. Ajuste `configuracao/servidor.json` se necessário e rode `iniciar-mestre-rpg.bat`.

### Diagnóstico

- `GET /api/health` — estado do backend, banco, diretório de arquivos, disco e backups (`ok`/`aviso`/`indisponível` + alertas).
- Painel **Administração → Servidor** — uptime, versão, contagens, último backup, logs recentes e configurações globais.
- Problemas comuns: porta 3001 ocupada (o `.bat` avisa e sugere `parar-mestre-rpg.bat`); "pouco espaço em disco" (o health sinaliza abaixo do limite); backup falhando (verifique permissão de escrita na pasta de destino).

