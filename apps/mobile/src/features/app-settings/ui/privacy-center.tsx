import { useCallback, useRef, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { onlineManager, useQueryClient } from '@tanstack/react-query';
import { useIntl } from 'react-intl';
import {
  AppState,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';

import { accountQueryKeys } from '@/shared/api/query-client';
import { createThemedStyles, useMobileTheme } from '@/shared/config/theme-provider';
import {
  createDeletionIntake,
  type DeletionScope,
  type DeletionStatus,
} from '../model/deletion-intake';

export function PrivacyCenterLink() {
  const intl = useIntl();
  const router = useRouter();
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      testID="settings-privacy-center"
      style={styles.button}
      onPress={() => router.push('/profile/privacy')}
    >
      <Text style={styles.label}>{intl.formatMessage({ id: 'web.privacyCenter.title' })}</Text>
    </Pressable>
  );
}

export function PrivacyCenter({
  owner,
  getScopedApi,
  signOut,
}: {
  owner: string;
  getScopedApi: DeletionScope['getScopedApi'];
  signOut: () => Promise<void>;
}) {
  const intl = useIntl();
  const t = (key: string) => intl.formatMessage({ id: `web.privacyCenter.${key}` });
  const router = useRouter();
  const client = useQueryClient();
  const styles = useStyles();
  const { palette } = useMobileTheme();
  const intake = useRef<ReturnType<typeof createDeletionIntake> | null>(null);
  const password = useRef('');
  const [inputVersion, setInputVersion] = useState(0);
  const [hasPassword, setHasPassword] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [status, setStatus] = useState<DeletionStatus>({ kind: 'loading' });

  const clearForm = useCallback(() => {
    password.current = '';
    setInputVersion((version) => version + 1);
    setHasPassword(false);
    setConfirmed(false);
  }, []);

  useFocusEffect(
    useCallback(() => {
      const key = accountQueryKeys.me(owner);
      const cache = client.getQueryCache();
      const lookup = () => cache.find({ queryKey: key, exact: true });
      const marker = lookup();
      // A focused screen is not necessarily foregrounded. Do not depend
      // on the Auth provider's cache cleanup order for sensitive input.
      const isCurrent = () =>
        AppState.currentState === 'active' &&
        Boolean(marker && marker === lookup() && client.getQueryData(key));
      clearForm();
      setStatus({ kind: 'loading' });
      if (!isCurrent()) {
        setStatus({ kind: 'scopeChanged' });
        return;
      }
      const session = createDeletionIntake({
        getScopedApi,
        isCurrent,
        isOnline: () => onlineManager.isOnline(),
        publish: setStatus,
      });
      intake.current = session;
      const invalidate = () => {
        if (intake.current !== session) return;
        session.close();
        intake.current = null;
        clearForm();
        setStatus({ kind: 'scopeChanged' });
      };
      const unsubscribe = cache.subscribe(() => {
        if (!isCurrent()) invalidate();
      });
      const subscription = AppState.addEventListener('change', (state) => {
        if (state !== 'active') invalidate();
      });
      void session.read();
      return () => {
        subscription.remove();
        unsubscribe();
        session.close();
        if (intake.current === session) intake.current = null;
        clearForm();
        setStatus({ kind: 'loading' });
      };
    }, [client, owner, getScopedApi, clearForm]),
  );

  function refresh() {
    clearForm();
    void intake.current?.read();
  }

  function submit() {
    const session = intake.current;
    if (!session?.current() || !confirmed || !password.current.trim()) return;
    const value = password.current;
    clearForm();
    void session.submit(value, confirmed);
  }

  const receipt = status.kind === 'ready' ? status.request : null;
  const busy = status.kind === 'loading';
  const canSubmit = status.kind === 'ready' && !receipt && confirmed && hasPassword;
  const sessionCurrent = status.kind !== 'scopeChanged';
  const visible = status;
  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      <Text accessibilityRole="header" style={styles.heading}>
        {t('dataTitle')}
      </Text>
      <View style={styles.card}>
        <Text style={styles.hint}>
          {intl.formatMessage({ id: 'mobile.privacy.dataDescription' })}
        </Text>
        <Pressable
          accessibilityRole="button"
          style={styles.button}
          onPress={() => router.push('/workouts')}
        >
          <Text style={styles.label}>{intl.formatMessage({ id: 'mobile.tabs.workouts' })}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          style={styles.button}
          onPress={() => router.push('/profile/measurements')}
        >
          <Text style={styles.label}>{t('measurements')}</Text>
        </Pressable>
      </View>
      <Text accessibilityRole="header" style={styles.heading}>
        {t('deletionTitle')}
      </Text>
      <View style={styles.card}>
        <Text style={styles.hint}>{t('deletionExplanation')}</Text>
        {visible.kind === 'ready' && receipt ? (
          <View accessibilityLiveRegion="polite">
            <Text style={styles.label}>{t('requested')}</Text>
            <Text selectable style={styles.hint}>
              {intl.formatMessage({ id: 'web.privacyCenter.receiptId' }, { id: receipt.id })}
            </Text>
            <Text style={styles.hint}>
              {intl.formatMessage(
                { id: 'web.privacyCenter.requestedAt' },
                {
                  date:
                    intl.formatDate(receipt.requestedAt, { dateStyle: 'medium', timeZone: 'UTC' }) +
                    ' ' +
                    intl.formatTime(receipt.requestedAt, { timeStyle: 'short', timeZone: 'UTC' }),
                },
              )}
            </Text>
          </View>
        ) : null}
        {visible.kind === 'ready' && !receipt ? (
          <>
            <Text style={styles.hint}>{t('noRequest')}</Text>
            <Text style={styles.label}>{t('password')}</Text>
            <TextInput
              key={inputVersion}
              testID="privacy-password"
              accessibilityLabel={t('password')}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="current-password"
              style={styles.input}
              onChangeText={(value) => {
                if (!intake.current?.current()) return;
                password.current = value;
                setHasPassword(Boolean(value.trim()));
              }}
            />
            <View style={styles.row}>
              <Text style={[styles.hint, styles.flex]}>{t('confirm')}</Text>
              <Switch
                testID="privacy-confirm"
                accessibilityLabel={t('confirm')}
                value={confirmed}
                onValueChange={(value) => {
                  if (intake.current?.current()) setConfirmed(value);
                }}
                trackColor={{ false: palette.border, true: palette.primary }}
              />
            </View>
            <Pressable
              testID="privacy-submit"
              accessibilityRole="button"
              accessibilityState={{ disabled: !canSubmit }}
              disabled={!canSubmit}
              style={[styles.button, !canSubmit && styles.disabled]}
              onPress={submit}
            >
              <Text style={styles.danger}>{t('submit')}</Text>
            </Pressable>
          </>
        ) : null}
        {visible.kind === 'loading' ? (
          <Text accessibilityLiveRegion="polite" style={styles.hint}>
            {t('pending')}
          </Text>
        ) : visible.kind !== 'ready' ? (
          <Text accessibilityRole="alert" style={styles.danger}>
            {visible.kind === 'scopeChanged'
              ? intl.formatMessage({ id: 'mobile.privacy.sessionChanged' })
              : t(visible.kind)}
          </Text>
        ) : null}
        {sessionCurrent && visible.kind !== 'unauthenticated' ? (
          <Pressable
            testID="privacy-refresh"
            accessibilityRole="button"
            disabled={busy}
            accessibilityState={{ disabled: busy }}
            style={[styles.button, busy && styles.disabled]}
            onPress={refresh}
          >
            <Text style={styles.label}>{t('refresh')}</Text>
          </Pressable>
        ) : null}
        {visible.kind === 'unauthenticated' && sessionCurrent ? (
          <Pressable
            accessibilityRole="button"
            style={styles.button}
            onPress={() => {
              if (intake.current?.current()) void signOut();
            }}
          >
            <Text style={styles.label}>{t('signIn')}</Text>
          </Pressable>
        ) : null}
      </View>
    </ScrollView>
  );
}

const useStyles = createThemedStyles((palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: palette.background },
    content: { padding: 24, gap: 16 },
    heading: { color: palette.text, fontSize: 20, fontWeight: '700' },
    card: {
      gap: 12,
      borderWidth: 1,
      borderColor: palette.border,
      borderRadius: 16,
      backgroundColor: palette.surface,
      padding: 16,
    },
    hint: { color: palette.muted, fontSize: 14 },
    label: { color: palette.text, fontSize: 16, fontWeight: '600' },
    danger: { color: palette.error, fontSize: 16, fontWeight: '600' },
    input: {
      color: palette.text,
      minHeight: 48,
      borderColor: palette.border,
      borderWidth: 1,
      borderRadius: 10,
      padding: 12,
    },
    button: {
      minHeight: 48,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: palette.border,
      borderRadius: 12,
      padding: 12,
    },
    disabled: { opacity: 0.5 },
    row: { flexDirection: 'row', gap: 12, alignItems: 'center' },
    flex: { flex: 1 },
  }),
);
