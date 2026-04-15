# Time-Off Microservice

A NestJS-based microservice that manages the complete lifecycle of employee time-off requests while maintaining balance integrity with an external Human Capital Management (HCM) system.

## Repository

Source code: [github.com/dany131/timeoff-microservice](https://github.com/dany131/timeoff-microservice)

```bash
git clone https://github.com/dany131/timeoff-microservice.git
```

## Architecture Overview

This service implements a **Hybrid Sync with Write-Through Validation** strategy:
- **Fast reads**: Balances are cached locally in SQLite for sub-500ms response times
- **Reliable writes**: All time-off filings are validated locally, then confirmed with HCM synchronously
- **Smart reconciliation**: Batch updates from HCM are reconciled against local state using a drift-detection algorithm

### Key Design Decisions
- **Three-part balance formula**: `available = hcm_balance - pending_deductions - confirmed_deductions`
- **Explicit state machine**: 8 states with documented transitions and balance side effects
- **Optimistic locking**: Prevents concurrent request collisions without database-level locks
- **Idempotency**: All mutation endpoints support `Idempotency-Key` headers

## Tech Stack

- **Runtime**: Node.js + NestJS
- **Database**: SQLite via TypeORM
- **Testing**: Jest + Supertest + Mock HCM Server (Express)
- **Validation**: class-validator + class-transformer

## Prerequisites

- Node.js >= 18
- npm >= 9

## Setup

```bash
# Install dependencies
npm install

# Run the application (works out of the box — no .env file needed)
npm run start:dev

# The API is available at http://localhost:3000/api/v1
# API documentation is available at http://localhost:3000/api/docs
```

> **Note:** The application ships with sensible defaults for all configuration values. No `.env` file is required to run or test the project. If you want to customize settings, copy `.env.example` to `.env` and edit as needed.

## Demo Data

To populate the database with sample data for testing:

```bash
# Seed demo data (safe to run multiple times)
npm run seed

# Fresh seed (clears database first)
npm run seed:fresh
```

This creates sample employees, balances across locations, and requests in various lifecycle states. You can then explore the API via the interactive documentation at http://localhost:3000/api/docs.

Demo employees:
| Employee ID | Name | Locations |
|---|---|---|
| EMP001 | Alice Johnson | NYC, London |
| EMP002 | Bob Smith | NYC |
| EMP003 | Carol Williams | London |

## Environment Variables

All variables have built-in defaults so the project runs without any configuration. The `.env.example` file documents every available option:

| Variable | Default | Description |
|---|---|---|
| PORT | 3000 | Application port |
| DATABASE_PATH | ./data/timeoff.sqlite | SQLite database file path |
| HCM_API_BASE_URL | http://localhost:4000/api | HCM API base URL |
| HCM_API_KEY | test-api-key | API key for HCM authentication |
| HCM_API_TIMEOUT_MS | 5000 | HCM API call timeout (milliseconds) |
| HCM_SYNC_RETRY_MAX | 3 | Maximum retry attempts for failed syncs |
| HCM_SYNC_RETRY_BASE_MS | 1000 | Base delay for exponential backoff (milliseconds) |
| BALANCE_STALENESS_THRESHOLD_HOURS | 24 | Hours before balance is flagged as stale |
| BALANCE_RECONCILIATION_TOLERANCE | 0.5 | Tolerance window for batch reconciliation (days) |
| IDEMPOTENCY_TTL_HOURS | 24 | Time-to-live for idempotency keys |
| RATE_LIMIT_BALANCE_SYNC_PER_HOUR | 10 | Max on-demand balance syncs per employee per hour |
| RATE_LIMIT_REQUEST_CREATE_PER_HOUR | 20 | Max request creations per employee per hour |

## Running Tests

```bash
# Unit tests
npm run test

# Integration / E2E tests (starts mock HCM server automatically)
npm run test:e2e

# Full test suite with coverage report
npm run test:cov
```

## Test Coverage

The test suite covers:
- **Unit tests**: State machine transitions, balance computation, batch reconciliation, idempotency
- **Integration tests**: Full request lifecycle, concurrent requests, batch sync scenarios, HCM failure modes
- **Mock HCM server**: Programmable behavior modes (normal, latency, failure, rejection, drift, unreliable)

### Critical Test Scenarios (111 tests total)
| ID | Scenario | Status |
|---|---|---|
| TC-001 | Happy path: create → approve → sync → confirm | ✅ |
| TC-002 | HCM rejection after local approval | ✅ |
| TC-003 | Concurrent request collision (optimistic lock) | ✅ |
| TC-004 | Batch sync during active request | ✅ |
| TC-005 | Batch shows balance increase (bonus) | ✅ |
| TC-006 | Batch shows unexpected decrease (drift) | ✅ |
| TC-007 | New dimension in batch sync | ✅ |
| TC-008 | HCM down — retry with exponential backoff | ✅ |
| TC-009 | Idempotency — duplicate request handling | ✅ |
| TC-010 | Cancel after local approval — balance restoration | ✅ |
| TC-011 | Staleness detection (>24h since sync) | ✅ |
| TC-012 | Post-confirmation batch reconciliation | ✅ |
| TC-013 → TC-020 | Edge cases: invalid dimensions, past dates, overlapping requests, empty batch, half-day precision | ✅ |
| TC-021 → TC-028 | Failures & recovery: insufficient balance, boundary, cancel states, deny flow, timeout vs down, malformed response, admin resolve | ✅ |
| TC-029 → TC-035 | Security & auth: sequential overflow, unfulfillable requests, date validation, authorization checks, self-approval prevention | ✅ |

## API Endpoints

Interactive API documentation with request/response examples is available at `/api/docs` when the application is running.

All endpoints are prefixed with `/api/v1`.

### Balance
- `GET /balances/:employeeId` — Get all balances for an employee
- `GET /balances/:employeeId/:locationId` — Get balances for employee + location
- `POST /balances/sync` — Trigger on-demand HCM balance refresh

### Time-Off Requests
- `POST /requests` — Create a new request (requires `Idempotency-Key` header)
- `GET /requests/:requestId` — Get request details
- `GET /requests?employeeId=X` — List requests (paginated)
- `PATCH /requests/:requestId/approve` — Manager approves
- `PATCH /requests/:requestId/deny` — Manager denies
- `PATCH /requests/:requestId/cancel` — Cancel a request
- `GET /requests/team?managerId=X` — List team's pending requests

### HCM Integration (Internal)
- `POST /hcm/batch-sync` — Receive batch balance update from HCM
- `POST /hcm/webhook` — Receive real-time HCM notifications
- `GET /hcm/sync-status` — HCM integration health check

### Health
- `GET /health` — Liveness/readiness probe. Verifies database connectivity and HCM sync freshness (healthy if any balance synced within 24h, degraded if >24h, 503 if >48h).

### Admin
- `GET /admin/sync-events` — Query sync event log
- `GET /admin/reconciliation-report` — Last reconciliation summary
- `POST /admin/requests/:requestId/resolve` — Manually resolve REQUIRES_REVIEW requests

## Development

This project enforces code quality through automated tooling:

- **ESLint** — TypeScript linting with strict rules (no `any` types, no `console.log`, explicit return types)
- **Prettier** — Consistent code formatting
- **Husky** — Git hooks that run automatically on commit
- **lint-staged** — Runs ESLint and Prettier only on staged files
- **commitlint** — Enforces conventional commit messages

Every commit is automatically checked. To run checks manually:

    # Lint
    npm run lint:check

    # Format check
    npm run format:check

    # Fix both
    npm run lint
    npm run format

Commit messages must follow the Conventional Commits format:

    feat: add batch reconciliation endpoint
    fix: correct balance calculation after sync
    test: add concurrency collision test
    docs: update API documentation
    chore: configure ESLint and Prettier

### Versioning

This project uses [Semantic Versioning](https://semver.org/) with automated changelog generation.

    # Patch release (1.0.0 → 1.0.1) — bug fixes
    npm run release:patch

    # Minor release (1.0.0 → 1.1.0) — new features
    npm run release:minor

    # Major release (1.0.0 → 2.0.0) — breaking changes
    npm run release:major

Each release automatically:
- Bumps the version in package.json
- Generates/updates CHANGELOG.md from conventional commits
- Creates a git commit and version tag

## Project Structure

```
src/
├── common/        # Guards, interceptors, DTOs, enums
├── balance/       # Balance ledger CRUD + staleness detection
├── request/       # Request lifecycle + state machine
├── hcm/           # HCM API client + batch reconciliation
├── sync/          # Write-through sync orchestrator
├── admin/         # Admin endpoints
└── idempotency/   # Idempotency key management

test/
├── unit/          # Business logic unit tests
├── integration/   # End-to-end API tests
├── mock-hcm/      # Programmable mock HCM server
└── helpers/       # Test factories and seed data
```

## Technical Requirements Document

See `docs/TRD_TimeOff_Microservice.pdf` for the full architectural specification including:
- Problem analysis with 6 identified consistency hazards
- Sync strategy evaluation and selection rationale
- State machine with balance impact per transition
- Batch reconciliation algorithm
- Failure mode catalog with mitigations
- Alternatives considered with trade-off analysis

See `docs/Test_Strategy_TimeOff_Microservice.pdf` for the complete test strategy with hazard-driven test matrix.
