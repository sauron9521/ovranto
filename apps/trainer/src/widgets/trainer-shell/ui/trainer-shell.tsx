'use client';

import { BrandLogo } from '@ovranto/ui-web';
import type { Locale } from '@ovranto/i18n';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, type ReactNode } from 'react';

import { getTrainerCopy } from '@/shared/i18n/copy';
import type { ThemePreference } from '@/shared/lib/theme-preference';
import { TrainerInboxProvider } from '@/features/notifications/session';
import { InboxBell } from '@/features/notifications/bell';
import { Preferences } from '@/shared/ui/preferences';

type ShellProps = { children: ReactNode; locale: Locale; initialTheme: ThemePreference };

export function TrainerShell(props: ShellProps) {
  const pathname = usePathname();
  const workspace = pathname === '/workspace' || pathname.startsWith('/workspace/');
  return workspace ? (
    <TrainerInboxProvider>
      <Shell {...props} workspace />
    </TrainerInboxProvider>
  ) : (
    <Shell {...props} workspace={false} />
  );
}

function Shell({ children, locale, initialTheme, workspace }: ShellProps & { workspace: boolean }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const pathname = usePathname();
  const t = getTrainerCopy(locale);
  const focusedBuilder = /^\/workspace\/programs\/[^/]+\/edit\/?$/.test(pathname);
  const programsActive =
    pathname === '/workspace/programs' || pathname.startsWith('/workspace/programs/');
  const navLink =
    'rounded-lg border px-4 py-3 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';
  const activeLink = 'border-primary/20 bg-primary/10 text-primary';
  const inactiveLink = 'border-transparent hover:bg-muted';

  const navigation = (
    <nav aria-label={t.navigation} className="flex flex-col gap-2">
      <Link
        href="/workspace"
        aria-current={pathname === '/workspace' ? 'page' : undefined}
        onClick={() => setMenuOpen(false)}
        className={navLink + ' ' + (pathname === '/workspace' ? activeLink : inactiveLink)}
      >
        {t.overview}
      </Link>
      <Link
        href="/workspace/programs"
        prefetch={false}
        aria-current={pathname === '/workspace/programs' ? 'page' : undefined}
        onClick={() => setMenuOpen(false)}
        className={navLink + ' ' + (programsActive ? activeLink : inactiveLink)}
      >
        {t.programs}
      </Link>
      <Link
        href="/workspace/templates"
        prefetch={false}
        aria-current={pathname === '/workspace/templates' ? 'page' : undefined}
        onClick={() => setMenuOpen(false)}
        className={
          navLink +
          ' ' +
          (pathname === '/workspace/templates' || pathname.startsWith('/workspace/templates/')
            ? activeLink
            : inactiveLink)
        }
      >
        {t.templates}
      </Link>
      {([t.athletes] as const).map((label) => (
        <span
          key={label}
          aria-disabled="true"
          className="flex items-center justify-between gap-2 rounded-lg border border-transparent px-4 py-3 text-muted-foreground"
        >
          {label}
          <span className="text-xs">{t.comingSoon}</span>
        </span>
      ))}
    </nav>
  );

  return (
    <div
      className={
        'min-h-screen bg-background text-foreground' +
        (focusedBuilder ? '' : ' lg:grid lg:grid-cols-[16rem_minmax(0,1fr)]')
      }
    >
      {!focusedBuilder && (
        <aside className="hidden border-r border-border bg-card p-5 lg:flex lg:min-h-screen lg:flex-col">
          <Link
            href="/"
            aria-label="OVRANTO PERFORMANCE PLATFORM"
            className="mb-10 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <BrandLogo />
          </Link>
          {navigation}
        </aside>
      )}
      <div className="min-w-0">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-card px-5 py-4 sm:px-8">
          <div className={'flex items-center gap-3' + (focusedBuilder ? '' : ' lg:hidden')}>
            <button
              type="button"
              aria-expanded={menuOpen}
              aria-controls="trainer-mobile-navigation"
              aria-label={menuOpen ? t.menuClose : t.menuOpen}
              onClick={() => setMenuOpen((value) => !value)}
              className="min-h-11 rounded-lg border border-border px-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {menuOpen ? '✕' : '☰'}
            </button>
            <Link href="/" aria-label="OVRANTO" className="rounded-lg focus-visible:outline-2">
              <BrandLogo showTagline={false} />
            </Link>
          </div>
          <p
            className={
              focusedBuilder
                ? 'sr-only'
                : 'hidden text-sm font-semibold text-muted-foreground lg:block'
            }
          >
            {t.pageEyebrow}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            {workspace && <InboxBell />}
            <Preferences locale={locale} initialTheme={initialTheme} />
          </div>
        </header>
        <div
          id="trainer-mobile-navigation"
          className={
            menuOpen
              ? 'border-b border-border bg-card px-5 py-4' + (focusedBuilder ? '' : ' lg:hidden')
              : 'hidden'
          }
        >
          {navigation}
        </div>
        <main
          id="main-content"
          className={
            focusedBuilder
              ? 'mx-auto max-w-[100rem] px-3 py-5 sm:px-6'
              : 'mx-auto max-w-6xl px-5 py-10 sm:px-8'
          }
        >
          {children}
        </main>
      </div>
    </div>
  );
}
