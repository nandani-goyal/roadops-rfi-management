# RoadOps RFI Management

## Overview
RoadOps RFI Management is a Request for Inspection (RFI) workflow and layer-wise progress monitoring system for road construction projects. Each road project is organized into 20 km packages (`0+000` to `20+000`), tracked across construction layers from Embankment up to Bituminous Concrete (BC).

*(Phase 0 foundation: repository scaffold, PostgreSQL schema and seed data, JWT authentication, role-based access middleware, and minimal login/dashboard shell.)*

## Tech stack and why
- **Backend — Node 20 + Express + TypeScript**: Lightweight, strongly typed HTTP API with familiar middleware patterns (`helmet`, `cors`, `express-rate-limit`, `zod`).
- **Database — PostgreSQL 16 + `pg` + Knex**: Relational integrity (`CHECK` constraints, native `ENUM`s, triggers for append-only audit logs) with versioned migrations and idempotent seeds via Knex.
- **Auth — JWT + bcrypt**: Stateless bearer tokens carrying user ID and role, backed by bcrypt password hashing.
- **Frontend — React + TypeScript + Vite + React Router**: Fast dev/build tooling and clean typed SPA routing.
- **Tests — Vitest (+ Supertest / Testing Library)**: Fast, unified test runner across backend and frontend.

## How to run
Run the entire stack (PostgreSQL, API with automatic migrations & seeds, and Frontend) with one command:

```bash
docker compose up --build
```

No manual `.env` file is required; `docker-compose.yml` provides working defaults (see `.env.example` for overriding values).

- Frontend: http://localhost:5173
- Backend API health check: http://localhost:4000/api/health

## Demo logins
All seeded demo accounts use password `Password@123`:

| Email | Role | Assigned Packages / Notes |
| --- | --- | --- |
| `admin@demo.com` | `admin` | System administrator |
| `pm@demo.com` | `pm` | Project manager |
| `eng1@demo.com` | `engineer` | `PKG1` |
| `eng2@demo.com` | `engineer` | `PKG1`, `PKG2` |
| `contractor1@demo.com` | `contractor` | `PKG1` |
| `contractor2@demo.com` | `contractor` | `PKG2` |

## Project structure
```text
/
├── backend/
│   └── src/
│       ├── config/          # Environment and database/Knex configuration
│       ├── db/
│       │   ├── migrations/  # Knex schema migrations & audit_log trigger
│       │   └── seeds/       # Idempotent demo & test-scenario seed data
│       ├── lib/             # Shared domain helpers (e.g. chainage parse/format)
│       ├── middleware/      # JWT auth, role checks, validation, error handler
│       ├── routes/          # Express route handlers (health, auth, role pings)
│       └── tests/           # Vitest unit & DB integration tests
├── frontend/
│   └── src/
│       ├── api/             # Centralized HTTP client
│       ├── auth/            # Auth context & token state
│       ├── components/      # Shared UI & ProtectedRoute
│       └── pages/           # Login & role dashboard placeholders
├── docker-compose.yml
├── .env.example
└── README.md
```

## Data model
- `users`: Accounts (`contractor`, `engineer`, `pm`, `admin`), bcrypt hashes, optional contractor company.
- `packages`: Road packages (`code`, `name`, integer metre bounds `start_m`..`end_m`, `contractor_id`).
- `engineer_packages`: Many-to-many assignment of engineers to packages.
- `layers`: Ordered construction layers (`Embankment` .. `BC`, `sequence` 1..6).
- `layer_wait_rules`: Configurable per-layer curing/wait time in hours (`GSB` = 24h, `DBM` = 72h, others 0h).
- `rfis`: Inspection requests with `rfi_no` (e.g. `PKG1/GSB/0042`), `revision`, `start_m < end_m`, `status` enum, optimistic locking `version`, `parent_rfi_id`, and lifecycle timestamps.
- `monthly_plan`: Monthly planned kilometres per package and layer (`UNIQUE(package_id, layer_id, month)`).
- `audit_log`: Append-only change log protected by a PostgreSQL `BEFORE UPDATE OR DELETE` trigger.

## Assumptions
- Chainage is stored as integer metres everywhere (e.g., `12+300` = `12300`); floats are never used for chainage.
- Layer order and wait rules live in database tables (`layers` and `layer_wait_rules`) and are never hard-coded in application logic.
- Progress will be derived from approved RFIs only.
- Package spans are `0` to `20000` metres (`0+000` to `20+000`), and RFI intervals satisfy `start_m < end_m`.
- **Half-open intervals**: Chainage spans are represented as `[start_m, end_m)` in integer metres (`backend/src/lib/intervals.ts`). Adjacent intervals (`a.end === b.start`) do not overlap.
- **Validator pipeline**: `runSubmitValidators(ctx)` in `backend/src/services/validation/index.ts` executes an ordered array (`submitValidators`: bounds → layer prerequisite → overlap). Add future rules (e.g. curing time, minimum length) by appending a `(ctx) => Promise<void>` function that throws `DomainError`.
- **Validation timing & overlap blocking**: Validators run on RFI submission; `Draft` and `Rejected` RFIs do not block overlaps (`Submitted`, `Scheduled`, `Inspected`, `Partly approved`, and `Approved` do).
- **RFI numbering**: `nextRfiNo(trx, packageId, layerId)` atomically increments `rfi_counters` inside a transaction to produce `<PKG>/<LAYER>/<0001>` (e.g. `PKG1/GSB/0042`), and `displayNo(rfiNo, revision)` formats revisions as `PKG1/GSB/0042/R2`.

## Running tests
### Backend
Ensure PostgreSQL is running (e.g., via `docker compose up -d db` or the full stack) so the `audit_log` immutability trigger test can verify against a live database:

```bash
cd backend
npm test
```

### Frontend
```bash
cd frontend
npm test
```
