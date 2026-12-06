import Link from 'next/link';

import type { getTrainerCopy } from '@/shared/i18n/copy';

type TrainerCopy = ReturnType<typeof getTrainerCopy>;
type BlockedKind = 'unauthenticated' | 'forbidden' | 'unavailable';

export function WorkspaceAccessNotice({ kind, t }: { kind: BlockedKind; t: TrainerCopy }) {
  const messages = {
    unauthenticated: {
      title: t.signInRequired,
      description: t.signInRequiredDescription,
    },
    forbidden: {
      title: t.trainerAccessDenied,
      description: t.trainerAccessDeniedDescription,
    },
    unavailable: {
      title: t.trainerAccessUnavailable,
      description: t.trainerAccessUnavailableDescription,
    },
  };
  const { title, description } = messages[kind];
  return (
    <section aria-labelledby="workspace-access" className="max-w-2xl space-y-4">
      <h1 id="workspace-access" className="text-3xl font-semibold">
        {title}
      </h1>
      <p className="text-muted-foreground">{description}</p>
      <Link
        href={kind === 'unauthenticated' || kind === 'forbidden' ? '/login' : '/'}
        className="inline-flex min-h-11 items-center rounded-lg border border-border px-4 font-semibold hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {kind === 'unauthenticated' || kind === 'forbidden' ? t.loginLink : t.returnHome}
      </Link>
    </section>
  );
}
