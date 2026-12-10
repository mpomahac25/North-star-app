# Rio Theaters

Rio Theaters is a web application developed as part of the
Advanced Web Application Project course. It supports discovering films and
screenings, booking seats, and managing cinema data.
Prices and payments are handled in EUR.

## Features

- Browse films and screenings, and view film details.
- Select seats, manage a booking in the cart, and continue to checkout.
- Register and sign in with a password or Google OAuth; manage a user profile.
- Access the cinema administration area with an administrator account.
- Import and look up film information through OMDb.
- Create payments through Stripe when the required Stripe configuration is
  provided.

The home page displays **Featured Movies**.
External services such as OMDb, Google OAuth, email, and Stripe require their
own configuration; the application does not include credentials for these
providers.

## Architecture

The application is split into a React frontend, a central backend API, and
domain services:

1. **Frontend** — React/Vite application, served by an Express server. The
   browser sends API requests to the frontend's same-origin `/api` routes;
   the frontend server proxies them to the backend.
2. **Backend** — Node.js, central API, request validation, domain orchestration, and
   PostgreSQL access. Database read and write operations are organized in
   backend DAOs.
3. **Services** — separate services for login/authentication, movies,
   booking, and payment. The movies service integrates with OMDb; the payment
   service integrates with Stripe.
4. **Database** — PostgreSQL. Flyway applies the ordered SQL migrations in
   `db/migrations`.

The browser should not call the domain services directly; route API requests
through the backend.

## Repository layout

| Path                 | Purpose                                                  |
| -------------------- | -------------------------------------------------------- |
| `frontend/`          | React UI, frontend server, and Playwright E2E tests      |
| `backend/`           | Main API, DAOs, PostgreSQL access, and backend tests     |
| `services/login/`    | Password authentication, Google OAuth, and account flows |
| `services/movies/`   | Movie API and OMDb integration                           |
| `services/booking/`  | Booking and seat-reservation service                     |
| `services/payment/`  | Stripe checkout and payment workflows                    |
| `db/migrations/`     | Flyway database migration history                        |
| `db/tests/`          | Database schema and migration tests                      |
| `k8s/`               | Kubernetes deployment resources                          |
| `docs/`              | Architecture, CI/CD, and ERD diagrams                    |
| `.github/workflows/` | CI and deployment workflows                              |

## Prerequisites

- Node.js 24
- pnpm 12.16.1
- Docker Desktop with Docker Compose

The repository uses separate pnpm projects and lockfiles for the frontend,
backend, database tests, and each service.

## Run the application locally

The Docker Compose setup is the simplest way to run the full application. From
the repository root in PowerShell:

```powershell
Copy-Item .env.example .env
```

Edit `.env` and set at least `POSTGRES_PASSWORD` and `DOCKERHUB_USERNAME`.
Configure provider credentials as needed; see
[Environment configuration](#environment-configuration).

Start the application:

```powershell
node compose.mjs up --build
```

The Compose stack starts PostgreSQL, applies migrations with Flyway, and then
starts the frontend, backend, and domain services. The frontend is available
at <http://localhost:3000>.

To stop the stack, use another terminal:

```powershell
node compose.mjs down
```

Compose stores PostgreSQL data in a persistent Docker volume. Stopping the
stack does not remove that data. Use a disposable database for migration
experiments.

### Service ports

| Component       | Default host port |
| --------------- | ----------------: |
| Frontend        |            `3000` |
| Backend API     |            `3001` |
| Booking service |            `3002` |
| Login service   |            `3003` |
| Payment service |            `3004` |
| Movies service  |            `3005` |
| PostgreSQL      |            `5433` |

The ports can be changed through the corresponding variables in `.env`.
PostgreSQL is bound to localhost by default.

## Environment configuration

Use `.env.example` as the list of supported environment variables. Keep real
credentials and secrets in the untracked local `.env` file or in the
deployment platform's secret store. Never commit secrets to source code.

| Variables                                                                               | Purpose                                                                                                    |
| --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `POSTGRES_*`                                                                            | Local PostgreSQL database name, user, password, and host port. `POSTGRES_PASSWORD` is required by Compose. |
| `DOCKERHUB_USERNAME`                                                                    | Image namespace used by the Compose service definitions.                                                   |
| `OMDB_API_KEY`                                                                          | Enables requests to the OMDb API.                                                                          |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`                       | Google OAuth configuration.                                                                                |
| `GMAIL_*`                                                                               | Gmail API configuration for email-related account flows.                                                   |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_SUCCESS_URL`, `STRIPE_CANCEL_URL` | Stripe checkout and webhook configuration. Use provider test credentials for local development.            |
| `ENCRYPTION_KEY`                                                                        | Backend AES-256-GCM encryption key; set a valid 32-byte key encoded as 64 hexadecimal characters.          |
| `SESSION_COOKIE_SECURE`                                                                 | Set to `true` when serving the application over HTTPS; the example is configured for local HTTP.           |
| `*_PORT`, `*_URL`                                                                       | Service ports and service-to-service URLs. Defaults are provided for local development.                    |

Some features will be unavailable until their provider credentials and
callback/webhook URLs are configured. Do not use production credentials for
local or automated tests.

## Database migrations

The ordered Flyway migrations in [`db/migrations`](./db/migrations/) are the
source of truth for the current database schema. Apply the complete migration
history when creating or updating a database. Compose runs Flyway
automatically before starting the application services.

`db/schema.sql` is an outdated initial-schema snapshot; it does not represent
the current database. It remains in the repository because existing schema
tests, the migration policy validator, and a Kubernetes job still reference
it. Do not use it as a replacement for the migration history or delete it
until those references have been updated.

When changing the database:

- Add a new, consecutively numbered Flyway migration; do not rewrite migrations
  that have already been accepted or applied.
- Add the migration-specific test required by the database migration policy.
- Run database tests against a disposable test database, never a production
  database.

## Tests and quality checks

Install dependencies in the project you intend to work on, then run its
scripts from the repository root. Examples:

```powershell
pnpm --dir frontend install --frozen-lockfile
pnpm --dir frontend test
pnpm --dir frontend test:e2e
pnpm --dir frontend lint
pnpm --dir frontend build

pnpm --dir backend install --frozen-lockfile
pnpm --dir services/booking install --frozen-lockfile
pnpm --dir services/payment install --frozen-lockfile
pnpm --dir backend test
pnpm --dir backend test:db

pnpm --dir services/movies install --frozen-lockfile
pnpm --dir services/movies test

pnpm --dir db install --frozen-lockfile
pnpm --dir db test
```

The other services have the same `install` and `test` pattern as
`services/movies`. Backend integration tests also require the booking and
payment service dependencies to be installed, as shown above.

PostgreSQL integration and database tests require `DB_TEST_URL` to point to a
disposable PostgreSQL test database. Setting `DB_TEST_URL` alone is not enough
for the migration suite: the CI database setup prepares the `ci_fresh` and
`ci_upgrade` schemas, applies the migration chain, seeds upgrade data, and
captures migration data before running `pnpm --dir db test`.
Some full-stack email E2E scenarios also require a test mailbox and provider
credentials; see [`frontend/README.md`](./frontend/README.md) for their
specific setup. Playwright may need Chromium installed locally:

```powershell
pnpm --dir frontend exec playwright install chromium
```

GitHub Actions runs Jest suites, Playwright E2E tests, frontend lint/build,
container builds, and version checks. Database migration and PostgreSQL
integration tests run when the workflow detects database-related changes.

## Documentation

- [Architecture diagram](./docs/architecture_diagram.png)
- [CI/CD workflow diagram](./docs/cicd_pipeline_workflow.png)
- [Database ERD](./docs/ERD.drawio.png)

The migration history remains authoritative if a database diagram or snapshot
does not match the current schema.
