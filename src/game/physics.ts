import * as THREE from 'three';
import { soundEngine } from './audio';
import { HoopVisual } from './models';
import { BallEntity, COURT, PlayerEntity, TeamId } from './types';

export const GRAVITY = 10.6;

export interface ShotOutcome {
  scoredTeam: TeamId | null;
  points: 2 | 3;
  shooterId: string | null;
  assisterId: string | null;
  wasSwish: boolean;
  wasBankShot: boolean;
  rimBounces: number;
}

const _tmpVec = new THREE.Vector3();

export function isThreePointPosition(pos: THREE.Vector3, attackingTeam: TeamId): boolean {
  const targetHoopX = attackingTeam === 'home' ? COURT.HOOP_X : -COURT.HOOP_X;
  // Must be in the frontcourt beyond the arc
  const dx = pos.x - targetHoopX;
  const distToHoop = Math.hypot(dx, pos.z);
  const inCorner =
    (attackingTeam === 'home' ? pos.x > targetHoopX - 2.6 : pos.x < targetHoopX + 2.6) &&
    Math.abs(pos.z) >= COURT.CORNER_THREE_Z;
  return distToHoop >= COURT.THREE_RADIUS || inCorner;
}

export function computeContestFactor(
  shooter: PlayerEntity,
  defenders: PlayerEntity[],
  targetHoopX: number
): number {
  let maxContest = 0;
  for (const def of defenders) {
    const dist = Math.hypot(def.pos.x - shooter.pos.x, def.pos.z - shooter.pos.z);
    if (dist > 3.2) continue;
    // Check if defender is generally between shooter and hoop or very close
    const toHoopX = targetHoopX - shooter.pos.x;
    const toDefX = def.pos.x - shooter.pos.x;
    const toHoopZ = -shooter.pos.z;
    const toDefZ = def.pos.z - shooter.pos.z;
    const dot =
      (toHoopX * toDefX + toHoopZ * toDefZ) /
      (Math.hypot(toHoopX, toHoopZ) * Math.max(0.001, dist));

    const directionalWeight = dist < 1.1 ? 1.0 : Math.max(0.25, dot);
    const jumpBonus = def.jumpY > 0.25 ? 0.32 : 0;
    const raw =
      Math.max(0, 1 - dist / 2.9) *
      directionalWeight *
      (0.65 + def.attr.defenseRating * 0.35 + jumpBonus);
    if (raw > maxContest) maxContest = raw;
  }
  return Math.min(1, maxContest);
}

export function launchShotBall(
  ball: BallEntity,
  shooter: PlayerEntity,
  defenders: PlayerEntity[],
  timingCharge: number,
  isHuman: boolean,
  difficultyMod: number,
  forcedMakeChance?: number
): { label: string; quality: 'perfect' | 'good' | 'contested' | 'poor' } {
  const attackingTeam = shooter.attr.team;
  const targetHoopX = attackingTeam === 'home' ? COURT.HOOP_X : -COURT.HOOP_X;
  const targetZ = 0;

  const isThree = isThreePointPosition(shooter.pos, attackingTeam);
  const distToHoop = Math.hypot(targetHoopX - shooter.pos.x, shooter.pos.z);
  const rawContest = computeContestFactor(shooter, defenders, targetHoopX);
  const isFadeaway = shooter.action === 'fadeaway';
  const contest = isFadeaway ? rawContest * 0.65 : rawContest;

  const rating = isThree
    ? shooter.attr.threeRating
    : distToHoop < 3.1
      ? shooter.attr.finishRating
      : shooter.attr.midRating;

  const timingErr = Math.abs(timingCharge - shooter.shotSweetSpot);
  const isCloseFinish = distToHoop < 3.0;
  // Green window for human or high-rating AI
  let accuracy: number;
  let feedbackLabel = isFadeaway ? 'Smooth Fadeaway' : 'Good Release';
  let feedbackQuality: 'perfect' | 'good' | 'contested' | 'poor' = 'good';

  if (isHuman) {
    const timingScore = isCloseFinish
      ? Math.max(0.65, 1 - timingErr / 0.55)
      : Math.max(0, 1 - timingErr / 0.48);
    accuracy = timingScore * 0.62 + rating * 0.38 - contest * 0.24;

    if (isCloseFinish && contest < 0.6) {
      feedbackLabel = 'Clean Finish';
      feedbackQuality = 'perfect';
      accuracy = Math.max(accuracy, 0.9);
    } else if (timingErr <= 0.095 && contest < 0.52) {
      feedbackLabel = isFadeaway ? 'Fadeaway Green' : 'Green Release';
      feedbackQuality = 'perfect';
      accuracy = Math.max(accuracy, 0.95);
    } else if (contest >= 0.55) {
      feedbackLabel = 'Contested Shot';
      feedbackQuality = 'contested';
    } else if (timingErr <= 0.19) {
      feedbackLabel = isFadeaway
        ? 'Smooth Fadeaway'
        : timingCharge < shooter.shotSweetSpot
          ? 'Slightly Early'
          : 'Slightly Late';
      feedbackQuality = 'good';
    } else {
      feedbackLabel = timingCharge < shooter.shotSweetSpot ? 'Early Release' : 'Late Release';
      feedbackQuality = 'poor';
    }
  } else {
    // AI shooter
    const aiRoll = 0.52 + Math.random() * 0.42;
    accuracy = (rating * 0.55 + aiRoll * 0.45) * difficultyMod - contest * 0.32;
  }

  const hotBonus = shooter.streak >= 3 ? 0.08 : shooter.streak === 2 ? 0.03 : 0;
  accuracy = THREE.MathUtils.clamp(accuracy + hotBonus, 0.14, 0.99);

  // High-point jump shot release over defenders
  const releaseY = shooter.attr.height * 1.18 + Math.max(0.26, shooter.jumpY);
  const dirX = targetHoopX - shooter.pos.x;
  const dirZ = targetZ - shooter.pos.z;
  const len = Math.max(0.01, Math.hypot(dirX, dirZ));

  ball.pos.set(
    shooter.pos.x + (dirX / len) * 0.32,
    releaseY,
    shooter.pos.z + (dirZ / len) * 0.32
  );

  // Compute realistic make probability (or 50/50 override when fouled on the shot)
  const isFouledShot = forcedMakeChance !== undefined;
  const makeChance = isFouledShot
    ? forcedMakeChance
    : THREE.MathUtils.clamp(
        0.22 + accuracy * 0.75 - Math.max(0, distToHoop - 9.2) * 0.035,
        0.12,
        0.97
      );

  if (isFouledShot && isHuman) {
    feedbackLabel = 'Fouled on Shot';
    feedbackQuality = 'contested';
  }

  const attackSide = attackingTeam === 'home' ? 1 : -1;
  const willMake = Math.random() <= makeChance;
  let aimX = targetHoopX;
  let aimZ = 0;
  let usedBankShot = false;

  if (!willMake) {
    // Realistic rim miss offset so it clangs off iron or backboard
    const missAngle = Math.random() * Math.PI * 2;
    const missRadius = isFouledShot
      ? 0.25 + Math.random() * 0.04
      : 0.19 + (1 - accuracy) * 0.17;
    aimX += Math.cos(missAngle) * missRadius;
    aimZ += Math.sin(missAngle) * missRadius;
  } else {
    // Occasional wing/45-degree bank shot off the glass shooter's square
    const bankEligible =
      !isFouledShot &&
      Math.abs(shooter.pos.z) > 1.75 &&
      distToHoop > 2.3 &&
      distToHoop < 6.4 &&
      attackSide * (targetHoopX - shooter.pos.x) > 1.2 &&
      Math.random() < 0.28;

    if (bankEligible) {
      const bbFaceX = attackSide * COURT.BACKBOARD_X - attackSide * (COURT.BALL_RADIUS + 0.035);
      const dxToBb = bbFaceX - ball.pos.x;
      const dxBbToRim = bbFaceX - targetHoopX;
      if (Math.abs(dxToBb) > 0.6 && Math.sign(dxToBb) === attackSide) {
        const ratio = dxBbToRim / (0.65 * dxToBb);
        const targetZBb = ball.pos.z * ((0.9 * ratio) / (1 + 0.9 * ratio));
        if (Math.abs(targetZBb) < COURT.BACKBOARD_HALF_W - 0.18) {
          const horizToBb = Math.hypot(dxToBb, targetZBb - ball.pos.z);
          const t1 = Math.max(
            0.34,
            Math.sqrt(Math.max(0.18, (2 * (0.45 + 1.18 * horizToBb)) / GRAVITY))
          );
          const t2 = t1 * ratio;
          const targetY = COURT.RIM_Y + 0.01;
          const vy1 =
            (targetY -
              ball.pos.y +
              0.5 * GRAVITY * t1 * t1 +
              0.88 * GRAVITY * t1 * t2 +
              0.5 * GRAVITY * t2 * t2) /
            (t1 + 0.88 * t2);
          const yAtBb = ball.pos.y + vy1 * t1 - 0.5 * GRAVITY * t1 * t1;
          if (
            yAtBb >= COURT.BACKBOARD_BOTTOM_Y + 0.12 &&
            yAtBb <= COURT.BACKBOARD_TOP_Y - 0.14
          ) {
            const vx1 = dxToBb / t1;
            const vz1 = (targetZBb - ball.pos.z) / t1;
            ball.vel.set(vx1, vy1, vz1);
            ball.spin.set(-vz1 * 1.35, 0, vx1 * 1.35);
            usedBankShot = true;
          }
        }
      }
    }

    if (!usedBankShot) {
      // Clean swish window inside rim cylinder
      aimX += (Math.random() - 0.5) * 0.035;
      aimZ += (Math.random() - 0.5) * 0.035;
    }
  }

  if (!usedBankShot) {
    // Enforce a proper ~51-degree downward entry angle so the ball clears the rim cleanly!
    const targetY = COURT.RIM_Y + 0.01;
    const dy = targetY - ball.pos.y;
    const horizDist = Math.hypot(aimX - ball.pos.x, aimZ - ball.pos.z);
    const minArcTime = Math.sqrt(
      Math.max(0.22, (2 * (dy + 1.24 * horizDist)) / GRAVITY)
    );
    const flightTime = Math.max(0.44, minArcTime);

    const vx = (aimX - ball.pos.x) / flightTime;
    const vz = (aimZ - ball.pos.z) / flightTime;
    const vy = (dy + 0.5 * GRAVITY * flightTime * flightTime) / flightTime;

    ball.vel.set(vx, vy, vz);
    // Realistic backspin
    ball.spin.set(-vz * 1.4, 0, vx * 1.4);
  }

  ball.ownerId = null;
  ball.lastTouchTeam = attackingTeam;
  ball.lastShooterId = shooter.attr.id;
  ball.isShotInFlight = true;
  ball.isThreeAttempt = isThree;
  ball.shotTargetTeam = attackingTeam;
  ball.isPassInFlight = false;
  ball.isAlleyOop = false;
  ball.passTargetId = null;
  ball.rimHitCount = 0;
  ball.hitBackboard = false;
  ball.scoredThisFlight = false;
  ball.pickupLockTimer = 0.28;

  shooter.hasBall = false;
  shooter.stats.fgAttempted += 1;
  if (isThree) shooter.stats.threeAttempted += 1;

  return { label: feedbackLabel, quality: feedbackQuality };
}

export function launchDunkBall(
  ball: BallEntity,
  dunker: PlayerEntity,
  rimOut = false
): void {
  const attackingTeam = dunker.attr.team;
  const attackSide = attackingTeam === 'home' ? 1 : -1;
  const targetHoopX = attackSide * COURT.HOOP_X;

  if (rimOut) {
    ball.pos.set(targetHoopX - attackSide * 0.16, COURT.RIM_Y + 0.22, 0);
    ball.vel.set(
      -attackSide * (1.8 + Math.random() * 0.7),
      2.3,
      (Math.random() - 0.5) * 2.4
    );
    ball.spin.set(0, 0, -attackSide * 5);
    ball.rimHitCount = 1;
    soundEngine.playRimClang(0.9);
  } else {
    ball.pos.set(targetHoopX, COURT.RIM_Y + 0.14, 0);
    ball.vel.set(0, -6.2, 0);
    ball.spin.set(0, 0, 2);
    ball.rimHitCount = 0;
  }

  ball.ownerId = null;
  ball.lastTouchTeam = attackingTeam;
  ball.lastShooterId = dunker.attr.id;
  ball.isShotInFlight = true;
  ball.isThreeAttempt = false;
  ball.shotTargetTeam = attackingTeam;
  ball.isPassInFlight = false;
  ball.isAlleyOop = false;
  ball.passTargetId = null;
  ball.hitBackboard = false;
  ball.scoredThisFlight = false;
  ball.pickupLockTimer = 0.45;

  dunker.hasBall = false;
  dunker.stats.fgAttempted += 1;
}

export function launchLayupBall(
  ball: BallEntity,
  shooter: PlayerEntity,
  defenders: PlayerEntity[],
  isHuman: boolean,
  difficultyMod: number,
  forcedMakeChance?: number
): { label: string; quality: 'perfect' | 'good' | 'contested' | 'poor' } {
  const attackingTeam = shooter.attr.team;
  const targetHoopX = attackingTeam === 'home' ? COURT.HOOP_X : -COURT.HOOP_X;
  const contest = computeContestFactor(shooter, defenders, targetHoopX);

  const releaseY = shooter.attr.height * 1.16 + Math.max(0.24, shooter.jumpY);
  const dirX = targetHoopX - shooter.pos.x;
  const dirZ = -shooter.pos.z;
  const len = Math.max(0.01, Math.hypot(dirX, dirZ));

  ball.pos.set(
    shooter.pos.x + (dirX / len) * 0.34,
    releaseY,
    shooter.pos.z + (dirZ / len) * 0.34
  );

  const isFouledShot = forcedMakeChance !== undefined;
  const hotBonus = shooter.streak >= 3 ? 0.07 : 0;
  const finishBase =
    (isHuman
      ? 0.66 + shooter.attr.finishRating * 0.32 - contest * 0.24
      : (0.58 + shooter.attr.finishRating * 0.34) * difficultyMod - contest * 0.28) +
    hotBonus;
  const makeChance = isFouledShot
    ? forcedMakeChance
    : THREE.MathUtils.clamp(finishBase, 0.35, 0.98);

  const attackSide = attackingTeam === 'home' ? 1 : -1;
  const willMake = Math.random() <= makeChance;
  let aimX = targetHoopX;
  let aimZ = 0;
  let usedBankShot = false;

  if (!willMake) {
    const missAngle = Math.random() * Math.PI * 2;
    const missRadius = isFouledShot ? 0.25 + Math.random() * 0.04 : 0.21;
    aimX += Math.cos(missAngle) * missRadius;
    aimZ += Math.sin(missAngle) * missRadius;
  } else {
    const bankEligible =
      !isFouledShot &&
      Math.abs(shooter.pos.z) > 1.0 &&
      attackSide * (targetHoopX - shooter.pos.x) > 0.85 &&
      Math.random() < 0.42;

    if (bankEligible) {
      const bbFaceX = attackSide * COURT.BACKBOARD_X - attackSide * (COURT.BALL_RADIUS + 0.035);
      const dxToBb = bbFaceX - ball.pos.x;
      const dxBbToRim = bbFaceX - targetHoopX;
      if (Math.abs(dxToBb) > 0.5 && Math.sign(dxToBb) === attackSide) {
        const ratio = dxBbToRim / (0.65 * dxToBb);
        const targetZBb = ball.pos.z * ((0.9 * ratio) / (1 + 0.9 * ratio));
        if (Math.abs(targetZBb) < COURT.BACKBOARD_HALF_W - 0.16) {
          const horizToBb = Math.hypot(dxToBb, targetZBb - ball.pos.z);
          const t1 = Math.max(
            0.28,
            Math.sqrt(Math.max(0.14, (2 * (0.4 + 1.08 * horizToBb)) / GRAVITY))
          );
          const t2 = t1 * ratio;
          const targetY = COURT.RIM_Y + 0.02;
          const vy1 =
            (targetY -
              ball.pos.y +
              0.5 * GRAVITY * t1 * t1 +
              0.88 * GRAVITY * t1 * t2 +
              0.5 * GRAVITY * t2 * t2) /
            (t1 + 0.88 * t2);
          const yAtBb = ball.pos.y + vy1 * t1 - 0.5 * GRAVITY * t1 * t1;
          if (
            yAtBb >= COURT.BACKBOARD_BOTTOM_Y + 0.1 &&
            yAtBb <= COURT.BACKBOARD_TOP_Y - 0.12
          ) {
            const vx1 = dxToBb / t1;
            const vz1 = (targetZBb - ball.pos.z) / t1;
            ball.vel.set(vx1, vy1, vz1);
            ball.spin.set(-vz1 * 1.2, 0, vx1 * 1.2);
            usedBankShot = true;
          }
        }
      }
    }

    if (!usedBankShot) {
      aimX += (Math.random() - 0.5) * 0.03;
      aimZ += (Math.random() - 0.5) * 0.03;
    }
  }

  if (!usedBankShot) {
    const targetY = COURT.RIM_Y + 0.02;
    const dy = targetY - ball.pos.y;
    const horizDist = Math.hypot(aimX - ball.pos.x, aimZ - ball.pos.z);
    const minArcTime = Math.sqrt(
      Math.max(0.16, (2 * (dy + 1.15 * horizDist)) / GRAVITY)
    );
    const flightTime = Math.max(0.36, minArcTime);

    const vx = (aimX - ball.pos.x) / flightTime;
    const vz = (aimZ - ball.pos.z) / flightTime;
    const vy = (dy + 0.5 * GRAVITY * flightTime * flightTime) / flightTime;

    ball.vel.set(vx, vy, vz);
    ball.spin.set(-vz * 1.2, 0, vx * 1.2);
  }

  ball.ownerId = null;
  ball.lastTouchTeam = attackingTeam;
  ball.lastShooterId = shooter.attr.id;
  ball.isShotInFlight = true;
  ball.isThreeAttempt = false;
  ball.shotTargetTeam = attackingTeam;
  ball.isPassInFlight = false;
  ball.isAlleyOop = false;
  ball.passTargetId = null;
  ball.rimHitCount = 0;
  ball.hitBackboard = false;
  ball.scoredThisFlight = false;
  ball.pickupLockTimer = 0.25;

  shooter.hasBall = false;
  shooter.stats.fgAttempted += 1;

  return isFouledShot
    ? { label: 'Fouled Layup', quality: 'contested' }
    : contest >= 0.52
      ? { label: 'Contested Layup', quality: 'contested' }
      : usedBankShot
        ? { label: 'Glass Bank Layup', quality: 'perfect' }
        : { label: 'Finger Roll Layup', quality: 'perfect' };
}

export function retargetShotForFoul(ball: BallEntity, shooter: PlayerEntity): void {
  if (!ball.isShotInFlight || ball.scoredThisFlight || ball.rimHitCount > 0) {
    return;
  }
  const attackingTeam = shooter.attr.team;
  const targetHoopX = attackingTeam === 'home' ? COURT.HOOP_X : -COURT.HOOP_X;
  const targetY = COURT.RIM_Y + 0.01;

  const a = -0.5 * GRAVITY;
  const b = ball.vel.y;
  const c = ball.pos.y - targetY;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return;

  const tRem = (-b - Math.sqrt(disc)) / (2 * a);
  if (tRem < 0.08) return;

  const willMake = Math.random() < 0.5;
  let aimX = targetHoopX;
  let aimZ = 0;
  if (willMake) {
    aimX += (Math.random() - 0.5) * 0.03;
    aimZ += (Math.random() - 0.5) * 0.03;
  } else {
    const missAngle = Math.random() * Math.PI * 2;
    const missRadius = 0.25 + Math.random() * 0.04;
    aimX += Math.cos(missAngle) * missRadius;
    aimZ += Math.sin(missAngle) * missRadius;
  }

  ball.vel.x = (aimX - ball.pos.x) / tRem;
  ball.vel.z = (aimZ - ball.pos.z) / tRem;
  ball.spin.set(-ball.vel.z * 1.4, 0, ball.vel.x * 1.4);
}

export function launchFreeThrowBall(
  ball: BallEntity,
  shooter: PlayerEntity,
  timingCharge: number,
  isHuman: boolean,
  difficultyMod: number
): { label: string; quality: 'perfect' | 'good' | 'contested' | 'poor' } {
  const attackingTeam = shooter.attr.team;
  const targetHoopX = attackingTeam === 'home' ? COURT.HOOP_X : -COURT.HOOP_X;
  const ftSkill = shooter.attr.midRating * 0.6 + shooter.attr.threeRating * 0.4;
  const timingErr = Math.abs(timingCharge - shooter.shotSweetSpot);

  let makeChance: number;
  let feedbackLabel = 'Good Free Throw';
  let feedbackQuality: 'perfect' | 'good' | 'contested' | 'poor' = 'good';

  if (isHuman) {
    if (timingErr <= 0.095) {
      feedbackLabel = 'Green Free Throw';
      feedbackQuality = 'perfect';
      makeChance = 0.96;
    } else if (timingErr <= 0.19) {
      feedbackLabel =
        timingCharge < shooter.shotSweetSpot ? 'Slightly Early FT' : 'Slightly Late FT';
      feedbackQuality = 'good';
      makeChance = 0.74 + ftSkill * 0.12;
    } else {
      feedbackLabel = timingCharge < shooter.shotSweetSpot ? 'Early FT' : 'Late FT';
      feedbackQuality = 'poor';
      makeChance = 0.36 + ftSkill * 0.12;
    }
  } else {
    makeChance = THREE.MathUtils.clamp(0.62 + ftSkill * 0.28 * difficultyMod, 0.58, 0.91);
  }

  const releaseY = shooter.attr.height * 1.15 + 0.16;
  const dirX = targetHoopX - shooter.pos.x;
  const len = Math.max(0.01, Math.abs(dirX));
  ball.pos.set(
    shooter.pos.x + (dirX / len) * 0.28,
    releaseY,
    shooter.pos.z
  );

  let aimX = targetHoopX;
  let aimZ = 0;
  if (Math.random() > makeChance) {
    const missAngle = Math.random() * Math.PI * 2;
    aimX += Math.cos(missAngle) * 0.2;
    aimZ += Math.sin(missAngle) * 0.2;
  } else {
    aimX += (Math.random() - 0.5) * 0.028;
    aimZ += (Math.random() - 0.5) * 0.028;
  }

  const targetY = COURT.RIM_Y + 0.01;
  const dy = targetY - ball.pos.y;
  const horizDist = Math.hypot(aimX - ball.pos.x, aimZ - ball.pos.z);
  const minArcTime = Math.sqrt(
    Math.max(0.22, (2 * (dy + 1.2 * horizDist)) / GRAVITY)
  );
  const flightTime = Math.max(0.56, minArcTime);

  const vx = (aimX - ball.pos.x) / flightTime;
  const vz = (aimZ - ball.pos.z) / flightTime;
  const vy = (dy + 0.5 * GRAVITY * flightTime * flightTime) / flightTime;

  ball.vel.set(vx, vy, vz);
  ball.spin.set(-vz * 1.4, 0, vx * 1.4);

  ball.ownerId = null;
  ball.lastTouchTeam = attackingTeam;
  ball.lastShooterId = shooter.attr.id;
  ball.lastAssisterId = null;
  ball.isShotInFlight = true;
  ball.isThreeAttempt = false;
  ball.shotTargetTeam = attackingTeam;
  ball.isPassInFlight = false;
  ball.isAlleyOop = false;
  ball.passTargetId = null;
  ball.rimHitCount = 0;
  ball.hitBackboard = false;
  ball.scoredThisFlight = false;
  ball.pickupLockTimer = 0.35;

  shooter.hasBall = false;
  shooter.isHoldingBall = false;
  shooter.isPivoting = false;

  return { label: feedbackLabel, quality: feedbackQuality };
}

export function stepBallPhysics(
  ball: BallEntity,
  hoopLeft: HoopVisual,
  hoopRight: HoopVisual,
  dt: number
): ShotOutcome | null {
  if (ball.pickupLockTimer > 0) {
    ball.pickupLockTimer = Math.max(0, ball.pickupLockTimer - dt);
  }

  // If owned by a player, ball position is driven by player dribble/shoot state in main loop
  if (ball.ownerId !== null) {
    return null;
  }

  // Pass interpolation handled cleanly with arc physics
  if (ball.isPassInFlight && ball.passTargetId) {
    return null;
  }

  const prevX = ball.pos.x;
  const prevY = ball.pos.y;
  const prevZ = ball.pos.z;

  // Exact Velocity Verlet integration for gravity (zero dt-drift across framerates)
  ball.pos.x += ball.vel.x * dt;
  ball.pos.y += ball.vel.y * dt - 0.5 * GRAVITY * dt * dt;
  ball.pos.z += ball.vel.z * dt;
  ball.vel.y -= GRAVITY * dt;

  // Apply air drag only after shot hits rim/floor (never skewing shot trajectory mid-flight)
  if (!ball.isShotInFlight) {
    ball.vel.multiplyScalar(1 - 0.08 * dt);
  }

  // Floor bounce
  if (ball.pos.y <= COURT.BALL_RADIUS) {
    ball.pos.y = COURT.BALL_RADIUS;
    if (Math.abs(ball.vel.y) > 0.65) {
      soundEngine.playBounce(Math.min(1, Math.abs(ball.vel.y) / 8));
      ball.vel.y = -ball.vel.y * 0.74;
      ball.vel.x *= 0.91;
      ball.vel.z *= 0.91;
    } else {
      ball.vel.y = 0;
      ball.vel.x *= 0.94;
      ball.vel.z *= 0.94;
    }
    // Once ball hits floor after a shot, it's a live rebound!
    if (ball.isShotInFlight && !ball.scoredThisFlight) {
      ball.isShotInFlight = false;
    }
  }

  // Soft out-of-bounds cushion bounce off stanchions/apron edges if loose
  if (Math.abs(ball.pos.x) > COURT.HALF_LENGTH + 0.8) {
    ball.pos.x = Math.sign(ball.pos.x) * (COURT.HALF_LENGTH + 0.8);
    ball.vel.x *= -0.5;
  }
  if (Math.abs(ball.pos.z) > COURT.HALF_WIDTH + 0.8) {
    ball.pos.z = Math.sign(ball.pos.z) * (COURT.HALF_WIDTH + 0.8);
    ball.vel.z *= -0.5;
  }

  // Check both hoops for backboard collision, rim collision, and scoring!
  let outcome: ShotOutcome | null = null;
  const hoops: Array<{ side: -1 | 1; visual: HoopVisual; attackingTeam: TeamId }> = [
    { side: -1, visual: hoopLeft, attackingTeam: 'away' },
    { side: 1, visual: hoopRight, attackingTeam: 'home' },
  ];

  for (const h of hoops) {
    const rimX = h.side * COURT.HOOP_X;
    const bbX = h.side * COURT.BACKBOARD_X;

    // 1. Backboard collision
    if (
      Math.abs(ball.pos.x - bbX) < COURT.BALL_RADIUS + 0.035 &&
      ball.pos.y >= COURT.BACKBOARD_BOTTOM_Y - COURT.BALL_RADIUS &&
      ball.pos.y <= COURT.BACKBOARD_TOP_Y + COURT.BALL_RADIUS &&
      Math.abs(ball.pos.z) <= COURT.BACKBOARD_HALF_W + COURT.BALL_RADIUS
    ) {
      const pushDir = ball.pos.x < bbX ? -1 : 1;
      ball.pos.x = bbX + pushDir * (COURT.BALL_RADIUS + 0.035);
      if (Math.sign(ball.vel.x) !== pushDir) {
        ball.vel.x = -ball.vel.x * 0.65;
        ball.vel.y *= 0.88;
        ball.vel.z *= 0.9;
        ball.hitBackboard = true;
        soundEngine.playBackboardThud();
      }
    }

    // 2. Rim torus collision
    const dx = ball.pos.x - rimX;
    const dz = ball.pos.z;
    const distXZ = Math.hypot(dx, dz);

    if (
      Math.abs(ball.pos.y - COURT.RIM_Y) < 0.28 &&
      distXZ < COURT.RIM_RADIUS + 0.25
    ) {
      const nx = distXZ > 0.001 ? dx / distXZ : 1;
      const nz = distXZ > 0.001 ? dz / distXZ : 0;
      const closestX = rimX + nx * COURT.RIM_RADIUS;
      const closestY = COURT.RIM_Y;
      const closestZ = nz * COURT.RIM_RADIUS;

      _tmpVec.set(
        ball.pos.x - closestX,
        ball.pos.y - closestY,
        ball.pos.z - closestZ
      );
      const distToTube = _tmpVec.length();
      const minDist = COURT.BALL_RADIUS + 0.022;

      if (distToTube < minDist && distToTube > 0.0001) {
        _tmpVec.divideScalar(distToTube); // normal
        ball.pos.set(
          closestX + _tmpVec.x * minDist,
          closestY + _tmpVec.y * minDist,
          closestZ + _tmpVec.z * minDist
        );

        const vDotN = ball.vel.dot(_tmpVec);
        if (vDotN < 0) {
          ball.vel.addScaledVector(_tmpVec, -1.62 * vDotN);
          ball.vel.multiplyScalar(0.84);
          ball.rimHitCount += 1;
          h.visual.rimFlexTimer = 0.45;
          soundEngine.playRimClang(Math.min(1, Math.abs(vDotN) / 5));
        }
      }
    }

    // 3. Basket Made detection (interpolated crossing through rim cylinder)
    const rimPlaneY = COURT.RIM_Y - 0.02;
    if (
      !ball.scoredThisFlight &&
      prevY >= rimPlaneY &&
      ball.pos.y < rimPlaneY &&
      ball.vel.y < -0.5
    ) {
      const denom = Math.max(0.0001, prevY - ball.pos.y);
      const tCross = THREE.MathUtils.clamp((prevY - rimPlaneY) / denom, 0, 1);
      const crossX = THREE.MathUtils.lerp(prevX, ball.pos.x, tCross);
      const crossZ = THREE.MathUtils.lerp(prevZ, ball.pos.z, tCross);
      const crossDistXZ = Math.hypot(crossX - rimX, crossZ);

      if (crossDistXZ < COURT.RIM_RADIUS - 0.015) {
        ball.scoredThisFlight = true;
        ball.isShotInFlight = false;
        // Slow ball gently as it passes through the net
        ball.vel.x *= 0.28;
        ball.vel.z *= 0.28;
        ball.vel.y = Math.max(ball.vel.y * 0.55, -3.5);

        h.visual.netSwishTimer = 0.65;
        h.visual.netSwishStrength = 1.0;

        const wasSwish = ball.rimHitCount === 0 && !ball.hitBackboard;
        soundEngine.playSwish();
        soundEngine.playCrowdCheer(ball.isThreeAttempt);

        outcome = {
          scoredTeam: h.attackingTeam,
          points: ball.isThreeAttempt ? 3 : 2,
          shooterId: ball.lastShooterId,
          assisterId: ball.lastAssisterId,
          wasSwish,
          wasBankShot: ball.hitBackboard,
          rimBounces: ball.rimHitCount,
        };
      }
    }
  }

  return outcome;
}
