# Acervo e conteúdo

O Acervo reúne livros de regras e dados reutilizáveis por campanha. O README documenta sementes iniciais de talentos, habilidades, conhecimentos, profissões, vantagens, defeitos, poderes, disciplinas, perícias, itens, veículos e dinheiro.

## Uso

O Mestre pode carregar conteúdo do Acervo para apoiar a configuração de uma campanha. A importação deve respeitar a origem, a versão do pacote e as regras de não duplicação definidas pelo sistema.

## Integridade do conteúdo

- Não edite manualmente o banco para alterar livros.
- Não substitua versões anteriores de pacotes sem procedimento explícito.
- Não atribua efeitos mecânicos a um item apenas pelo nome.
- Preços, pesos, quantidades e efeitos devem vir dos dados oficiais ou da configuração da campanha.

## Suplemento de Caçadores & Caçados

O documento de necessidades da v1.1.4 registra o pacote `pacote-completo-cacadores-cacados.v4.json`, com 13 livros e 654 itens naquele recorte de auditoria. O texto também explicita que objetos como água benta, crucifixo, estaca, munição de prata e caixão são registros de inventário; efeitos sobrenaturais, dano, imunidade e consequências continuam sujeitos às regras oficiais da campanha.

## Operação da tela Acervo

Na área **Acervo de Livros de Regras**, a administração pode criar livros e suplementos, importar ou exportar JSON, abrir um livro, editar seus metadados, adicionar/editar/remover itens e consultar backups. Um livro pode conter título, tipo, autor, sistema, edição e descrição. Cada item possui tipo (`kind`), chave (`key`), nome, categoria, item pai e ordem.

### Importar com prévia

Use **Importar JSON** e confira a prévia antes de confirmar. A prévia permite revisar a decisão de importação para cada item e identificar diferenças sem gravar alterações. Atualize a prévia se o arquivo ou as decisões mudarem. Só confirme quando o resultado esperado estiver claro. Exporte uma cópia antes de mudanças amplas e mantenha backups disponíveis para restauração.

### Uso pela campanha

O Acervo global é fonte de conteúdo reutilizável; a campanha pode consultar e sincronizar os elementos para sua biblioteca conforme o fluxo disponível. Não presuma que importar um nome cria efeitos mecânicos, permissões ou preço: esses dados devem existir no item e nas regras correspondentes.

O suplemento de Caçadores & Caçados citado na documentação de necessidades v1.1.4 é um recorte de integração em desenvolvimento, não uma declaração de release publicada. Consulte [Regras, atributos e testes](https://github.com/mestredsl-eng/mestreRPG/wiki/Regras-atributos-e-testes) e [Patrimônio, inventário e equipamentos](https://github.com/mestredsl-eng/mestreRPG/wiki/Patrimonio-inventario-e-equipamentos) antes de aplicar itens a uma campanha.

## Fonte

[Suplemento XIII — integração v1.1.4](https://github.com/mestredsl-eng/mestreRPG/blob/main/docs/ACERVO-NECESSIDADES-V1.1.4.md)