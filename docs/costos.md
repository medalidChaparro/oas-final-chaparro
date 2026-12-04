# Registro de Créditos y Estimación de Costos — Velvet Matcha (AP10)

**Estudiante:** Medalid Chaparro Condezo  
**Región AWS:** `us-east-1`  
**Etiquetas obligatorias:** `Proyecto=AP10`, `Alumno=chaparro-medalid`  
**AWS Budget configurado:** Alerta al 80 % y 100 % de **10.00 USD** (`medalid.chaparro@vallegrande.edu.pe`).

---

## 1. Estimación mensual 24/7 (referencia AWS Pricing Calculator)

| Servicio AWS | Configuración utilizada | Costo estimado mensual (24/7) | Costo aprox. sesión de 4 h |
|---|---|---:|---:|
| **Amazon EKS (Control Plane)** | 1 clúster (`$0.10/hora`) | \$73.00 | \$0.40 |
| **Amazon EC2 (Nodos EKS)** | 2 × `t3.small` Linux On-Demand (`$0.0208/h` c/u) + 2 × 20 GB `gp3` | \$33.57 | \$0.19 |
| **NAT Gateway** | 1 NAT Gateway (`$0.045/h`) + tráfico mínimo (< 1 GB) | \$32.85 | \$0.18 |
| **Application Load Balancer** | 1 ALB (`$0.0225/h`) + ~0.5 LCU | \$19.35 | \$0.11 |
| **Amazon RDS PostgreSQL 16** | 1 × `db.t3.micro` Single-AZ (`$0.017/h`) + 20 GB `gp3` | \$14.70 | \$0.08 |
| **AWS Secrets Manager** | 1 secreto (`$0.40/mes`) | \$0.40 | \$0.01 |
| **Amazon ECR** | 3 repositorios (< 1 GB imágenes Alpine ~62 MB c/u) | \$0.10 | \$0.00 |
| **Amazon S3 (Frontend + State)** | Almacenamiento < 5 MB + bloqueo remoto `use_lockfile` | \$0.05 | \$0.00 |
| **Amazon SQS + CloudWatch + SNS** | 2 colas SQS (< 10k req), 3 alarmas estándar, email SNS | \$0.30 | \$0.01 |
| **Total estimado** | **Arquitectura completa Velvet Matcha** | **~\$174.32 / mes** *(~\$5.81 / día)* | **~\$0.98 / sesión (4 h)** |

---

## 2. Registro de sesiones en AWS

| Sesión | Fecha | Hora inicio | Hora destroy | Duración (h) | Consumo estimado sesión (USD) | Recursos destruidos | Actividad realizada |
|---|---|---|---|---:|---:|---:|---|
| 1 | 2026-12-04 | 04:22 | 06:48 | 2.43 h | ~\$0.60 | 44 / 44 (`Destroy complete!`) | Despliegue Terraform completo (VPC, EKS, RDS, ECR, SQS, Secrets Manager, S3, CloudWatch+SNS), pruebas E2E de los 5 casos de uso, CI/CD por commit, carga HPA (98,399 req), prueba PDB `kubectl drain`, capturas, video y `terraform destroy` limpio. |

---

## 3. Verificación de limpieza post-`terraform destroy` (06:48, `us-east-1`)

- [x] **Terraform state (`terraform state list`):** vacío (44 recursos destruidos en 8.67 min)
- [x] **EKS:** 0 clústeres activos (`[]`)
- [x] **EC2 → Load Balancers:** 0 Application Load Balancers (`[]`)
- [x] **EC2 → Volumes (`Proyecto=AP10`):** 0 volúmenes EBS huérfanos (`[]`)
- [x] **VPC → NAT Gateways:** 0 NAT Gateways activos (`[]`) y Elastic IP liberada
- [x] **RDS → Databases & Snapshots:** `velvet-matcha-postgres` eliminada, 0 snapshots residuales (`[]`)
- [x] **SQS / Secrets Manager / ECR / S3 Frontend:** todos eliminados limpiamente por Terraform
