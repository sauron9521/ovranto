'use server';

import { headers } from 'next/headers';

import { requestDeletionStatus } from './deletion-server';

export async function readDeletionStatusAction(accountId: string) {
  const incoming = await headers();
  return requestDeletionStatus(incoming.get('cookie') ?? '', accountId, { kind: 'read' });
}

export async function submitDeletionRequestAction(
  accountId: string,
  password: string,
  confirmed: boolean,
) {
  const incoming = await headers();
  return requestDeletionStatus(incoming.get('cookie') ?? '', accountId, {
    kind: 'submit',
    password,
    confirmed,
    origin: incoming.get('origin') ?? '',
  });
}
