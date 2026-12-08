import 'reflect-metadata';
import { join } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { MailModule, Mailer, FileTemplateEngine, SmtpTransport } from '@nestjs/mail';
import type { AppEnv } from '../../src/common/config/env.schema.js';
import { PrismaService } from '../../src/infra/database/index.js';
import {
  NotificationDeliveryRepository,
  type EmailClaim,
} from '../../src/core/notifications/repositories/notification-delivery.repository.js';
import { NotificationEmailSender } from '../../src/core/notifications/delivery/notification-email.sender.js';
import { NotificationEmailDispatchService } from '../../src/core/notifications/services/notification-email-dispatch.service.js';
import { NotificationWorkerAdmissionService } from '../../src/core/notifications/services/notification-worker-admission.service.js';

async function run() {
  const url = process.env.TEST_DATABASE_URL;
  const [checkpoint, deliveryId, ownerId, smtpUrl] = process.argv.slice(2);
  if (
    !process.send ||
    !process.connected ||
    process.env.NODE_ENV !== 'test' ||
    !url ||
    process.env.DATABASE_URL !== url ||
    !deliveryId ||
    !ownerId ||
    !['claimed', 'data', 'accepted'].includes(checkpoint ?? '') ||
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
  const report = (stage: string, claim: EmailClaim) => {
    process.send!({ stage, pid: process.pid, claim });
  };
  const park = async (stage: string, claim: EmailClaim): Promise<never> => {
    report(stage, claim);
    return new Promise<never>((_, reject) => {
      const timeout = setTimeout(() => reject(new Error('Fixture checkpoint timeout')), 15_000);
      process.once('disconnect', () => {
        clearTimeout(timeout);
        reject(new Error('Parent disconnected'));
      });
    });
  };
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
    const [next] = await prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM notification_deliveries WHERE channel = 'EMAIL'
      AND ((status = 'PENDING' AND (available_at <= statement_timestamp() OR expires_at <= statement_timestamp()))
        OR (status IN ('CLAIMED','SENDING') AND lease_until <= statement_timestamp()))
      ORDER BY available_at, id LIMIT 1
    `;
    if (next?.id !== deliveryId) throw new Error('Synthetic delivery is not first claim candidate');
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
    const complete = repo.complete.bind(repo);
    let claimed = false;
    // Restrict this test-only worker invocation to the intended row.
    repo.claimEmail = async () => {
      if (claimed) return null;
      claimed = true;
      const next = await claim();
      if (next?.kind !== 'claimed' || next.claim.id !== deliveryId)
        throw new Error('Unexpected fixture claim');
      if (checkpoint === 'claimed') await park('claimed', next.claim);
      report('claimed', next.claim);
      return next;
    };
    repo.complete = async (claim, outcome) => {
      if (checkpoint === 'accepted' && outcome === 'accepted') await park('accepted', claim);
      return complete(claim, outcome);
    };
    const worker = new NotificationEmailDispatchService(
      repo,
      new NotificationEmailSender(module.get(Mailer), config),
      config,
      new NotificationWorkerAdmissionService(config),
    );
    await worker.dispatch();
    throw new Error('Fixture did not terminate at checkpoint');
  } finally {
    await module?.close();
    await prisma.onApplicationShutdown();
  }
}

try {
  // A disconnected parent must not leave a sending process behind.
  process.once('disconnect', () => process.exit(1));
  await run();
} catch {
  process.send?.({ stage: 'fixture-error' });
  process.exitCode = 1;
  process.disconnect?.();
}
