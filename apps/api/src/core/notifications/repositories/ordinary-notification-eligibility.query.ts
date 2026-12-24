/**
 * Current ordinary notification recipient eligibility. Keep legacy ADMIN
 * exclusion until the coordinated identity cutover. This is a query fragment,
 * not authentication or staff authority. Return fresh objects per caller.
 */
export function ordinaryNotificationParticipantWhere() {
  return {
    status: 'ACTIVE' as const,
    deletedAt: null,
    role: { not: 'ADMIN' as const },
  };
}

/** Preserve independently approved TrainerProfile and profile-less legacy Trainer. */
export function ordinaryNotificationTrainerWhere() {
  return {
    ...ordinaryNotificationParticipantWhere(),
    OR: [
      { trainerProfile: { is: { isActive: true } } },
      { role: 'TRAINER' as const, trainerProfile: { is: null } },
    ],
  };
}
