locals {
  microservices = ["menu-service", "ordenes-service", "fidelidad-service"]
}

resource "aws_ecr_repository" "services" {
  for_each             = toset(local.microservices)
  name                 = "${var.project_name}/${each.value}"
  image_tag_mutability = "MUTABLE"
  force_delete         = true

  image_scanning_configuration {
    scan_on_push = true
  }

  tags = {
    Name = "${var.project_name}-${each.value}-ecr"
  }
}

resource "aws_ecr_lifecycle_policy" "services" {
  for_each   = aws_ecr_repository.services
  repository = each.value.name

  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Conservar las ultimas 5 imagenes"
      selection = {
        tagStatus   = "any"
        countType   = "imageCountMoreThan"
        countNumber = 5
      }
      action = {
        type = "expire"
      }
    }]
  })
}

# Bonificación +1 pt: Comunicación asíncrona con Amazon SQS + Dead Letter Queue
resource "aws_sqs_queue" "ordenes_dlq" {
  name                      = "${var.project_name}-ordenes-dlq"
  message_retention_seconds = 1209600
}

resource "aws_sqs_queue" "ordenes" {
  name                       = "${var.project_name}-ordenes-queue"
  visibility_timeout_seconds = 60
  message_retention_seconds  = 345600
  receive_wait_time_seconds  = 20

  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.ordenes_dlq.arn
    maxReceiveCount     = 3
  })
}
