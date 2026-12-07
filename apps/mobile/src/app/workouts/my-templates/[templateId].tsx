import { useLocalSearchParams } from 'expo-router';
import { useAuth } from '@/features/auth';
import { hasAthleteAccess } from '@/features/auth/capabilities';
import { OwnTemplateScreen } from '@/screens/workouts/templates';
export default function OwnTemplateRoute() {
  const { account, capabilities } = useAuth(),
    { templateId } = useLocalSearchParams<{ templateId: string }>();
  if (!account || !hasAthleteAccess(capabilities) || typeof templateId !== 'string') return null;
  return <OwnTemplateScreen key={account.id + ':' + templateId} id={templateId} />;
}
