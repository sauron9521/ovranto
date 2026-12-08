import { ConfigModule } from '@nestjs/config';
import { validateEnv } from './env.validation.js';

/** Composition evidence only: a real worker role is not authorized yet. */
export function validateRoleCompositionEnv(input: Record<string, unknown>) {
  if (input.NODE_ENV !== 'test') {
    throw new Error('Role composition check requires NODE_ENV=test');
  }
  const env = validateEnv(input);
  if (
    env.DATABASE_URL !== input.TEST_DATABASE_URL ||
    !decodeURIComponent(new URL(env.DATABASE_URL).pathname.slice(1)).toLowerCase().endsWith('_test')
  ) {
    throw new Error('Role composition check requires an explicit matching test database');
  }
  if (
    env.NOTIFICATION_DISPATCH_ENABLED ||
    env.NOTIFICATION_EMAIL_ENABLED ||
    env.NOTIFICATION_RETENTION_MODE !== 'off'
  ) {
    throw new Error('Role composition check requires all notification jobs disabled');
  }
  return env;
}

/** No ambient .env file or unapproved job flags for independent role evidence. */
export function createRoleCompositionConfig() {
  return ConfigModule.forRoot({
    isGlobal: true,
    ignoreEnvFile: true,
    validate: validateRoleCompositionEnv,
  });
}
