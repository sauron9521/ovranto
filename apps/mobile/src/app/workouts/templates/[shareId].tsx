import { useLocalSearchParams } from 'expo-router';
import { useAuth } from '@/features/auth';
import { hasAthleteAccess } from '@/features/auth/capabilities';
import { ReceivedTemplateScreen } from '@/screens/workouts/templates';
export default function ReceivedTemplateRoute() {
  const { account, capabilities } = useAuth(),
    { shareId } = useLocalSearchParams<{ shareId: string }>();
  if (!account || !hasAthleteAccess(capabilities) || typeof shareId !== 'string') return null;
  return <ReceivedTemplateScreen key={account.id + ':' + shareId} id={shareId} />;
}
