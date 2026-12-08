import { useRef, useState } from 'react';
import { useRouter } from 'expo-router';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useIntl } from 'react-intl';
import {
  useReceivedTemplates,
  useReceivedTemplate,
  useOwnTemplate,
  canApplyOwn,
  type ApplyResult,
} from '@/features/workouts';
import { createThemedStyles } from '@/shared/config/theme-provider';

function useCopy() {
  const intl = useIntl();
  return { intl, t: (key: string) => intl.formatMessage({ id: 'web.receivedTemplates.' + key }) };
}
export function TemplateAction({
  label,
  onPress,
  disabled = false,
  testID,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  testID?: string;
}) {
  const styles = useTemplateStyles();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.button, disabled && styles.disabled]}
    >
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>
  );
}
export function ReceivedTemplatesScreen() {
  const styles = useTemplateStyles(),
    router = useRouter(),
    { t, intl } = useCopy();
  const [page, setPage] = useState(1);
  const { query, scope, available } = useReceivedTemplates(page);
  const ready =
    available && scope?.isCurrent() && query.isSuccess && !query.isFetching && !query.isPaused;
  const rows = ready ? query.data : undefined;
  if (rows && page > Math.max(1, rows.totalPages)) {
    setPage(Math.max(1, rows.totalPages));
  }
  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.title}>{t('title')}</Text>
      <Text style={styles.muted}>{t('description')}</Text>
      <Text style={styles.muted}>{t('statusHint')}</Text>
      {query.isFetching && !query.isPaused && <ActivityIndicator />}
      {(!available || !scope?.isCurrent() || query.isError || query.isPaused) && (
        <Text accessibilityRole="alert" style={styles.error}>
          {t('unavailable')}
        </Text>
      )}
      {rows && rows.data.length === 0 && <Text style={styles.muted}>{t('empty')}</Text>}
      {rows?.data.map((row) => (
        <View key={row.id} style={styles.card}>
          <Text style={styles.heading}>{t(row.revokedAt ? 'revoked' : 'notRevoked')}</Text>
          <Text style={styles.muted}>
            {t('trainerId')}: {row.trainerId}
          </Text>
          <Text style={styles.muted}>
            {t('templateId')}: {row.templateId}
          </Text>
          <Text style={styles.muted}>
            {t('grantedAt')}:{' '}
            {new Intl.DateTimeFormat(intl.locale, {
              dateStyle: 'medium',
              timeStyle: 'short',
              timeZone: 'UTC',
            }).format(new Date(row.grantedAt))}{' '}
            UTC
          </Text>
          {!row.revokedAt && (
            <TemplateAction
              label={t('open')}
              testID={'received-template-open-' + row.id}
              onPress={() =>
                router.push({
                  pathname: '/workouts/templates/[shareId]',
                  params: { shareId: row.id },
                })
              }
            />
          )}
        </View>
      ))}
      {page > 1 && (
        <TemplateAction
          label={t('previous')}
          disabled={query.isFetching}
          onPress={() => setPage(page - 1)}
        />
      )}
      {rows && page < rows.totalPages && (
        <TemplateAction label={t('next')} onPress={() => setPage(page + 1)} />
      )}
      <TemplateAction
        label={intl.formatMessage({ id: 'common.retry' })}
        disabled={query.isFetching && !query.isPaused}
        onPress={() => void query.refetch()}
      />
    </ScrollView>
  );
}
const targets = [
  'plannedReps',
  'plannedWeightKg',
  'plannedDurationSeconds',
  'plannedDistanceMeters',
  'restSeconds',
  'targetRpe',
  'targetRir',
] as const;
export function ReceivedTemplateScreen({ id }: { id: string }) {
  const resource = useReceivedTemplate(id);
  return (
    <TemplateReview
      resource={resource}
      content={resource.query.data}
      applicable={true}
      own={false}
    />
  );
}
export function OwnTemplateScreen({ id }: { id: string }) {
  const resource = useOwnTemplate(id);
  const snapshot = resource.query.data;
  return (
    <TemplateReview
      resource={resource}
      content={snapshot ? { ...snapshot.template, revision: snapshot.revision } : undefined}
      applicable={!!snapshot && canApplyOwn(snapshot)}
      own={true}
      archived={!!snapshot?.template.archivedAt}
    />
  );
}
type Content = NonNullable<ReturnType<typeof useReceivedTemplate>['query']['data']>;
function TemplateReview({
  resource,
  content: raw,
  applicable,
  own,
  archived = false,
}: {
  resource: ReturnType<typeof useReceivedTemplate> | ReturnType<typeof useOwnTemplate>;
  content: Omit<Content, 'shareId'> | undefined;
  applicable: boolean;
  own: boolean;
  archived?: boolean;
}) {
  const styles = useTemplateStyles(),
    router = useRouter(),
    { t, intl } = useCopy();
  const { query, scope, mutation, available } = resource;
  const clone = 'cloneMutation' in resource ? resource.cloneMutation : undefined;
  const cloneResult = clone?.data;
  const busy = mutation.isPending || !!clone?.isPending;
  const [reviewed, setReviewed] = useState<string | null>(null);
  const [copy, setCopy] = useState<{ revision: string; title: string } | null>(null);
  const [result, setResult] = useState<ApplyResult | null>(null);
  const [attemptRevision, setAttemptRevision] = useState<string | null>(null);
  const lock = useRef(false);
  const content =
    available && scope?.isCurrent() && query.isSuccess && !query.isFetching && !query.isPaused
      ? raw
      : undefined;
  const lost = [result?.kind, cloneResult?.kind].some(
    (kind) =>
      kind === 'unauthenticated' ||
      kind === 'forbidden' ||
      kind === 'not_found' ||
      kind === 'session_changed',
  );
  const cloneBlocked =
    cloneResult?.kind === 'conflict' ||
    cloneResult?.kind === 'uncertain' ||
    cloneResult?.kind === 'saved' ||
    clone?.isError;
  const copyTitle = copy?.title.trim() ?? '';
  const copyReady = !!copy && copy.revision === content?.revision && !cloneBlocked;
  const retry =
    result &&
    ['uncertain', 'rate_limited', 'offline'].includes(result.kind) &&
    content?.revision === attemptRevision;
  function submit() {
    if (
      !applicable ||
      !content ||
      !scope?.isCurrent() ||
      reviewed !== content.revision ||
      lock.current ||
      busy ||
      (result && !retry)
    )
      return;
    lock.current = true;
    setAttemptRevision(reviewed);
    setReviewed(null);
    mutation.mutate(reviewed, {
      onSuccess: (outcome) => {
        if (scope.isCurrent()) setResult(outcome);
      },
      onError: () => {
        if (scope.isCurrent()) setResult({ kind: 'uncertain' });
      },
      onSettled: () => {
        lock.current = false;
      },
    });
  }
  function submitClone() {
    if (
      !clone ||
      !scope?.isCurrent() ||
      !copyReady ||
      archived ||
      lost ||
      busy ||
      lock.current ||
      copyTitle.length < 2 ||
      copyTitle.length > 120
    )
      return;
    lock.current = true;
    const revision = copy.revision;
    setCopy(null);
    clone.mutate(
      { revision, title: copyTitle },
      {
        onSuccess: (outcome) => {
          if (outcome.kind === 'saved' && scope.isCurrent()) {
            router.replace({
              pathname: '/workouts/my-templates/[templateId]',
              params: { templateId: outcome.id },
            });
          }
        },
        onSettled: () => {
          lock.current = false;
        },
      },
    );
  }
  const ownCopy = (key: string) => intl.formatMessage({ id: 'web.ownTemplates.' + key });
  const errors = {
    offline: 'unavailable',
    invalid: 'invalid',
    conflict: 'conflict',
    unauthenticated: 'forbidden',
    forbidden: 'forbidden',
    not_found: 'unavailable',
    rate_limited: 'rateLimited',
    uncertain: 'uncertain',
    session_changed: 'unavailable',
    capacity: 'conflict',
  } as const;
  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {query.isFetching && !query.isPaused && <ActivityIndicator />}
      {((!content && !query.isFetching) || query.isPaused || query.isError) && (
        <Text accessibilityRole="alert" style={styles.error}>
          {t('unavailable')}
        </Text>
      )}
      {content && !lost && (
        <>
          <Text style={styles.title}>{content.title}</Text>
          {content.notes && <Text style={styles.muted}>{content.notes}</Text>}
          {content.exercises.map((ex) => (
            <View style={styles.card} key={ex.id}>
              <Text style={styles.heading}>{ex.exerciseNameSnapshot}</Text>
              {ex.notes && <Text style={styles.muted}>{ex.notes}</Text>}
              {ex.sets.map((set) => (
                <View key={set.id} style={styles.set}>
                  <Text style={styles.heading}>
                    {t('set')} {set.setNumber} · {t(set.setType)}
                  </Text>
                  {targets
                    .filter((field) => set[field] !== null)
                    .map((field) => (
                      <Text style={styles.muted} key={field}>
                        {t(field)}: {set[field]}
                      </Text>
                    ))}
                  {set.notes && <Text style={styles.muted}>{set.notes}</Text>}
                </View>
              ))}
            </View>
          ))}
          {!applicable && own ? (
            <Text style={styles.muted}>
              {intl.formatMessage({
                id: 'web.ownTemplates.' + (archived ? 'readOnly' : 'incomplete'),
              })}
            </Text>
          ) : (
            <>
              <Text style={styles.muted}>{t('applyHint')}</Text>
              <TemplateAction
                testID="received-template-apply"
                label={mutation.isPending ? t('pending') : retry ? t('retry') : t('apply')}
                disabled={busy || (!!result && !retry)}
                onPress={() => {
                  setCopy(null);
                  setReviewed(content.revision);
                }}
              />
              {reviewed === content.revision && !busy && (!result || retry) && (
                <View style={styles.card}>
                  <Text style={styles.heading}>{t('confirm')}</Text>
                  <TemplateAction
                    testID="received-template-confirm"
                    label={t('apply')}
                    onPress={submit}
                  />
                  <TemplateAction
                    label={intl.formatMessage({ id: 'common.cancel' })}
                    onPress={() => setReviewed(null)}
                  />
                </View>
              )}
            </>
          )}
          {clone && !archived && (
            <>
              <TemplateAction
                testID="own-template-clone"
                label={clone.isPending ? ownCopy('saving') : ownCopy('clone')}
                disabled={busy || cloneBlocked}
                onPress={() => {
                  setReviewed(null);
                  setCopy({ revision: content.revision, title: '' });
                }}
              />
              {copyReady && (
                <View style={styles.card}>
                  <Text style={styles.muted}>{ownCopy('cloneHint')}</Text>
                  <Text style={styles.heading}>{ownCopy('copyName')}</Text>
                  <TextInput
                    accessibilityLabel={ownCopy('copyName')}
                    style={styles.input}
                    maxLength={120}
                    value={copy.title}
                    editable={!busy}
                    onChangeText={(title) => setCopy({ ...copy, title })}
                  />
                  <TemplateAction
                    testID="own-template-clone-confirm"
                    label={ownCopy('clone')}
                    disabled={busy || copyTitle.length < 2}
                    onPress={submitClone}
                  />
                  <TemplateAction
                    label={intl.formatMessage({ id: 'common.cancel' })}
                    onPress={() => setCopy(null)}
                  />
                </View>
              )}
            </>
          )}
        </>
      )}
      {result?.kind === 'saved' && scope?.isCurrent() && available && (
        <>
          <Text style={styles.heading}>{t('created')}</Text>
          <TemplateAction
            label={t('openWorkout')}
            onPress={() => router.push({ pathname: '/workouts/[id]', params: { id: result.id } })}
          />
        </>
      )}
      {result && result.kind !== 'saved' && (
        <Text accessibilityRole="alert" style={styles.error}>
          {t(errors[result.kind])}
        </Text>
      )}
      {clone?.isError || cloneResult?.kind === 'uncertain' ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {ownCopy('lifecycleUncertain')}
        </Text>
      ) : cloneResult && cloneResult.kind !== 'saved' ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {cloneResult.kind === 'conflict' || cloneResult.kind === 'invalid'
            ? ownCopy(cloneResult.kind === 'conflict' ? 'lifecycleConflict' : 'lifecycleInvalid')
            : t(errors[cloneResult.kind])}
        </Text>
      ) : null}
      {!lost && (
        <TemplateAction
          label={intl.formatMessage({ id: 'common.retry' })}
          disabled={(query.isFetching && !query.isPaused) || busy}
          onPress={() => {
            setCopy(null);
            void query.refetch().then((fresh) => {
              if (fresh.isSuccess && cloneResult?.kind === 'conflict') clone?.reset();
            });
          }}
        />
      )}
    </ScrollView>
  );
}
export const useTemplateStyles = createThemedStyles((palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: palette.background },
    content: { padding: 20, gap: 14 },
    title: { fontSize: 26, fontWeight: '700', color: palette.text },
    heading: { fontSize: 17, fontWeight: '600', color: palette.text },
    muted: { color: palette.muted, fontSize: 14 },
    error: { color: palette.error, fontSize: 14 },
    card: {
      backgroundColor: palette.surface,
      borderWidth: 1,
      borderColor: palette.border,
      borderRadius: 12,
      padding: 16,
      gap: 10,
    },
    set: { borderTopWidth: 1, borderColor: palette.border, paddingTop: 10, gap: 4 },
    button: {
      backgroundColor: palette.primary,
      minHeight: 46,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      padding: 10,
    },
    buttonText: { color: palette.primaryForeground, fontWeight: '700', textAlign: 'center' },
    disabled: { opacity: 0.5 },
    input: {
      minHeight: 46,
      borderWidth: 1,
      borderColor: palette.border,
      borderRadius: 8,
      padding: 10,
      color: palette.text,
      backgroundColor: palette.surface,
    },
    row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  }),
);
