# Solução de problemas

## O servidor não inicia

1. Verifique se a versão do Node.js atende ao requisito `>=20.19`.
2. Confira se a porta configurada (padrão 3001) já está em uso.
3. Execute novamente `npm install` se as dependências estiverem ausentes ou inconsistentes.
4. Execute `npm run build` para identificar erros de compilação.
5. Confira o console e `logs/servidor.log`.

## Acesso pela rede local não funciona

- Confirme que o servidor está ativo.
- Use o IPv4 do computador servidor com a porta correta.
- Verifique o Firewall do Windows para a rede privada.
- Confirme se o host configurado permite conexões pela rede.

## Atualização automática foi adiada

O atualizador pode adiar a atualização quando detecta alterações locais, branch divergente, upstream inesperado, origem não oficial ou falha de rede. Isso protege o trabalho local. Não apague arquivos desconhecidos nem use reset/clean para forçar a atualização sem entender sua origem.

## Backup ou restauração falha

Consulte os logs e confirme permissões de escrita e integridade do backup. Não copie o banco bruto com o servidor ativo. Em falha de restauração, siga o procedimento de recuperação descrito no guia operacional.

## Estado de saúde

O endpoint `GET /api/health` informa estado do backend, banco, diretório de arquivos, disco e backups. O painel Administração → Servidor também apresenta dados operacionais.

## Fonte

[Guia operacional](https://github.com/mestredsl-eng/mestreRPG/blob/main/docs/GUIA-OPERACAO.md)