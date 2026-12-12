# Encerramento controlado do Mestre RPG (chamado por parar-mestre-rpg.bat)
$ErrorActionPreference = 'SilentlyContinue'
$raiz = Split-Path -Parent $MyInvocation.MyCommand.Path
$base = & node (Join-Path $raiz 'scripts\boot-lock.mjs') url-local
if ($LASTEXITCODE -ne 0 -or -not $base) {
    Write-Host '[ERRO] Nao foi possivel determinar o endereco local. Use Ctrl+C ou o painel administrativo.'
    exit 1
}
$uriBase = [uri]$base
$porta = $uriBase.Port
$enderecoBase = $uriBase.Host.Trim('[', ']')

# Segredo local (somente este computador consegue le-lo)
$segredo = $null
try { $segredo = (Get-Content (Join-Path $raiz 'configuracao\local.json') -Raw | ConvertFrom-Json).segredoLocal } catch { }
$headers = @{}
if ($segredo) { $headers['x-mestre-local'] = $segredo }

# 1) Solicita encerramento gracioso ao servidor
try {
    Invoke-RestMethod -Method Post -Uri "$base/api/local/desligar" -Headers $headers -MaximumRedirection 0 -TimeoutSec 5 | Out-Null
    Write-Host '[OK] Encerramento solicitado ao servidor.'
} catch {
    Write-Host '[AVISO] Nao foi possivel solicitar encerramento gracioso (servidor offline ou token invalido).'
}

# 2) Aguarda o servidor cair (ate ~20s)
$limite = (Get-Date).AddSeconds(20)
$ativo = $true
while ((Get-Date) -lt $limite) {
    try { Invoke-WebRequest -UseBasicParsing -MaximumRedirection 0 -TimeoutSec 2 "$base/api/health" | Out-Null } catch { $ativo = $false; break }
    Start-Sleep -Milliseconds 700
}
if (-not $ativo) { Write-Host '[OK] Servidor encerrado.'; exit 0 }

# 3) Ainda ativo: mensagem clara e fallback controlado
Write-Host ''
Write-Host '[AVISO] O servidor nao encerrou no tempo esperado (possiveis conexoes em andamento).'
Write-Host '         Aguardando mais 5 segundos antes do encerramento forcado...'
Start-Sleep -Seconds 5
$ouvintes = @(Get-NetTCPConnection -LocalPort $porta -State Listen)
# Primeiro procure o endereço exato usado pelo health check. Só recorra ao
# wildcard da MESMA família quando não houver listener exato; nunca selecione
# um listener IPv6 ::1 só porque a instalação escolhida usa 127.0.0.1 (ou vice-versa).
$conn = @($ouvintes | Where-Object { $_.LocalAddress -eq $enderecoBase })
if (-not $conn) {
    $wildcards = switch -Exact ($enderecoBase) {
        '127.0.0.1' { @('0.0.0.0') }
        '::1' { @('::') }
        '::ffff:127.0.0.1' { @('::') }
        default { @() }
    }
    if ($wildcards.Count -gt 0) {
        $conn = @($ouvintes | Where-Object { $wildcards -contains $_.LocalAddress })
    }
}
if ($conn) {
    $pids = @($conn | Select-Object -ExpandProperty OwningProcess -Unique)
    Stop-Process -Id $pids -Force
    Write-Host '[OK] Processo da instalação selecionada encerrado (modo forcado).'
} else {
    Write-Host ("[OK] Nenhum processo da instalação selecionada ouvindo em " + $enderecoBase + ":" + $porta + ".")
}
