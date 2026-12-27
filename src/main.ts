import rawGameConfig from '../game.json';
import { SoundEngine } from './audio.js';
import { parseConfig } from './config.js';
import { HudController } from './hud.js';
import { FrameLifecycle } from './lifecycle.js';
import { EmberScene } from './scene.js';
import {
  DebugSnapshot,
  SimInput,
  SimState,
  createSimState,
  getDebugSnapshot,
  resetSim,
  startGame,
  stepSim,
  togglePause,
} from './sim.js';

declare global {
  interface Window {
    OWA?: {
      score?: (value: number, opts?: { unit?: string; board?: string }) => void;
    };
    __GAME_DEBUG__?: DebugSnapshot;
  }
}

const BEST_SCORE_KEY = 'emberwatch.bestScore';

function loadBestScore(): number {
  try {
    const raw = window.localStorage.getItem(BEST_SCORE_KEY);
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
  } catch {
    return 0;
  }
}

function saveBestScore(score: number): void {
  try {
    window.localStorage.setItem(BEST_SCORE_KEY, String(Math.floor(score)));
  } catch {
    // Ignore storage restriction
  }
}

const config = parseConfig(rawGameConfig);
let state: SimState = createSimState(config, 104729, loadBestScore());

const stageEl = document.getElementById('stage');
if (!stageEl) {
  throw new Error('Missing #stage container');
}

const scene = new EmberScene(stageEl);
const sound = new SoundEngine();

const heldKeys = new Set<string>();
let queuedAction = false;
let queuedStoke = false;
let queuedCraftHearth = false;
let queuedCraftTorch = false;
let lastReportedScore = 0;

function reportScoreIfNeeded(force = false): void {
  if (state.score <= 0) return;
  if (force || state.score >= lastReportedScore + 25) {
    lastReportedScore = state.score;
    saveBestScore(state.bestScore);
    window.OWA?.score?.(state.score, { unit: 'pts', board: 'high-score' });
  }
}

function handleStart(): void {
  sound.unlock();
  if (state.mode === 'title') {
    startGame(state);
    hud.showToast('Gather wood & shards before nightfall!', 2.8);
  }
}

function handleRestart(): void {
  sound.unlock();
  lastReportedScore = 0;
  state = resetSim(state);
  hud.showToast('Day 1 begins. Tend the hearth!', 2.4);
}

const hud = new HudController(config, {
  onStart: handleStart,
  onResume: () => {
    sound.unlock();
    if (state.mode === 'paused') togglePause(state);
  },
  onRestart: handleRestart,
  onTogglePause: () => {
    if (state.mode === 'playing' || state.mode === 'paused') {
      togglePause(state);
    }
  },
  onToggleMute: () => {
    const muted = sound.toggleMute();
    hud.setMuted(muted);
  },
  onCraftHearth: () => {
    sound.unlock();
    queuedCraftHearth = true;
  },
  onCraftTorch: () => {
    sound.unlock();
    queuedCraftTorch = true;
  },
  onTouchAction: () => {
    sound.unlock();
    queuedAction = true;
  },
  onTouchStoke: () => {
    sound.unlock();
    queuedStoke = true;
  },
});

hud.setMuted(sound.isMuted());

// Expose small read-only snapshot for automated browser checks
Object.defineProperty(window, '__GAME_DEBUG__', {
  configurable: true,
  enumerable: true,
  get: (): DebugSnapshot => getDebugSnapshot(state),
});

const PREVENT_DEFAULT_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
  ' ',
]);

const onKeyDown = (e: KeyboardEvent): void => {
  if (PREVENT_DEFAULT_KEYS.has(e.code) || PREVENT_DEFAULT_KEYS.has(e.key)) {
    e.preventDefault();
  }

  const key = e.key.toLowerCase();

  if (key === 'm') {
    const muted = sound.toggleMute();
    hud.setMuted(muted);
    return;
  }

  if (state.mode === 'title') {
    if (e.code === 'Enter' || e.code === 'Space' || e.key === ' ') {
      handleStart();
    }
    return;
  }

  if (state.mode === 'gameover') {
    if (key === 'r' || e.code === 'Enter' || e.code === 'Space' || e.key === ' ') {
      handleRestart();
    }
    return;
  }

  if (key === 'p' || e.code === 'Escape') {
    togglePause(state);
    return;
  }

  if (key === 'r') {
    handleRestart();
    return;
  }

  heldKeys.add(e.code);
  heldKeys.add(key);

  if (state.mode !== 'playing') return;

  if (!e.repeat) {
    sound.unlock();
    if (e.code === 'Space' || e.key === ' ' || key === 'e') {
      queuedAction = true;
    } else if (key === 'f') {
      queuedStoke = true;
    } else if (key === '1') {
      queuedCraftHearth = true;
    } else if (key === '2') {
      queuedCraftTorch = true;
    }
  }
};

const onKeyUp = (e: KeyboardEvent): void => {
  heldKeys.delete(e.code);
  heldKeys.delete(e.key.toLowerCase());
};

const onBlur = (): void => {
  heldKeys.clear();
};

// Clicking canvas directly during title also starts immediately
const onStageClick = (): void => {
  if (state.mode === 'title') {
    handleStart();
  }
};

const onResize = (): void => {
  scene.resize();
};

window.addEventListener('keydown', onKeyDown);
window.addEventListener('keyup', onKeyUp);
window.addEventListener('blur', onBlur);
stageEl.addEventListener('click', onStageClick);
window.addEventListener('resize', onResize);

function buildInput(): SimInput {
  let moveX = 0;
  let moveZ = 0;

  if (heldKeys.has('ArrowLeft') || heldKeys.has('a')) moveX -= 1;
  if (heldKeys.has('ArrowRight') || heldKeys.has('d')) moveX += 1;
  if (heldKeys.has('ArrowUp') || heldKeys.has('w')) moveZ -= 1;
  if (heldKeys.has('ArrowDown') || heldKeys.has('s')) moveZ += 1;

  const touch = hud.getTouchMove();
  if (Math.hypot(touch.x, touch.z) > 0.08) {
    moveX = touch.x;
    moveZ = touch.z;
  }

  const input: SimInput = {
    moveX,
    moveZ,
    actionPressed: queuedAction,
    stokePressed: queuedStoke,
    upgradeHearthPressed: queuedCraftHearth,
    craftTorchPressed: queuedCraftTorch,
  };

  queuedAction = false;
  queuedStoke = false;
  queuedCraftHearth = false;
  queuedCraftTorch = false;

  return input;
}

function tick(dt: number): void {
  const input = buildInput();
  const events = stepSim(state, input, dt);

  if (events.length > 0) {
    scene.applyEvents(events);
    sound.playEvents(events);
    hud.handleEvents(events);

    const milestone = events.some(
      (ev) =>
        ev.type === 'dawn' ||
        ev.type === 'wisp_banish' ||
        ev.type === 'upgrade' ||
        ev.type === 'gameover'
    );
    reportScoreIfNeeded(milestone);
  }

  const fireRatio = state.fire.fuel / Math.max(1, state.fire.maxFuel);
  sound.updateAmbience(dt, state.mode === 'playing', fireRatio);

  scene.render(state, dt);
  hud.update(state, dt);
}

const lifecycle = new FrameLifecycle({
  doc: document,
  win: window,
  canvas: scene.getCanvas(),
  requestFrame: (cb) => window.requestAnimationFrame(cb),
  cancelFrame: (id) => window.cancelAnimationFrame(id),
  now: () => performance.now(),
  onTick: (dt) => {
    tick(dt);
  },
  onPause: () => {
    heldKeys.clear();
    sound.suspend();
  },
  onResume: () => {
    sound.resume();
  },
  onDispose: () => {
    heldKeys.clear();
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onBlur);
    stageEl.removeEventListener('click', onStageClick);
    window.removeEventListener('resize', onResize);
    sound.dispose();
    scene.dispose();
  },
});

// Render live sunlit scene immediately on first frame when visible
if (!document.hidden) {
  scene.render(state, 0.016);
  hud.update(state, 0.016);
}
lifecycle.start();
