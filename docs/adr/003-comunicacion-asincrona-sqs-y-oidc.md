# ADR-003: Comunicación híbrida (REST + Amazon SQS) y despliegue continuo con OIDC

- **Fecha:** 2026-12-04
- **Estado:** Aceptado
- **Autora:** Medalid Chaparro Condezo

## Contexto
En **Velvet Matcha**, al crear una orden ocurren dos interacciones distintas: (a) verificar precio y descontar stock en `menu-service`, lo cual debe ocurrir de inmediato antes de confirmar el pedido al cliente; y (b) sumar puntos en `fidelidad-service`, lo cual puede procesarse en segundo plano sin retrasar al cliente. Adicionalmente, el pipeline de CI/CD en GitHub Actions necesita autenticarse contra AWS (ECR y EKS) de forma segura sin guardar Access Keys estáticas.

## Opciones evaluadas
1. **Todo síncrono por HTTP REST + Access Keys en GitHub Secrets:** Simple de codificar, pero si `fidelidad-service` falla momentáneamente, la creación del pedido también falla; además, las llaves estáticas de IAM presentan mayor riesgo de filtración y rotación manual.
2. **Comunicación híbrida (REST síncrono para `ordenes → menu` y Amazon SQS + DLQ asíncrono para `ordenes → fidelidad`) + GitHub OIDC hacia IAM Role:** Combina consistencia inmediata donde importa y resiliencia desacoplada para eventos secundarios, con credenciales temporales de corta duración en CI/CD.

## Decisión
Adoptar la **Opción 2**:
- `ordenes-service` llama por HTTP REST a `http://menu-service:3001` (Service interno de Kubernetes) para validar y descontar stock.
- Tras guardar la orden en `ordenes_schema`, `ordenes-service` publica un evento JSON `ORDEN_CREADA` en **Amazon SQS** (`velvet-matcha-ordenes-queue`, respaldada por una Dead-Letter Queue tras 3 reintentos).
- `fidelidad-service` ejecuta un consumidor continuo (long polling de 20 s) autenticado mediante **IRSA** y acredita los puntos con idempotencia por `orden_id`.
- El pipeline de **GitHub Actions** usa **OIDC** (`token.actions.githubusercontent.com`) para asumir un rol IAM dedicado restringido exclusivamente al repositorio `medalidChaparro/oas-final-chaparro`, sin ninguna llave estática en Secrets.

## Consecuencias
- **Positivas:** Alta resiliencia (si `fidelidad-service` se reinicia o escala, los mensajes permanecen seguros en SQS y se procesan al volver), cero secretos de AWS almacenados en GitHub, y obtención de la bonificación de mensajería asíncrona.
- **Negativas:** Consistencia eventual en la actualización de puntos (tarda 1–3 segundos tras crear la orden) y configuración adicional de roles IRSA y políticas IAM en Terraform.

## Impacto en costo
Prácticamente **\$0 USD**: Amazon SQS incluye 1 millón de solicitudes gratuitas al mes en la capa gratuita (con long polling de 20 s el volumen de peticiones es mínimo) y AWS IAM OIDC / GitHub Actions en repositorios estándar no generan costo adicional en AWS.
