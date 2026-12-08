import { MatchEventRecord, TeamInfo } from './youtubeChapters';

export interface ExportPlayerInput {
  id?: string;
  teamId: string;
  capNumber: number;
  fullName: string;
  isGoalkeeper?: boolean;
}

export interface ExportMatchSummary {
  matchId: string;
  status: string;
  currentPeriod: number;
  totalPeriods: number;
  homeTeam: TeamInfo & { capColor?: string };
  awayTeam: TeamInfo & { capColor?: string };
  homeScore: number;
  awayScore: number;
  homeTimeoutsUsed?: number;
  awayTimeoutsUsed?: number;
  exportedAtIso?: string;
}

export interface PeriodPartial {
  period: number;
  homeGoals: number;
  awayGoals: number;
}

export interface ExportedPlayerLine {
  teamSide: 'home' | 'away';
  teamShortName: string;
  teamName: string;
  capNumber: number;
  playerName: string;
  isGoalkeeper: boolean;
  goals: number;
  penaltyGoals: number;
  powerplayGoals: number;
  counterGoals: number;
  exclusions20s: number;
  brutalities: number;
  totalFouls: number;
  fouledOut: boolean;
}

export interface ExportedEventLine {
  index: number;
  period: number;
  gameClockRemainingMs: number;
  gameClockFormatted: string;
  streamOffsetMs: number | null;
  streamTimestampFormatted: string | null;
  teamSide: 'home' | 'away' | 'neutral';
  teamShortName: string;
  capNumber: number | null;
  playerName: string | null;
  eventType: string;
  goalSituation: string | null;
  detail: string;
}

export interface FullMatchExportPayload {
  schemaVersion: '1.0';
  match: {
    id: string;
    status: string;
    currentPeriod: number;
    totalPeriods: number;
    exportedAt: string;
    home: {
      id: string;
      name: string;
      shortName: string;
      capColor: string;
      score: number;
      timeoutsUsed: number;
    };
    away: {
      id: string;
      name: string;
      shortName: string;
      capColor: string;
      score: number;
      timeoutsUsed: number;
    };
    periodPartials: PeriodPartial[];
  };
  players: ExportedPlayerLine[];
  events: ExportedEventLine[];
}

export interface BoxScoreCsvBundle {
  playersCsv: string;
  eventsCsv: string;
  summaryCsv: string;
}

function formatClockMmSs(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

function formatStreamOffset(offsetMs: number | null): string | null {
  if (offsetMs === null || offsetMs < 0) return null;
  const totalSec = Math.floor(offsetMs / 1000);
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function escapeCsvCell(value: unknown, delimiter = ';'): string {
  if (value === null || value === undefined) return '';
  let str = String(value);
  if (/^[=+\-@]/.test(str)) {
    str = `'${str}`;
  }
  const needsQuotes =
    str.includes('"') ||
    str.includes('\n') ||
    str.includes('\r') ||
    str.includes(delimiter);

  if (needsQuotes) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function toCsvRow(cells: unknown[], delimiter = ';'): string {
  return cells.map((c) => escapeCsvCell(c, delimiter)).join(delimiter);
}

export function buildFullMatchExportPayload(params: {
  summary: ExportMatchSummary;
  players: ExportPlayerInput[];
  events: MatchEventRecord[];
  maxFoulsPerPlayer?: number;
}): FullMatchExportPayload {
  const {
    summary,
    players,
    events,
    maxFoulsPerPlayer = 3,
  } = params;

  const sortedEvents = [...events].sort((a, b) => {
    if (a.created_at && b.created_at) {
      return a.created_at.localeCompare(b.created_at);
    }
    return (a.stream_offset_ms ?? 0) - (b.stream_offset_ms ?? 0);
  });

  const periodPartials: PeriodPartial[] = Array.from(
    { length: summary.totalPeriods },
    (_, idx) => {
      const p = idx + 1;
      let homeGoals = 0;
      let awayGoals = 0;

      for (const ev of sortedEvents) {
        if (ev.period !== p) continue;
        if (ev.event_type !== 'goal' && ev.event_type !== 'penalty_goal') continue;
        const meta = (ev.meta ?? {}) as Record<string, unknown>;
        if (meta.side === 'home' || ev.team_id === summary.homeTeam.id) {
          homeGoals += 1;
        } else if (meta.side === 'away' || ev.team_id === summary.awayTeam.id) {
          awayGoals += 1;
        }
      }

      return { period: p, homeGoals, awayGoals };
    }
  );

  const playerMap = new Map<string, ExportedPlayerLine>();

  const ensurePlayer = (
    side: 'home' | 'away',
    capNumber: number,
    fullName?: string,
    isGoalkeeper?: boolean
  ): ExportedPlayerLine => {
    const team = side === 'home' ? summary.homeTeam : summary.awayTeam;
    const key = `${side}_${capNumber}`;
    const existing = playerMap.get(key);
    if (existing) {
      if (fullName && existing.playerName.startsWith('Giocatore #')) {
        existing.playerName = fullName;
      }
      return existing;
    }

    const created: ExportedPlayerLine = {
      teamSide: side,
      teamShortName: team.shortName,
      teamName: team.name ?? team.shortName,
      capNumber,
      playerName:
        fullName && fullName.trim().length > 0
          ? fullName.trim()
          : `Giocatore #${capNumber}`,
      isGoalkeeper: Boolean(isGoalkeeper ?? (capNumber === 1 || capNumber === 13)),
      goals: 0,
      penaltyGoals: 0,
      powerplayGoals: 0,
      counterGoals: 0,
      exclusions20s: 0,
      brutalities: 0,
      totalFouls: 0,
      fouledOut: false,
    };
    playerMap.set(key, created);
    return created;
  };

  for (const pl of players) {
    const side: 'home' | 'away' | null =
      pl.teamId === summary.homeTeam.id
        ? 'home'
        : pl.teamId === summary.awayTeam.id
          ? 'away'
          : null;
    if (side) {
      ensurePlayer(side, pl.capNumber, pl.fullName, pl.isGoalkeeper);
    }
  }

  const exportedEvents: ExportedEventLine[] = sortedEvents.map((ev, idx) => {
    const meta = (ev.meta ?? {}) as Record<string, unknown>;
    const side: 'home' | 'away' | 'neutral' =
      meta.side === 'home' || ev.team_id === summary.homeTeam.id
        ? 'home'
        : meta.side === 'away' || ev.team_id === summary.awayTeam.id
          ? 'away'
          : 'neutral';

    const teamShortName =
      side === 'home'
        ? summary.homeTeam.shortName
        : side === 'away'
          ? summary.awayTeam.shortName
          : 'GARA';

    const capNumber =
      typeof meta.capNumber === 'number' ? meta.capNumber : null;
    const playerNameFromMeta =
      typeof meta.playerName === 'string' && meta.playerName.trim().length > 0
        ? meta.playerName.trim()
        : null;

    let resolvedPlayerName = playerNameFromMeta;
    if (capNumber !== null && (side === 'home' || side === 'away')) {
      const pLine = ensurePlayer(side, capNumber, playerNameFromMeta ?? undefined);
      resolvedPlayerName = pLine.playerName;

      if (ev.event_type === 'goal' || ev.event_type === 'penalty_goal') {
        pLine.goals += 1;
        if (ev.event_type === 'penalty_goal' || ev.goal_situation === 'penalty') {
          pLine.penaltyGoals += 1;
        } else if (ev.goal_situation === 'powerplay') {
          pLine.powerplayGoals += 1;
        } else if (ev.goal_situation === 'counter') {
          pLine.counterGoals += 1;
        }
      } else if (ev.event_type === 'exclusion_20s') {
        pLine.exclusions20s += 1;
        pLine.totalFouls += 1;
        if (pLine.totalFouls >= maxFoulsPerPlayer) {
          pLine.fouledOut = true;
        }
      } else if (ev.event_type === 'brutality') {
        pLine.brutalities += 1;
        pLine.totalFouls += 1;
        pLine.fouledOut = true;
      }
    }

    const detail =
      typeof meta.label === 'string' && meta.label.trim().length > 0
        ? meta.label.trim()
        : ev.goal_situation
          ? `Situazione: ${ev.goal_situation}`
          : '';

    return {
      index: idx + 1,
      period: ev.period,
      gameClockRemainingMs: ev.game_clock_remaining_ms,
      gameClockFormatted: formatClockMmSs(ev.game_clock_remaining_ms),
      streamOffsetMs: ev.stream_offset_ms,
      streamTimestampFormatted: formatStreamOffset(ev.stream_offset_ms),
      teamSide: side,
      teamShortName,
      capNumber,
      playerName: resolvedPlayerName,
      eventType: ev.event_type,
      goalSituation: ev.goal_situation ?? null,
      detail,
    };
  });

  const sortedPlayers = Array.from(playerMap.values()).sort((a, b) => {
    if (a.teamSide !== b.teamSide) {
      return a.teamSide === 'home' ? -1 : 1;
    }
    return a.capNumber - b.capNumber;
  });

  return {
    schemaVersion: '1.0',
    match: {
      id: summary.matchId,
      status: summary.status,
      currentPeriod: summary.currentPeriod,
      totalPeriods: summary.totalPeriods,
      exportedAt: summary.exportedAtIso ?? new Date().toISOString(),
      home: {
        id: summary.homeTeam.id,
        name: summary.homeTeam.name ?? summary.homeTeam.shortName,
        shortName: summary.homeTeam.shortName,
        capColor: summary.homeTeam.capColor ?? 'white',
        score: summary.homeScore,
        timeoutsUsed: summary.homeTimeoutsUsed ?? 0,
      },
      away: {
        id: summary.awayTeam.id,
        name: summary.awayTeam.name ?? summary.awayTeam.shortName,
        shortName: summary.awayTeam.shortName,
        capColor: summary.awayTeam.capColor ?? 'blue',
        score: summary.awayScore,
        timeoutsUsed: summary.awayTimeoutsUsed ?? 0,
      },
      periodPartials,
    },
    players: sortedPlayers,
    events: exportedEvents,
  };
}

export function exportMatchToJson(
  payload: FullMatchExportPayload,
  pretty = true
): string {
  return JSON.stringify(payload, null, pretty ? 2 : 0);
}

export function exportMatchToCsvBundle(
  payload: FullMatchExportPayload,
  delimiter = ';'
): BoxScoreCsvBundle {
  const { match, players, events } = payload;

  const partialsStr = match.periodPartials
    .map((p) => `${p.period}°T: ${p.homeGoals}-${p.awayGoals}`)
    .join(' | ');

  const summaryLines = [
    toCsvRow(
      [
        'match_id',
        'status',
        'home_team',
        'home_short',
        'home_score',
        'away_team',
        'away_short',
        'away_score',
        'period_partials',
        'exported_at',
      ],
      delimiter
    ),
    toCsvRow(
      [
        match.id,
        match.status,
        match.home.name,
        match.home.shortName,
        match.home.score,
        match.away.name,
        match.away.shortName,
        match.away.score,
        partialsStr,
        match.exportedAt,
      ],
      delimiter
    ),
  ];

  const playerLines = [
    toCsvRow(
      [
        'side',
        'team_short',
        'cap_number',
        'player_name',
        'is_goalkeeper',
        'goals',
        'powerplay_goals',
        'penalty_goals',
        'counter_goals',
        'exclusions_20s',
        'brutalities',
        'total_fouls',
        'fouled_out',
      ],
      delimiter
    ),
    ...players.map((p) =>
      toCsvRow(
        [
          p.teamSide,
          p.teamShortName,
          p.capNumber,
          p.playerName,
          p.isGoalkeeper ? 'SI' : 'NO',
          p.goals,
          p.powerplayGoals,
          p.penaltyGoals,
          p.counterGoals,
          p.exclusions20s,
          p.brutalities,
          p.totalFouls,
          p.fouledOut ? 'SI' : 'NO',
        ],
        delimiter
      )
    ),
  ];

  const eventLines = [
    toCsvRow(
      [
        'n',
        'period',
        'game_clock',
        'stream_timestamp',
        'stream_offset_ms',
        'team_short',
        'cap_number',
        'player_name',
        'event_type',
        'goal_situation',
        'detail',
      ],
      delimiter
    ),
    ...events.map((ev) =>
      toCsvRow(
        [
          ev.index,
          ev.period,
          ev.gameClockFormatted,
          ev.streamTimestampFormatted ?? '',
          ev.streamOffsetMs ?? '',
          ev.teamShortName,
          ev.capNumber ?? '',
          ev.playerName ?? '',
          ev.eventType,
          ev.goalSituation ?? '',
          ev.detail,
        ],
        delimiter
      )
    ),
  ];

  return {
    summaryCsv: summaryLines.join('\n'),
    playersCsv: playerLines.join('\n'),
    eventsCsv: eventLines.join('\n'),
  };
}

export function triggerBrowserDownload(
  content: string,
  filename: string,
  mimeType: string
): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const bom = mimeType.includes('csv') ? '\uFEFF' : '';
  const blob = new Blob([bom + content], { type: `${mimeType};charset=utf-8;` });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
