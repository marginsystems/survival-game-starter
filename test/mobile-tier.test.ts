import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  DEFAULT_PORTRAIT_MAX_FOV,
  DESKTOP_RENDER_TIER,
  MOBILE_RENDER_TIER,
  clampPixelRatio,
  isCoarsePointer,
  resolveCameraFov,
  resolveRenderTier,
} from '../src/mobile-tier.js';

function makeMatchMedia(matches: Record<string, boolean>) {
  return (query: string) => ({ matches: Boolean(matches[query]) });
}

test('isCoarsePointer detects coarse-pointer phones without misclassifying desktop or touch laptops', () => {
  assert.equal(
    isCoarsePointer({
      matchMedia: makeMatchMedia({ '(pointer: coarse)': true }),
    }),
    true
  );

  assert.equal(
    isCoarsePointer({
      matchMedia: makeMatchMedia({
        '(pointer: coarse)': false,
        '(any-pointer: coarse)': true,
        '(pointer: fine)': false,
      }),
    }),
    true
  );

  // Desktop mouse/trackpad
  assert.equal(
    isCoarsePointer({
      matchMedia: makeMatchMedia({
        '(pointer: coarse)': false,
        '(pointer: fine)': true,
      }),
      maxTouchPoints: 0,
      innerWidth: 1280,
      innerHeight: 720,
    }),
    false
  );

  // Touchscreen laptop: primary pointer is fine
  assert.equal(
    isCoarsePointer({
      matchMedia: makeMatchMedia({
        '(pointer: coarse)': false,
        '(any-pointer: coarse)': true,
        '(pointer: fine)': true,
      }),
      maxTouchPoints: 10,
      innerWidth: 1440,
      innerHeight: 900,
    }),
    false
  );

  // Fallback when matchMedia is unavailable
  assert.equal(
    isCoarsePointer({
      maxTouchPoints: 5,
      innerWidth: 390,
      innerHeight: 844,
    }),
    true
  );
  assert.equal(
    isCoarsePointer({
      maxTouchPoints: 10,
      innerWidth: 1920,
      innerHeight: 1080,
    }),
    false
  );
  assert.equal(isCoarsePointer({}), false);

  // Fallback when matchMedia throws
  assert.equal(
    isCoarsePointer({
      matchMedia: () => {
        throw new Error('restricted');
      },
      maxTouchPoints: 5,
      innerWidth: 412,
      innerHeight: 915,
    }),
    true
  );
});

test('resolveRenderTier returns phone GPU tier for coarse-pointer or phone UA devices', () => {
  const coarseTier = resolveRenderTier({
    matchMedia: makeMatchMedia({ '(pointer: coarse)': true }),
    innerWidth: 390,
    innerHeight: 844,
  });

  assert.deepEqual(coarseTier, {
    mobile: true,
    antialias: false,
    maxPixelRatio: 1.5,
    shadowMapType: THREE.PCFShadowMap,
    shadowMapSize: 512,
  });

  const iphoneUaTier = resolveRenderTier({
    matchMedia: makeMatchMedia({ '(pointer: coarse)': false, '(pointer: fine)': true }),
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148',
  });
  assert.deepEqual(iphoneUaTier, MOBILE_RENDER_TIER);
});

test('resolveRenderTier keeps desktop tier unchanged and returns fresh copies', () => {
  const desktopTier = resolveRenderTier({
    matchMedia: makeMatchMedia({
      '(pointer: coarse)': false,
      '(pointer: fine)': true,
    }),
    maxTouchPoints: 0,
    innerWidth: 1280,
    innerHeight: 720,
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
  });

  assert.deepEqual(desktopTier, {
    mobile: false,
    antialias: true,
    maxPixelRatio: 2,
    shadowMapType: THREE.PCFSoftShadowMap,
    shadowMapSize: 1024,
  });

  // Mutating returned object does not corrupt exported constant
  desktopTier.shadowMapSize = 256;
  assert.equal(DESKTOP_RENDER_TIER.shadowMapSize, 1024);
});

test('clampPixelRatio enforces mobile and desktop pixel ratio caps safely', () => {
  assert.equal(clampPixelRatio(3, MOBILE_RENDER_TIER.maxPixelRatio), 1.5);
  assert.equal(clampPixelRatio(2, MOBILE_RENDER_TIER.maxPixelRatio), 1.5);
  assert.equal(clampPixelRatio(1, MOBILE_RENDER_TIER.maxPixelRatio), 1);

  assert.equal(clampPixelRatio(3, DESKTOP_RENDER_TIER.maxPixelRatio), 2);
  assert.equal(clampPixelRatio(2, DESKTOP_RENDER_TIER.maxPixelRatio), 2);
  assert.equal(clampPixelRatio(1.25, DESKTOP_RENDER_TIER.maxPixelRatio), 1.25);

  assert.equal(clampPixelRatio(undefined, 1.5), 1);
  assert.equal(clampPixelRatio(0, 1.5), 1);
  assert.equal(clampPixelRatio(Number.NaN, 2), 1);
  assert.equal(clampPixelRatio(-2, 2), 1);
});

test('resolveCameraFov keeps landscape, square, and invalid aspects at baseFov unchanged', () => {
  assert.equal(resolveCameraFov(45, 16 / 9), 45);
  assert.equal(resolveCameraFov(45, 4 / 3), 45);
  assert.equal(resolveCameraFov(45, 1.001), 45);
  assert.equal(resolveCameraFov(45, 1), 45);

  // Non-positive and non-finite aspects fall back safely to baseFov
  assert.equal(resolveCameraFov(45, 0), 45);
  assert.equal(resolveCameraFov(45, -0.5), 45);
  assert.equal(resolveCameraFov(45, Number.NaN), 45);
  assert.equal(resolveCameraFov(45, Number.POSITIVE_INFINITY), 45);
  assert.equal(resolveCameraFov(45, Number.NEGATIVE_INFINITY), 45);
});

test('resolveCameraFov widens portrait vertical FOV smoothly and caps cleanly at 68 degrees', () => {
  assert.equal(DEFAULT_PORTRAIT_MAX_FOV, 68);

  const nearSquare = resolveCameraFov(45, 0.999);
  assert.ok(nearSquare > 45 && nearSquare < 45.1, `Expected smooth continuity near 1, got ${nearSquare}`);

  const fov90 = resolveCameraFov(45, 0.9);
  const fov75 = resolveCameraFov(45, 0.75);
  const fov65 = resolveCameraFov(45, 0.65);
  const fovPhone = resolveCameraFov(45, 390 / 844);
  const fovTall = resolveCameraFov(45, 0.3);

  assert.ok(fov90 > 45 && fov90 < fov75, `Expected monotonic widening: ${fov90} vs ${fov75}`);
  assert.ok(fov75 < fov65 && fov65 < 68, `Expected smooth ramp below cap: ${fov75}, ${fov65}`);
  assert.equal(fovPhone, 68, 'Portrait phone aspect should cap cleanly at 68 degrees');
  assert.equal(fovTall, 68, 'Ultra-tall aspect should stay capped at 68 degrees');

  // Custom maxFov override is respected and never narrows below baseFov
  assert.equal(resolveCameraFov(45, 390 / 844, 60), 60);
  assert.ok(resolveCameraFov(45, 0.8, 60) < 60);
  assert.equal(resolveCameraFov(70, 0.5, 68), 70);
});
