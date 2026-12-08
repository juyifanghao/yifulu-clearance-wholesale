<#
.SYNOPSIS
    一键下载（若缓存缺失）并校验 SHA-256 后，使用 TLC 穷举验证阶段 0 的三个关键协议 TLA+ 模型。
.DESCRIPTION
    工具缓存目录默认为 $env:USERPROFILE\.cache\phase0\tla-models，不写入仓库。
    TLC 状态元数据写入缓存目录的 states/ 下，保持 git 工作树干净。
.EXAMPLE
    powershell -ExecutionPolicy Bypass -File spec\tla\run.ps1
    powershell -ExecutionPolicy Bypass -File spec\tla\run.ps1 -Model WechatPaymentUnknown
#>
[CmdletBinding()]
param(
    [ValidateSet('All', 'CheckoutReservation', 'WechatPaymentUnknown', 'RefundBudget', 'RefundBudgetNonDivisible')]
    [string]$Model = 'All',
    [string]$CacheDir = (Join-Path $env:USERPROFILE '.cache\phase0\tla-models'),
    [string]$Workers = 'auto'
)

$ErrorActionPreference = 'Stop'

# 官方 GitHub tlaplus/tlaplus release 固定版本与 SHA-256
$TlaVersion = 'v1.7.4'
$TlaUrl = "https://github.com/tlaplus/tlaplus/releases/download/$TlaVersion/tla2tools.jar"
$ExpectedSha256 = '936A262061C914694DFD669A543BE24573C45D5AA0FF20A8B96B23D01E050E88'

if (-not (Get-Command java -ErrorAction SilentlyContinue)) {
    Write-Error '未在 PATH 中找到 java（需要 JDK 17+）。'
    exit 1
}

New-Item -ItemType Directory -Force -Path $CacheDir | Out-Null
$JarPath = Join-Path $CacheDir 'tla2tools.jar'

if (-not (Test-Path $JarPath)) {
    Write-Host "[tla-models] 缓存中未找到 tla2tools.jar，正在从官方 Release ($TlaVersion) 下载..."
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -Uri $TlaUrl -OutFile $JarPath
}

$ActualSha256 = (Get-FileHash -Algorithm SHA256 -Path $JarPath).Hash.ToUpperInvariant()
if ($ActualSha256 -ne $ExpectedSha256) {
    Write-Error "tla2tools.jar SHA-256 校验失败！期望: $ExpectedSha256，实际: $ActualSha256"
    exit 1
}
Write-Host "[tla-models] 使用 tla2tools.jar ($TlaVersion, SHA-256=$ActualSha256)"

$SpecDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$StateRoot = Join-Path $CacheDir 'states'
New-Item -ItemType Directory -Force -Path $StateRoot | Out-Null

$AllTargets = @(
    @{ Name = 'CheckoutReservation';      Tla = 'CheckoutReservation.tla';  Cfg = 'CheckoutReservation.cfg' }
    @{ Name = 'WechatPaymentUnknown';     Tla = 'WechatPaymentUnknown.tla'; Cfg = 'WechatPaymentUnknown.cfg' }
    @{ Name = 'RefundBudget';             Tla = 'RefundBudget.tla';         Cfg = 'RefundBudget.cfg' }
    @{ Name = 'RefundBudgetNonDivisible'; Tla = 'RefundBudget.tla';         Cfg = 'RefundBudgetNonDivisible.cfg' }
)

$Targets = if ($Model -eq 'All') {
    $AllTargets
} else {
    $AllTargets | Where-Object { $_.Name -eq $Model }
}

$Failed = $false
$Summary = @()

foreach ($t in $Targets) {
    $m = $t.Name
    $tlaFile = Join-Path $SpecDir $t.Tla
    $cfgFile = Join-Path $SpecDir $t.Cfg
    $metaDir = Join-Path $StateRoot $m

    if (-not (Test-Path $tlaFile) -or -not (Test-Path $cfgFile)) {
        Write-Error "缺少模型或配置文件：$tlaFile / $cfgFile"
        exit 1
    }

    if (Test-Path $metaDir) {
        Remove-Item -Recurse -Force $metaDir
    }
    New-Item -ItemType Directory -Force -Path $metaDir | Out-Null

    Write-Host ''
    Write-Host "================ [TLC] $m ================"
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $output = & java -XX:+UseParallelGC -cp $JarPath tlc2.TLC `
        -workers $Workers `
        -deadlock `
        -metadir $metaDir `
        -config $cfgFile `
        $tlaFile 2>&1
    $exitCode = $LASTEXITCODE
    $sw.Stop()

    $output | ForEach-Object { Write-Host $_ }

    $statsLine = ($output | Where-Object { $_ -match 'states generated,.*distinct states found' } | Select-Object -Last 1)
    $status = if ($exitCode -eq 0) { 'PASS' } else { 'FAIL' }
    if ($exitCode -ne 0) {
        $Failed = $true
    }

    $Summary += [PSCustomObject]@{
        Model    = $m
        Status   = $status
        Elapsed  = "{0:N1}s" -f $sw.Elapsed.TotalSeconds
        Stats    = if ($statsLine) { $statsLine.ToString().Trim() } else { "(exit=$exitCode)" }
    }
}

Write-Host ''
Write-Host '================ 汇总 ================'
$Summary | Format-Table -AutoSize | Out-String | Write-Host

if ($Failed) {
    exit 1
}
exit 0
