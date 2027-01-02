# Guildas e gestão de membros

Guilda é um escopo administrativo próprio entre a conta da instalação e a campanha. O papel de GM permite administrar a guilda, mas não transforma automaticamente o usuário em Mestre de uma campanha.

## Criar uma guilda

1. Abra **Guildas** na área de administração da conta.
2. Use **Nova guilda**.
3. Informe o nome e, opcionalmente, a descrição.
4. Confirme a criação.

Quem cria a guilda se torna seu GM fundador. A lista apresenta o nome, seu papel e o estado da guilda. Abra um registro para consultar os detalhes.

## Papéis

- **Membro:** participa da guilda e pode consultar as informações às quais seu vínculo dá acesso.
- **GM:** administra a guilda, seus membros e os vínculos de campanha permitidos.
- **ADMIN:** possui operações administrativas globais específicas, mas não substitui automaticamente o papel de campanha.
- **Responsável administrativo:** é um GM designado para responder pela guilda. Essa responsabilidade é distinta da autoria histórica da criação.

Um usuário pode ser GM de uma guilda e Jogador ou Espectador de uma campanha. Também pode ser Mestre de uma campanha sem ser GM da guilda à qual ela está associada.

## Administrar membros

Na página de detalhes da guilda, um GM autorizado pode:

- adicionar membro;
- promover membro a GM ou rebaixar GM a membro;
- remover membro;
- consultar os membros e o status da conta.

O último GM ativo não pode ser removido nem rebaixado enquanto não houver outro GM ativo. Essa proteção evita deixar uma guilda sem responsável administrativo.

Os convites internos de guilda concedem somente o papel de **membro**. Eles não concedem GM nem ADMIN. O código do convite é armazenado como hash; convites possuem validade, limite de usos e podem ser revogados conforme a operação disponível.

## Responsável administrativo

A guilda possui um responsável administrativo separado de quem a criou. A transferência exige que o alvo seja GM ativo da mesma guilda e tenha conta ativa.

A transferência só pode ser feita pelo responsável atual ou por ADMIN global. A interface pede uma confirmação em duas etapas. O responsável anterior continua GM depois da transferência; o papel não é alterado. O registro de autoria da criação também permanece histórico e imutável.

Se não houver outro GM elegível, primeiro promova um membro ativo a GM e depois transfira a responsabilidade.

## Vincular campanhas

Um GM pode vincular à guilda uma campanha sem guilda quando também for Mestre/owner daquela campanha, conforme a regra de autorização. O GM não pode mover campanhas arbitrariamente entre guildas nem assumir a administração de uma campanha só por pertencer à guilda.

A criação de campanha já dentro de uma guilda também depende do papel e do vínculo autorizados. As operações administrativas globais de movimentação ou desvinculação são restritas a ADMIN nos casos previstos pela matriz de permissões.

**Importante:** a associação a uma guilda não muda os papéis internos da campanha. O Mestre, Jogador e Espectador continuam sendo administrados pelo sistema de participantes da campanha.

## Arquivar e reativar

Um GM autorizado pode arquivar a guilda e reativá-la pela tela de detalhes. O estado arquivado deve ser tratado como estado administrativo; não significa exclusão dos registros históricos.

## Proteções e diagnóstico

- **Não consegue abrir guilda:** confira se a conta é membro, GM da guilda ou ADMIN conforme a operação.
- **Não consegue gerenciar:** ser membro comum permite consulta, não gestão.
- **Não consegue rebaixar/remover GM:** confirme se outro GM ativo continuará responsável.
- **Não consegue transferir responsabilidade:** o alvo precisa ser outro GM ativo com conta ativa; somente responsável atual ou ADMIN pode executar.
- **Não consegue vincular campanha:** confirme a campanha, o estado do vínculo e se você também tem autoridade de Mestre/owner necessária.
- **Convite não promove a GM:** isso é intencional; convite interno concede apenas membro.

## Páginas relacionadas

- [Contas, papéis e permissões](https://github.com/mestredsl-eng/mestreRPG/wiki/Contas-papeis-e-permissoes)
- [Campanhas, participantes e convites](https://github.com/mestredsl-eng/mestreRPG/wiki/Campanhas-participantes-e-convites)
- [Manual do Mestre](https://github.com/mestredsl-eng/mestreRPG/wiki/Manual-do-Mestre)
- [Segurança e privacidade](https://github.com/mestredsl-eng/mestreRPG/wiki/Seguranca-e-privacidade)

## Fonte normativa

[Hierarquia de contas — matriz de permissões](https://github.com/mestredsl-eng/mestreRPG/blob/main/docs/hierarquia-contas.md)
