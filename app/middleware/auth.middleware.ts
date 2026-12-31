import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.config';
import { AppError } from '../errors/app-error';

export function authenticate(req: Request, _res: Response, next: NextFunction): void {
  try {
    const header = req.header('authorization');
    if (!header?.startsWith('Bearer ')) throw new AppError('Authentication required', 401, 'UNAUTHENTICATED');
    const token = header.slice(7);
    const payload = jwt.verify(token, env.JWT_ACCESS_SECRET) as jwt.JwtPayload;
    if (payload.type !== 'access' || typeof payload.sub !== 'string' || typeof payload.org !== 'string') {
      throw new AppError('Invalid access token', 401, 'INVALID_TOKEN');
    }
    req.auth = { userId: payload.sub, organisationId: payload.org, role: payload.role, email: payload.email };
    next();
  } catch (error) {
    next(error instanceof AppError ? error : new AppError('Invalid or expired access token', 401, 'INVALID_TOKEN'));
  }
}

export function requireRoles(...roles: Array<'ADMIN' | 'FLEET_MANAGER' | 'INSPECTOR'>) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) return next(new AppError('Authentication required', 401, 'UNAUTHENTICATED'));
    if (!roles.includes(req.auth.role)) return next(new AppError('You do not have permission to perform this action', 403, 'FORBIDDEN'));
    next();
  };
}
