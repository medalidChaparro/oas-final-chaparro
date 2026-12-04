$ErrorActionPreference = "Continue"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$InfraDir = Join-Path $RepoRoot "infra"

Write-Host "1) Eliminando Ingress y namespace velvet-matcha para liberar el ALB antes de destruir la VPC..." -ForegroundColor Yellow
kubectl delete ingress velvet-matcha-ingress -n velvet-matcha --ignore-not-found=true
kubectl delete namespace velvet-matcha --ignore-not-found=true

Write-Host "Esperando 45 segundos a que AWS Load Balancer Controller elimine el ALB y TargetGroups..." -ForegroundColor Cyan
Start-Sleep -Seconds 45

Write-Host "2) Ejecutando terraform destroy en infra/..." -ForegroundColor Yellow
Push-Location $InfraDir
terraform destroy -auto-approve
Pop-Location

Write-Host "`nDestruccion finalizada. Verifica en la consola de AWS (us-east-1) que no queden ALB, NAT Gateway, EBS, RDS ni CloudFront activos." -ForegroundColor Green
