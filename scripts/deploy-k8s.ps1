param(
  [string]$ImageTag = "v1.0.0"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$InfraDir = Join-Path $RepoRoot "infra"
$K8sDir   = Join-Path $RepoRoot "k8s"
$FrontDir = Join-Path $RepoRoot "frontend"

Write-Host "1) Leyendo outputs de Terraform..." -ForegroundColor Cyan
Push-Location $InfraDir
$tfOut = terraform output -json | ConvertFrom-Json
Pop-Location

$learnerLab      = [bool]$tfOut.learner_lab_mode.value
$clusterName     = $tfOut.eks_cluster_name.value
$sqsUrl          = $tfOut.sqs_queue_url.value
$ecrMenu         = $tfOut.ecr_repository_urls.value."menu-service"
$ecrOrdenes      = $tfOut.ecr_repository_urls.value."ordenes-service"
$ecrFidelidad    = $tfOut.ecr_repository_urls.value."fidelidad-service"
$irsaEso         = $tfOut.irsa_external_secrets_role_arn.value
$irsaOrdenes     = $tfOut.irsa_ordenes_sqs_role_arn.value
$irsaFidelidad   = $tfOut.irsa_fidelidad_sqs_role_arn.value
$frontendBucket  = $tfOut.frontend_s3_bucket.value
$cfDistId        = $tfOut.cloudfront_distribution_id.value
$cfDomain        = $tfOut.cloudfront_domain_name.value

Write-Host "2) Subiendo frontend estatico al bucket S3 privado ($frontendBucket)..." -ForegroundColor Cyan
aws s3 cp (Join-Path $FrontDir "index.html") "s3://$frontendBucket/index.html" --content-type "text/html; charset=utf-8"
aws s3 cp (Join-Path $FrontDir "styles.css") "s3://$frontendBucket/styles.css" --content-type "text/css; charset=utf-8"
aws s3 cp (Join-Path $FrontDir "app.js")     "s3://$frontendBucket/app.js"     --content-type "application/javascript; charset=utf-8"

Write-Host "3) Configurando kubectl para EKS ($clusterName)..." -ForegroundColor Cyan
aws eks update-kubeconfig --region us-east-1 --name $clusterName

$irsaEsoAnn       = if ($irsaEso)       { "  annotations:`n    eks.amazonaws.com/role-arn: `"$irsaEso`"" } else { "" }
$irsaOrdenesAnn   = if ($irsaOrdenes)   { "  annotations:`n    eks.amazonaws.com/role-arn: `"$irsaOrdenes`"" } else { "" }
$irsaFidelidadAnn = if ($irsaFidelidad) { "  annotations:`n    eks.amazonaws.com/role-arn: `"$irsaFidelidad`"" } else { "" }
$esoAuthBlock     = if ($irsaEso)       { "      auth:`n        jwt:`n          serviceAccountRef:`n            name: external-secrets-sa" } else { "" }

Write-Host "4) Aplicando manifiestos Kubernetes en namespace velvet-matcha..." -ForegroundColor Cyan
$yamlFiles = Get-ChildItem -Path $K8sDir -Filter "*.yaml" | Sort-Object Name
foreach ($file in $yamlFiles) {
  $content = Get-Content -Path $file.FullName -Raw
  $content = $content.Replace('${IRSA_ESO_ANNOTATION}', $irsaEsoAnn)
  $content = $content.Replace('${IRSA_ORDENES_ANNOTATION}', $irsaOrdenesAnn)
  $content = $content.Replace('${IRSA_FIDELIDAD_ANNOTATION}', $irsaFidelidadAnn)
  $content = $content.Replace('${ESO_AUTH_BLOCK}', $esoAuthBlock)
  $content = $content.Replace('${SQS_QUEUE_URL}', $sqsUrl)
  $content = $content.Replace('${FRONTEND_S3_BUCKET}', $frontendBucket)
  $content = $content.Replace('${ECR_MENU_REPO}', $ecrMenu)
  $content = $content.Replace('${ECR_ORDENES_REPO}', $ecrOrdenes)
  $content = $content.Replace('${ECR_FIDELIDAD_REPO}', $ecrFidelidad)
  $content = $content.Replace(':v1.0.0', ":$ImageTag")
  $content | kubectl apply -f -
}

Write-Host "5) Esperando sincronizacion de ExternalSecret desde AWS Secrets Manager..." -ForegroundColor Cyan
for ($i = 0; $i -lt 24; $i++) {
  $esObj = (kubectl get externalsecret rds-credentials-sync -n velvet-matcha -o json 2>$null | ConvertFrom-Json)
  $readyCond = $esObj.status.conditions | Where-Object { $_.type -eq "Ready" } | Select-Object -First 1
  if ($readyCond -and $readyCond.status -eq "True") {
    Write-Host "ExternalSecret sincronizado correctamente!" -ForegroundColor Green
    break
  }
  Start-Sleep -Seconds 5
}

Write-Host "6) Esperando a que los Deployments esten Ready..." -ForegroundColor Cyan
kubectl rollout status deployment/menu-service -n velvet-matcha --timeout=240s
kubectl rollout status deployment/ordenes-service -n velvet-matcha --timeout=240s
kubectl rollout status deployment/fidelidad-service -n velvet-matcha --timeout=240s
kubectl rollout status deployment/frontend -n velvet-matcha --timeout=180s

Write-Host "7) Esperando DNS del Application Load Balancer creado por el Ingress..." -ForegroundColor Cyan
$albDns = ""
for ($i = 0; $i -lt 30; $i++) {
  $albDns = (kubectl get ingress velvet-matcha-ingress -n velvet-matcha -o jsonpath='{.status.loadBalancer.ingress[0].hostname}' 2>$null)
  if (-not [string]::IsNullOrWhiteSpace($albDns)) { break }
  Start-Sleep -Seconds 10
}
if ([string]::IsNullOrWhiteSpace($albDns)) {
  throw "El ALB no obtuvo DNS a tiempo. Revisa: kubectl describe ingress velvet-matcha-ingress -n velvet-matcha"
}
Write-Host "ALB DNS detectado: $albDns" -ForegroundColor Green

$albArn = (aws elbv2 describe-load-balancers --region us-east-1 --query "LoadBalancers[?DNSName=='$albDns'].LoadBalancerArn" --output text)
$albArnSuffix = ""
if ($albArn -match "loadbalancer/(.+)$") {
  $albArnSuffix = $Matches[1]
}
Write-Host "ALB ARN Suffix: $albArnSuffix" -ForegroundColor Green

Write-Host "8) Actualizando Terraform (alarma ALB 5XX y CloudFront si aplica)..." -ForegroundColor Cyan
Push-Location $InfraDir
terraform apply -auto-approve -var="alb_dns_name=$albDns" -var="alb_arn_suffix=$albArnSuffix"
Pop-Location

if (-not $learnerLab -and $cfDistId) {
  aws cloudfront create-invalidation --distribution-id $cfDistId --paths "/*" | Out-Null
  Write-Host "`nDespliegue completo! Abre: $cfDomain" -ForegroundColor Yellow
} else {
  Write-Host "`nDespliegue completo (Learner Lab Mode)! Abre: http://$albDns" -ForegroundColor Yellow
}
