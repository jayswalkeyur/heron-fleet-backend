import { UserRole } from '@prisma/client';

export const USER_ROLES = [UserRole.INSPECTOR, UserRole.FLEET_MANAGER, UserRole.ADMIN] as const;

export const ROLE_DESCRIPTIONS: Record<UserRole, string> = {
  INSPECTOR: 'Uploads and reviews inspection reports, then submits them for sign-off.',
  FLEET_MANAGER: 'Reviews inspections, records repairs and manages fleet operations.',
  ADMIN: 'Manages the organisation, users, fleet, rules, integrations and all manager capabilities.'
};
