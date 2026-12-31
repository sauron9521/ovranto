import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';
import { login, register, withDisposableDatabase } from '../support/real-api-accounts';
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

    // Populate a real second page, then simulate the other session completing
    // assignments before the athlete follows the already visible Next button.
    for (let index = 0; index < 20; index++) {
      const referenceTrainer = await seedReferenceTrainer();
      const extraProgram = await seedTrainingProgram(
        referenceTrainer,
        'Extra program ' + randomUUID(),
        'PUBLISHED',
      );
      await seedActiveAssignment(referenceTrainer, athlete.id, extraProgram.versionId);
    }
    await athletePage.locator('#training-assignment-status').selectOption('ACTIVE');
    await expect(athletePage.getByText('Усього призначень: 21')).toBeVisible();
    await expect(athletePage.getByText('Сторінка 1 із 2')).toBeVisible();

    await withDisposableDatabase(async (db) => {
      const result = await db.query(
        'UPDATE "training_program_assignments" SET "status" = $1, "started_at" = "assigned_at", "completed_at" = NOW(), "updated_at" = NOW() WHERE "athlete_id" = $2 AND "id" <> $3',
        ['COMPLETED', athlete.id, assignmentId],
      );
      expect(result.rowCount).toBe(20);
    });
    await athletePage.getByRole('button', { name: 'Далі', exact: true }).click();
    await expect(
      athletePage.getByRole('heading', {
        name: 'На цій сторінці немає призначень. Поверніться на попередню сторінку.',
      }),
    ).toBeVisible();
    await expect(athletePage.getByRole('button', { name: 'Далі', exact: true })).toBeDisabled();
    await expect(athletePage.getByText('Сторінка 2 із 1')).toHaveCount(0);
    await athletePage.getByRole('button', { name: 'Назад', exact: true }).click();
    await expect(athletePage.getByText('Усього призначень: 1')).toBeVisible();
    await expect(athletePage.getByRole('heading', { name: program.title })).toBeVisible();
    await expect(athletePage.locator('#training-assignment-status')).toHaveValue('ACTIVE');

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
