import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  createBasketballTextures,
  createContactShadowTexture,
  createCourtTextures,
  createJerseyTexture,
  createLedRibbonTexture,
  createLiveJumbotronController,
  createLiveShotClockController,
  createShortsTexture,
  LiveJumbotronController,
  LiveShotClockController,
} from './textures';
import { COURT, PlayerEntity, TeamId } from './types';

export interface HoopVisual {
  group: THREE.Group;
  rimCenter: THREE.Vector3;
  side: -1 | 1;
  netMesh: THREE.Mesh;
  netBasePositions: Float32Array;
  netSwishTimer: number;
  netSwishStrength: number;
  rimGroup: THREE.Group;
  rimFlexTimer: number;
  ledFrameMat: THREE.MeshBasicMaterial;
  ledTimer: number;
  ledColorHex: number;
}

export interface PlayerRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  torso: THREE.Mesh;
  headGroup: THREE.Group;
  leftShoulder: THREE.Group;
  leftElbow: THREE.Group;
  leftWrist: THREE.Group;
  rightShoulder: THREE.Group;
  rightElbow: THREE.Group;
  rightWrist: THREE.Group;
  leftHip: THREE.Group;
  leftKnee: THREE.Group;
  leftAnkle: THREE.Group;
  rightHip: THREE.Group;
  rightKnee: THREE.Group;
  rightAnkle: THREE.Group;
  controlRing: THREE.Mesh;
  targetRing: THREE.Mesh;
  contactShadow: THREE.Mesh;
  baseScale: number;
  dispose: () => void;
}

export interface ArenaVisual {
  group: THREE.Group;
  hoopLeft: HoopVisual;
  hoopRight: HoopVisual;
  crowdMesh: THREE.InstancedMesh;
  crowdBaseMatrices: THREE.Matrix4[];
  crowdPhases: Float32Array;
  crowdFlashMesh: THREE.InstancedMesh;
  crowdFlashPositions: THREE.Vector3[];
  crowdFlashPhases: Float32Array;
  ribbonMat: THREE.MeshStandardMaterial;
  ribbonTex: THREE.CanvasTexture;
  jumbotronCtrl: LiveJumbotronController;
  shotClockCtrl: LiveShotClockController;
  dispose: () => void;
}

export function createArena(
  maxAnisotropy: number,
  isSoftwareGl: boolean
): ArenaVisual {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  // 1. Hardwood court (y = 0)
  const courtTex = createCourtTextures(maxAnisotropy);
  disposables.push(courtTex.map, courtTex.roughnessMap);

  const courtGeo = new THREE.PlaneGeometry(COURT.LENGTH, COURT.WIDTH);
  courtGeo.rotateX(-Math.PI / 2);
  const courtMat = new THREE.MeshPhysicalMaterial({
    map: courtTex.map,
    roughnessMap: courtTex.roughnessMap,
    roughness: 0.42,
    metalness: 0.04,
    clearcoat: 0.55,
    clearcoatRoughness: 0.22,
  });
  const courtMesh = new THREE.Mesh(courtGeo, courtMat);
  courtMesh.receiveShadow = true;
  courtMesh.position.y = 0;
  group.add(courtMesh);
  disposables.push(courtGeo, courtMat);

  // 2. Dark arena apron around court (offset -0.025 on Y to prevent z-fighting)
  const apronGeo = new THREE.BoxGeometry(38, 0.05, 24);
  const apronMat = new THREE.MeshStandardMaterial({
    color: 0x111827,
    roughness: 0.72,
    metalness: 0.1,
  });
  const apronMesh = new THREE.Mesh(apronGeo, apronMat);
  apronMesh.position.y = -0.026;
  apronMesh.receiveShadow = true;
  group.add(apronMesh);
  disposables.push(apronGeo, apronMat);

  // Outer arena floor extension so camera never sees a floating void
  const arenaFloorGeo = new THREE.PlaneGeometry(90, 70);
  arenaFloorGeo.rotateX(-Math.PI / 2);
  const arenaFloorMat = new THREE.MeshStandardMaterial({
    color: 0x090d14,
    roughness: 0.9,
    metalness: 0.05,
  });
  const arenaFloor = new THREE.Mesh(arenaFloorGeo, arenaFloorMat);
  arenaFloor.position.y = -0.055;
  group.add(arenaFloor);
  disposables.push(arenaFloorGeo, arenaFloorMat);

  // 3. LED Sideline & Baseline Ribbon Boards + Scorer's Table
  const ribbonTex = createLedRibbonTexture(maxAnisotropy);
  disposables.push(ribbonTex);

  const ribbonMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: ribbonTex,
    emissive: 0x3b82f6,
    emissiveMap: ribbonTex,
    emissiveIntensity: 0.72,
    roughness: 0.32,
  });
  const ribbonGeo = new THREE.BoxGeometry(28, 0.72, 0.32);
  const farRibbon = new THREE.Mesh(ribbonGeo, ribbonMat);
  farRibbon.position.set(0, 0.36, -9.2);
  farRibbon.castShadow = true;
  farRibbon.receiveShadow = true;
  group.add(farRibbon);

  // Baseline LED signage flanking each end of the court
  const endRibbonGeo = new THREE.BoxGeometry(0.28, 0.68, 12.6);
  const westRibbon = new THREE.Mesh(endRibbonGeo, ribbonMat);
  westRibbon.position.set(-16.2, 0.34, 0);
  const eastRibbon = new THREE.Mesh(endRibbonGeo, ribbonMat);
  eastRibbon.position.set(16.2, 0.34, 0);
  group.add(westRibbon, eastRibbon);
  disposables.push(ribbonGeo, endRibbonGeo, ribbonMat);

  // 3b. Broadcast Scorer's Table (chassis + counter + front LED + 3 monitors)
  const tableGroup = new THREE.Group();
  tableGroup.position.set(0, 0, -8.45);
  const tableMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.52,
    metalness: 0.22,
  });
  const counterMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.26,
    metalness: 0.35,
  });
  const monitorScreenMat = new THREE.MeshStandardMaterial({
    color: 0x0ea5e9,
    emissive: 0x0284c7,
    emissiveIntensity: 0.75,
    roughness: 0.18,
  });
  const tableGeo = new THREE.BoxGeometry(6.2, 0.78, 0.86);
  const tableBase = new THREE.Mesh(tableGeo, tableMat);
  tableBase.position.y = 0.39;
  tableBase.castShadow = true;
  tableBase.receiveShadow = true;
  const counterGeo = new THREE.BoxGeometry(6.34, 0.08, 0.98);
  const counterTop = new THREE.Mesh(counterGeo, counterMat);
  counterTop.position.y = 0.81;
  counterTop.castShadow = true;
  const tableLedGeo = new THREE.PlaneGeometry(5.8, 0.56);
  const tableLed = new THREE.Mesh(tableLedGeo, ribbonMat);
  tableLed.position.set(0, 0.39, 0.436);
  tableGroup.add(tableBase, counterTop, tableLed);

  const monStandGeo = new THREE.BoxGeometry(0.08, 0.1, 0.08);
  const monBodyGeo = new THREE.BoxGeometry(0.54, 0.34, 0.04);
  const monScreenGeo = new THREE.PlaneGeometry(0.48, 0.28);
  for (const mx of [-1.85, 0, 1.85]) {
    const stand = new THREE.Mesh(monStandGeo, counterMat);
    stand.position.set(mx, 0.9, 0.08);
    const body = new THREE.Mesh(monBodyGeo, counterMat);
    body.position.set(mx, 1.07, 0.1);
    body.rotation.x = -0.18;
    const screen = new THREE.Mesh(monScreenGeo, monitorScreenMat);
    screen.position.set(mx, 1.07, 0.078);
    screen.rotation.set(0.18, Math.PI, 0);
    tableGroup.add(stand, body, screen);
  }
  group.add(tableGroup);
  disposables.push(
    tableGeo,
    counterGeo,
    tableLedGeo,
    monStandGeo,
    monBodyGeo,
    monScreenGeo,
    tableMat,
    counterMat,
    monitorScreenMat
  );

  // 3c. Composite Padded Team Bench Chairs (5 seats per side)
  const benchFrameMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    metalness: 0.86,
    roughness: 0.24,
  });
  const homeChairMat = new THREE.MeshStandardMaterial({
    color: 0x1d4ed8,
    roughness: 0.56,
    metalness: 0.06,
  });
  const awayChairMat = new THREE.MeshStandardMaterial({
    color: 0xb91c1c,
    roughness: 0.56,
    metalness: 0.06,
  });
  const chairAccentMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.4,
    metalness: 0.2,
  });

  const legGeo = new THREE.CylinderGeometry(0.022, 0.02, 0.42, 8);
  const legParts: THREE.BufferGeometry[] = [];
  for (const lx of [-0.21, 0.21]) {
    for (const lz of [-0.19, 0.19]) {
      const g = legGeo.clone();
      g.translate(lx, 0.21, lz);
      legParts.push(g);
    }
  }
  const backrestPostL = new THREE.CylinderGeometry(0.018, 0.018, 0.46, 8);
  backrestPostL.rotateX(-0.14);
  backrestPostL.translate(-0.19, 0.64, -0.2);
  const backrestPostR = new THREE.CylinderGeometry(0.018, 0.018, 0.46, 8);
  backrestPostR.rotateX(-0.14);
  backrestPostR.translate(0.19, 0.64, -0.2);
  legParts.push(backrestPostL, backrestPostR);
  const mergedChairFrameGeo = mergeGeometries(legParts);
  legGeo.dispose();
  legParts.forEach((g) => g.dispose());

  const seatGeo = new THREE.BoxGeometry(0.5, 0.08, 0.46);
  seatGeo.translate(0, 0.44, 0.01);
  const backGeo = new THREE.BoxGeometry(0.48, 0.36, 0.075);
  backGeo.rotateX(-0.14);
  backGeo.translate(0, 0.69, -0.2);
  const mergedCushionGeo = mergeGeometries([seatGeo, backGeo]);
  seatGeo.dispose();
  backGeo.dispose();

  const seatTrimGeo = new THREE.BoxGeometry(0.51, 0.03, 0.47);
  for (let i = 0; i < 5; i++) {
    const hx = -8.5 + i * 0.95;
    const hChair = new THREE.Group();
    hChair.position.set(hx, 0, -8.45);
    const hf = new THREE.Mesh(mergedChairFrameGeo, benchFrameMat);
    hf.castShadow = true;
    const hc = new THREE.Mesh(mergedCushionGeo, homeChairMat);
    hc.castShadow = true;
    const ht = new THREE.Mesh(seatTrimGeo, chairAccentMat);
    ht.position.set(0, 0.41, 0.01);
    hChair.add(hf, hc, ht);
    group.add(hChair);

    const ax = 4.7 + i * 0.95;
    const aChair = new THREE.Group();
    aChair.position.set(ax, 0, -8.45);
    const af = new THREE.Mesh(mergedChairFrameGeo, benchFrameMat);
    af.castShadow = true;
    const ac = new THREE.Mesh(mergedCushionGeo, awayChairMat);
    ac.castShadow = true;
    const at = new THREE.Mesh(seatTrimGeo, chairAccentMat);
    at.position.set(0, 0.41, 0.01);
    aChair.add(af, ac, at);
    group.add(aChair);
  }
  disposables.push(
    mergedChairFrameGeo,
    mergedCushionGeo,
    seatTrimGeo,
    benchFrameMat,
    homeChairMat,
    awayChairMat,
    chairAccentMat
  );

  // 4. Tiered Arena Stands (North, South, East, West risers)
  const standMat = new THREE.MeshStandardMaterial({
    color: 0x161e2e,
    roughness: 0.85,
    metalness: 0.1,
  });
  disposables.push(standMat);

  const standTiers = 4;
  for (let t = 0; t < standTiers; t++) {
    const tierY = 0.6 + t * 1.15;
    const zDist = 11.2 + t * 1.85;
    const xDist = 19.6 + t * 1.85;

    const sideStandGeo = new THREE.BoxGeometry(38 + t * 3.8, 1.15, 1.85);
    const northStand = new THREE.Mesh(sideStandGeo, standMat);
    northStand.position.set(0, tierY, -zDist);
    northStand.receiveShadow = true;
    group.add(northStand);

    const southStand = new THREE.Mesh(sideStandGeo, standMat);
    southStand.position.set(0, tierY, zDist);
    southStand.receiveShadow = true;
    group.add(southStand);
    disposables.push(sideStandGeo);

    const endStandGeo = new THREE.BoxGeometry(1.85, 1.15, 22.5 + t * 3.8);
    const westStand = new THREE.Mesh(endStandGeo, standMat);
    westStand.position.set(-xDist, tierY, 0);
    westStand.receiveShadow = true;
    group.add(westStand);

    const eastStand = new THREE.Mesh(endStandGeo, standMat);
    eastStand.position.set(xDist, tierY, 0);
    eastStand.receiveShadow = true;
    group.add(eastStand);
    disposables.push(endStandGeo);
  }

  // 5. Instanced Crowd Spectators (merged torso + shoulders + neck + head silhouette)
  const fanPositions: THREE.Vector3[] = [];
  for (let t = 0; t < standTiers; t++) {
    const y = 1.2 + t * 1.15;
    const zDist = 11.2 + t * 1.85;
    for (let x = -17; x <= 17; x += 1.35) {
      fanPositions.push(new THREE.Vector3(x + (t % 2) * 0.4, y, -zDist));
      fanPositions.push(new THREE.Vector3(x + (t % 2) * 0.4, y, zDist));
    }
    const xDist = 19.6 + t * 1.85;
    for (let z = -8.5; z <= 8.5; z += 1.55) {
      fanPositions.push(new THREE.Vector3(-xDist, y, z));
      fanPositions.push(new THREE.Vector3(xDist, y, z));
    }
  }

  const fanTorso = new THREE.CylinderGeometry(0.18, 0.16, 0.46, 10);
  fanTorso.translate(0, -0.02, 0);
  const fanShoulders = new THREE.SphereGeometry(0.21, 10, 8);
  fanShoulders.scale(1.18, 0.56, 0.72);
  fanShoulders.translate(0, 0.21, 0);
  const fanHead = new THREE.SphereGeometry(0.135, 10, 10);
  fanHead.scale(0.92, 1.06, 0.96);
  fanHead.translate(0, 0.41, 0.01);
  const fanGeo = mergeGeometries([fanTorso, fanShoulders, fanHead]);
  fanTorso.dispose();
  fanShoulders.dispose();
  fanHead.dispose();

  const fanMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.74,
    metalness: 0.04,
  });
  const crowdMesh = new THREE.InstancedMesh(
    fanGeo,
    fanMat,
    fanPositions.length
  );
  crowdMesh.frustumCulled = false;
  const dummy = new THREE.Object3D();
  const palette = [
    new THREE.Color(0x1d4ed8),
    new THREE.Color(0x3b82f6),
    new THREE.Color(0xf59e0b),
    new THREE.Color(0x334155),
    new THREE.Color(0xe2e8f0),
    new THREE.Color(0xb91c1c),
    new THREE.Color(0x475569),
  ];
  const crowdBaseMatrices: THREE.Matrix4[] = [];
  const crowdPhases = new Float32Array(fanPositions.length);

  fanPositions.forEach((p, idx) => {
    const scaleJitter = 0.88 + ((idx * 17) % 24) * 0.01;
    dummy.position.set(p.x, p.y + 0.34, p.z);
    dummy.rotation.set(0, Math.atan2(-p.x, -p.z), 0);
    dummy.scale.set(scaleJitter, scaleJitter, scaleJitter);
    dummy.updateMatrix();
    crowdMesh.setMatrixAt(idx, dummy.matrix);
    crowdBaseMatrices.push(dummy.matrix.clone());
    crowdPhases[idx] = (idx * 1.37) % (Math.PI * 2);
    crowdMesh.setColorAt(idx, palette[idx % palette.length]);
  });
  crowdMesh.instanceMatrix.needsUpdate = true;
  if (crowdMesh.instanceColor) crowdMesh.instanceColor.needsUpdate = true;
  crowdMesh.computeBoundingSphere();
  group.add(crowdMesh);
  disposables.push(fanGeo, fanMat);

  // 5b. Camera Flash Strobes in the stands (sparkle when crowd erupts!)
  const flashCount = 48;
  const flashGeo = new THREE.PlaneGeometry(0.32, 0.32);
  const flashMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const crowdFlashMesh = new THREE.InstancedMesh(
    flashGeo,
    flashMat,
    flashCount
  );
  crowdFlashMesh.frustumCulled = false;
  const crowdFlashPositions: THREE.Vector3[] = [];
  const crowdFlashPhases = new Float32Array(flashCount);
  for (let i = 0; i < flashCount; i++) {
    const srcFan = fanPositions[(i * 7 + 3) % fanPositions.length];
    const pos = new THREE.Vector3(
      srcFan.x + ((i % 3) - 1) * 0.35,
      srcFan.y + 0.72,
      srcFan.z + (((i >> 1) % 3) - 1) * 0.25
    );
    crowdFlashPositions.push(pos);
    crowdFlashPhases[i] = i * 1.93;
    dummy.position.copy(pos);
    dummy.scale.setScalar(0);
    dummy.updateMatrix();
    crowdFlashMesh.setMatrixAt(i, dummy.matrix);
  }
  crowdFlashMesh.instanceMatrix.needsUpdate = true;
  group.add(crowdFlashMesh);
  disposables.push(flashGeo, flashMat);

  // 6. Center-Hung Live Arena Jumbotron (rigged with suspension cables, corner bezels & LED halo)
  const jumbotron = new THREE.Group();
  jumbotron.position.set(0, 11.4, 0);
  const jumbotronCtrl = createLiveJumbotronController(maxAnisotropy);
  disposables.push(jumbotronCtrl.texture);

  const screenGeo = new THREE.BoxGeometry(5.6, 2.4, 5.6);
  const screenMat = new THREE.MeshStandardMaterial({
    map: jumbotronCtrl.texture,
    emissive: 0xffffff,
    emissiveMap: jumbotronCtrl.texture,
    emissiveIntensity: 0.85,
    roughness: 0.25,
  });
  const screenBox = new THREE.Mesh(screenGeo, screenMat);
  jumbotron.add(screenBox);

  const capGeo = new THREE.BoxGeometry(6.05, 0.36, 6.05);
  const capMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    metalness: 0.85,
    roughness: 0.22,
  });
  const topCap = new THREE.Mesh(capGeo, capMat);
  topCap.position.y = 1.35;
  const botCap = new THREE.Mesh(capGeo, capMat);
  botCap.position.y = -1.35;
  jumbotron.add(topCap, botCap);

  const cornerPillarGeo = new THREE.BoxGeometry(0.28, 2.6, 0.28);
  const cableGeo = new THREE.CylinderGeometry(0.035, 0.035, 3.6, 8);
  for (const cx of [-2.88, 2.88]) {
    for (const cz of [-2.88, 2.88]) {
      const pillar = new THREE.Mesh(cornerPillarGeo, capMat);
      pillar.position.set(cx, 0, cz);
      const cable = new THREE.Mesh(cableGeo, capMat);
      cable.position.set(cx * 0.82, 3.25, cz * 0.82);
      jumbotron.add(pillar, cable);
    }
  }
  const jHaloGeo = new THREE.BoxGeometry(6.16, 0.08, 6.16);
  const jHaloMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
  const jHalo = new THREE.Mesh(jHaloGeo, jHaloMat);
  jHalo.position.y = -1.18;
  jumbotron.add(jHalo);

  group.add(jumbotron);
  disposables.push(
    screenGeo,
    screenMat,
    capGeo,
    capMat,
    cornerPillarGeo,
    cableGeo,
    jHaloGeo,
    jHaloMat
  );

  // 6b. Overhead Steel Roof Trusses, Cross-Bracing, LED Floodlight Banks & Volumetric Light Cones
  const trussMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    metalness: 0.86,
    roughness: 0.28,
  });
  const floodMat = new THREE.MeshBasicMaterial({ color: 0xfff7ed });
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xffe8c2,
    transparent: true,
    opacity: isSoftwareGl ? 0.028 : 0.045,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const trussBeamGeo = new THREE.BoxGeometry(28, 0.26, 0.26);
  const trussTieGeo = new THREE.BoxGeometry(0.18, 0.9, 0.18);
  const floodGeo = new THREE.BoxGeometry(1.4, 0.26, 0.55);
  const coneGeo = new THREE.ConeGeometry(4.6, 12.2, 20, 1, true);
  coneGeo.translate(0, -6.1, 0);
  disposables.push(
    trussMat,
    floodMat,
    beamMat,
    trussBeamGeo,
    trussTieGeo,
    floodGeo,
    coneGeo
  );

  const trussZPositions = [-10.5, 10.5];
  const spotXPositions = [-8.5, 0, 8.5];
  for (const tz of trussZPositions) {
    const trussBot = new THREE.Mesh(trussBeamGeo, trussMat);
    trussBot.position.set(0, 13.6, tz);
    const trussTop = new THREE.Mesh(trussBeamGeo, trussMat);
    trussTop.position.set(0, 14.45, tz);
    group.add(trussBot, trussTop);

    for (let tx = -12; tx <= 12; tx += 4) {
      const tie = new THREE.Mesh(trussTieGeo, trussMat);
      tie.position.set(tx, 14.02, tz);
      group.add(tie);
    }

    for (const sx of spotXPositions) {
      const fixture = new THREE.Mesh(floodGeo, floodMat);
      fixture.position.set(sx, 13.35, tz);
      fixture.lookAt(sx * 0.55, 0, 0);
      group.add(fixture);

      const beam = new THREE.Mesh(coneGeo, beamMat);
      beam.position.set(sx, 13.35, tz);
      beam.lookAt(sx * 0.55, 0, 0);
      beam.rotateX(-Math.PI / 2);
      group.add(beam);
    }
  }

  // 7. Basketball Hoops (Left & Right) + Live Glowing Shot Clocks
  const shotClockCtrl = createLiveShotClockController();
  disposables.push(shotClockCtrl.texture);
  const hoopLeft = createHoop(-1, isSoftwareGl, shotClockCtrl.texture, disposables);
  const hoopRight = createHoop(1, isSoftwareGl, shotClockCtrl.texture, disposables);
  group.add(hoopLeft.group, hoopRight.group);

  return {
    group,
    hoopLeft,
    hoopRight,
    crowdMesh,
    crowdBaseMatrices,
    crowdPhases,
    crowdFlashMesh,
    crowdFlashPositions,
    crowdFlashPhases,
    ribbonMat,
    ribbonTex,
    jumbotronCtrl,
    shotClockCtrl,
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}

function createHoop(
  side: -1 | 1,
  isSoftwareGl: boolean,
  shotClockTex: THREE.Texture,
  disposables: Array<{ dispose: () => void }>
): HoopVisual {
  const group = new THREE.Group();
  const rimX = side * COURT.HOOP_X;
  const backboardX = side * COURT.BACKBOARD_X;
  const stanchionX = side * (COURT.HALF_LENGTH + 1.48);

  // Hydraulic padded stanchion materials (high roughness/metalness contrast)
  const padMat = new THREE.MeshStandardMaterial({
    color: side === -1 ? 0x1e3a8a : 0x7f1d1d,
    roughness: 0.56,
    metalness: 0.06,
  });
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    metalness: 0.88,
    roughness: 0.24,
  });
  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    metalness: 0.94,
    roughness: 0.14,
  });
  const safetyPadMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.68,
    metalness: 0.04,
  });

  // 1. Stepped Steel Wheeled Floor Chassis + Beveled Hydraulic Crash Pad
  const chassisGeo = new THREE.BoxGeometry(1.42, 0.12, 1.32);
  const chassis = new THREE.Mesh(chassisGeo, steelMat);
  chassis.position.set(stanchionX, 0.06, 0);
  chassis.castShadow = true;
  chassis.receiveShadow = true;
  group.add(chassis);

  const padShape = new THREE.Shape();
  padShape.moveTo(-0.56, 0);
  padShape.lineTo(0.56, 0);
  padShape.lineTo(0.48, 1.24);
  padShape.lineTo(-0.52, 1.24);
  padShape.closePath();
  const baseGeo = new THREE.ExtrudeGeometry(padShape, {
    depth: 1.04,
    bevelEnabled: true,
    bevelThickness: 0.05,
    bevelSize: 0.04,
    bevelSegments: 2,
  });
  baseGeo.translate(0, 0, -0.52);
  if (side === 1) baseGeo.rotateY(Math.PI);
  const baseMesh = new THREE.Mesh(baseGeo, padMat);
  baseMesh.position.set(stanchionX, 0.12, 0);
  baseMesh.castShadow = true;
  group.add(baseMesh);

  // Front accent bumper pad
  const bumperGeo = new THREE.BoxGeometry(0.14, 1.18, 0.96);
  const bumper = new THREE.Mesh(bumperGeo, safetyPadMat);
  bumper.position.set(stanchionX - side * 0.56, 0.72, 0);
  group.add(bumper);

  // 2. Angled Upright Mast + Hydraulic Piston + Diagonal Brace + Dual Extension Arms
  const postGeo = new THREE.BoxGeometry(0.24, 3.36, 0.26);
  const postMesh = new THREE.Mesh(postGeo, steelMat);
  postMesh.position.set(stanchionX, 1.72, 0);
  postMesh.castShadow = true;
  group.add(postMesh);

  const pistonGeo = new THREE.CylinderGeometry(0.055, 0.068, 1.55, 12);
  const piston = new THREE.Mesh(pistonGeo, chromeMat);
  piston.position.set(stanchionX - side * 0.36, 1.55, 0);
  piston.rotation.z = side * 0.42;
  group.add(piston);

  const braceGeo = new THREE.BoxGeometry(0.12, 1.65, 0.14);
  const brace = new THREE.Mesh(braceGeo, steelMat);
  brace.position.set((stanchionX + backboardX) * 0.52, 2.75, 0);
  brace.rotation.z = side * 0.72;
  brace.castShadow = true;
  group.add(brace);

  const armLen = Math.abs(stanchionX - backboardX) + 0.1;
  const armGeo = new THREE.BoxGeometry(armLen, 0.16, 0.22);
  const armMesh = new THREE.Mesh(armGeo, steelMat);
  armMesh.position.set((stanchionX + backboardX) / 2, 3.36, 0);
  armMesh.castShadow = true;
  group.add(armMesh);

  // Rear H-bracket behind glass backboard
  const hBracketGeo = new THREE.BoxGeometry(0.08, 0.72, 1.24);
  const hBracket = new THREE.Mesh(hBracketGeo, steelMat);
  hBracket.position.set(backboardX + side * 0.06, 3.36, 0);
  group.add(hBracket);

  // 3. Tempered Glass Backboard + 3D Aluminum Frame + Bottom Safety Pad + LED Border
  const boardH = COURT.BACKBOARD_TOP_Y - COURT.BACKBOARD_BOTTOM_Y;
  const boardW = COURT.BACKBOARD_HALF_W * 2;
  const boardCenterY = (COURT.BACKBOARD_TOP_Y + COURT.BACKBOARD_BOTTOM_Y) / 2;

  const boardGeo = new THREE.BoxGeometry(0.045, boardH, boardW);
  const boardMat = new THREE.MeshPhysicalMaterial({
    color: 0xe2e8f0,
    roughness: 0.08,
    metalness: 0.05,
    transmission: isSoftwareGl ? 0 : 0.72,
    transparent: true,
    opacity: isSoftwareGl ? 0.35 : 0.88,
    ior: 1.5,
    thickness: 0.08,
  });
  const boardMesh = new THREE.Mesh(boardGeo, boardMat);
  boardMesh.position.set(backboardX, boardCenterY, 0);
  group.add(boardMesh);

  // 3D Aluminum Perimeter Frame Bars + Bottom Foam Cushion
  const topBarGeo = new THREE.BoxGeometry(0.075, 0.045, boardW + 0.08);
  const sideBarGeo = new THREE.BoxGeometry(0.075, boardH + 0.04, 0.045);
  const topBar = new THREE.Mesh(topBarGeo, chromeMat);
  topBar.position.set(backboardX, COURT.BACKBOARD_TOP_Y + 0.015, 0);
  const botPadGeo = new THREE.BoxGeometry(0.11, 0.085, boardW + 0.08);
  const botPad = new THREE.Mesh(botPadGeo, safetyPadMat);
  botPad.position.set(backboardX, COURT.BACKBOARD_BOTTOM_Y - 0.02, 0);
  const leftBar = new THREE.Mesh(sideBarGeo, chromeMat);
  leftBar.position.set(backboardX, boardCenterY, -COURT.BACKBOARD_HALF_W - 0.015);
  const rightBar = new THREE.Mesh(sideBarGeo, chromeMat);
  rightBar.position.set(backboardX, boardCenterY, COURT.BACKBOARD_HALF_W + 0.015);
  group.add(topBar, botPad, leftBar, rightBar);

  // LED flash border & 3D shooter's square strips
  const ledFrameMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc });
  const frameMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc });
  const frameEdges = new THREE.EdgesGeometry(boardGeo);
  const frameLines = new THREE.LineSegments(frameEdges, ledFrameMat);
  frameLines.position.copy(boardMesh.position);
  group.add(frameLines);

  const sqHBarGeo = new THREE.BoxGeometry(0.014, 0.028, 0.59);
  const sqVBarGeo = new THREE.BoxGeometry(0.014, 0.45, 0.028);
  const sqX = backboardX - side * 0.028;
  const sqY = COURT.RIM_Y + 0.23;
  const sqTop = new THREE.Mesh(sqHBarGeo, frameMat);
  sqTop.position.set(sqX, sqY + 0.215, 0);
  const sqBot = new THREE.Mesh(sqHBarGeo, frameMat);
  sqBot.position.set(sqX, sqY - 0.215, 0);
  const sqL = new THREE.Mesh(sqVBarGeo, frameMat);
  sqL.position.set(sqX, sqY, -0.285);
  const sqR = new THREE.Mesh(sqVBarGeo, frameMat);
  sqR.position.set(sqX, sqY, 0.285);
  group.add(sqTop, sqBot, sqL, sqR);

  // 4. Shot Clock Stanchion Pole + Housing + Visor + Live LED Display
  const scPoleGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.28, 10);
  const scPole = new THREE.Mesh(scPoleGeo, steelMat);
  scPole.position.set(backboardX + side * 0.04, COURT.BACKBOARD_TOP_Y + 0.14, 0);
  group.add(scPole);

  const scBoxGeo = new THREE.BoxGeometry(0.32, 0.38, 0.58);
  const scBoxMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.36,
    metalness: 0.55,
  });
  const scBox = new THREE.Mesh(scBoxGeo, scBoxMat);
  scBox.position.set(backboardX, COURT.BACKBOARD_TOP_Y + 0.38, 0);
  group.add(scBox);

  const scVisorGeo = new THREE.BoxGeometry(0.4, 0.035, 0.62);
  const scVisor = new THREE.Mesh(scVisorGeo, steelMat);
  scVisor.position.set(backboardX - side * 0.04, COURT.BACKBOARD_TOP_Y + 0.58, 0);
  group.add(scVisor);

  const scFaceGeo = new THREE.PlaneGeometry(0.52, 0.32);
  const scFaceMat = new THREE.MeshBasicMaterial({
    map: shotClockTex,
    side: THREE.DoubleSide,
  });
  const scFace = new THREE.Mesh(scFaceGeo, scFaceMat);
  scFace.position.set(backboardX - side * 0.166, COURT.BACKBOARD_TOP_Y + 0.38, 0);
  scFace.rotation.y = side === -1 ? Math.PI / 2 : -Math.PI / 2;
  group.add(scFace);

  // 5. Breakaway Rim + Spring Housing + Net Hook Loops + Woven Net
  const rimGroup = new THREE.Group();
  rimGroup.position.set(rimX, COURT.RIM_Y, 0);

  const rimMat = new THREE.MeshStandardMaterial({
    color: 0xf97316,
    metalness: 0.52,
    roughness: 0.28,
  });
  const rimGeo = new THREE.TorusGeometry(COURT.RIM_RADIUS, 0.018, 14, 36);
  rimGeo.rotateX(Math.PI / 2);
  const rimMesh = new THREE.Mesh(rimGeo, rimMat);
  rimMesh.castShadow = true;
  rimGroup.add(rimMesh);

  // Breakaway spring housing & mounting flange
  const mountLen = Math.abs(backboardX - rimX) - COURT.RIM_RADIUS + 0.02;
  const mountGeo = new THREE.BoxGeometry(mountLen, 0.058, 0.15);
  const mountMesh = new THREE.Mesh(mountGeo, rimMat);
  mountMesh.position.set(side * (COURT.RIM_RADIUS + mountLen / 2 - 0.01), 0, 0);
  const springBoxGeo = new THREE.BoxGeometry(0.08, 0.095, 0.14);
  const springBox = new THREE.Mesh(springBoxGeo, rimMat);
  springBox.position.set(side * (COURT.RIM_RADIUS + mountLen - 0.04), -0.025, 0);
  rimGroup.add(mountMesh, springBox);

  const hookGeo = new THREE.TorusGeometry(0.012, 0.0035, 6, 10);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const hook = new THREE.Mesh(hookGeo, rimMat);
    hook.position.set(
      Math.cos(a) * COURT.RIM_RADIUS,
      -0.016,
      Math.sin(a) * COURT.RIM_RADIUS
    );
    hook.rotation.y = -a;
    rimGroup.add(hook);
  }

  // Dynamic Deformable Woven Net
  const netHeight = 0.44;
  const netGeo = new THREE.CylinderGeometry(
    COURT.RIM_RADIUS * 0.96,
    COURT.RIM_RADIUS * 0.54,
    netHeight,
    16,
    7,
    true
  );
  netGeo.translate(0, -netHeight / 2, 0);
  const netMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    roughness: 0.82,
    wireframe: true,
    transparent: true,
    opacity: 0.94,
  });
  const netMesh = new THREE.Mesh(netGeo, netMat);
  rimGroup.add(netMesh);

  const posAttr = netGeo.attributes.position as THREE.BufferAttribute;
  const netBasePositions = new Float32Array(posAttr.array.length);
  netBasePositions.set(posAttr.array as Float32Array);

  group.add(rimGroup);

  disposables.push(
    padMat,
    steelMat,
    chromeMat,
    safetyPadMat,
    chassisGeo,
    baseGeo,
    bumperGeo,
    postGeo,
    pistonGeo,
    braceGeo,
    armGeo,
    hBracketGeo,
    boardGeo,
    boardMat,
    topBarGeo,
    sideBarGeo,
    botPadGeo,
    ledFrameMat,
    frameMat,
    frameEdges,
    sqHBarGeo,
    sqVBarGeo,
    scPoleGeo,
    scBoxGeo,
    scBoxMat,
    scVisorGeo,
    scFaceGeo,
    scFaceMat,
    rimMat,
    rimGeo,
    mountGeo,
    springBoxGeo,
    hookGeo,
    netGeo,
    netMat
  );

  return {
    group,
    rimCenter: new THREE.Vector3(rimX, COURT.RIM_Y, 0),
    side,
    netMesh,
    netBasePositions,
    netSwishTimer: 0,
    netSwishStrength: 0,
    rimGroup,
    rimFlexTimer: 0,
    ledFrameMat,
    ledTimer: 0,
    ledColorHex: 0xf59e0b,
  };
}

export function updateHoopVisuals(hoop: HoopVisual, dt: number): void {
  if (hoop.netSwishTimer > 0) {
    hoop.netSwishTimer = Math.max(0, hoop.netSwishTimer - dt);
    const t = 1 - hoop.netSwishTimer / 0.72;
    const decay = Math.exp(-3.4 * t);

    const posAttr = hoop.netMesh.geometry.attributes
      .position as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    const base = hoop.netBasePositions;

    for (let i = 0; i < arr.length; i += 3) {
      const bx = base[i];
      const by = base[i + 1];
      const bz = base[i + 2];
      const depth = Math.min(1, Math.max(0, -by / 0.44));
      // Traveling whip wave from rim down to bottom of net
      const wave =
        Math.sin(t * Math.PI * 6.5 - depth * 3.1) *
        decay *
        hoop.netSwishStrength;
      const flare = 1 + wave * depth * 0.82;
      const whipLift = Math.max(0, wave) * depth * 0.14;
      const swayZ = Math.sin(t * Math.PI * 4.5 + depth * 2.0) * decay * depth * 0.06;
      arr[i] = bx * flare;
      arr[i + 1] = by + whipLift;
      arr[i + 2] = bz * flare + swayZ;
    }
    posAttr.needsUpdate = true;
  }

  if (hoop.rimFlexTimer > 0) {
    hoop.rimFlexTimer = Math.max(0, hoop.rimFlexTimer - dt);
    const t = 1 - hoop.rimFlexTimer / 0.55;
    const flex = Math.sin(t * Math.PI * 6.5) * Math.exp(-4.5 * t);
    hoop.rimGroup.position.y = COURT.RIM_Y - Math.abs(flex) * 0.055;
    hoop.rimGroup.rotation.z = hoop.side * flex * 0.14;
  } else {
    hoop.rimGroup.position.y = COURT.RIM_Y;
    hoop.rimGroup.rotation.z = THREE.MathUtils.damp(
      hoop.rimGroup.rotation.z,
      0,
      14,
      dt
    );
  }

  if (hoop.ledTimer > 0) {
    hoop.ledTimer = Math.max(0, hoop.ledTimer - dt);
    const pulse = 0.5 + 0.5 * Math.sin(hoop.ledTimer * 26);
    hoop.ledFrameMat.color
      .setHex(0xf8fafc)
      .lerp(
        hoop.ledFrameMat.color.clone().setHex(hoop.ledColorHex),
        0.55 + pulse * 0.45
      );
  } else {
    hoop.ledFrameMat.color.setHex(0xf8fafc);
  }
}

export function createBasketballMesh(maxAnisotropy: number): {
  mesh: THREE.Mesh;
  shadow: THREE.Mesh;
  dispose: () => void;
} {
  const { map, bumpMap, roughnessMap } = createBasketballTextures(maxAnisotropy);
  const geo = new THREE.SphereGeometry(COURT.BALL_RADIUS, 32, 32);
  const mat = new THREE.MeshStandardMaterial({
    map,
    bumpMap,
    bumpScale: 0.008,
    roughnessMap,
    roughness: 0.92,
    metalness: 0.03,
    envMapIntensity: 0.85,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;

  const shadowTex = createContactShadowTexture();
  const shadowGeo = new THREE.PlaneGeometry(0.42, 0.42);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.55,
  });
  const shadow = new THREE.Mesh(shadowGeo, shadowMat);
  shadow.position.y = 0.014;

  return {
    mesh,
    shadow,
    dispose: () => {
      geo.dispose();
      mat.dispose();
      map.dispose();
      bumpMap.dispose();
      roughnessMap.dispose();
      shadowGeo.dispose();
      shadowMat.dispose();
      shadowTex.dispose();
    },
  };
}

export function createPlayerRig(
  player: PlayerEntity,
  maxAnisotropy: number
): PlayerRig {
  const { attr } = player;
  const baseScale = attr.height / 1.96;

  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const disposables: Array<{ dispose: () => void }> = [];

  const jerseyTex = createJerseyTexture(
    attr.team,
    attr.number,
    attr.name,
    maxAnisotropy
  );
  const shortsTex = createShortsTexture(attr.team, maxAnisotropy);
  disposables.push(jerseyTex, shortsTex);

  const shortsColor = attr.team === 'home' ? 0x1e40af : 0x991b1b;
  const trimColor = attr.team === 'home' ? 0xf59e0b : 0xf1f5f9;
  const sleeveColor = attr.team === 'home' ? 0x0f172a : 0xf8fafc;

  const skinMat = new THREE.MeshStandardMaterial({
    color: attr.skinColor,
    roughness: 0.58,
    metalness: 0.02,
  });
  const jerseyMat = new THREE.MeshStandardMaterial({
    map: jerseyTex,
    roughness: 0.82,
    metalness: 0.03,
  });
  const shortsMat = new THREE.MeshStandardMaterial({
    map: shortsTex,
    roughness: 0.82,
    metalness: 0.03,
  });
  const shortsPlainMat = new THREE.MeshStandardMaterial({
    color: shortsColor,
    roughness: 0.82,
    metalness: 0.03,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: trimColor,
    roughness: 0.3,
    metalness: 0.16,
  });
  const sleeveMat = new THREE.MeshStandardMaterial({
    color: sleeveColor,
    roughness: 0.55,
    metalness: 0.06,
  });
  const sockMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    roughness: 0.86,
  });
  const shoeMat = new THREE.MeshStandardMaterial({
    color: attr.team === 'home' ? 0xf8fafc : 0x18181b,
    roughness: 0.26,
    metalness: 0.16,
  });
  const soleMat = new THREE.MeshStandardMaterial({
    color: trimColor,
    roughness: 0.8,
    metalness: 0.02,
  });
  const hairMat = new THREE.MeshStandardMaterial({
    color: attr.hairColor,
    roughness: 0.88,
  });
  const eyeWhiteMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    roughness: 0.28,
  });
  const irisMat = new THREE.MeshStandardMaterial({
    color: 0x3b2718,
    roughness: 0.25,
  });
  const pupilMat = new THREE.MeshStandardMaterial({
    color: 0x0b0f17,
    roughness: 0.18,
  });
  const lipMat = new THREE.MeshStandardMaterial({
    color: 0x6b3a34,
    roughness: 0.65,
  });
  disposables.push(
    skinMat,
    jerseyMat,
    shortsMat,
    shortsPlainMat,
    trimMat,
    sleeveMat,
    sockMat,
    shoeMat,
    soleMat,
    hairMat,
    eyeWhiteMat,
    irisMat,
    pupilMat,
    lipMat
  );

  // 1. Pelvis / Shorts Waistband (at y = 0.90) — rotate so side stripes sit on ±X
  const shortsGeo = new THREE.CylinderGeometry(0.172, 0.194, 0.22, 18);
  shortsGeo.rotateY(-Math.PI / 2);
  const shorts = new THREE.Mesh(shortsGeo, shortsMat);
  shorts.position.y = 0.9;
  shorts.castShadow = true;
  bodyPivot.add(shorts);
  disposables.push(shortsGeo);

  // 2. Sculpted Athletic Torso (V-taper, chest/lat contour, rounded shoulder shelf)
  const torsoGeo = new THREE.CylinderGeometry(0.214, 0.168, 0.54, 24, 6);
  const tPos = torsoGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < tPos.count; i++) {
    const vx = tPos.getX(i);
    const vy = tPos.getY(i);
    const vz = tPos.getZ(i);
    const ny = THREE.MathUtils.clamp((vy + 0.27) / 0.54, 0, 1); // 0 bottom -> 1 top
    // Broaden chest/shoulders along Z in local space (before rotateY(-PI/2), +X is front +Z)
    const chestBulge = Math.sin(Math.pow(ny, 0.75) * Math.PI) * 0.032;
    const widthCurve = 0.94 + Math.sin(ny * Math.PI * 0.72) * 0.14;
    const shoulderTuck = ny > 0.86 ? 1 - (ny - 0.86) * 0.9 : 1;
    // Before rotateY(-PI/2): local +X becomes world +Z (front chest), local Z becomes world ±X (shoulders width)
    tPos.setX(i, (vx + (vx > 0 ? chestBulge : -chestBulge * 0.5)) * shoulderTuck);
    tPos.setZ(i, vz * widthCurve * shoulderTuck);
  }
  tPos.needsUpdate = true;
  torsoGeo.computeVertexNormals();
  torsoGeo.computeBoundingSphere();
  torsoGeo.rotateY(-Math.PI / 2);
  const torso = new THREE.Mesh(torsoGeo, jerseyMat);
  torso.position.y = 1.29;
  torso.castShadow = true;
  bodyPivot.add(torso);

  // Ribbed Collar & Armhole Trim on Torso
  const collarGeo = new THREE.TorusGeometry(0.095, 0.016, 8, 20);
  collarGeo.rotateX(Math.PI / 2);
  const collar = new THREE.Mesh(collarGeo, trimMat);
  collar.position.set(0, 0.268, 0.01);
  torso.add(collar);

  const armholeGeo = new THREE.TorusGeometry(0.088, 0.012, 8, 16);
  armholeGeo.rotateY(Math.PI / 2);
  const lArmhole = new THREE.Mesh(armholeGeo, trimMat);
  lArmhole.position.set(-0.22, 0.18, 0);
  const rArmhole = new THREE.Mesh(armholeGeo, trimMat);
  rArmhole.position.set(0.22, 0.18, 0);
  torso.add(lArmhole, rArmhole);
  disposables.push(torsoGeo, collarGeo, armholeGeo);

  // 3. Expressive Head Group (neck, sculpted cranium/jaw, ears, eyes, brows, nose, hair)
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.67, 0);
  bodyPivot.add(headGroup);

  const neckGeo = new THREE.CylinderGeometry(0.062, 0.076, 0.13, 12);
  const neck = new THREE.Mesh(neckGeo, skinMat);
  neck.position.y = -0.055;
  headGroup.add(neck);

  const headGeo = new THREE.SphereGeometry(0.122, 18, 16);
  headGeo.scale(0.92, 1.07, 1.0);
  const head = new THREE.Mesh(headGeo, skinMat);
  head.position.y = 0.068;
  head.castShadow = true;
  headGroup.add(head);

  // Subtle jaw/chin definition
  const jawGeo = new THREE.SphereGeometry(0.078, 12, 10);
  jawGeo.scale(0.88, 0.8, 0.95);
  const jaw = new THREE.Mesh(jawGeo, skinMat);
  jaw.position.set(0, 0.012, 0.032);
  headGroup.add(jaw);

  // Ears
  const earGeo = new THREE.SphereGeometry(0.026, 8, 8);
  earGeo.scale(0.48, 1.0, 0.72);
  const lEar = new THREE.Mesh(earGeo, skinMat);
  lEar.position.set(-0.112, 0.064, -0.005);
  const rEar = new THREE.Mesh(earGeo, skinMat);
  rEar.position.set(0.112, 0.064, -0.005);
  headGroup.add(lEar, rEar);

  // Sculpted Nose Bridge & Tip
  const noseGeo = new THREE.CapsuleGeometry(0.012, 0.022, 4, 8);
  const nose = new THREE.Mesh(noseGeo, skinMat);
  nose.position.set(0, 0.056, 0.115);
  nose.rotation.x = -0.34;
  const noseTipGeo = new THREE.SphereGeometry(0.015, 8, 8);
  noseTipGeo.scale(1.15, 0.85, 0.95);
  const noseTip = new THREE.Mesh(noseTipGeo, skinMat);
  noseTip.position.set(0, 0.045, 0.122);
  headGroup.add(nose, noseTip);

  // Tapered Brow Ridges
  const browGeo = new THREE.CapsuleGeometry(0.0055, 0.028, 4, 6);
  browGeo.rotateZ(Math.PI / 2);
  const lBrow = new THREE.Mesh(browGeo, hairMat);
  lBrow.position.set(-0.04, 0.095, 0.111);
  lBrow.rotation.z = -0.1;
  const rBrow = new THREE.Mesh(browGeo, hairMat);
  rBrow.position.set(0.04, 0.095, 0.111);
  rBrow.rotation.z = 0.1;
  headGroup.add(lBrow, rBrow);

  // Expressive Eyes (sclera + iris + pupil)
  const scleraGeo = new THREE.SphereGeometry(0.016, 10, 8);
  scleraGeo.scale(1.15, 0.78, 0.58);
  const irisGeo = new THREE.SphereGeometry(0.011, 8, 8);
  irisGeo.scale(1.0, 1.0, 0.55);
  const pupilGeo = new THREE.SphereGeometry(0.007, 8, 8);
  const lEye = new THREE.Mesh(scleraGeo, eyeWhiteMat);
  lEye.position.set(-0.04, 0.076, 0.111);
  const rEye = new THREE.Mesh(scleraGeo, eyeWhiteMat);
  rEye.position.set(0.04, 0.076, 0.111);
  const lIris = new THREE.Mesh(irisGeo, irisMat);
  lIris.position.set(-0.04, 0.076, 0.116);
  const rIris = new THREE.Mesh(irisGeo, irisMat);
  rIris.position.set(0.04, 0.076, 0.116);
  const lPupil = new THREE.Mesh(pupilGeo, pupilMat);
  lPupil.position.set(-0.04, 0.076, 0.119);
  const rPupil = new THREE.Mesh(pupilGeo, pupilMat);
  rPupil.position.set(0.04, 0.076, 0.119);
  headGroup.add(lEye, rEye, lIris, rIris, lPupil, rPupil);

  // Subtle Mouth Contour
  const mouthGeo = new THREE.CapsuleGeometry(0.0055, 0.026, 4, 6);
  mouthGeo.rotateZ(Math.PI / 2);
  const mouth = new THREE.Mesh(mouthGeo, lipMat);
  mouth.position.set(0, 0.019, 0.108);
  headGroup.add(mouth);

  // Subtle goatee/beard on power forwards & centers for visual character
  if (attr.role === 'PF' || attr.role === 'C') {
    const beardGeo = new THREE.SphereGeometry(0.072, 10, 8, 0, Math.PI * 2, Math.PI * 0.45, Math.PI * 0.55);
    beardGeo.scale(0.86, 0.85, 0.92);
    const beard = new THREE.Mesh(beardGeo, hairMat);
    beard.position.set(0, 0.018, 0.044);
    headGroup.add(beard);
    disposables.push(beardGeo);
  }

  disposables.push(
    neckGeo,
    headGeo,
    jawGeo,
    earGeo,
    noseGeo,
    noseTipGeo,
    browGeo,
    scleraGeo,
    irisGeo,
    pupilGeo,
    mouthGeo
  );

  // Hair / Headband detail
  if (attr.hairStyle === 'afro') {
    const afroGeo = new THREE.SphereGeometry(0.145, 16, 14);
    afroGeo.scale(1.04, 0.96, 1.04);
    const afro = new THREE.Mesh(afroGeo, hairMat);
    afro.position.set(0, 0.122, -0.016);
    const puffGeo = new THREE.SphereGeometry(0.082, 10, 10);
    const lPuff = new THREE.Mesh(puffGeo, hairMat);
    lPuff.position.set(-0.086, 0.125, -0.022);
    const rPuff = new THREE.Mesh(puffGeo, hairMat);
    rPuff.position.set(0.086, 0.125, -0.022);
    const topPuff = new THREE.Mesh(puffGeo, hairMat);
    topPuff.position.set(0, 0.195, -0.012);
    const backPuff = new THREE.Mesh(puffGeo, hairMat);
    backPuff.position.set(0, 0.115, -0.095);
    headGroup.add(afro, lPuff, rPuff, topPuff, backPuff);
    disposables.push(afroGeo, puffGeo);
  } else if (attr.hairStyle === 'fade') {
    const fadeGeo = new THREE.CylinderGeometry(0.114, 0.112, 0.078, 16);
    fadeGeo.scale(0.94, 1.0, 1.02);
    const fade = new THREE.Mesh(fadeGeo, hairMat);
    fade.position.set(0, 0.155, -0.008);
    const baseCapGeo = new THREE.SphereGeometry(
      0.122,
      14,
      10,
      0,
      Math.PI * 2,
      0,
      Math.PI * 0.44
    );
    baseCapGeo.scale(0.93, 1.05, 1.01);
    const baseCap = new THREE.Mesh(baseCapGeo, hairMat);
    baseCap.position.set(0, 0.076, -0.005);
    const sideburnGeo = new THREE.BoxGeometry(0.014, 0.048, 0.026);
    const sbL = new THREE.Mesh(sideburnGeo, hairMat);
    sbL.position.set(-0.108, 0.075, 0.03);
    const sbR = new THREE.Mesh(sideburnGeo, hairMat);
    sbR.position.set(0.108, 0.075, 0.03);
    headGroup.add(fade, baseCap, sbL, sbR);
    disposables.push(fadeGeo, baseCapGeo, sideburnGeo);
  } else if (attr.hairStyle === 'headband') {
    const capGeo = new THREE.SphereGeometry(
      0.125,
      14,
      10,
      0,
      Math.PI * 2,
      0,
      Math.PI * 0.46
    );
    capGeo.scale(0.93, 1.06, 1.01);
    const cap = new THREE.Mesh(capGeo, hairMat);
    cap.position.set(0, 0.08, -0.005);
    headGroup.add(cap);

    const bandGeo = new THREE.CylinderGeometry(0.127, 0.127, 0.044, 18, 1, true);
    bandGeo.scale(0.94, 1.0, 1.02);
    const band = new THREE.Mesh(bandGeo, trimMat);
    band.position.set(0, 0.12, 0);
    const knotGeo = new THREE.SphereGeometry(0.018, 8, 8);
    const knot = new THREE.Mesh(knotGeo, trimMat);
    knot.position.set(0, 0.12, -0.128);
    // Trailing headband tails at back
    const tailGeo = new THREE.BoxGeometry(0.022, 0.085, 0.008);
    const tailL = new THREE.Mesh(tailGeo, trimMat);
    tailL.position.set(-0.02, 0.095, -0.132);
    tailL.rotation.set(0.28, 0, 0.25);
    const tailR = new THREE.Mesh(tailGeo, trimMat);
    tailR.position.set(0.02, 0.095, -0.132);
    tailR.rotation.set(0.28, 0, -0.25);
    headGroup.add(band, knot, tailL, tailR);
    disposables.push(capGeo, bandGeo, knotGeo, tailGeo);
  } else {
    const buzzGeo = new THREE.SphereGeometry(
      0.123,
      14,
      10,
      0,
      Math.PI * 2,
      0,
      Math.PI * 0.44
    );
    buzzGeo.scale(0.93, 1.06, 1.01);
    const buzz = new THREE.Mesh(buzzGeo, hairMat);
    buzz.position.set(0, 0.074, -0.004);
    headGroup.add(buzz);
    disposables.push(buzzGeo);
  }

  // 4. Sculpted Muscular Arms (shoulder cap -> bicep lathe -> elbow cap -> forearm lathe -> wristband -> sculpted hand)
  const hasShooterSleeve =
    attr.role === 'PG' || attr.role === 'SG' || attr.role === 'SF';

  const upperArmPts = [
    new THREE.Vector2(0.056, 0),
    new THREE.Vector2(0.06, -0.07),
    new THREE.Vector2(0.058, -0.15),
    new THREE.Vector2(0.049, -0.24),
    new THREE.Vector2(0.044, -0.28),
  ];
  const forearmPts = [
    new THREE.Vector2(0.044, 0),
    new THREE.Vector2(0.048, -0.06),
    new THREE.Vector2(0.042, -0.15),
    new THREE.Vector2(0.032, -0.25),
    new THREE.Vector2(0.029, -0.27),
  ];

  const makeArm = (side: -1 | 1) => {
    const useSleeve = hasShooterSleeve && side === 1;
    const armMat = useSleeve ? sleeveMat : skinMat;

    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.235, 1.49, 0);
    bodyPivot.add(shoulder);

    const deltGeo = new THREE.SphereGeometry(0.064, 12, 10);
    const delt = new THREE.Mesh(deltGeo, useSleeve ? sleeveMat : skinMat);
    delt.castShadow = true;
    shoulder.add(delt);

    const upperGeo = new THREE.LatheGeometry(upperArmPts, 12);
    const upper = new THREE.Mesh(upperGeo, armMat);
    upper.castShadow = true;
    shoulder.add(upper);

    const elbow = new THREE.Group();
    elbow.position.set(0, -0.28, 0);
    shoulder.add(elbow);

    const elbCapGeo = new THREE.SphereGeometry(0.044, 10, 10);
    const elbCap = new THREE.Mesh(elbCapGeo, armMat);
    elbow.add(elbCap);

    const foreGeo = new THREE.LatheGeometry(forearmPts, 12);
    const fore = new THREE.Mesh(foreGeo, armMat);
    fore.castShadow = true;
    elbow.add(fore);

    const wrist = new THREE.Group();
    wrist.position.set(0, -0.27, 0);
    elbow.add(wrist);

    // Wrist sweatband
    const bandGeo = new THREE.CylinderGeometry(0.036, 0.035, 0.046, 12);
    const wBand = new THREE.Mesh(bandGeo, trimMat);
    wBand.position.y = 0.022;
    wrist.add(wBand);

    // Sculpted palm + curled 4-finger mitt + thumb
    const palmGeo = new THREE.SphereGeometry(0.041, 10, 10);
    palmGeo.scale(0.86, 1.06, 0.56);
    const palm = new THREE.Mesh(palmGeo, skinMat);
    palm.position.set(0, -0.032, 0.006);
    wrist.add(palm);

    const fingersGeo = new THREE.BoxGeometry(0.056, 0.048, 0.026);
    const fingers = new THREE.Mesh(fingersGeo, skinMat);
    fingers.position.set(0, -0.072, 0.015);
    fingers.rotation.x = 0.28;
    wrist.add(fingers);

    const thumbGeo = new THREE.CapsuleGeometry(0.011, 0.026, 4, 6);
    const thumb = new THREE.Mesh(thumbGeo, skinMat);
    thumb.position.set(-side * 0.034, -0.024, 0.018);
    thumb.rotation.z = side * 0.52;
    wrist.add(thumb);

    disposables.push(
      deltGeo,
      upperGeo,
      elbCapGeo,
      foreGeo,
      bandGeo,
      palmGeo,
      fingersGeo,
      thumbGeo
    );
    return { shoulder, elbow, wrist };
  };

  const leftArm = makeArm(-1);
  const rightArm = makeArm(1);

  // 5. Sculpted Athletic Legs, Shorts Leg Cuffs, Crew Socks & High-Top Sneakers
  const hasKneeSleeve = attr.role === 'SF' || attr.role === 'PF' || attr.role === 'C';

  const thighPts = [
    new THREE.Vector2(0.088, 0),
    new THREE.Vector2(0.084, -0.14),
    new THREE.Vector2(0.072, -0.28),
    new THREE.Vector2(0.058, -0.38),
  ];
  const shinPts = [
    new THREE.Vector2(0.056, 0),
    new THREE.Vector2(0.062, -0.09),
    new THREE.Vector2(0.056, -0.18),
    new THREE.Vector2(0.043, -0.29),
    new THREE.Vector2(0.039, -0.36),
  ];

  const makeLeg = (side: -1 | 1) => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.105, 0.82, 0);
    bodyPivot.add(hip);

    // Articulated shorts leg sleeve that moves dynamically with thigh!
    const sleeveGeo = new THREE.CylinderGeometry(0.102, 0.122, 0.24, 14);
    sleeveGeo.translate(0, -0.08, 0);
    const shortsLeg = new THREE.Mesh(sleeveGeo, shortsPlainMat);
    shortsLeg.castShadow = true;
    hip.add(shortsLeg);

    const legHemGeo = new THREE.CylinderGeometry(0.123, 0.124, 0.022, 14);
    legHemGeo.translate(0, -0.195, 0);
    const legHem = new THREE.Mesh(legHemGeo, trimMat);
    hip.add(legHem);

    const thighGeo = new THREE.LatheGeometry(thighPts, 12);
    const thigh = new THREE.Mesh(thighGeo, skinMat);
    thigh.castShadow = true;
    hip.add(thigh);

    const knee = new THREE.Group();
    knee.position.set(0, -0.38, 0);
    hip.add(knee);

    const kneeCapGeo = new THREE.SphereGeometry(0.056, 10, 10);
    const kneeCap = new THREE.Mesh(
      kneeCapGeo,
      hasKneeSleeve ? sleeveMat : skinMat
    );
    knee.add(kneeCap);

    if (hasKneeSleeve) {
      const padGeo = new THREE.CylinderGeometry(0.06, 0.058, 0.11, 12);
      const pad = new THREE.Mesh(padGeo, sleeveMat);
      knee.add(pad);
      disposables.push(padGeo);
    }

    const shinGeo = new THREE.LatheGeometry(shinPts, 12);
    const shin = new THREE.Mesh(shinGeo, skinMat);
    shin.castShadow = true;
    knee.add(shin);

    // Crew Basketball Sock + top stripe
    const sockGeo = new THREE.CylinderGeometry(0.047, 0.041, 0.13, 12);
    const sock = new THREE.Mesh(sockGeo, sockMat);
    sock.position.y = -0.295;
    knee.add(sock);

    const sockBandGeo = new THREE.CylinderGeometry(0.048, 0.048, 0.02, 12);
    const sockBand = new THREE.Mesh(sockBandGeo, trimMat);
    sockBand.position.y = -0.238;
    knee.add(sockBand);

    const ankle = new THREE.Group();
    ankle.position.set(0, -0.36, 0);
    knee.add(ankle);

    // Sculpted Pro High-Top Basketball Sneaker
    const collarGeo = new THREE.CylinderGeometry(0.05, 0.056, 0.068, 12);
    const shoeCollar = new THREE.Mesh(collarGeo, shoeMat);
    shoeCollar.position.set(0, -0.008, -0.008);
    shoeCollar.castShadow = true;
    ankle.add(shoeCollar);

    const heelGeo = new THREE.BoxGeometry(0.098, 0.055, 0.035);
    const heelCounter = new THREE.Mesh(heelGeo, trimMat);
    heelCounter.position.set(0, -0.032, -0.045);
    ankle.add(heelCounter);

    const tongueGeo = new THREE.BoxGeometry(0.058, 0.054, 0.024);
    const tongue = new THREE.Mesh(tongueGeo, trimMat);
    tongue.position.set(0, 0.016, 0.042);
    tongue.rotation.x = -0.32;
    ankle.add(tongue);

    const vampGeo = new THREE.BoxGeometry(0.104, 0.062, 0.135);
    const vamp = new THREE.Mesh(vampGeo, shoeMat);
    vamp.position.set(0, -0.036, 0.024);
    vamp.castShadow = true;
    ankle.add(vamp);

    const stripeGeo = new THREE.BoxGeometry(0.108, 0.016, 0.1);
    const stripe = new THREE.Mesh(stripeGeo, trimMat);
    stripe.position.set(0, -0.034, 0.024);
    stripe.rotation.x = -0.14;
    ankle.add(stripe);

    const toeGeo = new THREE.SphereGeometry(0.052, 12, 10);
    toeGeo.scale(1.0, 0.62, 1.35);
    const toe = new THREE.Mesh(toeGeo, shoeMat);
    toe.position.set(0, -0.042, 0.098);
    toe.castShadow = true;
    ankle.add(toe);

    const soleGeo = new THREE.BoxGeometry(0.112, 0.024, 0.195);
    const sole = new THREE.Mesh(soleGeo, soleMat);
    sole.position.set(0, -0.068, 0.042);
    ankle.add(sole);

    const toeSoleGeo = new THREE.CylinderGeometry(0.054, 0.056, 0.024, 12);
    const toeSole = new THREE.Mesh(toeSoleGeo, soleMat);
    toeSole.position.set(0, -0.068, 0.125);
    ankle.add(toeSole);

    disposables.push(
      sleeveGeo,
      legHemGeo,
      thighGeo,
      kneeCapGeo,
      shinGeo,
      sockGeo,
      sockBandGeo,
      collarGeo,
      heelGeo,
      tongueGeo,
      vampGeo,
      stripeGeo,
      toeGeo,
      soleGeo,
      toeSoleGeo
    );
    return { hip, knee, ankle };
  };

  const leftLeg = makeLeg(-1);
  const rightLeg = makeLeg(1);

  bodyPivot.scale.setScalar(baseScale);

  // Contact shadow at y = 0.012
  const shadowTex = createContactShadowTexture();
  const shadowGeo = new THREE.PlaneGeometry(0.95, 0.95);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.45,
  });
  const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
  contactShadow.position.y = 0.012;
  root.add(contactShadow);
  disposables.push(shadowTex, shadowGeo, shadowMat);

  // Active controlled player floor ring
  const ringGeo = new THREE.RingGeometry(0.44, 0.56, 32);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xf59e0b,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
  });
  const controlRing = new THREE.Mesh(ringGeo, ringMat);
  controlRing.position.y = 0.018;
  controlRing.visible = false;
  root.add(controlRing);

  // Pass target indicator ring
  const tRingGeo = new THREE.RingGeometry(0.38, 0.46, 24);
  tRingGeo.rotateX(-Math.PI / 2);
  const tRingMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  });
  const targetRing = new THREE.Mesh(tRingGeo, tRingMat);
  targetRing.position.y = 0.016;
  targetRing.visible = false;
  root.add(targetRing);

  disposables.push(ringGeo, ringMat, tRingGeo, tRingMat);

  return {
    root,
    bodyPivot,
    torso,
    headGroup,
    leftShoulder: leftArm.shoulder,
    leftElbow: leftArm.elbow,
    leftWrist: leftArm.wrist,
    rightShoulder: rightArm.shoulder,
    rightElbow: rightArm.elbow,
    rightWrist: rightArm.wrist,
    leftHip: leftLeg.hip,
    leftKnee: leftLeg.knee,
    leftAnkle: leftLeg.ankle,
    rightHip: rightLeg.hip,
    rightKnee: rightLeg.knee,
    rightAnkle: rightLeg.ankle,
    controlRing,
    targetRing,
    contactShadow,
    baseScale,
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}

const smoothstep01 = (x: number): number => {
  const c = THREE.MathUtils.clamp(x, 0, 1);
  return c * c * (3 - 2 * c);
};

export function animatePlayerRig(
  rig: PlayerRig,
  p: PlayerEntity,
  isControlled: boolean,
  isPassTarget: boolean,
  elapsed: number,
  dt: number,
  hideSelfForFirstPerson = false
): void {
  rig.root.position.set(p.pos.x, 0, p.pos.z);

  rig.headGroup.visible = !hideSelfForFirstPerson;
  rig.torso.visible = !hideSelfForFirstPerson;

  // Shrink contact shadow subtly when jumping
  const shadowScale = Math.max(0.5, 1 - p.jumpY * 0.4);
  rig.contactShadow.scale.setScalar(shadowScale);

  rig.controlRing.visible = isControlled && !hideSelfForFirstPerson;
  if (rig.controlRing.visible) {
    const isOnFire = p.streak >= 3;
    rig.controlRing.rotation.y = elapsed * (isOnFire ? 3.2 : 1.8);
    const ringPulse = isOnFire
      ? 1.08 + Math.sin(elapsed * 8.5) * 0.08
      : p.hasBall
        ? 1 + Math.sin(elapsed * 5.2) * 0.055
        : 1;
    rig.controlRing.scale.setScalar(ringPulse);
    (rig.controlRing.material as THREE.MeshBasicMaterial).color.setHex(
      isOnFire ? 0xff5e00 : p.hasBall ? 0xf59e0b : 0x38bdf8
    );
  }
  rig.targetRing.visible = !isControlled && isPassTarget;
  if (rig.targetRing.visible) {
    rig.targetRing.scale.setScalar(1 + Math.sin(elapsed * 6.5) * 0.06);
  }

  const speed = Math.hypot(p.vel.x, p.vel.z);
  const isMoving = speed > 0.35;
  const strideFreq = 6.4 + speed * 0.92;
  const strideAmp = Math.min(0.88, speed * 0.13);

  // Target joint angles
  let lHipX = 0;
  let rHipX = 0;
  let lHipZ = 0;
  let rHipZ = 0;
  let lKneeX = 0;
  let rKneeX = 0;
  let lAnkX = 0;
  let rAnkX = 0;
  let lAnkZ = 0;
  let rAnkZ = 0;
  let lShX = 0;
  let rShX = 0;
  let lShZ = -0.14;
  let rShZ = 0.14;
  let lShY = 0;
  let rShY = 0;
  let lElbX = -0.25;
  let rElbX = -0.25;
  let lWristX = 0;
  let rWristX = 0;
  let lWristZ = 0;
  let rWristZ = 0;
  let bodyLeanX = 0;
  let bodyLeanZ = 0;
  let bodyYawOffset = 0;
  let torsoTwistY = 0;
  let headPitch = 0;
  let headYaw = 0;
  let pivotOffsetY = 0;
  let squashY = 1.0;
  let jointDamp = 16;

  const inDribbleMove =
    p.hasBall &&
    p.dribbleMove !== 'none' &&
    p.dribbleMoveTimer > 0 &&
    p.dribbleMoveDuration > 0 &&
    !p.isChargingShot &&
    p.action !== 'shooting' &&
    p.action !== 'fadeaway' &&
    p.action !== 'pumpfake' &&
    p.action !== 'dunking' &&
    p.action !== 'layup';

  if (p.fallTimer > 0 && !p.hasBall && p.jumpY <= 0.02) {
    // Ankle-breaker knockdown! Slip backward onto backside, stay sprawled ~1.5s, then scramble up
    jointDamp = 22;
    const FALL_TOTAL = 1.75;
    const t = THREE.MathUtils.clamp(1 - p.fallTimer / FALL_TOTAL, 0, 1);
    let down = 1;
    if (t < 0.1) {
      down = smoothstep01(t / 0.1);
    } else if (t > 0.94) {
      down = 1 - smoothstep01((t - 0.94) / 0.06);
    }
    const kick = t < 0.28 ? Math.sin((t / 0.28) * Math.PI) : 0;
    const scramble = t > 0.86 ? Math.sin(((t - 0.86) / 0.14) * Math.PI) : 0;
    const sideSign = p.attr.number % 2 === 0 ? 1 : -1;

    pivotOffsetY = -0.15 * down;
    bodyLeanX = -1.24 * down + scramble * 0.35;
    bodyLeanZ = sideSign * 0.14 * down;
    bodyYawOffset = sideSign * 0.36 * down;
    torsoTwistY = -sideSign * 0.24 * down;
    headPitch = 0.52 * down;
    headYaw = -sideSign * 0.18 * down;

    // Legs splay forward in front of seated hips instead of flying straight behind
    lHipX = 0.78 * down - kick * 0.25;
    rHipX = 0.62 * down + scramble * 0.22;
    lHipZ = -0.22 * down;
    rHipZ = 0.22 * down;
    lKneeX = 0.92 * down + kick * 0.18 + scramble * 0.35;
    rKneeX = 0.72 * down + scramble * 0.45;
    lAnkX = 0.25 * down;
    rAnkX = 0.22 * down;

    // Arms catch the floor behind, then push back up on scramble
    lShX = 0.58 * down - kick * 1.15 - scramble * 0.95;
    rShX = 0.54 * down - kick * 0.95 - scramble * 0.85;
    lShZ = -0.78 * down;
    rShZ = 0.78 * down;
    lElbX = -0.32 - kick * 0.35;
    rElbX = -0.35 - kick * 0.35;
  } else if (p.stunTimer > 0 && !p.hasBall && p.jumpY <= 0.02) {
    // Off-balance stumble & arm windmill recovery
    jointDamp = 20;
    const wobble = Math.sin(elapsed * 18 + p.attr.number);
    const stagger = Math.min(1, p.stunTimer * 2.1);
    bodyLeanX = -0.22 * stagger;
    bodyLeanZ = wobble * 0.22 * stagger;
    bodyYawOffset = wobble * 0.28 * stagger;
    torsoTwistY = -wobble * 0.26 * stagger;
    headPitch = -0.18 * stagger;
    pivotOffsetY = -0.1 * stagger;
    lHipX = -0.44 + wobble * 0.24;
    rHipX = -0.34 - wobble * 0.24;
    lHipZ = -0.14 * stagger;
    rHipZ = 0.14 * stagger;
    lKneeX = 0.72;
    rKneeX = 0.58;
    lAnkX = -0.24;
    rAnkX = -0.2;
    lShX = -1.32 + wobble * 0.78;
    rShX = -1.32 - wobble * 0.78;
    lShZ = -0.76;
    rShZ = 0.76;
    lElbX = -0.42;
    rElbX = -0.42;
  } else if (p.action === 'pumpfake') {
    // Crisp triple-threat shot fake: coil into hips, snap ball up to eyebrow pocket
    jointDamp = 28;
    const t = THREE.MathUtils.clamp(1 - p.actionTimer / 0.38, 0, 1);
    const fakeBell = Math.sin(t * Math.PI);
    pivotOffsetY = -0.11 * (1 - fakeBell * 0.55);
    squashY = 1 - 0.045 * (1 - fakeBell);
    bodyLeanX = 0.12 - 0.16 * fakeBell;
    torsoTwistY = -0.1 * fakeBell;
    headPitch = -0.22;
    lHipX = -0.48 + fakeBell * 0.12;
    rHipX = -0.42 + fakeBell * 0.12;
    lHipZ = -0.07;
    rHipZ = 0.07;
    lKneeX = 0.84 - fakeBell * 0.18;
    rKneeX = 0.78 - fakeBell * 0.18;
    lAnkX = -0.32;
    rAnkX = -0.32;
    rShX = THREE.MathUtils.lerp(-1.12, -2.36, fakeBell);
    rElbX = THREE.MathUtils.lerp(-1.28, -0.96, fakeBell);
    rWristX = -0.36 * fakeBell;
    lShX = THREE.MathUtils.lerp(-1.02, -2.12, fakeBell);
    lElbX = -1.02;
    lShZ = -0.14;
    rShZ = 0.08;
  } else if (p.action === 'shooting' || p.action === 'fadeaway' || p.isChargingShot) {
    // Jump shot / Fadeaway gather -> airborne alignment -> goose-neck snap + guide-hand release
    jointDamp = 24;
    const isFade = p.action === 'fadeaway';
    if (p.isChargingShot) {
      const charge = THREE.MathUtils.clamp(p.shotCharge, 0, 1);
      const dip = Math.sin(Math.min(1, charge * 1.35) * Math.PI);
      const lift = smoothstep01(charge * 1.32);
      pivotOffsetY = -0.12 * dip;
      squashY = 1 - 0.05 * dip;
      bodyLeanX = 0.09 * dip - 0.04;
      torsoTwistY = -0.14 * lift; // align shooting shoulder slightly toward hoop
      headPitch = -0.18;
      lHipX = -0.5 * dip - 0.14;
      rHipX = -0.46 * dip - 0.14;
      lHipZ = -0.06;
      rHipZ = 0.06;
      lKneeX = 0.92 * dip + 0.22;
      rKneeX = 0.88 * dip + 0.22;
      lAnkX = -0.42 * dip;
      rAnkX = -0.42 * dip;

      rShX = THREE.MathUtils.lerp(-1.12, -2.58, lift);
      rElbX = THREE.MathUtils.lerp(-1.38, -1.04, lift);
      rWristX = -0.46 * lift;
      lShX = THREE.MathUtils.lerp(-1.02, -2.3, lift);
      lElbX = -1.02;
      lShZ = -0.12;
      rShZ = 0.05;
    } else {
      const releaseT = THREE.MathUtils.clamp(1 - p.actionTimer / 0.48, 0, 1);
      const snap = smoothstep01(releaseT * 3.2);
      squashY = 1 + 0.045 * (1 - releaseT);
      bodyLeanX = isFade ? -0.3 : -0.08;
      torsoTwistY = -0.16;
      headPitch = -0.24;
      lHipX = isFade ? -0.1 : -0.14;
      rHipX = isFade ? -0.64 : -0.26;
      lKneeX = 0.22;
      rKneeX = isFade ? 0.56 : 0.34;
      lAnkX = 0.38;
      rAnkX = 0.44;
      rShX = isFade ? -2.98 : -2.88;
      rElbX = THREE.MathUtils.lerp(-0.96, -0.06, snap);
      rWristX = THREE.MathUtils.lerp(-0.36, 0.98, snap);
      // Guide hand separates subtly on release
      lShX = isFade ? -2.42 : -2.32;
      lElbX = THREE.MathUtils.lerp(-0.85, -0.46, snap);
      lWristX = -0.15 * snap;
      lShZ = -0.16 - 0.1 * snap;
      rShZ = 0.04;
    }
  } else if (p.action === 'dunking') {
    jointDamp = 28;
    const isApproaching = p.rimFinishType === 'dunk' && p.rimFinishDuration > 0;
    const rawT = isApproaching
      ? THREE.MathUtils.clamp(1 - p.rimFinishTimer / p.rimFinishDuration, 0, 1)
      : 1.0;
    const t = smoothstep01(rawT);
    const hangT = !isApproaching
      ? smoothstep01(1 - p.actionTimer / 0.38)
      : 0;

    headPitch = -0.22;
    squashY = isApproaching ? 1.05 : 1.0;

    if (p.rimFinishVariant === 'windmill') {
      const orbit = -0.45 + rawT * Math.PI * 1.95;
      rShX = -0.8 - orbit;
      rElbX = -0.16;
      rWristX = isApproaching ? -0.35 : 0.82;
      rShZ = 0.24;
      lShX = -1.65 - Math.sin(rawT * Math.PI) * 0.52;
      lElbX = -0.55;
      lShZ = -0.45;
      bodyLeanX = THREE.MathUtils.lerp(-0.15, 0.32, t);
      torsoTwistY = Math.sin(rawT * Math.PI) * 0.44;
      lHipX = -0.78;
      lKneeX = 1.15;
      rHipX = 0.28 + hangT * 0.25;
      rKneeX = 0.65;
      lAnkX = 0.45;
      rAnkX = 0.45;
    } else if (p.rimFinishVariant === 'twoHand') {
      const cock = Math.sin(Math.min(1, rawT * 1.3) * Math.PI * 0.5);
      const slam = rawT > 0.62 ? smoothstep01((rawT - 0.62) / 0.38) : 0;
      const armAng = isApproaching
        ? THREE.MathUtils.lerp(-3.38, -2.35, slam)
        : THREE.MathUtils.lerp(-2.35, -1.85, hangT);
      bodyLeanX = isApproaching
        ? THREE.MathUtils.lerp(-0.26 * cock, 0.32, slam)
        : 0.24 * (1 - hangT);
      lShX = armAng;
      rShX = armAng;
      lElbX = THREE.MathUtils.lerp(-0.85, -0.12, slam);
      rElbX = THREE.MathUtils.lerp(-0.85, -0.12, slam);
      lWristX = isApproaching ? -0.3 : 0.78;
      rWristX = isApproaching ? -0.3 : 0.78;
      lShZ = -0.08;
      rShZ = 0.08;
      lHipX = isApproaching ? -0.68 : 0.35;
      rHipX = isApproaching ? -0.62 : 0.35;
      lKneeX = isApproaching ? 1.18 : 0.55;
      rKneeX = isApproaching ? 1.12 : 0.55;
      lAnkX = 0.48;
      rAnkX = 0.48;
    } else {
      const cockPhase = smoothstep01(rawT * 1.45);
      const slamPhase = rawT > 0.58 ? smoothstep01((rawT - 0.58) / 0.42) : 0;
      bodyLeanX = isApproaching
        ? THREE.MathUtils.lerp(-0.24 * cockPhase, 0.36, slamPhase)
        : 0.28 * (1 - hangT * 0.7);
      torsoTwistY = isApproaching
        ? THREE.MathUtils.lerp(-0.36, 0.28, slamPhase)
        : 0.15;
      rShX = isApproaching
        ? THREE.MathUtils.lerp(-3.48, -2.05, slamPhase)
        : THREE.MathUtils.lerp(-2.05, -1.65, hangT);
      rElbX = isApproaching
        ? THREE.MathUtils.lerp(-0.72, -0.1, slamPhase)
        : -0.25;
      rWristX = isApproaching ? -0.4 : 0.86;
      rShZ = 0.12;
      lShX = -1.65;
      lShZ = -0.58;
      lElbX = -0.65;
      lHipX = -0.72;
      lKneeX = 1.05;
      rHipX = isApproaching ? 0.35 : 0.48;
      rKneeX = 0.58;
      lAnkX = 0.48;
      rAnkX = 0.48;
    }
  } else if (p.action === 'layup') {
    jointDamp = 25;
    const isApproaching = p.rimFinishType === 'layup' && p.rimFinishDuration > 0;
    const rawT = isApproaching
      ? THREE.MathUtils.clamp(1 - p.rimFinishTimer / p.rimFinishDuration, 0, 1)
      : 1.0;
    const t = smoothstep01(rawT);

    headPitch = -0.22;
    lHipX = -0.84;
    lKneeX = 1.2;
    rHipX = 0.36;
    rKneeX = 0.42;
    lAnkX = 0.44;
    rAnkX = 0.44;

    if (p.rimFinishVariant === 'reverse') {
      bodyYawOffset = THREE.MathUtils.lerp(0, Math.PI * 0.88, t);
      bodyLeanX = 0.16;
      torsoTwistY = 0.34 * Math.sin(rawT * Math.PI);
      rShX = THREE.MathUtils.lerp(-1.2, -2.78, t);
      rElbX = -0.2;
      rWristX = -0.8;
      lShX = -1.25;
      lElbX = -0.7;
    } else if (p.rimFinishVariant === 'scoop') {
      bodyLeanX = 0.18;
      bodyLeanZ = -0.18 * Math.sin(rawT * Math.PI);
      torsoTwistY = -0.26;
      rShX = THREE.MathUtils.lerp(-0.65, -2.2, t);
      rShZ = 0.34;
      rElbX = -0.26;
      rWristX = -0.84;
      lShX = -1.1;
      lShZ = -0.42;
      lElbX = -0.75;
    } else {
      bodyLeanX = 0.14;
      rShX = THREE.MathUtils.lerp(-1.55, -2.9, t);
      rElbX = -0.12;
      rWristX = THREE.MathUtils.lerp(0.2, -0.82, t);
      lShX = -1.15;
      lShZ = -0.32;
      lElbX = -0.68;
    }
  } else if (p.action === 'jumping') {
    // Explosive vertical contest / rebound reach
    jointDamp = 22;
    headPitch = -0.22;
    lShX = -2.92;
    rShX = -2.92;
    lShZ = -0.22;
    rShZ = 0.22;
    lElbX = -0.12;
    rElbX = -0.12;
    lWristX = -0.25;
    rWristX = -0.25;
    lHipX = -0.26;
    rHipX = -0.26;
    lKneeX = 0.48;
    rKneeX = 0.48;
    lAnkX = 0.42;
    rAnkX = 0.42;
  } else if (p.action === 'passing') {
    // Snappy whip/chest pass follow-through
    jointDamp = 28;
    const t = THREE.MathUtils.clamp(1 - p.actionTimer / 0.25, 0, 1);
    const snap = Math.sin(Math.min(1, t * 1.45) * Math.PI * 0.5);
    bodyLeanX = 0.18 * snap;
    torsoTwistY = -0.34 * snap;
    rShX = -1.56 * snap;
    rElbX = THREE.MathUtils.lerp(-1.1, -0.06, snap);
    rWristX = 0.72 * snap;
    rWristZ = -0.22 * snap;
    rShZ = 0.22;
    lShX = -1.26 * snap;
    lElbX = -0.35;
    lWristX = 0.38 * snap;
    lHipX = -0.34;
    rHipX = 0.18;
    lKneeX = 0.46;
    rKneeX = 0.25;
    lAnkX = -0.18;
  } else if (p.action === 'stealing') {
    // Bell-curved athletic steal lunge & ball poke
    jointDamp = 26;
    const t = THREE.MathUtils.clamp(1 - p.actionTimer / 0.26, 0, 1);
    const lunge = Math.sin(t * Math.PI);
    bodyLeanX = 0.34 * lunge;
    bodyYawOffset = -0.3 * lunge;
    torsoTwistY = -0.28 * lunge;
    pivotOffsetY = -0.1 * lunge;
    lHipX = -0.58 * lunge;
    rHipX = 0.38 * lunge;
    lHipZ = -0.12 * lunge;
    rHipZ = 0.12 * lunge;
    lKneeX = 0.85 * lunge;
    rKneeX = 0.42 * lunge;
    lAnkX = -0.28 * lunge;
    rShX = -1.78 * lunge;
    rShZ = -0.14 * lunge;
    rElbX = -0.12;
    rWristX = 0.52 * lunge;
    lShX = 0.34 * lunge;
    lShZ = -0.52;
    lElbX = -0.65;
  } else if (p.action === 'defending') {
    // Wide-base basketball defensive slide with lateral weight shift & active contest/dig hands
    jointDamp = 20;
    const cycle = isMoving ? Math.sin(elapsed * 9.5 + p.attr.number) : 0;
    const handSweep = Math.sin(elapsed * 4.8 + p.attr.number);
    bodyLeanX = 0.22;
    bodyLeanZ = cycle * 0.08;
    torsoTwistY = handSweep * 0.14;
    pivotOffsetY = -0.12 - Math.abs(cycle) * 0.02;

    lHipX = -0.44 + cycle * 0.14;
    rHipX = -0.44 - cycle * 0.14;
    lHipZ = -0.2 - Math.max(0, cycle) * 0.08;
    rHipZ = 0.2 + Math.max(0, -cycle) * 0.08;
    lKneeX = 0.84;
    rKneeX = 0.84;
    lAnkX = -0.36;
    rAnkX = -0.36;
    lAnkZ = 0.16;
    rAnkZ = -0.16;

    // One hand mirroring high (shot contest), one hand active low (passing lane / dribble dig)
    const mirrorRightHigh = p.attr.number % 2 === 0;
    if (mirrorRightHigh) {
      rShX = -1.45 + handSweep * 0.18;
      lShX = -0.82 - handSweep * 0.16;
    } else {
      lShX = -1.45 + handSweep * 0.18;
      rShX = -0.82 - handSweep * 0.16;
    }
    lShZ = -0.78;
    rShZ = 0.78;
    lElbX = -0.62;
    rElbX = -0.62;
    lWristX = -0.22;
    rWristX = -0.22;
  } else if (inDribbleMove) {
    // Signature dribble move kinematics with grounded knees & crisp shoulder/wrist action
    jointDamp = 26;
    const t = THREE.MathUtils.clamp(
      1 - p.dribbleMoveTimer / p.dribbleMoveDuration,
      0,
      1
    );
    const bell = Math.sin(t * Math.PI);
    const from = p.dribbleFromHand;
    const to = p.dribbleHand;
    const firstHalf = Math.sin(Math.min(1, t * 2) * Math.PI);
    const secondHalf =
      t > 0.35 ? Math.sin(Math.min(1, (t - 0.35) / 0.65) * Math.PI) : 0;

    pivotOffsetY = -0.12 * bell;
    squashY = 1 - 0.04 * bell;
    headYaw = -to * bell * 0.2;

    if (p.dribbleMove === 'spin') {
      const spinDir = to;
      bodyYawOffset = spinDir * t * Math.PI * 2;
      bodyLeanX = 0.24;
      bodyLeanZ = -spinDir * bell * 0.14;
      torsoTwistY = spinDir * bell * 0.28;
      pivotOffsetY = -0.11 * bell;
      lHipX = -0.48 * bell;
      rHipX = 0.32 * bell;
      lKneeX = 0.68 * bell + 0.18;
      rKneeX = 0.56 * bell + 0.18;

      if (to === 1) {
        rShX = -0.68 - bell * 0.25;
        rShZ = 0.28 + bell * 0.24;
        rElbX = -1.08;
        lShX = -0.82;
        lShZ = -0.52;
        lElbX = -0.95;
      } else {
        lShX = -0.68 - bell * 0.25;
        lShZ = -0.28 - bell * 0.24;
        lElbX = -1.08;
        rShX = -0.82;
        rShZ = 0.52;
        rElbX = -0.95;
      }
    } else if (p.dribbleMove === 'stepback') {
      const gather = smoothstep01((t - 0.52) / 0.48);
      pivotOffsetY = -0.09 * (1 - bell) - 0.09 * gather;
      bodyLeanX = THREE.MathUtils.lerp(0.16, -0.14, bell);
      bodyLeanZ = -to * bell * 0.12;
      headPitch = -0.16 * gather;
      lHipX = -0.56 * bell - 0.18;
      rHipX = 0.26 * bell - 0.22;
      lHipZ = -0.08;
      rHipZ = 0.08;
      lKneeX = 0.72 * bell + 0.28;
      rKneeX = 0.48 * bell + 0.32;
      lAnkX = -0.24 * gather;
      rAnkX = -0.24 * gather;

      rShX = THREE.MathUtils.lerp(-0.82, -1.94, gather);
      rElbX = -1.05;
      rShZ = 0.2;
      lShX = THREE.MathUtils.lerp(-0.62, -1.8, gather);
      lElbX = -0.98;
      lShZ = -0.2;
    } else if (p.dribbleMove === 'eurostep') {
      const sway = Math.sin(t * Math.PI * 2) * to;
      bodyLeanX = 0.18;
      bodyLeanZ = sway * 0.26;
      bodyYawOffset = sway * 0.24;
      torsoTwistY = -sway * 0.22;
      pivotOffsetY = -0.08 * Math.abs(Math.sin(t * Math.PI * 2));
      lHipX = -0.62 * Math.max(0, sway) - 0.2;
      rHipX = -0.62 * Math.max(0, -sway) - 0.2;
      lHipZ = -0.16 * Math.abs(sway);
      rHipZ = 0.16 * Math.abs(sway);
      lKneeX = 0.85 * Math.max(0, sway) + 0.22;
      rKneeX = 0.85 * Math.max(0, -sway) + 0.22;

      rShX = -1.85 - bell * 0.35;
      lShX = -1.75 - bell * 0.35;
      rShZ = 0.22 + sway * 0.32;
      lShZ = -0.22 + sway * 0.32;
      rElbX = -0.95;
      lElbX = -0.95;
    } else if (p.dribbleMove === 'hesi') {
      pivotOffsetY = 0.05 * bell - 0.04;
      bodyLeanX = 0.12 - bell * 0.14;
      bodyLeanZ = to * Math.sin(t * Math.PI * 2) * 0.18;
      headYaw = -to * bell * 0.32;
      headPitch = -0.18 * bell;
      lHipX = -0.28;
      rHipX = -0.28;
      lKneeX = 0.45 * (1 - bell * 0.4);
      rKneeX = 0.45 * (1 - bell * 0.4);

      if (to === 1) {
        rShX = -0.95 - bell * 0.35;
        rShZ = 0.35 - Math.sin(t * Math.PI) * 0.45;
        rElbX = -0.82;
        rWristX = -0.32 * bell;
        lShX = -0.62;
        lShZ = -0.34;
        lElbX = -1.05;
      } else {
        lShX = -0.95 - bell * 0.35;
        lShZ = -0.35 + Math.sin(t * Math.PI) * 0.45;
        lElbX = -0.82;
        lWristX = -0.32 * bell;
        rShX = -0.62;
        rShZ = 0.34;
        rElbX = -1.05;
      }
    } else if (p.dribbleMove === 'tween') {
      bodyLeanX = 0.28 + bell * 0.18;
      bodyLeanZ = -to * bell * 0.17;
      bodyYawOffset = -to * bell * 0.26;
      torsoTwistY = -to * bell * 0.22;

      if (from === 1) {
        lHipX = -0.74 * bell;
        lKneeX = 0.98 * bell + 0.14;
        rHipX = 0.5 * bell;
        rKneeX = 0.45 * bell + 0.12;

        rShX = -0.75 - firstHalf * 0.28;
        rShZ = -0.18 * firstHalf + 0.16 * (1 - firstHalf);
        rElbX = -0.58 - firstHalf * 0.22;
        rWristX = 0.45 * firstHalf;

        lShX = -0.55 - secondHalf * 0.38;
        lShZ = -0.28 - secondHalf * 0.14;
        lElbX = -0.88;
      } else {
        rHipX = -0.74 * bell;
        rKneeX = 0.98 * bell + 0.14;
        lHipX = 0.5 * bell;
        lKneeX = 0.45 * bell + 0.12;

        lShX = -0.75 - firstHalf * 0.28;
        lShZ = 0.18 * firstHalf - 0.16 * (1 - firstHalf);
        lElbX = -0.58 - firstHalf * 0.22;
        lWristX = 0.45 * firstHalf;

        rShX = -0.55 - secondHalf * 0.38;
        rShZ = 0.28 + secondHalf * 0.14;
        rElbX = -0.88;
      }
    } else if (p.dribbleMove === 'btb') {
      bodyLeanX = 0.24 + bell * 0.14;
      bodyLeanZ = -to * bell * 0.19;
      bodyYawOffset = -to * bell * 0.46;
      torsoTwistY = -to * bell * 0.32;

      const stepSign = from === 1 ? 1 : -1;
      lHipX = -0.46 * stepSign * bell - 0.14;
      rHipX = 0.4 * stepSign * bell - 0.14;
      lKneeX = 0.62 * bell + 0.2;
      rKneeX = 0.62 * bell + 0.2;

      if (from === 1) {
        rShX = THREE.MathUtils.lerp(-0.55, 0.62, firstHalf);
        rShZ = 0.26;
        rElbX = -0.95;

        lShX = THREE.MathUtils.lerp(
          0.42,
          -0.8,
          Math.max(0, (t - 0.35) / 0.65)
        );
        lShZ = -0.28 - secondHalf * 0.14;
        lElbX = -0.92;
      } else {
        lShX = THREE.MathUtils.lerp(-0.55, 0.62, firstHalf);
        lShZ = -0.26;
        lElbX = -0.95;

        rShX = THREE.MathUtils.lerp(
          0.42,
          -0.8,
          Math.max(0, (t - 0.35) / 0.65)
        );
        rShZ = 0.28 + secondHalf * 0.14;
        rElbX = -0.92;
      }
    } else {
      // Crisp low front V-crossover
      bodyLeanX = 0.26 + bell * 0.16;
      bodyLeanZ = -to * bell * 0.21;
      bodyYawOffset = -to * bell * 0.22;
      torsoTwistY = -to * bell * 0.18;

      lHipX = -0.48 * bell;
      rHipX = -0.36 * bell;
      lHipZ = -0.1 * bell;
      rHipZ = 0.1 * bell;
      lKneeX = 0.74 * bell + 0.18;
      rKneeX = 0.74 * bell + 0.18;

      if (from === 1) {
        rShX = -0.84 - firstHalf * 0.28;
        rShZ = 0.18 - firstHalf * 0.42;
        rElbX = -0.72;
        rWristX = 0.42 * firstHalf;
        lShX = -0.7 - secondHalf * 0.3;
        lShZ = -0.34;
        lElbX = -0.86;
      } else {
        lShX = -0.84 - firstHalf * 0.28;
        lShZ = -0.18 + firstHalf * 0.42;
        lElbX = -0.72;
        lWristX = 0.42 * firstHalf;
        rShX = -0.7 - secondHalf * 0.3;
        rShZ = 0.34;
        rElbX = -0.86;
      }
    }
  } else if (p.celebrateTimer > 0 && !p.hasBall) {
    // Hype post-bucket celebration with rhythmic fist-pump & knee bounce
    jointDamp = 18;
    const pump = Math.sin(elapsed * 13.5 + p.attr.number);
    pivotOffsetY = Math.max(0, pump) * 0.095;
    bodyLeanX = -0.07;
    torsoTwistY = pump * 0.18;
    lHipX = -0.18;
    rHipX = -0.18;
    lKneeX = 0.34 - Math.max(0, pump) * 0.16;
    rKneeX = 0.34 - Math.max(0, pump) * 0.16;
    rShX = -2.48 + pump * 0.36;
    rElbX = -0.5 + pump * 0.28;
    rShZ = 0.26;
    lShX = -1.92 - pump * 0.26;
    lElbX = -0.72;
    lShZ = -0.34;
  } else if (p.isHoldingBall && p.hasBall) {
    // Grounded triple-threat hold & active WASD pivot step-outs
    jointDamp = 22;
    const step = p.isPivoting ? Math.sin(p.pivotPhase) : 0;
    pivotOffsetY = -0.1 - (p.isPivoting ? Math.abs(step) * 0.025 : 0);
    bodyLeanX = 0.18;
    bodyLeanZ = step * 0.1;
    torsoTwistY = step * 0.3;
    // Anchored left pivot foot + sweeping right step-out
    lHipX = -0.22;
    lHipZ = -0.08;
    lKneeX = 0.42;
    lAnkX = -0.18;
    rHipX = -0.34 + step * 0.28;
    rHipZ = 0.12 + Math.abs(step) * 0.18;
    rKneeX = 0.56 - step * 0.16;
    rAnkX = -0.16;
    // Two-hand protective triple-threat cradle shifting with pivot
    rShX = -1.04 - Math.abs(step) * 0.12;
    rElbX = -1.24;
    rShZ = 0.08 + step * 0.14;
    rWristX = -0.18;
    lShX = -0.98 - Math.abs(step) * 0.12;
    lElbX = -1.2;
    lShZ = -0.08 + step * 0.14;
    lWristX = -0.18;
  } else if (p.isSettingScreen && !p.hasBall) {
    // Solid wide-base basketball screen stance with arms crossed protecting chest
    jointDamp = 22;
    pivotOffsetY = -0.11;
    bodyLeanX = 0.08;
    lHipX = -0.28;
    rHipX = -0.28;
    lHipZ = -0.21;
    rHipZ = 0.21;
    lKneeX = 0.52;
    rKneeX = 0.52;
    lAnkX = -0.2;
    rAnkX = -0.2;
    lAnkZ = 0.14;
    rAnkZ = -0.14;
    rShX = -0.96;
    rShZ = -0.24;
    rElbX = -1.36;
    rWristX = -0.2;
    lShX = -0.96;
    lShZ = 0.24;
    lElbX = -1.36;
    lWristX = -0.2;
  } else {
    // Run / Jog / Dribble / Athletic Ready Idle
    if (isMoving) {
      const phase = elapsed * strideFreq + p.attr.number;
      const s = Math.sin(phase);
      const kneeDriveL = Math.max(0, Math.sin(phase - 0.55));
      const kneeDriveR = Math.max(0, -Math.sin(phase - 0.55));
      const bounce = Math.abs(Math.cos(phase)) * Math.min(0.068, speed * 0.009) - 0.035;
      pivotOffsetY = bounce;
      lHipX = s * strideAmp;
      rHipX = -s * strideAmp;
      lKneeX = kneeDriveL * 1.15 + 0.18;
      rKneeX = kneeDriveR * 1.15 + 0.18;
      // Smooth continuous heel-strike & toe-off ankle roll
      lAnkX = Math.sin(phase - 0.85) * 0.34;
      rAnkX = -Math.sin(phase - 0.85) * 0.34;
      bodyLeanX = Math.min(0.28, speed * 0.036);
      bodyLeanZ = s * Math.min(0.045, speed * 0.006);
      torsoTwistY = -s * Math.min(0.24, speed * 0.03);
      lShX = -s * strideAmp * 0.88;
      rShX = s * strideAmp * 0.88;
      lElbX = -0.78;
      rElbX = -0.78;
    } else {
      // Athletic staggered ready stance + subtle breathing & court-scanning head
      const breathe = Math.sin(elapsed * 2.5 + p.attr.number);
      const scan = Math.sin(elapsed * 1.15 + p.attr.number * 1.7);
      lHipX = -0.16;
      rHipX = -0.04;
      lHipZ = -0.07;
      rHipZ = 0.07;
      lKneeX = 0.28;
      rKneeX = 0.18;
      lAnkX = -0.1;
      rAnkX = -0.1;
      bodyLeanX = 0.05;
      headYaw = p.hasBall ? 0 : scan * 0.14;
      lShX = -0.16 + breathe * 0.03;
      rShX = -0.16 - breathe * 0.03;
      lShZ = -0.16;
      rShZ = 0.16;
      lElbX = -0.45;
      rElbX = -0.45;
      pivotOffsetY = -0.04 + breathe * 0.008;
    }

    // Dribble hand pumping, wrist snap, and protective off-hand arm-bar
    if (p.hasBall) {
      const pump = (Math.sin(p.dribblePhase) + 1) * 0.5;
      const bounceDip = (1 - pump) * 0.045;
      pivotOffsetY -= bounceDip;
      const handBlend = THREE.MathUtils.clamp((p.dribbleLatOffset + 1) * 0.5, 0, 1);

      const rDribShX = -0.68 - pump * 0.44;
      const rDribElbX = -0.96 + pump * 0.58;
      const rDribWrist = (pump - 0.5) * 0.62;
      const rGuardShX = -0.74 + Math.sin(elapsed * 5 + p.attr.number) * 0.06;
      const rGuardElbX = -1.24;

      const lDribShX = -0.68 - pump * 0.44;
      const lDribElbX = -0.96 + pump * 0.58;
      const lDribWrist = (pump - 0.5) * 0.62;
      const lGuardShX = -0.74 - Math.sin(elapsed * 5 + p.attr.number) * 0.06;
      const lGuardElbX = -1.24;

      rShX = THREE.MathUtils.lerp(rGuardShX, rDribShX, handBlend);
      rElbX = THREE.MathUtils.lerp(rGuardElbX, rDribElbX, handBlend);
      rWristX = THREE.MathUtils.lerp(-0.15, rDribWrist, handBlend);
      rShZ = THREE.MathUtils.lerp(0.42, 0.28, handBlend);
      rShY = THREE.MathUtils.lerp(-0.22, -0.08, handBlend);

      lShX = THREE.MathUtils.lerp(lDribShX, lGuardShX, handBlend);
      lElbX = THREE.MathUtils.lerp(lDribElbX, lGuardElbX, handBlend);
      lWristX = THREE.MathUtils.lerp(lDribWrist, -0.15, handBlend);
      lShZ = THREE.MathUtils.lerp(-0.28, -0.42, handBlend);
      lShY = THREE.MathUtils.lerp(0.08, 0.22, handBlend);
    } else if (p.callForPassTimer > 0) {
      // Raise calling arm clearly while looking toward the ball
      rShX = -2.56 + Math.sin(elapsed * 12) * 0.14;
      rElbX = -0.22;
      rShZ = 0.18;
      rWristX = -0.15;
    }
  }

  // Landing absorption knee-bend squash when hitting the floor after a jump
  if (p.landingTimer > 0 && p.jumpY <= 0.02) {
    const lt = THREE.MathUtils.clamp(p.landingTimer / 0.18, 0, 1);
    const absorb = Math.sin(lt * Math.PI);
    pivotOffsetY -= 0.13 * absorb;
    squashY *= 1 - 0.065 * absorb;
    lHipX -= 0.36 * absorb;
    rHipX -= 0.36 * absorb;
    lKneeX += 0.68 * absorb;
    rKneeX += 0.68 * absorb;
    lAnkX -= 0.26 * absorb;
    rAnkX -= 0.26 * absorb;
    bodyLeanX += 0.14 * absorb;
  }

  rig.bodyPivot.position.y = Math.max(
    p.fallTimer > 0 ? -0.24 : -0.16,
    p.jumpY + pivotOffsetY
  );
  const invSq = 1 / Math.sqrt(Math.max(0.85, squashY));
  rig.bodyPivot.scale.set(
    rig.baseScale * invSq,
    rig.baseScale * squashY,
    rig.baseScale * invSq
  );

  // Clean facing on root + shortest-angle damped secondary bodyYawOffset on pivot
  rig.root.rotation.y = p.facing;
  if (inDribbleMove && p.dribbleMove === 'spin') {
    rig.bodyPivot.rotation.y = bodyYawOffset;
  } else {
    const TAU = Math.PI * 2;
    const diff =
      ((((bodyYawOffset - rig.bodyPivot.rotation.y) % TAU) + TAU * 1.5) % TAU) -
      Math.PI;
    rig.bodyPivot.rotation.y += diff * (1 - Math.exp(-jointDamp * dt));
  }

  // Smooth exponential damping on all joints
  rig.bodyPivot.rotation.x = THREE.MathUtils.damp(
    rig.bodyPivot.rotation.x,
    bodyLeanX,
    jointDamp,
    dt
  );
  rig.bodyPivot.rotation.z = THREE.MathUtils.damp(
    rig.bodyPivot.rotation.z,
    bodyLeanZ,
    jointDamp,
    dt
  );
  rig.torso.rotation.y = THREE.MathUtils.damp(
    rig.torso.rotation.y,
    torsoTwistY,
    jointDamp,
    dt
  );
  rig.headGroup.rotation.x = THREE.MathUtils.damp(
    rig.headGroup.rotation.x,
    headPitch,
    jointDamp,
    dt
  );
  rig.headGroup.rotation.y = THREE.MathUtils.damp(
    rig.headGroup.rotation.y,
    headYaw,
    jointDamp,
    dt
  );
  rig.leftHip.rotation.x = THREE.MathUtils.damp(
    rig.leftHip.rotation.x,
    lHipX,
    jointDamp,
    dt
  );
  rig.rightHip.rotation.x = THREE.MathUtils.damp(
    rig.rightHip.rotation.x,
    rHipX,
    jointDamp,
    dt
  );
  rig.leftHip.rotation.z = THREE.MathUtils.damp(
    rig.leftHip.rotation.z,
    lHipZ,
    jointDamp,
    dt
  );
  rig.rightHip.rotation.z = THREE.MathUtils.damp(
    rig.rightHip.rotation.z,
    rHipZ,
    jointDamp,
    dt
  );
  rig.leftKnee.rotation.x = THREE.MathUtils.damp(
    rig.leftKnee.rotation.x,
    lKneeX,
    jointDamp,
    dt
  );
  rig.rightKnee.rotation.x = THREE.MathUtils.damp(
    rig.rightKnee.rotation.x,
    rKneeX,
    jointDamp,
    dt
  );
  rig.leftAnkle.rotation.x = THREE.MathUtils.damp(
    rig.leftAnkle.rotation.x,
    lAnkX,
    jointDamp,
    dt
  );
  rig.rightAnkle.rotation.x = THREE.MathUtils.damp(
    rig.rightAnkle.rotation.x,
    rAnkX,
    jointDamp,
    dt
  );
  rig.leftAnkle.rotation.z = THREE.MathUtils.damp(
    rig.leftAnkle.rotation.z,
    lAnkZ,
    jointDamp,
    dt
  );
  rig.rightAnkle.rotation.z = THREE.MathUtils.damp(
    rig.rightAnkle.rotation.z,
    rAnkZ,
    jointDamp,
    dt
  );
  rig.leftShoulder.rotation.x = THREE.MathUtils.damp(
    rig.leftShoulder.rotation.x,
    lShX,
    jointDamp,
    dt
  );
  rig.rightShoulder.rotation.x = THREE.MathUtils.damp(
    rig.rightShoulder.rotation.x,
    rShX,
    jointDamp,
    dt
  );
  rig.leftShoulder.rotation.y = THREE.MathUtils.damp(
    rig.leftShoulder.rotation.y,
    lShY,
    jointDamp,
    dt
  );
  rig.rightShoulder.rotation.y = THREE.MathUtils.damp(
    rig.rightShoulder.rotation.y,
    rShY,
    jointDamp,
    dt
  );
  rig.leftShoulder.rotation.z = THREE.MathUtils.damp(
    rig.leftShoulder.rotation.z,
    lShZ,
    jointDamp,
    dt
  );
  rig.rightShoulder.rotation.z = THREE.MathUtils.damp(
    rig.rightShoulder.rotation.z,
    rShZ,
    jointDamp,
    dt
  );
  rig.leftElbow.rotation.x = THREE.MathUtils.damp(
    rig.leftElbow.rotation.x,
    lElbX,
    jointDamp,
    dt
  );
  rig.rightElbow.rotation.x = THREE.MathUtils.damp(
    rig.rightElbow.rotation.x,
    rElbX,
    jointDamp,
    dt
  );
  rig.leftWrist.rotation.x = THREE.MathUtils.damp(
    rig.leftWrist.rotation.x,
    lWristX,
    jointDamp,
    dt
  );
  rig.rightWrist.rotation.x = THREE.MathUtils.damp(
    rig.rightWrist.rotation.x,
    rWristX,
    jointDamp,
    dt
  );
  rig.leftWrist.rotation.z = THREE.MathUtils.damp(
    rig.leftWrist.rotation.z,
    lWristZ,
    jointDamp,
    dt
  );
  rig.rightWrist.rotation.z = THREE.MathUtils.damp(
    rig.rightWrist.rotation.z,
    rWristZ,
    jointDamp,
    dt
  );
}
