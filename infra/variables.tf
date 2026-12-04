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

variable "node_instance_type" {
  description = "Tipo de instancia EC2 para los nodos EKS (capa gratuita)"
  type        = string
  default     = "t3.small"
}

variable "eks_version" {
  description = "Versión de Kubernetes para Amazon EKS"
  type        = string
  default     = "1.31"
}

variable "create_github_oidc_provider" {
  description = "Poner en false si la cuenta AWS ya tiene el proveedor OIDC de GitHub (ej. creado en AP7)"
  type        = bool
  default     = true
}

variable "alb_dns_name" {
  description = "DNS del ALB creado por Kubernetes Ingress para conectar CloudFront /api/*"
  type        = string
  default     = ""
}

variable "alb_arn_suffix" {
  description = "Sufijo ARN del ALB (app/<nombre>/<id>) para la alarma 5XX de CloudWatch"
  type        = string
  default     = ""
}
