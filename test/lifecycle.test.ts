import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DisposableLike,
  DocumentLike,
  EventHandler,
  FrameLifecycle,
  ListenerTarget,
  Object3DLike,
  RendererLike,
  SceneLike,
  disposeThreeResources,
} from '../src/lifecycle.js';

class MockTarget implements ListenerTarget {
  readonly listeners = new Map<string, Set<EventHandler>>();

  addEventListener(type: string, listener: EventHandler): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: EventHandler): void {
    this.listeners.get(type)?.delete(listener);
  }

  emit(type: string, event?: unknown): void {
    const set = this.listeners.get(type);
    if (!set) return;
    for (const fn of [...set]) {
      fn(event);
    }
  }

  listenerCount(type?: string): number {
    if (type !== undefined) {
      return this.listeners.get(type)?.size ?? 0;
    }
    let total = 0;
    for (const set of this.listeners.values()) {
      total += set.size;
    }
    return total;
  }
}

class MockDocument extends MockTarget implements DocumentLike {
  hidden = false;
}

class MockRafScheduler {
  private nextId = 1;
  readonly pending = new Map<number, (nowMs: number) => void>();
  readonly canceledIds: number[] = [];
  maxConcurrentPending = 0;

  requestFrame = (cb: (nowMs: number) => void): number => {
    const id = this.nextId++;
    this.pending.set(id, cb);
    if (this.pending.size > this.maxConcurrentPending) {
      this.maxConcurrentPending = this.pending.size;
    }
    return id;
  };

  cancelFrame = (id: number): void => {
    this.canceledIds.push(id);
    this.pending.delete(id);
  };

  flushNext(nowMs: number): boolean {
    const first = this.pending.entries().next();
    if (first.done) return false;
    const [id, cb] = first.value;
    this.pending.delete(id);
    cb(nowMs);
    return true;
  }
}

test('FrameLifecycle maintains single RAF across visibilitychange hide/show cycles and resets clock on resume', () => {
  const doc = new MockDocument();
  const win = new MockTarget();
  const canvas = new MockTarget();
  const raf = new MockRafScheduler();

  let nowMs = 1000;
  const ticks: Array<{ dt: number; nowMs: number }> = [];
  const pauses: string[] = [];
  const resumes: string[] = [];

  const lifecycle = new FrameLifecycle({
    doc,
    win,
    canvas,
    requestFrame: raf.requestFrame,
    cancelFrame: raf.cancelFrame,
    now: () => nowMs,
    onTick: (dt, t) => ticks.push({ dt, nowMs: t }),
    onPause: (reason) => pauses.push(reason),
    onResume: (reason) => resumes.push(reason),
  });

  lifecycle.start();
  // Repeated start() must not stack a duplicate RAF
  lifecycle.start();
  assert.equal(raf.pending.size, 1);
  assert.notEqual(lifecycle.getRafId(), null);

  // Run two normal frames
  nowMs = 1016;
  raf.flushNext(nowMs);
  nowMs = 1032;
  raf.flushNext(nowMs);
  assert.equal(ticks.length, 2);
  assert.ok(Math.abs(ticks[0].dt - 0.016) < 1e-6);
  assert.ok(Math.abs(ticks[1].dt - 0.016) < 1e-6);
  assert.equal(raf.pending.size, 1);

  // Hide tab -> cancels RAF and pauses
  doc.hidden = true;
  doc.emit('visibilitychange');
  assert.equal(lifecycle.getRafId(), null);
  assert.equal(raf.pending.size, 0);
  assert.deepEqual(pauses, ['hidden']);

  // Duplicate hidden event does nothing
  doc.emit('visibilitychange');
  assert.equal(pauses.length, 1);

  // Advance clock by 60 seconds while hidden, then resume
  nowMs = 61032;
  doc.hidden = false;
  doc.emit('visibilitychange');
  assert.equal(raf.pending.size, 1);
  assert.deepEqual(resumes, ['visible']);

  // Duplicate visible event while already running must NOT stack duplicate RAF
  doc.emit('visibilitychange');
  assert.equal(raf.pending.size, 1);
  assert.equal(resumes.length, 1);

  // First resumed frame must use reset clock (dt = 0.016, NOT 0.05 spike)
  nowMs = 61048;
  raf.flushNext(nowMs);
  assert.equal(ticks.length, 3);
  assert.ok(Math.abs(ticks[2].dt - 0.016) < 1e-6, `Expected reset dt ~0.016, got ${ticks[2].dt}`);

  // Rapid hide/show stress cycles never exceed 1 pending RAF
  for (let i = 0; i < 6; i += 1) {
    doc.hidden = true;
    doc.emit('visibilitychange');
    assert.equal(raf.pending.size, 0);
    nowMs += 500;
    doc.hidden = false;
    doc.emit('visibilitychange');
    assert.equal(raf.pending.size, 1);
    nowMs += 16;
    raf.flushNext(nowMs);
  }

  assert.equal(raf.maxConcurrentPending, 1, 'must never have more than 1 active RAF scheduled');

  // Even if an old canceled callback fires late, frameToken prevents duplicate chains
  let capturedStaleCb: ((nowMs: number) => void) | null = null;
  const staleRaf = new MockRafScheduler();
  const wrappedRequest = (cb: (nowMs: number) => void) => {
    if (!capturedStaleCb) capturedStaleCb = cb;
    return staleRaf.requestFrame(cb);
  };
  const doc2 = new MockDocument();
  const win2 = new MockTarget();
  const canvas2 = new MockTarget();
  let ticks2 = 0;
  const lc2 = new FrameLifecycle({
    doc: doc2,
    win: win2,
    canvas: canvas2,
    requestFrame: wrappedRequest,
    cancelFrame: staleRaf.cancelFrame,
    now: () => 2000,
    onTick: () => {
      ticks2 += 1;
    },
  });
  lc2.start();
  doc2.hidden = true;
  doc2.emit('visibilitychange');
  doc2.hidden = false;
  doc2.emit('visibilitychange');
  assert.equal(staleRaf.pending.size, 1);
  // Invoke stale callback from before pause/resume
  capturedStaleCb!(2016);
  assert.equal(ticks2, 0, 'stale RAF callback must be ignored');
  assert.equal(staleRaf.pending.size, 1, 'stale RAF callback must not stack duplicate RAF');
  lc2.dispose();
});

test('FrameLifecycle starts paused when document begins hidden and activates on visible', () => {
  const doc = new MockDocument();
  doc.hidden = true;
  const win = new MockTarget();
  const canvas = new MockTarget();
  const raf = new MockRafScheduler();

  let nowMs = 500;
  let tickCount = 0;

  const lifecycle = new FrameLifecycle({
    doc,
    win,
    canvas,
    requestFrame: raf.requestFrame,
    cancelFrame: raf.cancelFrame,
    now: () => nowMs,
    onTick: () => {
      tickCount += 1;
    },
  });

  lifecycle.start();
  assert.equal(raf.pending.size, 0);
  assert.equal(lifecycle.getRafId(), null);

  nowMs = 2000;
  doc.hidden = false;
  doc.emit('visibilitychange');
  assert.equal(raf.pending.size, 1);

  nowMs = 2016;
  raf.flushNext(nowMs);
  assert.equal(tickCount, 1);
});

test('FrameLifecycle handles webglcontextlost and webglcontextrestored cleanly with visibility gating', () => {
  const doc = new MockDocument();
  const win = new MockTarget();
  const canvas = new MockTarget();
  const raf = new MockRafScheduler();

  let nowMs = 100;
  const ticks: number[] = [];
  const pauses: string[] = [];
  const resumes: string[] = [];

  const lifecycle = new FrameLifecycle({
    doc,
    win,
    canvas,
    requestFrame: raf.requestFrame,
    cancelFrame: raf.cancelFrame,
    now: () => nowMs,
    onTick: (dt) => ticks.push(dt),
    onPause: (r) => pauses.push(r),
    onResume: (r) => resumes.push(r),
  });

  lifecycle.start();
  assert.equal(raf.pending.size, 1);

  // Context lost must call preventDefault() and cancel RAF
  let prevented = false;
  canvas.emit('webglcontextlost', {
    preventDefault: () => {
      prevented = true;
    },
  });
  assert.equal(prevented, true, 'webglcontextlost must call event.preventDefault()');
  assert.equal(lifecycle.isContextLost(), true);
  assert.equal(lifecycle.getRafId(), null);
  assert.equal(raf.pending.size, 0);
  assert.deepEqual(pauses, ['contextlost']);

  // Visibility event while context is lost must NOT restart RAF
  doc.hidden = false;
  doc.emit('visibilitychange');
  assert.equal(raf.pending.size, 0);

  // Context restored while tab is hidden must NOT restart RAF yet
  doc.hidden = true;
  canvas.emit('webglcontextrestored');
  assert.equal(lifecycle.isContextLost(), false);
  assert.equal(raf.pending.size, 0);

  // Tab becomes visible -> now resumes with reset clock
  nowMs = 5000;
  doc.hidden = false;
  doc.emit('visibilitychange');
  assert.equal(raf.pending.size, 1);
  assert.deepEqual(resumes, ['visible']);

  nowMs = 5016;
  raf.flushNext(nowMs);
  assert.equal(ticks.length, 1);
  assert.ok(Math.abs(ticks[0] - 0.016) < 1e-6);

  // Lose and restore while visible -> resumes directly on webglcontextrestored
  canvas.emit('webglcontextlost', { preventDefault: () => {} });
  assert.equal(raf.pending.size, 0);

  nowMs = 9000;
  canvas.emit('webglcontextrestored');
  assert.equal(raf.pending.size, 1);
  assert.deepEqual(resumes, ['visible', 'contextrestored']);

  nowMs = 9016;
  raf.flushNext(nowMs);
  assert.equal(ticks.length, 2);
  assert.ok(Math.abs(ticks[1] - 0.016) < 1e-6);
  assert.equal(raf.maxConcurrentPending, 1);
});

test('FrameLifecycle preserves bfcache (no beforeunload, ignores persisted pagehide) and disposes idempotently on non-persisted pagehide', () => {
  const doc = new MockDocument();
  const win = new MockTarget();
  const canvas = new MockTarget();
  const raf = new MockRafScheduler();

  let disposeCount = 0;

  const lifecycle = new FrameLifecycle({
    doc,
    win,
    canvas,
    requestFrame: raf.requestFrame,
    cancelFrame: raf.cancelFrame,
    now: () => 1000,
    onTick: () => {},
    onDispose: () => {
      disposeCount += 1;
    },
  });

  lifecycle.start();

  // Must NEVER attach beforeunload (breaks bfcache)
  assert.equal(win.listenerCount('beforeunload'), 0, 'beforeunload must not be attached');
  assert.equal(win.listenerCount('pagehide'), 1);
  assert.equal(doc.listenerCount('visibilitychange'), 1);
  assert.equal(canvas.listenerCount('webglcontextlost'), 1);
  assert.equal(canvas.listenerCount('webglcontextrestored'), 1);

  // Persisted pagehide (bfcache) must NOT dispose
  win.emit('pagehide', { persisted: true });
  assert.equal(lifecycle.isDisposed(), false);
  assert.equal(disposeCount, 0);
  assert.equal(raf.pending.size, 1);

  // Non-persisted pagehide disposes cleanly and removes all listeners
  win.emit('pagehide', { persisted: false });
  assert.equal(lifecycle.isDisposed(), true);
  assert.equal(disposeCount, 1);
  assert.equal(lifecycle.getRafId(), null);
  assert.equal(raf.pending.size, 0);
  assert.equal(win.listenerCount(), 0);
  assert.equal(doc.listenerCount(), 0);
  assert.equal(canvas.listenerCount(), 0);

  // Subsequent dispose() or events are no-ops (idempotent)
  const cancelsBefore = raf.canceledIds.length;
  lifecycle.dispose();
  canvas.emit('webglcontextrestored');
  doc.emit('visibilitychange');
  assert.equal(disposeCount, 1);
  assert.equal(raf.canceledIds.length, cancelsBefore);
  assert.equal(raf.pending.size, 0);
});

test('disposeThreeResources deduplicates geometries, materials, textures, disposes renderer, and calls WEBGL_lose_context safely', () => {
  const makeTracked = (extra: Record<string, unknown> = {}) => {
    let count = 0;
    return {
      ...extra,
      get count() {
        return count;
      },
      dispose() {
        count += 1;
      },
    };
  };

  const sharedGeo = makeTracked();
  const uniqueGeo = makeTracked();
  const extraGeo = makeTracked();
  const sharedTex = makeTracked({ isTexture: true });
  const bumpTex = makeTracked({ isTexture: true });
  const uniformTex = makeTracked({ isTexture: true });
  const bgTex = makeTracked({ isTexture: true });
  const extraTex = makeTracked({ isTexture: true });

  const sharedMat = makeTracked({ map: sharedTex, bumpMap: bumpTex });
  const shaderMat = makeTracked({ uniforms: { uTex: { value: uniformTex }, uVal: { value: 1 } } });
  const extraMat = makeTracked({ map: sharedTex });
  const shadowRt = makeTracked();

  const nodes: Object3DLike[] = [
    { geometry: sharedGeo, material: sharedMat, traverse() {} },
    { geometry: sharedGeo, material: [sharedMat, shaderMat], traverse() {} },
    { geometry: uniqueGeo, material: sharedMat, shadow: { map: shadowRt }, traverse() {} },
  ];

  const scene: SceneLike = {
    background: bgTex,
    traverse(cb) {
      for (const n of nodes) cb(n);
    },
  };

  let rendererDisposed = 0;
  let loseContextCalled = 0;
  const renderer: RendererLike = {
    dispose() {
      rendererDisposed += 1;
    },
    getContext() {
      return {
        isContextLost: () => false,
        getExtension: (name) => {
          assert.equal(name, 'WEBGL_lose_context');
          return {
            loseContext: () => {
              loseContextCalled += 1;
            },
          };
        },
      };
    },
  };

  disposeThreeResources({
    scene,
    renderer,
    extraGeometries: [sharedGeo, extraGeo],
    extraMaterials: [sharedMat, extraMat],
    extraTextures: [sharedTex, extraTex],
  });

  // Every unique resource disposed exactly once despite sharing
  assert.equal(sharedGeo.count, 1);
  assert.equal(uniqueGeo.count, 1);
  assert.equal(extraGeo.count, 1);
  assert.equal(sharedTex.count, 1);
  assert.equal(bumpTex.count, 1);
  assert.equal(uniformTex.count, 1);
  assert.equal(bgTex.count, 1);
  assert.equal(extraTex.count, 1);
  assert.equal(sharedMat.count, 1);
  assert.equal(shaderMat.count, 1);
  assert.equal(extraMat.count, 1);
  assert.equal(shadowRt.count, 1);
  assert.equal(rendererDisposed, 1);
  assert.equal(loseContextCalled, 1);

  // Throwing WEBGL_lose_context is safely swallowed inside try/catch
  let throwingRendererDisposed = 0;
  const throwingRenderer: RendererLike = {
    dispose() {
      throwingRendererDisposed += 1;
    },
    getContext() {
      return {
        getExtension() {
          throw new Error('driver error');
        },
      };
    },
  };

  const emptyScene: SceneLike = {
    traverse() {},
  };
  assert.doesNotThrow(() => {
    disposeThreeResources({ scene: emptyScene, renderer: throwingRenderer });
  });
  assert.equal(throwingRendererDisposed, 1);

  // Already-lost WebGL context does not invoke loseContext() again
  let lostContextLoseCalls = 0;
  const alreadyLostRenderer: RendererLike = {
    dispose() {},
    getContext() {
      return {
        isContextLost: () => true,
        getExtension() {
          return {
            loseContext() {
              lostContextLoseCalls += 1;
            },
          };
        },
      };
    },
  };
  const dummyGeo: DisposableLike = { dispose() {} };
  disposeThreeResources({ scene: emptyScene, renderer: alreadyLostRenderer, extraGeometries: [dummyGeo] });
  assert.equal(lostContextLoseCalls, 0);
});
