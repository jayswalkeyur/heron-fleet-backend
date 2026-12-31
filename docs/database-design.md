# Database design — MySQL 8 + Prisma

## Tenancy

`Organisation` is the tenant root. Every tenant-owned aggregate has an `organisationId` column and an index beginning with that column where list/filter access is expected. The authenticated user's organisation ID is the only trusted tenant scope. Services must not accept an organisation ID from a client as authority.

Prisma foreign keys protect entity relationships, while service-level checks must additionally verify that related records (vehicle, depot, driver, user, rule) belong to the same organisation. Cross-tenant relationships must be rejected.

## Main aggregates

- Organisation and User: tenant settings, timezone, roles and identity.
- Depot, Driver and Vehicle: fleet directory. Driver licence values are stored only as encrypted ciphertext; encryption/decryption is implemented in the security phase. Never log plaintext licence numbers. Inspectors must never receive the stored licence value.
- Inspection: workflow state, extracted summary fields, rule match, optimistic-concurrency `version`, dates and odometer.
- InspectionReport: PDF object key, checksum, size and processing state. PDF bytes live in MinIO/S3, not MySQL.
- InspectionItem and Defect: individual checklist items and defects, not just aggregate defect counts.
- InspectionRule and RuleCondition: ordered rule conditions and one outcome. Service validation enforces 1–3 sign-offs for sign-off outcomes, AND/OR logic, valid field/operator combinations and named-user tenant membership.
- SignOff, Repair, InspectionHistory: approval, repair and workflow history.
- InspectionSchedule: scheduled work and assignment.
- ApiKey, Webhook, WebhookDelivery: partner integrations.
- AuditLog, Notification, ExportJob, RefreshToken: operational support and security records.

## Important invariants enforced by services

1. No cross-organisation data access.
2. An inspector cannot sign off an inspection they submitted; approvers must be distinct people.
3. Inspection updates use the `version` field and return HTTP 409 on stale versions.
4. Vehicle odometer cannot decrease after unit normalisation (1 mile = 1.609344 km).
5. Only Admins can retrieve decrypted driving-licence values; inspectors can submit changes without reading the saved value.
6. Cancelled and Cleared inspections are terminal states, subject to the assignment workflow.
7. Rule evaluation is ordered; the first enabled matching rule wins.
8. Inspection PDF size is capped at 10 MiB and PDFs are stored in object storage.

## Indexing

The schema includes composite indexes for common tenant-scoped inspection list filters (status, vehicle, depot, inspector, due date), vehicle registration uniqueness, rule order, sign-off queues, reports processing queues, and audit timelines. Validate query plans against realistic data volume before adding further indexes.

## Deliberate implementation boundary

Phase 2 establishes the schema and module boundaries. It does not yet implement the full workflow services, authentication/authorisation, encryption key management, PDF extraction, partner API or webhook workers. Those are subsequent implementation phases; the schema alone does not enforce every business invariant.
