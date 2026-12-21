# Cognito single-user login (WHIT-97) — card 1 of the auth epic.
#
# This adds the identity infrastructure only: a user pool, a public PKCE app
# client and a Hosted UI domain. The Google sign-in provider is set up by hand
# in the Cognito console (ABU-95, see below). The
# API Gateway JWT authorizer that consumes this pool lives in apigateway.tf and
# now guards every app route (cutover done in WHIT-162; the legacy shared-secret
# authorizer was removed in WHIT-173).
#
# SINGLE-USER GATE — IMPORTANT: `allow_admin_create_user_only` below only blocks
# self-service username/password signup. Federated login (Google/Apple) still
# auto-provisions a Cognito user for ANY account that completes the Hosted UI
# flow. The Pre-Sign-Up allowlist Lambda (WHIT-162) rejects non-allowlisted emails.

locals {
  # Single source of truth for the pool's OIDC issuer. The JWT authorizer
  # validates tokens against this and the client (WHIT-160) trusts the exported
  # copy — they MUST stay byte-identical, so build the string once.
  cognito_issuer_url = "https://cognito-idp.${var.aws_region}.amazonaws.com/${aws_cognito_user_pool.pool.id}"
}

resource "aws_cognito_user_pool" "pool" {
  name                     = "${var.project_name}-user-pool"
  username_attributes      = ["email"]
  auto_verified_attributes = ["email"]

  # Single-user: only an admin (you, via console/CLI) creates the one user. No
  # public self-service signup. (Does not gate federated login — see note above.)
  admin_create_user_config {
    allow_admin_create_user_only = true
  }

  password_policy {
    minimum_length    = 12
    require_lowercase = true
    require_uppercase = true
    require_numbers   = true
    require_symbols   = true
  }

  # This pool holds the account's only login — guard against an accidental
  # `terraform destroy` wiping it.
  deletion_protection = "ACTIVE"

  # WHIT-162: single-user allowlist. The Pre-Sign-Up trigger rejects any email not
  # in var.allowed_login_emails, so federated (Google/Apple) sign-up can't
  # provision arbitrary users — the gate that admin-create-only can't provide.
  lambda_config {
    pre_sign_up = aws_lambda_function.auth_presignup.arn
  }
}

# --- Federated identity providers -------------------------------------------
# ABU-95: Google sign-in is managed by hand in the Cognito console (User pool →
# Sign-in → Google), not by Terraform. AWS returns the Google client_secret every
# time Terraform reads the provider, so managing it here put the secret in state.
# The removed blocks make Terraform forget the providers without deleting them.
#
# When editing Google in the console, keep the attribute mapping for both `email`
# and `email_verified`: the Pre-Sign-Up verified-email gate
# (lambda_presignup/handler.py) rejects the login without it.
#
# Apple is off. To turn it on, create it in the console with an `email_verified`
# mapping and add "SignInWithApple" to the app client's provider list below.

removed {
  from = aws_cognito_identity_provider.google
  lifecycle {
    destroy = false
  }
}

removed {
  from = aws_cognito_identity_provider.apple
  lifecycle {
    destroy = false
  }
}

# --- Public PKCE app client --------------------------------------------------
resource "aws_cognito_user_pool_client" "app" {
  name         = "${var.project_name}-app-client"
  user_pool_id = aws_cognito_user_pool.pool.id

  # Public client: no secret, authorization-code flow with PKCE (WHIT-160).
  generate_secret                      = false
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_flows                  = ["code"]
  allowed_oauth_scopes                 = ["openid", "email", "profile"]

  # WHIT-177: native (non-Hosted-UI) auth. USER_SRP_AUTH lets the app's own login
  # form authenticate email/password directly via SRP — the password never leaves
  # the device in the clear — so we can retire the Hosted UI page. REFRESH_TOKEN_AUTH
  # keeps sessions alive. The Hosted UI OAuth flows above are KEPT: federated Google
  # (WHIT-179) still redirects through them. In-place update — the client id is
  # unchanged, so the app's EXPO_PUBLIC_COGNITO_APP_CLIENT_ID and the API Gateway
  # JWT authorizer audience stay valid.
  explicit_auth_flows = ["ALLOW_USER_SRP_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"]

  # WHIT-178: return a generic "incorrect username or password" for a bad login
  # instead of distinguishing UserNotFound from NotAuthorized — so the native login
  # form can't be used to probe which emails are registered. In-place update.
  prevent_user_existence_errors = "ENABLED"

  callback_urls = var.auth_callback_urls
  logout_urls   = var.auth_logout_urls

  # Google is created by hand in the console (ABU-95). Dropping it here removes
  # the Google sign-in button's backend.
  supported_identity_providers = ["COGNITO", "Google"]
}

# --- Hosted UI domain --------------------------------------------------------
# Prefix domain (<prefix>.auth.<region>.amazoncognito.com). No ACM cert / custom
# domain needed — the JWT authorizer keys off the pool's issuer URL, not this
# domain. NOTE: the prefix must be globally unique across ALL AWS accounts; if
# `abundo-auth` is taken, `apply` errors — change var.cognito_domain_prefix.
resource "aws_cognito_user_pool_domain" "hosted_ui" {
  domain       = var.cognito_domain_prefix
  user_pool_id = aws_cognito_user_pool.pool.id
}
