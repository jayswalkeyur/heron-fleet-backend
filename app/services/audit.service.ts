
import type { Request } from 'express';
import { prisma } from '../config/database.config';

export async function audit(
  req: Request,
  entityType: string,
  entityId: string,
  action: string,
  before?: unknown,
  after?: unknown
): Promise<void> {
  if (!req.auth) return;

  await prisma.auditLog.create({
    data: {
      organisationId: req.auth.organisationId,
      actorId: req.auth.userId,
      entityType,
      entityId,
      action,

      ...(before === undefined
        ? {}
        : { before: before as any }),

      ...(after === undefined
        ? {}
        : { after: after as any }),

      ipAddress: req.ip ?? null,
      userAgent:
        req.get('user-agent')?.slice(0, 500) ?? null
    }
  });
}

export async function auditApiKey(
  req: Request,
  entityType: string,
  entityId: string,
  action: string,
  changes?: unknown
): Promise<void> {
  if (!req.apiKeyContext) return;

  await prisma.auditLog.create({
    data: {
      organisationId: req.apiKeyContext.organisationId,
      apiKeyId: req.apiKeyContext.id,
      entityType,
      entityId,
      action,

      ...(changes === undefined
        ? {}
        : { after: changes as any }),

      ipAddress: req.ip ?? null,
      userAgent:
        req.get('user-agent')?.slice(0, 500) ?? null
    }
  });
}
