# Mesa virtual e mapas

A Mesa concentra a condução da sessão e recursos sincronizados entre participantes autorizados. O projeto documenta chat, rolagens, turnos, temporizador, VTT e uma bandeja compartilhada de dados 3D.

## Recursos da mesa virtual

- Mapas táticos e tokens de personagens.
- Movimento em tempo real.
- Névoa de guerra sincronizada.
- Tokens de NPC ocultos até a exibição explícita do Mestre.
- Fichas de NPC com visibilidade definida pelo Mestre.
- Régua para medir pontos livres e referências em tokens, com encaixe (*snap*), mouse e toque.
- Calibração de escala exclusiva do Mestre.
- Indicadores de HP, vitalidade e condição conforme permissões.

## Visibilidade e privacidade

Jogadores só podem interagir com tokens que já podem visualizar. O Mestre controla a revelação de NPCs e informações associadas. Não exponha em páginas públicas imagens ou capturas que revelem dados secretos de campanha.

## Medição

A medição da régua é local e temporária: não é transmitida nem gravada como traço persistente. A régua e o pincel da névoa são ferramentas mutuamente exclusivas, conforme o README.

## Fluxo de uma sessão na Mesa

O Mestre inicia a sessão em **Iniciar sessão**. Durante a sessão ativa, o cabeçalho oferece **Pausar**, **Retomar** e **Encerrar**. Sair da tela não é o mesmo que encerrar a sessão.

### Chat e turnos

O chat permite mensagem pública e envio para destinatário escolhido; mensagens secretas ficam restritas aos mestres. A área de turno oferece iniciar a sequência, avançar, voltar, pular ou encerrar. Quando a iniciativa d20 estiver habilitada e os dados forem válidos, o Mestre pode usar **Rolar iniciativa** para ordenar participantes. O temporizador aceita 1 a 1.440 minutos e deve ser configurado antes de iniciar a contagem.

### Encontros e VTT

A Mesa reúne encontros de combate, ordem de turnos e efeitos ativos da rodada. No mapa tático, tokens de personagem e NPC podem ser exibidos conforme a visibilidade definida pelo Mestre; a névoa de guerra é sincronizada. A régua permite medir entre pontos livres ou usar tokens visíveis como referência, com encaixe e suporte a toque. A medição é temporária e local: não é gravada como traço nem transmitida aos participantes.

### Mapa da cena e privacidade

O mapa da cena permite alternar camadas, selecionar lugares, personagens e marcadores e consultar pistas conhecidas. O Mestre controla quais elementos entram na cena; não revele um NPC, pista ou arquivo apenas porque existe no banco. O mapa deve respeitar a proporção original da imagem e a permissão de visualização de cada participante.

Se um mapa ou uma imagem não estiver vinculado à cena, vincule o arquivo correto ou deixe o elemento sem imagem. Não invente uma localização para completar uma cena.

## Bandeja de dados 3D

A Mesa pode apresentar uma bandeja compartilhada com física 3D, usando Three.js e Rapier. A cena física aplica gravidade, atrito, quique, colisão entre dados e paredes e iluminação. Os tipos documentados são **D4, D6, D8, D10 e D20**. Temas e cores personalizadas alteram a apresentação visual.

**A física é apenas apresentação. O resultado oficial vem do servidor.** A animação deve assentar cada dado na face que corresponde ao resultado autoritativo recebido; não use a posição visual momentânea, o tempo de animação ou uma captura de tela para substituir o resultado registrado pelo servidor.

### Carregamento e compatibilidade

Three.js e Rapier/WASM são carregados sob demanda quando o visualizador é aberto. Se o navegador não disponibilizar WebGL, o renderer Canvas permanece como fallback. A política de segurança do preview permite o carregamento de WASM necessário ao Rapier sem liberar a execução dinâmica geral de código.

Quando a preferência de movimento reduzido do sistema operacional está ativa, dados já resolvidos aparecem assentados imediatamente em vez de executar a animação completa. Isso preserva o resultado e melhora a acessibilidade. A homologação também cobre frequências de atualização de monitores diferentes e visualização em dispositivos móveis.

A bandeja é uma camada visual compartilhada. A configuração de ocultar a bandeja pode remover o canvas de dados sem remover a exibição textual/resultado da rolagem. O histórico continua apresentando o resultado oficial.

## Como interpretar uma rolagem

1. Faça a rolagem pelo controle normal da Mesa ou pelo teste solicitado.
2. Aguarde o servidor confirmar o resultado.
3. Veja a bandeja executar ou apresentar a animação correspondente.
4. Confira o valor oficial exibido no histórico/resultado da Mesa.
5. Em falha de WebGL, use o resultado textual e o fallback Canvas; não repita a rolagem só porque o efeito visual não carregou.

Para regras de teste e consequências, consulte [Regras, atributos e testes](https://github.com/mestredsl-eng/mestreRPG/wiki/Regras-atributos-e-testes) e [Combate, vida e condições](https://github.com/mestredsl-eng/mestreRPG/wiki/Combate-vida-e-condicoes). Para conversas privadas entre personagens, consulte [Internet privada e comunicação](https://github.com/mestredsl-eng/mestreRPG/wiki/Internet-privada-e-comunicacao).

## Páginas relacionadas

- [Lugares, territórios e deslocamentos](https://github.com/mestredsl-eng/mestreRPG/wiki/Lugares-territorios-e-deslocamentos)
- [Combate, vida e condições](https://github.com/mestredsl-eng/mestreRPG/wiki/Combate-vida-e-condicoes)
- [Diário, arquivos e histórico](https://github.com/mestredsl-eng/mestreRPG/wiki/Diario-arquivos-e-historico)
- [Internet privada e comunicação](https://github.com/mestredsl-eng/mestreRPG/wiki/Internet-privada-e-comunicacao)

## Fontes

- [README — mesa e rolagens](https://github.com/mestredsl-eng/mestreRPG/blob/main/README.md)
- [Changelog — mesa de dados 3D](https://github.com/mestredsl-eng/mestreRPG/blob/main/CHANGELOG.md)
- [Homologação da mesa de dados 3D](https://github.com/mestredsl-eng/mestreRPG/blob/main/homologacao-dados3d.mjs)
- [Renderer Three.js/Rapier](https://github.com/mestredsl-eng/mestreRPG/blob/main/site/src/MesaDadosFisica.tsx)
