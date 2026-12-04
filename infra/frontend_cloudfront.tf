locals {
  frontend_bucket_name = "${var.project_name}-frontend-chaparro-${data.aws_caller_identity.current.account_id}"
}

# En Learner Lab el SCP bloquea s3:GetBucketObjectLockConfiguration en aws_s3_bucket;
# aws_cloudformation_stack crea el bucket S3 privado 100% desde Terraform sin esa llamada.
resource "aws_cloudformation_stack" "frontend_bucket" {
  count = var.learner_lab_mode ? 1 : 0
  name  = "${var.project_name}-frontend-s3-stack"

  template_body = jsonencode({
    AWSTemplateFormatVersion = "2010-09-09"
    Resources = {
      FrontendBucket = {
        Type = "AWS::S3::Bucket"
        Properties = {
          BucketName = local.frontend_bucket_name
          BucketEncryption = {
            ServerSideEncryptionConfiguration = [{
              ServerSideEncryptionByDefault = {
                SSEAlgorithm = "AES256"
              }
            }]
          }
          PublicAccessBlockConfiguration = {
            BlockPublicAcls       = true
            BlockPublicPolicy     = true
            IgnorePublicAcls      = true
            RestrictPublicBuckets = true
          }
          Tags = [
            { Key = "Proyecto", Value = "AP10" },
            { Key = "Alumno", Value = var.student_tag },
            { Key = "Negocio", Value = "Velvet-Matcha" }
          ]
        }
      }
    }
    Outputs = {
      BucketName = {
        Value = { Ref = "FrontendBucket" }
      }
    }
  })
}

# En cuenta AWS propia (learner_lab_mode = false): S3 nativo + CloudFront OAC
resource "aws_s3_bucket" "frontend" {
  count         = var.learner_lab_mode ? 0 : 1
  bucket        = local.frontend_bucket_name
  force_destroy = true
}

resource "aws_s3_bucket_public_access_block" "frontend" {
  count                   = var.learner_lab_mode ? 0 : 1
  bucket                  = aws_s3_bucket.frontend[0].id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_cloudfront_origin_access_control" "frontend" {
  count                             = var.learner_lab_mode ? 0 : 1
  name                              = "${var.project_name}-s3-oac"
  description                       = "OAC para acceder al bucket S3 privado del frontend Velvet Matcha"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

data "aws_cloudfront_cache_policy" "caching_optimized" {
  count = var.learner_lab_mode ? 0 : 1
  name  = "Managed-CachingOptimized"
}

data "aws_cloudfront_cache_policy" "caching_disabled" {
  count = var.learner_lab_mode ? 0 : 1
  name  = "Managed-CachingDisabled"
}

data "aws_cloudfront_origin_request_policy" "all_viewer" {
  count = var.learner_lab_mode ? 0 : 1
  name  = "Managed-AllViewer"
}

resource "aws_cloudfront_distribution" "main" {
  count               = var.learner_lab_mode ? 0 : 1
  enabled             = true
  is_ipv6_enabled     = true
  comment             = "Velvet Matcha - Frontend S3 (OAC) y API /api/* hacia ALB de EKS"
  default_root_object = "index.html"
  price_class         = "PriceClass_100"

  origin {
    domain_name              = aws_s3_bucket.frontend[0].bucket_regional_domain_name
    origin_id                = "s3-frontend"
    origin_access_control_id = aws_cloudfront_origin_access_control.frontend[0].id
  }

  dynamic "origin" {
    for_each = var.alb_dns_name != "" ? [1] : []
    content {
      domain_name = var.alb_dns_name
      origin_id   = "eks-alb"

      custom_origin_config {
        http_port              = 80
        https_port             = 443
        origin_protocol_policy = "http-only"
        origin_ssl_protocols   = ["TLSv1.2"]
      }
    }
  }

  default_cache_behavior {
    target_origin_id       = "s3-frontend"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD", "OPTIONS"]
    cached_methods         = ["GET", "HEAD"]
    compress               = true
    cache_policy_id        = data.aws_cloudfront_cache_policy.caching_optimized[0].id
  }

  dynamic "ordered_cache_behavior" {
    for_each = var.alb_dns_name != "" ? [1] : []
    content {
      path_pattern             = "/api/*"
      target_origin_id         = "eks-alb"
      viewer_protocol_policy   = "redirect-to-https"
      allowed_methods          = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
      cached_methods           = ["GET", "HEAD"]
      compress                 = true
      cache_policy_id          = data.aws_cloudfront_cache_policy.caching_disabled[0].id
      origin_request_policy_id = data.aws_cloudfront_origin_request_policy.all_viewer[0].id
    }
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = true
  }
}

resource "aws_s3_bucket_policy" "frontend" {
  count  = var.learner_lab_mode ? 0 : 1
  bucket = aws_s3_bucket.frontend[0].id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "AllowCloudFrontServicePrincipalReadOnly"
      Effect    = "Allow"
      Principal = { Service = "cloudfront.amazonaws.com" }
      Action    = "s3:GetObject"
      Resource  = "${aws_s3_bucket.frontend[0].arn}/*"
      Condition = {
        StringEquals = {
          "AWS:SourceArn" = aws_cloudfront_distribution.main[0].arn
        }
      }
    }]
  })
}
