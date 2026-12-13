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
import type { MobileMultiWorkoutForm } from '@/features/workouts/create-schema';
import { useMobileTheme } from '@/shared/config/theme-provider';
import { useWorkoutFormStyles } from './create-workout-form-styles';

type ExerciseFieldsProps = {
  index: number;
  disabled: boolean;
  canRemove: boolean;
  onRemove: () => void;
};

export function WorkoutExerciseFields({
  index,
  disabled,
  canRemove,
  onRemove,
}: ExerciseFieldsProps) {
  const styles = useWorkoutFormStyles();
  const intl = useIntl();
  const t = (key: string) =>
    intl.formatMessage({ id: 'mobile.planning.' + key }, { exercise: index + 1 });
  const {
    control,
    setValue,
    formState: { errors },
  } = useFormContext<MobileMultiWorkoutForm>();
  const { fields, append, remove } = useFieldArray({
    control,
    name: `exercises.${index}.sets` as const,
  });
  const selectedId = useWatch({ control, name: `exercises.${index}.exerciseId` as const });
  const exerciseErrors = errors.exercises?.[index];

  return (
    <View style={styles.group}>
      <View style={styles.row}>
        <Text style={styles.label}>{t('exercise')}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('removeExerciseLabel')}
          accessibilityState={{ disabled: disabled || !canRemove }}
          testID={`workout-exercise-remove-${index}`}
          disabled={disabled || !canRemove}
          onPress={onRemove}
        >
          <Text style={styles.error}>{t('removeExercise')}</Text>
        </Pressable>
      </View>
      <ExercisePicker
        selectedId={selectedId}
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
          canRemove={fields.length > 1}
          onRemove={() => remove(setIndex)}
          errors={exerciseErrors?.sets?.[setIndex]}
        />
      ))}

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('addSetLabel')}
        accessibilityState={{ disabled: disabled || fields.length >= 100 }}
        testID={`workout-set-add-${index}`}
        disabled={disabled || fields.length >= 100}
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
  canRemove: boolean;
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
  canRemove,
  onRemove,
  errors,
}: SetFieldsProps) {
  const styles = useWorkoutFormStyles();
  const { palette } = useMobileTheme();
  const intl = useIntl();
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
        <Text style={styles.label}>{metric('title')}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('removeSetLabel')}
          accessibilityState={{ disabled: disabled || !canRemove }}
          testID={`workout-set-remove-${index}-${setIndex}`}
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
