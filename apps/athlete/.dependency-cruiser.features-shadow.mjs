import base from './.dependency-cruiser.workouts-shadow.mjs';

// F01.5b/c: exact public entrypoints for the remaining Athlete feature slices.
const entrypoints = {
  'training-programs': ['index', 'athlete', 'create', 'details'],
  'trainer-athletes': ['index'],
  notifications: ['index', 'bell', 'session', 'settings'],
  profile: ['index', 'locale', 'client'],
  'app-settings': ['index', 'server'],
  auth: [
    'index',
    'register',
    'forgot-password',
    'reset-password',
    'verify-email',
    'resend-verification',
    'tokens',
    'session',
  ],
};

const config = {
  ...base,
  forbidden: [
    ...base.forbidden,
    ...Object.entries(entrypoints).map(([slice, files]) => {
      const path = '^apps/athlete/src/features/' + slice + '/';
      return {
        name: 'athlete-' + slice + '-public-entrypoint',
        severity: 'warn',
        from: { path: '^apps/athlete/src/', pathNot: path },
        to: { path, pathNot: path + '(?:' + files.join('|') + ')\\.ts$' },
      };
    }),
  ],
};

export default config;
