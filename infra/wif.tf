# GitHub Actions authenticates with its OIDC token, so no key is stored in
# GitHub. Only workflows in var.github_repository running on refs/heads/main
# get a token: other branches, pull requests (refs/pull/...) and forks (a
# different repository claim) are rejected by the attribute condition.
#
# The condition also admits only the events the deploy workflows use. That
# rejects pull_request_target, which runs on refs/heads/main in this
# repository even when a fork opens the pull request.
#
# Each project trusts only the GitHub environment of the same name (#140):
# the token's environment claim must equal var.environment. A job in the dev
# environment cannot get a token here when this is prod, a job in prod cannot
# get one when this is dev, and a job with no environment (no claim) gets
# none at all.
#
#   dev:  workflow_run (after CI succeeds on main) or workflow_dispatch
#         (Deploy API and Deploy web, #38, #39)
#   prod: workflow_dispatch only ("Deploy to prod", which calls the same
#         workflows; a called workflow's token carries the caller's event)

locals {
  wif_events = {
    dev  = "assertion.event_name in ['workflow_run', 'workflow_dispatch']"
    prod = "assertion.event_name == 'workflow_dispatch'"
  }
}

resource "google_iam_workload_identity_pool" "github" {
  workload_identity_pool_id = "github"
  display_name              = "GitHub Actions"

  depends_on = [google_project_service.this]
}

resource "google_iam_workload_identity_pool_provider" "github" {
  workload_identity_pool_id          = google_iam_workload_identity_pool.github.workload_identity_pool_id
  workload_identity_pool_provider_id = "github-actions"
  display_name                       = "GitHub Actions OIDC"

  attribute_mapping = {
    "google.subject"        = "assertion.sub"
    "attribute.repository"  = "assertion.repository"
    "attribute.ref"         = "assertion.ref"
    "attribute.environment" = "assertion.environment"
  }

  attribute_condition = join(" && ", [
    "assertion.repository == '${var.github_repository}'",
    "assertion.ref == 'refs/heads/main'",
    local.wif_events[var.environment],
    "assertion.environment == '${var.environment}'",
  ])

  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

resource "google_service_account_iam_member" "github_impersonates_deployer" {
  service_account_id = google_service_account.github_deployer.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/attribute.repository/${var.github_repository}"
}
