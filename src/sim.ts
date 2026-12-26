import {
  DayPhase,
  GameConfig,
  HEARTH_TIERS,
  SIM_RULES,
  getDayPhase,
  parseConfig,
} from './config.js';
import { ResourceNode, WorldProp, createRng, generateWorld } from './world-gen.js';

export type GameMode = 'title' | 'playing' | 'paused' | 'gameover';

export interface PlayerState {
  x: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  walkPhase: number;
  health: number;
  maxHealth: number;
  warmth: number;
  maxWarmth: number;
  stamina: number;
  maxStamina: number;
  wood: number;
  shards: number;
  hasTorch: boolean;
  harvestTimer: number;
  manualHarvestCooldown: number;
  autoStokeTimer: number;
  pulseCooldown: number;
  pulseVisualTimer: number;
  swingVisualTimer: number;
  hurtFlash: number;
}

export interface FireState {
  fuel: number;
  maxFuel: number;
  hearthLevel: number;
  lightRadius: number;
  stokeFlash: number;
}

export interface ShadowWisp {
  id: number;
  x: number;
  z: number;
  vx: number;
  vz: number;
  phase: number;
  speed: number;
  attackCooldown: number;
}

export type SimEvent =
  | { type: 'harvest'; kind: 'pine' | 'crystal'; x: number; z: number; depleted: boolean; amount: number }
  | { type: 'stoke'; x: number; z: number; amount: number }
  | { type: 'pulse'; x: number; z: number; radius: number }
  | { type: 'wisp_banish'; x: number; z: number; scoreBonus: number }
  | { type: 'damage'; x: number; z: number; source: 'cold' | 'wisp'; amount: number }
  | { type: 'upgrade'; upgrade: 'hearth' | 'torch'; level: number; x: number; z: number }
  | { type: 'dawn'; day: number; bonus: number; x: number; z: number }
  | { type: 'gameover'; score: number; day: number };

export interface SimInput {
  moveX: number;
  moveZ: number;
  actionPressed: boolean;
  stokePressed: boolean;
  upgradeHearthPressed: boolean;
  craftTorchPressed: boolean;
}

export interface SimState {
  config: GameConfig;
  mode: GameMode;
  day: number;
  timeOfDay: number;
  phase: DayPhase;
  elapsedSec: number;
  score: number;
  bestScore: number;
  banishedCount: number;
  gatheredWood: number;
  gatheredShards: number;
  stokedWood: number;
  causeOfDeath: 'cold' | 'wisp' | null;
  player: PlayerState;
  fire: FireState;
  nodes: ResourceNode[];
  props: WorldProp[];
  wisps: ShadowWisp[];
  nextWispId: number;
  wispSpawnTimer: number;
  nearFire: boolean;
  canCraftAtHearth: boolean;
  nearNodeId: number | null;
  rngState: () => number;
  seed: number;
}

export interface DebugSnapshot {
  mode: GameMode;
  day: number;
  phase: DayPhase;
  timeOfDay: number;
  elapsedSec: number;
  score: number;
  bestScore: number;
  wood: number;
  shards: number;
  health: number;
  warmth: number;
  stamina: number;
  fuel: number;
  lightRadius: number;
  hearthLevel: number;
  hasTorch: boolean;
  playerX: number;
  playerZ: number;
  wispCount: number;
  banishedCount: number;
  nearFire: boolean;
  configName: string;
}

export function computeFireLightRadius(fuel: number, hearthLevel: number): number {
  const tier = HEARTH_TIERS[Math.max(0, Math.min(HEARTH_TIERS.length - 1, hearthLevel - 1))];
  if (fuel <= 0.5) {
    return 1.5;
  }
  const fuelRatio = Math.max(0, Math.min(1, fuel / tier.maxFuel));
  return 3.4 + fuelRatio * 5.0 + tier.radiusBonus;
}

export function getNextHearthCost(hearthLevel: number): number | null {
  if (hearthLevel >= HEARTH_TIERS.length) return null;
  return HEARTH_TIERS[hearthLevel].shardCost;
}

export function createSimState(
  rawConfig?: Partial<GameConfig>,
  seed = 104729,
  bestScore = 0
): SimState {
  const config = parseConfig(rawConfig);
  const world = generateWorld(seed);
  const tier1 = HEARTH_TIERS[0];
  const initialFuel = Math.min(tier1.maxFuel, SIM_RULES.startingFuel);

  return {
    config,
    mode: 'title',
    day: 1,
    timeOfDay: SIM_RULES.startingTimeOfDay,
    phase: getDayPhase(SIM_RULES.startingTimeOfDay),
    elapsedSec: 0,
    score: 0,
    bestScore,
    banishedCount: 0,
    gatheredWood: 0,
    gatheredShards: 0,
    stokedWood: 0,
    causeOfDeath: null,
    player: {
      x: 0,
      z: 3.3,
      vx: 0,
      vz: 0,
      yaw: Math.PI,
      walkPhase: 0,
      health: 100,
      maxHealth: 100,
      warmth: 96,
      maxWarmth: 100,
      stamina: 100,
      maxStamina: 100,
      wood: config.startingWood,
      shards: 0,
      hasTorch: false,
      harvestTimer: 0,
      manualHarvestCooldown: 0,
      autoStokeTimer: 0.4,
      pulseCooldown: 0,
      pulseVisualTimer: 0,
      swingVisualTimer: 0,
      hurtFlash: 0,
    },
    fire: {
      fuel: initialFuel,
      maxFuel: tier1.maxFuel,
      hearthLevel: 1,
      lightRadius: computeFireLightRadius(initialFuel, 1),
      stokeFlash: 0,
    },
    nodes: world.nodes,
    props: world.props,
    wisps: [],
    nextWispId: 1,
    wispSpawnTimer: 1.4,
    nearFire: true,
    canCraftAtHearth: true,
    nearNodeId: null,
    rngState: createRng(seed ^ 0x51f15e),
    seed,
  };
}

export function startGame(state: SimState): void {
  if (state.mode === 'title' || state.mode === 'paused') {
    state.mode = 'playing';
  }
}

export function togglePause(state: SimState): void {
  if (state.mode === 'playing') {
    state.mode = 'paused';
  } else if (state.mode === 'paused') {
    state.mode = 'playing';
  }
}

export function resetSim(state: SimState, seed = state.seed): SimState {
  const fresh = createSimState(state.config, seed, Math.max(state.bestScore, state.score));
  fresh.mode = 'playing';
  return fresh;
}

export function getDebugSnapshot(state: SimState): DebugSnapshot {
  return Object.freeze({
    mode: state.mode,
    day: state.day,
    phase: state.phase,
    timeOfDay: Number(state.timeOfDay.toFixed(4)),
    elapsedSec: Number(state.elapsedSec.toFixed(3)),
    score: state.score,
    bestScore: state.bestScore,
    wood: state.player.wood,
    shards: state.player.shards,
    health: Number(state.player.health.toFixed(1)),
    warmth: Number(state.player.warmth.toFixed(1)),
    stamina: Number(state.player.stamina.toFixed(1)),
    fuel: Number(state.fire.fuel.toFixed(1)),
    lightRadius: Number(state.fire.lightRadius.toFixed(2)),
    hearthLevel: state.fire.hearthLevel,
    hasTorch: state.player.hasTorch,
    playerX: Number(state.player.x.toFixed(3)),
    playerZ: Number(state.player.z.toFixed(3)),
    wispCount: state.wisps.length,
    banishedCount: state.banishedCount,
    nearFire: state.nearFire,
    configName: state.config.name,
  });
}

function addScore(state: SimState, delta: number): void {
  if (delta <= 0) return;
  state.score += delta;
  if (state.score > state.bestScore) {
    state.bestScore = state.score;
  }
}

function findNearestHarvestableNode(state: SimState): ResourceNode | null {
  let nearest: ResourceNode | null = null;
  let nearestDistSq = Infinity;
  const px = state.player.x;
  const pz = state.player.z;

  for (const node of state.nodes) {
    if (node.hp <= 0) continue;
    const dx = node.x - px;
    const dz = node.z - pz;
    const maxDist = node.radius + SIM_RULES.harvestReach;
    const distSq = dx * dx + dz * dz;
    if (distSq <= maxDist * maxDist && distSq < nearestDistSq) {
      nearest = node;
      nearestDistSq = distSq;
    }
  }
  return nearest;
}

function harvestNode(state: SimState, node: ResourceNode, events: SimEvent[]): void {
  node.hp = Math.max(0, node.hp - 1);
  node.hitFlash = 0.25;
  state.player.swingVisualTimer = 0.24;

  // Face the node being harvested
  state.player.yaw = Math.atan2(node.x - state.player.x, node.z - state.player.z);

  const depleted = node.hp === 0;
  if (depleted) {
    node.respawnTimer = node.maxRespawn;
  }

  if (node.kind === 'pine') {
    state.player.wood += 1;
    state.gatheredWood += 1;
    addScore(state, SIM_RULES.scores.woodGather + (depleted ? SIM_RULES.scores.nodeDeplete : 0));
  } else {
    state.player.shards += 1;
    state.gatheredShards += 1;
    addScore(state, SIM_RULES.scores.shardGather + (depleted ? SIM_RULES.scores.nodeDeplete : 0));
  }

  events.push({
    type: 'harvest',
    kind: node.kind,
    x: node.x,
    z: node.z,
    depleted,
    amount: 1,
  });
}

export function stokeCampfire(state: SimState, maxLogs: number, events: SimEvent[]): number {
  if (state.player.wood <= 0) return 0;
  if (state.fire.fuel >= state.fire.maxFuel - 0.5) return 0;

  let used = 0;
  while (used < maxLogs && state.player.wood > 0 && state.fire.fuel < state.fire.maxFuel - 0.5) {
    state.player.wood -= 1;
    state.stokedWood += 1;
    state.fire.fuel = Math.min(state.fire.maxFuel, state.fire.fuel + SIM_RULES.woodFuelValue);
    used += 1;
  }

  if (used > 0) {
    state.fire.stokeFlash = 0.45;
    state.fire.lightRadius = computeFireLightRadius(state.fire.fuel, state.fire.hearthLevel);
    addScore(state, used * SIM_RULES.scores.stoke);
    events.push({ type: 'stoke', x: 0, z: 0, amount: used });
  }
  return used;
}

export function tryUpgradeHearth(state: SimState, events: SimEvent[]): boolean {
  const cost = getNextHearthCost(state.fire.hearthLevel);
  if (cost === null) return false;
  if (!state.canCraftAtHearth) return false;
  if (state.player.shards < cost) return false;

  state.player.shards -= cost;
  state.fire.hearthLevel += 1;
  const tier = HEARTH_TIERS[state.fire.hearthLevel - 1];
  state.fire.maxFuel = tier.maxFuel;
  state.fire.fuel = Math.min(tier.maxFuel, state.fire.fuel + 35);
  state.fire.lightRadius = computeFireLightRadius(state.fire.fuel, state.fire.hearthLevel);
  state.fire.stokeFlash = 0.7;
  addScore(state, SIM_RULES.scores.upgrade * (state.fire.hearthLevel - 1));
  events.push({
    type: 'upgrade',
    upgrade: 'hearth',
    level: state.fire.hearthLevel,
    x: 0,
    z: 0,
  });
  return true;
}

export function tryCraftTorch(state: SimState, events: SimEvent[]): boolean {
  if (state.player.hasTorch) return false;
  if (!state.canCraftAtHearth) return false;
  if (state.player.shards < SIM_RULES.torchShardCost) return false;

  state.player.shards -= SIM_RULES.torchShardCost;
  state.player.hasTorch = true;
  state.player.warmth = Math.min(state.player.maxWarmth, state.player.warmth + 20);
  addScore(state, SIM_RULES.scores.upgrade);
  events.push({
    type: 'upgrade',
    upgrade: 'torch',
    level: 1,
    x: state.player.x,
    z: state.player.z,
  });
  return true;
}

export function triggerEmberPulse(state: SimState, events: SimEvent[]): boolean {
  const p = state.player;
  if (p.pulseCooldown > 0 || p.stamina < SIM_RULES.pulseStaminaCost) {
    return false;
  }

  p.stamina = Math.max(0, p.stamina - SIM_RULES.pulseStaminaCost);
  p.pulseCooldown = SIM_RULES.pulseCooldown;
  p.pulseVisualTimer = 0.42;
  p.swingVisualTimer = 0.28;

  const radius =
    SIM_RULES.pulseBaseRadius + (p.hasTorch ? SIM_RULES.pulseTorchBonusRadius : 0);
  events.push({ type: 'pulse', x: p.x, z: p.z, radius });

  const remaining: ShadowWisp[] = [];
  for (const wisp of state.wisps) {
    const dx = wisp.x - p.x;
    const dz = wisp.z - p.z;
    if (dx * dx + dz * dz <= radius * radius) {
      state.banishedCount += 1;
      state.player.shards = Math.min(99, state.player.shards + 1);
      addScore(state, SIM_RULES.scores.wispBanish);
      events.push({
        type: 'wisp_banish',
        x: wisp.x,
        z: wisp.z,
        scoreBonus: SIM_RULES.scores.wispBanish,
      });
    } else {
      remaining.push(wisp);
    }
  }
  state.wisps = remaining;
  return true;
}

function resolveCircleCollision(
  px: number,
  pz: number,
  playerRadius: number,
  cx: number,
  cz: number,
  obstacleRadius: number
): [number, number] {
  const dx = px - cx;
  const dz = pz - cz;
  const minDist = playerRadius + obstacleRadius;
  const distSq = dx * dx + dz * dz;
  if (distSq < minDist * minDist) {
    const dist = Math.sqrt(distSq) || 0.0001;
    const push = minDist - dist;
    return [px + (dx / dist) * push, pz + (dz / dist) * push];
  }
  return [px, pz];
}

function spawnWisp(state: SimState): void {
  const angle = state.rngState() * Math.PI * 2;
  const dist = SIM_RULES.clearingRadius - 0.3 + state.rngState() * 1.4;
  state.wisps.push({
    id: state.nextWispId++,
    x: Math.cos(angle) * dist,
    z: Math.sin(angle) * dist,
    vx: 0,
    vz: 0,
    phase: state.rngState() * Math.PI * 2,
    speed: 2.35 + Math.min(1.6, state.day * 0.2),
    attackCooldown: 0.5,
  });
}

export function stepSim(state: SimState, input: SimInput, rawDt: number): SimEvent[] {
  const events: SimEvent[] = [];
  if (state.mode !== 'playing') {
    return events;
  }

  const dt = Math.max(0, Math.min(rawDt, 0.1));
  if (dt <= 0) return events;

  state.elapsedSec += dt;

  // 1. Advance day/night clock
  const prevTime = state.timeOfDay;
  const nextTime = (prevTime + dt / state.config.dayLengthSec) % 1;
  state.timeOfDay = nextTime;
  state.phase = getDayPhase(nextTime);

  // Detect Dawn transition (crossing 0.86 threshold)
  const crossedDawn =
    (prevTime < 0.86 && nextTime >= 0.86) || (prevTime > nextTime && nextTime >= 0.86);
  if (crossedDawn) {
    state.day += 1;
    const bonus = SIM_RULES.scores.dawnBase + Math.max(0, state.day - 2) * 25;
    addScore(state, bonus);
    state.player.health = Math.min(state.player.maxHealth, state.player.health + 15);
    state.player.warmth = Math.min(state.player.maxWarmth, state.player.warmth + 20);
    // Morning sun dissolves lurking shadow wisps
    for (const wisp of state.wisps) {
      events.push({ type: 'wisp_banish', x: wisp.x, z: wisp.z, scoreBonus: 0 });
    }
    state.wisps = [];
    events.push({ type: 'dawn', day: state.day, bonus, x: state.player.x, z: state.player.z });
  }

  // 2. Decay timers & stamina recovery
  const p = state.player;
  p.manualHarvestCooldown = Math.max(0, p.manualHarvestCooldown - dt);
  p.pulseCooldown = Math.max(0, p.pulseCooldown - dt);
  p.pulseVisualTimer = Math.max(0, p.pulseVisualTimer - dt);
  p.swingVisualTimer = Math.max(0, p.swingVisualTimer - dt);
  p.hurtFlash = Math.max(0, p.hurtFlash - dt);
  p.stamina = Math.min(p.maxStamina, p.stamina + SIM_RULES.staminaRegenPerSec * dt);
  state.fire.stokeFlash = Math.max(0, state.fire.stokeFlash - dt);

  // 3. Player movement & collision resolution
  let mx = input.moveX;
  let mz = input.moveZ;
  const mag = Math.hypot(mx, mz);
  if (mag > 1) {
    mx /= mag;
    mz /= mag;
  }

  p.vx = mx * SIM_RULES.playerSpeed;
  p.vz = mz * SIM_RULES.playerSpeed;
  p.x += p.vx * dt;
  p.z += p.vz * dt;

  if (mag > 0.05) {
    p.yaw = Math.atan2(mx, mz);
    p.walkPhase += dt * 11 * Math.min(1, mag);
  }

  // Collide with central stone firepit
  [p.x, p.z] = resolveCircleCollision(p.x, p.z, SIM_RULES.playerRadius, 0, 0, SIM_RULES.firepitRadius);

  // Collide with active resource nodes
  for (const node of state.nodes) {
    if (node.hitFlash > 0) {
      node.hitFlash = Math.max(0, node.hitFlash - dt);
    }
    if (node.hp <= 0) {
      node.respawnTimer -= dt;
      if (node.respawnTimer <= 0) {
        node.hp = node.maxHp;
        node.respawnTimer = 0;
      }
      continue;
    }
    [p.x, p.z] = resolveCircleCollision(
      p.x,
      p.z,
      SIM_RULES.playerRadius,
      node.x,
      node.z,
      node.radius * 0.85
    );
  }

  // Keep player inside clearing boundary
  const distFromCenter = Math.hypot(p.x, p.z);
  if (distFromCenter > SIM_RULES.clearingRadius) {
    const scale = SIM_RULES.clearingRadius / distFromCenter;
    p.x *= scale;
    p.z *= scale;
  }

  // 4. Proximity flags
  const distToFire = Math.hypot(p.x, p.z);
  state.nearFire = distToFire <= SIM_RULES.manualStokeRadius;
  state.canCraftAtHearth = distToFire <= SIM_RULES.craftRadius;

  // 5. Crafting upgrades
  if (input.upgradeHearthPressed) {
    tryUpgradeHearth(state, events);
  }
  if (input.craftTorchPressed) {
    tryCraftTorch(state, events);
  }

  // 6. Harvesting (auto-gather near node + crisp Space/E strike)
  const nearNode = findNearestHarvestableNode(state);
  state.nearNodeId = nearNode ? nearNode.id : null;

  if (input.actionPressed && nearNode && p.manualHarvestCooldown <= 0) {
    harvestNode(state, nearNode, events);
    p.manualHarvestCooldown = SIM_RULES.manualHarvestCooldown;
    p.harvestTimer = SIM_RULES.autoHarvestInterval;
  } else if (nearNode) {
    p.harvestTimer -= dt;
    if (p.harvestTimer <= 0) {
      harvestNode(state, nearNode, events);
      p.harvestTimer = SIM_RULES.autoHarvestInterval;
    }
  } else {
    p.harvestTimer = 0.16;
  }

  // 7. Ember Pulse on Space/E (fires if wisp is close OR not right on top of a node)
  if (input.actionPressed) {
    const hasWispNearby = state.wisps.some((w) => Math.hypot(w.x - p.x, w.z - p.z) <= 8.5);
    if (hasWispNearby || !nearNode) {
      triggerEmberPulse(state, events);
    }
  }

  // 8. Campfire burn & stoking (auto-stoke when standing right by hearth ring + manual F)
  const tier = HEARTH_TIERS[Math.max(0, Math.min(HEARTH_TIERS.length - 1, state.fire.hearthLevel - 1))];
  state.fire.fuel = Math.max(0, state.fire.fuel - tier.burnRate * dt);

  if (input.stokePressed && distToFire <= SIM_RULES.manualStokeRadius) {
    stokeCampfire(state, 2, events);
    p.autoStokeTimer = SIM_RULES.autoStokeInterval;
  } else if (distToFire <= SIM_RULES.autoStokeRadius && p.wood > 0 && state.fire.fuel < state.fire.maxFuel - 4) {
    p.autoStokeTimer -= dt;
    if (p.autoStokeTimer <= 0) {
      stokeCampfire(state, 1, events);
      p.autoStokeTimer = SIM_RULES.autoStokeInterval;
    }
  } else {
    p.autoStokeTimer = 0.25;
  }

  state.fire.lightRadius = computeFireLightRadius(state.fire.fuel, state.fire.hearthLevel);

  // 9. Warmth & freezing dynamics
  const coldByPhase: Record<DayPhase, number> = {
    afternoon: 0.0,
    dusk: 0.45,
    night: 1.0,
    dawn: 0.22,
  };
  const ambientCold = coldByPhase[state.phase];
  const insideFireLight = state.fire.fuel > 1.0 && distToFire <= state.fire.lightRadius;

  if (insideFireLight) {
    const closeness = 1 - Math.min(1, distToFire / Math.max(1, state.fire.lightRadius));
    const recoverRate = 11 + closeness * 13;
    p.warmth = Math.min(p.maxWarmth, p.warmth + recoverRate * dt);
    if (p.warmth > 72 && state.fire.fuel > 20 && p.health < p.maxHealth) {
      p.health = Math.min(p.maxHealth, p.health + 1.8 * dt);
    }
  } else if (ambientCold > 0) {
    const torchMult = p.hasTorch ? SIM_RULES.torchColdMultiplier : 1.0;
    const drain = state.config.coldDrain * ambientCold * torchMult;
    p.warmth = Math.max(0, p.warmth - drain * dt);
  } else {
    // Sunny afternoon restores warmth gently everywhere
    p.warmth = Math.min(p.maxWarmth, p.warmth + 3.8 * dt);
  }

  if (p.warmth <= 0) {
    const dmg = SIM_RULES.freezeDamagePerSec * dt;
    p.health = Math.max(0, p.health - dmg);
    if (p.health <= 0) {
      state.causeOfDeath = 'cold';
    }
  }

  // 10. Night Shadow Wisps spawning & AI
  const isWispWindow = state.timeOfDay >= 0.5 && state.timeOfDay < 0.85;
  const maxWisps = Math.min(8, 2 + state.day);

  if (isWispWindow && state.wisps.length < maxWisps) {
    state.wispSpawnTimer -= dt;
    if (state.wispSpawnTimer <= 0) {
      spawnWisp(state);
      state.wispSpawnTimer = Math.max(2.4, 4.8 - state.day * 0.4);
    }
  }

  const repelRadius = state.fire.fuel > 10 ? state.fire.lightRadius * 0.92 : 0;

  for (const wisp of state.wisps) {
    wisp.phase += dt * 3.2;
    wisp.attackCooldown = Math.max(0, wisp.attackCooldown - dt);

    const toPx = p.x - wisp.x;
    const toPz = p.z - wisp.z;
    const distToPlayer = Math.hypot(toPx, toPz) || 0.001;

    let desiredX = (toPx / distToPlayer) * wisp.speed;
    let desiredZ = (toPz / distToPlayer) * wisp.speed;

    // Gentle orbital weave so wisps look eerie and alive
    const perpX = -toPz / distToPlayer;
    const perpZ = toPx / distToPlayer;
    const weave = Math.sin(wisp.phase) * 0.9;
    desiredX += perpX * weave;
    desiredZ += perpZ * weave;

    // Strong campfire light pushes wisps back to the perimeter
    const distToHearth = Math.hypot(wisp.x, wisp.z) || 0.001;
    if (repelRadius > 0 && distToHearth < repelRadius) {
      const pushStrength = ((repelRadius - distToHearth) / repelRadius) * 8.5 + 2.5;
      desiredX += (wisp.x / distToHearth) * pushStrength;
      desiredZ += (wisp.z / distToHearth) * pushStrength;
    }

    wisp.vx += (desiredX - wisp.vx) * Math.min(1, dt * 4.5);
    wisp.vz += (desiredZ - wisp.vz) * Math.min(1, dt * 4.5);
    wisp.x += wisp.vx * dt;
    wisp.z += wisp.vz * dt;

    // Wisp contact damage
    const afterDist = Math.hypot(p.x - wisp.x, p.z - wisp.z);
    if (afterDist < 1.05 && wisp.attackCooldown <= 0) {
      wisp.attackCooldown = 1.25;
      p.health = Math.max(0, p.health - SIM_RULES.wispContactDamage);
      p.hurtFlash = 0.45;
      // Knock wisp back slightly after strike
      const nx = (wisp.x - p.x) / (afterDist || 0.001);
      const nz = (wisp.z - p.z) / (afterDist || 0.001);
      wisp.x += nx * 1.4;
      wisp.z += nz * 1.4;
      events.push({
        type: 'damage',
        x: p.x,
        z: p.z,
        source: 'wisp',
        amount: SIM_RULES.wispContactDamage,
      });
      if (p.health <= 0 && state.causeOfDeath === null) {
        state.causeOfDeath = 'wisp';
      }
    }
  }

  // 11. Check game over
  if (p.health <= 0) {
    p.health = 0;
    state.mode = 'gameover';
    events.push({ type: 'gameover', score: state.score, day: state.day });
  }

  return events;
}
