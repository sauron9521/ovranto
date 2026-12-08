import { clientEntrypointShadow } from '../../tooling/config/client-entrypoint-shadow.mjs';
import { mobileWorkoutsProgramsShadow } from './.dependency-cruiser.workouts-programs-shadow.mjs';

const adopted = clientEntrypointShadow('mobile', {
  'features/app-settings': ['index'],
  'features/exercises': ['index', 'picker'],
  'features/notifications': ['index', 'count', 'bell', 'runtime', 'settings'],
  'features/progress': ['index', 'exercise', 'chart', 'personal-bests'],
  'features/trainer-athletes': ['index'],
  'screens/exercises': ['index'],
  'screens/home': ['index'],
  'screens/profile': ['index', 'edit', 'settings'],
  'screens/programs': ['index', 'details'],
  'screens/progress': ['index', 'exercise'],
  'screens/sign-in': ['index'],
  'screens/trainer-athletes': ['index'],
  'screens/workouts': ['index', 'create', 'calendar', 'details', 'templates'],
});

export function mobileSlicesShadow(platform) {
  const base = mobileWorkoutsProgramsShadow(platform);
  return {
    ...base,
    forbidden: [
      ...base.forbidden,
      ...adopted.forbidden.filter(({ name }) => /^mobile-(features|screens)-/.test(name)),
    ],
  };
}

export default mobileSlicesShadow('native');
