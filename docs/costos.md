# Registro de Créditos y Estimación de Costos — Velvet Matcha (AP10)

**Estudiante:** Medalid Chaparro Condezo  
**Región AWS:** `us-east-1`  
**Etiquetas obligatorias:** `Proyecto=AP10`, `Alumno=chaparro-medalid`  
**AWS Budget configurado:** Alerta al 80 % y 100 % de **10.00 USD** (`medalid.chaparro@vallegrande.edu.pe`).

---

## 1. Estimación mensual 24/7 (referencia para AWS Pricing Calculator)

| Servicio AWS | Configuración utilizada | Costo estimado mensual (24/7) | Costo aprox. sesión de 4 h |
|---|---|---:|---:|
| **Amazon EKS (Control Plane)** | 1 clúster (`$0.10/hora`) | \$73.00 | \$0.40 |
| **Amazon EC2 (Nodos EKS)** | 2 × `t3.small` Linux On-Demand (`$0.0208/h` c/u) + 2 × 20 GB `gp3` | \$33.57 | \$0.19 |
| **NAT Gateway** | 1 NAT Gateway (`$0.045/h`) + tráfico mínimo (< 1 GB) | \$32.85 | \$0.18 |
| **Application Load Balancer** | 1 ALB (`$0.0225/h`) + ~0.5 LCU | \$19.35 | \$0.11 |
| **Amazon RDS PostgreSQL 16** | 1 × `db.t4g.micro` Single-AZ (`$0.016/h`) + 20 GB `gp3` | \$14.00 | \$0.08 |
| **AWS Secrets Manager** | 1 secreto (`$0.40/mes`) | \$0.40 | \$0.01 |
| **Amazon ECR** | 3 repositorios (< 1 GB imágenes Alpine) | \$0.10 | \$0.00 |
| **Amazon S3 + CloudFront** | Frontend estático (< 5 MB) + estado remoto Terraform | \$0.05 | \$0.00 |
| **Amazon SQS + CloudWatch + SNS** | 2 colas SQS (< 10k req), 3 alarmas estándar, notificaciones email | \$0.30 | \$0.01 |
| **Total estimado** | **Arquitectura completa Velvet Matcha** | **~\$173.62 / mes** *(~\$5.79 / día)* | **~\$0.98 / sesión (4 h)** |

> **Nota:** Recuerda generar la captura oficial en [AWS Pricing Calculator](https://calculator.aws/) con estos mismos valores para adjuntarla en el informe PDF (Fase 6).

---

## 2. Registro de sesiones en AWS (completar en cada despliegue)

| Sesión | Fecha | Hora inicio | Hora destroy | Duración (h) | Créditos inicio (USD) | Créditos fin (USD) | Consumo sesión (USD) | Actividad realizada |
|---|---|---|---|---:|---:|---:|---:|---|
| 1 | 2026-12-04 | _pendiente_ | _pendiente_ | _0.0_ | _pendiente_ | _pendiente_ | _0.00_ | Despliegue Terraform + EKS + CI/CD + pruebas + video + destroy |
| 2 | _opcional_ | — | — | — | — | — | — | Ajustes finales (si aplica) |

---

## 3. Checklist de verificación de limpieza post-`terraform destroy`

Verificar en la consola de AWS (`us-east-1`) que todos estos elementos queden en **0**:
- [ ] **EKS:** 0 clústeres activos
- [ ] **EC2 → Load Balancers:** 0 Application Load Balancers
- [ ] **EC2 → Volumes:** 0 volúmenes EBS huérfanos
- [ ] **VPC → NAT Gateways:** 0 NAT Gateways y 0 Elastic IPs liberadas sin asignar
- [ ] **RDS → Databases & Snapshots:** 0 instancias y 0 snapshots
- [ ] **CloudFront:** 0 distribuciones activas
- [ ] **SQS / Secrets Manager / ECR:** 0 recursos del proyecto `AP10`
