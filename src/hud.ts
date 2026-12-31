import { DayPhase, GameConfig, SIM_RULES } from './config.js';
import { GameMode, SimEvent, SimState, getNextHearthCost } from './sim.js';

export interface HudCallbacks {
  onStart: () => void;
  onResume: () => void;
  onRestart: () => void;
  onTogglePause: () => void;
  onToggleMute: () => void;
  onCraftHearth: () => void;
  onCraftTorch: () => void;
  onTouchAction: () => void;
  onTouchStoke: () => void;
}

const PHASE_NAMES: Record<DayPhase, string> = {
  afternoon: 'Afternoon',
  dusk: 'Dusk',
  night: 'Night',
  dawn: 'Dawn',
};

const DIAL_CIRCUMFERENCE = 2 * Math.PI * 20;

export class HudController {
  private readonly hudEl: HTMLElement;
  private readonly titleOverlay: HTMLElement;
  private readonly pauseOverlay: HTMLElement;
  private readonly gameoverOverlay: HTMLElement;
  private readonly dialArc: SVGCircleElement;
  private readonly dialIcon: HTMLElement;
  private readonly dialDay: HTMLElement;
  private readonly dayLabel: HTMLElement;
  private readonly phaseLabel: HTMLElement;
  private readonly barWarmth: HTMLElement;
  private readonly barFire: HTMLElement;
  private readonly barHealth: HTMLElement;
  private readonly rowWarmth: HTMLElement;
  private readonly rowFire: HTMLElement;
  private readonly rowHealth: HTMLElement;
  private readonly scoreVal: HTMLElement;
  private readonly woodVal: HTMLElement;
  private readonly shardsVal: HTMLElement;
  private readonly btnCraftHearth: HTMLButtonElement;
  private readonly labelHearth: HTMLElement;
  private readonly btnCraftTorch: HTMLButtonElement;
  private readonly toastEl: HTMLElement;
  private readonly iconSound: SVGElement;
  private readonly goTitle: HTMLElement;
  private readonly goDesc: HTMLElement;
  private readonly goScore: HTMLElement;
  private readonly goDay: HTMLElement;
  private readonly goBest: HTMLElement;
  private readonly touchControls: HTMLElement;
  private readonly stickBase: HTMLElement;
  private readonly stickKnob: HTMLElement;

  private toastTimer = 0;
  private stickPointerId: number | null = null;
  private touchMoveX = 0;
  private touchMoveZ = 0;

  // Dirty-check caches to avoid redundant DOM mutations on unchanged frames
  private lastMode: GameMode | null = null;
  private lastDialOffset: string | null = null;
  private lastDialStroke: string | null = null;
  private lastIsNight: boolean | null = null;
  private lastDay: number | null = null;
  private lastPhase: DayPhase | null = null;
  private lastWarmthPct: number | null = null;
  private lastFirePct: number | null = null;
  private lastHealthPct: number | null = null;
  private lastWarmthLow: boolean | null = null;
  private lastFireLow: boolean | null = null;
  private lastHealthLow: boolean | null = null;
  private lastScore: number | null = null;
  private lastWood: number | null = null;
  private lastShards: number | null = null;
  private lastHearthDone: boolean | null = null;
  private lastHearthLabel: string | null = null;
  private lastHearthReady: boolean | null = null;
  private lastTorchDone: boolean | null = null;
  private lastTorchReady: boolean | null = null;
  private lastGoTitle: string | null = null;
  private lastGoDesc: string | null = null;
  private lastGoScore: number | null = null;
  private lastGoDay: number | null = null;
  private lastGoBest: number | null = null;
  private lastMuted: boolean | null = null;

  constructor(config: GameConfig, callbacks: HudCallbacks) {
    document.documentElement.style.setProperty('--accent', config.accentColor);
    document.title = config.name;

    this.hudEl = this.mustGet('hud');
    this.titleOverlay = this.mustGet('overlay-title');
    this.pauseOverlay = this.mustGet('overlay-pause');
    this.gameoverOverlay = this.mustGet('overlay-gameover');
    this.dialArc = this.mustGet('dial-arc') as unknown as SVGCircleElement;
    this.dialIcon = this.mustGet('dial-icon');
    this.dialDay = this.mustGet('dial-day');
    this.dayLabel = this.mustGet('day-label');
    this.phaseLabel = this.mustGet('phase-label');
    this.barWarmth = this.mustGet('bar-warmth');
    this.barFire = this.mustGet('bar-fire');
    this.barHealth = this.mustGet('bar-health');
    this.rowWarmth = this.mustGet('row-warmth');
    this.rowFire = this.mustGet('row-fire');
    this.rowHealth = this.mustGet('row-health');
    this.scoreVal = this.mustGet('score-val');
    this.woodVal = this.mustGet('wood-val');
    this.shardsVal = this.mustGet('shards-val');
    this.btnCraftHearth = this.mustGet('btn-craft-hearth') as HTMLButtonElement;
    this.labelHearth = this.mustGet('label-hearth');
    this.btnCraftTorch = this.mustGet('btn-craft-torch') as HTMLButtonElement;
    this.toastEl = this.mustGet('toast');
    this.iconSound = this.mustGet('icon-sound') as unknown as SVGElement;
    this.goTitle = this.mustGet('gameover-title');
    this.goDesc = this.mustGet('gameover-desc');
    this.goScore = this.mustGet('go-score');
    this.goDay = this.mustGet('go-day');
    this.goBest = this.mustGet('go-best');
    this.touchControls = this.mustGet('touch-controls');
    this.stickBase = this.mustGet('stick-base');
    this.stickKnob = this.mustGet('stick-knob');

    this.mustGet('title-heading').textContent = config.name;
    this.mustGet('title-tagline').textContent = config.tagline;

    // Clicking anywhere on title overlay (including center) starts immediately
    this.titleOverlay.addEventListener('click', () => callbacks.onStart());
    this.mustGet('btn-play').addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onStart();
    });
    this.mustGet('btn-resume').addEventListener('click', () => callbacks.onResume());
    this.mustGet('btn-restart').addEventListener('click', () => callbacks.onRestart());
    this.mustGet('btn-pause').addEventListener('click', () => callbacks.onTogglePause());
    this.mustGet('btn-mute').addEventListener('click', () => callbacks.onToggleMute());
    this.btnCraftHearth.addEventListener('click', () => callbacks.onCraftHearth());
    this.btnCraftTorch.addEventListener('click', () => callbacks.onCraftTorch());

    // Touch controls setup
    const touchCapable =
      'ontouchstart' in window || navigator.maxTouchPoints > 0 || window.matchMedia('(pointer: coarse)').matches;
    if (touchCapable) {
      this.touchControls.classList.add('active');
    }

    this.setupVirtualStick();
    this.mustGet('touch-action').addEventListener('pointerdown', (e) => {
      e.preventDefault();
      callbacks.onTouchAction();
    });
    this.mustGet('touch-stoke').addEventListener('pointerdown', (e) => {
      e.preventDefault();
      callbacks.onTouchStoke();
    });
  }

  private mustGet(id: string): HTMLElement {
    const el = document.getElementById(id);
    if (!el) throw new Error(`Missing HUD element #${id}`);
    return el;
  }

  private setupVirtualStick(): void {
    const maxOffset = 34;

    const updateFromPointer = (clientX: number, clientY: number) => {
      const rect = this.stickBase.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      const dx = clientX - cx;
      const dy = clientY - cy;
      const dist = Math.hypot(dx, dy);
      const clamped = Math.min(maxOffset, dist);
      const nx = dist > 2 ? dx / dist : 0;
      const ny = dist > 2 ? dy / dist : 0;
      this.touchMoveX = (nx * clamped) / maxOffset;
      this.touchMoveZ = (ny * clamped) / maxOffset;
      this.stickKnob.style.transform = `translate(calc(-50% + ${nx * clamped}px), calc(-50% + ${ny * clamped}px))`;
    };

    this.stickBase.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.stickPointerId = e.pointerId;
      this.stickBase.setPointerCapture(e.pointerId);
      updateFromPointer(e.clientX, e.clientY);
    });

    this.stickBase.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.stickPointerId) return;
      updateFromPointer(e.clientX, e.clientY);
    });

    const resetStick = (e: PointerEvent) => {
      if (e.pointerId !== this.stickPointerId) return;
      this.stickPointerId = null;
      this.touchMoveX = 0;
      this.touchMoveZ = 0;
      this.stickKnob.style.transform = 'translate(-50%, -50%)';
    };
    this.stickBase.addEventListener('pointerup', resetStick);
    this.stickBase.addEventListener('pointercancel', resetStick);
  }

  getTouchMove(): { x: number; z: number } {
    return { x: this.touchMoveX, z: this.touchMoveZ };
  }

  showToast(message: string, duration = 2.4): void {
    this.toastEl.textContent = message;
    this.toastEl.classList.add('show');
    this.toastTimer = duration;
  }

  handleEvents(events: readonly SimEvent[]): void {
    for (const ev of events) {
      if (ev.type === 'dawn') {
        this.showToast(`Dawn of Day ${ev.day}! +${ev.bonus} pts`, 3.0);
      } else if (ev.type === 'upgrade') {
        this.showToast(
          ev.upgrade === 'hearth' ? `Hearth Upgraded to Lv.${ev.level}!` : 'Torch Crafted! Night warmth boosted.',
          2.6
        );
      } else if (ev.type === 'wisp_banish' && ev.scoreBonus > 0) {
        this.showToast(`Shadow Wisp banished! +${ev.scoreBonus} pts & +1 Shard`, 2.0);
      }
    }
  }

  setMuted(muted: boolean): void {
    if (muted === this.lastMuted) return;
    this.lastMuted = muted;
    this.iconSound.innerHTML = muted
      ? '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/>'
      : '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/>';
  }

  update(state: SimState, dt: number): void {
    if (state.mode !== this.lastMode) {
      this.lastMode = state.mode;
      const showHud = state.mode === 'playing' || state.mode === 'paused';
      this.hudEl.classList.toggle('hidden', !showHud);
      this.titleOverlay.classList.toggle('hidden', state.mode !== 'title');
      this.pauseOverlay.classList.toggle('hidden', state.mode !== 'paused');
      this.gameoverOverlay.classList.toggle('hidden', state.mode !== 'gameover');
    }

    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) {
        this.toastTimer = 0;
        this.toastEl.classList.remove('show');
      }
    }

    // Day/night dial
    const offsetStr = (DIAL_CIRCUMFERENCE * (1 - state.timeOfDay)).toFixed(2);
    if (offsetStr !== this.lastDialOffset) {
      this.lastDialOffset = offsetStr;
      this.dialArc.style.strokeDashoffset = offsetStr;
    }

    const isNight = state.phase === 'night';
    const dialStroke = isNight ? '#818cf8' : state.phase === 'dusk' ? '#fb923c' : '#fbbf24';
    if (dialStroke !== this.lastDialStroke) {
      this.lastDialStroke = dialStroke;
      this.dialArc.setAttribute('stroke', dialStroke);
    }

    if (isNight !== this.lastIsNight) {
      this.lastIsNight = isNight;
      this.dialIcon.textContent = isNight ? '\u263E' : '\u2600';
    }

    if (state.day !== this.lastDay) {
      this.lastDay = state.day;
      this.dialDay.textContent = `D${state.day}`;
      this.dayLabel.textContent = `Day ${state.day}`;
    }

    if (state.phase !== this.lastPhase) {
      this.lastPhase = state.phase;
      this.phaseLabel.textContent = PHASE_NAMES[state.phase];
    }

    // Vitals bars
    const warmthPct = Math.round((state.player.warmth / state.player.maxWarmth) * 100);
    if (warmthPct !== this.lastWarmthPct) {
      this.lastWarmthPct = warmthPct;
      this.barWarmth.style.width = `${warmthPct}%`;
    }
    const warmthLow = warmthPct <= 28;
    if (warmthLow !== this.lastWarmthLow) {
      this.lastWarmthLow = warmthLow;
      this.rowWarmth.classList.toggle('low', warmthLow);
    }

    const firePct = Math.round((state.fire.fuel / Math.max(1, state.fire.maxFuel)) * 100);
    if (firePct !== this.lastFirePct) {
      this.lastFirePct = firePct;
      this.barFire.style.width = `${firePct}%`;
    }
    const fireLow = firePct <= 25;
    if (fireLow !== this.lastFireLow) {
      this.lastFireLow = fireLow;
      this.rowFire.classList.toggle('low', fireLow);
    }

    const healthPct = Math.round((state.player.health / state.player.maxHealth) * 100);
    if (healthPct !== this.lastHealthPct) {
      this.lastHealthPct = healthPct;
      this.barHealth.style.width = `${healthPct}%`;
    }
    const healthLow = healthPct <= 30;
    if (healthLow !== this.lastHealthLow) {
      this.lastHealthLow = healthLow;
      this.rowHealth.classList.toggle('low', healthLow);
    }

    // Score & inventory
    if (state.score !== this.lastScore) {
      this.lastScore = state.score;
      this.scoreVal.textContent = String(state.score);
    }
    if (state.player.wood !== this.lastWood) {
      this.lastWood = state.player.wood;
      this.woodVal.textContent = String(state.player.wood);
    }
    if (state.player.shards !== this.lastShards) {
      this.lastShards = state.player.shards;
      this.shardsVal.textContent = String(state.player.shards);
    }

    // Craft buttons
    const nextHearthCost = getNextHearthCost(state.fire.hearthLevel);
    const hearthDone = nextHearthCost === null;
    if (hearthDone !== this.lastHearthDone) {
      this.lastHearthDone = hearthDone;
      this.btnCraftHearth.classList.toggle('done', hearthDone);
    }
    if (nextHearthCost !== null) {
      const hearthLabel = `Hearth Lv.${state.fire.hearthLevel + 1} (${nextHearthCost})`;
      if (hearthLabel !== this.lastHearthLabel) {
        this.lastHearthLabel = hearthLabel;
        this.labelHearth.textContent = hearthLabel;
      }
      const canUpgrade = state.canCraftAtHearth && state.player.shards >= nextHearthCost;
      if (canUpgrade !== this.lastHearthReady) {
        this.lastHearthReady = canUpgrade;
        this.btnCraftHearth.classList.toggle('ready', canUpgrade);
      }
    }

    const torchDone = state.player.hasTorch;
    if (torchDone !== this.lastTorchDone) {
      this.lastTorchDone = torchDone;
      this.btnCraftTorch.classList.toggle('done', torchDone);
    }
    if (!torchDone) {
      const canTorch = state.canCraftAtHearth && state.player.shards >= SIM_RULES.torchShardCost;
      if (canTorch !== this.lastTorchReady) {
        this.lastTorchReady = canTorch;
        this.btnCraftTorch.classList.toggle('ready', canTorch);
      }
    }

    // Game over stats
    if (state.mode === 'gameover') {
      const goTitle =
        state.causeOfDeath === 'wisp' ? 'Overwhelmed by Wisps' : 'The Hearth Went Cold';
      if (goTitle !== this.lastGoTitle) {
        this.lastGoTitle = goTitle;
        this.goTitle.textContent = goTitle;
      }
      const goDesc =
        state.causeOfDeath === 'wisp'
          ? `Keep the campfire roaring and ${this.touchControls.classList.contains('active') ? 'tap PULSE' : 'press Space / E'} for Ember Pulse when shadow wisps draw near.`
          : 'Return to the campfire ring before dusk drains your warmth, and stoke timber regularly.';
      if (goDesc !== this.lastGoDesc) {
        this.lastGoDesc = goDesc;
        this.goDesc.textContent = goDesc;
      }
      if (state.score !== this.lastGoScore) {
        this.lastGoScore = state.score;
        this.goScore.textContent = String(state.score);
      }
      if (state.day !== this.lastGoDay) {
        this.lastGoDay = state.day;
        this.goDay.textContent = String(state.day);
      }
      if (state.bestScore !== this.lastGoBest) {
        this.lastGoBest = state.bestScore;
        this.goBest.textContent = String(state.bestScore);
      }
    }
  }
}
