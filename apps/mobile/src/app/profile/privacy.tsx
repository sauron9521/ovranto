import { useAuth } from '@/features/auth';
import { hasAthleteAccess } from '@/features/auth/capabilities';
import { PrivacyCenter } from '@/features/app-settings';

export default function PrivacyCenterRoute() {
  const { account, capabilities, getScopedApi, signOut } = useAuth();
  if (!account || !hasAthleteAccess(capabilities)) return null;
  return (
    <PrivacyCenter
      key={account.id}
      owner={account.id}
      getScopedApi={getScopedApi}
      signOut={signOut}
    />
  );
}
