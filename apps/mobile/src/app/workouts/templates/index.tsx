import { useAuth } from '@/features/auth';
import { hasAthleteAccess } from '@/features/auth/capabilities';
import { ReceivedTemplatesScreen } from '@/screens/workouts/templates';
export default function ReceivedTemplatesRoute() {
  const { account, capabilities } = useAuth();
  if (!account || !hasAthleteAccess(capabilities)) return null;
  return <ReceivedTemplatesScreen key={account.id} />;
}
