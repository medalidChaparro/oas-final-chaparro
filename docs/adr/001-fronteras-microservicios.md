# ADR-001: División de microservicios y fronteras de dominio

- **Fecha:** 2026-12-04
- **Estado:** Aceptado
- **Autora:** Medalid Chaparro Condezo

## Contexto
La plataforma **Velvet Matcha** necesita soportar consulta/gestión de carta, toma de pedidos personalizados y un programa de puntos de fidelización (*Velvet Club*). Se requiere descomponer el sistema en al menos 3 microservicios con responsabilidad única, despliegue independiente y comunicación controlada dentro de Amazon EKS.

## Opciones evaluadas
1. **Monolito modular en un solo contenedor:** Más simple al inicio, pero incumple el requisito de microservicios independientes, impide escalar solo el catálogo bajo picos de lectura y acopla los despliegues.
2. **Dos microservicios (`catalogo-ordenes` y `fidelidad`):** Menos servicios que gestionar, pero mezcla un dominio de alta lectura (menú) con un dominio transaccional de escritura (órdenes) e incumple el mínimo de 3 servicios.
3. **Tres microservicios por subdominio de negocio (`menu-service`, `ordenes-service`, `fidelidad-service`):** Cada servicio posee un propósito claro, API REST propia, ciclo de despliegue independiente y esquema de datos exclusivo.

## Decisión
Adoptar la **Opción 3**, separando el sistema en:
- **`menu-service`:** Dueño exclusivo del catálogo de bebidas/postres, precios y stock.
- **`ordenes-service`:** Dueño de los pedidos personalizados y su flujo de preparación; consulta y descuenta stock a `menu-service` vía Service interno de Kubernetes.
- **`fidelidad-service`:** Dueño de saldos de puntos, niveles y canjes; reacciona a pedidos completados consumiendo eventos de Amazon SQS.

## Consecuencias
- **Positivas:** Permite escalar horizontalmente `menu-service` con HPA ante picos de consultas sin escalar `fidelidad-service`; los cambios en el menú se despliegan vía CI/CD sin tocar órdenes ni puntos.
- **Negativas:** Introduce llamadas de red entre servicios (latencia adicional y manejo de errores parciales) y requiere 3 repositorios ECR y 3 pipelines/manifiestos.

## Impacto en costo
Mínimo: los 3 servicios son ligeros (Node.js Alpine con `100m` CPU / `128Mi` RAM de request) y caben holgadamente con 2 réplicas cada uno en los 2 nodos `t3.small` del clúster EKS (~0 USD adicionales en cómputo frente a un monolito en el mismo clúster).
