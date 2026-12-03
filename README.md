# RoadOps RFI Management

## Overview
RoadOps RFI Management is a Request for Inspection (RFI) workflow and layer-wise progress monitoring system for highway construction. Road packages span 20 km (`0+000` to `20+000`) across ordered structural layers (`Embankment` → `Subgrade` → `GSB` → `WMM` → `DBM` → `BC`), enforcing prerequisite layer approvals, overlap checks, partial-approval splitting, and an immutable audit trail.

## Why this stack
- **React + TypeScript + Vite**: Fast, strongly typed SPA with zero-runtime-overhead CSS tokens and reusable engineering tables/SVG strip views.
- **Node 20 + Express + TypeScript**: Clean middleware pipeline (`helmet`, `cors`, `express-rate-limit`, `zod`) and shared domain helpers.
- **PostgreSQL 16 + `pg` + Knex**: Relational integrity (`CHECK` constraints, native enums, `FOR UPDATE` row locks, `BEFORE UPDATE OR DELETE` audit trigger) with versioned migrations and idempotent seeds.
- **Docker Compose**: One-command local startup (`db`, `api`, `web`) with healthcheck-ordered boot and automatic migrations/seeds.

## Quick Start
```bash
docker compose up --build
```
- **Frontend**: http://localhost:5173
- **Backend API**: http://localhost:4000/api/health

### Demo Logins
All demo accounts use password **`Password@123`**:

| Role | Email | Package(s) | Password |
| --- | --- | --- | --- |
| `admin` | `admin@demo.com` | All (`PKG1`, `PKG2`) | `Password@123` |
| `pm` | `pm@demo.com` | All (`PKG1`, `PKG2`) | `Password@123` |
| `engineer` | `eng1@demo.com` | `PKG1` | `Password@123` |
| `engineer` | `eng2@demo.com` | `PKG1`, `PKG2` | `Password@123` |
| `contractor` | `contractor1@demo.com` | `PKG1` | `Password@123` |
| `contractor` | `contractor2@demo.com` | `PKG2` | `Password@123` |

## Architecture
```mermaid
flowchart LR
    Web["Web SPA (React + Vite :5173)"] -->|JWT + JSON| API["Express API (:4000)"]
    API --> SM["State Machine (transition + FOR UPDATE)"]
    API --> VAL["Validators Pipeline (bounds, layer, overlap)"]
    API --> COV["Coverage & Intervals (getApprovedCoverage, paintSegments)"]
    API --> AUD["Audit Service (writeAuditLog)"]
    SM --> DB[("PostgreSQL 16 (:5432)")]
    VAL --> DB
    COV --> DB
    AUD --> DB
```

## Data Model
```mermaid
erDiagram
    users ||--o{ packages : "contractor_id"
    users ||--o{ rfis : "contractor_id / engineer_id"
    packages ||--o{ rfis : "package_id"
    layers ||--o{ rfis : "layer_id"
    layers ||--|| layer_wait_rules : "layer_id"
    packages ||--o{ rfi_counters : "package_id"
    layers ||--o{ rfi_counters : "layer_id"
    rfis ||--o{ rfi_approved_ranges : "rfi_id"
    rfis ||--o{ rfis : "parent_rfi_id"
    packages ||--o{ monthly_plan : "package_id"
    layers ||--o{ monthly_plan : "layer_id"
    users ||--o{ audit_log : "actor_id"
```

## State Machine & Roles
```mermaid
stateDiagram-v2
    [*] --> Draft : POST /api/rfis
    Draft --> Submitted : submit (contractor + validators)
    Submitted --> Scheduled : schedule (assigned engineer)
    Scheduled --> Inspected : inspect (scheduling engineer)
    Inspected --> Approved : approve (scheduling engineer)
    Inspected --> Rejected : reject + remarks (scheduling engineer)
    Inspected --> PartlyApproved : partly-approve (scheduling engineer)
    Rejected --> Submitted : resubmit -> /R1, /R2 (contractor + validators)
    PartlyApproved --> Draft : auto-creates /R1, /R2 for rejected stretches
```

| From | Action | To | Allowed Role & Ownership |
| --- | --- | --- | --- |
| `Draft` | `submit` | `Submitted` | Package owner `contractor` |
| `Submitted` | `schedule` | `Scheduled` | `engineer` in `engineer_packages` |
| `Scheduled` | `inspect` | `Inspected` | Assigned `rfi.engineer_id` |
| `Inspected` | `approve` | `Approved` | Assigned `rfi.engineer_id` |
| `Inspected` | `reject` | `Rejected` | Assigned `rfi.engineer_id` (remarks required) |
| `Inspected` | `partly_approve` | `Partly approved` | Assigned `rfi.engineer_id` |
| `Rejected` | `resubmit` | `Submitted` | Package owner `contractor` |

## Key Rules
- **Half-open integer-metre intervals**: Chainages are stored as non-negative integer metres (`12+300` = `12300`) representing `[start_m, end_m)`. Adjacent intervals (`a.end === b.start`) do not overlap.
- **Layer rule**: For `layers.sequence > 1`, the directly lower layer (by `sequence`, never hard-coded names) must have active approved coverage in `rfi_approved_ranges` across the entire requested span.
- **Overlap rule**: `Submitted`, `Scheduled`, `Inspected`, and `Approved` RFIs block their full span; `Partly approved` RFIs block only their active `rfi_approved_ranges`; `Draft` and `Rejected` do not block.
- **Partial approval & revisions**: Approving sub-ranges writes `rfi_approved_ranges` rows and splits contiguous rejected remainders into sequential `Draft` revisions (`/R1`, `/R2`, ...) under the same `rfi_no`.
- **Single source of truth for progress**: `kmDone()` and `GET /api/progress/*` derive approved kilometres exclusively from `rfi_approved_ranges` (`approved_at <= asOf` and `revoked_at IS NULL OR > asOf`), counting overlaps once.
- **Optimistic locking & concurrency**: Transitions lock the row `FOR UPDATE`, verify `version`, and return `409` naming the last actor, action, and UTC time from `audit_log` on conflict.
- **Immutable audit**: Every create, edit, and transition writes `audit_log` in the same transaction; `trg_audit_log_immutable` blocks `UPDATE` and `DELETE`.

## Assumptions
- Chainage is stored as integer metres everywhere; floats are rejected.
- Layer order and wait rules live in `layers` and `layer_wait_rules`, never hard-coded.
- Progress is derived from `rfi_approved_ranges` only.
- Validators run on RFI submission; `Draft` and `Rejected` RFIs do not block overlaps.
- `Partly approved` rejected remainders are created as `Draft` revisions and submitted via `POST /api/rfis/:id/submit`.
- Conflict `409` timestamps are formatted in UTC (`HH:MM`).

## Running Tests & Demo Reset
```bash
# Backend (requires db container running)
cd backend
npm test
npm run build

# Frontend
cd ../frontend
npm test
npm run build
```

### Resetting Demo Data
- **Keep DB running, reset RFIs to seed state**:
  ```bash
  cd backend
  npm run reset-demo
  ```
- **Full clean container/volume reset**:
  ```bash
  docker compose down -v && docker compose up --build
  ```

## Demo Script (Panel Scenario)
1. **Log in as Contractor** (`contractor1@demo.com` / `Password@123`).
2. **Layer-rule gap check**: Open **New RFI**, select `WMM`, enter `10+000` to `11+000`, click **Submit** → refused with `422` (`GSB not approved on 10+500 to 10+700`).
3. **Valid submission**: Edit the Draft to `10+000` to `10+500` and click **Submit** → succeeds (`Submitted`).
4. **Log in as Engineer** (`eng1@demo.com` / `Password@123`).
5. **Partial approval**: Open the `WMM 10+000 – 10+500` RFI from **My Inspections**, click **Schedule** → **Mark Inspected** → **Partly Approve**, enter `10+000` to `10+300`, and confirm → original becomes `Partly approved` and `/R1` (`10+300 – 10+500`) is created as `Draft`.
6. **Verify Strip & Progress**: Open **Strip View** (WMM shows `10+000–10+300` Approved, `10+300–10+500` Rejected) and **Progress** (`WMM: 0.30 / 20.00 km`).
7. **Log in as PM** (`pm@demo.com` / `Password@123`): Inspect **Dashboard** (Planned vs Actual, Stuck stretches >30d and >48h, and `As on` date picker) and **Monthly Plan** (`docs/sample_plan.csv`).

## Extending: Adding a Variant
- **Curing time**: Add a validator function to `submitValidators` in `backend/src/services/validation/index.ts` that reads `layer_wait_rules.wait_hours` and checks `rfi_approved_ranges.approved_at` of the lower layer against `now()`.
- **Revoked approval**: Set `rfi_approved_ranges.revoked_at = now()` in a transaction and flag upper-layer RFIs whose `[start_m, end_m)` overlaps the revoked stretch.
- **Realignment**: Add a chainage-mapping adapter before `intervals.ts` / `runSubmitValidators` to translate old-alignment metres to new-alignment metres.
- **Minimum length**: Append one `(ctx) => Promise<void>` validator to `submitValidators` checking `ctx.endM - ctx.startM >= minLengthM` and throwing `DomainError`.
