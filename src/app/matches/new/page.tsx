'use client';

import React, { useMemo, useState } from 'react';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';

interface PlayerDraft {
  capNumber: number;
  fullName: string;
  isGoalkeeper: boolean;
}

interface TeamDraft {
  name: string;
  shortName: string;
  capColor: 'white' | 'blue' | 'red' | 'yellow' | 'green';
  primaryHex: string;
  maxTimeouts: number;
  roster: PlayerDraft[];
}

type StreamPresetId = '720p30' | '720p60' | '1080p30' | '1080p60';

const STREAM_PRESETS: Record<
  StreamPresetId,
  { label: string; width: number; height: number; fps: number; bitrateKbps: number }
> = {
  '720p30': { label: '720p • 30 fps (Rete mobile)', width: 1280, height: 720, fps: 30, bitrateKbps: 2200 },
  '720p60': { label: '720p • 60 fps (Fluido)', width: 1280, height: 720, fps: 60, bitrateKbps: 3500 },
  '1080p30': { label: '1080p • 30 fps (Full HD)', width: 1920, height: 1080, fps: 30, bitrateKbps: 4200 },
  '1080p60': { label: '1080p • 60 fps (Max Qualità)', width: 1920, height: 1080, fps: 60, bitrateKbps: 6500 },
};

const CAP_NUMBERS = Array.from({ length: 15 }, (_, idx) => idx + 1);

function createDefaultRoster(defaultGoalkeeperCap = 1): PlayerDraft[] {
  return CAP_NUMBERS.map((cap) => ({
    capNumber: cap,
    fullName: '',
    isGoalkeeper: cap === defaultGoalkeeperCap || cap === 13,
  }));
}

function makeShortName(name: string, fallback: string): string {
  const clean = name
    .replace(/[^a-zA-Z0-9\s]/g, '')
    .trim()
    .toUpperCase();
  if (!clean) return fallback;
  const parts = clean.split(/\s+/);
  if (parts.length > 1) {
    return parts
      .map((p) => p[0])
      .join('')
      .slice(0, 4)
      .padEnd(3, parts[0].slice(1, 3));
  }
  return clean.slice(0, 4);
}

export default function NewWaterPoloMatchPage() {
  const [homeTeam, setHomeTeam] = useState<TeamDraft>({
    name: '',
    shortName: 'CASA',
    capColor: 'white',
    primaryHex: '#F8FAFC',
    maxTimeouts: 2,
    roster: createDefaultRoster(1),
  });

  const [awayTeam, setAwayTeam] = useState<TeamDraft>({
    name: '',
    shortName: 'OSPI',
    capColor: 'blue',
    primaryHex: '#1D4ED8',
    maxTimeouts: 2,
    roster: createDefaultRoster(1),
  });

  const [activeRosterSide, setActiveRosterSide] = useState<'home' | 'away'>('home');
  const [totalPeriods, setTotalPeriods] = useState<number>(4);
  const [periodDurationMin, setPeriodDurationMin] = useState<number>(8);
  const [shotClockFullSec, setShotClockFullSec] = useState<number>(28);
  const [shotClockResetSec, setShotClockResetSec] = useState<number>(18);
  const [streamPreset, setStreamPreset] = useState<StreamPresetId>('1080p60');
  const [bitrateKbps, setBitrateKbps] = useState<number>(6500);
  const [rtmpUrl, setRtmpUrl] = useState<string>('');
  const [streamKey, setStreamKey] = useState<string>('');

  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [createdMatchId, setCreatedMatchId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<'controller' | 'overlay' | null>(null);

  const shareLinks = useMemo(() => {
    if (!createdMatchId) return null;
    const origin =
      typeof window !== 'undefined' ? window.location.origin : '';
    return {
      controller: `${origin}/matches/${createdMatchId}/controller`,
      overlay: `${origin}/overlay/${createdMatchId}`,
    };
  }, [createdMatchId]);

  const updateTeamField = <K extends keyof TeamDraft>(
    side: 'home' | 'away',
    field: K,
    value: TeamDraft[K]
  ) => {
    const setter = side === 'home' ? setHomeTeam : setAwayTeam;
    setter((prev) => {
      const updated = { ...prev, [field]: value };
      if (field === 'name' && typeof value === 'string') {
        updated.shortName = makeShortName(
          value,
          side === 'home' ? 'CASA' : 'OSPI'
        );
      }
      if (field === 'capColor' && typeof value === 'string') {
        const colorMap: Record<string, string> = {
          white: '#F8FAFC',
          blue: '#1D4ED8',
          red: '#DC2626',
          yellow: '#EAB308',
          green: '#16A34A',
        };
        updated.primaryHex = colorMap[value] ?? prev.primaryHex;
      }
      return updated;
    });
  };

  const updatePlayer = (
    side: 'home' | 'away',
    capNumber: number,
    patch: Partial<PlayerDraft>
  ) => {
    const setter = side === 'home' ? setHomeTeam : setAwayTeam;
    setter((prev) => ({
      ...prev,
      roster: prev.roster.map((p) =>
        p.capNumber === capNumber ? { ...p, ...patch } : p
      ),
    }));
  };

  const handleBulkRosterPaste = (side: 'home' | 'away', rawText: string) => {
    const lines = rawText
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length === 0) return;

    const setter = side === 'home' ? setHomeTeam : setAwayTeam;
    setter((prev) => {
      const nextRoster = prev.roster.map((p) => ({ ...p }));
      lines.forEach((line, idx) => {
        const match = line.match(/^(\d{1,2})\s*[-.:)]?\s+(.+)$/);
        if (match) {
          const cap = Number(match[1]);
          const name = match[2].trim();
          const target = nextRoster.find((r) => r.capNumber === cap);
          if (target) target.fullName = name;
        } else if (idx < nextRoster.length) {
          nextRoster[idx].fullName = line;
        }
      });
      return { ...prev, roster: nextRoster };
    });
  };

  const copyLink = async (kind: 'controller' | 'overlay', url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedKey(kind);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      setErrorMsg('Impossibile copiare negli appunti automaticamente.');
    }
  };

  const handleCreateMatch = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!homeTeam.name.trim() || !awayTeam.name.trim()) {
      setErrorMsg('Inserisci il nome di entrambe le squadre (Casa e Ospiti).');
      return;
    }

    setIsSaving(true);
    try {
      const supabase = getSupabaseBrowserClient();

      const { data: homeData, error: homeErr } = await supabase
        .from('teams')
        .insert({
          name: homeTeam.name.trim(),
          short_name: homeTeam.shortName.trim().toUpperCase().slice(0, 5) || 'HOME',
          cap_color: homeTeam.capColor,
          primary_hex: homeTeam.primaryHex,
          text_hex:
            homeTeam.capColor === 'white' || homeTeam.capColor === 'yellow'
              ? '#0F172A'
              : '#FFFFFF',
        })
        .select('id')
        .single();

      if (homeErr || !homeData) {
        throw new Error(homeErr?.message ?? 'Errore creazione squadra Casa');
      }

      const { data: awayData, error: awayErr } = await supabase
        .from('teams')
        .insert({
          name: awayTeam.name.trim(),
          short_name: awayTeam.shortName.trim().toUpperCase().slice(0, 5) || 'AWAY',
          cap_color: awayTeam.capColor,
          primary_hex: awayTeam.primaryHex,
          text_hex:
            awayTeam.capColor === 'white' || awayTeam.capColor === 'yellow'
              ? '#0F172A'
              : '#FFFFFF',
        })
        .select('id')
        .single();

      if (awayErr || !awayData) {
        throw new Error(awayErr?.message ?? 'Errore creazione squadra Ospiti');
      }

      const playerRows = [
        ...homeTeam.roster
          .filter((p) => p.fullName.trim().length > 0)
          .map((p) => ({
            team_id: homeData.id,
            cap_number: p.capNumber,
            full_name: p.fullName.trim(),
            is_goalkeeper: p.isGoalkeeper,
          })),
        ...awayTeam.roster
          .filter((p) => p.fullName.trim().length > 0)
          .map((p) => ({
            team_id: awayData.id,
            cap_number: p.capNumber,
            full_name: p.fullName.trim(),
            is_goalkeeper: p.isGoalkeeper,
          })),
      ];

      if (playerRows.length > 0) {
        const { error: playersErr } = await supabase
          .from('players')
          .insert(playerRows);
        if (playersErr) {
          throw new Error(playersErr.message);
        }
      }

      const periodSec = Math.max(60, Math.round(periodDurationMin * 60));
      const presetCfg = STREAM_PRESETS[streamPreset];

      const { data: matchData, error: matchErr } = await supabase
        .from('matches')
        .insert({
          home_team_id: homeData.id,
          away_team_id: awayData.id,
          total_periods: totalPeriods,
          period_duration_sec: periodSec,
          shot_clock_full_sec: shotClockFullSec,
          shot_clock_reset_sec: shotClockResetSec,
          exclusion_duration_sec: 20,
          max_timeouts: Math.max(homeTeam.maxTimeouts, awayTeam.maxTimeouts),
          status: 'scheduled',
          current_period: 1,
          home_score: 0,
          away_score: 0,
          game_clock_remaining_ms: periodSec * 1000,
          shot_clock_remaining_ms: shotClockFullSec * 1000,
          stream_key_hint: streamKey.trim() ? `•••${streamKey.trim().slice(-4)}` : null,
          overlay_config: {
            streamProfile: {
              presetId: streamPreset,
              width: presetCfg.width,
              height: presetCfg.height,
              fps: presetCfg.fps,
              bitrateKbps,
              gopSeconds: 2,
              audioSampleRateHz: 48000,
            },
          },
        })
        .select('id')
        .single();

      if (matchErr || !matchData) {
        throw new Error(matchErr?.message ?? 'Errore creazione partita');
      }

      if (rtmpUrl.trim() && streamKey.trim()) {
        await supabase.from('match_stream_credentials').upsert({
          match_id: matchData.id,
          rtmp_url: rtmpUrl.trim(),
          stream_key: streamKey.trim(),
        });
      }

      setCreatedMatchId(matchData.id);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Errore imprevisto durante il salvataggio.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const currentRosterTeam = activeRosterSide === 'home' ? homeTeam : awayTeam;

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-2 border-b border-slate-800 pb-4">
        <div>
          <span className="text-xs font-bold uppercase tracking-widest text-sky-400">
            Pallanuoto • Regia &amp; Broadcast
          </span>
          <h1 className="text-2xl sm:text-3xl font-black text-white">
            Configura Nuova Partita
          </h1>
        </div>
        <p className="text-xs text-slate-400">
          Imposta squadre, calottine 1–15, profilo video fino a 1080p 60 fps e link rapidi.
        </p>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-rose-500/50 bg-rose-950/50 px-4 py-3 text-sm font-semibold text-rose-200">
          {errorMsg}
        </div>
      )}

      {shareLinks && (
        <section className="rounded-2xl border border-emerald-500/40 bg-emerald-950/30 p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-black text-emerald-300">
                Partita pronta — Link operativi
              </h2>
              <p className="text-xs text-emerald-100/80">
                Apri il controller su smartphone/tablet a bordo vasca e l&apos;overlay in OBS o sul browser della regia.
              </p>
            </div>
            <span className="rounded-lg bg-emerald-500/20 px-2.5 py-1 font-mono text-xs text-emerald-200">
              ID: {createdMatchId?.slice(0, 8)}…
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="rounded-xl border border-slate-800 bg-slate-900 p-3.5 space-y-2">
              <div className="text-xs font-bold uppercase tracking-wider text-sky-300">
                Controller Segnapunti (Bordo vasca)
              </div>
              <div className="truncate rounded-lg bg-slate-950 px-3 py-2 font-mono text-xs text-slate-300 border border-slate-800">
                {shareLinks.controller}
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => copyLink('controller', shareLinks.controller)}
                  className="rounded-lg bg-sky-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-sky-500"
                >
                  {copiedKey === 'controller' ? 'Copiato!' : 'Copia link Controller'}
                </button>
                <a
                  href={shareLinks.controller}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-lg bg-slate-800 px-3.5 py-2 text-xs font-bold text-slate-200 hover:bg-slate-700"
                >
                  Apri
                </a>
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-900 p-3.5 space-y-2">
              <div className="text-xs font-bold uppercase tracking-wider text-amber-300">
                Overlay Trasparente (OBS / Regia)
              </div>
              <div className="truncate rounded-lg bg-slate-950 px-3 py-2 font-mono text-xs text-slate-300 border border-slate-800">
                {shareLinks.overlay}
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => copyLink('overlay', shareLinks.overlay)}
                  className="rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400"
                >
                  {copiedKey === 'overlay' ? 'Copiato!' : 'Copia link Overlay'}
                </button>
                <a
                  href={shareLinks.overlay}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-lg bg-slate-800 px-3.5 py-2 text-xs font-bold text-slate-200 hover:bg-slate-700"
                >
                  Anteprima
                </a>
              </div>
            </div>
          </div>
        </section>
      )}

      <form onSubmit={handleCreateMatch} className="space-y-6">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {(['home', 'away'] as const).map((side) => {
            const team = side === 'home' ? homeTeam : awayTeam;
            return (
              <section
                key={side}
                className="rounded-2xl border border-slate-800 bg-slate-900 p-4 sm:p-5 space-y-4"
              >
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-black uppercase tracking-wide text-white">
                    {side === 'home' ? 'Squadra Casa' : 'Squadra Ospiti'}
                  </h2>
                  <span
                    className="h-5 w-5 rounded-full border border-slate-400"
                    style={{ backgroundColor: team.primaryHex }}
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-xs font-semibold text-slate-400">
                      Nome società / squadra *
                    </label>
                    <input
                      type="text"
                      required
                      value={team.name}
                      onChange={(e) => updateTeamField(side, 'name', e.target.value)}
                      placeholder={
                        side === 'home' ? 'Es. Waterpolo Bari' : 'Es. Rari Nantes'
                      }
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white focus:border-sky-500 focus:outline-hidden"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-400">
                      Sigla (max 5)
                    </label>
                    <input
                      type="text"
                      maxLength={5}
                      value={team.shortName}
                      onChange={(e) =>
                        updateTeamField(side, 'shortName', e.target.value.toUpperCase())
                      }
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 font-mono text-sm font-bold uppercase text-white focus:border-sky-500 focus:outline-hidden"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-400">
                      Calottina
                    </label>
                    <select
                      value={team.capColor}
                      onChange={(e) =>
                        updateTeamField(
                          side,
                          'capColor',
                          e.target.value as TeamDraft['capColor']
                        )
                      }
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white focus:border-sky-500 focus:outline-hidden"
                    >
                      <option value="white">Bianca</option>
                      <option value="blue">Blu / Scura</option>
                      <option value="red">Rossa</option>
                      <option value="yellow">Gialla</option>
                      <option value="green">Verde</option>
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-400">
                      Colore hex
                    </label>
                    <input
                      type="color"
                      value={team.primaryHex}
                      onChange={(e) =>
                        updateTeamField(side, 'primaryHex', e.target.value)
                      }
                      className="h-[42px] w-full cursor-pointer rounded-xl border border-slate-700 bg-slate-950 p-1"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-400">
                      Timeout max
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={5}
                      value={team.maxTimeouts}
                      onChange={(e) =>
                        updateTeamField(
                          side,
                          'maxTimeouts',
                          Number(e.target.value) || 0
                        )
                      }
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white focus:border-sky-500 focus:outline-hidden"
                    />
                  </div>
                </div>
              </section>
            );
          })}
        </div>

        <section className="rounded-2xl border border-slate-800 bg-slate-900 p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-black uppercase tracking-wide text-white">
                Roster &amp; Calottine (1–15)
              </h2>
              <p className="text-xs text-slate-400">
                Associa nomi e portieri alle calottine per visualizzare i marcatori e il conteggio falli.
              </p>
            </div>

            <div className="flex rounded-xl bg-slate-950 p-1 border border-slate-800">
              <button
                type="button"
                onClick={() => setActiveRosterSide('home')}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-bold transition ${
                  activeRosterSide === 'home'
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Casa ({homeTeam.shortName})
              </button>
              <button
                type="button"
                onClick={() => setActiveRosterSide('away')}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-bold transition ${
                  activeRosterSide === 'away'
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Ospiti ({awayTeam.shortName})
              </button>
            </div>
          </div>

          <details className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
            <summary className="cursor-pointer text-xs font-bold text-sky-300">
              Incolla elenco rapido giocatori (una riga per giocatore, es. &quot;8 Rossi&quot;)
            </summary>
            <textarea
              rows={3}
              placeholder={'1 Bianchi\n8 Rossi\n9 Verdi'}
              onBlur={(e) => {
                if (e.target.value.trim()) {
                  handleBulkRosterPaste(activeRosterSide, e.target.value);
                }
              }}
              className="mt-2 w-full rounded-lg border border-slate-700 bg-slate-900 p-2.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-hidden"
            />
          </details>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {currentRosterTeam.roster.map((player) => (
              <div
                key={`${activeRosterSide}-${player.capNumber}`}
                className="flex items-center gap-2.5 rounded-xl border border-slate-800 bg-slate-950 px-3 py-2"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-800 font-mono text-sm font-black text-sky-300">
                  #{player.capNumber}
                </span>
                <input
                  type="text"
                  value={player.fullName}
                  onChange={(e) =>
                    updatePlayer(activeRosterSide, player.capNumber, {
                      fullName: e.target.value,
                    })
                  }
                  placeholder={`Giocatore #${player.capNumber}`}
                  className="min-w-0 flex-1 bg-transparent text-sm text-white placeholder:text-slate-600 focus:outline-hidden"
                />
                <button
                  type="button"
                  onClick={() =>
                    updatePlayer(activeRosterSide, player.capNumber, {
                      isGoalkeeper: !player.isGoalkeeper,
                    })
                  }
                  title="Segna come portiere"
                  className={`shrink-0 rounded-md px-2 py-1 text-[10px] font-black uppercase ${
                    player.isGoalkeeper
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                      : 'bg-slate-900 text-slate-500 border border-slate-800'
                  }`}
                >
                  GK
                </button>
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-2xl border border-slate-800 bg-slate-900 p-4 sm:p-5 space-y-4">
          <h2 className="text-base font-black uppercase tracking-wide text-white">
            Regole di Gara &amp; Streaming fino a 1080p 60 fps
          </h2>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-400">
                Periodi / Tempi
              </label>
              <input
                type="number"
                min={1}
                max={6}
                value={totalPeriods}
                onChange={(e) => setTotalPeriods(Number(e.target.value) || 4)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-400">
                Durata tempo (min)
              </label>
              <input
                type="number"
                min={1}
                max={20}
                step={0.5}
                value={periodDurationMin}
                onChange={(e) =>
                  setPeriodDurationMin(Number(e.target.value) || 8)
                }
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-400">
                Shot clock pieno (s)
              </label>
              <input
                type="number"
                min={10}
                max={45}
                value={shotClockFullSec}
                onChange={(e) =>
                  setShotClockFullSec(Number(e.target.value) || 28)
                }
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-400">
                Shot clock reset (s)
              </label>
              <input
                type="number"
                min={5}
                max={30}
                value={shotClockResetSec}
                onChange={(e) =>
                  setShotClockResetSec(Number(e.target.value) || 18)
                }
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-400">
                Profilo Video (fino a 1080p 60 fps)
              </label>
              <select
                value={streamPreset}
                onChange={(e) => {
                  const id = e.target.value as StreamPresetId;
                  setStreamPreset(id);
                  setBitrateKbps(STREAM_PRESETS[id].bitrateKbps);
                }}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              >
                {Object.entries(STREAM_PRESETS).map(([id, cfg]) => (
                  <option key={id} value={id}>
                    {cfg.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-400">
                Bitrate Video (kbps)
              </label>
              <input
                type="number"
                min={1000}
                max={12000}
                step={250}
                value={bitrateKbps}
                onChange={(e) => setBitrateKbps(Number(e.target.value) || 4500)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 pt-1">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-400">
                RTMP Server URL (opzionale)
              </label>
              <input
                type="text"
                value={rtmpUrl}
                onChange={(e) => setRtmpUrl(e.target.value)}
                placeholder="rtmp://a.rtmp.youtube.com/live2"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm font-mono text-white"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-400">
                Stream Key (opzionale)
              </label>
              <input
                type="password"
                value={streamKey}
                onChange={(e) => setStreamKey(e.target.value)}
                placeholder="••••-••••-••••-••••"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm font-mono text-white"
              />
            </div>
          </div>
        </section>

        <div className="flex items-center justify-end gap-3">
          <button
            type="submit"
            disabled={isSaving}
            className="min-h-[48px] rounded-xl bg-emerald-600 px-6 py-3 text-sm font-black uppercase tracking-wide text-white shadow-lg transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isSaving ? 'Salvataggio in corso…' : 'Crea Partita e Genera Link'}
          </button>
        </div>
      </form>
    </div>
  );
}
