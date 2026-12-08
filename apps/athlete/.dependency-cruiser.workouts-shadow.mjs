import base from './.dependency-cruiser.exercises-shadow.mjs';

const workouts = '^apps/athlete/src/features/workouts/';

// F01.5a: retain the Exercises pilot and add a scoped advisory Workouts rule.
const config = {
  ...base,
  forbidden: [
    ...base.forbidden,
    {
      name: 'athlete-workouts-public-entrypoint',
      severity: 'warn',
      from: { path: '^apps/athlete/src/', pathNot: workouts },
      to: {
        path: workouts,
        pathNot:
          workouts + '(?:index|create|details|calendar|client|received-templates-server)\\.ts$',
      },
    },
  ],
};

export default config;
