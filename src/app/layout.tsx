'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import './globals.css';

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const isOverlay = pathname?.startsWith('/overlay/');

  return (
    <html lang="it">
      <head>
        <title>Waterpolo Shots — Regia &amp; Segnapunti Live</title>
        <meta
          name="description"
          content="Piattaforma di regia live, overlay grafico, segnapunti e tabellino per pallanuoto."
        />
      </head>
      <body className={isOverlay ? 'bg-transparent' : 'min-h-screen bg-slate-950 text-slate-100'}>
        {!isOverlay && (
          <header className="sticky top-0 z-40 border-b border-slate-800/90 bg-slate-950/90 backdrop-blur-md">
            <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
              <Link href="/matches" className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-sky-600 font-mono text-sm font-black text-white shadow">
                  WP
                </span>
                <div>
                  <div className="text-sm font-black tracking-wide uppercase text-white">
                    Waterpolo Shots
                  </div>
                  <div className="text-[10px] font-semibold uppercase tracking-widest text-sky-400">
                    Broadcast &amp; Live Scoring
                  </div>
                </div>
              </Link>

              <nav className="flex items-center gap-2">
                <Link
                  href="/matches"
                  className={`rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                    pathname === '/matches'
                      ? 'bg-slate-800 text-white'
                      : 'text-slate-300 hover:bg-slate-900 hover:text-white'
                  }`}
                >
                  Partite
                </Link>
                <Link
                  href="/matches/new"
                  className="rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-black uppercase tracking-wide text-white transition hover:bg-emerald-500"
                >
                  + Nuova Partita
                </Link>
              </nav>
            </div>
          </header>
        )}
        <main>{children}</main>
      </body>
    </html>
  );
}
