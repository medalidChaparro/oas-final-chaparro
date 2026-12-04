variable "aws_region" {
  description = "Región de AWS para el despliegue"
  type        = string
  default     = "us-east-1"
}

variable "project_name" {
  description = "Prefijo base de recursos"
  type        = string
  default     = "velvet-matcha"
}

variable "student_tag" {
  description = "Etiqueta Alumno exigida por el enunciado"
  type        = string
  default     = "chaparro-medalid"
}

variable "alert_email" {
  description = "Correo para notificaciones de CloudWatch SNS y AWS Budget"
  type        = string
  default     = "medalid.chaparro@vallegrande.edu.pe"
}

variable "github_repo" {
  description = "Repositorio GitHub autorizado vía OIDC (owner/repo)"
  type        = string
  default     = "medalidChaparro/oas-final-chaparro"
}

variable "learner_lab_mode" {
  description = "Activa compatibilidad con AWS Academy Learner Lab (usa LabRole y omite IAM/OIDC/CloudFront bloqueados por voclabs)"
  type        = bool
  default     = true
}

variable "node_instance_type" {
  description = "Tipo de instancia EC2 para los nodos EKS (capa gratuita)"
  type        = string
  default     = "t3.small"
}

variable "rds_instance_class" {
  description = "Clase de instancia RDS PostgreSQL (db.t3.micro o db.t4g.micro)"
  type        = string
  default     = "db.t3.micro"
}

variable "eks_version" {
  description = "Versión de Kubernetes para Amazon EKS"
  type        = string
  default     = "1.31"
}

variable "create_github_oidc_provider" {
  description = "Poner en false si la cuenta AWS ya tiene el proveedor OIDC de GitHub (solo cuando learner_lab_mode=false)"
  type        = bool
  default     = true
}

variable "alb_dns_name" {
  description = "DNS del ALB creado por Kubernetes Ingress para conectar CloudFront /api/* (cuando learner_lab_mode=false)"
  type        = string
  default     = ""
}

variable "alb_arn_suffix" {
  description = "Sufijo ARN del ALB (app/<nombre>/<id>) para la alarma 5XX de CloudWatch"
  type        = string
  default     = ""
}
