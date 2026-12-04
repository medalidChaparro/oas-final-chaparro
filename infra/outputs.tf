output "aws_account_id" {
  value = data.aws_caller_identity.current.account_id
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
  value = aws_s3_bucket.frontend.bucket
}

output "cloudfront_domain_name" {
  value = "https://${aws_cloudfront_distribution.main.domain_name}"
}

output "cloudfront_distribution_id" {
  value = aws_cloudfront_distribution.main.id
}

output "github_actions_role_arn" {
  value = aws_iam_role.github_actions.arn
}

output "irsa_external_secrets_role_arn" {
  value = aws_iam_role.external_secrets.arn
}

output "irsa_ordenes_sqs_role_arn" {
  value = aws_iam_role.ordenes_sqs.arn
}

output "irsa_fidelidad_sqs_role_arn" {
  value = aws_iam_role.fidelidad_sqs.arn
}

output "sns_topic_arn" {
  value = aws_sns_topic.alerts.arn
}
