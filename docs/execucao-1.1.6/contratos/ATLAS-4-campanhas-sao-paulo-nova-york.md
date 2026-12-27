# Duas campanhas Atlas Earth — São Paulo e Nova York

Este procedimento provisiona duas campanhas independentes, usando a sessão do Mestre autenticada no servidor local. Cada campanha recebe somente os seis pontos da própria cidade.

## Campanhas preparadas

| Campanha | Cidade de geocodificação | Conteúdo |
|---|---|---|
| Atlas Earth — São Paulo | São Paulo, Brasil | MASP, Edifício Copan, Catedral da Sé, Estação da Luz, Parque Ibirapuera e Theatro Municipal |
| Atlas Earth — Nova York | New York, United States | Statue of Liberty, Empire State Building, Brooklyn Bridge, Central Park, Grand Central Terminal e One World Trade Center |

A criação é idempotente por marcador estável na descrição. Uma campanha preexistente com o mesmo nome, mas sem o marcador, gera colisão explícita; o script não a reutiliza nem altera.

## Requisitos

- Servidor MestreRPG ativo e acessível em `http://localhost:3001/api` (ou defina `MESTRE_API_BASE_URL`).
- Sessão autenticada de um Mestre em `MESTRE_SESSION_TOKEN`.
- Node.js com suporte a `fetch` (Node 22 ou superior recomendado).
- Executar a partir da raiz do repositório.

## PowerShell — Windows

```powershell
Set-Location "$HOME\Projects\mestreRPG"

git fetch origin
git switch feat/atlas-earth-georef-nyc-sao-paulo
git pull --ff-only origin feat/atlas-earth-georef-nyc-sao-paulo

$env:MESTRE_API_BASE_URL = "http://localhost:3001/api"
$env:MESTRE_SESSION_TOKEN = "SUA_SESSAO_REAL"

# Primeiro, validar as campanhas existentes e a geocodificação sem gravar nada.
node .\scripts\preparar-campanhas-atlas-earth.mjs --dry

# Criar/reutilizar as duas campanhas e importar os seis pontos de cada cidade.
node .\scripts\preparar-campanhas-atlas-earth.mjs

# Alternativa: criar/reutilizar apenas as campanhas, sem importar os pontos.
# node .\scripts\preparar-campanhas-atlas-earth.mjs --create-only

Remove-Item Env:MESTRE_SESSION_TOKEN
```

Use o token real somente no terminal local. Não o envie no chat, em issues ou em commits. Se o clone estiver em outro diretório, ajuste o primeiro `Set-Location`.

## Segurança e retomada

- `--dry` não cria campanhas nem grava POIs. Para uma campanha que já exista, executa o importador em modo dry-run e exibe os pontos elegíveis.
- Sem `--dry`, o script cria somente campanhas sem marcador correspondente e inicia a importação de cada cidade.
- Se houver uma falha parcial, execute novamente: a campanha é reconhecida pelo marcador, POIs gerenciados pela `catalogKey` são atualizados idempotentemente e cadastros manuais com nomes coincidentes são preservados.
- O script tenta as duas campanhas mesmo quando uma delas falha e retorna código de saída diferente de zero se houver falhas.
- Nenhum ID de campanha é presumido. Os IDs reais são exibidos após a criação.
- O importador consulta Nominatim e só aceita um resultado nominal confirmado na cidade/país esperados. Pontos sem correspondência exata ou alias oficial são recusados, nunca recebem coordenadas aproximadas.
- As imagens são importadas para a biblioteca de cada campanha com autor, fonte e licença. As rotas continuam sob autoridade NAV; GPS não inventa rotas.

## Natureza da base cartográfica

O mapa é baseado em tiles do OpenStreetMap, não em imagens de satélite do Google Earth. A atribuição OSM/ODbL permanece visível no Atlas.
