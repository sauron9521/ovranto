import 'reflect-metadata';
import { join } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { MailModule, Mailer, FileTemplateEngine, SmtpTransport } from '@nestjs/mail';
import type { AppEnv } from '../../src/common/config/env.schema.js';
import { PrismaService } from '../../src/infra/database/index.js';
import { NotificationDeliveryRepository } from '../../src/core/notifications/repositories/notification-delivery.repository.js';
import { NotificationEmailSender } from '../../src/core/notifications/delivery/notification-email.sender.js';
import { NotificationEmailDispatchService } from '../../src/core/notifications/services/notification-email-dispatch.service.js';
import { NotificationWorkerAdmissionService } from '../../src/core/notifications/services/notification-worker-admission.service.js';

async function run() {
  const url = process.env.TEST_DATABASE_URL;
  const [deliveryId, ownerId, smtpUrl] = process.argv.slice(2);
  if (
    !process.send ||
    !process.connected ||
    process.env.NODE_ENV !== 'test' ||
    !url ||
    process.env.DATABASE_URL !== url ||
    !deliveryId ||
    !ownerId ||
    !smtpUrl
  )
    throw new Error('Invalid email crash fixture invocation');
  const db = new URL(url);
  const smtp = new URL(smtpUrl);
  if (
    !['postgresql:', 'postgres:'].includes(db.protocol) ||
    !['127.0.0.1', 'localhost'].includes(db.hostname) ||
    !decodeURIComponent(db.pathname.slice(1)).toLowerCase().endsWith('_test') ||
    smtp.protocol !== 'smtp:' ||
    smtp.hostname !== '127.0.0.1' ||
    !smtp.port ||
    smtp.username ||
    smtp.password ||
    smtp.pathname !== '' ||
    smtp.search ||
    smtp.hash
  )
    throw new Error('Expected loopback-only database and SMTP fixture');
  const config = new ConfigService<AppEnv, true>({
    NODE_ENV: 'test',
    DATABASE_URL: url,
    DATABASE_POOL_MAX: 2,
    APP_URL: 'http://localhost:3200',
    SMTP_URL: smtpUrl,
    NOTIFICATION_DISPATCH_ENABLED: true,
    NOTIFICATION_EMAIL_ENABLED: true,
    NOTIFICATION_WORKER_MAX_ACTIVE_BATCHES: 1,
  });
  const prisma = new PrismaService(config);
  let module: TestingModule | undefined;
  const report = (stage: string, details: Record<string, unknown> = {}) =>
    new Promise<void>((resolve, reject) => {
      process.send!({ stage, pid: process.pid, ...details }, (error) =>
        error ? reject(error) : resolve(),
      );
    });
  const command = (expected: string) =>
    new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        process.removeListener('message', receive);
        reject(new Error('Fixture barrier timeout'));
      }, 15_000);
      function receive(message: unknown) {
        clearTimeout(timer);
        if (message === expected) resolve();
        else reject(new Error('Unexpected fixture command'));
      }
      process.once('message', receive);
    });
  try {
    await prisma.onModuleInit();
    const row = await prisma.notificationDelivery.findUniqueOrThrow({ where: { id: deliveryId } });
    const notice = await prisma.notification.findUniqueOrThrow({
      where: { id: row.notificationId },
    });
    const owner = await prisma.user.findUniqueOrThrow({ where: { id: ownerId } });
    if (
      row.channel !== 'EMAIL' ||
      row.status !== 'PENDING' ||
      notice.recipientId !== ownerId ||
      notice.type !== 'trainer.application.reviewed' ||
      owner.email !== ownerId + '@example.test'
    )
      throw new Error('Expected dedicated synthetic review delivery');
    module = await Test.createTestingModule({
      imports: [
        MailModule.forRoot({
          transport: new SmtpTransport({ url: smtpUrl }),
          templates: new FileTemplateEngine({
            dir: join(import.meta.dirname, '../../src/mail/templates'),
          }),
          from: 'OVRANTO <sender@example.test>',
        }),
      ],
    }).compile();
    const repo = new NotificationDeliveryRepository(prisma);
    const claim = repo.claimEmail.bind(repo);
    let attempted = false;
    let claimId: string | null = null;
    // One real claim per process, held before admission until both report.
    repo.claimEmail = async () => {
      if (attempted) return null;
      attempted = true;
      const next = await claim();
      if (next && (next.kind !== 'claimed' || next.claim.id !== deliveryId))
        throw new Error('Unexpected competing fixture claim');
      claimId = next?.claim.id ?? null;
      const release = command('release');
      await report('claimed', { id: claimId });
      await release;
      return next;
    };
    const worker = new NotificationEmailDispatchService(
      repo,
      new NotificationEmailSender(module.get(Mailer), config),
      config,
      new NotificationWorkerAdmissionService(config),
    );
    const start = command('start');
    await report('ready');
    await start;
    await worker.dispatch();
    if (!attempted || worker.getHealth().lastOutcome !== 'completed')
      throw new Error('Fixture batch failed');
    await report('settled', { id: claimId });
  } finally {
    await module?.close();
    await prisma.onApplicationShutdown();
  }
}

const parentDisconnected = () => process.exit(1);
try {
  process.once('disconnect', parentDisconnected);
  setTimeout(() => process.exit(1), 30_000).unref();
  await run();
  process.off('disconnect', parentDisconnected);
  process.disconnect?.();
} catch {
  process.send?.({ stage: 'fixture-error', pid: process.pid });
  process.exitCode = 1;
  process.off('disconnect', parentDisconnected);
  process.disconnect?.();
}
