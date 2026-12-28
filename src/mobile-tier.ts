import * as THREE from 'three';

export interface RenderTier {
  mobile: boolean;
  antialias: boolean;
  maxPixelRatio: number;
  shadowMapType: THREE.ShadowMapType;
  shadowMapSize: number;
}

export interface RenderTierEnv {
  matchMedia?: (query: string) => { matches: boolean } | null | undefined;
  maxTouchPoints?: number;
  innerWidth?: number;
  innerHeight?: number;
  userAgent?: string;
}

export const MOBILE_RENDER_TIER: Readonly<RenderTier> = Object.freeze({
  mobile: true,
  antialias: false,
  maxPixelRatio: 1.5,
  shadowMapType: THREE.PCFShadowMap,
  shadowMapSize: 512,
});

export const DESKTOP_RENDER_TIER: Readonly<RenderTier> = Object.freeze({
  mobile: false,
  antialias: true,
  maxPixelRatio: 2,
  shadowMapType: THREE.PCFSoftShadowMap,
  shadowMapSize: 1024,
});

const PHONE_UA_RE = /\b(?:iPhone|iPod|Mobile)\b/i;

interface GlobalBrowserLike {
  window?: {
    matchMedia?: (query: string) => { matches: boolean };
    innerWidth?: number;
    innerHeight?: number;
  };
  navigator?: {
    maxTouchPoints?: number;
    userAgent?: string;
  };
}

function readBrowserEnv(): RenderTierEnv {
  const g = globalThis as unknown as GlobalBrowserLike;
  const win = g.window;
  const nav = g.navigator;
  return {
    matchMedia:
      win && typeof win.matchMedia === 'function'
        ? (query: string) => win.matchMedia!(query)
        : undefined,
    maxTouchPoints: nav?.maxTouchPoints,
    innerWidth: win?.innerWidth,
    innerHeight: win?.innerHeight,
    userAgent: nav?.userAgent,
  };
}

export function isCoarsePointer(env?: RenderTierEnv): boolean {
  const target = env ?? readBrowserEnv();

  if (typeof target.matchMedia === 'function') {
    try {
      if (target.matchMedia('(pointer: coarse)')?.matches) {
        return true;
      }
      if (
        target.matchMedia('(any-pointer: coarse)')?.matches &&
        !target.matchMedia('(pointer: fine)')?.matches
      ) {
        return true;
      }
      return false;
    } catch {
      // Fall through to touch/viewport heuristic
    }
  }

  const touchPoints = target.maxTouchPoints ?? 0;
  if (touchPoints > 0) {
    const w = target.innerWidth;
    const h = target.innerHeight;
    if (
      typeof w === 'number' &&
      Number.isFinite(w) &&
      w > 0 &&
      typeof h === 'number' &&
      Number.isFinite(h) &&
      h > 0
    ) {
      return Math.min(w, h) <= 900;
    }
    return true;
  }

  return false;
}

function isPhoneUserAgent(userAgent?: string): boolean {
  return typeof userAgent === 'string' && PHONE_UA_RE.test(userAgent);
}

export function resolveRenderTier(env?: RenderTierEnv): RenderTier {
  const target = env ?? readBrowserEnv();
  const mobile = isCoarsePointer(target) || isPhoneUserAgent(target.userAgent);
  return mobile ? { ...MOBILE_RENDER_TIER } : { ...DESKTOP_RENDER_TIER };
}

export const DEFAULT_PORTRAIT_MAX_FOV = 68;

export function clampPixelRatio(devicePixelRatio: number | undefined, maxPixelRatio: number): number {
  const dpr =
    typeof devicePixelRatio === 'number' && Number.isFinite(devicePixelRatio) && devicePixelRatio > 0
      ? devicePixelRatio
      : 1;
  return Math.min(dpr, maxPixelRatio);
}

/**
 * Keeps desktop/landscape (aspect >= 1) camera FOV unchanged, while smoothly
 * widening vertical FOV in portrait (aspect < 1) up to `maxFov` degrees so
 * horizontal framing retains surrounding trees, firewood, and threats.
 */
export function resolveCameraFov(
  baseFov: number,
  aspect: number,
  maxFov = DEFAULT_PORTRAIT_MAX_FOV
): number {
  if (!Number.isFinite(baseFov) || baseFov <= 0 || baseFov >= 180) {
    return baseFov;
  }
  if (!Number.isFinite(aspect) || aspect <= 0 || aspect >= 1) {
    return baseFov;
  }
  const effectiveMaxFov = Number.isFinite(maxFov)
    ? Math.max(baseFov, maxFov)
    : Math.max(baseFov, DEFAULT_PORTRAIT_MAX_FOV);
  const halfBaseRad = (baseFov * Math.PI) / 360;
  const widenedFov = (2 * Math.atan(Math.tan(halfBaseRad) / aspect) * 180) / Math.PI;
  return Math.min(effectiveMaxFov, widenedFov);
}
