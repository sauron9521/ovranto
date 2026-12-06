const publicationMessages = {
  EMPTY_PROGRAM: 'A program must contain at least one workout',
  WORKOUT_OUTSIDE_DURATION: 'A workout week cannot exceed the program duration',
  EMPTY_WORKOUT: 'Every program workout must contain at least one exercise',
  EMPTY_EXERCISE: 'Every program exercise must contain at least one set',
  UNAVAILABLE_EXERCISES: 'A program references unavailable exercises',
} as const;

export type ProgramPublicationErrorCode = keyof typeof publicationMessages;

export class ProgramPublicationError extends Error {
  constructor(readonly code: ProgramPublicationErrorCode) {
    super(publicationMessages[code]);
    this.name = 'ProgramPublicationError';
  }
}

export type PublishableVersion = {
  durationWeeks: number | null;
  workouts: ReadonlyArray<{
    weekNumber: number;
    exercises: ReadonlyArray<{ sets: ReadonlyArray<unknown> }>;
  }>;
};

export type ValidatePublicationStructure = (version: PublishableVersion) => void;
