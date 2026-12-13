import { z } from 'zod';

function numericText(min: number, max: number, precision: 0 | 1 | 2, message: string) {
  const pattern =
    precision === 0 ? /^\d+$/ : precision === 1 ? /^\d+(?:[.,]\d)?$/ : /^\d+(?:[.,]\d{1,2})?$/;
  return z
    .string()
    .trim()
    .refine((text) => {
      if (text === '') return true;
      const value = Number(text.replace(',', '.'));
      return pattern.test(text) && value >= min && value <= max;
    }, message);
}

// Creation and results share the same API units, ranges and precision.
export const metricInputs = {
  reps: numericText(1, 1000, 0, 'invalidReps'),
  weightKg: numericText(0, 999999.99, 2, 'invalidWeight'),
  durationSeconds: numericText(1, 604800, 0, 'invalidDuration'),
  distanceMeters: numericText(0, 99999999.99, 2, 'invalidDistance'),
  restSeconds: numericText(0, 86400, 0, 'invalidRest'),
  rpe: numericText(1, 10, 1, 'invalidRpe'),
  rir: numericText(0, 10, 0, 'invalidRir'),
};
