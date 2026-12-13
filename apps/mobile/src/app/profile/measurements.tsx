import { useAuth } from '@/features/auth';
import { hasAthleteAccess } from '@/features/auth/capabilities';
import { MeasurementJournal } from '@/features/profile';

export default function MeasurementsRoute() {
  const { account, capabilities, getScopedApi, signOut } = useAuth();
  if (!account || !hasAthleteAccess(capabilities)) return null;
  return (
    <MeasurementJournal
      key={account.id}
      owner={account.id}
      getScopedApi={getScopedApi}
      signOut={signOut}
    />
  );
}
