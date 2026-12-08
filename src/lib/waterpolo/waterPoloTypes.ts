export type MatchStatus = 'scheduled' | 'live' | 'break' | 'penalties' | 'finished';

export interface ClockAnchor {
  remainingMs: number;
  isRunning: boolean;
  startedAtEpochMs: number | null;
}

export interface ActiveExclusion {
  id: string;
  side: 'home' | 'away';
  capNumber: number;
  playerName?: string;
  clock: ClockAnchor;
}

export interface OverlayBanner {
  id: string;
  title: string;
  subtitle?: string;
  expiresAtEpochMs: number;
}

export interface TeamLiveInfo {
  id: string;
  name: string;
  shortName: string;
  capColor: string;
  primaryHex: string;
  score: number;
  timeoutsUsed: number;
  maxTimeouts: number;
}

export interface WaterPoloRules {
  totalPeriods: number;
  periodDurationMs: number;
  shotClockFullMs: number;
  shotClockResetMs: number;
  exclusionDurationMs: number;
  maxFoulsPerPlayer: number;
  timeoutDurationMs: number;
}

export interface WaterPoloLiveState {
  matchId: string;
  revision: number;
  status: MatchStatus;
  period: number;
  rules: WaterPoloRules;
  home: TeamLiveInfo;
  away: TeamLiveInfo;
  gameClock: ClockAnchor;
  shotClock: ClockAnchor;
  timeoutClock: ClockAnchor | null;
  activeExclusions: ActiveExclusion[];
  playerFouls: Record<string, number>;
  activeBanner: OverlayBanner | null;
  lastEventAtEpochMs: number | null;
}

export function computeRemainingMs(clock: ClockAnchor, nowMs: number = Date.now()): number {
  if (!clock.isRunning || clock.startedAtEpochMs === null) {
    return Math.max(0, clock.remainingMs);
  }
  const elapsed = Math.max(0, nowMs - clock.startedAtEpochMs);
  return Math.max(0, clock.remainingMs - elapsed);
}

export function pauseClock(clock: ClockAnchor, nowMs: number = Date.now()): ClockAnchor {
  return {
    remainingMs: computeRemainingMs(clock, nowMs),
    isRunning: false,
    startedAtEpochMs: null,
  };
}

export function startClock(clock: ClockAnchor, nowMs: number = Date.now()): ClockAnchor {
  const current = computeRemainingMs(clock, nowMs);
  if (current <= 0) {
    return { remainingMs: 0, isRunning: false, startedAtEpochMs: null };
  }
  return {
    remainingMs: current,
    isRunning: true,
    startedAtEpochMs: nowMs,
  };
}
