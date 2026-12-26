import * as THREE from 'three';

export interface ProceduralTextures {
  groundMap: THREE.CanvasTexture;
  groundBump: THREE.CanvasTexture;
  barkMap: THREE.CanvasTexture;
  stoneMap: THREE.CanvasTexture;
  glowSprite: THREE.CanvasTexture;
}

function makeCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not acquire 2D canvas context for procedural textures');
  }
  return [canvas, ctx];
}

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createProceduralTextures(): ProceduralTextures {
  // 1. Alpine clearing mossy meadow + central warm dirt hearth clearing
  const [gCanvas, gCtx] = makeCanvas(512);
  const [bCanvas, bCtx] = makeCanvas(512);
  const rng = seeded(7717);

  gCtx.fillStyle = '#3c5c39';
  gCtx.fillRect(0, 0, 512, 512);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, 512, 512);

  // Soft mossy patches
  for (let i = 0; i < 420; i += 1) {
    const x = rng() * 512;
    const y = rng() * 512;
    const r = 8 + rng() * 28;
    const shade = rng();
    gCtx.fillStyle =
      shade < 0.33
        ? 'rgba(74, 108, 60, 0.34)'
        : shade < 0.66
          ? 'rgba(46, 78, 45, 0.36)'
          : 'rgba(96, 122, 66, 0.25)';
    gCtx.beginPath();
    gCtx.arc(x, y, r, 0, Math.PI * 2);
    gCtx.fill();

    const bumpTone = Math.floor(110 + rng() * 45);
    bCtx.fillStyle = `rgba(${bumpTone}, ${bumpTone}, ${bumpTone}, 0.25)`;
    bCtx.beginPath();
    bCtx.arc(x, y, r * 0.8, 0, Math.PI * 2);
    bCtx.fill();
  }

  // Fine pine needles & pebbles
  for (let i = 0; i < 1600; i += 1) {
    const x = rng() * 512;
    const y = rng() * 512;
    const len = 2 + rng() * 4;
    const ang = rng() * Math.PI * 2;
    gCtx.strokeStyle = rng() < 0.5 ? 'rgba(34, 56, 32, 0.4)' : 'rgba(116, 138, 74, 0.32)';
    gCtx.lineWidth = 1.2;
    gCtx.beginPath();
    gCtx.moveTo(x, y);
    gCtx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    gCtx.stroke();
  }

  // Warm beaten earth ring at center of clearing around the firepit
  const dirtGrad = gCtx.createRadialGradient(256, 256, 8, 256, 256, 46);
  dirtGrad.addColorStop(0, 'rgba(92, 69, 52, 0.96)');
  dirtGrad.addColorStop(0.55, 'rgba(104, 82, 58, 0.82)');
  dirtGrad.addColorStop(0.85, 'rgba(76, 84, 52, 0.35)');
  dirtGrad.addColorStop(1, 'rgba(60, 92, 57, 0)');
  gCtx.fillStyle = dirtGrad;
  gCtx.fillRect(0, 0, 512, 512);

  // Subtle dark soot right under the campfire logs
  const ashGrad = gCtx.createRadialGradient(256, 256, 3, 256, 256, 18);
  ashGrad.addColorStop(0, 'rgba(34, 24, 20, 0.92)');
  ashGrad.addColorStop(1, 'rgba(34, 24, 20, 0)');
  gCtx.fillStyle = ashGrad;
  gCtx.fillRect(230, 230, 52, 52);

  const groundMap = new THREE.CanvasTexture(gCanvas);
  groundMap.colorSpace = THREE.SRGBColorSpace;
  groundMap.anisotropy = 4;

  const groundBump = new THREE.CanvasTexture(bCanvas);
  groundBump.anisotropy = 4;

  // 2. Pine bark texture
  const [barkCanvas, barkCtx] = makeCanvas(256);
  barkCtx.fillStyle = '#5a3d2b';
  barkCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 160; i += 1) {
    const x = rng() * 256;
    const y = rng() * 256;
    const w = 3 + rng() * 9;
    const h = 18 + rng() * 44;
    barkCtx.fillStyle = rng() < 0.5 ? 'rgba(66, 42, 28, 0.65)' : 'rgba(112, 78, 54, 0.45)';
    barkCtx.fillRect(x, y, w, h);
  }
  const barkMap = new THREE.CanvasTexture(barkCanvas);
  barkMap.colorSpace = THREE.SRGBColorSpace;
  barkMap.wrapS = THREE.RepeatWrapping;
  barkMap.wrapT = THREE.RepeatWrapping;

  // 3. Faceted mossy stone texture
  const [stoneCanvas, stoneCtx] = makeCanvas(256);
  stoneCtx.fillStyle = '#6f7378';
  stoneCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 240; i += 1) {
    const x = rng() * 256;
    const y = rng() * 256;
    const r = 4 + rng() * 18;
    const pick = rng();
    stoneCtx.fillStyle =
      pick < 0.45
        ? 'rgba(84, 88, 94, 0.45)'
        : pick < 0.85
          ? 'rgba(130, 134, 138, 0.35)'
          : 'rgba(86, 114, 72, 0.3)';
    stoneCtx.beginPath();
    stoneCtx.arc(x, y, r, 0, Math.PI * 2);
    stoneCtx.fill();
  }
  const stoneMap = new THREE.CanvasTexture(stoneCanvas);
  stoneMap.colorSpace = THREE.SRGBColorSpace;
  stoneMap.wrapS = THREE.RepeatWrapping;
  stoneMap.wrapT = THREE.RepeatWrapping;

  // 4. Radial soft glow sprite for embers, stars, and aura particles
  const [glowCanvas, glowCtx] = makeCanvas(128);
  const grad = glowCtx.createRadialGradient(64, 64, 2, 64, 64, 62);
  grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
  grad.addColorStop(0.28, 'rgba(255, 232, 180, 0.88)');
  grad.addColorStop(0.65, 'rgba(255, 148, 52, 0.32)');
  grad.addColorStop(1, 'rgba(255, 90, 16, 0)');
  glowCtx.fillStyle = grad;
  glowCtx.fillRect(0, 0, 128, 128);

  const glowSprite = new THREE.CanvasTexture(glowCanvas);
  glowSprite.colorSpace = THREE.SRGBColorSpace;

  return {
    groundMap,
    groundBump,
    barkMap,
    stoneMap,
    glowSprite,
  };
}
