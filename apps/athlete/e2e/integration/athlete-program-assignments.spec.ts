import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';
import { login, register } from '../support/real-api-accounts';
import {
  seedActiveAssignment,
  seedReferenceTrainer,
  seedTrainingProgram,
} from '../support/training-program-fixtures';

test('real API: athlete sees only their own published program assignment', async ({
  page: athletePage,
  browser,
}) => {
  test.setTimeout(120_000);

  const otherContext = await browser.newContext();
  try {
    const otherPage = await otherContext.newPage();
    const athlete = await register(athletePage, 'assigned-program-athlete');
    const outsider = await register(otherPage, 'unassigned-program-athlete');

    // A trainer reference is required by the database, not another logged-in
    // browser. Only two real athlete registrations use the throttled API.
    const trainerId = await seedReferenceTrainer();
    const program = await seedTrainingProgram(
      trainerId,
      'Athlete program ' + randomUUID(),
      'PUBLISHED',
    );
    const assignmentId = await seedActiveAssignment(trainerId, athlete.id, program.versionId);

    await login(athletePage, athlete.email, 'ATHLETE');
    await login(otherPage, outsider.email, 'ATHLETE');

    const listResponse = athletePage.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/backend/v1/training-programs/assignments' &&
        response.request().method() === 'GET',
    );
    await athletePage.goto('/athlete/programs');
    expect((await listResponse).status()).toBe(200);
    await expect(athletePage.getByRole('heading', { name: 'Мої програми' })).toBeVisible();
    await expect(athletePage.getByRole('heading', { name: program.title })).toBeVisible();
    await expect(athletePage.getByText('Усього призначень: 1')).toBeVisible();

    await athletePage.locator('#training-assignment-status').selectOption('COMPLETED');
    await expect(
      athletePage.getByRole('heading', { name: 'Немає призначених програм' }),
    ).toBeVisible();
    await athletePage.locator('#training-assignment-status').selectOption('ACTIVE');
    await expect(athletePage.getByRole('heading', { name: program.title })).toBeVisible();

    // Switching back to ALL must restore the correct cached query without
    // leaking records from a different filter or another athlete.
    await athletePage.locator('#training-assignment-status').selectOption('ALL');
    await expect(athletePage.getByRole('heading', { name: program.title })).toBeVisible();
    await expect(athletePage.getByText('Усього призначень: 1')).toBeVisible();

    await otherPage.goto('/athlete/programs');
    await expect(
      otherPage.getByRole('heading', { name: 'Немає призначених програм' }),
    ).toBeVisible();
    await expect(otherPage.getByRole('heading', { name: program.title })).toHaveCount(0);

    // Both users are authenticated, but only the assigned athlete can read
    // this assignment. Neither can access the trainer-only program endpoint.
    const forbiddenAssignment = await otherPage.request.get(
      '/backend/training-programs/assignments/' + assignmentId,
    );
    expect(forbiddenAssignment.status()).toBe(404);
    const allowedAssignment = await athletePage.request.get(
      '/backend/training-programs/assignments/' + assignmentId,
    );
    expect(allowedAssignment.status()).toBe(200);
    expect(await allowedAssignment.json()).toMatchObject({
      id: assignmentId,
      athleteId: athlete.id,
      versionId: program.versionId,
    });

    const detailPath = '/backend/v1/training-programs/assignments/' + assignmentId;
    const versioned = await athletePage.request.get(detailPath);
    expect(versioned.status()).toBe(200);
    expect(await versioned.json()).toEqual(await allowedAssignment.json());
    expect((await otherPage.request.get(detailPath)).status()).toBe(404);

    await otherPage.goto('/athlete/programs/' + assignmentId);
    const deniedPreview = otherPage.getByRole('main');
    await expect(deniedPreview.getByRole('alert')).toBeVisible();
    await expect(otherPage.getByText(program.title)).toHaveCount(0);
    await expect(deniedPreview.getByRole('combobox')).toHaveCount(0);
    await expect(deniedPreview.getByRole('region')).toHaveCount(0);
    await expect(deniedPreview.getByRole('button', { name: /Запланувати тренування/ })).toHaveCount(
      0,
    );
    await expect(deniedPreview.locator('a[href^="/workouts/"]')).toHaveCount(0);

    await athletePage.goto('/trainer/programs');
    await expect(athletePage.getByRole('heading', { name: 'Доступ заборонено' })).toBeVisible();
    const forbiddenProgram = await athletePage.request.get(
      '/backend/training-programs/' + program.id,
    );
    expect(forbiddenProgram.status()).toBe(403);

    const guestContext = await browser.newContext();
    try {
      const guest = await guestContext.newPage();
      const noSession = await guest.request.get(
        '/backend/training-programs/assignments/' + assignmentId,
      );
      expect(noSession.status()).toBe(401);
    } finally {
      await guestContext.close();
    }
  } finally {
    await otherContext.close();
  }
});
