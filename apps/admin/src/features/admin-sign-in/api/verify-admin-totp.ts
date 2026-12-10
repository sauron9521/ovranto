/** This versioned route enters the generated contract at the coordinated cutover. */
export async function verifyAdminTotp(
  code: string,
): Promise<'verified' | 'invalid' | 'limited' | 'unavailable'> {
  const response = await fetch('/backend/v1/auth/admin-mfa/totp', {
    method: 'POST',
    credentials: 'same-origin',
    mode: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  if (response.status === 401) return 'invalid';
  if (response.status === 429) return 'limited';
  if (response.status !== 200) return 'unavailable';

  const body: unknown = await response.json();
  return body !== null &&
    typeof body === 'object' &&
    !Array.isArray(body) &&
    Object.keys(body).length === 1 &&
    Object.hasOwn(body, 'mfaRequired') &&
    'mfaRequired' in body &&
    body.mfaRequired === false
    ? 'verified'
    : 'unavailable';
}
