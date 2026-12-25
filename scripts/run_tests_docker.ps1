<#
.SYNOPSIS
    Ejecuta tests en Docker replicando el entorno de GitHub Actions CI.
.DESCRIPTION
    Corre pytest dentro de python:3.12-slim con las dependencias de uv.lock.
    Solo instala el runtime + extra dev (sin PyTorch/Ultralytics).
.USAGE
    .\scripts\run_tests_docker.ps1
    .\scripts\run_tests_docker.ps1 -Verbose
#>

param(
    [switch]$Verbose
)

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent (Split-Path -Parent $PSCommandPath)

Write-Host "============================================" -ForegroundColor Cyan
Write-Host " Iris System Detector - Docker Test Runner" -ForegroundColor Cyan
Write-Host "============================================" -ForegroundColor Cyan
Write-Host ""

try {
    $dockerVersion = docker --version 2>&1
    Write-Host "Docker: $dockerVersion" -ForegroundColor Green
} catch {
    Write-Host "ERROR: Docker is not installed or not in PATH" -ForegroundColor Red
    exit 1
}

Write-Host "Step 1: Lint with flake8..." -ForegroundColor Yellow
$lintResult = docker run --rm -v "${ProjectRoot}:/app" -w /app python:3.12-slim bash -c `
    "pip install flake8==7.3.0 -q && flake8 app.py src/ tests/ --count --select=E9,F63,F7,F82 --show-source --statistics" 2>&1

if ($LASTEXITCODE -ne 0) {
    Write-Host "LINT FAILED" -ForegroundColor Red
    Write-Host $lintResult
    exit 1
}
Write-Host "Lint: PASSED" -ForegroundColor Green
Write-Host ""
Write-Host "Step 2: Installing dependencies and running pytest..." -ForegroundColor Yellow

$pytestArgs = "pytest tests/ -q --strict-markers"
if ($Verbose) {
    $pytestArgs = "pytest tests/ -v --tb=long -s"
}

$testResult = docker run --rm -v "${ProjectRoot}:/app" -w /app `
    -e PYTHONPATH=. -e UV_PROJECT_ENVIRONMENT=/tmp/venv -e UV_CACHE_DIR=/tmp/uv-cache `
    python:3.12-slim bash -c `
    "pip install uv==0.12.3 -q && uv sync --locked --extra dev -q && uv run --no-sync $pytestArgs" 2>&1

if ($LASTEXITCODE -ne 0) {
    Write-Host "TESTS FAILED" -ForegroundColor Red
    Write-Host $testResult
    exit 1
}

Write-Host $testResult
Write-Host "============================================" -ForegroundColor Green
Write-Host " ALL TESTS PASSED - Safe to push!" -ForegroundColor Green
Write-Host "============================================" -ForegroundColor Green
