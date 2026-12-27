import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  DESKTOP_RENDER_TIER,
  MOBILE_RENDER_TIER,
  clampPixelRatio,
  isCoarsePointer,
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
