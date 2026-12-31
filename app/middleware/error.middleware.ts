
import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { AppError } from '../errors/app-error';
import { logger } from '../logger/logger';
import { env } from '../config/env.config';
import { Prisma } from '@prisma/client';
import multer from 'multer';

export const errorMiddleware: ErrorRequestHandler = (
  error: unknown,
  req,
  res,
  _next
) => {
  if (error instanceof ZodError) {
    res.status(400).json({
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        details: error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
      requestId: req.requestId,
    });
    return;
  }

  let appError: AppError;

  if (error instanceof AppError) {
    appError = error;
  } else if (error instanceof SyntaxError && 'status' in error) {
    appError = new AppError(
      'Malformed JSON request body',
      400,
      'INVALID_JSON'
    );
  } else if (error instanceof multer.MulterError) {
    appError = new AppError(
      error.code === 'LIMIT_FILE_SIZE'
        ? 'PDF exceeds the 10 MB upload limit'
        : 'Invalid file upload',
      error.code === 'LIMIT_FILE_SIZE' ? 413 : 400,
      error.code
    );
  } else if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  ) {
    appError = new AppError(
      'A record with this value already exists',
      409,
      'DUPLICATE_RECORD'
    );
  } else if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2025'
  ) {
    appError = new AppError(
      'The requested record was not found',
      404,
      'RECORD_NOT_FOUND'
    );
  } else {
    appError = new AppError(
      'An unexpected error occurred',
      500,
      'INTERNAL_SERVER_ERROR'
    );
  }

  // Log every server-side failure, including unhandled Prisma errors.
  if (appError.statusCode >= 500) {
    logger.error(
      {
        err: error,
        requestId: req.requestId,
        method: req.method,
        path: req.originalUrl,
      },
      'Unhandled request error'
    );
  }

  res.status(appError.statusCode).json({
    success: false,
    error: {
      code: appError.code,
      message: appError.message,
      ...(env.NODE_ENV !== 'production' && appError.details
        ? { details: appError.details }
        : {}),
    },
    requestId: req.requestId,
  });
};
