# Primeira campanha e primeira sessão

Este roteiro resume o guia de primeira partida do repositório.

## 1. Preparar o servidor

Inicie o sistema conforme [Instalação e primeiro acesso](https://github.com/mestredsl-eng/mestreRPG/wiki/Instalacao-e-primeiro-acesso). Acesse `http://localhost:3001` e entre com sua conta.

## 2. Criar a campanha

No painel, use **Nova campanha**, informe um nome e salve. Dentro da campanha, revise a aba **Regras**. O sistema permite personalizar regras e carregar conteúdo do Acervo.

## 3. Convidar participantes

Na aba **Convites**, gere um convite e compartilhe o link ou código com as pessoas. Convites possuem regras próprias de validade e uso; a conta convidada recebe o papel permitido pelo fluxo de convite, não privilégios administrativos globais.

## 4. Criar e aprovar personagens

Os jogadores criam personagens na área de fichas. Quando o fluxo exigir aprovação, o Mestre revisa e aprova ou devolve para ajuste. Modelos de ficha podem ser configurados para a campanha.

## 5. Preparar patrimônio e regras

Revise permissões de edição de patrimônio e ficha. Não presuma que jogadores podem editar todos os campos: as regras e o backend determinam o que cada papel pode fazer.

## 6. Conduzir a mesa

Abra a área **Mesa**, inicie a sessão e confirme a presença dos participantes. Use os recursos disponíveis de chat, rolagens, testes, turnos e temporizador conforme a configuração da campanha.

## 7. Verificar persistência e backup

Antes de uma campanha importante, faça um backup pelo painel administrativo. Confirme também que personagens, inventário e histórico permanecem após reiniciar o servidor.

## O que merece validação humana

O guia original recomenda testar com o próprio grupo os convites e cadastros, a leitura do Acervo em telas pequenas e o fluxo real de condução de uma sessão.

## Lista de conferência da primeira sessão

Antes de convidar o grupo, faça esta sequência:

1. Confirme que o servidor iniciou e `/api/health` não indica falha operacional.
2. Crie a campanha e revise **Regras**: atributos, pontuação, HP, vitalidade, dinheiro e permissões.
3. Em **Modelos de ficha**, crie e publique ao menos uma versão; sem modelo publicado, **Novo personagem** fica indisponível.
4. Gere convites com o papel correto e confirme se exigem aprovação.
5. Crie ou aprove os personagens e revise a visibilidade das fichas de NPC.
6. Cadastre os lugares, mapas e arquivos necessários para a primeira cena.
7. Faça um backup operacional e, se necessário, um snapshot de recuperação da campanha.
8. Abra **Mesa**, inicie a sessão, verifique chat, ordem de turnos, dados e temporizador.

## Durante a partida

Mantenha informações secretas em mensagens/anotações restritas, verifique a visibilidade de tokens e mapas e só avance o relógio do mundo quando os efeitos temporais forem desejados. Após a sessão, encerre a sessão pela Mesa e registre decisões no Diário ou Histórico.

Para o roteiro de permissões, use [Manual do Mestre](https://github.com/mestredsl-eng/mestreRPG/wiki/Manual-do-Mestre); para a participação do jogador, [Manual do Jogador](https://github.com/mestredsl-eng/mestreRPG/wiki/Manual-do-Jogador); para a operação da Mesa, [Mesa virtual e mapas](https://github.com/mestredsl-eng/mestreRPG/wiki/Mesa-virtual-e-mapas).

## Fonte

[Guia Primeira partida](https://github.com/mestredsl-eng/mestreRPG/blob/main/docs/PRIMEIRA-PARTIDA.md)