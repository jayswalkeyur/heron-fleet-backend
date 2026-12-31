import pino from 'pino';
import { env } from '../config/env.config';

export const logger = pino({
  name: env.APP_NAME,
  level: env.LOG_LEVEL,
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      '*.password',
      '*.refreshToken',
      '*.accessToken',
      '*.secret',
      '*.licenceNumber',
      '*.licenseNumber'
    ],
    censor: '[REDACTED]'
  },
  base: { instanceId: env.API_INSTANCE_ID }
});
