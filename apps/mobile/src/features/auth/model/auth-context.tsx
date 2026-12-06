import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type PropsWithChildren,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';

import type { MobileAuthErrorCode } from '@/shared/i18n/mobile-messages';
import { createMobileApi } from '@/shared/api/client';
import { readMobileAccount, readMobileAccountCapabilities } from '@/shared/api/account-reads';
import {
  hasMobileAccess,
  parseAccountCapabilities,
  type AccountCapabilities,
} from './account-capabilities';
import { accountQueryKeys } from '@/shared/api/query-client';
import {
  getMobileLoginError,
  getMobileLoginTransportError,
  validateMobileCredentials,
} from '../lib/login-flow';
import {
  issueMobileTokens,
  refreshMobileTokens,
  revokeMobileTokens,
} from '../api/mobile-token-api';
import { MobileTokenSession } from './mobile-token-session';
import { refreshTokenStore } from './refresh-token-store';
import { useAuthBootstrap, useAuthForeground } from './use-auth-lifecycle';
import { noPrivateDataLifecycle, type PrivateDataLifecycle } from './private-data-lifecycle';
import type { Account } from './account';

type Result = { success: true } | { success: false; code: MobileAuthErrorCode };
type AuthValue = {
  account: Account | null;
  capabilities: AccountCapabilities | null;
  restoring: boolean;
  recoveryAvailable: boolean;
  retryVerification: () => Promise<Result>;
  signIn: (email: string, password: string) => Promise<Result>;
  signOut: () => Promise<void>;
  getApi: () => ReturnType<typeof createMobileApi> | null;
  getScopedApi: (isCurrent: () => boolean) => ReturnType<typeof createMobileApi> | null;
};
const AuthContext = createContext<AuthValue | null>(null);

/**
 * Access tokens are memory-only. A single-use refresh token is persisted only
 * on native platforms, rotated serially, and verified with the current-account and capability reads.
 */
export function AuthProvider({
  children,
  privateData = noPrivateDataLifecycle,
}: PropsWithChildren<{ privateData?: PrivateDataLifecycle }>) {
  const [account, setAccount] = useState<Account | null>(null);
  const [capabilities, setCapabilities] = useState<AccountCapabilities | null>(null);
  const [restoring, setRestoring] = useState(true);
  const [recoveryAvailable, setRecoveryAvailable] = useState(false);
  // The composition root supplies one stable private-data lifecycle instance.
  useEffect(() => () => privateData.lock(), [privateData]);
  const queryClient = useQueryClient();
  const baseUrl = process.env.EXPO_PUBLIC_API_URL?.trim();

  const getGuestApi = useCallback(() => {
    if (!baseUrl) return null;
    try {
      return createMobileApi(baseUrl, () => null);
    } catch {
      return null;
    }
  }, [baseUrl]);

  const [session] = useState(
    () =>
      new MobileTokenSession(
        refreshTokenStore,
        async (refreshToken, isCurrent) => {
          const api = getGuestApi();
          if (!api) throw new Error('Mobile API is not configured.');
          return refreshMobileTokens(api, refreshToken, isCurrent);
        },
        async (refreshToken) => {
          const api = getGuestApi();
          if (api) await revokeMobileTokens(api, refreshToken);
        },
        () => {
          // Expired or replayed refresh tokens invalidate all private UI state.
          void privateData.end();
          queryClient.clear();
          setAccount(null);
          setCapabilities(null);
        },
      ),
  );

  const getApi = useCallback(() => {
    if (!baseUrl) return null;
    try {
      return createMobileApi(baseUrl, () => session.getAccessToken());
    } catch {
      return null;
    }
  }, [baseUrl, session]);

  // A long-running reviewed operation must never attach a newer account's token.
  const getScopedApi = useCallback(
    (isCurrent: () => boolean) => {
      if (!baseUrl || !isCurrent()) return null;
      const revision = session.revision;
      try {
        return createMobileApi(baseUrl, async () => {
          if (revision !== session.revision || !isCurrent()) throw new Error('session-changed');
          const token = await session.getAccessToken();
          if (!token || revision !== session.revision || !isCurrent())
            throw new Error('session-changed');
          return token;
        });
      } catch {
        return null;
      }
    },
    [baseUrl, session],
  );

  // Use a non-rotating token reader for manual post-startup verification.
  const getVerificationApi = useCallback(
    (isCurrent: () => boolean) => {
      if (!baseUrl || !isCurrent()) return null;
      try {
        return createMobileApi(baseUrl, () => {
          if (!isCurrent()) throw new Error('session-changed');
          return session.getRevalidationToken();
        });
      } catch {
        return null;
      }
    },
    [baseUrl, session],
  );

  useAuthBootstrap({
    baseUrl,
    session,
    getScopedApi,
    queryClient,
    setAccount,
    setCapabilities,
    setRecoveryAvailable,
    setRestoring,
    privateData,
  });

  const retryVerification = useCallback(async (): Promise<Result> => {
    if (!recoveryAvailable || !session.canRevalidate()) {
      setRecoveryAvailable(false);
      return { success: false, code: 'sessionExpired' };
    }
    const revision = session.revision;
    const isCurrent = () => session.revision === revision;
    const api = getVerificationApi(isCurrent);
    if (!api) return { success: false, code: 'apiUnavailable' };

    try {
      const result = await readMobileAccount(api, isCurrent);
      if (!isCurrent()) {
        return { success: false, code: 'sessionChanged' };
      }
      if (result.response.status === 200 && result.data) {
        const grantResult = await readMobileAccountCapabilities(api, isCurrent);
        if (!isCurrent()) {
          return { success: false, code: 'sessionChanged' };
        }
        const grants =
          grantResult.response.status === 200 ? parseAccountCapabilities(grantResult.data) : null;
        if (grants && hasMobileAccess(grants)) {
          queryClient.clear();
          queryClient.setQueryData(accountQueryKeys.me(result.data.id), result.data);
          void privateData.verified(result.data.id, grants);
          setCapabilities(grants);
          setAccount(result.data);
          setRecoveryAvailable(false);
          return { success: true };
        }
        if (
          grantResult.response.status === 401 ||
          grantResult.response.status === 403 ||
          (grants && !hasMobileAccess(grants))
        ) {
          void privateData.end();
          await session.clear();
          setCapabilities(null);
          setRecoveryAvailable(false);
        }
      } else if (result.response.status === 401 || result.response.status === 403) {
        void privateData.end();
        await session.clear();
        setCapabilities(null);
        setRecoveryAvailable(false);
      }
      return { success: false, code: 'sessionVerificationFailed' };
    } catch {
      if (!isCurrent()) return { success: false, code: 'sessionChanged' };
      // Retain the rotated refresh token; never retry the one-time refresh call.
      return { success: false, code: 'connectionFailed' };
    }
  }, [getVerificationApi, privateData, queryClient, recoveryAvailable, session]);

  const signIn = useCallback(
    async (email: string, password: string): Promise<Result> => {
      if (restoring) return { success: false, code: 'restoring' };
      const validation = validateMobileCredentials(email, password);
      if (validation) return { success: false, code: validation };

      const guestApi = getGuestApi();
      if (!guestApi) {
        return { success: false, code: 'apiUnavailable' };
      }

      privateData.lock();
      setRecoveryAvailable(false);
      let issuedRefreshToken: string | null = null;
      let verified = false;
      let stage: 'issue' | 'persist' | 'verify' = 'issue';
      try {
        const issued = await issueMobileTokens(guestApi, email.trim(), password);
        if (issued.response.status !== 200 || !issued.data) {
          return { success: false, code: getMobileLoginError(issued.response.status) };
        }
        issuedRefreshToken = issued.data.refreshToken;

        stage = 'persist';
        if (!(await session.accept(issued.data))) {
          return { success: false, code: 'storageFailed' };
        }

        // Never unlock based only on token issuance or SecureStore contents.
        stage = 'verify';
        const revision = session.revision;
        const isCurrent = () => session.revision === revision;
        const api = getScopedApi(isCurrent);
        if (!api) return { success: false, code: 'apiUnavailable' };
        const me = await readMobileAccount(api, isCurrent);
        if (me.response.status !== 200 || !me.data || !isCurrent()) {
          return { success: false, code: 'verificationFailed' };
        }

        const grantResult = await readMobileAccountCapabilities(api, isCurrent);
        if (!isCurrent() || grantResult.response.status !== 200) {
          return { success: false, code: 'permissionsFailed' };
        }
        const grants = parseAccountCapabilities(grantResult.data);
        if (!grants || !hasMobileAccess(grants)) {
          return { success: false, code: 'mobileAccessDenied' };
        }

        queryClient.clear();
        queryClient.setQueryData(accountQueryKeys.me(me.data.id), me.data);
        void privateData.verified(me.data.id, grants);
        setCapabilities(grants);
        setAccount(me.data);
        verified = true;
        return { success: true };
      } catch {
        // Identify the failed step without exposing credentials or raw exceptions.
        return { success: false, code: getMobileLoginTransportError(stage) };
      } finally {
        if (!verified) {
          void privateData.end();
          await session.clear().catch(() => undefined);
          queryClient.clear();
          setAccount(null);
          setCapabilities(null);
          if (issuedRefreshToken) {
            try {
              await revokeMobileTokens(guestApi, issuedRefreshToken);
            } catch {
              // Best effort. Nothing is deliberately retained in local memory.
            }
          }
        }
      }
    },
    [getGuestApi, getScopedApi, privateData, queryClient, restoring, session],
  );

  const signOut = useCallback(async () => {
    const refreshToken = session.currentRefreshToken;
    const guestApi = getGuestApi();
    const cleanup = privateData.end();
    queryClient.clear();
    setAccount(null);
    setCapabilities(null);
    setRecoveryAvailable(false);
    await session.clear().catch(() => undefined);
    if (guestApi && refreshToken) {
      try {
        await revokeMobileTokens(guestApi, refreshToken);
      } catch {
        // The local credential is discarded before remote revocation.
      }
    }
    await cleanup;
  }, [getGuestApi, privateData, queryClient, session]);

  useAuthForeground({
    account,
    session,
    getScopedApi,
    queryClient,
    setAccount,
    setCapabilities,
    setRecoveryAvailable,
    privateData,
  });

  const value = useMemo(
    () => ({
      account,
      capabilities,
      restoring,
      recoveryAvailable,
      retryVerification,
      signIn,
      signOut,
      getApi,
      getScopedApi,
    }),
    [
      account,
      capabilities,
      restoring,
      recoveryAvailable,
      retryVerification,
      signIn,
      signOut,
      getApi,
      getScopedApi,
    ],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth requires AuthProvider');
  return value;
}
