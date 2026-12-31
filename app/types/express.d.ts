import type { AuthenticatedUser } from './auth.types';

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
      auth?: AuthenticatedUser;
    }
  }
}

export {};

declare global {
  namespace Express {
    interface Request {
      apiKeyContext?: { id: string; organisationId: string; createdById: string };
    }
  }
}
