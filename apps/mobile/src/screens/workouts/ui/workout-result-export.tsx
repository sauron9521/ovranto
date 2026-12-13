import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Platform, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { useIntl } from 'react-intl';
import { useFocusEffect } from 'expo-router';
import { focusManager, onlineManager, useQueryClient } from '@tanstack/react-query';
import {
  HistoryExportError,
  readWorkoutResult,
  workoutResultFile,
  type WorkoutResult,
} from '@ovranto/api-client/history-export';
import { useAuth } from '@/features/auth';
import { accountQueryKeys } from '@/shared/api/query-client';
import { createThemedStyles } from '@/shared/config/theme-provider';
import { saveExport } from '@/shared/lib/save-export';
import { workoutExportScope } from '../model/workout-export-scope';

export function WorkoutResultExport({
  id,
  owner,
  onDenied,
}: {
  id: string;
  owner: string;
  onDenied: () => void;
}) {
  const styles = useStyles();
  const intl = useIntl();
  const t = (key: string) => intl.formatMessage({ id: 'workouts.resultExport.' + key });
  const client = useQueryClient();
  const { getScopedApi, signOut } = useAuth();
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ result: WorkoutResult; current: () => boolean } | null>(
    null,
  );

  const close = useCallback(() => {
    active.current?.abort();
    active.current = null;
    setBusy(false);
    setPreview(null);
    setNotice(null);
  }, []);
  useLayoutEffect(() => () => active.current?.abort(), []);
  useFocusEffect(
    useCallback(() => {
      const unsubscribe = focusManager.subscribe((focused) => {
        if (!focused) close();
      });
      return () => {
        unsubscribe();
        close();
      };
    }, [close]),
  );

  async function open() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    const current = workoutExportScope(client, owner, signal);
    setBusy(true);
    setNotice(null);
    try {
      if (!onlineManager.isOnline()) throw new HistoryExportError('offline');
      const api = getScopedApi(current);
      if (!api) throw new HistoryExportError('changed');
      const result = await readWorkoutResult({
        api,
        id,
        signal,
        current,
        locale: intl.locale === 'en' ? 'en' : 'uk',
      });
      if (current()) setPreview({ result, current });
    } catch (error) {
      if (!current()) return;
      const code = error instanceof HistoryExportError ? error.code : null;
      if (code === 401 || code === 403 || code === 404) {
        onDenied();
        client.removeQueries({ queryKey: accountQueryKeys.workoutDetail(owner, id), exact: true });
        if (code === 401) await signOut();
        return;
      }
      active.current = null;
      setBusy(false);
      setNotice(code === 429 ? 'rate' : 'failed');
    } finally {
      if (active.current === controller) {
        setBusy(false);
        if (!current()) close();
      }
    }
  }

  async function send(action: 'copy' | 'share' | 'txt' | 'json') {
    if (!preview?.current() || busy) return;
    const { result, current } = preview;
    setBusy(true);
    setNotice(null);
    try {
      if (action === 'copy') {
        const clipboard = await import('expo-clipboard');
        if (!current()) return;
        const copied = await clipboard.setStringAsync(result.text);
        if (current()) setNotice(copied ? 'copied' : 'copyError');
      } else if (action === 'share') {
        if (Platform.OS === 'web') await navigator.share({ text: result.text });
        else await Share.share({ message: result.text });
      } else await saveExport(workoutResultFile(result, action), current);
    } catch (error) {
      if (
        current() &&
        !(action === 'share' && error instanceof Error && error.name === 'AbortError')
      )
        setNotice(
          action === 'copy' ? 'copyError' : action === 'share' ? 'shareError' : 'fileError',
        );
    } finally {
      if (current()) setBusy(false);
    }
  }

  return (
    <View style={styles.group}>
      {!busy && !preview && (
        <ExportButton label={t('open')} onPress={() => void open()} disabled={busy} />
      )}
      {busy && !preview && (
        <Text accessibilityLiveRegion="polite" style={styles.label}>
          {t('loading')}
        </Text>
      )}
      {preview && (
        <>
          <Text accessibilityRole="header" style={styles.heading}>
            {t('open')}
          </Text>
          <Text style={styles.label}>{t('hint')}</Text>
          <Text selectable style={styles.result}>
            {preview.result.text}
          </Text>
          <View style={styles.buttons}>
            <ExportButton label={t('copy')} onPress={() => void send('copy')} disabled={busy} />
            {(Platform.OS !== 'web' ||
              (typeof navigator !== 'undefined' && typeof navigator.share === 'function')) && (
              <ExportButton label={t('share')} onPress={() => void send('share')} disabled={busy} />
            )}
            <ExportButton label={t('saveJson')} onPress={() => void send('json')} disabled={busy} />
            <ExportButton label={t('saveTxt')} onPress={() => void send('txt')} disabled={busy} />
          </View>
        </>
      )}
      {notice && (
        <Text
          accessibilityLiveRegion="polite"
          style={notice === 'copied' ? styles.label : styles.error}
        >
          {t(notice)}
        </Text>
      )}
      {(busy || preview) && (
        <ExportButton label={t(preview ? 'close' : 'cancel')} onPress={close} />
      )}
    </View>
  );
}

function ExportButton({
  label,
  onPress,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={styles.button}
    >
      <Text style={styles.label}>{label}</Text>
    </Pressable>
  );
}

const useStyles = createThemedStyles((palette) =>
  StyleSheet.create({
    group: { gap: 10 },
    buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    heading: { fontWeight: '600', fontSize: 18, color: palette.text },
    label: { color: palette.text, fontSize: 15 },
    error: { color: palette.error },
    result: {
      color: palette.text,
      backgroundColor: palette.surface,
      padding: 14,
      borderRadius: 12,
      lineHeight: 22,
    },
    button: {
      borderWidth: 1,
      borderColor: palette.border,
      borderRadius: 12,
      padding: 12,
      minHeight: 44,
      alignItems: 'center',
      justifyContent: 'center',
    },
  }),
);
