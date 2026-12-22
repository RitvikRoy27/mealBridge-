# MealBridge — Food Redistribution Platform

**MealBridge** connects food donors (restaurants, caterers, individuals) with verified NGOs and volunteer couriers on one real-time platform—turning surplus food into meals for communities instead of waste.

---

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [Problem Statement](#2-problem-statement)
3. [Key Features](#3-key-features)
4. [Architecture Overview](#4-architecture-overview)
5. [Technology Stack](#5-technology-stack)
6. [Database Design & Major Entities](#6-database-design--major-entities)
7. [Donation Lifecycle & Partial-Claim Workflow](#7-donation-lifecycle--partial-claim-workflow)
8. [Redis Caching Strategy](#8-redis-caching-strategy)
9. [Atomic Claiming & Concurrency Handling](#9-atomic-claiming--concurrency-handling)
10. [Authentication & Authorization](#10-authentication--authorization)
11. [Docker Setup Instructions](#11-docker-setup-instructions)
12. [Environment Variable Setup](#12-environment-variable-setup)
13. [Local Development Instructions](#13-local-development-instructions)
14. [Testing Instructions](#14-testing-instructions)
15. [API Documentation & Swagger](#15-api-documentation--swagger)
16. [Screenshots](#16-screenshots)
17. [Deployment & Known Limitations](#17-deployment--known-limitations)

---

## 1. Project Overview

MealBridge is a full-stack web application designed to coordinate surplus food rescue end to end. Donors publish food listings with safety metadata and geolocation, verified NGOs discover nearby donations and claim either partial or full quantities, volunteers handle claim-level pickup and delivery, and administrators oversee verification, disputes, and audited overrides.

## 2. Problem Statement

Conventional surplus food coordination suffers from:
- **Rigid all-or-nothing pickups**, preventing small or medium shelters from claiming partial portions of large catering or banquet donations.
- **Race conditions and double-claims** when multiple NGOs claim the same food concurrently.
- **Fragmented status tracking**, lack of volunteer-level isolation, and stale listing feeds after expiries or cancellations.

MealBridge resolves these with **PostgreSQL row-level locking (`FOR UPDATE`)**, **claim-level quantity allocation (`DonationClaim`)**, **role-scoped JWT/WebSocket authorization**, and **Redis cache-aside acceleration with fail-open PostgreSQL fallback**.

## 3. Key Features

- **Partial Quantity Allocation & Multi-NGO Splitting:** Multiple verified NGOs can independently claim portions of a single donation while maintaining `claimedQuantity <= totalQuantity`.
- **Atomic Concurrency Protection:** Pessimistic locking in strict `Donation → User → DonationClaim` lock order prevents overclaiming and deadlocks.
- **Independent Claim & Volunteer Lifecycle:** Each claim tracks its own `CLAIMED → PICKED_UP → DELIVERED` (or `CANCELLED` / `EXPIRED`) state and independent volunteer assignment.
- **Location-Based Discovery & Pagination:** PostGIS `ST_DWithin`/`ST_Distance` (with portable spherical SQL fallback in meters), `NULL`-coordinate safety, and stable paginated feeds (`page`, `limit` up to 100).
- **Safe Automated Expiry:** Transactional `SKIP LOCKED` scheduler expires overdue parent donations without reopening claimed/expired food, plus optional claim-hold timeout release while the parent donation remains valid.
- **Redis Cache-Aside with Fail-Open Fallback:** Versioned cache keys invalidate post-commit on mutations; Redis outages degrade transparently to PostgreSQL.
- **Real-Time Tracking & Notifications:** JWT-authenticated Socket.IO rooms (`user:<id>`, `role:<role>`) scope location telemetry (`volunteer.location.<claimId>`) and notifications strictly to authorized participants.
- **Unified Forest Night Ops UI:** Purpose-built role dashboards for **Donors**, **NGOs**, **Volunteers**, and **Admins** plus live maps, impact charts, and profile management.

## 4. Architecture Overview

```
┌───────────────────────────┐       HTTPS + REST / JWT       ┌──────────────────────────────┐
│  React 18 + Vite Frontend │ ◄────────────────────────────► │      NestJS 11 Backend       │
│  Tailwind + Leaflet Maps  │       Socket.IO (JWT Auth)     │  TypeORM + Cron + Swagger    │
└───────────────────────────┘                                └──────────────┬───────────────┘
                                                                            │
                                             ┌──────────────────────────────┼───────────────────────────────┐
                                             ▼                              ▼                               ▼
                              ┌───────────────────────────┐  ┌─────────────────────────────┐  ┌───────────────────────────┐
                              │ PostgreSQL 15 (+ PostGIS) │  │        Redis (Alpine)       │  │   Cloudinary / SMTP       │
                              │ Authoritative Source +    │  │ Cache-Aside Read Discovery  │  │ (Mock mode if unconfigured)│
                              │ Pessimistic Row Locking   │  │ Versioned Keys + Fail-Open  │  └───────────────────────────┘
                              └───────────────────────────┘  └─────────────────────────────┘
```

## 5. Technology Stack

- **Frontend:** React 18, TypeScript, Vite 7, Tailwind CSS, Leaflet (`react-leaflet`), Socket.IO Client, Axios, React Router v6, i18next, Lucide Icons, Vitest + React Testing Library.
- **Backend:** NestJS 11, TypeScript 5, TypeORM (`synchronize: false`), PostgreSQL 15 + PostGIS, Redis (`@redis/client`, `@keyv/redis`), Passport JWT, bcrypt, `class-validator`, `@nestjs/schedule`, Socket.IO, Swagger/OpenAPI.
- **Infrastructure:** Docker & Docker Compose (`mealbridge_internal` bridge network, persistent PostgreSQL volume, internal-only Redis with healthcheck).

## 6. Database Design & Major Entities

| Table | Entity | Purpose |
| :--- | :--- | :--- |
| `user` | `User` | Accounts for `DONOR`, `NGO`, `VOLUNTEER`, `ADMIN`; verification, active status, volunteer availability & coordinates, karma/badges. *(No NGO intake capacity limits.)* |
| `donation` | `Donation` | Original surplus listing (`quantity`, `claimedQuantity`, `pickedUpQuantity`, `deliveredQuantity`, food safety metadata, nullable coordinates, `expiryTime`, aggregate `status`). |
| `donation_claim` | `DonationClaim` | Individual NGO allocation (`donationId`, `ngoId`, `volunteerId`, `quantity`, claim `status`, timestamps, optional `expiresAt`). |
| `admin_audit_log` | `AdminAuditLog` | Mandatory-reason audit log for administrator donation status overrides. |
| `donation_feedback` | `DonationFeedback` | Ratings submitted by NGOs with delivered claims. |
| `support_ticket` / `flagged_donation` | `SupportTicket`, `FlaggedDonation` | Moderation and user support workflows. |
| `user_notification` | `UserNotification` | Persistent per-user notification history. |

**Key Constraints & Indexes:**
- PostgreSQL `CHECK` constraints ensure `"quantity" > 0` on both `donation` and `donation_claim`, and `"claimedQuantity" >= 0 AND "claimedQuantity" <= "quantity"` on `donation`.
- Indexes cover `("status", "expiryTime")`, `("createdAt" DESC, "id" DESC)`, `("donorId")`, `("latitude", "longitude")`, `("role", "isActive", "isVerified", "isAvailable")`, and `donation_claim` indexes on `("donationId", "status")`, `("ngoId", "createdAt" DESC, "id" DESC)`, `("volunteerId", "status")`, and `("status", "expiresAt")`.

## 7. Donation Lifecycle & Partial-Claim Workflow

- **Individual Claim (`DonationClaimStatus`):**
  - `CLAIMED → PICKED_UP → DELIVERED`
  - `CLAIMED → CANCELLED` (exact-once release by owning verified NGO or owning Donor while parent donation is still valid)
  - `CLAIMED → EXPIRED` (releases quantity only if individual claim timed out while parent donation remains valid; never reopens expired parent donations)
- **Parent Donation (`DonationStatus`):**
  - `AVAILABLE` → No active or delivered claims (`claimedQuantity = 0`).
  - `PARTIALLY_CLAIMED` → `0 < claimedQuantity < quantity`, `deliveredQuantity = 0`.
  - `FULLY_CLAIMED` → `claimedQuantity = quantity`, `deliveredQuantity = 0`.
  - `PARTIALLY_DELIVERED` → At least one claim `DELIVERED`, while remaining quantity `> 0` or open claims remain.
  - `DELIVERED` → `deliveredQuantity > 0`, `remainingQuantity = 0`, and zero open claims.
  - `EXPIRED` → Parent donation past `expiryTime` or admin-expired (terminal for new claims).

## 8. Redis Caching Strategy

- **Cache-Aside on Discovery Reads (`GET /donations`):** Cache keys embed version + filter dimensions (`donations:list:v<ver>:s=<statuses>:ft=<foodType>:geo=<lat,lng,radiusMeters>:p=<page>:l=<limit>`, 60s TTL).
- **Privacy Guarantee:** Cached list entries include only public donation summaries and aggregate quantities (`remainingQuantity`, `claimedQuantity`), omitting private participant contact details and claim lists.
- **Post-Commit Invalidation:** `clearDonationCache()` increments the namespace version (`INCR`) and removes `donations:list:*` keys strictly after database transaction commits on donation creation, claim creation, cancellation, status transition, admin override, or expiry.
- **Fail-Open Behaviour:** Redis startup, read, write, and pattern-invalidation failures log a warning and fall back cleanly to PostgreSQL (source of truth).

## 9. Atomic Claiming & Concurrency Handling

1. All claim creations, cancellations, deliveries, and expiries run inside ACID PostgreSQL transactions.
2. Parent `Donation` rows are locked first using `pessimistic_write` (`FOR UPDATE`), followed by deterministic UUID-ordered `User` locks and `DonationClaim` locks ordered by `id ASC` to prevent deadlocks.
3. Remaining quantity (`totalQuantity - sum(CLAIMED | PICKED_UP | DELIVERED)`) is recalculated inside the transaction; overclaiming fails deterministically with `HTTP 409 Conflict`.
4. Cache invalidation, Socket.IO broadcasts, and persisted notifications execute **strictly after transaction commit**.

## 10. Authentication & Authorization

- **JWT & Password Hashing:** Passwords hashed with `bcrypt` (`10` rounds); Bearer JWT validated against active DB users via `JwtStrategy` (`user.isActive` checked on both login and token validation).
- **Self-Registration Hardening:** `POST /auth/register` restricts self-assigned roles to `DONOR`, `NGO`, and `VOLUNTEER` (blocking `ADMIN` self-registration) and enforces 5 MB MIME/extension validation on uploaded certificates.
- **Role & Ownership Guards:**
  - `AdminController`: protected by `JwtAuthGuard` + `RolesGuard` (`ADMIN` only).
  - Claims: NGOs manage only their own claims; Volunteers access/update only claims where `claim.volunteerId === authenticatedUserId`.
  - Handover contact fields (`phone`, `vehicleNumber`) are visible only to Admins or active-handover participants via `response.sanitizer.ts`.
- **Transport & Brute-Force Hardening:** ValidationPipe (`whitelist: true, forbidNonWhitelisted: true`), CORS origin allowlist from `FRONTEND_URL` (HTTP + WebSocket), security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, etc.), and auth endpoint rate limiting (`AUTH_RATE_LIMIT_MAX`).

## 11. Docker Setup Instructions

```bash
# 1. Copy environment template and configure values
cp .env.example .env

# 2. Start PostgreSQL (PostGIS), Redis, Backend, and Frontend
docker compose up --build

# Optional: include pgAdmin debug interface on port 5050
docker compose --profile tools up --build
```

Redis runs strictly on the internal `mealbridge_internal` Docker network with no public host port exposed, health checks enabled, and non-persistent LRU caching (`--save "" --appendonly no`). PostgreSQL data persists in the `postgres_data` named volume.

## 12. Environment Variable Setup

See [`.env.example`](./.env.example) for the complete annotated template. Key variables:

| Variable | Description | Example / Default |
| :--- | :--- | :--- |
| `DATABASE_HOST`, `DATABASE_PORT` | PostgreSQL connection | `postgres` / `5432` |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | Database credentials | `surplus_db` |
| `REDIS_HOST`, `REDIS_PORT` | Redis cache host & port | `redis` / `6379` |
| `JWT_SECRET` | Strong random signing secret | Min 32 chars (never commit) |
| `FRONTEND_URL` | Comma-separated allowed CORS origins | `http://localhost:5173` |
| `AUTH_RATE_LIMIT_MAX` | Max login/register attempts per 15 min per IP | `30` |

## 13. Local Development Instructions

```bash
# Terminal 1 — Backend
cd backend
npm install
npm run migration:run
npm run start:dev

# Terminal 2 — Frontend
cd frontend
npm install
npm run dev
```

*Requires running PostgreSQL (PostGIS optional; spherical SQL fallback activates automatically) and Redis instances configured via `backend/.env` / `.env`.*

## 14. Testing Instructions

```bash
# Backend unit tests
cd backend
npx jest --runInBand

# Backend PostgreSQL, Redis, WebSocket, and full HTTP E2E suites
npx jest --config ./test/jest-e2e.json --runInBand --forceExit

# Frontend Vitest suite, ESLint, and production build
cd ../frontend
npm run test:run
npm run lint
npm run build
```

## 15. API Documentation & Swagger

Interactive Swagger documentation is available when the backend is running at:

- **`http://localhost:3000/api`**

Core Phase 4 endpoints include:
- `POST /donations/:id/claims` — Create a partial or full NGO claim
- `GET /donations/:id/claims` — Inspect role-scoped claims on a donation
- `GET /donations/my-claims` — Authenticated NGO's claims & statuses
- `GET /donations/my-donations` — Authenticated Donor's listings & multi-NGO allocations
- `GET /donations/my-deliveries` — Authenticated Volunteer's assigned claims
- `PATCH /claims/:claimId/status` | `PATCH /claims/:claimId/deliver` — Volunteer claim fulfillment
- `DELETE /claims/:claimId` — Cancel unpicked claim and release quantity

## 16. Screenshots

*Placeholders for deployment / portfolio screenshots:*

| View | Screenshot Placeholder |
| :--- | :--- |
| Public Landing Page | `![MealBridge Landing](./docs/screenshots/landing.png)` |
| NGO Partial-Claim Feed | `![NGO Dashboard](./docs/screenshots/ngo-dashboard.png)` |
| Donor Multi-NGO Breakdown | `![Donor Dashboard](./docs/screenshots/donor-dashboard.png)` |
| Volunteer Claim Fulfillment | `![Volunteer Dashboard](./docs/screenshots/volunteer-dashboard.png)` |
| Admin Donation & Claims Modal | `![Admin Dashboard](./docs/screenshots/admin-dashboard.png)` |

## 17. Deployment & Known Limitations

- **Database Schema:** Run `npm run migration:run` inside `backend` before starting production containers; `synchronize` is permanently `false`.
- **Rate Limiting Scope:** The built-in auth rate limiter tracks per-process memory; multi-instance horizontal scaling should back rate limiting with Redis or an ingress WAF.
- **Media / Email Fallbacks:** Cloudinary and SMTP fall back to console/mock modes automatically when credentials are omitted for local `$0` development; configure real credentials before production launch.
- **Geospatial Extension:** Native PostGIS (`postgis/postgis:15-3.3` in Docker) uses `ST_DWithin`/`ST_Distance`; hosts without PostGIS fall back transparently to a clamped spherical SQL meter query.
