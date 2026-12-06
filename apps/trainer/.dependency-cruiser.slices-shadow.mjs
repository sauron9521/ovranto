import { clientEntrypointShadow } from '../../tooling/config/client-entrypoint-shadow.mjs';

const config = clientEntrypointShadow('trainer', {
  'features/auth': ['index', 'sign-out'],
  'features/notifications': ['index', 'bell', 'session'],
  'features/training-programs': ['index'],
  'features/workout-templates': ['index'],
  'widgets/trainer-shell': ['index'],
});

export default config;
