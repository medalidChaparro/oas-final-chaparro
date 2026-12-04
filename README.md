# Velvet Matcha — Cafetería de Especialidad & Matcha Bar (S13 · AP10)

**Estudiante:** Medalid Chaparro Condezo  
**Correo:** medalid.chaparro@vallegrande.edu.pe  
**Curso:** OAS – Orquestadores y Automatización de Software  
**Región AWS:** `us-east-1`  
**Enlace al video demostrativo (6–8 min):** _[Pegar enlace de YouTube no listado o Google Drive aquí]_

---

## Arquitectura general

**Velvet Matcha** es una arquitectura cloud de microservicios sobre AWS diseñada e implementada 100 % con Terraform:

- **Frontend estático:** HTML/CSS/JS alojado en **Amazon S3 privado** y distribuido con **Amazon CloudFront (OAC)** bajo un único dominio HTTPS (`*.cloudfront.net`), enrutando `/api/*` hacia el ALB de Kubernetes.
- **3 microservicios en Amazon EKS** (2 nodos `t3.small` en subredes privadas de 2 AZs):
  1. `menu-service` (`:3001`): catálogo, precios y control de stock (`menu_schema`), con **HPA** (2–4 réplicas) y **PDB**.
  2. `ordenes-service` (`:3002`): pedidos personalizados (`ordenes_schema`), llama a `menu-service` vía **Service de Kubernetes** (`http://menu-service:3001`) y publica eventos en **Amazon SQS**.
  3. `fidelidad-service` (`:3003`): programa *Velvet Club* (`fidelidad_schema`), consume eventos de **Amazon SQS** (bonificación +1) para sumar puntos y canjear recompensas.
- **Datos privados:** 1 instancia **Amazon RDS PostgreSQL 16** (`db.t4g.micro`, Single-AZ, `Publicly accessible: No`), accesible únicamente desde el Security Group de EKS, con credenciales gestionadas en **AWS Secrets Manager** e inyectadas por **External Secrets Operator (IRSA)**.
- **CI/CD sin Access Keys:** **GitHub Actions + IAM OIDC** que construye las imágenes multi-stage sin root, las sube a **Amazon ECR** y despliega en EKS automáticamente.
- **Monitoreo y control de costos:** Alarmas de **CloudWatch** conectadas a **Amazon SNS** (correo), **AWS Budget** de \$10 USD y etiquetas `Proyecto=AP10` y `Alumno=chaparro-medalid` en todos los recursos.

Ver documentación detallada:
- [docs/caso.md](docs/caso.md) — Caso de negocio, 5 casos de uso y tabla de componentes.
- [docs/arquitectura.drawio](docs/arquitectura.drawio) y `docs/arquitectura.png` — Diagrama de arquitectura.
- [docs/adr/](docs/adr/) — 3 Architecture Decision Records (ADR).
- [docs/costos.md](docs/costos.md) — Estimación mensual y registro de créditos por sesión.

---

## Guía paso a paso: Crear, Desplegar, Probar y Destruir

### Prerrequisitos
- AWS CLI v2 autenticado (`aws sts get-caller-identity`)
- Terraform `>= 1.10`
- `kubectl` y `gh` (GitHub CLI)
- Node.js (para la prueba de carga alternativa sin instalar `k6`)

### Paso 1 · Crear bucket S3 del estado remoto de Terraform (Fase 3.1)
```powershell
cd infra/bootstrap
terraform init
terraform apply -auto-approve
$TF_BUCKET = terraform output -raw tfstate_bucket_name
cd ../..
```

### Paso 2 · Levantar toda la infraestructura en AWS con Terraform (Fase 3)
*(Tiempo estimado: 15–18 minutos por EKS + RDS + CloudFront)*
```powershell
cd infra
terraform init -backend-config="bucket=$TF_BUCKET"
terraform apply -auto-approve
```
> **Nota:** Si tu cuenta AWS ya tiene el proveedor OIDC de GitHub (por ejemplo, de la práctica AP7), ejecuta:
> `terraform apply -auto-approve -var="create_github_oidc_provider=false"`

Al finalizar:
1. Confirma el correo de suscripción de **Amazon SNS** en tu bandeja (`medalid.chaparro@vallegrande.edu.pe`).
2. Guarda el rol OIDC como variable de repositorio en GitHub:
```powershell
$ROLE_ARN = terraform output -raw github_actions_role_arn
gh variable set AWS_GITHUB_ROLE_ARN --body "$ROLE_ARN"
cd ..
```

### Paso 3 · Construir y subir las 3 imágenes a ECR con GitHub Actions (sin Docker local)
```powershell
gh workflow run build-push-ecr.yml -f image_tag=v1.0.0
gh run watch
```
También puedes ejecutar el workflow `verify-compose.yml` para obtener la evidencia de `docker compose ps` y prueba E2E de Fase 2:
```powershell
gh workflow run verify-compose.yml
gh run watch
```

### Paso 4 · Desplegar microservicios en EKS, conectar CloudFront `/api/*` y subir frontend (Fase 4)
```powershell
.\scripts\deploy-k8s.ps1 -ImageTag v1.0.0
```
Verifica el clúster:
```powershell
kubectl get all -n velvet-matcha
kubectl get externalsecret,secret -n velvet-matcha
kubectl describe ingress velvet-matcha-ingress -n velvet-matcha
```
Abre la URL `https://<tu-distribucion>.cloudfront.net` y demuestra los **5 casos de uso** de punta a punta.

### Paso 5 · Demostrar CI/CD automático por commit (Fase 5)
Modifica un texto visible en `services/menu-service/src/index.js` (por ejemplo `STORE_BANNER` o un comentario/versión), haz commit y push a `main`:
```powershell
git add services/menu-service/src/index.js
git commit -m "feat(menu-service): actualizar banner de temporada"
git push origin main
gh run watch
```
Verifica el nuevo badge de versión en la web de CloudFront y en `kubectl get pods -n velvet-matcha`.

### Paso 6 · Monitoreo, HPA, prueba de falla PDB y limpieza total (Fase 6)

**a) Provocar alarma de CloudWatch para recibir el correo SNS:**
```powershell
aws cloudwatch set-alarm-state `
  --region us-east-1 `
  --alarm-name velvet-matcha-rds-high-cpu `
  --state-value ALARM `
  --state-reason "Prueba controlada de notificacion SNS para AP10"
```

**b) Prueba de carga de 3+ minutos para el HPA:**
En terminal 1:
```powershell
kubectl get hpa -n velvet-matcha -w
```
En terminal 2:
```powershell
node scripts/load-test-node.mjs https://<tu-distribucion>.cloudfront.net 210 45
```

**c) Prueba de falla sin caída (+1 bono PDB + 2 zonas):**
```powershell
kubectl get pods -n velvet-matcha -o wide
# Toma el nombre de uno de los 2 nodos y drénalo mientras haces GET /api/menu:
kubectl drain <nombre-del-nodo> --ignore-daemonsets --delete-emptydir-data
# Verifica que menu-service sigue respondiendo 200 OK y luego restaura el nodo:
kubectl uncordon <nombre-del-nodo>
```

**d) Destruir absolutamente toda la infraestructura (OBLIGATORIO):**
```powershell
.\scripts\destroy-all.ps1
```
Luego verifica en la consola de AWS (`us-east-1`) que **no queden** EKS, ALB, NAT Gateway, volúmenes EBS, RDS, snapshots ni distribuciones de CloudFront activas, y actualiza [docs/costos.md](docs/costos.md).
