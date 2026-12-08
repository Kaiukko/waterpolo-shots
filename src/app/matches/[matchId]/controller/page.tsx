'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import {
  computeRemainingMs,
  pauseClock,
  startClock,
  WaterPoloLiveState,
} from '@/lib/waterpolo/waterPoloTypes';
import { GoalSituation } from '@/lib/waterpolo/youtubeChapters';

interface RosterPlayer {
  id: string;
  team_id: string;
  cap_number: number;
  full_name: string;
  is_goalkeeper: boolean;
}

function formatGameClock(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

function formatShotClock(ms: number): string {
  if (ms <= 0) return '0.0';
  if (ms < 10_000) return (ms / 1000).toFixed(1);
  return String(Math.ceil(ms / 1000));
}

export default function MatchControllerPage() {
  const params = useParams<{ matchId: string }>();
  const matchId = params?.matchId ?? '';

  const [state, setState] = useState<WaterPoloLiveState | null>(null);
  const [history, setHistory] = useState<WaterPoloLiveState[]>([]);
  const [players, setPlayers] = useState<RosterPlayer[]>([]);
  const [selectedSide, setSelectedSide] = useState<'home' | 'away'>('home');
  const [selectedCap, setSelectedCap] = useState<number>(8);
  const [goalSituation, setGoalSituation] = useState<GoalSituation>('even');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [streamStartedAtMs, setStreamStartedAtMs] = useState<number | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const channelRef = useRef<ReturnType<ReturnType<typeof getSupabaseBrowserClient>['channel']> | null>(null);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 100);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!matchId) return;

    async function load() {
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

        const hTeam = Array.isArray(matchData.home) ? matchData.home[0] : matchData.home;
        const aTeam = Array.isArray(matchData.away) ? matchData.away[0] : matchData.away;
        const cfg = (matchData.overlay_config ?? {}) as Record<string, unknown>;

        const initialState: WaterPoloLiveState = {
          matchId: matchData.id,
          revision: typeof cfg.revision === 'number' ? cfg.revision : 1,
          status: matchData.status,
          period: matchData.current_period ?? 1,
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
        };

        setState(initialState);

        const { data: rosterData } = await supabase
          .from('players')
          .select('id, team_id, cap_number, full_name, is_goalkeeper')
          .in('team_id', [hTeam.id, aTeam.id])
          .order('cap_number', { ascending: true });

        setPlayers((rosterData as RosterPlayer[]) ?? []);

        const channel = supabase.channel(`match:${matchId}:live`, {
          config: { broadcast: { ack: false } },
        });
        channel.subscribe();
        channelRef.current = channel;
      } finally {
        setLoading(false);
      }
    }

    void load();

    return () => {
      if (channelRef.current) {
        try {
          const supabase = getSupabaseBrowserClient();
          void supabase.removeChannel(channelRef.current);
        } catch {
          // noop
        }
      }
    };
  }, [matchId]);

  const broadcastAndPersist = useCallback(
    async (
      nextState: WaterPoloLiveState,
      eventRecord?: {
        teamId: string | null;
        playerId: string | null;
        eventType: string;
        goalSituation?: GoalSituation | null;
        meta?: Record<string, unknown>;
      }
    ) => {
      setState(nextState);

      if (channelRef.current) {
        void channelRef.current.send({
          type: 'broadcast',
          event: 'state_update',
          payload: nextState,
        });
      }

      try {
        const supabase = getSupabaseBrowserClient();
        await supabase
          .from('matches')
          .update({
            status: nextState.status,
            current_period: nextState.period,
            home_score: nextState.home.score,
            away_score: nextState.away.score,
            home_timeouts_used: nextState.home.timeoutsUsed,
            away_timeouts_used: nextState.away.timeoutsUsed,
            game_clock_remaining_ms: nextState.gameClock.remainingMs,
            game_clock_running: nextState.gameClock.isRunning,
            game_clock_started_at: nextState.gameClock.startedAtEpochMs
              ? new Date(nextState.gameClock.startedAtEpochMs).toISOString()
              : null,
            shot_clock_remaining_ms: nextState.shotClock.remainingMs,
            shot_clock_running: nextState.shotClock.isRunning,
            shot_clock_started_at: nextState.shotClock.startedAtEpochMs
              ? new Date(nextState.shotClock.startedAtEpochMs).toISOString()
              : null,
            overlay_config: {
              revision: nextState.revision,
              activeExclusions: nextState.activeExclusions,
              playerFouls: nextState.playerFouls,
              activeBanner: nextState.activeBanner,
            },
          })
          .eq('id', nextState.matchId);

        if (eventRecord) {
          const now = Date.now();
          const streamOffsetMs =
            streamStartedAtMs !== null ? Math.max(0, now - streamStartedAtMs) : null;

          await supabase.from('match_events').insert({
            match_id: nextState.matchId,
            team_id: eventRecord.teamId,
            player_id: eventRecord.playerId,
            period: nextState.period,
            game_clock_remaining_ms: computeRemainingMs(nextState.gameClock, now),
            stream_offset_ms: streamOffsetMs,
            event_type: eventRecord.eventType,
            goal_situation: eventRecord.goalSituation ?? null,
            meta: eventRecord.meta ?? {},
          });
        }
      } catch (err) {
        setStatusNotice(
          err instanceof Error ? err.message : 'Aggiornamento locale (controlla permessi DB).'
        );
      }
    },
    [streamStartedAtMs]
  );

  const commitTransition = useCallback(
    (
      updater: (prev: WaterPoloLiveState, now: number) => WaterPoloLiveState,
      eventRecord?: {
        teamId: string | null;
        playerId: string | null;
        eventType: string;
        goalSituation?: GoalSituation | null;
        meta?: Record<string, unknown>;
      }
    ) => {
      if (!state) return;
      const now = Date.now();
      setHistory((prevHist) => [...prevHist.slice(-19), state]);
      const updated = updater(state, now);
      const withRev: WaterPoloLiveState = {
        ...updated,
        revision: state.revision + 1,
        lastEventAtEpochMs: now,
      };
      void broadcastAndPersist(withRev, eventRecord);
    },
    [state, broadcastAndPersist]
  );

  const handleUndo = () => {
    if (history.length === 0) return;
    const previous = history[history.length - 1];
    setHistory((prev) => prev.slice(0, -1));
    void broadcastAndPersist({
      ...previous,
      revision: (state?.revision ?? previous.revision) + 1,
    });
  };

  const activeTeamPlayers = useMemo(() => {
    if (!state) return [];
    const targetTeamId = selectedSide === 'home' ? state.home.id : state.away.id;
    const rosterForTeam = players.filter((p) => p.team_id === targetTeamId);
    return Array.from({ length: 15 }, (_, idx) => {
      const cap = idx + 1;
      const found = rosterForTeam.find((p) => p.cap_number === cap);
      return {
        id: found?.id ?? null,
        capNumber: cap,
        fullName: found?.full_name ?? `Giocatore #${cap}`,
      };
    });
  }, [state, selectedSide, players]);

  if (loading || !state) {
    return (
      <div className="mx-auto max-w-5xl p-6 text-slate-300">
        Caricamento controller di gara…
      </div>
    );
  }

  const gameClockMs = computeRemainingMs(state.gameClock, nowMs);
  const shotClockMs = computeRemainingMs(state.shotClock, nowMs);

  const activeTeam = selectedSide === 'home' ? state.home : state.away;
  const selectedPlayer = activeTeamPlayers.find((p) => p.capNumber === selectedCap);

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
        <div>
          <span className="text-xs font-bold uppercase tracking-widest text-sky-400">
            Controller Segnapunti • Bordo Vasca
          </span>
          <h1 className="text-xl sm:text-2xl font-black text-white">
            {state.home.name} vs {state.away.name}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              setStreamStartedAtMs((prev) => (prev === null ? Date.now() : null))
            }
            className={`rounded-xl px-3 py-2 text-xs font-black uppercase ${
              streamStartedAtMs !== null
                ? 'bg-rose-600 text-white'
                : 'border border-slate-700 bg-slate-900 text-slate-200'
            }`}
          >
            {streamStartedAtMs !== null ? 'Sync Stream ON' : 'Avvia Timer Offset Clip'}
          </button>
          <Link
            href={`/overlay/${matchId}`}
            target="_blank"
            className="rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs font-bold text-amber-200"
          >
            Overlay
          </Link>
          <Link
            href={`/matches/${matchId}/boxscore`}
            className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-bold text-slate-200"
          >
            Tabellino
          </Link>
        </div>
      </div>

      {statusNotice && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-950/40 px-4 py-2 text-xs text-amber-200">
          {statusNotice}
        </div>
      )}

      {/* Tabellone e Cronometri */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900 p-4 sm:p-5 space-y-4">
        <div className="grid grid-cols-3 items-center gap-2 text-center">
          <div>
            <div className="text-xs font-bold uppercase text-slate-400">{state.home.shortName}</div>
            <div className="font-mono text-4xl sm:text-5xl font-black text-white">
              {state.home.score}
            </div>
          </div>

          <div className="space-y-1">
            <div className="inline-block rounded-lg bg-sky-600 px-2.5 py-0.5 text-xs font-black uppercase text-white">
              {state.period}° / {state.rules.totalPeriods} Tempo
            </div>
            <div
              className={`font-mono text-3xl sm:text-4xl font-black tabular-nums ${
                state.gameClock.isRunning ? 'text-emerald-400' : 'text-amber-300'
              }`}
            >
              {formatGameClock(gameClockMs)}
            </div>
            <div className="font-mono text-lg font-black text-amber-300">
              Possesso: {formatShotClock(shotClockMs)}s
            </div>
          </div>

          <div>
            <div className="text-xs font-bold uppercase text-slate-400">{state.away.shortName}</div>
            <div className="font-mono text-4xl sm:text-5xl font-black text-white">
              {state.away.score}
            </div>
          </div>
        </div>

        {/* Comandi Tempo & Shot Clock */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <button
            type="button"
            onClick={() =>
              commitTransition((prev, now) => {
                const nextRunning = !prev.gameClock.isRunning;
                return {
                  ...prev,
                  status: nextRunning ? 'live' : prev.status === 'scheduled' ? 'live' : prev.status,
                  gameClock: nextRunning
                    ? startClock(prev.gameClock, now)
                    : pauseClock(prev.gameClock, now),
                  shotClock: nextRunning
                    ? startClock(prev.shotClock, now)
                    : pauseClock(prev.shotClock, now),
                  activeExclusions: prev.activeExclusions.map((ex) => ({
                    ...ex,
                    clock: nextRunning ? startClock(ex.clock, now) : pauseClock(ex.clock, now),
                  })),
                };
              })
            }
            className={`min-h-[52px] rounded-xl px-4 py-3 text-sm font-black uppercase text-white ${
              state.gameClock.isRunning
                ? 'bg-rose-600 hover:bg-rose-500'
                : 'bg-emerald-600 hover:bg-emerald-500'
            }`}
          >
            {state.gameClock.isRunning ? 'Stop / Fischio' : 'Avvia Tempo'}
          </button>

          <button
            type="button"
            onClick={() =>
              commitTransition((prev, now) => ({
                ...prev,
                shotClock: {
                  remainingMs: prev.rules.shotClockFullMs,
                  isRunning: prev.gameClock.isRunning,
                  startedAtEpochMs: prev.gameClock.isRunning ? now : null,
                },
              }))
            }
            className="min-h-[52px] rounded-xl bg-amber-500 px-4 py-3 text-sm font-black uppercase text-slate-950 hover:bg-amber-400"
          >
            Reset {Math.round(state.rules.shotClockFullMs / 1000)}s
          </button>

          <button
            type="button"
            onClick={() =>
              commitTransition((prev, now) => ({
                ...prev,
                shotClock: {
                  remainingMs: prev.rules.shotClockResetMs,
                  isRunning: prev.gameClock.isRunning,
                  startedAtEpochMs: prev.gameClock.isRunning ? now : null,
                },
              }))
            }
            className="min-h-[52px] rounded-xl bg-sky-600 px-4 py-3 text-sm font-black uppercase text-white hover:bg-sky-500"
          >
            Reset {Math.round(state.rules.shotClockResetMs / 1000)}s
          </button>

          <button
            type="button"
            disabled={history.length === 0}
            onClick={handleUndo}
            className="min-h-[52px] rounded-xl border border-slate-700 bg-slate-800 px-4 py-3 text-sm font-bold uppercase text-slate-100 hover:bg-slate-700 disabled:opacity-40"
          >
            Annulla ({history.length})
          </button>
        </div>
      </section>

      {/* Selezione Squadra, Calottina e Azioni */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900 p-4 sm:p-5 space-y-4">
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => setSelectedSide('home')}
            className={`rounded-xl py-3 text-sm font-black uppercase ${
              selectedSide === 'home'
                ? 'bg-sky-600 text-white'
                : 'border border-slate-800 bg-slate-950 text-slate-400'
            }`}
          >
            Casa: {state.home.shortName}
          </button>
          <button
            type="button"
            onClick={() => setSelectedSide('away')}
            className={`rounded-xl py-3 text-sm font-black uppercase ${
              selectedSide === 'away'
                ? 'bg-sky-600 text-white'
                : 'border border-slate-800 bg-slate-950 text-slate-400'
            }`}
          >
            Ospiti: {state.away.shortName}
          </button>
        </div>

        {/* Griglia Calottine 1-15 */}
        <div className="grid grid-cols-5 gap-2 sm:grid-cols-8">
          {activeTeamPlayers.map((p) => {
            const foulKey = `${selectedSide}_${p.capNumber}`;
            const fouls = state.playerFouls[foulKey] ?? 0;
            return (
              <button
                key={p.capNumber}
                type="button"
                onClick={() => setSelectedCap(p.capNumber)}
                className={`flex flex-col items-center justify-center rounded-xl border py-2 font-mono transition ${
                  selectedCap === p.capNumber
                    ? 'border-sky-400 bg-sky-600 text-white'
                    : 'border-slate-800 bg-slate-950 text-slate-200 hover:border-slate-700'
                }`}
              >
                <span className="text-base font-black">#{p.capNumber}</span>
                <span className="text-[10px] text-amber-300">
                  {fouls > 0 ? `${fouls}F` : ''}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-950 px-3.5 py-2.5 border border-slate-800">
          <div className="text-xs text-slate-300">
            Selezionato:{' '}
            <strong className="text-white">
              {activeTeam.shortName} #{selectedCap} ({selectedPlayer?.fullName})
            </strong>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['even', 'Azione'],
                ['powerplay', 'Uomo in +'],
                ['penalty', 'Rigore'],
                ['counter', 'Controfuga'],
              ] as [GoalSituation, string][]
            ).map(([sit, label]) => (
              <button
                key={sit}
                type="button"
                onClick={() => setGoalSituation(sit)}
                className={`rounded-lg px-2.5 py-1 text-xs font-bold ${
                  goalSituation === sit
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-900 text-slate-400 border border-slate-800'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Azioni Evento */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <button
            type="button"
            onClick={() =>
              commitTransition(
                (prev, now) => {
                  const isHome = selectedSide === 'home';
                  return {
                    ...prev,
                    home: isHome
                      ? { ...prev.home, score: prev.home.score + 1 }
                      : prev.home,
                    away: !isHome
                      ? { ...prev.away, score: prev.away.score + 1 }
                      : prev.away,
                    gameClock: pauseClock(prev.gameClock, now),
                    shotClock: {
                      remainingMs: prev.rules.shotClockFullMs,
                      isRunning: false,
                      startedAtEpochMs: null,
                    },
                    activeBanner: {
                      id: `goal_${now}`,
                      title: `GOL ${activeTeam.shortName} #${selectedCap}`,
                      subtitle: selectedPlayer?.fullName,
                      expiresAtEpochMs: now + 5000,
                    },
                  };
                },
                {
                  teamId: activeTeam.id,
                  playerId: selectedPlayer?.id ?? null,
                  eventType: goalSituation === 'penalty' ? 'penalty_goal' : 'goal',
                  goalSituation,
                  meta: {
                    side: selectedSide,
                    capNumber: selectedCap,
                    playerName: selectedPlayer?.fullName,
                  },
                }
              )
            }
            className="min-h-[48px] rounded-xl bg-emerald-600 px-3 py-3 text-xs font-black uppercase text-white hover:bg-emerald-500"
          >
            +1 Gol
          </button>

          <button
            type="button"
            onClick={() =>
              commitTransition(
                (prev, now) => {
                  const foulKey = `${selectedSide}_${selectedCap}`;
                  const nextFouls = (prev.playerFouls[foulKey] ?? 0) + 1;
                  return {
                    ...prev,
                    playerFouls: { ...prev.playerFouls, [foulKey]: nextFouls },
                    activeExclusions: [
                      ...prev.activeExclusions,
                      {
                        id: `exc_${now}`,
                        side: selectedSide,
                        capNumber: selectedCap,
                        playerName: selectedPlayer?.fullName,
                        clock: {
                          remainingMs: prev.rules.exclusionDurationMs,
                          isRunning: prev.gameClock.isRunning,
                          startedAtEpochMs: prev.gameClock.isRunning ? now : null,
                        },
                      },
                    ],
                  };
                },
                {
                  teamId: activeTeam.id,
                  playerId: selectedPlayer?.id ?? null,
                  eventType: 'exclusion_20s',
                  meta: {
                    side: selectedSide,
                    capNumber: selectedCap,
                    playerName: selectedPlayer?.fullName,
                    foulCount: (state.playerFouls[`${selectedSide}_${selectedCap}`] ?? 0) + 1,
                  },
                }
              )
            }
            className="min-h-[48px] rounded-xl bg-rose-600 px-3 py-3 text-xs font-black uppercase text-white hover:bg-rose-500"
          >
            Espulsione 20s
          </button>

          <button
            type="button"
            onClick={() =>
              commitTransition(
                (prev, now) => {
                  const isHome = selectedSide === 'home';
                  return {
                    ...prev,
                    home: isHome
                      ? { ...prev.home, timeoutsUsed: prev.home.timeoutsUsed + 1 }
                      : prev.home,
                    away: !isHome
                      ? { ...prev.away, timeoutsUsed: prev.away.timeoutsUsed + 1 }
                      : prev.away,
                    gameClock: pauseClock(prev.gameClock, now),
                    shotClock: pauseClock(prev.shotClock, now),
                    activeBanner: {
                      id: `to_${now}`,
                      title: `TIMEOUT ${activeTeam.shortName}`,
                      expiresAtEpochMs: now + 5000,
                    },
                  };
                },
                {
                  teamId: activeTeam.id,
                  playerId: null,
                  eventType: 'timeout',
                  meta: { side: selectedSide },
                }
              )
            }
            className="min-h-[48px] rounded-xl bg-amber-500 px-3 py-3 text-xs font-black uppercase text-slate-950 hover:bg-amber-400"
          >
            Timeout
          </button>

          <button
            type="button"
            onClick={() =>
              commitTransition(
                (prev, now) => {
                  const isLast = prev.period >= prev.rules.totalPeriods;
                  return {
                    ...prev,
                    status: isLast ? 'finished' : 'break',
                    period: isLast ? prev.period : prev.period + 1,
                    gameClock: {
                      remainingMs: isLast ? 0 : prev.rules.periodDurationMs,
                      isRunning: false,
                      startedAtEpochMs: null,
                    },
                    shotClock: {
                      remainingMs: prev.rules.shotClockFullMs,
                      isRunning: false,
                      startedAtEpochMs: null,
                    },
                    activeBanner: {
                      id: `end_${now}`,
                      title: isLast ? 'FINE PARTITA' : `FINE ${prev.period}° TEMPO`,
                      expiresAtEpochMs: now + 6000,
                    },
                  };
                },
                {
                  teamId: null,
                  playerId: null,
                  eventType: 'period_end',
                  meta: {
                    finalStatus: state.period >= state.rules.totalPeriods ? 'finished' : 'break',
                  },
                }
              )
            }
            className="min-h-[48px] rounded-xl border border-slate-700 bg-slate-800 px-3 py-3 text-xs font-black uppercase text-white hover:bg-slate-700"
          >
            Fine Tempo
          </button>
        </div>
      </section>
    </div>
  );
}
