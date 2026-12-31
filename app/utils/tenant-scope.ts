import { AppError } from '../errors/app-error';
import type { AuthenticatedUser } from '../types/auth.types';

/**
 * Use this helper in every tenant-owned service. Never accept organisationId
 * from an untrusted request body or query string as the security boundary.
 */
export function requireTenant(user: AuthenticatedUser | undefined): { organisationId: string; actorId: string } {
  if (!user) throw new AppError('Authentication is required', 401, 'UNAUTHENTICATED');
  return { organisationId: user.organisationId, actorId: user.userId };
}
