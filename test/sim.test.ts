import assert from 'node:assert/strict';
import test from 'node:test';
import { HEARTH_TIERS, SIM_RULES, getDayPhase, parseConfig } from '../src/config.js';
import {
  SimInput,
  computeFireLightRadius,
  createSimState,
  getDebugSnapshot,
  resetSim,
  startGame,
  stepSim,
  stokeCampfire,
  togglePause,
  triggerEmberPulse,
  tryCraftTorch,
  tryUpgradeHearth,
} from '../src/sim.js';
import { generateWorld } from '../src/world-gen.js';

const IDLE_INPUT: SimInput = {
  moveX: 0,
  moveZ: 0,
  actionPressed: false,
  stokePressed: false,
  upgradeHearthPressed: false,
  craftTorchPressed: false,
};

test('parseConfig applies defaults and clamps invalid values', () => {
  const cfg = parseConfig({
    name: '  Frostline  ',
    dayLengthSec: 5,
    startingWood: 99,
    coldDrain: -3,
    accentColor: 'not-a-color',
  });
  assert.equal(cfg.name, 'Frostline');
  assert.equal(cfg.dayLengthSec, 15);
  assert.equal(cfg.startingWood, 50);
  assert.equal(cfg.coldDrain, 0.5);
  assert.equal(cfg.accentColor, '#f59e0b');
});

test('generateWorld is deterministic and keeps central hearth clear', () => {
  const worldA = generateWorld(4242);
  const worldB = generateWorld(4242);
  assert.equal(worldA.nodes.length, worldB.nodes.length);
  assert.deepEqual(
    worldA.nodes.map((n) => [n.kind, n.x, n.z]),
    worldB.nodes.map((n) => [n.kind, n.x, n.z])
  );

  const pines = worldA.nodes.filter((n) => n.kind === 'pine');
  const crystals = worldA.nodes.filter((n) => n.kind === 'crystal');
  assert.ok(pines.length >= 10, 'should generate at least 10 harvestable pines');
  assert.ok(crystals.length >= 5, 'should generate at least 5 crystal nodes');

  for (const node of worldA.nodes) {
    assert.ok(Math.hypot(node.x, node.z) > 4.0, 'resource nodes stay outside central hearth zone');
  }
});

test('harvesting wood and crystal shards depletes nodes and respawns them over time', () => {
  const state = createSimState({}, 104729);
  startGame(state);

  const pine = state.nodes.find((n) => n.kind === 'pine');
  assert.ok(pine);

  // Move player next to pine tree
  state.player.x = pine.x - (pine.radius + 0.7);
  state.player.z = pine.z;
  const startWood = state.player.wood;
  const startScore = state.score;

  // Strike with manual action 3 times (spacing beyond manualHarvestCooldown with <=0.1s ticks)
  for (let i = 0; i < pine.maxHp; i += 1) {
    stepSim(state, { ...IDLE_INPUT, actionPressed: true }, 0.05);
    stepSim(state, IDLE_INPUT, 0.1);
    stepSim(state, IDLE_INPUT, 0.1);
    stepSim(state, IDLE_INPUT, 0.1);
  }

  assert.equal(pine.hp, 0, 'pine node should be depleted');
  assert.ok(pine.respawnTimer > 0, 'depleted pine should start respawn countdown');
  assert.ok(state.player.wood >= startWood + pine.maxHp, 'wood inventory should increase');
  assert.ok(state.score > startScore, 'harvesting should award score');

  // Step away so auto-harvest does not immediately chop the fresh sapling on regrow
  state.player.x = 0;
  state.player.z = 3.2;

  // Advance enough seconds for respawn
  const steps = Math.ceil((pine.maxRespawn + 1) / 0.1);
  for (let i = 0; i < steps; i += 1) {
    stepSim(state, IDLE_INPUT, 0.1);
  }
  assert.equal(pine.hp, pine.maxHp, 'depleted pine should regrow to full HP');

  // Test crystal harvesting in daytime with no wisps nearby
  state.wisps = [];
  state.timeOfDay = 0.2;
  const crystal = state.nodes.find((n) => n.kind === 'crystal');
  assert.ok(crystal);
  state.player.x = crystal.x - (crystal.radius + 0.7);
  state.player.z = crystal.z;
  const startShards = state.player.shards;
  stepSim(state, { ...IDLE_INPUT, actionPressed: true }, 0.05);
  assert.equal(state.player.shards, startShards + 1, 'crystal strike grants an ember shard');
});

test('campfire fuel burns over time, stoking restores fuel and expands light radius', () => {
  const state = createSimState({ startingWood: 5 });
  startGame(state);
  // Keep player far enough that auto-stoke does not fire immediately
  state.player.x = 6;
  state.player.z = 0;
  const fuelBefore = state.fire.fuel;
  for (let i = 0; i < 40; i += 1) {
    stepSim(state, IDLE_INPUT, 0.1);
  }
  assert.ok(state.fire.fuel < fuelBefore - 5, 'fire fuel should burn down over 4 seconds');
  const radiusLow = state.fire.lightRadius;

  // Walk next to firepit and manually stoke
  state.player.x = 0;
  state.player.z = 2.6;
  const events = stepSim(state, { ...IDLE_INPUT, stokePressed: true }, 0.05);
  assert.ok(events.some((e) => e.type === 'stoke'), 'stoking should emit a stoke event');
  assert.ok(state.fire.lightRadius > radiusLow, 'stoking fire should widen safe light radius');
  assert.ok(state.player.wood < 5, 'stoking consumes carried wood');

  // Direct helper respects maxFuel cap
  const directEvents: ReturnType<typeof stepSim> = [];
  state.fire.fuel = state.fire.maxFuel;
  assert.equal(stokeCampfire(state, 2, directEvents), 0, 'full fire consumes no extra wood');
});

test('warmth drains in cold night air away from fire and recovers near lit campfire', () => {
  const state = createSimState({ coldDrain: 6.0 });
  startGame(state);
  state.timeOfDay = 0.65; // Deep night
  state.phase = getDayPhase(state.timeOfDay);
  state.player.x = 14;
  state.player.z = 0;
  state.player.warmth = 80;

  for (let i = 0; i < 30; i += 1) {
    stepSim(state, IDLE_INPUT, 0.1);
  }
  assert.ok(state.player.warmth < 66, 'warmth should drop outside firelight during night');

  const coldWarmth = state.player.warmth;
  state.player.x = 0;
  state.player.z = 2.2;
  state.fire.fuel = 80;
  for (let i = 0; i < 20; i += 1) {
    stepSim(state, IDLE_INPUT, 0.1);
  }
  assert.ok(state.player.warmth > coldWarmth + 15, 'standing near lit hearth should recover warmth');
});

test('day/night cycle transitions through all phases and awards Dawn bonus on Day 2', () => {
  const state = createSimState({ dayLengthSec: 40 });
  startGame(state);
  state.player.x = 0;
  state.player.z = 2.2;
  state.player.wood = 20; // keep fire auto-stoked through the cycle

  const seenPhases = new Set<string>([state.phase]);
  let sawDawnEvent = false;
  let dawnBonus = 0;
  let scoreGainedAtDawn = 0;

  for (let i = 0; i < 420; i += 1) {
    // Keep fire topped off so player stays healthy for the full cycle
    if (state.fire.fuel < 40) state.fire.fuel = 80;
    const scoreBefore = state.score;
    const events = stepSim(state, IDLE_INPUT, 0.1);
    seenPhases.add(state.phase);
    const dawnEvent = events.find((e) => e.type === 'dawn');
    if (dawnEvent?.type === 'dawn') {
      sawDawnEvent = true;
      dawnBonus = dawnEvent.bonus;
      scoreGainedAtDawn = state.score - scoreBefore;
    }
  }

  assert.ok(seenPhases.has('afternoon'));
  assert.ok(seenPhases.has('dusk'));
  assert.ok(seenPhases.has('night'));
  assert.ok(seenPhases.has('dawn'));
  assert.ok(sawDawnEvent, 'crossing into dawn should trigger dawn event');
  assert.ok(state.day >= 2, 'day counter should increment at dawn');
  assert.equal(dawnBonus, SIM_RULES.scores.dawnBase, 'Day 2 dawn event should carry the base dawn bonus');
  assert.ok(scoreGainedAtDawn >= dawnBonus, 'dawn frame should add the dawn bonus to score');
});

test('shadow wisps spawn at night, stay repelled by strong hearth light, and banish via Ember Pulse', () => {
  const state = createSimState({ dayLengthSec: 120 });
  startGame(state);
  state.timeOfDay = 0.6;
  state.phase = 'night';
  state.fire.fuel = 95;
  state.fire.lightRadius = computeFireLightRadius(95, 1);
  state.wispSpawnTimer = 0.05;

  for (let i = 0; i < 50; i += 1) {
    stepSim(state, IDLE_INPUT, 0.1);
  }
  assert.ok(state.wisps.length >= 1, 'at least one shadow wisp should spawn at night');

  // Place a wisp inside pulse range of player and unleash Ember Pulse
  const target = state.wisps[0];
  target.x = state.player.x + 2.5;
  target.z = state.player.z;
  const shardsBefore = state.player.shards;
  const scoreBefore = state.score;

  const events: ReturnType<typeof stepSim> = [];
  const pulsed = triggerEmberPulse(state, events);
  assert.equal(pulsed, true, 'Ember Pulse should fire when stamina is full');
  assert.ok(events.some((e) => e.type === 'wisp_banish'), 'nearby wisp should be banished');
  assert.equal(state.banishedCount, 1);
  assert.equal(state.player.shards, shardsBefore + 1, 'banishing wisp drops an ember shard');
  assert.equal(state.score, scoreBefore + SIM_RULES.scores.wispBanish);
});

test('crafting upgrades hearth tier and crafts mobile warmth torch', () => {
  const state = createSimState();
  startGame(state);
  state.player.x = 0;
  state.player.z = 2.4;
  state.canCraftAtHearth = true;
  state.player.shards = 12;

  const ev1: ReturnType<typeof stepSim> = [];
  assert.equal(tryUpgradeHearth(state, ev1), true);
  assert.equal(state.fire.hearthLevel, 2);
  assert.equal(state.fire.maxFuel, HEARTH_TIERS[1].maxFuel);
  assert.equal(state.player.shards, 9);

  assert.equal(tryUpgradeHearth(state, ev1), true);
  assert.equal(state.fire.hearthLevel, 3);
  assert.equal(state.fire.maxFuel, HEARTH_TIERS[2].maxFuel);
  assert.equal(state.player.shards, 4);

  // Maxed hearth cannot upgrade further
  assert.equal(tryUpgradeHearth(state, ev1), false);

  // Craft Torch
  assert.equal(tryCraftTorch(state, ev1), true);
  assert.equal(state.player.hasTorch, true);
  assert.equal(state.player.shards, 1);
  assert.equal(tryCraftTorch(state, ev1), false, 'torch can only be crafted once');
});

test('freezing triggers game over and restart cleanly resets state while keeping bestScore', () => {
  const state = createSimState({ coldDrain: 12 });
  startGame(state);
  state.score = 320;
  state.bestScore = 320;
  state.timeOfDay = 0.65;
  state.phase = 'night';
  state.player.x = 15;
  state.player.z = 0;
  state.player.warmth = 0;
  state.player.health = 2;

  let sawGameOver = false;
  for (let i = 0; i < 15; i += 1) {
    const events = stepSim(state, IDLE_INPUT, 0.1);
    if (events.some((e) => e.type === 'gameover')) {
      sawGameOver = true;
      break;
    }
  }
  assert.equal(sawGameOver, true);
  assert.equal(state.mode, 'gameover');
  assert.equal(state.causeOfDeath, 'cold');

  const snap = getDebugSnapshot(state);
  assert.equal(snap.mode, 'gameover');
  assert.equal(snap.score, 320);

  const fresh = resetSim(state);
  assert.equal(fresh.mode, 'playing');
  assert.equal(fresh.player.health, 100);
  assert.equal(fresh.score, 0);
  assert.equal(fresh.bestScore, 320);

  togglePause(fresh);
  assert.equal(fresh.mode, 'paused');
  togglePause(fresh);
  assert.equal(fresh.mode, 'playing');
});
