# Solução de problemas

## O servidor não inicia

1. Verifique se o Node.js atende ao requisito `>=20.19`.
2. Confira se a porta configurada (padrão 3001) já está em uso.
3. Confira se a pasta do projeto contém os arquivos de configuração necessários.
4. Execute `npm install` se dependências estiverem ausentes ou inconsistentes.
5. Execute `npm run build` para separar falha de compilação de falha de inicialização.
6. Consulte o console e `logs/servidor.log`.

## Acesso local funciona, mas a rede não

Confirme que o servidor está ativo, use o IPv4 do computador servidor com a porta correta e verifique o Firewall do Windows na rede privada. Se houver proxy ou túnel, confira hostname, protocolo encaminhado e o número real de proxies em `proxyHops`. Não confie em cabeçalhos encaminhados enviados diretamente por clientes.

## Login ou convite é recusado

Confira se a conta está ativa e se o link/código do convite foi copiado integralmente. Convite inexistente, expirado, encerrado ou sem usos disponíveis não cria membership. Para uma conta já associada à campanha, confira o status do vínculo e o papel oferecido. Não tente contornar o fluxo alterando o banco.

## Um botão ou dado não aparece

Confira campanha, membership ativo, papel, status do personagem e permissão específica. Jogadores podem ter edição própria limitada; espectadores dependem da configuração geral e das permissões individuais. Dados como prontuário, folha, mensagens privadas e fichas de NPC têm projeções restritas. Veja [Contas, papéis e permissões](https://github.com/mestredsl-eng/mestreRPG/wiki/Contas-papeis-e-permissoes).

## Relógio, folha ou ciclo não avançou

Confirme se houve avanço real do relógio do mundo e se o período está dentro do limite permitido. Alguns processos são materializados no avanço, não apenas ao abrir a tela. Confira o status do domínio e seus registros antes de repetir uma operação. Consulte [Relógio de mundo e ciclos](https://github.com/mestredsl-eng/mestreRPG/wiki/Relogio-de-mundo-e-ciclos).

## Backup ou restauração falha

Confira permissões de escrita, espaço em disco e integridade do backup. Não copie o banco SQLite bruto enquanto o servidor estiver ativo. Use o procedimento suportado de restauração e confira os logs após reiniciar.

## Estado de saúde

O endpoint `GET /api/health` informa estado do backend, banco, diretório de arquivos, disco e backups. O painel **Administração → Servidor** também apresenta dados operacionais. Se o health reportar falha de banco ou diretório, resolva essa condição antes de executar migrações ou mutações de campanha.

## Fonte

[Guia operacional](https://github.com/mestredsl-eng/mestreRPG/blob/main/docs/GUIA-OPERACAO.md)
