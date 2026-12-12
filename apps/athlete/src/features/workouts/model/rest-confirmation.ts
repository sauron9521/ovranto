import { createContext } from 'react';
import type { WorkoutSetData } from '../lib/workout-set-form';

export const RestConfirmation = createContext<((saved: WorkoutSetData) => void) | null>(null);
