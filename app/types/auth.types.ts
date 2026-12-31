import type { UserRole } from '@prisma/client';

export interface AuthenticatedUser {
  userId: string;
  organisationId: string;
  role: UserRole;
  email: string;
}

export interface TenantContext {
  organisationId: string;
  actorId: string;
  role: UserRole;
}
