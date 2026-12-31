# Heron Fleet backend architecture

## Stack

Node.js 22, Express 5, TypeScript, MySQL 8.4, Prisma 6, Redis 7, BullMQ, MinIO (S3-compatible), Nginx, Pino, Zod, Socket.IO and Mailpit.

## Runtime topology

Nginx routes HTTP traffic to two stateless API containers. Both API instances connect to the same MySQL, Redis and MinIO services. A separate worker container consumes PDF extraction, CSV export and webhook delivery jobs from BullMQ. BullMQ payloads contain identifiers/object keys, never PDF binary data. Socket.IO uses the Redis adapter so events can reach clients connected to either API instance.

## Responsibilities

- MySQL: durable business records and source of truth.
- Redis: BullMQ queue state and cross-instance Socket.IO adapter.
- MinIO: PDF and generated export objects. The application uses the AWS SDK S3 API.
- BullMQ worker: local text-based PDF extraction, CSV exports and webhook delivery.
- Mailpit: local SMTP capture for development and testing.
- Nginx: single entry point and load balancing.

## Application boundaries

- `app/modules`: HTTP routes and request-level orchestration by domain.
- `app/services`: shared workflow, audit, encryption, notification, webhook and queue logic.
- `app/middleware`: authentication, role enforcement, API-key authentication and central error handling.
- `prisma/schema.prisma`: central MySQL data model; one Prisma schema file is intentional and supported.

## Health endpoints

- `/api/v1/health/live`: process liveness only.
- `/api/v1/health/ready`: verifies MySQL, Redis and the configured MinIO bucket.

## Security boundaries

JWT authentication establishes user and organisation context. User-facing routes scope queries to the authenticated organisation. Role middleware restricts administrative and workflow actions. Partner routes use hashed API keys and read-only/read-write mode checks. Driver licence numbers are encrypted at rest with AES-256-GCM and retrieval is Admin-only. Production deployment still requires secret rotation, webhook SSRF protections, stronger per-key rate limiting, complete integration testing and an independent security review.
