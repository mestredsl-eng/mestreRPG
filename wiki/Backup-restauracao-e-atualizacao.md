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

## Fonte

[Guia operacional](https://github.com/mestredsl-eng/mestreRPG/blob/main/docs/GUIA-OPERACAO.md)