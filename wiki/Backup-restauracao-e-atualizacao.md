# Backup, restauração e atualização

> Faça backup antes de atualizar, migrar ou realizar alterações operacionais importantes.

## Backup pelo painel

Caminho documentado: **Administração → Servidor → Backups → Backup agora**.

O backup completo inclui:

- Banco SQLite copiado pela API de backup do SQLite, para obter uma cópia consistente durante a operação.
- Arquivos físicos das campanhas, exceto a lixeira.
- `configuracao/servidor.json`.
- Versão do sistema e manifesto com hashes SHA-256.

A agenda pode ser manual, diária, semanal ou combinada, com horário e retenção configuráveis.

## Backup manual

Para cópia manual, pare o servidor primeiro. Copie o banco, os arquivos de campanha e as configurações necessárias. Não copie o arquivo SQLite bruto enquanto o servidor estiver gravando.

## Restaurar

1. No painel de backups, selecione a cópia e escolha **Restaurar**.
2. Confirme digitando `RESTAURAR`.
3. O sistema valida a cópia e cria um backup de segurança do estado atual.
4. Encerre o servidor pelo procedimento controlado.
5. Inicie novamente: o script de inicialização aplica a restauração antes das migrações e da abertura normal do banco.

A documentação operacional descreve rollback de banco, arquivos e configuração em caso de falha. A restauração é uma operação administrativa e deve ser feita pelo administrador global.

## Atualizar

1. Faça backup e confirme a integridade.
2. Atualize o código pelo método adequado à instalação.
3. Instale dependências quando necessário.
4. Execute as migrações.
5. Compile e inicie o servidor.
6. Confirme a saúde da instalação e a integridade dos dados.

## Auto-update

Em clones Git oficiais, o script de inicialização pode verificar e aplicar atualizações com proteções. A atualização é adiada quando detecta alterações locais; o script não deve descartar, esconder ou limpar trabalho local. `MESTRE_AUTO_UPDATE=0` desativa o atualizador automático conforme o guia.

## Diretórios que não devem ser apagados

`banco/`, `arquivos/`, `backups/`, `configuracao/` e `logs/` podem conter dados operacionais. Não os remova ao substituir ou atualizar o código.

## Diferença entre backup do servidor e snapshot da campanha

O backup operacional do servidor inclui o banco SQLite, arquivos físicos das campanhas, configuração do servidor, versão e manifesto com hashes. A cópia integrada usa a API de backup do SQLite, para não capturar o banco em estado inconsistente enquanto há gravações. O snapshot da campanha, por outro lado, registra o estado de uma campanha e é gerenciado pelo Mestre dentro da aplicação.

## Procedimento recomendado

1. Abra **Administração → Servidor → Backups** e execute **Backup agora**.
2. Aguarde a conclusão e confira se o novo backup aparece na lista.
3. Antes de atualizar, faça a cópia e valide espaço livre e destino.
4. Atualize o código e instale dependências somente quando necessário.
5. Execute migrações e build; depois verifique `/api/health` e os logs.

Para cópia manual, pare o servidor antes de copiar o arquivo SQLite bruto. Não copie o banco enquanto ele estiver recebendo gravações. Preserve também arquivos de campanha e configurações necessárias.

## Restaurar

A restauração exige confirmação administrativa e validação do conteúdo. O fluxo cria backup do estado atual e agenda a aplicação no próximo boot controlado; a inicialização aplica a restauração antes das migrações e da abertura normal do banco. Em falha, o procedimento operacional prevê rollback para o estado anterior. Não substitua manualmente o banco durante o funcionamento do servidor.

## Integridade e cuidados

O manifesto SHA-256 ajuda a detectar arquivo ausente ou alterado. Não apague `banco/`, `arquivos/`, `backups/`, `configuracao/` ou `logs/` ao atualizar o código. Para recuperação de uma campanha individual, use [Diário, arquivos e histórico](https://github.com/mestredsl-eng/mestreRPG/wiki/Diario-arquivos-e-historico); para a configuração de acesso externo, consulte [Configuração do servidor](https://github.com/mestredsl-eng/mestreRPG/wiki/Configuracao-do-servidor).

## Fonte

[Guia operacional](https://github.com/mestredsl-eng/mestreRPG/blob/main/docs/GUIA-OPERACAO.md)