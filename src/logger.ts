import { pino } from 'pino';
import { env, isProd } from './env.js';

export const logger = pino({
  level: env.LOG_LEVEL,
  redact: {
    paths: ['*.apiKey', '*.apiKeys', '*.accessToken', '*.appSecret', '*.password', 'headers.authorization'],
    censor: '[oculto]',
  },
  ...(isProd || env.NODE_ENV === 'test'
    ? {}
    : { transport: { target: 'pino-pretty', options: { colorize: true, translateTime: 'HH:MM:ss', ignore: 'pid,hostname' } } }),
});

export function childLogger(module: string) {
  return logger.child({ module });
}
