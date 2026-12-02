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
- `rfi_approved_ranges`: Single source of truth for approved chainage intervals (`rfi_id`, `package_id`, `layer_id`, `start_m`, `end_m`, `approved_at`, `revoked_at`). Both `approve` and `partly-approve` write here; `getApprovedCoverage` / `kmDone` and the layer/overlap rules query this table rather than scanning RFI statuses.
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
- **Optimistic locking & access control**: All RFI edits/transitions require `version` and update with `WHERE id = ? AND version = ?`. When a transition fails due to a stale version or an already-moved state, the API returns `409` with a message naming the last actor, action, and UTC time from `audit_log` (e.g., `"This RFI was already approved by Engineer Two at 14:05. Refresh to see the latest state."`). Contractors only access their own package's RFIs; engineers only access packages assigned in `engineer_packages`; `inspect`, `approve`, `reject`, and `partly-approve` require the engineer who scheduled the RFI.
- **Split RFI revision numbering**: On `POST /api/rfis/:id/partly-approve`, multiple disjoint rejected stretches produce multiple `Draft` revisions numbered sequentially (`R1`, `R2`, ...) in ascending chainage order under the same `rfi_no`, each with `parent_rfi_id` pointing to the partly approved RFI.
- **Approved coverage as single source of truth**: `rfi_approved_ranges` is the sole authority for approved stretches (`getApprovedCoverage`, `kmDone`), lower-layer prerequisites (`validateLayerRule`), and overlap checks on `Partly approved` RFIs (only approved stretches block; rejected remainders remain free for revision resubmission).

## Partial Approval Flow
```mermaid
sequenceDiagram
    participant E as Assigned Engineer
    participant API as State Machine (DB Tx)
    participant DB as Postgres (rfis + rfi_approved_ranges + audit_log)
    E->>API: POST /api/rfis/:id/partly-approve { version, approved_ranges, remarks }
    API->>DB: SELECT ... FROM rfis FOR UPDATE
    API->>API: Merge approved_ranges & subtract from [start_m, end_m)
    API->>DB: UPDATE rfis SET status='Partly approved', version=version+1
    API->>DB: INSERT approved stretches into rfi_approved_ranges
    API->>DB: INSERT Draft revisions (/R1, /R2...) for each rejected stretch
    API->>DB: INSERT audit_log (rfi.partly_approved & rfi.revision_created)
    API-->>E: 200 { rfi, revisions }
```

## RFI Workflow & State Machine
```mermaid
stateDiagram-v2
    [*] --> Draft : POST /api/rfis
    Draft --> Submitted : submit (contractor + validators)
    Submitted --> Scheduled : schedule (assigned engineer)
    Scheduled --> Inspected : inspect (scheduling engineer)
    Inspected --> Approved : approve (scheduling engineer)
    Inspected --> Rejected : reject + remarks (scheduling engineer)
    Inspected --> PartlyApproved : partly-approve (501 Phase 2)
    Rejected --> Submitted : resubmit -> new revision /R1, /R2 (contractor + validators)
```

### Roles per Transition
| From | Action | To | Allowed Role & Ownership | Notes |
| --- | --- | --- | --- | --- |
| `Draft` | `submit` | `Submitted` | Package owner `contractor` | Runs `runSubmitValidators` |
| `Submitted` | `schedule` | `Scheduled` | `engineer` in `engineer_packages` | Sets `engineer_id` and `scheduled_at` |
| `Scheduled` | `inspect` | `Inspected` | Assigned `rfi.engineer_id` | Sets `inspected_at` |
| `Inspected` | `approve` | `Approved` | Assigned `rfi.engineer_id` | Sets `decided_at` |
| `Inspected` | `reject` | `Rejected` | Assigned `rfi.engineer_id` | Requires `remarks`; sets `decided_at` |
| `Inspected` | `partly_approve` | `Partly approved` | Assigned `rfi.engineer_id` | Returns `501` (`implemented in Phase 2`) |
| `Rejected` | `resubmit` | `Submitted` | Package owner `contractor` | Creates new row (`revision + 1`, `parent_rfi_id`) |

## RFI API Endpoints (JWT required)
- `POST /api/rfis` — Contractor creates a `Draft` (`start_m`/`end_m` accept integer metres or `"12+300"` strings):
  ```json
  { "package_id": 1, "layer_id": 4, "start_m": "10+000", "end_m": "10+500", "description": "WMM stretch" }
  ```
- `PUT /api/rfis/:id` — Owner contractor edits a `Draft` (`start_m`, `end_m`, `layer_id`, `description`, optional `version`).
- `GET /api/rfis?package=PKG1&layer=GSB&status=Approved` — Role-scoped list (`contractor`: own package; `engineer`: assigned packages; `pm`/`admin`: all).
- `GET /api/rfis/:id` — Role-scoped detail including `version` and `display_no`.
- `GET /api/rfis/:id/audit` — Chronological `audit_log` entries for an RFI (same view permissions as `GET /api/rfis/:id`).
- `POST /api/rfis/:id/submit` — `{ "version": 1 }`
- `POST /api/rfis/:id/schedule` — `{ "version": 2, "scheduled_at": "2026-12-03T09:00:00Z" }`
- `POST /api/rfis/:id/inspect` — `{ "version": 3, "remarks": "Density check done" }`
- `POST /api/rfis/:id/approve` — `{ "version": 4, "remarks": "Approved" }`
- `POST /api/rfis/:id/reject` — `{ "version": 4, "remarks": "Compaction below spec" }`
- `POST /api/rfis/:id/partly-approve` — `{ "version": 4 }` (returns `501`)
- `POST /api/rfis/:id/resubmit` — `{ "version": 5, "start_m": "10+000", "end_m": "10+400", "description": "Reworked" }`

## Audit Trail
Every RFI creation (`rfi.created`), draft edit (`rfi.updated`), and state transition (`rfi.submitted`, `rfi.scheduled`, `rfi.inspected`, `rfi.approved`, `rfi.rejected`, `rfi.resubmitted`) writes an `audit_log` row inside the **same database transaction**. If a validator or optimistic-lock check fails, the transaction rolls back so neither the RFI nor `audit_log` is modified. The `trg_audit_log_immutable` Postgres trigger blocks all `UPDATE` and `DELETE` operations on `audit_log`.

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
