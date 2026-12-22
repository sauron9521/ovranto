import { describe, expect, it } from 'vitest';
import { Prisma } from '#prisma/client';
import { getPrismaKnownRequestErrorCode, hasPrismaErrorCode } from './prisma-errors.js';

describe('Prisma known request error classification', () => {
  it.each(['P2002', 'P2003', 'P2017', 'P2025', 'P2034', 'P2999'])(
    'preserves the exact generated client code %s without inspecting metadata',
    (code) => {
      const error = new Prisma.PrismaClientKnownRequestError('private SQL', {
        code,
        clientVersion: 'test',
        meta: { target: 'private' },
      });
      expect(getPrismaKnownRequestErrorCode(error)).toBe(code);
      expect(hasPrismaErrorCode(error, code)).toBe(true);
      expect(hasPrismaErrorCode(error, 'P0000', code)).toBe(true);
      expect(hasPrismaErrorCode(error, 'P0000')).toBe(false);
      expect(hasPrismaErrorCode(error)).toBe(false);
    },
  );

  it.each([
    null,
    undefined,
    'P2002',
    { code: 'P2002' },
    Object.assign(new Error('P2002'), { code: 'P2002', name: 'PrismaClientKnownRequestError' }),
    new Prisma.PrismaClientUnknownRequestError('P2002', { clientVersion: 'test' }),
    new Prisma.PrismaClientValidationError('P2002', { clientVersion: 'test' }),
  ])('does not classify non-known request failures (%#)', (error) => {
    expect(getPrismaKnownRequestErrorCode(error)).toBeUndefined();
    expect(hasPrismaErrorCode(error, 'P2002', 'P2025')).toBe(false);
  });

  it('does not access untrusted code properties', () => {
    const error = {
      get code(): string {
        throw new Error('not a Prisma error');
      },
    };
    expect(getPrismaKnownRequestErrorCode(error)).toBeUndefined();
    expect(hasPrismaErrorCode(error, 'P2002')).toBe(false);
  });
});
