# Implementation status and verification

This archive includes a broad first implementation of the Heron Fleet backend API. Code presence is not the same as acceptance-test verification.

| Area | Implementation in source | Verification status |
|---|---|---|
| MySQL Prisma domain schema | Present | Prisma CLI validation pending |
| Login, refresh, logout, change password | Present | Integration tests pending |
| Role checks and organisation scoping | Present on mounted user routes | Cross-tenant test suite pending |
| Users, depots, drivers, vehicles | CRUD/deactivation routes present | Integration tests pending |
| Driver licence encryption | AES-256-GCM service and Admin-only full read route | Security test pending |
| Inspection list/detail/assignment/correction | Present, with version checks | Workflow tests pending |
| PDF upload, MinIO storage, local text extraction | Present, 10 MiB limit, no OCR | Sample PDF fixtures and worker tests pending |
| Inspection item/defect extraction | Basic label/table-line parser | Needs testing against all sample variations |
| Rule evaluation and preview | AND/OR, operators, first-match ordering | Rule matrix tests pending |
| Sign-off and repair workflow | Present, self-sign-off check, resubmission | Concurrency/workflow tests pending |
| Due-date and odometer handling | Exact mile conversion utility; Sunday adjustment | DST/timezone and rounding acceptance tests pending |
| Partner API and API keys | Present, read-only/read-write, cursor list | Per-key rate limiting and partner tests pending |
| Webhooks | HMAC signatures, BullMQ retries and manual retry route | SSRF controls and delivery integration tests pending |
| Email notifications | Mailpit SMTP notifications | Delivery/retry tests pending |
| Audit log | User and partner API-key audit entries | Coverage review pending |
| Analytics and CSV export | Present | Metric correctness and 200k performance benchmark pending |
| Socket.IO and viewer presence | Redis adapter and inspection rooms | Multi-instance test pending |
| OpenAPI | Initial OpenAPI document plus detailed route reference | Full schema generation and contract tests pending |

## Known items to finish before submission

1. Install dependencies, run Prisma validation/generation, compile TypeScript, and fix any type errors exposed by the actual generated Prisma client.
2. Create and commit the initial Prisma migration after schema validation.
3. Add integration/e2e tests for tenant isolation, role matrix, every inspection transition, sign-off quorum, optimistic concurrency, PDF fixtures, API-key permissions, webhook retries and export downloads.
4. Add webhook SSRF protections, strict URL allow-lists/private-network blocking, per-key rate limits and production secrets management.
5. Verify all due-date calculations against organisation timezone/DST test cases.
6. Verify the analytics definitions against the assignment's exact reporting interpretation.
7. Benchmark the 200,000 inspection generator under the target Docker host.
