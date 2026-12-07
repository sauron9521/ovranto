import { useAuth } from '@/features/auth';
import { hasAthleteAccess } from '@/features/auth/capabilities';
import { OwnTemplateLibraryScreen } from '@/screens/workouts/templates';
export default function OwnTemplateLibraryRoute() {
  const { account, capabilities } = useAuth();
  if (!account || !hasAthleteAccess(capabilities)) return null;
  return <OwnTemplateLibraryScreen key={account.id} />;
}
