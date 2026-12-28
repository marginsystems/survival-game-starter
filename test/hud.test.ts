import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_CONFIG } from '../src/config.js';
import { HudCallbacks, HudController } from '../src/hud.js';
import { createSimState, startGame } from '../src/sim.js';

interface MutationRecord {
  id: string;
  op: string;
  value: unknown;
}

class MockClassList {
  private readonly classes = new Set<string>();

  constructor(
    private readonly id: string,
    private readonly onMutation: (rec: MutationRecord) => void
  ) {}

  add(...tokens: string[]): void {
    for (const token of tokens) {
      this.classes.add(token);
      this.onMutation({ id: this.id, op: 'classList.add', value: token });
    }
  }

  remove(...tokens: string[]): void {
    for (const token of tokens) {
      this.classes.delete(token);
      this.onMutation({ id: this.id, op: 'classList.remove', value: token });
    }
  }

  toggle(token: string, force?: boolean): boolean {
    const next = force === undefined ? !this.classes.has(token) : Boolean(force);
    if (next) {
      this.classes.add(token);
    } else {
      this.classes.delete(token);
    }
    this.onMutation({ id: this.id, op: 'classList.toggle', value: `${token}:${next}` });
    return next;
  }

  contains(token: string): boolean {
    return this.classes.has(token);
  }
}

class MockElement {
  private _textContent = '';
  private _innerHTML = '';
  private readonly attrs = new Map<string, string>();
  private readonly styleProps = new Map<string, string>();
  readonly classList: MockClassList;
  readonly style: {
    strokeDashoffset: string;
    width: string;
    transform: string;
    setProperty: (name: string, value: string) => void;
  };

  constructor(
    readonly id: string,
    private readonly onMutation: (rec: MutationRecord) => void
  ) {
    this.classList = new MockClassList(id, onMutation);
    this.style = {
      get strokeDashoffset(): string {
        return styleMap.get('strokeDashoffset') ?? '';
      },
      set strokeDashoffset(val: string) {
        styleMap.set('strokeDashoffset', val);
        onMutation({ id, op: 'style.strokeDashoffset', value: val });
      },
      get width(): string {
        return styleMap.get('width') ?? '';
      },
      set width(val: string) {
        styleMap.set('width', val);
        onMutation({ id, op: 'style.width', value: val });
      },
      get transform(): string {
        return styleMap.get('transform') ?? '';
      },
      set transform(val: string) {
        styleMap.set('transform', val);
        onMutation({ id, op: 'style.transform', value: val });
      },
      setProperty: (name: string, value: string) => {
        styleMap.set(name, value);
        onMutation({ id, op: `style.setProperty:${name}`, value });
      },
    };
    const styleMap = this.styleProps;
  }

  get textContent(): string {
    return this._textContent;
  }

  set textContent(value: string) {
    this._textContent = value;
    this.onMutation({ id: this.id, op: 'textContent', value });
  }

  get innerHTML(): string {
    return this._innerHTML;
  }

  set innerHTML(value: string) {
    this._innerHTML = value;
    this.onMutation({ id: this.id, op: 'innerHTML', value });
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
    this.onMutation({ id: this.id, op: `setAttribute:${name}`, value });
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  addEventListener(): void {
    // No-op in unit tests
  }

  setPointerCapture(): void {
    // No-op in unit tests
  }

  getBoundingClientRect(): { left: number; top: number; width: number; height: number } {
    return { left: 0, top: 0, width: 100, height: 100 };
  }
}

const HUD_ELEMENT_IDS = [
  'hud',
  'overlay-title',
  'overlay-pause',
  'overlay-gameover',
  'dial-arc',
  'dial-icon',
  'dial-day',
  'day-label',
  'phase-label',
  'bar-warmth',
  'bar-fire',
  'bar-health',
  'row-warmth',
  'row-fire',
  'row-health',
  'score-val',
  'wood-val',
  'shards-val',
  'btn-craft-hearth',
  'label-hearth',
  'btn-craft-torch',
  'toast',
  'icon-sound',
  'gameover-title',
  'gameover-desc',
  'go-score',
  'go-day',
  'go-best',
  'touch-controls',
  'stick-base',
  'stick-knob',
  'title-heading',
  'title-tagline',
  'btn-play',
  'btn-resume',
  'btn-restart',
  'btn-pause',
  'btn-mute',
  'touch-action',
  'touch-stoke',
] as const;

const NOOP_CALLBACKS: HudCallbacks = {
  onStart: () => {},
  onResume: () => {},
  onRestart: () => {},
  onTogglePause: () => {},
  onToggleMute: () => {},
  onCraftHearth: () => {},
  onCraftTorch: () => {},
  onTouchAction: () => {},
  onTouchStoke: () => {},
};

function createHudHarness() {
  const mutations: MutationRecord[] = [];
  const elements = new Map<string, MockElement>();
  const record = (rec: MutationRecord) => mutations.push(rec);

  for (const id of HUD_ELEMENT_IDS) {
    elements.set(id, new MockElement(id, record));
  }

  const rootEl = new MockElement(':root', record);
  const mockDoc = {
    title: '',
    documentElement: rootEl,
    getElementById: (id: string) => elements.get(id) ?? null,
  };
  const mockWin = {
    matchMedia: () => ({ matches: false }),
  };

  const prevDocDesc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const prevWinDesc = Object.getOwnPropertyDescriptor(globalThis, 'window');

  Object.defineProperty(globalThis, 'document', {
    value: mockDoc,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'window', {
    value: mockWin,
    configurable: true,
    writable: true,
  });

  const hud = new HudController(DEFAULT_CONFIG, NOOP_CALLBACKS);

  const restore = () => {
    if (prevDocDesc) {
      Object.defineProperty(globalThis, 'document', prevDocDesc);
    } else {
      delete (globalThis as Record<string, unknown>).document;
    }
    if (prevWinDesc) {
      Object.defineProperty(globalThis, 'window', prevWinDesc);
    } else {
      delete (globalThis as Record<string, unknown>).window;
    }
  };

  return {
    hud,
    elements,
    mutations,
    clearMutations: () => {
      mutations.length = 0;
    },
    getEl: (id: string) => {
      const el = elements.get(id);
      assert.ok(el, `Expected element #${id}`);
      return el;
    },
    restore,
  };
}

test('HudController.update dirty-checks all HUD DOM mutations and performs zero writes on unchanged frames', () => {
  const harness = createHudHarness();
  try {
    const { hud, mutations, clearMutations, getEl } = harness;
    const state = createSimState(DEFAULT_CONFIG, 104729);
    startGame(state);

    // First frame populates every HUD field
    clearMutations();
    hud.update(state, 0.016);
    assert.ok(mutations.length > 0, 'Initial update should populate HUD DOM elements');

    assert.equal(getEl('dial-icon').textContent, '\u2600');
    assert.equal(getEl('dial-day').textContent, 'D1');
    assert.equal(getEl('day-label').textContent, 'Day 1');
    assert.equal(getEl('phase-label').textContent, 'Afternoon');
    assert.equal(getEl('label-hearth').textContent, 'Hearth Lv.2 (3)');
    assert.equal(
      mutations.filter((m) => m.id === 'dial-icon' && m.op === 'innerHTML').length,
      0,
      'dialIcon must use textContent instead of innerHTML'
    );

    // Repeated frames with identical state must perform ZERO DOM mutations
    clearMutations();
    for (let i = 0; i < 10; i += 1) {
      hud.update(state, 0.016);
    }
    assert.equal(
      mutations.length,
      0,
      `Expected zero DOM mutations on unchanged frames, got: ${JSON.stringify(mutations)}`
    );

    // Tiny float deltas that round to identical displayed strings perform zero DOM writes
    clearMutations();
    state.player.warmth += 0.01;
    state.fire.fuel += 0.01;
    state.timeOfDay += 0.000001;
    hud.update(state, 0.016);
    assert.equal(
      mutations.length,
      0,
      `Sub-rounding float changes must not mutate DOM: ${JSON.stringify(mutations)}`
    );

    // Meaningful timeOfDay change updates only dialArc.style.strokeDashoffset
    clearMutations();
    state.timeOfDay = 0.25;
    hud.update(state, 0.016);
    assert.deepEqual(
      mutations.map((m) => `${m.id}:${m.op}`),
      ['dial-arc:style.strokeDashoffset']
    );
    clearMutations();
    hud.update(state, 0.016);
    assert.equal(mutations.length, 0);

    // Mutating only score, wood, and shards touches only those three text nodes
    clearMutations();
    state.score = 125;
    state.player.wood = 7;
    state.player.shards = 2;
    hud.update(state, 0.016);
    assert.deepEqual(
      mutations.map((m) => `${m.id}:${m.op}=${m.value}`),
      [
        'score-val:textContent=125',
        'wood-val:textContent=7',
        'shards-val:textContent=2',
      ]
    );

    // Repeat with new unchanged values -> zero mutations
    clearMutations();
    hud.update(state, 0.016);
    assert.equal(mutations.length, 0);

    // Transition dusk -> night -> dawn updates dialIcon via textContent only when isNight flips
    clearMutations();
    state.phase = 'dusk';
    hud.update(state, 0.016);
    assert.equal(getEl('phase-label').textContent, 'Dusk');
    assert.equal(getEl('dial-arc').getAttribute('stroke'), '#fb923c');
    assert.equal(
      mutations.filter((m) => m.id === 'dial-icon').length,
      0,
      'dialIcon stays sun during dusk so it must not be rewritten'
    );

    clearMutations();
    state.phase = 'night';
    hud.update(state, 0.016);
    assert.equal(getEl('dial-icon').textContent, '\u263E');
    assert.equal(getEl('dial-arc').getAttribute('stroke'), '#818cf8');
    assert.equal(
      mutations.filter((m) => m.id === 'dial-icon' && m.op === 'innerHTML').length,
      0,
      'dialIcon must never write innerHTML on night transition'
    );
    assert.equal(
      mutations.filter((m) => m.id === 'dial-icon' && m.op === 'textContent').length,
      1
    );

    // Unchanged night frame performs zero mutations
    clearMutations();
    hud.update(state, 0.016);
    assert.equal(mutations.length, 0);

    // Dawn flips dialIcon back to sun glyph and updates day labels once
    clearMutations();
    state.phase = 'dawn';
    state.day = 2;
    hud.update(state, 0.016);
    assert.equal(getEl('dial-icon').textContent, '\u2600');
    assert.equal(getEl('dial-day').textContent, 'D2');
    assert.equal(getEl('day-label').textContent, 'Day 2');
    assert.equal(getEl('phase-label').textContent, 'Dawn');
    clearMutations();
    hud.update(state, 0.016);
    assert.equal(mutations.length, 0);

    // Crossing low vital thresholds updates bar width & low class once, then stays clean
    clearMutations();
    state.player.warmth = 20;
    state.fire.fuel = 15;
    state.player.health = 25;
    hud.update(state, 0.016);
    assert.equal(getEl('bar-warmth').style.width, '20%');
    assert.equal(getEl('bar-fire').style.width, '15%');
    assert.equal(getEl('bar-health').style.width, '25%');
    assert.equal(getEl('row-warmth').classList.contains('low'), true);
    assert.equal(getEl('row-fire').classList.contains('low'), true);
    assert.equal(getEl('row-health').classList.contains('low'), true);

    clearMutations();
    hud.update(state, 0.016);
    assert.equal(mutations.length, 0);

    // Crafting readiness & upgrades only mutate changed button states
    clearMutations();
    state.canCraftAtHearth = true;
    state.player.shards = 3;
    hud.update(state, 0.016);
    assert.equal(getEl('btn-craft-hearth').classList.contains('ready'), true);
    assert.equal(getEl('btn-craft-torch').classList.contains('ready'), true);

    clearMutations();
    state.fire.hearthLevel = 2;
    state.player.hasTorch = true;
    hud.update(state, 0.016);
    assert.equal(getEl('label-hearth').textContent, 'Hearth Lv.3 (5)');
    assert.equal(getEl('btn-craft-torch').classList.contains('done'), true);

    clearMutations();
    hud.update(state, 0.016);
    assert.equal(mutations.length, 0);

    // Maxed hearth marks button done once and performs zero mutations thereafter
    clearMutations();
    state.fire.hearthLevel = 3;
    hud.update(state, 0.016);
    assert.equal(getEl('btn-craft-hearth').classList.contains('done'), true);
    clearMutations();
    hud.update(state, 0.016);
    assert.equal(mutations.length, 0);

    // Game over stats write once and perform zero mutations on repeated gameover frames
    clearMutations();
    state.mode = 'gameover';
    state.causeOfDeath = 'cold';
    state.day = 3;
    state.score = 450;
    state.bestScore = 600;
    hud.update(state, 0.016);
    assert.equal(getEl('gameover-title').textContent, 'The Hearth Went Cold');
    assert.equal(getEl('go-score').textContent, '450');
    assert.equal(getEl('go-day').textContent, '3');
    assert.equal(getEl('go-best').textContent, '600');

    clearMutations();
    for (let i = 0; i < 5; i += 1) {
      hud.update(state, 0.016);
    }
    assert.equal(
      mutations.length,
      0,
      `Expected zero DOM mutations on repeated gameover frames, got: ${JSON.stringify(mutations)}`
    );

    // Changing causeOfDeath updates only gameover title and description
    clearMutations();
    state.causeOfDeath = 'wisp';
    hud.update(state, 0.016);
    assert.equal(getEl('gameover-title').textContent, 'Overwhelmed by Wisps');
    assert.deepEqual(
      mutations.map((m) => `${m.id}:${m.op}`),
      ['gameover-title:textContent', 'gameover-desc:textContent']
    );

    clearMutations();
    hud.update(state, 0.016);
    assert.equal(mutations.length, 0);

    // setMuted also skips redundant innerHTML writes
    clearMutations();
    hud.setMuted(true);
    assert.equal(mutations.length, 1);
    clearMutations();
    hud.setMuted(true);
    assert.equal(mutations.length, 0);
  } finally {
    harness.restore();
  }
});
