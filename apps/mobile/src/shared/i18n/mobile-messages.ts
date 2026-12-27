import { getFlatMessages, type Locale } from '@ovranto/i18n';

// Mobile-specific messages extend the shared catalog without modifying other apps.
const authErrors = {
  invalidCredentials: {
    uk: 'Невірна електронна адреса або пароль.',
    en: 'Incorrect email address or password.',
  },
  invalidRequest: {
    uk: 'Перевірте електронну адресу та пароль.',
    en: 'Check your email address and password.',
  },
  accessDenied: {
    uk: 'Доступ заборонено.',
    en: 'Access denied.',
  },
  throttled: {
    uk: 'Забагато спроб входу. Спробуйте пізніше.',
    en: 'Too many sign-in attempts. Try again later.',
  },
  connectionFailed: {
    uk: 'Не вдалося з’єднатися із сервером. Спробуйте ще раз.',
    en: 'Could not connect to the server. Try again.',
  },
  storageFailed: {
    uk: 'Не вдалося захищено зберегти сесію на пристрої.',
    en: 'Could not securely store your session on this device.',
  },
  verificationFailed: {
    uk: 'Не вдалося підтвердити вхід.',
    en: 'Could not verify your sign-in.',
  },
  sessionExpired: {
    uk: 'Сесія потребує повторного входу.',
    en: 'Sign in again to restore your session.',
  },
  apiUnavailable: {
    uk: 'Не вдалося підключитися до сервера.',
    en: 'The server is unavailable.',
  },
  sessionChanged: {
    uk: 'Сесія змінилася. Спробуйте ще раз.',
    en: 'Your session changed. Try again.',
  },
  sessionVerificationFailed: {
    uk: 'Не вдалося підтвердити сесію.',
    en: 'Could not verify your session.',
  },
  restoring: {
    uk: 'Зачекайте на перевірку сесії.',
    en: 'Wait for your session to be verified.',
  },
  permissionsFailed: {
    uk: 'Не вдалося перевірити права доступу.',
    en: 'Could not verify account permissions.',
  },
  mobileAccessDenied: {
    uk: 'Цей акаунт не має доступу до мобільного застосунку.',
    en: 'This account does not have access to the mobile app.',
  },
} satisfies Record<string, Record<Locale, string>>;

export type MobileAuthErrorCode =
  keyof typeof authErrors | 'failed' | 'invalidEmail' | 'invalidPassword';

/** Only allow known message IDs; unknown codes must never be rendered as raw text. */
export function getMobileAuthErrorMessageId(code: string): string {
  const known =
    Object.hasOwn(authErrors, code) ||
    code === 'invalidEmail' ||
    code === 'invalidPassword' ||
    code === 'failed';
  return `mobile.signIn.${known ? code : 'failed'}`;
}

const navigationMessages = {
  'mobile.privacy.dataDescription': {
    uk: 'Переглядайте історію тренувань та доступний експорт вимірювань. Керування доступом тренерів доступне в Athlete Web. Повний експорт акаунта й виконання видалення потребують окремого захищеного процесу.',
    en: 'Review workout history and available measurement exports. Manage trainer access in Athlete Web. Full account export and deletion fulfillment require a separate protected process.',
  },
  'mobile.privacy.sessionChanged': {
    uk: 'Приватну сесію перервано або змінено. Знову відкрийте центр приватності з налаштувань.',
    en: 'The private session changed or was interrupted. Open Privacy center again from settings.',
  },
  'mobile.draft.submission-pending': {
    uk: 'Результат надсилання не підтверджено. Відновіть чернетку та повторіть той самий запит.',
    en: 'Submission is unconfirmed. Restore the draft and retry the same request.',
  },
  'mobile.draft.acknowledged': {
    uk: 'Сервер підтвердив створення тренування. Можна очистити локальну чернетку.',
    en: 'The server confirmed workout creation. You can clear the local draft.',
  },
  'mobile.draft.send': { uk: 'Надіслати тренування', en: 'Send workout' },
  'mobile.draft.resend': { uk: 'Повторити надсилання', en: 'Retry submission' },
  'mobile.draft.sendConfirm': {
    uk: 'Надіслати саме збережену форму? Якщо змінювали дані, спочатку збережіть їх. Повтор використовує той самий ключ запиту.',
    en: 'Send the saved form? Save any edits first. Retrying uses the same request key.',
  },
  'mobile.draft.clear': { uk: 'Очистити підтверджену чернетку', en: 'Clear confirmed draft' },
  'mobile.draft.clearConfirm': {
    uk: 'Видалити локальну копію? Тренування на сервері залишиться.',
    en: 'Remove the local copy? The server workout will remain.',
  },
  'mobile.draft.offline': {
    uk: 'Для надсилання потрібен інтернет.',
    en: 'Internet is required to submit.',
  },
  'mobile.draft.sendFailed': {
    uk: 'Не вдалося підтвердити надсилання. Перевірте збережену форму та стан чернетки; автоматичного повтору немає.',
    en: 'Submission could not be confirmed. Check the saved form and draft status; no automatic retry.',
  },
  'mobile.draft.sent': {
    uk: 'Тренування створено на сервері.',
    en: 'Workout created on the server.',
  },
  'mobile.draft.cleared': { uk: 'Локальну чернетку очищено.', en: 'Local draft cleared.' },
  'mobile.draft.clearFailed': {
    uk: 'Не вдалося очистити локальну копію. Серверне тренування вже створено. Повторіть лише очищення.',
    en: 'Could not clear the local copy. The server workout is already created. Retry cleanup only.',
  },
  'mobile.draft.confirmTitle': { uk: 'Підтвердження', en: 'Confirmation' },
  'mobile.draft.title': { uk: 'Локальна чернетка', en: 'Local draft' },
  'mobile.draft.hint': {
    uk: 'Зберігайте зміни локально. Перед надсиланням перевірте збережену форму та підтвердьте дію.',
    en: 'Save changes locally. Review the saved form and confirm before sending.',
  },
  'mobile.draft.none': { uk: 'Збереженої чернетки немає.', en: 'No saved draft.' },
  'mobile.draft.exists': {
    uk: 'Є локальна чернетка. Відновіть або видаліть її перед створенням нового тренування.',
    en: 'A local draft exists. Restore or discard it before creating a new workout.',
  },
  'mobile.draft.locked': { uk: 'Локальне сховище заблоковано.', en: 'Local storage is locked.' },
  'mobile.draft.preparing': {
    uk: 'Підготовка захищеного сховища…',
    en: 'Preparing secure storage…',
  },
  'mobile.draft.unavailable': {
    uk: 'Захищене сховище недоступне на цьому пристрої.',
    en: 'Secure storage is unavailable on this device.',
  },
  'mobile.draft.cleanup-required': {
    uk: 'Потрібне очищення попередніх локальних даних. Вийдіть і увійдіть знову.',
    en: 'Previous local data needs cleanup. Sign out and sign in again.',
  },
  'mobile.draft.busy': {
    uk: 'Перевірка або збереження локальних даних…',
    en: 'Checking or saving local data…',
  },
  'mobile.draft.save': { uk: 'Зберегти чернетку', en: 'Save draft' },
  'mobile.draft.restore': { uk: 'Відновити чернетку', en: 'Restore draft' },
  'mobile.draft.discard': { uk: 'Видалити чернетку', en: 'Discard draft' },
  'mobile.draft.cancel': { uk: 'Скасувати', en: 'Cancel' },
  'mobile.draft.retry': { uk: 'Перевірити сховище повторно', en: 'Check storage again' },
  'mobile.draft.restoreConfirm': {
    uk: 'Поточна форма буде замінена збереженою чернеткою.',
    en: 'The current form will be replaced by the saved draft.',
  },
  'mobile.draft.discardConfirm': {
    uk: 'Локальні дані чернетки буде видалено. Відновити їх не вдасться.',
    en: 'Local draft data will be deleted and cannot be restored.',
  },
  'mobile.draft.saved': {
    uk: 'Чернетку збережено на пристрої. Не надіслано на сервер.',
    en: 'Draft saved on this device. Not sent to the server.',
  },
  'mobile.draft.restored': {
    uk: 'Чернетку відновлено. Перевірте вправи та підходи.',
    en: 'Draft restored. Review exercises and sets.',
  },
  'mobile.draft.discarded': { uk: 'Чернетку видалено.', en: 'Draft discarded.' },
  'mobile.draft.invalid': {
    uk: 'Заповніть назву, вправи та коректні підходи для збереження.',
    en: 'Enter a title, exercises and valid sets before saving.',
  },
  'mobile.draft.failed': {
    uk: 'Не вдалося перевірити або зберегти чернетку. Повторіть перевірку або явно видаліть її.',
    en: 'Could not check or save the draft. Retry the check or explicitly discard it.',
  },
  'mobile.draft.submissionStarted': {
    uk: 'Після спроби надсилання збереження чернетки заблоковане, щоб уникнути дублювання.',
    en: 'Draft saving is blocked after a submission attempt to prevent duplicates.',
  },
  'mobile.theme.title': { uk: 'Тема оформлення', en: 'Appearance' },
  'mobile.theme.system': { uk: 'Системна', en: 'System' },
  'mobile.theme.light': { uk: 'Світла', en: 'Light' },
  'mobile.theme.dark': { uk: 'Темна', en: 'Dark' },
  'mobile.tabs.progress': { uk: 'Прогрес', en: 'Progress' },
  'mobile.navigation.appSettings': { uk: 'Налаштування застосунку', en: 'App settings' },
  'mobile.settings.appearance': { uk: 'Зовнішній вигляд', en: 'Display' },
  'mobile.settings.language': { uk: 'Мова', en: 'Language' },
  'mobile.settings.themeDeviceOnly': {
    uk: 'Тема застосовується до цього пристрою.',
    en: 'The theme applies to this device.',
  },
  'mobile.settings.languageAccount': {
    uk: 'Мова зберігається в акаунті. Для зміни потрібне підключення до сервера.',
    en: 'Language is saved to your account. Changing it requires a server connection.',
  },
  'mobile.settings.workouts': { uk: 'Тренування', en: 'Workouts' },
  'mobile.settings.autoRestTimer': { uk: 'Автоматичний таймер', en: 'Automatic rest timer' },
  'mobile.settings.autoRestTimerHint': {
    uk: 'Запускати після завершення підходу. Ручний запуск завжди доступний.',
    en: 'Start after completing a set. Manual start is always available.',
  },
  'mobile.settings.restDuration': { uk: 'Тривалість відпочинку', en: 'Default rest duration' },
  'mobile.settings.restDurationHint': {
    uk: 'Для ручного й автоматичного таймера. Зміну під час тренування не буде збережено тут.',
    en: 'For manual and automatic timers. Changes during a workout do not update this preference.',
  },
  'mobile.settings.seconds': { uk: '{seconds} с', en: '{seconds} s' },
  'mobile.settings.restSound': { uk: 'Звуковий сигнал таймера', en: 'Rest timer sound' },
  'mobile.settings.restVibration': { uk: 'Вібрація таймера', en: 'Rest timer vibration' },
  'mobile.settings.restFeedbackHint': {
    uk: 'Після завершення відпочинку або після повернення в застосунок.',
    en: 'When rest ends, or when you return to the app.',
  },
  'mobile.settings.keepWorkoutScreenAwake': {
    uk: 'Не вимикати екран під час тренування',
    en: 'Keep screen awake during workouts',
  },
  'mobile.settings.keepWorkoutScreenAwakeHint': {
    uk: 'Лише на відкритому екрані активного тренування. Може збільшити витрати заряду.',
    en: 'Only while the active workout screen is open. May increase battery use.',
  },
  'mobile.settings.showPreviousSets': {
    uk: 'Показувати попередні результати',
    en: 'Show previous results',
  },
  'mobile.settings.showPreviousSetsHint': {
    uk: 'Підказки з останнього силового тренування, без зміни введених значень. Лише на цьому пристрої.',
    en: 'Hints from the last strength workout, without changing entered values. On this device only.',
  },
  'mobile.workout.repeat': { uk: 'Повторити тренування', en: 'Repeat workout' },
  'mobile.planning.repeatHint': {
    uk: 'Перевірте план перед створенням. Пропущені підходи залишилися в плані. Результати, нотатки й дату не перенесено.',
    en: 'Review the plan before creating a workout. Skipped sets are included. Results, notes and dates are left out.',
  },
  'mobile.planning.repeatMissing': {
    uk: 'Щоб повторити тренування, відкрийте його знову в історії.',
    en: 'Reopen the completed workout in your history to repeat it.',
  },
  'mobile.planning.repeatDraft': {
    uk: 'Спочатку перевірте збережену чернетку. Після цього знову відкрийте тренування в історії.',
    en: 'Review the existing draft first. Then reopen the workout in your history.',
  },
  'mobile.planning.manageDraft': { uk: 'Перейти до чернетки', en: 'Manage draft' },
  'mobile.planning.WARMUP': { uk: 'Розминка', en: 'Warm-up' },
  'mobile.planning.DROP_SET': { uk: 'Дроп-сет', en: 'Drop set' },
  'mobile.planning.AMRAP': { uk: 'AMRAP', en: 'AMRAP' },
  'mobile.planning.title': { uk: 'Назва', en: 'Title' },
  'mobile.planning.titleLabel': { uk: 'Назва тренування', en: 'Workout title' },
  'mobile.planning.titleHint': { uk: 'Тренування грудей', en: 'Chest workout' },
  'mobile.planning.invalidTitle': {
    uk: 'Назва має містити від 2 до 120 символів.',
    en: 'Use 2–120 characters for the title.',
  },
  'mobile.planning.addExercise': { uk: 'Додати вправу', en: 'Add exercise' },
  'mobile.planning.create': { uk: 'Створити тренування', en: 'Create workout' },
  'mobile.planning.offline': {
    uk: 'Немає зв’язку. Можна редагувати план. Коли з’явиться інтернет, натисніть «Створити тренування».',
    en: 'Offline. You can keep editing. When you reconnect, tap Create workout.',
  },
  'mobile.planning.failure.session': {
    uk: 'Сесія змінилася. Перевірте свій обліковий запис і список тренувань.',
    en: 'Your session changed. Check your account and workout list.',
  },
  'mobile.planning.failure.unavailable': {
    uk: 'Застосунок не зміг підключитися до сервера. Запит не надіслано.',
    en: 'Unable to connect to the server. No request was sent.',
  },
  'mobile.planning.failure.forbidden': {
    uk: 'Недостатньо прав для створення тренування. Перевірте доступ до вправ.',
    en: 'You do not have permission to create this workout. Check exercise access.',
  },
  'mobile.planning.failure.validation': {
    uk: 'Перевірте назву, доступність вправ і параметри підходів.',
    en: 'Check the title, exercise availability and set targets.',
  },
  'mobile.planning.failure.conflict': {
    uk: 'Конфлікт даних. Перевірте список тренувань перед повторним створенням.',
    en: 'Conflicting data. Check your workouts before creating another one.',
  },
  'mobile.planning.failure.throttled': {
    uk: 'Забагато запитів. Повторіть вручну через {seconds} с.',
    en: 'Too many requests. Try again manually in {seconds} s.',
  },
  'mobile.planning.failure.server': {
    uk: 'Помилка сервера. Створення не підтверджено. Перевірте список тренувань перед змінами.',
    en: 'Server error. Creation is unconfirmed. Check your workouts before making changes.',
  },
  'mobile.planning.failure.unconfirmed': {
    uk: 'Створення не підтверджено. Повторіть без змін на цьому екрані або перевірте список тренувань.',
    en: 'Creation is unconfirmed. Retry unchanged on this screen or check your workouts.',
  },
  'mobile.planning.creating': { uk: 'Створюємо…', en: 'Creating…' },
  'mobile.planning.exercise': { uk: 'Вправа {exercise}', en: 'Exercise {exercise}' },
  'mobile.planning.chooseExercise': { uk: 'Оберіть вправу.', en: 'Choose an exercise.' },
  'mobile.planning.removeExercise': { uk: 'Видалити вправу', en: 'Remove exercise' },
  'mobile.planning.removeExerciseLabel': {
    uk: 'Видалити вправу {exercise}',
    en: 'Remove exercise {exercise}',
  },
  'mobile.planning.exerciseUp': {
    uk: 'Перемістити вправу {exercise} вгору',
    en: 'Move exercise {exercise} up',
  },
  'mobile.planning.exerciseDown': {
    uk: 'Перемістити вправу {exercise} вниз',
    en: 'Move exercise {exercise} down',
  },
  'mobile.planning.setUp': {
    uk: 'Перемістити підхід {n} вправи {exercise} вгору',
    en: 'Move set {n} of exercise {exercise} up',
  },
  'mobile.planning.setDown': {
    uk: 'Перемістити підхід {n} вправи {exercise} вниз',
    en: 'Move set {n} of exercise {exercise} down',
  },
  'mobile.planning.copies': { uk: 'Копії', en: 'Copies' },
  'mobile.planning.copySet': {
    uk: 'Додати {count, plural, one {# копію} other {# копії}} підходу {n} вправи {exercise}',
    en: 'Add {count, plural, one {# copy} other {# copies}} of set {n} in exercise {exercise}',
  },
  'mobile.planning.addSetLabel': {
    uk: 'Додати підхід до вправи {exercise}',
    en: 'Add a set to exercise {exercise}',
  },
  'mobile.planning.addSet': { uk: '+ Додати підхід', en: '+ Add set' },
  'mobile.planning.removeSet': { uk: 'Прибрати', en: 'Remove' },
  'mobile.planning.removeSetLabel': {
    uk: 'Прибрати підхід {n} вправи {exercise}',
    en: 'Remove set {n} from exercise {exercise}',
  },
  'mobile.planning.weightLabel': { uk: 'Планова вага', en: 'Planned weight' },
  'mobile.planning.field': {
    uk: '{field}, вправа {exercise}, підхід {n}',
    en: '{field}, exercise {exercise}, set {n}',
  },
  'mobile.planning.more': {
    uk: '+ Час, дистанція, відпочинок, RPE та RIR',
    en: '+ Time, distance, rest, RPE and RIR',
  },
  'mobile.planning.moreLabel': {
    uk: 'Додаткові показники, вправа {exercise}, підхід {n}',
    en: 'More targets, exercise {exercise}, set {n}',
  },
  'mobile.planning.less': { uk: 'Сховати порожні поля', en: 'Hide empty fields' },
  'mobile.planning.lessLabel': {
    uk: 'Сховати порожні поля, вправа {exercise}, підхід {n}',
    en: 'Hide empty fields, exercise {exercise}, set {n}',
  },
  'mobile.planning.hint': {
    uk: 'Для підходу на час або дистанцію можна залишити повторення порожніми.',
    en: 'For a timed or distance-only set, clear the reps field.',
  },
  'mobile.set.targetRpe': { uk: 'Цільове зусилля (RPE)', en: 'Target exertion (RPE)' },
  'mobile.set.targetRir': {
    uk: 'Плановий запас повторів (RIR)',
    en: 'Target reps in reserve (RIR)',
  },
  'mobile.set.missingPlan': {
    uk: 'Вкажіть повторення, час або дистанцію.',
    en: 'Enter reps, time or distance.',
  },
  'mobile.set.title': { uk: 'Підхід {n}', en: 'Set {n}' },
  'mobile.set.saving': { uk: 'Зберігаємо…', en: 'Saving…' },
  'mobile.set.check': { uk: 'Потрібна перевірка', en: 'Verification needed' },
  'mobile.set.checking': { uk: 'Перевіряємо…', en: 'Checking…' },
  'mobile.set.wait': { uk: 'Зачекайте', en: 'Please wait' },
  'mobile.set.pending': { uk: 'Очікує', en: 'Pending' },
  'mobile.set.completed': { uk: '✓ Збережено', en: '✓ Saved' },
  'mobile.set.skipped': { uk: '✓ Пропущено', en: '✓ Skipped' },
  'mobile.comparison.title': { uk: 'План і результат', en: 'Plan and result' },
  'mobile.comparison.counts': {
    uk: 'Виконано підходів — {completed} · Пропущено — {skipped}',
    en: 'Sets completed {completed} · Skipped {skipped}',
  },
  'mobile.comparison.coverage': {
    uk: 'План → результат (різниця). Частка показує, скільки виконаних підходів мають обидва значення.',
    en: 'Plan → result (difference). The fraction shows how many completed sets have both values.',
  },
  'mobile.comparison.row': {
    uk: '{name}. Враховано {count} із {completed} виконаних підходів. План {plan}, результат {result}, різниця {delta}.',
    en: '{name}. Included {count} of {completed} completed sets. Plan {plan}, result {result}, difference {delta}.',
  },
  'mobile.comparison.noTotals': {
    uk: 'Для підсумку потрібні план і результат за повтореннями, силовим обсягом, часом або дистанцією.',
    en: 'Totals require both planned and recorded reps, strength volume, time or distance.',
  },
  'mobile.set.volume': { uk: 'Силовий обсяг, кг × повт.', en: 'Strength volume, kg × reps' },
  'mobile.set.difference': { uk: 'Різниця {values}', en: 'Difference {values}' },
  'mobile.set.plan': { uk: 'План: {values}', en: 'Plan: {values}' },
  'mobile.set.result': { uk: 'Результат: {values}', en: 'Result: {values}' },
  'mobile.set.edit': { uk: 'Редагувати результат', en: 'Edit result' },
  'mobile.set.editLabel': { uk: 'Редагувати підхід {n}', en: 'Edit set {n}' },
  'mobile.set.cancel': { uk: 'Скасувати редагування', en: 'Cancel editing' },
  'mobile.set.more': { uk: 'Додаткові показники й нотатки', en: 'More metrics and notes' },
  'mobile.set.less': { uk: 'Згорнути додаткові поля', en: 'Hide extra fields' },
  'mobile.set.confirming': { uk: 'Підтверджуємо…', en: 'Confirming…' },
  'mobile.set.confirm': { uk: 'Підтвердити підхід', en: 'Confirm set' },
  'mobile.set.skipping': { uk: 'Пропускаємо…', en: 'Skipping…' },
  'mobile.set.skip': { uk: 'Пропустити', en: 'Skip' },
  'mobile.set.savingLabel': { uk: 'Зберігаємо підхід', en: 'Saving set' },
  'mobile.set.unverified': {
    uk: 'Запис міг бути збережений. Повторне надсилання заблоковано до перевірки стану із сервера.',
    en: 'Your result may have been saved. Wait for server verification before submitting again.',
  },
  'mobile.set.limited': {
    uk: 'Ліміт запитів вичерпано. Повторне збереження тимчасово заблоковано.',
    en: 'Too many requests. Saving is temporarily disabled.',
  },
  'mobile.set.verified': {
    uk: 'Стан отримано із сервера. Перевірте підхід перед новою дією.',
    en: 'Set refreshed from the server. Review it before taking another action.',
  },
  'mobile.set.offline': {
    uk: 'Немає мережі. Підхід не надіслано.',
    en: 'You’re offline. The set was not sent.',
  },
  'mobile.set.expired': {
    uk: 'Сесію завершено. Увійдіть повторно.',
    en: 'Session expired. Sign in again.',
  },
  'mobile.set.unconfigured': {
    uk: 'Не налаштовано адресу API.',
    en: 'The API address is missing.',
  },
  'mobile.set.forbidden': {
    uk: 'У вас немає права змінювати цей підхід.',
    en: 'You do not have permission to change this set.',
  },
  'mobile.set.session': {
    uk: 'Сесія змінилася. Перевірте актуальний стан тренування.',
    en: 'Your session changed. Check the current workout status.',
  },
  'mobile.workout.checkingSets': {
    uk: 'Перевіряємо актуальний стан підходів…',
    en: 'Checking set results…',
  },
  'mobile.workout.savingSet': {
    uk: 'Дочекайтеся збереження підходу.',
    en: 'Wait for the set to finish saving.',
  },
  'mobile.workout.verifySetsHint': {
    uk: 'Перед наступною дією перевірте стан підходу на сервері.',
    en: 'Check the set on the server before continuing.',
  },
  'mobile.workout.verifySets': { uk: 'Перевірити стан із сервера', en: 'Check set results' },
  'mobile.workout.activeOffline': {
    uk: 'Немає зв’язку. Щоб зберегти підхід або змінити стан тренування, підключіться до інтернету.',
    en: 'You’re offline. Reconnect to save a set or change the workout status.',
  },
  'mobile.set.reviewLatest': {
    uk: 'Стан підходу потребує перевірки. Введені значення залишаються у формі.',
    en: 'The set needs review. Your entries are still in the form.',
  },
  'mobile.set.serverVersion': {
    uk: 'Останній результат із сервера',
    en: 'Latest server result',
  },
  'mobile.set.keepEdits': {
    uk: 'Залишити мої зміни для нового запису',
    en: 'Keep my edits for a new write',
  },
  'mobile.set.loadLatest': {
    uk: 'Відкинути введення й завантажити версію сервера',
    en: 'Discard entries and load the server version',
  },
  'mobile.set.conflict': {
    uk: 'Підхід або тренування змінилися. Оновіть тренування та перевірте результат.',
    en: 'The set or workout changed. Refresh the workout and review the result.',
  },
  'mobile.set.failed': { uk: 'Не вдалося зберегти підхід.', en: 'Could not save the set.' },
  'mobile.set.reps': { uk: 'Повторення', en: 'Reps' },
  'mobile.set.weight': { uk: 'Вага, кг', en: 'Weight, kg' },
  'mobile.set.duration': { uk: 'Час, с', en: 'Time, s' },
  'mobile.set.distance': { uk: 'Дистанція, м', en: 'Distance, m' },
  'mobile.set.rest': { uk: 'Відпочинок, с', en: 'Rest, s' },
  'mobile.set.rpe': { uk: 'Зусилля (RPE)', en: 'Exertion (RPE)' },
  'mobile.set.rir': { uk: 'Повтори в запасі (RIR)', en: 'Reps in reserve (RIR)' },
  'mobile.set.notes': { uk: 'Нотатки', en: 'Notes' },
  'mobile.set.fieldLabel': { uk: '{field}, підхід {n}', en: '{field}, set {n}' },
  'mobile.set.weightLabel': { uk: 'Вага', en: 'Weight' },
  'mobile.set.repsValue': { uk: '{value} повт.', en: '{value} reps' },
  'mobile.set.weightValue': { uk: '{value} кг', en: '{value} kg' },
  'mobile.set.durationValue': { uk: '{value} с', en: '{value} s' },
  'mobile.set.distanceValue': { uk: '{value} м', en: '{value} m' },
  'mobile.set.restValue': { uk: 'Відпочинок {value} с', en: 'Rest {value} s' },
  'mobile.set.invalidReps': {
    uk: 'Введіть ціле число від 1 до 1000.',
    en: 'Enter a whole number from 1 to 1000.',
  },
  'mobile.set.invalidWeight': {
    uk: 'Введіть від 0 до 999999,99 кг, до двох десяткових знаків.',
    en: 'Enter 0–999999.99 kg with up to two decimal places.',
  },
  'mobile.set.invalidDuration': {
    uk: 'Введіть від 1 до 604800 цілих секунд.',
    en: 'Enter 1–604800 whole seconds.',
  },
  'mobile.set.invalidDistance': {
    uk: 'Введіть від 0 до 99999999,99 м, до двох десяткових знаків.',
    en: 'Enter 0–99999999.99 m with up to two decimal places.',
  },
  'mobile.set.invalidRest': {
    uk: 'Введіть від 0 до 86400 цілих секунд.',
    en: 'Enter 0–86400 whole seconds.',
  },
  'mobile.set.invalidRpe': {
    uk: 'Введіть від 1 до 10, до одного десяткового знака.',
    en: 'Enter 1–10 with up to one decimal place.',
  },
  'mobile.set.invalidRir': {
    uk: 'Введіть ціле число від 0 до 10.',
    en: 'Enter a whole number from 0 to 10.',
  },
  'mobile.set.invalidNotes': { uk: 'Максимум 5000 символів.', en: 'Use up to 5000 characters.' },
  'mobile.workout.previousSet': {
    uk: 'Минулого разу: {weight} кг · {reps} повт.',
    en: 'Last time: {weight} kg · {reps} reps',
  },
  'mobile.workout.previousSetWeight': {
    uk: 'Минулого разу: {weight} кг',
    en: 'Last time: {weight} kg',
  },
  'mobile.workout.previousSetReps': {
    uk: 'Минулого разу: {reps} повт.',
    en: 'Last time: {reps} reps',
  },
  'mobile.settings.autoCollapseExercises': {
    uk: 'Автоматично згортати завершені вправи',
    en: 'Automatically collapse finished exercises',
  },
  'mobile.settings.autoCollapseExercisesHint': {
    uk: 'Коли всі підходи виконані або пропущені. Торкніться назви, щоб відкрити результати. Лише на цьому пристрої.',
    en: 'When every set is completed or skipped. Tap the exercise name to view results. On this device only.',
  },
  'mobile.workout.exerciseSetSummary': {
    uk: '{completed} виконано · {skipped} пропущено / {total}',
    en: '{completed} completed · {skipped} skipped / {total}',
  },
  'mobile.workout.exerciseSetCount': {
    uk: 'Підходів: {total}',
    en: 'Sets: {total}',
  },
  'mobile.settings.confirmWorkoutCompletion': {
    uk: 'Підтверджувати завершення тренування',
    en: 'Confirm workout completion',
  },
  'mobile.settings.confirmWorkoutCompletionHint': {
    uk: 'Додаткове підтвердження перед завершенням. Перевірки підходів залишаються обов’язковими. Лише на цьому пристрої.',
    en: 'Extra confirmation before finishing. Set validation is always required. On this device only.',
  },
  'mobile.workout.newTitle': { uk: 'Нова назва тренування', en: 'New workout title' },
  'mobile.workout.saveTitle': { uk: 'Зберегти назву', en: 'Save title' },
  'mobile.workout.savingTitle': { uk: 'Зберігаємо…', en: 'Saving…' },
  'mobile.workout.cancelTitle': { uk: 'Скасувати тренування?', en: 'Cancel workout?' },
  'mobile.workout.cancelWarning': {
    uk: 'Цю дію не можна скасувати.',
    en: 'This action cannot be undone.',
  },
  'mobile.workout.cancelBack': { uk: 'Назад', en: 'Go back' },
  'mobile.workout.cancelAction': { uk: 'Скасувати тренування', en: 'Cancel workout' },
  'mobile.workout.cancelling': { uk: 'Скасовуємо…', en: 'Cancelling…' },
  'mobile.workout.verifyFailed': {
    uk: 'Не вдалося перевірити стан тренування. Перевірте зв’язок і спробуйте ще раз.',
    en: 'Could not check the workout. Check your connection and try again.',
  },
  'mobile.workout.verifyEdit': { uk: 'Перевірити стан тренування', en: 'Check workout status' },
  'mobile.workout.start': { uk: 'Почати тренування', en: 'Start workout' },
  'mobile.workout.complete': { uk: 'Завершити тренування', en: 'Finish workout' },
  'mobile.workout.savingStatus': { uk: 'Зберігаємо…', en: 'Saving…' },
  'mobile.workout.transitionRejected': {
    uk: 'Сервер відхилив зміну статусу. Перевірте тренування та підходи.',
    en: 'Status change rejected. Check the workout and its sets.',
  },
  'mobile.workout.setProgress': {
    uk: 'Підходи: {completed} виконано, {skipped} пропущено, {pending} очікують',
    en: 'Sets: {completed} completed, {skipped} skipped, {pending} pending',
  },
  'mobile.workout.setProgressLabel': { uk: 'Опрацьовано підходів', en: 'Sets processed' },
  'mobile.workout.processed': {
    uk: 'Опрацьовано: {processed} / {total} · {percent}%',
    en: 'Processed: {processed} / {total} · {percent}%',
  },
  'mobile.workout.completionRequired': {
    uk: 'Для завершення потрібен хоча б один виконаний підхід і жодного незавершеного.',
    en: 'Complete at least one set and finish or skip all remaining sets before finishing the workout.',
  },
  'mobile.workout.editOffline': {
    uk: 'Немає зв’язку. Щоб почати, перейменувати чи скасувати тренування, підключіться до інтернету.',
    en: 'You’re offline. Reconnect to start, rename or cancel the workout.',
  },
  'mobile.workout.edit.offline': {
    uk: 'Запит не надіслано. Після відновлення зв’язку повторіть дію вручну.',
    en: 'No request was sent. Try again manually after reconnecting.',
  },
  'mobile.workout.edit.forbidden': {
    uk: 'Ви не маєте дозволу змінювати це тренування.',
    en: 'You don’t have permission to change this workout.',
  },
  'mobile.workout.edit.validation': {
    uk: 'Сервер відхилив зміну. Перевірте назву та статус тренування.',
    en: 'Change rejected. Check the workout title and status.',
  },
  'mobile.workout.edit.conflict': {
    uk: 'Дані тренування змінилися. Перевірте актуальний стан перед наступною дією.',
    en: 'This workout has changed. Check its current status before continuing.',
  },
  'mobile.workout.edit.server': {
    uk: 'Помилка сервера. Перевірте, чи збережено зміну.',
    en: 'Server error. Check whether your change was saved.',
  },
  'mobile.workout.edit.unconfirmed': {
    uk: 'Немає підтвердження від сервера. Перевірте стан тренування перед наступною дією.',
    en: 'The change is unconfirmed. Check the workout status before continuing.',
  },
  'mobile.workout.finishReviewTitle': {
    uk: 'Завершити тренування?',
    en: 'Finish workout?',
  },
  'mobile.workout.finishReviewSummary': {
    uk: '{completed} виконано · {skipped} пропущено. Після завершення підходи недоступні для редагування на цьому екрані.',
    en: '{completed} completed · {skipped} skipped. After finishing, sets can no longer be edited on this screen.',
  },
  'mobile.workout.finishReviewConfirm': {
    uk: 'Так, завершити',
    en: 'Yes, finish',
  },
  'mobile.workout.finishReviewCancel': {
    uk: 'Повернутися до тренування',
    en: 'Return to workout',
  },
  'mobile.workout.finishEditBlocked': {
    uk: 'Збережіть або скасуйте редагування підходів перед завершенням.',
    en: 'Save or cancel set edits before finishing.',
  },
  'mobile.settings.pending': { uk: 'Зачекайте…', en: 'Please wait…' },
  'mobile.settings.storageError': {
    uk: 'Не вдалося зберегти або прочитати налаштування. Спробуйте ще раз.',
    en: 'Could not save or read settings. Please try again.',
  },
  'mobile.settings.retry': { uk: 'Повторити', en: 'Retry' },
  'mobile.settings.deviceOnly': {
    uk: 'Звук, вібрація, утримання екрана, підказки, згортання вправ та підтвердження завершення зберігаються лише на цьому пристрої.',
    en: 'Sound, vibration, screen wake, hints, exercise collapse and finish confirmation are saved only on this device.',
  },
  'mobile.settings.workoutAccount': {
    uk: 'Автотаймер і тривалість відпочинку синхронізуються з акаунтом.',
    en: 'Automatic rest timer and default rest duration sync with your account.',
  },
  'mobile.settings.workoutOffline': {
    uk: 'Немає мережі. Використовуються локальні налаштування; для зміни потрібне підключення.',
    en: 'Offline. Local settings are in use; reconnect to make changes.',
  },
  'mobile.settings.workoutSyncError': {
    uk: 'Не вдалося синхронізувати налаштування акаунта. Спробуйте ще раз.',
    en: 'Could not sync account workout preferences. Please try again.',
  },
  'mobile.navigation.workoutCalendar': { uk: 'Календар тренувань', en: 'Workout calendar' },
  'mobile.calendar.statusMissed': { uk: 'Пропущено', en: 'Missed' },
  'mobile.calendar.statusCompletedLate': { uk: 'Завершено із запізненням', en: 'Completed late' },
  'mobile.calendar.zonePolicy': {
    uk: 'Часовий пояс пристрою. Пропущено — запланований день уже минув.',
    en: 'Device time zone. Missed means the scheduled day has ended.',
  },
  'mobile.calendar.description': {
    uk: 'Тренування за запланованою датою. Незалежно від статусу.',
    en: 'Workouts by scheduled date, regardless of status.',
  },
  'mobile.calendar.month': { uk: 'Місяць', en: 'Month' },
  'mobile.calendar.week': { uk: 'Тиждень', en: 'Week' },
  'mobile.calendar.previousWeek': { uk: 'Попередній тиждень', en: 'Previous week' },
  'mobile.calendar.nextWeek': { uk: 'Наступний тиждень', en: 'Next week' },
  'mobile.calendar.weekAgenda': { uk: 'Тренування тижня', en: 'Weekly workouts' },
  'mobile.calendar.emptyWeek': {
    uk: 'На цей тиждень немає тренувань із запланованою датою.',
    en: 'No scheduled workouts this week.',
  },
  'mobile.calendar.tooManyWeek': {
    uk: 'Забагато тренувань за цей тиждень. Повний календар недоступний.',
    en: 'Too many workouts this week. The full calendar is unavailable.',
  },
  'mobile.calendar.previous': { uk: 'Попередній місяць', en: 'Previous month' },
  'mobile.calendar.next': { uk: 'Наступний місяць', en: 'Next month' },
  'mobile.calendar.today': { uk: 'Сьогодні', en: 'Today' },
  'mobile.calendar.loading': { uk: 'Завантаження календаря…', en: 'Loading calendar…' },
  'mobile.calendar.tooMany': {
    uk: 'Забагато тренувань за цей місяць. Повний календар недоступний.',
    en: 'Too many workouts this month. The full calendar is unavailable.',
  },
  'mobile.calendar.incomplete': {
    uk: 'Не вдалося отримати повний календар. Спробуйте ще раз.',
    en: 'Could not load the complete calendar. Try again.',
  },
  'mobile.calendar.retry': { uk: 'Повторити', en: 'Retry' },
  'mobile.calendar.refresh': { uk: 'Оновити календар', en: 'Refresh calendar' },
  'mobile.calendar.emptyMonth': {
    uk: 'На цей місяць немає тренувань із запланованою датою.',
    en: 'No scheduled workouts this month.',
  },
  'mobile.calendar.emptyDay': {
    uk: 'На цей день тренувань немає.',
    en: 'No workouts on this day.',
  },
  'mobile.calendar.dayLabel': { uk: '{date}. Тренувань: {count}', en: '{date}. Workouts: {count}' },
  'mobile.calendar.mon': { uk: 'Пн', en: 'Mon' },
  'mobile.calendar.tue': { uk: 'Вт', en: 'Tue' },
  'mobile.calendar.wed': { uk: 'Ср', en: 'Wed' },
  'mobile.calendar.thu': { uk: 'Чт', en: 'Thu' },
  'mobile.calendar.fri': { uk: 'Пт', en: 'Fri' },
  'mobile.calendar.sat': { uk: 'Сб', en: 'Sat' },
  'mobile.calendar.sun': { uk: 'Нд', en: 'Sun' },
  'mobile.activeWorkout.resume': { uk: 'Повернутися до тренування', en: 'Return to workout' },
  'mobile.activeWorkout.hint': {
    uk: 'Останнє відкрите активне тренування',
    en: 'Last opened active workout',
  },
  'mobile.activeWorkout.rest': { uk: 'Відпочинок', en: 'Rest' },
  'mobile.activeWorkout.paused': { uk: 'Пауза', en: 'Paused' },
  'mobile.navigation.editProfile': { uk: 'Редагувати профіль', en: 'Edit profile' },
  'mobile.navigation.exercises': { uk: 'Вправи', en: 'Exercises' },
  'mobile.navigation.workout': { uk: 'Тренування', en: 'Workout' },
  'mobile.navigation.exerciseProgress': { uk: 'Прогрес вправи', en: 'Exercise progress' },
  'mobile.navigation.program': { uk: 'Програма', en: 'Program' },
  'mobile.navigation.newWorkout': { uk: 'Нове тренування', en: 'New workout' },
  'mobile.navigation.athletes': { uk: 'Мої підопічні', en: 'My athletes' },
  'mobile.navigation.restoring': { uk: 'Відновлення сесії', en: 'Restoring session' },
} satisfies Record<string, Record<Locale, string>>;

export function getMobileMessages(locale: Locale): Record<string, string> {
  return {
    ...getFlatMessages(locale),
    ...Object.fromEntries(
      Object.entries(navigationMessages).map(([id, messages]) => [id, messages[locale]]),
    ),
    ...Object.fromEntries(
      Object.entries(authErrors).map(([code, translations]) => [
        getMobileAuthErrorMessageId(code),
        translations[locale],
      ]),
    ),
  };
}
