'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import {
  computeRemainingMs,
  WaterPoloLiveState,
} from '@/lib/waterpolo/waterPoloTypes';

function formatGameClock(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

function formatShotClock(ms: number): string {
  if (ms <= 0) return '0.0';
  if (ms < 10_000) {
    return (ms / 1000).toFixed(1);
  }
  return String(Math.ceil(ms / 1000));
}

export default function WaterPoloOverlayPage() {
  const params = useParams<{ matchId: string }>();
  const matchId = params?.matchId ?? '';

  const [liveState, setLiveState] = useState<WaterPoloLiveState | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const prevHtmlBg = document.documentElement.style.background;
    const prevBodyBg = document.body.style.background;

    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';

    return () => {
      document.documentElement.style.background = prevHtmlBg;
      document.body.style.background = prevBodyBg;
    };
  }, []);

  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 100);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!matchId) return;

    let active = true;
    const supabase = getSupabaseBrowserClient();

    async function loadInitialMatch() {
      const { data, error } = await supabase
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

      if (!active || error || !data) return;

      const homeTeam = Array.isArray(data.home) ? data.home[0] : data.home;
      const awayTeam = Array.isArray(data.away) ? data.away[0] : data.away;
      const cfg = (data.overlay_config ?? {}) as Record<string, unknown>;

      const reconstructed: WaterPoloLiveState = {
        matchId: data.id,
        revision: typeof cfg.revision === 'number' ? cfg.revision : 0,
        status: data.status,
        period: data.current_period,
        rules: {
          totalPeriods: data.total_periods ?? 4,
          periodDurationMs: (data.period_duration_sec ?? 480) * 1000,
          shotClockFullMs: (data.shot_clock_full_sec ?? 28) * 1000,
          shotClockResetMs: (data.shot_clock_reset_sec ?? 18) * 1000,
          exclusionDurationMs: (data.exclusion_duration_sec ?? 20) * 1000,
          maxFoulsPerPlayer: 3,
          timeoutDurationMs: 60_000,
        },
        home: {
          id: homeTeam?.id ?? 'home',
          name: homeTeam?.name ?? 'Casa',
          shortName: homeTeam?.short_name ?? 'HOME',
          capColor: homeTeam?.cap_color ?? 'white',
          primaryHex: homeTeam?.primary_hex ?? '#F8FAFC',
          score: data.home_score ?? 0,
          timeoutsUsed: data.home_timeouts_used ?? 0,
          maxTimeouts: data.max_timeouts ?? 2,
        },
        away: {
          id: awayTeam?.id ?? 'away',
          name: awayTeam?.name ?? 'Ospiti',
          shortName: awayTeam?.short_name ?? 'AWAY',
          capColor: awayTeam?.cap_color ?? 'blue',
          primaryHex: awayTeam?.primary_hex ?? '#1D4ED8',
          score: data.away_score ?? 0,
          timeoutsUsed: data.away_timeouts_used ?? 0,
          maxTimeouts: data.max_timeouts ?? 2,
        },
        gameClock: {
          remainingMs: data.game_clock_remaining_ms ?? 480_000,
          isRunning: Boolean(data.game_clock_running),
          startedAtEpochMs: data.game_clock_started_at
            ? new Date(data.game_clock_started_at).getTime()
            : null,
        },
        shotClock: {
          remainingMs: data.shot_clock_remaining_ms ?? 28_000,
          isRunning: Boolean(data.shot_clock_running),
          startedAtEpochMs: data.shot_clock_started_at
            ? new Date(data.shot_clock_started_at).getTime()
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
        activeBanner:
          cfg.activeBanner && typeof cfg.activeBanner === 'object'
            ? (cfg.activeBanner as WaterPoloLiveState['activeBanner'])
            : null,
        lastEventAtEpochMs: null,
      };

      setLiveState((prev) =>
        !prev || reconstructed.revision >= prev.revision ? reconstructed : prev
      );
    }

    void loadInitialMatch();

    const channel = supabase
      .channel(`match:${matchId}:live`, {
        config: { broadcast: { ack: false } },
      })
      .on('broadcast', { event: 'state_update' }, (payload) => {
        const incoming = payload.payload as WaterPoloLiveState;
        if (!active || !incoming) return;
        setLiveState((prev) =>
          !prev || incoming.revision >= prev.revision ? incoming : prev
        );
      })
      .subscribe();

    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [matchId]);

  const gameClockMs = useMemo(
    () => (liveState ? computeRemainingMs(liveState.gameClock, nowMs) : 0),
    [liveState, nowMs]
  );

  const shotClockMs = useMemo(
    () => (liveState ? computeRemainingMs(liveState.shotClock, nowMs) : 0),
    [liveState, nowMs]
  );

  const visibleExclusions = useMemo(() => {
    if (!liveState) return [];
    return liveState.activeExclusions
      .map((exc) => ({
        ...exc,
        remainingMs: computeRemainingMs(exc.clock, nowMs),
      }))
      .filter((exc) => exc.remainingMs > 0);
  }, [liveState, nowMs]);

  const activeBanner = useMemo(() => {
    if (!liveState?.activeBanner) return null;
    if (nowMs >= liveState.activeBanner.expiresAtEpochMs) return null;
    return liveState.activeBanner;
  }, [liveState, nowMs]);

  if (!liveState) {
    return <div className="h-screen w-screen bg-transparent" />;
  }

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-transparent p-6 font-sans text-white select-none">
      <div className="flex flex-col items-start gap-2.5">
        <div className="flex items-center overflow-hidden rounded-xl border border-white/15 bg-slate-950/90 shadow-2xl">
          <div className="flex items-center gap-2 bg-sky-600 px-3.5 py-2.5">
            <span className="text-xs font-black uppercase tracking-wider text-sky-100">
              P{liveState.period}
            </span>
          </div>

          <div className="flex items-center gap-2.5 border-r border-white/10 px-3.5 py-2">
            <span
              className="h-4 w-4 shrink-0 rounded-full border border-white/50"
              style={{ backgroundColor: liveState.home.primaryHex }}
            />
            <span className="text-sm font-extrabold tracking-wide uppercase">
              {liveState.home.shortName}
            </span>
            <span className="ml-1 rounded-md bg-white/10 px-2.5 py-0.5 font-mono text-xl font-black tabular-nums">
              {liveState.home.score}
            </span>
          </div>

          <div className="flex items-center gap-2.5 border-r border-white/10 px-3.5 py-2">
            <span
              className="h-4 w-4 shrink-0 rounded-full border border-white/50"
              style={{ backgroundColor: liveState.away.primaryHex }}
            />
            <span className="text-sm font-extrabold tracking-wide uppercase">
              {liveState.away.shortName}
            </span>
            <span className="ml-1 rounded-md bg-white/10 px-2.5 py-0.5 font-mono text-xl font-black tabular-nums">
              {liveState.away.score}
            </span>
          </div>

          <div
            className={`px-4 py-2 font-mono text-xl font-black tabular-nums ${
              liveState.gameClock.isRunning ? 'text-emerald-400' : 'text-amber-300'
            }`}
          >
            {formatGameClock(gameClockMs)}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 rounded-lg border border-white/15 bg-slate-900/90 px-3 py-1.5 shadow-lg">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
              Possesso
            </span>
            <span
              className={`font-mono text-lg font-black tabular-nums ${
                shotClockMs <= 5_000 ? 'text-rose-400' : 'text-amber-300'
              }`}
            >
              {formatShotClock(shotClockMs)}
            </span>
          </div>

          {visibleExclusions.map((exc) => {
            const teamTag =
              exc.side === 'home'
                ? liveState.home.shortName
                : liveState.away.shortName;
            return (
              <div
                key={exc.id}
                className="flex items-center gap-2 rounded-lg border border-rose-400/40 bg-rose-700/90 px-3 py-1.5 shadow-lg"
              >
                <span className="text-xs font-black uppercase">
                  {teamTag} #{exc.capNumber}
                </span>
                <span className="font-mono text-sm font-black tabular-nums text-rose-100">
                  {(exc.remainingMs / 1000).toFixed(1)}s
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {activeBanner && (
        <div className="absolute bottom-6 left-6 max-w-xl rounded-xl border-l-4 border-sky-400 bg-slate-950/92 px-5 py-3.5 shadow-2xl">
          <div className="text-lg font-black uppercase tracking-wide text-white">
            {activeBanner.title}
          </div>
          {activeBanner.subtitle && (
            <div className="mt-0.5 text-xs font-semibold uppercase tracking-wider text-sky-300">
              {activeBanner.subtitle}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
