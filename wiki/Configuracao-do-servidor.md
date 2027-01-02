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

## Fonte

[Guia operacional](https://github.com/mestredsl-eng/mestreRPG/blob/main/docs/GUIA-OPERACAO.md)