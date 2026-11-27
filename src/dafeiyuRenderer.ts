import idleUrl from './assets/dafeiyu/notail_idle.png';
import blinkUrl from './assets/dafeiyu/notail_blink.png';
import shyUrl from './assets/dafeiyu/notail_shy.png';
import happyUrl from './assets/dafeiyu/notail_happy2.png';

export interface DaFeiYuLayout {
  logicalW: number;
  kbCenterX: number;
  kbCenterY: number;
  kbWidth: number;
  kbHeight: number;
  kbTiltRad: number;
  mouseBtnX: number;
  mouseBtnY: number;
  cursor: { x: number; y: number } | null;
  mouseNX: number;
  mouseLeft: boolean;
  mouseRight: boolean;
  mouseActiveAt: number;
  mouseClickAt: number;
  petEnergy: number;
  privacyMode: boolean;
  privacyTypingAt: number;
  is108: boolean;
  peekAmount?: number;
  asleep?: boolean;
  sleepAmount?: number;
  onDeskSlam?: (strength: number) => void;
  onBubblePop?: () => void;
  onYawnStart?: () => void;
}

interface HandState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  tx: number;
  ty: number;
  lastAt: number;
  squash: number;
  heldVks: Set<number>;
}

interface WaterRipple {
  x: number;
  y: number;
  r: number;
  life: number;
  color?: string;
}

interface FloatingParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife?: number;
  size?: number;
  phase?: number;
  kind: 'heart' | 'drop' | 'bubble' | 'z' | 'anger' | 'spark' | 'steam';
}

/**
 * BigFish (大肥鱼 / 鲸鱼娘) companion renderer for KuroCat.
 * Uses MIT-licensed `PC2005-cloud/dsh-pet` (via `QCYTSN/dsh-dafeiyu`) armless/tailless sprites
 * with Live2D-style eye gaze tracking toward mouse/keyboard, procedural pure-round chibi hands,
 * plump flared maid sleeves, animated ocean-blue whale tail slapping right-edge keys,
 * calm hysteresis-locked typing-speed cheek blush, 3-limb simultaneous mouse+keyboard+tail
 * support, and adorable hands-covering-eyes password privacy mode.
 */
export class DaFeiYuRenderer {
  private sprites: Record<'idle' | 'blink' | 'shy' | 'happy', HTMLImageElement> | null = null;
  private hairBangsCanvas: HTMLCanvasElement | null = null;
  private hairBangsAttempted = false;

  private lastKeyAt = -10000;
  private lastKeyGazeAt = -10000;
  private lastKeyPtX = 214;
  private lastKeyPtY = 353;
  private lastMouseClickAt = -10000;
  private keyTimes: number[] = [];
  private typingHeat = 0;
  private blushLevel = 0;
  private moodTier: 0 | 1 | 2 = 0;
  private moodChangedAt = -10000;
  private nextBlinkAt = performance.now() + 3600 + Math.random() * 2600;
  private blinkUntil = 0;

  // Live2D eye gaze offset in native 224x278 sprite pixel coordinates
  private eyeGazeX = 0;
  private eyeGazeY = 0;

  private bodyShiftX = 0;
  private bodyShiftVel = 0;
  private bodyShiftTarget = 0;
  private bodyTilt = 0;
  private bodyTiltVel = 0;
  private bodyTiltTarget = 0;
  private bodyDiveY = 0;
  private bodyDiveVel = 0;
  private bodyDiveTarget = 0;
  private bodyBob = 0;

  // Smooth expression crossfade & action blend weights
  private activeExprKey: 'idle' | 'blink' | 'shy' | 'happy' = 'idle';
  private prevExprKey: 'idle' | 'blink' | 'shy' | 'happy' = 'idle';
  private exprFade = 1;
  private lastExprWasQuickBlink = false;
  private happyWeight = 0;
  private mouseWeight = 0;
  private yawnHandWeight = 0;
  private armReachCurrent = 72;

  private leftHand: HandState = {
    x: 155,
    y: 312,
    vx: 0,
    vy: 0,
    tx: 155,
    ty: 312,
    lastAt: -10000,
    squash: 0,
    heldVks: new Set(),
  };
  private rightHand: HandState = {
    x: 235,
    y: 312,
    vx: 0,
    vy: 0,
    tx: 235,
    ty: 312,
    lastAt: -10000,
    squash: 0,
    heldVks: new Set(),
  };

  private tail = {
    relX: 84,
    relY: -36,
    activeWag: 0,
    wagPhaseX: 0,
    wagPhaseY: 0,
    slapAt: -10000,
    releaseAt: -10000,
    slapTargetX: 340,
    slapTargetY: 355,
    heldVks: new Set<number>(),
    squash: 0,
    phase: 0,
  };

  private ripples: WaterRipple[] = [];
  private particles: FloatingParticle[] = [];

  // Sleep & bubble-blowing state (待机睡着吐泡泡)
  private sleepBreathPhase = 0;
  private sleepBubbleSize = 0;
  private nextSleepBubbleAt = 0;
  private prevAsleep = false;

  // Wake-up yawn state (醒来打哈欠)
  private yawnStartAt = -10000;
  private readonly yawnDurationMs = 2400;
  private yawnAmount = 0;

  // Sustained-typing desk-slam rage state (打字久了拍桌暴怒)
  private typingStreakStartAt = -10000;
  private lastStreakKeyAt = -10000;
  private typingStreakCount = 0;
  private rageMeter = 0;
  private rageStartAt = -10000;
  private readonly rageDurationMs = 3500;
  private rageAborted = false;
  private rageWeight = 0;
  private rageVisualElapsed = 0;
  private rageCooldownUntil = -10000;
  private rageSlamIndex = 0;
  private nextRageSteamAt = 0;
  private rageShakeX = 0;

  constructor() {
    // Sprites are lazy-loaded on first render so default cat skins never decode 4 PNGs into RAM.
  }

  private ensureSprites(): Record<'idle' | 'blink' | 'shy' | 'happy', HTMLImageElement> {
    if (!this.sprites) {
      const mk = (src: string) => {
        const img = new Image();
        img.decoding = 'async';
        img.src = src;
        return img;
      };
      this.sprites = {
        idle: mk(idleUrl),
        blink: mk(blinkUrl),
        shy: mk(shyUrl),
        happy: mk(happyUrl),
      };
    }
    return this.sprites;
  }

  public releaseSprites(): void {
    if (this.sprites) {
      for (const img of Object.values(this.sprites)) {
        img.src = '';
      }
      this.sprites = null;
    }
    if (this.hairBangsCanvas) {
      this.hairBangsCanvas.width = 0;
      this.hairBangsCanvas.height = 0;
      this.hairBangsCanvas = null;
    }
    this.hairBangsAttempted = false;
  }

  public onPrivacyModeChanged(active: boolean): void {
    if (active) {
      this.leftHand.heldVks.clear();
      this.rightHand.heldVks.clear();
      this.tail.heldVks.clear();
      this.ripples.length = 0;
      this.yawnStartAt = -10000;
      this.yawnAmount = 0;
      this.yawnHandWeight = 0;
      this.rageAborted = true;
      this.rageMeter = 0;
      this.sleepBubbleSize = 0;
    }
  }

  private static smoothstep(a: number, b: number, x: number): number {
    const t = Math.max(0, Math.min(1, (x - a) / Math.max(0.0001, b - a)));
    return t * t * (3 - 2 * t);
  }

  /**
   * Exact analytical critically-damped spring step (x'' + 2*w*x' + w^2*x = 0).
   * Unconditionally stable for ANY dt (10 FPS sleep / 15 FPS idle / 60-240 FPS active)
   * with smooth C1 velocity continuity and zero numerical oscillation or idle twitching!
   */
  private static stepCriticallyDamped(
    pos: number,
    vel: number,
    target: number,
    omega: number,
    dt: number,
  ): [number, number] {
    const x = pos - target;
    const exp = Math.exp(-omega * dt);
    const vPlusWx = vel + omega * x;
    const nextX = (x + vPlusWx * dt) * exp;
    const nextVel = (vel - vPlusWx * omega * dt) * exp;
    if (Math.abs(nextX) < 1e-4 && Math.abs(nextVel) < 1e-3) {
      return [target, 0];
    }
    return [target + nextX, nextVel];
  }

  /** Continuous C1-smooth 3-beat desk-slam trajectory (zero discontinuities between windup, slams, and huffing). */
  private computeRageSlamPose(rageElapsed: number): {
    fistLift: number;
    deskPress: number;
    huffBlend: number;
    tailSlam: number;
  } {
    const s = DaFeiYuRenderer.smoothstep;
    if (rageElapsed < 0) {
      return { fistLift: 0, deskPress: 0, huffBlend: 0, tailSlam: 0 };
    }
    if (rageElapsed < 320) {
      const lift = s(0, 320, rageElapsed);
      return { fistLift: lift, deskPress: 0, huffBlend: 0, tailSlam: 0 };
    }
    if (rageElapsed < 2060) {
      const rel = rageElapsed - 320;
      const beatIdx = Math.min(2, Math.floor(rel / 580));
      const u = (rel - beatIdx * 580) / 580;
      if (u < 0.18) {
        // Accelerating power strike onto the desk (impacts at 424ms, 1004ms, 1584ms)
        const p = u / 0.18;
        const fistLift = Math.pow(1 - p, 2.1);
        return { fistLift, deskPress: p * 0.4, huffBlend: 0, tailSlam: 1 - fistLift };
      }
      if (u < 0.48) {
        // Firm desk press & impact cushion
        const holdU = (u - 0.18) / 0.30;
        const deskPress = Math.sin(holdU * Math.PI);
        return { fistLift: 0, deskPress, huffBlend: 0, tailSlam: 1 };
      }
      if (beatIdx < 2) {
        // Smooth windup back up for the next slam
        const lift = s(0.48, 1.0, u);
        return { fistLift: lift, deskPress: 0, huffBlend: 0, tailSlam: 1 - lift };
      }
      // 3rd slam settles hands onto the desk while tail smoothly retracts into huffing phase
      const retract = s(0.52, 1.0, u);
      return {
        fistLift: 0,
        deskPress: (1 - retract) * 0.25,
        huffBlend: s(0.60, 1.0, u),
        tailSlam: 1 - retract,
      };
    }
    return {
      fistLift: 0,
      deskPress: 0,
      huffBlend: 1,
      tailSlam: 0,
    };
  }

  /** Returns whether DaFeiYu is running a foreground action (rage/yawn) or ambient sleep bubbles. */
  public getAnimationTier(now: number): 'action' | 'ambient' | 'idle' {
    if (
      this.isRaging(now) ||
      this.rageWeight > 0.02 ||
      this.isYawning(now) ||
      this.yawnAmount > 0.02 ||
      this.exprFade < 0.99 ||
      this.ripples.length > 0 ||
      this.particles.some((p) => p.kind !== 'bubble' && p.kind !== 'z')
    ) {
      return 'action';
    }
    if (this.sleepBubbleSize > 0.03 || this.particles.length > 0) {
      return 'ambient';
    }
    return 'idle';
  }

  public isRaging(now: number): boolean {
    if (this.rageAborted) return false;
    const elapsed = now - this.rageStartAt;
    return elapsed >= 0 && elapsed < this.rageDurationMs;
  }

  public isYawning(now: number): boolean {
    const elapsed = now - this.yawnStartAt;
    return elapsed >= 0 && elapsed < this.yawnDurationMs;
  }

  /** Manually or automatically start the wake-up yawn animation. */
  public triggerYawn(now: number = performance.now(), onYawnStart?: () => void): void {
    if (this.isRaging(now)) return;
    this.yawnStartAt = now;
    onYawnStart?.();
  }

  /** Triggered when CatEngine wakes DaFeiYu from sleep: pops her sleep bubble and starts a cozy yawn! */
  public onWakeFromSleep(now: number, layout: DaFeiYuLayout): void {
    if (layout.privacyMode) return;
    const hadBubble = this.sleepBubbleSize > 0.16;
    this.sleepBubbleSize = 0;
    this.prevAsleep = false;
    if (hadBubble) {
      const g = this.computeGeom(now, layout);
      const mouthWorld = g.spritePointToWorld(0.535, 0.562);
      this.spawnPopBubbles(mouthWorld.x, mouthWorld.y, 4);
      layout.onBubblePop?.();
    }
    this.triggerYawn(now, layout.onYawnStart);
  }

  /** Manually or automatically start the 3-beat desk-slam rage animation (拍桌暴怒). */
  public triggerRage(now: number = performance.now()): void {
    this.yawnStartAt = -10000;
    this.rageAborted = false;
    this.rageStartAt = now;
    this.rageVisualElapsed = 0;
    this.rageSlamIndex = 0;
    this.nextRageSteamAt = now + 2080;
    this.rageMeter = 0;
    this.typingStreakCount = 0;
    this.typingStreakStartAt = -10000;
    this.rageCooldownUntil = now + this.rageDurationMs + 16_000;
  }

  public getRageMeter(): number {
    return this.rageMeter;
  }

  public onPrivacyTyping(): void {
    this.bodyBob = Math.min(0.65, this.bodyBob + 0.42);
  }

  public resetLeftHandForMouse(): void {
    this.leftHand.lastAt = -10000;
  }

  public onMouseAction(now: number = performance.now()): void {
    this.lastMouseClickAt = now;
  }

  public getHandBusyState(now: number): { leftHeld: number; rightHeld: number; rightBusy: boolean } {
    const leftHeld = this.leftHand.heldVks.size;
    const rightHeld = this.rightHand.heldVks.size;
    const rightBusy = rightHeld > 0 || now - this.rightHand.lastAt < 135;
    return { leftHeld, rightHeld, rightBusy };
  }

  public triggerTailPreview(pt: { x: number; y: number }, layout: DaFeiYuLayout): void {
    if (layout.privacyMode) return;
    const now = performance.now();
    this.lastKeyGazeAt = now;
    this.lastKeyPtX = pt.x;
    this.lastKeyPtY = pt.y;
    this.tail.slapAt = now;
    this.tail.releaseAt = now + 220;
    this.tail.slapTargetX = pt.x;
    this.tail.slapTargetY = pt.y;
    this.tail.squash = 1;
    this.bodyBob = Math.min(1.0, this.bodyBob + 0.55);
    const normX = Math.max(-1, Math.min(1, (pt.x - layout.kbCenterX) / (layout.kbWidth * 0.46)));
    this.bodyTiltTarget = normX * 0.065;
    this.bodyShiftTarget = normX * 8;
    this.ripples.push({ x: pt.x, y: pt.y, r: 6, life: 1 });
    this.ripples.push({ x: pt.x, y: pt.y, r: 2, life: 0.85 });
    this.spawnParticles(pt.x, pt.y - 8, 3, true);
  }

  public onKeyDown(
    vk: number,
    pt: { x: number; y: number },
    layout: DaFeiYuLayout,
    repeat: boolean,
    useTail: boolean,
  ): void {
    if (layout.privacyMode || repeat) return;
    const now = performance.now();
    this.lastKeyAt = now;
    this.lastKeyGazeAt = now;
    this.lastKeyPtX = pt.x;
    this.lastKeyPtY = pt.y;
    this.keyTimes.push(now);
    this.bodyBob = Math.min(1.1, this.bodyBob + 0.72);

    // Track sustained typing streak -> triggers desk-slam rage after prolonged continuous typing!
    if (!this.isRaging(now) && now >= this.rageCooldownUntil) {
      if (now - this.lastStreakKeyAt > 2600) {
        this.typingStreakStartAt = now;
        this.typingStreakCount = 0;
      }
      this.lastStreakKeyAt = now;
      this.typingStreakCount += 1;
      const streakSec = (now - this.typingStreakStartAt) / 1000;
      const step = streakSec >= 8 ? 0.036 : streakSec >= 4 ? 0.024 : 0.015;
      this.rageMeter = Math.min(1, this.rageMeter + step);
      if (this.rageMeter >= 1 && streakSec >= 5.5 && this.typingStreakCount >= 28) {
        this.triggerRage(now);
      }
    }

    const charX = layout.is108 ? 268 : 192;
    const normX = Math.max(-1, Math.min(1, (pt.x - layout.kbCenterX) / (layout.kbWidth * 0.46)));
    const mouseBusy = layout.mouseLeft || layout.mouseRight || now - layout.mouseActiveAt < 900;
    const isLeftSide = pt.x < layout.kbCenterX - 2;

    if (useTail) {
      // Animated ocean-blue whale tail slap onto any configured/smart key!
      this.tail.slapAt = now;
      this.tail.releaseAt = -10000;
      this.tail.heldVks.add(vk);
      this.tail.slapTargetX = pt.x;
      this.tail.slapTargetY = pt.y;
      this.tail.squash = 1;
      if (!mouseBusy) {
        this.bodyTiltTarget = normX >= 0 ? -0.075 : 0.055;
        this.bodyShiftTarget = normX >= 0 ? -7 : 8;
      }
      this.ripples.push({ x: pt.x, y: pt.y, r: 6, life: 1 });
      this.ripples.push({ x: pt.x, y: pt.y, r: 2, life: 0.85 });
      this.spawnParticles(pt.x, pt.y - 8, 3, true);
    } else if (mouseBusy) {
      // Simultaneous mouse + keyboard: left hand stays glued on mouse, right hand taps main keyboard!
      const shiftBase = layout.is108 ? -88 : -38;
      const curCharX = charX + shiftBase;
      const comfortX = Math.max(curCharX - 10, Math.min(curCharX + 92, pt.x));
      const comfortY = Math.min(layout.kbCenterY + 6, pt.y);
      this.rightHand.tx = comfortX;
      this.rightHand.ty = comfortY;
      this.rightHand.lastAt = now;
      this.rightHand.squash = 1;
      this.rightHand.heldVks.add(vk);
    } else {
      // Cozy two-handed typing with gentle micro-sway (±5.5°)
      this.bodyTiltTarget = normX * 0.095;
      this.bodyShiftTarget = normX * (layout.is108 ? 22 : 13);
      const comfortX =
        charX +
        this.bodyShiftTarget +
        Math.max(-76, Math.min(76, (pt.x - charX) * 0.78));
      const comfortY = Math.min(layout.kbCenterY + 10, pt.y);
      if (isLeftSide) {
        this.leftHand.tx = comfortX;
        this.leftHand.ty = comfortY;
        this.leftHand.lastAt = now;
        this.leftHand.squash = 1;
        this.leftHand.heldVks.add(vk);
      } else {
        this.rightHand.tx = comfortX;
        this.rightHand.ty = comfortY;
        this.rightHand.lastAt = now;
        this.rightHand.squash = 1;
        this.rightHand.heldVks.add(vk);
      }
    }
  }

  public onKeyUp(vk: number): void {
    const now = performance.now();
    this.leftHand.heldVks.delete(vk);
    this.rightHand.heldVks.delete(vk);
    if (this.tail.heldVks.has(vk)) {
      this.tail.heldVks.delete(vk);
      if (this.tail.heldVks.size === 0) {
        this.tail.releaseAt = now;
      }
    }
  }

  private spawnParticles(x: number, y: number, count: number, onlyDrop: boolean): void {
    for (let i = 0; i < count; i++) {
      this.particles.push({
        x: x + (Math.random() - 0.5) * (onlyDrop ? 28 : 48),
        y: y + (Math.random() - 0.5) * 16,
        vx: (Math.random() - 0.5) * (onlyDrop ? 2.2 : 0.8),
        vy: -1.1 - Math.random() * 1.2,
        life: 1,
        kind: onlyDrop ? 'drop' : Math.random() > 0.45 ? 'heart' : 'drop',
      });
    }
  }

  private spawnSleepBubble(x: number, y: number, alsoZ: boolean): void {
    this.particles.push({
      x: x + (Math.random() - 0.5) * 6,
      y: y + (Math.random() - 0.5) * 4,
      vx: 0.16 + (Math.random() - 0.5) * 0.28,
      vy: -0.52 - Math.random() * 0.35,
      life: 1,
      maxLife: 1,
      size: 4.5 + Math.random() * 4.5,
      phase: Math.random() * Math.PI * 2,
      kind: 'bubble',
    });
    if (alsoZ) {
      this.particles.push({
        x: x + 10 + Math.random() * 8,
        y: y - 14,
        vx: 0.25 + Math.random() * 0.22,
        vy: -0.45 - Math.random() * 0.22,
        life: 1,
        maxLife: 1,
        size: 11 + Math.random() * 5,
        phase: Math.random() * Math.PI * 2,
        kind: 'z',
      });
    }
  }

  private spawnPopBubbles(x: number, y: number, count: number): void {
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
      const spd = 1.1 + Math.random() * 1.1;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 0.6,
        life: 0.72,
        maxLife: 0.72,
        size: 3.2 + Math.random() * 2.5,
        phase: Math.random() * Math.PI * 2,
        kind: 'bubble',
      });
    }
  }

  private spawnRageBurst(x: number, y: number): void {
    for (let i = 0; i < 4; i++) {
      const kind = i === 0 ? 'anger' : i === 1 ? 'spark' : 'drop';
      this.particles.push({
        x: x + (Math.random() - 0.5) * 28,
        y: y - 4 + (Math.random() - 0.5) * 10,
        vx: (Math.random() - 0.5) * 2.8,
        vy: -1.6 - Math.random() * 1.8,
        life: 1,
        maxLife: 1,
        size: 13 + Math.random() * 4,
        phase: Math.random() * Math.PI * 2,
        kind,
      });
    }
  }

  private spawnSteamPuff(x: number, y: number, side: -1 | 1): void {
    this.particles.push({
      x,
      y,
      vx: side * (0.9 + Math.random() * 0.55),
      vy: -0.55 - Math.random() * 0.4,
      life: 1,
      maxLife: 1,
      size: 6 + Math.random() * 3.5,
      phase: Math.random() * Math.PI * 2,
      kind: 'steam',
    });
  }

  public update(dt: number, now: number, layout: DaFeiYuLayout): void {
    this.bodyBob *= Math.exp(-12 * dt);

    const isHappy = !layout.privacyMode && layout.petEnergy > 0.25;
    const peekAmt = Math.max(0, Math.min(1, layout.peekAmount ?? 0));
    const isPeeking = peekAmt > 0.08;

    // Petting smoothly melts DaFeiYu out of desk-slam rage (zero abrupt 1-frame snap)!
    if (isHappy && this.isRaging(now)) {
      this.rageAborted = true;
      this.rageMeter = 0;
    }

    const rawRaging = !layout.privacyMode && !isPeeking && this.isRaging(now);
    if (rawRaging) {
      this.rageVisualElapsed = now - this.rageStartAt;
    } else if (this.rageWeight > 0.01) {
      this.rageVisualElapsed += dt * 1000;
    }

    // Smooth rageWeight envelope: 180ms fade-in, 440ms natural end fade-out, or smooth damped melt when petted!
    let targetRageWeight = 0;
    if (rawRaging) {
      const fadeIn = DaFeiYuRenderer.smoothstep(0, 180, this.rageVisualElapsed);
      const fadeOut = 1 - DaFeiYuRenderer.smoothstep(this.rageDurationMs - 440, this.rageDurationMs, this.rageVisualElapsed);
      targetRageWeight = fadeIn * fadeOut;
    }
    const rageLerpRate = rawRaging ? 18 : 10.5;
    this.rageWeight += (targetRageWeight - this.rageWeight) * (1 - Math.exp(-rageLerpRate * dt));
    if (this.rageWeight < 0.003 && !rawRaging) this.rageWeight = 0;

    const rageW = this.rageWeight;
    const isRaging = rageW > 0.12;
    const ragePose = rageW > 0.005 ? this.computeRageSlamPose(this.rageVisualElapsed) : { fistLift: 0, deskPress: 0, huffBlend: 0, tailSlam: 0 };

    // Smooth happy cheer weight so hands never snap at petEnergy == 0.25
    this.happyWeight += ((isHappy ? 1 : 0) - this.happyWeight) * (1 - Math.exp(-12 * dt));
    if (this.happyWeight < 0.003 && !isHappy) this.happyWeight = 0;

    // Cool down typing rage meter once the user pauses typing for >2.6s
    if (!rawRaging && now - this.lastStreakKeyAt > 2600 && this.rageMeter > 0) {
      this.rageMeter = Math.max(0, this.rageMeter - dt * 0.22);
    }

    // Sleep & bubble-blowing state update (待机睡着吐泡泡)
    const rawSleep =
      !layout.privacyMode && !isPeeking
        ? Math.max(0, Math.min(1, layout.sleepAmount ?? (layout.asleep ? 1 : 0)))
        : 0;
    const sleepP = rawSleep * (1 - rageW) * (1 - this.happyWeight);
    const isSleeping = sleepP > 0.30;
    if (rawSleep > 0.35 && !rawRaging && !isHappy) {
      this.prevAsleep = true;
      this.sleepBreathPhase = (this.sleepBreathPhase + dt * 1.55) % (Math.PI * 2);
      const breathWave = (Math.sin(this.sleepBreathPhase) + 1) * 0.5;
      const targetBubble =
        sleepP > 0.50 ? (0.30 + 0.70 * breathWave) * DaFeiYuRenderer.smoothstep(0.45, 0.90, sleepP) : 0;
      this.sleepBubbleSize += (targetBubble - this.sleepBubbleSize) * (1 - Math.exp(-5.5 * dt));

      if (sleepP > 0.62 && now >= this.nextSleepBubbleAt) {
        const gBub = this.computeGeom(now, layout);
        const mouthWorld = gBub.spritePointToWorld(0.535, 0.562);
        this.spawnSleepBubble(mouthWorld.x, mouthWorld.y, Math.random() < 0.45);
        this.nextSleepBubbleAt = now + 1250 + Math.random() * 850;
      }
    } else {
      if (this.prevAsleep && !layout.privacyMode && !isPeeking && !rawRaging) {
        this.onWakeFromSleep(now, layout);
      }
      this.prevAsleep = false;
      this.sleepBubbleSize *= Math.exp(-9 * dt);
      if (this.sleepBubbleSize < 0.008) this.sleepBubbleSize = 0;
    }

    // Wake-up yawn envelope (醒来打哈欠: smooth inhale -> gentle stretch hold -> soft exhale close)
    const yawnElapsed = now - this.yawnStartAt;
    let targetYawn = 0;
    if (
      !layout.privacyMode &&
      !isPeeking &&
      !rawRaging &&
      yawnElapsed >= 0 &&
      yawnElapsed < this.yawnDurationMs
    ) {
      const u = yawnElapsed / this.yawnDurationMs;
      const s = DaFeiYuRenderer.smoothstep;
      targetYawn =
        u < 0.28
          ? s(0, 0.28, u)
          : u < 0.70
            ? 1 - 0.05 * Math.sin(((u - 0.28) / 0.42) * Math.PI * 2)
            : 1 - s(0.70, 1.0, u);
    }
    const yawnLerp = targetYawn > this.yawnAmount ? 16 : 11;
    this.yawnAmount += (targetYawn * (1 - rageW) - this.yawnAmount) * (1 - Math.exp(-yawnLerp * dt));
    if (this.yawnAmount < 0.004 && targetYawn === 0) this.yawnAmount = 0;
    const isYawning = this.yawnAmount > 0.05;

    // Desk-slam rage 3-beat impact events + steam puffs (拍桌暴怒, aligned to continuous strike bottoms)
    if (rawRaging) {
      const slamBeats = [424, 1004, 1584];
      while (
        this.rageSlamIndex < slamBeats.length &&
        this.rageVisualElapsed >= slamBeats[this.rageSlamIndex]
      ) {
        this.rageSlamIndex += 1;
        this.bodyBob = 1.18;
        this.leftHand.squash = 1.12;
        this.rightHand.squash = 1.12;
        this.tail.squash = 1.12;
        layout.onDeskSlam?.(1.0);

        const lx = layout.kbCenterX - (layout.is108 ? 64 : 48);
        const rx = layout.kbCenterX + (layout.is108 ? 58 : 44);
        const ty = layout.kbCenterY - 2;
        const tailX = layout.kbCenterX + layout.kbWidth * 0.36;
        this.ripples.push({ x: lx, y: ty, r: 8, life: 1, color: '#ff6b6b' });
        this.ripples.push({ x: rx, y: ty, r: 8, life: 1, color: '#ff6b6b' });
        this.ripples.push({ x: tailX, y: ty, r: 6, life: 0.95, color: '#67d8ff' });
        this.spawnRageBurst((lx + rx) * 0.5, ty - 6);
      }

      if (this.rageVisualElapsed >= 2060 && now >= this.nextRageSteamAt) {
        const gSteam = this.computeGeom(now, layout);
        const cheekL = gSteam.spritePointToWorld(0.32, 0.54);
        const cheekR = gSteam.spritePointToWorld(0.68, 0.54);
        this.spawnSteamPuff(cheekL.x, cheekL.y, -1);
        this.spawnSteamPuff(cheekR.x, cheekR.y, 1);
        this.nextRageSteamAt = now + 320;
      }
    }
    const shakeAmp = (1 - ragePose.huffBlend * 0.62) * 3.0 * rageW;
    const targetShake = shakeAmp > 0.02 ? Math.sin(now * 0.082) * shakeAmp : 0;
    this.rageShakeX += (targetShake - this.rageShakeX) * (1 - Math.exp(-24 * dt));

    const isTyping =
      !layout.privacyMode &&
      rageW < 0.35 &&
      (now - this.lastKeyAt < 550 ||
        this.tail.heldVks.size > 0 ||
        this.leftHand.heldVks.size > 0 ||
        this.rightHand.heldVks.size > 0);
    const mouseMode =
      !layout.privacyMode &&
      !isHappy &&
      rageW < 0.35 &&
      sleepP < 0.35 &&
      (layout.mouseLeft || layout.mouseRight || now - layout.mouseActiveAt < 900);
    this.mouseWeight += ((mouseMode ? 1 : 0) - this.mouseWeight) * (1 - Math.exp(-12 * dt));
    if (this.mouseWeight < 0.003 && !mouseMode) this.mouseWeight = 0;

    const handBusy = mouseMode || isTyping || isHappy || rageW > 0.15;
    const targetYawnHand = handBusy ? 0 : this.yawnAmount;
    this.yawnHandWeight += (targetYawnHand - this.yawnHandWeight) * (1 - Math.exp(-14 * dt));
    if (this.yawnHandWeight < 0.003 && targetYawnHand === 0) this.yawnHandWeight = 0;

    // 1) Calm 2.8s typing-speed window + hysteresis-locked blush mood (min 2.2s dwell, zero flicker!)
    while (this.keyTimes.length && now - this.keyTimes[0] > 2800) {
      this.keyTimes.shift();
    }
    const typingCPS = this.keyTimes.length / 2.8;
    const heatTarget = layout.privacyMode
      ? 0
      : Math.min(1, Math.max(0, (typingCPS - 2.4) / 5.4));
    if (heatTarget > this.typingHeat) {
      this.typingHeat += (heatTarget - this.typingHeat) * (1 - Math.exp(-2.2 * dt));
    } else {
      this.typingHeat += (heatTarget - this.typingHeat) * (1 - Math.exp(-0.65 * dt));
    }

    const dwell = now - this.moodChangedAt;
    if (this.moodTier === 0) {
      if (this.typingHeat >= 0.40 && dwell >= 1400) {
        this.moodTier = 1;
        this.moodChangedAt = now;
      }
    } else if (this.moodTier === 1) {
      if (this.typingHeat >= 0.78 && dwell >= 1800) {
        this.moodTier = 2;
        this.moodChangedAt = now;
      } else if (this.typingHeat < 0.22 && dwell >= 2200) {
        this.moodTier = 0;
        this.moodChangedAt = now;
      }
    } else if (this.moodTier === 2) {
      if (this.typingHeat < 0.55 && dwell >= 2200) {
        this.moodTier = 1;
        this.moodChangedAt = now;
      }
    }

    const targetBlush = Math.max(
      this.typingHeat * 0.92,
      this.happyWeight * 0.48,
      layout.privacyMode ? 0.46 : 0,
      rageW * 1.0,
      this.rageMeter * 0.55,
      this.yawnAmount * 0.35,
      this.moodTier === 1 ? 0.55 : this.moodTier === 2 ? 0.85 : 0,
    );
    this.blushLevel += (targetBlush - this.blushLevel) * (1 - Math.exp(-3.6 * dt));

    // Natural calm blinking every 4.5 - 7.2s
    if (now >= this.nextBlinkAt) {
      this.blinkUntil = now + 135;
      this.nextBlinkAt = now + 4500 + Math.random() * 2700;
    }

    // Smooth sprite expression crossfade state
    const isQuickBlink = now < this.blinkUntil;
    let nextExpr: 'idle' | 'blink' | 'shy' | 'happy' = 'idle';
    if (layout.privacyMode) nextExpr = 'blink';
    else if (rageW > 0.35) nextExpr = 'idle';
    else if (sleepP > 0.38 || this.yawnAmount > 0.14) nextExpr = 'blink';
    else if (isHappy || this.moodTier === 2) nextExpr = 'happy';
    else if (this.moodTier === 1) nextExpr = 'shy';
    else if (isQuickBlink) nextExpr = 'blink';

    if (nextExpr !== this.activeExprKey) {
      const quickBlinkEdge =
        (isQuickBlink && this.activeExprKey === 'idle' && sleepP < 0.2 && this.yawnAmount < 0.1) ||
        (this.lastExprWasQuickBlink && nextExpr === 'idle');
      this.prevExprKey = this.activeExprKey;
      this.activeExprKey = nextExpr;
      this.lastExprWasQuickBlink = isQuickBlink && sleepP < 0.2 && this.yawnAmount < 0.1;
      this.exprFade = quickBlinkEdge ? 1 : 0.08;
    }
    if (this.exprFade < 1) {
      this.exprFade = Math.min(1, this.exprFade + dt * 7.5);
    }

    const charX = layout.is108 ? 268 : 192;
    if (isHappy && Math.random() < 0.06) {
      this.spawnParticles(charX + this.bodyShiftX, 120, 1, false);
    } else if (
      !layout.privacyMode &&
      rageW < 0.1 &&
      !isSleeping &&
      this.moodTier === 2 &&
      Math.random() < 0.025
    ) {
      this.spawnParticles(charX + this.bodyShiftX, 124, 1, false);
    }

    // 2) Continuous blended body spring physics (zero step-jumps across sleep/yawn/rage/mouse/typing!)
    if (isPeeking) {
      this.bodyShiftTarget = 0;
      this.bodyTiltTarget = Math.sin(now * 0.0026) * 0.025;
      this.bodyDiveTarget = 0;
    } else if (layout.privacyMode) {
      this.bodyShiftTarget = 0;
      const shySway =
        Math.sin(now * 0.0042) * 0.032 +
        (now - layout.privacyTypingAt < 240 ? Math.sin(now * 0.04) * 0.024 : 0);
      this.bodyTiltTarget = shySway;
      this.bodyDiveTarget = 0;
    } else {
      const baseMouseShift = (layout.is108 ? -125 : -38) + (layout.mouseNX - 0.5) * 12;
      if (!isTyping || rageW > 0.2 || sleepP > 0.25) {
        this.bodyShiftTarget = baseMouseShift * this.mouseWeight * (1 - rageW) * (1 - sleepP);
      }

      const sleepTilt = 0.068 + Math.sin(this.sleepBreathPhase * 0.5) * 0.022;
      const sleepDive = 7.5 + Math.sin(this.sleepBreathPhase) * 1.8;
      const yawnTilt = -0.052 * this.yawnAmount * (1 - this.mouseWeight);
      const yawnDive = -6.5 * this.yawnAmount * (1 - this.mouseWeight);
      const rageHuff = Math.sin(now * 0.024) * 2.8 * ragePose.huffBlend;
      const rageDive =
        -6.5 * ragePose.fistLift +
        8.2 * (1 - ragePose.fistLift) * (1 - ragePose.huffBlend) +
        (3.2 + rageHuff) * ragePose.huffBlend;
      const rageTilt =
        Math.sin(now * 0.038) * 0.065 * (1 - ragePose.huffBlend * 0.55);

      const awakeIdleOrMouseTilt = isTyping ? this.bodyTiltTarget : -0.10 * this.mouseWeight;
      const awakeDive = 8.0 * this.mouseWeight + yawnDive;

      const blendedCalmTilt = awakeIdleOrMouseTilt * (1 - sleepP) + sleepTilt * sleepP + yawnTilt * (1 - sleepP);
      const blendedCalmDive = awakeDive * (1 - sleepP) + sleepDive * sleepP;

      this.bodyTiltTarget = blendedCalmTilt * (1 - rageW) + rageTilt * rageW;
      this.bodyDiveTarget = blendedCalmDive * (1 - rageW) + rageDive * rageW;
    }

    [this.bodyShiftX, this.bodyShiftVel] = DaFeiYuRenderer.stepCriticallyDamped(
      this.bodyShiftX,
      this.bodyShiftVel,
      this.bodyShiftTarget,
      12.5,
      dt,
    );
    [this.bodyTilt, this.bodyTiltVel] = DaFeiYuRenderer.stepCriticallyDamped(
      this.bodyTilt,
      this.bodyTiltVel,
      this.bodyTiltTarget,
      13.0,
      dt,
    );
    [this.bodyDiveY, this.bodyDiveVel] = DaFeiYuRenderer.stepCriticallyDamped(
      this.bodyDiveY,
      this.bodyDiveVel,
      this.bodyDiveTarget,
      12.0,
      dt,
    );

    // 2a) Follow the pointer between glances at keys and tail slap targets.
    const lastClickTs = Math.max(this.lastMouseClickAt, layout.mouseClickAt || -10000);
    const activeMouseClick =
      !layout.privacyMode &&
      !isHappy &&
      !isPeeking &&
      !isSleeping &&
      !isRaging &&
      (layout.mouseLeft || layout.mouseRight || now - lastClickTs < 950);
    const activeKeyGaze =
      !layout.privacyMode &&
      !isHappy &&
      !isPeeking &&
      !isSleeping &&
      !isRaging &&
      (now - this.lastKeyGazeAt < 950 ||
        this.leftHand.heldVks.size > 0 ||
        this.rightHand.heldVks.size > 0 ||
        this.tail.heldVks.size > 0);

    let gazeTarget =
      !layout.privacyMode && !isHappy && !isSleeping && !isRaging ? layout.cursor : null;
    if (activeKeyGaze && (!activeMouseClick || this.lastKeyGazeAt > lastClickTs)) {
      gazeTarget = { x: this.lastKeyPtX, y: this.lastKeyPtY };
    } else if (
      !gazeTarget &&
      !isPeeking &&
      !isSleeping &&
      !isRaging &&
      (activeMouseClick || mouseMode)
    ) {
      gazeTarget = { x: layout.mouseBtnX, y: layout.mouseBtnY };
    }

    let gazeTx = 0;
    let gazeTy = 0;
    if (gazeTarget) {
      const g = this.computeGeom(now, layout);
      const eyeWorld = g.spritePointToWorld(0.49, 0.495);
      const wdx = gazeTarget.x - eyeWorld.x;
      const wdy = gazeTarget.y - eyeWorld.y;
      const c = Math.cos(-this.bodyTilt);
      const s = Math.sin(-this.bodyTilt);
      const localDx = wdx * c - wdy * s;
      const localDy = wdx * s + wdy * c;
      gazeTx = Math.max(-4.6, Math.min(4.6, localDx / 21));
      gazeTy = Math.max(-4.3, Math.min(4.3, localDy / 29));
    }

    const gazeRate = gazeTarget ? 22 : 9.0;
    const gazeLerp = 1 - Math.exp(-gazeRate * dt);
    this.eyeGazeX += (gazeTx - this.eyeGazeX) * gazeLerp;
    this.eyeGazeY += (gazeTy - this.eyeGazeY) * gazeLerp;

    // 2b) Whale tail physics (smoothly blended wag speed & continuous rage tail-slam arc!)
    const gTail = this.computeGeom(now, layout);
    const tailRoot = gTail.spritePointToWorld(0.56, 0.785);
    const calmWagSpeed =
      (isHappy ? 0.015 : this.typingHeat > 0.45 ? 0.014 : isTyping ? 0.0082 : 0.0042) * (1 - sleepP) +
      0.0020 * sleepP;
    const wagSpeed = calmWagSpeed * (1 - rageW) + 0.021 * rageW;
    const wagRate = wagSpeed * 1000;
    this.tail.wagPhaseX = (this.tail.wagPhaseX + dt * wagRate) % (Math.PI * 2);
    this.tail.wagPhaseY = (this.tail.wagPhaseY + dt * wagRate * 1.15) % (Math.PI * 2);
    const calmWagAmp =
      (isHappy ? 0.34 : 0.16 + this.typingHeat * 0.16) * (1 - sleepP) + 0.08 * sleepP;
    const idleWag = Math.sin(this.tail.wagPhaseX) * (calmWagAmp * (1 - rageW) + 0.36 * rageW);
    const maxIdleOffX = Math.max(54, Math.min(86, layout.logicalW - 26 - tailRoot.x));
    const idleOffX = maxIdleOffX + Math.sin(this.tail.wagPhaseX) * (9 - 5 * sleepP);
    const idleOffY =
      -36 +
      Math.cos(this.tail.wagPhaseY) * (7 - 3.5 * sleepP) -
      this.yawnAmount * 14 +
      sleepP * 10;

    let normalTailPhase = 0;
    const tailAge = Math.max(0, now - this.tail.slapAt);
    const holdingSlap =
      !layout.privacyMode &&
      sleepP < 0.5 &&
      (this.tail.heldVks.size > 0 || (this.tail.slapAt > 0 && tailAge < 260));
    if (holdingSlap) {
      normalTailPhase = Math.min(1, tailAge / 65);
    } else if (!layout.privacyMode && sleepP < 0.5 && this.tail.slapAt > 0) {
      const holdEnd = Math.max(this.tail.slapAt + 260, this.tail.releaseAt);
      const retElapsed = Math.max(0, now - holdEnd);
      normalTailPhase = Math.max(0, 1 - retElapsed / 220);
    }

    if (rageW > 0.05 && ragePose.tailSlam > 0.01) {
      this.tail.slapTargetX = layout.kbCenterX + layout.kbWidth * 0.36;
      this.tail.slapTargetY = layout.kbCenterY - 2;
    }
    const targetPhase = normalTailPhase * (1 - rageW) + ragePose.tailSlam * rageW;
    this.tail.phase += (targetPhase - this.tail.phase) * (1 - Math.exp(-30 * dt));
    if (this.tail.phase < 0.002 && targetPhase < 0.002) this.tail.phase = 0;

    const slapOffX = this.tail.slapTargetX - tailRoot.x;
    const slapOffY = this.tail.slapTargetY - tailRoot.y;
    const targetRelX = idleOffX + (slapOffX - idleOffX) * this.tail.phase;
    const targetRelY = idleOffY + (slapOffY - idleOffY) * this.tail.phase;
    const tLerp = 1 - Math.exp(-36 * dt);
    this.tail.relX += (targetRelX - this.tail.relX) * tLerp;
    this.tail.relY += (targetRelY - this.tail.relY) * tLerp;
    this.tail.squash *= Math.exp(-11 * dt);
    this.tail.activeWag = idleWag * (1 - this.tail.phase) + -0.08 * this.tail.phase;

    // 3) Ripples & particles
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const rp = this.ripples[i];
      rp.r += 64 * dt;
      rp.life -= 2.2 * dt;
      if (rp.life <= 0) this.ripples.splice(i, 1);
    }
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      const step60 = dt * 60;
      if (p.kind === 'bubble') {
        const ph = (p.phase ?? 0) + dt * 3.4;
        p.phase = ph;
        p.x += (p.vx + Math.sin(ph) * 0.42) * step60;
        p.y += p.vy * step60;
        p.life -= 0.01 * step60;
      } else if (p.kind === 'z') {
        const ph = (p.phase ?? 0) + dt * 2.4;
        p.phase = ph;
        p.x += (p.vx + Math.sin(ph) * 0.35) * step60;
        p.y += p.vy * step60;
        p.life -= 0.009 * step60;
      } else if (p.kind === 'steam') {
        p.x += p.vx * step60;
        p.y += p.vy * step60;
        p.vx *= Math.exp(-2.2 * dt);
        p.size = (p.size ?? 7) + 6.5 * dt;
        p.life -= 0.02 * step60;
      } else {
        p.x += p.vx * step60;
        p.y += p.vy * step60;
        if (p.kind === 'anger' || p.kind === 'spark') {
          p.vy += 0.055 * step60;
        }
        p.life -= 0.022 * step60;
      }
      if (p.life <= 0) this.particles.splice(i, 1);
    }
  }

  private computeGeom(now: number, layout: DaFeiYuLayout) {
    const charX = layout.is108 ? 268 : 192;
    const baseCharY = layout.is108 ? 366 : 364;
    const breath = Math.sin(now * 0.0034) * 2.2 + this.bodyBob * 3.8 + this.bodyDiveY;
    const charCenterX = charX + this.bodyShiftX + this.rageShakeX;
    const charBaseY = baseCharY + breath;
    const drawW = layout.is108 ? 268 : 262;
    const drawH = drawW * (278 / 224);
    const pivotOff = 48;
    const pivotY = charBaseY - pivotOff;

    const spritePointToWorld = (normX: number, normY: number) => {
      const lx = (normX - 0.5) * drawW;
      const ly = normY * drawH - drawH + pivotOff;
      const c = Math.cos(this.bodyTilt);
      const s = Math.sin(this.bodyTilt);
      return {
        x: charCenterX + lx * c - ly * s,
        y: pivotY + lx * s + ly * c,
      };
    };

    return {
      charCenterX,
      charBaseY,
      drawW,
      drawH,
      pivotOff,
      pivotY,
      spritePointToWorld,
    };
  }

  private ensureHairBangsCanvas(img: HTMLImageElement): HTMLCanvasElement | null {
    if (this.hairBangsAttempted) return this.hairBangsCanvas;
    if (!img.complete || img.naturalWidth <= 0) return null;
    this.hairBangsAttempted = true;
    try {
      const cropX = 60;
      const cropY = 105;
      const cropW = 102;
      const cropH = 42;
      const srcCanvas = document.createElement('canvas');
      srcCanvas.width = 224;
      srcCanvas.height = 278;
      const sctx = srcCanvas.getContext('2d', { willReadFrequently: true });
      if (!sctx) return null;
      sctx.drawImage(img, 0, 0, 224, 278);
      const idata = sctx.getImageData(cropX, cropY, cropW, cropH);
      const d = idata.data;
      for (let ly = 0; ly < cropH; ly++) {
        const y = cropY + ly;
        for (let lx = 0; lx < cropW; lx++) {
          const x = cropX + lx;
          const idx = (ly * cropW + lx) * 4;
          const r = d[idx];
          const g = d[idx + 1];
          const b = d[idx + 2];
          const a = d[idx + 3];
          const inCenterBangs =
            (x >= 96 && x <= 122 && y <= 137) || (x >= 100 && x <= 118 && y <= 141);
          const inOuterHair = (x <= 69 || x >= 149) && y <= 145;
          const isHairPixel =
            a > 90 && ((r < 175 && b >= r - 6) || (r < 125 && g < 120 && b < 165));
          if (!((inCenterBangs || inOuterHair) && isHairPixel)) {
            d[idx + 3] = 0;
          }
        }
      }
      const out = document.createElement('canvas');
      out.width = cropW;
      out.height = cropH;
      const octx = out.getContext('2d');
      if (!octx) return null;
      octx.putImageData(idata, 0, 0);
      this.hairBangsCanvas = out;
      return out;
    } catch {
      return null;
    }
  }

  private traceClosedSpline(
    ctx: CanvasRenderingContext2D,
    pts: ReadonlyArray<readonly [number, number]>,
  ): void {
    const n = pts.length;
    if (n < 3) return;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 0; i < n; i++) {
      const p0 = pts[(i - 1 + n) % n];
      const p1 = pts[i];
      const p2 = pts[(i + 1) % n];
      const p3 = pts[(i + 2) % n];
      const cp1x = p1[0] + (p2[0] - p0[0]) / 6;
      const cp1y = p1[1] + (p2[1] - p0[1]) / 6;
      const cp2x = p2[0] - (p3[0] - p1[0]) / 6;
      const cp2y = p2[1] - (p3[1] - p1[1]) / 6;
      ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, p2[0], p2[1]);
    }
    ctx.closePath();
  }

  /**
   * Draws Live2D-style moving sapphire eyes in native 224x278 sprite space when looking toward mouse/keyboard.
   * Smoothly crossfades to 100% original untouched sprite pixels when looking straight ahead at rest.
   */
  private renderLiveEyes(
    ctx: CanvasRenderingContext2D,
    gazeX: number,
    gazeY: number,
    idleImg: HTMLImageElement,
  ): void {
    const gazeMag = Math.hypot(gazeX, gazeY);
    const alpha = Math.min(1, gazeMag / 0.55);
    if (alpha <= 0.02) return;

    const eyes: Array<{
      side: -1 | 1;
      ix: number;
      iy: number;
      irx: number;
      iry: number;
      pts: ReadonlyArray<readonly [number, number]>;
    }> = [
      {
        side: -1,
        ix: 84.5,
        iy: 137.4,
        irx: 9.7,
        iry: 10.2,
        pts: [
          [69.8, 132.8],
          [76.0, 128.0],
          [85.0, 127.4],
          [93.5, 129.4],
          [97.2, 134.5],
          [95.5, 143.5],
          [89.0, 147.2],
          [80.0, 147.2],
          [72.5, 143.8],
          [69.8, 138.0],
        ],
      },
      {
        side: 1,
        ix: 133.5,
        iy: 137.2,
        irx: 9.8,
        iry: 10.2,
        pts: [
          [120.8, 134.5],
          [124.5, 129.2],
          [133.5, 127.2],
          [142.5, 128.0],
          [148.2, 132.8],
          [148.2, 138.0],
          [145.5, 143.8],
          [138.0, 147.2],
          [129.0, 147.2],
          [122.5, 143.5],
        ],
      },
    ];

    ctx.save();
    ctx.globalAlpha = alpha;

    for (const e of eyes) {
      ctx.save();
      this.traceClosedSpline(ctx, e.pts);
      ctx.clip();

      // 1) Warm anime sclera + cool-lavender upper-lash cast shadow
      const scleraGrad = ctx.createLinearGradient(0, 127, 0, 146);
      scleraGrad.addColorStop(0.0, '#c0b4c8');
      scleraGrad.addColorStop(0.28, '#e8dce2');
      scleraGrad.addColorStop(0.58, '#f6ecf0');
      scleraGrad.addColorStop(1.0, '#faf3f5');
      ctx.fillStyle = scleraGrad;
      ctx.fillRect(e.ix - 18, 125, 36, 25);

      // 2) Moving ocean-sapphire iris (matched 1:1 to notail_idle.png)
      const icx = e.ix + gazeX;
      const icy = e.iy + gazeY;
      const irx = e.irx;
      const iry = e.iry;

      ctx.fillStyle = '#1a2446';
      ctx.beginPath();
      ctx.ellipse(icx, icy, irx, iry, 0, 0, Math.PI * 2);
      ctx.fill();

      const irisGrad = ctx.createLinearGradient(icx, icy - iry * 0.92, icx, icy + iry * 0.92);
      irisGrad.addColorStop(0.0, '#162654');
      irisGrad.addColorStop(0.36, '#28407c');
      irisGrad.addColorStop(0.66, '#5898ca');
      irisGrad.addColorStop(0.88, '#b6e4f6');
      irisGrad.addColorStop(1.0, '#90b8cc');
      ctx.fillStyle = irisGrad;
      ctx.beginPath();
      ctx.ellipse(icx, icy, irx * 0.91, iry * 0.91, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(164, 226, 248, 0.62)';
      ctx.beginPath();
      ctx.ellipse(icx, icy + iry * 0.44, irx * 0.62, iry * 0.30, 0, 0, Math.PI * 2);
      ctx.fill();

      // Deep central pupil with subtle gaze parallax
      const pcx = icx + gazeX * 0.22;
      const pcy = icy + gazeY * 0.22 - 0.4;
      const prx = irx * 0.42;
      const pry = iry * 0.46;
      ctx.fillStyle = 'rgba(10, 30, 74, 0.92)';
      ctx.beginPath();
      ctx.ellipse(pcx, pcy, prx, pry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(4, 18, 52, 0.96)';
      ctx.beginPath();
      ctx.ellipse(pcx, pcy, prx * 0.52, pry * 0.52, 0, 0, Math.PI * 2);
      ctx.fill();

      // Soft upper-lash shadow across top of iris
      ctx.fillStyle = 'rgba(18, 28, 64, 0.40)';
      ctx.beginPath();
      ctx.ellipse(icx, icy - iry * 0.72, irx * 0.95, iry * 0.48, 0, 0, Math.PI * 2);
      ctx.fill();

      // Glossy starlight catchlights
      const hlX = icx + (e.side === -1 ? 0.6 : -0.3);
      const hlY = icy - iry * 0.50;
      ctx.fillStyle = 'rgba(244, 250, 255, 0.97)';
      ctx.beginPath();
      ctx.arc(hlX, hlY, 2.1, 0, Math.PI * 2);
      ctx.fill();

      const hl2X = icx + (e.side === -1 ? -3.4 : 3.4);
      const hl2Y = icy + iry * 0.30;
      ctx.fillStyle = 'rgba(235, 250, 255, 0.78)';
      ctx.beginPath();
      ctx.arc(hl2X, hl2Y, 0.85, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }

    // Re-composite exact center bangs & outer side hair ON TOP of eye sockets!
    const bangs = this.ensureHairBangsCanvas(idleImg);
    if (bangs) {
      ctx.drawImage(bangs, 60, 105);
    }

    ctx.restore();
  }

  /** Draws yawn mouth + sleepy corner tears in native 224x278 sprite space. */
  private renderYawnOverlay(ctx: CanvasRenderingContext2D, openAmt: number): void {
    const a = Math.max(0, Math.min(1, openAmt));
    if (a <= 0.04) return;
    ctx.save();
    // Softly blend over the closed tiny smile line at (110, 155)
    ctx.fillStyle = `rgba(252, 236, 231, ${Math.min(0.95, a * 1.25).toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(110, 154.8, 10.5, 5.8, 0, 0, Math.PI * 2);
    ctx.fill();

    // Rounded cozy yawning mouth + warm pink tongue
    const rx = 2.8 + a * 5.8;
    const ry = 1.6 + a * 8.2;
    const my = 155.2 + a * 1.2;
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(110, my, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#9e3e58';
    ctx.fill();
    ctx.clip();

    // Soft pink tongue at bottom of yawn mouth
    ctx.fillStyle = '#f79eb2';
    ctx.beginPath();
    ctx.ellipse(110, my + ry * 0.58, rx * 0.92, ry * 0.72, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = 'rgba(92, 42, 58, 0.85)';
    ctx.lineWidth = 1.35;
    ctx.beginPath();
    ctx.ellipse(110, my, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Tiny glistening sleepy teardrops at outer corners of both closed eyes
    if (a > 0.42) {
      const ta = Math.min(1, (a - 0.42) / 0.35);
      ctx.save();
      ctx.globalAlpha = ta * 0.92;
      for (const [tx, ty, rot] of [
        [70.5, 144.2, -0.35],
        [147.5, 144.2, 0.35],
      ] as const) {
        ctx.fillStyle = 'rgba(156, 224, 255, 0.92)';
        ctx.strokeStyle = 'rgba(54, 118, 178, 0.55)';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.ellipse(tx, ty, 3.2, 2.3, rot, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(tx - 0.8, ty - 0.6, 0.9, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    ctx.restore();
  }

  /** Draws inflating/wobbling anime sleep snot/mouth bubble in native 224x278 sprite space. */
  private renderSleepBubbleOverlay(ctx: CanvasRenderingContext2D, bubbleAmt: number, now: number): void {
    if (bubbleAmt <= 0.03) return;
    const r = 3.5 + bubbleAmt * 14.5;
    const wobbleX = Math.sin(now * 0.0028) * 1.4 * bubbleAmt;
    const wobbleY = Math.cos(now * 0.0034) * 1.1 * bubbleAmt;
    const cx = 116 + r * 0.68 + wobbleX;
    const cy = 152 - r * 0.32 + wobbleY;

    ctx.save();
    const grad = ctx.createRadialGradient(cx - r * 0.28, cy - r * 0.28, r * 0.1, cx, cy, r);
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.52)');
    grad.addColorStop(0.55, 'rgba(168, 232, 255, 0.28)');
    grad.addColorStop(0.88, 'rgba(116, 204, 255, 0.45)');
    grad.addColorStop(1, 'rgba(195, 242, 255, 0.72)');

    ctx.fillStyle = grad;
    ctx.strokeStyle = 'rgba(128, 214, 255, 0.85)';
    ctx.lineWidth = 1.35;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Glossy crescent specular highlight
    ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
    ctx.beginPath();
    ctx.ellipse(cx - r * 0.34, cy - r * 0.34, r * 0.26, r * 0.14, -0.65, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
    ctx.beginPath();
    ctx.arc(cx + r * 0.32, cy + r * 0.32, Math.max(0.9, r * 0.09), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /** Draws fierce V-eyebrows, pulsing red cross-vein (💢), and smooth shouting->pouting mouth in 224x278 sprite space. */
  private renderRageFaceOverlay(
    ctx: CanvasRenderingContext2D,
    weight: number,
    huffBlend: number,
    now: number,
  ): void {
    const a = Math.max(0, Math.min(1, weight));
    if (a <= 0.02) return;

    ctx.save();
    ctx.globalAlpha *= a;

    // 1) Sharp V-shaped angry eyebrows above eyes (smoothly lowering with weight)
    const browDrop = 2.5 * a;
    ctx.strokeStyle = '#1b2448';
    ctx.lineWidth = 3.1;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(71, 120 + browDrop);
    ctx.quadraticCurveTo(84, 124 + browDrop, 97, 129.2 + browDrop);
    ctx.moveTo(148, 120 + browDrop);
    ctx.quadraticCurveTo(135, 124 + browDrop, 122, 129.2 + browDrop);
    ctx.stroke();

    // 2) Angry mouth: smooth crossfade between shouting open mouth and grumpy "∧" pout
    ctx.fillStyle = 'rgba(252, 234, 229, 0.95)';
    ctx.beginPath();
    ctx.ellipse(110, 155, 11.5, 6.5, 0, 0, Math.PI * 2);
    ctx.fill();

    const shoutAlpha = Math.max(0, 1 - huffBlend);
    if (shoutAlpha > 0.03) {
      const shoutPulse = (0.85 + Math.abs(Math.sin(now * 0.024)) * 0.20) * shoutAlpha;
      const rx = 1.8 + 5.8 * shoutPulse;
      const ry = 1.2 + 5.2 * shoutPulse;
      ctx.save();
      ctx.globalAlpha *= Math.min(1, shoutAlpha * 1.25);
      ctx.beginPath();
      ctx.moveTo(110 - rx, 156.5);
      ctx.quadraticCurveTo(110, 156.5 - ry * 2.0, 110 + rx, 156.5);
      ctx.quadraticCurveTo(110, 156.5 + ry * 0.9, 110 - rx, 156.5);
      ctx.closePath();
      ctx.fillStyle = '#992c46';
      ctx.fill();
      ctx.clip();

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(110 - rx, 156.5 - ry * 1.15, rx * 2, 2.5);
      ctx.fillStyle = '#f58ca1';
      ctx.beginPath();
      ctx.ellipse(110, 156.5 + ry * 0.45, rx * 0.82, ry * 0.58, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      ctx.save();
      ctx.globalAlpha *= Math.min(1, shoutAlpha * 1.25);
      ctx.strokeStyle = '#5c2233';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(110 - rx, 156.5);
      ctx.quadraticCurveTo(110, 156.5 - ry * 2.0, 110 + rx, 156.5);
      ctx.quadraticCurveTo(110, 156.5 + ry * 0.9, 110 - rx, 156.5);
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
    }

    if (huffBlend > 0.03) {
      ctx.save();
      ctx.globalAlpha *= huffBlend;
      ctx.strokeStyle = '#6e2c3e';
      ctx.lineWidth = 2.0;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(103.5, 157.2);
      ctx.quadraticCurveTo(110, 151.8, 116.5, 157.2);
      ctx.stroke();
      ctx.restore();
    }

    // 3) Pulsing anime crimson cross-vein (💢) on upper-right hair/temple
    const pulse = (0.7 + 0.3 * a) * (1 + Math.sin(now * 0.026) * 0.14);
    ctx.save();
    ctx.translate(151, 108);
    ctx.scale(pulse, pulse);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 4.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const drawVeinPaths = () => {
      ctx.beginPath();
      ctx.moveTo(-2.2, -8.5);
      ctx.quadraticCurveTo(-2.2, -2.2, -8.5, -2.2);
      ctx.moveTo(2.2, -8.5);
      ctx.quadraticCurveTo(2.2, -2.2, 8.5, -2.2);
      ctx.moveTo(-2.2, 8.5);
      ctx.quadraticCurveTo(-2.2, 2.2, -8.5, 2.2);
      ctx.moveTo(2.2, 8.5);
      ctx.quadraticCurveTo(2.2, 2.2, 8.5, 2.2);
      ctx.stroke();
    };
    drawVeinPaths();
    ctx.strokeStyle = '#ff3b4e';
    ctx.lineWidth = 2.3;
    drawVeinPaths();
    ctx.restore();

    ctx.restore();
  }

  /** Layer 1 (drawn BEFORE keyboard & mouse): waist-anchored whale tail + BigFish sprite + Live2D eyes + soft blush. */
  public renderBody(
    ctx: CanvasRenderingContext2D,
    now: number,
    layout: DaFeiYuLayout,
    peekAmount = 0,
  ): void {
    const g = this.computeGeom(now, layout);
    const peekP = Math.max(0, Math.min(1, peekAmount));
    const isPeeking = peekP > 0.08;
    const rageW = !layout.privacyMode && !isPeeking ? this.rageWeight : 0;
    const ragePose =
      rageW > 0.02 ? this.computeRageSlamPose(this.rageVisualElapsed) : { fistLift: 0, deskPress: 0, huffBlend: 0, tailSlam: 0 };
    const isYawning = !layout.privacyMode && !isPeeking && this.yawnAmount > 0.04;

    if (peekP <= 0.35) {
      const tailRoot = g.spritePointToWorld(0.56, 0.785);
      const tipX = tailRoot.x + this.tail.relX;
      const tipY = tailRoot.y + this.tail.relY;
      ctx.save();
      if (peekP > 0.05) {
        ctx.globalAlpha *= Math.max(0, 1 - (peekP - 0.05) / 0.30);
      }
      this.drawWhaleTail(
        ctx,
        tailRoot.x,
        tailRoot.y,
        tipX,
        tipY,
        this.tail.phase,
        this.tail.activeWag,
        layout.logicalW,
        'back',
      );
      ctx.restore();
    }

    const sprites = this.ensureSprites();
    const exprKey = this.activeExprKey;
    const img = sprites[exprKey] || sprites.idle;
    const prevImg = sprites[this.prevExprKey] || img;
    if (img && img.complete && img.naturalWidth > 0) {
      ctx.save();
      if (peekP < 0.05) {
        ctx.beginPath();
        ctx.rect(0, 0, layout.logicalW, layout.kbCenterY - layout.kbHeight * 0.36);
        ctx.clip();
      }
      ctx.translate(g.charCenterX, g.pivotY);
      ctx.rotate(this.bodyTilt);
      const yawnStretchY = 1 + this.yawnAmount * 0.026;
      const yawnStretchX = 1 - this.yawnAmount * 0.015;
      ctx.scale(
        (1 + this.bodyBob * 0.022) * yawnStretchX,
        (1 - this.bodyBob * 0.018) * yawnStretchY,
      );

      if (this.exprFade < 0.995 && prevImg && prevImg !== img && prevImg.complete && prevImg.naturalWidth > 0) {
        ctx.drawImage(prevImg, -g.drawW * 0.5, -g.drawH + g.pivotOff, g.drawW, g.drawH);
        ctx.save();
        ctx.globalAlpha *= this.exprFade;
        ctx.drawImage(img, -g.drawW * 0.5, -g.drawH + g.pivotOff, g.drawW, g.drawH);
        ctx.restore();
      } else {
        ctx.drawImage(img, -g.drawW * 0.5, -g.drawH + g.pivotOff, g.drawW, g.drawH);
      }

      // Live2D eye gaze toward mouse/keyboard when eyes are open (smoothly faded during crossfade/rage)
      const idleEyeAlpha =
        (exprKey === 'idle' ? this.exprFade : this.prevExprKey === 'idle' ? 1 - this.exprFade : 0) *
        Math.max(0, 1 - rageW * 1.4);
      if (idleEyeAlpha > 0.03) {
        ctx.save();
        ctx.globalAlpha *= idleEyeAlpha;
        ctx.translate(-g.drawW * 0.5, -g.drawH + g.pivotOff);
        ctx.scale(g.drawW / 224, g.drawH / 278);
        this.renderLiveEyes(ctx, this.eyeGazeX, this.eyeGazeY, sprites.idle);
        ctx.restore();
      }

      // Soft natural watercolor cheek blush strictly BELOW her eyes
      if (this.blushLevel > 0.08) {
        const cheeks = [
          { x: (0.372 - 0.5) * g.drawW, y: 0.562 * g.drawH - g.drawH + g.pivotOff },
          { x: (0.616 - 0.5) * g.drawW, y: 0.562 * g.drawH - g.drawH + g.pivotOff },
        ];
        for (const ch of cheeks) {
          const rX = 11.5 + this.blushLevel * 4.5;
          const rY = 6.2 + this.blushLevel * 2.2;
          const grad = ctx.createRadialGradient(ch.x, ch.y, 1, ch.x, ch.y, rX);
          const gChannel = Math.round(110 - 34 * rageW);
          const bChannel = Math.round(148 - 40 * rageW);
          const centerAlpha = this.blushLevel * (0.46 + 0.16 * rageW);
          grad.addColorStop(0, `rgba(255, ${gChannel}, ${bChannel}, ${centerAlpha.toFixed(3)})`);
          grad.addColorStop(0.55, `rgba(255, 138, 170, ${(this.blushLevel * 0.24).toFixed(3)})`);
          grad.addColorStop(1, 'rgba(255, 140, 170, 0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.ellipse(ch.x, ch.y, rX, rY, 0, 0, Math.PI * 2);
          ctx.fill();

          if (this.blushLevel > 0.52) {
            const lineA = Math.min(1, (this.blushLevel - 0.52) / 0.40) * 0.36;
            ctx.strokeStyle = `rgba(235, 88, 132, ${lineA.toFixed(3)})`;
            ctx.lineWidth = 1.05;
            ctx.lineCap = 'round';
            ctx.beginPath();
            for (const ox of [-3.4, 0, 3.4]) {
              ctx.moveTo(ch.x + ox - 0.9, ch.y + 1.8);
              ctx.lineTo(ch.x + ox + 1.0, ch.y - 1.5);
            }
            ctx.stroke();
          }
        }
      }

      // Native 224x278 sprite-space overlays with continuous alpha blending!
      if (isYawning || this.sleepBubbleSize > 0.02 || rageW > 0.02) {
        ctx.save();
        ctx.translate(-g.drawW * 0.5, -g.drawH + g.pivotOff);
        ctx.scale(g.drawW / 224, g.drawH / 278);
        if (isYawning && rageW < 0.98) {
          this.renderYawnOverlay(ctx, this.yawnAmount * (1 - rageW));
        }
        if (this.sleepBubbleSize > 0.02 && rageW < 0.98) {
          this.renderSleepBubbleOverlay(ctx, this.sleepBubbleSize * (1 - rageW), now);
        }
        if (rageW > 0.02) {
          this.renderRageFaceOverlay(ctx, rageW, ragePose.huffBlend, now);
        }
        ctx.restore();
      }
      ctx.restore();
    }
  }

  /** Layer 2 (drawn AFTER keyboard & mouse): water ripples, animated whale tail, plump round hands, particles. */
  public renderForeground(
    ctx: CanvasRenderingContext2D,
    dt: number,
    now: number,
    layout: DaFeiYuLayout,
  ): void {
    const g = this.computeGeom(now, layout);
    const shL = g.spritePointToWorld(0.39, 0.653);
    const shR = g.spritePointToWorld(0.61, 0.653);
    const tailRoot = g.spritePointToWorld(0.56, 0.785);

    const rageW = !layout.privacyMode ? this.rageWeight : 0;
    const happyW = !layout.privacyMode ? this.happyWeight : 0;
    const sleepP =
      !layout.privacyMode
        ? Math.max(0, Math.min(1, layout.sleepAmount ?? (layout.asleep ? 1 : 0))) *
          (1 - rageW) *
          (1 - happyW)
        : 0;
    const mouseMode =
      !layout.privacyMode &&
      happyW < 0.5 &&
      rageW < 0.35 &&
      sleepP < 0.35 &&
      (layout.mouseLeft || layout.mouseRight || now - layout.mouseActiveAt < 900);

    // 1) Water slap & desk-slam shockwave ripples on keyboard
    for (const rp of this.ripples) {
      ctx.save();
      ctx.globalAlpha = rp.life * 0.85;
      ctx.strokeStyle = rp.color || '#67d8ff';
      ctx.lineWidth = rp.color === '#ff6b6b' ? 3.0 : 2.4;
      ctx.beginPath();
      ctx.ellipse(rp.x, rp.y, rp.r, rp.r * 0.55, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 2) Arching front half & fluke of the whale tail in foreground while slapping
    if (this.tail.phase > 0.12) {
      const tipX = tailRoot.x + this.tail.relX;
      const tipY = tailRoot.y + this.tail.relY;
      this.drawWhaleTail(
        ctx,
        tailRoot.x,
        tailRoot.y,
        tipX,
        tipY,
        this.tail.phase,
        this.tail.activeWag,
        layout.logicalW,
        'front',
      );
    }

    // 3) Smoothly blended hand targets + critically-damped 2nd-order velocity spring!
    const leftTyping =
      !layout.privacyMode &&
      !mouseMode &&
      (now - this.leftHand.lastAt < 380 || this.leftHand.heldVks.size > 0);
    const rightTyping =
      !layout.privacyMode &&
      (now - this.rightHand.lastAt < 380 || this.rightHand.heldVks.size > 0);

    let lTargetX: number;
    let lTargetY: number;
    let rTargetX: number;
    let rTargetY: number;
    const baseReach = mouseMode ? (layout.is108 ? 96 : 88) : 72;
    const targetArmReach = baseReach * (1 - rageW) + 96 * rageW;
    this.armReachCurrent += (targetArmReach - this.armReachCurrent) * (1 - Math.exp(-16 * dt));

    if (layout.privacyMode) {
      const eyeL = g.spritePointToWorld(0.390, 0.476);
      const eyeR = g.spritePointToWorld(0.598, 0.476);
      const shyBob = Math.sin(now * 0.008) * 1.4;
      lTargetX = eyeL.x;
      lTargetY = eyeL.y + shyBob;
      rTargetX = eyeR.x;
      rTargetY = eyeR.y - shyBob;
    } else {
      // Base calm / typing / mouse / sleep / yawn blended target
      const sleepBob = Math.sin(this.sleepBreathPhase) * 1.6;
      const restLX = (shL.x - 15) * (1 - sleepP) + (shL.x - 10) * sleepP;
      const restLY = (shL.y + 34) * (1 - sleepP) + (shL.y + 40 + sleepBob) * sleepP;
      const restRX = (shR.x + 15) * (1 - sleepP) + (shR.x + 10) * sleepP;
      const restRY = (shR.y + 34) * (1 - sleepP) + (shR.y + 40 + sleepBob) * sleepP;

      let calmLX = restLX;
      let calmLY = restLY;
      let calmRX = restRX;
      let calmRY = restRY;

      if (mouseMode) {
        const pressOff = layout.mouseLeft || layout.mouseRight ? 2.5 : 0;
        calmLX = layout.mouseBtnX;
        calmLY = layout.mouseBtnY + pressOff;
      } else if (leftTyping) {
        calmLX = this.leftHand.tx;
        calmLY = this.leftHand.ty;
      }
      if (rightTyping) {
        calmRX = this.rightHand.tx;
        calmRY = this.rightHand.ty;
      }

      // Smoothly layer yawn stretch & mouth-cover when hands are free
      if (this.yawnHandWeight > 0.005) {
        const yw = this.yawnHandWeight;
        const mouthCover = g.spritePointToWorld(0.545, 0.585);
        const flutter = Math.sin(now * 0.016) * 1.4 * yw;
        if (!mouseMode && !leftTyping) {
          calmLX += (-10 * yw);
          calmLY += (-20 * yw);
        }
        if (!rightTyping) {
          calmRX = calmRX * (1 - yw) + mouthCover.x * yw;
          calmRY = calmRY * (1 - yw) + (mouthCover.y + flutter) * yw;
        }
      }

      // Smoothly layer happy cheer pose
      if (happyW > 0.005) {
        const cheer = Math.sin(now * 0.016) * 5.0;
        calmLX = calmLX * (1 - happyW) + (shL.x - 14) * happyW;
        calmLY = calmLY * (1 - happyW) + (shL.y + 4 + cheer) * happyW;
        calmRX = calmRX * (1 - happyW) + (shR.x + 14) * happyW;
        calmRY = calmRY * (1 - happyW) + (shR.y + 4 - cheer) * happyW;
      }

      // Smoothly layer continuous 3-beat rage desk-slam trajectory
      if (rageW > 0.005) {
        const pose = this.computeRageSlamPose(this.rageVisualElapsed);
        const slamLX = layout.kbCenterX - (layout.is108 ? 64 : 48);
        const slamRX = layout.kbCenterX + (layout.is108 ? 58 : 44);
        const slamY = layout.kbCenterY - 2 + pose.deskPress * 2.5;
        const upLX = shL.x - 20;
        const upLY = shL.y - 36;
        const upRX = shR.x + 20;
        const upRY = shR.y - 36;
        const tremble =
          Math.sin(now * 0.078) * (1.8 * pose.deskPress + 1.8 * pose.huffBlend);

        const rageLX = slamLX + (upLX - slamLX) * pose.fistLift + tremble;
        const rageLY = slamY + (upLY - slamY) * pose.fistLift;
        const rageRX = slamRX + (upRX - slamRX) * pose.fistLift - tremble;
        const rageRY = slamY + (upRY - slamY) * pose.fistLift;

        lTargetX = calmLX * (1 - rageW) + rageLX * rageW;
        lTargetY = calmLY * (1 - rageW) + rageLY * rageW;
        rTargetX = calmRX * (1 - rageW) + rageRX * rageW;
        rTargetY = calmRY * (1 - rageW) + rageRY * rageW;
      } else {
        lTargetX = calmLX;
        lTargetY = calmLY;
        rTargetX = calmRX;
        rTargetY = calmRY;
      }
    }

    // Exact analytical critically-damped spring: unconditionally stable at 15 FPS idle & 240 FPS active!
    const omega = 24 + 12 * rageW;
    const stepHand = (h: HandState, tx: number, ty: number) => {
      [h.x, h.vx] = DaFeiYuRenderer.stepCriticallyDamped(h.x, h.vx, tx, omega, dt);
      [h.y, h.vy] = DaFeiYuRenderer.stepCriticallyDamped(h.y, h.vy, ty, omega, dt);
      h.squash *= Math.exp(-14 * dt);
    };
    stepHand(this.leftHand, lTargetX, lTargetY);
    stepHand(this.rightHand, rTargetX, rTargetY);

    this.drawChubbyArm(
      ctx,
      shL.x,
      shL.y,
      this.leftHand.x,
      this.leftHand.y,
      'left',
      this.leftHand.squash,
      this.armReachCurrent,
    );
    this.drawChubbyArm(
      ctx,
      shR.x,
      shR.y,
      this.rightHand.x,
      this.rightHand.y,
      'right',
      this.rightHand.squash,
      mouseMode ? Math.max(86, this.armReachCurrent * 0.9) : this.armReachCurrent,
    );

    // 4) Particles: bubbles, sleepy Zzz, steam clouds, rage sparks & droplets/hearts
    for (const p of this.particles) {
      ctx.save();
      const alpha = Math.max(0, Math.min(1, p.life));
      ctx.globalAlpha = alpha;
      if (p.kind === 'bubble') {
        const r = p.size ?? 5.5;
        const bGrad = ctx.createRadialGradient(p.x - r * 0.3, p.y - r * 0.3, r * 0.1, p.x, p.y, r);
        bGrad.addColorStop(0, 'rgba(255, 255, 255, 0.65)');
        bGrad.addColorStop(0.6, 'rgba(156, 226, 255, 0.25)');
        bGrad.addColorStop(1, 'rgba(120, 208, 255, 0.68)');
        ctx.fillStyle = bGrad;
        ctx.strokeStyle = 'rgba(148, 224, 255, 0.9)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(p.x - r * 0.32, p.y - r * 0.32, Math.max(1.0, r * 0.22), 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === 'z') {
        const sz = Math.round(p.size ?? 13);
        ctx.font = `700 ${sz}px "Segoe UI", system-ui, sans-serif`;
        ctx.strokeStyle = 'rgba(28, 52, 108, 0.72)';
        ctx.lineWidth = 2.6;
        ctx.lineJoin = 'round';
        ctx.strokeText('z', p.x, p.y);
        ctx.fillStyle = '#b8ebff';
        ctx.fillText('z', p.x, p.y);
      } else if (p.kind === 'steam') {
        const r = p.size ?? 8;
        ctx.fillStyle = 'rgba(255, 250, 252, 0.78)';
        ctx.strokeStyle = 'rgba(180, 192, 220, 0.45)';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 0.72, 0, Math.PI * 2);
        ctx.arc(p.x - r * 0.45, p.y + r * 0.15, r * 0.52, 0, Math.PI * 2);
        ctx.arc(p.x + r * 0.45, p.y + r * 0.18, r * 0.52, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else if (p.kind === 'anger') {
        ctx.font = '15px sans-serif';
        ctx.fillText('💢', p.x, p.y);
      } else if (p.kind === 'spark') {
        ctx.font = '14px sans-serif';
        ctx.fillText('⚡', p.x, p.y);
      } else {
        ctx.font = '14px sans-serif';
        ctx.fillText(p.kind === 'heart' ? '💙' : '💧', p.x, p.y);
      }
      ctx.restore();
    }
  }

  private drawWhaleTail(
    ctx: CanvasRenderingContext2D,
    rootX: number,
    rootY: number,
    tipX: number,
    tipY: number,
    slapPhase: number,
    wagAngle: number,
    logicalW: number,
    layer: 'back' | 'front',
  ): void {
    const idleCtrlX = rootX + 52;
    const idleCtrlY = rootY - 6;
    // Smoothly wrap around the right hip and sweep over the keyboard deck when slapping far-left keys
    // so the whale tail never cuts across her torso or face!
    const crossLeft = Math.max(0, Math.min(1, (rootX + 24 - tipX) / 145));
    const nearSlapCtrlX = Math.min(logicalW - 18, Math.max(rootX + 94, tipX + 42));
    const nearSlapCtrlY = Math.min(rootY - 42, (rootY + tipY) * 0.5 - 64);
    const farSlapCtrlX = Math.min(logicalW - 16, rootX + 104);
    const farSlapCtrlY = Math.max(rootY + 28, tipY - 14);
    const slapCtrlX = nearSlapCtrlX + (farSlapCtrlX - nearSlapCtrlX) * crossLeft;
    const slapCtrlY = nearSlapCtrlY + (farSlapCtrlY - nearSlapCtrlY) * crossLeft;

    const ctrlX = idleCtrlX + (slapCtrlX - idleCtrlX) * slapPhase;
    const ctrlY = idleCtrlY + (slapCtrlY - idleCtrlY) * slapPhase;

    const steps = 14;
    const pts: Array<{ x: number; y: number; nx: number; ny: number; r: number }> = [];
    for (let i = 0; i <= steps; i++) {
      const t = (i / steps) * 0.90;
      const omt = 1 - t;
      const x = omt * omt * rootX + 2 * omt * t * ctrlX + t * t * tipX;
      const y = omt * omt * rootY + 2 * omt * t * ctrlY + t * t * tipY;
      const tx = 2 * omt * (ctrlX - rootX) + 2 * t * (tipX - ctrlX);
      const ty = 2 * omt * (ctrlY - rootY) + 2 * t * (tipY - ctrlY);
      const len = Math.max(0.001, Math.hypot(tx, ty));
      const nx = -ty / len;
      const ny = tx / len;
      const r = t < 0.14 ? 7.2 + (t / 0.14) * 2.8 : 10.0 * (1 - ((t - 0.14) / 0.86) * 0.56);
      pts.push({ x, y, nx, ny, r });
    }

    const startIdx = layer === 'front' ? Math.floor(steps * 0.42) : 0;
    const drawFluke = layer === 'front' ? true : slapPhase <= 0.12;
    const tipAng = Math.atan2(tipY - ctrlY, tipX - ctrlX) + wagAngle;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (layer === 'front' && slapPhase > 0.25) {
      ctx.save();
      ctx.fillStyle = 'rgba(20, 40, 88, 0.22)';
      ctx.beginPath();
      ctx.ellipse(tipX, tipY + 6, 22, 13, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    const stemGrad = ctx.createLinearGradient(rootX, rootY, tipX, tipY);
    stemGrad.addColorStop(0, 'rgba(24, 34, 68, 0.92)');
    stemGrad.addColorStop(0.18, '#1d3269');
    stemGrad.addColorStop(0.55, '#2957a4');
    stemGrad.addColorStop(1, '#52b2eb');

    ctx.beginPath();
    ctx.moveTo(
      pts[startIdx].x + pts[startIdx].nx * pts[startIdx].r,
      pts[startIdx].y + pts[startIdx].ny * pts[startIdx].r,
    );
    for (let i = startIdx + 1; i < pts.length; i++) {
      ctx.lineTo(pts[i].x + pts[i].nx * pts[i].r, pts[i].y + pts[i].ny * pts[i].r);
    }
    for (let i = pts.length - 1; i >= startIdx; i--) {
      ctx.lineTo(pts[i].x - pts[i].nx * pts[i].r, pts[i].y - pts[i].ny * pts[i].r);
    }
    ctx.closePath();
    ctx.fillStyle = stemGrad;
    ctx.fill();

    const edgeStart = Math.max(1, startIdx);
    ctx.strokeStyle = '#16203d';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    for (let i = edgeStart; i < pts.length; i++) {
      const px = pts[i].x + pts[i].nx * pts[i].r;
      const py = pts[i].y + pts[i].ny * pts[i].r;
      if (i === edgeStart) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.beginPath();
    for (let i = edgeStart; i < pts.length; i++) {
      const px = pts[i].x - pts[i].nx * pts[i].r;
      const py = pts[i].y - pts[i].ny * pts[i].r;
      if (i === edgeStart) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();

    const hlStart = Math.max(2, startIdx);
    ctx.strokeStyle = 'rgba(170, 232, 255, 0.48)';
    ctx.lineWidth = 3.0;
    ctx.beginPath();
    for (let i = hlStart; i < pts.length; i++) {
      const hx = pts[i].x + pts[i].nx * (pts[i].r * 0.35);
      const hy = pts[i].y + pts[i].ny * (pts[i].r * 0.35);
      if (i === hlStart) ctx.moveTo(hx, hy);
      else ctx.lineTo(hx, hy);
    }
    ctx.stroke();

    if (!drawFluke) {
      ctx.restore();
      return;
    }

    ctx.save();
    ctx.translate(tipX, tipY);
    ctx.rotate(tipAng);
    const sq = this.tail.squash;
    const scaleMult = 1.05 + slapPhase * 0.10;
    ctx.scale(scaleMult * (1 + sq * 0.16), scaleMult * (1 - sq * 0.10));

    const flukeGrad = ctx.createRadialGradient(-6, 0, 2, 4, 0, 28);
    flukeGrad.addColorStop(0, '#96ecff');
    flukeGrad.addColorStop(0.38, '#4ba8e6');
    flukeGrad.addColorStop(0.78, '#26539e');
    flukeGrad.addColorStop(1, '#182f68');

    ctx.fillStyle = flukeGrad;
    ctx.strokeStyle = '#151f3b';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(-13, -4);
    ctx.bezierCurveTo(-8, -19, 8, -30, 19, -23);
    ctx.bezierCurveTo(22, -14, 14, -4, 3, 0);
    ctx.bezierCurveTo(14, 4, 22, 14, 19, 23);
    ctx.bezierCurveTo(8, 30, -8, 19, -13, 4);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = 'rgba(215, 248, 255, 0.65)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-8, -2);
    ctx.quadraticCurveTo(2, -11, 13, -17);
    ctx.moveTo(-8, 2);
    ctx.quadraticCurveTo(2, 11, 13, 17);
    ctx.moveTo(-6, -1);
    ctx.quadraticCurveTo(1, -6, 8, -9);
    ctx.moveTo(-6, 1);
    ctx.quadraticCurveTo(1, 6, 8, 9);
    ctx.stroke();

    ctx.fillStyle = 'rgba(230, 252, 255, 0.55)';
    ctx.beginPath();
    ctx.ellipse(-4, -7, 4.2, 2.2, -0.45, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
    ctx.restore();
  }

  private drawChubbyArm(
    ctx: CanvasRenderingContext2D,
    sx: number,
    sy: number,
    targetX: number,
    targetY: number,
    side: 'left' | 'right',
    squash: number,
    maxLen: number,
  ): void {
    const dx = targetX - sx;
    const dy = targetY - sy;
    const rawLen = Math.max(1, Math.hypot(dx, dy));
    const len = Math.min(rawLen, maxLen);
    const ux = dx / rawLen;
    const uy = dy / rawLen;
    const px = sx + ux * len;
    const py = sy + uy * len;
    const nx = -uy;
    const ny = ux;
    const ang = Math.atan2(dy, dx);
    const sgn = side === 'left' ? -1 : 1;

    const wristDist = Math.max(14, len - 9);
    const wx = sx + ux * wristDist;
    const wy = sy + uy * wristDist;
    const rSh = 9.2;
    const rCuff = 12.0;
    const midX = (sx + wx) * 0.5 + nx * (sgn * 2.5);
    const midY = (sy + wy) * 0.5 + ny * (sgn * 2.5);

    ctx.save();
    const grad = ctx.createLinearGradient(sx, sy, wx, wy);
    grad.addColorStop(0, '#1f223b');
    grad.addColorStop(0.65, '#272b4b');
    grad.addColorStop(1, '#31365e');

    ctx.beginPath();
    ctx.moveTo(sx + nx * rSh, sy + ny * rSh);
    ctx.quadraticCurveTo(midX + nx * 11.0, midY + ny * 11.0, wx + nx * rCuff, wy + ny * rCuff);
    ctx.lineTo(wx - nx * rCuff, wy - ny * rCuff);
    ctx.quadraticCurveTo(midX - nx * 11.0, midY - ny * 11.0, sx - nx * rSh, sy - ny * rSh);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(sx, sy, rSh, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#181a2e';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(sx + nx * rSh, sy + ny * rSh);
    ctx.quadraticCurveTo(midX + nx * 11.0, midY + ny * 11.0, wx + nx * rCuff, wy + ny * rCuff);
    ctx.moveTo(sx - nx * rSh, sy - ny * rSh);
    ctx.quadraticCurveTo(midX - nx * 11.0, midY - ny * 11.0, wx - nx * rCuff, wy - ny * rCuff);
    ctx.stroke();

    const trimDist = Math.max(8, wristDist - 5.5);
    ctx.save();
    ctx.translate(sx + ux * trimDist, sy + uy * trimDist);
    ctx.rotate(ang + Math.PI / 2);
    ctx.strokeStyle = 'rgba(205, 212, 232, 0.85)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-rCuff + 2, 0);
    ctx.lineTo(rCuff - 2, 0);
    ctx.stroke();
    ctx.fillStyle = '#e7c67b';
    ctx.beginPath();
    ctx.arc(0, 0, 1.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.translate(wx, wy);
    ctx.rotate(ang + Math.PI / 2);
    ctx.fillStyle = '#f8f9fe';
    ctx.strokeStyle = '#252844';
    ctx.lineWidth = 1.8;
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath();
      ctx.arc(i * 4.4, 0, 4.7, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.ellipse(0, -0.5, 10.2, 3.6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Pure round chibi hand (zero thumb!)
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(ang);
    ctx.fillStyle = '#fde7df';
    ctx.strokeStyle = '#3d2c35';
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.ellipse(0, 0, 8.4 * (1 + squash * 0.14), 8.2 * (1 - squash * 0.10), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    ctx.beginPath();
    ctx.arc(-2.2, -2.2, 2.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.restore();
  }

  /**
   * Draws two adorable 大肥鱼 chibi sailor hands wrapping flush around the vertical left/right
   * screen edge cleanly above & below her peeking head (midY ± 72) so they never overlap her face.
   */
  public renderEdgePeekHands(
    ctx: CanvasRenderingContext2D,
    edgeX: number,
    midY: number,
    isLeft: boolean,
    peekP: number,
    now: number,
  ): void {
    const alpha = Math.max(0, Math.min(1, (peekP - 0.22) / 0.38));
    if (alpha <= 0.001) return;

    const dir = isLeft ? 1 : -1;
    const slide = (1 - Math.min(1, peekP)) * 24;

    ctx.save();
    ctx.globalAlpha *= alpha;

    for (const side of [-1, 1] as const) {
      const bob = Math.sin(now * 0.0032 + (side < 0 ? 0 : Math.PI)) * 1.4;
      const py = midY + side * 72 + bob;
      const anchorX = edgeX - dir * slide;

      ctx.save();
      ctx.translate(anchorX, py);
      ctx.scale(dir, 1);

      // Subtle soft shadow behind the gripping chibi hand & cuff
      ctx.fillStyle = 'rgba(24, 26, 46, 0.14)';
      ctx.beginPath();
      ctx.ellipse(12.8, 2.2, 10.6, 8.2, 0, 0, Math.PI * 2);
      ctx.fill();

      // 1) Navy sailor sleeve stub emerging from behind the vertical screen border (x = -18 .. +5.2)
      const sleeveGrad = ctx.createLinearGradient(-18, 0, 5.2, 0);
      sleeveGrad.addColorStop(0, '#1f223b');
      sleeveGrad.addColorStop(0.55, '#272b4b');
      sleeveGrad.addColorStop(1, '#31365e');

      ctx.fillStyle = sleeveGrad;
      ctx.beginPath();
      ctx.moveTo(-18, -9.4);
      ctx.quadraticCurveTo(-4, -10.2, 5.2, -11.4);
      ctx.lineTo(5.2, 11.4);
      ctx.quadraticCurveTo(-4, 10.2, -18, 9.4);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = '#181a2e';
      ctx.lineWidth = 2.2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(-18, -9.4);
      ctx.quadraticCurveTo(-4, -10.2, 5.2, -11.4);
      ctx.moveTo(-18, 9.4);
      ctx.quadraticCurveTo(-4, 10.2, 5.2, 11.4);
      ctx.stroke();

      // Subtle silver sailor cuff trim + tiny gold button right inside the border edge
      ctx.strokeStyle = 'rgba(205, 212, 232, 0.85)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(2.0, -9.4);
      ctx.lineTo(2.0, 9.4);
      ctx.stroke();
      ctx.fillStyle = '#e7c67b';
      ctx.beginPath();
      ctx.arc(2.0, 0, 1.5, 0, Math.PI * 2);
      ctx.fill();

      // 2) Scalloped white ruffled lace cuff flush along the border edge
      ctx.fillStyle = '#f8f9fe';
      ctx.strokeStyle = '#252844';
      ctx.lineWidth = 1.8;
      for (let i = -2; i <= 2; i++) {
        ctx.beginPath();
        ctx.arc(6.6, i * 4.2, 4.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.ellipse(6.1, 0, 3.2, 9.4, 0, 0, Math.PI * 2);
      ctx.fill();

      // 3) Plump round peach chibi hand gripping inward onto the screen (x ≈ +6 .. +22)
      ctx.fillStyle = '#fde7df';
      ctx.strokeStyle = '#3d2c35';
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.ellipse(14.0, 0, 8.2, 7.8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Soft warm blush shade on the lower curve of the plump hand
      ctx.fillStyle = 'rgba(235, 168, 158, 0.24)';
      ctx.beginPath();
      ctx.ellipse(14.8, 3.0, 5.2, 2.4, 0.12, 0, Math.PI * 2);
      ctx.fill();

      // Glossy white highlight dot
      ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
      ctx.beginPath();
      ctx.arc(12.0, -2.3, 2.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }

    ctx.restore();
  }
}
