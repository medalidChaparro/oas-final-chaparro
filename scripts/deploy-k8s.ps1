param(
  [string]$ImageTag = "v1.0.0",
  [string]$TfStateBucket = ""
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

Write-Host "2) Configurando kubectl para EKS ($clusterName)..." -ForegroundColor Cyan
aws eks update-kubeconfig --region us-east-1 --name $clusterName

Write-Host "3) Aplicando manifiestos Kubernetes con valores reales de Terraform..." -ForegroundColor Cyan
$yamlFiles = Get-ChildItem -Path $K8sDir -Filter "*.yaml" | Sort-Object Name
foreach ($file in $yamlFiles) {
  $content = Get-Content -Path $file.FullName -Raw
  $content = $content.Replace('${IRSA_EXTERNAL_SECRETS_ROLE_ARN}', $irsaEso)
  $content = $content.Replace('${IRSA_ORDENES_SQS_ROLE_ARN}', $irsaOrdenes)
  $content = $content.Replace('${IRSA_FIDELIDAD_SQS_ROLE_ARN}', $irsaFidelidad)
  $content = $content.Replace('${SQS_QUEUE_URL}', $sqsUrl)
  $content = $content.Replace('${ECR_MENU_REPO}', $ecrMenu)
  $content = $content.Replace('${ECR_ORDENES_REPO}', $ecrOrdenes)
  $content = $content.Replace('${ECR_FIDELIDAD_REPO}', $ecrFidelidad)
  $content = $content.Replace(':v1.0.0', ":$ImageTag")
  $content | kubectl apply -f -
}

Write-Host "4) Esperando a que los Deployments esten Ready..." -ForegroundColor Cyan
kubectl rollout status deployment/menu-service -n velvet-matcha --timeout=240s
kubectl rollout status deployment/ordenes-service -n velvet-matcha --timeout=240s
kubectl rollout status deployment/fidelidad-service -n velvet-matcha --timeout=240s

Write-Host "5) Esperando DNS del Application Load Balancer creado por el Ingress..." -ForegroundColor Cyan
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

Write-Host "6) Conectando CloudFront /api/* al ALB y creando alarma 5XX con Terraform..." -ForegroundColor Cyan
Push-Location $InfraDir
terraform apply -auto-approve -var="alb_dns_name=$albDns" -var="alb_arn_suffix=$albArnSuffix"
Pop-Location

Write-Host "7) Subiendo frontend estatico a S3 privado e invalidando CloudFront..." -ForegroundColor Cyan
aws s3 cp (Join-Path $FrontDir "index.html") "s3://$frontendBucket/index.html" --content-type "text/html; charset=utf-8"
aws s3 cp (Join-Path $FrontDir "styles.css") "s3://$frontendBucket/styles.css" --content-type "text/css; charset=utf-8"
aws s3 cp (Join-Path $FrontDir "app.js")     "s3://$frontendBucket/app.js"     --content-type "application/javascript; charset=utf-8"
aws cloudfront create-invalidation --distribution-id $cfDistId --paths "/*" | Out-Null

Write-Host "`nDespliegue completo!" -ForegroundColor Green
Write-Host "Abre tu aplicacion en: $cfDomain" -ForegroundColor Yellow
