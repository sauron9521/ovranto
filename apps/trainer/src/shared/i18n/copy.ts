import { getMessages, type Locale } from '@ovranto/i18n';

/** Temporary object-shaped adapter for existing Trainer components. */
export const trainerCopy = {
  uk: getMessages('uk').trainer.workspace,
  en: getMessages('en').trainer.workspace,
};

export function getTrainerCopy(locale: Locale) {
  return trainerCopy[locale];
}
