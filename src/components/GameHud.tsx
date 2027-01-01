import React, { useEffect, useState } from 'react';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
  Trophy,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  CameraMode,
  ControlMode,
  DifficultyLevel,
  HudSnapshot,
  PlayerEntity,
} from '../game/types';

interface GameHudProps {
  hud: HudSnapshot | null;
  cameraMode: CameraMode;
  controlMode: ControlMode;
  difficulty: DifficultyLevel;
  soundEnabled: boolean;
  onSelectCamera: (mode: CameraMode) => void;
  onSelectControlMode: (mode: ControlMode) => void;
  onSelectPlayer: (id: string) => void;
  onSelectDifficulty: (diff: DifficultyLevel) => void;
  onToggleSound: () => void;
  onTogglePause: () => void;
  onResetGame: () => void;
  onNextQuarter: () => void;
  onReturnToIntro: () => void;
  onSkipReplay: () => void;
}

function formatClock(sec: number): string {
  const clamped = Math.max(0, sec);
  if (clamped > 0 && clamped < 10) {
    return clamped.toFixed(1);
  }
  const s = Math.ceil(clamped);
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${rem.toString().padStart(2, '0')}`;
}

function formatQuarter(q: number): string {
  if (q <= 4) return `Q${q}`;
  return q === 5 ? 'OT' : `OT${q - 4}`;
}

export const GameHud: React.FC<GameHudProps> = ({
  hud,
  cameraMode,
  controlMode,
  difficulty,
  soundEnabled,
  onSelectCamera,
  onSelectControlMode,
  onSelectPlayer,
  onSelectDifficulty,
  onToggleSound,
  onTogglePause,
  onResetGame,
  onNextQuarter,
  onReturnToIntro,
  onSkipReplay,
}) => {
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [showBoxScore, setShowBoxScore] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'KeyH' && !e.repeat) {
        setDockCollapsed((c) => !c);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!hud || hud.phase === 'intro') return null;

  const isEndOverlay = hud.phase === 'quarterEnd' || hud.phase === 'gameOver';

  return (
    <div className="pointer-events-none fixed inset-0 z-10 flex flex-col justify-between">
      {/* Top Broadcast Bar Row */}
      <div className="flex items-start justify-between px-4 pt-3.5 sm:px-6">
        {/* Top-Left: Controlled Player & Play Callout */}
        <div className="flex flex-col gap-2 max-w-[260px]">
          <div className="pointer-events-auto rounded-lg border border-white/12 bg-[#0c111d]/92 px-3.5 py-2 shadow-lg">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-display text-lg font-extrabold tracking-wide text-amber-400 tabular-nums">
                  #{hud.controlledPlayerNumber}
                </span>
                <span className="truncate text-sm font-semibold text-slate-100">
                  {hud.controlledPlayerName}
                </span>
                <span className="text-xs text-slate-400">
                  · {hud.controlledPlayerRole}
                </span>
              </div>
              <div className="flex items-center gap-1.5 whitespace-nowrap">
                {hud.controlledOpenness && (
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wider uppercase ${
                      hud.controlledOpenness === 'open'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : hud.controlledOpenness === 'guarded'
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-rose-500/20 text-rose-300'
                    }`}
                  >
                    {hud.controlledOpenness}
                  </span>
                )}
                <span className="text-xs font-medium text-sky-400">
                  {hud.controlledHasBall
                    ? hud.controlledIsHoldingBall
                      ? 'Hold · Pivot'
                      : 'Ball'
                    : controlMode === 'locked'
                      ? 'Locked'
                      : 'Active'}
                </span>
              </div>
            </div>
            {/* Stamina bar + Hot Streak / Tactical callouts */}
            <div className="mt-1.5 flex items-center gap-2">
              <span className="text-[11px] text-slate-400">Stamina</span>
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                <div
                  className={`h-full transition-all duration-75 ${
                    hud.controlledStamina > 35 ? 'bg-amber-400' : 'bg-rose-500'
                  }`}
                  style={{ width: `${Math.round(hud.controlledStamina)}%` }}
                />
              </div>
              {hud.controlledStreak >= 2 && (
                <span
                  className={`text-[11px] font-bold tracking-wide whitespace-nowrap ${
                    hud.controlledStreak >= 3
                      ? 'text-orange-400'
                      : 'text-amber-300'
                  }`}
                >
                  {hud.controlledStreak >= 3
                    ? `ON FIRE · ${hud.controlledStreak}x`
                    : 'HEATING UP · 2x'}
                </span>
              )}
            </div>
            {(hud.controlledHasBall && hud.controlledIsHoldingBall) && (
              <div className="mt-1 text-[10px] text-slate-400">
                Hold: <span className="text-slate-200">Space</span> Shoot ·{' '}
                <span className="text-slate-200">E</span> Pass ·{' '}
                <span className="text-slate-200">F</span> Stepback
              </div>
            )}
            {(hud.screenActive || hud.trapActive) && (
              <div className="mt-1 text-[10px] font-semibold tracking-wider text-sky-300 uppercase">
                {hud.screenActive ? 'Pick & Roll Screen Active' : 'Double-Team Trap Active'}
              </div>
            )}
          </div>

          {hud.shotFeedback && (
            <div className="rounded-lg border border-white/12 bg-[#0c111d]/92 px-3 py-1.5 shadow-md">
              <span
                className={`text-xs font-semibold ${
                  hud.shotFeedback.quality === 'perfect'
                    ? 'text-emerald-400'
                    : hud.shotFeedback.quality === 'good'
                      ? 'text-sky-300'
                      : hud.shotFeedback.quality === 'contested'
                        ? 'text-amber-400'
                        : 'text-rose-400'
                }`}
              >
                {hud.shotFeedback.label}
              </span>
            </div>
          )}

          {hud.callout && (
            <div className="rounded-lg border border-white/12 bg-[#0c111d]/94 px-3.5 py-2 shadow-lg">
              <div
                className={`font-display text-base font-extrabold tracking-wide ${
                  hud.callout.team === 'home'
                    ? 'text-blue-400'
                    : hud.callout.team === 'away'
                      ? 'text-rose-400'
                      : 'text-amber-400'
                }`}
              >
                {hud.callout.title}
              </div>
              <div className="text-xs text-slate-300">{hud.callout.subtitle}</div>
            </div>
          )}
        </div>

        {/* Top-Center: Broadcast Scoreboard + Live Run */}
        <div className="flex flex-col items-center gap-1.5">
          <div className="pointer-events-auto flex items-stretch overflow-hidden rounded-lg border border-white/14 bg-[#0c111d]/94 shadow-xl">
            {/* Home Team (Metro) */}
            <div className="flex items-center gap-3 border-r border-white/10 px-4 py-1.5">
              <div className="h-6 w-1 rounded-sm bg-blue-500" />
              <div className="flex flex-col">
                <span className="font-display text-sm font-bold tracking-wider text-slate-200">
                  METRO
                </span>
                <div className="flex items-center gap-1.5 text-[10px]">
                  <span className="text-blue-400">
                    {hud.possession === 'home' ? 'Possession' : 'Home'}
                  </span>
                  <span className="text-slate-600">·</span>
                  <span className="text-slate-400 tabular-nums">
                    FLS {hud.homeFouls}
                  </span>
                  {hud.awayFouls >= 5 && (
                    <span className="font-bold text-amber-400">BONUS</span>
                  )}
                </div>
              </div>
              <span className="font-display text-3xl font-extrabold leading-none text-white tabular-nums">
                {hud.homeScore}
              </span>
            </div>

            {/* Clock & Quarter */}
            <div className="flex items-center gap-3.5 bg-[#121928] px-4 py-1.5">
              <div className="flex flex-col items-center">
                <span className="text-[11px] font-semibold text-slate-400">
                  {formatQuarter(hud.quarter)}
                </span>
                <span
                  className={`font-mono-tabular text-base font-bold ${
                    hud.clockSeconds > 0 && hud.clockSeconds < 10
                      ? 'text-amber-300'
                      : 'text-white'
                  }`}
                >
                  {formatClock(hud.clockSeconds)}
                </span>
              </div>
              <div className="h-6 w-px bg-white/12" />
              <div className="flex flex-col items-center">
                <span className="text-[10px] text-slate-400">Shot</span>
                <span
                  className={`font-mono-tabular text-base font-bold ${
                    hud.shotClock <= 5 ? 'text-rose-400' : 'text-amber-400'
                  }`}
                >
                  {hud.shotClock > 0 && hud.shotClock < 5
                    ? hud.shotClock.toFixed(1)
                    : Math.ceil(hud.shotClock)}
                </span>
              </div>
            </div>

            {/* Away Team (Titans) */}
            <div className="flex items-center gap-3 border-l border-white/10 px-4 py-1.5">
              <span className="font-display text-3xl font-extrabold leading-none text-white tabular-nums">
                {hud.awayScore}
              </span>
              <div className="flex flex-col items-end">
                <span className="font-display text-sm font-bold tracking-wider text-slate-200">
                  TITANS
                </span>
                <div className="flex items-center gap-1.5 text-[10px]">
                  {hud.homeFouls >= 5 && (
                    <span className="font-bold text-amber-400">BONUS</span>
                  )}
                  <span className="text-slate-400 tabular-nums">
                    FLS {hud.awayFouls}
                  </span>
                  <span className="text-slate-600">·</span>
                  <span className="text-rose-400">
                    {hud.possession === 'away' ? 'Possession' : 'Away'}
                  </span>
                </div>
              </div>
              <div className="h-6 w-1 rounded-sm bg-rose-500" />
            </div>
          </div>

          {hud.runTeam && hud.runPoints >= 4 && (
            <div className="rounded-md border border-white/12 bg-[#0c111d]/92 px-3 py-0.5 text-[11px] font-bold tracking-wider shadow-md">
              <span
                className={
                  hud.runTeam === 'home' ? 'text-blue-400' : 'text-rose-400'
                }
              >
                {hud.runTeam === 'home' ? 'METRO' : 'TITANS'}
              </span>{' '}
              <span className="text-amber-400 tabular-nums">
                {hud.runPoints}–0 RUN
              </span>
            </div>
          )}
        </div>

        {/* Top-Right spacer to keep top-center balanced without blocking right side */}
        <div className="hidden w-[220px] justify-end sm:flex">
          <button
            type="button"
            onClick={() => setShowBoxScore((v) => !v)}
            className="pointer-events-auto flex items-center gap-2 rounded-lg border border-white/12 bg-[#0c111d]/92 px-3.5 py-2 text-xs font-semibold text-slate-200 transition-colors hover:border-amber-400/50 hover:text-white whitespace-nowrap"
          >
            <Trophy className="h-3.5 w-3.5 text-amber-400" />
            Box Score
          </button>
        </div>
      </div>

      {/* NBA Free Throw Broadcast Banner */}
      {hud.phase === 'freethrow' && hud.freeThrow && !hud.isPaused && (
        <div className="pointer-events-none fixed top-20 left-1/2 z-10 -translate-x-1/2 px-4">
          <div className="rounded-xl border border-white/15 bg-[#0c111d]/94 px-5 py-2 text-center shadow-2xl whitespace-nowrap">
            <div className="flex items-center justify-center gap-2 text-[11px] font-bold tracking-wider uppercase">
              <span
                className={
                  hud.freeThrow.team === 'home' ? 'text-blue-400' : 'text-rose-400'
                }
              >
                {hud.freeThrow.team === 'home' ? 'METRO' : 'TITANS'}
              </span>
              <span className="text-slate-500">·</span>
              <span className="text-amber-400">
                {hud.freeThrow.isAndOne
                  ? 'AND-1 FREE THROW'
                  : `FREE THROW ${hud.freeThrow.current} OF ${hud.freeThrow.total}`}
              </span>
            </div>
            <div className="mt-0.5 text-sm font-semibold text-white">
              #{hud.freeThrow.shooterNumber} {hud.freeThrow.shooterName}
              <span className="ml-2 text-xs font-normal text-slate-400">
                Fouled by #{hud.freeThrow.foulerNumber} {hud.freeThrow.foulerName}
              </span>
            </div>
            <div className="mt-0.5 text-xs font-medium text-sky-300">
              {hud.freeThrow.isHuman
                ? 'Hold & Release Space to Shoot Free Throw'
                : 'Opposing Shooter at the Line...'}
            </div>
          </div>
        </div>
      )}

      {/* Minimal First-Person Court Aiming Reticle */}
      {hud.cameraMode === 'firstPerson' &&
        (hud.phase === 'live' || hud.phase === 'freethrow') &&
        !hud.isPaused && (
          <div className="pointer-events-none fixed inset-0 z-10 flex items-center justify-center">
            <div
              className={`h-4 w-4 rounded-full border transition-transform duration-75 ${
                hud.shotMeterActive &&
                Math.abs(hud.shotMeterValue - hud.shotMeterSweetSpot) <= 0.095
                  ? 'scale-125 border-emerald-400'
                  : hud.shotMeterActive
                    ? 'scale-110 border-amber-400'
                    : 'border-white/35'
              }`}
            />
          </div>
        )}

      {/* Projected Floating Shot Timing Meter */}
      {hud.phase !== 'replay' && hud.shotMeterActive && hud.shotMeterScreenPos && (
        <div
          className="pointer-events-none fixed z-20 -translate-x-1/2 -translate-y-full"
          style={{
            left: `${hud.shotMeterScreenPos.x}px`,
            top: `${hud.shotMeterScreenPos.y}px`,
          }}
        >
          <div className="w-24 rounded-md border border-white/20 bg-[#0b101b]/95 p-1.5 shadow-xl">
            <div className="relative h-2.5 w-full overflow-hidden rounded-sm bg-slate-800">
              {/* Green sweet spot zone */}
              <div
                className="absolute top-0 bottom-0 bg-emerald-500/45 border-x border-emerald-400"
                style={{
                  left: `${(hud.shotMeterSweetSpot - 0.095) * 100}%`,
                  width: '19%',
                }}
              />
              {/* Fill */}
              <div
                className={`h-full ${
                  Math.abs(hud.shotMeterValue - hud.shotMeterSweetSpot) <= 0.095
                    ? 'bg-emerald-400'
                    : 'bg-amber-400'
                }`}
                style={{ width: `${Math.min(100, hud.shotMeterValue * 100)}%` }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Quarter End / Final Buzzer / Box Score Modal */}
      {(isEndOverlay || showBoxScore || hud.isPaused) && (
        <div className="pointer-events-auto fixed inset-0 z-30 flex items-center justify-center bg-[#060910]/75 p-4">
          <div className="w-full max-w-3xl rounded-xl border border-white/14 bg-[#0d1322] p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-white/10 pb-4">
              <div>
                <h2 className="font-display text-2xl font-extrabold tracking-wide text-white">
                  {hud.phase === 'gameOver'
                    ? 'Final Box Score'
                    : hud.phase === 'quarterEnd'
                      ? hud.quarter >= 4 && hud.homeScore === hud.awayScore
                        ? `End of ${formatQuarter(hud.quarter)} — Overtime!`
                        : `End of ${formatQuarter(hud.quarter)}`
                      : hud.isPaused
                        ? 'Game Paused'
                        : 'Live Box Score'}
                </h2>
                <p className="mt-0.5 text-sm text-slate-400">
                  Metro {hud.homeScore} — Titans {hud.awayScore} ·{' '}
                  {formatQuarter(hud.quarter)} ({formatClock(hud.clockSeconds)})
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowBoxScore(false);
                    onReturnToIntro();
                  }}
                  className="rounded-lg border border-white/12 bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-300 transition-colors hover:text-white whitespace-nowrap"
                >
                  Main Menu
                </button>
                {hud.phase === 'quarterEnd' && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowBoxScore(false);
                      onNextQuarter();
                    }}
                    className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 transition-colors hover:bg-amber-400 whitespace-nowrap"
                  >
                    {hud.quarter >= 4
                      ? hud.quarter === 4
                        ? 'Start Overtime'
                        : `Start OT${hud.quarter - 3}`
                      : `Start Quarter ${hud.quarter + 1}`}
                  </button>
                )}
                {hud.phase === 'gameOver' && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowBoxScore(false);
                      onResetGame();
                    }}
                    className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 transition-colors hover:bg-amber-400 whitespace-nowrap"
                  >
                    Play New Game
                  </button>
                )}
                {!isEndOverlay && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowBoxScore(false);
                      if (hud.isPaused) onTogglePause();
                    }}
                    className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-100 transition-colors hover:bg-slate-700 whitespace-nowrap"
                  >
                    Resume
                  </button>
                )}
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-5 md:grid-cols-2">
              <TeamStatsTable
                title="Metro (Home)"
                accentClass="text-blue-400"
                players={hud.homeStats}
                controlledId={hud.controlledPlayerId}
              />
              <TeamStatsTable
                title="Titans (Away)"
                accentClass="text-rose-400"
                players={hud.awayStats}
                controlledId={hud.controlledPlayerId}
              />
            </div>
          </div>
        </div>
      )}

      {/* Instant Replay Highlight Broadcast Bar (or Unified Control Dock) */}
      {hud.phase === 'replay' && hud.replay ? (
        <div className="flex flex-col items-center pb-5 px-4">
          <div className="pointer-events-auto w-full max-w-[660px] rounded-xl border border-white/15 bg-[#0c111d]/95 px-5 py-3 shadow-2xl">
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-xs font-medium text-amber-400">
                  <span>Highlight Replay</span>
                  <span aria-hidden="true" className="text-slate-500">
                    ·
                  </span>
                  <span className="text-slate-400">0.7x Slow Motion</span>
                </div>
                <div className="mt-0.5 flex flex-wrap items-baseline gap-2">
                  <span
                    className={`font-display text-xl font-extrabold tracking-wide ${
                      hud.replay.team === 'home'
                        ? 'text-blue-400'
                        : 'text-rose-400'
                    }`}
                  >
                    {hud.replay.title}
                  </span>
                  <span aria-hidden="true" className="text-slate-600">
                    ·
                  </span>
                  <span className="truncate text-sm font-medium text-slate-200">
                    {hud.replay.subtitle}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={onSkipReplay}
                className="flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 transition-colors hover:bg-amber-400 whitespace-nowrap"
              >
                <SkipForward className="h-3.5 w-3.5" />
                Skip Highlight (Space)
              </button>
            </div>

            <div className="mt-2.5 h-1 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className={`h-full transition-all duration-75 ${
                  hud.replay.team === 'home' ? 'bg-blue-500' : 'bg-rose-500'
                }`}
                style={{ width: `${Math.round(hud.replay.progress * 100)}%` }}
              />
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-center pb-3.5 px-3">
          <button
            type="button"
            onClick={() => setDockCollapsed((c) => !c)}
            className="pointer-events-auto mb-1 flex items-center gap-1.5 rounded-t-md border border-b-0 border-white/12 bg-[#0c111d]/92 px-3 py-1 text-[11px] font-medium text-slate-300 transition-colors hover:text-white"
          >
          {dockCollapsed ? (
            <>
              <ChevronUp className="h-3.5 w-3.5" />
              Show Controls
            </>
          ) : (
            <>
              <ChevronDown className="h-3.5 w-3.5" />
              Hide Controls
            </>
          )}
        </button>

        {!dockCollapsed && (
          <div className="pointer-events-auto w-full max-w-[940px] rounded-xl border border-white/12 bg-[#0c111d]/94 px-4 py-2.5 shadow-2xl">
            <div className="flex flex-wrap items-center justify-between gap-3">
              {/* Controlled Player Picker (Control 1 of 5, other 9 are AI) */}
              <div className="flex items-center gap-1.5">
                <span className="mr-1 text-[11px] font-medium text-slate-400">
                  Control
                </span>
                {hud.homeStats.map((p) => {
                  const active = p.attr.id === hud.controlledPlayerId;
                  return (
                    <button
                      key={p.attr.id}
                      type="button"
                      onClick={() => onSelectPlayer(p.attr.id)}
                      className={`rounded-md px-2 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-amber-500 text-slate-950'
                          : 'bg-slate-800/90 text-slate-300 hover:bg-slate-700'
                      }`}
                      title={`Control #${p.attr.number} ${p.attr.name}`}
                    >
                      {p.attr.role}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() =>
                    onSelectControlMode(
                      controlMode === 'auto' ? 'locked' : 'auto'
                    )
                  }
                  className={`ml-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                    controlMode === 'locked'
                      ? 'border-sky-500/60 bg-sky-500/15 text-sky-300'
                      : 'border-white/10 bg-slate-800/70 text-slate-300 hover:text-white'
                  }`}
                  title="Auto switches on pass; Locked keeps you on one player"
                >
                  {controlMode === 'auto' ? 'Auto-Switch' : 'Player Lock'}
                </button>
              </div>

              {/* Camera Selector */}
              <div className="flex items-center gap-1 rounded-lg bg-slate-900/90 p-1">
                <Camera className="mx-1.5 h-3.5 w-3.5 text-slate-400" />
                {(
                  [
                    ['broadcast', 'Broadcast'],
                    ['action2k', '2K Cam'],
                    ['sideline', 'Courtside'],
                    ['overhead', 'Overhead'],
                    ['firstPerson', '1st Person'],
                  ] as Array<[CameraMode, string]>
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => onSelectCamera(mode)}
                    className={`rounded-md px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                      cameraMode === mode
                        ? 'bg-slate-700 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {/* Difficulty + Match Controls */}
              <div className="flex items-center gap-1.5">
                <div className="flex items-center gap-0.5 rounded-lg bg-slate-900/90 p-1">
                  {(['rookie', 'pro', 'allstar'] as DifficultyLevel[]).map(
                    (d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => onSelectDifficulty(d)}
                        className={`rounded-md px-2 py-1 text-[11px] font-medium capitalize transition-colors whitespace-nowrap ${
                          difficulty === d
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {d === 'allstar' ? 'All-Star' : d}
                      </button>
                    )
                  )}
                </div>

                <button
                  type="button"
                  onClick={onTogglePause}
                  className="rounded-md bg-slate-800 p-1.5 text-slate-200 transition-colors hover:bg-slate-700"
                  aria-label={hud.isPaused ? 'Resume game' : 'Pause game'}
                >
                  {hud.isPaused ? (
                    <Play className="h-3.5 w-3.5" />
                  ) : (
                    <Pause className="h-3.5 w-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={onToggleSound}
                  className="rounded-md bg-slate-800 p-1.5 text-slate-200 transition-colors hover:bg-slate-700"
                  aria-label={soundEnabled ? 'Mute sound' : 'Enable sound'}
                >
                  {soundEnabled ? (
                    <Volume2 className="h-3.5 w-3.5" />
                  ) : (
                    <VolumeX className="h-3.5 w-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={onResetGame}
                  className="rounded-md bg-slate-800 p-1.5 text-slate-200 transition-colors hover:bg-slate-700"
                  aria-label="Restart match"
                  title="New Tip-Off"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Clean inline keybinds strip */}
            <div className="mt-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 border-t border-white/8 pt-1.5 text-[11px] text-slate-400">
              <span>
                <strong className="text-slate-200">WASD</strong> Move / Pivot
              </span>
              <span>
                <strong className="text-slate-200">Shift</strong> Sprint & Dunk
              </span>
              <span>
                <strong className="text-slate-200">Space</strong> Tap Hold · Hold Shoot / Block
              </span>
              <span>
                <strong className="text-slate-200">Q</strong> Cross / Hesi / Steal
              </span>
              <span>
                <strong className="text-slate-200">R</strong> Spin Move
              </span>
              <span>
                <strong className="text-slate-200">F</strong> Stepback / Euro-Step
              </span>
              <span>
                <strong className="text-slate-200">X</strong> Pump Fake
              </span>
              <span>
                <strong className="text-slate-200">E</strong> Pass (<strong className="text-amber-300">Shift+E</strong> Alley-Oop)
              </span>
              <span>
                <strong className="text-slate-200">G</strong> Screen / Trap
              </span>
              <span>
                <strong className="text-slate-200">C</strong> Camera
              </span>
            </div>
          </div>
        )}
        </div>
      )}
    </div>
  );
};

const TeamStatsTable: React.FC<{
  title: string;
  accentClass: string;
  players: PlayerEntity[];
  controlledId: string;
}> = ({ title, accentClass, players, controlledId }) => (
  <div>
    <h3 className={`mb-2 font-display text-base font-bold ${accentClass}`}>
      {title}
    </h3>
    <table className="w-full text-left text-xs">
      <thead>
        <tr className="border-b border-white/10 text-slate-400">
          <th className="py-1.5 font-medium">Player</th>
          <th className="py-1.5 text-right font-medium">PTS</th>
          <th className="py-1.5 text-right font-medium">REB</th>
          <th className="py-1.5 text-right font-medium">AST</th>
          <th className="py-1.5 text-right font-medium">FG</th>
          <th className="py-1.5 text-right font-medium">3PT</th>
          <th className="py-1.5 text-right font-medium">STL/BLK</th>
          <th className="py-1.5 text-right font-medium">PF</th>
        </tr>
      </thead>
      <tbody>
        {players.map((p) => {
          const isYou = p.attr.id === controlledId;
          const fgPct =
            p.stats.fgAttempted > 0
              ? Math.round((p.stats.fgMade / p.stats.fgAttempted) * 100)
              : null;
          return (
            <tr
              key={p.attr.id}
              className={`border-b border-white/5 ${
                isYou ? 'bg-amber-500/10 text-amber-200' : 'text-slate-200'
              }`}
            >
              <td className="py-1.5">
                <span className="font-semibold">#{p.attr.number}</span>{' '}
                {p.attr.name}{' '}
                <span className="text-slate-400">({p.attr.role})</span>
              </td>
              <td className="py-1.5 text-right font-mono-tabular font-bold">
                {p.stats.points}
              </td>
              <td className="py-1.5 text-right font-mono-tabular">
                {p.stats.rebounds}
              </td>
              <td className="py-1.5 text-right font-mono-tabular">
                {p.stats.assists}
              </td>
              <td className="py-1.5 text-right font-mono-tabular whitespace-nowrap">
                {p.stats.fgMade}/{p.stats.fgAttempted}
                {fgPct !== null && (
                  <span className="ml-1 text-[10px] text-slate-400">
                    ({fgPct}%)
                  </span>
                )}
              </td>
              <td className="py-1.5 text-right font-mono-tabular">
                {p.stats.threeMade}/{p.stats.threeAttempted}
              </td>
              <td className="py-1.5 text-right font-mono-tabular">
                {p.stats.steals}/{p.stats.blocks}
              </td>
              <td className="py-1.5 text-right font-mono-tabular">
                {p.stats.fouls}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  </div>
);
