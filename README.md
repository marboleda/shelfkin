# Shelfkin

Shelfkin is an app that manages a household pantry. The pantry is the list of ingredients that a household has for cooking and baking. The app operates on the web, iOS and Android. All members of a household share one pantry.

## Repository layout

| Path | Contents |
|---|---|
| `api/` | The Go HTTP API. The API operates on Cloud Run |
| `infra/` | The Terraform code for the production GCP and Firebase project (refer to [Infrastructure](#infrastructure)) |
| `app/` | The Expo (React Native) app for web, iOS and Android. The app uses Expo Router. The screens are in `app/src/app/`. Firebase Hosting serves the web build (`firebase.json`, refer to [Deploying the web app](#deploying-the-web-app)) |
| `openapi/` | The API contract, `openapi/openapi.yaml` (OpenAPI 3.0.3). The Go server interface and the app types are generated from this file (refer to [API spec and generated code](#api-spec-and-generated-code)) |
| [`docs/`](docs/) | The product plan, the data model and the backlog |

The SQL migrations are in `api/db/migrations/` (refer to [Local database](#local-database)).

## Local development

This section tells you how to run, change and test Shelfkin on your computer.

1. Install the [requirements](#requirements) and the app dependencies ([Getting started](#getting-started)).
2. Start Postgres and the Auth emulator. Then apply the migrations ([Local database](#local-database)).
3. Start the API ([Running the API](#running-the-api)). Then start the app.
4. Run the [tests](#tests) before you open a pull request.

### Requirements

- Go 1.26+
- Node.js 24+ and npm
- Docker with Compose v2 (for the local database and the Auth emulator)

### Getting started

Install the app dependencies one time:

```sh
npm --prefix app install
```

Start the app with this command. Then push `w` for web, or scan the QR code with Expo Go. To sign in locally, start the API and the Auth emulator first. Refer to [Sign-in and the Auth emulator](app/README.md#sign-in-and-the-auth-emulator).

```sh
npm --prefix app start
```

### Local database

The API uses PostgreSQL 18. This is the newest major version that Cloud SQL for PostgreSQL has. Cloud SQL must use the same major version. On your computer, Postgres operates in Docker from [`compose.yaml`](compose.yaml), with a pinned `postgres:18.x` image. You need Docker with Compose v2. The migrations are in `api/db/migrations/`. A small Go program that uses goose applies them. Thus, you do not need to install goose.

| Command | Result |
|---|---|
| `npm run db:up` | Starts Postgres and the Firebase Auth emulator (refer to [Auth emulator](#auth-emulator)). Waits until the two services are healthy |
| `npm run db:migrate` | Applies all pending migrations. You can run it again safely |
| `npm run db:status` | Lists the migrations and the time when each migration was applied |
| `npm run db:down` | Stops Postgres and the auth emulator. Postgres keeps its data |
| `npm run db:reset` | Stops Postgres and the auth emulator, and deletes the Postgres data. To get a clean database, run `db:up` and `db:migrate` after this command |

Environment variables:

| Variable | Used by | Default |
|---|---|---|
| `SHELFKIN_DB_PORT` | `db:up`, and the local fallbacks below | `5432`. If Postgres already operates on your computer, set a different port (for example, `55432`) |
| `DATABASE_URL` | `db:migrate`, `db:status`, and the API server (refer to [Running the API](#running-the-api)) | For `db:migrate` and `db:status`, the local compose database. The API server has no default and needs this variable |
| `TEST_DATABASE_URL` | Go tests (`api/db/dbtest`) | The local compose database |
| `SHELFKIN_AUTH_PORT` | `db:up` (the host port of the auth emulator), and the local fallback of the Go tests | `9099` |
| `TEST_AUTH_EMULATOR_HOST` | Go tests (`api/internal/auth/authtest`): the auth emulator as `host:port` | `localhost:9099`. The port comes from `SHELFKIN_AUTH_PORT` |

The local compose database is `postgres://shelfkin:shelfkin@localhost:5432/shelfkin?sslmode=disable`. The port comes from `SHELFKIN_DB_PORT`. These credentials are only for local development. No other environment uses them.

To set a variable for one session, use `export SHELFKIN_DB_PORT=55432` in bash, or `$env:SHELFKIN_DB_PORT = "55432"` in PowerShell.

Put new migrations in `api/db/migrations/`. Use the name format `YYYYMMDDHHMMSS_name.sql` (UTC timestamp). Each migration has a `-- +goose Up` section and a `-- +goose Down` section. Your local database can have a newer migration than a migration that you pulled. If this occurs, run `npm run db:reset`.

Go tests that need a database call `dbtest.New(t)` from `api/db/dbtest`. This function creates a database with the name `shelfkin_test_<random>` and applies all migrations. It returns a `pgxpool.Pool`. It drops the database when the test ends. If the test cannot connect to Postgres, the test fails. Thus, run `npm run db:up` before `npm test`. The auth emulator integration tests also fail (they do not skip) when the emulator does not operate.

### Running the API

The API server is `api/main.go`. The server gets its configuration from environment variables:

| Variable | Required | Default | Description |
|---|---|---|---|
| `DATABASE_URL` | Yes | None | The Postgres connection string. Use a URL (`postgres://user:password@host:port/db?sslmode=...`) or `key=value` pairs. If the string has no `connect_timeout`, each new connection stops after 5s |
| `FIREBASE_PROJECT_ID` | Yes | None | The Firebase project. The API accepts ID tokens from this project only. Use `demo-shelfkin` locally (the project of the auth emulator). Use the production project ID in production |
| `FIREBASE_AUTH_EMULATOR_HOST` | No | None | The `host:port` of the Firebase Auth emulator. Use `localhost:9099` locally. When you set this variable, the API accepts the unsigned tokens of the emulator and logs a warning at startup. **Do not set this variable in production** (the #38 deploy must not send it). If you set it, all persons can make a false token for all users |
| `PORT` | No | `8080` | The port that the server listens on, 1 to 65535. Cloud Run sets this variable |
| `LOG_LEVEL` | No | `info` | `debug`, `info`, `warn` or `error` |
| `CORS_ALLOWED_ORIGINS` | No | `http://localhost:8081` (the Expo web dev server) | A comma-separated list of browser origins that can call the API. Each origin is `http(s)://host[:port]`, with no path. For example: `https://shelfkin-5da75.web.app,https://shelfkin-5da75.firebaseapp.com`. This value replaces the default. The server rejects `*` and wildcards |
| `APP_BASE_URL` | No | `http://localhost:8081` (the Expo web dev server) | The base URL of the app. The API uses it to make invite links as `<APP_BASE_URL>/join/<code>`. The value must be an absolute `http` or `https` URL with no query and no fragment. The server ignores a trailing slash. In production, `infra/run.tf` sets it to the Hosting URL |

The server counts an empty variable as unset. If a variable is missing or not valid, the server logs one line with the name of the variable and exits with code 1. The server never logs the database password. The server replaces each occurrence of the password in a log line with `[REDACTED]`. The local password is the same as the user name. Thus, with the local credentials, the server replaces all occurrences of `shelfkin` with `[REDACTED]`.

To run the server with the local compose database and the auth emulator, do these steps from the repository root:

```sh
npm run db:up
npm run db:migrate
```

Then, in bash:

```sh
DATABASE_URL='postgres://shelfkin:shelfkin@localhost:5432/shelfkin?sslmode=disable' \
FIREBASE_PROJECT_ID=demo-shelfkin \
FIREBASE_AUTH_EMULATOR_HOST=localhost:9099 \
go -C api run .
```

Or, in PowerShell:

```powershell
$env:DATABASE_URL = 'postgres://shelfkin:shelfkin@localhost:5432/shelfkin?sslmode=disable'
$env:FIREBASE_PROJECT_ID = 'demo-shelfkin'
$env:FIREBASE_AUTH_EMULATOR_HOST = 'localhost:9099'
go -C api run .
```

If you set `SHELFKIN_DB_PORT`, change `5432`. If you set `SHELFKIN_AUTH_PORT`, change `9099`.

To check the server, run `curl http://localhost:8080/health`. The result is `{"status":"ok"}`. If the database does not reply in 2s, the result is 503 with the code `database_unavailable`. The server starts also when the database is down.

The server writes logs as JSON lines on stdout:

- One `listening` line with the port.
- One `request` line for each request (method, path, status, `duration_ms`).
- One `stopped` line after shutdown.

To stop the server, push Ctrl+C (or send SIGTERM). The server then does these steps:

1. It stops accepting connections.
2. It gives in-flight requests a maximum of 9s to complete.
3. It closes the database pool.
4. It exits with code 0.

#### Authentication

All endpoints, except `GET /health`, need a Firebase ID token in an `Authorization: Bearer <token>` header. If the token is missing, malformed, expired or from a different project, the API returns 401 with the code `unauthorized`.

The first request from a Firebase user creates the Shelfkin user:

- The display name comes from the `name` claim of the token. If there is no `name` claim, it is the part of the email before `@`. If there is no email, it is `Shelfkin user`.
- The time zone is `UTC` at the start.

On subsequent requests, the API copies a changed email from the token. The API never writes over the display name. `GET /me` returns the profile of the caller. `PATCH /me` changes `displayName` and `timezone`.

The Firebase Admin SDK checks the tokens. The SDK keeps the public keys of Google in a cache. The SDK does not check for revoked tokens, because ID tokens expire in one hour or less.

#### Auth emulator

Locally, in tests and in CI, the API uses the [Firebase Auth emulator](https://firebase.google.com/docs/emulator-suite/connect_auth). It never uses a real Firebase project.

- The emulator is the `auth` service in `compose.yaml`. It is `firebase-tools`, pinned to an exact version, in a small Node image. Thus, you do not need Java or a global `firebase-tools`.
- `npm run db:up` starts the emulator together with Postgres. The first run builds the image. This takes about one minute.
- The emulator serves the demo project `demo-shelfkin` on `localhost:9099`, or on the port in `SHELFKIN_AUTH_PORT`. The `demo-` prefix makes sure that the emulator cannot connect to a real project.
- The emulator keeps its users in memory. The users are deleted when the emulator stops.

To create a test user and get an ID token, use this command. The emulator accepts all API keys.

```sh
curl -s -X POST 'http://localhost:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=any' \
  -H 'Content-Type: application/json' \
  -d '{"email":"sam@example.com","password":"password123","displayName":"Sam","returnSecureToken":true}'
```

The `idToken` in the response is valid for one hour. To get a new token for the same user, call `accounts:signInWithPassword` with the same body, without `displayName`. Then, with the API in operation as above, use the token:

```sh
TOKEN='<the idToken>'
curl -s http://localhost:8080/me -H "Authorization: Bearer $TOKEN"
# {"displayName":"Sam","email":"sam@example.com","id":"…","pushEnabled":false,"timezone":"UTC"}
curl -s -X PATCH http://localhost:8080/me -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"timezone":"America/Toronto"}'
```

In PowerShell, use `Invoke-RestMethod`. For example, use `$TOKEN = (Invoke-RestMethod -Method Post -Uri 'http://localhost:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=any' -ContentType 'application/json' -Body '{"email":"sam@example.com","password":"password123","displayName":"Sam","returnSecureToken":true}').idToken`. Then use `Invoke-RestMethod http://localhost:8080/me -Headers @{ Authorization = "Bearer $TOKEN" }`.

The app uses the same emulator in development. To connect the app to the emulator, refer to [Sign-in and the Auth emulator](app/README.md#sign-in-and-the-auth-emulator). That section also tells you how to connect from an Android emulator or a physical device. The emulator does not send password reset emails. It writes each reset link in its log (`docker compose logs auth`). It also lists the link at `http://localhost:9099/emulator/v1/projects/demo-shelfkin/oobCodes`.

Go tests that need an authenticated caller do not need the emulator. Build the server with `authtest.NewVerifier()` (`api/internal/auth/authtest`). Send `authtest.Bearer(v.Issue(auth.Token{UID: "alice", Name: "Alice"}))` as the `Authorization` header. Only the integration tests that check real token verification use the emulator.

#### CORS

The web app and the API have different origins. Thus, the API sends CORS headers:

- A request can have an `Origin` that is in `CORS_ALLOWED_ORIGINS`. For this request, all responses have `Access-Control-Allow-Origin` set to that origin, and `Vary: Origin`. This includes 4xx and 5xx errors, so that the app can read the error body.
- A preflight request (`OPTIONS` with `Access-Control-Request-Method`) from an allowed origin gets 204. The response allows the methods `GET`, `POST`, `PATCH` and `DELETE` and the headers `Authorization` and `Content-Type`. The browser keeps this result for 10 minutes.
- The API also serves requests from other origins, but it sends no CORS headers to them. Thus, the browser does not let the page read the response.
- The API never sends `*`, because requests have a bearer token. The API does not send `Access-Control-Allow-Credentials`, because auth does not use cookies.

Locally, the default allows `npx expo start --web` on `http://localhost:8081`. You can start Expo web on a different port, or open it as `http://127.0.0.1:8081`. If you do this, set `CORS_ALLOWED_ORIGINS` to that origin. This value replaces the default. Thus, if you also need `http://localhost:8081`, put it in the list.

For the production value, refer to [CORS in production](#cors-in-production).

### Expiry notification job

`api/cmd/expiry-job` sends expiry push notifications. It runs one time and then exits. In production, it runs each hour as a Cloud Run job (refer to [Expiry job in production](#expiry-job-in-production)).

Each run does these steps:

1. It finds each user who has `push_enabled` and one or more push tokens, and whose local hour is 9. The local hour comes from `users.timezone`. If the job cannot load the time zone, it uses UTC.
2. For each household of the user, it sends one push. The push lists the items in that household that are not `out` and that expire in 3 days or less. Items that are already expired are included. The job sends the push through the [Expo Push API](https://docs.expo.dev/push-notifications/sending-notifications/).
3. It deletes the `expiry_notifications` rows with an expiry date that is more than 30 days ago.

The job tells each user about each entry one time for each expiry date. The job records this in `expiry_notifications`. Thus, if you run the job two times in the same hour, the second run sends nothing.

The job uses `DATABASE_URL` and `LOG_LEVEL` the same as the API server (refer to [Running the API](#running-the-api)). It also uses these variables:

| Variable | Required | Default | Description |
|---|---|---|---|
| `EXPO_PUSH_URL` | No | `https://exp.host/--/api/v2/push/send` | The push endpoint of Expo. To use a fake server, change this value |
| `EXPO_ACCESS_TOKEN` | No | None | When you set it, the job sends it as a bearer token (the enhanced push security of Expo). The job never logs it |

Flags:

| Flag | Result |
|---|---|
| `--now 2026-10-27T13:00:00Z` | Runs the job as of this time (RFC 3339), not as of now. Use it to test or replay a run. At the end of October, 13:00 UTC is 9:00 in Toronto |
| `--dry-run` | Logs each push that the job would send (user, household, title, body). Logs the number of old rows that the job would delete. Sends nothing and writes nothing |

To try the job with the local compose database, and send nothing, use this command in bash:

```sh
DATABASE_URL='postgres://shelfkin:shelfkin@localhost:5432/shelfkin?sslmode=disable' go -C api run ./cmd/expiry-job --dry-run --now 2026-10-27T13:00:00Z
```

Or, in PowerShell:

```powershell
$env:DATABASE_URL = 'postgres://shelfkin:shelfkin@localhost:5432/shelfkin?sslmode=disable'; go -C api run ./cmd/expiry-job --dry-run --now 2026-10-27T13:00:00Z
```

Without `--dry-run`, the job sends real pushes to the tokens in the database.

The job writes logs as JSON lines on stdout. The logs never contain push tokens. Outside dry runs, the logs also contain no item names. Each run ends with one `expiry job finished` line. This line has these fields:

- `users_processed`
- `pushes_sent`: the number of messages that Expo accepted. This is one message for each household on each device.
- `failures`: the number of users that the job could not process.

If one or more users failed, the process exits with code 1. If not, it exits with code 0.

A failure for one user does not stop the job for the other users. A failure can be a database error, an Expo error after 3 retries of HTTP 429 or 5xx, or a rejection of all tokens. The job does not record the entries of that user. It tries them again at the next 9am of the user.

The job deletes the tokens that Expo reports as `DeviceNotRegistered`.

All database access uses the `shelfkin_app` role through `api/internal/dbtx`, as the user that the job processes. Thus, row-level security applies.

### API spec and generated code

The API contract is in one file, [`openapi/openapi.yaml`](openapi/openapi.yaml). Its `info.description` lists the shared conventions (IDs, timestamps, dates, error format, auth). Generated code:

| Generated file | Source | Generator |
|---|---|---|
| `api/internal/openapi/openapi.gen.go` | `openapi/openapi.yaml` | [oapi-codegen](https://github.com/oapi-codegen/oapi-codegen) v2: models and a strict server interface for `net/http`. `api/oapi-codegen.yaml` is the configuration |
| `app/src/api/schema.ts` | `openapi/openapi.yaml` | [openapi-typescript](https://openapi-ts.dev/): TypeScript types for paths, operations and schemas |
| `api/internal/db/*.go` (package `db`) | The SQL queries in `api/db/queries/`, checked against the schema in `api/db/migrations/` | [sqlc](https://sqlc.dev/): type-safe Go functions that use pgx/v5. `api/sqlc.yaml` is the configuration |

After you change the spec, a query or a migration, generate all the code again from the repository root. Then commit the result:

```sh
npm run generate
```

**Do not edit generated files manually.** Change the spec or the queries and generate the code again.

`npm test` fails in these conditions, and it gives the names of the stale files:

- A generated file is not the same as its source.
- `api/internal/db/` has a file that sqlc does not generate. (`npm run generate` deletes these files.)

The generator versions are pinned. oapi-codegen and sqlc use the `tool` directive in `api/go.mod`. openapi-typescript is an exact devDependency of the app. Thus, you do not need global installs. But you must run `npm --prefix app install` first.

sqlc builds from source with `go tool sqlc` and does not need cgo. Without cgo (the default on Windows), sqlc parses PostgreSQL with a WebAssembly build of the Postgres parser. Thus, sqlc operates on Windows and on Linux.

Put queries in `api/db/queries/*.sql`. Start each query with a sqlc annotation, for example `-- name: Ping :one`. sqlc reads only the `-- +goose Up` sections of the migrations.

### Tests

To run all test suites, use this command from the repository root:

```sh
npm test
```

To run one suite, use one of these commands:

```sh
npm run check:generated  # generated code matches openapi/openapi.yaml
npm run test:codegen     # tests for the generate scripts in scripts/
npm run test:api         # go test ./... in api/
npm run test:app         # Jest in app/
```

## Production

This section tells you how to set up, deploy and operate the Shelfkin environments in GCP and Firebase. You need this section only if you own or maintain a Shelfkin instance.

1. Create the project of each environment and its resources with Terraform ([Infrastructure](#infrastructure)).
2. Create the GitHub environments and copy the Terraform outputs into them ([GitHub environments](#github-environments), [Outputs](#outputs-to-github-actions-and-eas-variables)).
3. Deploy the API and the web app. Dev deploys automatically after each push to `main` that passes CI ([Deploying the API](#deploying-the-api), [Deploying the web app](#deploying-the-web-app)). Prod deploys only when you start "Deploy to prod" and approve it ([Deploying to prod](#deploying-to-prod)).
4. Build and release the mobile apps ([Mobile releases](#mobile-releases)).
5. Operate the hourly expiry job ([Expiry job in production](#expiry-job-in-production)).

### Environments

Shelfkin has two environments, dev and prod. Each environment is a separate GCP and Firebase project. The same Terraform code in `infra/` makes the two projects. The projects share no data, no accounts and no IAM.

| | dev | prod |
|---|---|---|
| GCP and Firebase project | `shelfkin-514420` | The prod project ID. The owner selects it in the [owner rollout](#owner-rollout-140) |
| Hosting site and URL | `shelfkin-5da75`, `https://shelfkin-5da75.web.app` | The prod site ID, `https://<prod site>.web.app` |
| How it is deployed | Automatically, after each push to `main` that passes CI | Manually, with the "Deploy to prod" workflow, after approval in the `prod` GitHub environment ([Deploying to prod](#deploying-to-prod)) |
| Budget (`budget_amount`) | 25 | 50 |
| Who uses it | Development, `preview` builds and peer reviewers | Store builds and real users |
| Data | The existing accounts and pantries | It starts empty. Nothing is copied from dev |
| Expiry job and its alerts | Yes | Yes |

All alerts of the two environments go to `alert_email`. The names of the budget and of the alerts include the environment, for example `shelfkin-514420 monthly (dev)` and `shelfkin-expiry-job (prod): execution failed`.

The commands in this section use these shell variables. Set them for the environment that you work on before you run a command. Each `gcloud` command has `--project "$PROJECT_ID"`, so the command operates only on that environment:

```sh
# dev
ENVIRONMENT=dev  PROJECT_ID=shelfkin-514420  SITE=shelfkin-5da75  REGION=us-central1

# prod
ENVIRONMENT=prod PROJECT_ID=<prod project ID> SITE=<prod site ID> REGION=us-central1
```

Do not use the shell variable name `ENV`. Some shells use it for a startup file.

**Cost.** Prod approximately doubles the fixed monthly cost. Most of the fixed cost is the Cloud SQL `db-f1-micro` instance with backups and point-in-time recovery. Each project has its own instance. Cloud Run scales to zero, so it costs almost nothing when nobody uses it. Each environment has its own budget, filtered to its own project. Set `budget_amount` in the var file of each environment ([Init, plan and apply](#init-plan-and-apply)).

### Infrastructure

The Terraform code in `infra/` defines one GCP and Firebase project. You apply it one time for each environment, with the values of that environment. It contains these resources:

- Cloud SQL for PostgreSQL 18
- Secret Manager
- Artifact Registry
- The `shelfkin-api` Cloud Run service, and the `shelfkin-migrate` and `shelfkin-expiry-job` jobs
- The Cloud Scheduler job that runs the expiry job each hour
- The alerts of the expiry job (Cloud Monitoring)
- Service accounts
- Workload Identity Federation for GitHub Actions
- Firebase (Auth, Hosting, and the web, Android and Apple apps)
- A billing budget

After the one-time bootstrap below, `terraform apply` on an empty project creates all of these resources. Apply from a developer computer. Do not apply from CI.

The names of the resources (service accounts, secrets, the Cloud Run service and jobs, the scheduler job) are the same in the two projects. Each name is unique only in its project.

Fixed values:

| Item | dev | prod |
|---|---|---|
| `environment` | `dev` | `prod` |
| Project ID (`project_id`) | `shelfkin-514420` | The prod project ID ([owner rollout](#owner-rollout-140)) |
| Firebase Hosting site ID (`hosting_site_id`) | `shelfkin-5da75` (served at `https://shelfkin-5da75.web.app`). The ID `shelfkin` was already in use | The prod site ID (served at `https://<prod site>.web.app`) |
| State bucket | `gs://shelfkin-514420-tfstate` | `gs://<prod project ID>-tfstate` |
| Var file | `infra/dev.tfvars` | `infra/prod.tfvars` |
| Terraform data directory (`TF_DATA_DIR`) | `infra/.terraform-dev` | `infra/.terraform-prod` |
| `budget_amount` | 25 | 50 |
| Region (all regional resources) | `us-central1` | `us-central1` |
| iOS bundle identifier and Android package | `com.marboleda.shelfkin` | `com.marboleda.shelfkin` |
| Terraform | 1.14.3 (pinned in `infra/versions.tf`) | 1.14.3 |

The two environments use the same app ID, `com.marboleda.shelfkin` (#141).

A Hosting site ID is globally unique. If the site ID is already in use at the first apply, select a different ID. Then update the var file of the environment and this table.

#### Prerequisites

- A Google account with the Owner role on the project of the environment, or with permission to create a project.
- The Billing Account User role on the billing account (to link it). The Billing Account Costs Manager or Administrator role (to create the budget).
- The [gcloud CLI](https://cloud.google.com/sdk/docs/install) and [Terraform 1.14.3](https://developer.hashicorp.com/terraform/install).
- `bash` and `curl` 7.76 or later on `PATH`, and `gcloud` logged in with `gcloud auth login` (application-default credentials alone are not sufficient).
  - `terraform apply` runs a bash script. This script turns on email enumeration protection with `curl` and `gcloud auth print-access-token` (refer to [Email enumeration protection](#email-enumeration-protection)).
  - The email-privacy `PATCH` uses `curl --fail-with-body`. Older versions of curl reject this option with an "unknown option" error.
  - Current macOS and Linux have the two tools. To check, use `curl --version`. macOS 11 has 7.64, which is too old.
  - On Windows, install [Git for Windows](https://git-scm.com/download/win) and run `terraform` from Git Bash. This makes sure that `bash` is the Git version and not the WSL version, `C:\Windows\System32\bash.exe`. The WSL version cannot find the Windows `gcloud`.
- The Admin role on `marboleda/shelfkin`, to create the GitHub environments and their variables. You do not need repository secrets.

#### One-time bootstrap

Do these steps one time for each environment. The dev project (`shelfkin-514420`) already has them. Terraform does not do these steps, for these reasons:

- The project and its billing link must exist before Terraform can create resources in the project.
- A person must accept the Firebase terms.
- Terraform cannot keep its state in a bucket that it did not create yet.

```sh
PROJECT_ID=<prod project ID>        # the project of the environment that you bootstrap
BILLING_ACCOUNT=XXXXXX-XXXXXX-XXXXXX
REGION=us-central1

gcloud auth login
gcloud auth application-default login

# 1. Create the project (skip if it exists) and link billing
gcloud projects create "$PROJECT_ID"
gcloud billing projects link "$PROJECT_ID" --billing-account="$BILLING_ACCOUNT"
gcloud auth application-default set-quota-project "$PROJECT_ID"

# 2. The state bucket: versioned, uniform bucket-level access, no public access
gcloud storage buckets create "gs://$PROJECT_ID-tfstate" \
  --project="$PROJECT_ID" --location="$REGION" \
  --uniform-bucket-level-access --public-access-prevention
gcloud storage buckets update "gs://$PROJECT_ID-tfstate" --versioning
```

3. Accept the Firebase terms one time with the same Google account. Open the [Firebase console](https://console.firebase.google.com/) and obey the prompt. You do not need to create a project in the console.

#### Init, plan and apply

Each environment has its own var file and its own Terraform data directory:

- The var file (`infra/dev.tfvars` or `infra/prod.tfvars`) holds the real values of the environment, including `environment`. The `*.tfvars` rule in `.gitignore` keeps both files out of Git.
- The data directory (`TF_DATA_DIR=.terraform-dev` or `.terraform-prod`) holds the backend config and the providers. Thus, the dev and prod backends are never initialized in the same directory, and a dev command cannot write to the prod state. `.gitignore` keeps both directories out of Git.

**Do not use `infra/terraform.tfvars`.** Terraform loads `terraform.tfvars` automatically for each plan. If the prod var file does not set a variable, Terraform would use the dev value from `terraform.tfvars` and not show an error. Thus, if you have an `infra/terraform.tfvars` from before #140, do these steps:

1. Rename `infra/terraform.tfvars` to `infra/dev.tfvars`.
2. Add `environment = "dev"` to `infra/dev.tfvars`.
3. Make sure that `infra/terraform.tfvars` does not exist.

To make a var file for a new environment, copy the example. Then fill in the real values:

```sh
cd infra
cp terraform.tfvars.example "$ENVIRONMENT.tfvars"   # dev.tfvars or prod.tfvars
```

Run Terraform from `infra/`. Set `ENVIRONMENT` and `PROJECT_ID` for the same environment (refer to [Environments](#environments)):

```sh
cd infra
TF_DATA_DIR=".terraform-$ENVIRONMENT" terraform init -backend-config="bucket=$PROJECT_ID-tfstate"
TF_DATA_DIR=".terraform-$ENVIRONMENT" terraform plan  -var-file="$ENVIRONMENT.tfvars"
TF_DATA_DIR=".terraform-$ENVIRONMENT" terraform apply -var-file="$ENVIRONMENT.tfvars"
TF_DATA_DIR=".terraform-$ENVIRONMENT" terraform output
```

Each command in this README that runs Terraform for an environment uses the same `TF_DATA_DIR` and `-var-file`. Before you apply, make sure that the plan names the correct project. The budget name in the plan includes the project ID and the environment.

If you initialized dev before #140, the old data directory is `infra/.terraform`. You can delete it after `.terraform-dev` is initialized. The state is in the bucket, not in the data directory.

After an apply, run `terraform plan` again. It must show "No changes". Check this at the first apply after a change to `infra/`, for each environment.

Terraform creates the Cloud Run service and jobs with a public placeholder image. The deploys (#38) replace this image. Terraform ignores image changes. Thus, an apply never rolls back a deploy.

CI runs `terraform fmt -check`, `terraform init -backend=false`, `terraform validate` and `terraform test` (with all providers mocked). These commands need no credentials. You can run the same commands locally from `infra/`.

#### Outputs to GitHub Actions and EAS variables

`terraform output` for an environment shows these values. Copy them into the variables of the GitHub environment with the same name (`dev` or `prod`, refer to [GitHub environments](#github-environments)). Do not copy them into repository variables:

| Output | Variable in the GitHub environment |
|---|---|
| `project_id` | `GCP_PROJECT_ID` (#38) |
| `region` | `GCP_REGION` (#38) |
| `workload_identity_provider` | `GCP_WIF_PROVIDER` (#38) |
| `deployer_service_account` | `GCP_DEPLOYER_SA` (#38) |
| `api_url` | `API_URL` (#38), `EXPO_PUBLIC_API_URL` (#39) |
| `hosting_site_id` | `FIREBASE_HOSTING_SITE` (#39) |
| `firebase_web_config.apiKey` | `EXPO_PUBLIC_FIREBASE_API_KEY` (#39) |
| `firebase_web_config.authDomain` | `EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN` (#39) |
| `firebase_web_config.projectId` | `EXPO_PUBLIC_FIREBASE_PROJECT_ID` (#39) |

The EAS environment variables and the mobile app IDs (`firebase_android_app_id`, `firebase_apple_app_id`) are in [Mobile releases](#mobile-releases) (#141).

`artifact_registry_repository` (the prefix of the image path), `cloudsql_connection_name` and `hosting_url` are for reference only. #38 makes the image names from the project and region variables. The Firebase web API key is not a secret. It is in the web bundle.

Notes for the workflows and the app:

- Workload Identity gives tokens only to `marboleda/shelfkin` workflows on `refs/heads/main`. Each project also requires the `environment` claim of the token to be its own environment (`attribute.environment` in `infra/wif.tf`):
  - dev: the job must run in the `dev` GitHub environment, and the run must start from `workflow_run` or `workflow_dispatch` (Deploy API and Deploy web, #38 and #39).
  - prod: the job must run in the `prod` GitHub environment, and the run must start from `workflow_dispatch` ("Deploy to prod"). A `workflow_run` token cannot get a prod token.
  - Thus, a job in the `dev` environment cannot get a token from the prod project. A job in `prod` cannot get a token from dev. A job with no environment cannot get a token from either project. A deploy workflow with a different trigger, for example `push` or `pull_request_target`, cannot authenticate. If you need a different trigger, change the condition in `infra/wif.tf`.
- The `authDomain` output is the Firebase default, `<project_id>.firebaseapp.com`. This domain is **not** in the authorized domains. The authorized domains are exactly `<hosting_site_id>.web.app`, `<hosting_site_id>.firebaseapp.com` and `localhost`.
  - Decision (#39): the web build uses this default `authDomain` without change (`EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN` = `firebase_web_config.authDomain`).
  - This is satisfactory because the app uses only email and password (`signInWithEmailAndPassword`, `createUserWithEmailAndPassword`, and `sendPasswordResetEmail` with no `continueUrl`). The app has no popup or redirect sign-in. Thus, the site never loads the auth domain as a page.
  - If you add a popup or redirect provider (Google, Apple), examine this decision again. Use `<hosting_site_id>.firebaseapp.com` as `authDomain`, or add the default domain to `authorized_domains` in `infra/firebase.tf`.
- Do not click "Get started" under Hosting in the Firebase console. This can create a default site with the name of the project and add its domains to the authorized domains. If a plan shows a change to `authorized_domains`, the apply puts the list back to its correct value.
- Terraform makes `APP_BASE_URL`, `CORS_ALLOWED_ORIGINS` and the Firebase Auth authorized domains from `hosting_site_id`. Thus, each environment allows only its own Hosting origins, and its invite links use its own site.

#### IAM: Owner and Editor

Each member with `roles/owner` or `roles/editor` must be a human admin (`user:`) or a Google-managed service agent that GCP adds automatically.

- Terraform does not give Owner or Editor to the service accounts that it creates.
- When an API is enabled, GCP can create the Compute Engine default service account (`<project_number>-compute@developer.gserviceaccount.com`). Terraform removes Editor from this account.
- After an apply, `gcloud projects get-iam-policy` still shows `roles/editor` for the **Google APIs Service Agent**, `<project_number>@cloudservices.gserviceaccount.com`. GCP adds this agent to all projects and uses it to run internal Google processes for you. The Google documentation tells you not to remove or change it, because this breaks managed instance groups, autoscaling and other services ([Compute Engine service accounts](https://cloud.google.com/compute/docs/access/service-accounts#google_apis_service_agent), [Service agents](https://cloud.google.com/iam/docs/service-agents)). Thus, Terraform does not change it.

To check after an apply, list the Owner and Editor members. Make sure that each member is a `user:` or a Google-managed agent:

```sh
gcloud projects get-iam-policy "$PROJECT_ID" --flatten=bindings --filter='bindings.role:(roles/owner OR roles/editor)' --format='table(bindings.role, bindings.members)'
```

#### Auth request logs

Identity Platform request logging is on (`monitoring.request_logging` in `infra/firebase.tf`). Thus, Cloud Logging in the project records all Firebase Auth API requests, including failed requests. These logs are the record of sign-in attempts by **disabled accounts**. For these attempts, the app shows "Email or password is incorrect", the same as for an incorrect password. The app itself logs nothing.

**Finding disabled-account attempts.** In [Logs Explorer](https://console.cloud.google.com/logs/query) for the project, run this query:

```
resource.type="identitytoolkit_project"
log_id("identitytoolkit.googleapis.com/requests")
"USER_DISABLED"
```

Then, to find only sign-ins, use the query below. In a real entry, `jsonPayload.methodName` is `google.cloud.identitytoolkit.v1.AuthenticationService.SignInWithPassword` and `jsonPayload.status` is `{code: 3, message: "USER_DISABLED"}` (confirmed in production on #86):

```
resource.type="identitytoolkit_project"
log_id("identitytoolkit.googleapis.com/requests")
jsonPayload.methodName:"SignInWithPassword"
jsonPayload.status.message:"USER_DISABLED"
```

For a disabled account, Firebase returns `USER_DISABLED` for all passwords, correct or incorrect. This occurs also when [email enumeration protection](#email-enumeration-protection) is on. Thus, a person who calls the Auth REST API directly can find out that a disabled account exists. Firebase controls this behavior, not Shelfkin. The app UI does not show this information. It shows "Email or password is incorrect" in the two cases.

**Checking it in an environment.** This check was done on dev (#86). Do it in the project of the environment that you check.

1. In the Firebase console (Authentication > Users) of the project, add a temporary user and disable it.
2. Sign in with this user on the web app of the same environment, `https://$SITE.web.app` (refer to [Deploying the web app](#deploying-the-web-app)). The screen shows "Email or password is incorrect".
3. Make sure that, in a few minutes, the query above shows the entry with the email of the user.
4. Delete the temporary user.

To check without a browser, send the same request that the Firebase JS SDK sends. Use the web API key (`firebase_web_config.apiKey`, refer to [Outputs](#outputs-to-github-actions-and-eas-variables)):

```sh
curl -sS -X POST "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=$WEB_API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"email":"<throwaway email>","password":"<any password>","returnSecureToken":true}'
# "message": "USER_DISABLED"
```

**Cost.** The request logs go to the `_Default` log bucket. This bucket keeps them for 30 days. Cloud Logging gives 50 GiB for each project each month free of charge. After that, it charges for each GiB that it receives. The Auth traffic of Shelfkin is much less than that. But Cloud Logging records all Auth requests: sign-in, sign-up, token refresh and account lookup. If the volume becomes a problem, add an exclusion filter to the `_Default` sink. Make the filter remove successful `identitytoolkit.googleapis.com/requests` entries and keep only the errors.

**PII.** Each entry contains the email address of the user and the IP address of the caller. `jsonPayload.request` contains the email (and `returnSecureToken`), but **no password**. `requestMetadata` contains the IP of the caller (confirmed in production on #86). All persons with `roles/logging.viewer` (or Owner or Editor) on the project can read the entries. Cloud Logging deletes the entries after the 30-day retention. No process exports them to a different location.

#### Email enumeration protection

Email enumeration protection ("improved email privacy") is on. Thus, the sign-in and password reset responses of Firebase do not show if an email has an account:

- An incorrect password and an unknown email both return `auth/invalid-credential`.
- A password reset is successful for unknown emails.
- Sign-up still tells you when an email is already in use (`auth/email-already-in-use`). This is accepted.

The Google provider has no argument for this setting. Thus, `terraform_data.email_privacy` in `infra/firebase.tf` sets it with a `PATCH` to the Identity Toolkit admin API. It does this when Terraform first creates it, or when its project changes. Terraform does **not** read the setting back. Thus, Terraform does not find out if a person turns off the protection in the console. Check the setting after the first apply of each environment, and each time that you are not sure. `PROJECT_ID` is the project of the environment that you check:

```sh
curl -sS -H "Authorization: Bearer $(gcloud auth print-access-token)" \
  -H "x-goog-user-project: $PROJECT_ID" \
  "https://identitytoolkit.googleapis.com/admin/v2/projects/$PROJECT_ID/config" | grep -A2 emailPrivacyConfig
# "emailPrivacyConfig": { "enableImprovedEmailPrivacy": true }
```

If the result shows `false`, or shows no `emailPrivacyConfig`, run the `PATCH` again for that environment, from `infra/`:

```sh
TF_DATA_DIR=".terraform-$ENVIRONMENT" terraform apply -var-file="$ENVIRONMENT.tfvars" -replace='terraform_data.email_privacy[0]'
```

The `email_privacy_patch` variable exists only to make sure that the offline `terraform test` never runs the `PATCH`. Do not set it in `dev.tfvars` or `prod.tfvars`. Keep its default value (`true`).

#### Rotating the database passwords

Terraform generates the passwords of `shelfkin_api` and `shelfkin_migrator`. The passwords are kept only in Secret Manager (`api-database-url`, `migrator-database-url`) and in the Terraform state. Each environment has its own passwords. Rotate them one environment at a time. Run the commands below from `infra/`, with `ENVIRONMENT` and `PROJECT_ID` set for the environment ([Environments](#environments)).

**`shelfkin_api`.** This role has no Cloud SQL user (refer to [Database roles](#database-roles-in-production)). Thus, the apply only replaces the `api-database-url` version. Deploy the API of the same environment **immediately after** the apply:

```sh
TF_DATA_DIR=".terraform-$ENVIRONMENT" terraform apply -var-file="$ENVIRONMENT.tfvars" -replace=random_password.api

# dev:
gh workflow run deploy-api.yml --ref main
# prod: run "Deploy to prod" for the commit that prod runs now (refer to "Deploying to prod"), then approve it
gh workflow run deploy-prod.yml --ref main -f sha=<the commit that prod runs>
```

The prod run also deploys the web app again, from the same commit. This is satisfactory.

The migrate job of that deploy cannot log in with the new URL (`28P01`). Thus, the job does these steps:

1. It sets the new password on `shelfkin_api` (as a SCRAM verifier) and shows `Set a new password for shelfkin_api`.
2. It checks the login and shows `Checked: shelfkin_api can log in`.
3. The workflow then deploys `shelfkin-api`.

Cloud Run reads the `latest` secret versions when an instance starts. Thus, the instances of the new revision use the new password.

**Accepted gap (v1):** rotation causes a short outage.

- Between the apply and the migrate job, new API instances and expiry job runs get the new URL, but the role still has the old password. Thus, they cannot connect.
- Between the `ALTER ROLE` and the new revision, the old instances still have the old password. Thus, they cannot open new connections.

To rotate without an outage, you need two logins that you use alternately. This is not planned.

**Is there a new revision?** Cloud Run creates a revision only when the revision template of the service changes. The deploy changes only the image. The workflow builds the image again on a new runner and deploys it by digest. The build records its creation time in the image config. Thus, the digest (and the template) is usually different from the digest that serves now. Do not rely on this. After the deploy, make sure that the newest revision was created after the rotation:

```sh
gcloud run revisions list --service shelfkin-api --project "$PROJECT_ID" --region "$REGION" --limit 3   # see the CREATED column
```

If no new revision was created, deploy the same image by its tag, not by its digest. The image string changes, so Cloud Run creates a revision. Terraform ignores the image (refer to `infra/run.tf`), so `terraform plan` still shows "No changes". The next usual deploy uses the digest again. `<sha>` is the full SHA of the commit that the environment runs. For dev, this is usually `$(git rev-parse origin/main)`:

```sh
gcloud run deploy shelfkin-api --project "$PROJECT_ID" --region "$REGION" --quiet \
  --image "$REGION-docker.pkg.dev/$PROJECT_ID/shelfkin/api:<sha>"
gcloud run services update-traffic shelfkin-api --project "$PROJECT_ID" --region "$REGION" --to-latest --quiet
```

**`shelfkin_migrator`** is still a Cloud SQL built-in user. Thus, the rotation procedure for it has not changed:

```sh
TF_DATA_DIR=".terraform-$ENVIRONMENT" terraform apply -var-file="$ENVIRONMENT.tfvars" -replace=random_password.migrator
```

This command sets the new password on the Cloud SQL user and replaces the `migrator-database-url` version. `shelfkin-migrate` reads the latest version at each execution. Thus, you do not have to do more steps. Do not run `gcloud sql users set-password` for `shelfkin_migrator`. If you do, the secret will not agree with the password.

#### Destroying

Cloud SQL has deletion protection on. Thus, `terraform destroy` fails until you turn it off. Do these steps for one environment only. Make sure that `ENVIRONMENT` and `PROJECT_ID` name the environment that you want to delete:

1. Set `deletion_protection = false` and `settings.deletion_protection_enabled = false` in `infra/database.tf`. Do not commit this change.
2. Run `TF_DATA_DIR=".terraform-$ENVIRONMENT" terraform apply -var-file="$ENVIRONMENT.tfvars"`.
3. Run `TF_DATA_DIR=".terraform-$ENVIRONMENT" terraform destroy -var-file="$ENVIRONMENT.tfvars"`.

This deletes the database and its backups. After you delete a Workload Identity pool, its ID stays reserved for 30 days. Terraform does not manage the state bucket, the project or its billing link.

### GitHub environments

The deploy workflows read their variables from a GitHub environment, not from repository variables. Each deploy job runs in one GitHub environment, and the Workload Identity provider of each project accepts only its own environment ([Outputs](#outputs-to-github-actions-and-eas-variables)). There are two GitHub environments:

| GitHub environment | Deployment branches | Required reviewers | Used by |
|---|---|---|---|
| `dev` | `main` only | None | Deploy API and Deploy web (automatic and manual dev deploys) |
| `prod` | `main` only | The owner. Keep "Prevent self-review" off, because the owner is the only maintainer and also starts the deploys | Deploy to prod |

To create them in the GitHub UI, do these steps:

1. Go to Settings > Environments > New environment. Type `dev`. Select **Configure environment**.
2. Under **Deployment branches and tags**, select **Selected branches and tags**. Add the branch rule `main`.
3. Select **Save protection rules**.
4. Do steps 1 to 3 again for `prod`. In step 2, also select **Required reviewers** and add the owner. Do not select **Prevent self-review**.

Or create them with `gh api`:

```sh
REPO=marboleda/shelfkin
OWNER_ID="$(gh api users/marboleda --jq .id)"

# dev: main only, no reviewers
gh api --method PUT "repos/$REPO/environments/dev" --input - <<'EOF'
{"deployment_branch_policy": {"protected_branches": false, "custom_branch_policies": true}}
EOF
gh api --method POST "repos/$REPO/environments/dev/deployment-branch-policies" -f name=main -f type=branch

# prod: main only, the owner must approve
gh api --method PUT "repos/$REPO/environments/prod" --input - <<EOF
{"prevent_self_review": false,
 "reviewers": [{"type": "User", "id": $OWNER_ID}],
 "deployment_branch_policy": {"protected_branches": false, "custom_branch_policies": true}}
EOF
gh api --method POST "repos/$REPO/environments/prod/deployment-branch-policies" -f name=main -f type=branch
```

Each GitHub environment has its own copy of these variables, with the same names: `GCP_PROJECT_ID`, `GCP_REGION`, `GCP_WIF_PROVIDER`, `GCP_DEPLOYER_SA`, `API_URL`, `FIREBASE_HOSTING_SITE`, `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_FIREBASE_API_KEY`, `EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN` and `EXPO_PUBLIC_FIREBASE_PROJECT_ID`. The values come from `terraform output` of the same environment ([Outputs](#outputs-to-github-actions-and-eas-variables)). None of them is a secret. Do not add repository secrets.

To set the variables of an environment from its Terraform outputs, run these commands from `infra/`, with `ENVIRONMENT` set ([Environments](#environments)):

```sh
out() { TF_DATA_DIR=".terraform-$ENVIRONMENT" terraform output -raw "$1"; }
web() { TF_DATA_DIR=".terraform-$ENVIRONMENT" terraform output -json firebase_web_config | jq -r ".$1"; }

gh variable set GCP_PROJECT_ID                   --env "$ENVIRONMENT" --body "$(out project_id)"
gh variable set GCP_REGION                       --env "$ENVIRONMENT" --body "$(out region)"
gh variable set GCP_WIF_PROVIDER                 --env "$ENVIRONMENT" --body "$(out workload_identity_provider)"
gh variable set GCP_DEPLOYER_SA                  --env "$ENVIRONMENT" --body "$(out deployer_service_account)"
gh variable set API_URL                          --env "$ENVIRONMENT" --body "$(out api_url)"
gh variable set EXPO_PUBLIC_API_URL              --env "$ENVIRONMENT" --body "$(out api_url)"
gh variable set FIREBASE_HOSTING_SITE            --env "$ENVIRONMENT" --body "$(out hosting_site_id)"
gh variable set EXPO_PUBLIC_FIREBASE_API_KEY     --env "$ENVIRONMENT" --body "$(web apiKey)"
gh variable set EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN --env "$ENVIRONMENT" --body "$(web authDomain)"
gh variable set EXPO_PUBLIC_FIREBASE_PROJECT_ID  --env "$ENVIRONMENT" --body "$(web projectId)"

gh variable list --env "$ENVIRONMENT"
```

**Repository variables.** Before #140, the same variables were repository variables, with the dev values. To copy them into the `dev` environment, use this command:

```sh
for v in GCP_PROJECT_ID GCP_REGION GCP_WIF_PROVIDER GCP_DEPLOYER_SA API_URL FIREBASE_HOSTING_SITE \
  EXPO_PUBLIC_API_URL EXPO_PUBLIC_FIREBASE_API_KEY EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN EXPO_PUBLIC_FIREBASE_PROJECT_ID; do
  gh variable set "$v" --env dev --body "$(gh variable get "$v")"
done
```

After the `dev` environment has its variables and a dev deploy passed, delete the repository variables (`gh variable delete <name>` for each name above). Then a deploy job that does not name its environment fails at "Check the Actions variables". It cannot deploy to dev by accident.

### Deploying the web app

`.github/workflows/deploy-web.yml` builds the Expo web app with `npx expo export --platform web`. It then publishes `app/dist` to the Firebase Hosting site of the environment. Its own triggers always deploy to dev, at `https://shelfkin-5da75.web.app` (and `https://shelfkin-5da75.firebaseapp.com`). "Deploy to prod" uses the same workflow for prod (refer to [Deploying to prod](#deploying-to-prod)). The workflow authenticates with Workload Identity Federation as `github-deployer`, the same as [Deploying the API](#deploying-the-api). It uses no Firebase CI token, key or secret. `firebase-tools` is pinned in the workflow (`FIREBASE_TOOLS_VERSION`).

The Hosting config is in `firebase.json` and `.firebaserc`:

- `app/app.json` sets `web.output` to `single`. The export is one `index.html` and hashed bundles. Expo Router selects the screen in the browser. Hosting rewrites all paths that are not files to `/index.html`. Thus, `/settings`, `/entries/<id>` and `/join/<code>` open directly or on reload. An unknown path shows the "Page not found" screen of the app (Hosting returns 200 for it).
- Hosting never rewrites `/_expo/**`, `/assets/**` and `/.well-known/**`. Thus, a missing bundle or association file is a real 404, not the HTML of the app.
- Hosting serves HTML and all other unhashed files with `Cache-Control: no-cache`. Thus, a reload after a deploy gets the new version. Hashed files under `/_expo/` and `/assets/` get `public, max-age=31536000, immutable`.
- Hosting serves `/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json` as `application/json` from `app/public/.well-known/` (added in #33). `ignore` in `firebase.json` is intentionally empty. The default value would remove dotfiles (`.well-known`) and `node_modules` paths. Expo puts font and image assets under `assets/node_modules/`.
- `firebase.json` deploys the Hosting target `web`. `.firebaserc` maps this target to one site in each project: `shelfkin-5da75` in `shelfkin-514420` (dev), and the prod site in the prod project. The [owner rollout](#owner-rollout-140) adds the prod entry when the prod IDs are known. The step "Check the Hosting target" reads the mapping for `GCP_PROJECT_ID`. If the mapping is missing or different from the `FIREBASE_HOSTING_SITE` variable, the workflow fails before it builds.

#### What triggers a web deploy

- **Automatically**, when the `CI` workflow is successful for a push to `main`. The deploy builds the exact commit that CI tested. A failed CI run, a pull request (also from a fork) or a different branch deploys nothing. The same as for the API, if the commit of a run is no longer the tip of `main`, the run deploys nothing and tells you this in its summary. The newer commit deploys when its CI passes.
- **Manually**: Actions > Deploy web > Run workflow, on `main` (or `gh workflow run deploy-web.yml --ref main`). The run deploys the commit that `main` points to. The workflow refuses other branches.

The two triggers deploy to dev only. The deploy job runs in the `dev` GitHub environment. Only one web deploy for each environment runs at a time (concurrency group `deploy-web-dev` or `deploy-web-prod`). It runs independently of the API deploy.

#### Actions variables

Set these values as variables of the GitHub environment (refer to [GitHub environments](#github-environments)), not as repository variables. The values come from `terraform output` of the same environment (refer to [Outputs to GitHub Actions and EAS variables](#outputs-to-github-actions-and-eas-variables)). None of them is a secret. The Firebase web API key is in the bundle.

| Variable | Value |
|---|---|
| `GCP_PROJECT_ID`, `GCP_WIF_PROVIDER`, `GCP_DEPLOYER_SA` | Shared with the API deploy |
| `FIREBASE_HOSTING_SITE` | `hosting_site_id` (dev: `shelfkin-5da75`) |
| `EXPO_PUBLIC_API_URL` | `api_url`, the Cloud Run URL (the same value as `API_URL`) |
| `EXPO_PUBLIC_FIREBASE_API_KEY` | `firebase_web_config.apiKey` |
| `EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN` | `firebase_web_config.authDomain` |
| `EXPO_PUBLIC_FIREBASE_PROJECT_ID` | `firebase_web_config.projectId` |

If one of these variables is missing or blank, the run fails before the build. Thus, the workflow never publishes a site that shows only the configuration error screen of the app. The build also sets `EXPO_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST` to empty. The build fails if the bundle does not contain the configured values.

#### What a web deploy does

1. The workflow checks the variables and the Hosting target. It checks out the commit. It runs `npm ci` and `npx expo export --platform web` in `app/` with the variables above.
2. The workflow runs `firebase deploy --only hosting:web` with the message `Commit <sha>`. This creates a new release on the live channel.
3. The workflow does smoke checks on `https://<site>.web.app`:
   - `/`, `/settings`, `/entries/abc`, `/join/ABCDEFGH` and `/nope` must return 200 with the HTML of the app and `no-cache`.
   - The entry bundle must be `immutable`.
   - Each association file must be a 404 (with a warning, until #33 adds it) or 200 JSON.

   All other results make the run fail. At that time, the release is already live. If necessary, roll back as given below.
4. After the smoke checks pass, the workflow sets the commit status `deploy/dev-web` (or `deploy/prod-web`) to `success` on the commit, with a link to the run. A failed deploy sets no status. "Deploy to prod" reads these statuses (refer to [Deploying to prod](#deploying-to-prod)).

The run summary shows the environment, the project, the commit SHA, the site and the Hosting release (`sites/<site>/versions/<version>`).

#### Rolling back the web app

Each deploy is a release in the history of the site, with the label `Commit <sha>`. To go back to an earlier release, use one of these procedures. Set `PROJECT_ID` and `SITE` for the environment ([Environments](#environments)). For dev, the site is `shelfkin-5da75` in `shelfkin-514420`:

- Go to Firebase console > the project of the environment > Hosting > the site > Release history. Find the last good release. Then select the three-dot menu > **Rollback**. That version becomes live again immediately.
- Or, from the command line, copy an earlier version to the live channel (you need Firebase Hosting Admin):

  ```sh
  # <version id> is the last part of sites/<site>/versions/<version id> (run summary or release history)
  npx firebase-tools@15.34.2 hosting:clone "$SITE@<version id>" "$SITE:live" --project "$PROJECT_ID"
  ```

- Or revert the change on `main`. For dev, CI then deploys it. For prod, run "Deploy to prod" for the revert commit after it is on dev.

The next deploy to the same environment replaces a rolled-back release. To see the release history, you need Firebase Hosting Viewer (or more) on the project.

#### Production checks after the first web deploy

These checks were done one time on **dev** (`shelfkin-5da75` in `shelfkin-514420`), and the results are on #39. The URLs below are the dev URLs. For prod, the [owner rollout](#owner-rollout-140) does the same checks on `https://<prod site>.web.app`.

Account creation, sign-in, password reset and the route guards use only Firebase Auth. Thus, all checks, except the last two groups, operate before the API is deployed. Until the API is deployed, these conditions apply:

- Screens that load data from the API show load errors. On Settings, these are the name and the Server line.
- The app does not save the name that the user enters at sign-up. The name stays in that browser. The app sends it with PATCH /me the next time that the app starts in that browser after the API is available.

The checks:

- `curl -sI https://shelfkin-5da75.web.app/<path>` for `/`, `/settings`, `/entries/abc` and `/join/ABCDEFGH` gives 200 with `cache-control: no-cache`. A hashed `/_expo/static/js/web/entry-*.js` has `immutable`.
- The summary of the first run shows the commit SHA and the release `sites/shelfkin-5da75/versions/<id>`. Its smoke checks step passed.
- When you are signed out, open `/settings` or `/entries/abc` in a new tab. The app goes to `/sign-in?redirect=…` (the HTML of the app, not a Hosting 404). `/nope` shows "Page not found".
- A new user can sign up and sign in with the Firebase project of the environment.
- When you are signed in, open `/`, `/settings` and `/entries/abc` in a new tab, and reload. Each time, the app shows that screen.
- Send a real password-reset email from the sign-in screen. Its link goes to the default action handler of Firebase on `<project_id>.firebaseapp.com`. Make sure that the link opens, that you can set the new password, and that sign-in operates with the new password. This is important because the project must have no default Hosting site (refer to [Outputs to GitHub Actions and EAS variables](#outputs-to-github-actions-and-eas-variables)).
- The release history shows the `Commit <sha>` message, and a rollback (above) operates correctly.
- After #33 is merged:
  - `curl -sI` on `/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json` shows 200, `content-type: application/json` and no redirect. The body is the committed file.
  - Open `/join/ABCDEFGH` in a new tab, and reload. The invite screen shows. Before #33, "Page not found" shows.
- After the API is deployed:
  - Sign up a new user. Settings shows the name that you entered at sign-up (sent with PATCH /me after sign-up).
  - Settings shows "Server: Connected".
  - The site also operates at `https://shelfkin-5da75.firebaseapp.com`, and Settings shows "Server: Connected" there (CORS allows the two origins).

### Deploying the API

`.github/workflows/deploy-api.yml` builds the API image, runs the migrations on Cloud SQL and deploys `shelfkin-api` to Cloud Run. Its own triggers always deploy to dev (`shelfkin-514420`). "Deploy to prod" uses the same workflow for prod (refer to [Deploying to prod](#deploying-to-prod)). It authenticates with Workload Identity Federation as `github-deployer`. It uses the variables of the GitHub environment (`GCP_PROJECT_ID`, `GCP_REGION`, `GCP_WIF_PROVIDER`, `GCP_DEPLOYER_SA`, `API_URL`, refer to [GitHub environments](#github-environments)). It uses no secrets.

All migrations run as `shelfkin_migrator` through the `shelfkin-migrate` job. Do not run migrations manually as `postgres` or as a different admin user. `shelfkin_migrator` must own all tables and the `SECURITY DEFINER` helpers (#10). These helpers operate correctly only when they run as the owner of `household_members`.

#### What triggers a deploy

- **Automatically**, when the `CI` workflow is successful for a push to `main`. The deploy uses the exact commit that CI tested. A failed CI run, a pull request (also from a fork) or a different branch deploys nothing.
- **Manually**: Actions > Deploy API > Run workflow, on `main` (or `gh workflow run deploy-api.yml --ref main`). The run deploys the commit that `main` points to. The workflow refuses other branches.

The two triggers deploy to dev only. The deploy job runs in the `dev` GitHub environment.

Only one API deploy for each environment runs at a time (concurrency group `deploy-api-dev` or `deploy-api-prod`). A prod deploy never waits for a dev deploy, and a dev deploy never waits for a prod deploy. The workflow never cancels a deploy that runs. Thus, a migration never stops before it is complete. If many commits arrive while a deploy runs, only the newest commit waits.

CI runs can complete in a different sequence. Thus, if the commit of an automatic deploy is no longer the tip of `main`, the deploy does nothing. It builds nothing, does not authenticate to Google and ends without a failure. The run shows a notice and a summary line with the name of the skipped commit. The newer commit deploys when its CI passes.

**If the CI of the newer commit fails**, the older commit also does not deploy. Dev stays on the last deployed revision. To deploy, do one of these steps:

- Repair or revert on `main`. Its CI then deploys as usual.
- Run the workflow manually. Do this only when the latest CI run on `main` is green, because a manual run deploys the tip of `main`, not the older commit.

#### What a deploy does

1. The workflow builds `api/Dockerfile` and pushes it to Artifact Registry as `<region>-docker.pkg.dev/<project>/shelfkin/api:<full commit SHA>`.
2. The workflow sets the `shelfkin-migrate` job to the new image and runs `migrate up` with `--wait`, logged in as `shelfkin_migrator`. After the migrations, the job does these steps:
   - It creates the `shelfkin_api` login if it is missing. Or, it sets the password if the `api-database-url` password does not log in.
   - It grants `shelfkin_app` to `shelfkin_api`.
   - It logs in as `shelfkin_api` one time to check that the API can connect (refer to [Database roles](#database-roles-in-production)).

   When these steps are done, a subsequent run changes nothing. If a step fails, the workflow stops and does **not** deploy the API.
3. The workflow deploys `shelfkin-api` with the new image. Only the image changes. The env vars, secrets, scaling and the startup probe stay as Terraform set them. If the new revision fails its startup probe (`GET /health`), Cloud Run continues to serve the previous revision and the workflow fails. Then the workflow sends traffic to the latest revision. This also cancels an earlier rollback.
4. The workflow does smoke checks. `GET <API_URL>/health` must return 200 with `{"status":"ok"}`. `GET <API_URL>/me` without a token must return 401 in the `Error` format. If one check fails, the workflow fails. At that time, the new revision already serves. If necessary, roll back as given below.
5. The workflow sets the `shelfkin-expiry-job` Cloud Run job to the same image. Only the image changes (refer to [Expiry job in production](#expiry-job-in-production)). If the job does not exist yet, because nobody applied `infra/` after #40, the step only gives a warning. The run summary tells you if the workflow updated the job.
6. The workflow sets the commit status `deploy/dev-api` (or `deploy/prod-api`) to `success` on the commit, with a link to the run. A failed deploy sets no status. "Deploy to prod" reads these statuses (refer to [Deploying to prod](#deploying-to-prod)). The deploy job has `statuses: write` only for this step.

The workflow selects the job and the migrate binary for each execution (`gcloud run jobs execute --args=/usr/local/bin/migrate,up --update-env-vars=API_DB_ROLE=shelfkin_api`). Thus, the job definition stays as Terraform made it, except for its image, which Terraform ignores. `--update-env-vars` adds to the env of the job. Thus, `DATABASE_URL` and `API_DATABASE_URL` stay set. Terraform sets these two variables from the `migrator-database-url` and `api-database-url` secrets.

Terraform sets the same values as the defaults of the job (`args = ["/usr/local/bin/migrate", "up"]` and `API_DB_ROLE=shelfkin_api`, #40). Thus, a bare `gcloud run jobs execute shelfkin-migrate --project "$PROJECT_ID" --region "$REGION" --wait` also runs the migrations and the grant step. It does not start the API server. The workflow continues to send its overrides. Thus, deploys operate correctly before and after that apply. The job intentionally has no `command`. If it had a `command`, the workflow would add its `--args` to it, and the deploy would break.

#### Where to watch it

- The run in GitHub Actions (Actions > Deploy API for dev, Actions > Deploy to prod for prod). Its summary shows the environment, the project, the commit SHA, the image digest and the Cloud Run revision.
- The migration output: Cloud Run > Jobs > `shelfkin-migrate` > Executions, in the project of the environment. Or use `gcloud run jobs executions list --job shelfkin-migrate --project "$PROJECT_ID" --region "$REGION"` and the logs of the execution.
- The service: Cloud Run > `shelfkin-api` > Revisions and Logs. Or use `gcloud run services describe shelfkin-api --project "$PROJECT_ID" --region "$REGION"`.

To see these, you need Viewer, Cloud Run Viewer and Logs Viewer on the project.

#### Rolling back

Send traffic back to the previous revision. Set `PROJECT_ID` for the environment ([Environments](#environments)):

```sh
gcloud run revisions list --service shelfkin-api --project "$PROJECT_ID" --region "$REGION"   # find the last good one
gcloud run services update-traffic shelfkin-api --project "$PROJECT_ID" --region "$REGION" --to-revisions=<revision>=100
```

The next deploy to the same environment sends traffic to its new revision again.

**Migrations go forward only. Nobody rolls them back**, not a deploy and not a person. When you roll back the API, the newer schema stays. Thus, each migration must keep the previous release in operation. First add (new tables, nullable columns or columns with a default). Remove or rename only in a subsequent release, after nothing uses the old shape.

#### Running the migrate job by hand

Always use the job, so that migrations run as `shelfkin_migrator` (refer to above). Do not run migrations manually as `postgres` or as a different admin user. Set `PROJECT_ID` for the environment ([Environments](#environments)):

```sh
# Run the migrations and the grant step (the job's defaults, the same as a deploy runs)
gcloud run jobs execute shelfkin-migrate --project "$PROJECT_ID" --region "$REGION" --wait

# Show every migration and whether it is applied
gcloud run jobs execute shelfkin-migrate --project "$PROJECT_ID" --region "$REGION" --wait --args=/usr/local/bin/migrate,status
```

The output is in the logs of the execution.

#### Database roles in production

The API and the expiry job log in as `shelfkin_api`. This role must be able to do **less** than `shelfkin_app` alone. The reason: `dbtx` runs `SET LOCAL ROLE shelfkin_app`, and SQL in that transaction can run `RESET ROLE`.

`shelfkin_api` is not a Cloud SQL user. Cloud SQL makes all built-in users members of `cloudsqlsuperuser`, granted as `cloudsqladmin`. No role that we have can revoke that membership (#38, #92). Thus, the migrate job creates the role with SQL (`api/cmd/migrate/apilogin.go`). `API_DATABASE_URL` enables this step. Terraform sets this variable from `api-database-url`. After the migrations and before the grant step, the job does these steps:

- If `shelfkin_api` does not exist, `shelfkin_migrator` runs `CREATE ROLE shelfkin_api LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION PASSWORD '<verifier>'`. The job shows `Created login role shelfkin_api`. The new role is a member of no role. `shelfkin_migrator` created the role, so it can change the password of the role later. (Stock Postgres 16+ records this as an `ADMIN` grant of `shelfkin_api` to `shelfkin_migrator` in `pg_auth_members`. Cloud SQL does not show that row, as step 0 on #92 found. The job and the grant step do not read this row and do not depend on it.)
- If the role exists, the job logs in with `API_DATABASE_URL`.
  - If the login is successful, the job shows `shelfkin_api can log in; password unchanged`.
  - If the password is incorrect (`28P01`), the job runs `ALTER ROLE shelfkin_api PASSWORD '<verifier>'` and shows `Set a new password for shelfkin_api`.
  - A different login error makes the job fail. A refused `ALTER ROLE` also makes the job fail. This occurs on a role that `shelfkin_migrator` did not create, for example the old built-in user.

The job never sends the password in SQL, because Cloud SQL logs the text of a failed statement. The job calculates a SCRAM-SHA-256 verifier in Go (`SCRAM-SHA-256$4096:<salt>$<StoredKey>:<ServerKey>`, with a random salt). Postgres stores the verifier without change, the same as the `\password` command of `psql`. The job never shows the password, the URL or the verifier. `API_DB_ROLE` must be the same as the user name in the URL. If it is not, the job stops before it changes anything.

After the grant step passes, the job logs in with `API_DATABASE_URL` again. It checks that `current_user` is `shelfkin_api`, and shows `Checked: shelfkin_api can log in`. Thus, the workflow deploys the API only after the login is known to operate.

The grant step (`api/cmd/migrate/grant.go`) has not changed. `API_DB_ROLE` enables it. After each `migrate up`, the grant step does these steps:

1. It grants `shelfkin_app` to `shelfkin_api` `WITH INHERIT FALSE, SET TRUE`, if no such grant exists yet. Or, it corrects the options of its own grant. Thus, `shelfkin_api` has the privileges of `shelfkin_app` only after `SET ROLE`, and has none after `RESET ROLE`. For this step, `shelfkin_migrator` must have `ADMIN` on `shelfkin_app`. It has this because the #10 migration created the role as that user.
2. It tries to revoke these items:
   - All other grants of `shelfkin_app` to `shelfkin_api` that are not `INHERIT FALSE, SET TRUE` without `ADMIN`.
   - All other role memberships (for example `cloudsqlsuperuser`).
   - The `CREATEDB`, `CREATEROLE`, `BYPASSRLS` and `REPLICATION` attributes.
3. It **makes the migrate job fail** (thus, the workflow does not deploy the API) if one of these conditions is true for `shelfkin_api`:
   - It is `SUPERUSER`, `CREATEDB`, `CREATEROLE`, `BYPASSRLS` or `REPLICATION`.
   - It is a member of a role other than `shelfkin_app`.
   - It has a `shelfkin_app` grant that inherits, does not have `SET`, or has `ADMIN`. Or, it has no correct grant.
   - It owns an object.
   - It has a direct grant on an object.
   - A policy names it.

   The step reads ownership and grants from `pg_shdepend`. This catalog records all owned objects and all ACL entries that name the role, of all types. The types include tables, columns, types and domains (also domains over arrays), functions, schemas, statistics objects, collations, text search objects, operator families, publications, foreign servers, large objects, languages, parameters, default privileges, tablespaces, databases, ... The catalog covers this database, the shared catalogs and all other databases. The only exception is `CONNECT` and `TEMPORARY` on a database, because all logins need them. The error gives the name of each object (with `pg_describe_object`) and the grantor of each membership. It refers you to [Moving `shelfkin_api` off the Cloud SQL built-in user](#moving-shelfkin_api-off-the-cloud-sql-built-in-user) below.

Grants to `PUBLIC` are not grants to `shelfkin_api`. Thus, the step does not examine them. The production check `RESET ROLE; SELECT FROM users;` below finds a table or column that `PUBLIC` can read.

Why per grantor: on Postgres 16 and later, `pg_auth_members` keeps **one row for each grantor**. `GRANT` and `REVOKE` change only the row of the role that runs them. An admin can make a second `GRANT shelfkin_app TO shelfkin_api WITH INHERIT TRUE`. This is a different row, and the `GRANT` of `shelfkin_migrator` does not change it. Thus, the step revokes each row `GRANTED BY` its own grantor, and the check reads all rows again. Postgres lets a role revoke a grant only if the role has the privileges of the grantor. `shelfkin_migrator` is not a superuser on Cloud SQL. Thus, it cannot revoke grants that `postgres` or Cloud SQL made. These grants make the step fail. They do not let it pass.

Do not make this check less strict to get a deploy through.

#### Moving `shelfkin_api` off the Cloud SQL built-in user

**This procedure applies one time, only to dev (`shelfkin-514420`), and it is done (#92).** A new project, for example prod, needs no admin step. The commands below are for dev: set `ENVIRONMENT=dev` and `PROJECT_ID=shelfkin-514420`. Terraform no longer creates a Cloud SQL user for `shelfkin_api`. Thus, the first deploy creates the role with SQL and passes from start to end.

History: Terraform created the production `shelfkin_api` as a Cloud SQL built-in user. Cloud SQL made this user a member of `cloudsqlsuperuser` as `cloudsqladmin`. Not even `postgres` could revoke that membership. Thus, the grant step failed closed (#38). A role that the migrate job creates replaces this user (#92). Nothing in production used `shelfkin_api` yet. Thus, a short time with no `shelfkin_api` login during these steps is accepted. If the expiry job (#40) is already deployed, pause its scheduler until step 5 passes.

To connect as `postgres` (for step 3 and the production checks below):

```sh
# Set a password for the built-in postgres user (only needed once for each environment)
gcloud sql users set-password postgres --instance shelfkin --project "$PROJECT_ID" --prompt-for-password

# Connect through the Cloud SQL Auth Proxy (the instance accepts no direct connections).
# The connection name is <project>:<region>:shelfkin (output cloudsql_connection_name).
cloud-sql-proxy "$PROJECT_ID:$REGION:shelfkin" --port 5433 &
psql "host=127.0.0.1 port=5433 user=postgres dbname=shelfkin"
```

Do these steps in this sequence:

1. **Merge the change.** The automatic deploy that follows will fail at the grant step, as before. This is expected. The job does not have `API_DATABASE_URL` yet, and the old built-in user is still a `cloudsqlsuperuser` member. The workflow does not change the API service.
2. **Apply Terraform from `main`:**

   ```sh
   git checkout main && git pull
   cd infra
   TF_DATA_DIR=.terraform-dev terraform plan  -var-file=dev.tfvars
   TF_DATA_DIR=.terraform-dev terraform apply -var-file=dev.tfvars
   ```

   The plan must show exactly three changes:
   - Terraform **forgets** `google_sql_user.api` from the state. It does not destroy it. The plan says that it "will no longer be managed by Terraform".
   - The new `API_DATABASE_URL` env var on `google_cloud_run_v2_job.migrate`.
   - The new `google_secret_manager_secret_iam_member.migrate_runtime_api_url`.

   The plan must show no change to `google_secret_manager_secret_version.api_database_url`. The password and the secret stay the same. After the apply, the dev `terraform plan` shows "No changes". You must do this step **before** step 3. If you delete the user while it is still in the Terraform state, the next apply creates it again as a built-in user.
3. **Delete the built-in user.** As `postgres`, run the `pg_shdepend` query from [Production checks](#production-checks-after-the-first-deploy) for `shelfkin_api`. The query must return no rows. (Memberships do not prevent the delete. `DROP ROLE` removes them.) Then run:

   ```sh
   gcloud sql users delete shelfkin_api --instance=shelfkin --project="$PROJECT_ID"   # dev only
   ```

   If Cloud SQL refuses the delete because objects depend on the role, revoke or reassign the items that the query lists. Connect as the grantor of each item to do this. To give back an owned object, use `ALTER ... OWNER TO shelfkin_migrator`. Then try again.
4. **Deploy manually:** `gh workflow run deploy-api.yml --ref main`. The log of the migrate job must show `Created login role shelfkin_api`, `Granted shelfkin_app to shelfkin_api (INHERIT FALSE, SET TRUE)` and `Checked: shelfkin_api can log in`. The API then deploys, and the smoke checks pass.
5. **Deploy manually again.** The log shows `shelfkin_api can log in; password unchanged` and `shelfkin_api already has shelfkin_app (INHERIT FALSE, SET TRUE)`. The run passes.

Then do all checks in [Production checks](#production-checks-after-the-first-deploy) on dev and record the results on #38. The membership check passes because the new role never had `cloudsqlsuperuser`. The check itself did not change.

The migrate job can fail at `ALTER ROLE` with an error that names this section. This tells you that `shelfkin_migrator` did not create the role that the job found, and that the password in `api-database-url` does not log in. Usually, the cause is that the built-in user still exists. Do step 3, then deploy again. A grant-step failure that names a `cloudsqlsuperuser` membership has the same cause. Do not make the check less strict. Do not create or change tables as `postgres`.

#### Production checks after the first deploy

Do these checks one time for each environment. They were done on **dev** (#38, #92). For prod, the [owner rollout](#owner-rollout-140) does them. Connect as `postgres` to the instance of the environment through the Cloud SQL Auth Proxy (refer to the section above). Record the results, and the environment, on the deploy issue.

Make sure that all migrations are applied. The logs of the execution must show no `Pending` rows:

```sh
gcloud run jobs execute shelfkin-migrate --project "$PROJECT_ID" --region "$REGION" --wait --args=/usr/local/bin/migrate,status
```

```sql
-- The API connects as shelfkin_api, not shelfkin_migrator: run while the API is serving
SELECT DISTINCT usename FROM pg_stat_activity WHERE datname = 'shelfkin' AND application_name <> 'psql';

-- Only shelfkin_app
SELECT r.rolname FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.roleid
WHERE m.member = 'shelfkin_api'::regrole;

-- Every row (one per grantor): inherit_option f, set_option t, admin_option f
SELECT pg_get_userbyid(m.grantor) AS grantor, m.inherit_option, m.set_option, m.admin_option
FROM pg_auth_members m WHERE m.member = 'shelfkin_api'::regrole;

-- All false
SELECT rolsuper, rolcreatedb, rolcreaterole, rolbypassrls, rolreplication FROM pg_roles WHERE rolname = 'shelfkin_api';

-- No rows: shelfkin_api owns nothing (o), has no direct grants (a) and is named in no policy (r),
-- in this database, in shared catalogs (tablespaces, databases, parameters) or any other database.
-- CONNECT and TEMPORARY on a database are allowed.
SELECT sd.deptype,
       CASE WHEN sd.dbid IN (0, (SELECT oid FROM pg_database WHERE datname = current_database()))
            THEN pg_describe_object(sd.classid, sd.objid, sd.objsubid)
            ELSE 'an object in database ' || (SELECT datname FROM pg_database WHERE oid = sd.dbid) END AS object
FROM pg_shdepend sd
WHERE sd.refclassid = 'pg_authid'::regclass AND sd.refobjid = 'shelfkin_api'::regrole
  AND sd.deptype IN ('o', 'a', 'r')
  AND NOT (sd.deptype = 'a' AND sd.classid = 'pg_database'::regclass AND NOT EXISTS (
    SELECT FROM pg_database d, aclexplode(d.datacl) a
    WHERE d.oid = sd.objid AND a.grantee = sd.refobjid AND a.privilege_type NOT IN ('CONNECT', 'TEMPORARY')));

-- If the query above lists grants: which privilege each one is and who granted it
-- (column grants are in pg_attribute.attacl, not pg_class.relacl)
WITH g AS (
  SELECT 'relation ' || c.oid::regclass AS obj, a.* FROM pg_class c, aclexplode(c.relacl) a
  UNION ALL SELECT 'column ' || c.oid::regclass || '.' || quote_ident(att.attname), a.*
    FROM pg_attribute att JOIN pg_class c ON c.oid = att.attrelid, aclexplode(att.attacl) a
  UNION ALL SELECT 'function ' || p.oid::regprocedure, a.* FROM pg_proc p, aclexplode(p.proacl) a
  UNION ALL SELECT 'schema ' || n.nspname, a.* FROM pg_namespace n, aclexplode(n.nspacl) a
  UNION ALL SELECT 'type ' || t.oid::regtype, a.* FROM pg_type t, aclexplode(t.typacl) a
  UNION ALL SELECT 'large object ' || l.oid, a.* FROM pg_largeobject_metadata l, aclexplode(l.lomacl) a
  UNION ALL SELECT 'language ' || l.lanname, a.* FROM pg_language l, aclexplode(l.lanacl) a
  UNION ALL SELECT 'foreign-data wrapper ' || w.fdwname, a.* FROM pg_foreign_data_wrapper w, aclexplode(w.fdwacl) a
  UNION ALL SELECT 'foreign server ' || s.srvname, a.* FROM pg_foreign_server s, aclexplode(s.srvacl) a
  UNION ALL SELECT 'parameter ' || p.parname, a.* FROM pg_parameter_acl p, aclexplode(p.paracl) a
  UNION ALL SELECT 'tablespace ' || t.spcname, a.* FROM pg_tablespace t, aclexplode(t.spcacl) a
  UNION ALL SELECT 'database ' || d.datname, a.* FROM pg_database d, aclexplode(d.datacl) a
    WHERE a.privilege_type NOT IN ('CONNECT', 'TEMPORARY')
  UNION ALL SELECT 'default privileges (' || d.defaclobjtype::text || ') of ' || pg_get_userbyid(d.defaclrole), a.*
    FROM pg_default_acl d, aclexplode(d.defaclacl) a
)
SELECT obj, privilege_type, pg_get_userbyid(grantor) AS grantor FROM g WHERE grantee = 'shelfkin_api'::regrole;

-- Every table is owned by shelfkin_migrator, none by shelfkin_api (or the owner column of \dt)
SELECT tableowner, count(*) FROM pg_tables WHERE schemaname = 'public' GROUP BY tableowner;

-- Both helpers and household_members owned by shelfkin_migrator
SELECT proname, pg_get_userbyid(proowner) FROM pg_proc WHERE proname LIKE 'app_user_%';
SELECT tableowner FROM pg_tables WHERE tablename = 'household_members';

-- f: no FORCE ROW LEVEL SECURITY
SELECT relforcerowsecurity FROM pg_class WHERE relname = 'household_members';
```

Then connect as `shelfkin_api` (`user=shelfkin_api`). Its password is in the `api-database-url` secret. This secret must name `shelfkin_api`. Each of the statements below must fail with `permission denied` (42501).

Keep the zero-column `SELECT`. It is successful if `shelfkin_api` can read the table or one of its columns, through a direct grant or a grant to `PUBLIC`. Thus, it finds column grants and `GRANT ... TO PUBLIC`, which the grant step does not examine. (`SELECT *` would not find a grant on only some columns.)

```sql
BEGIN; SET LOCAL ROLE shelfkin_app; RESET ROLE; SELECT FROM household_members; ROLLBACK;
BEGIN; SET LOCAL ROLE shelfkin_app; RESET ROLE; SELECT FROM users; ROLLBACK;
```

#### CORS in production

The allowed origins of the API are the two Firebase Hosting origins of the web app (refer to [CORS](#cors) for how the API uses them):

```
CORS_ALLOWED_ORIGINS=https://<hosting_site_id>.web.app,https://<hosting_site_id>.firebaseapp.com
```

For dev, this value is `https://shelfkin-5da75.web.app,https://shelfkin-5da75.firebaseapp.com`. For prod, it is the two origins of the prod site. Terraform sets this value on the `shelfkin-api` Cloud Run service of each project (`infra/run.tf`). Thus, the dev API rejects a browser request from the prod site, and the prod API rejects a request from the dev site. If you add a custom domain later, add it here.

To check, send a preflight request to the API of one environment with the origin of the other environment. The response must have no `access-control-allow-origin` header:

```sh
# The dev API with the prod origin (and the other way round, with the prod API URL and https://shelfkin-5da75.web.app)
curl -sS -o /dev/null -D - -X OPTIONS "<dev api_url>/me" \
  -H 'Origin: https://<prod site>.web.app' -H 'Access-Control-Request-Method: GET' | grep -i '^access-control-allow-origin' || echo "rejected"
```

### Deploying to prod

`.github/workflows/deploy-prod.yml` ("Deploy to prod") deploys one commit to prod. The commit must already be deployed to dev. The workflow builds the API image and the web app again from that commit, in the prod project, with the variables of the `prod` GitHub environment. It copies no image from dev, so the two projects share no IAM. It calls `deploy-api.yml` and `deploy-web.yml` with `workflow_call`. Thus, prod builds, migrates, deploys and does smoke checks in the same way as dev (refer to [What a deploy does](#what-a-deploy-does) and [What a web deploy does](#what-a-web-deploy-does)). The API and the web app deploy in parallel.

The workflow files come from the tip of `main` at the time of the run. The API and app code come from the selected commit.

#### Starting a prod deploy

- **In the GitHub UI**: go to Actions > Deploy to prod > Run workflow. Select the branch `main`. Optionally, type the commit SHA. Then select **Run workflow**.
- **From the command line**:

  ```sh
  # A specific commit (a full SHA, or a short SHA that is unique)
  gh workflow run deploy-prod.yml --ref main -f sha=<sha>

  # The newest commit on main that is deployed to dev
  gh workflow run deploy-prod.yml --ref main
  ```

If the `sha` input is empty, the workflow selects the newest commit on `main` that has the two commit statuses `deploy/dev-api` and `deploy/dev-web` set to `success`.

#### What a prod deploy refuses

The `check` job runs first. It has no Google credentials and no GitHub environment. Thus, it refuses a run before GitHub asks for approval and before anything changes in Google. The job fails with an error that names the commit and the reason, in these conditions:

- The run started from a branch other than `main`.
- The `sha` is not a full or unique short SHA of a commit on `main`.
- The commit does not have the two statuses `deploy/dev-api` and `deploy/dev-web` set to `success` ("not deployed to dev yet").
- The commit is older than (an ancestor of) the commit that was last deployed to prod. The error refers to [Rolling back prod](#rolling-back-prod). You can deploy the same commit again, for example after a failed run.

To find the last prod commit, the job reads the commits on `main` that are newer than the selected commit. If one of them has `deploy/prod-api` or `deploy/prod-web` set to `success`, the job refuses.

This check counts only successful prod deploys. A failed prod run of a newer commit sets no status, also if its migrations ran before the failure. Thus, after such a failure, you can still deploy an older commit to prod. This is safe only because each migration must keep the previous release in operation (refer to the forward-only migrations in [Rolling back](#rolling-back)).

#### Approving a prod deploy

When the `check` job passes, the `api` and `web` jobs start. Each of them first runs its own `check` job. Then its deploy job runs in the `prod` GitHub environment, and GitHub waits for a required reviewer (the owner) before the deploy job starts. The two deploy jobs can start to wait at different times. Do these steps to approve:

1. Open the run (Actions > Deploy to prod > the run). The run shows "Review deployments".
2. In the review dialog, select the `prod` environment.
3. Select **Approve and deploy**.
4. If the run shows a second "Review deployments" request for the other job, do steps 2 and 3 again for that request.

A review can approve the API and the web app together, but only if the two jobs wait at that time. Make sure that the two deploy jobs start before you leave the run.

If you reject the approval, the job does not start, and nothing is deployed. A job that waits for approval fails after 30 days (the GitHub limit). Then nothing is deployed. Each called workflow also checks that only `deploy-prod.yml` on `main` can deploy to prod.

Only one "Deploy to prod" run operates at a time (concurrency group `deploy-prod`). The deploy jobs use the groups `deploy-api-prod` and `deploy-web-prod`. Thus, a prod deploy never waits for a dev deploy and never cancels it. GitHub never cancels a deploy that runs.

#### Commit statuses

Each successful deploy sets a status on the deployed commit. Each status links to its run. The commit page on GitHub shows them.

| Status | Set when |
|---|---|
| `deploy/dev-api` | The API deployed to dev, and its smoke checks passed |
| `deploy/dev-web` | The web app deployed to dev, and its smoke checks passed |
| `deploy/prod-api` | The API deployed to prod, and its smoke checks passed |
| `deploy/prod-web` | The web app deployed to prod, and its smoke checks passed |

A failed deploy sets no status. To see the statuses of a commit, use this command:

```sh
gh api repos/marboleda/shelfkin/commits/<sha>/status --jq '.statuses[] | [.context, .state, .target_url] | @tsv'
```

The summary of each prod deploy job shows the commit, the prod project, the image digest, the Cloud Run revision, the Hosting site and the Hosting release, the same as the dev summaries.

#### Rolling back prod

"Deploy to prod" refuses a commit that is older than the commit in prod. To roll back prod, use the Cloud Run and Hosting rollbacks with the prod project and site:

```sh
PROJECT_ID=<prod project ID> SITE=<prod site ID> REGION=us-central1

# The API: send traffic back to the last good revision
gcloud run revisions list --service shelfkin-api --project "$PROJECT_ID" --region "$REGION"
gcloud run services update-traffic shelfkin-api --project "$PROJECT_ID" --region "$REGION" --to-revisions=<revision>=100

# The web app: copy the last good release to the live channel (or use Release history in the Firebase console)
npx firebase-tools@15.34.2 hosting:clone "$SITE@<version id>" "$SITE:live" --project "$PROJECT_ID"
```

The expiry job keeps the newer image. If the problem is in the expiry job, set it to the image of the good revision:

```sh
IMAGE="$(gcloud run revisions describe <revision> --project "$PROJECT_ID" --region "$REGION" --format='value(spec.containers[0].image)')"
gcloud run jobs update shelfkin-expiry-job --project "$PROJECT_ID" --region "$REGION" --image "$IMAGE" --quiet
```

Migrations are not rolled back (refer to [Rolling back](#rolling-back)). To deploy a fix, merge it to `main`. The merge deploys to dev. Then run "Deploy to prod" for the new commit. The next prod deploy sends traffic to its new revision and releases its web app.

### Mobile releases

[EAS Build](https://docs.expo.dev/build/introduction/) builds and signs the iOS and Android apps in the cloud. [EAS Submit](https://docs.expo.dev/submit/introduction/) uploads them to TestFlight and Google Play internal testing.

- CI builds nothing.
- v1 does not use over-the-air updates (`eas update`).
- Run EAS CLI from `app/` as `npx eas-cli@latest <command>` (refer to [app/AGENTS.md](app/AGENTS.md)).
- The build generates `ios/` and `android/`. Do not commit these directories.

The configuration is in these files:

| File | Contents |
|---|---|
| `app/eas.json` | The `development`, `preview` and `production` build profiles, `appVersionSource: remote`, and the submit profile (Android track `internal`) |
| `app/package.json` | `expo-dev-client`. The `development` profile (`developmentClient: true`) builds it into the app. Without it, `eas build --profile development --non-interactive` stops with "Install expo-dev-client manually". An interactive build offers to install it and leaves `package.json` changed |
| `app/app.json` | The static native config: the name, version `1.0.0`, the bundle identifier and package `com.marboleda.shelfkin`, icons and splash, `ios.config.usesNonExemptEncryption: false`, unlocked orientation (tablets rotate, #23), universal links and app links (#33) and push (`expo-notifications`). `eas init` adds `owner` and `extra.eas.projectId` (refer to [One-time setup](#one-time-setup)) |
| `app/app.config.js` | Build-time values from EAS environment variables: `android.googleServicesFile` from the `GOOGLE_SERVICES_JSON` file variable. On an EAS preview or production build, it also stops the build at the start if a required variable is missing or if the Auth emulator is set. This prevents an app that shows only "App not configured" |

`app/__tests__/mobile-build-config-test.ts` checks all three files. The `app` job of CI also resolves the full native config (`npx expo config --type introspect`).

#### Accounts needed

- An **Expo account** that owns the EAS project. This account runs `eas init`, `eas build`, `eas credentials` and `eas submit`, and manages the EAS environment variables.
- **Apple Developer Program** membership (paid) with the Account Holder or Admin role. EAS needs this to create the bundle ID, the distribution certificate, the provisioning profiles and the APNs key. You also need **App Store Connect** access, and an **App Store Connect API key** (Issuer ID, Key ID, `.p8`) stored in EAS for `eas submit`.
- A **Google Play Console** developer account (one-time fee, identity verified) with the app created for package `com.marboleda.shelfkin`. You also need a **Google Cloud service account** JSON key with release permissions in Play Console, stored in EAS for `eas submit`.
- Access to the **Firebase project** from [Infrastructure](#infrastructure) (#37). You need this to download `google-services.json` and to create the FCM V1 service account key.
- One or more physical **iPhone** and one or more **Android phone**.

EAS manages the credentials. Expo keeps these items on its servers: the iOS distribution certificate, the provisioning profiles and the APNs key, the Android upload keystore, the FCM V1 key and the two store submission keys. `npx eas-cli@latest credentials` shows them. Do not commit them. `app/.gitignore` ignores `google-services.json`, `GoogleService-Info.plist`, `*.p8`, `*.p12`, `*.jks`, `*.keystore`, `*.mobileprovision`, service account keys and `credentials.json`. If you download one of these files to upload it, delete the local copy after the upload.

#### Build profiles

| Profile | Description | Distribution | EAS environment | API and sign-in |
|---|---|---|---|---|
| `development` | The development client (`expo-dev-client`). It loads JavaScript from `npx expo start` on your computer | Internal (install from the build page) | `development` | The local API and Auth emulator, from your `app/.env.local` (refer to [app/README.md](app/README.md#sign-in-and-the-auth-emulator)). Metro puts the `EXPO_PUBLIC_*` values in the bundle when it serves the bundle. Thus, EAS does not store these values |
| `preview` | A release build to test on your phone. Android builds an APK | Internal (install from the build page) | `preview` | The production API and the production Firebase project |
| `production` | The store build. Android builds an AAB. EAS increases the build number at each build | Store (TestFlight, Play internal testing) | `production` | The production API and the production Firebase project |

#### EAS environment variables

Set these variables in the EAS project (expo.dev > the project > Environment variables, or `eas env:set`). The values come from `terraform output` (refer to [Outputs to GitHub Actions and EAS variables](#outputs-to-github-actions-and-eas-variables)). They are the same values that the web deploy uses. The `EXPO_PUBLIC_*` values go into the app bundle and are not secrets. Thus, make them **plain text** or **sensitive**, not **secret**. EAS CLI cannot read secret variables when it resolves the build config on your computer.

| Variable | `development` | `preview` | `production` | Value |
|---|---|---|---|---|
| `EXPO_PUBLIC_API_URL` | Not set | Required | Required | `api_url`, the Cloud Run URL |
| `EXPO_PUBLIC_FIREBASE_API_KEY` | Not set | Required | Required | `firebase_web_config.apiKey` |
| `EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN` | Not set | Required | Required | `firebase_web_config.authDomain` |
| `EXPO_PUBLIC_FIREBASE_PROJECT_ID` | Not set | Required | Required | `firebase_web_config.projectId` |
| `EXPO_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST` | Not set (it goes in `app/.env.local`) | **Do not set** | **Do not set** | |
| `GOOGLE_SERVICES_JSON` (file, secret) | Recommended (push on Android development builds) | Required for Android | Required for Android | The `google-services.json` of the Firebase Android app (`firebase_android_app_id`) |

```sh
cd app
for env in preview production; do
  npx eas-cli@latest env:set --environment "$env" --visibility plaintext \
    --name EXPO_PUBLIC_API_URL --value "$(terraform -chdir=../infra output -raw api_url)"
done
# ...and the same for the three EXPO_PUBLIC_FIREBASE_* values (terraform -chdir=../infra output firebase_web_config)

# google-services.json: download it, upload it as a secret file variable, then delete the local copy
npx firebase-tools@15.34.2 apps:sdkconfig android "$(terraform -chdir=../infra output -raw firebase_android_app_id)" \
  --project "$(terraform -chdir=../infra output -raw project_id)" --out google-services.json
npx eas-cli@latest env:set --type file --visibility secret --name GOOGLE_SERVICES_JSON --value ./google-services.json \
  --environment development --environment preview --environment production
rm google-services.json
```

To check, use `npx eas-cli@latest env:list --environment production` (and `preview`). An Android development build without `GOOGLE_SERVICES_JSON` still builds, but it cannot get a push token. iOS needs no Firebase file. The app signs in with the Firebase JS SDK, and push uses APNs with the key that is stored in EAS.

#### One-time setup

The owner does these steps one time, in this sequence. Record the results on #41.

1. **Link the EAS project.** In `app/`, run `npx eas-cli@latest login`, then `npx eas-cli@latest init`. This command creates the project and writes `owner` and `extra.eas.projectId` into `app/app.json`. If it says that it cannot change a dynamic config, add the two values to `app.json` manually: `"owner": "<expo account>"` next to `"slug"`, and `"extra": { "eas": { "projectId": "<id>" } }`. Commit the change in a PR. The push code (`src/push/device.ts`) needs the project ID to get Expo push tokens.
2. **Environment variables.** Set them as given in the table above.
3. **iOS credentials.**
   1. Run `npx eas-cli@latest credentials -p ios`, profile `production`.
   2. Sign in with the Apple Developer account. Let EAS create the distribution certificate and the provisioning profile for `com.marboleda.shelfkin`.
   3. Under Push Notifications, set up (generate) an APNs key. EAS turns on the Push Notifications capability for the bundle ID from the `aps-environment` entitlement that `expo-notifications` adds.
   4. Add an App Store Connect API key (App Store Connect > Users and Access > Integrations, App Manager role) under "App Store Connect: Manage your API Key", for `eas submit`.
4. **Android credentials.**
   1. Run `npx eas-cli@latest credentials -p android`, profile `production`. Let EAS generate the upload keystore.
   2. Go to Google Service Account > "Manage your Google Service Account Key for Push Notifications (FCM V1)". Upload the key that you created in the Firebase console (Project settings > Service accounts > Generate new private key).
   3. Delete the downloaded key file.
5. **Google Play Console.**
   1. Create the app (package `com.marboleda.shelfkin`) and the internal testing track.
   2. Google needs you to **upload the first AAB manually**. Build it (`npx eas-cli@latest build -p android --profile production`). Download the `.aab` from the build page. Upload it in Testing > Internal testing > Create new release.
   3. **Complete the release**: add release notes, select Next > Save, then roll it out to internal testing. (Play Console can first ask you to complete the setup tasks of the app on the Dashboard.) Until the app has a rolled-out release, Play counts it as a draft app and accepts only draft releases. Then `eas submit -p android` fails with "Only releases with status draft may be created on draft app". The submit profile does not set `releaseStatus`. Thus, it creates `completed` releases and needs this first rollout.
   4. Create a Google Cloud service account with a JSON key. Invite it in Play Console (Users and permissions) with release permissions for the app.
   5. Add the key with `npx eas-cli@latest credentials -p android` > Google Service Account > "Manage your Google Service Account Key for submissions".

   After this step, `eas submit -p android` uploads Android builds and releases them to internal testing.
6. **Record the signing values** for universal links and app links in [the table below](#signing-values-for-universal-links-and-app-links). Replace the placeholders in `app/public/.well-known/` in a PR (#33).

#### Building

From `app/`:

```sh
npx eas-cli@latest build --profile development --platform all   # or --platform ios / android
npx eas-cli@latest build --profile preview --platform all
npx eas-cli@latest build --profile production --platform all
```

The `development` profile needs `expo-dev-client`. This package is already in `app/package.json`. Thus, EAS does not stop to install it, and the build also operates with `--non-interactive`. EAS shows a link to the build page. The build also shows under the project on expo.dev. A preview or production build can fail while it reads the app config, with "This build is missing its configuration". This message lists the EAS variables to correct.

#### Installing preview and development builds on a phone

- **Android:** open the build page on the phone (or scan its QR code) and install the APK. When Android asks, allow installs from the browser.
- **iOS:** internal builds install only on registered devices.
  1. Register each iPhone one time with `npx eas-cli@latest device:create`. This command gives a link. Open the link on the phone to install a profile.
  2. Build again, so that the provisioning profile includes the iPhone.
  3. On iOS 16 and later, turn on Settings > Privacy & Security > Developer Mode.
  4. Open the build page on the iPhone and install.
- **Development build:** after you install it, run `npx expo start` in `app/` on the same network. Open the project from the development client. The Shelfkin app shows the `expo-dev-client` launcher, which lists the dev servers on the network. Or, scan the QR code that `npx expo start` shows. To use the local API and Auth emulator, `app/.env.local` must use the LAN IP of your computer for `EXPO_PUBLIC_API_URL` and for `EXPO_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST` (refer to [app/README.md](app/README.md#sign-in-and-the-auth-emulator)).

#### Submitting to TestFlight and Google Play internal testing

```sh
npx eas-cli@latest submit -p ios --latest       # the latest production build to App Store Connect and TestFlight
npx eas-cli@latest submit -p android --latest   # the latest production AAB to the internal testing track
# or build and submit in one go:
npx eas-cli@latest build --profile production --platform all --auto-submit
```

The first `eas submit -p ios` can create the app in App Store Connect. The build sets `ITSAppUsesNonExemptEncryption` to `false`. Thus, App Store Connect does not ask about export compliance. Processing takes a few minutes. After processing, the build shows in TestFlight.

#### Adding testers

- **TestFlight:** go to App Store Connect > the app > TestFlight > Internal Testing. Create a group. Add persons who are users of the App Store Connect team (all roles). Internal testers need no Beta App Review. They install the TestFlight app and accept the invitation.
- **Google Play internal testing:** go to Play Console > Testing > Internal testing > Testers. Add an email list (a maximum of 100 testers) and copy the opt-in link. Testers open the link with that Google account, accept, and install from Google Play.

#### Versions and build numbers

The version that users see is `version` in `app/app.json` (`1.0.0`). EAS keeps the build numbers (`ios.buildNumber`, `android.versionCode`) (`appVersionSource: remote`). The `production` profile increases them at each build. Thus, they are not in `app.json`. To show them, use `npx eas-cli@latest build:version:get`. A store can already have a higher build number (for example, from a build that you uploaded without EAS). If this occurs, set the number one time with `npx eas-cli@latest build:version:set -p <ios|android>`.

#### Signing values for universal links and app links

The association files of #33 need these values. The values are public and committed. Until they are known, `app/public/.well-known/` contains the `*_PLACEHOLDER_SEE_ISSUE_41` values (refer to [app/README.md](app/README.md#invite-links)).

| Value | Location | Recorded value | Destination |
|---|---|---|---|
| Apple Team ID | developer.apple.com > Account > Membership details (10 characters), or `npx eas-cli@latest credentials -p ios` | Not recorded yet | `apple-app-site-association`: replaces `APPLE_TEAM_ID_PLACEHOLDER_SEE_ISSUE_41` in `appIDs` and `appID` |
| SHA-256 of the Android **upload key** | `npx eas-cli@latest credentials -p android` > the production keystore ("SHA256 Fingerprint") | Not recorded yet | `assetlinks.json`: replaces `UPLOAD_KEY_SHA256_PLACEHOLDER_SEE_ISSUE_41` |
| SHA-256 of the **Google Play app signing key** | Play Console > the app > Test and release > App integrity > App signing ("App signing key certificate", SHA-256) | Not recorded yet | `assetlinks.json`: replaces `PLAY_APP_SIGNING_KEY_SHA256_PLACEHOLDER_SEE_ISSUE_41` |

Fingerprints are upper-case hex pairs with colons between them (`AB:CD:…`, 32 pairs). `__tests__/association-files-test.ts` checks this format. Play signs each build again with the app signing key. Thus, app links fail verification without its fingerprint. iOS reads the association file when you install or update the app. Thus, after the web deploy publishes the new values, install the app again before you check the links.

#### Production checks after the first mobile builds

Do these checks one time and record the results on #41. Then, with the same builds, do the deferred device checks of #33 and #34, and record those results on their issues.

- `npx eas-cli@latest credentials -p ios` shows the APNs key for `com.marboleda.shelfkin`. `-p android` shows the FCM V1 service account key. In the Apple Developer portal, the identifier has Push Notifications enabled.
- A **development** build installs on a phone and loads JavaScript from `npx expo start`. It can sign up and load data with the local API and Auth emulator.
- A **preview** build installs from the build page, and Settings shows "Server: Connected" (#24).
- The **production** iOS build, uploaded with `eas submit`, is in TestFlight for the internal group. A tester installs it on an iPhone, signs up and sees an empty pantry.
- The **production** Android AAB is on the internal testing track. A tester installs it from the opt-in link, signs up and sees an empty pantry.
- TestFlight and Play Console show version 1.0.0 for the two builds. A second production build gets a higher build number.
- App Store Connect accepted the build without orientation or iPad multitasking errors. It did not ask about export compliance.
- The icon, the Android adaptive (and themed) icon, and the splash in light and dark mode are correct on the two phones.
- The three signing values above are recorded, and the association files are updated.

### Expiry job in production

The [expiry notification job](#expiry-notification-job) runs as the Cloud Run job `shelfkin-expiry-job`. The Cloud Scheduler job with the same name starts it at minute 0 of each hour. `infra/expiry.tf` defines the two jobs:

- **The job** runs `/usr/local/bin/expiry-job` from the API image. Terraform sets the container `command`, because the default command of the image is the API server and the image has no `ENTRYPOINT`. The job has 1 task, a 15-minute task timeout and a maximum of 1 retry. Thus, a failed run and its retry both complete in the hour that they started in. The job runs as the `expiry-job-runtime` service account. This account has Cloud SQL Client, and Secret Accessor on `api-database-url` and `expo-access-token` only.
- **Database login**: `DATABASE_URL` comes from `api-database-url`. Thus, the job logs in as `shelfkin_api`, the same as the API. All queries run as `shelfkin_app` through the #10 helper (refer to [Database roles in production](#database-roles-in-production)). The job never gets the URL of the migrator or admin credentials.
- **Image**: each API deploy sets the job to the new image after the smoke checks pass (step 5 of [What a deploy does](#what-a-deploy-does)). Terraform ignores the image. Thus, an apply never rolls it back.
- **Schedule**: `0 * * * *` in `Etc/UTC`. Cloud Scheduler calls the Cloud Run Admin API (`POST https://run.googleapis.com/v2/projects/<project>/locations/<region>/jobs/shelfkin-expiry-job:run`) with an OAuth token for the `scheduler-invoker` service account. This account is Cloud Run Invoker on this job and has no other role. Cloud Run Invoker can start the job, but not with overrides. The scheduler runs in the `scheduler_region` variable. If that variable is unset, it runs in `region`. Set `scheduler_region` only if Cloud Scheduler is not available in `region`. (It is available in `us-central1`.)

#### Running it by hand

Each environment has its own expiry job, schedule and alerts. To run the job with overrides (`--args`), you need Cloud Run Developer or Owner on the project. Run these commands from a computer with `gcloud` logged in. Set `PROJECT_ID` and `REGION=us-central1` for the environment ([Environments](#environments)):

```sh
# A normal run, as the schedule does it
gcloud run jobs execute shelfkin-expiry-job --project "$PROJECT_ID" --region "$REGION" --wait

# A dry run: logs each push that would be sent and what would be deleted; sends and writes nothing
gcloud run jobs execute shelfkin-expiry-job --project "$PROJECT_ID" --region "$REGION" --wait --args=--dry-run

# Replay a missed hour: run as of the start of that hour (UTC)
gcloud run jobs execute shelfkin-expiry-job --project "$PROJECT_ID" --region "$REGION" --wait --args=--now=2026-11-15T13:00:00Z

# Both: see what a replay would send first
gcloud run jobs execute shelfkin-expiry-job --project "$PROJECT_ID" --region "$REGION" --wait --args=--dry-run,--now=2026-11-15T13:00:00Z
```

`--args` replaces the (empty) arguments of the job for that execution only. Thus, the job still runs `/usr/local/bin/expiry-job`. The output is in the logs of the execution (Cloud Run > Jobs > `shelfkin-expiry-job` > Executions, or `gcloud run jobs executions list --job shelfkin-expiry-job --project "$PROJECT_ID" --region "$REGION"`).

#### Missed and repeated runs

- **A retry, or a second run in the same hour, does not send a push two times.** After the job tells a user about an entry, it records the entry in `expiry_notifications` (#22). Thus, a retry of a failed run (or a manual run in the same hour) sends only the items that the first attempt did not send.
- **A run that is more than one hour late skips users.** A run processes the users whose local time is 9:00-9:59 at the time of the run (or at `--now`). Example: the 13:00 UTC run starts at 14:05. The job does not process the users whose 9am hour was 13:00 UTC, and no process tries them again later. They get their next push at their next 9am. That push includes the entries that still expire in 3 days or less. To catch up, replay the missed hour with `--now` set to the start of the hour, as above. The de-duplication makes this safe, also if the job processed part of the hour.

#### Pausing and resuming the schedule

```sh
gcloud scheduler jobs pause  shelfkin-expiry-job --project "$PROJECT_ID" --location "$REGION"
gcloud scheduler jobs resume shelfkin-expiry-job --project "$PROJECT_ID" --location "$REGION"
gcloud scheduler jobs describe shelfkin-expiry-job --project "$PROJECT_ID" --location "$REGION"   # state, lastAttemptTime, status
```

If `scheduler_region` is set, use its value as the location. Terraform ignores the paused state. Thus, an apply does not resume a paused schedule. While the schedule is paused, the "no successful run for 3 hours" alert fires after 3 hours. This is expected. After you resume, replay the hours that you skipped with `--now`, if necessary.

#### Alerts

Cloud Monitoring sends alerts by email to the address in the `alert_email` Terraform variable (a Cloud Monitoring email notification channel, `Shelfkin <environment> alerts (<alert_email>)`). Each project has two alert policies, in Monitoring > Alerting. The name of each policy includes the environment, so the email tells you which environment it is about. The table shows the dev names. In prod, `(dev)` is `(prod)`:

| Policy | Fires when |
|---|---|
| `shelfkin-expiry-job (dev): execution failed` | An execution failed after its retry (`run.googleapis.com/job/completed_execution_count` with `result = failed`). A task that fails one time and is then successful on the retry does not cause an alert. The email usually arrives in about 10 minutes |
| `shelfkin-expiry-job (dev): no successful run for 3 hours` | No execution was successful for 3 hours (no `result = succeeded` data). This alert finds a paused, deleted or broken schedule, a job that cannot start, and repeated failures. Cloud Monitoring examines a metric-absence condition only after the metric has data. Thus, this alert starts to monitor after the first successful execution |

The job exits with code 1 when one or more users failed. Thus, a partial failure (for example, Expo rejects the pushes of one user after its retries) makes the execution fail and also causes an alert. Each email has a link to the policy. The documentation of the policy refers to this section.

To change the address, set `alert_email` in the var file of the environment (`infra/dev.tfvars` or `infra/prod.tfvars`) and apply that environment ([Init, plan and apply](#init-plan-and-apply)).

#### Finding each run's summary

Each run ends with one `expiry job finished` log line. This line has `now`, `dry_run`, `users_processed`, `pushes_sent`, `failures`, `receipts_processed` and `tokens_deleted`. In Logs Explorer (Logging > Logs Explorer), run this query and save it (Save > name it `shelfkin-expiry-job summaries`):

```text
resource.type="cloud_run_job"
resource.labels.job_name="shelfkin-expiry-job"
jsonPayload.msg="expiry job finished"
```

To see only runs with failures, add `jsonPayload.failures>0`. To do the same from the command line, use this command:

```sh
gcloud logging read 'resource.type="cloud_run_job" AND resource.labels.job_name="shelfkin-expiry-job" AND jsonPayload.msg="expiry job finished"' \
  --project "$PROJECT_ID" --freshness=1d --format='table(timestamp, jsonPayload.now, jsonPayload.users_processed, jsonPayload.pushes_sent, jsonPayload.failures)'
```

To see the logs, you need Logs Viewer on the project.

#### Setting `EXPO_ACCESS_TOKEN`

The job needs an Expo access token only if [enhanced push security](https://docs.expo.dev/push-notifications/sending-notifications/#additional-security) is on for the Expo project (#41). If it is not on, keep the secret empty and keep `expo_access_token_enabled` off. The job then sends no token.

Each project has its own `expo-access-token` secret, and each var file has its own `expo_access_token_enabled` flag. The dev and prod apps use the same Expo project. Thus, if enhanced push security is on, the two projects need a token. Use one token for each project, if possible. Then you can revoke one token and not stop the pushes of the other environment. Do the steps below one time for each environment, with `ENVIRONMENT` and `PROJECT_ID` set ([Environments](#environments)).

Terraform creates the Secret Manager secret `expo-access-token`, but it never creates a value. Thus, the token is never in the code or in the Terraform state. The job cannot get a secret that has no version. (The execution would not start.) Thus, the job reads the secret only after the `expo_access_token_enabled` variable is `true`. To turn it on, do these steps:

1. In the Expo account that owns the EAS project, create an access token (expo.dev > Account settings > Access tokens). Turn on enhanced push security for the project only after step 3. If you turn it on before step 3, pushes fail until step 3 is complete.
2. Add the token as a version. This procedure prevents the token from going into your shell history:

   ```sh
   read -rs EXPO_TOKEN   # paste the token, then Enter
   printf '%s' "$EXPO_TOKEN" | gcloud secrets versions add expo-access-token --data-file=- --project "$PROJECT_ID"
   unset EXPO_TOKEN
   ```

3. Set `expo_access_token_enabled = true` in the var file of the environment (`infra/$ENVIRONMENT.tfvars`) and apply that environment. The plan must show only one change: the `EXPO_ACCESS_TOKEN` env var added to `google_cloud_run_v2_job.expiry`.
4. Do a dry run and then a normal run manually (above). Make sure that they are successful.

The job reads the `latest` version when each execution starts. To rotate the token, do these steps:

1. Add a new version (step 2).
2. Check the next run.
3. Disable the old version with `gcloud secrets versions disable <n> --secret expo-access-token --project "$PROJECT_ID"`.

You do not need to deploy again.

#### Owner rollout (#40)

The project owner did these steps one time on **dev** (`shelfkin-514420`), after #40 was merged. The commands are for dev (`ENVIRONMENT=dev`, `PROJECT_ID=shelfkin-514420`). Prod does not need these steps: its first apply creates the expiry job, and the [owner rollout (#140)](#owner-rollout-140) checks it. You need the same account as in [Infrastructure](#infrastructure). (Owner includes Cloud Run Admin, Cloud Scheduler Admin, Monitoring Admin, Secret Manager Admin and IAM admin.) You also need the inbox for `alert_email`. Record the results on #40.

1. **Merge.** The automatic deploy runs as before. Its "Update the expiry job" step gives a warning that `shelfkin-expiry-job` does not exist yet, and skips. The migrate job still gets its overrides. Thus, the deploy passes.
2. **Set `alert_email`** in `infra/dev.tfvars` (before #140, `infra/terraform.tfvars`).
3. **Apply from `main`** immediately after the start of an hour. Then you can complete step 4 before the first scheduled run:

   ```sh
   git checkout main && git pull
   cd infra
   TF_DATA_DIR=.terraform-dev terraform plan  -var-file=dev.tfvars
   TF_DATA_DIR=.terraform-dev terraform apply -var-file=dev.tfvars
   ```

   The plan must show **15 to add, 1 to change, 0 to destroy**:
   - The 2 APIs (`cloudscheduler`, `monitoring`).
   - The `expiry-job-runtime` and `scheduler-invoker` service accounts and their 5 IAM grants (Cloud SQL Client, Secret Accessor on the two secrets, Cloud Run Invoker on the job, and Service Account User on `expiry-job-runtime` for the deployer).
   - The `expo-access-token` secret.
   - The `shelfkin-expiry-job` Cloud Run job and Cloud Scheduler job.
   - The notification channel and 2 alert policies.
   - An in-place update of `google_cloud_run_v2_job.migrate` that adds only `args` and the `API_DB_ROLE` env var.

   Until step 4, the job has the placeholder image. Thus, a scheduled run would fail and send an alert email.
4. **Deploy manually:** `gh workflow run deploy-api.yml --ref main`. The run summary must show `shelfkin-expiry-job image updated: yes`. Then the dev `terraform plan` must show "No changes".
5. **Bare migrate run:** `gcloud run jobs execute shelfkin-migrate --project "$PROJECT_ID" --region "$REGION" --wait` is successful. Its log shows `shelfkin_api can log in; password unchanged` and `shelfkin_api already has shelfkin_app (INHERIT FALSE, SET TRUE)`.
6. **Expo token:** find out if enhanced push security is on for the Expo project. If it is on, obey [Setting `EXPO_ACCESS_TOKEN`](#setting-expo_access_token). If it is not on, keep it off. If it is **already on**, do this immediately after step 4, before the first scheduled hour. Until the token is set, Expo rejects the pushes of each run, and the run fails.
7. **Manual runs:** `gcloud run jobs execute shelfkin-expiry-job --project "$PROJECT_ID" --region "$REGION" --wait` is successful. Its `expiry job finished` line has `failures` 0. With `--args=--dry-run`, the log shows `dry run: would send expiry push` lines (if a user is at 9am) and `dry_run: true`. The device of the test user receives nothing. To make sure that a user is at 9am, use `--args=--dry-run,--now=<an hour when a test user is at 9am>`.
8. **Alert test (one time):** run `gcloud run jobs execute shelfkin-expiry-job --project "$PROJECT_ID" --region "$REGION" --wait --args=--now=bad`. The command fails (the two attempts exit with code 2, as expected). An email from `shelfkin-expiry-job (dev): execution failed` (before #140, `shelfkin-expiry-job: execution failed`) arrives at `alert_email` in about 10 minutes. Write the time sent and the time received on #40. The incident closes automatically after one hour.
9. **After a few hours:**
   - `gcloud run jobs executions list --job shelfkin-expiry-job --project "$PROJECT_ID" --region "$REGION"` shows one execution each hour at minute 0 (and your manual executions).
   - `gcloud scheduler jobs describe shelfkin-expiry-job --project "$PROJECT_ID" --location "$REGION"` shows `state: ENABLED` and a recent `lastAttemptTime` with no error `status`.
   - The Cloud Scheduler console shows that the last run was successful.
   - Check the label that the 3-hour alert uses. In Monitoring > Metrics Explorer, select `run.googleapis.com/job/completed_execution_count` on resource `cloud_run_job`. Filter `job_name = shelfkin-expiry-job` and group by `result`. There must be a `result="succeeded"` series (and `failed` from step 8). The Cloud Run documentation does not list the values of the label. If successes have a different label, the absence alert never fires. In that case, correct the `succeeded` value (and, if necessary, the `failed` value) in the alert filters in `infra/expiry.tf` and apply.
10. **Logs query:** save the [summary query](#finding-each-runs-summary) in Logs Explorer. Make sure that it lists one line for each run.

The attempts of the scheduler can fail with `PERMISSION_DENIED`. If this occurs, do these checks:

- Make sure that `scheduler-invoker` is Cloud Run Invoker on the job (`gcloud run jobs get-iam-policy shelfkin-expiry-job --project "$PROJECT_ID" --region "$REGION"`).
- Make sure that the Cloud Scheduler service agent (`service-<project number>@gcp-sa-cloudscheduler.iam.gserviceaccount.com`) has the Cloud Scheduler Service Agent role on the project. Google gives this role when the API is enabled.

### Owner rollout (#140)

The project owner does these steps one time, after the #140 pull request is approved. They make the prod environment and move dev to the GitHub `dev` environment. You need the accounts and roles in [Prerequisites](#prerequisites). Record the results on #140.

1. **Select the prod IDs.** Select the prod project ID and the prod Hosting site ID. The two IDs are globally unique. To make sure that the site ID is free, open `https://<site ID>.web.app`. It must show "Site Not Found". Post the two IDs on #140.
2. **Bootstrap prod.** Create the project, link billing, create the state bucket `<prod project ID>-tfstate` and accept the Firebase terms ([One-time bootstrap](#one-time-bootstrap)).
3. **Make the var files.** In `infra/`, do these steps:
   1. Rename `terraform.tfvars` to `dev.tfvars`. Add `environment = "dev"`. Keep `budget_amount = 25`.
   2. Copy `terraform.tfvars.example` to `prod.tfvars`. Set `environment = "prod"`, the prod `project_id` and `hosting_site_id`, `budget_amount = 50`, `billing_account`, `alert_email`, `region` and `github_repository`.
   3. Make sure that `infra/terraform.tfvars` does not exist ([Init, plan and apply](#init-plan-and-apply)).
4. **Create the GitHub environments** `dev` and `prod` ([GitHub environments](#github-environments)). Copy the current repository variables into `dev`. Fill `prod` after step 6.
5. **Merge the pull request before you apply dev.** The new workflows send the `environment` claim. The old Workload Identity condition of dev does not check this claim. Thus, dev deploys continue to operate between the merge and the apply. Make sure that the automatic dev deploy of the merge passes. Make sure that it sets `deploy/dev-api` and `deploy/dev-web` on the merge commit ([Commit statuses](#commit-statuses)).
6. **Apply dev, then prod.** From `infra/`:

   ```sh
   # dev: initialize the new data directory against the existing state
   TF_DATA_DIR=.terraform-dev terraform init -backend-config="bucket=shelfkin-514420-tfstate"
   TF_DATA_DIR=.terraform-dev terraform plan  -var-file=dev.tfvars
   TF_DATA_DIR=.terraform-dev terraform apply -var-file=dev.tfvars
   ```

   The dev plan must show **0 to add, 5 to change, 0 to destroy**. All changes are in-place updates:
   - `google_iam_workload_identity_pool_provider.github`: the `attribute_condition` (adds `assertion.environment == 'dev'`) and the `attribute_mapping` (adds `attribute.environment`).
   - `google_billing_budget.project`: the `display_name` becomes `shelfkin-514420 monthly (dev)`.
   - `google_monitoring_notification_channel.alert_email`: the `display_name` becomes `Shelfkin dev alerts (<alert_email>)`.
   - `google_monitoring_alert_policy.expiry_job_failed` and `google_monitoring_alert_policy.expiry_job_not_succeeding`: the `display_name` gets `(dev)`.

   If the plan replaces or destroys a resource, stop and do not apply. Then initialize and apply prod:

   ```sh
   TF_DATA_DIR=.terraform-prod terraform init -backend-config="bucket=<prod project ID>-tfstate"
   TF_DATA_DIR=.terraform-prod terraform plan  -var-file=prod.tfvars
   TF_DATA_DIR=.terraform-prod terraform apply -var-file=prod.tfvars
   ```

   After the two applies, `terraform plan` shows "No changes" for each environment. Then fill the `prod` GitHub environment from the prod outputs ([GitHub environments](#github-environments)).
7. **Add the prod Hosting target.** If `.firebaserc` has no prod entry, add it in a small pull request: `"<prod project ID>": { "hosting": { "web": ["<prod site ID>"] } }` under `targets`. Merge it. The merge deploys to dev, and that deploy must pass.
8. **Delete the repository variables** ([GitHub environments](#github-environments)). Then run a manual dev deploy, `gh workflow run deploy-api.yml --ref main`, and make sure that it passes.
9. **Do a negative Workload Identity check.** Push a temporary workflow to `main` that runs on `workflow_dispatch`. Its job uses the `dev` GitHub environment, but the prod `GCP_WIF_PROVIDER` and `GCP_DEPLOYER_SA` values (type them in the workflow file). The job must have `permissions: id-token: write`. Without this permission, GitHub gives no OIDC token, and the check proves nothing. Use this workflow, for example `.github/workflows/wif-negative-check.yml`:

   ```yaml
   name: WIF negative check
   on: workflow_dispatch
   permissions: {}
   jobs:
     auth:
       runs-on: ubuntu-latest
       environment: dev
       permissions:
         id-token: write
       steps:
         - name: Authenticate to Google Cloud
           uses: google-github-actions/auth@v3
           with:
             workload_identity_provider: <prod workload_identity_provider output>
             service_account: <prod deployer_service_account output>
   ```

   The job has no checkout step, so it does not need `contents: read`. If you add a checkout step, also add `contents: read`. Run it with `gh workflow run wif-negative-check.yml --ref main`. It must fail at "Authenticate to Google Cloud". Make sure that the error is from Google: the token exchange with `sts.googleapis.com` is rejected because the token does not match the attribute condition (usually `unauthorized_client` with a message about the attribute condition). If the error says that the OIDC token is missing, or that `ACTIONS_ID_TOKEN_REQUEST_URL` is not set, the permission is missing. Correct the workflow and run it again. Record the run link on #140. Then delete the temporary workflow.
10. **Run "Deploy to prod".**
    1. First, check one refusal. Run it for a commit from before the merge of step 5, for example `gh workflow run deploy-prod.yml --ref main -f sha=<old sha>`. That commit has no dev statuses. The `check` job must refuse it before GitHub asks for approval.
    2. Then run it for the current dev commit (`gh workflow run deploy-prod.yml --ref main`) and approve it ([Approving a prod deploy](#approving-a-prod-deploy)).
    3. Make sure that the run passes and that `deploy/prod-api` and `deploy/prod-web` are set on the commit. The migrate job makes the schema in the empty database. The summary shows `shelfkin-expiry-job image updated: yes`.
    4. Open `https://<prod site>.web.app`. Sign up. Settings shows "Server: Connected".
11. **Check prod.** Record each result, with the environment, on #140:
    - A new account on prod has an empty pantry.
    - A dev account cannot sign in on prod. A prod account cannot sign in on dev.
    - The Firebase Auth authorized domains of each project are exactly its two Hosting domains and `localhost` (Firebase console > Authentication > Settings > Authorized domains).
    - An invite that you create on prod links to `https://<prod site>.web.app/join/<code>`. An invite on dev still links to `https://shelfkin-5da75.web.app/join/<code>`.
    - The CORS check passes in the two directions ([CORS in production](#cors-in-production)).
    - Email enumeration protection is on in prod ([Email enumeration protection](#email-enumeration-protection), with the prod `PROJECT_ID`).
    - `gcloud run jobs execute shelfkin-expiry-job --project <prod project ID> --region us-central1 --wait` is successful.
    - The alert test of step 8 in [Owner rollout (#40)](#owner-rollout-40), with the prod project. The email has the name `shelfkin-expiry-job (prod): execution failed`.
    - The database checks in [Production checks after the first deploy](#production-checks-after-the-first-deploy), on the prod instance.
12. **Expo token.** If Expo enhanced push security is on, set `expo-access-token` in prod and set `expo_access_token_enabled = true` in `prod.tfvars` ([Setting `EXPO_ACCESS_TOKEN`](#setting-expo_access_token)).
13. **Do the owner rollout of #141** (mobile builds for each environment).

## Docs

- [Product plan](docs/plan.md)
- [Data model](docs/data-model.md)
- [Backlog](docs/tasks.md) (tracked as GitHub issues)
