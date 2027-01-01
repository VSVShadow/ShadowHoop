import React, { useEffect } from 'react';
import { Play } from 'lucide-react';
import shadowHoopIcon from '../assets/images/shadowhoop-icon.png';
import {
  HOME_ROSTER,
  scaleAttributeForStrength,
} from '../game/rosters';
import {
  CameraMode,
  ControlMode,
  DifficultyLevel,
  PlayerAttributes,
  TeamStrength,
} from '../game/types';

interface IntroScreenProps {
  selectedPlayerId: string;
  controlMode: ControlMode;
  difficulty: DifficultyLevel;
  teamStrength: TeamStrength;
  quarterSeconds: number;
  cameraMode: CameraMode;
  onSelectPlayer: (id: string) => void;
  onSelectControlMode: (mode: ControlMode) => void;
  onSelectDifficulty: (diff: DifficultyLevel) => void;
  onSelectTeamStrength: (strength: TeamStrength) => void;
  onSelectQuarterSeconds: (sec: number) => void;
  onSelectCamera: (mode: CameraMode) => void;
  onStartMatch: () => void;
}

function getRoleSpecialtyLabel(
  p: PlayerAttributes,
  strength: TeamStrength
): string {
  const three = Math.round(scaleAttributeForStrength(p.threeRating, strength) * 100);
  const fin = Math.round(scaleAttributeForStrength(p.finishRating, strength) * 100);
  const def = Math.round(scaleAttributeForStrength(p.defenseRating, strength) * 100);
  switch (p.role) {
    case 'PG':
      return `Playmaker · ${three} 3PT`;
    case 'SG':
      return `Sharpshooter · ${three} 3PT`;
    case 'SF':
      return `Two-Way · ${fin} FIN`;
    case 'PF':
      return `Stretch Four · ${fin} FIN`;
    case 'C':
      return `Rim Protector · ${def} DEF`;
  }
}

export const IntroScreen: React.FC<IntroScreenProps> = ({
  selectedPlayerId,
  controlMode,
  difficulty,
  teamStrength,
  quarterSeconds,
  cameraMode,
  onSelectPlayer,
  onSelectControlMode,
  onSelectDifficulty,
  onSelectTeamStrength,
  onSelectQuarterSeconds,
  onSelectCamera,
  onStartMatch,
}) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Enter' && !e.repeat) {
        onStartMatch();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onStartMatch]);

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-gradient-to-b from-[#060910]/65 via-[#060910]/55 to-[#060910]/88 p-4">
      <div className="w-full max-w-3xl rounded-xl border border-white/14 bg-[#0c1220]/95 p-6 shadow-2xl sm:p-7">
        {/* Matchup Header */}
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-5">
          <div className="flex items-start gap-4">
            <img
              src={shadowHoopIcon}
              alt="ShadowHoop app icon"
              className="h-14 w-14 shrink-0 object-contain drop-shadow-lg sm:h-16 sm:w-16"
            />
            <div>
              <p className="text-xs font-medium text-amber-400">
                Metro Arena · 5v5 Full Court
              </p>
              <h1 className="mt-1 font-display text-4xl font-extrabold tracking-tight text-white sm:text-5xl">
                ShadowHoop
              </h1>
              <p className="mt-1.5 text-sm text-slate-300">
                Control one player on the hardwood while nine AI teammates and
                opponents run full-court offense and defense.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3 text-sm font-semibold">
            <span className="text-blue-400">Metro (Home)</span>
            <span className="text-slate-500">vs</span>
            <span className="text-rose-400">Titans (Away)</span>
          </div>
        </div>

        {/* Starting Player Selection */}
        <div className="mt-5">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold text-slate-300">
              Choose Starting Player
            </h2>
            <span className="text-xs text-slate-400">
              Switch anytime with Tab or 1–5
            </span>
          </div>
          <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-5">
            {HOME_ROSTER.map((p) => {
              const active = p.id === selectedPlayerId;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onSelectPlayer(p.id)}
                  className={`flex flex-col items-start rounded-lg border px-3 py-2.5 text-left transition-colors ${
                    active
                      ? 'border-amber-400 bg-amber-500/15 text-white'
                      : 'border-white/10 bg-slate-900/80 text-slate-300 hover:border-white/25 hover:text-white'
                  }`}
                >
                  <div className="flex w-full items-center justify-between">
                    <span
                      className={`font-display text-base font-extrabold ${
                        active ? 'text-amber-400' : 'text-slate-400'
                      }`}
                    >
                      {p.role}
                    </span>
                    <span className="font-mono-tabular text-xs text-slate-400">
                      #{p.number}
                    </span>
                  </div>
                  <span className="mt-1 truncate text-xs font-semibold text-white">
                    {p.name}
                  </span>
                  <span className="mt-0.5 text-[11px] text-slate-400">
                    {getRoleSpecialtyLabel(p, teamStrength)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Match Options Grid */}
        <div className="mt-5 space-y-4 border-t border-white/10 pt-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <span className="block text-xs font-medium text-slate-400">
                Team Strength
              </span>
              <div className="mt-1.5 grid grid-cols-3 gap-1 rounded-lg bg-slate-900/90 p-1">
                {(['weak', 'medium', 'strong'] as TeamStrength[]).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => onSelectTeamStrength(s)}
                    className={`rounded-md px-2 py-1.5 text-xs font-semibold capitalize transition-colors whitespace-nowrap ${
                      teamStrength === s
                        ? 'bg-amber-500 text-slate-950'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <span className="block text-xs font-medium text-slate-400">
                AI Difficulty
              </span>
              <div className="mt-1.5 grid grid-cols-3 gap-1 rounded-lg bg-slate-900/90 p-1">
                {(['rookie', 'pro', 'allstar'] as DifficultyLevel[]).map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => onSelectDifficulty(d)}
                    className={`rounded-md px-2 py-1.5 text-xs font-semibold capitalize transition-colors whitespace-nowrap ${
                      difficulty === d
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {d === 'allstar' ? 'All-Star' : d}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <span className="block text-xs font-medium text-slate-400">
                Control Style
              </span>
              <div className="mt-1.5 grid grid-cols-2 gap-1 rounded-lg bg-slate-900/90 p-1">
                <button
                  type="button"
                  onClick={() => onSelectControlMode('auto')}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    controlMode === 'auto'
                      ? 'bg-slate-700 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Auto-Switch
                </button>
                <button
                  type="button"
                  onClick={() => onSelectControlMode('locked')}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    controlMode === 'locked'
                      ? 'bg-slate-700 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Player Lock
                </button>
              </div>
            </div>

            <div>
              <span className="block text-xs font-medium text-slate-400">
                Quarter Length
              </span>
              <div className="mt-1.5 grid grid-cols-3 gap-1 rounded-lg bg-slate-900/90 p-1">
                {[
                  [120, '2:00'],
                  [180, '3:00'],
                  [300, '5:00'],
                ].map(([sec, label]) => (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => onSelectQuarterSeconds(sec as number)}
                    className={`rounded-md px-2 py-1.5 font-mono-tabular text-xs font-semibold transition-colors whitespace-nowrap ${
                      quarterSeconds === sec
                        ? 'bg-slate-700 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div>
            <span className="block text-xs font-medium text-slate-400">
              Camera Angle
            </span>
            <div className="mt-1.5 grid grid-cols-5 gap-1 rounded-lg bg-slate-900/90 p-1">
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
                  className={`rounded-md px-2 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    cameraMode === mode
                      ? 'bg-slate-700 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Footer Controls + Tip Off CTA */}
        <div className="mt-6 flex flex-col gap-4 border-t border-white/10 pt-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-slate-400 sm:grid-cols-3">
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
              <strong className="text-slate-200">R</strong> 360° Spin Move
            </span>
            <span>
              <strong className="text-slate-200">F</strong> Stepback / Euro-Step
            </span>
            <span>
              <strong className="text-slate-200">X</strong> Pump Fake
            </span>
            <span>
              <strong className="text-slate-200">E / Shift+E</strong> Pass / Alley-Oop
            </span>
            <span>
              <strong className="text-slate-200">G</strong> Screen / Trap
            </span>
            <span>
              <strong className="text-slate-200">C</strong> Cycle Camera
            </span>
          </div>

          <button
            type="button"
            onClick={onStartMatch}
            className="flex items-center justify-center gap-2 rounded-lg bg-amber-500 px-6 py-3 text-sm font-bold text-slate-950 transition-colors hover:bg-amber-400 whitespace-nowrap shrink-0"
          >
            <Play className="h-4 w-4 fill-slate-950" />
            Tip Off
          </button>
        </div>
      </div>
    </div>
  );
};
