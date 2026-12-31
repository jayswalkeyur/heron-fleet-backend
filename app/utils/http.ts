
import type {
  Request,
  Response,
  NextFunction,
  RequestHandler
} from 'express';

import { AppError } from '../errors/app-error';

export const asyncHandler = (
  fn: (
    req: Request,
    res: Response,
    next: NextFunction
  ) => Promise<unknown>
): RequestHandler => {
  return (req, res, next) => {
    void fn(req, res, next).catch(next);
  };
};

export function ok(
  res: Response,
  data: unknown,
  status = 200
): void {
  res.status(status).json({
    success: true,
    data
  });
}

export function pageParams(
  req: Request
): {
  take: number;
  cursor?: { id: string };
  skip?: number;
} {
  const take = Math.min(
    Math.max(Number(req.query.limit) || 25, 1),
    100
  );

  const cursor =
    typeof req.query.cursor === 'string'
      ? { id: req.query.cursor }
      : undefined;

  return {
    take: take + 1,
    ...(cursor ? { cursor, skip: 1 } : {})
  };
}

export function requiredString(
  value: unknown,
  field: string,
  max = 255
): string {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > max
  ) {
    throw new AppError(
      `${field} is required and must be at most ${max} characters`,
      400,
      'VALIDATION_ERROR'
    );
  }

  return value.trim();
}

export function expectedVersion(
  req: Request
): number | undefined {
  const raw = req.header('if-match') ?? req.body?.version;

  if (raw === undefined) {
    return undefined;
  }

  const value = Number(String(raw).replaceAll('"', ''));

  if (!Number.isInteger(value) || value < 1) {
    throw new AppError(
      'A valid inspection version is required',
      400,
      'INVALID_VERSION'
    );
  }

  return value;
}

/**
 * Safely reads a required route parameter.
 * Express 5 types route params as string | string[] | undefined.
 */
export function routeParam(
  req: Request,
  key: string
): string {
  const value = req.params[key];

  if (typeof value !== 'string' || !value.trim()) {
    throw new AppError(
      `Route parameter "${key}" is required`,
      400,
      'VALIDATION_ERROR'
    );
  }

  return value.trim();
}
