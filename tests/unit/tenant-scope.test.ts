import { describe, expect, it } from 'vitest';
import { UserRole } from '@prisma/client';
import { requireTenant } from '../../app/utils/tenant-scope';

describe('requireTenant', () => {
  it('returns tenant and actor identifiers from authenticated context', () => {
    expect(requireTenant({
      userId: 'user-1', organisationId: 'org-1', role: UserRole.ADMIN, email: 'admin@example.test'
    })).toEqual({ organisationId: 'org-1', actorId: 'user-1' });
  });

  it('rejects missing authentication context', () => {
    expect(() => requireTenant(undefined)).toThrow('Authentication is required');
  });
});
