export type EventHandler = (event?: unknown) => void;

export interface ListenerTarget {
  addEventListener(type: string, listener: EventHandler): void;
  removeEventListener(type: string, listener: EventHandler): void;
}

export interface DocumentLike extends ListenerTarget {
  readonly hidden: boolean;
}

export interface PageTransitionEventLike {
  readonly persisted?: boolean;
}

export interface PreventableEventLike {
  preventDefault?: () => void;
}

export type PauseReason = 'hidden' | 'contextlost';
export type ResumeReason = 'visible' | 'contextrestored';

export interface LifecycleOptions {
  doc: DocumentLike;
  win: ListenerTarget;
  canvas: ListenerTarget;
  requestFrame: (cb: (nowMs: number) => void) => number;
  cancelFrame: (id: number) => void;
  now: () => number;
  onTick: (dtSec: number, nowMs: number) => void;
  onPause?: (reason: PauseReason) => void;
  onResume?: (reason: ResumeReason) => void;
  onDispose?: () => void;
  maxDtSec?: number;
  minDtSec?: number;
}

export interface DisposableLike {
  dispose(): void;
}

export interface Object3DLike {
  geometry?: DisposableLike;
  material?: DisposableLike | DisposableLike[];
  shadow?: { map?: DisposableLike | null };
  traverse(callback: (obj: Object3DLike) => void): void;
}

export interface SceneLike extends Object3DLike {
  background?: unknown;
  environment?: unknown;
}

export interface WebGLContextLike {
  isContextLost?: () => boolean;
  getExtension(name: 'WEBGL_lose_context'): { loseContext(): void } | null;
}

export interface RendererLike extends DisposableLike {
  getContext(): WebGLContextLike | null;
}

export interface DisposeThreeOptions {
  scene: SceneLike;
  renderer?: RendererLike;
  extraGeometries?: Iterable<DisposableLike>;
  extraMaterials?: Iterable<DisposableLike>;
  extraTextures?: Iterable<DisposableLike>;
}

function isDisposable(value: unknown): value is DisposableLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { dispose?: unknown }).dispose === 'function'
  );
}

function isTextureLike(value: unknown): value is DisposableLike {
  return (
    isDisposable(value) &&
    (value as { isTexture?: unknown }).isTexture === true
  );
}

function collectMaterialTextures(material: DisposableLike, textures: Set<DisposableLike>): void {
  const record = material as unknown as Record<string, unknown>;
  for (const val of Object.values(record)) {
    if (isTextureLike(val)) {
      textures.add(val);
    }
  }

  const uniforms = record.uniforms;
  if (typeof uniforms === 'object' && uniforms !== null) {
    for (const entry of Object.values(uniforms as Record<string, unknown>)) {
      if (typeof entry === 'object' && entry !== null) {
        const uniformVal = (entry as { value?: unknown }).value;
        if (isTextureLike(uniformVal)) {
          textures.add(uniformVal);
        }
      }
    }
  }
}

/**
 * Deduplicates and disposes geometries, textures, materials, shadow maps,
 * renderer resources, and releases the WebGL context via WEBGL_lose_context.
 */
export function disposeThreeResources(options: DisposeThreeOptions): void {
  const geometries = new Set<DisposableLike>();
  const materials = new Set<DisposableLike>();
  const textures = new Set<DisposableLike>();
  const renderTargets = new Set<DisposableLike>();

  if (options.extraGeometries) {
    for (const geo of options.extraGeometries) {
      if (isDisposable(geo)) geometries.add(geo);
    }
  }
  if (options.extraMaterials) {
    for (const mat of options.extraMaterials) {
      if (isDisposable(mat)) {
        materials.add(mat);
        collectMaterialTextures(mat, textures);
      }
    }
  }
  if (options.extraTextures) {
    for (const tex of options.extraTextures) {
      if (isDisposable(tex)) textures.add(tex);
    }
  }

  if (isTextureLike(options.scene.background)) {
    textures.add(options.scene.background);
  }
  if (isTextureLike(options.scene.environment)) {
    textures.add(options.scene.environment);
  }

  options.scene.traverse((obj) => {
    if (isDisposable(obj.geometry)) {
      geometries.add(obj.geometry);
    }

    if (obj.material) {
      const matList = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of matList) {
        if (isDisposable(mat)) {
          materials.add(mat);
          collectMaterialTextures(mat, textures);
        }
      }
    }

    const shadowMap = obj.shadow?.map;
    if (isDisposable(shadowMap)) {
      renderTargets.add(shadowMap);
    }
  });

  for (const geo of geometries) {
    geo.dispose();
  }
  for (const tex of textures) {
    tex.dispose();
  }
  for (const mat of materials) {
    mat.dispose();
  }
  for (const rt of renderTargets) {
    rt.dispose();
  }

  if (options.renderer) {
    options.renderer.dispose();
    try {
      const gl = options.renderer.getContext();
      if (gl && !(typeof gl.isContextLost === 'function' && gl.isContextLost())) {
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      }
    } catch {
      // Ignore context-loss errors during teardown
    }
  }
}

/**
 * Single-RAF lifecycle controller handling visibilitychange pause/resume,
 * webglcontextlost/webglcontextrestored, and bfcache-safe non-persisted pagehide teardown.
 */
export class FrameLifecycle {
  private readonly doc: DocumentLike;
  private readonly win: ListenerTarget;
  private readonly canvas: ListenerTarget;
  private readonly requestFrame: (cb: (nowMs: number) => void) => number;
  private readonly cancelFrame: (id: number) => void;
  private readonly now: () => number;
  private readonly onTick: (dtSec: number, nowMs: number) => void;
  private readonly onPause?: (reason: PauseReason) => void;
  private readonly onResume?: (reason: ResumeReason) => void;
  private readonly onDispose?: () => void;
  private readonly maxDtSec: number;
  private readonly minDtSec: number;

  private rafId: number | null = null;
  private frameToken = 0;
  private started = false;
  private disposed = false;
  private contextLost = false;
  private lastFrameMs: number | null = null;

  constructor(options: LifecycleOptions) {
    this.doc = options.doc;
    this.win = options.win;
    this.canvas = options.canvas;
    this.requestFrame = options.requestFrame;
    this.cancelFrame = options.cancelFrame;
    this.now = options.now;
    this.onTick = options.onTick;
    this.onPause = options.onPause;
    this.onResume = options.onResume;
    this.onDispose = options.onDispose;
    this.maxDtSec = options.maxDtSec ?? 0.05;
    this.minDtSec = options.minDtSec ?? 0.001;
  }

  getRafId(): number | null {
    return this.rafId;
  }

  isRunning(): boolean {
    return this.rafId !== null;
  }

  isDisposed(): boolean {
    return this.disposed;
  }

  isContextLost(): boolean {
    return this.contextLost;
  }

  private canRun(): boolean {
    return this.started && !this.disposed && !this.contextLost && !this.doc.hidden;
  }

  private scheduleFrame(): void {
    if (this.rafId !== null || !this.canRun()) {
      return;
    }
    const token = ++this.frameToken;
    this.rafId = this.requestFrame((nowMs: number) => {
      if (token !== this.frameToken) {
        return;
      }
      this.handleFrame(nowMs);
    });
  }

  private stopFrame(): void {
    this.frameToken += 1;
    if (this.rafId !== null) {
      const id = this.rafId;
      this.rafId = null;
      this.cancelFrame(id);
    }
  }

  private handleFrame(nowMs: number): void {
    this.rafId = null;
    if (!this.canRun()) {
      return;
    }

    const prev = this.lastFrameMs;
    this.lastFrameMs = nowMs;
    const rawDt = prev === null ? 0.016 : (nowMs - prev) / 1000;
    const clampedDt = Number.isFinite(rawDt)
      ? Math.min(this.maxDtSec, Math.max(this.minDtSec, rawDt))
      : 0.016;

    this.onTick(clampedDt, nowMs);

    if (this.canRun()) {
      this.scheduleFrame();
    }
  }

  private readonly onVisibilityChange: EventHandler = () => {
    if (this.disposed) return;

    if (this.doc.hidden) {
      if (this.rafId !== null) {
        this.stopFrame();
        this.onPause?.('hidden');
      }
      return;
    }

    if (!this.canRun() || this.rafId !== null) {
      return;
    }

    this.lastFrameMs = this.now();
    this.onResume?.('visible');
    this.scheduleFrame();
  };

  private readonly onContextLost: EventHandler = (rawEvent?: unknown) => {
    if (this.disposed) return;

    const event = rawEvent as PreventableEventLike | undefined;
    event?.preventDefault?.();

    const wasLost = this.contextLost;
    this.contextLost = true;
    this.stopFrame();
    if (!wasLost) {
      this.onPause?.('contextlost');
    }
  };

  private readonly onContextRestored: EventHandler = () => {
    if (this.disposed) return;

    this.contextLost = false;
    if (!this.canRun() || this.rafId !== null) {
      return;
    }

    this.lastFrameMs = this.now();
    this.onResume?.('contextrestored');
    this.scheduleFrame();
  };

  private readonly onPageHide: EventHandler = (rawEvent?: unknown) => {
    const event = rawEvent as PageTransitionEventLike | undefined;
    if (event?.persisted) {
      return;
    }
    this.dispose();
  };

  start(): void {
    if (this.disposed || this.started) {
      return;
    }
    this.started = true;

    this.doc.addEventListener('visibilitychange', this.onVisibilityChange);
    this.canvas.addEventListener('webglcontextlost', this.onContextLost);
    this.canvas.addEventListener('webglcontextrestored', this.onContextRestored);
    this.win.addEventListener('pagehide', this.onPageHide);

    if (this.canRun()) {
      this.lastFrameMs = this.now();
      this.scheduleFrame();
    }
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    const wasStarted = this.started;
    this.started = false;
    this.stopFrame();

    if (wasStarted) {
      this.doc.removeEventListener('visibilitychange', this.onVisibilityChange);
      this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
      this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
      this.win.removeEventListener('pagehide', this.onPageHide);
    }

    this.onDispose?.();
  }
}
