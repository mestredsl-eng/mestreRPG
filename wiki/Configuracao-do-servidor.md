# Configuração do servidor

O servidor pode ser configurado por arquivo JSON e variáveis de ambiente. Os valores padrão devem ser preferidos quando não houver necessidade de personalização.

## Arquivo de configuração

Local padrão: `configuracao/servidor.json`.

Exemplo documentado:

```json
{
  "host": "0.0.0.0",
  "porta": 3001,
  "sitePorta": 5173,
  "caminhos": {
    "banco": "banco/mestre-rpg.db",
    "arquivos": "arquivos/campanhas",
    "backups": "backups"
  },
  "arquivos": { "tamanhoMaxMb": 25, "formatosExtras": [] },
  "acesso": { "dominioPublico": "", "proxyHops": 0, "https": false }
}
```

Os campos são opcionais individualmente. Se o arquivo não existir ou estiver inválido, o servidor utiliza valores padrão e informa o problema no console.

## Variáveis de ambiente

| Variável | Função | Padrão documentado |
|---|---|---|
| `MESTRE_PORTA` | Porta da API/SPA | `3001` |
| `MESTRE_BANCO` | Caminho do SQLite | `banco/mestre-rpg.db` |
| `MESTRE_ARQUIVOS` | Diretório de arquivos de campanha | `arquivos/campanhas` |
| `MESTRE_BACKUPS` | Diretório de backups | `backups/` |
| `MESTRE_HOME` | Raiz alternativa, usada pelo restaurador | raiz do projeto |

Variáveis de ambiente têm precedência sobre os caminhos equivalentes do JSON.

## Proxy e HTTPS

`proxyHops` deve refletir exatamente a quantidade de proxies confiáveis à frente do backend. O padrão `0` é apropriado para acesso direto local/LAN. Um valor maior que a topologia real pode permitir falsificação de headers encaminhados. Mudanças nesses parâmetros exigem reinicialização.

## Endereços

Em produção, o backend serve o frontend compilado, API e Socket.IO na porta 3001. Em desenvolvimento, o Vite usa a porta 5173 e encaminha chamadas ao backend.

## Acesso local, rede e proxy

A instalação padrão serve a aplicação completa na porta 3001. No próprio computador, use `http://localhost:3001`; na rede local, use o IPv4 do servidor e a mesma porta, liberando o Firewall somente para a rede necessária. Desenvolvimento local usa o Vite em `http://localhost:5173`, com proxy para API e Socket.IO.

Para acesso HTTPS externo, o TLS termina no proxy reverso ou túnel; o backend continua HTTP na rede interna. Configure **proxyHops** com o número real de proxies confiáveis e **dominioPublico** com o hostname puro, sem `https://`. Não aumente proxyHops em acesso direto: confiar em cabeçalhos encaminhados por clientes pode afetar detecção de IP, HTTPS e rate limit.

## Arquivos de configuração

O modelo versionado serve de referência; credenciais e segredos locais não devem ser colocados em `.env.example` nem enviados ao repositório. `configuracao/local.json` e configurações específicas da instalação são locais. Faça cópia segura antes de alterar os parâmetros operacionais e reinicie o servidor quando o parâmetro exigir.

## Diagnóstico mínimo

Confirme versão do Node, porta, logs e `GET /api/health`. O health reporta backend, banco, diretório de arquivos, disco e backups. Para os procedimentos de instalação, atualização e recuperação, consulte [Instalação e primeiro acesso](https://github.com/mestredsl-eng/mestreRPG/wiki/Instalacao-e-primeiro-acesso), [Backup, restauração e atualização](https://github.com/mestredsl-eng/mestreRPG/wiki/Backup-restauracao-e-atualizacao) e [Solução de problemas](https://github.com/mestredsl-eng/mestreRPG/wiki/Solucao-de-problemas).

## Fonte

[Guia operacional](https://github.com/mestredsl-eng/mestreRPG/blob/main/docs/GUIA-OPERACAO.md)