import * as THREE from 'three';

interface ParticleSlot {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  baseScale: number;
  gravity: number;
  drag: number;
  color: THREE.Color;
}

interface ShockwaveSlot {
  active: boolean;
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  life: number;
  startScale: number;
  endScale: number;
}

const MAX_PARTICLES = 192;
const TRAIL_POINTS = 24;
const MAX_SHOCKWAVES = 10;

const _dummy = new THREE.Object3D();
const _tmpColor = new THREE.Color();

export type BallTrailStyle = 'none' | 'shot' | 'dunk' | 'pass' | 'fire';

export class CourtVfx {
  public readonly group = new THREE.Group();

  private particleMesh: THREE.InstancedMesh;
  private particles: ParticleSlot[] = [];
  private particleCursor = 0;

  private trailMesh: THREE.InstancedMesh;
  private trailX = new Float32Array(TRAIL_POINTS);
  private trailY = new Float32Array(TRAIL_POINTS);
  private trailZ = new Float32Array(TRAIL_POINTS);
  private trailActive = new Float32Array(TRAIL_POINTS);
  private trailColor = new THREE.Color(0xf97316);
  private trailSampleAccum = 0;

  private shockwaves: ShockwaveSlot[] = [];
  private disposables: Array<{ dispose: () => void }> = [];

  constructor() {
    // 1. Pre-allocated instanced particle pool (zero GC)
    const pGeo = new THREE.SphereGeometry(0.055, 8, 8);
    const pMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    this.particleMesh = new THREE.InstancedMesh(pGeo, pMat, MAX_PARTICLES);
    this.particleMesh.frustumCulled = false;

    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: -10,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        life: 0.5,
        baseScale: 1,
        gravity: 6,
        drag: 1.5,
        color: new THREE.Color(0xffffff),
      });
      _dummy.position.set(0, -10, 0);
      _dummy.scale.setScalar(0);
      _dummy.updateMatrix();
      this.particleMesh.setMatrixAt(i, _dummy.matrix);
      this.particleMesh.setColorAt(i, _tmpColor.setHex(0xffffff));
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) {
      this.particleMesh.instanceColor.needsUpdate = true;
    }
    this.particleMesh.computeBoundingSphere();
    this.group.add(this.particleMesh);
    this.disposables.push(pGeo, pMat);

    // 2. Pre-allocated basketball flight trail
    const tGeo = new THREE.SphereGeometry(0.115, 10, 10);
    const tMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.trailMesh = new THREE.InstancedMesh(tGeo, tMat, TRAIL_POINTS);
    this.trailMesh.frustumCulled = false;

    for (let i = 0; i < TRAIL_POINTS; i++) {
      _dummy.position.set(0, -10, 0);
      _dummy.scale.setScalar(0);
      _dummy.updateMatrix();
      this.trailMesh.setMatrixAt(i, _dummy.matrix);
      this.trailMesh.setColorAt(i, _tmpColor.setHex(0xf97316));
    }
    this.trailMesh.instanceMatrix.needsUpdate = true;
    if (this.trailMesh.instanceColor) {
      this.trailMesh.instanceColor.needsUpdate = true;
    }
    this.trailMesh.computeBoundingSphere();
    this.group.add(this.trailMesh);
    this.disposables.push(tGeo, tMat);

    // 3. Pre-allocated court shockwave rings
    const ringGeo = new THREE.RingGeometry(0.62, 0.88, 36);
    ringGeo.rotateX(-Math.PI / 2);
    this.disposables.push(ringGeo);

    for (let i = 0; i < MAX_SHOCKWAVES; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xf59e0b,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const mesh = new THREE.Mesh(ringGeo, mat);
      mesh.position.y = 0.022;
      mesh.visible = false;
      this.group.add(mesh);
      this.disposables.push(mat);

      this.shockwaves.push({
        active: false,
        mesh,
        mat,
        age: 0,
        life: 0.5,
        startScale: 0.4,
        endScale: 2.5,
      });
    }
  }

  private spawnParticle(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    baseScale: number,
    gravity: number,
    drag: number,
    colorHex: number
  ): void {
    const slot = this.particles[this.particleCursor];
    this.particleCursor = (this.particleCursor + 1) % MAX_PARTICLES;

    slot.active = true;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.vx = vx;
    slot.vy = vy;
    slot.vz = vz;
    slot.age = 0;
    slot.life = life;
    slot.baseScale = baseScale;
    slot.gravity = gravity;
    slot.drag = drag;
    slot.color.setHex(colorHex);
  }

  public emitSwishBurst(
    x: number,
    y: number,
    z: number,
    isThree: boolean,
    teamColorHex: number
  ): void {
    const count = isThree ? 26 : 16;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
      const spd = (isThree ? 2.8 : 2.1) + Math.random() * 2.2;
      const colorHex =
        i % 3 === 0 ? 0xfef08a : i % 3 === 1 ? 0xf59e0b : teamColorHex;
      this.spawnParticle(
        x + Math.cos(angle) * 0.14,
        y - 0.08,
        z + Math.sin(angle) * 0.14,
        Math.cos(angle) * spd,
        (Math.random() - 0.15) * 3.0,
        Math.sin(angle) * spd,
        0.48 + Math.random() * 0.25,
        isThree ? 1.15 : 0.9,
        6.5,
        2.2,
        colorHex
      );
    }
  }

  public emitBlockSparks(x: number, y: number, z: number): void {
    for (let i = 0; i < 20; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = (Math.random() - 0.35) * Math.PI;
      const spd = 2.6 + Math.random() * 3.6;
      this.spawnParticle(
        x,
        y,
        z,
        Math.cos(theta) * Math.cos(phi) * spd,
        Math.sin(phi) * spd + 1.2,
        Math.sin(theta) * Math.cos(phi) * spd,
        0.35 + Math.random() * 0.2,
        0.95 + Math.random() * 0.4,
        7.5,
        2.8,
        i % 2 === 0 ? 0xf8fafc : 0xfb923c
      );
    }
  }

  public emitDustPuff(
    x: number,
    z: number,
    dirX: number,
    dirZ: number,
    count = 6,
    colorHex = 0xe2e8f0
  ): void {
    for (let i = 0; i < count; i++) {
      const spread = (Math.random() - 0.5) * 1.8;
      this.spawnParticle(
        x + (Math.random() - 0.5) * 0.28,
        0.06 + Math.random() * 0.08,
        z + (Math.random() - 0.5) * 0.28,
        -dirX * (0.9 + Math.random() * 1.1) + spread,
        0.45 + Math.random() * 0.75,
        -dirZ * (0.9 + Math.random() * 1.1) + (Math.random() - 0.5) * 1.8,
        0.28 + Math.random() * 0.16,
        0.72 + Math.random() * 0.45,
        0.8,
        4.2,
        colorHex
      );
    }
  }

  public emitFireEmber(x: number, y: number, z: number): void {
    const colors = [0xff6b00, 0xfacc15, 0xfef08a];
    const colorHex = colors[Math.floor(Math.random() * colors.length)];
    this.spawnParticle(
      x + (Math.random() - 0.5) * 0.42,
      y + Math.random() * 0.35,
      z + (Math.random() - 0.5) * 0.42,
      (Math.random() - 0.5) * 0.65,
      1.35 + Math.random() * 1.1,
      (Math.random() - 0.5) * 0.65,
      0.38 + Math.random() * 0.2,
      0.7 + Math.random() * 0.45,
      -1.8,
      2.4,
      colorHex
    );
  }

  public emitConfettiBurst(
    x: number,
    y: number,
    z: number,
    teamColorHex: number
  ): void {
    const palette = [teamColorHex, 0xfacc15, 0xf8fafc, 0x38bdf8];
    for (let i = 0; i < 32; i++) {
      const angle = (i / 32) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
      const spd = 2.0 + Math.random() * 3.4;
      this.spawnParticle(
        x + Math.cos(angle) * 0.18,
        y + 0.15,
        z + Math.sin(angle) * 0.18,
        Math.cos(angle) * spd,
        2.2 + Math.random() * 3.2,
        Math.sin(angle) * spd,
        0.9 + Math.random() * 0.45,
        0.85 + Math.random() * 0.45,
        4.8,
        1.9,
        palette[i % palette.length]
      );
    }
  }

  public emitShockwave(
    x: number,
    z: number,
    colorHex: number,
    endScale = 2.6,
    life = 0.48
  ): void {
    let target: ShockwaveSlot | null = null;
    for (const s of this.shockwaves) {
      if (!s.active) {
        target = s;
        break;
      }
    }
    if (!target) target = this.shockwaves[0];

    target.active = true;
    target.age = 0;
    target.life = life;
    target.startScale = 0.35;
    target.endScale = endScale;
    target.mat.color.setHex(colorHex);
    target.mat.opacity = 0.85;
    target.mesh.position.set(x, 0.024, z);
    target.mesh.scale.setScalar(target.startScale);
    target.mesh.visible = true;
  }

  public clear(): void {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles[i].active = false;
      _dummy.position.set(0, -10, 0);
      _dummy.scale.setScalar(0);
      _dummy.updateMatrix();
      this.particleMesh.setMatrixAt(i, _dummy.matrix);
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < TRAIL_POINTS; i++) {
      this.trailActive[i] = 0;
      _dummy.position.set(0, -10, 0);
      _dummy.scale.setScalar(0);
      _dummy.updateMatrix();
      this.trailMesh.setMatrixAt(i, _dummy.matrix);
    }
    this.trailMesh.instanceMatrix.needsUpdate = true;

    for (const s of this.shockwaves) {
      s.active = false;
      s.mesh.visible = false;
    }
  }

  public update(
    dt: number,
    ballPos: THREE.Vector3,
    trailStyle: BallTrailStyle
  ): void {
    // 1. Update particles
    let anyParticle = false;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      anyParticle = true;

      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        _dummy.position.set(0, -10, 0);
        _dummy.scale.setScalar(0);
        _dummy.updateMatrix();
        this.particleMesh.setMatrixAt(i, _dummy.matrix);
        continue;
      }

      const dragFactor = Math.exp(-p.drag * dt);
      p.vx *= dragFactor;
      p.vz *= dragFactor;
      p.vy -= p.gravity * dt;

      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.y < 0.04) {
        p.y = 0.04;
        p.vy = Math.abs(p.vy) * 0.35;
      }

      const lifeT = p.age / p.life;
      const scale = p.baseScale * (1 - lifeT * lifeT);
      _dummy.position.set(p.x, p.y, p.z);
      _dummy.scale.setScalar(Math.max(0.001, scale));
      _dummy.updateMatrix();
      this.particleMesh.setMatrixAt(i, _dummy.matrix);
      this.particleMesh.setColorAt(i, p.color);
    }
    if (anyParticle) {
      this.particleMesh.instanceMatrix.needsUpdate = true;
      if (this.particleMesh.instanceColor) {
        this.particleMesh.instanceColor.needsUpdate = true;
      }
    }

    // 2. Update ball trail
    this.trailSampleAccum += dt;
    if (trailStyle !== 'none') {
      if (trailStyle === 'fire') this.trailColor.setHex(0xff5e00);
      else if (trailStyle === 'dunk') this.trailColor.setHex(0xfacc15);
      else if (trailStyle === 'shot') this.trailColor.setHex(0xf97316);
      else this.trailColor.setHex(0x38bdf8);

      if (this.trailSampleAccum >= 0.014) {
        this.trailSampleAccum = 0;
        for (let i = TRAIL_POINTS - 1; i > 0; i--) {
          this.trailX[i] = this.trailX[i - 1];
          this.trailY[i] = this.trailY[i - 1];
          this.trailZ[i] = this.trailZ[i - 1];
          this.trailActive[i] = this.trailActive[i - 1];
        }
        this.trailX[0] = ballPos.x;
        this.trailY[0] = ballPos.y;
        this.trailZ[0] = ballPos.z;
        this.trailActive[0] = 1.0;
      }
    }

    const fadeRate = trailStyle === 'none' ? 5.2 : 2.6;
    for (let i = 0; i < TRAIL_POINTS; i++) {
      this.trailActive[i] = Math.max(0, this.trailActive[i] - dt * fadeRate);
      const strength = this.trailActive[i] * (1 - i / TRAIL_POINTS);
      if (strength <= 0.01) {
        _dummy.position.set(0, -10, 0);
        _dummy.scale.setScalar(0);
      } else {
        _dummy.position.set(this.trailX[i], this.trailY[i], this.trailZ[i]);
        _dummy.scale.setScalar(strength * 0.92);
      }
      _dummy.updateMatrix();
      this.trailMesh.setMatrixAt(i, _dummy.matrix);
      this.trailMesh.setColorAt(i, this.trailColor);
    }
    this.trailMesh.instanceMatrix.needsUpdate = true;
    if (this.trailMesh.instanceColor) {
      this.trailMesh.instanceColor.needsUpdate = true;
    }

    // 3. Update court shockwave rings
    for (const s of this.shockwaves) {
      if (!s.active) continue;
      s.age += dt;
      if (s.age >= s.life) {
        s.active = false;
        s.mesh.visible = false;
        continue;
      }
      const t = s.age / s.life;
      const eased = 1 - Math.pow(1 - t, 2.4);
      s.mesh.scale.setScalar(
        THREE.MathUtils.lerp(s.startScale, s.endScale, eased)
      );
      s.mat.opacity = (1 - t) * 0.78;
    }
  }

  public dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}
