import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import {
  computeAiCommand,
  findBestPassTarget,
  getAttackingSide,
} from './ai';
import { soundEngine } from './audio';
import {
  animatePlayerRig,
  ArenaVisual,
  createArena,
  createBasketballMesh,
  createPlayerRig,
  PlayerRig,
  updateHoopVisuals,
} from './models';
import {
  computeContestFactor,
  GRAVITY,
  isThreePointPosition,
  launchDunkBall,
  launchFreeThrowBall,
  launchLayupBall,
  launchShotBall,
  retargetShotForFoul,
  ShotOutcome,
  stepBallPhysics,
} from './physics';
import {
  AWAY_ROSTER,
  HOME_ROSTER,
  scaleAttributeForStrength,
  scaleSpeedForStrength,
} from './rosters';
import {
  BallEntity,
  CameraMode,
  ControlMode,
  COURT,
  DifficultyLevel,
  DribbleMoveType,
  FreeThrowInfo,
  GamePhase,
  HighlightReplayInfo,
  HudSnapshot,
  PlayCallout,
  PlayerActionState,
  PlayerAttributes,
  PlayerEntity,
  PositionRole,
  RimFinishVariant,
  ShotFeedback,
  TeamId,
  TeamStrength,
} from './types';
import { BallTrailStyle, CourtVfx } from './vfx';

interface ReplayPlayerSnapshot {
  x: number;
  z: number;
  facing: number;
  jumpY: number;
  velX: number;
  velZ: number;
  action: PlayerActionState;
  actionTimer: number;
  isChargingShot: boolean;
  shotCharge: number;
  dribblePhase: number;
  dribbleHand: 1 | -1;
  dribbleMove: DribbleMoveType;
  dribbleMoveTimer: number;
  dribbleMoveDuration: number;
  dribbleFromHand: 1 | -1;
  hasBall: boolean;
  isHoldingBall: boolean;
  isPivoting: boolean;
  isSettingScreen: boolean;
  pivotPhase: number;
  callForPassTimer: number;
  rimFinishType: 'none' | 'layup' | 'dunk';
  rimFinishVariant: RimFinishVariant;
  rimFinishTimer: number;
  rimFinishDuration: number;
  stunTimer: number;
  fallTimer: number;
  landingTimer: number;
  celebrateTimer: number;
}

interface ReplayFrame {
  time: number;
  ballX: number;
  ballY: number;
  ballZ: number;
  ballRotX: number;
  ballRotY: number;
  ballRotZ: number;
  trailStyle: BallTrailStyle;
  players: ReplayPlayerSnapshot[];
}

const REPLAY_BUFFER_SIZE = 180;

// Pre-allocated math helpers (zero GC in render loop)
const _camTarget = new THREE.Vector3();
const _camDesired = new THREE.Vector3();
const _camForward = new THREE.Vector3();
const _camRight = new THREE.Vector3();
const _projVec = new THREE.Vector3();
const _dummy = new THREE.Object3D();

export interface EngineCallbacks {
  onHudUpdate: (snapshot: HudSnapshot) => void;
  onWebglContextChange?: (lost: boolean) => void;
}

function createPlayerEntity(attr: PlayerAttributes): PlayerEntity {
  return {
    attr: { ...attr },
    stats: {
      points: 0,
      assists: 0,
      rebounds: 0,
      steals: 0,
      blocks: 0,
      fgMade: 0,
      fgAttempted: 0,
      threeMade: 0,
      threeAttempted: 0,
      fouls: 0,
    },
    pos: new THREE.Vector3(),
    vel: new THREE.Vector3(),
    facing: attr.team === 'home' ? Math.PI / 2 : -Math.PI / 2,
    stamina: 100,
    action: 'idle',
    actionTimer: 0,
    shotCharge: 0,
    shotSweetSpot: 0.78,
    isChargingShot: false,
    jumpY: 0,
    jumpVelY: 0,
    prevJumpY: 0,
    landingTimer: 0,
    celebrateTimer: 0,
    dribblePhase: Math.random() * Math.PI * 2,
    dribbleHand: 1,
    dribbleLatOffset: 1,
    dribbleMove: 'none',
    dribbleMoveTimer: 0,
    dribbleMoveDuration: 0.36,
    dribbleFromHand: 1,
    dribbleMoveBounced: false,
    dribbleBurstDirX: 0,
    dribbleBurstDirZ: 0,
    stealCooldown: 0,
    stunTimer: 0,
    fallTimer: 0,
    crossoverCooldown: 0,
    lastMoveDirX: 0,
    lastMoveDirZ: 0,
    callForPassTimer: 0,
    aiDecisionTimer: 0.2 + Math.random() * 0.4,
    aiTargetPos: new THREE.Vector3(),
    aiCutTimer: 0,
    aiDriveTimer: 0,
    isSettingScreen: false,
    screenRollTimer: 0,
    hasBall: false,
    lastTouchTime: 0,
    rimFinishType: 'none',
    rimFinishVariant: 'tomahawk',
    rimFinishTimer: 0,
    rimFinishDuration: 0.28,
    streak: 0,
    isHoldingBall: false,
    usedHoldStepback: false,
    isPivoting: false,
    pivotPhase: 0,
  };
}

export class BasketballEngine {
  private container: HTMLElement;
  private callbacks: EngineCallbacks;

  private renderer!: THREE.WebGLRenderer;
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private isSoftwareGl = false;
  private arena!: ArenaVisual;
  private ballVisual!: ReturnType<typeof createBasketballMesh>;
  private vfx!: CourtVfx;
  private playerRigs = new Map<string, PlayerRig>();

  private players: PlayerEntity[] = [];
  private ball!: BallEntity;

  // Game state
  private homeScore = 0;
  private awayScore = 0;
  private quarter = 1;
  private quarterLengthSeconds = 180;
  private clockSeconds = 180;
  private shotClock = 24;
  private possession: TeamId = 'home';
  private phase: GamePhase = 'tipoff';
  private phaseTimer = 0.8;
  private inboundTeam: TeamId = 'home';
  private inboundSpot: {
    kind: 'baseline' | 'sideline';
    inbounderId: string;
    receiverId: string;
  } | null = null;
  private controlledPlayerId = 'home-pg';
  private controlMode: ControlMode = 'auto';
  private cameraMode: CameraMode = 'broadcast';
  private difficulty: DifficultyLevel = 'pro';
  private teamStrength: TeamStrength = 'medium';
  private isPaused = false;
  private crowdExciteTimer = 0;
  private crowdExciteTeam: TeamId | 'neutral' = 'neutral';
  private cameraShake = 0;
  private hitStopTimer = 0;
  private fireEmberAccum = 0;
  private runTeam: TeamId | null = null;
  private runPoints = 0;
  private replayTrailStyle: BallTrailStyle = 'none';
  private replayCameraStyle: 'baseline' | 'rimOverhead' | 'courtsideFollow' = 'baseline';
  private replayCountIndex = 0;

  private callout: PlayCallout | null = null;
  private calloutIdCounter = 1;
  private shotFeedback: ShotFeedback | null = null;

  // Instant Replay ring buffer (pre-allocated once, zero GC during gameplay)
  private replayBuffer: ReplayFrame[] = [];
  private replayHead = 0;
  private replayCount = 0;
  private replayClipFrames: ReplayFrame[] = [];
  private replayStartTime = 0;
  private replayEndTime = 0;
  private replayCursorTime = 0;
  private replayGoalTime = 0;
  private replaySwishTriggered = false;
  private replayTargetHoopX: number = COURT.HOOP_X;
  private replayShooterSideZ = 1;
  private replayInfo: HighlightReplayInfo | null = null;
  private pendingInboundTeam: TeamId = 'away';
  private homeQuarterFouls = 0;
  private awayQuarterFouls = 0;
  private shotFoulWindow: {
    shooterId: string;
    isRimAttack: boolean;
    isThree: boolean;
    timer: number;
  } | null = null;
  private pendingFoul: {
    shooterId: string;
    shooterTeam: TeamId;
    foulerId: string;
    foulerName: string;
    foulerNumber: number;
    isThree: boolean;
    wasMade: boolean;
    waitTimer: number;
  } | null = null;
  private ftState: {
    shooterId: string;
    team: TeamId;
    current: number;
    total: number;
    isAndOne: boolean;
    foulerName: string;
    foulerNumber: number;
    stage: 'ready' | 'aiRoutine' | 'inFlight' | 'postShot';
    timer: number;
    savedControlledId: string | null;
  } | null = null;

  private lastShotClockTickSec = -1;
  private screenState: {
    screenerId: string;
    defenderId: string;
    timer: number;
    bumped: boolean;
  } | null = null;
  private _screenSpotVec = new THREE.Vector3();
  private trapTimer = 0;
  private trapPlayerId: string | null = null;

  // Input state
  private keys = new Set<string>();
  private passQueued = false;
  private alleyOopQueued = false;
  private stealOrMoveQueued = false;
  private spinQueued = false;
  private stepEuroQueued = false;
  private pumpFakeQueued = false;
  private screenOrTrapQueued = false;
  private blockOrShootPressed = false;
  private spaceHoldTimer = 0;
  private spaceDownTime = 0;
  private spaceActionStarted = false;
  private switchQueued = false;

  // First-person camera look state
  private fpYaw = Math.PI / 2;
  private fpPitch = -0.04;
  private fpLookYawOffset = 0;
  private fpLookPitchOffset = 0;
  private fpDragging = false;
  private fpLastPointerX = 0;
  private fpLastPointerY = 0;
  private fpManualLookTimer = 0;

  // Loop management
  private frameId = 0;
  private lastTime = 0;
  private elapsed = 0;
  private hudThrottle = 0;
  private disposed = false;

  constructor(container: HTMLElement, callbacks: EngineCallbacks) {
    this.container = container;
    this.callbacks = callbacks;

    this.initScene();
    this.setupIntroPose();
    this.attachEvents();
    this.startLoop();
  }

  private detectSoftwareGl(): boolean {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  }

  private initScene(): void {
    this.isSoftwareGl = this.detectSoftwareGl();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2)
    );
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(width, height);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b0f17);
    this.scene.fog = new THREE.FogExp2(0x0b0f17, 0.015);

    this.camera = new THREE.PerspectiveCamera(46, width / height, 0.2, 160);
    this.camera.position.set(0, 9.2, 17.2);
    this.camera.lookAt(0, 1.2, 0);

    // Mandatory studio environment reflection
    const pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmremGenerator.fromScene(
      new RoomEnvironment(),
      0.04
    ).texture;
    pmremGenerator.dispose();

    // Balanced Arena Lighting Rig (warm key + cool fill + rim)
    const hemi = new THREE.HemisphereLight(0xcbd5e1, 0x1e293b, 0.72);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff1dc, 1.65);
    keyLight.position.set(6, 18, 10);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = 2048;
    keyLight.shadow.mapSize.height = 2048;
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 48;
    keyLight.shadow.camera.left = -18;
    keyLight.shadow.camera.right = 18;
    keyLight.shadow.camera.top = 12;
    keyLight.shadow.camera.bottom = -12;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    this.scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.75);
    rimLight.position.set(-10, 14, -14);
    this.scene.add(rimLight);

    if (!this.isSoftwareGl) {
      RectAreaLightUniformsLib.init();
      const overheadLightA = new THREE.RectAreaLight(0xfff4e0, 2.2, 18, 6);
      overheadLightA.position.set(0, 13.2, -5.5);
      overheadLightA.lookAt(0, 0, 0);
      this.scene.add(overheadLightA);

      const overheadLightB = new THREE.RectAreaLight(0xeef6ff, 1.8, 18, 6);
      overheadLightB.position.set(0, 13.2, 5.5);
      overheadLightB.lookAt(0, 0, 0);
      this.scene.add(overheadLightB);
    }

    const maxAnisotropy = this.renderer.capabilities.getMaxAnisotropy();
    this.arena = createArena(maxAnisotropy, this.isSoftwareGl);
    this.scene.add(this.arena.group);

    this.ballVisual = createBasketballMesh(maxAnisotropy);
    this.scene.add(this.ballVisual.mesh, this.ballVisual.shadow);

    this.vfx = new CourtVfx();
    this.scene.add(this.vfx.group);

    // Create 10 players & rigs
    const allAttrs = [...HOME_ROSTER, ...AWAY_ROSTER];
    this.players = allAttrs.map((a) => createPlayerEntity(a));
    this.players.forEach((p) => {
      const rig = createPlayerRig(p, maxAnisotropy);
      this.playerRigs.set(p.attr.id, rig);
      this.scene.add(rig.root);
    });

    this.ball = {
      pos: new THREE.Vector3(0, 1.5, 0),
      vel: new THREE.Vector3(),
      spin: new THREE.Vector3(),
      ownerId: null,
      lastTouchTeam: null,
      lastShooterId: null,
      lastAssisterId: null,
      isShotInFlight: false,
      isThreeAttempt: false,
      shotTargetTeam: null,
      isPassInFlight: false,
      isAlleyOop: false,
      isInboundPass: false,
      passTargetId: null,
      passProgress: 0,
      passStart: new THREE.Vector3(),
      passDuration: 0.4,
      rimHitCount: 0,
      hitBackboard: false,
      scoredThisFlight: false,
      pickupLockTimer: 0,
    };

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    // Pre-allocate instant replay ring buffer frames (zero GC during gameplay)
    this.replayBuffer = [];
    for (let i = 0; i < REPLAY_BUFFER_SIZE; i++) {
      this.replayBuffer.push({
        time: 0,
        ballX: 0,
        ballY: 1.5,
        ballZ: 0,
        ballRotX: 0,
        ballRotY: 0,
        ballRotZ: 0,
        trailStyle: 'none',
        players: this.players.map((p) => ({
          x: p.pos.x,
          z: p.pos.z,
          facing: p.facing,
          jumpY: 0,
          velX: 0,
          velZ: 0,
          action: 'idle',
          actionTimer: 0,
          isChargingShot: false,
          shotCharge: 0,
          dribblePhase: 0,
          dribbleHand: 1,
          dribbleMove: 'none',
          dribbleMoveTimer: 0,
          dribbleMoveDuration: 0.36,
          dribbleFromHand: 1,
          hasBall: false,
          isHoldingBall: false,
          isPivoting: false,
          isSettingScreen: false,
          pivotPhase: 0,
          callForPassTimer: 0,
          rimFinishType: 'none',
          rimFinishVariant: 'tomahawk',
          rimFinishTimer: 0,
          rimFinishDuration: 0.28,
          stunTimer: 0,
          fallTimer: 0,
          landingTimer: 0,
          celebrateTimer: 0,
        })),
      });
    }
  }

  public setupIntroPose(): void {
    this.phase = 'intro';
    this.isPaused = false;
    this.homeScore = 0;
    this.awayScore = 0;
    this.quarter = 1;
    this.clockSeconds = this.quarterLengthSeconds;
    this.shotClock = 24;
    this.callout = null;
    this.shotFeedback = null;
    this.blockOrShootPressed = false;
    this.spaceHoldTimer = 0;
    this.spaceActionStarted = false;
    this.homeQuarterFouls = 0;
    this.awayQuarterFouls = 0;
    this.shotFoulWindow = null;
    this.pendingFoul = null;
    this.ftState = null;
    this.inboundSpot = null;
    this.screenState = null;
    this.trapTimer = 0;
    this.trapPlayerId = null;
    this.lastShotClockTickSec = -1;
    this.clearReplayState();

    this.setupTipoffPositions();
    this.ball.ownerId = null;
    this.ball.isShotInFlight = false;
    this.ball.hitBackboard = false;
    this.ball.isPassInFlight = false;
    this.ball.isInboundPass = false;
    this.ball.pos.set(0, 1.4, 0);
    this.ball.vel.set(0, 0, 0);
    this.ball.spin.set(0.3, 0.8, 0);
    this.emitHud();
  }

  public startMatch(opts: {
    playerId: string;
    controlMode: ControlMode;
    difficulty: DifficultyLevel;
    teamStrength: TeamStrength;
    quarterSeconds: number;
    cameraMode: CameraMode;
  }): void {
    this.controlMode = opts.controlMode;
    this.difficulty = opts.difficulty;
    this.cameraMode = opts.cameraMode;
    this.setTeamStrength(opts.teamStrength);
    this.resetMatch(opts.quarterSeconds, opts.playerId);
    this.resetFirstPersonLook();
  }

  public setTeamStrength(strength: TeamStrength): void {
    this.teamStrength = strength;
    this.players.forEach((p) => {
      if (p.attr.team !== 'home') return;
      const base = HOME_ROSTER.find((r) => r.id === p.attr.id);
      if (!base) return;
      p.attr.speed = scaleSpeedForStrength(base.speed, strength);
      p.attr.threeRating = scaleAttributeForStrength(base.threeRating, strength);
      p.attr.midRating = scaleAttributeForStrength(base.midRating, strength);
      p.attr.finishRating = scaleAttributeForStrength(base.finishRating, strength);
      p.attr.defenseRating = scaleAttributeForStrength(base.defenseRating, strength);
      p.attr.passRating = scaleAttributeForStrength(base.passRating, strength);
    });
  }

  public resetMatch(
    quarterSeconds = this.quarterLengthSeconds,
    initialPlayerId = 'home-pg'
  ): void {
    this.quarterLengthSeconds = quarterSeconds;
    this.homeScore = 0;
    this.awayScore = 0;
    this.quarter = 1;
    this.clockSeconds = quarterSeconds;
    this.shotClock = 24;
    this.possession = 'home';
    this.isPaused = false;
    this.controlledPlayerId = initialPlayerId;
    this.shotFeedback = null;
    this.hitStopTimer = 0;
    this.runTeam = null;
    this.runPoints = 0;
    this.replayCountIndex = 0;
    this.homeQuarterFouls = 0;
    this.awayQuarterFouls = 0;
    this.shotFoulWindow = null;
    this.pendingFoul = null;
    this.ftState = null;
    this.inboundSpot = null;
    this.screenState = null;
    this.trapTimer = 0;
    this.trapPlayerId = null;
    this.lastShotClockTickSec = -1;
    this.clearReplayState();

    this.players.forEach((p) => {
      p.stats = {
        points: 0,
        assists: 0,
        rebounds: 0,
        steals: 0,
        blocks: 0,
        fgMade: 0,
        fgAttempted: 0,
        threeMade: 0,
        threeAttempted: 0,
        fouls: 0,
      };
      p.stamina = 100;
      p.streak = 0;
    });

    this.setupTipoff();
    this.pushCallout('Tip-Off', 'Metro vs Titans — Q1 Underway', 'neutral');
    this.emitHud();
  }

  private setupTipoffPositions(): void {
    const homePositions: Record<PositionRole, [number, number]> = {
      C: [-0.85, 0],
      PF: [-3.4, -2.5],
      SF: [-3.4, 2.5],
      SG: [-5.6, -4.4],
      PG: [-6.4, 0.2],
    };
    const awayPositions: Record<PositionRole, [number, number]> = {
      C: [0.85, 0],
      PF: [3.4, 2.5],
      SF: [3.4, -2.5],
      SG: [5.6, 4.4],
      PG: [6.4, -0.2],
    };

    this.players.forEach((p) => {
      const coords =
        p.attr.team === 'home'
          ? homePositions[p.attr.role]
          : awayPositions[p.attr.role];
      p.pos.set(coords[0], 0, coords[1]);
      p.vel.set(0, 0, 0);
      p.jumpY = 0;
      p.jumpVelY = 0;
      p.prevJumpY = 0;
      p.landingTimer = 0;
      p.celebrateTimer = 0;
      p.hasBall = false;
      p.isHoldingBall = false;
      p.usedHoldStepback = false;
      p.isPivoting = false;
      p.pivotPhase = 0;
      p.isChargingShot = false;
      p.shotCharge = 0;
      p.action = 'idle';
      p.dribbleMove = 'none';
      p.dribbleMoveTimer = 0;
      p.dribbleLatOffset = p.dribbleHand;
      p.rimFinishType = 'none';
      p.rimFinishTimer = 0;
      p.stunTimer = 0;
      p.fallTimer = 0;
      p.crossoverCooldown = 0;
      p.lastMoveDirX = 0;
      p.lastMoveDirZ = 0;
      p.isSettingScreen = false;
      p.screenRollTimer = 0;
      p.facing = p.attr.team === 'home' ? Math.PI / 2 : -Math.PI / 2;
    });
  }

  private setupTipoff(): void {
    this.phase = 'tipoff';
    this.phaseTimer = 0.65;
    this.screenState = null;
    this.trapTimer = 0;
    this.trapPlayerId = null;
    this.lastShotClockTickSec = -1;
    this.vfx.clear();

    this.setupTipoffPositions();

    this.ball.ownerId = null;
    this.ball.isShotInFlight = false;
    this.ball.hitBackboard = false;
    this.ball.isPassInFlight = false;
    this.ball.pos.set(0, 2.2, 0);
    this.ball.vel.set(0, 5.4, 0);
    this.ball.pickupLockTimer = 0.45;
  }

  private setupInbound(
    team: TeamId,
    options?: {
      foulX?: number;
      foulZ?: number;
      receiverId?: string;
      isFoul?: boolean;
      isMidcourt?: boolean;
    }
  ): void {
    this.clearReplayState();
    this.vfx.clear();
    const prevShotClock = this.shotClock;
    this.phase = 'inbound';
    this.inboundTeam = team;
    this.possession = team;
    this.shotFoulWindow = null;
    this.pendingFoul = null;
    this.screenState = null;
    this.trapTimer = 0;
    this.trapPlayerId = null;
    this.lastShotClockTickSec = -1;
    this.blockOrShootPressed = false;
    this.spaceHoldTimer = 0;
    this.spaceActionStarted = false;
    this.passQueued = false;

    const attackDir = getAttackingSide(team);
    const backSide = -attackDir;
    const isSpotInbound =
      options?.foulX !== undefined && options?.foulZ !== undefined;
    const isMidcourt = Boolean(options?.isMidcourt);

    const teamPlayers = this.players.filter((p) => p.attr.team === team);
    const defPlayers = this.players.filter((p) => p.attr.team !== team);

    const receiver =
      (options?.receiverId
        ? teamPlayers.find((p) => p.attr.id === options.receiverId)
        : undefined) ??
      teamPlayers.find((p) => p.attr.role === 'PG') ??
      teamPlayers[0];

    const inboundRoleOrder: PositionRole[] = isSpotInbound || isMidcourt
      ? ['SF', 'PF', 'SG', 'C', 'PG']
      : ['C', 'PF', 'SF', 'SG', 'PG'];
    let inbounder = teamPlayers.find((p) => p.attr.id !== receiver.attr.id) ?? teamPlayers[0];
    for (const role of inboundRoleOrder) {
      const candidate = teamPlayers.find(
        (p) => p.attr.role === role && p.attr.id !== receiver.attr.id
      );
      if (candidate) {
        inbounder = candidate;
        break;
      }
    }

    this.players.forEach((p) => {
      p.vel.set(0, 0, 0);
      p.jumpY = 0;
      p.jumpVelY = 0;
      p.prevJumpY = 0;
      p.landingTimer = 0;
      p.celebrateTimer = 0;
      p.hasBall = false;
      p.isHoldingBall = false;
      p.usedHoldStepback = false;
      p.isPivoting = false;
      p.pivotPhase = 0;
      p.isChargingShot = false;
      p.shotCharge = 0;
      p.action = 'idle';
      p.actionTimer = 0;
      p.stunTimer = 0;
      p.fallTimer = 0;
      p.crossoverCooldown = 0;
      p.lastMoveDirX = 0;
      p.lastMoveDirZ = 0;
      p.dribbleMove = 'none';
      p.dribbleMoveTimer = 0;
      p.dribbleLatOffset = p.dribbleHand;
      p.rimFinishType = 'none';
      p.rimFinishTimer = 0;
      p.callForPassTimer = 0;
      p.isSettingScreen = false;
      p.screenRollTimer = 0;
    });

    const othersOff = teamPlayers.filter(
      (p) => p.attr.id !== inbounder.attr.id && p.attr.id !== receiver.attr.id
    );

    let inboundKind: 'baseline' | 'sideline' = 'baseline';

    if (isSpotInbound) {
      const fx = options?.foulX ?? 0;
      const fz = options?.foulZ ?? 0;
      const sideZ = fz >= 0 ? 1 : -1;
      const nearOffensiveBaseline =
        Math.abs(fx) > COURT.HALF_LENGTH - 2.0 && Math.sign(fx) === attackDir;

      if (nearOffensiveBaseline) {
        inboundKind = 'baseline';
        inbounder.pos.set(attackDir * (COURT.HALF_LENGTH + 0.56), 0, sideZ * 3.6);
        receiver.pos.set(attackDir * (COURT.HALF_LENGTH - 2.7), 0, sideZ * 3.1);
      } else {
        inboundKind = 'sideline';
        const clampX = THREE.MathUtils.clamp(
          fx,
          -COURT.HALF_LENGTH + 1.8,
          COURT.HALF_LENGTH - 1.8
        );
        inbounder.pos.set(clampX, 0, sideZ * (COURT.HALF_WIDTH + 0.58));
        const recvX = THREE.MathUtils.clamp(
          clampX - attackDir * 0.55,
          -COURT.HALF_LENGTH + 1.5,
          COURT.HALF_LENGTH - 1.5
        );
        const recvZ = sideZ * (COURT.HALF_WIDTH - 2.4);
        receiver.pos.set(recvX, 0, recvZ);
      }

      const inFrontcourt =
        attackDir === 1 ? inbounder.pos.x >= -1.0 : inbounder.pos.x <= 1.0;
      const spacingSpots: Array<[number, number]> = inFrontcourt
        ? [
            [attackDir * 4.5, -sideZ * 4.8],
            [attackDir * 9.6, -sideZ * 5.6],
            [attackDir * 9.8, sideZ * 1.4],
            [attackDir * 2.2, 0.0],
          ]
        : [
            [attackDir * 2.4, -sideZ * 4.6],
            [attackDir * 6.5, sideZ * 4.5],
            [attackDir * 9.4, -sideZ * 3.8],
            [-attackDir * 2.4, -sideZ * 3.2],
          ];

      let spotIdx = 0;
      for (const mate of othersOff) {
        while (spotIdx < spacingSpots.length - 1) {
          const [sx, sz] = spacingSpots[spotIdx];
          if (Math.hypot(sx - receiver.pos.x, sz - receiver.pos.z) >= 2.2) break;
          spotIdx++;
        }
        const [sx, sz] = spacingSpots[Math.min(spotIdx, spacingSpots.length - 1)];
        mate.pos.set(sx, 0, sz);
        mate.facing = attackDir === 1 ? Math.PI / 2 : -Math.PI / 2;
        spotIdx++;
      }

      const hoopX = attackDir * COURT.HOOP_X;
      for (const def of defPlayers) {
        const matchup =
          teamPlayers.find((o) => o.attr.role === def.attr.role) ?? receiver;
        const anchor = matchup.attr.id === inbounder.attr.id ? receiver : matchup;
        const toHoopX = hoopX - anchor.pos.x;
        const toHoopZ = -anchor.pos.z;
        const len = Math.hypot(toHoopX, toHoopZ) || 1;
        const cushion = anchor.attr.id === receiver.attr.id ? 2.15 : 1.75;
        def.pos.set(
          THREE.MathUtils.clamp(
            anchor.pos.x + (toHoopX / len) * cushion,
            -COURT.HALF_LENGTH + 0.65,
            COURT.HALF_LENGTH - 0.65
          ),
          0,
          THREE.MathUtils.clamp(
            anchor.pos.z + (toHoopZ / len) * cushion,
            -COURT.HALF_WIDTH + 0.65,
            COURT.HALF_WIDTH - 0.65
          )
        );
        def.facing = Math.atan2(
          inbounder.pos.x - def.pos.x,
          inbounder.pos.z - def.pos.z
        );
      }
    } else if (isMidcourt) {
      inboundKind = 'sideline';
      inbounder.pos.set(0, 0, COURT.HALF_WIDTH + 0.58);
      receiver.pos.set(-attackDir * 1.1, 0, COURT.HALF_WIDTH - 2.6);
      const midSpots: Array<[number, number]> = [
        [attackDir * 3.8, -4.6],
        [attackDir * 7.8, 4.4],
        [attackDir * 9.2, -2.8],
        [-attackDir * 3.4, -2.5],
      ];
      othersOff.forEach((mate, idx) => {
        const [sx, sz] = midSpots[idx % midSpots.length];
        mate.pos.set(sx, 0, sz);
        mate.facing = attackDir === 1 ? Math.PI / 2 : -Math.PI / 2;
      });
      defPlayers.forEach((def) => {
        const matchup =
          teamPlayers.find((o) => o.attr.role === def.attr.role) ?? receiver;
        const anchor = matchup.attr.id === inbounder.attr.id ? receiver : matchup;
        def.pos.set(
          THREE.MathUtils.clamp(
            anchor.pos.x + attackDir * 2.2,
            -COURT.HALF_LENGTH + 0.65,
            COURT.HALF_LENGTH - 0.65
          ),
          0,
          THREE.MathUtils.clamp(
            anchor.pos.z * 0.85,
            -COURT.HALF_WIDTH + 0.65,
            COURT.HALF_WIDTH - 0.65
          )
        );
        def.facing = Math.atan2(
          inbounder.pos.x - def.pos.x,
          inbounder.pos.z - def.pos.z
        );
      });
    } else {
      // Standard baseline inbound after made basket or final free throw
      inboundKind = 'baseline';
      inbounder.pos.set(backSide * (COURT.HALF_LENGTH + 0.56), 0, 1.85);
      receiver.pos.set(backSide * (COURT.HALF_LENGTH - 2.3), 0, 0.15);

      const baseSpots: Array<[number, number]> = [
        [backSide * 6.2, -4.6],
        [backSide * 6.2, 4.6],
        [-backSide * 1.8, -3.0],
        [-backSide * 0.5, 3.2],
      ];
      othersOff.forEach((mate, idx) => {
        const [sx, sz] = baseSpots[idx % baseSpots.length];
        mate.pos.set(sx, 0, sz);
        mate.facing = attackDir === 1 ? Math.PI / 2 : -Math.PI / 2;
      });

      defPlayers.forEach((def) => {
        if (def.attr.role === 'PG') {
          def.pos.set(backSide * 4.2, 0, 0);
        } else if (def.attr.role === 'SG') {
          def.pos.set(-backSide * 3.5, 0, -4.2);
        } else if (def.attr.role === 'SF') {
          def.pos.set(-backSide * 3.5, 0, 4.2);
        } else if (def.attr.role === 'PF') {
          def.pos.set(-backSide * 7.5, 0, -2.5);
        } else {
          def.pos.set(-backSide * 9.5, 0, 1.0);
        }
        def.facing = attackDir === 1 ? -Math.PI / 2 : Math.PI / 2;
      });
    }

    inbounder.facing = Math.atan2(
      receiver.pos.x - inbounder.pos.x,
      receiver.pos.z - inbounder.pos.z
    );
    receiver.facing = Math.atan2(
      inbounder.pos.x - receiver.pos.x,
      inbounder.pos.z - receiver.pos.z
    );
    receiver.callForPassTimer = 0.9;

    this.inboundSpot = {
      kind: inboundKind,
      inbounderId: inbounder.attr.id,
      receiverId: receiver.attr.id,
    };
    this.phaseTimer = isSpotInbound ? 0.85 : 0.72;

    this.assignBallToPlayer(inbounder);
    inbounder.isHoldingBall = true;

    if (options?.isFoul) {
      const inFrontcourt =
        attackDir === 1
          ? (options.foulX ?? 0) >= 0
          : (options.foulX ?? 0) <= 0;
      this.shotClock = inFrontcourt ? Math.max(prevShotClock, 14) : 24;
    } else {
      this.shotClock = 24;
    }

    if (this.controlMode === 'auto' && team === 'home') {
      this.controlledPlayerId = receiver.attr.id;
    }
  }

  private assignBallToPlayer(p: PlayerEntity): void {
    this.players.forEach((m) => {
      m.hasBall = false;
      m.isHoldingBall = false;
      m.usedHoldStepback = false;
      m.isPivoting = false;
      m.pivotPhase = 0;
      m.dribbleMove = 'none';
      m.dribbleMoveTimer = 0;
      m.isSettingScreen = false;
    });
    p.hasBall = true;
    p.isHoldingBall = false;
    p.usedHoldStepback = false;
    p.isPivoting = false;
    p.pivotPhase = 0;
    p.isSettingScreen = false;
    p.screenRollTimer = 0;
    p.dribbleLatOffset = p.dribbleHand;
    p.dribblePhase = Math.PI;
    p.lastTouchTime = this.elapsed;
    this.ball.ownerId = p.attr.id;
    this.ball.isPassInFlight = false;
    this.ball.isAlleyOop = false;
    this.ball.isInboundPass = false;
    this.ball.passTargetId = null;
    this.ball.isShotInFlight = false;
    this.ball.hitBackboard = false;
    this.ball.scoredThisFlight = false;

    if (this.ball.lastTouchTeam !== p.attr.team) {
      this.shotClock = 24;
      this.lastShotClockTickSec = -1;
    }
    this.ball.lastTouchTeam = p.attr.team;
    this.possession = p.attr.team;

    if (this.phase !== 'inbound' && this.controlMode === 'auto' && p.attr.team === 'home') {
      this.controlledPlayerId = p.attr.id;
    }
  }

  private pushCallout(
    title: string,
    subtitle: string,
    team: TeamId | 'neutral'
  ): void {
    this.callout = {
      id: this.calloutIdCounter++,
      title,
      subtitle,
      team,
      timestamp: performance.now(),
    };
  }

  private resetFirstPersonLook(): void {
    const controlled = this.getControlledPlayer();
    this.fpYaw = controlled ? controlled.facing : Math.PI / 2;
    this.fpPitch = -0.04;
    this.fpLookYawOffset = 0;
    this.fpLookPitchOffset = 0;
    this.fpManualLookTimer = 0;
    this.fpDragging = false;
  }

  public setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    if (mode === 'firstPerson') {
      this.resetFirstPersonLook();
    }
    this.emitHud();
  }

  public setControlMode(mode: ControlMode): void {
    this.controlMode = mode;
    this.emitHud();
  }

  public selectControlledPlayer(playerId: string): void {
    const found = this.players.find(
      (p) => p.attr.id === playerId && p.attr.team === 'home'
    );
    if (found) {
      this.controlledPlayerId = found.attr.id;
      this.emitHud();
    }
  }

  public setDifficulty(diff: DifficultyLevel): void {
    this.difficulty = diff;
    this.emitHud();
  }

  public setQuarterLength(seconds: number): void {
    this.resetMatch(seconds);
  }

  public togglePause(): void {
    this.isPaused = !this.isPaused;
    this.emitHud();
  }

  public cycleCamera(): void {
    const order: CameraMode[] = [
      'broadcast',
      'action2k',
      'sideline',
      'overhead',
      'firstPerson',
    ];
    const idx = order.indexOf(this.cameraMode);
    this.cameraMode = order[(idx + 1) % order.length];
    if (this.cameraMode === 'firstPerson') {
      this.resetFirstPersonLook();
    }
    this.emitHud();
  }

  public cycleControlledPlayer(): void {
    const home = this.players.filter((p) => p.attr.team === 'home');
    const idx = home.findIndex((p) => p.attr.id === this.controlledPlayerId);
    this.controlledPlayerId = home[(idx + 1) % home.length].attr.id;
    this.emitHud();
  }

  private attachEvents(): void {
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);

    this.renderer.domElement.addEventListener(
      'pointerdown',
      this.handlePointerDown
    );
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerUp);

    this.renderer.domElement.addEventListener(
      'webglcontextlost',
      this.handleContextLost
    );
    this.renderer.domElement.addEventListener(
      'webglcontextrestored',
      this.handleContextRestored
    );
  }

  private handlePointerDown = (e: PointerEvent) => {
    if (
      this.cameraMode !== 'firstPerson' ||
      this.phase === 'intro' ||
      this.phase === 'replay'
    ) {
      return;
    }
    this.fpDragging = true;
    this.fpLastPointerX = e.clientX;
    this.fpLastPointerY = e.clientY;
  };

  private handlePointerMove = (e: PointerEvent) => {
    if (!this.fpDragging || this.cameraMode !== 'firstPerson') return;
    const dx = e.clientX - this.fpLastPointerX;
    const dy = e.clientY - this.fpLastPointerY;
    this.fpLastPointerX = e.clientX;
    this.fpLastPointerY = e.clientY;
    this.fpLookYawOffset = THREE.MathUtils.clamp(
      this.fpLookYawOffset - dx * 0.0055,
      -1.35,
      1.35
    );
    this.fpLookPitchOffset = THREE.MathUtils.clamp(
      this.fpLookPitchOffset - dy * 0.0045,
      -0.55,
      0.55
    );
    this.fpManualLookTimer = 1.6;
  };

  private handlePointerUp = () => {
    this.fpDragging = false;
  };

  private handleContextLost = (e: Event) => {
    e.preventDefault();
    this.callbacks.onWebglContextChange?.(true);
  };

  private handleContextRestored = () => {
    this.callbacks.onWebglContextChange?.(false);
  };

  private handleResize = () => {
    if (this.disposed) return;
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  };

  private handleKeyDown = (e: KeyboardEvent) => {
    soundEngine.unlock();
    if (this.phase === 'intro') return;
    const code = e.code;

    if (
      code === 'Space' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Tab' ||
      code === 'Enter' ||
      code === 'Escape'
    ) {
      if (code !== 'Enter' && code !== 'Escape') {
        e.preventDefault();
      }
      if (document.activeElement instanceof HTMLButtonElement) {
        document.activeElement.blur();
      }
    }

    // Skip highlight replay cleanly on Space, Enter, or Escape
    if (
      (this.phase === 'replay' || this.phase === 'scored') &&
      !e.repeat &&
      (code === 'Space' || code === 'Enter' || code === 'Escape')
    ) {
      e.preventDefault();
      this.skipReplay();
      return;
    }

    if (code === 'Space' && !e.repeat) {
      this.blockOrShootPressed = true;
      this.spaceHoldTimer = 0;
      this.spaceDownTime = performance.now();
      this.spaceActionStarted = false;
    }
    if (code === 'KeyE' && !e.repeat) {
      this.passQueued = true;
      this.alleyOopQueued = e.shiftKey;
    }
    if (code === 'KeyQ' && !e.repeat) {
      this.stealOrMoveQueued = true;
    }
    if (code === 'KeyR' && !e.repeat) {
      this.spinQueued = true;
    }
    if (code === 'KeyF' && !e.repeat) {
      this.stepEuroQueued = true;
    }
    if (code === 'KeyX' && !e.repeat) {
      this.pumpFakeQueued = true;
    }
    if (code === 'KeyG' && !e.repeat) {
      this.screenOrTrapQueued = true;
    }
    if (code === 'Tab' && !e.repeat && this.phase !== 'freethrow') {
      this.switchQueued = true;
    }
    if (code === 'KeyC' && !e.repeat) {
      this.cycleCamera();
    }
    if (code === 'KeyP' && !e.repeat) {
      this.togglePause();
    }
    // Quick 1-5 player switching
    if (
      this.phase !== 'freethrow' &&
      ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5'].includes(code)
    ) {
      const idx = Number(code.replace('Digit', '')) - 1;
      const home = this.players.filter((p) => p.attr.team === 'home');
      if (home[idx]) {
        this.controlledPlayerId = home[idx].attr.id;
        this.emitHud();
      }
    }

    this.keys.add(code);
  };

  private handleKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
    if (e.code === 'Space') {
      this.blockOrShootPressed = false;
      if (this.phase === 'freethrow' && this.ftState?.stage === 'ready') {
        const shooter = this.players.find((m) => m.attr.id === this.ftState?.shooterId);
        if (shooter && shooter.isChargingShot) {
          this.releaseFreeThrowShot();
        }
        this.spaceHoldTimer = 0;
        this.spaceDownTime = 0;
        this.spaceActionStarted = false;
        return;
      }
      const controlled = this.getControlledPlayer();
      if (controlled && controlled.hasBall) {
        if (controlled.isChargingShot) {
          this.releasePlayerShot(controlled, true);
        } else if (
          this.phase === 'live' &&
          !this.isPaused &&
          !this.spaceActionStarted &&
          controlled.rimFinishType === 'none' &&
          !controlled.isHoldingBall
        ) {
          controlled.isHoldingBall = true;
          controlled.usedHoldStepback = false;
          controlled.isPivoting = false;
          controlled.dribbleMove = 'none';
          controlled.dribbleMoveTimer = 0;
          controlled.vel.multiplyScalar(0.12);
          soundEngine.playSqueak();
          this.emitHud();
        }
      }
      this.spaceHoldTimer = 0;
      this.spaceDownTime = 0;
      this.spaceActionStarted = false;
    }
  };

  private getControlledPlayer(): PlayerEntity {
    return (
      this.players.find((p) => p.attr.id === this.controlledPlayerId) ||
      this.players[0]
    );
  }

  private releasePlayerShot(p: PlayerEntity, isHuman: boolean): void {
    p.isChargingShot = false;
    p.isHoldingBall = false;
    p.usedHoldStepback = false;
    p.isPivoting = false;
    p.pivotPhase = 0;
    p.dribbleMove = 'none';
    p.dribbleMoveTimer = 0;

    const targetHoopX = getAttackingSide(p.attr.team) * COURT.HOOP_X;
    const toHoopX = targetHoopX - p.pos.x;
    const toHoopZ = -p.pos.z;
    const toHoopLen = Math.hypot(toHoopX, toHoopZ) || 1;
    const hoopDirX = toHoopX / toHoopLen;
    const hoopDirZ = toHoopZ / toHoopLen;

    let isFadeaway = false;
    if (isHuman && toHoopLen > 3.1) {
      const move = this.getCameraMoveInput();
      const moveDot = move.x * hoopDirX + move.z * hoopDirZ;
      if (moveDot < -0.35) {
        isFadeaway = true;
        p.vel.set(-hoopDirX * 2.25, 0, -hoopDirZ * 2.25);
      }
    }

    p.action = isFadeaway ? 'fadeaway' : 'shooting';
    p.actionTimer = 0.48;
    p.jumpVelY = Math.max(p.jumpVelY, isFadeaway ? 4.4 : 4.25);
    const defenders = this.players.filter((m) => m.attr.team !== p.attr.team);
    const diffMod =
      this.difficulty === 'rookie'
        ? 0.88
        : this.difficulty === 'allstar'
          ? 1.06
          : 0.97;

    // Face the hoop cleanly
    p.facing = Math.atan2(toHoopX, toHoopZ);

    const isThree = isThreePointPosition(p.pos, p.attr.team);
    const fouledAtRelease = this.evaluateShootingFoul(p, toHoopLen < 3.1, isThree);

    const feedback = launchShotBall(
      this.ball,
      p,
      defenders,
      p.shotCharge,
      isHuman,
      diffMod,
      fouledAtRelease ? 0.5 : undefined
    );
    p.shotCharge = 0;

    if (isHuman) {
      this.shotFeedback = {
        ...feedback,
        timestamp: performance.now(),
      };
      if (feedback.quality === 'perfect') {
        soundEngine.playGreenRelease();
        this.vfx.emitShockwave(p.pos.x, p.pos.z, 0x10b981, 1.9, 0.36);
      }
    }

    if (!this.pendingFoul) {
      this.shotFoulWindow = {
        shooterId: p.attr.id,
        isRimAttack: toHoopLen < 3.1,
        isThree,
        timer: 0.28,
      };
    }
  }

  private startRimFinish(p: PlayerEntity, type: 'dunk' | 'layup'): void {
    p.isChargingShot = false;
    p.isHoldingBall = false;
    p.usedHoldStepback = false;
    p.isPivoting = false;
    p.pivotPhase = 0;
    p.dribbleMove = 'none';
    p.dribbleMoveTimer = 0;
    p.shotCharge = 0;
    p.rimFinishType = type;

    if (type === 'dunk') {
      const dunkVariants: RimFinishVariant[] = ['tomahawk', 'windmill', 'twoHand'];
      p.rimFinishVariant =
        dunkVariants[Math.floor(Math.random() * dunkVariants.length)];
      p.rimFinishDuration = p.rimFinishVariant === 'windmill' ? 0.34 : 0.27;
      p.rimFinishTimer = p.rimFinishDuration;
      p.action = 'dunking';
      p.actionTimer = p.rimFinishDuration + 0.38;
      p.jumpVelY = p.rimFinishVariant === 'windmill' ? 5.15 : 4.9;
    } else {
      const layupVariants: RimFinishVariant[] =
        Math.abs(p.pos.z) > 2.2
          ? ['reverse', 'fingerRoll', 'scoop']
          : ['fingerRoll', 'scoop'];
      p.rimFinishVariant =
        layupVariants[Math.floor(Math.random() * layupVariants.length)];
      p.rimFinishDuration = 0.22;
      p.rimFinishTimer = p.rimFinishDuration;
      p.action = 'layup';
      p.actionTimer = 0.54;
      p.jumpVelY = 4.25;
    }

    const attackSide = getAttackingSide(p.attr.team);
    const targetX =
      attackSide * COURT.HOOP_X - attackSide * (type === 'dunk' ? 0.46 : 0.95);
    const targetZ = type === 'dunk' ? 0 : p.pos.z * 0.45;
    p.facing = Math.atan2(attackSide * COURT.HOOP_X - p.pos.x, -p.pos.z);

    const dur = Math.max(0.15, p.rimFinishTimer);
    p.vel.set(
      THREE.MathUtils.clamp((targetX - p.pos.x) / dur, -7.8, 7.8),
      0,
      THREE.MathUtils.clamp((targetZ - p.pos.z) / dur, -7.8, 7.8)
    );
    this.vfx.emitDustPuff(
      p.pos.x,
      p.pos.z,
      Math.sin(p.facing),
      Math.cos(p.facing),
      7,
      0xfef08a
    );
    soundEngine.playSqueak();
  }

  private completeRimFinish(p: PlayerEntity, isHuman: boolean): void {
    const finishType = p.rimFinishType;
    p.rimFinishType = 'none';
    p.rimFinishTimer = 0;

    if (!p.hasBall || finishType === 'none') return;

    const wasFouled =
      Boolean(this.pendingFoul) || this.evaluateShootingFoul(p, true, false);

    if (finishType === 'dunk') {
      const dunkRimOut = wasFouled && Math.random() >= 0.5;
      launchDunkBall(this.ball, p, dunkRimOut);
      const arenaHoop =
        p.attr.team === 'home' ? this.arena.hoopRight : this.arena.hoopLeft;
      if (dunkRimOut) {
        arenaHoop.rimFlexTimer = 0.52;
        this.hitStopTimer = 0.04;
        this.cameraShake = 0.22;
        if (isHuman) {
          this.shotFeedback = {
            label: 'Fouled at Rim',
            quality: 'contested',
            timestamp: performance.now(),
          };
        }
      } else {
        arenaHoop.rimFlexTimer = 0.62;
        arenaHoop.netSwishTimer = 0.72;
        arenaHoop.netSwishStrength = 1.15;
        arenaHoop.ledColorHex = p.attr.team === 'home' ? 0xf59e0b : 0xef4444;
        arenaHoop.ledTimer = 1.1;

        const hoopX = arenaHoop.rimCenter.x;
        const dunkHex = p.attr.team === 'home' ? 0xf59e0b : 0xef4444;
        this.vfx.emitBlockSparks(hoopX, COURT.RIM_Y, 0);
        this.vfx.emitConfettiBurst(hoopX, COURT.RIM_Y + 0.1, 0, dunkHex);
        this.vfx.emitShockwave(hoopX, 0, dunkHex, 3.6, 0.55);
        soundEngine.playDunkSlam();
        this.hitStopTimer = 0.055;
        this.cameraShake = 0.36;
        this.triggerCrowdCheer(2.4, true, p.attr.team, 'cheer', true);

        const dunkLabel =
          p.rimFinishVariant === 'windmill'
            ? 'WINDMILL SLAM!'
            : p.rimFinishVariant === 'twoHand'
              ? 'TWO-HAND THUNDER!'
              : 'TOMAHAWK SLAM!';
        this.pushCallout(
          dunkLabel,
          `#${p.attr.number} ${p.attr.name} shakes the stanchion`,
          p.attr.team
        );
        if (isHuman) {
          this.shotFeedback = {
            label: 'Poster Slam',
            quality: 'perfect',
            timestamp: performance.now(),
          };
        }
      }
    } else {
      const defenders = this.players.filter((m) => m.attr.team !== p.attr.team);
      const diffMod =
        this.difficulty === 'rookie'
          ? 0.88
          : this.difficulty === 'allstar'
            ? 1.06
            : 0.97;
      const feedback = launchLayupBall(
        this.ball,
        p,
        defenders,
        isHuman,
        diffMod,
        wasFouled ? 0.5 : undefined
      );
      if (isHuman) {
        this.shotFeedback = {
          ...feedback,
          timestamp: performance.now(),
        };
      }
    }
  }

  private recordFoul(fouler: PlayerEntity): number {
    fouler.stats.fouls += 1;
    if (fouler.attr.team === 'home') {
      this.homeQuarterFouls += 1;
      return this.homeQuarterFouls;
    }
    this.awayQuarterFouls += 1;
    return this.awayQuarterFouls;
  }

  private callShootingFoul(
    shooter: PlayerEntity,
    fouler: PlayerEntity,
    isThree: boolean,
    immediateWait = false
  ): void {
    if (this.pendingFoul) return;
    const teamFouls = this.recordFoul(fouler);
    soundEngine.playWhistle();
    fouler.stunTimer = Math.max(fouler.stunTimer, 0.58);
    this.vfx.emitShockwave(shooter.pos.x, shooter.pos.z, 0xfbbf24, 1.85, 0.36);
    this.pendingFoul = {
      shooterId: shooter.attr.id,
      shooterTeam: shooter.attr.team,
      foulerId: fouler.attr.id,
      foulerName: fouler.attr.name,
      foulerNumber: fouler.attr.number,
      isThree,
      wasMade: false,
      waitTimer: immediateWait ? 0.72 : 0,
    };
    this.shotFoulWindow = null;
    this.pushCallout(
      'WHISTLE — FOUL!',
      `#${fouler.attr.number} ${fouler.attr.name} (${teamFouls} fls) fouls #${shooter.attr.number} ${shooter.attr.name}`,
      shooter.attr.team
    );
    this.emitHud();
  }

  private evaluateShootingFoul(
    shooter: PlayerEntity,
    isRimAttack: boolean,
    isThree: boolean
  ): boolean {
    if (this.pendingFoul) return false;
    const maxFoulDist = isRimAttack ? 1.85 : 1.65;
    let bestDef: PlayerEntity | null = null;
    let bestDist = maxFoulDist;

    for (const def of this.players) {
      if (def.attr.team === shooter.attr.team || def.fallTimer > 0) continue;
      const dist = Math.hypot(def.pos.x - shooter.pos.x, def.pos.z - shooter.pos.z);
      if (dist < bestDist) {
        bestDist = dist;
        bestDef = def;
      }
    }

    if (!bestDef) return false;

    const baseChance = isRimAttack
      ? bestDist < 1.15
        ? 0.34
        : 0.18
      : bestDist < 1.1
        ? 0.24
        : 0.12;
    const contactBonus =
      bestDef.jumpY > 0.08 || bestDef.stunTimer > 0.08 || bestDef.action === 'stealing'
        ? 0.22
        : Math.hypot(bestDef.vel.x, bestDef.vel.z) > 2.0
          ? 0.09
          : 0;
    const disciplineMod = (0.8 - bestDef.attr.defenseRating) * 0.12;
    const foulChance = THREE.MathUtils.clamp(
      baseChance + contactBonus + disciplineMod,
      0.1,
      0.68
    );

    if (Math.random() < foulChance) {
      this.callShootingFoul(shooter, bestDef, isThree, false);
      return true;
    }
    return false;
  }

  private initiatePass(
    passer: PlayerEntity,
    target: PlayerEntity,
    isAlleyOop = false,
    isInboundPass = false
  ): void {
    passer.hasBall = false;
    passer.isHoldingBall = false;
    passer.usedHoldStepback = false;
    passer.isPivoting = false;
    passer.pivotPhase = 0;
    passer.dribbleMove = 'none';
    passer.dribbleMoveTimer = 0;
    passer.action = 'passing';
    passer.actionTimer = 0.25;
    passer.facing = Math.atan2(
      target.pos.x - passer.pos.x,
      target.pos.z - passer.pos.z
    );

    this.ball.ownerId = null;
    this.ball.isPassInFlight = true;
    this.ball.isAlleyOop = isAlleyOop;
    this.ball.isInboundPass = isInboundPass;
    this.ball.passTargetId = target.attr.id;
    this.ball.lastAssisterId = isInboundPass ? null : passer.attr.id;
    this.ball.isShotInFlight = false;
    this.ball.passStart.set(
      passer.pos.x,
      passer.attr.height * 0.72,
      passer.pos.z
    );
    this.ball.pos.copy(this.ball.passStart);
    this.ball.passProgress = 0;
    const dist = Math.hypot(
      target.pos.x - passer.pos.x,
      target.pos.z - passer.pos.z
    );
    this.ball.passDuration = isAlleyOop
      ? THREE.MathUtils.clamp(0.38 + dist * 0.036, 0.42, 0.72)
      : THREE.MathUtils.clamp(0.16 + dist * 0.036, 0.2, 0.62);
    this.ball.lastTouchTeam = passer.attr.team;
    soundEngine.playPassWhoosh(isAlleyOop);
  }

  private startLoop(): void {
    this.lastTime = performance.now();
    const tick = () => {
      if (this.disposed) return;

      const now = performance.now();
      const rawDt = (now - this.lastTime) / 1000;
      this.lastTime = now;
      const dt = Math.min(0.05, Math.max(0.001, rawDt));

      if (!this.isPaused) {
        this.stepSimulation(dt);
      }

      this.updateCamera(dt);
      this.updateVisuals(dt);
      if (
        !this.isPaused &&
        (this.phase === 'live' || this.phase === 'scored')
      ) {
        this.recordReplayFrame();
      }
      this.renderer.render(this.scene, this.camera);

      this.hudThrottle += dt;
      if (this.hudThrottle >= 0.065) {
        this.hudThrottle = 0;
        this.emitHud();
      }

      if (this.isSoftwareGl) {
        this.afterDraw(tick);
      } else {
        this.frameId = requestAnimationFrame(tick);
      }
    };

    if (this.isSoftwareGl) {
      this.afterDraw(tick);
    } else {
      this.frameId = requestAnimationFrame(tick);
    }
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private stepSimulation(dt: number): void {
    this.elapsed += dt;
    if (this.crowdExciteTimer > 0) {
      this.crowdExciteTimer = Math.max(0, this.crowdExciteTimer - dt);
    }

    if (this.switchQueued) {
      this.switchQueued = false;
      this.cycleControlledPlayer();
    }

    // Handle Phase Transitions
    if (
      this.phase === 'intro' ||
      this.phase === 'quarterEnd' ||
      this.phase === 'gameOver'
    ) {
      return;
    }

    if (this.phase === 'scored') {
      this.phaseTimer -= dt;
      for (const p of this.players) {
        p.stunTimer = Math.max(0, p.stunTimer - dt);
        p.fallTimer = Math.max(0, p.fallTimer - dt);
        p.celebrateTimer = Math.max(0, p.celebrateTimer - dt);
        p.landingTimer = Math.max(0, p.landingTimer - dt);
        if (p.actionTimer > 0) {
          p.actionTimer -= dt;
          if (p.actionTimer <= 0) p.action = 'idle';
        }
        this.stepJumpPhysics(p, dt);
      }
      // Let ball fall through net & bounce naturally while players celebrate
      stepBallPhysics(this.ball, this.arena.hoopLeft, this.arena.hoopRight, dt);
      if (this.phaseTimer <= 0) {
        this.startReplayClip();
      }
      return;
    }

    if (this.phase === 'replay') {
      this.replayCursorTime += dt * 0.72;
      if (!this.replaySwishTriggered && this.replayCursorTime >= this.replayGoalTime) {
        this.replaySwishTriggered = true;
        const hoop =
          this.replayTargetHoopX > 0
            ? this.arena.hoopRight
            : this.arena.hoopLeft;
        hoop.netSwishTimer = 0.72;
        hoop.netSwishStrength = 1.08;
        hoop.rimFlexTimer = 0.48;
        const teamHex =
          this.replayInfo?.team === 'home' ? 0xf59e0b : 0xef4444;
        hoop.ledColorHex = teamHex;
        hoop.ledTimer = 1.0;
        this.vfx.emitSwishBurst(
          hoop.rimCenter.x,
          COURT.RIM_Y,
          0,
          this.replayInfo?.points === 3,
          teamHex
        );
        this.vfx.emitShockwave(
          hoop.rimCenter.x,
          0,
          teamHex,
          this.replayInfo?.points === 3 ? 3.2 : 2.2,
          0.5
        );
        soundEngine.playSwish();
        this.triggerCrowdCheer(
          1.9,
          this.replayInfo?.points === 3,
          this.replayInfo?.team ?? 'neutral',
          'cheer',
          true
        );
      }

      const span = Math.max(0.01, this.replayEndTime - this.replayStartTime);
      if (this.replayInfo) {
        this.replayInfo.progress = THREE.MathUtils.clamp(
          (this.replayCursorTime - this.replayStartTime) / span,
          0,
          1
        );
      }

      this.applyReplayAtTime(this.replayCursorTime);

      if (this.replayCursorTime >= this.replayEndTime) {
        this.finishReplayClip();
      }
      return;
    }

    if (this.phase === 'inbound') {
      this.phaseTimer -= dt;
      const spot = this.inboundSpot;
      const inbounder = spot
        ? this.players.find((m) => m.attr.id === spot.inbounderId)
        : undefined;
      const receiver = spot
        ? this.players.find((m) => m.attr.id === spot.receiverId)
        : undefined;

      if (inbounder) {
        this.updateDribbleBall(inbounder, dt);
      }

      const quickThrow =
        this.inboundTeam === 'home' &&
        this.passQueued &&
        this.phaseTimer < 0.62;
      if (this.phaseTimer <= 0 || quickThrow) {
        this.passQueued = false;
        if (inbounder && receiver) {
          receiver.callForPassTimer = 0;
          this.initiatePass(inbounder, receiver, false, true);
        }
        this.inboundSpot = null;
        this.phase = 'live';
      }
      return;
    }

    if (this.phase === 'freethrow') {
      this.stepFreeThrowPhase(dt);
      return;
    }

    if (this.phase === 'tipoff') {
      this.phaseTimer -= dt;
      // Both Centers jump for the tip
      const homeC = this.players.find((p) => p.attr.id === 'home-c')!;
      const awayC = this.players.find((p) => p.attr.id === 'away-c')!;
      if (homeC.jumpY === 0 && this.phaseTimer < 0.35) {
        homeC.jumpVelY = 4.1;
        awayC.jumpVelY = 4.0 + (Math.random() - 0.5) * 0.4;
      }
      this.stepJumpPhysics(homeC, dt);
      this.stepJumpPhysics(awayC, dt);
      this.ball.vel.y -= GRAVITY * dt;
      this.ball.pos.addScaledVector(this.ball.vel, dt);

      if (this.phaseTimer <= 0) {
        const winner = Math.random() < 0.55 ? homeC : awayC;
        const pg = this.players.find(
          (p) => p.attr.team === winner.attr.team && p.attr.role === 'PG'
        )!;
        soundEngine.playWhistle();
        this.triggerCrowdCheer(1.4, false, winner.attr.team, 'cheer', true);
        this.initiatePass(winner, pg);
        this.phase = 'live';
      }
      return;
    }

    // LIVE PLAY: Update Clocks
    this.clockSeconds = Math.max(0, this.clockSeconds - dt);
    if (this.clockSeconds <= 0 && !this.pendingFoul && !this.ball.isShotInFlight) {
      this.handleQuarterOrGameEnd();
      return;
    }

    if (this.ball.ownerId !== null || this.ball.isPassInFlight) {
      this.shotClock = Math.max(0, this.shotClock - dt);
      if (this.shotClock > 3.4) {
        this.lastShotClockTickSec = -1;
      } else if (this.shotClock > 0.05) {
        const tickSec = Math.ceil(this.shotClock);
        if (tickSec !== this.lastShotClockTickSec) {
          this.lastShotClockTickSec = tickSec;
          soundEngine.playShotClockTick();
        }
      }
      if (this.shotClock <= 0) {
        soundEngine.playBuzzer();
        const turnoverTeam: TeamId =
          this.possession === 'home' ? 'away' : 'home';
        this.pushCallout(
          'Shot Clock Violation',
          `Turnover — ${turnoverTeam === 'home' ? 'Metro' : 'Titans'} Out of Bounds`,
          turnoverTeam
        );
        this.setupInbound(turnoverTeam, {
          foulX: this.ball.pos.x,
          foulZ: this.ball.pos.z,
        });
        return;
      }
    }

    if (this.pendingFoul && this.pendingFoul.waitTimer > 0) {
      this.pendingFoul.waitTimer -= dt;
      for (const p of this.players) {
        p.stunTimer = Math.max(0, p.stunTimer - dt);
        p.fallTimer = Math.max(0, p.fallTimer - dt);
        p.celebrateTimer = Math.max(0, p.celebrateTimer - dt);
        p.landingTimer = Math.max(0, p.landingTimer - dt);
        if (p.actionTimer > 0) {
          p.actionTimer -= dt;
          if (p.actionTimer <= 0 && !p.isChargingShot) p.action = 'idle';
        }
        this.stepJumpPhysics(p, dt);
      }
      stepBallPhysics(this.ball, this.arena.hoopLeft, this.arena.hoopRight, dt);
      if (this.pendingFoul.waitTimer <= 0) {
        this.startFreeThrows();
      }
      return;
    }

    if (this.hitStopTimer > 0) {
      this.hitStopTimer = Math.max(0, this.hitStopTimer - dt);
      return;
    }

    // Check late closeout / landing-space shooting fouls while shooter is airborne
    if (this.shotFoulWindow) {
      this.shotFoulWindow.timer -= dt;
      if (this.shotFoulWindow.timer <= 0 || this.pendingFoul || !this.ball.isShotInFlight) {
        this.shotFoulWindow = null;
      } else {
        const shooter = this.players.find(
          (m) => m.attr.id === this.shotFoulWindow?.shooterId
        );
        if (shooter) {
          for (const def of this.players) {
            if (def.attr.team === shooter.attr.team || def.fallTimer > 0) continue;
            const d = Math.hypot(def.pos.x - shooter.pos.x, def.pos.z - shooter.pos.z);
            if (
              d < 1.2 &&
              (def.jumpY > 0.1 || Math.hypot(def.vel.x, def.vel.z) > 2.2)
            ) {
              const fouled = this.evaluateShootingFoul(
                shooter,
                this.shotFoulWindow.isRimAttack,
                this.shotFoulWindow.isThree
              );
              if (fouled) {
                retargetShotForFoul(this.ball, shooter);
              }
              this.shotFoulWindow = null;
              break;
            }
          }
        }
      }
    }

    // Update tactical Screen & Double-Team Trap timers
    this.stepScreenAndTrap(dt);

    // Update Human + 9 AI Players
    const controlled = this.getControlledPlayer();
    const diffMod =
      this.difficulty === 'rookie'
        ? 0.88
        : this.difficulty === 'allstar'
          ? 1.07
          : 0.97;

    for (const p of this.players) {
      p.stealCooldown = Math.max(0, p.stealCooldown - dt);
      p.stunTimer = Math.max(0, p.stunTimer - dt);
      p.fallTimer = Math.max(0, p.fallTimer - dt);
      p.crossoverCooldown = Math.max(0, p.crossoverCooldown - dt);
      p.landingTimer = Math.max(0, p.landingTimer - dt);
      p.celebrateTimer = Math.max(0, p.celebrateTimer - dt);
      p.callForPassTimer = Math.max(0, p.callForPassTimer - dt);
      p.aiDriveTimer = Math.max(0, p.aiDriveTimer - dt);
      p.screenRollTimer = Math.max(0, p.screenRollTimer - dt);
      if (p.dribbleMoveTimer > 0) {
        p.dribbleMoveTimer = Math.max(0, p.dribbleMoveTimer - dt);
        if (p.dribbleMoveTimer <= 0) {
          p.dribbleMove = 'none';
          p.dribblePhase = Math.PI;
        }
      }
      if (p.actionTimer > 0) {
        p.actionTimer -= dt;
        if (p.actionTimer <= 0 && !p.isChargingShot) {
          p.action = 'idle';
        }
      }

      this.stepJumpPhysics(p, dt);

      if (p.rimFinishType !== 'none') {
        p.pos.x = THREE.MathUtils.clamp(
          p.pos.x + p.vel.x * dt,
          -COURT.HALF_LENGTH + 0.45,
          COURT.HALF_LENGTH - 0.45
        );
        p.pos.z = THREE.MathUtils.clamp(
          p.pos.z + p.vel.z * dt,
          -COURT.HALF_WIDTH + 0.45,
          COURT.HALF_WIDTH - 0.45
        );
        const prevRimTimer = p.rimFinishTimer;
        p.rimFinishTimer -= dt;

        // Allow jumping defenders to swat layups and dunks mid-air right at the rim (or foul on contact!)
        if (prevRimTimer >= 0.08 && p.rimFinishTimer < 0.08 && p.hasBall) {
          for (const def of this.players) {
            if (def.attr.team === p.attr.team || def.fallTimer > 0) continue;
            const isHomeDef = def.attr.team === 'home';
            const distXZ = Math.hypot(def.pos.x - p.pos.x, def.pos.z - p.pos.z);
            const blockRange = isHomeDef ? 0.94 : 0.74;
            if (def.jumpY >= 0.22 && distXZ < blockRange) {
              const blockOdds = THREE.MathUtils.clamp(
                (isHomeDef ? 0.56 : 0.34) +
                  (def.attr.defenseRating - p.attr.finishRating) * 0.35,
                0.22,
                0.82
              );
              if (Math.random() < blockOdds) {
                const attackSide = getAttackingSide(p.attr.team);
                p.hasBall = false;
                p.isHoldingBall = false;
                p.usedHoldStepback = false;
                p.isPivoting = false;
                p.pivotPhase = 0;
                p.rimFinishType = 'none';
                p.rimFinishTimer = 0;
                p.stunTimer = 0.35;
                p.streak = 0;
                this.hitStopTimer = 0.045;
                this.ball.ownerId = null;
                this.ball.isShotInFlight = false;
                this.ball.pickupLockTimer = 0.28;
                this.ball.pos.set(
                  p.pos.x,
                  p.attr.height * 1.1 + p.jumpY,
                  p.pos.z
                );
                this.ball.vel.set(
                  -attackSide * 3.4 + (Math.random() - 0.5) * 1.6,
                  1.5,
                  (Math.random() - 0.5) * 3.2
                );
                def.stats.blocks += 1;
                this.vfx.emitBlockSparks(
                  this.ball.pos.x,
                  this.ball.pos.y,
                  this.ball.pos.z
                );
                this.vfx.emitShockwave(
                  p.pos.x,
                  p.pos.z,
                  0xf97316,
                  2.4,
                  0.42
                );
                this.cameraShake = Math.max(this.cameraShake, 0.24);
                soundEngine.playBackboardThud();
                this.triggerCrowdCheer(1.75, true, def.attr.team, 'cheer', true);
                this.pushCallout(
                  'BLOCKED!',
                  `#${def.attr.number} ${def.attr.name} rejects the rim attack`,
                  def.attr.team
                );
                break;
              }
            }
            if (
              !this.pendingFoul &&
              distXZ < 1.18 &&
              (def.jumpY >= 0.12 || Math.hypot(def.vel.x, def.vel.z) > 2.0)
            ) {
              const rimFoulChance = THREE.MathUtils.clamp(
                (def.jumpY >= 0.18 ? 0.48 : 0.28) + (0.78 - def.attr.defenseRating) * 0.14,
                0.2,
                0.65
              );
              if (Math.random() < rimFoulChance) {
                this.callShootingFoul(p, def, false, false);
                break;
              }
            }
          }
        }

        if (p.rimFinishType !== 'none' && p.rimFinishTimer <= 0) {
          this.completeRimFinish(p, p.attr.id === controlled.attr.id);
        }
        continue;
      }

      if (p.attr.id === controlled.attr.id) {
        this.stepHumanPlayer(p, dt);
      } else {
        this.stepAiPlayer(p, controlled.attr.id, diffMod, dt);
      }
      if (this.phase !== 'live') return;
    }

    // Clear queued single-press actions after human frame
    this.passQueued = false;
    this.alleyOopQueued = false;
    this.stealOrMoveQueued = false;
    this.spinQueued = false;
    this.stepEuroQueued = false;
    this.pumpFakeQueued = false;
    this.screenOrTrapQueued = false;

    // Soft player-to-player body separation (plus blocking/hand-check foul check on dribbler)
    for (let i = 0; i < this.players.length; i++) {
      for (let j = i + 1; j < this.players.length; j++) {
        const a = this.players[i];
        const b = this.players[j];
        const dx = b.pos.x - a.pos.x;
        const dz = b.pos.z - a.pos.z;
        const dist = Math.hypot(dx, dz);
        const minSep = 0.66;
        if (dist < minSep && dist > 0.001) {
          const push = (minSep - dist) * 0.5;
          const nx = dx / dist;
          const nz = dz / dist;
          a.pos.x -= nx * push;
          a.pos.z -= nz * push;
          b.pos.x += nx * push;
          b.pos.z += nz * push;

          if (a.attr.team !== b.attr.team && !this.pendingFoul) {
            const handler = a.hasBall ? a : b.hasBall ? b : null;
            const defender = handler === a ? b : handler === b ? a : null;
            if (
              handler &&
              defender &&
              !handler.isChargingShot &&
              handler.rimFinishType === 'none' &&
              !handler.isHoldingBall &&
              handler.jumpY === 0 &&
              defender.fallTimer <= 0 &&
              defender.stealCooldown <= 0
            ) {
              const handlerSpeed = Math.hypot(handler.vel.x, handler.vel.z);
              const defSpeed = Math.hypot(defender.vel.x, defender.vel.z);
              if (
                handlerSpeed > 2.35 &&
                (defSpeed > 2.05 ||
                  defender.action === 'stealing' ||
                  defender.stunTimer > 0)
              ) {
                defender.stealCooldown = 1.45;
                const moveBonus = handler.dribbleMove !== 'none' ? 0.09 : 0;
                const blockChance = THREE.MathUtils.clamp(
                  0.14 + moveBonus + (0.78 - defender.attr.defenseRating) * 0.14,
                  0.1,
                  0.32
                );
                if (Math.random() < blockChance) {
                  this.callNonShootingFoul(handler, defender, 'BLOCKING FOUL');
                  return;
                }
              }
            }
          }
        }
      }
    }

    // Step Pass Flight OR Owned Ball OR Free Ball Physics
    if (this.ball.isPassInFlight && this.ball.passTargetId) {
      const target = this.players.find(
        (m) => m.attr.id === this.ball.passTargetId
      );
      if (target) {
        this.ball.passProgress = Math.min(
          1,
          this.ball.passProgress + dt / this.ball.passDuration
        );
        const t = this.ball.passProgress;
        const isOop = this.ball.isAlleyOop;
        const attackSide = getAttackingSide(target.attr.team);
        const catchSpotX = isOop
          ? attackSide * COURT.HOOP_X - attackSide * 1.05
          : target.pos.x;
        const catchSpotZ = isOop ? target.pos.z * 0.45 : target.pos.z;
        const targetPosX = isOop
          ? THREE.MathUtils.lerp(target.pos.x, catchSpotX, 0.45)
          : target.pos.x;
        const targetPosY = isOop
          ? target.attr.height * 1.15 + 0.55
          : target.attr.height * 0.68;
        const targetPosZ = isOop
          ? THREE.MathUtils.lerp(target.pos.z, catchSpotZ, 0.45)
          : target.pos.z;

        const arc = isOop
          ? Math.sin(t * Math.PI) * (1.25 + this.ball.passDuration * 1.1)
          : Math.sin(t * Math.PI) * (0.28 + this.ball.passDuration * 0.65);
        this.ball.pos.set(
          THREE.MathUtils.lerp(this.ball.passStart.x, targetPosX, t),
          THREE.MathUtils.lerp(this.ball.passStart.y, targetPosY, t) + arc,
          THREE.MathUtils.lerp(this.ball.passStart.z, targetPosZ, t)
        );
        this.ball.spin.set(8, 2, 0);

        // Check for mid-pass interception by close opponent!
        let intercepted = false;
        if (
          t > 0.18 &&
          t < 0.88 &&
          !(isOop && arc > 0.75) &&
          !this.ball.isInboundPass
        ) {
          for (const opp of this.players) {
            if (opp.attr.team === target.attr.team) continue;
            const isHomeDef = opp.attr.team === 'home';
            const d = Math.hypot(
              opp.pos.x - this.ball.pos.x,
              opp.pos.z - this.ball.pos.z
            );
            const laneReach = isHomeDef ? 0.72 : 0.52;
            const pickChance = isHomeDef
              ? 0.34 + opp.attr.defenseRating * 0.24
              : 0.14 + opp.attr.defenseRating * 0.12;
            if (d < laneReach && Math.random() < pickChance) {
              opp.action = 'stealing';
              opp.actionTimer = 0.25;
              opp.stats.steals += 1;
              this.assignBallToPlayer(opp);
              soundEngine.playSqueak();
              this.triggerCrowdCheer(1.45, false, opp.attr.team, 'cheer', true);
              this.pushCallout(
                'INTERCEPTED!',
                `#${opp.attr.number} ${opp.attr.name} picks off the pass`,
                opp.attr.team
              );
              intercepted = true;
              break;
            }
          }
        }

        if (!intercepted && t >= 1) {
          const wasAlleyOop = this.ball.isAlleyOop;
          this.assignBallToPlayer(target);
          if (wasAlleyOop) {
            this.startRimFinish(target, 'dunk');
            this.triggerCrowdCheer(2.5, true, target.attr.team, 'ooo', true);
            this.pushCallout(
              'ALLEY-OOP!',
              `#${target.attr.number} ${target.attr.name} catches the lob in mid-air`,
              target.attr.team
            );
          }
        }
      } else {
        this.ball.isPassInFlight = false;
        this.ball.isAlleyOop = false;
      }
    } else if (this.ball.ownerId !== null) {
      const owner = this.players.find((m) => m.attr.id === this.ball.ownerId);
      if (owner) {
        this.updateDribbleBall(owner, dt);
      } else {
        this.ball.ownerId = null;
      }
    } else {
      // Free / shot ball physics
      const prevRimHits = this.ball.rimHitCount;
      const wasShotInFlight = this.ball.isShotInFlight;
      const prevShooterId = this.ball.lastShooterId;
      const outcome = stepBallPhysics(
        this.ball,
        this.arena.hoopLeft,
        this.arena.hoopRight,
        dt
      );

      // Reset shooter's hot streak if a shot missed cleanly & bounced live
      if (
        wasShotInFlight &&
        !this.ball.isShotInFlight &&
        !outcome?.scoredTeam &&
        prevShooterId
      ) {
        const missedShooter = this.players.find(
          (m) => m.attr.id === prevShooterId
        );
        if (missedShooter) missedShooter.streak = 0;
      }

      // Reset shot clock to 14s on rim hit
      if (this.ball.rimHitCount > prevRimHits && this.shotClock < 14) {
        this.shotClock = 14;
      }

      if (outcome && outcome.scoredTeam) {
        this.handleScoredBasket(outcome);
        return;
      }

      // If a shooting foul was called and the shot missed, award 2 or 3 free throws
      if (
        this.pendingFoul &&
        !this.pendingFoul.wasMade &&
        this.pendingFoul.waitTimer === 0
      ) {
        const shotMissed =
          !this.ball.isShotInFlight ||
          (this.ball.rimHitCount > 0 &&
            !this.ball.scoredThisFlight &&
            ((this.ball.pos.y < 2.68 && this.ball.vel.y < -0.35) ||
              (this.ball.rimHitCount >= 2 && this.ball.vel.y < 0)));
        if (shotMissed) {
          const shooter = this.players.find(
            (m) => m.attr.id === this.pendingFoul?.shooterId
          );
          if (shooter) {
            shooter.stats.fgAttempted = Math.max(0, shooter.stats.fgAttempted - 1);
            if (this.pendingFoul.isThree) {
              shooter.stats.threeAttempted = Math.max(
                0,
                shooter.stats.threeAttempted - 1
              );
            }
          }
          const ftCount = this.pendingFoul.isThree ? 3 : 2;
          this.pendingFoul.waitTimer = 0.72;
          this.pushCallout(
            `SHOOTING FOUL · ${ftCount} FTs`,
            shooter
              ? `#${shooter.attr.number} ${shooter.attr.name} heads to the line`
              : `${ftCount} free throws`,
            this.pendingFoul.shooterTeam
          );
        }
      }

      // Check for mid-air shot blocks (jumpers on ascent & close-range layups)
      if (
        !this.pendingFoul &&
        this.ball.isShotInFlight &&
        this.ball.rimHitCount === 0 &&
        this.ball.pos.y < 3.25
      ) {
        const shooter = this.ball.lastShooterId
          ? this.players.find((m) => m.attr.id === this.ball.lastShooterId)
          : null;
        const shooterDist = shooter
          ? Math.hypot(
              this.ball.pos.x - shooter.pos.x,
              this.ball.pos.z - shooter.pos.z
            )
          : 99;

        if (this.ball.vel.y > 0.12 || shooterDist < 1.85) {
          for (const p of this.players) {
            if (p.attr.team === this.ball.shotTargetTeam) continue;
            if (p.jumpY < 0.2) continue;
            const isHumanBlocker = p.attr.id === this.controlledPlayerId;
            const isHomeAi = !isHumanBlocker && p.attr.team === 'home';
            const handY = p.attr.height * 1.14 + p.jumpY;
            const distXZ = Math.hypot(
              p.pos.x - this.ball.pos.x,
              p.pos.z - this.ball.pos.z
            );
            const xzLimit = isHumanBlocker
              ? 0.62
              : isHomeAi
                ? 0.56
                : shooterDist < 1.65
                  ? 0.48
                  : 0.38;
            const yLimit = isHumanBlocker
              ? 0.52
              : isHomeAi
                ? 0.48
                : shooterDist < 1.65
                  ? 0.42
                  : 0.32;
            if (distXZ < xzLimit && Math.abs(handY - this.ball.pos.y) < yLimit) {
              this.ball.vel.x = -this.ball.vel.x * 0.45 + (Math.random() - 0.5) * 3;
              this.ball.vel.z = -this.ball.vel.z * 0.45 + (Math.random() - 0.5) * 3;
              this.ball.vel.y = -2.2;
              this.ball.isShotInFlight = false;
              if (shooter) shooter.streak = 0;
              this.hitStopTimer = 0.045;
              p.stats.blocks += 1;
              this.vfx.emitBlockSparks(
                this.ball.pos.x,
                this.ball.pos.y,
                this.ball.pos.z
              );
              this.vfx.emitShockwave(p.pos.x, p.pos.z, 0xf97316, 2.2, 0.42);
              this.cameraShake = Math.max(this.cameraShake, 0.22);
              soundEngine.playBackboardThud();
              this.triggerCrowdCheer(1.75, true, p.attr.team, 'cheer', true);
              this.pushCallout(
                'BLOCKED!',
                `#${p.attr.number} ${p.attr.name} swats the shot`,
                p.attr.team
              );
              break;
            }
          }
        }
      }

      // Check for rebound / loose ball pickup!
      if (!this.pendingFoul && this.ball.pickupLockTimer <= 0 && !this.ball.scoredThisFlight) {
        for (const p of this.players) {
          const reachY = p.attr.height * 1.15 + p.jumpY;
          const distXZ = Math.hypot(
            p.pos.x - this.ball.pos.x,
            p.pos.z - this.ball.pos.z
          );
          if (distXZ < 0.9 && this.ball.pos.y <= reachY + 0.32) {
            const wasShot =
              this.ball.lastShooterId !== null &&
              this.ball.pos.y > 0.35 &&
              this.ball.rimHitCount > 0;
            if (wasShot || !this.ball.isShotInFlight) {
              if (this.ball.lastShooterId && this.ball.rimHitCount > 0) {
                p.stats.rebounds += 1;
                const rebType =
                  p.attr.team === this.ball.shotTargetTeam
                    ? 'Offensive Rebound'
                    : 'Rebound';
                this.pushCallout(
                  rebType,
                  `#${p.attr.number} ${p.attr.name} cleans the glass`,
                  p.attr.team
                );
              }
              this.ball.lastAssisterId = null;
              this.ball.lastShooterId = null;
              this.assignBallToPlayer(p);
              break;
            }
          }
        }
      }
    }
  }

  private handleScoredBasket(outcome: ShotOutcome): void {
    if (!outcome.scoredTeam) return;
    if (outcome.scoredTeam === 'home') {
      this.homeScore += outcome.points;
    } else {
      this.awayScore += outcome.points;
    }
    this.possession = outcome.scoredTeam;

    if (this.runTeam === outcome.scoredTeam) {
      this.runPoints += outcome.points;
    } else {
      this.runTeam = outcome.scoredTeam;
      this.runPoints = outcome.points;
    }

    const shooter = this.players.find((m) => m.attr.id === outcome.shooterId);
    if (shooter) {
      shooter.stats.points += outcome.points;
      shooter.stats.fgMade += 1;
      if (outcome.points === 3) shooter.stats.threeMade += 1;
      shooter.streak += 1;
    }

    if (outcome.assisterId && outcome.assisterId !== outcome.shooterId) {
      const assister = this.players.find(
        (m) => m.attr.id === outcome.assisterId
      );
      if (assister && assister.attr.team === outcome.scoredTeam) {
        assister.stats.assists += 1;
      }
    }

    const isBuzzerBeater = this.clockSeconds <= 0.05;
    const isOnFire = Boolean(shooter && shooter.streak >= 3);
    this.triggerCrowdCheer(
      isBuzzerBeater || isOnFire || outcome.points === 3 ? 2.55 : 1.5,
      isBuzzerBeater || isOnFire || outcome.points === 3,
      outcome.scoredTeam,
      'cheer',
      false
    );
    const teamHex = outcome.scoredTeam === 'home' ? 0xf59e0b : 0xef4444;
    const arenaHoop =
      outcome.scoredTeam === 'home'
        ? this.arena.hoopRight
        : this.arena.hoopLeft;
    arenaHoop.netSwishTimer = 0.72;
    arenaHoop.netSwishStrength =
      isBuzzerBeater || outcome.points === 3 || isOnFire ? 1.2 : 0.95;
    arenaHoop.ledColorHex = teamHex;
    arenaHoop.ledTimer = 1.25;
    this.vfx.emitSwishBurst(
      arenaHoop.rimCenter.x,
      COURT.RIM_Y,
      0,
      outcome.points === 3 || isBuzzerBeater,
      teamHex
    );
    if (isBuzzerBeater || outcome.points === 3 || isOnFire) {
      this.vfx.emitConfettiBurst(
        arenaHoop.rimCenter.x,
        COURT.RIM_Y + 0.15,
        0,
        teamHex
      );
      this.vfx.emitShockwave(arenaHoop.rimCenter.x, 0, teamHex, 3.2, 0.55);
      this.cameraShake = Math.max(this.cameraShake, isBuzzerBeater ? 0.28 : 0.18);
    }

    // Scorer & nearby teammates celebrate!
    for (const m of this.players) {
      if (m.attr.team === outcome.scoredTeam) {
        if (m.attr.id === outcome.shooterId || Math.random() < 0.55) {
          m.celebrateTimer = 1.35;
        }
      }
    }

    let baseTitle: string;
    if (outcome.wasBankShot) {
      baseTitle = outcome.points === 3 ? 'BANK SHOT! +3' : 'OFF THE GLASS! +2';
    } else if (outcome.rimBounces >= 2) {
      baseTitle = outcome.points === 3 ? 'RATTLES HOME! +3' : 'FRIENDLY BOUNCE! +2';
    } else if (outcome.points === 3) {
      baseTitle = outcome.wasSwish ? 'SPLASH! 3-POINTER' : '3-POINTER!';
    } else {
      baseTitle = outcome.wasSwish ? 'SWISH! +2' : 'BUCKET! +2';
    }

    const title = isBuzzerBeater
      ? `BUZZER BEATER! ${baseTitle}`
      : isOnFire
        ? `ON FIRE! ${baseTitle}`
        : shooter?.streak === 2
          ? `HEATING UP! ${baseTitle}`
          : baseTitle;

    const sub = shooter
      ? `#${shooter.attr.number} ${shooter.attr.name} (${shooter.stats.points} PTS${shooter.streak >= 2 ? ` · ${shooter.streak} straight` : ''})`
      : 'Good!';

    this.pushCallout(title, sub, outcome.scoredTeam);
    if (this.pendingFoul && this.pendingFoul.shooterTeam === outcome.scoredTeam) {
      this.pendingFoul.wasMade = true;
      this.pendingFoul.waitTimer = 0.95;
      this.pushCallout(
        `AND-ONE! COUNT IT +${outcome.points}!`,
        shooter
          ? `#${shooter.attr.number} ${shooter.attr.name} + 1 bonus free throw`
          : 'Count the basket + 1 free throw',
        outcome.scoredTeam
      );
      this.emitHud();
      return;
    }

    this.pendingInboundTeam = outcome.scoredTeam === 'home' ? 'away' : 'home';
    const replayAngles: Array<'baseline' | 'rimOverhead' | 'courtsideFollow'> = [
      'baseline',
      'rimOverhead',
      'courtsideFollow',
    ];
    this.replayCameraStyle =
      replayAngles[this.replayCountIndex % replayAngles.length];
    this.replayCountIndex += 1;
    this.replayGoalTime = this.elapsed;
    this.replayTargetHoopX =
      (outcome.scoredTeam === 'home' ? 1 : -1) * COURT.HOOP_X;
    this.replayShooterSideZ = shooter && shooter.pos.z >= 0 ? 1 : -1;
    this.replayInfo = {
      title,
      subtitle: sub,
      team: outcome.scoredTeam,
      points: outcome.points,
      progress: 0,
    };

    this.phase = 'scored';
    this.phaseTimer = 0.62;
    this.emitHud();
  }

  private clearReplayState(): void {
    this.replayHead = 0;
    this.replayCount = 0;
    this.replayClipFrames.length = 0;
    this.replayInfo = null;
    this.replaySwishTriggered = false;
    this.replayTrailStyle = 'none';
  }

  private getCurrentBallTrailStyle(): BallTrailStyle {
    const activePlayerId = this.ball.ownerId ?? this.ball.lastShooterId;
    if (activePlayerId) {
      const p = this.players.find((m) => m.attr.id === activePlayerId);
      if (p && p.streak >= 3) {
        return 'fire';
      }
    }
    if (this.ball.isPassInFlight) return this.ball.isAlleyOop ? 'dunk' : 'pass';
    if (this.ball.isShotInFlight) return 'shot';
    if (this.ball.ownerId) {
      const owner = this.players.find((m) => m.attr.id === this.ball.ownerId);
      if (owner?.action === 'dunking') return 'dunk';
      if (owner?.action === 'layup') return 'shot';
    }
    return 'none';
  }

  private recordReplayFrame(): void {
    if (this.replayBuffer.length === 0) return;
    const frame = this.replayBuffer[this.replayHead];
    frame.time = this.elapsed;
    frame.ballX = this.ball.pos.x;
    frame.ballY = this.ball.pos.y;
    frame.ballZ = this.ball.pos.z;
    frame.ballRotX = this.ballVisual.mesh.rotation.x;
    frame.ballRotY = this.ballVisual.mesh.rotation.y;
    frame.ballRotZ = this.ballVisual.mesh.rotation.z;
    frame.trailStyle = this.getCurrentBallTrailStyle();

    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[i];
      const snap = frame.players[i];
      snap.x = p.pos.x;
      snap.z = p.pos.z;
      snap.facing = p.facing;
      snap.jumpY = p.jumpY;
      snap.velX = p.vel.x;
      snap.velZ = p.vel.z;
      snap.action = p.action;
      snap.actionTimer = p.actionTimer;
      snap.isChargingShot = p.isChargingShot;
      snap.shotCharge = p.shotCharge;
      snap.dribblePhase = p.dribblePhase;
      snap.dribbleHand = p.dribbleHand;
      snap.dribbleMove = p.dribbleMove;
      snap.dribbleMoveTimer = p.dribbleMoveTimer;
      snap.dribbleMoveDuration = p.dribbleMoveDuration;
      snap.dribbleFromHand = p.dribbleFromHand;
      snap.hasBall = p.hasBall;
      snap.isHoldingBall = p.isHoldingBall;
      snap.isPivoting = p.isPivoting;
      snap.isSettingScreen = p.isSettingScreen;
      snap.pivotPhase = p.pivotPhase;
      snap.callForPassTimer = p.callForPassTimer;
      snap.rimFinishType = p.rimFinishType;
      snap.rimFinishVariant = p.rimFinishVariant;
      snap.rimFinishTimer = p.rimFinishTimer;
      snap.rimFinishDuration = p.rimFinishDuration;
      snap.stunTimer = p.stunTimer;
      snap.fallTimer = p.fallTimer;
      snap.landingTimer = p.landingTimer;
      snap.celebrateTimer = p.celebrateTimer;
    }

    this.replayHead = (this.replayHead + 1) % REPLAY_BUFFER_SIZE;
    if (this.replayCount < REPLAY_BUFFER_SIZE) {
      this.replayCount += 1;
    }
  }

  private startReplayClip(): void {
    this.replayClipFrames.length = 0;
    if (this.replayCount < 4) {
      this.finishReplayClip();
      return;
    }

    const startIdx =
      (this.replayHead - this.replayCount + REPLAY_BUFFER_SIZE) %
      REPLAY_BUFFER_SIZE;
    const minWindowTime = this.elapsed - 2.25;

    for (let i = 0; i < this.replayCount; i++) {
      const f = this.replayBuffer[(startIdx + i) % REPLAY_BUFFER_SIZE];
      if (f.time >= minWindowTime) {
        this.replayClipFrames.push(f);
      }
    }

    if (this.replayClipFrames.length < 4) {
      this.finishReplayClip();
      return;
    }

    this.phase = 'replay';
    this.vfx.clear();
    this.replayStartTime = this.replayClipFrames[0].time;
    this.replayEndTime =
      this.replayClipFrames[this.replayClipFrames.length - 1].time;
    this.replayCursorTime = this.replayStartTime;
    this.replaySwishTriggered = false;
    this.applyReplayAtTime(this.replayCursorTime);
    this.emitHud();
  }

  private applyReplayAtTime(t: number): void {
    const frames = this.replayClipFrames;
    if (frames.length === 0) return;

    let idx = 0;
    while (idx < frames.length - 2 && frames[idx + 1].time < t) {
      idx++;
    }
    const f0 = frames[idx];
    const f1 = frames[Math.min(frames.length - 1, idx + 1)];
    const span = Math.max(0.0001, f1.time - f0.time);
    const alpha = THREE.MathUtils.clamp((t - f0.time) / span, 0, 1);

    this.ball.pos.set(
      THREE.MathUtils.lerp(f0.ballX, f1.ballX, alpha),
      THREE.MathUtils.lerp(f0.ballY, f1.ballY, alpha),
      THREE.MathUtils.lerp(f0.ballZ, f1.ballZ, alpha)
    );
    this.ballVisual.mesh.rotation.set(
      THREE.MathUtils.lerp(f0.ballRotX, f1.ballRotX, alpha),
      THREE.MathUtils.lerp(f0.ballRotY, f1.ballRotY, alpha),
      THREE.MathUtils.lerp(f0.ballRotZ, f1.ballRotZ, alpha)
    );
    this.replayTrailStyle = alpha < 0.5 ? f0.trailStyle : f1.trailStyle;

    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[i];
      const s0 = f0.players[i];
      const s1 = f1.players[i];
      p.pos.set(
        THREE.MathUtils.lerp(s0.x, s1.x, alpha),
        0,
        THREE.MathUtils.lerp(s0.z, s1.z, alpha)
      );
      let diff = ((s1.facing - s0.facing + Math.PI) % (Math.PI * 2)) - Math.PI;
      if (diff < -Math.PI) diff += Math.PI * 2;
      p.facing = s0.facing + diff * alpha;
      p.jumpY = THREE.MathUtils.lerp(s0.jumpY, s1.jumpY, alpha);
      p.vel.set(
        THREE.MathUtils.lerp(s0.velX, s1.velX, alpha),
        0,
        THREE.MathUtils.lerp(s0.velZ, s1.velZ, alpha)
      );
      const src = alpha < 0.5 ? s0 : s1;
      p.action = src.action;
      p.actionTimer = THREE.MathUtils.lerp(s0.actionTimer, s1.actionTimer, alpha);
      p.isChargingShot = src.isChargingShot;
      p.shotCharge = THREE.MathUtils.lerp(s0.shotCharge, s1.shotCharge, alpha);
      p.dribblePhase = src.dribblePhase;
      p.dribbleHand = src.dribbleHand;
      p.dribbleMove = src.dribbleMove;
      p.dribbleMoveTimer = THREE.MathUtils.lerp(
        s0.dribbleMoveTimer,
        s1.dribbleMoveTimer,
        alpha
      );
      p.dribbleMoveDuration = src.dribbleMoveDuration;
      p.dribbleFromHand = src.dribbleFromHand;
      p.hasBall = src.hasBall;
      p.isHoldingBall = src.isHoldingBall;
      p.isPivoting = src.isPivoting;
      p.isSettingScreen = src.isSettingScreen;
      p.pivotPhase = THREE.MathUtils.lerp(s0.pivotPhase, s1.pivotPhase, alpha);
      p.callForPassTimer = src.callForPassTimer;
      p.rimFinishType = src.rimFinishType;
      p.rimFinishVariant = src.rimFinishVariant;
      p.rimFinishTimer = THREE.MathUtils.lerp(
        s0.rimFinishTimer,
        s1.rimFinishTimer,
        alpha
      );
      p.rimFinishDuration = src.rimFinishDuration;
      p.stunTimer = src.stunTimer;
      p.fallTimer = src.fallTimer;
      p.landingTimer = src.landingTimer;
      p.celebrateTimer = src.celebrateTimer;
    }
  }

  private finishReplayClip(): void {
    this.clearReplayState();
    if (this.clockSeconds <= 0 && !this.pendingFoul) {
      this.handleQuarterOrGameEnd();
      return;
    }
    this.setupInbound(this.pendingInboundTeam);
    this.emitHud();
  }

  public skipReplay(): void {
    if (this.phase !== 'replay' && this.phase !== 'scored') return;
    this.finishReplayClip();
  }

  private startFreeThrows(): void {
    const foul = this.pendingFoul;
    this.pendingFoul = null;
    if (!foul) return;

    const shooter = this.players.find((m) => m.attr.id === foul.shooterId);
    if (!shooter) return;

    const total = foul.wasMade ? 1 : foul.isThree ? 3 : 2;
    const savedControlledId =
      foul.shooterTeam === 'home' && this.controlledPlayerId !== shooter.attr.id
        ? this.controlledPlayerId
        : null;
    if (foul.shooterTeam === 'home') {
      this.controlledPlayerId = shooter.attr.id;
    }

    this.ftState = {
      shooterId: shooter.attr.id,
      team: foul.shooterTeam,
      current: 1,
      total,
      isAndOne: foul.wasMade,
      foulerName: foul.foulerName,
      foulerNumber: foul.foulerNumber,
      stage: foul.shooterTeam === 'home' ? 'ready' : 'aiRoutine',
      timer: foul.shooterTeam === 'home' ? 0 : 0.95,
      savedControlledId,
    };

    this.phase = 'freethrow';
    this.setupFreeThrowLineup();
    this.emitHud();
  }

  private setupFreeThrowLineup(): void {
    const ft = this.ftState;
    if (!ft) return;
    const shooter = this.players.find((m) => m.attr.id === ft.shooterId);
    if (!shooter) return;

    this.blockOrShootPressed = false;
    this.spaceHoldTimer = 0;
    this.spaceDownTime = 0;
    this.spaceActionStarted = false;

    const attackSide = getAttackingSide(ft.team);
    const hoopX = attackSide * COURT.HOOP_X;
    const ftLineX = attackSide * (COURT.KEY_END_X - 0.16);
    const hoopFacing = attackSide === 1 ? Math.PI / 2 : -Math.PI / 2;

    this.players.forEach((p) => {
      p.vel.set(0, 0, 0);
      p.jumpY = 0;
      p.jumpVelY = 0;
      p.prevJumpY = 0;
      p.landingTimer = 0;
      p.celebrateTimer = 0;
      p.hasBall = false;
      p.isHoldingBall = false;
      p.usedHoldStepback = false;
      p.isPivoting = false;
      p.pivotPhase = 0;
      p.isChargingShot = false;
      p.shotCharge = 0;
      p.action = 'idle';
      p.actionTimer = 0;
      p.dribbleMove = 'none';
      p.dribbleMoveTimer = 0;
      p.rimFinishType = 'none';
      p.rimFinishTimer = 0;
      p.stunTimer = 0;
      p.fallTimer = 0;
      p.isSettingScreen = false;
      p.screenRollTimer = 0;
    });
    this.screenState = null;
    this.trapTimer = 0;
    this.trapPlayerId = null;
    this.lastShotClockTickSec = -1;

    // Place shooter cleanly behind the free-throw line facing the hoop
    shooter.pos.set(ftLineX, 0, 0);
    shooter.facing = hoopFacing;

    // Line up rebounders along both sides of the paint and backcourt guards behind the arc
    const laneZ = COURT.KEY_HALF_W + 0.36;
    const defLaneSpots: Array<[number, number]> = [
      [attackSide * 10.65, -laneZ],
      [attackSide * 10.65, laneZ],
      [attackSide * 8.55, laneZ],
    ];
    const offLaneSpots: Array<[number, number]> = [
      [attackSide * 9.55, -laneZ],
      [attackSide * 9.55, laneZ],
    ];
    const backcourtZ = [-3.8, -1.6, 1.6, 3.8, 0];

    const others = this.players.filter((p) => p.attr.id !== shooter.attr.id);
    const offReb = others
      .filter((p) => p.attr.team === ft.team && (p.attr.role === 'C' || p.attr.role === 'PF'))
      .slice(0, 2);
    const defReb = others
      .filter(
        (p) =>
          p.attr.team !== ft.team &&
          (p.attr.role === 'C' || p.attr.role === 'PF' || p.attr.role === 'SF')
      )
      .slice(0, 3);

    offReb.forEach((p, idx) => {
      const [lx, lz] = offLaneSpots[idx];
      p.pos.set(lx, 0, lz);
      p.facing = Math.atan2(hoopX - lx, -lz);
    });
    defReb.forEach((p, idx) => {
      const [lx, lz] = defLaneSpots[idx];
      p.pos.set(lx, 0, lz);
      p.facing = Math.atan2(hoopX - lx, -lz);
    });

    let backIdx = 0;
    others.forEach((p) => {
      if (offReb.includes(p) || defReb.includes(p)) return;
      const bz = backcourtZ[backIdx % backcourtZ.length];
      const bx = attackSide * (3.6 + (backIdx % 2) * 1.1);
      backIdx += 1;
      p.pos.set(bx, 0, bz);
      p.facing = hoopFacing;
    });

    this.assignBallToPlayer(shooter);
    shooter.isHoldingBall = true;
    this.shotClock = 24;
    if (ft.team === 'home') {
      this.controlledPlayerId = shooter.attr.id;
    }

    ft.stage = ft.team === 'home' ? 'ready' : 'aiRoutine';
    ft.timer = ft.team === 'home' ? 0 : 0.95;

    if (this.cameraMode === 'firstPerson') {
      this.fpYaw = hoopFacing;
      this.fpPitch = 0.04;
      this.fpLookYawOffset = 0;
      this.fpLookPitchOffset = 0;
    }
  }

  private releaseFreeThrowShot(): void {
    const ft = this.ftState;
    if (!ft) return;
    const shooter = this.players.find((m) => m.attr.id === ft.shooterId);
    if (!shooter) return;

    const isHuman = ft.team === 'home';
    shooter.isChargingShot = false;
    shooter.isHoldingBall = false;
    shooter.action = 'shooting';
    shooter.actionTimer = 0.5;
    shooter.jumpVelY = 2.6;

    const diffMod =
      this.difficulty === 'rookie'
        ? 0.88
        : this.difficulty === 'allstar'
          ? 1.06
          : 0.97;

    const feedback = launchFreeThrowBall(
      this.ball,
      shooter,
      shooter.shotCharge,
      isHuman,
      diffMod
    );
    shooter.shotCharge = 0;

    if (isHuman) {
      this.shotFeedback = {
        ...feedback,
        timestamp: performance.now(),
      };
      if (feedback.quality === 'perfect') {
        soundEngine.playGreenRelease();
      }
    }

    ft.stage = 'inFlight';
    ft.timer = 0;
  }

  private stepFreeThrowPhase(dt: number): void {
    const ft = this.ftState;
    if (!ft) {
      this.phase = 'live';
      return;
    }

    const shooter = this.players.find((m) => m.attr.id === ft.shooterId);
    if (!shooter) {
      this.ftState = null;
      this.phase = 'live';
      return;
    }

    for (const p of this.players) {
      p.stunTimer = Math.max(0, p.stunTimer - dt);
      p.celebrateTimer = Math.max(0, p.celebrateTimer - dt);
      p.landingTimer = Math.max(0, p.landingTimer - dt);
      if (p.actionTimer > 0) {
        p.actionTimer -= dt;
        if (p.actionTimer <= 0 && !p.isChargingShot) p.action = 'idle';
      }
      this.stepJumpPhysics(p, dt);
    }

    if (ft.stage === 'ready') {
      this.updateDribbleBall(shooter, dt);
      if (this.blockOrShootPressed && !shooter.isChargingShot) {
        shooter.isChargingShot = true;
        shooter.shotCharge = 0;
        shooter.action = 'shooting';
      }
      if (shooter.isChargingShot) {
        shooter.shotCharge += dt * 0.96;
        if (shooter.shotCharge >= 1.0) {
          this.releaseFreeThrowShot();
        }
      }
      return;
    }

    if (ft.stage === 'aiRoutine') {
      this.updateDribbleBall(shooter, dt);
      ft.timer -= dt;
      if (ft.timer <= 0.36) {
        shooter.isChargingShot = true;
        shooter.shotCharge = Math.min(0.84, (0.36 - ft.timer) * 2.3);
        shooter.action = 'shooting';
      }
      if (ft.timer <= 0) {
        shooter.shotCharge = shooter.shotSweetSpot + (Math.random() - 0.5) * 0.14;
        this.releaseFreeThrowShot();
      }
      return;
    }

    if (ft.stage === 'inFlight') {
      const outcome = stepBallPhysics(
        this.ball,
        this.arena.hoopLeft,
        this.arena.hoopRight,
        dt
      );
      if (outcome && outcome.scoredTeam) {
        if (outcome.scoredTeam === 'home') {
          this.homeScore += 1;
        } else {
          this.awayScore += 1;
        }
        shooter.stats.points += 1;
        this.possession = outcome.scoredTeam;
        if (this.runTeam === outcome.scoredTeam) {
          this.runPoints += 1;
        } else {
          this.runTeam = outcome.scoredTeam;
          this.runPoints = 1;
        }
        const arenaHoop =
          outcome.scoredTeam === 'home'
            ? this.arena.hoopRight
            : this.arena.hoopLeft;
        const teamHex = outcome.scoredTeam === 'home' ? 0xf59e0b : 0xef4444;
        arenaHoop.netSwishTimer = 0.65;
        arenaHoop.netSwishStrength = 0.95;
        arenaHoop.ledColorHex = teamHex;
        arenaHoop.ledTimer = 0.9;
        this.vfx.emitSwishBurst(
          arenaHoop.rimCenter.x,
          COURT.RIM_Y,
          0,
          false,
          teamHex
        );
        this.triggerCrowdCheer(1.35, false, outcome.scoredTeam, 'cheer', false);
        this.pushCallout(
          'FREE THROW GOOD! +1',
          `#${shooter.attr.number} ${shooter.attr.name} (${ft.current}/${ft.total})`,
          outcome.scoredTeam
        );
        ft.stage = 'postShot';
        ft.timer = 0.72;
        this.emitHud();
        return;
      }

      const missedFt =
        !this.ball.isShotInFlight ||
        (this.ball.rimHitCount > 0 &&
          !this.ball.scoredThisFlight &&
          this.ball.pos.y < 2.82 &&
          this.ball.vel.y < -0.35);

      if (missedFt) {
        if (ft.current >= ft.total) {
          // Final free throw missed -> live rebound battle!
          if (this.controlMode === 'locked' && ft.savedControlledId) {
            this.controlledPlayerId = ft.savedControlledId;
          }
          this.ftState = null;
          this.phase = 'live';
          this.shotClock = 24;
          this.ball.pickupLockTimer = 0.05;
          this.pushCallout(
            'MISSED FREE THROW!',
            'Live ball — rebound battle!',
            'neutral'
          );
          this.emitHud();
          return;
        }
        ft.stage = 'postShot';
        ft.timer = 0.62;
        this.pushCallout(
          'NO GOOD',
          `Free throw ${ft.current + 1} of ${ft.total} coming up`,
          'neutral'
        );
        this.emitHud();
      }
      return;
    }

    // postShot stage: wait briefly before next FT or inbound
    stepBallPhysics(this.ball, this.arena.hoopLeft, this.arena.hoopRight, dt);
    ft.timer -= dt;
    if (ft.timer <= 0) {
      if (ft.current < ft.total) {
        ft.current += 1;
        this.setupFreeThrowLineup();
        this.emitHud();
      } else {
        if (this.controlMode === 'locked' && ft.savedControlledId) {
          this.controlledPlayerId = ft.savedControlledId;
        }
        const nextInbound: TeamId = ft.team === 'home' ? 'away' : 'home';
        this.ftState = null;
        this.setupInbound(nextInbound);
        this.emitHud();
      }
    }
  }

  private stepJumpPhysics(p: PlayerEntity, dt: number): void {
    p.prevJumpY = p.jumpY;
    if (p.jumpY > 0 || p.jumpVelY !== 0) {
      p.jumpY += p.jumpVelY * dt;
      p.jumpVelY -= GRAVITY * 1.15 * dt;
      if (p.jumpY <= 0) {
        p.jumpY = 0;
        p.jumpVelY = 0;
        if (p.prevJumpY > 0.2) {
          p.landingTimer = 0.18;
          this.vfx.emitDustPuff(p.pos.x, p.pos.z, 0, 0, 5);
        }
      }
    }
  }

  private getCameraMoveInput(): { x: number; z: number } {
    let rawForward = 0;
    let rawRight = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) rawForward += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) rawForward -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) rawRight += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) rawRight -= 1;

    if (rawForward === 0 && rawRight === 0) return { x: 0, z: 0 };

    // Project camera forward onto XZ court plane so WASD is always camera-intuitive!
    this.camera.getWorldDirection(_camForward);
    _camForward.y = 0;
    if (_camForward.lengthSq() < 0.0001) {
      _camForward.set(0, 0, -1);
    } else {
      _camForward.normalize();
    }
    _camRight.set(-_camForward.z, 0, _camForward.x);

    const mx = _camForward.x * rawForward + _camRight.x * rawRight;
    const mz = _camForward.z * rawForward + _camRight.z * rawRight;
    const len = Math.hypot(mx, mz) || 1;
    return { x: mx / len, z: mz / len };
  }

  private stepHumanPlayer(p: PlayerEntity, dt: number): void {
    if (p.fallTimer > 0) {
      this.applyPlayerMovement(p, 0, 0, false, dt);
      return;
    }

    const move = this.getCameraMoveInput();
    const sprinting =
      !p.isHoldingBall &&
      (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) &&
      p.stamina > 6 &&
      (move.x !== 0 || move.z !== 0);

    // Handle Space hold: direct Jump Shot (or close-rim finish when dribbling) vs tap to Hold Ball
    if (
      p.hasBall &&
      this.blockOrShootPressed &&
      !this.spaceActionStarted &&
      !p.isChargingShot &&
      p.rimFinishType === 'none'
    ) {
      this.spaceHoldTimer += dt;
      const heldMs = performance.now() - this.spaceDownTime;
      const holdDelay = p.isHoldingBall ? 0.06 : 0.14;
      const holdDelayMs = p.isHoldingBall ? 60 : 140;
      if (this.spaceHoldTimer >= holdDelay && heldMs >= holdDelayMs) {
        this.spaceActionStarted = true;
        if (p.action === 'pumpfake') {
          p.action = 'idle';
          p.actionTimer = 0;
        }
        const targetHoopX = getAttackingSide(p.attr.team) * COURT.HOOP_X;
        const distToHoop = Math.hypot(targetHoopX - p.pos.x, p.pos.z);

        if (!p.isHoldingBall && distToHoop < 3.6 && p.jumpY === 0) {
          const speed = Math.hypot(p.vel.x, p.vel.z);
          const canDunk =
            (sprinting || speed > 3.8 || (distToHoop < 2.25 && p.attr.finishRating >= 0.78)) &&
            p.stamina > 12;
          this.startRimFinish(p, canDunk ? 'dunk' : 'layup');
          return;
        }

        p.isChargingShot = true;
        p.shotCharge = 0.22;
        p.action = 'shooting';
      }
    }

    if (p.isChargingShot) {
      if (!p.hasBall) {
        p.isChargingShot = false;
        p.shotCharge = 0;
      } else {
        p.shotCharge += dt * 1.02;
        const targetHoopX = getAttackingSide(p.attr.team) * COURT.HOOP_X;
        p.facing = Math.atan2(targetHoopX - p.pos.x, -p.pos.z);
        p.vel.multiplyScalar(0.82);
        if (p.shotCharge >= 1.0) {
          this.releasePlayerShot(p, true);
        }
        return;
      }
    }

    // Passing / Alley-Oop Lob (Shift + E) / Calling for Pass / Defensive Switch
    if (this.passQueued) {
      const teammates = this.players.filter((m) => m.attr.team === p.attr.team);
      const opponents = this.players.filter((m) => m.attr.team !== p.attr.team);

      if (p.hasBall) {
        if (p.action === 'pumpfake') {
          p.action = 'idle';
          p.actionTimer = 0;
        }
        if (this.alleyOopQueued) {
          const target = this.findAlleyOopTarget(p, teammates);
          if (target) {
            this.initiatePass(p, target, true);
            return;
          }
        }
        const target = findBestPassTarget(
          p,
          teammates,
          opponents,
          null,
          move.x,
          move.z
        );
        if (target) {
          this.initiatePass(p, target);
          return;
        }
      } else if (this.possession === p.attr.team) {
        // Off-ball offense: Call for pass!
        p.callForPassTimer = 1.4;
      } else {
        // Defense: Switch to defender nearest the ball!
        let bestDef = p;
        let bestDist = Infinity;
        for (const m of teammates) {
          const d = Math.hypot(
            m.pos.x - this.ball.pos.x,
            m.pos.z - this.ball.pos.z
          );
          if (d < bestDist) {
            bestDist = d;
            bestDef = m;
          }
        }
        this.controlledPlayerId = bestDef.attr.id;
      }
    }

    // Pump Fake (X) on offense with ball — baits defenders into jumping!
    if (
      this.pumpFakeQueued &&
      p.hasBall &&
      p.jumpY === 0 &&
      p.rimFinishType === 'none' &&
      p.action !== 'pumpfake'
    ) {
      this.triggerPumpFake(p);
      return;
    }

    // 360° Spin Move (R) with ball — disabled while holding ball
    if (
      this.spinQueued &&
      p.hasBall &&
      !p.isHoldingBall &&
      p.stamina > 8 &&
      p.jumpY === 0 &&
      p.dribbleMoveTimer <= 0.08
    ) {
      if (p.action === 'pumpfake') {
        p.action = 'idle';
        p.actionTimer = 0;
      }
      this.triggerSignatureMove(p, 'spin', move.x, move.z);
    }

    // Context-Smart Stepback / Euro-Step (F) with ball (only 1 stepback allowed when holding ball)
    if (
      this.stepEuroQueued &&
      p.hasBall &&
      !(p.isHoldingBall && p.usedHoldStepback) &&
      p.stamina > 8 &&
      p.jumpY === 0 &&
      p.dribbleMoveTimer <= 0.08
    ) {
      if (p.action === 'pumpfake') {
        p.action = 'idle';
        p.actionTimer = 0;
      }
      const targetHoopX = getAttackingSide(p.attr.team) * COURT.HOOP_X;
      const toHoopX = targetHoopX - p.pos.x;
      const toHoopZ = -p.pos.z;
      const distToHoop = Math.hypot(toHoopX, toHoopZ) || 1;
      const moveDot =
        move.x * (toHoopX / distToHoop) + move.z * (toHoopZ / distToHoop);
      const useEuro =
        !p.isHoldingBall &&
        distToHoop < 5.8 &&
        (sprinting || moveDot > 0.15);
      if (p.isHoldingBall && !useEuro) {
        p.usedHoldStepback = true;
      }
      this.triggerSignatureMove(
        p,
        useEuro ? 'eurostep' : 'stepback',
        move.x,
        move.z
      );
    }

    // Steal on defense OR Crossover / Tween / BTB / In-and-Out Hesi (Q) on offense (disabled while holding ball)
    if (this.stealOrMoveQueued) {
      if (
        p.hasBall &&
        !p.isHoldingBall &&
        p.stamina > 8 &&
        p.dribbleMoveTimer <= 0.06
      ) {
        if (p.action === 'pumpfake') {
          p.action = 'idle';
          p.actionTimer = 0;
        }
        this.triggerDribbleMove(p, move.x, move.z);
      } else if (!p.hasBall && p.stealCooldown <= 0) {
        this.attemptSteal(p);
      }
    }

    // Call Pick & Roll Screen (G on offense) OR Double-Team Trap (G on defense)
    if (this.screenOrTrapQueued) {
      if (this.possession === p.attr.team) {
        this.callPickAndRoll(p);
      } else {
        this.triggerDoubleTeamTrap(p);
      }
    }

    // Hold ground cleanly while executing pump fake
    if (p.action === 'pumpfake' && p.hasBall) {
      const targetHoopX = getAttackingSide(p.attr.team) * COURT.HOOP_X;
      p.facing = Math.atan2(targetHoopX - p.pos.x, -p.pos.z);
      p.vel.multiplyScalar(0.8);
      p.isPivoting = false;
      return;
    }

    // Holding the ball (triple-threat): cannot dribble/run — WASD pivots around planted foot, F does stepback
    if (p.hasBall && p.isHoldingBall && p.dribbleMove !== 'stepback') {
      p.stamina = Math.min(100, p.stamina + 13 * dt);
      p.vel.set(0, 0, 0);
      p.lastMoveDirX = 0;
      p.lastMoveDirZ = 0;
      const hasInput = Math.hypot(move.x, move.z) > 0.05;
      if (hasInput) {
        p.isPivoting = true;
        p.pivotPhase += dt * 7.5;
        const pivotYaw = Math.atan2(move.x, move.z);
        const turnRate = this.cameraMode === 'firstPerson' ? 3.8 : 12;
        p.facing = this.dampAngle(p.facing, pivotYaw, turnRate, dt);
      } else {
        p.isPivoting = false;
      }
      return;
    }
    p.isPivoting = false;

    // Jump Block / Rebound on defense or off-ball
    if (
      !p.hasBall &&
      this.blockOrShootPressed &&
      p.jumpY === 0 &&
      p.action !== 'jumping'
    ) {
      p.jumpVelY = 4.15;
      p.action = 'jumping';
      p.actionTimer = 0.5;
    }

    if (p.hasBall) {
      this.checkDirectionalCrossover(p, move.x, move.z, dt);
    } else {
      p.lastMoveDirX = 0;
      p.lastMoveDirZ = 0;
    }

    this.applyPlayerMovement(p, move.x, move.z, sprinting, dt);
  }

  private stepAiPlayer(
    p: PlayerEntity,
    humanId: string,
    diffMod: number,
    dt: number
  ): void {
    // If an alley-oop lob is flying to this teammate, streak straight toward the rim!
    if (
      this.ball.isPassInFlight &&
      this.ball.isAlleyOop &&
      this.ball.passTargetId === p.attr.id
    ) {
      const attackSide = getAttackingSide(p.attr.team);
      const cutX = attackSide * COURT.HOOP_X - attackSide * 1.05;
      const cutZ = 0;
      const dx = cutX - p.pos.x;
      const dz = cutZ - p.pos.z;
      const dist = Math.hypot(dx, dz) || 1;
      if (this.ball.passProgress > 0.72 && p.jumpY === 0) {
        p.jumpVelY = 3.85;
        p.action = 'jumping';
        p.actionTimer = 0.45;
      }
      this.applyPlayerMovement(p, dx / dist, dz / dist, true, dt);
      return;
    }

    const screenTargetPos =
      this.screenState && this.screenState.screenerId === p.attr.id
        ? this._screenSpotVec
        : null;

    const cmd = computeAiCommand(
      p,
      this.players,
      this.ball,
      humanId,
      this.shotClock,
      this.difficulty,
      dt,
      {
        screenTargetPos,
        trapTargetId: this.trapTimer > 0 ? this.trapPlayerId : null,
      }
    );

    if (cmd.dunk && p.hasBall) {
      this.startRimFinish(p, 'dunk');
      return;
    }

    if (cmd.shoot && p.hasBall) {
      const targetHoopX = getAttackingSide(p.attr.team) * COURT.HOOP_X;
      const distToHoop = Math.hypot(targetHoopX - p.pos.x, p.pos.z);
      if (distToHoop < 3.2 && p.jumpY === 0) {
        this.startRimFinish(p, 'layup');
        return;
      }
      p.shotCharge = p.shotSweetSpot + (Math.random() - 0.5) * 0.16;
      this.releasePlayerShot(p, false);
      return;
    }

    if (cmd.passToId && p.hasBall) {
      const target = this.players.find((m) => m.attr.id === cmd.passToId);
      if (target) {
        this.initiatePass(p, target);
        return;
      }
    }

    if (cmd.stealAttempt && !p.hasBall && p.stealCooldown <= 0) {
      this.attemptSteal(p);
    }

    if (cmd.dribbleMove && p.hasBall && p.dribbleMoveTimer <= 0 && p.stamina > 12) {
      this.triggerDribbleMove(p, cmd.moveX, cmd.moveZ);
    }

    if (cmd.jumpBlock && p.jumpY === 0) {
      p.jumpVelY =
        (p.attr.team === 'home' ? 4.28 : 4.0) + p.attr.defenseRating * 0.35;
      p.action = 'jumping';
      p.actionTimer = 0.48;
      if (Math.hypot(cmd.moveX, cmd.moveZ) > 0.1) {
        p.vel.x = cmd.moveX * 4.5;
        p.vel.z = cmd.moveZ * 4.5;
      }
    }

    // Subtle difficulty pacing for opponents
    const speedScale = p.attr.team === 'away' ? diffMod : 1.0;
    if (p.hasBall) {
      this.checkDirectionalCrossover(
        p,
        cmd.moveX * speedScale,
        cmd.moveZ * speedScale,
        dt
      );
    } else {
      p.lastMoveDirX = 0;
      p.lastMoveDirZ = 0;
    }
    this.applyPlayerMovement(
      p,
      cmd.moveX * speedScale,
      cmd.moveZ * speedScale,
      cmd.sprint,
      dt
    );
  }

  private findAlleyOopTarget(
    passer: PlayerEntity,
    teammates: PlayerEntity[]
  ): PlayerEntity | null {
    const attackSide = getAttackingSide(passer.attr.team);
    const hoopX = attackSide * COURT.HOOP_X;
    let best: PlayerEntity | null = null;
    let bestScore = -Infinity;

    for (const mate of teammates) {
      if (mate.attr.id === passer.attr.id) continue;
      const distToHoop = Math.hypot(hoopX - mate.pos.x, mate.pos.z);
      const distFromPasser = Math.hypot(
        mate.pos.x - passer.pos.x,
        mate.pos.z - passer.pos.z
      );
      if (distFromPasser < 1.2) continue;
      const score =
        (14 - distToHoop) * 1.4 + mate.attr.finishRating * 5.0;
      if (score > bestScore) {
        bestScore = score;
        best = mate;
      }
    }
    return best;
  }

  private triggerPumpFake(p: PlayerEntity): void {
    p.dribbleMove = 'none';
    p.dribbleMoveTimer = 0;
    p.action = 'pumpfake';
    p.actionTimer = 0.38;
    p.vel.multiplyScalar(0.35);

    const targetHoopX = getAttackingSide(p.attr.team) * COURT.HOOP_X;
    p.facing = Math.atan2(targetHoopX - p.pos.x, -p.pos.z);

    let baitedAny = false;
    for (const opp of this.players) {
      if (opp.attr.team === p.attr.team || opp.jumpY > 0.05) continue;
      const d = Math.hypot(opp.pos.x - p.pos.x, opp.pos.z - p.pos.z);
      if (d < 2.85) {
        const biteChance = d < 2.0 ? 0.88 : 0.65;
        if (Math.random() < biteChance) {
          opp.jumpVelY = 4.25;
          opp.action = 'jumping';
          opp.actionTimer = 0.52;
          opp.stunTimer = 0.55;
          this.vfx.emitDustPuff(opp.pos.x, opp.pos.z, 0, 0, 6, 0xbae6fd);
          baitedAny = true;
        }
      }
    }
    soundEngine.playSqueak();
    if (baitedAny) {
      this.vfx.emitShockwave(p.pos.x, p.pos.z, 0x38bdf8, 1.85, 0.38);
    }
  }

  private triggerDribbleMove(
    p: PlayerEntity,
    inputX: number,
    inputZ: number
  ): void {
    const targetHoopX = getAttackingSide(p.attr.team) * COURT.HOOP_X;
    const toHoopX = targetHoopX - p.pos.x;
    const toHoopZ = -p.pos.z;
    const distToHoop = Math.hypot(toHoopX, toHoopZ) || 1;
    const inputLen = Math.hypot(inputX, inputZ);
    const hoopDot =
      inputLen > 0.15
        ? (inputX / inputLen) * (toHoopX / distToHoop) +
          (inputZ / inputLen) * (toHoopZ / distToHoop)
        : 0;

    let moves: DribbleMoveType[];
    if (hoopDot > 0.65) {
      moves =
        distToHoop < 5.0
          ? ['hesi', 'btb', 'eurostep']
          : ['hesi', 'btb', 'crossover'];
    } else if (Math.abs(hoopDot) < 0.55 && inputLen > 0.15) {
      moves = ['crossover', 'tween', 'btb'];
    } else {
      moves =
        distToHoop < 5.0
          ? ['crossover', 'tween', 'btb', 'spin', 'eurostep']
          : ['crossover', 'tween', 'btb', 'hesi'];
    }
    const moveType = moves[Math.floor(Math.random() * moves.length)];
    this.triggerSignatureMove(p, moveType, inputX, inputZ);
  }

  private triggerSignatureMove(
    p: PlayerEntity,
    moveType: DribbleMoveType,
    inputX: number,
    inputZ: number
  ): void {
    p.dribbleFromHand = p.dribbleHand;
    // Hesi keeps same hand; all other moves switch dribble hand
    if (moveType !== 'hesi') {
      p.dribbleHand = p.dribbleHand === 1 ? -1 : 1;
    }
    p.dribbleMove = moveType;
    p.dribbleMoveDuration =
      moveType === 'crossover'
        ? 0.34
        : moveType === 'hesi'
          ? 0.36
          : moveType === 'tween'
            ? 0.37
            : moveType === 'btb'
              ? 0.4
              : moveType === 'stepback'
                ? 0.42
                : moveType === 'spin'
                  ? 0.44
                  : 0.48; // eurostep
    p.dribbleMoveTimer = p.dribbleMoveDuration;
    p.dribbleMoveBounced = false;
    p.stamina = Math.max(0, p.stamina - (moveType === 'spin' || moveType === 'eurostep' ? 9 : 7));

    const targetHoopX = getAttackingSide(p.attr.team) * COURT.HOOP_X;
    const toHoopX = targetHoopX - p.pos.x;
    const toHoopZ = -p.pos.z;
    const hoopLen = Math.hypot(toHoopX, toHoopZ) || 1;
    const hoopDirX = toHoopX / hoopLen;
    const hoopDirZ = toHoopZ / hoopLen;

    const sinF = Math.sin(p.facing);
    const cosF = Math.cos(p.facing);
    const rightX = cosF;
    const rightZ = -sinF;
    const shiftX = rightX * p.dribbleHand;
    const shiftZ = rightZ * p.dribbleHand;
    const hasInput = Math.hypot(inputX, inputZ) > 0.15;

    if (moveType === 'stepback') {
      // Hop cleanly backward away from attacking hoop (plus subtle input bias)
      const backX = -hoopDirX + (hasInput ? inputX * 0.35 : 0);
      const backZ = -hoopDirZ + (hasInput ? inputZ * 0.35 : 0);
      const len = Math.hypot(backX, backZ) || 1;
      p.dribbleBurstDirX = backX / len;
      p.dribbleBurstDirZ = backZ / len;
      p.jumpVelY = Math.max(p.jumpVelY, 2.05);
    } else if (moveType === 'eurostep') {
      // Forward attack axis toward rim (movement step-slalom overlays laterally)
      const fwdX = hasInput ? inputX * 0.55 + hoopDirX * 0.45 : hoopDirX;
      const fwdZ = hasInput ? inputZ * 0.55 + hoopDirZ * 0.45 : hoopDirZ;
      const len = Math.hypot(fwdX, fwdZ) || 1;
      p.dribbleBurstDirX = fwdX / len;
      p.dribbleBurstDirZ = fwdZ / len;
    } else if (moveType === 'spin') {
      // Explosive drive spin forward & around defender
      const rawX = hasInput
        ? inputX * 0.72 + hoopDirX * 0.28
        : hoopDirX * 0.8 + shiftX * 0.35;
      const rawZ = hasInput
        ? inputZ * 0.72 + hoopDirZ * 0.28
        : hoopDirZ * 0.8 + shiftZ * 0.35;
      const len = Math.hypot(rawX, rawZ) || 1;
      p.dribbleBurstDirX = rawX / len;
      p.dribbleBurstDirZ = rawZ / len;
    } else {
      // Smooth diagonal glide burst aligned with input + lateral shift to new ball hand
      const rawBurstX = hasInput
        ? inputX * 0.78 + shiftX * 0.22
        : sinF * 0.56 + shiftX * 0.82;
      const rawBurstZ = hasInput
        ? inputZ * 0.78 + shiftZ * 0.22
        : cosF * 0.56 + shiftZ * 0.82;
      const burstLen = Math.hypot(rawBurstX, rawBurstZ) || 1;
      p.dribbleBurstDirX = rawBurstX / burstLen;
      p.dribbleBurstDirZ = rawBurstZ / burstLen;
    }

    // Directional opposite-side crossover ankle-breaker check (occasional, never 100%)
    let brokeAnkles = false;
    if (moveType !== 'hesi') {
      const checkRadius =
        moveType === 'spin' || moveType === 'stepback' ? 2.2 : 1.95;
      for (const opp of this.players) {
        if (opp.attr.team === p.attr.team) continue;
        if (opp.jumpY >= 0.15 || opp.fallTimer > 0 || opp.crossoverCooldown > 0) {
          continue;
        }
        const dx = opp.pos.x - p.pos.x;
        const dz = opp.pos.z - p.pos.z;
        const d = Math.hypot(dx, dz);
        if (d >= checkRadius || d < 0.05) continue;

        const dirToOppX = dx / d;
        const dirToOppZ = dz / d;
        // Defender must actually be guarding near/in front of the ball-handler
        const guardDot = dirToOppX * hoopDirX + dirToOppZ * hoopDirZ;
        if (guardDot < -0.15) continue;

        // Lateral axis across defender relative to ball-handler -> defender vector
        const perpX = -dirToOppZ;
        const perpZ = dirToOppX;
        const latCross = Math.abs(
          p.dribbleBurstDirX * perpX + p.dribbleBurstDirZ * perpZ
        );
        const oppBurstDot =
          opp.vel.x * p.dribbleBurstDirX + opp.vel.z * p.dribbleBurstDirZ;
        const oppClosingDot = -(opp.vel.x * dirToOppX + opp.vel.z * dirToOppZ);

        const isActualCross =
          moveType === 'spin' || moveType === 'stepback'
            ? latCross > 0.32 || oppBurstDot < 0.25 || oppClosingDot > 0.75
            : latCross > 0.36 || oppBurstDot < -0.25;
        if (!isActualCross) continue;

        // Lock per-defender check cooldown whether it drops or not
        opp.crossoverCooldown = 1.65;

        const baseOdds =
          moveType === 'spin'
            ? 0.36
            : moveType === 'btb' || moveType === 'eurostep'
              ? 0.33
              : moveType === 'stepback'
                ? 0.3
                : 0.27;
        const momentumBonus = oppBurstDot < -0.45 ? 0.11 : 0;
        const attrEdge =
          (p.attr.speed - opp.attr.speed) * 0.035 +
          (0.72 - opp.attr.defenseRating) * 0.16;
        const dropChance = THREE.MathUtils.clamp(
          baseOdds + momentumBonus + attrEdge,
          0.14,
          0.48
        );

        if (Math.random() < dropChance) {
          this.dropDefenderToFloor(
            p,
            opp,
            p.dribbleBurstDirX,
            p.dribbleBurstDirZ
          );
          brokeAnkles = true;
        }
      }
    }

    this.vfx.emitDustPuff(
      p.pos.x,
      p.pos.z,
      p.dribbleBurstDirX,
      p.dribbleBurstDirZ,
      brokeAnkles ? 10 : 6,
      brokeAnkles ? 0xbae6fd : 0xe2e8f0
    );
    soundEngine.playSqueak();
  }

  private dropDefenderToFloor(
    handler: PlayerEntity,
    opp: PlayerEntity,
    cutDirX: number,
    cutDirZ: number
  ): void {
    opp.fallTimer = 1.75;
    opp.stunTimer = 1.85;
    opp.crossoverCooldown = 3.5;
    opp.action = 'idle';
    opp.actionTimer = 0;

    // Slight slip impulse opposite to the crossover cut
    const slipX = opp.pos.x - handler.pos.x;
    const slipZ = opp.pos.z - handler.pos.z;
    const slipLen = Math.hypot(slipX, slipZ) || 1;
    opp.vel.set(
      (slipX / slipLen) * 1.4 - cutDirX * 1.6,
      0,
      (slipZ / slipLen) * 1.4 - cutDirZ * 1.6
    );

    this.vfx.emitShockwave(opp.pos.x, opp.pos.z, 0x38bdf8, 2.1, 0.48);
    this.vfx.emitDustPuff(
      opp.pos.x,
      opp.pos.z,
      -cutDirX,
      -cutDirZ,
      9,
      0xbae6fd
    );
    this.triggerCrowdCheer(1.55, false, handler.attr.team, 'ooo', true);
    this.pushCallout(
      'ANKLE BREAKER!',
      `#${handler.attr.number} ${handler.attr.name} drops #${opp.attr.number} ${opp.attr.name}`,
      handler.attr.team
    );
  }

  private checkDirectionalCrossover(
    p: PlayerEntity,
    moveX: number,
    moveZ: number,
    dt: number
  ): void {
    if (
      !p.hasBall ||
      p.isHoldingBall ||
      p.jumpY > 0.02 ||
      p.rimFinishType !== 'none' ||
      p.dribbleMove !== 'none' ||
      p.isChargingShot
    ) {
      p.lastMoveDirX = THREE.MathUtils.damp(p.lastMoveDirX, 0, 8, dt);
      p.lastMoveDirZ = THREE.MathUtils.damp(p.lastMoveDirZ, 0, 8, dt);
      return;
    }

    const moveLen = Math.hypot(moveX, moveZ);
    if (moveLen < 0.25) {
      p.lastMoveDirX = THREE.MathUtils.damp(p.lastMoveDirX, 0, 6, dt);
      p.lastMoveDirZ = THREE.MathUtils.damp(p.lastMoveDirZ, 0, 6, dt);
      return;
    }

    const nx = moveX / moveLen;
    const nz = moveZ / moveLen;
    const prevLen = Math.hypot(p.lastMoveDirX, p.lastMoveDirZ);
    const speed = Math.hypot(p.vel.x, p.vel.z);

    if (prevLen > 0.55 && speed > 2.9) {
      const prevNx = p.lastMoveDirX / prevLen;
      const prevNz = p.lastMoveDirZ / prevLen;
      const turnDot = prevNx * nx + prevNz * nz;

      if (turnDot < 0.26) {
        const targetHoopX = getAttackingSide(p.attr.team) * COURT.HOOP_X;
        const toHoopX = targetHoopX - p.pos.x;
        const toHoopZ = -p.pos.z;
        const hoopLen = Math.hypot(toHoopX, toHoopZ) || 1;
        const hoopDirX = toHoopX / hoopLen;
        const hoopDirZ = toHoopZ / hoopLen;

        for (const opp of this.players) {
          if (opp.attr.team === p.attr.team) continue;
          if (
            opp.jumpY >= 0.15 ||
            opp.fallTimer > 0 ||
            opp.crossoverCooldown > 0
          ) {
            continue;
          }

          const dx = opp.pos.x - p.pos.x;
          const dz = opp.pos.z - p.pos.z;
          const d = Math.hypot(dx, dz);
          if (d >= 1.65 || d < 0.05) continue;

          const dirToOppX = dx / d;
          const dirToOppZ = dz / d;
          if (dirToOppX * hoopDirX + dirToOppZ * hoopDirZ < -0.2) continue;

          const perpX = -dirToOppZ;
          const perpZ = dirToOppX;
          const oldLat = prevNx * perpX + prevNz * perpZ;
          const newLat = nx * perpX + nz * perpZ;
          const flippedSide = oldLat * newLat < -0.14;
          const oppMomentumWrongWay =
            opp.vel.x * prevNx + opp.vel.z * prevNz > 0.65 &&
            opp.vel.x * nx + opp.vel.z * nz < 0.2;

          if (!flippedSide && !oppMomentumWrongWay) continue;

          // Only one probabilistic roll per crossover side-switch
          opp.crossoverCooldown = 1.85;
          const dropChance = THREE.MathUtils.clamp(
            0.18 +
              (p.attr.speed - opp.attr.speed) * 0.03 +
              (0.72 - opp.attr.defenseRating) * 0.14,
            0.11,
            0.31
          );

          if (Math.random() < dropChance) {
            p.dribbleHand = p.dribbleHand === 1 ? -1 : 1;
            this.dropDefenderToFloor(p, opp, nx, nz);
            soundEngine.playSqueak();
            break;
          }
        }
      }
    }

    p.lastMoveDirX = THREE.MathUtils.damp(p.lastMoveDirX, nx, 5.2, dt);
    p.lastMoveDirZ = THREE.MathUtils.damp(p.lastMoveDirZ, nz, 5.2, dt);
  }

  private triggerCrowdCheer(
    duration: number,
    big: boolean,
    team: TeamId | 'neutral' = 'neutral',
    mode: 'cheer' | 'ooo' = 'cheer',
    playAudio = true
  ): void {
    this.crowdExciteTimer = Math.max(this.crowdExciteTimer, duration);
    this.crowdExciteTeam = team;
    if (playAudio) {
      if (mode === 'ooo') {
        soundEngine.playCrowdOoo();
      } else {
        soundEngine.playCrowdCheer(big);
      }
    }
  }

  private attemptSteal(defender: PlayerEntity): void {
    const isHuman = defender.attr.id === this.controlledPlayerId;
    const isHomeAi = !isHuman && defender.attr.team === 'home';
    defender.stealCooldown = isHuman ? 0.85 : isHomeAi ? 1.1 : 1.85;
    defender.action = 'stealing';
    defender.actionTimer = 0.26;

    const holder = this.players.find(
      (m) => m.attr.id === this.ball.ownerId && m.attr.team !== defender.attr.team
    );
    if (!holder) return;

    const dx = holder.pos.x - defender.pos.x;
    const dz = holder.pos.z - defender.pos.z;
    const dist = Math.hypot(dx, dz);

    if ((isHuman || isHomeAi) && dist < 2.2 && dist > 0.2) {
      const lunge = isHuman ? 0.35 : 0.32;
      defender.pos.x += (dx / dist) * lunge;
      defender.pos.z += (dz / dist) * lunge;
    } else if (!isHuman && dist < 1.45 && dist > 0.2) {
      defender.pos.x += (dx / dist) * 0.16;
      defender.pos.z += (dz / dist) * 0.16;
    }

    const reach = isHuman ? 1.55 : isHomeAi ? 1.45 : 1.16;
    if (dist < reach * 1.12) {
      soundEngine.playStealSlap();
    }
    if (dist < reach) {
      if (holder.isChargingShot || holder.rimFinishType !== 'none') {
        if (!this.pendingFoul && Math.random() < 0.58) {
          if (holder.isChargingShot) {
            holder.isChargingShot = false;
            holder.shotCharge = 0;
            this.callShootingFoul(
              holder,
              defender,
              isThreePointPosition(holder.pos, holder.attr.team),
              true
            );
          } else {
            this.callShootingFoul(holder, defender, false, false);
          }
        }
        return;
      }

      const moveProtect = holder.dribbleMove !== 'none'
        ? 0.42
        : holder.isHoldingBall
          ? holder.isPivoting
            ? 0.62
            : 0.85
          : 1.0;
      const baseChance = isHuman
        ? 0.45 + defender.attr.defenseRating * 0.25
        : isHomeAi
          ? 0.42 + defender.attr.defenseRating * 0.26
          : 0.2 + defender.attr.defenseRating * 0.16;
      if (Math.random() < baseChance * moveProtect) {
        holder.stunTimer = 0.5;
        defender.stats.steals += 1;
        this.assignBallToPlayer(defender);
        soundEngine.playSqueak();
        this.triggerCrowdCheer(1.45, false, defender.attr.team, 'cheer', true);
        this.pushCallout(
          'STEAL!',
          `#${defender.attr.number} ${defender.attr.name} strips the ball`,
          defender.attr.team
        );
      } else if (dist < reach * 0.94 && !this.pendingFoul) {
        const reachInChance = THREE.MathUtils.clamp(
          (holder.isHoldingBall || holder.action === 'pumpfake'
            ? 0.3
            : holder.dribbleMove !== 'none'
              ? 0.3
              : 0.21) +
            (0.78 - defender.attr.defenseRating) * 0.14,
          0.14,
          0.42
        );
        if (Math.random() < reachInChance) {
          this.callNonShootingFoul(holder, defender, 'REACH-IN FOUL');
        }
      }
    }
  }

  private callNonShootingFoul(
    holder: PlayerEntity,
    defender: PlayerEntity,
    foulLabel: string
  ): void {
    const teamFouls = this.recordFoul(defender);
    soundEngine.playWhistle();
    defender.stunTimer = Math.max(defender.stunTimer, 0.58);
    this.vfx.emitShockwave(holder.pos.x, holder.pos.z, 0xfbbf24, 1.85, 0.36);

    if (teamFouls >= 5) {
      this.pendingFoul = {
        shooterId: holder.attr.id,
        shooterTeam: holder.attr.team,
        foulerId: defender.attr.id,
        foulerName: defender.attr.name,
        foulerNumber: defender.attr.number,
        isThree: false,
        wasMade: false,
        waitTimer: 0.72,
      };
      this.pushCallout(
        'BONUS FOUL · 2 FTs',
        `#${defender.attr.number} ${defender.attr.name} (${teamFouls} team fls) — Penalty Free Throws`,
        holder.attr.team
      );
      this.emitHud();
      return;
    }

    const attackDir = getAttackingSide(holder.attr.team);
    const isOffBaseline =
      Math.abs(holder.pos.x) > COURT.HALF_LENGTH - 2.0 &&
      Math.sign(holder.pos.x) === attackDir;
    const spotLabel = isOffBaseline ? 'Baseline' : 'Sideline';
    const teamName = holder.attr.team === 'home' ? 'Metro' : 'Titans';

    this.pushCallout(
      `${foulLabel} · OUT OF BOUNDS`,
      `#${defender.attr.number} ${defender.attr.name} (${teamFouls}/5 fls) — ${teamName} ${spotLabel} Ball`,
      holder.attr.team
    );
    this.setupInbound(holder.attr.team, {
      foulX: holder.pos.x,
      foulZ: holder.pos.z,
      receiverId: holder.attr.id,
      isFoul: true,
    });
    this.emitHud();
  }

  private applyPlayerMovement(
    p: PlayerEntity,
    dirX: number,
    dirZ: number,
    sprinting: boolean,
    dt: number
  ): void {
    if (p.fallTimer > 0) {
      p.vel.x = THREE.MathUtils.damp(p.vel.x, 0, 6.2, dt);
      p.vel.z = THREE.MathUtils.damp(p.vel.z, 0, 6.2, dt);
      p.pos.x = THREE.MathUtils.clamp(
        p.pos.x + p.vel.x * dt,
        -COURT.HALF_LENGTH + 0.45,
        COURT.HALF_LENGTH - 0.45
      );
      p.pos.z = THREE.MathUtils.clamp(
        p.pos.z + p.vel.z * dt,
        -COURT.HALF_WIDTH + 0.45,
        COURT.HALF_WIDTH - 0.45
      );
      return;
    }

    const dirLen = Math.hypot(dirX, dirZ);
    const hasInput = dirLen > 0.05;

    if (sprinting && hasInput) {
      p.stamina = Math.max(0, p.stamina - 18 * dt);
    } else {
      p.stamina = Math.min(100, p.stamina + 13 * dt);
    }

    const ballPenalty = p.hasBall ? 0.94 : 1.0;
    const sprintMult = sprinting && p.stamina > 4 ? 1.32 : 1.0;
    const fireSpeedMult = p.streak >= 3 ? 1.05 : 1.0;
    const targetSpeed = p.attr.speed * ballPenalty * sprintMult * fireSpeedMult;

    const targetVxBase = hasInput ? (dirX / dirLen) * targetSpeed : 0;
    const targetVzBase = hasInput ? (dirZ / dirLen) * targetSpeed : 0;

    let burstVx = 0;
    let burstVz = 0;
    let inMove = false;
    if (
      p.hasBall &&
      p.dribbleMove !== 'none' &&
      p.dribbleMoveTimer > 0 &&
      p.dribbleMoveDuration > 0
    ) {
      inMove = true;
      const t = THREE.MathUtils.clamp(
        1 - p.dribbleMoveTimer / p.dribbleMoveDuration,
        0,
        1
      );
      if (p.dribbleMove === 'eurostep') {
        // Forward glide + sharp left-then-right lateral S-curve around paint defenders
        const fwdSpeed = Math.sin(t * Math.PI) * 4.9;
        const perpX = -p.dribbleBurstDirZ;
        const perpZ = p.dribbleBurstDirX;
        const latSpeed = Math.sin(t * Math.PI * 2) * p.dribbleHand * 4.4;
        burstVx = p.dribbleBurstDirX * fwdSpeed + perpX * latSpeed;
        burstVz = p.dribbleBurstDirZ * fwdSpeed + perpZ * latSpeed;
      } else if (p.dribbleMove === 'stepback') {
        // Quick hop backward early, then plant feet cleanly for the shot
        const hopSpeed = t < 0.72 ? Math.sin((t / 0.72) * Math.PI) * 5.8 : 0;
        burstVx = p.dribbleBurstDirX * hopSpeed;
        burstVz = p.dribbleBurstDirZ * hopSpeed;
      } else if (p.dribbleMove === 'hesi') {
        // Stutter slow-down on first 40%, explosive burst on second 60%
        const hesiBurst = t > 0.38 ? Math.sin(((t - 0.38) / 0.62) * Math.PI) * 5.4 : 0.4;
        burstVx = p.dribbleBurstDirX * hesiBurst;
        burstVz = p.dribbleBurstDirZ * hesiBurst;
      } else {
        const peak =
          p.dribbleMove === 'spin' ? 5.6 : p.dribbleMove === 'btb' ? 4.3 : 4.7;
        const burstSpeed = Math.sin(t * Math.PI) * peak;
        burstVx = p.dribbleBurstDirX * burstSpeed;
        burstVz = p.dribbleBurstDirZ * burstSpeed;
      }
    }

    const targetVx =
      p.dribbleMove === 'stepback' ? burstVx : targetVxBase + burstVx;
    const targetVz =
      p.dribbleMove === 'stepback' ? burstVz : targetVzBase + burstVz;

    // Crisp athletic acceleration & deceleration
    const accel = inMove ? 19 : hasInput ? 13 : 16;
    p.vel.x = THREE.MathUtils.damp(p.vel.x, targetVx, accel, dt);
    p.vel.z = THREE.MathUtils.damp(p.vel.z, targetVz, accel, dt);

    const prevX = p.pos.x;
    const prevZ = p.pos.z;
    p.pos.x += p.vel.x * dt;
    p.pos.z += p.vel.z * dt;

    // Keep inbounds players inside boundary; smoothly return out-of-bounds inbounders onto court
    const minX = -COURT.HALF_LENGTH + 0.45;
    const maxX = COURT.HALF_LENGTH - 0.45;
    const minZ = -COURT.HALF_WIDTH + 0.45;
    const maxZ = COURT.HALF_WIDTH - 0.45;

    if (prevX < minX) {
      p.pos.x = Math.min(minX, prevX + 4.8 * dt);
    } else if (prevX > maxX) {
      p.pos.x = Math.max(maxX, prevX - 4.8 * dt);
    } else {
      p.pos.x = THREE.MathUtils.clamp(p.pos.x, minX, maxX);
    }

    if (prevZ < minZ) {
      p.pos.z = Math.min(minZ, prevZ + 4.8 * dt);
    } else if (prevZ > maxZ) {
      p.pos.z = Math.max(maxZ, prevZ - 4.8 * dt);
    } else {
      p.pos.z = THREE.MathUtils.clamp(p.pos.z, minZ, maxZ);
    }

    // Facing orientation
    if (
      this.cameraMode === 'firstPerson' &&
      p.attr.id === this.controlledPlayerId &&
      !p.isChargingShot &&
      p.action !== 'dunking' &&
      p.action !== 'layup'
    ) {
      p.facing = this.dampAngle(
        p.facing,
        this.fpYaw + this.fpLookYawOffset,
        16,
        dt
      );
      if (!p.hasBall && p.action === 'idle' && hasInput) {
        p.action = this.possession !== p.attr.team ? 'defending' : 'run';
      } else if (!hasInput && (p.action === 'run' || p.action === 'defending')) {
        p.action = 'idle';
      }
    } else if (p.hasBall) {
      if (p.dribbleMove === 'stepback' || p.dribbleMove === 'eurostep') {
        const targetHoopX = getAttackingSide(p.attr.team) * COURT.HOOP_X;
        const hoopAngle = Math.atan2(targetHoopX - p.pos.x, -p.pos.z);
        p.facing = this.dampAngle(p.facing, hoopAngle, 14, dt);
      } else if (hasInput) {
        const moveAngle = Math.atan2(p.vel.x, p.vel.z);
        p.facing = this.dampAngle(p.facing, moveAngle, 12, dt);
      } else {
        const targetHoopX = getAttackingSide(p.attr.team) * COURT.HOOP_X;
        const hoopAngle = Math.atan2(targetHoopX - p.pos.x, -p.pos.z);
        p.facing = this.dampAngle(p.facing, hoopAngle, 10, dt);
      }
    } else if (this.possession !== p.attr.team) {
      // Defenders face the ball handler while sliding!
      const ballAngle = Math.atan2(
        this.ball.pos.x - p.pos.x,
        this.ball.pos.z - p.pos.z
      );
      p.facing = this.dampAngle(p.facing, ballAngle, 10, dt);
      if (p.action === 'idle' && hasInput) p.action = 'defending';
    } else if (hasInput) {
      const moveAngle = Math.atan2(p.vel.x, p.vel.z);
      p.facing = this.dampAngle(p.facing, moveAngle, 12, dt);
      if (p.action === 'idle') p.action = 'run';
    } else if (p.action === 'run' || p.action === 'defending') {
      p.action = 'idle';
    }
  }

  private dampAngle(
    current: number,
    target: number,
    lambda: number,
    dt: number
  ): number {
    let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (diff < -Math.PI) diff += Math.PI * 2;
    return current + diff * (1 - Math.exp(-lambda * dt));
  }

  private updateDribbleBall(owner: PlayerEntity, dt: number): void {
    if (owner.action === 'dunking' || owner.action === 'layup') {
      const sinF = Math.sin(owner.facing);
      const cosF = Math.cos(owner.facing);
      const rightX = cosF;
      const rightZ = -sinF;
      const t =
        owner.rimFinishDuration > 0
          ? THREE.MathUtils.clamp(
              1 - owner.rimFinishTimer / owner.rimFinishDuration,
              0,
              1
            )
          : 1;

      if (owner.action === 'dunking') {
        if (owner.rimFinishVariant === 'windmill') {
          // Orbit ball around shoulder along windmill arc
          const orbit = -0.45 + t * Math.PI * 1.95;
          const r = 0.54;
          const fwdOff = Math.sin(orbit) * r;
          const yOff = owner.attr.height * 0.78 - Math.cos(orbit) * r;
          this.ball.pos.set(
            owner.pos.x + sinF * fwdOff + rightX * 0.24,
            yOff + owner.jumpY,
            owner.pos.z + cosF * fwdOff + rightZ * 0.24
          );
        } else if (owner.rimFinishVariant === 'twoHand') {
          // Cock behind head then whip forward to rim
          const slam = t > 0.62 ? (t - 0.62) / 0.38 : 0;
          const fwdOff = THREE.MathUtils.lerp(-0.24, 0.38, slam);
          const yOff =
            owner.attr.height * THREE.MathUtils.lerp(1.18, 1.28, slam);
          this.ball.pos.set(
            owner.pos.x + sinF * fwdOff,
            yOff + owner.jumpY,
            owner.pos.z + cosF * fwdOff
          );
        } else {
          // Tomahawk back-cock to explosive forward slam
          const slam = t > 0.58 ? (t - 0.58) / 0.42 : 0;
          const fwdOff = THREE.MathUtils.lerp(-0.26, 0.42, slam);
          const yOff =
            owner.attr.height * THREE.MathUtils.lerp(1.22, 1.28, slam);
          this.ball.pos.set(
            owner.pos.x + sinF * fwdOff + rightX * 0.2,
            yOff + owner.jumpY,
            owner.pos.z + cosF * fwdOff + rightZ * 0.2
          );
        }
      } else {
        // Layup: scoop / reverse / fingerRoll hand tracking
        const fwdOff =
          owner.rimFinishVariant === 'scoop'
            ? THREE.MathUtils.lerp(0.28, 0.44, t)
            : 0.36;
        const yOff =
          owner.rimFinishVariant === 'scoop'
            ? owner.attr.height * THREE.MathUtils.lerp(0.68, 1.15, t)
            : owner.attr.height * THREE.MathUtils.lerp(0.95, 1.24, t);
        this.ball.pos.set(
          owner.pos.x + sinF * fwdOff + rightX * 0.22,
          yOff + owner.jumpY,
          owner.pos.z + cosF * fwdOff + rightZ * 0.22
        );
      }
      return;
    }

    if (owner.action === 'pumpfake') {
      const sinF = Math.sin(owner.facing);
      const cosF = Math.cos(owner.facing);
      const t = THREE.MathUtils.clamp(1 - owner.actionTimer / 0.38, 0, 1);
      const bell = Math.sin(t * Math.PI);
      const liftY = THREE.MathUtils.lerp(
        owner.attr.height * 0.72,
        owner.attr.height * 1.12,
        bell
      );
      this.ball.pos.set(
        owner.pos.x + sinF * (0.28 + bell * 0.08),
        liftY + owner.jumpY,
        owner.pos.z + cosF * (0.28 + bell * 0.08)
      );
      return;
    }

    if (owner.isChargingShot) {
      // Lift ball into shooting pocket!
      const sinF = Math.sin(owner.facing);
      const cosF = Math.cos(owner.facing);
      const liftY = THREE.MathUtils.lerp(
        owner.attr.height * 0.72,
        owner.attr.height * 1.12,
        Math.min(1, owner.shotCharge * 1.4)
      );
      this.ball.pos.set(
        owner.pos.x + sinF * 0.28,
        liftY + owner.jumpY,
        owner.pos.z + cosF * 0.28
      );
      return;
    }

    const speed = Math.hypot(owner.vel.x, owner.vel.z);
    const handY = owner.attr.height * 0.48;
    const sinF = Math.sin(owner.facing);
    const cosF = Math.cos(owner.facing);
    const rightX = cosF;
    const rightZ = -sinF;

    if (
      owner.dribbleMove !== 'none' &&
      owner.dribbleMoveTimer > 0 &&
      owner.dribbleMoveDuration > 0
    ) {
      const t = THREE.MathUtils.clamp(
        1 - owner.dribbleMoveTimer / owner.dribbleMoveDuration,
        0,
        1
      );
      const from = owner.dribbleFromHand;
      const to = owner.dribbleHand;
      const crossEase = 0.5 - 0.5 * Math.cos(t * Math.PI);

      let localLat = THREE.MathUtils.lerp(from * 0.27, to * 0.27, crossEase);
      let localFwd = 0.34;
      let localY = handY;

      if (owner.dribbleMove === 'spin') {
        // Ball orbits cleanly around the body matching the 360-degree spin!
        const spinYaw = owner.facing + to * t * Math.PI * 2;
        const spinSin = Math.sin(spinYaw);
        const spinCos = Math.cos(spinYaw);
        const spinRightX = spinCos;
        const spinRightZ = -spinSin;
        const handSide = to * 0.28;
        this.ball.pos.set(
          owner.pos.x + spinSin * 0.32 + spinRightX * handSide,
          handY * 1.04 + owner.jumpY,
          owner.pos.z + spinCos * 0.32 + spinRightZ * handSide
        );
        this.ball.spin.set(speed * 1.8, to * 8.5, 0);
        return;
      } else if (owner.dribbleMove === 'stepback') {
        if (owner.isHoldingBall) {
          // Cradled two-hand stepback without dribbling bounce
          localLat = THREE.MathUtils.lerp(0.08, 0.04, t);
          localFwd = THREE.MathUtils.lerp(0.3, 0.28, t);
          localY = THREE.MathUtils.lerp(
            owner.attr.height * 0.68,
            owner.attr.height * 0.84,
            t
          );
        } else if (t < 0.52) {
          // Low push-dribble early, then gather smoothly into shooting pocket
          const bounceArc = Math.pow(Math.abs(t / 0.52 - 0.5) * 2, 1.3);
          localY = COURT.BALL_RADIUS + bounceArc * (handY - COURT.BALL_RADIUS);
          if (t >= 0.25 && !owner.dribbleMoveBounced) {
            owner.dribbleMoveBounced = true;
            soundEngine.playBounce(0.36);
          }
        } else {
          const gather = (t - 0.52) / 0.48;
          localLat = THREE.MathUtils.lerp(to * 0.27, 0.06, gather);
          localFwd = THREE.MathUtils.lerp(0.34, 0.28, gather);
          localY = THREE.MathUtils.lerp(handY, owner.attr.height * 0.84, gather);
        }
      } else if (owner.dribbleMove === 'eurostep') {
        // Two-hand high cradle sweeping side-to-side past defenders
        const sway = Math.sin(t * Math.PI * 2) * to;
        localLat = sway * 0.24;
        localFwd = 0.32;
        localY = owner.attr.height * (0.94 + Math.sin(t * Math.PI) * 0.14);
      } else if (owner.dribbleMove === 'hesi') {
        // Hang hesitation wide outside, then bounce & snap forward
        localLat = to * (0.28 + Math.sin(t * Math.PI) * 0.16);
        localFwd = 0.35 + Math.sin(t * Math.PI) * 0.1;
        if (t < 0.45) {
          localY = handY * (1.18 + Math.sin((t / 0.45) * Math.PI) * 0.22);
        } else {
          const b = Math.pow(Math.abs((t - 0.45) / 0.55 - 0.5) * 2, 1.3);
          localY = COURT.BALL_RADIUS + b * (handY - COURT.BALL_RADIUS);
          if (t >= 0.72 && !owner.dribbleMoveBounced) {
            owner.dribbleMoveBounced = true;
            soundEngine.playBounce(0.34);
          }
        }
      } else if (owner.dribbleMove === 'tween') {
        // Between-the-legs diagonal path passing cleanly between split knees
        localFwd = 0.32 - Math.sin(t * Math.PI) * 0.32;
        const bounceArc = Math.pow(Math.abs(t - 0.5) * 2, 1.4);
        localY =
          COURT.BALL_RADIUS +
          bounceArc * (handY * 0.92 - COURT.BALL_RADIUS);

        if (t >= 0.48 && !owner.dribbleMoveBounced) {
          owner.dribbleMoveBounced = true;
          soundEngine.playBounce(0.36);
        }
      } else if (owner.dribbleMove === 'btb') {
        // Smooth elliptical wrap behind the player's hips/back
        localLat =
          from * 0.27 * Math.cos(t * Math.PI) +
          from * 0.14 * Math.sin(t * Math.PI * 2);
        localFwd = 0.32 * Math.cos(t * Math.PI * 2);
        localY = handY * (0.96 - 0.14 * Math.sin(t * Math.PI));

        if (t >= 0.18 && !owner.dribbleMoveBounced) {
          owner.dribbleMoveBounced = true;
          soundEngine.playBounce(0.24);
        }
      } else {
        // Crisp low front V-crossover bounce
        localFwd = 0.34 + Math.sin(t * Math.PI) * 0.14;
        const bounceArc = Math.pow(Math.abs(t - 0.5) * 2, 1.35);
        localY = COURT.BALL_RADIUS + bounceArc * (handY - COURT.BALL_RADIUS);

        if (t >= 0.48 && !owner.dribbleMoveBounced) {
          owner.dribbleMoveBounced = true;
          soundEngine.playBounce(0.36);
        }
      }

      owner.dribbleLatOffset = localLat / 0.27;
      this.ball.pos.set(
        owner.pos.x + sinF * localFwd + rightX * localLat,
        localY + owner.jumpY,
        owner.pos.z + cosF * localFwd + rightZ * localLat
      );
      this.ball.spin.set(speed * 1.4, to * 5.2, -to * 3.6);
      return;
    }

    if (owner.isHoldingBall) {
      // Triple-threat cradle while holding ball / pivoting (no dribble or floor bounce)
      const step = owner.isPivoting ? Math.sin(owner.pivotPhase) : 0;
      const localFwd = 0.3;
      const localLat = step * 0.14;
      const localY = owner.attr.height * 0.66 + Math.abs(step) * 0.04;
      this.ball.pos.set(
        owner.pos.x + sinF * localFwd + rightX * localLat,
        localY + owner.jumpY,
        owner.pos.z + cosF * localFwd + rightZ * localLat
      );
      this.ball.spin.set(0, 0, 0);
      return;
    }

    const prevPhase = owner.dribblePhase;
    owner.dribblePhase += dt * (7.5 + speed * 0.9);
    owner.dribbleLatOffset = THREE.MathUtils.damp(
      owner.dribbleLatOffset,
      owner.dribbleHand,
      16,
      dt
    );

    // Play soft bounce sound at bottom of dribble cycle
    if (
      Math.floor(prevPhase / (Math.PI * 2)) !==
      Math.floor(owner.dribblePhase / (Math.PI * 2))
    ) {
      soundEngine.playBounce(0.28);
    }

    const bounce = Math.abs(Math.sin(owner.dribblePhase * 0.5));
    const y = COURT.BALL_RADIUS + bounce * (handY - COURT.BALL_RADIUS);

    this.ball.pos.set(
      owner.pos.x + sinF * 0.34 + rightX * (owner.dribbleLatOffset * 0.26),
      y + owner.jumpY,
      owner.pos.z + cosF * 0.34 + rightZ * (owner.dribbleLatOffset * 0.26)
    );
    this.ball.spin.set(speed * 1.5, 0, 0);
  }

  private updateCamera(dt: number): void {
    if (this.phase === 'intro') {
      const angle = this.elapsed * 0.14;
      _camDesired.set(Math.sin(angle) * 16.5, 7.2, Math.cos(angle) * 16.5);
      _camTarget.set(0, 1.35, 0);
      const camLambda = 3.5;
      this.camera.position.x = THREE.MathUtils.damp(
        this.camera.position.x,
        _camDesired.x,
        camLambda,
        dt
      );
      this.camera.position.y = THREE.MathUtils.damp(
        this.camera.position.y,
        _camDesired.y,
        camLambda,
        dt
      );
      this.camera.position.z = THREE.MathUtils.damp(
        this.camera.position.z,
        _camDesired.z,
        camLambda,
        dt
      );
      if (Math.abs(this.camera.fov - 46) > 0.05) {
        this.camera.fov = THREE.MathUtils.damp(this.camera.fov, 46, 4.5, dt);
        this.camera.updateProjectionMatrix();
      }
      this.camera.lookAt(_camTarget);
      return;
    }

    if (this.phase === 'replay') {
      const hoopSide = Math.sign(this.replayTargetHoopX) || 1;
      const progress = this.replayInfo ? this.replayInfo.progress : 0;
      const sideSign = this.replayShooterSideZ;
      if (this.replayCameraStyle === 'rimOverhead') {
        _camDesired.set(
          this.replayTargetHoopX + hoopSide * 2.1,
          5.3 - progress * 0.9,
          sideSign * (2.6 - progress * 1.4)
        );
      } else if (this.replayCameraStyle === 'courtsideFollow') {
        _camDesired.set(
          THREE.MathUtils.lerp(
            this.ball.pos.x - hoopSide * 3.2,
            this.replayTargetHoopX - hoopSide * 1.4,
            progress
          ),
          2.1 + progress * 0.65,
          sideSign * 7.2
        );
      } else {
        _camDesired.set(
          this.replayTargetHoopX + hoopSide * (1.2 - progress * 0.9),
          2.65 + Math.sin(progress * Math.PI) * 0.55,
          sideSign * (6.1 - progress * 2.8)
        );
      }
      _camTarget.set(
        THREE.MathUtils.lerp(this.ball.pos.x, this.replayTargetHoopX, 0.45),
        Math.max(1.4, THREE.MathUtils.lerp(this.ball.pos.y, COURT.RIM_Y, 0.45)),
        this.ball.pos.z * 0.45
      );
      const camLambda = 5.5;
      this.camera.position.x = THREE.MathUtils.damp(
        this.camera.position.x,
        _camDesired.x,
        camLambda,
        dt
      );
      this.camera.position.y = THREE.MathUtils.damp(
        this.camera.position.y,
        _camDesired.y,
        camLambda,
        dt
      );
      this.camera.position.z = THREE.MathUtils.damp(
        this.camera.position.z,
        _camDesired.z,
        camLambda,
        dt
      );
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, 41, 4.5, dt);
      this.camera.updateProjectionMatrix();
      this.camera.lookAt(_camTarget);
      return;
    }

    if (this.phase === 'freethrow' && this.ftState) {
      const shooter = this.players.find((m) => m.attr.id === this.ftState?.shooterId);
      if (shooter) {
        const attackSide = getAttackingSide(this.ftState.team);
        const hoopX = attackSide * COURT.HOOP_X;
        if (
          this.cameraMode === 'firstPerson' &&
          shooter.attr.id === this.controlledPlayerId
        ) {
          const eyeY = shooter.attr.height * 0.9 + shooter.jumpY;
          const viewYaw = shooter.facing + this.fpLookYawOffset;
          const viewPitch = THREE.MathUtils.clamp(
            0.12 + this.fpLookPitchOffset,
            -0.5,
            0.55
          );
          const fwdX = Math.sin(viewYaw);
          const fwdZ = Math.cos(viewYaw);
          _camDesired.set(
            shooter.pos.x + fwdX * 0.14,
            eyeY,
            shooter.pos.z + fwdZ * 0.14
          );
          _camTarget.set(
            _camDesired.x + fwdX * Math.cos(viewPitch) * 6.0,
            _camDesired.y + Math.sin(viewPitch) * 6.0,
            _camDesired.z + fwdZ * Math.cos(viewPitch) * 6.0
          );
          this.camera.position.x = THREE.MathUtils.damp(this.camera.position.x, _camDesired.x, 18, dt);
          this.camera.position.y = THREE.MathUtils.damp(this.camera.position.y, _camDesired.y, 18, dt);
          this.camera.position.z = THREE.MathUtils.damp(this.camera.position.z, _camDesired.z, 18, dt);
          this.camera.fov = THREE.MathUtils.damp(this.camera.fov, 72, 5.5, dt);
          this.camera.updateProjectionMatrix();
          this.camera.lookAt(_camTarget);
          return;
        }
        _camDesired.set(shooter.pos.x - attackSide * 3.85, 2.55, 1.05);
        _camTarget.set(hoopX, 2.55, 0);
        this.camera.position.x = THREE.MathUtils.damp(this.camera.position.x, _camDesired.x, 5.5, dt);
        this.camera.position.y = THREE.MathUtils.damp(this.camera.position.y, _camDesired.y, 5.5, dt);
        this.camera.position.z = THREE.MathUtils.damp(this.camera.position.z, _camDesired.z, 5.5, dt);
        this.camera.fov = THREE.MathUtils.damp(this.camera.fov, 44, 4.5, dt);
        this.camera.updateProjectionMatrix();
        this.camera.lookAt(_camTarget);
        return;
      }
    }

    const controlled = this.getControlledPlayer();
    const ctrlSpeed = Math.hypot(controlled.vel.x, controlled.vel.z);
    const bx = this.ball.pos.x;
    const bz = this.ball.pos.z;

    if (this.cameraMode === 'firstPerson') {
      const hoopX = getAttackingSide(controlled.attr.team) * COURT.HOOP_X;
      const toHoopX = hoopX - controlled.pos.x;
      const toHoopZ = -controlled.pos.z;
      const distToHoop = Math.hypot(toHoopX, toHoopZ) || 1;
      const eyeYBase = controlled.attr.height * 0.9 + controlled.jumpY;

      let autoYaw = this.fpYaw;
      let autoPitch = -0.04;

      if (controlled.hasBall && controlled.isHoldingBall) {
        autoYaw = controlled.facing;
        autoPitch = -0.05;
      } else if (controlled.hasBall) {
        autoYaw = Math.atan2(toHoopX, toHoopZ);
        autoPitch = THREE.MathUtils.clamp(
          Math.atan2(COURT.RIM_Y - eyeYBase, Math.max(1.8, distToHoop)) - 0.14,
          -0.08,
          0.36
        );
      } else if (this.possession === controlled.attr.team) {
        const lookX = THREE.MathUtils.lerp(bx, hoopX, 0.35);
        const lookZ = THREE.MathUtils.lerp(bz, 0, 0.35);
        autoYaw = Math.atan2(lookX - controlled.pos.x, lookZ - controlled.pos.z);
        autoPitch = -0.04;
      } else {
        const dx = bx - controlled.pos.x;
        const dz = bz - controlled.pos.z;
        const distBall = Math.hypot(dx, dz) || 1;
        autoYaw = Math.atan2(dx, dz);
        autoPitch = THREE.MathUtils.clamp(
          Math.atan2(this.ball.pos.y - controlled.attr.height * 0.88, Math.max(1.5, distBall)) -
            0.04,
          -0.18,
          0.25
        );
      }

      const fpLookLambda =
        controlled.hasBall && controlled.isHoldingBall ? 14 : 6.5;
      this.fpYaw = this.dampAngle(this.fpYaw, autoYaw, fpLookLambda, dt);
      this.fpPitch = THREE.MathUtils.damp(this.fpPitch, autoPitch, 6.5, dt);

      if (!this.fpDragging) {
        if (this.fpManualLookTimer > 0) {
          this.fpManualLookTimer = Math.max(0, this.fpManualLookTimer - dt);
        } else {
          this.fpLookYawOffset = THREE.MathUtils.damp(
            this.fpLookYawOffset,
            0,
            3.2,
            dt
          );
          this.fpLookPitchOffset = THREE.MathUtils.damp(
            this.fpLookPitchOffset,
            0,
            3.2,
            dt
          );
        }
      }

      const viewYaw = this.fpYaw + this.fpLookYawOffset;
      const viewPitch = THREE.MathUtils.clamp(
        this.fpPitch +
          (controlled.fallTimer > 0 ? 0.32 : 0) +
          this.fpLookPitchOffset,
        -0.65,
        0.65
      );

      const bob =
        controlled.jumpY <= 0.02 &&
        controlled.fallTimer <= 0 &&
        !controlled.isChargingShot
          ? Math.sin(this.elapsed * 11.5) * 0.024 * Math.min(1, ctrlSpeed / 5.2)
          : 0;
      const fallDrop =
        controlled.fallTimer > 0
          ? THREE.MathUtils.clamp(
              Math.sin(Math.min(1, controlled.fallTimer / 1.75) * Math.PI) * 1.15,
              0,
              1.15
            )
          : 0;
      const eyeY = Math.max(0.42, eyeYBase + bob - fallDrop);
      const fwdX = Math.sin(viewYaw);
      const fwdZ = Math.cos(viewYaw);

      _camDesired.set(
        controlled.pos.x + fwdX * 0.14,
        eyeY,
        controlled.pos.z + fwdZ * 0.14
      );
      _camTarget.set(
        _camDesired.x + fwdX * Math.cos(viewPitch) * 6.0,
        _camDesired.y + Math.sin(viewPitch) * 6.0,
        _camDesired.z + fwdZ * Math.cos(viewPitch) * 6.0
      );

      const fpLambda = 24;
      this.camera.position.x = THREE.MathUtils.damp(
        this.camera.position.x,
        _camDesired.x,
        fpLambda,
        dt
      );
      this.camera.position.y = THREE.MathUtils.damp(
        this.camera.position.y,
        _camDesired.y,
        fpLambda,
        dt
      );
      this.camera.position.z = THREE.MathUtils.damp(
        this.camera.position.z,
        _camDesired.z,
        fpLambda,
        dt
      );

      const targetFov =
        controlled.action === 'dunking'
          ? 79
          : ctrlSpeed > 6.2
            ? 76.5
            : 74;
      if (Math.abs(this.camera.fov - targetFov) > 0.05) {
        this.camera.fov = THREE.MathUtils.damp(this.camera.fov, targetFov, 5.5, dt);
        this.camera.updateProjectionMatrix();
      }
    } else {
      if (this.cameraMode === 'broadcast') {
        _camDesired.set(
          THREE.MathUtils.clamp(bx * 0.62, -7.5, 7.5),
          8.6,
          16.8 + bz * 0.14
        );
        _camTarget.set(
          THREE.MathUtils.clamp(bx * 0.78, -9.5, 9.5),
          1.15,
          bz * 0.22
        );
      } else if (this.cameraMode === 'action2k') {
        // Dynamic behind-the-play 2K perspective looking along attacking direction
        const attackDir = this.possession === 'home' ? 1 : -1;
        _camDesired.set(
          THREE.MathUtils.clamp(bx - attackDir * 11.2, -17.5, 17.5),
          6.2,
          bz * 0.48 + 4.8
        );
        _camTarget.set(
          THREE.MathUtils.clamp(bx + attackDir * 5.2, -12.5, 12.5),
          1.45,
          bz * 0.3
        );
      } else if (this.cameraMode === 'sideline') {
        _camDesired.set(
          THREE.MathUtils.clamp(bx * 0.72, -9.5, 9.5),
          4.1,
          12.4
        );
        _camTarget.set(
          THREE.MathUtils.clamp(bx * 0.85, -11.5, 11.5),
          1.3,
          bz * 0.35
        );
      } else {
        // Overhead tactical view
        _camDesired.set(bx * 0.35, 20.5, 10.5);
        _camTarget.set(bx * 0.45, 0.5, 0);
      }

      const camLambda = 4.8;
      this.camera.position.x = THREE.MathUtils.damp(
        this.camera.position.x,
        _camDesired.x,
        camLambda,
        dt
      );
      this.camera.position.y = THREE.MathUtils.damp(
        this.camera.position.y,
        _camDesired.y,
        camLambda,
        dt
      );
      this.camera.position.z = THREE.MathUtils.damp(
        this.camera.position.z,
        _camDesired.z,
        camLambda,
        dt
      );

      // Subtle dynamic FOV punch on sprint/dunk takeoffs & smooth camera shake decay
      const targetFov =
        controlled.action === 'dunking'
          ? 50.5
          : ctrlSpeed > 6.2
            ? 48.5
            : 46;
      if (Math.abs(this.camera.fov - targetFov) > 0.05) {
        this.camera.fov = THREE.MathUtils.damp(this.camera.fov, targetFov, 4.5, dt);
        this.camera.updateProjectionMatrix();
      }
    }

    if (this.cameraShake > 0.002) {
      this.cameraShake = THREE.MathUtils.damp(this.cameraShake, 0, 12, dt);
      const sx = (Math.random() - 0.5) * this.cameraShake;
      const sy = (Math.random() - 0.5) * this.cameraShake * 0.8;
      this.camera.position.x += sx;
      this.camera.position.y += sy;
    } else {
      this.cameraShake = 0;
    }

    this.camera.lookAt(_camTarget);
  }

  private updateVisuals(dt: number): void {
    // Update basketball mesh & floor shadow
    this.ballVisual.mesh.position.copy(this.ball.pos);
    if (this.phase !== 'replay') {
      this.ballVisual.mesh.rotation.x += this.ball.spin.x * dt;
      this.ballVisual.mesh.rotation.y += this.ball.spin.y * dt;
      this.ballVisual.mesh.rotation.z += this.ball.spin.z * dt;
    }

    this.ballVisual.shadow.position.set(this.ball.pos.x, 0.014, this.ball.pos.z);
    const ballShadowScale = Math.max(0.4, 1 - (this.ball.pos.y - 0.12) * 0.14);
    this.ballVisual.shadow.scale.setScalar(ballShadowScale);

    // Update 3D VFX (ball trail, particles, court shockwave rings)
    const vfxDt = this.phase === 'replay' ? dt * 0.72 : dt;
    const trailStyle =
      this.phase === 'replay'
        ? this.replayTrailStyle
        : this.getCurrentBallTrailStyle();
    this.vfx.update(vfxDt, this.ball.pos, trailStyle);

    // Find pass target ring recipient
    const controlled = this.getControlledPlayer();
    let passTargetId: string | null = null;
    if (controlled.hasBall) {
      const teammates = this.players.filter(
        (m) => m.attr.team === controlled.attr.team
      );
      const opponents = this.players.filter(
        (m) => m.attr.team !== controlled.attr.team
      );
      const move = this.getCameraMoveInput();
      const target = findBestPassTarget(
        controlled,
        teammates,
        opponents,
        null,
        move.x,
        move.z
      );
      passTargetId = target?.attr.id ?? null;
    }

    // Animate all 10 player rigs
    const isFirstPersonView =
      this.cameraMode === 'firstPerson' &&
      this.phase !== 'intro' &&
      this.phase !== 'replay';
    for (const p of this.players) {
      const rig = this.playerRigs.get(p.attr.id);
      if (rig) {
        const isCtrl = p.attr.id === this.controlledPlayerId;
        animatePlayerRig(
          rig,
          p,
          isCtrl,
          p.attr.id === passTargetId,
          this.elapsed,
          dt,
          isFirstPersonView && isCtrl
        );
      }
    }

    // Update hoop rim flex & net swish ripples
    updateHoopVisuals(this.arena.hoopLeft, dt);
    updateHoopVisuals(this.arena.hoopRight, dt);

    // Animated Stadium Crowd Cheering (stadium wave jump + sway + camera flashes + LED ribbon glow!)
    const isCheering = this.crowdExciteTimer > 0;
    const exciteBoost = isCheering ? Math.min(1, this.crowdExciteTimer * 1.1) : 0;
    const exciteAmp = isCheering ? 0.14 + exciteBoost * 0.28 : 0.025;
    const exciteSpeed = isCheering ? 12.5 : 2.6;
    const {
      crowdMesh,
      crowdBaseMatrices,
      crowdPhases,
      crowdFlashMesh,
      crowdFlashPositions,
      crowdFlashPhases,
      ribbonMat,
    } = this.arena;

    for (let i = 0; i < crowdBaseMatrices.length; i++) {
      _dummy.matrix.copy(crowdBaseMatrices[i]);
      _dummy.matrix.decompose(_dummy.position, _dummy.quaternion, _dummy.scale);
      const wave = Math.sin(
        this.elapsed * exciteSpeed + crowdPhases[i] + _dummy.position.x * 0.24
      );
      const bob = Math.abs(wave) * exciteAmp;
      _dummy.position.y += bob;
      if (isCheering) {
        _dummy.scale.y *= 1 + Math.max(0, wave) * 0.22 * exciteBoost;
        _dummy.rotateZ(
          Math.sin(this.elapsed * 14 + crowdPhases[i]) * 0.14 * exciteBoost
        );
      }
      _dummy.updateMatrix();
      crowdMesh.setMatrixAt(i, _dummy.matrix);
    }
    crowdMesh.instanceMatrix.needsUpdate = true;

    // Camera flashes sparkle in the stands during big cheers
    for (let i = 0; i < crowdFlashPositions.length; i++) {
      if (!isCheering) {
        _dummy.scale.setScalar(0);
      } else {
        const strobe = Math.sin(this.elapsed * 22 + crowdFlashPhases[i] * 5.7);
        const flashScale = strobe > 0.86 ? (strobe - 0.86) * 14 * exciteBoost : 0;
        _dummy.position.copy(crowdFlashPositions[i]);
        _dummy.quaternion.copy(this.camera.quaternion);
        _dummy.scale.setScalar(flashScale);
      }
      _dummy.updateMatrix();
      crowdFlashMesh.setMatrixAt(i, _dummy.matrix);
    }
    crowdFlashMesh.instanceMatrix.needsUpdate = true;

    // Rising fire embers around players who are ON FIRE (3+ straight buckets)
    this.fireEmberAccum += dt;
    if (this.fireEmberAccum >= 0.065) {
      this.fireEmberAccum = 0;
      for (const p of this.players) {
        if (p.streak >= 3) {
          this.vfx.emitFireEmber(p.pos.x, 0.12 + p.jumpY, p.pos.z);
        }
      }
    }

    // Scroll arena LED ribbon signage & update live Jumbotron + Backboard Shot Clocks
    this.arena.ribbonTex.offset.x =
      (this.arena.ribbonTex.offset.x + dt * 0.065) % 1;
    const activeCalloutTitle =
      this.callout && performance.now() - this.callout.timestamp < 2400
        ? this.callout.title
        : null;
    this.arena.jumbotronCtrl.update(
      this.homeScore,
      this.awayScore,
      this.quarter,
      this.clockSeconds,
      this.shotClock,
      activeCalloutTitle,
      this.callout?.team ?? 'neutral'
    );
    this.arena.shotClockCtrl.update(this.shotClock, this.clockSeconds);

    // Pulse LED sideline boards to team color when cheering
    if (isCheering) {
      const pulse = 0.5 + 0.5 * Math.sin(this.elapsed * 18);
      ribbonMat.emissive.setHex(
        this.crowdExciteTeam === 'home'
          ? 0xf59e0b
          : this.crowdExciteTeam === 'away'
            ? 0xef4444
            : 0x38bdf8
      );
      ribbonMat.emissiveIntensity = 0.72 + pulse * 0.85 * exciteBoost;
    } else {
      ribbonMat.emissive.setHex(0x3b82f6);
      ribbonMat.emissiveIntensity = 0.52;
    }
  }

  private emitHud(): void {
    const controlled = this.getControlledPlayer();
    let shotMeterScreenPos: { x: number; y: number } | null = null;

    if (controlled.isChargingShot) {
      const w = this.container.clientWidth || window.innerWidth;
      const h = this.container.clientHeight || window.innerHeight;
      if (
        this.cameraMode === 'firstPerson' &&
        this.phase !== 'replay' &&
        this.phase !== 'intro'
      ) {
        shotMeterScreenPos = {
          x: w * 0.5,
          y: h * 0.42,
        };
      } else {
        _projVec.set(
          controlled.pos.x,
          controlled.attr.height + controlled.jumpY + 0.45,
          controlled.pos.z
        );
        _projVec.project(this.camera);
        shotMeterScreenPos = {
          x: (_projVec.x * 0.5 + 0.5) * w,
          y: (-_projVec.y * 0.5 + 0.5) * h,
        };
      }
    }

    // Expire transient callout & shot feedback cleanly
    const now = performance.now();
    if (this.callout && now - this.callout.timestamp > 2600) {
      this.callout = null;
    }
    if (this.shotFeedback && now - this.shotFeedback.timestamp > 1600) {
      this.shotFeedback = null;
    }

    let freeThrow: FreeThrowInfo | null = null;
    if (this.phase === 'freethrow' && this.ftState) {
      const shooter = this.players.find((m) => m.attr.id === this.ftState?.shooterId);
      if (shooter) {
        freeThrow = {
          shooterId: shooter.attr.id,
          shooterName: shooter.attr.name,
          shooterNumber: shooter.attr.number,
          team: this.ftState.team,
          current: this.ftState.current,
          total: this.ftState.total,
          isAndOne: this.ftState.isAndOne,
          isHuman: this.ftState.team === 'home',
          foulerName: this.ftState.foulerName,
          foulerNumber: this.ftState.foulerNumber,
        };
      }
    }

    const opponents = this.players.filter((m) => m.attr.team !== controlled.attr.team);
    let controlledOpenness: 'open' | 'guarded' | 'smothered' | null = null;
    if (this.phase === 'live' && controlled.hasBall) {
      const hoopX = getAttackingSide(controlled.attr.team) * COURT.HOOP_X;
      const contest = computeContestFactor(controlled, opponents, hoopX);
      controlledOpenness =
        contest < 0.26 ? 'open' : contest < 0.56 ? 'guarded' : 'smothered';
    }

    this.callbacks.onHudUpdate({
      homeScore: this.homeScore,
      awayScore: this.awayScore,
      homeFouls: this.homeQuarterFouls,
      awayFouls: this.awayQuarterFouls,
      quarter: this.quarter,
      clockSeconds: this.clockSeconds,
      shotClock: this.shotClock,
      possession: this.possession,
      phase: this.phase,
      controlledPlayerId: controlled.attr.id,
      controlledPlayerName: controlled.attr.name,
      controlledPlayerNumber: controlled.attr.number,
      controlledPlayerRole: controlled.attr.role,
      controlledStamina: controlled.stamina,
      controlledHasBall: controlled.hasBall,
      controlledIsHoldingBall: controlled.isHoldingBall,
      controlledStreak: controlled.streak,
      controlledOpenness,
      screenActive: Boolean(this.screenState),
      trapActive: this.trapTimer > 0,
      runTeam: this.runTeam,
      runPoints: this.runPoints,
      shotMeterActive: controlled.isChargingShot,
      shotMeterValue: controlled.shotCharge,
      shotMeterSweetSpot: controlled.shotSweetSpot,
      shotMeterScreenPos,
      shotFeedback: this.shotFeedback,
      callout: this.callout,
      replay: this.phase === 'replay' ? this.replayInfo : null,
      freeThrow,
      homeStats: this.players.filter((p) => p.attr.team === 'home'),
      awayStats: this.players.filter((p) => p.attr.team === 'away'),
      isPaused: this.isPaused,
      cameraMode: this.cameraMode,
    });
  }

  private handleQuarterOrGameEnd(): void {
    soundEngine.playBuzzer();
    this.screenState = null;
    this.trapTimer = 0;
    this.trapPlayerId = null;
    this.players.forEach((p) => {
      p.isSettingScreen = false;
      p.screenRollTimer = 0;
    });
    this.triggerCrowdCheer(
      2.4,
      true,
      this.homeScore >= this.awayScore ? 'home' : 'away',
      'cheer',
      true
    );
    if (this.quarter < 4) {
      this.phase = 'quarterEnd';
      this.pushCallout(
        `End of Q${this.quarter}`,
        `Metro ${this.homeScore} — Titans ${this.awayScore}`,
        'neutral'
      );
    } else if (this.homeScore === this.awayScore) {
      this.phase = 'quarterEnd';
      const otNum = this.quarter - 3;
      const otLabel = otNum === 1 ? 'Overtime' : `OT${otNum}`;
      this.pushCallout(
        'OVERTIME!',
        `Tied ${this.homeScore}–${this.awayScore} — ${otLabel} up next`,
        'neutral'
      );
    } else {
      this.phase = 'gameOver';
      const winner =
        this.homeScore > this.awayScore ? 'Metro Wins!' : 'Titans Win!';
      this.pushCallout(
        'Final Buzzer',
        `${winner} (${this.homeScore}-${this.awayScore})`,
        this.homeScore >= this.awayScore ? 'home' : 'away'
      );
    }
    this.emitHud();
  }

  private callPickAndRoll(ctrl: PlayerEntity): void {
    const teammates = this.players.filter(
      (m) =>
        m.attr.team === ctrl.attr.team &&
        m.attr.id !== ctrl.attr.id &&
        !m.hasBall &&
        m.fallTimer <= 0 &&
        m.stunTimer <= 0
    );
    if (teammates.length === 0) return;

    const screener =
      teammates.find((m) => m.attr.role === 'C') ??
      teammates.find((m) => m.attr.role === 'PF') ??
      teammates[0];

    const opponents = this.players.filter((m) => m.attr.team !== ctrl.attr.team);
    let defender = opponents[0];
    let bestDist = Infinity;
    for (const opp of opponents) {
      const d = Math.hypot(opp.pos.x - ctrl.pos.x, opp.pos.z - ctrl.pos.z);
      if (d < bestDist) {
        bestDist = d;
        defender = opp;
      }
    }
    if (!defender) return;

    this.players.forEach((m) => {
      m.isSettingScreen = false;
    });
    this.screenState = {
      screenerId: screener.attr.id,
      defenderId: defender.attr.id,
      timer: 4.5,
      bumped: false,
    };
    screener.screenRollTimer = 0;
    soundEngine.playSqueak();
    this.pushCallout(
      'PICK & ROLL',
      `#${screener.attr.number} ${screener.attr.name} sets the screen — hit E to roll`,
      'home'
    );
    this.emitHud();
  }

  private triggerDoubleTeamTrap(ctrl: PlayerEntity): void {
    const ballHolder = this.ball.ownerId
      ? this.players.find((m) => m.attr.id === this.ball.ownerId)
      : null;
    const anchor = ballHolder ?? ctrl;
    const teammates = this.players.filter(
      (m) =>
        m.attr.team === ctrl.attr.team &&
        m.attr.id !== ctrl.attr.id &&
        m.fallTimer <= 0
    );
    if (teammates.length === 0) return;

    let trapper = teammates[0];
    let bestDist = Infinity;
    for (const m of teammates) {
      const d = Math.hypot(m.pos.x - anchor.pos.x, m.pos.z - anchor.pos.z);
      if (d < bestDist) {
        bestDist = d;
        trapper = m;
      }
    }

    this.trapTimer = 2.8;
    this.trapPlayerId = trapper.attr.id;
    soundEngine.playSqueak();
    this.pushCallout(
      'DOUBLE-TEAM TRAP!',
      `#${trapper.attr.number} ${trapper.attr.name} blitzes the ball handler`,
      'home'
    );
    this.emitHud();
  }

  private stepScreenAndTrap(dt: number): void {
    if (this.trapTimer > 0) {
      this.trapTimer = Math.max(0, this.trapTimer - dt);
      if (this.trapTimer <= 0 || this.possession === 'home') {
        this.trapTimer = 0;
        this.trapPlayerId = null;
      }
    }

    if (!this.screenState) return;
    const screener = this.players.find(
      (m) => m.attr.id === this.screenState?.screenerId
    );
    const defender = this.players.find(
      (m) => m.attr.id === this.screenState?.defenderId
    );
    const ctrl = this.getControlledPlayer();

    if (
      !screener ||
      !defender ||
      this.possession !== 'home' ||
      screener.hasBall ||
      screener.attr.id === ctrl.attr.id
    ) {
      if (screener) screener.isSettingScreen = false;
      this.screenState = null;
      return;
    }

    const toDefX = defender.pos.x - ctrl.pos.x;
    const toDefZ = defender.pos.z - ctrl.pos.z;
    const len = Math.hypot(toDefX, toDefZ) || 1;
    // Plant beside defender's hip to wall off the perimeter lane
    const sideSign = defender.pos.z >= 0 ? -1 : 1;
    const perpX = (-toDefZ / len) * sideSign;
    const perpZ = (toDefX / len) * sideSign;
    const spotX = THREE.MathUtils.clamp(
      defender.pos.x + perpX * 0.85,
      -COURT.HALF_LENGTH + 1.0,
      COURT.HALF_LENGTH - 1.0
    );
    const spotZ = THREE.MathUtils.clamp(
      defender.pos.z + perpZ * 0.85,
      -COURT.HALF_WIDTH + 0.9,
      COURT.HALF_WIDTH - 0.9
    );
    this._screenSpotVec.set(spotX, 0, spotZ);

    const distToSpot = Math.hypot(
      spotX - screener.pos.x,
      spotZ - screener.pos.z
    );
    if (distToSpot < 1.05) {
      screener.isSettingScreen = true;
      screener.vel.multiplyScalar(0.2);
      screener.facing = Math.atan2(
        defender.pos.x - screener.pos.x,
        defender.pos.z - screener.pos.z
      );

      // Physical screen bump collision against defenders!
      if (!this.screenState.bumped) {
        for (const opp of this.players) {
          if (opp.attr.team === screener.attr.team || opp.fallTimer > 0) continue;
          const dOpp = Math.hypot(
            opp.pos.x - screener.pos.x,
            opp.pos.z - screener.pos.z
          );
          const oppSpeed = Math.hypot(opp.vel.x, opp.vel.z);
          if (dOpp < 0.95 && (oppSpeed > 1.05 || opp.attr.id === defender.attr.id)) {
            this.screenState.bumped = true;
            opp.stunTimer = Math.max(opp.stunTimer, 0.72);
            opp.vel.multiplyScalar(0.15);
            soundEngine.playScreenBump();
            this.vfx.emitShockwave(
              screener.pos.x,
              screener.pos.z,
              0x38bdf8,
              1.95,
              0.38
            );
            this.pushCallout(
              'SOLID SCREEN!',
              `#${screener.attr.number} ${screener.attr.name} stones #${opp.attr.number} & rolls to the rim`,
              'home'
            );
            this.screenState.timer = Math.min(this.screenState.timer, 0.28);
            break;
          }
        }
      }
    } else {
      screener.isSettingScreen = false;
    }

    this.screenState.timer -= dt;
    if (this.screenState.timer <= 0) {
      screener.isSettingScreen = false;
      screener.screenRollTimer = 2.4;
      screener.callForPassTimer = 1.6;
      this.screenState = null;
    }
  }

  public startNextQuarter(): void {
    if (this.phase !== 'quarterEnd') return;
    this.quarter += 1;
    const isOt = this.quarter >= 5;
    this.clockSeconds = isOt ? 60 : this.quarterLengthSeconds;
    this.shotClock = 24;
    this.homeQuarterFouls = 0;
    this.awayQuarterFouls = 0;
    this.shotFoulWindow = null;
    this.pendingFoul = null;
    this.screenState = null;
    this.trapTimer = 0;
    this.trapPlayerId = null;
    this.lastShotClockTickSec = -1;

    if (isOt) {
      const otLabel = this.quarter === 5 ? 'Overtime' : `OT${this.quarter - 4}`;
      this.setupTipoff();
      this.pushCallout(otLabel, '60-Second Overtime Tip-Off', 'neutral');
    } else {
      const startTeam: TeamId = this.quarter % 2 === 0 ? 'away' : 'home';
      this.setupInbound(startTeam, { isMidcourt: true });
      this.pushCallout(
        `Quarter ${this.quarter}`,
        `${startTeam === 'home' ? 'Metro' : 'Titans'} Possession`,
        startTeam
      );
    }
    this.emitHud();
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);

    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    this.renderer.domElement.removeEventListener(
      'pointerdown',
      this.handlePointerDown
    );
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerUp);

    this.renderer.domElement.removeEventListener(
      'webglcontextlost',
      this.handleContextLost
    );
    this.renderer.domElement.removeEventListener(
      'webglcontextrestored',
      this.handleContextRestored
    );

    this.arena.dispose();
    this.ballVisual.dispose();
    this.vfx.dispose();
    this.playerRigs.forEach((rig) => rig.dispose());
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
