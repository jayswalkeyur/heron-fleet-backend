

# Heron Fleet — Backend

A scalable backend API for Heron Fleet, a fleet inspection, vehicle compliance, and maintenance management platform.

Built with Node.js, Express, TypeScript, Prisma ORM, and MySQL. The backend provides authentication, organisation-scoped data access, role-based permissions, inspection workflows, configurable inspection rules, sign-offs, audit logs, API integrations, and webhook support.

## 1. Project Overview

Heron Fleet is designed to manage fleet inspection and compliance operations across multiple organisations.

Each user belongs to an organisation and has one assigned role.

### Supported Roles

**Admin**
- Manage organisation settings.
- Create, update, and deactivate users.
- Manage vehicles and drivers.
- Configure inspection rules.
- Assign scheduled inspections.
- Review and approve inspections when authorised.
- Manage API keys and webhooks.
- Access reports and audit information.

**Fleet Manager**
- View organisation vehicles and inspections.
- Review submitted inspections.
- Approve or reject sign-offs.
- Record repairs and manage defect resolution.
- Monitor vehicle compliance.

**Inspector**
- View assigned inspections and inspections they uploaded.
- Upload inspection reports when processing services are available.
- Review and correct inspection values.
- Maintain inspection items and defects.
- Submit inspections for sign-off.

## 2. Technology Stack

| Component | Technology |
|---|---|
| Runtime | Node.js |
| Language | TypeScript |
| API framework | Express.js |
| Database | MySQL 8 |
| ORM | Prisma |
| Database adapter | Prisma MariaDB adapter |
| Authentication | JWT |
| Validation | Joi |
| Security | Helmet, CORS, rate limiting |
| File storage | S3-compatible storage |
| Queue processing | Redis / BullMQ |
| Real-time updates | Socket.IO |
| Logging | Application logging |

## 3. Architecture

The backend follows a modular structure separating routes, business logic, services, database access, and infrastructure.

```text
heron-fleet-backend/
│
├── app/
│   ├── config/
│   │   ├── database.config.ts
│   │   └── environment configuration
│   │
│   ├── middleware/
│   │   ├── authentication
│   │   ├── authorisation
│   │   ├── validation
│   │   └── error handling
│   │
│   ├── modules/
│   │   ├── auth/
│   │   ├── users/
│   │   ├── organisations/
│   │   ├── vehicles/
│   │   ├── drivers/
│   │   ├── inspections/
│   │   ├── signoffs/
│   │   ├── api-keys/
│   │   └── webhooks/
│   │
│   ├── services/
│   │   ├── workflow.service.ts
│   │   ├── audit.service.ts
│   │   ├── notification.service.ts
│   │   └── webhook.service.ts
│   │
│   ├── workers/
│   │   ├── worker.ts
│   │   └── pdf.worker.ts
│   │
│   ├── sockets/
│   │
│   └── server.ts
│
├── prisma/
│   └── schema.prisma
│
├── scripts/
│   └── seed.ts
│
├── .env.example
├── package.json
├── package-lock.json
└── tsconfig.json
```

The exact contents of folders may evolve as modules are added.

## 4. Prerequisites

Install the following before running the backend:

- Node.js (Node.js 24 was used during development).
- npm.
- MySQL 8.
- Git.

Optional infrastructure:

- Redis for queue-based processing.
- S3-compatible object storage for report files and generated exports.

The core API can run locally with Redis disabled.

## 5. Clone the Repository

```bash
git clone YOUR_BACKEND_REPOSITORY_URL
cd heron-fleet-backend
```

Install dependencies:

```bash
npm install
```

## 6. Environment Configuration

The application requires a local `.env` file.

The `.env.example` file is a template only. Copy it to `.env` and provide your own configuration.

### Create the Environment File

Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

macOS/Linux:

```bash
cp .env.example .env
```

### Environment Variables

Use the following as a configuration reference. The application should be configured with the variable names expected by its environment validation and service implementations.

```env
NODE_ENV=development
PORT=4000
APP_NAME=Heron Fleet API
API_INSTANCE_ID=api-local
LOG_LEVEL=debug

# MySQL 8 (Docker creates this database and application user on first startup)
MYSQL_ROOT_PASSWORD=root_local_password
MYSQL_DATABASE=heron_fleet
MYSQL_USER=heron
MYSQL_PASSWORD=heron_local_password
DATABASE_URL=

# Redis - Disabled for local development
REDIS_ENABLED=false
REDIS_URL=
REDIS_HOST=
REDIS_PORT=6379
REDIS_PASSWORD=

# JWT - replace with long random secrets outside local development
JWT_ACCESS_SECRET=replace-with-at-least-32-characters-access-secret
JWT_REFRESH_SECRET=replace-with-at-least-32-characters-refresh-secret
JWT_ACCESS_TTL=15m
JWT_REFRESH_TTL=7d

# S3-compatible local MinIO
S3_ENDPOINT=http://minio:9000
S3_REGION=us-east-1
S3_BUCKET=heron-inspection-reports
S3_ACCESS_KEY=heron_local_access
S3_SECRET_KEY=heron_local_secret_change_me
S3_FORCE_PATH_STYLE=true

# Browser origins, comma-separated
CORS_ORIGINS=http://localhost:5173

# Upload limit in bytes (10 MiB)
MAX_PDF_SIZE_BYTES=10485760

# Encryption key for driver licence numbers: 64 hexadecimal characters (32 bytes)
DRIVER_LICENCE_ENCRYPTION_KEY=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef

SMTP_HOST=mailpit
SMTP_PORT=1025
SMTP_FROM=noreply@heronfleet.local
```

**Important environment notes:**

- `DATABASE_URL` must point to your own MySQL database.
- Use different, strong JWT access and refresh secrets.
- The driver licence encryption key must be a 64-character hexadecimal key.
- S3 settings must match your configured storage provider when file storage is enabled.
- Redis is disabled in the current local development configuration.
- Do not commit `.env` to GitHub.
- Never put real credentials in `.env.example`.

If your local environment validation requires additional variables, add them according to the actual validation schema in the repository.

## 7. Database Setup

Create the database in MySQL:

```sql
CREATE DATABASE heron_fleet;
```

Configure the connection string in `.env`:

```env
DATABASE_URL="mysql://root:YOUR_MYSQL_PASSWORD@localhost:3306/heron_fleet"
```

Replace the username and password with your local MySQL credentials.

### Generate Prisma Client

```bash
npm run prisma:generate
```

### Apply Database Schema

For local development:

```bash
npm run db:push
```

Alternatively, use the project's migration scripts when working with committed migrations:

```bash
npm run prisma:migrate:dev
```

For deployment environments with existing migrations:

```bash
npm run prisma:migrate:deploy
```

Do not run destructive database reset commands against a database containing data you need.

### Open Prisma Studio

```bash
npm run prisma:studio
```

Prisma Studio provides a graphical view of the database records.

## 8. Seed Demo Data

The seed script creates demo organisations, users, vehicles, and inspection data.

Build the project before running the compiled seed script:

```bash
npm run build
```

Then execute:

```bash
npm run db:seed
```

### Seeded Organisations

The seed process creates:

1. Northstar Logistics
2. Westbridge Fleet Services

Each organisation receives demo role accounts and sample fleet data.

The seed data includes:
- Admin, Fleet Manager, and Inspector users.
- Demo vehicles.
- Driver records.
- Inspection rules.
- Inspections with different workflow states.

Example seeded vehicle registrations include:

```text
HF71 KXR
MV20 HGT
```

Example rule:

```text
Default manager review
```

### Demo Login Credentials

The following accounts were used during development.

#### Northstar Logistics

| Role | Email | Password |
|---|---|---|
| Admin | `admin@northstar-logistics.demo` | `HeronDemo!2026`* |
| Fleet Manager | `manager@northstar-logistics.demo` | `HeronDemo!2026` |
| Inspector | `inspector@northstar-logistics.demo` | `HeronDemo!2026` |

#### Westbridge Fleet Services

| Role | Email | Password |
|---|---|---|
| Admin | `admin@westbridge-fleet.demo` | `HeronDemo!2026` |
| Fleet Manager | `manager@westbridge-fleet.demo` | `HeronDemo!2026` |
| Inspector | `inspector@westbridge-fleet.demo` | `HeronDemo!2026` |

*The Northstar Admin password was changed during development. The original seed password may not work for that account if the database has retained the changed password.*

For a fresh seeded database, use the seed password unless the seed implementation has been changed.

**Security:** These are development-only credentials. Never use them in production.

## 9. Start the Backend

Start the API in development mode:

```bash
npm run dev
```

The local API is available at:

```text
http://localhost:4000
```

API base path:

```text
http://localhost:4000/api/v1
```

The development command uses:

```bash
tsx watch app/server.ts
```

### Build

```bash
npm run build
```

### TypeScript Check

```bash
npm run typecheck
```

### Start Production Build

```bash
npm start
```

### Other Available Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Start development server |
| `npm run build` | Generate Prisma client and compile TypeScript |
| `npm run typecheck` | Run TypeScript checks |
| `npm run test` | Run configured tests |
| `npm run prisma:generate` | Generate Prisma client |
| `npm run prisma:migrate:dev` | Run development migrations |
| `npm run prisma:migrate:deploy` | Apply deployment migrations |
| `npm run prisma:studio` | Open Prisma Studio |
| `npm run prisma:format` | Format Prisma schema |
| `npm run prisma:validate` | Validate Prisma schema |
| `npm run db:push` | Synchronise schema with database |
| `npm run db:seed` | Seed demo data |
| `npm run db:reset` | Reset database |
| `npm run worker` | Start background worker |
| `npm run start:api` | Start API process |
| `npm run db:seed:large` | Run large demo-data seed |

## 10. API Modules

The backend is organised around the following modules.

### Authentication
- User login.
- Token-based authentication.
- Authenticated user context.
- Role-based access enforcement.

### Organisations
- Organisation information.
- Timezone configuration.
- Distance unit configuration.
- Inspection interval configuration.

### Users
- User listing and details.
- User creation and updates.
- Role and active-status management.

### Vehicles
- Vehicle creation and management.
- Registration and vehicle type.
- Depot assignment.
- Driver assignment.
- Odometer information.
- Grounding status.

### Drivers
- Driver management.
- Driver-to-vehicle assignment.
- Protected driving licence information.

### Inspections
- Inspection listing and filtering.
- Inspection details.
- Inspector assignment.
- Inspection value updates.
- Inspection item management.
- Inspection submission.
- Inspection cancellation.

### Sign-offs
- Assigned sign-off listing.
- Approval.
- Rejection.
- Sign-off reassignment.

### Inspection Rules
- Severity-based conditions.
- Vehicle type and depot conditions.
- Odometer conditions.
- AND/OR condition logic.
- Multiple sign-off requirements.
- Automatic grounding outcomes.

### API Keys
- API key creation.
- Read-only and read-write access modes.
- Expiry configuration.
- Key revocation.
- Last-used tracking.

API keys are hashed before storage. The raw key is returned only when created.

### Webhooks
- Webhook endpoint registration.
- Event configuration.
- Secret-based signing.
- Delivery tracking.
- Retry handling.

### Audit and Notifications
- Audit history.
- User notifications.
- Real-time inspection updates.

## 11. Inspection Workflow

The inspection lifecycle is designed around these states:

```text
SCHEDULED
    |
    v
INSPECTED
    |
    v
IN_REVIEW
    |
    +-------------------+
    |                   |
    v                   v
DEFECTS_FOUND         CLEARED
    |
    v
REPAIRED
    |
    v
IN_REVIEW
    |
    v
CLEARED
```

An inspection may also be cancelled while scheduled.

### Workflow Explanation

1. Admin schedules an inspection and assigns an Inspector.
2. The Inspector uploads an inspection report.
3. The report processing service extracts inspection information.
4. The Inspector reviews and corrects the extracted values.
5. The Inspector submits the inspection.
6. Configured inspection rules are evaluated.
7. Depending on the matching rule, the inspection either requires sign-off or is automatically grounded.
8. Fleet Manager/Admin users complete the required sign-off.
9. Once all required approvals are completed, the inspection is cleared.
10. The next inspection schedule is created according to the organisation's configured interval.

### Inspection Rules

Rules can evaluate:
- Highest defect severity.
- Vehicle type.
- Depot.
- Odometer reading.

Supported comparison operators include:
- Equals.
- Not equals.
- Greater than.
- Less than.
- Is one of.

Rule conditions support AND/OR logic.

The first matching enabled rule is applied according to priority order. If no rule matches, the default workflow requires one Fleet Manager sign-off.

## 12. API Authentication

### JWT Authentication

Authenticated application endpoints use the configured authentication mechanism.

Include the access token in the request:

```http
Authorization: Bearer YOUR_ACCESS_TOKEN
```

### API Key Authentication

Public integration endpoints use the API key header:

```http
x-api-key: YOUR_API_KEY
```

API key modes:

| Mode | Permission |
|---|---|
| READ_ONLY | GET requests |
| READ_WRITE | GET and permitted write requests |

Revoked and expired API keys are rejected.

Never share API keys in screenshots, source control, or public issue reports.

## 13. Redis and Background Processing

Redis is optional for the core local API configuration.

Current development configuration:

```env
REDIS_ENABLED=false
```

When Redis is disabled:
- The API can run locally.
- Database-backed operations can continue.
- PDF processing through the background queue is unavailable.
- Queue-dependent CSV export is unavailable.
- Webhook delivery through the background worker is unavailable.

When Redis and the other required infrastructure are configured, the background worker can process supported jobs.

Do not treat a successful API startup as proof that queue-based processing is operational.

## 14. File Storage and PDF Processing

Inspection report processing requires the configured S3-compatible storage service and background processing infrastructure.

The intended flow is:

```text
Report Upload
      |
      v
File Validation
      |
      v
Object Storage
      |
      v
Background Queue
      |
      v
PDF Extraction
      |
      v
Inspection Data
```

When the queue is disabled, report processing cannot be completed through the normal upload workflow.

## 15. Testing and Verification

The following records reflect the development checks performed so far. They are not a claim that every API endpoint or integration has passed automated tests.

### A. Backend Startup and Connectivity

| Test | Result |
|---|---|
| Backend development server startup | Passed |
| MySQL connection | Passed |
| Redis-disabled startup | Passed |
| Socket.IO local mode | Passed |
| API running on port 4000 | Passed |
| TypeScript check during setup | Passed |
| CORS preflight request | Passed — HTTP 204 |
| Login request reached backend | Reached API, but initially returned HTTP 500 because the database had not yet been created |

### B. Organisation Settings

| Test | Result |
|---|---|
| Settings fields displayed in frontend | Passed |
| Distance unit dropdown | Passed |
| Save timezone as `Asia/Kolkata` | Passed |
| Invalid timezone rejected | Passed |
| Save distance unit as Miles | Passed |
| Save inspection interval as 30 days | Passed |
| Interval 0 rejected by form | Passed |
| Interval 3651 rejected by form | Passed |
| Empty update API test | Skipped |
| Remaining API-only settings test | Skipped |

### C. API Key Management

| Test | Result |
|---|---|
| Revoked API key rejected | Passed |
| READ_ONLY key GET request | Tested; user confirmed completion |
| READ_ONLY key blocked from POST inspection creation | Passed |
| READ_WRITE key POST inspection creation | Passed |
| Expired API key rejection | Skipped |

### D. Inspection and Repair Workflow

A major inspection cycle was previously exercised:

| Test | Result |
|---|---|
| Inspection with a MAJOR defect | Tested |
| Repair recorded | Passed |
| Inspection moved to REPAIRED | Passed |
| Inspector resubmitted inspection | Passed |
| Inspection moved to IN_REVIEW | Passed |
| Fleet Manager approved | Passed |
| Inspection moved to CLEARED | Passed |

The latest inspection-router changes should be retested against this workflow because the submission and sign-off handling has since been updated.

### E. Current Inspection UI Checks

| Test | Result |
|---|---|
| Inspector assigned-inspection list loaded | Passed |
| Scheduled and cleared inspection records displayed | Passed |
| Scheduled inspection details opened | Passed |
| Scheduled inspection values were read-only | Expected behaviour |
| PDF upload and extraction | Skipped — Redis disabled |
| Full new inspection submission using PDF | Pending |

### F. Webhooks and Background Processing

| Test | Result |
|---|---|
| Webhook configuration code review | Completed |
| Webhook delivery end-to-end | Pending |
| Webhook signature verification | Pending |
| Redis-backed retry processing | Pending |
| PDF processing | Pending |
| CSV export worker | Pending |

### G. Tests Still Recommended

Before production deployment, verify:

- Cross-organisation data isolation.
- Invalid and expired JWT handling.
- Expired API key rejection.
- API key access boundaries.
- Inspector and Fleet Manager permission boundaries.
- Concurrent inspection submission and version conflicts.
- Concurrent sign-off approval and rejection.
- Inspection rule outcomes for each supported condition.
- Webhook signature verification and retry behaviour.
- PDF processing and extraction.
- CSV export.
- Production deployment configuration.

## 16. Security Considerations

- Passwords must never be stored in plaintext.
- JWT secrets must be unique and strong.
- Driver licence information must remain protected.
- API keys must be stored as hashes.
- Webhook secrets must not be exposed in API responses.
- All organisation data access must be scoped to the authenticated organisation.
- Role permissions must be enforced by backend middleware and services.
- Input must be validated before database operations.
- Rate limiting must remain enabled.
- Do not commit secrets or environment files.
- Use HTTPS in production.
- Review webhook destinations to prevent server-side request forgery.

## 17. Production Deployment Checklist

Before deployment:

- [ ] Configure production MySQL.
- [ ] Configure production environment variables.
- [ ] Generate strong JWT secrets.
- [ ] Configure driver licence encryption key.
- [ ] Apply database migrations.
- [ ] Configure S3-compatible storage.
- [ ] Configure Redis.
- [ ] Start the background worker.
- [ ] Configure frontend origin and CORS.
- [ ] Configure HTTPS.
- [ ] Review webhook security.
- [ ] Remove or change demo credentials.
- [ ] Run production build.
- [ ] Verify API health and database connectivity.
- [ ] Run the critical role-based workflow tests.

## 18. Development Status

Heron Fleet's core backend modules and local database integration have been developed and exercised during local testing.

Redis-dependent processing and some integration tests remain pending. The project is under active development and should not be considered production-ready solely because the API builds or starts successfully.

## 19. Repository

Backend repository:

```text
heron-fleet-backend
```

Frontend repository:

```text
heron-fleet-frontend
```

## 20. License

Private project. All rights reserved unless a separate licence is added.

