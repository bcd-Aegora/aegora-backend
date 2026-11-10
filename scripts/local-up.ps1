# Bring up local Postgres/Redis via Compose, apply migrations, print next steps.
# Requires Docker Desktop engine running (com.docker.service Started).

$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)

Write-Host "Checking Docker engine..."
docker info --format "{{.ServerVersion}}" | Out-Null
if ($LASTEXITCODE -ne 0) {
  throw "Docker engine is not reachable. Open Docker Desktop, wait until it is Running, then re-run this script."
}

Write-Host "Starting postgres + redis..."
docker compose up -d

Write-Host "Waiting for postgres health..."
$deadline = (Get-Date).AddMinutes(2)
do {
  Start-Sleep -Seconds 2
  $status = docker compose ps --format json 2>$null | ConvertFrom-Json | Where-Object { $_.Service -eq "postgres" } | Select-Object -ExpandProperty Health -ErrorAction SilentlyContinue
  if ($status -eq "healthy") { break }
} while ((Get-Date) -lt $deadline)

Write-Host "Applying Prisma migrations..."
npx prisma migrate deploy

Write-Host ""
Write-Host "Next:"
Write-Host "  1. npm run start:dev"
Write-Host "  2. POST http://localhost:4000/v1/dev/bootstrap"
Write-Host "  3. Open API docs at http://localhost:4000/docs"
Write-Host "  4. In aegora-frontend: ensure .env.local points at http://localhost:4000, then npm run dev"
Write-Host ""
Write-Host "DATABASE_URL should use localhost:5433 (see .env.example)."
