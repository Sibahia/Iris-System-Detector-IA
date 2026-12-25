<#
.SYNOPSIS
    Construye el sidecar Python del escritorio con PyInstaller (--onedir).
#>
[CmdletBinding()]
param(
    [string]$Python = "",
    [switch]$Clean
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot

if (-not $Python) {
    $candidates = @(
        (Join-Path $Root ".venv\Scripts\python.exe"),
        (Join-Path $Root "venv\Scripts\python.exe")
    )
    $Python = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
    if (-not $Python) { $Python = "python" }
}

& $Python -c "import PyInstaller" 2>$null
if ($LASTEXITCODE -ne 0) {
    throw "PyInstaller no está instalado en '$Python'. Ejecuta: uv sync --extra dev"
}

$modelsDir = Join-Path $Root "models"
if (-not (Test-Path $modelsDir)) {
    throw "No existe la carpeta models/ en $Root"
}
$ptFiles = Get-ChildItem -Path $modelsDir -Filter "*.pt" -File -ErrorAction SilentlyContinue
$missing = @()
foreach ($pt in $ptFiles) {
    $exportDir = Join-Path $modelsDir ("{0}_openvino_model" -f $pt.BaseName)
    if (-not (Test-Path $exportDir)) { $missing += $pt.Name }
}
if ($missing.Count -gt 0) {
    throw ("Faltan exportaciones OpenVINO para: {0}. Ejecuta 'python scripts/export_openvino.py --all'." -f ($missing -join ", "))
}

$distPath = Join-Path $Root "dist"
$workPath = Join-Path $Root "build\sidecar"
if ($Clean) {
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $distPath, $workPath
}

Push-Location $Root
try {
    & $Python -m PyInstaller --noconfirm --clean --distpath $distPath --workpath $workPath (Join-Path $Root "desktop\iris_worker.spec")
    if ($LASTEXITCODE -ne 0) { throw "PyInstaller terminó con código $LASTEXITCODE" }
} finally {
    Pop-Location
}

$artifact = Join-Path $distPath "iris-worker\iris-worker.exe"
if (-not (Test-Path $artifact)) {
    throw "No se encontró el artefacto $artifact"
}
$sizeMb = [math]::Round((Get-ChildItem (Join-Path $distPath "iris-worker") -Recurse -File | Measure-Object Length -Sum).Sum / 1MB, 1)
Write-Host "Sidecar construido en $artifact ($sizeMb MB)"
