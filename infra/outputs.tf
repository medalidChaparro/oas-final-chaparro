output "aws_account_id" {
  value = data.aws_caller_identity.current.account_id
}

output "learner_lab_mode" {
  value = var.learner_lab_mode
}

output "eks_cluster_name" {
  value = aws_eks_cluster.main.name
}

output "rds_endpoint" {
  value = aws_db_instance.postgres.address
}

output "rds_secret_name" {
  value = aws_secretsmanager_secret.rds.name
}

output "ecr_repository_urls" {
  value = { for k, v in aws_ecr_repository.services : k => v.repository_url }
}

output "sqs_queue_url" {
  value = aws_sqs_queue.ordenes.url
}

output "frontend_s3_bucket" {
  value = var.learner_lab_mode ? aws_cloudformation_stack.frontend_bucket[0].outputs["BucketName"] : aws_s3_bucket.frontend[0].bucket
}

output "cloudfront_domain_name" {
  value = var.learner_lab_mode ? "" : "https://${aws_cloudfront_distribution.main[0].domain_name}"
}

output "cloudfront_distribution_id" {
  value = var.learner_lab_mode ? "" : aws_cloudfront_distribution.main[0].id
}

output "github_actions_role_arn" {
  value = var.learner_lab_mode ? "" : aws_iam_role.github_actions[0].arn
}

output "irsa_external_secrets_role_arn" {
  value = var.learner_lab_mode ? "" : aws_iam_role.external_secrets[0].arn
}

output "irsa_ordenes_sqs_role_arn" {
  value = var.learner_lab_mode ? "" : aws_iam_role.ordenes_sqs[0].arn
}

output "irsa_fidelidad_sqs_role_arn" {
  value = var.learner_lab_mode ? "" : aws_iam_role.fidelidad_sqs[0].arn
}

output "sns_topic_arn" {
  value = aws_sns_topic.alerts.arn
}
