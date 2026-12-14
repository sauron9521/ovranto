import { useState } from 'react';
import { useIntl } from 'react-intl';
import {
  Controller,
  useFieldArray,
  useFormContext,
  useWatch,
  type Control,
  type FieldErrors,
} from 'react-hook-form';
import { Pressable, Text, TextInput, View } from 'react-native';
import { ExercisePicker } from '@/features/exercises/picker';
import { maxPlannedSets, type MobileMultiWorkoutForm } from '@/features/workouts/create-schema';
import { useMobileTheme } from '@/shared/config/theme-provider';
import { useWorkoutFormStyles } from './create-workout-form-styles';

type OrderProps = {
  position: number;
  count: number;
  upLabel: string;
  downLabel: string;
  onMove: (destination: number) => void;
};

function OrderButtons({ position, count, upLabel, downLabel, onMove }: OrderProps) {
  const styles = useWorkoutFormStyles();
  if (count < 2) return null;
  return (
    <View style={styles.actions}>
      {([-1, 1] as const).map((step) => {
        const destination = position + step;
        const disabled = destination < 0 || destination >= count;
        return (
          <Pressable
            key={step}
            accessibilityRole="button"
            accessibilityLabel={step < 0 ? upLabel : downLabel}
            accessibilityState={{ disabled }}
            disabled={disabled}
            onPress={() => onMove(destination)}
            style={[styles.action, disabled && styles.disabled]}
          >
            <Text style={styles.arrow}>{step < 0 ? '↑' : '↓'}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

type ExerciseFieldsProps = {
  index: number;
  disabled: boolean;
  exerciseNames?: ReadonlyMap<string, string>;
  exerciseCount: number;
  onMove: OrderProps['onMove'];
  onRemove: () => void;
};

export function WorkoutExerciseFields({
  index,
  disabled,
  exerciseNames,
  exerciseCount,
  onMove,
  onRemove,
}: ExerciseFieldsProps) {
  const styles = useWorkoutFormStyles();
  const intl = useIntl();
  const t = (key: string) =>
    intl.formatMessage({ id: 'mobile.planning.' + key }, { exercise: index + 1 });
  const {
    control,
    setValue,
    getValues,
    formState: { errors },
  } = useFormContext<MobileMultiWorkoutForm>();
  const setsPath = `exercises.${index}.sets` as const;
  const { fields, append, insert, move, remove } = useFieldArray({
    control,
    name: setsPath,
  });
  const selectedId = useWatch({ control, name: `exercises.${index}.exerciseId` as const });
  const exerciseErrors = errors.exercises?.[index];

  function copySet(setIndex: number, copies: number) {
    // Read current input, including unsaved and collapsed fields, without RHF's row id.
    const sets = getValues(setsPath);
    const source = sets[setIndex];
    if (disabled || !source || sets.length + copies > maxPlannedSets) return;
    insert(
      setIndex + 1,
      Array.from({ length: copies }, () => ({ ...source })),
      { shouldFocus: false },
    );
  }

  return (
    <View style={styles.group}>
      <View style={styles.row}>
        <Text style={styles.label}>{t('exercise')}</Text>
        {!disabled && (
          <OrderButtons
            position={index}
            count={exerciseCount}
            onMove={onMove}
            upLabel={t('exerciseUp')}
            downLabel={t('exerciseDown')}
          />
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('removeExerciseLabel')}
          accessibilityState={{ disabled: disabled || exerciseCount < 2 }}
          testID={`workout-exercise-remove-${index}`}
          disabled={disabled || exerciseCount < 2}
          style={styles.disclosure}
          onPress={onRemove}
        >
          <Text style={styles.error}>{t('removeExercise')}</Text>
        </Pressable>
      </View>
      <ExercisePicker
        selectedId={selectedId}
        fallbackName={exerciseNames?.get(selectedId)}
        disabled={disabled}
        onSelect={(id) =>
          setValue(`exercises.${index}.exerciseId`, id, {
            shouldValidate: true,
            shouldDirty: true,
          })
        }
      />
      {exerciseErrors?.exerciseId?.message ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {t('chooseExercise')}
        </Text>
      ) : null}

      {fields.map((field, setIndex) => (
        <WorkoutSetFields
          key={field.id}
          index={index}
          setIndex={setIndex}
          control={control}
          disabled={disabled}
          setCount={fields.length}
          onMove={(destination) => move(setIndex, destination)}
          onCopy={(copies) => copySet(setIndex, copies)}
          onRemove={() => remove(setIndex)}
          errors={exerciseErrors?.sets?.[setIndex]}
        />
      ))}

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('addSetLabel')}
        accessibilityState={{ disabled: disabled || fields.length >= maxPlannedSets }}
        testID={`workout-set-add-${index}`}
        disabled={disabled || fields.length >= maxPlannedSets}
        onPress={() => append({ reps: '10', weightKg: '' })}
        style={styles.secondary}
      >
        <Text style={styles.text}>{t('addSet')}</Text>
      </Pressable>
    </View>
  );
}

type SetFieldsProps = {
  index: number;
  setIndex: number;
  control: Control<MobileMultiWorkoutForm>;
  disabled: boolean;
  setCount: number;
  onMove: OrderProps['onMove'];
  onCopy: (copies: number) => void;
  onRemove: () => void;
  errors?: FieldErrors<MobileMultiWorkoutForm['exercises'][number]['sets'][number]>;
};

const metrics = [
  ['reps', 'reps', 'number-pad'],
  ['weightKg', 'weight', 'decimal-pad'],
  ['durationSeconds', 'duration', 'number-pad'],
  ['distanceMeters', 'distance', 'decimal-pad'],
  ['restSeconds', 'rest', 'number-pad'],
  ['targetRpe', 'targetRpe', 'decimal-pad'],
  ['targetRir', 'targetRir', 'number-pad'],
] as const;

function WorkoutSetFields({
  index,
  setIndex,
  control,
  disabled,
  setCount,
  onMove,
  onCopy,
  onRemove,
  errors,
}: SetFieldsProps) {
  const styles = useWorkoutFormStyles();
  const { palette } = useMobileTheme();
  const intl = useIntl();
  const canRemove = setCount > 1;
  const [expanded, setExpanded] = useState(false);
  const path = `exercises.${index}.sets.${setIndex}` as const;
  const set = useWatch({ control, name: path });
  const t = (key: string) =>
    intl.formatMessage({ id: 'mobile.planning.' + key }, { exercise: index + 1, n: setIndex + 1 });
  const metric = (key: string) =>
    intl.formatMessage({ id: 'mobile.set.' + key }, { n: setIndex + 1 });
  // Never hide saved targets during draft review, including pending read-only retries.
  const visible = metrics.filter(
    ([key]) => key === 'reps' || key === 'weightKg' || expanded || set?.[key] || errors?.[key],
  );
  return (
    <View style={styles.set}>
      <View style={styles.row}>
        <Text style={styles.label}>
          {metric('title')}
          {set?.setType ? ' · ' + t(set.setType) : ''}
        </Text>
        {!disabled && (
          <OrderButtons
            position={setIndex}
            count={setCount}
            onMove={onMove}
            upLabel={t('setUp')}
            downLabel={t('setDown')}
          />
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('removeSetLabel')}
          accessibilityState={{ disabled: disabled || !canRemove }}
          testID={`workout-set-remove-${index}-${setIndex}`}
          style={styles.disclosure}
          disabled={disabled || !canRemove}
          onPress={onRemove}
        >
          <Text style={styles.error}>{t('removeSet')}</Text>
        </Pressable>
      </View>
      <View style={styles.row}>
        {visible.map(([key, label, keyboardType]) => {
          const title = metric(label);
          const error = errors?.[key]?.message;
          return (
            <View key={key} style={styles.metric}>
              <Text style={styles.label}>{title}</Text>
              <Controller
                control={control}
                name={`${path}.${key}` as const}
                render={({ field: input }) => (
                  <TextInput
                    testID={`workout-plan-${key}-${index}-${setIndex}`}
                    accessibilityLabel={intl.formatMessage(
                      { id: 'mobile.planning.field' },
                      {
                        field: key === 'weightKg' ? t('weightLabel') : title,
                        exercise: index + 1,
                        n: setIndex + 1,
                      },
                    )}
                    keyboardType={keyboardType}
                    value={input.value ?? ''}
                    placeholder="—"
                    placeholderTextColor={palette.muted}
                    onChangeText={(text) => {
                      // Keep the input mounted while replacing an existing target.
                      if (key !== 'reps' && key !== 'weightKg' && !text) setExpanded(true);
                      input.onChange(text);
                    }}
                    onBlur={input.onBlur}
                    style={styles.input}
                    editable={!disabled}
                  />
                )}
              />
              {error ? (
                <Text accessibilityRole="alert" style={styles.error}>
                  {metric(error)}
                </Text>
              ) : null}
            </View>
          );
        })}
      </View>
      {!disabled && setCount < maxPlannedSets && (
        <View style={styles.actions}>
          <Text style={styles.label}>{t('copies')}</Text>
          {[1, 2, 3]
            .filter((count) => setCount + count <= maxPlannedSets)
            .map((count) => (
              <Pressable
                key={count}
                accessibilityRole="button"
                accessibilityLabel={intl.formatMessage(
                  { id: 'mobile.planning.copySet' },
                  { exercise: index + 1, n: setIndex + 1, count },
                )}
                onPress={() => onCopy(count)}
                style={styles.action}
              >
                <Text style={styles.text}>+{count}</Text>
              </Pressable>
            ))}
        </View>
      )}
      {expanded ? <Text style={styles.hint}>{t('hint')}</Text> : null}
      {(expanded || visible.length < metrics.length) && !disabled ? (
        <Pressable
          testID={`workout-plan-more-${index}-${setIndex}`}
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          accessibilityLabel={t(expanded ? 'lessLabel' : 'moreLabel')}
          onPress={() => setExpanded(!expanded)}
          style={styles.disclosure}
        >
          <Text style={styles.text}>{t(expanded ? 'less' : 'more')}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
