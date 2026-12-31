# Heron Fleet — Final Assignment Acceptance Status

Audit date: 2026-12-30

## Release decision

**NOT READY TO CLAIM AS COMPLETE OR SUBMIT AS A FINISHED BACKEND.** The repository contains a broad implementation candidate, but runtime and acceptance testing could not be completed. This document records what remains instead of marking unverified features as complete.

## Required assignment acceptance matrix

| Assignment requirement | Source presence / current evidence | Release status |
|---|---|---|
| Email/password authentication and user timezone | Auth routes, JWT and user model exist | Runtime/security tests required |
| Inspector, Fleet Manager and Admin roles | Role enum and role middleware exist | Permission matrix tests required |
| Organisation tenant isolation | Organisation IDs and tenant helper exist | Cross-tenant tests required on every route |
| Admin vehicle and driver management | Vehicle/driver routes and models exist | CRUD, validation and tenant tests required |
| Driver licence visibility/encryption | Encryption helper and encrypted fields exist | Verify Inspector can write but never read; Admin read access and audit required |
| Scheduled inspections and assignments | Schedule and inspection routes exist | Verify assignment, due-date and cancel-with-reason flows |
| PDF-only upload, 10 MB maximum, object storage | Report route, Multer and MinIO config exist | Verify MIME/signature, size, persistence, download permissions and failure handling |
| Local text PDF extraction | Worker and parser exist | Fixture-based extraction and failure tests required; OCR is intentionally out of scope |
| Extracted values and confidence 0–1 | Extraction code stores values/confidence | Confidence calibration and ambiguous/missing field tests required |
| Inspection state workflow | Inspection and sign-off routes/services exist | Full transition matrix and transactional/concurrency tests required |
| No self sign-off; different approvers | Checks exist in sign-off flow | Race-condition and multi-approver tests required |
| Rule engine, ordering, AND/OR and outcomes | Rule route/service and schema exist | Verify priority ordering, all operators, 1–3 approvals and auto-ground outcome |
| Repaired workflow and repair work order | Repair routes/models exist | Verify repair record, reinspection and resubmission lifecycle |
| Odometer unit conversion and monotonic readings | Distance helper and checks exist | Exact conversion and concurrent lower-reading tests required |
| Next due date, Sunday adjustment, due soon and overdue | Date helper/list decoration exist | Organisation timezone and DST acceptance tests required |
| Inspection filtering, sorting and cursor pagination | Inspection list endpoint exists | Verify all filters, stable ordering and cursor edge cases |
| Live updates and presence | Socket.IO setup exists | Two-instance Redis adapter integration tests required |
| Optimistic concurrency | Version checks exist on some routes | Apply consistently to all mutable inspection operations and test conflicts |
| Partner API and read/write keys | Public API and key middleware exist | Verify key scope, organisation isolation, revocation and per-key rate limits |
| Webhooks and retries | Webhook service/worker exists | Add SSRF controls, signatures, retry/dead-letter tests and delivery log validation |
| Email notifications | Email and notification services exist | Verify every required event and delivery failure behaviour |
| Admin analytics | Analytics routes exist | Validate formulas, monthly boundaries, filters and test datasets |
| Async CSV export | Export routes/worker exist | Verify status, secure download, expiry and large export handling |
| Audit history | Audit service/routes exist | Ensure all sensitive and state-changing operations are covered |
| Organisation settings | Organisation route/model exist | Validate timezone, distance unit and interval constraints |
| OpenAPI | `docs/openapi.yaml` exists | Contract-test every documented operation against mounted routes |
| Docker Compose, two API containers, Nginx, MySQL, Redis, MinIO, Mailpit | Compose configuration exists | Docker boot and health/readiness test required |
| Two organisations, one user per role, sample data | Seed script exists | Run seed against clean MySQL and verify data |
| 200,000 inspection generator under 10 minutes | Generator script exists | Benchmark on target environment; requirement not proven |
| README for clean Ubuntu 24.04 / Docker-only setup | README exists | Follow instructions on clean machine and correct gaps |

## Known technical blockers found during source review

1. No committed `prisma/migrations/` directory. `prisma db push` does not replace reproducible migration history for a submission.
2. No `package-lock.json`; dependency resolution is not pinned reproducibly.
3. Dependency installation timed out in the audit environment. TypeScript compilation and Prisma generation therefore remain unverified.
4. Docker is not installed in the audit environment, so Compose build, container health and service integration could not be run.
5. Inspection submission changes status and creates sign-off records in separate operations; this must be one transaction.
6. Sign-off approval/rejection and reassignment need stronger concurrency protection and conditional state transitions.
7. Webhook destination validation lacks SSRF protection for private, loopback, link-local and cloud metadata addresses, including DNS rebinding/redirect handling.
8. Partner API throttling needs to be keyed to API key rather than only client IP, with a documented limit.
9. Licence-number access must be explicitly restricted and tested; plaintext must never enter logs or ordinary Inspector responses.
10. PDF extraction confidence values and severity selection need evidence-based scoring and fixture tests; broad text matching can misclassify severity.
11. Organisation timezone and DST behaviour need explicit date-only acceptance tests.
12. Audit/history coverage is not demonstrably complete across all mutation routes.
13. Large dataset generation target and analytics formulas are not benchmarked/validated.
14. The available unit tests cover only a small subset; no complete integration/e2e suite is present.

## Commands required on a machine with Docker and internet access

From the project root:

```bash
cp .env.example .env
npm install
npx prisma format
npx prisma validate
npx prisma generate
npm run typecheck
npm run build
npm test
docker compose up --build -d
```

After adding a migration-capable database workflow, create and commit the initial migration with `prisma migrate dev --name init`; use `prisma migrate deploy` for deployment. Do not treat `prisma db push` as the final migration strategy.

Then test API health, seed data, all role/tenant boundaries, every inspection transition, PDF fixtures, webhook security, API-key throttling, exports, two-instance socket delivery and the 200,000-record benchmark.

## Final recommendation

This is an implementation candidate, not a verified final backend. The route/module presence must not be confused with acceptance-test completion. Do not submit it as fully complete until every release gate above passes.
