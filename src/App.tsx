/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { GameHud } from './components/GameHud';
import { IntroScreen } from './components/IntroScreen';
import { soundEngine } from './game/audio';
import { BasketballEngine } from './game/engine';
import {
  CameraMode,
  ControlMode,
  DifficultyLevel,
  HudSnapshot,
  TeamStrength,
} from './game/types';

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<BasketballEngine | null>(null);

  const [hud, setHud] = useState<HudSnapshot | null>(null);
  const [selectedIntroPlayerId, setSelectedIntroPlayerId] = useState('home-pg');
  const [quarterSeconds, setQuarterSeconds] = useState(180);
  const [cameraMode, setCameraMode] = useState<CameraMode>('broadcast');
  const [controlMode, setControlMode] = useState<ControlMode>('auto');
  const [difficulty, setDifficulty] = useState<DifficultyLevel>('pro');
  const [teamStrength, setTeamStrength] = useState<TeamStrength>('medium');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [webglLost, setWebglLost] = useState(false);

  useEffect(() => {
    const container = canvasMountRef.current;
    if (!container) return;

    const engine = new BasketballEngine(container, {
      onHudUpdate: (snapshot) => {
        setHud(snapshot);
        setCameraMode(snapshot.cameraMode);
      },
      onWebglContextChange: (lost) => {
        setWebglLost(lost);
      },
    });
    engineRef.current = engine;

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const handleStartMatch = useCallback(() => {
    soundEngine.unlock();
    engineRef.current?.startMatch({
      playerId: selectedIntroPlayerId,
      controlMode,
      difficulty,
      teamStrength,
      quarterSeconds,
      cameraMode,
    });
  }, [
    selectedIntroPlayerId,
    controlMode,
    difficulty,
    teamStrength,
    quarterSeconds,
    cameraMode,
  ]);

  const handleReturnToIntro = useCallback(() => {
    engineRef.current?.setupIntroPose();
  }, []);

  const handleSelectCamera = useCallback((mode: CameraMode) => {
    setCameraMode(mode);
    engineRef.current?.setCameraMode(mode);
  }, []);

  const handleSelectControlMode = useCallback((mode: ControlMode) => {
    setControlMode(mode);
    engineRef.current?.setControlMode(mode);
  }, []);

  const handleSelectPlayer = useCallback((id: string) => {
    engineRef.current?.selectControlledPlayer(id);
  }, []);

  const handleSelectDifficulty = useCallback((diff: DifficultyLevel) => {
    setDifficulty(diff);
    engineRef.current?.setDifficulty(diff);
  }, []);

  const handleToggleSound = useCallback(() => {
    setSoundEnabled((prev) => {
      const next = !prev;
      soundEngine.setEnabled(next);
      return next;
    });
  }, []);

  const handleTogglePause = useCallback(() => {
    engineRef.current?.togglePause();
  }, []);

  const handleResetGame = useCallback(() => {
    engineRef.current?.resetMatch(quarterSeconds, selectedIntroPlayerId);
  }, [quarterSeconds, selectedIntroPlayerId]);

  const handleNextQuarter = useCallback(() => {
    engineRef.current?.startNextQuarter();
  }, []);

  const handleSkipReplay = useCallback(() => {
    engineRef.current?.skipReplay();
  }, []);

  const isIntro = !hud || hud.phase === 'intro';

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#0b0f17]">
      {/* Dedicated WebGL Mount Container */}
      <div
        ref={canvasMountRef}
        className="h-full w-full"
        aria-label="3D 5v5 Basketball Court"
      />

      {webglLost && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#0b0f17]/95 text-center">
          <div className="rounded-xl border border-white/15 bg-[#111827] px-6 py-5">
            <h1 className="font-display text-2xl font-bold text-white">
              3D Graphics Context Interrupted
            </h1>
            <p className="mt-2 text-sm text-slate-300">
              Waiting for WebGL hardware acceleration to restore.
            </p>
          </div>
        </div>
      )}

      {isIntro && (
        <IntroScreen
          selectedPlayerId={selectedIntroPlayerId}
          controlMode={controlMode}
          difficulty={difficulty}
          teamStrength={teamStrength}
          quarterSeconds={quarterSeconds}
          cameraMode={cameraMode}
          onSelectPlayer={setSelectedIntroPlayerId}
          onSelectControlMode={handleSelectControlMode}
          onSelectDifficulty={handleSelectDifficulty}
          onSelectTeamStrength={setTeamStrength}
          onSelectQuarterSeconds={setQuarterSeconds}
          onSelectCamera={handleSelectCamera}
          onStartMatch={handleStartMatch}
        />
      )}

      <GameHud
        hud={hud}
        cameraMode={cameraMode}
        controlMode={controlMode}
        difficulty={difficulty}
        soundEnabled={soundEnabled}
        onSelectCamera={handleSelectCamera}
        onSelectControlMode={handleSelectControlMode}
        onSelectPlayer={handleSelectPlayer}
        onSelectDifficulty={handleSelectDifficulty}
        onToggleSound={handleToggleSound}
        onTogglePause={handleTogglePause}
        onResetGame={handleResetGame}
        onNextQuarter={handleNextQuarter}
        onReturnToIntro={handleReturnToIntro}
        onSkipReplay={handleSkipReplay}
      />
    </main>
  );
}
