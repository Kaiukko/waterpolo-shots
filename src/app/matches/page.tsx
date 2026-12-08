'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';

type MatchStatusFilter = 'all' | 'live' | 'scheduled' | 'finished';

interface TeamSummary {
  id: string;
  name: string;
  short_name: string;
  cap_color: string;
  primary_hex: string;
}

interface MatchListItem {
  id: string;
  status: string;
  current_period: number;
  total_periods: number;
  home_score: number;
  away_score: number;
  created_at: string;
  home: TeamSummary | null;
  away: TeamSummary | null;
}

function classifyStatus(status: string): 'live' | 'scheduled' | 'finished' {
  if (status === 'live' || status === 'break' || status === 'penalties') {
    return 'live';
  }
  if (status === 'finished') {
    return 'finished';
  }
  return 'scheduled';
}

function formatStatusBadge(status: string): {
  label: string;
  classes: string;
} {
  const bucket = classifyStatus(status);
  if (bucket === 'live') {
    return {
      label: status === 'break' ? 'INTERVALLO' : status === 'penalties' ? 'RIGORI' : 'LIVE',
      classes: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
    };
  }
  if (bucket === 'finished') {
    return {
      label: 'CONCLUSA',
      classes: 'bg-slate-700/50 text-slate-300 border-slate-600',
    };
  }
  return {
    label: 'IN PROGRAMMA',
    classes: 'bg-sky-500/20 text-sky-300 border-sky-500/40',
  };
}

export default function MatchesDashboardPage() {
  const [matches, setMatches] = useState<MatchListItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<MatchStatusFilter>('all');
  const [selectedTeamId, setSelectedTeamId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadMatches = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);

    try {
      const supabase = getSupabaseBrowserClient();
      const { data, error } = await supabase
        .from('matches')
        .select(`
          id,
          status,
          current_period,
          total_periods,
          home_score,
          away_score,
          created_at,
          home:teams!matches_home_team_id_fkey(id, name, short_name, cap_color, primary_hex),
          away:teams!matches_away_team_id_fkey(id, name, short_name, cap_color, primary_hex)
        `)
        .order('created_at', { ascending: false });

      if (error) {
        setErrorMsg(error.message);
        setLoading(false);
        return;
      }

      const normalized: MatchListItem[] = (data ?? []).map((row) => {
        const h = Array.isArray(row.home) ? row.home[0] : row.home;
        const a = Array.isArray(row.away) ? row.away[0] : row.away;
        return {
          id: row.id,
          status: row.status,
          current_period: row.current_period ?? 1,
          total_periods: row.total_periods ?? 4,
          home_score: row.home_score ?? 0,
          away_score: row.away_score ?? 0,
          created_at: row.created_at,
          home: (h as TeamSummary) ?? null,
          away: (a as TeamSummary) ?? null,
        };
      });

      setMatches(normalized);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Errore connessione Supabase.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMatches();
  }, [loadMatches]);

  useEffect(() => {
    let channel: ReturnType<ReturnType<typeof getSupabaseBrowserClient>['channel']> | null = null;
    try {
      const supabase = getSupabaseBrowserClient();
      channel = supabase
        .channel('public:matches:dashboard')
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'matches' },
          () => {
            void loadMatches();
          }
        )
        .subscribe();
    } catch {
      // ignora se env mancanti al primo avvio
    }

    return () => {
      if (channel) {
        try {
          const supabase = getSupabaseBrowserClient();
          void supabase.removeChannel(channel);
        } catch {
          // noop
        }
      }
    };
  }, [loadMatches]);

  const teamOptions = useMemo(() => {
    const map = new Map<string, TeamSummary>();
    for (const m of matches) {
      if (m.home) map.set(m.home.id, m.home);
      if (m.away) map.set(m.away.id, m.away);
    }
    return Array.from(map.values()).sort((a, b) =>
      a.name.localeCompare(b.name, 'it')
    );
  }, [matches]);

  const counts = useMemo(() => {
    let live = 0;
    let scheduled = 0;
    let finished = 0;
    for (const m of matches) {
      const b = classifyStatus(m.status);
      if (b === 'live') live += 1;
      else if (b === 'scheduled') scheduled += 1;
      else finished += 1;
    }
    return { all: matches.length, live, scheduled, finished };
  }, [matches]);

  const filteredMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return matches.filter((m) => {
      const bucket = classifyStatus(m.status);
      if (statusFilter !== 'all' && bucket !== statusFilter) {
        return false;
      }

      if (selectedTeamId !== 'all') {
        const matchesTeam =
          m.home?.id === selectedTeamId || m.away?.id === selectedTeamId;
        if (!matchesTeam) return false;
      }

      if (q) {
        const haystack = [
          m.home?.name,
          m.home?.short_name,
          m.away?.name,
          m.away?.short_name,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      return true;
    });
  }, [matches, statusFilter, selectedTeamId, searchQuery]);

  const handleCopyOverlayUrl = async (matchId: string) => {
    if (typeof window === 'undefined') return;
    const url = `${window.location.origin}/overlay/${matchId}`;
    await navigator.clipboard.writeText(url);
    setCopiedId(matchId);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const renderMatchCard = (m: MatchListItem) => {
    const badge = formatStatusBadge(m.status);
    const homeName = m.home?.name ?? 'Squadra Casa';
    const awayName = m.away?.name ?? 'Squadra Ospiti';
    const homeShort = m.home?.short_name ?? 'HOME';
    const awayShort = m.away?.short_name ?? 'AWAY';

    return (
      <article
        key={m.id}
        className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-slate-900 p-4 sm:p-5 shadow-lg transition hover:border-slate-700"
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-black uppercase tracking-wider ${badge.classes}`}
            >
              {classifyStatus(m.status) === 'live' && (
                <span className="h-2 w-2 rounded-full bg-rose-400 animate-pulse" />
              )}
              {badge.label}
            </span>

            <span className="font-mono text-xs font-bold text-slate-400">
              {classifyStatus(m.status) === 'scheduled'
                ? 'Inizio 1°T'
                : `${m.current_period}° / ${m.total_periods} Tempo`}
            </span>
          </div>

          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 rounded-xl border border-slate-800/90 bg-slate-950/80 px-3.5 py-3">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="h-3.5 w-3.5 shrink-0 rounded-full border border-slate-400"
                style={{ backgroundColor: m.home?.primary_hex ?? '#F8FAFC' }}
              />
              <div className="min-w-0">
                <div className="truncate text-sm font-extrabold text-white">
                  {homeName}
                </div>
                <div className="font-mono text-[10px] font-bold uppercase text-slate-400">
                  {homeShort}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 font-mono text-2xl font-black tabular-nums text-white">
              <span>{m.home_score}</span>
              <span className="text-slate-600">-</span>
              <span>{m.away_score}</span>
            </div>

            <div className="flex items-center justify-end gap-2 min-w-0 text-right">
              <div className="min-w-0">
                <div className="truncate text-sm font-extrabold text-white">
                  {awayName}
                </div>
                <div className="font-mono text-[10px] font-bold uppercase text-slate-400">
                  {awayShort}
                </div>
              </div>
              <span
                className="h-3.5 w-3.5 shrink-0 rounded-full border border-slate-400"
                style={{ backgroundColor: m.away?.primary_hex ?? '#1D4ED8' }}
              />
            </div>
          </div>
        </div>

        <div className="mt-4 pt-3 border-t border-slate-800/80 flex flex-wrap items-center gap-2">
          <Link
            href={`/matches/${m.id}/controller`}
            className="flex-1 min-w-[110px] rounded-xl bg-sky-600 px-3 py-2 text-center text-xs font-black uppercase tracking-wide text-white transition hover:bg-sky-500"
          >
            Controller
          </Link>

          <Link
            href={`/overlay/${m.id}`}
            target="_blank"
            rel="noreferrer"
            className="flex-1 min-w-[100px] rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-center text-xs font-black uppercase tracking-wide text-amber-200 transition hover:bg-amber-500/25"
          >
            Overlay
          </Link>

          <Link
            href={`/matches/${m.id}/boxscore`}
            className="flex-1 min-w-[105px] rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-center text-xs font-bold uppercase tracking-wide text-slate-100 transition hover:bg-slate-700"
          >
            Tabellino
          </Link>

          <button
            type="button"
            onClick={() => void handleCopyOverlayUrl(m.id)}
            title="Copia URL Overlay per OBS"
            className="rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-[11px] font-bold text-slate-300 transition hover:border-slate-500 hover:text-white"
          >
            {copiedId === m.id ? 'Copiato' : 'URL OBS'}
          </button>
        </div>
      </article>
    );
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <span className="text-xs font-bold uppercase tracking-widest text-sky-400">
            Pallanuoto • Centro Regia &amp; Archivio
          </span>
          <h1 className="text-2xl sm:text-3xl font-black text-white">
            Partite Live, Programmate e Concluse
          </h1>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => void loadMatches()}
            className="rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2.5 text-xs font-bold text-slate-200 transition hover:bg-slate-800"
          >
            Aggiorna
          </button>
          <Link
            href="/matches/new"
            className="rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-black uppercase tracking-wide text-white shadow-md transition hover:bg-emerald-500"
          >
            + Nuova Partita
          </Link>
        </div>
      </header>

      <section className="flex flex-col gap-3 rounded-2xl border border-slate-800 bg-slate-900 p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-2">
          {(
            [
              ['all', `Tutte (${counts.all})`],
              ['live', `Live (${counts.live})`],
              ['scheduled', `Programmate (${counts.scheduled})`],
              ['finished', `Concluse (${counts.finished})`],
            ] as [MatchStatusFilter, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setStatusFilter(key)}
              className={`rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                statusFilter === key
                  ? 'bg-sky-600 text-white'
                  : 'bg-slate-950 text-slate-300 border border-slate-800 hover:border-slate-700'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-col gap-2.5 sm:flex-row">
          <select
            value={selectedTeamId}
            onChange={(e) => setSelectedTeamId(e.target.value)}
            aria-label="Filtra per squadra"
            className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-semibold text-white focus:border-sky-500 focus:outline-hidden"
          >
            <option value="all">Tutte le squadre</option>
            {teamOptions.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.short_name})
              </option>
            ))}
          </select>

          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cerca squadra o sigla..."
            className="rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-xs text-white placeholder:text-slate-500 focus:border-sky-500 focus:outline-hidden sm:w-56"
          />
        </div>
      </section>

      {errorMsg && (
        <div className="rounded-xl border border-rose-500/50 bg-rose-950/50 px-4 py-3 text-sm font-semibold text-rose-200">
          {errorMsg}
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="h-44 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/60"
            />
          ))}
        </div>
      ) : filteredMatches.length === 0 ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900 p-10 text-center space-y-3">
          <p className="text-sm font-semibold text-slate-300">
            Nessuna partita presente o corrispondente ai filtri.
          </p>
          <Link
            href="/matches/new"
            className="inline-block rounded-xl bg-sky-600 px-4 py-2 text-xs font-bold text-white hover:bg-sky-500"
          >
            Crea una nuova partita
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filteredMatches.map(renderMatchCard)}
        </div>
      )}
    </div>
  );
}
