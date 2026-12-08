export type MatchEventType =
  | 'goal'
  | 'penalty_goal'
  | 'exclusion_20s'
  | 'brutality'
  | 'penalty_foul'
  | 'timeout'
  | 'period_end'
  | 'highlight_mark';

export type GoalSituation = 'even' | 'powerplay' | 'penalty' | 'counter';

export interface MatchEventRecord {
  id?: string;
  match_id: string;
  team_id: string | null;
  player_id: string | null;
  period: number;
  game_clock_remaining_ms: number;
  stream_offset_ms: number | null;
  event_type: MatchEventType;
  goal_situation?: GoalSituation | null;
  meta?: Record<string, unknown> | null;
  created_at?: string;
}

export interface TeamInfo {
  id: string;
  shortName: string;
  name?: string;
}

export interface YouTubeChapterOptions {
  introTitle?: string;
  includeExclusions?: boolean;
  includeTimeouts?: boolean;
  minGapSeconds?: number;
  trackRunningScore?: boolean;
  homeTeam: TeamInfo;
  awayTeam: TeamInfo;
}

export interface GeneratedChapter {
  seconds: number;
  timestamp: string;
  title: string;
}

export function formatYouTubeTimestamp(totalSeconds: number): string {
  const safeSec = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safeSec / 3600);
  const minutes = Math.floor((safeSec % 3600) / 60);
  const seconds = safeSec % 60;

  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');

  if (hours > 0) {
    return `${hours}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

function formatGameClockMmSs(remainingMs: number): string {
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

function situationBadge(situation?: GoalSituation | null): string {
  switch (situation) {
    case 'powerplay':
      return ' [Uomo in più]';
    case 'penalty':
      return ' [Rigore]';
    case 'counter':
      return ' [Controfuga]';
    default:
      return '';
  }
}

export function buildYouTubeChapters(
  events: MatchEventRecord[],
  options: YouTubeChapterOptions
): { chapters: GeneratedChapter[]; descriptionText: string } {
  const {
    introTitle = 'Inizio diretta & riscaldamento',
    includeExclusions = false,
    includeTimeouts = false,
    minGapSeconds = 10,
    trackRunningScore = true,
    homeTeam,
    awayTeam,
  } = options;

  const sortedEvents = [...events]
    .filter((ev) => typeof ev.stream_offset_ms === 'number' && ev.stream_offset_ms >= 0)
    .sort((a, b) => (a.stream_offset_ms ?? 0) - (b.stream_offset_ms ?? 0));

  let homeScore = 0;
  let awayScore = 0;

  const candidates: GeneratedChapter[] = [
    {
      seconds: 0,
      timestamp: formatYouTubeTimestamp(0),
      title: introTitle,
    },
  ];

  for (const ev of sortedEvents) {
    const sec = Math.floor((ev.stream_offset_ms ?? 0) / 1000);
    const meta = (ev.meta ?? {}) as Record<string, unknown>;
    const side =
      meta.side === 'home' || ev.team_id === homeTeam.id
        ? 'home'
        : meta.side === 'away' || ev.team_id === awayTeam.id
          ? 'away'
          : null;

    const teamTag =
      side === 'home'
        ? homeTeam.shortName
        : side === 'away'
          ? awayTeam.shortName
          : 'GARA';

    const capNum =
      typeof meta.capNumber === 'number' ? `#${meta.capNumber}` : null;
    const playerName =
      typeof meta.playerName === 'string' && meta.playerName.trim().length > 0
        ? meta.playerName.trim()
        : null;
    const playerLabel = [capNum, playerName].filter(Boolean).join(' ');
    const clockLabel = `${ev.period}°T ${formatGameClockMmSs(ev.game_clock_remaining_ms)}`;

    if (ev.event_type === 'goal' || ev.event_type === 'penalty_goal') {
      if (side === 'home') homeScore += 1;
      if (side === 'away') awayScore += 1;

      const scoreSuffix = trackRunningScore
        ? ` (${homeTeam.shortName} ${homeScore}-${awayScore} ${awayTeam.shortName})`
        : '';
      const sit = situationBadge(ev.goal_situation);
      const who = playerLabel ? ` - ${playerLabel}` : '';

      candidates.push({
        seconds: sec,
        timestamp: formatYouTubeTimestamp(sec),
        title: `Gol ${teamTag}${who}${sit}${scoreSuffix} • ${clockLabel}`,
      });
      continue;
    }

    if (ev.event_type === 'period_end') {
      const finished = Boolean(meta.finalStatus === 'finished');
      const title = finished
        ? `Fine partita (${homeTeam.shortName} ${homeScore}-${awayScore} ${awayTeam.shortName})`
        : `Fine ${ev.period}° tempo (${homeTeam.shortName} ${homeScore}-${awayScore} ${awayTeam.shortName})`;

      candidates.push({
        seconds: sec,
        timestamp: formatYouTubeTimestamp(sec),
        title,
      });
      continue;
    }

    if (ev.event_type === 'highlight_mark') {
      const customLabel =
        typeof meta.label === 'string' && meta.label.trim().length > 0
          ? meta.label.trim()
          : 'Momento saliente';
      const who = playerLabel ? ` - ${playerLabel}` : side ? ` - ${teamTag}` : '';

      candidates.push({
        seconds: sec,
        timestamp: formatYouTubeTimestamp(sec),
        title: `${customLabel}${who} • ${clockLabel}`,
      });
      continue;
    }

    if (
      includeExclusions &&
      (ev.event_type === 'exclusion_20s' || ev.event_type === 'brutality')
    ) {
      const label =
        ev.event_type === 'brutality' ? 'Brutalità' : 'Espulsione 20s';
      const who = playerLabel ? ` ${playerLabel}` : '';
      candidates.push({
        seconds: sec,
        timestamp: formatYouTubeTimestamp(sec),
        title: `${label} ${teamTag}${who} • ${clockLabel}`,
      });
      continue;
    }

    if (includeTimeouts && ev.event_type === 'timeout') {
      candidates.push({
        seconds: sec,
        timestamp: formatYouTubeTimestamp(sec),
        title: `Timeout ${teamTag} • ${clockLabel}`,
      });
    }
  }

  const filtered: GeneratedChapter[] = [candidates[0]];
  for (let i = 1; i < candidates.length; i++) {
    const prev = filtered[filtered.length - 1];
    const curr = candidates[i];
    if (curr.seconds - prev.seconds >= minGapSeconds) {
      filtered.push(curr);
    }
  }

  const descriptionText = filtered
    .map((ch) => `${ch.timestamp} ${ch.title}`)
    .join('\n');
  
  return {
    chapters: filtered,
    descriptionText,
  };
}
