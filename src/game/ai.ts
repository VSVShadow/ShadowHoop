import * as THREE from 'three';
import { computeContestFactor, isThreePointPosition } from './physics';
import { BallEntity, COURT, DifficultyLevel, PlayerEntity, TeamId } from './types';

// Offensive 5-out / motion floor slots relative to attacking hoop direction (side = +1 when attacking +X, -1 when attacking -X)
const OFFENSIVE_SLOTS: Array<{ dxFromHoop: number; z: number }> = [
  { dxFromHoop: -8.6, z: 0.0 },   // PG: top of the key
  { dxFromHoop: -6.4, z: -5.4 },  // SG: left wing 3
  { dxFromHoop: -6.4, z: 5.4 },   // SF: right wing 3
  { dxFromHoop: -1.8, z: -6.4 },  // PF: left corner / dunker spot
  { dxFromHoop: -2.4, z: 2.2 },   // C: high/low post
];

export interface AiCommand {
  moveX: number;
  moveZ: number;
  sprint: boolean;
  shoot: boolean;
  dunk: boolean;
  passToId: string | null;
  stealAttempt: boolean;
  jumpBlock: boolean;
  dribbleMove: boolean;
}

export function getAttackingSide(team: TeamId): 1 | -1 {
  return team === 'home' ? 1 : -1;
}

export function findBestPassTarget(
  passer: PlayerEntity,
  teammates: PlayerEntity[],
  opponents: PlayerEntity[],
  humanId: string | null,
  aimDirX = 0,
  aimDirZ = 0
): PlayerEntity | null {
  const attackingSide = getAttackingSide(passer.attr.team);
  const targetHoopX = attackingSide * COURT.HOOP_X;

  let best: PlayerEntity | null = null;
  let bestScore = -Infinity;

  const hasAim = Math.hypot(aimDirX, aimDirZ) > 0.2;

  for (const mate of teammates) {
    if (mate.attr.id === passer.attr.id) continue;

    const toMateX = mate.pos.x - passer.pos.x;
    const toMateZ = mate.pos.z - passer.pos.z;
    const dist = Math.hypot(toMateX, toMateZ);
    if (dist < 0.8) continue;

    // Openness: distance to nearest opponent
    let nearestDef = Infinity;
    for (const opp of opponents) {
      const d = Math.hypot(opp.pos.x - mate.pos.x, opp.pos.z - mate.pos.z);
      if (d < nearestDef) nearestDef = d;
    }

    // Passing lane safety (check if defender sits right on line segment)
    let lanePenalty = 0;
    for (const opp of opponents) {
      const t = THREE.MathUtils.clamp(
        ((opp.pos.x - passer.pos.x) * toMateX +
          (opp.pos.z - passer.pos.z) * toMateZ) /
          (dist * dist),
        0,
        1
      );
      const px = passer.pos.x + t * toMateX;
      const pz = passer.pos.z + t * toMateZ;
      const laneDist = Math.hypot(opp.pos.x - px, opp.pos.z - pz);
      if (laneDist < 0.95) lanePenalty += (0.95 - laneDist) * 2.2;
    }

    const hoopDist = Math.hypot(targetHoopX - mate.pos.x, mate.pos.z);
    const hoopProximityBonus = Math.max(0, 12 - hoopDist) * 0.18;

    let aimBonus = 0;
    if (hasAim) {
      const dot =
        (toMateX * aimDirX + toMateZ * aimDirZ) /
        (dist * Math.hypot(aimDirX, aimDirZ));
      aimBonus = dot * 3.8;
    }

    // Human call-for-pass priority!
    const callBonus =
      mate.attr.id === humanId
        ? mate.callForPassTimer > 0
          ? 6.5
          : 1.4
        : 0;

    const score =
      Math.min(4.0, nearestDef) * 0.9 +
      hoopProximityBonus +
      aimBonus +
      callBonus -
      lanePenalty -
      dist * 0.06;

    if (score > bestScore) {
      bestScore = score;
      best = mate;
    }
  }

  return best;
}

export interface AiTactics {
  screenTargetPos?: THREE.Vector3 | null;
  trapTargetId?: string | null;
}

export function computeAiCommand(
  p: PlayerEntity,
  allPlayers: PlayerEntity[],
  ball: BallEntity,
  humanId: string,
  shotClock: number,
  difficulty: DifficultyLevel,
  dt: number,
  tactics?: AiTactics
): AiCommand {
  const cmd: AiCommand = {
    moveX: 0,
    moveZ: 0,
    sprint: false,
    shoot: false,
    dunk: false,
    passToId: null,
    stealAttempt: false,
    jumpBlock: false,
    dribbleMove: false,
  };

  if (
    p.stunTimer > 0 ||
    p.fallTimer > 0 ||
    p.action === 'shooting' ||
    p.action === 'dunking'
  ) {
    return cmd;
  }

  const teammates = allPlayers.filter((m) => m.attr.team === p.attr.team);
  const opponents = allPlayers.filter((m) => m.attr.team !== p.attr.team);
  const attackingSide = getAttackingSide(p.attr.team);
  const targetHoopX = attackingSide * COURT.HOOP_X;
  const ownHoopX = -attackingSide * COURT.HOOP_X;

  const ballHolder = ball.ownerId
    ? allPlayers.find((m) => m.attr.id === ball.ownerId) || null
    : null;
  const teamHasBall = ballHolder?.attr.team === p.attr.team;

  p.aiDecisionTimer -= dt;

  // Pick & Roll Screener Control (plant firmly or sprint to screen spot)
  if (p.isSettingScreen && teamHasBall && !p.hasBall) {
    return cmd;
  }
  if (tactics?.screenTargetPos && teamHasBall && !p.hasBall) {
    const dx = tactics.screenTargetPos.x - p.pos.x;
    const dz = tactics.screenTargetPos.z - p.pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 0.15) {
      cmd.moveX = dx / dist;
      cmd.moveZ = dz / dist;
      cmd.sprint = dist > 0.9;
    }
    return cmd;
  }

  // CASE 1: Loose Ball / Rebound Battle!
  if (ball.ownerId === null && !ball.isPassInFlight) {
    // Nearest 2 players on each team crash the ball/glass; others leak out or protect basket
    const sortedTeam = [...teammates].sort(
      (a, b) =>
        Math.hypot(a.pos.x - ball.pos.x, a.pos.z - ball.pos.z) -
        Math.hypot(b.pos.x - ball.pos.x, b.pos.z - ball.pos.z)
    );
    const rank = sortedTeam.findIndex((m) => m.attr.id === p.attr.id);

    if (rank <= 1 || p.attr.role === 'C' || p.attr.role === 'PF') {
      const dx = ball.pos.x - p.pos.x;
      const dz = ball.pos.z - p.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.15) {
        cmd.moveX = dx / dist;
        cmd.moveZ = dz / dist;
        cmd.sprint = dist > 2.2;
      }
      if (dist < 1.3 && ball.pos.y > 1.9 && ball.pos.y < 3.1 && p.jumpY === 0) {
        cmd.jumpBlock = true;
      }
    } else {
      // Transition leak-out
      const tx = attackingSide * 4.5;
      const tz = p.attr.role === 'SG' ? -5.0 : 5.0;
      const dx = tx - p.pos.x;
      const dz = tz - p.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.4) {
        cmd.moveX = dx / dist;
        cmd.moveZ = dz / dist;
      }
    }
    return cmd;
  }

  // CASE 2: This AI Player HAS the ball
  if (p.hasBall) {
    const distToHoop = Math.hypot(targetHoopX - p.pos.x, p.pos.z);
    const inFrontcourt =
      attackingSide === 1 ? p.pos.x > 0.6 : p.pos.x < -0.6;
    const contest = computeContestFactor(p, opponents, targetHoopX);

    // Immediate dunk / layup opportunity near the rim!
    if (distToHoop < 2.15 && contest < 0.62) {
      if (p.attr.finishRating > 0.8 && distToHoop < 1.85 && p.stamina > 20) {
        cmd.dunk = true;
      } else {
        cmd.shoot = true;
      }
      return cmd;
    }

    // Check if human teammate is calling for the ball!
    const humanMate = teammates.find((m) => m.attr.id === humanId);
    if (humanMate && humanMate.callForPassTimer > 0) {
      cmd.passToId = humanMate.attr.id;
      p.aiDecisionTimer = 0.45;
      return cmd;
    }

    // Advance into frontcourt first
    if (!inFrontcourt) {
      const dx = targetHoopX - p.pos.x;
      const dz = -p.pos.z * 0.4;
      const len = Math.hypot(dx, dz);
      cmd.moveX = dx / len;
      cmd.moveZ = dz / len;
      cmd.sprint = true;

      // Outlet pass if teammate is wide open ahead
      if (p.aiDecisionTimer <= 0) {
        p.aiDecisionTimer = 0.45;
        const aheadMate = teammates.find(
          (m) =>
            m.attr.id !== p.attr.id &&
            (attackingSide === 1 ? m.pos.x > p.pos.x + 4 : m.pos.x < p.pos.x - 4)
        );
        if (aheadMate && Math.random() < 0.55) {
          cmd.passToId = aheadMate.attr.id;
        }
      }
      return cmd;
    }

    // Frontcourt Offense Decision Tree
    if (p.aiDecisionTimer <= 0) {
      p.aiDecisionTimer = difficulty === 'allstar' ? 0.3 : 0.44;

      const isThree = isThreePointPosition(p.pos, p.attr.team);
      const shootSkill = isThree ? p.attr.threeRating : p.attr.midRating;
      const nearbyStunnedDef = opponents.some(
        (o) =>
          (o.fallTimer > 0.2 || o.stunTimer > 0.2) &&
          Math.hypot(o.pos.x - p.pos.x, o.pos.z - p.pos.z) < 2.8
      );

      // Open high-percentage shot or late shot clock heave
      const shouldShoot =
        shotClock <= 3.2 ||
        (distToHoop < 7.8 &&
          contest < (nearbyStunnedDef ? 0.4 : 0.34) &&
          Math.random() < shootSkill * (isThree ? 0.68 : 0.8));

      if (shouldShoot) {
        cmd.shoot = true;
        return cmd;
      }

      // Check if an off-ball teammate (human, roller, or open 3PT shooter) is open!
      const bestMate = findBestPassTarget(p, teammates, opponents, humanId);
      if (bestMate) {
        const mateContest = computeContestFactor(
          bestMate,
          opponents,
          targetHoopX
        );
        const mateHoopDist = Math.hypot(
          targetHoopX - bestMate.pos.x,
          bestMate.pos.z
        );
        const isRoller = bestMate.screenRollTimer > 0;
        const passBias =
          bestMate.attr.id === humanId
            ? 0.58
            : isRoller
              ? 0.72
              : 0.34;
        if (
          (mateContest < 0.28 && mateHoopDist < 9.2 && Math.random() < passBias + 0.25) ||
          (contest > 0.52 && mateContest < 0.38 && Math.random() < 0.82)
        ) {
          cmd.passToId = bestMate.attr.id;
          return cmd;
        }
      }

      // Attack stunned/fallen defender downhill or probe toward the rim
      p.aiDriveTimer = nearbyStunnedDef || Math.random() < 0.58 ? 0.92 : 0;
      const angleOffset = nearbyStunnedDef ? 0 : (Math.random() - 0.5) * 1.05;
      const dirToHoop = Math.atan2(-p.pos.z, targetHoopX - p.pos.x) + angleOffset;
      p.aiTargetPos.set(
        THREE.MathUtils.clamp(
          p.pos.x + Math.cos(dirToHoop) * 3.9,
          -COURT.HALF_LENGTH + 1.2,
          COURT.HALF_LENGTH - 1.2
        ),
        0,
        THREE.MathUtils.clamp(
          p.pos.z + Math.sin(dirToHoop) * 3.9,
          -COURT.HALF_WIDTH + 0.9,
          COURT.HALF_WIDTH - 0.9
        )
      );
    }

    const dx = p.aiTargetPos.x - p.pos.x;
    const dz = p.aiTargetPos.z - p.pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 0.35) {
      cmd.moveX = dx / dist;
      cmd.moveZ = dz / dist;
      cmd.sprint = p.aiDriveTimer > 0 && p.stamina > 25;
      if (
        p.aiDriveTimer > 0 &&
        p.dribbleMove === 'none' &&
        p.stamina > 30 &&
        contest > 0.25 &&
        contest < 0.72 &&
        Math.random() < 0.02
      ) {
        cmd.dribbleMove = true;
      }
    }
    return cmd;
  }

  // CASE 3: Off-Ball Offense (Dynamic Ball-Aware Spacing + Screen Roll + Backdoor Cuts!)
  if (teamHasBall) {
    const roleIdx = ['PG', 'SG', 'SF', 'PF', 'C'].indexOf(p.attr.role);
    const slot = OFFENSIVE_SLOTS[Math.max(0, roleIdx)];
    let targetX = targetHoopX + attackingSide * slot.dxFromHoop;
    let targetZ = slot.z;

    if (p.screenRollTimer > 0) {
      // Sprint hard straight to the basket after setting a screen!
      targetX = targetHoopX - attackingSide * 1.35;
      targetZ = Math.sign(p.pos.z || 1) * 0.55;
      cmd.sprint = true;
    } else if (p.aiCutTimer > 0) {
      p.aiCutTimer -= dt;
      targetX = targetHoopX - attackingSide * 1.6;
      targetZ = Math.sign(slot.z || 1) * 1.1;
      cmd.sprint = true;
    } else {
      // Dynamic floor spacing: clear out of driving lanes when ball handler comes near our spot
      if (
        ballHolder &&
        ballHolder.attr.id !== p.attr.id &&
        Math.hypot(ballHolder.pos.x - targetX, ballHolder.pos.z - targetZ) < 3.4
      ) {
        const oppSide = ballHolder.pos.z >= 0 ? -1 : 1;
        targetZ = oppSide * 5.85;
        targetX = targetHoopX - attackingSide * (p.attr.role === 'C' ? 2.6 : 5.4);
      }

      if (p.aiDecisionTimer <= 0) {
        p.aiDecisionTimer = 0.9 + Math.random() * 1.2;
        if (Math.random() < 0.24) {
          p.aiCutTimer = 1.4;
        }
      }
    }

    // Keep spacing inside court
    targetX = THREE.MathUtils.clamp(
      targetX,
      -COURT.HALF_LENGTH + 1.0,
      COURT.HALF_LENGTH - 1.0
    );
    targetZ = THREE.MathUtils.clamp(
      targetZ,
      -COURT.HALF_WIDTH + 0.85,
      COURT.HALF_WIDTH - 0.85
    );

    const dx = targetX - p.pos.x;
    const dz = targetZ - p.pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 0.3) {
      cmd.moveX = dx / dist;
      cmd.moveZ = dz / dist;
      cmd.sprint = cmd.sprint || dist > 4.5;
    }
    return cmd;
  }

  // CASE 4: Defense (Man-to-Man + Paint Help + Shot Contest/Block + Steal!)
  const roleIdx = ['PG', 'SG', 'SF', 'PF', 'C'].indexOf(p.attr.role);
  const matchup =
    opponents.find((o) => o.attr.role === p.attr.role) ||
    opponents[roleIdx % opponents.length];

  if (matchup) {
    const isHomeAi = p.attr.team === 'home';
    const isTrapping = isHomeAi && tactics?.trapTargetId === p.attr.id && ballHolder !== null && ballHolder.attr.team !== p.attr.team;
    const activeTarget = isTrapping && ballHolder ? ballHolder : matchup;
    const isGuardingBall = activeTarget.hasBall;

    // Determine cushion: home AI teammates apply tighter, active defensive pressure
    const cushion = isTrapping
      ? 0.78
      : isGuardingBall
        ? isHomeAi
          ? 0.96
          : difficulty === 'allstar'
            ? 1.18
            : difficulty === 'rookie'
              ? 1.65
              : 1.4
        : isHomeAi
          ? 1.55
          : 1.9;

    const toHoopX = ownHoopX - activeTarget.pos.x;
    const toHoopZ = 0 - activeTarget.pos.z;
    const toHoopLen = Math.max(0.1, Math.hypot(toHoopX, toHoopZ));

    let guardX = activeTarget.pos.x + (toHoopX / toHoopLen) * cushion;
    let guardZ = activeTarget.pos.z + (toHoopZ / toHoopLen) * cushion;

    // Help defense & ball-side rotation when ball handler drives into paint or past human defender
    if (!isGuardingBall && !isTrapping && ballHolder) {
      const ballToRim = Math.hypot(ownHoopX - ballHolder.pos.x, ballHolder.pos.z);
      const distToBall = Math.hypot(ballHolder.pos.x - p.pos.x, ballHolder.pos.z - p.pos.z);

      if (
        (p.attr.role === 'C' || p.attr.role === 'PF' || (isHomeAi && distToBall < 3.0)) &&
        ballToRim < 5.4
      ) {
        const helpWeight = isHomeAi ? 0.68 : 0.52;
        const rimGuardX = THREE.MathUtils.lerp(ballHolder.pos.x, ownHoopX - attackingSide * 1.1, 0.45);
        const rimGuardZ = ballHolder.pos.z * 0.45;
        guardX = THREE.MathUtils.lerp(guardX, rimGuardX, helpWeight);
        guardZ = THREE.MathUtils.lerp(guardZ, rimGuardZ, helpWeight);
      }
    }

    const dx = guardX - p.pos.x;
    const dz = guardZ - p.pos.z;
    const dist = Math.hypot(dx, dz);

    if (dist > 0.2) {
      cmd.moveX = dx / dist;
      cmd.moveZ = dz / dist;
      cmd.sprint =
        isTrapping ||
        dist > 2.3 ||
        (isGuardingBall && dist > 1.35) ||
        (isHomeAi && ballHolder !== null && Math.hypot(ballHolder.pos.x - p.pos.x, ballHolder.pos.z - p.pos.z) < 2.2);
    }

    // Active Steal Attempts against ANY nearby ball handler (not just strict matchup!)
    if (
      ballHolder &&
      ballHolder.attr.team !== p.attr.team &&
      ballHolder.rimFinishType === 'none' &&
      !ballHolder.isChargingShot &&
      p.stealCooldown <= 0 &&
      p.jumpY === 0
    ) {
      const distToBall = Math.hypot(
        ballHolder.pos.x - p.pos.x,
        ballHolder.pos.z - p.pos.z
      );
      const stealRange = isTrapping ? 1.7 : isHomeAi ? 1.55 : 1.18;
      const baseStealRate = (isHomeAi
        ? 0.085 + p.attr.defenseRating * 0.065
        : difficulty === 'allstar'
          ? 0.028
          : difficulty === 'pro'
            ? 0.015
            : 0.005) * (isTrapping ? 1.85 : 1.0);

      if (distToBall < stealRange && Math.random() < baseStealRate) {
        cmd.stealAttempt = true;
      }
    }

    // Active Shot Blocking & Rim Contest against shooter / driver / in-flight close shot
    let blockTarget: PlayerEntity | null = null;
    if (
      ballHolder &&
      ballHolder.attr.team !== p.attr.team &&
      (ballHolder.rimFinishType !== 'none' ||
        ballHolder.action === 'dunking' ||
        ballHolder.action === 'layup' ||
        (!ballHolder.isChargingShot && ballHolder.action === 'shooting'))
    ) {
      blockTarget = ballHolder;
    } else if (
      ball.isShotInFlight &&
      ball.shotTargetTeam !== p.attr.team &&
      ball.vel.y > 0.15 &&
      ball.lastShooterId
    ) {
      blockTarget =
        opponents.find((o) => o.attr.id === ball.lastShooterId) || null;
    }

    if (blockTarget && p.jumpY === 0 && p.actionTimer <= 0.05) {
      const targetX = ball.isShotInFlight ? ball.pos.x : blockTarget.pos.x;
      const targetZ = ball.isShotInFlight ? ball.pos.z : blockTarget.pos.z;
      const distToTarget = Math.hypot(targetX - p.pos.x, targetZ - p.pos.z);

      const isRimAttack =
        blockTarget.rimFinishType !== 'none' ||
        blockTarget.action === 'dunking' ||
        blockTarget.action === 'layup';

      const maxBlockDist = isHomeAi
        ? isRimAttack
          ? 2.8
          : 2.35
        : isRimAttack
          ? 2.2
          : 1.65;

      const blockTriggerChance = isHomeAi
        ? isRimAttack
          ? 0.85
          : 0.62 + p.attr.defenseRating * 0.25
        : isRimAttack
          ? difficulty === 'rookie'
            ? 0.22
            : difficulty === 'pro'
              ? 0.42
              : 0.62
          : difficulty === 'rookie'
            ? 0.08
            : difficulty === 'pro'
              ? 0.2
              : 0.34;

      if (distToTarget < maxBlockDist && Math.random() < blockTriggerChance) {
        cmd.jumpBlock = true;
        // Aim movement directly toward the ball/shooter to close out mid-air
        if (distToTarget > 0.15) {
          cmd.moveX = (targetX - p.pos.x) / distToTarget;
          cmd.moveZ = (targetZ - p.pos.z) / distToTarget;
          cmd.sprint = true;
        }
      }
    }
  }

  return cmd;
}
