import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { parseAllDocuments } from 'yaml';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const documents = parseAllDocuments(read('../maestro/flows/inbox-account-switch.yaml'));
const [config, steps] = documents.map((document) => document.toJSON());
const selectorA = { id: 'mobile-inbox-read-${E2E_INBOX_A_ID}' };
const selectorB = { id: 'mobile-inbox-read-${E2E_INBOX_B_ID}' };
const bell = { id: 'mobile-inbox-bell' };

test('Inbox smoke switches through explicit sign-out with both accounts in one launch', () => {
  expect(documents).toHaveLength(2);
  expect(documents.flatMap(({ errors }) => errors)).toEqual([]);
  expect(config).toEqual({ appId: '${APP_ID}' });
  expect(steps[0]).toEqual({ launchApp: { clearState: true } });
  expect(steps.filter(({ launchApp }) => launchApp)).toHaveLength(1);
  expect(
    steps.flatMap((step) =>
      step.inputText ? [step.inputText] : step.tapOn === 'Вийти' ? [step.tapOn] : [],
    ),
  ).toEqual([
    '${E2E_EMAIL}',
    '${E2E_PASSWORD}',
    'Вийти',
    '${E2E_SECOND_EMAIL}',
    '${E2E_SECOND_PASSWORD}',
  ]);

  const exitSteps = steps.flatMap(({ runFlow }) => (runFlow ? [runFlow] : []));
  expect(exitSteps).toEqual([
    { when: { platform: 'Android' }, commands: ['back'] },
    {
      when: { platform: 'iOS' },
      commands: [{ swipe: { start: '1%, 50%', end: '80%, 50%' } }],
    },
  ]);
  expect(steps.filter(({ assertNotVisible }) => assertNotVisible?.id === bell.id)).toHaveLength(1);
  const forbidden = ['stopApp', 'clearState', 'clearKeychain', 'runScript', 'openLink'];
  const commands = steps.map((step) => Object.keys(step)[0]);
  expect(commands.filter((command) => forbidden.includes(command))).toEqual([]);
});

test('Inbox smoke checks distinct unread counts and account-owned rows', () => {
  const { bellLabel, empty, PROGRAM } = JSON.parse(
    read('../../../packages/i18n/src/messages/uk.json'),
  ).mobile.notifications;
  const exactText = (text) => '^' + text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$';

  expect(
    steps.flatMap(({ extendedWaitUntil }) =>
      extendedWaitUntil?.visible.id === bell.id ? [extendedWaitUntil.visible] : [],
    ),
  ).toEqual([
    { ...bell, text: exactText(bellLabel.replace('{count}', '1')) },
    { ...bell, text: exactText(bellLabel.replace('{count}', '2')) },
  ]);
  expect(steps.map(({ assertVisible }) => assertVisible).filter(Boolean)).toEqual([
    selectorA,
    selectorB,
    exactText(empty),
  ]);
  const secondLogin = steps.findIndex(({ inputText }) => inputText === '${E2E_SECOND_PASSWORD}');
  expect(steps.slice(secondLogin)).toContainEqual({ assertNotVisible: selectorA });
  expect(steps).toContainEqual({ tapOn: exactText(PROGRAM) });
  expect(JSON.stringify(steps.map(({ tapOn }) => tapOn))).not.toContain('mobile-inbox-read-');

  expect(read('../src/features/notifications/ui/inbox-bell.tsx')).toContain(
    'testID="mobile-inbox-bell"',
  );
  expect(read('../src/features/notifications/ui/inbox-screen.tsx')).toContain(
    "'mobile-inbox-read-' + item.id",
  );
});
