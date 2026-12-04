# Caso de Negocio: Velvet Matcha — Cafetería de Especialidad & Matcha Bar

**Estudiante:** Medalid Chaparro Condezo  
**Correo:** medalid.chaparro@vallegrande.edu.pe  
**Curso:** OAS – Orquestadores y Automatización de Software (S13 · AP10)  

---

## 1. Descripción del problema y usuarios

**Velvet Matcha** es una cafetería boutique de especialidad enfocada en bebidas artesanales de matcha ceremonial, café de especialidad y repostería minimalista. Actualmente, el local gestiona sus pedidos en mostrador de forma manual, lo que genera demoras en horas punta, quiebres de stock inesperados (por ejemplo, cuando se agota el matcha ceremonial o la leche de avena sin que el cliente lo sepa al ordenar) y la pérdida de seguimiento de clientes recurrentes que buscan beneficios de fidelización.

La plataforma web cloud **Velvet Matcha** resuelve estos problemas digitalizando el flujo completo de pedidos, control de disponibilidad y programa de puntos (*Velvet Club*) sobre una arquitectura moderna de microservicios en AWS.

**Usuarios del sistema:**
- **Clientes del Matcha Bar:** Exploran la carta en línea desde su móvil o navegador, personalizan sus bebidas (tipo de leche, hielo, dulzor), realizan pedidos para recojo en barra y acumulan/canjean puntos de fidelidad.
- **Baristas y administradores:** Administran el catálogo y el stock de productos en tiempo real, reciben las órdenes entrantes y actualizan su estado de preparación (`RECIBIDO` → `PREPARANDO` → `LISTO` → `ENTREGADO`).

---

## 2. Casos de uso (end-to-end)

| ID | Caso de uso | Actor | Microservicios involucrados | Flujo principal |
|---|---|---|---|---|
| **CU-01** | Explorar el menú y disponibilidad | Cliente | `menu-service` | El cliente accede a la web en CloudFront, filtra por categoría (*Matcha*, *Café*, *Postres*) y visualiza precios y stock actual desde `GET /api/menu`. |
| **CU-02** | Gestionar catálogo y reponer stock | Barista | `menu-service` | El barista agrega una nueva bebida o repone stock en un ítem agotado mediante `POST /api/menu` o `PATCH /api/menu/:id/stock`. |
| **CU-03** | Realizar orden personalizada y acumular puntos | Cliente | `ordenes-service` → `menu-service` (K8s Service) → **Amazon SQS** → `fidelidad-service` | El cliente envía su pedido a `POST /api/ordenes`. `ordenes-service` consulta el precio y descuenta el stock llamando internamente a `menu-service` por su Service de Kubernetes, persiste la orden en RDS y publica un evento en Amazon SQS. `fidelidad-service` consume el evento de SQS de forma asíncrona y acredita puntos al cliente. |
| **CU-04** | Actualizar estado de preparación de una orden | Barista | `ordenes-service` | El barista consulta la cola de pedidos en `GET /api/ordenes` y avanza el estado (`PREPARANDO`, `LISTO`, `ENTREGADO`) con `PATCH /api/ordenes/:id/estado`. |
| **CU-05** | Consultar puntos y canjear recompensa | Cliente | `fidelidad-service` | El cliente consulta su saldo, nivel (*Seed*, *Ceremonial*, *Grand Matcha*) e historial en `GET /api/fidelidad/:email` y canjea 50 puntos por una bebida de cortesía mediante `POST /api/fidelidad/:email/canjear`. |

---

## 3. Tabla de microservicios

Todos los microservicios comparten una única instancia privada de **Amazon RDS PostgreSQL 16** por control de costos, pero mantienen **aislamiento estricto de datos por esquema** (ningún servicio lee ni escribe las tablas de otro).

| Microservicio | Puerto | Responsabilidad única | Endpoints REST | Esquema / Tablas en RDS | Comunicación |
|---|---|---|---|---|---|
| **`menu-service`** | `3001` | Gestionar el catálogo de bebidas, postres, precios y control de stock | `GET /health`<br>`GET /api/menu`<br>`GET /api/menu/:id`<br>`POST /api/menu`<br>`PATCH /api/menu/:id/stock` | `menu_schema`<br>• `productos` | Expuesto por Ingress (`/api/menu*`) y consumido internamente por `ordenes-service` vía Service `menu-service:3001`. |
| **`ordenes-service`** | `3002` | Registrar órdenes personalizadas, validar precios/stock y gestionar estados de preparación | `GET /health`<br>`GET /api/ordenes`<br>`GET /api/ordenes/:id`<br>`POST /api/ordenes`<br>`PATCH /api/ordenes/:id/estado` | `ordenes_schema`<br>• `ordenes`<br>• `orden_items` | Llama por HTTP REST a `menu-service` vía Service K8s y publica eventos `ORDEN_CREADA` en **Amazon SQS**. |
| **`fidelidad-service`** | `3003` | Administrar cuentas del *Velvet Club*, acumular puntos y procesar canjes de recompensas | `GET /health`<br>`GET /api/fidelidad`<br>`GET /api/fidelidad/:email`<br>`POST /api/fidelidad/:email/canjear` | `fidelidad_schema`<br>• `clientes_puntos`<br>• `movimientos_puntos`<br>• `canjes` | Consume mensajes de **Amazon SQS** en segundo plano (long polling) para acreditar puntos de manera asíncrona e idempotente. |

---

## 4. Tabla de componentes de arquitectura (AWS)

| Componente en el diagrama | Servicio de AWS | Justificación de elección |
|---|---|---|
| Distribución web y punto de entrada único | **Amazon CloudFront + OAC** | Entrega HTTPS global para el frontend estático en S3 y enruta `/api/*` al ALB bajo un único dominio `*.cloudfront.net` sin problemas de CORS. |
| Alojamiento del frontend estático | **Amazon S3 (privado)** | Almacenamiento económico y altamente disponible para HTML/CSS/JS; el acceso público está bloqueado y restringido vía Origin Access Control (OAC). |
| Red aislada en 2 zonas | **Amazon VPC (2 AZs) + IGW + 1 NAT Gateway** | Separa recursos públicos (ALB, NAT) de cargas privadas (nodos EKS, RDS) en `us-east-1a` y `us-east-1b`. Un único NAT Gateway minimiza costos en Free Tier. |
| Balanceador de carga de APIs | **Application Load Balancer (AWS Load Balancer Controller)** | Enruta tráfico HTTP por path (`/api/menu`, `/api/ordenes`, `/api/fidelidad`) hacia los Services de EKS según el recurso `Ingress`. |
| Orquestador de contenedores | **Amazon EKS (2 nodos `t3.small`)** | Ejecuta los 3 microservicios con alta disponibilidad en 2 AZs, `HorizontalPodAutoscaler`, `PodDisruptionBudget` y probes de salud. |
| Registro de imágenes | **Amazon ECR (3 repositorios)** | Almacena de forma privada y versionada las imágenes Docker multi-stage sin root de cada microservicio con escaneo de vulnerabilidades. |
| Base de datos relacional | **Amazon RDS PostgreSQL 16 (`db.t3.micro`, Single-AZ)** | Base gestionada y privada (`Publicly accessible: No`), accesible únicamente desde el Security Group de EKS, con esquemas separados por microservicio. |
| Mensajería asíncrona (bonificación) | **Amazon SQS (+ DLQ)** | Desacopla `ordenes-service` de `fidelidad-service` garantizando que una caída temporal de fidelidad no bloquee la creación de pedidos. |
| Gestión de secretos | **AWS Secrets Manager + External Secrets Operator** | Almacena las credenciales de RDS generadas por Terraform e inyecta secretos en Kubernetes sin exponer contraseñas en Git ni en manifiestos (IRSA en cuenta AWS estándar / `LabRole` en AWS Academy Learner Lab). |
| Monitoreo y alertas | **Amazon CloudWatch + Amazon SNS + AWS Budgets** | Monitorea métricas críticas (CPU de RDS, conexiones RDS, errores 5XX del ALB, presupuesto de 10 USD) enviando notificaciones por correo electrónico. |
| Integración y despliegue continuo | **GitHub Actions** | Construye imágenes Docker, las publica en ECR y despliega automáticamente en EKS (OIDC en cuenta estándar; Secrets temporales en Learner Lab porque `voclabs` restringe `iam:CreateOpenIDConnectProvider`). |
| Estado remoto IaC | **Amazon S3 (versionado y cifrado, `use_lockfile`)** | Centraliza el estado de Terraform (`terraform.tfstate`) con bloqueo nativo S3 para evitar corrupción de estado y mantener Git limpio. |

> **Nota de coherencia (AWS Academy Learner Lab):** El código Terraform contempla el diseño completo con CloudFront + OAC, IRSA y GitHub OIDC (`learner_lab_mode = false`). Al desplegar en AWS Academy Learner Lab (`voclabs`, `learner_lab_mode = true`), los permisos del laboratorio restringen `cloudfront:CreateDistribution`, `iam:CreateRole` e `iam:CreateOpenIDConnectProvider`; por ello, el despliegue real utiliza `LabRole` en EKS/nodos (IMDS `hop_limit = 2`) para ALB Controller, External Secrets Operator y SQS, y sirve el frontend almacenado en el bucket S3 privado a través de un pod Nginx en EKS expuesto bajo el mismo ALB Ingress (`/` y `/api/*`).
