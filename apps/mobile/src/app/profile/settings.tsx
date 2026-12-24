import { useAuth } from '@/features/auth';
import { hasAthleteAccess } from '@/features/auth/capabilities';
import { PrivacyCenterLink } from '@/features/app-settings';
import { NotificationSettingsPanel } from '@/features/notifications/settings';
import { AppSettingsScreen } from '@/screens/profile/settings';

export default function AppSettingsRoute() {
  const { account, capabilities } = useAuth();
  return (
    <AppSettingsScreen>
      <NotificationSettingsPanel />
      {account && hasAthleteAccess(capabilities) ? <PrivacyCenterLink /> : null}
    </AppSettingsScreen>
  );
}
