# ADR-002: Elección de base de datos y aislamiento de datos por microservicio

- **Fecha:** 2026-12-04
- **Estado:** Aceptado
- **Autora:** Medalid Chaparro Condezo

## Contexto
Los 3 microservicios de **Velvet Matcha** manejan datos estructurados y transaccionales (productos con stock, órdenes con ítems relacionados y movimientos de puntos de fidelidad). Por buenas prácticas de microservicios cada servicio debe ser dueño de sus propios datos, pero el presupuesto del plan gratuito de AWS restringe la cantidad de instancias RDS que se pueden mantener activas.

## Opciones evaluadas
1. **Tres instancias RDS separadas (una por microservicio):** Aislamiento físico total, pero triplica el costo de RDS, el consumo de horas de capa gratuita y el tiempo de `terraform apply` / `terraform destroy`.
2. **Amazon DynamoDB (NoSQL) por servicio:** Costo muy bajo bajo demanda, pero el enunciado exige al menos una base relacional en Amazon RDS privada y las consultas agregadas de órdenes/ítems son más naturales en SQL.
3. **Una instancia Amazon RDS PostgreSQL 16 privada (`db.t4g.micro`, Single-AZ) con esquemas independientes por microservicio (`menu_schema`, `ordenes_schema`, `fidelidad_schema`):** Aislamiento lógico estricto sin multiplicar infraestructura.

## Decisión
Adoptar la **Opción 3**: una única instancia privada de **Amazon RDS PostgreSQL 16** (`db.t4g.micro`, 20 GB `gp3`, Single-AZ, `Publicly accessible: No`), ubicada en subredes privadas con Security Group restringido exclusivamente al Security Group del clúster EKS. Cada microservicio inicializa y consulta únicamente su propio esquema (`menu_schema`, `ordenes_schema`, `fidelidad_schema`) y nunca accede directamente a las tablas de otro servicio. Las credenciales se generan en Terraform y se guardan en AWS Secrets Manager.

## Consecuencias
- **Positivas:** Cumple el principio de propiedad de datos por servicio, mantiene la coherencia relacional (llaves foráneas dentro de cada esquema, transacciones ACID al descontar stock o canjear puntos) y simplifica el respaldo y destrucción limpia con Terraform.
- **Negativas:** Existe un punto único de fallo a nivel de instancia (Single-AZ) y los 3 servicios comparten CPU/IOPS de `db.t4g.micro`; en producción real se migraría a Multi-AZ o instancias separadas.

## Impacto en costo
Óptimo para el plan gratuito: `db.t4g.micro` Single-AZ + 20 GB `gp3` cuesta aproximadamente ~\$14–\$16 USD/mes encendido 24/7 (~0.02 USD/hora en sesiones efímeras de 4 horas), evitando triplicar el gasto en bases de datos.
