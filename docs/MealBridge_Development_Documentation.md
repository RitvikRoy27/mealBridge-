# MealBridge – Food Donation & Redistribution Platform
### Complete Project Development Journey, Architecture & Technical Documentation

---

## 1. Project Introduction

**MealBridge** is a full-stack web platform built to coordinate the timely collection and redistribution of surplus edible food. It brings together four operational roles on a single unified system:

- **Food Donors** (restaurants, caterers, food businesses, and individual providers) who publish surplus food listings with food-safety metadata, quantities, pickup coordinates, and expiry windows.
- **Non-Governmental Organizations (NGOs)** that browse nearby or platform-wide listings, claim full or partial food quantities after admin verification, and track incoming deliveries.
- **Volunteers** who receive mission assignments, navigate between donor pickup points and NGO drop-off locations, share live GPS coordinates, and confirm pickups and deliveries.
- **Administrators** who verify NGO registrations, monitor platform donations and claims, moderate flagged food reports, resolve support tickets, enforce donor policy compliance through blacklisting, and inspect audit trails.

By combining relational PostgreSQL persistence, PostGIS geospatial discovery, Redis read-through caching, Socket.IO real-time updates, and OpenStreetMap/Nominatim mapping in a containerized multi-service stack, MealBridge provides an auditable workflow from food preparation to final delivery.

---

## 2. Problem Identification and Motivation

Surplus food from restaurants, events, and institutional kitchens frequently goes unutilized due to coordination gaps rather than lack of need:

- **Fragmented donor–NGO outreach:** Donors often rely on ad-hoc phone calls or informal messages to find organizations capable of collecting perishable food before it spoils.
- **Absence of centralized discovery:** NGOs lack a unified, searchable view of nearby available food quantities, categories, and remaining safe-consumption windows.
- **Rigid whole-lot allocation:** Large donations (such as bulk catering surpluses) cannot always be handled by a single small shelter, causing waste when partial allocation is unsupported.
- **Uncoordinated pickup and delivery handoffs:** Without structured courier assignments, live location visibility, and step-by-step destination handoffs, volunteers and receiving organizations struggle to synchronize arrivals.
- **Lack of lifecycle visibility and accountability:** Manual coordination leaves donors, NGOs, and oversight teams without reliable status timelines, concurrency safeguards, or tamper-resistant audit records.

A centralized web application with strict backend state management, geospatial queries, and real-time event broadcasting addresses these operational bottlenecks directly.

---

## 3. Problem Statement

**Problem Statement:** Food providers regularly generate perishable surplus while community organizations face supply shortages because no centralized system reliably coordinates real-time discovery, concurrent partial allocation, volunteer pickup/delivery tracking, and administrative oversight. **MealBridge** provides a role-based digital platform where donors publish verified surplus listings, NGOs claim full or partial quantities atomically, volunteers execute and broadcast two-stage pickup and delivery handoffs, and administrators audit and moderate platform operations.

### Primary Project Objectives

1. **Simplify food donation creation** with built-in food-safety validation rules, manual address search, and GPS-based pickup pinning.
2. **Improve donation discovery** through paginated listings and PostGIS radius filtering sorted by distance and creation order.
3. **Coordinate NGO claiming and volunteer delivery** via automatic volunteer selection and claim-specific assignment tracking.
4. **Support partial donation allocation** so multiple NGOs can safely claim independent portions from a single donation without overclaiming.
5. **Maintain reliable donation records** using PostgreSQL transactions, row-level locks, decimal numeric transformers, and non-destructive state transitions.
6. **Provide real-time updates** over authenticated Socket.IO connections for new listings, claims, cancellations, assignments, notifications, and live GPS coordinates.
7. **Enable location-based discovery and navigation** using OpenStreetMap, Leaflet, Nominatim geocoding, and two-stage turn-by-turn external direction links.
8. **Ensure secure role-based access** across all HTTP endpoints and WebSocket events with strict response sanitization and administrative audit logs.

---

## 4. Requirement Analysis

### 4.1 Functional Requirements

| Role | Functional Capabilities |
|---|---|
| **Donor** | Register and log in via JWT; create food donations with food category, decimal quantity, hygiene checklist, preparation/expiry timestamps, and GPS/manual pickup address; view per-NGO claim breakdown and remaining quantity; soft-cancel eligible listings before pickup; view personal donation history and donor restriction notices. |
| **NGO** | Register with verification certificate upload; browse available and partially claimed food; filter by food type or location radius; claim full or partial quantities; track active claims (`Awaiting Pickup`, `Waiting for Delivery`, `Delivered`, `Cancelled`, `Expired`); cancel unpicked claims to return quantity to the pool; view live volunteer coordinates. |
| **Volunteer** | Toggle availability (`isAvailable`) for new automatic assignments while keeping active missions accessible; view assigned claims via `GET /donations/my-deliveries`; share persistent live GPS coordinates across internal dashboard navigation; navigate Stage A (donor pickup) and Stage B (NGO drop-off); mark `PICKED_UP` and `DELIVERED`. |
| **Administrator** | Review and verify pending NGOs; manage user accounts (`ACTIVE`, `Suspended`, `BLACKLISTED`); filter `DONOR`, `NGO`, `VOLUNTEER`, `Active Donors`, and `Blacklisted Donors`; blacklist/unblacklist donors with mandatory reason and audit history; browse donations with `All`, `Processing`, `Delivered`, `Expired`, and `Cancelled` filters; inspect donation details and per-claim allocations; execute audited status overrides; review flagged food and support tickets. |

### 4.2 Non-Functional Requirements

- **Security:** Statically typed DTO whitelisting, `bcrypt` password hashing, JWT authentication on REST routes and WebSocket handshakes, strict role/ownership authorization, HTTP security headers, login/register rate limiting, and explicit participant response sanitization.
- **Data Consistency:** Serializable PostgreSQL row-level locking (`pessimistic_write`) inside ACID transactions for claims, status transitions, cancellations, expiry sweeps, and donor blacklisting.
- **Reliability:** Redis cache failures degrade gracefully to PostgreSQL (`fail-open`); optional SMTP and Cloudinary integrations fall back safely without crashing core workflows.
- **Performance:** Server-side pagination (default limit 20, capped at 100), targeted PostgreSQL partial and composite indexes, PostGIS geography indexing/queries, and TTL-based Redis list caching.
- **Scalability Considerations:** Stateless JWT authentication, namespace-versioned cache invalidation keys, and decoupled event emission allow horizontal API scaling with shared PostgreSQL and Redis state (noting in-memory auth rate limits and single-node Socket.IO adapter as current single-instance boundaries).
- **Maintainability:** Modular NestJS domain modules, typed React contexts/services, shared UI primitives (`OpsHeader`, `KpiStrip`, `StatusPill`, `PickupLocationDisplay`), ESLint/TypeScript enforcement, and reversible TypeORM migrations (`synchronize: false`).
- **Responsive UI & Containerization:** Responsive dark-themed Forest Night Ops React interface across desktop and mobile viewports; reproducible local orchestration via Docker Compose.

---

## 5. System Architecture and Technology Selection

MealBridge follows a decoupled client–server architecture containerized with Docker Compose.

### Technology Stack

| Technology | Purpose in MealBridge | Why It Is Used |
|---|---|---|
| **React 18** | Role-based SPA dashboards and forms | Component reuse across Donor, NGO, Volunteer, and Admin workspaces with hook-driven state and Context persistence. |
| **TypeScript** | End-to-end static typing (frontend & backend) | Catches API contract, DTO, and UI state mismatches at compile time. |
| **Vite** | Frontend development server & bundler | Fast HMR during containerized development and optimized production ES bundle builds. |
| **Tailwind CSS** | Design system styling & responsive layout | Consistent Forest Night Ops dark color tokens, spacing, and mobile-responsive grids without custom CSS bloat. |
| **React Hooks** | Stateful UI, effects, and live tracking context | Enables persistent `LiveTrackingContext` state and predictable data synchronization across route transitions. |
| **Socket.IO Client** | Real-time frontend subscriptions & GPS emits | Maintains authenticated persistent WebSocket channels for live notifications and courier coordinates. |
| **Leaflet & react-leaflet** | Interactive pickup picker & live tracking maps | Zero-cost open mapping library supporting click-to-pin, markers, and route polylines. |
| **OpenStreetMap & Nominatim** | Map tiles plus forward/reverse geocoding | Free, API-keyless map rendering and address/coordinate resolution with client caching and throttling. |
| **Node.js (20 Alpine)** | Backend runtime environment | Unified TypeScript runtime across API controllers, WebSocket gateway, and scheduled tasks. |
| **NestJS 11** | Modular backend REST & WebSocket framework | Structured dependency injection, guards, pipes, Swagger decorators, and cron scheduling. |
| **TypeORM** | Relational ORM & schema migrations | Entity mapping, transaction management, row-level locking, numeric transformers, and reversible migrations. |
| **Passport.js & JWT** | Request authentication strategy | Verifies signed bearer tokens (`JwtStrategy` / `JwtAuthGuard`) across protected routes. |
| **bcrypt** | Password hashing | Salted adaptive hashing (`saltRounds = 10`) prevents plaintext password storage. |
| **Socket.IO** | Authenticated bidirectional WebSocket server | Room-scoped real-time delivery tracking (`user:<id>`, `role:ADMIN`) and donation lifecycle broadcasts. |
| **Swagger / OpenAPI** | Interactive API documentation (`/api`) | Documents DTO contracts, query filters, response codes, and bearer auth schemas directly from decorators. |
| **NestJS Schedule** | Background cron execution (`*/5 * * * *`) | Periodically transitions overdue donations and timed claims to `EXPIRED`. |
| **PostgreSQL 15** | Primary transactional database | Enforces ACID guarantees, foreign keys, `CHECK` constraints, and `SELECT ... FOR UPDATE` concurrency safety. |
| **PostGIS 3.3** | Geospatial SQL extension | Computes accurate earth-surface distances via `ST_DWithin` and `ST_Distance` on `geography` points. |
| **Redis** | Cache-aside store for donation discovery feeds | Absorbs repeated read-heavy discovery queries via versioned JSON caching with automatic fail-open fallback. |
| **Docker & Compose** | Multi-container service orchestration | Runs isolated, reproducible database, cache, API, and frontend containers with health checks and persistent storage. |
| **Cloudinary** | Optional food & certificate image storage | Streams uploaded images to CDN storage with deterministic mock fallback in local environments. |
| **Nodemailer (SMTP)** | Optional transactional email notifications | Sends NGO approval and support ticket emails via SMTP when configured, logging safely when omitted. |

### 5.1 Architecture Diagram

```mermaid
flowchart LR
    subgraph Clients["Role-Based Clients (React 18 + Vite + Tailwind)"]
        Donor["Food Donor"]
        NGO["Verified NGO"]
        Vol["Volunteer Courier"]
        Admin["System Admin"]
    end

    subgraph Frontend["Frontend Container (mealbridge_frontend :5173)"]
        UI["Dashboards & LiveTrackingContext"]
        Geo["Nominatim Geocoding Client Cache"]
        Leaflet["Leaflet / OSM Maps"]
    end

    subgraph Backend["NestJS Backend Container (mealbridge_backend :3000)"]
        API["REST Controllers + ValidationPipe + RolesGuard"]
        Svc["Donations / Auth / Admin Services"]
        Cron["@Cron Expiry & Alert Jobs"]
        WS["EventsGateway (JWT Handshake Auth)"]
    end

    subgraph DataInfra["Data & Cache Containers"]
        PG[("PostgreSQL 15 + PostGIS\n(mealbridge_db :5432)\n[food-redistribution-platform_postgres_data]")]
        Redis[("Redis Cache\n(mealbridge_redis :6379)")]
    end

    subgraph External["External / Optional Services"]
        Nom["Nominatim OSM API"]
        Cloud["Cloudinary / SMTP"]
    end

    Donor & NGO & Vol & Admin --> UI
    UI <-->|"HTTPS/REST (Bearer JWT)"| API
    UI <-->|"Socket.IO (Auth JWT)"| WS
    UI --> Geo
    UI --> Leaflet
    Geo -->|"Throttled Search / Reverse"| Nom
    API --> Svc
    Cron --> Svc
    Svc <-->|"ACID TX + Row Locks + Spatial SQL"| PG
    Svc <-->|"Cache-Aside + Version Bump"| Redis
    Svc -->|"Post-Commit Events"| WS
    API -.->|"Optional Media / Email"| Cloud
```

**Data Flow Summary:** Clients interact with `mealbridge_frontend`, which sends authenticated REST requests to `mealbridge_backend` and maintains a JWT-authenticated Socket.IO connection. Read-heavy discovery queries (`GET /donations`) check `mealbridge_redis` first; on cache miss or Redis outage, `DonationsService` queries `mealbridge_db` (PostgreSQL + PostGIS). All mutations execute inside PostgreSQL transactions using row-level locks, after which cache namespace versions are incremented and notifications/events are emitted through `EventsGateway`.

### 5.2 Database Design

MealBridge stores its domain model across nine TypeORM entities mapped with `synchronize: false` and explicit migrations:

- **`User` (`user`)**: Stores identity (`id`, `email`, `password` bcrypt hash, `role`: `DONOR | NGO | VOLUNTEER | ADMIN`), account lifecycle (`isVerified`, `isActive`), donor blacklisting state (`isBlacklisted`, `blacklistReason`, `blacklistedBy`, `blacklistedAt`, `unblacklistedBy`, `unblacklistedAt`), profile/location (`organizationName`, `phone`, `address`, `latitude`, `longitude`, `certificateUrl`), volunteer fields (`vehicleType`, `vehicleNumber`, `isAvailable`), and gamification (`trustScore`, `karmaPoints`, `badges`).
- **`Donation` (`donation`)**: Represents the parent surplus food posting (`name`, `foodType`, `hygiene` JSON, `unit`, `preparationTime`, `expiryTime`, nullable `latitude`/`longitude`, `address`, `imageUrls`), numeric aggregate columns using `decimal(10,2)` (`quantity`, `claimedQuantity`, `pickedUpQuantity`, `deliveredQuantity`), `status` (`AVAILABLE`, `PARTIALLY_CLAIMED`, `FULLY_CLAIMED`, `PARTIALLY_DELIVERED`, `DELIVERED`, `EXPIRED`, `CANCELLED`, plus legacy `CLAIMED`, `PICKED_UP`), lifecycle timestamps (`claimedAt`, `pickedUpAt`, `deliveredAt`, `cancelledAt`, `estimatedPickupTime`), and `donorId` relation.
- **`DonationClaim` (`donation_claim`)**: Represents an individual NGO's partial or full allocation against a parent `Donation`. Contains `donationId` (`ON DELETE CASCADE`), `ngoId`, `volunteerId`, `quantity` (`decimal(10,2)` with `CHECK ("quantity" > 0)`), `status` (`CLAIMED`, `PICKED_UP`, `DELIVERED`, `CANCELLED`, `EXPIRED`), and timestamps (`claimedAt`, `estimatedPickupTime`, `expiresAt`, `pickedUpAt`, `deliveredAt`, `cancelledAt`, `expiredAt`).
  - *Why `DonationClaim` was introduced:* Storing only `claimedById` and `volunteerId` on `Donation` prevented more than one NGO from claiming shares of a donation or assigning independent volunteers and delivery lifecycles per portion. Moving per-NGO allocation and courier progress into `DonationClaim` keeps the parent `Donation` as the authoritative supply pool (`claimedQuantity <= quantity`) while letting multiple NGOs claim, cancel, or receive deliveries independently.
- **`DonorBlacklistAudit` (`donor_blacklist_audit`)**: Immutable chronological log (`id`, `donorId`, `adminId`, `action`: `BLACKLISTED | UNBLACKLISTED`, `reason`, `createdAt`) preserving repeated administrative restrictions and restorations.
- **`AdminAuditLog` (`admin_audit_log`)**: Records explicit admin overrides and cancellations (`adminId`, `donationId`, `previousStatus`, `newStatus`, `reason`, `createdAt`).
- **Supporting Operational Entities**: `SupportTicket` (`OPEN | IN_PROGRESS | RESOLVED | CLOSED` with priority and `adminNote`), `FlaggedDonation` (`FLAGGED | APPROVED | REJECTED | ESCALATED` moderation queue), `DonationFeedback` (1–5 rating and comment linked to `donationId` and `ngoId`), and `UserNotification` (persisted per-user inbox items).

---

## 6. Complete Development Journey

### Phase 1 – Donation Data Integrity and Concurrency Management

- **Objective:** Eliminate race conditions during simultaneous NGO claims, fix decimal arithmetic errors, persist volunteer assignments atomically, and defer side effects until transaction commit.
- **Problem Addressed:** Concurrent claim requests could previously both read an available donation and succeed, PostgreSQL `decimal` columns hydrated as strings caused concatenation/rounding bugs, `volunteerId` and `estimatedPickupTime` could drift outside the claim write, and Socket.IO events fired inside unrolled transactions.
- **Technical Implementation:** Wrapped claiming in `manager.transaction` with `pessimistic_write` locks (`Donation` → `User` → `DonationClaim[]`), added `decimalNumericTransformer` and `roundToTwoDecimals` for exact `numeric(10,2)` math, persisted `volunteerId`, `claimedAt`, and `estimatedPickupTime` atomically inside the same transaction, and moved `clearDonationCache()`, `eventsGateway.emitDonationClaimed()`, `emitVolunteerAssigned()`, and `emitNotification()` strictly post-commit.
- **Engineering Decisions:** Enforced a deterministic row-lock ordering across all write paths so concurrent transactions serialize cleanly without deadlocks.
- **Concepts Used:** PostgreSQL `FOR UPDATE` pessimistic locking, ACID transactions, TypeORM `ValueTransformer`, and post-commit domain events.
- **Result:** Under concurrent PostgreSQL E2E tests, competing claim requests safely serialize—preventing double allocation and guaranteeing failed transactions emit zero events or cache mutations.

### Phase 2 – Authorization, State Machine and WebSocket Security

- **Objective:** Enforce strict server-side lifecycle transitions, role ownership checks, response sanitization, and authenticated Socket.IO connections.
- **Problem Addressed:** Client-supplied statuses could bypass intermediate lifecycle stages, volunteers could access missions not assigned to them, user fields needed explicit response scoping, and WebSocket handshakes lacked JWT verification.
- **Technical Implementation:** Implemented `ALLOWED_CLAIM_TRANSITIONS` (`CLAIMED → PICKED_UP | CANCELLED`, `PICKED_UP → DELIVERED`; terminal `DELIVERED`, `CANCELLED`, `EXPIRED`) and explicit `AdminOverrideStatusDto` audit logging. Updated `JwtAuthGuard` and `RolesGuard`, restricted volunteer pickup/delivery transitions to `claim.volunteerId === authenticatedUserId`, added `sanitizeUserForPublicOrParticipant`, `sanitizeDonationResponse`, and `sanitizeClaimResponse` projections, and configured `EventsGateway.afterInit` middleware (`authenticateSocket`) to validate JWTs, check active user status in PostgreSQL, join user/role rooms (`user:<id>`, `role:ADMIN`), and verify assignment ownership on `volunteer.shareLocation`.
- **Engineering Decisions:** Separated **authentication** (who the user is, proven by verified JWT + active `User` lookup) from **authorization** (what the user can mutate, derived from server-side DB relationships such as `donation.donorId`, `claim.ngoId`, and `claim.volunteerId`), and required Admins to use `PATCH /admin/donations/:id/override-status` with mandatory audit reasons rather than unrestricted status endpoints.
- **Concepts Used:** Finite state machines, RBAC, whitelist DTO validation (`forbidNonWhitelisted`), response projections, and Socket.IO handshake middleware.
- **Result:** Unauthorized REST mutations and unauthenticated/spoofed WebSocket connections are rejected with `403`, `400`, or `Unauthorized` errors while participant contact fields remain restricted to active handovers and admins.

### Phase 2B – Frontend Integration and Role-Based Workflows

- **Objective:** Align all four React dashboards cleanly with the hardened Phase 2 APIs and role authorization rules.
- **Problem Addressed:** Admin donation detail inspection needed focused donation-scoped participants without overfetching unrelated users; volunteer pickup requests needed exact claim/donation delivery context via `GET /donations/my-deliveries`; short `#` identifiers needed clear labeling (`Donation ID`) instead of ambiguity; and volunteer availability toggling needed clear semantics (`Available for new assignments` without blocking already-assigned missions).
- **Technical Implementation:** Added focused `AdminDashboard` `DonationDetailModal` consuming `GET /donations/:id`, switched `VolunteerDashboard` to `getMyDeliveries()` while passing `claimId` and `DONATION` status payloads properly, clarified the volunteer availability control and backend selection filter (`isAvailable = true`), and standardized `LoadingState`, `EmptyState`, and `ErrorState` components.
- **Result:** Each role sees a cohesive Forest Night Ops dashboard with working pickup/delivery transitions, isolated Admin donation inspection, and consistent `Donation ID` labeling.

### Phase 3 – Performance, Location and Expiry Management

- **Objective:** Fix spatial discovery, add bounded pagination and database indexes, strengthen transactional expiry handling, introduce Redis cache-aside caching, and remove NGO intake capacity limits.
- **Problem Addressed:** Unbounded donation queries loaded full tables without pagination or indexes; distance queries needed accurate geography calculations handling nullable coordinates; concurrent cron runs risked duplicate expiry notifications; and artificial NGO daily capacity fields (`dailyIntakeCapacity`, `currentIntakeLoad`) complicated claiming unnecessarily.
- **Technical Implementation:**
  - Removed NGO capacity columns and restrictions via reversible migration `RemoveNgoIntakeCapacity1766300000000`.
  - Added pagination (`page`, `limit` default 20 / max 100, stable `ORDER BY ... id`) and composite/partial indexes (`AddPhase3LocationAndIndexes1766310000000`).
  - Implemented `ST_DWithin` / `ST_Distance` on PostGIS `::geography` (meters) with bounding-box + Haversine fallback (`6371000 * acos(...)`) when PostGIS is unavailable, keeping donations without coordinates excluded from radius filtering while visible in normal feeds.
  - Hardened `expireOverdueDonations` using `SET LOCK ... SKIP LOCKED` inside transactions.
  - Added `mealbridge_redis` and `RedisService` using namespace-versioned cache keys (`donations:cache:version`, 60s TTL, key parameters including status/foodType/geo/page/limit) with fail-open try/catch fallback so PostgreSQL remains authoritative even if Redis is offline.
- **Result:** Spatial queries, paginated feeds, cron expiry, and Redis cache hits/invalidations operate reliably under real PostgreSQL/PostGIS + Redis tests.

### Phase 4 – Partial Quantity Claiming and Multi-NGO Allocation

- **Objective:** Enable multiple NGOs to claim distinct portions of a single donation simultaneously, each with independent volunteer assignment and delivery status.
- **Problem Addressed:** A single donation could previously only be claimed once as a whole unit, preventing two shelters from splitting a bulk surplus.
- **Technical Implementation:** Added `DonationClaim` entity and migration `AddDonationClaimsPartialAllocation1766400000000` (backfilling legacy single claims non-destructively), new claim endpoints (`POST /donations/:id/claims`, `GET /donations/:id/claims`, `GET /donations/my-claims`, `PATCH /claims/:claimId/status`, `PATCH /claims/:claimId/deliver`, `DELETE /claims/:claimId`), and `recomputeDonationState` to derive parent donation aggregates (`claimedQuantity`, `pickedUpQuantity`, `deliveredQuantity`, `remainingQuantity`) and parent status (`AVAILABLE`, `PARTIALLY_CLAIMED`, `FULLY_CLAIMED`, `PARTIALLY_DELIVERED`, `DELIVERED`, `EXPIRED`)—ensuring a parent donation cannot become `DELIVERED` while any open `CLAIMED`/`PICKED_UP` claim remains. Updated all four dashboards to display remaining available quantities, per-claim inputs, and individual claim progress.
- **Illustrative Allocation Scenario *(example only, not live production data)*:**
  - Suppose a donor posts a donation of **100 units**.
  - **NGO A** claims **40 units** → Parent status becomes `PARTIALLY_CLAIMED` (`claimedQuantity = 40`, `remainingQuantity = 60`), and Claim A receives its own volunteer assignment.
  - **NGO B** claims **35 units** → Parent status remains `PARTIALLY_CLAIMED` (`claimedQuantity = 75`, `remainingQuantity = 25`), and Claim B can be assigned a separate volunteer.
  - The remaining **25 units** remain discoverable for **NGO C** (or additional claims). Even if NGO A's claim is `DELIVERED` (`PARTIALLY_DELIVERED`), the parent stays non-terminal until NGO B's claim finishes or is released and zero unclaimed quantity remains.

### Phase 5 & Final Cleanup – Workflow Improvements, Live Tracking, Administration & Polish

- **Objective:** Resolve end-to-end UX and operational edge cases across donors, NGOs, volunteers, admins, automated tests, and Docker infrastructure.
- **Technical Implementation:**
  - **Donor Workflow:** Added soft cancellation (`PATCH /donations/:id/cancel`, `DELETE /donations/:id`, migration `1766500000000-AddDonationCancellation.ts`) permitting owning Donors or Admins to cancel pre-pickup listings (`AVAILABLE`, `PARTIALLY_CLAIMED`, `FULLY_CLAIMED`) while rejecting listings with any `PICKED_UP`/`DELIVERED` claim, closing open `CLAIMED` claims atomically, invalidating Redis, and notifying NGOs/volunteers post-commit.
  - **NGO Workflow:** Renamed workspace header from `NGO Dispatch` to `NGO`, mapped `DonationClaim.status` accurately to `Awaiting Pickup` (`CLAIMED`), `Waiting for Delivery` (`PICKED_UP`), `Delivered`, `Cancelled`, and `Expired`, displayed both `Claim #` and `Donation ID` alongside Donor/Volunteer cards to resolve cross-role ID confusion, and replaced `"Unknown Location"` strings with `<PickupLocationDisplay>` (stored address → cached Nominatim reverse-geocode → formatted coordinates + `View on Map` link → `"Pickup location not provided"`).
  - **Volunteer Workflow:** Moved `navigator.geolocation.watchPosition` into app/dashboard-level `LiveTrackingContext` (mounted in `DashboardLayout`) with single-watcher guards, permission listener, `localStorage` restoration across refreshes, and automatic stop when active deliveries reach zero or on logout; fixed `NavigationAssist.tsx` to query `getMyDeliveries()` and route **Stage A** (`CLAIMED` → Donor pickup + `"Navigate to Pickup"`) and **Stage B** (`PICKED_UP` → Receiving NGO coordinates/address exposed via sanitizer during active handover + `"In Transit"` + `"Navigate to NGO"`).
  - **Donor Pickup Location:** Added GPS `"Use My Current Location"` and debounced manual address search via Nominatim in `AddFood.tsx`, persisting `address`, `latitude`, and `longitude` through `FormData`.
  - **Admin & Infrastructure Cleanup:** Added Donor Blacklisting (`PATCH /admin/users/:id/blacklist`, `PATCH /admin/users/:id/unblacklist`, `GET /admin/users/:id/blacklist-history`, migration `1766600000000-AddDonorBlacklisting.ts`, `DonorBlacklistAudit` entity, UI confirmation modals & filters) blocking new donations from blacklisted donors without interrupting active pickups or deleting history; added `Processing`/`Delivered`/`Expired`/`Cancelled` filters on Admin Donations + contextual empty states for Flagged Food and Support Tickets; resolved all 5 React Hooks ESLint errors; aligned `realtime-events.e2e-spec.ts` with JWT WebSocket auth; updated `docker-compose.yml` (`name: mealbridge`, `mealbridge_backend`, `mealbridge_frontend`, `mealbridge_db`, `mealbridge_redis`, `mealbridge_pgadmin`) preserving external PostgreSQL volume `food-redistribution-platform_postgres_data`; and updated `scripts/backup_db.sh` to target `mealbridge_db`.

---

## 7. Complete Application Workflow

1. **Donor posts surplus food:** Donor authenticates, enters food metadata, chooses pickup location via GPS or Nominatim manual search/map pin, and submits `POST /donations`. `DonationsService.create` checks `donor.isActive` and `!donor.isBlacklisted`, validates food-safety expiry rules, saves the `Donation` inside a transaction, awards donor karma, bumps the Redis namespace version, and broadcasts `donation.created` and notifications via `EventsGateway`.
2. **NGO discovers food:** An NGO queries `GET /donations` (optionally with `latitude`, `longitude`, `radiusMeters`, `foodType`, `page`, `limit`). `DonationsService.findAll` triggers overdue expiry checks, consults `RedisService` cache by parameter-scoped key, and on miss runs a PostGIS `ST_DWithin` / `ST_Distance` query (or paginated SQL fallback) against PostgreSQL.
3. **NGO claims full or partial quantity:** Verified NGO submits `POST /donations/:id/claims` with `quantity`. Inside a transaction (`Donation` → `User` → `DonationClaim[]` row locks), `DonationsService` validates availability, rejects expired/cancelled donations or overclaiming with `400`/`409`, creates a `DonationClaim`, auto-assigns the nearest active available volunteer (`isAvailable = true`), updates parent aggregate columns (`claimedQuantity`, `status`), and post-commit bumps Redis cache and emits `donation.claimed`, `volunteer.assigned`, and notifications.
4. **Volunteer picks up and shares live GPS:** Assigned volunteer views the claim in `VolunteerDashboard` / `NavigationAssist` (Stage A: Donor pickup), starts live sharing in `VolunteerTracking` (`LiveTrackingContext`), and drives coordinates over authenticated Socket.IO (`volunteer.shareLocation`), which `EventsGateway` verifies against `claim.volunteerId` before forwarding to authorized donor/NGO/admin rooms. On arrival, volunteer marks the claim `PICKED_UP` (`PATCH /claims/:claimId/status`).
5. **Delivery completion & monitoring:** NGO sees status change to `Waiting for Delivery`, and volunteer's `NavigationAssist` automatically switches to Stage B (Receiving NGO drop-off destination). Once delivered (`DELIVERED`), karma points are awarded post-commit, `LiveTrackingContext` stops broadcasting if no active claims remain, and both claim and parent donation statuses reflect completion. Meanwhile, Admins inspect donations, claims, blacklists, flagged food, and support tickets from `/admin-dashboard`.

---

## 8. Security Implementation

- **Authentication & Password Storage:** Passwords hashed via `bcrypt` (cost 10); login issues 7-day HS256 JWTs signed with `JWT_SECRET`, validated via `PassportModule` (`JwtStrategy` + `JwtAuthGuard`).
- **Role-Based Access Control (RBAC):** `RolesGuard` restricts `/admin/*` endpoints to `UserRole.ADMIN`. Relationship ownership checks in `DonationsService` and `EventsGateway` enforce donor ownership, verified active NGO status (`isVerified && isActive`), and strict per-claim volunteer ownership (`claim.volunteerId === req.user.userId`).
- **WebSocket Handshake Security:** `EventsGateway.afterInit` verifies bearer/auth tokens on every Socket.IO handshake, re-queries active `User` state in PostgreSQL, and blocks unauthenticated, invalid-token, or inactive-account connections before joining rooms.
- **Input Validation & Mass-Assignment Protection:** Global `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })` strips unknown fields and rejects unexpected payload keys (`400 Bad Request`).
- **Security Headers & Rate Limiting:** Custom Express middleware in `main.ts` disables `x-powered-by`, sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Resource-Policy`, and production `Strict-Transport-Security`, and rate-limits `POST /auth/login` and `POST /auth/register` (default 30 requests per 15-minute window, in-memory per instance). CORS restricts browser origins to `FRONTEND_URL`.
- **Response Sanitization:** Explicit sanitizers strip password hashes everywhere, omit internal admin audit notes (`blacklistReason`, `blacklistedBy`, `unblacklistedBy`) from donor profiles and public listings, and expose phone/vehicle/NGO coordinates only to admins or active handover (`CLAIMED`/`PICKED_UP`) participants.
- **Auditing & Donor Blacklisting:** Administrative overrides (`AdminAuditLog`) and donor blacklist/unblacklist decisions (`DonorBlacklistAudit`) persist immutable history alongside backend-enforced creation/cancellation blocks for blacklisted donors.

*Note on actual boundaries:* Brute-force rate limiting and Socket.IO broadcasts use single-instance in-memory state (no Redis Socket.IO adapter or distributed rate-limit store is configured).

---

## 9. Docker and Application Infrastructure

Docker Compose (`docker-compose.yml`, project name `mealbridge`) orchestrates all runtime dependencies cleanly:

| Service / Container | Image / Build | Purpose & Restart Policy | Persistence & Health Check |
|---|---|---|---|
| `mealbridge_db` | `postgis/postgis:15-3.3` | PostgreSQL 15 + PostGIS spatial database (`restart: always`) | External preserved volume `food-redistribution-platform_postgres_data` → `/var/lib/postgresql/data`; `pg_isready` health check every 10s. |
| `mealbridge_redis` | `redis:alpine` | Ephemeral cache store (`allkeys-lru`, RDB/AOF disabled, `restart: always`) | Internal `mealbridge_internal` network (not publicly bound on host); `redis-cli ping` health check every 10s. |
| `mealbridge_backend` | `backend/Dockerfile` (`target: dev`) | NestJS REST + WebSocket server on port `3000` | Depends on healthy `mealbridge_db` & `mealbridge_redis`; bind-mounts `./backend` and `./shared`. Multi-stage Dockerfile also defines `production` stage. |
| `mealbridge_frontend` | `frontend/Dockerfile` (`target: dev`) | React + Vite dev server on port `5173` | Depends on `mealbridge_backend`; bind-mounts `./frontend`. Multi-stage Dockerfile also serves built assets via `nginx:alpine` in `production` stage. |
| `mealbridge_pgadmin` | `dpage/pgadmin4` | Optional DB inspection UI (`profiles: ["tools"]`, port `5050`) | Starts only when `--profile tools` is explicitly enabled. |

### Essential Docker Compose Operations

- `docker compose up -d` — Builds/starts `mealbridge_db`, `mealbridge_redis`, `mealbridge_backend`, and `mealbridge_frontend` in detached background mode.
- `docker compose ps` — Displays running state, container names, health check status, and mapped ports.
- `docker compose logs --tail=100 mealbridge_backend` — Streams the latest 100 log lines prefixed by `mealbridge_backend |` for diagnostics.
- `docker compose down` — Stops and removes containers and internal networks cleanly **while keeping named/external volumes intact**.
- **Volume Warning:** Never run `docker compose down -v` when database state must be preserved, because `-v` instructs Docker to delete attached Compose volumes. MealBridge explicitly declares `food-redistribution-platform_postgres_data` as `external: true` to guard existing records against accidental project-name resets.

---

## 10. Testing and Verification

Every build, lint, test suite, and infrastructure verification below was executed against the final codebase:

| Verification | Result |
|---|---|
| Backend unit tests | **147/147 passed** (`16/16` suites / `145` tests in `mealbridge_backend` container + `1/1` suite / `2` tests for `src/scripts/backup-script.spec.ts` in WSL2 workspace) |
| Backend E2E tests | **27 passed, 1 skipped** (`6/6` Jest E2E suites completed; 1 `describeIfServer` test in `realtime-events.e2e-spec.ts` skipped because `TEST_API_URL` external server mode was unset) |
| Frontend tests | **106/106 passed** (`24/24` Vitest test files via `--no-file-parallelism`) |
| Backend ESLint | **0 errors, 0 warnings** (`eslint src test`) |
| Frontend ESLint | **0 errors, 33 unused-disable warnings** (`eslint .`; warnings are pre-existing unused disable directives in legacy test/E2E headers) |
| Backend production build | **Passed** (`nest build`) |
| Frontend production build | **Passed** (`tsc -b && vite build`) |
| Docker Compose configuration | **Passed** (`docker compose --profile tools config --quiet`) |
| PostgreSQL backup verification | **Passed** (`docker exec -i mealbridge_db pg_dump -c -U postgres -d surplus_db` produced `83,206`-byte SQL dump; existing rows preserved: `4` users, `1` donation, `1` claim, `7` applied migrations) |

- **Unit & Component Testing:** Jest tests validate service rules (`DonationsService`, `AuthService`, `AdminController`, `EventsGateway`, `RedisService`, `RolesGuard`, `ExpiryAlertService`, `backup-script.spec.ts`); Vitest + React Testing Library validate all 24 frontend suites including `AdminDashboard`, `DonorHome`, `NGODashboard`, `VolunteerDashboard`, `VolunteerTracking`, `NavigationAssist`, `AddFood`, and `Phase5Workflow`.
- **PostgreSQL / Redis / WebSocket E2E Testing:** Runs directly against live PostgreSQL 15 + PostGIS, Redis, and Nest `AppModule` / `EventsGateway`, proving concurrent claiming races, partial claiming, decimal math, spatial distance bounds, cron expiry, donor blacklisting, Redis cache hit/invalidation, and authenticated vs rejected WebSocket handshakes.

---

## 11. Major Engineering Challenges and Solutions

| Challenge | Solution Implemented | Engineering Concept |
|---|---|---|
| Concurrent donation claims risking double allocation | PostgreSQL transactions locking `Donation` → `User` → `DonationClaim[]` via `pessimistic_write` | Pessimistic concurrency control & lock ordering |
| PostgreSQL `decimal(10,2)` hydrating as JS strings | Custom `decimalNumericTransformer` + `roundToTwoDecimals` validation helpers | TypeORM `ValueTransformer` & fixed-precision arithmetic |
| Supporting multiple NGO claims per donation | Added `DonationClaim` child table + `recomputeDonationState` aggregate rollups | One-to-many entity normalization & derived state |
| Coordinating separate couriers per NGO portion | Moved `volunteerId` and status lifecycle onto `DonationClaim`; exposed NGO destination coords only during active handover | Claim-scoped ownership & privacy projection |
| Unauthenticated WebSocket connections & location spoofing | JWT handshake middleware (`authenticateSocket`) + DB assignment check in `volunteer.shareLocation` | WebSocket authentication & resource authorization |
| Redis cache staleness or broker outages | Namespace version bumping (`INCR`) post-commit + fail-open try/catch fallback to PostgreSQL | Cache-aside invalidation & graceful degradation |
| Missing pickup addresses & radius accuracy | PostGIS `ST_DWithin` on `geography` + Haversine fallback + cached Nominatim reverse/forward geocoding | Spatial indexing & throttled external API caching |
| Volunteer GPS stopping on dashboard navigation | Hoisted `watchPosition` singleton into `DashboardLayout`-scoped `LiveTrackingContext` with storage sync | React Context lifecycle & browser geolocation management |
| Concurrent expiry processing duplicating updates | `@Cron('*/5 * * * *')` using `FOR UPDATE SKIP LOCKED` inside transactions | Idempotent batch scheduling & row skipping locks |
| Renaming containers without losing DB data | Declared `food-redistribution-platform_postgres_data` as `external: true` and aligned `backup_db.sh` with `mealbridge_db` | Container volume preservation & disaster recovery |

---

## 12. Key Technical Concepts Applied in MealBridge

- **REST APIs:** Stateless resource endpoints (`/donations`, `/claims`, `/admin`, `/auth`, `/support/tickets`) documented with Swagger and validated via `ValidationPipe`.
- **JWT (JSON Web Tokens):** Signed bearer credentials containing `{ sub, email, role }`, verified on both HTTP guards and Socket.IO handshakes.
- **Authentication vs. Authorization:** `JwtAuthGuard` authenticates *who* calls the endpoint; `RolesGuard`, `isVerified`, `!isBlacklisted`, and DB participant checks (`donorId`, `ngoId`, `volunteerId`) authorize *what* action they may perform.
- **Database Transactions & ACID Properties:** `manager.transaction` ensures donation aggregate columns, claim rows, karma updates, and audit logs succeed or roll back atomically.
- **Race Conditions & Pessimistic Locking:** `SELECT ... FOR UPDATE` (`pessimistic_write`) forces competing NGO claim or donor cancellation requests to wait on the parent `Donation` row rather than reading stale remaining quantities.
- **Redis Cache-Aside & Invalidation:** `DonationsService.findAll` reads Redis first, populates on miss (60s TTL), and invalidates cleanly post-commit via monotonic `donations:cache:version` increments.
- **WebSockets:** Persistent Socket.IO transport enables low-latency push updates (`donation.created`, `donation.claimed`, `donation.cancelled`, `volunteer.assigned`, `volunteer.location.<id>`, `notification`) into authenticated user/role rooms.
- **Geospatial Queries & Database Indexes:** PostGIS `ST_DWithin` filters coordinates within meter radii supported by partial spatial, status/expiry, and foreign-key indexes.
- **Docker Images, Containers & Volumes:** Immutable multi-stage Docker images instantiate isolated containers for API, UI, DB, and Redis while external Docker volumes preserve PostgreSQL state across container recreations.
- **Unit vs. E2E Testing:** Mocked unit tests verify isolated business logic rapidly, whereas PostgreSQL/Redis/Socket.IO E2E tests catch real SQL lock contention, migration constraints, cache behavior, and WebSocket handshake rejections.

---

## 13. Final Project Summary

**MealBridge** delivers a verified, full-stack food donation and redistribution platform connecting Donors, verified NGOs, Volunteers, and Administrators across a unified workflow. Built with React 18, TypeScript, Tailwind CSS, NestJS 11, PostgreSQL 15 + PostGIS, TypeORM, Redis, and Socket.IO under Docker Compose orchestration, the platform solves real engineering challenges including atomic partial quantity claiming, role- and relationship-based security across REST and WebSocket channels, spatial food discovery, persistent volunteer live tracking, auditable donor blacklisting, and safe container/volume management. All production builds, linter checks (`0` errors), backend unit/E2E suites (`147/147` unit, `27/27` active E2E), frontend tests (`106/106`), and database backup checks pass on the current codebase.
