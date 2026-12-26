export type ResourceKind = 'pine' | 'crystal';

export interface ResourceNode {
  id: number;
  kind: ResourceKind;
  x: number;
  z: number;
  radius: number;
  hp: number;
  maxHp: number;
  respawnTimer: number;
  maxRespawn: number;
  scale: number;
  rotation: number;
  tint: number;
  hitFlash: number;
}

export type PropKind =
  | 'perimeter_pine'
  | 'rock'
  | 'log'
  | 'tuft'
  | 'flower'
  | 'step_stone';

export interface WorldProp {
  id: number;
  kind: PropKind;
  x: number;
  z: number;
  scale: number;
  rotation: number;
  tint: number;
}

export interface WorldLayout {
  seed: number;
  nodes: ResourceNode[];
  props: WorldProp[];
}

export function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface PlacedCircle {
  x: number;
  z: number;
  radius: number;
}

function overlapsAny(x: number, z: number, radius: number, placed: PlacedCircle[], padding: number): boolean {
  for (const item of placed) {
    const dx = x - item.x;
    const dz = z - item.z;
    const minDist = radius + item.radius + padding;
    if (dx * dx + dz * dz < minDist * minDist) {
      return true;
    }
  }
  return false;
}

export function generateWorld(seed = 104729): WorldLayout {
  const rng = createRng(seed);
  const nodes: ResourceNode[] = [];
  const props: WorldProp[] = [];
  const placed: PlacedCircle[] = [
    // Central hearth & safe inner ring
    { x: 0, z: 0, radius: 4.3 },
    // Player spawn spot in front of the fire
    { x: 0, z: 3.4, radius: 1.8 },
  ];

  let nextNodeId = 1;
  let nextPropId = 1;

  // Hand-framed hero nodes around the clearing so opening framing & first 2s feel crisp.
  const curatedNodes: Array<{ kind: ResourceKind; x: number; z: number; scale: number }> = [
    { kind: 'pine', x: 5.0, z: 2.8, scale: 1.05 },
    { kind: 'crystal', x: -4.8, z: 2.1, scale: 1.08 },
    { kind: 'pine', x: -6.2, z: -3.2, scale: 1.15 },
    { kind: 'crystal', x: 5.8, z: -3.4, scale: 1.0 },
    { kind: 'pine', x: 1.4, z: -6.6, scale: 1.18 },
    { kind: 'crystal', x: -2.2, z: -7.8, scale: 0.96 },
    { kind: 'pine', x: 8.6, z: -0.6, scale: 1.08 },
    { kind: 'pine', x: -8.8, z: -0.4, scale: 1.12 },
  ];

  for (const item of curatedNodes) {
    const isPine = item.kind === 'pine';
    const radius = isPine ? 0.72 * item.scale : 0.92 * item.scale;
    nodes.push({
      id: nextNodeId++,
      kind: item.kind,
      x: item.x,
      z: item.z,
      radius,
      hp: isPine ? 3 : 2,
      maxHp: isPine ? 3 : 2,
      respawnTimer: 0,
      maxRespawn: isPine ? 18 : 22,
      scale: item.scale,
      rotation: rng() * Math.PI * 2,
      tint: rng(),
      hitFlash: 0,
    });
    placed.push({ x: item.x, z: item.z, radius: radius + 1.2 });
  }

  // Additional procedural pines & crystals in outer clearing ring
  const extraSpecs: Array<{ kind: ResourceKind; count: number; minR: number; maxR: number }> = [
    { kind: 'pine', count: 8, minR: 9.2, maxR: 15.2 },
    { kind: 'crystal', count: 4, minR: 8.8, maxR: 14.6 },
  ];

  for (const spec of extraSpecs) {
    let created = 0;
    let attempts = 0;
    while (created < spec.count && attempts < 140) {
      attempts += 1;
      const angle = rng() * Math.PI * 2;
      const dist = spec.minR + rng() * (spec.maxR - spec.minR);
      const x = Math.cos(angle) * dist;
      const z = Math.sin(angle) * dist;

      // Keep the direct camera-to-hearth front sightline open
      if (z > 5.2 && Math.abs(x) < 4.2) continue;

      const isPine = spec.kind === 'pine';
      const scale = isPine ? 0.9 + rng() * 0.35 : 0.85 + rng() * 0.3;
      const radius = isPine ? 0.72 * scale : 0.92 * scale;
      if (overlapsAny(x, z, radius, placed, 1.8)) continue;

      nodes.push({
        id: nextNodeId++,
        kind: spec.kind,
        x,
        z,
        radius,
        hp: isPine ? 3 : 2,
        maxHp: isPine ? 3 : 2,
        respawnTimer: 0,
        maxRespawn: isPine ? 18 : 22,
        scale,
        rotation: rng() * Math.PI * 2,
        tint: rng(),
        hitFlash: 0,
      });
      placed.push({ x, z, radius: radius + 1.2 });
      created += 1;
    }
  }

  // Stepping stones around the hearth clearing
  for (let i = 0; i < 8; i += 1) {
    const angle = (i / 8) * Math.PI * 2 + 0.2;
    const dist = 2.45 + (i % 2) * 0.35;
    props.push({
      id: nextPropId++,
      kind: 'step_stone',
      x: Math.cos(angle) * dist,
      z: Math.sin(angle) * dist,
      scale: 0.75 + rng() * 0.4,
      rotation: rng() * Math.PI * 2,
      tint: rng(),
    });
  }

  // Dense alpine perimeter treeline framing the clearing
  const perimeterCount = 44;
  for (let i = 0; i < perimeterCount; i += 1) {
    const baseAngle = (i / perimeterCount) * Math.PI * 2;
    const angle = baseAngle + (rng() - 0.5) * 0.1;
    const x = Math.cos(angle) * (18.4 + rng() * 5.8);
    const z = Math.sin(angle) * (18.4 + rng() * 5.8);

    // Keep far-south camera corridor low/open so trees never clip the lens
    if (z > 14.0 && Math.abs(x) < 7.5) continue;

    props.push({
      id: nextPropId++,
      kind: 'perimeter_pine',
      x,
      z,
      scale: 1.25 + rng() * 0.75,
      rotation: rng() * Math.PI * 2,
      tint: rng(),
    });
  }

  // Second deeper silhouette treeline in the northern/side mountain backdrop
  for (let i = 0; i < 26; i += 1) {
    const angle = -Math.PI * 0.95 + (i / 25) * Math.PI * 1.05 + (rng() - 0.5) * 0.08;
    const dist = 24.5 + rng() * 6.0;
    props.push({
      id: nextPropId++,
      kind: 'perimeter_pine',
      x: Math.cos(angle) * dist,
      z: Math.sin(angle) * dist,
      scale: 1.65 + rng() * 0.85,
      rotation: rng() * Math.PI * 2,
      tint: rng(),
    });
  }

  // Mossy decorative rocks
  for (let i = 0; i < 16; i += 1) {
    const angle = rng() * Math.PI * 2;
    const dist = 5.5 + rng() * 11.5;
    const x = Math.cos(angle) * dist;
    const z = Math.sin(angle) * dist;
    if (overlapsAny(x, z, 0.7, placed, 0.9)) continue;
    props.push({
      id: nextPropId++,
      kind: 'rock',
      x,
      z,
      scale: 0.55 + rng() * 0.65,
      rotation: rng() * Math.PI * 2,
      tint: rng(),
    });
  }

  // Fallen weathered logs near the camp edge
  const logSpots = [
    { x: -3.2, z: -2.8, rot: 0.65 },
    { x: 4.1, z: -6.1, rot: -0.45 },
    { x: -7.4, z: 5.2, rot: 1.1 },
  ];
  for (const spot of logSpots) {
    props.push({
      id: nextPropId++,
      kind: 'log',
      x: spot.x,
      z: spot.z,
      scale: 0.9 + rng() * 0.25,
      rotation: spot.rot,
      tint: rng(),
    });
  }

  // Grass tufts & alpine wildflowers across the meadow floor
  for (let i = 0; i < 54; i += 1) {
    const angle = rng() * Math.PI * 2;
    const dist = 3.2 + rng() * 14.0;
    const x = Math.cos(angle) * dist;
    const z = Math.sin(angle) * dist;
    props.push({
      id: nextPropId++,
      kind: i % 3 === 0 ? 'flower' : 'tuft',
      x,
      z,
      scale: 0.7 + rng() * 0.6,
      rotation: rng() * Math.PI * 2,
      tint: rng(),
    });
  }

  return { seed, nodes, props };
}
