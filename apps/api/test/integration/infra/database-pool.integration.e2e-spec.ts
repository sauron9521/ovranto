import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { Controller, Get } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';

import type { AppEnv } from '../../../src/common/config/env.schema.js';
import { PrismaService } from '../../../src/infra/database/index.js';
import { useTestDatabase } from '../../utility/test-db-helper.js';

describe('PostgreSQL pool capacity and recovery', () => {
  it('measures queued query latency and independent-pool recovery under controlled contention', async () => {
    useTestDatabase();
    const config = new ConfigService<AppEnv, true>({
      DATABASE_URL: process.env.DATABASE_URL!,
      DATABASE_POOL_MAX: 1,
      DATABASE_POOL_CONNECT_TIMEOUT_MS: 10_000,
    });
    const primary = new PrismaService(config);
    const peer = new PrismaService(config);
    let release!: () => void;
    let entered!: () => void;
    const acquired = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    let transaction: Promise<Array<{ pid: number }>> | undefined;
    let queued: Promise<PromiseSettledResult<{ pid: number; elapsedMs: number }>[]> | undefined;
    try {
      await primary.onModuleInit();
      await peer.onModuleInit();
      transaction = primary.$transaction(
        async (tx) => {
          const rows = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
          entered();
          await hold;
          return rows;
        },
        { timeout: 15_000 },
      );
      await Promise.race([
        acquired,
        transaction.then(() => {
          throw new Error('Transaction ended before acquisition');
        }),
      ]);

      let settled = 0;
      const queries = Array.from({ length: 12 }, () => {
        const start = performance.now();
        return primary.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`.then(
          ([row]) => {
            settled++;
            if (!row) throw new Error('Missing pool probe result');
            return { pid: row.pid, elapsedMs: performance.now() - start };
          },
          (error: unknown) => {
            settled++;
            throw error;
          },
        );
      });
      queued = Promise.allSettled(queries);

      const peerStart = performance.now();
      const [independent] = await peer.$queryRaw<
        Array<{ pid: number }>
      >`SELECT pg_backend_pid() AS pid`;
      const peerMs = performance.now() - peerStart;
      await delay(100);
      expect(settled).toBe(0);
      release();

      const [held] = await transaction;
      const results = await queued;
      expect(independent?.pid).not.toBe(held?.pid);
      const times = results
        .map((result) => {
          if (result.status === 'rejected') throw result.reason;
          expect(result.value.pid).toBe(held?.pid);
          return result.value.elapsedMs;
        })
        .sort((a, b) => a - b);
      expect(times).toHaveLength(12);
      const recoveryStart = performance.now();
      const [recovered] = await primary.$queryRaw<
        Array<{ pid: number }>
      >`SELECT pg_backend_pid() AS pid`;
      const recoveryMs = performance.now() - recoveryStart;
      expect(recovered?.pid).toBe(held?.pid);

      // Acquisition, driver and SQL round-trip are included. This is not a
      // standalone pool-wait measurement or a production latency baseline.
      const percentile = (fraction: number) => times[Math.ceil(times.length * fraction) - 1]!;
      const round = (value: number) => Math.round(value * 100) / 100;
      console.info('POSTGRES_POOL_CONTENTION_EVIDENCE', {
        poolMax: 1,
        queuedQueries: times.length,
        holdDelayMs: 100,
        queuedQueryMs: {
          p50: round(percentile(0.5)),
          p95: round(percentile(0.95)),
          p99: round(percentile(0.99)),
        },
        independentQueryMs: round(peerMs),
        recoveryQueryMs: round(recoveryMs),
      });
    } finally {
      release();
      try {
        await transaction;
        await queued;
      } finally {
        await Promise.all([primary.onApplicationShutdown(), peer.onApplicationShutdown()]);
      }
    }
  }, 30_000);

  it('resumes a queued acquisition when the held connection is released', async () => {
    useTestDatabase();
    const config = new ConfigService<AppEnv, true>({
      DATABASE_URL: process.env.DATABASE_URL!,
      DATABASE_POOL_MAX: 1,
      DATABASE_POOL_CONNECT_TIMEOUT_MS: 5_000,
    });
    const prisma = new PrismaService(config);
    let entered!: () => void;
    let release!: () => void;
    const acquired = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    let transaction: Promise<Array<{ pid: number }>> | undefined;
    try {
      await prisma.onModuleInit();
      transaction = prisma.$transaction(
        async (tx) => {
          const rows = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
          entered();
          await hold;
          return rows;
        },
        { timeout: 15_000 },
      );
      await Promise.race([
        acquired,
        transaction.then(() => {
          throw new Error('Transaction ended before acquisition');
        }),
      ]);

      // Prisma queries are lazy. Attach handlers immediately to start the query
      // and capture failures while the sole pool connection is held.
      const queued = prisma.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`.then(
        (rows) => ({ ok: true as const, rows }),
        (error: unknown) => ({ ok: false as const, error }),
      );
      const settledWhileHeld = await Promise.race([
        queued.then(() => true),
        delay(75).then(() => false),
      ]);
      expect(settledWhileHeld).toBe(false);
      release();
      const [heldRows, result] = await Promise.all([transaction, queued]);
      if (!result.ok) throw result.error;
      expect(result.rows).toEqual(heldRows);
    } finally {
      release();
      try {
        await transaction;
      } finally {
        await prisma.onApplicationShutdown();
      }
    }
  }, 20_000);

  it('isolates saturated replica pools, preserves UTC, and releases connections at shutdown', async () => {
    useTestDatabase();
    const url = new URL(process.env.DATABASE_URL!);
    url.searchParams.set('options', '-c timezone=Europe/Kyiv');
    const config = new ConfigService<AppEnv, true>({
      DATABASE_URL: url.toString(),
      DATABASE_POOL_MAX: 1,
      DATABASE_POOL_CONNECT_TIMEOUT_MS: 500,
      DATABASE_POOL_IDLE_TIMEOUT_MS: 10_000,
    });
    const prisma = new PrismaService(config);
    const replica = new PrismaService(config);
    let release!: () => void;
    let entered!: () => void;
    const ready = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    let shutdown: Promise<void> | undefined;
    try {
      await prisma.onModuleInit();
      await replica.onModuleInit();
      const transaction = prisma.$transaction(
        async (tx) => {
          const rows = await tx.$queryRaw<
            Array<{ pid: number; zone: string }>
          >`SELECT pg_backend_pid() AS pid, current_setting('TimeZone') AS zone`;
          entered();
          await hold;
          return rows;
        },
        { timeout: 15_000 },
      );
      let peerPid: number;
      try {
        await Promise.race([
          ready,
          transaction.then(() => {
            throw new Error('Transaction ended before acquisition');
          }),
        ]);
        const [peer] = await replica.$queryRaw<
          Array<{ pid: number; zone: string }>
        >`SELECT pg_backend_pid() AS pid, current_setting('TimeZone') AS zone`;
        expect(peer.zone).toBe('UTC');
        await expect(prisma.$queryRaw`SELECT 1`).rejects.toThrow();

        peerPid = peer.pid;
      } finally {
        release();
        await transaction;
      }
      const [heldConnection] = await transaction;
      expect(heldConnection.zone).toBe('UTC');
      expect(heldConnection.pid).not.toBe(peerPid);
      await expect(
        prisma.$queryRaw`SELECT pg_backend_pid() AS pid, current_setting('TimeZone') AS zone`,
      ).resolves.toEqual([heldConnection]);

      const connectionIsOpen = () =>
        replica.$queryRaw<Array<{ connected: boolean }>>`
          SELECT EXISTS (
            SELECT 1 FROM pg_stat_activity WHERE pid = ${heldConnection.pid}
          ) AS connected
        `;
      await expect(connectionIsOpen()).resolves.toEqual([{ connected: true }]);
      shutdown = prisma.onApplicationShutdown();
      await shutdown;
      await vi.waitFor(async () => {
        await expect(connectionIsOpen()).resolves.toEqual([{ connected: false }]);
      });
    } finally {
      await Promise.all([
        shutdown ?? prisma.onApplicationShutdown(),
        replica.onApplicationShutdown(),
      ]);
    }
  }, 20_000);
  it('drains an in-flight database request while an independent API still serves traffic', async () => {
    useTestDatabase();
    let entered!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const config = new ConfigService<AppEnv, true>({
      DATABASE_URL: process.env.DATABASE_URL!,
    });
    const prisma = new PrismaService(config);
    const peerPrisma = new PrismaService(config);

    @Controller('drain-probe')
    class DrainProbeController {
      constructor(private readonly database: PrismaService) {}

      @Get('held')
      async held() {
        entered();
        await hold;
        return this.read();
      }

      @Get()
      async read() {
        await this.database.$queryRaw`SELECT 1`;
        return { ok: true };
      }
    }

    async function createApplication(database: PrismaService) {
      const module = await Test.createTestingModule({
        controllers: [DrainProbeController],
        providers: [{ provide: PrismaService, useValue: database }],
      }).compile();
      return module.createNestApplication();
    }

    const app = await createApplication(prisma);
    const disconnect = vi.spyOn(prisma, '$disconnect');
    let peer: Awaited<ReturnType<typeof createApplication>> | undefined;
    let closing: Promise<void> | undefined;
    try {
      peer = await createApplication(peerPrisma);
      await app.listen(0, '127.0.0.1');
      await peer.listen(0, '127.0.0.1');
      const peerUrl = (await peer.getUrl()) + '/drain-probe';
      const heldUrl = (await app.getUrl()) + '/drain-probe/held';
      const response = fetch(heldUrl, { signal: AbortSignal.timeout(10_000) });
      await Promise.race([
        started,
        response.then(() => {
          throw new Error('Request ended before drain');
        }),
      ]);
      closing = app.close();
      await vi.waitFor(() => expect(app.getHttpServer().listening).toBe(false));
      expect(disconnect).not.toHaveBeenCalled();

      const duringDrain = await fetch(peerUrl, { signal: AbortSignal.timeout(5_000) });
      expect(duringDrain.status).toBe(200);
      expect(await duringDrain.json()).toEqual({ ok: true });
      expect(disconnect).not.toHaveBeenCalled();

      release();
      const result = await response;
      expect(result.status).toBe(200);
      expect(await result.json()).toEqual({ ok: true });
      await closing;
      expect(disconnect).toHaveBeenCalledOnce();

      const afterShutdown = await fetch(peerUrl, { signal: AbortSignal.timeout(5_000) });
      expect(afterShutdown.status).toBe(200);
      expect(await afterShutdown.json()).toEqual({ ok: true });
    } finally {
      release();
      try {
        await Promise.all([closing ?? app.close(), peer?.close()]);
      } finally {
        disconnect.mockRestore();
      }
    }
  }, 20_000);
});
