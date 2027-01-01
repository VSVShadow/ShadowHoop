import * as THREE from 'three';

export type TeamId = 'home' | 'away';

export type PositionRole = 'PG' | 'SG' | 'SF' | 'PF' | 'C';

export type CameraMode =
  | 'action2k'
  | 'broadcast'
  | 'sideline'
  | 'overhead'
  | 'firstPerson';

export type ControlMode = 'auto' | 'locked';

export type DifficultyLevel = 'rookie' | 'pro' | 'allstar';

export type TeamStrength = 'weak' | 'medium' | 'strong';

export type GamePhase =
  | 'intro'
  | 'tipoff'
  | 'live'
  | 'inbound'
  | 'scored'
  | 'replay'
  | 'freethrow'
  | 'quarterEnd'
  | 'gameOver';

export interface PlayerAttributes {
  id: string;
  name: string;
  number: number;
  role: PositionRole;
  team: TeamId;
  height: number; // meters, 1.88 to 2.13
  speed: number; // base movement speed m/s
  threeRating: number; // 0-1
  midRating: number; // 0-1
  finishRating: number; // 0-1
  defenseRating: number; // 0-1
  passRating: number; // 0-1
  skinColor: number;
  hairColor: number;
  hairStyle: 'fade' | 'afro' | 'headband' | 'buzz';
}

export interface PlayerStats {
  points: number;
  assists: number;
  rebounds: number;
  steals: number;
  blocks: number;
  fgMade: number;
  fgAttempted: number;
  threeMade: number;
  threeAttempted: number;
  fouls: number;
}

export type PlayerActionState =
  | 'idle'
  | 'run'
  | 'dribble'
  | 'shooting'
  | 'fadeaway'
  | 'pumpfake'
  | 'dunking'
  | 'layup'
  | 'passing'
  | 'defending'
  | 'jumping'
  | 'stealing';

export type DribbleMoveType =
  | 'none'
  | 'crossover'
  | 'tween'
  | 'btb'
  | 'hesi'
  | 'spin'
  | 'stepback'
  | 'eurostep';

export type RimFinishVariant =
  | 'tomahawk'
  | 'windmill'
  | 'twoHand'
  | 'fingerRoll'
  | 'scoop'
  | 'reverse';

export interface PlayerEntity {
  attr: PlayerAttributes;
  stats: PlayerStats;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  facing: number; // radians around Y (0 = +Z, Math.PI/2 = +X)
  stamina: number; // 0..100
  action: PlayerActionState;
  actionTimer: number;
  shotCharge: number; // 0..1 while holding shoot
  shotSweetSpot: number; // target release ~0.78
  isChargingShot: boolean;
  jumpY: number;
  jumpVelY: number;
  prevJumpY: number;
  landingTimer: number;
  celebrateTimer: number;
  dribblePhase: number;
  dribbleHand: 1 | -1; // 1 right, -1 left
  dribbleLatOffset: number; // smoothly interpolated -1..1 hand offset
  dribbleMove: DribbleMoveType;
  dribbleMoveTimer: number;
  dribbleMoveDuration: number;
  dribbleFromHand: 1 | -1;
  dribbleMoveBounced: boolean;
  dribbleBurstDirX: number;
  dribbleBurstDirZ: number;
  stealCooldown: number;
  stunTimer: number;
  fallTimer: number;
  crossoverCooldown: number;
  lastMoveDirX: number;
  lastMoveDirZ: number;
  callForPassTimer: number;
  aiDecisionTimer: number;
  aiTargetPos: THREE.Vector3;
  aiCutTimer: number;
  aiDriveTimer: number;
  isSettingScreen: boolean;
  screenRollTimer: number;
  hasBall: boolean;
  lastTouchTime: number;
  rimFinishType: 'none' | 'layup' | 'dunk';
  rimFinishVariant: RimFinishVariant;
  rimFinishTimer: number;
  rimFinishDuration: number;
  streak: number;
  isHoldingBall: boolean;
  usedHoldStepback: boolean;
  isPivoting: boolean;
  pivotPhase: number;
}

export interface BallEntity {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  spin: THREE.Vector3;
  ownerId: string | null;
  lastTouchTeam: TeamId | null;
  lastShooterId: string | null;
  lastAssisterId: string | null;
  isShotInFlight: boolean;
  isThreeAttempt: boolean;
  shotTargetTeam: TeamId | null; // team attacking the hoop
  isPassInFlight: boolean;
  isAlleyOop: boolean;
  isInboundPass: boolean;
  passTargetId: string | null;
  passProgress: number;
  passStart: THREE.Vector3;
  passDuration: number;
  rimHitCount: number;
  hitBackboard: boolean;
  scoredThisFlight: boolean;
  pickupLockTimer: number;
}

export interface PlayCallout {
  id: number;
  title: string;
  subtitle: string;
  team: TeamId | 'neutral';
  timestamp: number;
}

export interface ShotFeedback {
  label: string;
  quality: 'perfect' | 'good' | 'contested' | 'poor';
  timestamp: number;
}

export interface HighlightReplayInfo {
  title: string;
  subtitle: string;
  team: TeamId;
  points: 2 | 3;
  progress: number; // 0..1
}

export interface FreeThrowInfo {
  shooterId: string;
  shooterName: string;
  shooterNumber: number;
  team: TeamId;
  current: number;
  total: number;
  isAndOne: boolean;
  isHuman: boolean;
  foulerName: string;
  foulerNumber: number;
}

export interface HudSnapshot {
  homeScore: number;
  awayScore: number;
  homeFouls: number;
  awayFouls: number;
  quarter: number;
  clockSeconds: number;
  shotClock: number;
  possession: TeamId;
  phase: GamePhase;
  controlledPlayerId: string;
  controlledPlayerName: string;
  controlledPlayerNumber: number;
  controlledPlayerRole: PositionRole;
  controlledStamina: number;
  controlledHasBall: boolean;
  controlledIsHoldingBall: boolean;
  controlledStreak: number;
  controlledOpenness: 'open' | 'guarded' | 'smothered' | null;
  screenActive: boolean;
  trapActive: boolean;
  runTeam: TeamId | null;
  runPoints: number;
  shotMeterActive: boolean;
  shotMeterValue: number;
  shotMeterSweetSpot: number;
  shotMeterScreenPos: { x: number; y: number } | null;
  shotFeedback: ShotFeedback | null;
  callout: PlayCallout | null;
  replay: HighlightReplayInfo | null;
  freeThrow: FreeThrowInfo | null;
  homeStats: PlayerEntity[];
  awayStats: PlayerEntity[];
  isPaused: boolean;
  cameraMode: CameraMode;
}

export const COURT = {
  LENGTH: 28.0,
  WIDTH: 15.0,
  HALF_LENGTH: 14.0,
  HALF_WIDTH: 7.5,
  HOOP_X: 12.425,
  RIM_Y: 3.05,
  RIM_RADIUS: 0.23,
  BACKBOARD_X: 12.82,
  BACKBOARD_HALF_W: 0.9,
  BACKBOARD_BOTTOM_Y: 2.9,
  BACKBOARD_TOP_Y: 3.95,
  THREE_RADIUS: 6.75,
  CORNER_THREE_Z: 6.6,
  KEY_HALF_W: 2.45,
  KEY_END_X: 8.2,
  BALL_RADIUS: 0.12,
} as const;
