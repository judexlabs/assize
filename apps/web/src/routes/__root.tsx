import { createRootRoute, HeadContent, Outlet, Scripts } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { loadViewerSession } from '@/server/web-loaders.ts';
import globalCssUrl from '@/styles/global.css?url';

type ThemePreference = 'system' | 'light' | 'dark';

const THEME_INIT_SCRIPT = `(function(){try{var p=localStorage.getItem('assize-theme')||'system';var m=document.querySelector('meta[name="color-scheme"]');if(m){m.content=p==='system'?'light dark':p;}var d=p==='dark'||(p==='system'&&window.matchMedia('(prefers-color-scheme: dark)').matches);if(d){document.documentElement.classList.add('dark');}else{document.documentElement.classList.remove('dark');}}catch(e){}})();`;

function applyTheme(pref: ThemePreference): void {
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) {
    meta.setAttribute('content', pref === 'system' ? 'light dark' : pref);
  }
  const prefersDark =
    pref === 'dark' ||
    (pref === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', prefersDark);
  try {
    if (pref === 'system') {
      localStorage.removeItem('assize-theme');
    } else {
      localStorage.setItem('assize-theme', pref);
    }
  } catch {
    return;
  }
}

function ThemeToggle() {
  const [pref, setPref] = useState<ThemePreference>('system');

  useEffect(() => {
    try {
      const saved = localStorage.getItem('assize-theme');
      if (saved === 'light' || saved === 'dark') {
        setPref(saved);
      }
    } catch {
      return;
    }
  }, []);

  const options: ThemePreference[] = ['system', 'light', 'dark'];

  return (
    <div
      role="group"
      aria-label="Color theme"
      className="inline-flex rounded border border-border bg-surface p-0.5 text-xs"
    >
      {options.map((opt) => (
        <button
          key={opt}
          type="button"
          aria-pressed={pref === opt}
          onClick={() => {
            setPref(opt);
            applyTheme(opt);
          }}
          className={`rounded px-2 py-0.5 capitalize ${
            pref === opt ? 'bg-ink text-canvas' : 'text-ink-muted hover:text-ink'
          }`}
        >
          {opt}
        </button>
      ))}
    </div>
  );
}

function RootDocument() {
  const viewer = Route.useLoaderData();

  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <HeadContent />
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-dvh bg-canvas text-ink antialiased">
        <header className="border-b border-border bg-canvas">
          <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
            <a href="/" className="font-mono text-sm font-semibold tracking-tight text-ink">
              assize
            </a>
            <nav aria-label="Primary" className="flex flex-wrap items-center gap-4 text-sm">
              <a href="/" className="text-ink-muted hover:text-ink">
                Overview
              </a>
              <a href="/catalog" className="text-ink-muted hover:text-ink">
                Catalog
              </a>
              <a href="/runs/new" className="text-ink-muted hover:text-ink">
                New Run
              </a>
              {viewer.authenticated && viewer.user ? (
                <span className="flex items-center gap-2 text-xs text-ink-muted">
                  <span className="font-mono text-ink">
                    {viewer.user.email || viewer.user.name}
                  </span>
                  <a
                    href="/api/auth/logout"
                    className="underline underline-offset-4 hover:text-ink"
                  >
                    Sign out
                  </a>
                </span>
              ) : viewer.oidcEnabled ? (
                <a
                  href="/api/auth/login"
                  className="rounded border border-border bg-surface px-2.5 py-1 text-xs font-medium text-ink hover:bg-surface-elevated"
                >
                  Sign in
                </a>
              ) : null}
              <ThemeToggle />
            </nav>
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
          <Outlet />
        </main>
        <Scripts />
      </body>
    </html>
  );
}

export const Route = createRootRoute({
  loader: () => loadViewerSession(),
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { name: 'color-scheme', content: 'light dark' },
      { title: 'Assize — Controlled Ablation Evals for AI Agents & Tools' },
      {
        name: 'description',
        content:
          'Immutable, SHA-256-verified (Driver × SUT) ablation engine measuring Agents, Skills, MCP servers, CLIs, and libraries across deterministic gates, anti-sycophancy judging, and human calibration.',
      },
    ],
    links: [{ rel: 'stylesheet', href: globalCssUrl }],
  }),
  component: RootDocument,
});
