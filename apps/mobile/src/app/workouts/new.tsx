import { useLocalSearchParams } from 'expo-router';
import { useAuth } from '@/features/auth';
import { hasAthleteAccess } from '@/features/auth/capabilities';
import { CreateWorkoutScreen, RepeatWorkoutScreen } from '@/screens/workouts/create';

export default function CreateWorkoutRoute() {
  const { account, capabilities } = useAuth();
  const { repeatFrom } = useLocalSearchParams<{ repeatFrom?: string | string[] }>();
  if (!account || !hasAthleteAccess(capabilities)) return null;
  if (repeatFrom !== undefined) {
    const sourceId = typeof repeatFrom === 'string' ? repeatFrom : '';
    return (
      <RepeatWorkoutScreen
        key={JSON.stringify([account.id, sourceId])}
        ownerId={account.id}
        sourceId={sourceId}
      />
    );
  }
  return <CreateWorkoutScreen key={account.id} />;
}
