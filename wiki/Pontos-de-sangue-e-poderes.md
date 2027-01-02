# Pontos de Sangue e Poderes

O sistema de Pontos de Sangue mantém saldo, capacidade, utilizações e histórico do personagem. O servidor é a autoridade do saldo: editar campos comuns da ficha não substitui nem altera o registro reservado de Sangue.

## Configuração pelo Mestre

Na campanha, abra **Regras → Sangue**. A configuração é específica da campanha e deve ser salva antes de os personagens usarem o recurso.

1. Habilite Pontos de Sangue para a campanha.
2. Vincule o campo da ficha que representa a capacidade máxima. O seletor considera versões publicadas dos modelos ativos; personagens antigos podem continuar vinculados à versão anterior do modelo.
3. Se a campanha usa natureza, vincule também o campo correspondente e configure os rótulos reconhecidos.
4. Defina como a capacidade é resolvida: valor numérico, soma de níveis ou mapa explícito de rótulos para capacidades.
5. Configure os bônus de qualidade disponíveis e, quando usados, associe cada natureza a uma forma de recuperação.
6. Habilite a recuperação e selecione quais ações estarão disponíveis, com as respectivas quantidades.

No modo **mapa**, cada rótulo relevante precisa ter uma capacidade numérica válida. Não deixe o sistema deduzir capacidade ou natureza por nomes aproximados: os vínculos e valores configurados são a referência.

## Consulta na ficha

O painel de Sangue é integrado à ficha do personagem, junto ao campo de capacidade. Ele apresenta o estado do recurso, saldo atual, capacidade resolvida e natureza quando conhecida.

O painel não deve aparecer para quem não tem direito de consultar a ficha. Em regra, o próprio dono da ficha e o Mestre ativo podem consultar; espectadores e outros jogadores não recebem o saldo de uma ficha alheia. Quando a configuração está desabilitada, a ficha não tem capacidade resolvível ou o registro é inválido, o sistema informa o estado em vez de inventar um saldo.

## Ativação de Poderes

Um Poder só pode ser ativado quando existe no ruleset ativo e está selecionado na ficha vinculada do personagem. A configuração de Sangue da campanha também precisa estar habilitada.

**Cada ativação efetiva de Poder custa exatamente 1 Ponto de Sangue.** O custo é fixo; a tabela antiga de custo individual por Poder não é utilizada para cobrar a ativação. A ativação narrativa disponível na ficha e a utilização no fluxo normal de teste são validadas pelo servidor.

A cobrança é transacional e idempotente: reenviar a mesma tentativa por perda de confirmação não deve debitar novamente. O saldo atualizado é retornado pelo servidor e sincronizado com a ficha.

A ativação de um Poder não aplica, por si só, dano ou consequência narrativa genérica. O efeito de jogo continua dependendo da resolução e da regra correspondente; não presuma que o nome de um Poder executa automaticamente qualquer efeito.

## Recuperação

A ação de recuperação é determinada no servidor a partir da natureza configurada:

- **Descansar:** disponível quando a natureza está associada a essa ação e ela está habilitada na campanha.
- **Alimentar-se:** disponível quando a natureza está associada a essa ação e ela está habilitada. O personagem escolhe um doador visível da mesma campanha; o servidor valida a identidade e a elegibilidade do doador.

A quantidade recuperada vem da configuração da campanha, não de um valor enviado pelo navegador. O servidor verifica capacidade, saldo, natureza, ação permitida e origem do sangue antes de atualizar o registro. Em recuperação por alimentação, não envie categoria ou quantidade arbitrária: a origem é resolvida pelo servidor.

## Ações administrativas

O Mestre ativo pode realizar ajuste manual de saldo com justificativa e reconciliar o saldo quando a capacidade resolvida mudar. Essas operações são registradas e revalidadas no servidor. Um ajuste não deve ser usado para contornar as regras normais de recuperação ou para ocultar divergências.

## Diagnóstico

- **Recurso desabilitado:** confira o sinalizador de Sangue da campanha.
- **Capacidade indisponível:** confira o vínculo do campo, o modelo e a versão de ficha do personagem.
- **Poder desconhecido ou indisponível:** confira se a definição está no ruleset ativo e selecionada na ficha atual.
- **Saldo insuficiente:** consulte o saldo apresentado no painel; a interface não pode forçar um débito.
- **Recuperação indisponível:** confira o mapeamento da natureza, a ação habilitada e, para alimentação, se o doador está visível e elegível.
- **Registro inválido:** não edite o campo reservado diretamente. Peça ao Mestre para verificar o estado e os logs da campanha.

## Páginas relacionadas

- [Regras, atributos e testes](https://github.com/mestredsl-eng/mestreRPG/wiki/Regras-atributos-e-testes)
- [Personagens e fichas](https://github.com/mestredsl-eng/mestreRPG/wiki/Personagens-e-fichas)
- [Combate, vida e condições](https://github.com/mestredsl-eng/mestreRPG/wiki/Combate-vida-e-condicoes)
- [Experiência e progressão](https://github.com/mestredsl-eng/mestreRPG/wiki/Experiencia-e-progressao)
- [Acervo e conteúdo](https://github.com/mestredsl-eng/mestreRPG/wiki/Acervo-e-conteudo)

## Fontes

- [Regras de Sangue na interface](https://github.com/mestredsl-eng/mestreRPG/blob/main/site/src/paginas/RegrasSangue.tsx)
- [Painel de Sangue na ficha](https://github.com/mestredsl-eng/mestreRPG/blob/main/site/src/PainelSangue.tsx)
- [Ledger e regras do servidor](https://github.com/mestredsl-eng/mestreRPG/blob/main/servidor/src/lib/sangue.ts)
- [Changelog](https://github.com/mestredsl-eng/mestreRPG/blob/main/CHANGELOG.md)
