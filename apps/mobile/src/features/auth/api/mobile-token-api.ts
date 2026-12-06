import { postCompatibleApiRoute, type GymApiClient } from '@ovranto/api-client';

export function issueMobileTokens(api: GymApiClient, email: string, password: string) {
  return postCompatibleApiRoute('/auth/token', (path) =>
    api.POST(path, { body: { email, password } }),
  );
}

export async function refreshMobileTokens(
  api: GymApiClient,
  refreshToken: string,
  isCurrent: () => boolean,
) {
  const result = await postCompatibleApiRoute(
    '/auth/token/refresh',
    (path) => api.POST(path, { body: { refreshToken } }),
    isCurrent,
  );
  // Keep a late success so the session can revoke its successor after logout.
  if (result.response.status === 200 && result.data) return result.data;
  if (!isCurrent() || result.response.status === 401 || result.response.status === 403) return null;
  throw new Error('Could not rotate refresh token.');
}

export function revokeMobileTokens(api: GymApiClient, refreshToken: string) {
  return postCompatibleApiRoute('/auth/token/revoke', (path) =>
    api.POST(path, { body: { refreshToken } }),
  );
}
