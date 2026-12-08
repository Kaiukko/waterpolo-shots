'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import {
  computeRemainingMs,
  WaterPoloLiveState,
} from '@/lib/waterpolo/waterPoloTypes';
import {
  buildYouTubeChapters,
  MatchEventRecord,
} from '@/lib/waterpolo/youtubeChapters';
import {
  buildFullMatchExportPayload,
  exportMatchToCsvBundle,
  exportMatchToJson,
  triggerBrowserDownload,
} from '@/lib/waterpolo/boxscoreExport';

interface PlayerRow {
  id: string;
  team_id: string;
  cap_number: number;
  full_name: string;
  is_goalkeeper: boolean;
}

interface TeamRow {
  id: string;
  name: string;
  short_name: string;
  cap_color: string;
  primary_hex: string;
}

interface PlayerBoxStats {
  capNumber: number;
  fullName: string;
  isGoalkeeper: boolean;
  goals: number;
  penaltyGoals: number;
  powerplayGoals: number;
  exclusions: number;
  hasBrutality: boolean;
  fouledOut: boolean;
}

function formatGameClock(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

function formatEventDescription(
  ev: MatchEventRecord,
  homeShort: string,
  awayShort: string,
  homeId: string,
  awayId: string
): { badge: string; badgeClass: string; text: string } {
  const meta = (ev.meta ?? {}) as Record<string, unknown>;
  const side =
    meta.side === 'home' || ev.team_id === homeId
      ? 'home'
      : meta.side === 'away' || ev.team_id === awayId
        ? 'away'
        : null;
  const teamTag =
    side === 'home' ? homeShort : side === 'away' ? awayShort : 'GARA';
  const cap = typeof meta.capNumber === 'number' ? `#${meta.capNumber}` : '';
  const name = typeof meta.playerName === 'string' ? meta.playerName : '';
  const who = [cap, name].filter(Boolean).join(' ');

  switch (ev.event_type) {
    case 'goal':
    case 'penalty_goal': {
      const sit =
        ev.goal_situation === 'powerplay'
          ? ' (Uomo in più)'
          : ev.goal_situation === 'penalty'
            ? ' (Rigore)'
            : ev.goal_situation === 'counter'
              ? ' (Controfuga)'
              : '';
      return {
        badge: 'GOL',
        badgeClass: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
        text: `${teamTag}${who ? ` • ${who}` : ''}${sit}`,
      };
    }
    case 'exclusion_20s': {
      const fouls =
        typeof meta.foulCount === 'number' ? ` (${meta.foulCount}/3 falli)` : '';
      return {
        badge: '20s',
        badgeClass: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
        text: `Espulsione ${teamTag} ${who}${fouls}`,
      };
    }
    case 'brutality':
      return {
        badge: 'BRUT',
        badgeClass: 'bg-red-600/30 text-red-200 border-red-500',
        text: `Brutalità ${teamTag} ${who}`,
      };
    case 'timeout':
      return {
        badge: 'TO',
        badgeClass: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
        text: `Timeout ${teamTag}`,
      };
    case 'period_end':
      return {
        badge: 'FINE',
        badgeClass: 'bg-sky-500/20 text-sky-300 border-sky-500/40',
        text: `Fine ${ev.period}° Tempo`,
      };
    case 'highlight_mark':
    default: {
      const label =
        typeof meta.label === 'string' && meta.label.trim()
          ? meta.label.trim()
          : 'Highlight';
      return {
        badge: 'CLIP',
        badgeClass: 'bg-indigo-500/20 text-indigo-300 border-indigo-500/40',
        text: `${label}${side ? ` • ${teamTag}` : ''}`,
      };
    }
  }
}

export default function WaterPoloBoxScorePage() {
  const params = useParams<{ matchId: string }>();
  const matchId = params?.matchId ?? '';

  const [homeTeam, setHomeTeam] = useState<TeamRow | null>(null);
  const [awayTeam, setAwayTeam] = useState<TeamRow | null>(null);
  const [players, setPlayers] = useState<PlayerRow[]>([]);
  const [events, setEvents] = useState<MatchEventRecord[]>([]);
  const [liveState, setLiveState] = useState<WaterPoloLiveState | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [copiedYt, setCopiedYt] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 250);
    return () => clearInterval(id);
  }, []);

  const fetchInitialData = useCallback(async () => {
    if (!matchId) return;
    setLoading(true);

    try {
      const supabase = getSupabaseBrowserClient();
      const { data: matchData } = await supabase
        .from('matches')
        .select(`
          id,
          status,
          current_period,
          home_score,
          away_score,
          home_timeouts_used,
          away_timeouts_used,
          max_timeouts,
          total_periods,
          period_duration_sec,
          shot_clock_full_sec,
          shot_clock_reset_sec,
          exclusion_duration_sec,
          game_clock_remaining_ms,
          game_clock_running,
          game_clock_started_at,
          shot_clock_remaining_ms,
          shot_clock_running,
          shot_clock_started_at,
          overlay_config,
          home:teams!matches_home_team_id_fkey(id, name, short_name, cap_color, primary_hex),
          away:teams!matches_away_team_id_fkey(id, name, short_name, cap_color, primary_hex)
        `)
        .eq('id', matchId)
        .single();

      if (!matchData) {
        setLoading(false);
        return;
      }

      const hTeam = (Array.isArray(matchData.home)
        ? matchData.home[0]
        : matchData.home) as TeamRow;
      const aTeam = (Array.isArray(matchData.away)
        ? matchData.away[0]
        : matchData.away) as TeamRow;

      setHomeTeam(hTeam);
      setAwayTeam(aTeam);

      const cfg = (matchData.overlay_config ?? {}) as Record<string, unknown>;
      setLiveState({
        matchId: matchData.id,
        revision: typeof cfg.revision === 'number' ? cfg.revision : 0,
        status: matchData.status,
        period: matchData.current_period,
        rules: {
          totalPeriods: matchData.total_periods ?? 4,
          periodDurationMs: (matchData.period_duration_sec ?? 480) * 1000,
          shotClockFullMs: (matchData.shot_clock_full_sec ?? 28) * 1000,
          shotClockResetMs: (matchData.shot_clock_reset_sec ?? 18) * 1000,
          exclusionDurationMs: (matchData.exclusion_duration_sec ?? 20) * 1000,
          maxFoulsPerPlayer: 3,
          timeoutDurationMs: 60_000,
        },
        home: {
          id: hTeam.id,
          name: hTeam.name,
          shortName: hTeam.short_name,
          capColor: hTeam.cap_color,
          primaryHex: hTeam.primary_hex,
          score: matchData.home_score ?? 0,
          timeoutsUsed: matchData.home_timeouts_used ?? 0,
          maxTimeouts: matchData.max_timeouts ?? 2,
        },
        away: {
          id: aTeam.id,
          name: aTeam.name,
          shortName: aTeam.short_name,
          capColor: aTeam.cap_color,
          primaryHex: aTeam.primary_hex,
          score: matchData.away_score ?? 0,
          timeoutsUsed: matchData.away_timeouts_used ?? 0,
          maxTimeouts: matchData.max_timeouts ?? 2,
        },
        gameClock: {
          remainingMs: matchData.game_clock_remaining_ms ?? 480_000,
          isRunning: Boolean(matchData.game_clock_running),
          startedAtEpochMs: matchData.game_clock_started_at
            ? new Date(matchData.game_clock_started_at).getTime()
            : null,
        },
        shotClock: {
          remainingMs: matchData.shot_clock_remaining_ms ?? 28_000,
          isRunning: Boolean(matchData.shot_clock_running),
          startedAtEpochMs: matchData.shot_clock_started_at
            ? new Date(matchData.shot_clock_started_at).getTime()
            : null,
        },
        timeoutClock: null,
        activeExclusions: Array.isArray(cfg.activeExclusions)
          ? (cfg.activeExclusions as WaterPoloLiveState['activeExclusions'])
          : [],
        playerFouls:
          cfg.playerFouls && typeof cfg.playerFouls === 'object'
            ? (cfg.playerFouls as Record<string, number>)
            : {},
        activeBanner: null,
        lastEventAtEpochMs: null,
      });

      const [{ data: rosterRows }, { data: eventRows }] = await Promise.all([
        supabase
          .from('players')
          .select('id, team_id, cap_number, full_name, is_goalkeeper')
          .in('team_id', [hTeam.id, aTeam.id])
          .order('cap_number', { ascending: true }),
        supabase
          .from('match_events')
          .select('*')
          .eq('match_id', matchId)
          .order('created_at', { ascending: true }),
      ]);

      setPlayers((rosterRows as PlayerRow[]) ?? []);
      setEvents((eventRows as MatchEventRecord[]) ?? []);
    } finally {
      setLoading(false);
    }
  }, [matchId]);

  useEffect(() => {
    void fetchInitialData();
  }, [fetchInitialData]);

  useEffect(() => {
    if (!matchId) return;
    const supabase = getSupabaseBrowserClient();

    const liveChannel = supabase
      .channel(`match:${matchId}:live`, {
        config: { broadcast: { ack: false } },
      })
      .on('broadcast', { event: 'state_update' }, (payload) => {
        const incoming = payload.payload as WaterPoloLiveState;
        if (!incoming) return;
        setLiveState((prev) =>
          !prev || incoming.revision >= prev.revision ? incoming : prev
        );
      })
      .subscribe();

    const eventsChannel = supabase
      .channel(`match:${matchId}:events_db`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'match_events',
          filter: `match_id=eq.${matchId}`,
        },
        (payload) => {
          const inserted = payload.new as MatchEventRecord;
          setEvents((prev) => {
            if (inserted.id && prev.some((e) => e.id === inserted.id)) {
              return prev;
            }
            return [...prev, inserted];
          });
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(liveChannel);
      void supabase.removeChannel(eventsChannel);
    };
  }, [matchId]);

  const periodPartials = useMemo(() => {
    if (!homeTeam || !awayTeam || !liveState) return [];
    const total = liveState.rules.totalPeriods;
    return Array.from({ length: total }, (_, idx) => {
      const periodNum = idx + 1;
      let h = 0;
      let a = 0;
      for (const ev of events) {
        if (ev.period !== periodNum) continue;
        if (ev.event_type !== 'goal' && ev.event_type !== 'penalty_goal') continue;
        const meta = (ev.meta ?? {}) as Record<string, unknown>;
        if (meta.side === 'home' || ev.team_id === homeTeam.id) h += 1;
        else if (meta.side === 'away' || ev.team_id === awayTeam.id) a += 1;
      }
      return { period: periodNum, home: h, away: a };
    });
  }, [events, homeTeam, awayTeam, liveState]);

  const buildTeamStats = useCallback(
    (team: TeamRow | null, side: 'home' | 'away'): PlayerBoxStats[] => {
      if (!team) return [];
      const map = new Map<number, PlayerBoxStats>();

      for (const p of players.filter((pl) => pl.team_id === team.id)) {
        map.set(p.cap_number, {
          capNumber: p.cap_number,
          fullName: p.full_name,
          isGoalkeeper: p.is_goalkeeper,
          goals: 0,
          penaltyGoals: 0,
          powerplayGoals: 0,
          exclusions: 0,
          hasBrutality: false,
          fouledOut: false,
        });
      }

      for (const ev of events) {
        const meta = (ev.meta ?? {}) as Record<string, unknown>;
        const belongsToTeam = ev.team_id === team.id || meta.side === side;
        if (!belongsToTeam) continue;

        const cap = typeof meta.capNumber === 'number' ? meta.capNumber : null;
        if (cap === null) continue;

        if (!map.has(cap)) {
          map.set(cap, {
            capNumber: cap,
            fullName:
              typeof meta.playerName === 'string' && meta.playerName
                ? meta.playerName
                : `Giocatore #${cap}`,
            isGoalkeeper: cap === 1 || cap === 13,
            goals: 0,
            penaltyGoals: 0,
            powerplayGoals: 0,
            exclusions: 0,
            hasBrutality: false,
            fouledOut: false,
          });
        }

        const entry = map.get(cap)!;
        if (ev.event_type === 'goal' || ev.event_type === 'penalty_goal') {
          entry.goals += 1;
          if (ev.event_type === 'penalty_goal' || ev.goal_situation === 'penalty') {
            entry.penaltyGoals += 1;
          }
          if (ev.goal_situation === 'powerplay') {
            entry.powerplayGoals += 1;
          }
        } else if (ev.event_type === 'exclusion_20s') {
          entry.exclusions += 1;
          if (entry.exclusions >= 3) entry.fouledOut = true;
        } else if (ev.event_type === 'brutality') {
          entry.hasBrutality = true;
          entry.fouledOut = true;
        }
      }

      return Array.from(map.values()).sort((a, b) => a.capNumber - b.capNumber);
    },
    [players, events]
  );

  const homeStats = useMemo(
    () => buildTeamStats(homeTeam, 'home'),
    [buildTeamStats, homeTeam]
  );
  const awayStats = useMemo(
    () => buildTeamStats(awayTeam, 'away'),
    [buildTeamStats, awayTeam]
  );

  const handleCopyYouTubeChapters = async () => {
    if (!homeTeam || !awayTeam) return;
    const { descriptionText } = buildYouTubeChapters(events, {
      homeTeam: { id: homeTeam.id, shortName: homeTeam.short_name },
      awayTeam: { id: awayTeam.id, shortName: awayTeam.short_name },
    });
    await navigator.clipboard.writeText(descriptionText);
    setCopiedYt(true);
    setTimeout(() => setCopiedYt(false), 2000);
  };

  const handleExport = (kind: 'json' | 'csv') => {
    if (!homeTeam || !awayTeam || !liveState) return;
    const payload = buildFullMatchExportPayload({
      summary: {
        matchId,
        status: liveState.status,
        currentPeriod: liveState.period,
        totalPeriods: liveState.rules.totalPeriods,
        homeTeam: { id: homeTeam.id, name: homeTeam.name, shortName: homeTeam.short_name },
        awayTeam: { id: awayTeam.id, name: awayTeam.name, shortName: awayTeam.short_name },
        homeScore: liveState.home.score,
        awayScore: liveState.away.score,
      },
      players: players.map((p) => ({
        id: p.id,
        teamId: p.team_id,
        capNumber: p.cap_number,
        fullName: p.full_name,
        isGoalkeeper: p.is_goalkeeper,
      })),
      events,
    });

    if (kind === 'json') {
      triggerBrowserDownload(
        exportMatchToJson(payload),
        `tabellino_${homeTeam.short_name}_${awayTeam.short_name}.json`,
        'application/json'
      );
    } else {
      const { playersCsv, eventsCsv } = exportMatchToCsvBundle(payload);
      triggerBrowserDownload(
        playersCsv,
        `giocatori_${homeTeam.short_name}_${awayTeam.short_name}.csv`,
        'text/csv'
      );
      triggerBrowserDownload(
        eventsCsv,
        `eventi_${homeTeam.short_name}_${awayTeam.short_name}.csv`,
        'text/csv'
      );
    }
  };

  if (loading || !liveState || !homeTeam || !awayTeam) {
    return (
      <div className="mx-auto max-w-6xl p-6 text-slate-300">
        Caricamento tabellino partita…
      </div>
    );
  }

  const gameClockMs = computeRemainingMs(liveState.gameClock, nowMs);

  const renderRosterTable = (team: TeamRow, rows: PlayerBoxStats[]) => (
    <section className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900">
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <span
            className="h-4 w-4 rounded-full border border-slate-400"
            style={{ backgroundColor: team.primary_hex }}
          />
          <h2 className="text-base font-black uppercase text-white">
            {team.name}
          </h2>
        </div>
        <span className="text-xs font-semibold text-slate-400">
          {rows.reduce((acc, r) => acc + r.goals, 0)} Gol tot.
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-950/70 text-[11px] font-bold uppercase tracking-wider text-slate-400">
            <tr>
              <th className="px-3 py-2.5 w-12">#</th>
              <th className="px-3 py-2.5">Giocatore</th>
              <th className="px-3 py-2.5 text-center">Gol</th>
              <th className="px-3 py-2.5 text-center">+ / Rig</th>
              <th className="px-3 py-2.5 text-center">Falli (3)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/80">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-xs text-slate-500">
                  Nessun giocatore registrato in distinta.
                </td>
              </tr>
            ) : (
              rows.map((p) => (
                <tr
                  key={p.capNumber}
                  className={p.fouledOut ? 'bg-rose-950/20 text-slate-400' : 'text-slate-100'}
                >
                  <td className="px-3 py-2 font-mono font-black text-sky-300">
                    {p.capNumber}
                  </td>
                  <td className="px-3 py-2 font-medium">
                    <span>{p.fullName}</span>
                    {p.isGoalkeeper && (
                      <span className="ml-2 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                        GK
                      </span>
                    )}
                    {p.fouledOut && (
                      <span className="ml-2 rounded bg-rose-600/30 px-1.5 py-0.5 text-[10px] font-bold uppercase text-rose-200">
                        {p.hasBrutality ? 'Brutalità' : '3 Falli'}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-center font-mono text-base font-black text-white">
                    {p.goals > 0 ? p.goals : '—'}
                  </td>
                  <td className="px-3 py-2 text-center font-mono text-xs text-slate-400">
                    {p.powerplayGoals > 0 || p.penaltyGoals > 0
                      ? `${p.powerplayGoals}+ / ${p.penaltyGoals}R`
                      : '—'}
                  </td>
                  <td className="px-3 py-2 text-center">
                    <div className="inline-flex items-center gap-1">
                      {[1, 2, 3].map((dot) => (
                        <span
                          key={dot}
                          className={`h-2.5 w-2.5 rounded-full ${
                            p.exclusions >= dot
                              ? dot === 3
                                ? 'bg-rose-500'
                                : 'bg-amber-400'
                              : 'bg-slate-700'
                          }`}
                        />
                      ))}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
      <header className="rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="rounded-lg bg-sky-500/20 border border-sky-400/40 px-2.5 py-1 text-xs font-black uppercase text-sky-300">
              {liveState.period}° Tempo
            </span>
            <span className="font-mono text-sm font-bold text-emerald-400">
              {formatGameClock(gameClockMs)}
            </span>
            <span className="rounded-md bg-slate-800 px-2 py-0.5 text-[11px] font-bold uppercase text-slate-300">
              {liveState.status}
            </span>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleCopyYouTubeChapters}
              className="rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-bold text-slate-200 transition hover:bg-slate-700"
            >
              {copiedYt ? 'Timestamp copiati!' : 'Timestamp YouTube'}
            </button>
            <button
              type="button"
              onClick={() => handleExport('csv')}
              className="rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-bold text-slate-200 transition hover:bg-slate-700"
            >
              Esporta CSV
            </button>
            <button
              type="button"
              onClick={() => handleExport('json')}
              className="rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-bold text-slate-200 transition hover:bg-slate-700"
            >
              Esporta JSON
            </button>
          </div>
        </div>

        <div className="grid grid-cols-3 items-center gap-2 text-center">
          <div className="flex flex-col items-center gap-1.5">
            <span
              className="h-5 w-5 rounded-full border border-slate-400"
              style={{ backgroundColor: homeTeam.primary_hex }}
            />
            <div className="text-base sm:text-xl font-black text-white">
              {homeTeam.name}
            </div>
          </div>

          <div className="flex items-center justify-center gap-3">
            <span className="font-mono text-4xl sm:text-6xl font-black tabular-nums text-white">
              {liveState.home.score}
            </span>
            <span className="text-2xl font-bold text-slate-500">-</span>
            <span className="font-mono text-4xl sm:text-6xl font-black tabular-nums text-white">
              {liveState.away.score}
            </span>
          </div>

          <div className="flex flex-col items-center gap-1.5">
            <span
              className="h-5 w-5 rounded-full border border-slate-400"
              style={{ backgroundColor: awayTeam.primary_hex }}
            />
            <div className="text-base sm:text-xl font-black text-white">
              {awayTeam.name}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          {periodPartials.map((p) => (
            <div
              key={p.period}
              className="rounded-lg border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs font-mono"
            >
              <span className="text-slate-400 mr-1.5">{p.period}°T:</span>
              <span className="font-bold text-white">
                {p.home}-{p.away}
              </span>
            </div>
          ))}
        </div>
      </header>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {renderRosterTable(homeTeam, homeStats)}
        {renderRosterTable(awayTeam, awayStats)}
      </div>

      <section className="rounded-2xl border border-slate-800 bg-slate-900 p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-black uppercase tracking-wide text-white">
            Cronologia Eventi ({events.length})
          </h2>
          <span className="text-xs text-slate-400">Aggiornamento in tempo reale</span>
        </div>

        {events.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-500">
            Nessun evento registrato finora.
          </p>
        ) : (
          <ul className="divide-y divide-slate-800/80">
            {[...events].reverse().map((ev, idx) => {
              const info = formatEventDescription(
                ev,
                homeTeam.short_name,
                awayTeam.short_name,
                homeTeam.id,
                awayTeam.id
              );
              return (
                <li
                  key={ev.id ?? `${ev.period}-${ev.game_clock_remaining_ms}-${idx}`}
                  className="flex items-center justify-between gap-3 py-2.5 text-sm"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`shrink-0 rounded-md border px-2 py-0.5 text-[10px] font-black uppercase ${info.badgeClass}`}
                    >
                      {info.badge}
                    </span>
                    <span className="truncate font-medium text-slate-100">
                      {info.text}
                    </span>
                  </div>

                  <span className="shrink-0 font-mono text-xs text-slate-400">
                    {ev.period}°T • {formatGameClock(ev.game_clock_remaining_ms)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
