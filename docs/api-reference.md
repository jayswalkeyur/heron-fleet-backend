# Heron Fleet API reference

Base URL: `http://localhost:8080/api/v1` (local Docker Compose)

All JSON responses use `{ "success": true, "data": ... }`. Errors use `{ "success": false, "error": { "code", "message" }, "requestId" }`.

## Authentication

- `POST /auth/login` — `{ organisationSlug, email, password }`; returns access and refresh tokens.
- `POST /auth/refresh` — `{ refreshToken }`; rotates refresh token.
- `POST /auth/logout` — bearer access token plus `{ refreshToken }`.
- `POST /auth/change-password` — `{ currentPassword, newPassword }`; revokes active refresh tokens.
- `GET /auth/me` — current user profile.

## Organisation and people

- `GET /organisations/current`
- `PATCH /organisations/settings` (Admin): `timezone`, `distanceUnit` (`KM|MILES`), `inspectionIntervalDays`.
- `GET /users`, `POST /users`, `GET /users/:id`, `PATCH /users/:id` (Admin create/update; Admin/Manager list/read).
- `GET /depots`, `POST /depots`, `PATCH /depots/:id`, `DELETE /depots/:id` (delete is soft deactivation).
- `GET /drivers`, `POST /drivers`, `GET /drivers/:id`, `PATCH /drivers/:id`, `DELETE /drivers/:id` (soft deactivation), `GET /drivers/:id/licence` (full licence retrieval is Admin-only).
- `GET /vehicles`, `POST /vehicles`, `GET /vehicles/:id`, `PATCH /vehicles/:id`, `DELETE /vehicles/:id` (delete is soft deactivation).

## Inspections and scheduling

- `GET /inspections` supports `status`, `vehicleId`, `depotId`, `inspectorId`, `from`, `to`, `dueFrom`, `dueTo`, `sortBy`, `sortOrder`, `limit`, `cursor`; each list item includes a `dueStatus` label.
- `POST /inspections` (Admin/Manager) creates an unscheduled inspection record.
- `GET /inspections/:id`
- `PATCH /inspections/:id/assign` (Admin)
- `PATCH /inspections/:id/values` (Inspector/Admin; optimistic concurrency via `If-Match` or body `version`).
- `PUT /inspections/:id/items` (Inspector/Admin) replaces inspection items and derived defects.
- `POST /inspections/:id/submit` (Inspector) evaluates rules and creates sign-offs or grounds the vehicle.
- `POST /inspections/:id/cancel` (Admin; reason required; scheduled only).
- `POST /inspection-reports/upload` multipart form: `file` (PDF, max 10 MiB), and either `inspectionId` or `vehicleRegistration`.
- `GET /inspection-reports/:id`, `GET /inspection-reports/:id/download`, `POST /inspection-reports/:id/retry` (failed extraction only).
- `GET /schedules`, `POST /schedules`, `PATCH /schedules/:id`, `POST /schedules/:id/cancel`.

## Rules, approvals and repairs

- `GET /inspection-rules`, `POST /inspection-rules`, `PATCH /inspection-rules/:id`, `DELETE /inspection-rules/:id`, `POST /inspection-rules/reorder`, `POST /inspection-rules/preview/:inspectionId` (Admin except read for Admin/Manager).
- `GET /sign-offs/mine`, `POST /sign-offs/:id/approve`, `POST /sign-offs/:id/reject`, `PATCH /sign-offs/:id/reassign`.
- `POST /repairs`, `GET /repairs/inspection/:inspectionId`.

## Reporting, exports and administration

- `GET /reports/depot-compliance`
- `GET /reports/defects-by-severity?from=&to=`
- `GET /reports/distance-travelled?from=&to=`
- `GET /reports/repair-duration`
- `POST /exports/inspections`, `GET /exports/:id`, `GET /exports/:id/download`.
- `GET /audit-logs` (Admin)
- `GET /notifications`, `POST /notifications/:id/read`, `POST /notifications/read-all`.
- `GET /api-keys`, `POST /api-keys`, `POST /api-keys/:id/revoke` (Admin).
- `GET /webhooks`, `POST /webhooks`, `PATCH /webhooks/:id`, `DELETE /webhooks/:id`, `POST /webhooks/:id/deliveries/:deliveryId/retry` (Admin).

## Partner API

Send `x-api-key: <key>`.

- `GET /partner/v1/inspections?status=&changedSince=&limit=`
- `GET /partner/v1/inspections/:id`
- `POST /partner/v1/inspections` (read-write key)
- `POST /partner/v1/inspections/upload` multipart PDF upload plus `vehicleRegistration` (read-write key)
- `POST /partner/v1/inspections/:id/repairs` (read-write key)

Rate limit currently set to 120 requests per IP per minute. Adjust before production based on partner identity and traffic expectations.

## Real-time

Socket.IO is served on the same origin. Send the access token as `auth: { token }`. Join an inspection room with `inspection:watch` and receive `inspection:updated` / `inspection:list-updated` events.

## Important implementation notes

This API is a development implementation. Before production, finish threat modelling, rate-limit partner keys individually, validate every enum/date/foreign-key input with Zod, add automated integration and end-to-end tests, implement webhook SSRF protection and delivery deduplication, add explicit email retry policy, and verify timezone date handling against DST transitions. The PDF extractor intentionally supports text-based PDFs only; it does not OCR scanned images.
